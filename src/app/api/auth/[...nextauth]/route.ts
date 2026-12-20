import type { NextRequest } from 'next/server';
import { handlers } from '@/lib/auth';
import {
  clientIp,
  enforceRateLimit,
  rateLimitResponse,
  recordSuspiciousActivity,
} from '@/lib/security';

export const GET = handlers.GET;

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const rl = await enforceRateLimit(`nextauth-post:${ip}`, {
    limit: 20,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.success) {
    await recordSuspiciousActivity('auth_login_rate_limit', ip);
    return rateLimitResponse(rl.reset);
  }
  return handlers.POST(req);
}
