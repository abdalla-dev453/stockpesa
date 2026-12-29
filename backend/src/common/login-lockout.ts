export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

export interface LockoutSettings {
  maxFailures: number;
  lockSeconds: number;
}

export type LoginLockoutState = {
  failedLoginCount?: number | null;
  lockedUntil?: Date | null;
};

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function lockoutSettings(
  env: NodeJS.ProcessEnv = process.env,
): LockoutSettings {
  return {
    maxFailures: positiveInt(env.LOGIN_MAX_FAILURES, MAX_FAILED_LOGIN_ATTEMPTS),
    lockSeconds: positiveInt(env.LOGIN_LOCKOUT_SECONDS, LOGIN_LOCKOUT_MS / 1000),
  };
}

/** Returns true when a user account is currently inside an active lockout window. */
export function isLoginLocked(
  state: LoginLockoutState,
  now: Date = new Date(),
): boolean {
  return Boolean(state.lockedUntil && state.lockedUntil.getTime() > now.getTime());
}

/** Computes the next failed-login counter and lockout timestamp after a wrong password. */
export function nextFailedLoginState(
  state: LoginLockoutState,
  now: Date = new Date(),
  settings: LockoutSettings = lockoutSettings(),
): { failedLoginCount: number; lockedUntil: Date | null } {
  const previous = state.lockedUntil ? 0 : (state.failedLoginCount ?? 0);
  const failedLoginCount = previous + 1;
  const lockedUntil =
    failedLoginCount >= settings.maxFailures
      ? new Date(now.getTime() + settings.lockSeconds * 1000)
      : null;
  return { failedLoginCount, lockedUntil };
}
