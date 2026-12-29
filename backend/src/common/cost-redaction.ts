import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { map } from "rxjs/operators";

export const REDACTED_COST_FIELDS = new Set([
  "buyingPrice",
  "oldBuyingPrice",
  "unitCost",
  "stockUnitCost",
  "stockValue",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value) || value instanceof Date || Buffer.isBuffer(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    // Preserve Prisma.Decimal and other class instances with custom serialization.
    return typeof (value as { toJSON?: unknown }).toJSON !== "function";
  }
  return true;
}

/** Recursively removes purchase cost and stock valuation keys from response payloads. */
export function stripCostFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripCostFields(item)) as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (REDACTED_COST_FIELDS.has(key)) continue;
    sanitized[key] = stripCostFields(entry);
  }
  return sanitized as T;
}

/** Global response interceptor that prevents Cashier accounts from reading cost/margin fields. */
@Injectable()
export class CostRedactionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest();
    const role = req?.user?.role;
    if (role !== "CASHIER") {
      return next.handle();
    }
    return next.handle().pipe(map((data) => stripCostFields(data)));
  }
}
