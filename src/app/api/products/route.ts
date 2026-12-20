import { NextResponse } from 'next/server';
import { z } from 'zod';
import dbStore from '@/lib/store';
import { getAuthenticatedContext, requireSessionResponse } from '@/lib/security';

const createProductSchema = z.object({
  name: z.string().trim().min(1, 'O nome é obrigatório.'),
  price: z.number().positive('O preço deve ser maior que zero.'),
  description: z.string().optional(),
  imageUrl: z.string().optional().or(z.literal('')),
  category: z.string().optional(),
  currency: z.string().optional(),
  zenofyProductId: z.string().optional(),
  checkoutSettings: z.any().optional(),
  contentDeliveryType: z.string().optional(),
  contentUrl: z.string().optional(),
  materials: z
    .array(
      z.object({
        name: z.string(),
        type: z.string(),
        url: z.string().optional(),
      })
    )
    .optional(),
  paymentMethods: z.array(z.string()).optional(),
  allowAffiliation: z.boolean().optional(),
});

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status') || undefined;
    const ctx = await getAuthenticatedContext();
    const products = await dbStore.getProducts(status);

    if (ctx) {
      const scoped = ctx.isAdmin
        ? products
        : products.filter((p) => p.userId === ctx.userId);
      return NextResponse.json(scoped, {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    }

    // Public storefront (/loja): return only ACTIVE products with safe public fields
    const publicCatalog = products
      .filter((p) => p.status === 'ACTIVE')
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        price: p.price,
        imageUrl: p.imageUrl,
        category: p.category,
        currency: p.currency,
        status: p.status,
      }));

    return NextResponse.json(publicCatalog, {
      headers: {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
      },
    });
  } catch (error) {
    console.error('Erro ao buscar produtos:', error);
    return NextResponse.json({ error: 'Erro interno do servidor.' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const authRes = await requireSessionResponse();
  if (authRes.error) return authRes.error;
  const { ctx } = authRes;

  try {
    const body = await req.json();
    const result = createProductSchema.safeParse(body);

    if (!result.success) {
      return NextResponse.json(
        { error: result.error.issues[0]?.message || 'Dados inválidos.' },
        { status: 400 }
      );
    }

    const product = await dbStore.createProduct({
      name: result.data.name,
      price: result.data.price,
      description: result.data.description,
      imageUrl: result.data.imageUrl || undefined,
      userId: ctx.isAdmin ? undefined : ctx.userId,
      category: result.data.category,
      currency: result.data.currency,
      zenofyProductId: result.data.zenofyProductId,
      checkoutSettings: result.data.checkoutSettings,
      contentDeliveryType: result.data.contentDeliveryType,
      contentUrl: result.data.contentUrl,
      materials: result.data.materials,
      paymentMethods: result.data.paymentMethods,
      allowAffiliation: result.data.allowAffiliation,
    });

    return NextResponse.json(product, { status: 201 });
  } catch (error) {
    console.error('Erro ao criar produto:', error);
    return NextResponse.json({ error: 'Erro interno do servidor.' }, { status: 500 });
  }
}
