import { CallHandler, ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { RequestIdInterceptor } from './request-id.interceptor';

function run(headers: Record<string, string>) {
  const req = { headers: { ...headers } };
  const setHeader = jest.fn();
  const context = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => ({ setHeader }) }) } as unknown as ExecutionContext;
  const next = { handle: jest.fn(() => of('done')) } as unknown as CallHandler;
  new RequestIdInterceptor().intercept(context, next);
  return { req, setHeader, next };
}

describe('RequestIdInterceptor', () => {
  it('keeps the correlation id of the caller and echoes it', () => {
    const { req, setHeader, next } = run({ 'x-request-id': 'abc-123' });
    expect(req.headers['x-request-id']).toBe('abc-123');
    expect(setHeader).toHaveBeenCalledWith('X-Request-ID', 'abc-123');
    expect(next.handle).toHaveBeenCalled();
  });

  it('creates one when the caller sent none', () => {
    const { req, setHeader } = run({});
    expect(req.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(setHeader).toHaveBeenCalledWith('X-Request-ID', req.headers['x-request-id']);
  });
});
