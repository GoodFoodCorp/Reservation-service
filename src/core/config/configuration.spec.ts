import { loadConfig } from './configuration';

describe('loadConfig', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('throws when JWT_SECRET is missing', () => {
    delete process.env.JWT_SECRET;
    expect(() => loadConfig()).toThrow('JWT_SECRET is required');
  });

  it('applies defaults', () => {
    process.env.JWT_SECRET = 's3cret';
    delete process.env.PORT;
    delete process.env.LOG_LEVEL;
    delete process.env.MONGODB_URI;
    expect(loadConfig()).toEqual({
      port: 8088,
      logLevel: 'info',
      mongoUri: 'mongodb://localhost:27018/reservation_db',
      jwtSecret: 's3cret',
    });
  });

  it('reads values from the environment', () => {
    process.env.JWT_SECRET = 'abc';
    process.env.PORT = '9000';
    process.env.LOG_LEVEL = 'debug';
    process.env.MONGODB_URI = 'mongodb://db/x';
    expect(loadConfig()).toEqual({ port: 9000, logLevel: 'debug', mongoUri: 'mongodb://db/x', jwtSecret: 'abc' });
  });
});
