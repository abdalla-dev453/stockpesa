const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, writeFileSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { of } = require('rxjs');

const { stripCostFields, CostRedactionInterceptor } = require('../dist/src/common/cost-redaction.js');
const { S3StorageProvider } = require('../dist/src/common/storage/s3.storage.js');

test('CostRedactionInterceptor strips cost fields at any depth for CASHIER and preserves them for other roles', async () => {
  const sample = {
    id: 'prod-1',
    buyingPrice: 40,
    sellingPrice: 100,
    stockValue: 400,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    decimalLike: { toJSON: () => '99.50' },
    items: [
      {
        unitCost: 40,
        stockUnitCost: 40,
        oldBuyingPrice: 35,
        lineTotal: 100,
      },
    ],
  };

  const stripped = stripCostFields(sample);
  assert.equal('buyingPrice' in stripped, false);
  assert.equal('stockValue' in stripped, false);
  assert.equal(stripped.sellingPrice, 100);
  assert.ok(stripped.createdAt instanceof Date);
  assert.equal(stripped.decimalLike.toJSON(), '99.50');
  assert.equal('unitCost' in stripped.items[0], false);
  assert.equal('stockUnitCost' in stripped.items[0], false);
  assert.equal('oldBuyingPrice' in stripped.items[0], false);
  assert.equal(stripped.items[0].lineTotal, 100);

  const interceptor = new CostRedactionInterceptor();
  const makeCtx = (role) => ({
    switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
  });

  let cashierResult;
  await new Promise((resolve) => {
    interceptor.intercept(makeCtx('CASHIER'), { handle: () => of(sample) }).subscribe((v) => {
      cashierResult = v;
      resolve();
    });
  });
  assert.equal('buyingPrice' in cashierResult, false);

  let ownerResult;
  await new Promise((resolve) => {
    interceptor.intercept(makeCtx('OWNER'), { handle: () => of(sample) }).subscribe((v) => {
      ownerResult = v;
      resolve();
    });
  });
  assert.equal(ownerResult.buyingPrice, 40);
  assert.equal(ownerResult.items[0].unitCost, 40);
});

test('S3StorageProvider stores permanent URLs without expiring query signatures', async () => {
  const prevBase = process.env.S3_BASE_URL;
  const prevBucket = process.env.S3_BUCKET;
  process.env.S3_BASE_URL = 'https://cdn.stockpesa.test/';
  process.env.S3_BUCKET = 'stockpesa-test-bucket';
  try {
    const provider = new S3StorageProvider();
    provider.s3 = { send: async () => ({}) };
    const uploaded = await provider.upload(
      { buffer: Buffer.from([1, 2, 3]), mimetype: 'image/png', originalname: 'logo.png' },
      'products/sample.png',
    );
    assert.equal(uploaded.url, 'https://cdn.stockpesa.test/products/sample.png');
    assert.equal(uploaded.url.includes('X-Amz-Signature'), false);
  } finally {
    if (prevBase === undefined) delete process.env.S3_BASE_URL;
    else process.env.S3_BASE_URL = prevBase;
    if (prevBucket === undefined) delete process.env.S3_BUCKET;
    else process.env.S3_BUCKET = prevBucket;
  }
});

test('MpesaService.callback only accepts requests when MPESA_MODE is mock', async () => {
  require('reflect-metadata');
  const { Module, Global } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { JwtModule } = require('@nestjs/jwt');
  const { PaymentsModule } = require('../dist/src/payments/payments.module.js');
  const { PrismaService } = require('../dist/src/prisma.service.js');

  class FakeDbModule {}
  Global()(FakeDbModule);
  Module({
    providers: [{ provide: PrismaService, useValue: {} }],
    exports: [PrismaService],
  })(FakeDbModule);

  class TestPaymentsAppModule {}
  Module({
    imports: [FakeDbModule, JwtModule.register({ global: true }), PaymentsModule],
  })(TestPaymentsAppModule);

  const app = await NestFactory.create(TestPaymentsAppModule, { logger: false });
  const controller = app.get(Reflect.getMetadata('controllers', PaymentsModule)[0]);
  const prevMode = process.env.MPESA_MODE;
  try {
    process.env.MPESA_MODE = 'daraja';
    await assert.rejects(
      () => controller.callback({ checkoutRequestId: 'ws_1', resultCode: 0 }, 'a'.repeat(64)),
      (err) => err.status === 403,
    );
    process.env.MPESA_MODE = 'disabled';
    await assert.rejects(
      () => controller.callback({ checkoutRequestId: 'ws_1', resultCode: 0 }, 'a'.repeat(64)),
      (err) => err.status === 403,
    );
  } finally {
    if (prevMode === undefined) delete process.env.MPESA_MODE;
    else process.env.MPESA_MODE = prevMode;
    await app.close();
  }
});

