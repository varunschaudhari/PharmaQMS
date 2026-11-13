import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AuditModule } from '../audit/audit.module';
import { ReauthenticationService } from './reauthentication.service';
import { User, UserSchema } from './schemas/user.schema';

// PLT-1 / PLT-3: kept separate from AuthModule so EsignModule (and the business modules that pull
// it in) gain lockout-aware re-authentication without inheriting AuthService's JWT/config
// dependencies.
@Module({
  imports: [MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]), AuditModule],
  providers: [ReauthenticationService],
  exports: [ReauthenticationService],
})
export class ReauthenticationModule {}
