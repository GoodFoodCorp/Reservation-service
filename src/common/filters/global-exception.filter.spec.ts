import { ArgumentsHost, BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { DomainError } from '../errors';
import { GlobalExceptionFilter } from './global-exception.filter';

function run(exception: unknown) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const res = { status, getHeader: () => 'req-1' };
  const host = {
    switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({ method: 'GET', url: '/x' }) }),
  } as unknown as ArgumentsHost;
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  new GlobalExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0][0] as number, body: json.mock.calls[0][0] as Record<string, unknown> };
}

describe('GlobalExceptionFilter', () => {
  it.each([
    ['validation', DomainError.validation('bad'), 400],
    ['not found', DomainError.notFound('missing'), 404],
    ['forbidden', DomainError.forbidden('no'), 403],
    ['conflict', DomainError.conflict('full'), 409],
  ])('maps a %s domain error to its HTTP status', (_name, error, expected) => {
    const { status, body } = run(error);
    expect(status).toBe(expected);
    expect(body).toEqual({ error: error.message, request_id: 'req-1' });
  });

  it('keeps the status and message of a Nest HTTP exception', () => {
    expect(run(new NotFoundException('gone'))).toMatchObject({ status: 404, body: { error: 'gone' } });
  });

  it('exposes the validation messages of a rejected body', () => {
    const { status, body } = run(new BadRequestException(['partySize must not be greater than 20']));
    expect(status).toBe(400);
    expect(body.error).toEqual(['partySize must not be greater than 20']);
  });

  it('hides the detail of an unexpected error', () => {
    const { status, body } = run(new Error('db password is hunter2'));
    expect(status).toBe(500);
    expect(body).toEqual({ error: 'internal server error', request_id: 'req-1' });
  });
});
