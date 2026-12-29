import {
  Module,
  Injectable,
  Controller,
  Post,
  Get,
  Body,
  HttpException,
  HttpStatus,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { JwtService } from "@nestjs/jwt";
import {
  IsEmail,
  IsString,
  MinLength,
  IsOptional,
  Matches,
  MaxLength,
  IsBoolean,
} from "class-validator";
import { createHash, randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import { PrismaService } from "../prisma.service";
import { AuthGuard, Me } from "../common/auth";
import { KENYAN_MOBILE_PATTERN, normalizeKenyanPhone } from "../common/phone";
import { enqueuePushEvent } from "../notifications/push_outbox";
import {
  isLoginLocked,
  lockoutSettings,
  nextFailedLoginState,
} from "../common/login-lockout";

export const REFRESH_GRACE_WINDOW_MS = 30_000;
export const MAX_REFRESH_SESSIONS_PER_USER = 10;

// Constant-time timing pad so unknown identifiers spend the same bcrypt work as valid accounts.
const DUMMY_PASSWORD_HASH = bcrypt.hashSync(
  "stockpesa-constant-time-login-pad",
  10,
);

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function ttlSeconds(value: string | undefined, fallback: number): number {
  const match = /^(\d+)(s|m|h|d)$/.exec(value ?? "");
  if (!match) return fallback;
  return Number(match[1]) * ({ s: 1, m: 60, h: 3600, d: 86400 }[match[2]]);
}

class RegisterDto {
  @IsString() @MinLength(2) @MaxLength(100) businessName: string;
  @IsString() @MinLength(2) @MaxLength(100) fullName: string;
  @IsString()
  @Matches(KENYAN_MOBILE_PATTERN, {
    message: "Enter a valid Kenyan mobile number",
  })
  phone: string;
  @IsEmail() email: string;
  @IsString() @MinLength(8) @MaxLength(128) password: string;
  @IsString() @MinLength(2) @MaxLength(80) businessType: string;
  @IsOptional() @IsString() @MaxLength(120) location?: string;
  @IsBoolean() acceptedTerms: boolean;
  @IsString() @MaxLength(20) termsVersion: string;
}

class LoginDto {
  @IsString() identifier: string;
  @IsString() password: string;
}

class LogoutDto {
  @IsOptional() @IsString() refreshToken?: string;
}

class ChangePasswordDto {
  @IsString() @MinLength(1) @MaxLength(128) currentPassword: string;
  @IsString() @MinLength(8) @MaxLength(128) newPassword: string;
}

@Injectable()
export class AuthService {
  constructor(
    private db: PrismaService,
    private jwt: JwtService,
  ) {}

  private signTokenPair(u: any) {
    const accessPayload = { sub: u.id, businessId: u.businessId, role: u.role };
    const refreshTtlSec = ttlSeconds(process.env.REFRESH_TTL, 2592000);
    const accessToken = this.jwt.sign(accessPayload, {
      secret: process.env.JWT_ACCESS_SECRET,
      expiresIn: ttlSeconds(process.env.ACCESS_TTL, 900),
    });
    const refreshToken = this.jwt.sign(
      { ...accessPayload, jti: randomUUID() },
      {
        secret: process.env.JWT_REFRESH_SECRET,
        expiresIn: refreshTtlSec,
      },
    );
    return { accessToken, refreshToken, refreshTtlSec };
  }

  private userSummary(u: any) {
    return {
      id: u.id,
      fullName: u.fullName,
      role: u.role,
      businessId: u.businessId,
    };
  }

  private async createSession(u: any) {
    const now = new Date();
    const { accessToken, refreshToken, refreshTtlSec } = this.signTokenPair(u);
    const expiresAt = new Date(now.getTime() + refreshTtlSec * 1000);
    await this.db.refreshSession.create({
      data: {
        userId: u.id,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt,
        createdAt: now,
        lastUsedAt: now,
      },
    });
    const sessions = await this.db.refreshSession.findMany({
      where: { userId: u.id },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (sessions.length > MAX_REFRESH_SESSIONS_PER_USER) {
      const excessIds = sessions
        .slice(0, sessions.length - MAX_REFRESH_SESSIONS_PER_USER)
        .map((session) => session.id);
      await this.db.refreshSession.deleteMany({
        where: { id: { in: excessIds } },
      });
    }
    return {
      accessToken,
      refreshToken,
      user: this.userSummary(u),
    };
  }

  async register(d: RegisterDto) {
    if (!d.acceptedTerms || d.termsVersion !== "1.0") {
      throw new BadRequestException(
        "Accept the current terms and privacy notice to create an account",
      );
    }
    const email = d.email.trim().toLowerCase();
    const phone = normalizeKenyanPhone(d.phone);
    try {
      const u = await this.db.$transaction(async (tx) => {
        const b = await tx.business.create({
          data: {
            name: d.businessName.trim(),
            type: d.businessType.trim(),
            location: d.location?.trim(),
            phone,
          },
        });
        await tx.category.createMany({
          data: [
            "Groceries",
            "Drinks",
            "Household",
            "Personal Care",
            "Hardware",
            "Stationery",
          ].map((name) => ({
            businessId: b.id,
            name,
          })),
        });
        const user = await tx.user.create({
          data: {
            businessId: b.id,
            fullName: d.fullName.trim(),
            email,
            phone,
            role: "OWNER",
            passwordHash: await bcrypt.hash(d.password, 10),
            termsAcceptedAt: new Date(),
            termsVersion: d.termsVersion,
          },
        });
        await tx.auditLog.create({
          data: {
            businessId: b.id,
            userId: user.id,
            action: "business.registered",
            entity: "business",
            entityId: b.id,
            meta: { ownerId: user.id },
          },
        });
        return user;
      });
      return this.createSession(u);
    } catch (e: any) {
      if (e.code === "P2002") {
        throw new ConflictException("Email or phone already registered");
      }
      throw e;
    }
  }

  async login(d: LoginDto) {
    const identifier = d.identifier.trim();
    const u = await this.db.user.findFirst({
      where: {
        deletedAt: null,
        OR: [
          { email: identifier.toLowerCase() },
          {
            phone: KENYAN_MOBILE_PATTERN.test(identifier)
              ? normalizeKenyanPhone(identifier)
              : identifier,
          },
        ],
      },
    });
    const passwordMatches = await bcrypt.compare(
      d.password,
      u?.passwordHash ?? DUMMY_PASSWORD_HASH,
    );
    const now = new Date();
    if (!u) {
      throw new UnauthorizedException("Wrong phone/email or password");
    }
    if (isLoginLocked(u, now)) {
      throw new HttpException(
        "Too many failed login attempts. Try again later.",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (!passwordMatches) {
      const nextState = nextFailedLoginState(u, now, lockoutSettings());
      await this.db.user.update({
        where: { id: u.id },
        data: nextState,
      });
      if (nextState.lockedUntil) {
        throw new HttpException(
          "Too many failed login attempts. Try again later.",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      throw new UnauthorizedException("Wrong phone/email or password");
    }
    if ((u.failedLoginCount ?? 0) > 0 || u.lockedUntil != null) {
      await this.db.user.update({
        where: { id: u.id },
        data: { failedLoginCount: 0, lockedUntil: null },
      });
    }
    await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${u.id + ":first-login"}))`;
      const prior = await tx.auditLog.findFirst({
        where: {
          businessId: u.businessId,
          userId: u.id,
          action: "staff.first_login",
        },
        select: { id: true },
      });
      if (prior) return;
      const audit = await tx.auditLog.create({
        data: {
          businessId: u.businessId,
          userId: u.id,
          action: "staff.first_login",
          entity: "user",
          entityId: u.id,
          meta: { role: u.role },
        },
      });
      if (u.role !== "OWNER") {
        await enqueuePushEvent(tx, {
          businessId: u.businessId,
          eventKey: `security:${audit.id}`,
          kind: "security_alert",
          title: "New staff login",
          body: `${u.fullName} signed in for the first time.`,
          data: { staffId: u.id, path: "/staff" },
        });
      }
    });
    return this.createSession(u);
  }

  async refresh(token: string) {
    if (!token || typeof token !== "string") {
      throw new UnauthorizedException("Session expired, log in again");
    }
    let claims: any;
    try {
      claims = this.jwt.verify(token, {
        secret: process.env.JWT_REFRESH_SECRET,
      });
    } catch {
      throw new UnauthorizedException("Session expired, log in again");
    }

    const tokenHash = hashRefreshToken(token);
    const session = await this.db.refreshSession.findFirst({
      where: {
        OR: [{ tokenHash }, { prevTokenHash: tokenHash }],
      },
    });
    if (!session) {
      throw new UnauthorizedException("Session expired, log in again");
    }

    const u = await this.db.user.findUnique({ where: { id: claims.sub } });
    if (
      !u ||
      u.deletedAt ||
      u.businessId !== claims.businessId ||
      session.userId !== u.id
    ) {
      await this.db.refreshSession.deleteMany({ where: { id: session.id } });
      throw new UnauthorizedException("Session expired, log in again");
    }

    const now = new Date();
    if (session.expiresAt.getTime() <= now.getTime()) {
      await this.db.refreshSession.deleteMany({ where: { id: session.id } });
      throw new UnauthorizedException("Session expired, log in again");
    }

    if (session.tokenHash === tokenHash) {
      const { accessToken, refreshToken, refreshTtlSec } =
        this.signTokenPair(u);
      await this.db.refreshSession.update({
        where: { id: session.id },
        data: {
          prevTokenHash: session.tokenHash,
          prevValidUntil: new Date(now.getTime() + REFRESH_GRACE_WINDOW_MS),
          tokenHash: hashRefreshToken(refreshToken),
          lastUsedAt: now,
          expiresAt: new Date(now.getTime() + refreshTtlSec * 1000),
        },
      });
      return {
        accessToken,
        refreshToken,
        user: this.userSummary(u),
      };
    }

    // Previous token presented: allow only within the existing grace window without extending it.
    if (
      session.prevTokenHash === tokenHash &&
      session.prevValidUntil &&
      session.prevValidUntil.getTime() > now.getTime()
    ) {
      const { accessToken, refreshToken, refreshTtlSec } =
        this.signTokenPair(u);
      await this.db.refreshSession.update({
        where: { id: session.id },
        data: {
          tokenHash: hashRefreshToken(refreshToken),
          lastUsedAt: now,
          expiresAt: new Date(now.getTime() + refreshTtlSec * 1000),
        },
      });
      return {
        accessToken,
        refreshToken,
        user: this.userSummary(u),
      };
    }

    // Replayed outside grace window: revoke the entire session.
    await this.db.refreshSession.deleteMany({ where: { id: session.id } });
    throw new UnauthorizedException("Session expired, log in again");
  }

  async logout(id: string, refreshToken?: string) {
    if (refreshToken?.trim()) {
      const tokenHash = hashRefreshToken(refreshToken.trim());
      await this.db.refreshSession.deleteMany({
        where: {
          userId: id,
          OR: [{ tokenHash }, { prevTokenHash: tokenHash }],
        },
      });
      return { id };
    }
    await this.db.refreshSession.deleteMany({ where: { userId: id } });
    await this.db.user.update({
      where: { id },
      data: { refreshHash: null },
      select: { id: true },
    });
    return { id };
  }

  async changePassword(userId: string, d: ChangePasswordDto) {
    const u = await this.db.user.findFirst({
      where: { id: userId, deletedAt: null },
    });
    if (!u) {
      throw new UnauthorizedException("Account is inactive or no longer exists");
    }
    if (!(await bcrypt.compare(d.currentPassword, u.passwordHash))) {
      throw new UnauthorizedException("Current password is incorrect");
    }
    if (d.newPassword === d.currentPassword) {
      throw new BadRequestException(
        "New password must be different from your current password",
      );
    }
    const passwordHash = await bcrypt.hash(d.newPassword, 10);
    await this.db.user.update({
      where: { id: u.id },
      data: {
        passwordHash,
        refreshHash: null,
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    await this.db.refreshSession.deleteMany({ where: { userId: u.id } });
    await this.db.auditLog.create({
      data: {
        businessId: u.businessId,
        userId: u.id,
        action: "auth.password_changed",
        entity: "user",
        entityId: u.id,
      },
    });
    return { changed: true };
  }
}

@Controller("auth")
class AuthController {
  constructor(
    private s: AuthService,
    private db: PrismaService,
  ) {}
  @Throttle({ default: { limit: 3, ttl: 1000 } })
  @Post("register")
  register(@Body() d: RegisterDto) {
    return this.s.register(d);
  }
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @Post("login")
  login(@Body() d: LoginDto) {
    return this.s.login(d);
  }
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post("refresh")
  refresh(@Body("refreshToken") t: string) {
    return this.s.refresh(t);
  }
  @UseGuards(AuthGuard)
  @Post("logout")
  logout(@Me() u, @Body() d: LogoutDto) {
    return this.s.logout(u.sub, d?.refreshToken);
  }
  @UseGuards(AuthGuard)
  @Post("change-password")
  changePassword(@Me() u, @Body() d: ChangePasswordDto) {
    return this.s.changePassword(u.sub, d);
  }
  @UseGuards(AuthGuard)
  @Get("me")
  me(@Me() u) {
    return this.db.user.findUnique({
      where: { id: u.sub },
      select: {
        id: true,
        fullName: true,
        role: true,
        email: true,
        phone: true,
        businessId: true,
      },
    });
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService, AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
