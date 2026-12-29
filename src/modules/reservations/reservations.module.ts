import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { Reservation, ReservationSchema } from './entities/reservation.schema';
import { InternalReservationsController } from './internal.controller';
import { ReservationsController } from './reservations.controller';
import { RESERVATION_REPOSITORY, MongooseReservationRepository } from './reservations.repository';
import { ReservationsService } from './reservations.service';
import { RestaurantsClient } from './restaurants.client';

@Module({
  imports: [MongooseModule.forFeature([{ name: Reservation.name, schema: ReservationSchema }])],
  controllers: [ReservationsController, InternalReservationsController],
  providers: [
    ReservationsService,
    RestaurantsClient,
    { provide: RESERVATION_REPOSITORY, useClass: MongooseReservationRepository },
  ],
})
export class ReservationsModule {}
