import { SetMetadata } from '@nestjs/common';

export const ALLOW_LOCKED_SESSION_KEY = 'allowLockedSession';

// PLT-1 (SPEC.md §7.3): the only endpoints an idle-LOCKED session may still call — unlocking it
// (POST /auth/unlock) and signing out (POST /auth/logout). Ended sessions are still refused.
export const AllowLockedSession = (): MethodDecorator & ClassDecorator => SetMetadata(ALLOW_LOCKED_SESSION_KEY, true);
