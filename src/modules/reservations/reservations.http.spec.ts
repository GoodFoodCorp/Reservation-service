/**
 * The HTTP layer of reservation-service: real controller, guards, validation pipe and
 * exception filter (as wired in main.ts), with the business service mocked.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as jwt from 'jsonwebtoken';
import { DomainError } from '../../common/errors';
import { GlobalExceptionFilter } from '../../common/filters/global-exception.filter';
import { InternalReservationsController } from './internal.controller';
import { ReservationsController } from './reservations.controller';
import { ReservationsService } from './reservations.service';

const SECRET = 'test-secret-long-enough-for-hs256-signing';
const bearer = (roles: string[], extra: Record<string, unknown> = {}) =>
  `Bearer ${jwt.sign(
    { sub: 'u1', typ: 'access', iss: 'goodfood-auth', aud: 'goodfood-api', role_slugs: roles, tenant_id: 'r1', ...extra },
    SECRET,
    { algorithm: 'HS256', expiresIn: 60 },
  )}`;

const valid = {
  restaurantId: '11111111-1111-1111-1111-111111111111',
  customerName: 'Marie Dupont',
  partySize: 4,
  reservationAt: '2026-08-01T19:30:00.000Z',
};

describe('reservations HTTP layer', () => {
  let app: INestApplication;
  let base: string;
  const service = {
    create: jest.fn(),
    listMine: jest.fn(),
    listForRestaurant: jest.fn(),
    getAvailability: jest.fn(),
    getById: jest.fn(),
    updateStatus: jest.fn(),
    cancelMine: jest.fn(),
    anonymizeCustomer: jest.fn(),
  };

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    const module = await Test.createTestingModule({
      controllers: [ReservationsController, InternalReservationsController],
      providers: [{ provide: ReservationsService, useValue: service }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.listen(0);
    base = (await app.getUrl()).replace('[::1]', 'localhost');
  });
  afterAll(() => app.close());
  beforeEach(() => jest.resetAllMocks());

  const call = (method: string, path: string, auth?: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { ...(auth ? { Authorization: auth } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });

  describe('DELETE /internal/customers/:userId', () => {
    const erase = (key?: string) =>
      fetch(`${base}/internal/customers/u1`, { method: 'DELETE', headers: key ? { 'X-Service-Key': key } : {} });

    afterEach(() => delete process.env.SERVICE_API_KEY);

    it('anonymises the customer for a caller holding the service key', async () => {
      process.env.SERVICE_API_KEY = 'service-key-for-tests';
      service.anonymizeCustomer.mockResolvedValue(2);

      const res = await erase('service-key-for-tests');

      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toEqual({ anonymized: 2 });
      expect(service.anonymizeCustomer).toHaveBeenCalledWith('u1');
    });

    it('refuses a missing or wrong key, and a user token', async () => {
      process.env.SERVICE_API_KEY = 'service-key-for-tests';

      expect((await erase()).status).toBe(401);
      expect((await erase('wrong')).status).toBe(401);
      expect((await call('DELETE', '/internal/customers/u1', bearer(['admin']))).status).toBe(401);
      expect(service.anonymizeCustomer).not.toHaveBeenCalled();
    });

    it('refuses everyone when no key is configured', async () => {
      expect((await erase('')).status).toBe(401);
      expect((await erase('anything')).status).toBe(401);
      expect(service.anonymizeCustomer).not.toHaveBeenCalled();
    });
  });

  it('requires a token on every route', async () => {
    for (const [method, path] of [
      ['POST', '/api/reservations'],
      ['GET', '/api/reservations/mine'],
      ['GET', '/api/reservations/restaurant'],
      ['GET', '/api/reservations/availability'],
      ['GET', '/api/reservations/abc'],
      ['PATCH', '/api/reservations/abc/status'],
      ['PATCH', '/api/reservations/abc/cancel'],
    ]) {
      expect((await call(method, path)).status).toBe(401);
    }
  });

  it('lets a customer book, with the authenticated actor', async () => {
    service.create.mockResolvedValue({ id: 'res-1' });

    const res = await call('POST', '/api/reservations', bearer(['user']), valid);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'res-1' });
    expect(service.create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', roles: ['user'] }), expect.objectContaining(valid));
  });

  it('keeps booking for customers: a manager is refused', async () => {
    const res = await call('POST', '/api/reservations', bearer(['manager']), valid);
    expect(res.status).toBe(403);
    expect(service.create).not.toHaveBeenCalled();
  });

  it.each([
    ['a party of 21', { partySize: 21 }],
    ['an empty party', { partySize: 0 }],
    ['a fractional party', { partySize: 2.5 }],
    ['a date that is not a date', { reservationAt: 'tomorrow evening' }],
    ['no name', { customerName: '' }],
  ])('rejects %s before any business logic', async (_name, patch) => {
    const res = await call('POST', '/api/reservations', bearer(['user']), { ...valid, ...patch });
    expect(res.status).toBe(400);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('drops fields the API does not define (whitelist)', async () => {
    service.create.mockResolvedValue({});
    await call('POST', '/api/reservations', bearer(['user']), { ...valid, status: 'SEATED', customerId: 'someone-else' });

    const dto = service.create.mock.calls[0][1];
    expect(dto).not.toHaveProperty('status');
    expect(dto).not.toHaveProperty('customerId');
  });

  it('turns a domain error into its status and JSON body', async () => {
    service.create.mockRejectedValue(DomainError.conflict('slot is full'));

    const res = await call('POST', '/api/reservations', bearer(['user']), valid);

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'slot is full' });
  });

  it('parses pagination, ignoring nonsense', async () => {
    service.listMine.mockResolvedValue([]);

    await call('GET', '/api/reservations/mine?limit=10&offset=20', bearer(['user']));
    await call('GET', '/api/reservations/mine?limit=abc&offset=-5', bearer(['user']));

    expect(service.listMine.mock.calls[0][1]).toEqual({ limit: 10, offset: 20 });
    expect(service.listMine.mock.calls[1][1]).toEqual({ limit: expect.any(Number), offset: 0 });
  });

  it('reserves the restaurant list and status changes to manager and admin', async () => {
    service.listForRestaurant.mockResolvedValue([]);
    service.updateStatus.mockResolvedValue({ id: 'res-1', status: 'CONFIRMED' });

    expect((await call('GET', '/api/reservations/restaurant', bearer(['user']))).status).toBe(403);
    expect((await call('PATCH', '/api/reservations/res-1/status', bearer(['user']), { status: 'CONFIRMED' })).status).toBe(403);
    expect((await call('GET', '/api/reservations/restaurant?status=PENDING', bearer(['manager']))).status).toBe(200);
    expect(service.listForRestaurant.mock.calls[0][2]).toBe('PENDING');
    expect((await call('PATCH', '/api/reservations/res-1/status', bearer(['admin']), { status: 'CONFIRMED' })).status).toBe(200);
  });

  it('refuses an unknown status', async () => {
    const res = await call('PATCH', '/api/reservations/res-1/status', bearer(['manager']), { status: 'TELEPORTED' });
    expect(res.status).toBe(400);
    expect(service.updateStatus).not.toHaveBeenCalled();
  });

  it('lets only a customer cancel through the customer route', async () => {
    service.cancelMine.mockResolvedValue({ id: 'res-1', status: 'CANCELLED' });

    expect((await call('PATCH', '/api/reservations/res-1/cancel', bearer(['manager']))).status).toBe(403);
    expect((await call('PATCH', '/api/reservations/res-1/cancel', bearer(['user']))).status).toBe(200);
  });

  it('serves availability to any authenticated caller', async () => {
    service.getAvailability.mockResolvedValue([{ slot: '19:00', remaining: 8 }]);

    const res = await call('GET', '/api/reservations/availability?restaurantId=r1&date=2026-08-01', bearer(['user']));

    expect(await res.json()).toEqual([{ slot: '19:00', remaining: 8 }]);
    expect(service.getAvailability).toHaveBeenCalledWith('r1', '2026-08-01');
  });
});
