import { DEFAULT_SEATING_CAPACITY, DEFAULT_TIME_ZONE, RestaurantsClient } from './restaurants.client';

const reply = (status: number, body: unknown = {}) =>
  ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;

describe('RestaurantsClient', () => {
  let fetchMock: jest.SpyInstance;
  let client: RestaurantsClient;

  beforeEach(() => {
    process.env.FRANCHISE_SERVICE_URL = 'http://franchise.test/';
    fetchMock = jest.spyOn(global, 'fetch');
    client = new RestaurantsClient();
    jest.spyOn(client['logger'], 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('reads the restaurant from the public API of franchise-service', async () => {
    fetchMock.mockResolvedValue(reply(200, { isActive: true, seatingCapacity: 12, timeZone: 'Europe/Lisbon' }));

    await expect(client.get('r 1')).resolves.toEqual({ isActive: true, seatingCapacity: 12, timeZone: 'Europe/Lisbon' });
    expect(fetchMock.mock.calls[0][0]).toBe('http://franchise.test/api/restaurants/r%201');
  });

  it('fills in the capacity and time zone a restaurant does not give', async () => {
    fetchMock.mockResolvedValue(reply(200, { isActive: false }));

    await expect(client.get('r1')).resolves.toEqual({
      isActive: false,
      seatingCapacity: DEFAULT_SEATING_CAPACITY,
      timeZone: DEFAULT_TIME_ZONE,
    });
  });

  it('asks franchise-service once per restaurant within the cache lifetime', async () => {
    fetchMock.mockResolvedValue(reply(200, { isActive: true }));

    await client.get('r1');
    await client.get('r1');
    await client.get('r2');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again once the cached answer is too old', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    fetchMock.mockResolvedValue(reply(200, { isActive: true }));
    await client.get('r1');

    now.mockReturnValue(1_000 + 5 * 60 * 1000 + 1);
    await client.get('r1');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([404, 400])('returns null for a restaurant answered with %s, and remembers it', async (status) => {
    fetchMock.mockResolvedValue(reply(status));

    await expect(client.get('nope')).resolves.toBeNull();
    await expect(client.get('nope')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an error status', () => fetchMock.mockResolvedValue(reply(503))],
    ['a network failure', () => fetchMock.mockRejectedValue(new TypeError('fetch failed'))],
    ['a timeout', () => fetchMock.mockRejectedValue(new DOMException('timed out', 'TimeoutError'))],
  ])('keeps bookings working on %s: defaults, and not cached', async (_name, arrange) => {
    arrange();

    await expect(client.get('r1')).resolves.toEqual({
      isActive: true,
      seatingCapacity: DEFAULT_SEATING_CAPACITY,
      timeZone: DEFAULT_TIME_ZONE,
    });
    fetchMock.mockResolvedValue(reply(200, { isActive: true, seatingCapacity: 8 }));
    await expect(client.get('r1')).resolves.toMatchObject({ seatingCapacity: 8 });
  });
});
