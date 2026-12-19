import { ExecutionContext, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import * as jwt from 'jsonwebtoken';
import { ROLES_KEY } from '../auth.util';
import { JwtAuthGuard } from './jwt-auth.guard';
import { RolesGuard } from './roles.guard';

const SECRET = 'test-secret-long-enough-for-hs256-signing';

const token = (claims: Record<string, unknown> = {}) =>
  jwt.sign(
    { sub: 'u1', typ: 'access', iss: 'goodfood-auth', aud: 'goodfood-api', role_slugs: ['USER'], tenant_id: 't1', ...claims },
    SECRET,
    { algorithm: 'HS256', expiresIn: 60 },
  );

const contextOf = (req: Record<string, unknown>, handler: object = {}, cls: object = {}) =>
  ({
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => handler,
    getClass: () => cls,
  }) as unknown as ExecutionContext;

describe('JwtAuthGuard', () => {
  const guard = new JwtAuthGuard();
  beforeAll(() => {
    process.env.JWT_SECRET = SECRET;
  });

  it('puts the actor on the request for a Bearer token', () => {
    const req: Record<string, unknown> = { headers: { authorization: `Bearer ${token()}` } };
    expect(guard.canActivate(contextOf(req))).toBe(true);
    expect(req.actor).toMatchObject({ userId: 'u1', tenantId: 't1', roles: ['user'] });
  });

  it('also reads the auth_token cookie of the web client', () => {
    const req: Record<string, unknown> = { headers: { cookie: `theme=dark; auth_token=${token()}` } };
    expect(guard.canActivate(contextOf(req))).toBe(true);
    expect((req.actor as { userId: string }).userId).toBe('u1');
  });

  it('refuses a request without a token', () => {
    expect(() => guard.canActivate(contextOf({ headers: {} }))).toThrow(new UnauthorizedException('missing authentication token'));
  });

  it.each([
    ['garbage', 'not-a-jwt'],
    ['a refresh token', token({ typ: 'refresh' })],
    ['another audience', token({ aud: 'elsewhere' })],
  ])('refuses %s', (_name, bad) => {
    expect(() => guard.canActivate(contextOf({ headers: { authorization: `Bearer ${bad}` } }))).toThrow(
      new UnauthorizedException('invalid or expired token'),
    );
  });
});

describe('RolesGuard', () => {
  const reflectorWith = (roles?: string[]) =>
    ({ getAllAndOverride: (key: string) => (key === ROLES_KEY ? roles : undefined) }) as unknown as Reflector;

  it('lets everyone through a route without @Roles', () => {
    expect(new RolesGuard(reflectorWith()).canActivate(contextOf({}))).toBe(true);
    expect(new RolesGuard(reflectorWith([])).canActivate(contextOf({}))).toBe(true);
  });

  it('lets in an actor holding one of the required roles', () => {
    const ctx = contextOf({ actor: { roles: ['manager'] } });
    expect(new RolesGuard(reflectorWith(['manager', 'admin'])).canActivate(ctx)).toBe(true);
  });

  it('refuses an actor without the role, and an unauthenticated one', () => {
    const guard = new RolesGuard(reflectorWith(['manager', 'admin']));
    expect(() => guard.canActivate(contextOf({ actor: { roles: ['user'] } }))).toThrow(ForbiddenException);
    expect(() => guard.canActivate(contextOf({}))).toThrow(ForbiddenException);
  });
});
