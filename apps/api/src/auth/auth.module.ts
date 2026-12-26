import { Global, Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { MfaController } from './mfa.controller';
import { PasskeyController } from './passkey.controller';
import { MfaEmailCodeController } from './mfa-email-code.controller';
import { SessionController } from './session.controller';
import { AccountSetupLinkController } from './account-setup-link.controller';
import { EmailModule } from '../email/email.module';
import { SessionRefreshService } from './session-refresh.service';
import { MfaRateLimiter } from './mfa-rate-limiter';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { JwtStrategy } from './jwt.strategy';
import { PrismaModule } from '../prisma/prisma.module';
import { requireSecret } from '../security/required-secret';
import { VerifyEmailController } from './verify-email.controller';

// @Global so JwtService (re-exported via JwtModule) is available
// everywhere JwtAuthGuard is used. Pairs with the @Global on
// RealtimeModule (provides RedisService — the guard's other dep).
// Without these, every feature module that gates an endpoint would
// have to import AuthModule + RealtimeModule explicitly — easy to
// forget and produces opaque "UnknownDependenciesException" at boot.
@Global()
@Module({
  imports: [
    PrismaModule,
    // The emailed sign-in code (2026-10-05) sends through EmailService.
    EmailModule,
    PassportModule,
    JwtModule.register({
      // sec-fix(wave1) #2: throws at boot in prod if JWT_SECRET is unset.
      secret: requireSecret('JWT_SECRET', { devFallback: 'dev_only_jwt_secret_CHANGE_ME' }),
      signOptions: { expiresIn: '1h' },
    }),
  ],
  providers: [AuthService, JwtStrategy, MfaRateLimiter, SessionRefreshService],
  controllers: [
    AuthController,
    MfaController,
    PasskeyController,
    MfaEmailCodeController,
    SessionController,
    // One-time account setup links, the public half (2026-10-10).
    AccountSetupLinkController,
    // Self-signup email verification (2026-10-11).
    VerifyEmailController,
  ],
  // MfaRateLimiter: an admin's reset of two-step sign-in clears its counts
  // (UsersController.resetUserMfa).
  exports: [AuthService, JwtModule, SessionRefreshService, MfaRateLimiter],
})
export class AuthModule {}
