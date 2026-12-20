import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { requireSessionResponse } from '@/lib/security';

const PROFILE_FILE = path.join(process.cwd(), 'data', 'profile.json');

const AVATAR_DATA_URL_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_AVATAR_LENGTH = 450_000;

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().trim().max(40).optional(),
  removeAvatar: z.boolean().optional(),
  avatarImage: z
    .string()
    .trim()
    .max(MAX_AVATAR_LENGTH, 'A imagem de perfil excede o tamanho máximo permitido.')
    .refine(
      (val) => val === '' || AVATAR_DATA_URL_REGEX.test(val),
      'Formato de imagem inválido. Utilize apenas JPEG, PNG ou WebP.'
    )
    .optional(),
});

function getLocalProfile(fallbackEmail: string) {
  try {
    if (fs.existsSync(PROFILE_FILE)) {
      const content = fs.readFileSync(PROFILE_FILE, 'utf-8');
      return JSON.parse(content);
    }
  } catch (err) {
    console.error('Error reading profile.json:', err);
  }

  return {
    name: 'Utilizador Otterfy',
    email: fallbackEmail,
    phone: '+258 84 000 0000',
    avatarImage: '',
  };
}

function saveLocalProfile(data: Record<string, unknown>) {
  try {
    const dir = path.dirname(PROFILE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(PROFILE_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error saving profile.json:', err);
  }
}

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;
  const { ctx } = authRes;

  try {
    const fallback = getLocalProfile(ctx.userEmail);
    try {
      const dbUser = await prisma.user.findFirst({
        where: { email: { equals: ctx.userEmail, mode: 'insensitive' } },
        select: { id: true, name: true, email: true, phone: true, avatarImage: true },
      });

      if (dbUser) {
        const resolved = {
          name: dbUser.name || fallback.name || 'Utilizador Otterfy',
          email: dbUser.email,
          phone: dbUser.phone || fallback.phone || '+258 84 000 0000',
          avatarImage: dbUser.avatarImage || (ctx.isAdmin ? fallback.avatarImage : '') || '',
        };
        return NextResponse.json(
          {
            success: true,
            profile: resolved,
            ...resolved,
          },
          { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
        );
      }
    } catch {
      // fallback below
    }

    return NextResponse.json(
      {
        success: true,
        profile: fallback,
        ...fallback,
      },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate' } }
    );
  } catch (error) {
    console.error('Error in GET /api/user:', error);
    return NextResponse.json({ error: 'Erro ao carregar perfil.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;
  const { ctx } = authRes;

  try {
    const rawBody = await req.json();
    const parsed = updateProfileSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Dados de perfil inválidos.' },
        { status: 400 }
      );
    }

    const body = parsed.data;
    const current = getLocalProfile(ctx.userEmail);

    let dbUser: {
      id: string;
      name: string | null;
      email: string;
      phone: string | null;
      avatarImage: string | null;
    } | null = null;

    try {
      dbUser = await prisma.user.findFirst({
        where: { email: { equals: ctx.userEmail, mode: 'insensitive' } },
      });
    } catch {
      // ignore
    }

    const isExplicitRemove = body.removeAvatar === true;
    const resolvedAvatar = isExplicitRemove
      ? ''
      : body.avatarImage && body.avatarImage.length > 0
      ? body.avatarImage
      : dbUser?.avatarImage || (ctx.isAdmin ? current.avatarImage : '') || '';

    const updated = {
      name: body.name || dbUser?.name || current.name || 'Utilizador Otterfy',
      email: dbUser?.email || ctx.userEmail,
      phone: body.phone || dbUser?.phone || current.phone || '+258 84 000 0000',
      avatarImage: resolvedAvatar,
    };

    if (ctx.isAdmin) {
      saveLocalProfile(updated);
    }

    try {
      if (dbUser) {
        await prisma.user.update({
          where: { id: dbUser.id },
          data: {
            name: updated.name,
            phone: updated.phone,
            avatarImage: updated.avatarImage,
          },
        });
      }
    } catch (dbErr) {
      console.warn('Could not update DB user profile (offline fallback active):', dbErr);
    }

    return NextResponse.json(
      {
        success: true,
        profile: updated,
        user: updated,
        ...updated,
      },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      }
    );
  } catch (error) {
    console.error('Error in POST /api/user:', error);
    return NextResponse.json({ error: 'Erro ao atualizar perfil.' }, { status: 500 });
  }
}
