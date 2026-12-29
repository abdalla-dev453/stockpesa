const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

process.env.JWT_ACCESS_SECRET = 'unit-test-access-secret-long-enough-123456';
process.env.JWT_REFRESH_SECRET = 'unit-test-refresh-secret-long-enough-123456';
process.env.ACCESS_TTL = '15m';
process.env.REFRESH_TTL = '30d';

require('reflect-metadata');
const { ValidationPipe, Module, Global } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { JwtModule } = require('@nestjs/jwt');
const { AuthModule, hashRefreshToken } = require('../dist/src/auth/auth.module.js');
const { PrismaService } = require('../dist/src/prisma.service.js');
const { isLoginLocked, nextFailedLoginState, MAX_FAILED_LOGIN_ATTEMPTS } = require('../dist/src/common/login-lockout.js');

function matchWhere(row, where) {
  if (!where) return true;
  for (const [key, val] of Object.entries(where)) {
    if (key === 'OR') {
      if (!val.some((clause) => matchWhere(row, clause))) return false;
      continue;
    }
    if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      if ('in' in val) {
        if (!val.in.includes(row[key])) return false;
        continue;
      }
      if ('equals' in val) {
        if (row[key] !== val.equals) return false;
        continue;
      }
    }
    if (row[key] !== val) return false;
  }
  return true;
}

function makeFakeDb() {
  const tables = {
    business: [],
    category: [],
    user: [],
    refreshSession: [],
    auditLog: [],
    pushEvent: [],
  };

  const makeTable = (name, defaults = () => ({})) => {
    const rows = tables[name];
    return {
      rows,
      async findFirst({ where, select } = {}) {
        const found = rows.find((r) => matchWhere(r, where)) ?? null;
        if (!found || !select) return found;
        return Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, found[k]]));
      },
      async findUnique({ where, select } = {}) {
        return this.findFirst({ where, select });
      },
      async findMany({ where, orderBy, select } = {}) {
        let list = rows.filter((r) => matchWhere(r, where));
        if (orderBy && orderBy.createdAt) {
          const dir = orderBy.createdAt === 'desc' ? -1 : 1;
          list = [...list].sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) * dir);
        }
        if (!select) return list;
        return list.map((row) => Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]])));
      },
      async create({ data, select }) {
        const row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults(), ...data };
        rows.push(row);
        if (!select) return row;
        return Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]]));
      },
      async createMany({ data }) {
        for (const item of data) rows.push({ id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...item });
        return { count: data.length };
      },
      async update({ where, data, select }) {
        const row = rows.find((r) => matchWhere(r, where));
        if (!row) throw new Error(`${name} not found`);
        Object.assign(row, data, { updatedAt: new Date() });
        if (!select) return row;
        return Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]]));
      },
      async delete({ where }) {
        const idx = rows.findIndex((r) => matchWhere(r, where));
        if (idx === -1) throw new Error(`${name} not found`);
        return rows.splice(idx, 1)[0];
      },
      async deleteMany({ where } = {}) {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (matchWhere(rows[i], where)) rows.splice(i, 1);
        }
        return { count: before - rows.length };
      },
    };
  };

  const fakeDb = {
    business: makeTable('business'),
    category: makeTable('category'),
    user: makeTable('user', () => ({ deletedAt: null, failedLoginCount: 0, lockedUntil: null })),
    refreshSession: makeTable('refreshSession', () => ({ prevTokenHash: null, prevValidUntil: null, lastUsedAt: new Date() })),
    auditLog: makeTable('auditLog'),
    pushEvent: makeTable('pushEvent'),
    async $executeRaw() { return 0; },
    async $queryRaw() { return []; },
    async $transaction(fn) { return fn(fakeDb); },
  };
  return fakeDb;
}

let app;
let origin;
let fakeDb;
let counter = 0;

