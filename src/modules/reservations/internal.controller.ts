import { Controller, Delete, Param, UseGuards } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ServiceKeyGuard } from '../../common/guards/service-key.guard';
import { ReservationsService } from './reservations.service';

/** Calls from other services only; the public gateway does not route /internal. */
@ApiExcludeController()
@Controller('internal/customers')
@UseGuards(ServiceKeyGuard)
export class InternalReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  /** Right to erasure: called by auth-service when an account is deleted. */
  @Delete(':userId')
  async erase(@Param('userId') userId: string) {
    return { anonymized: await this.reservations.anonymizeCustomer(userId) };
  }
}
