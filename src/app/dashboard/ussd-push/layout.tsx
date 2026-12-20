import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isAdminEmail } from '@/lib/adminState';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

/**
 * Server-side guard ensuring ONLY the exclusive CEO/Admin email can access /dashboard/ussd-push.
 */
export default async function UssdPushSectionLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  let userEmail = session?.user?.email?.trim().toLowerCase();

  if (!userEmail && session?.user?.id) {
    const dbUser = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { email: true },
    });
    if (dbUser?.email) {
      userEmail = dbUser.email.trim().toLowerCase();
    }
  }

  if (!session || !userEmail) {
    redirect('/auth/login');
  }

  if (!isAdminEmail(userEmail)) {
    redirect('/dashboard');
  }

  return <>{children}</>;
}
