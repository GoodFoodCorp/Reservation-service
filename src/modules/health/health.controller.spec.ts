import { ServiceUnavailableException } from '@nestjs/common';
import { DbService } from '../../core/db/db.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const controller = (connected: boolean) => new HealthController({ isConnected: () => connected } as unknown as DbService);

  it('is alive whatever the database does', () => {
    expect(controller(false).healthz()).toEqual({ status: 'ok' });
  });

  it('is ready only when MongoDB is connected', () => {
    expect(controller(true).readyz()).toEqual({ status: 'ready' });
    expect(() => controller(false).readyz()).toThrow(ServiceUnavailableException);
  });
});
