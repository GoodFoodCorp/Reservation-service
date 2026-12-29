import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';

/** Guards the /internal routes: the caller must present the key shared between services. */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    const expected = Buffer.from(process.env.SERVICE_API_KEY ?? '');
    const given = Buffer.from(request.headers['x-service-key'] ?? '');
    // Without a configured key, nobody gets in.
    if (!expected.length || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException('invalid service key');
    }
    return true;
  }
}