test('docker-compose.prod.yml mounts persistent uploads volume while keeping rootfs read-only', () => {
  const repoRoot = join(__dirname, '..', '..');
  const prodRaw = readFileSync(join(repoRoot, 'docker-compose.prod.yml'), 'utf8');
  assert.match(prodRaw, /read_only:\s*true/);
  assert.match(prodRaw, /uploads:\/app\/uploads/);

  const tempDir = mkdtempSync(join(tmpdir(), 'stockpesa-prod-compose-'));
  try {
    const prodCopy = join(tempDir, 'docker-compose.prod.yml');
    const prodEnvDir = join(tempDir, 'backend');
    require('node:fs').mkdirSync(prodEnvDir);
    writeFileSync(join(prodEnvDir, '.env.production'), 'NODE_ENV=production\n');
    writeFileSync(prodCopy, prodRaw);
    const out = execFileSync('docker', ['compose', '-f', prodCopy, 'config'], { encoding: 'utf8' });
    assert.match(out, /target:\s*\/app\/uploads/);
    assert.match(out, /read_only:\s*true/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('docker-compose.yml binds loopback-only ports and refuses production, non-local CORS, or live Daraja env', () => {
  const repoRoot = join(__dirname, '..', '..');
  const devRaw = readFileSync(join(repoRoot, 'docker-compose.yml'), 'utf8');
  const tempDir = mkdtempSync(join(tmpdir(), 'stockpesa-dev-compose-'));
  try {
    const devCopy = join(tempDir, 'docker-compose.yml');
    const devEnvDir = join(tempDir, 'backend');
    require('node:fs').mkdirSync(devEnvDir);
    writeFileSync(join(devEnvDir, '.env'), 'MPESA_MODE=mock\n');
    writeFileSync(devCopy, devRaw);
    const out = execFileSync('docker', ['compose', '-f', devCopy, 'config'], { encoding: 'utf8' });
    assert.match(out, /host_ip:\s*127\.0\.0\.1/);

    const cmdMatch = out.match(/command:\s*\n\s*-\s*sh\s*\n\s*-\s*-c\s*\n\s*-\s*\|?\s*\n([\s\S]+?)\n\s{4}depends_on:/);
    assert.ok(cmdMatch, 'expected multiline api command in compose config output');
    const rawScript = cmdMatch[1]
      .split('\n')
      .map((line) => line.replace(/^\s{6}/, ''))
      .filter((line) => !line.trim().startsWith('npx prisma db push'))
      .join('\n')
      .replace(/\$\$/g, '$');

    execFileSync('sh', ['-c', rawScript], {
      env: { ...process.env, NODE_ENV: 'development', CORS_ORIGINS: 'http://localhost,http://127.0.0.1', MPESA_MODE: 'mock' },
      stdio: 'pipe',
    });

    assert.throws(() => {
      execFileSync('sh', ['-c', rawScript], {
        env: { ...process.env, NODE_ENV: 'production', CORS_ORIGINS: 'http://localhost', MPESA_MODE: 'mock' },
        stdio: 'pipe',
      });
    });
    assert.throws(() => {
      execFileSync('sh', ['-c', rawScript], {
        env: { ...process.env, NODE_ENV: 'development', CORS_ORIGINS: 'http://10.10.155.108', MPESA_MODE: 'mock' },
        stdio: 'pipe',
      });
    });
    assert.throws(() => {
      execFileSync('sh', ['-c', rawScript], {
        env: { ...process.env, NODE_ENV: 'development', CORS_ORIGINS: 'http://localhost', MPESA_MODE: 'daraja' },
        stdio: 'pipe',
      });
    });
    execFileSync('sh', ['-c', rawScript], {
      env: { ...process.env, NODE_ENV: 'development', CORS_ORIGINS: 'http://10.1.1.1', ALLOW_NON_LOCAL_DEV: 'true', MPESA_MODE: 'mock' },
      stdio: 'pipe',
    });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});