test.before(async () => {
  fakeDb = makeFakeDb();
  class FakeDbModule {}
  Global()(FakeDbModule);
  Module({
    providers: [{ provide: PrismaService, useValue: fakeDb }],
    exports: [PrismaService],
  })(FakeDbModule);

  class TestAuthAppModule {}
  Module({
    imports: [FakeDbModule, JwtModule.register({ global: true }), AuthModule],
  })(TestAuthAppModule);

  app = await NestFactory.create(TestAuthAppModule, { logger: false });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  origin = `http://127.0.0.1:${app.getHttpServer().address().port}`;
});

test.after(async () => {
  if (app) await app.close();
});

async function call(path, body, token) {
  const response = await fetch(`${origin}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  const parsed = await response.json().catch(() => ({}));
  return { status: response.status, body: parsed };
}

const sessionsOf = (userId) => fakeDb.refreshSession.rows.filter((s) => s.userId === userId);

async function newOwner() {
  const n = ++counter;
  const phone = `07${String(10000000 + n)}`;
  const password = 'Sup3rSecret!';
  const reg = await call('/auth/register', {
    businessName: `Shop ${n}`,
    businessType: 'retail',
    location: 'Nairobi',
    fullName: `Owner ${n}`,
    email: `owner${n}@example.com`,
    phone,
    password,
    acceptedTerms: true,
    termsVersion: '1.0',
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return { id: reg.body.user.id, email: `owner${n}@example.com`, password, first: reg.body };
}

const login = (owner, password = owner.password) =>
  call('/auth/login', { identifier: owner.email, password });

test('refresh tokens are stored as SHA-256 hashes of the whole token', async () => {
  const owner = await newOwner();
  const [session] = sessionsOf(owner.id);
  assert.equal(session.tokenHash, hashRefreshToken(owner.first.refreshToken));
  assert.match(session.tokenHash, /^[a-f0-9]{64}$/);
});

test('refresh rotates the token and replaying an old one after the grace period revokes the session', async () => {
  const owner = await newOwner();
  const t1 = owner.first.refreshToken;
  const r1 = await call('/auth/refresh', { refreshToken: t1 });
  assert.equal(r1.status, 201);
  const t2 = r1.body.refreshToken;
  assert.notEqual(t2, t1);
  assert.equal(t1.slice(0, 72), t2.slice(0, 72), 'same user: bcrypt would have seen these as identical');

  // Replay inside the grace window still works (a lost response must not log the user out).
  const grace = await call('/auth/refresh', { refreshToken: t1 });
  assert.equal(grace.status, 201);

  // Expire the grace window, then replay the stolen token.
  sessionsOf(owner.id)[0].prevValidUntil = new Date(Date.now() - 1000);
  const replay = await call('/auth/refresh', { refreshToken: t1 });
  assert.equal(replay.status, 401);
  assert.equal(sessionsOf(owner.id).length, 0, 'reuse revokes the session');

  const latest = await call('/auth/refresh', { refreshToken: grace.body.refreshToken });
  assert.equal(latest.status, 401, 'the legitimate token is revoked too, forcing a fresh login');
});

test('a grace replay never extends the grace deadline', async () => {
  const owner = await newOwner();
  const t1 = owner.first.refreshToken;
  const r1 = await call('/auth/refresh', { refreshToken: t1 });
  assert.equal(r1.status, 201);
  const initialDeadline = sessionsOf(owner.id)[0].prevValidUntil.getTime();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const grace = await call('/auth/refresh', { refreshToken: t1 });
  assert.equal(grace.status, 201);
  assert.equal(sessionsOf(owner.id)[0].prevValidUntil.getTime(), initialDeadline);
});

test('device-by-device logout revokes only that device session', async () => {
  const owner = await newOwner();
  const device2 = await login(owner);
  assert.equal(device2.status, 201);
  assert.equal(sessionsOf(owner.id).length, 2);

  const out = await call('/auth/logout', { refreshToken: owner.first.refreshToken }, owner.first.accessToken);
  assert.equal(out.status, 201);
  assert.equal(sessionsOf(owner.id).length, 1);

  assert.equal((await call('/auth/refresh', { refreshToken: owner.first.refreshToken })).status, 401);
  assert.equal((await call('/auth/refresh', { refreshToken: device2.body.refreshToken })).status, 201);
});

test('a deactivated user cannot refresh and the session is removed', async () => {
  const owner = await newOwner();
  fakeDb.user.rows.find((row) => row.id === owner.id).deletedAt = new Date();
  assert.equal((await call('/auth/refresh', { refreshToken: owner.first.refreshToken })).status, 401);
  assert.equal(sessionsOf(owner.id).length, 0);
});

test('an expired session is rejected and removed', async () => {
  const owner = await newOwner();
  sessionsOf(owner.id)[0].expiresAt = new Date(Date.now() - 1000);
  assert.equal((await call('/auth/refresh', { refreshToken: owner.first.refreshToken })).status, 401);
  assert.equal(sessionsOf(owner.id).length, 0);
});

test('an account keeps at most 10 signed-in devices; the oldest are dropped', async () => {
  const owner = await newOwner();
  for (let i = 0; i < 12; i++) {
    const res = await login(owner);
    assert.equal(res.status, 201);
  }
  assert.equal(sessionsOf(owner.id).length, 10);
  assert.equal((await call('/auth/refresh', { refreshToken: owner.first.refreshToken })).status, 401, 'the oldest device was dropped');
});

test('failed login lockout helper resets prior lock and locks at threshold', () => {
  const now = new Date('2026-12-29T10:00:00Z');
  let state = { failedLoginCount: null, lockedUntil: null };
  for (let i = 1; i < MAX_FAILED_LOGIN_ATTEMPTS; i++) {
    state = nextFailedLoginState(state, now);
    assert.equal(state.failedLoginCount, i);
    assert.equal(state.lockedUntil, null);
    assert.equal(isLoginLocked(state, now), false);
  }
  state = nextFailedLoginState(state, now);
  assert.equal(state.failedLoginCount, MAX_FAILED_LOGIN_ATTEMPTS);
  assert.ok(state.lockedUntil instanceof Date);
  assert.equal(isLoginLocked(state, now), true);

  // After lock expiry, the next failure restarts counting from 1 instead of locking immediately.
  const expiredState = nextFailedLoginState(state, new Date(state.lockedUntil.getTime() + 1000));
  assert.equal(expiredState.failedLoginCount, 1);
  assert.equal(expiredState.lockedUntil, null);
});

test('login locks after 5 wrong passwords and rejects even the right password until expiry', async () => {
  const owner = await newOwner();
  for (let i = 0; i < 4; i++) {
    assert.equal((await login(owner, 'WrongPass!')).status, 401);
  }
  assert.equal((await login(owner, 'WrongPass!')).status, 429);
  assert.equal((await login(owner, owner.password)).status, 429);

  // Simulate lock expiry and verify valid login succeeds and resets failure count.
  const userRow = fakeDb.user.rows.find((row) => row.id === owner.id);
  userRow.lockedUntil = new Date(Date.now() - 1000);
  const ok = await login(owner, owner.password);
  assert.equal(ok.status, 201);
  assert.equal(userRow.failedLoginCount, 0);
  assert.equal(userRow.lockedUntil, null);
});

test('change-password verifies current password and revokes existing refresh sessions', async () => {
  const owner = await newOwner();
  const device2 = await login(owner);
  assert.equal(sessionsOf(owner.id).length, 2);

  const wrong = await call('/auth/change-password', { currentPassword: 'bad', newPassword: 'NewPassword1!' }, owner.first.accessToken);
  assert.equal(wrong.status, 401);

  const changed = await call('/auth/change-password', { currentPassword: owner.password, newPassword: 'NewPassword1!' }, owner.first.accessToken);
  assert.equal(changed.status, 201);
  assert.equal(sessionsOf(owner.id).length, 0);

  assert.equal((await call('/auth/refresh', { refreshToken: device2.body.refreshToken })).status, 401);
  assert.equal((await login(owner, owner.password)).status, 401);
  assert.equal((await login(owner, 'NewPassword1!')).status, 201);
});
