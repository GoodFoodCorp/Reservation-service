import mongoose, { Model } from 'mongoose';
import { MongooseReservationRepository } from './reservations.repository';
import { ReservationDocument, ReservationSchema, ReservationStatus } from './entities/reservation.schema';

/**
 * Runs against a real MongoDB:
 *   MONGO_TEST_URI=mongodb://localhost:27099/reservation_it npm run test:int
 */
const uri = process.env.MONGO_TEST_URI;
const describeIfMongo = uri ? describe : describe.skip;

describeIfMongo('MongooseReservationRepository (MongoDB)', () => {
  let repo: MongooseReservationRepository;
  let reservations: Model<ReservationDocument>;

  beforeAll(async () => {
    await mongoose.connect(uri as string);
    await mongoose.connection.dropDatabase();
    reservations = mongoose.model('Reservation', ReservationSchema) as unknown as Model<ReservationDocument>;
    repo = new MongooseReservationRepository(reservations, mongoose.connection);
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });

  const slot = (minute: number) => {
    const start = new Date(Date.UTC(2030, 0, 1, 18, minute));
    return { restaurantId: 'resto-it', start, end: new Date(start.getTime() + 30 * 60_000) };
  };

  it('never oversells the last covers, even under concurrent bookings', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => repo.reserveCovers(slot(0), 4, 10)));

    expect(results.filter(Boolean)).toHaveLength(2); // 2 × 4 covers fit in 10, a third would not
  });

  it('starts the ledger from reservations made before it existed, and releases covers', async () => {
    await reservations.create({
      restaurantId: 'resto-it',
      customerId: 'c1',
      customerName: 'Legacy',
      partySize: 8,
      reservationAt: new Date(Date.UTC(2030, 0, 1, 18, 30)),
      status: ReservationStatus.Confirmed,
    });

    expect(await repo.reserveCovers(slot(30), 4, 10)).toBe(false);
    expect(await repo.reserveCovers(slot(30), 2, 10)).toBe(true);
    await repo.releaseCovers(slot(30), 2);
    expect(await repo.reserveCovers(slot(30), 2, 10)).toBe(true);
  });

  it('anonymises every booking of one customer and keeps the figures', async () => {
    const at = new Date(Date.UTC(2030, 5, 1, 19, 0));
    const booking = { restaurantId: 'resto-erase', partySize: 3, reservationAt: at, phone: '0601020304', notes: 'allergie' };
    await reservations.create({ ...booking, customerId: 'gone', customerName: 'Marie Dupont' });
    await reservations.create({ ...booking, customerId: 'gone', customerName: 'Marie D.' });
    await reservations.create({ ...booking, customerId: 'other', customerName: 'Paul Martin' });

    await expect(repo.anonymizeCustomer('gone')).resolves.toBe(2);

    const rows = await reservations.find({ restaurantId: 'resto-erase' }).lean().exec();
    const erased = rows.filter((r) => r.customerName === 'Compte supprimé');
    expect(erased).toHaveLength(2);
    for (const r of erased) {
      expect([r.customerId, r.phone, r.notes, r.partySize]).toEqual(['deleted', '', '', 3]);
      expect(r.reservationAt).toEqual(at);
    }
    expect(rows.find((r) => r.customerId === 'other')).toMatchObject({ customerName: 'Paul Martin', phone: '0601020304' });
    await expect(repo.anonymizeCustomer('gone')).resolves.toBe(0);
  });
});
