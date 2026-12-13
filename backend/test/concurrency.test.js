const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac, randomUUID } = require('node:crypto');

const databaseUrl = process.env.DATABASE_URL_TEST;

test('Concurrency: concurrent sales for last unit should not oversell', {
  skip: !databaseUrl,
}, async () => {
  const parsed = new URL(databaseUrl);
  if (!/test/i.test(parsed.pathname)) {
    throw new Error('DATABASE_URL_TEST must point to a database whose name contains "test"');
  }

  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.MPESA_MODE = 'mock';
  process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-which-is-long-enough';
  process.env.JWT_REFRESH_SECRET = 'integration-test-refresh-secret-which-is-long-enough';
  process.env.MPESA_CALLBACK_SECRET = 'integration-test-mpesa-callback-secret';
  process.env.DISCOUNT_REASON_THRESHOLD_PERCENT = '10';

  require('reflect-metadata');
  const { ValidationPipe } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/src/app.module.js');
  const { PrismaService } = require('../dist/src/prisma.service.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.getHttpAdapter().getInstance().use((req, _res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) req.url = req.url.slice(7) || '/';
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const origin = `http://127.0.0.1:${address.port}`;

  const call = async (path, options = {}) => {
    const headers = { 'content-type': 'application/json', ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.key ? { 'idempotency-key': options.key } : {}), ...(options.headers ?? {}) };
    const response = await fetch(`${origin}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = await response.json();
    return { status: response.status, data };
  };

  const register = async (label) => {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const result = await call('/auth/register', {
      method: 'POST',
      body: {
        businessName: `Concurrency Shop ${label}`,
        businessType: 'retail shop',
        fullName: `Concurrency Owner ${label}`,
        phone: `07${suffix.slice(-8)}`,
        email: `concurrency-${label}-${suffix}@example.test`,
        password: 'Concurrency123!',
        acceptedTerms: true,
        termsVersion: '1.0',
      },
    });
    assert.equal(result.status, 201);
    return result.data.accessToken;
  };

  try {
    const owner = await register('concurrent');

    // Create a product with 1 unit in stock
    const product = await call('/products', {
      method: 'POST', token: owner,
      body: { name: 'Last Unit Product', sku: 'LAST-UNIT', unit: 'piece', buyingPrice: 5, sellingPrice: 10, minStock: 0 },
    });
    assert.equal(product.status, 201);

    // Add 1 unit to stock
    const intake = await call('/stock/intake', {
      method: 'POST', token: owner, key: 'last-unit-intake',
      body: { productId: product.data.id, quantity: 1, unitCost: 5 },
    });
    assert.equal(intake.status, 201);

    // Attempt two concurrent sales for the last unit
    const saleBody = { items: [{ productId: product.data.id, quantity: 1 }], method: 'CASH', amountPaid: 10 };
    
    const [sale1, sale2] = await Promise.all([
      call('/sales', { method: 'POST', token: owner, key: 'concurrent-sale-1', body: saleBody }),
      call('/sales', { method: 'POST', token: owner, key: 'concurrent-sale-2', body: saleBody }),
    ]);

    // One should succeed, one should fail with insufficient stock
    const statuses = [sale1.status, sale2.status].sort();
    assert.deepEqual(statuses, [201, 422]);
    
    // The failed one should mention insufficient stock
    const failed = sale1.status === 422 ? sale1 : sale2;
    assert.ok(failed.data.message?.includes('stock') || failed.data.message?.includes('Insufficient'));

    // Verify final stock is 0
    const finalStock = await call(`/products/${product.data.id}`, { token: owner });
    assert.equal(Number(finalStock.data.quantity), 0);

    // Verify only one sale was created
    const sales = await call('/sales', { token: owner });
    assert.equal(sales.data.length, 1);
  } finally {
    await app.close();
  }
});

test('Concurrency: credit limit overrun should be prevented', {
  skip: !databaseUrl,
}, async () => {
  const parsed = new URL(databaseUrl);
  if (!/test/i.test(parsed.pathname)) {
    throw new Error('DATABASE_URL_TEST must point to a database whose name contains "test"');
  }

  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.MPESA_MODE = 'mock';
  process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-which-is-long-enough';
  process.env.JWT_REFRESH_SECRET = 'integration-test-refresh-secret-which-is-long-enough';
  process.env.MPESA_CALLBACK_SECRET = 'integration-test-mpesa-callback-secret';
  process.env.DISCOUNT_REASON_THRESHOLD_PERCENT = '10';

  require('reflect-metadata');
  const { ValidationPipe } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/src/app.module.js');
  const { PrismaService } = require('../dist/src/prisma.service.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.getHttpAdapter().getInstance().use((req, _res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) req.url = req.url.slice(7) || '/';
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const origin = `http://127.0.0.1:${address.port}`;

  const call = async (path, options = {}) => {
    const headers = { 'content-type': 'application/json', ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.key ? { 'idempotency-key': options.key } : {}), ...(options.headers ?? {}) };
    const response = await fetch(`${origin}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = await response.json();
    return { status: response.status, data };
  };

  const register = async (label) => {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const result = await call('/auth/register', {
      method: 'POST',
      body: {
        businessName: `Credit Limit Shop ${label}`,
        businessType: 'retail shop',
        fullName: `Credit Limit Owner ${label}`,
        phone: `07${suffix.slice(-8)}`,
        email: `creditlimit-${label}-${suffix}@example.test`,
        password: 'CreditLimit123!',
        acceptedTerms: true,
        termsVersion: '1.0',
      },
    });
    assert.equal(result.status, 201);
    return result.data.accessToken;
  };

  try {
    const owner = await register('creditlimit');

    // Create a customer with credit limit
    const customer = await call('/customers', {
      method: 'POST', token: owner,
      body: { name: 'Credit Customer', phone: '0712345678', creditLimit: 100 },
    });
    assert.equal(customer.status, 201);

    // Create a product
    const product = await call('/products', {
      method: 'POST', token: owner,
      body: { name: 'Credit Product', sku: 'CREDIT-1', unit: 'piece', buyingPrice: 5, sellingPrice: 60, minStock: 0 },
    });
    assert.equal(product.status, 201);

    // Add stock
    const intake = await call('/stock/intake', {
      method: 'POST', token: owner, key: 'credit-intake',
      body: { productId: product.data.id, quantity: 10, unitCost: 5 },
    });
    assert.equal(intake.status, 201);

    // First sale: 60 (balance = 60, under limit of 100)
    const sale1 = await call('/sales', {
      method: 'POST', token: owner, key: 'credit-sale-1',
      body: { items: [{ productId: product.data.id, quantity: 1 }], method: 'CREDIT', amountPaid: 0, customerId: customer.data.id },
    });
    assert.equal(sale1.status, 201);

    // Second concurrent sale attempt: another 60 would exceed credit limit (120 > 100)
    const saleBody = { items: [{ productId: product.data.id, quantity: 1 }], method: 'CREDIT', amountPaid: 0, customerId: customer.data.id };
    
    const [sale2, sale3] = await Promise.all([
      call('/sales', { method: 'POST', token: owner, key: 'credit-sale-2', body: saleBody }),
      call('/sales', { method: 'POST', token: owner, key: 'credit-sale-3', body: saleBody }),
    ]);

    // At most one should succeed (the first one that acquires the lock)
    const successCount = [sale2, sale3].filter(s => s.status === 201).length;
    assert.ok(successCount <= 1, `Expected at most 1 success, got ${successCount}`);

    // Verify customer balance doesn't exceed credit limit
    const finalCustomer = await call(`/customers/${customer.data.id}`, { token: owner });
    assert.ok(Number(finalCustomer.data.balance) <= 100, `Balance ${finalCustomer.data.balance} exceeds credit limit 100`);
  } finally {
    await app.close();
  }
});

test('Returns: cannot exceed sold quantity', {
  skip: !databaseUrl,
}, async () => {
  const parsed = new URL(databaseUrl);
  if (!/test/i.test(parsed.pathname)) {
    throw new Error('DATABASE_URL_TEST must point to a database whose name contains "test"');
  }

  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.MPESA_MODE = 'mock';
  process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-which-is-long-enough';
  process.env.JWT_REFRESH_SECRET = 'integration-test-refresh-secret-which-is-long-enough';
  process.env.MPESA_CALLBACK_SECRET = 'integration-test-mpesa-callback-secret';
  process.env.DISCOUNT_REASON_THRESHOLD_PERCENT = '10';

  require('reflect-metadata');
  const { ValidationPipe } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/src/app.module.js');
  const { PrismaService } = require('../dist/src/prisma.service.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.getHttpAdapter().getInstance().use((req, _res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) req.url = req.url.slice(7) || '/';
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const origin = `http://127.0.0.1:${address.port}`;

  const call = async (path, options = {}) => {
    const headers = { 'content-type': 'application/json', ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.key ? { 'idempotency-key': options.key } : {}), ...(options.headers ?? {}) };
    const response = await fetch(`${origin}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = await response.json();
    return { status: response.status, data };
  };

  const register = async (label) => {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const result = await call('/auth/register', {
      method: 'POST',
      body: {
        businessName: `Returns Shop ${label}`,
        businessType: 'retail shop',
        fullName: `Returns Owner ${label}`,
        phone: `07${suffix.slice(-8)}`,
        email: `returns-${label}-${suffix}@example.test`,
        password: 'Returns123!',
        acceptedTerms: true,
        termsVersion: '1.0',
      },
    });
    assert.equal(result.status, 201);
    return result.data.accessToken;
  };

  try {
    const owner = await register('returns');

    // Create a product
    const product = await call('/products', {
      method: 'POST', token: owner,
      body: { name: 'Return Product', sku: 'RETURN-1', unit: 'piece', buyingPrice: 5, sellingPrice: 10, minStock: 0 },
    });
    assert.equal(product.status, 201);

    // Add stock
    const intake = await call('/stock/intake', {
      method: 'POST', token: owner, key: 'return-intake',
      body: { productId: product.data.id, quantity: 5, unitCost: 5 },
    });
    assert.equal(intake.status, 201);

    // Create a sale for 2 units
    const sale = await call('/sales', {
      method: 'POST', token: owner, key: 'return-sale',
      body: { items: [{ productId: product.data.id, quantity: 2 }], method: 'CASH', amountPaid: 20 },
    });
    assert.equal(sale.status, 201);

    // Try to return 3 units (exceeds sold quantity of 2)
    const returnResult = await call(`/sales/${sale.data.id}/returns`, {
      method: 'POST', token: owner, key: 'return-exceed',
      body: { items: [{ saleItemId: sale.data.items[0].id, quantity: 3 }], reason: 'Exceed test', refundAmount: 30, restock: true },
    });

    assert.equal(returnResult.status, 400);
    assert.ok(returnResult.data.message?.includes('remain eligible') || returnResult.data.message?.includes('exceed'));
  } finally {
    await app.close();
  }
});

test('Returns: double refund protection via idempotency key', {
  skip: !databaseUrl,
}, async () => {
  const parsed = new URL(databaseUrl);
  if (!/test/i.test(parsed.pathname)) {
    throw new Error('DATABASE_URL_TEST must point to a database whose name contains "test"');
  }

  process.env.DATABASE_URL = databaseUrl;
  process.env.NODE_ENV = 'test';
  process.env.MPESA_MODE = 'mock';
  process.env.JWT_ACCESS_SECRET = 'integration-test-access-secret-which-is-long-enough';
  process.env.JWT_REFRESH_SECRET = 'integration-test-refresh-secret-which-is-long-enough';
  process.env.MPESA_CALLBACK_SECRET = 'integration-test-mpesa-callback-secret';
  process.env.DISCOUNT_REASON_THRESHOLD_PERCENT = '10';

  require('reflect-metadata');
  const { ValidationPipe } = require('@nestjs/common');
  const { NestFactory } = require('@nestjs/core');
  const { AppModule } = require('../dist/src/app.module.js');
  const { PrismaService } = require('../dist/src/prisma.service.js');
  const app = await NestFactory.create(AppModule, { logger: false });
  app.getHttpAdapter().getInstance().use((req, _res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/')) req.url = req.url.slice(7) || '/';
    next();
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  const origin = `http://127.0.0.1:${address.port}`;

  const call = async (path, options = {}) => {
    const headers = { 'content-type': 'application/json', ...(options.token ? { authorization: `Bearer ${options.token}` } : {}), ...(options.key ? { 'idempotency-key': options.key } : {}), ...(options.headers ?? {}) };
    const response = await fetch(`${origin}${path}`, {
      method: options.method ?? 'GET',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const data = await response.json();
    return { status: response.status, data };
  };

  const register = async (label) => {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
    const result = await call('/auth/register', {
      method: 'POST',
      body: {
        businessName: `Double Refund Shop ${label}`,
        businessType: 'retail shop',
        fullName: `Double Refund Owner ${label}`,
        phone: `07${suffix.slice(-8)}`,
        email: `doublerefund-${label}-${suffix}@example.test`,
        password: 'DoubleRefund123!',
        acceptedTerms: true,
        termsVersion: '1.0',
      },
    });
    assert.equal(result.status, 201);
    return result.data.accessToken;
  };

  try {
    const owner = await register('doublerefund');

    // Create a product
    const product = await call('/products', {
      method: 'POST', token: owner,
      body: { name: 'Double Refund Product', sku: 'DR-1', unit: 'piece', buyingPrice: 5, sellingPrice: 10, minStock: 0 },
    });
    assert.equal(product.status, 201);

    // Add stock
    const intake = await call('/stock/intake', {
      method: 'POST', token: owner, key: 'dr-intake',
      body: { productId: product.data.id, quantity: 5, unitCost: 5 },
    });
    assert.equal(intake.status, 201);

    // Create a sale for 2 units
    const sale = await call('/sales', {
      method: 'POST', token: owner, key: 'dr-sale',
      body: { items: [{ productId: product.data.id, quantity: 2 }], method: 'CASH', amountPaid: 20 },
    });
    assert.equal(sale.status, 201);

    // First return with idempotency key
    const return1 = await call(`/sales/${sale.data.id}/returns`, {
      method: 'POST', token: owner, key: 'dr-return-key',
      body: { items: [{ saleItemId: sale.data.items[0].id, quantity: 1 }], reason: 'First return', refundAmount: 10, restock: true },
    });
    assert.equal(return1.status, 201);

    // Second return with same idempotency key and same payload should be replayed
    const return2 = await call(`/sales/${sale.data.id}/returns`, {
      method: 'POST', token: owner, key: 'dr-return-key',
      body: { items: [{ saleItemId: sale.data.items[0].id, quantity: 1 }], reason: 'First return', refundAmount: 10, restock: true },
    });
    assert.equal(return2.status, 201);
    assert.equal(return2.data.replayed, true);

    // Third return with same idempotency key but different payload should fail
    const return3 = await call(`/sales/${sale.data.id}/returns`, {
      method: 'POST', token: owner, key: 'dr-return-key',
      body: { items: [{ saleItemId: sale.data.items[0].id, quantity: 2 }], reason: 'Different return', refundAmount: 20, restock: true },
    });
    assert.equal(return3.status, 409);
    assert.ok(return3.data.message?.includes('Idempotency-Key') || return3.data.message?.includes('different'));
  } finally {
    await app.close();
  }
});