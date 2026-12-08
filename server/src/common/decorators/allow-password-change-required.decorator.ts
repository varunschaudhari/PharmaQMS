import { SetMetadata } from '@nestjs/common';

export const ALLOW_PASSWORD_CHANGE_REQUIRED_KEY = 'allowPasswordChangeRequired';

// PLT-1 (SPEC.md §5.3): the only endpoints a user whose password has expired, or is a temporary one
// an administrator set, may call — changing it, signing out, and the activity heartbeat.
export const AllowPasswordChangeRequired = (): MethodDecorator & ClassDecorator => SetMetadata(ALLOW_PASSWORD_CHANGE_REQUIRED_KEY, true);
