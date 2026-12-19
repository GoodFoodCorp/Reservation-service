import { Connection } from 'mongoose';
import { DbService } from './db.service';

describe('DbService', () => {
  it('is connected only when readyState is 1', () => {
    expect(new DbService({ readyState: 1 } as Connection).isConnected()).toBe(true);
    expect(new DbService({ readyState: 0 } as Connection).isConnected()).toBe(false);
    expect(new DbService({ readyState: 2 } as Connection).isConnected()).toBe(false);
  });
});
