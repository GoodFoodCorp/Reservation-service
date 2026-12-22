import { Connection, Model } from 'mongoose';
import { MongooseReservationRepository, SEAT_HOLDING_STATUSES } from './reservations.repository';
import { ReservationDocument, ReservationStatus } from './entities/reservation.schema';

const slot = {
  restaurantId: 'r1',
  start: new Date('2030-01-01T18:00:00.000Z'),
  end: new Date('2030-01-01T18:30:00.000Z'),
};
const KEY = 'r1:2030-01-01T18:00:00.000Z';

function chain(result: unknown) {
  const c: Record<string, jest.Mock> = {};
  for (const m of ['sort', 'skip', 'limit']) c[m] = jest.fn(() => c);
  c.exec = jest.fn().mockResolvedValue(result);
  return c;
}

describe('MongooseReservationRepository', () => {
  let model: { create: jest.Mock; findById: jest.Mock; find: jest.Mock; aggregate: jest.Mock; findOneAndUpdate: jest.Mock };
  let slots: { findOneAndUpdate: jest.Mock; findOne: jest.Mock; insertOne: jest.Mock; updateOne: jest.Mock };
  let repo: MongooseReservationRepository;

  beforeEach(() => {
    model = {
      create: jest.fn(),
      findById: jest.fn(),
      find: jest.fn(),
      aggregate: jest.fn(),
      findOneAndUpdate: jest.fn(),
    };
    slots = { findOneAndUpdate: jest.fn(), findOne: jest.fn(), insertOne: jest.fn(), updateOne: jest.fn() };
    const connection = { collection: jest.fn().mockReturnValue(slots) } as unknown as Connection;
    repo = new MongooseReservationRepository(model as unknown as Model<ReservationDocument>, connection);
  });

  it('create delegates to the model', async () => {
    model.create.mockResolvedValue({ id: '1' });
    await expect(repo.create({ restaurantId: 'r1' })).resolves.toEqual({ id: '1' });
    expect(model.create).toHaveBeenCalledWith({ restaurantId: 'r1' });
  });

  it('findById returns the document', async () => {
    const c = chain({ id: '1' });
    model.findById.mockReturnValue(c);
    await expect(repo.findById('1')).resolves.toEqual({ id: '1' });
    expect(model.findById).toHaveBeenCalledWith('1');
  });

  it('listByCustomer sorts by most recent and paginates', async () => {
    const c = chain([{ id: 'a' }]);
    model.find.mockReturnValue(c);
    await expect(repo.listByCustomer('c1', { limit: 10, offset: 5 })).resolves.toEqual([{ id: 'a' }]);
    expect(model.find).toHaveBeenCalledWith({ customerId: 'c1' });
    expect(c.sort).toHaveBeenCalledWith({ reservationAt: -1 });
    expect(c.skip).toHaveBeenCalledWith(5);
    expect(c.limit).toHaveBeenCalledWith(10);
  });

  it('listByRestaurant filters by status only when provided', async () => {
    const c = chain([]);
    model.find.mockReturnValue(c);
    await repo.listByRestaurant('r1', undefined, { limit: 5, offset: 0 });
    expect(model.find).toHaveBeenLastCalledWith({ restaurantId: 'r1' });
    await repo.listByRestaurant('r1', ReservationStatus.Confirmed, { limit: 5, offset: 0 });
    expect(model.find).toHaveBeenLastCalledWith({ restaurantId: 'r1', status: ReservationStatus.Confirmed });
    expect(c.sort).toHaveBeenCalledWith({ reservationAt: 1 });
  });

  describe('coversIn', () => {
    it('returns the aggregated sum', async () => {
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([{ covers: 7 }]) });
      await expect(repo.coversIn(slot)).resolves.toBe(7);
      const pipeline = model.aggregate.mock.calls[0][0];
      expect(pipeline[0].$match.status).toEqual({ $in: SEAT_HOLDING_STATUSES });
      expect(pipeline[0].$match.reservationAt).toEqual({ $gte: slot.start, $lt: slot.end });
    });

    it('returns 0 when nothing is booked', async () => {
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
      await expect(repo.coversIn(slot)).resolves.toBe(0);
    });
  });

  describe('reserveCovers', () => {
    it('succeeds when the ledger accepts the seats', async () => {
      slots.findOneAndUpdate.mockResolvedValue({ _id: KEY, covers: 4 });
      await expect(repo.reserveCovers(slot, 4, 40)).resolves.toBe(true);
      expect(slots.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: KEY, covers: { $lte: 36 } },
        { $inc: { covers: 4 } },
        { returnDocument: 'after' },
      );
    });

    it('refuses when the slot exists but is full', async () => {
      slots.findOneAndUpdate.mockResolvedValue(null);
      slots.findOne.mockResolvedValue({ _id: KEY });
      await expect(repo.reserveCovers(slot, 4, 40)).resolves.toBe(false);
      expect(slots.insertOne).not.toHaveBeenCalled();
    });

    it('initialises the ledger from existing reservations then retries', async () => {
      slots.findOneAndUpdate.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: KEY });
      slots.findOne.mockResolvedValue(null);
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([{ covers: 10 }]) });
      await expect(repo.reserveCovers(slot, 2, 40)).resolves.toBe(true);
      expect(slots.insertOne).toHaveBeenCalledWith({ _id: KEY, covers: 10 });
    });

    it('retries after a duplicate key from a concurrent first booking', async () => {
      slots.findOneAndUpdate.mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: KEY });
      slots.findOne.mockResolvedValue(null);
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
      slots.insertOne.mockRejectedValue({ code: 11000 });
      await expect(repo.reserveCovers(slot, 2, 40)).resolves.toBe(true);
    });

    it('rethrows other insert errors', async () => {
      slots.findOneAndUpdate.mockResolvedValue(null);
      slots.findOne.mockResolvedValue(null);
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
      slots.insertOne.mockRejectedValue(new Error('boom'));
      await expect(repo.reserveCovers(slot, 2, 40)).rejects.toThrow('boom');
    });

    it('gives up after 3 attempts', async () => {
      slots.findOneAndUpdate.mockResolvedValue(null);
      slots.findOne.mockResolvedValue(null);
      model.aggregate.mockReturnValue({ exec: jest.fn().mockResolvedValue([]) });
      slots.insertOne.mockRejectedValue({ code: 11000 });
      await expect(repo.reserveCovers(slot, 2, 40)).resolves.toBe(false);
      expect(slots.findOneAndUpdate).toHaveBeenCalledTimes(3);
    });
  });

  it('releaseCovers decrements the ledger', async () => {
    await repo.releaseCovers(slot, 3);
    expect(slots.updateOne).toHaveBeenCalledWith({ _id: KEY, covers: { $gte: 3 } }, { $inc: { covers: -3 } });
  });

  it('transition updates only from the expected status', async () => {
    const c = chain({ id: '1', status: ReservationStatus.Confirmed });
    model.findOneAndUpdate.mockReturnValue(c);
    await repo.transition('1', ReservationStatus.Pending, ReservationStatus.Confirmed);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: '1', status: ReservationStatus.Pending },
      { $set: { status: ReservationStatus.Confirmed } },
      { new: true },
    );
  });
});
