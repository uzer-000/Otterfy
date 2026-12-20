import { NextResponse } from 'next/server';
import bcryptjs from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { getUserApprovalStatus } from '@/lib/adminState';
import {
  clientIp,
  enforceRateLimit,
  rateLimitResponse,
  recordSuspiciousActivity,
} from '@/lib/security';

const statusSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(72),
});

export async function POST(req: Request) {
  const ip = clientIp(req);
  const rl = await enforceRateLimit(`auth-status:${ip}`, {
    limit: 12,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.success) {
    await recordSuspiciousActivity('auth_status_rate_limit', ip);
    return rateLimitResponse(rl.reset);
  }

  try {
    const body = await req.json();
    const parsed = statusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ status: 'INVALID' });
    }

    const email = parsed.data.email.trim().toLowerCase();
    const { password } = parsed.data;

    if (email.endsWith('@otterfy.internal')) {
      return NextResponse.json({ status: 'INVALID' });
    }

    const user = await prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' } },
    });

    if (!user) {
      await recordSuspiciousActivity('login_unknown_email', ip, email);
      return NextResponse.json({ status: 'INVALID' });
    }

    const validPassword = await bcryptjs.compare(password, user.passwordHash);
    if (!validPassword) {
      await recordSuspiciousActivity('login_invalid_password', ip, email);
      return NextResponse.json({ status: 'INVALID' });
    }

    const approvalStatus = await getUserApprovalStatus(user.email, user.id);
    return NextResponse.json({ status: approvalStatus });
  } catch {
    return NextResponse.json({ status: 'INVALID' });
  }
}
