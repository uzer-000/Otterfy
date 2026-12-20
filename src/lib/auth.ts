import NextAuth from 'next-auth';
import CredentialsProvider from 'next-auth/providers/credentials';
import GoogleProvider from 'next-auth/providers/google';
import AppleProvider from 'next-auth/providers/apple';
import type { NextAuthConfig } from 'next-auth';
import { z } from 'zod';
import bcryptjs from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from './prisma';
import { getUserApprovalStatus, setUserApprovalStatus, ADMIN_EMAIL } from './adminState';
import { authConfig } from './auth.config';

export { ADMIN_EMAIL };

export function getConfiguredOAuthProviders() {
  return {
    google: Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET),
    apple: Boolean(process.env.AUTH_APPLE_ID && process.env.AUTH_APPLE_SECRET),
  };
}

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(72),
});

const providers: NextAuthConfig['providers'] = [
  CredentialsProvider({
    name: 'Credentials',
    credentials: {
      email: { label: 'Email', type: 'email' },
      password: { label: 'Password', type: 'password' },
    },
    async authorize(credentials) {
      const parsedCredentials = loginSchema.safeParse(credentials);

      if (parsedCredentials.success) {
        const email = parsedCredentials.data.email.trim().toLowerCase();
        const { password } = parsedCredentials.data;

        if (email.endsWith('@otterfy.internal')) return null;

        try {
          const user = await prisma.user.findFirst({
            where: {
              email: { equals: email, mode: 'insensitive' },
            },
          });

          if (user) {
            const passwordsMatch = await bcryptjs.compare(password, user.passwordHash);
            if (passwordsMatch) {
              const approvalStatus = await getUserApprovalStatus(user.email, user.id);
              if (approvalStatus !== 'APPROVED') {
                return null;
              }
              return {
                id: user.id,
                email: user.email,
                name: user.name,
              };
            }
          }
        } catch (err) {
          console.warn('[AUTH] Prisma indisponível, verificando credenciais locais:', err);
        }
      }

      return null;
    },
  }),
];

if (process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET) {
  providers.push(
    GoogleProvider({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    })
  );
}

if (process.env.AUTH_APPLE_ID && process.env.AUTH_APPLE_SECRET) {
  providers.push(
    AppleProvider({
      clientId: process.env.AUTH_APPLE_ID,
      clientSecret: process.env.AUTH_APPLE_SECRET,
    })
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers,
  callbacks: {
    ...authConfig.callbacks,
    async signIn({ user, account }) {
      if (account?.provider === 'google' || account?.provider === 'apple') {
        const cleanEmail = user.email?.trim().toLowerCase();
        if (!cleanEmail || cleanEmail.endsWith('@otterfy.internal')) {
          return false;
        }

        try {
          let dbUser = await prisma.user.findFirst({
            where: { email: { equals: cleanEmail, mode: 'insensitive' } },
          });

          if (!dbUser) {
            const unusableHash = await bcryptjs.hash(crypto.randomBytes(32).toString('hex'), 10);
            dbUser = await prisma.user.create({
              data: {
                email: cleanEmail,
                name: user.name?.trim() || cleanEmail.split('@')[0] || 'Utilizador Otterfy',
                passwordHash: unusableHash,
              },
            });

            if (cleanEmail !== ADMIN_EMAIL) {
              await setUserApprovalStatus(cleanEmail, 'PENDING', dbUser.id);
              return '/auth/pending-approval';
            }
          }

          const approvalStatus = await getUserApprovalStatus(dbUser.email, dbUser.id);
          if (approvalStatus === 'PENDING') {
            return '/auth/pending-approval';
          }
          if (approvalStatus !== 'APPROVED') {
            return '/auth/login?error=AccessDenied';
          }

          user.id = dbUser.id;
          user.email = dbUser.email;
          user.name = dbUser.name;
          return true;
        } catch (err) {
          console.warn('[AUTH] Erro no login OAuth:', err);
          return false;
        }
      }

      return true;
    },
  },
});
