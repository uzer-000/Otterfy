import { NextResponse } from 'next/server';
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { auth, ADMIN_EMAIL } from '@/lib/auth';
import { getUserApprovalStatus, isAdminEmail } from '@/lib/adminState';
import prisma from '@/lib/prisma';

type RateLimitResult = { success: boolean; reset: number; limit: number; remaining: number };

const buckets = new Map<string, { count: number; resetAt: number }>();
const upstashLimiters = new Map<string, Ratelimit>();
let cachedRedis: Redis | null | undefined;

function getRedisClient(): Redis | null {
  if (cachedRedis !== undefined) return cachedRedis;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    cachedRedis = null;
    return null;
  }
  try {
    cachedRedis = new Redis({ url, token });
  } catch {
    cachedRedis = null;
  }
  return cachedRedis;
}

function getUpstashLimiter(limit: number, windowMs: number): Ratelimit | null {
  const redis = getRedisClient();
  if (!redis) return null;
  const cacheKey = `${limit}:${windowMs}`;
  const existing = upstashLimiters.get(cacheKey);
  if (existing) return existing;

  const seconds = Math.max(1, Math.ceil(windowMs / 1000));
  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(limit, `${seconds} s`),
    prefix: 'otterfy:rl',
  });
  upstashLimiters.set(cacheKey, limiter);
  return limiter;
}

export async function enforceRateLimit(
  key: string,
  options: { limit: number; windowMs: number },
): Promise<RateLimitResult> {
  const limiter = getUpstashLimiter(options.limit, options.windowMs);
  if (limiter) {
    try {
      const res = await limiter.limit(key);
      return {
        success: res.success,
        reset: res.reset,
        limit: res.limit,
        remaining: res.remaining,
      };
    } catch {
      // Fallback gracefully to local bucket if Upstash is temporarily unreachable
    }
  }

  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    const next = { count: 1, resetAt: now + options.windowMs };
    buckets.set(key, next);
    return { success: true, reset: next.resetAt, limit: options.limit, remaining: options.limit - 1 };
  }
  bucket.count += 1;
  if (buckets.size > 5000) {
    for (const [bucketKey, value] of buckets) {
      if (value.resetAt <= now) buckets.delete(bucketKey);
    }
  }
  return {
    success: bucket.count <= options.limit,
    reset: bucket.resetAt,
    limit: options.limit,
    remaining: Math.max(0, options.limit - bucket.count),
  };
}

export function rateLimitResponse(resetAt: number) {
  return NextResponse.json(
    { error: 'Demasiadas tentativas. Tente novamente mais tarde.' },
    { status: 429, headers: { 'Retry-After': String(Math.max(1, Math.ceil((resetAt - Date.now()) / 1000))) } },
  );
}

export interface AuthenticatedContext {
  userId: string;
  userEmail: string;
  isAdmin: boolean;
}

export async function getAuthenticatedContext(): Promise<AuthenticatedContext | null> {
  try {
    const session = await auth();
    let userEmail = session?.user?.email?.trim().toLowerCase() || '';
    let userId = session?.user?.id ? String(session.user.id) : '';

    if (!userEmail && userId) {
      const dbUser = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      });
      if (dbUser?.email) {
        userEmail = dbUser.email.trim().toLowerCase();
        userId = dbUser.id;
      }
    }

    if (!session || !userEmail) {
      return null;
    }

    if (!userId) {
      const dbUser = await prisma.user.findFirst({
        where: { email: { equals: userEmail, mode: 'insensitive' } },
        select: { id: true },
      });
      if (dbUser?.id) userId = dbUser.id;
    }

    const admin = isAdminEmail(userEmail);
    if (!admin) {
      const status = await getUserApprovalStatus(userEmail, userId);
      if (status !== 'APPROVED') return null;
    }

    return {
      userId: userId || 'admin-otterfy',
      userEmail,
      isAdmin: admin,
    };
  } catch {
    return null;
  }
}

export async function requireSessionResponse(): Promise<
  { ctx: AuthenticatedContext; error?: never } | { ctx?: never; error: NextResponse }
> {
  const ctx = await getAuthenticatedContext();
  if (ctx) {
    return { ctx };
  }
  if (process.env.NODE_ENV !== 'production') {
    // Allow local dev previews without session only when no non-approved user is signed in
    const rawSession = await auth().catch(() => null);
    if (!rawSession) {
      return {
        ctx: { userId: 'admin-local', userEmail: ADMIN_EMAIL, isAdmin: true },
      };
    }
  }
  return { error: NextResponse.json({ error: 'Não autorizado.' }, { status: 401 }) };
}

export async function requireAdmin() {
  const ctx = await getAuthenticatedContext();
  if (ctx) {
    return ctx.isAdmin
      ? { user: { id: ctx.userId, email: ctx.userEmail, name: 'Admin Otterfy' } }
      : null;
  }

  if (process.env.NODE_ENV !== 'production') {
    // Only allow dev fallback when no unprivileged session is active
    const rawSession = await auth().catch(() => null);
    if (!rawSession) {
      return { user: { id: 'admin-local', email: ADMIN_EMAIL, name: 'Admin Otterfy' } };
    }
  }
  return null;
}

export async function requireAdminResponse() {
  const session = await requireAdmin();
  return session ? null : NextResponse.json({ error: 'Acesso exclusivo do Administrador.' }, { status: 403 });
}

export function clientIp(request: Request) {
  const direct = request.headers.get('x-real-ip')?.trim();
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return direct || forwarded || 'unknown';
}

const suspiciousBursts = new Map<string, { count: number; alertedAt: number; resetAt: number }>();

/**
 * Tracks repeated failed auth or unauthorized attempts and alerts on suspicious bursts.
 */
export async function recordSuspiciousActivity(
  eventType: string,
  ip: string,
  detail?: string
): Promise<void> {
  const now = Date.now();
  const key = `${eventType}:${ip}`;
  const entry = suspiciousBursts.get(key);

  if (!entry || entry.resetAt <= now) {
    suspiciousBursts.set(key, { count: 1, alertedAt: 0, resetAt: now + 10 * 60 * 1000 });
    return;
  }

  entry.count += 1;
  if (entry.count >= 5 && now - entry.alertedAt > 15 * 60 * 1000) {
    entry.alertedAt = now;
    console.warn(
      `[SECURITY ALERT] Suspicious burst (${eventType}) from IP=${ip} count=${entry.count} detail=${detail || 'n/a'}`
    );
  }
}
