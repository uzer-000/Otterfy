import fs from 'fs';
import path from 'path';
import prisma from './prisma';
import { getMozambiqueDate, createMozambiqueDateUtc } from './utils';
import {
  buildStoredUtmPayload,
  splitUtmAndMetaContext,
  type MetaTrackingContext,
} from './metaTracking';

function mergeNonEmptyRecord<T extends Record<string, any>>(
  localObj?: T | null,
  dbObj?: T | null
): T | undefined {
  const merged: Record<string, any> = {};
  if (localObj && typeof localObj === 'object') {
    for (const [k, v] of Object.entries(localObj)) {
      if (v !== undefined && v !== null && v !== '') {
        merged[k] = v;
      }
    }
  }
  if (dbObj && typeof dbObj === 'object') {
    for (const [k, v] of Object.entries(dbObj)) {
      if (v !== undefined && v !== null && v !== '') {
        merged[k] = v;
      }
    }
  }
  return Object.keys(merged).length > 0 ? (merged as T) : undefined;
}

export interface ProductItem {
  id: string;
  name: string;
  description?: string | null;
  price: number;
  imageUrl?: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  userId: string;
  category?: string | null;
  currency?: string;
  approvalStatus?: string;
  salesCount?: number;
  zenofyProductId?: string | null;
  contentDeliveryType?: string | null;
  contentUrl?: string | null;
  materials?: { name: string; type: string; url?: string }[] | null;
  paymentMethods?: string[] | null;
  allowAffiliation?: boolean;
  tracking?: {
    metaPixelId?: string;
    metaApiToken?: string;
    metaTestEventCode?: string;
    tiktokPixelId?: string;
    tiktokAccessToken?: string;
    googleAnalyticsId?: string;
    googleAdsId?: string;
    googleAdsLabel?: string;
    utmifyPixelId?: string;
    utmifyToken?: string;
    gtmId?: string;
  };
  checkoutSettings?: {
    zenofyProductId?: string;
    coupons?: Array<{ code: string; discountPercent: number }>;
    orderBump?: {
      enabled: boolean;
      title: string;
      price: number;
      description?: string;
      productId?: string;
      imageUrl?: string | null;
    };
    extraOffers?: Array<{
      id?: string;
      productId?: string;
      title: string;
      price: number;
      description?: string;
      imageUrl?: string | null;
    }>;
    postPurchase?: {
      upsellUrl?: string;
      downsellUrl?: string;
    };
    upsellUrl?: string;
    downsellUrl?: string;
    customCheckout?: {
      enabled?: boolean;
      themeColor?: string;
      guaranteeDays?: number;
      urgencyTimer?: boolean;
      timerMinutes?: number;
      timerText?: string;
      bannerUrl?: string;
      zenofyProductId?: string;
    };
    whatsappSupport?: {
      enabled: boolean;
      phone: string;
      message?: string;
    };
    _tracking?: ProductItem['tracking'];
    _automation?: ProductItem['automation'];
  };
  automation?: {
    webhookUrl?: string;
    webhookEvents?: string[];
    cartRecoveryEmail?: boolean;
    cartRecoveryWhatsapp?: boolean;
  };
  createdAt: string;
  updatedAt: string;
}

export interface OrderItem {
  id: string;
  productId: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string | null;
  amount: number;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'REFUNDED' | 'CHARGEBACK' | 'CANCELLED' | 'EXPIRED';
  createdAt: string;
  updatedAt: string;
  product?: ProductItem;
  transaction?: {
    id: string;
    method?: 'MPESA' | 'EMOLA' | null;
    status: string;
    zenofyCheckoutId?: string | null;
    zenofyCheckoutUrl?: string | null;
    zenofyTransactionId?: string | null;
    responsePayload?: any;
  } | null;
  hasOrderBump?: boolean;
  orderBumpTitle?: string;
  orderBumpAmount?: number;
  affiliateRef?: string | null;
  utmParams?: {
    source?: string;
    medium?: string;
    campaign?: string;
    content?: string;
    term?: string;
  };
  trackingContext?: MetaTrackingContext;
}

interface StoreData {
  products: ProductItem[];
  orders: OrderItem[];
}

const STORE_PATH = path.join(process.cwd(), 'data', 'store.json');

let memoryCache: StoreData | null = null;
let lastMtime = 0;

function readLocalStore(): StoreData {
  try {
    if (!fs.existsSync(STORE_PATH)) {
      const initial: StoreData = { products: [], orders: [] };
      fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf-8');
      memoryCache = initial;
      return initial;
    }
    const stat = fs.statSync(STORE_PATH);
    if (memoryCache && stat.mtimeMs <= lastMtime) {
      return memoryCache;
    }
    const content = fs.readFileSync(STORE_PATH, 'utf-8');
    memoryCache = JSON.parse(content);
    lastMtime = stat.mtimeMs;
    return memoryCache!;
  } catch (e) {
    console.error('Error reading local store:', e);
    return memoryCache || { products: [], orders: [] };
  }
}

function writeLocalStore(data: StoreData) {
  try {
    memoryCache = data;
    lastMtime = Date.now();
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf-8');
  } catch (e) {
    console.error('Error writing local store:', e);
  }
}

const productMemoryCache = new Map<string, { product: ProductItem; expiresAt: number }>();
const checkoutProductCache = new Map<string, { product: ProductItem; expiresAt: number }>();
const CHECKOUT_PRODUCT_TTL_MS = 60_000;

export const dbStore = {
  // PRODUCTS
  async getProducts(status?: string): Promise<ProductItem[]> {
    try {
      const dbProducts = await prisma.product.findMany({
        where: status && (status === 'ACTIVE' || status === 'INACTIVE') ? { status } : undefined,
        include: {
          _count: {
            select: {
              orders: {
                where: { status: 'APPROVED' },
              },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      const store = readLocalStore();
      return dbProducts
        .filter((p) => !((p as any).checkoutSettings && (p as any).checkoutSettings._deleted === true))
        .map(p => {
        const localMatch = store.products?.find(lp => lp.id === p.id);
        const dbSales = p._count?.orders ?? 0;
        const localSales = store.orders?.filter(o => o.productId === p.id && o.status === 'APPROVED').length || 0;
        const totalSalesCount = Math.max(dbSales, localSales);
        const zenId = (p as any).checkoutSettings?.zenofyProductId || (p as any).checkoutSettings?.customCheckout?.zenofyProductId || localMatch?.zenofyProductId;
        const result: ProductItem = {
          id: p.id,
          name: p.name,
          description: p.description,
          price: p.price,
          imageUrl: p.imageUrl,
          status: p.status as 'ACTIVE' | 'INACTIVE',
          userId: p.userId,
          category: localMatch?.category || 'SoftwareSaaS',
          currency: localMatch?.currency || 'MZN',
          approvalStatus: localMatch?.approvalStatus || 'Aprovado',
          salesCount: totalSalesCount,
          contentDeliveryType: (p as any).contentDeliveryType || localMatch?.contentDeliveryType,
          contentUrl: (p as any).contentUrl || localMatch?.contentUrl,
          materials: ((p as any).materials as any) || localMatch?.materials,
          zenofyProductId: zenId || null,
          tracking: mergeNonEmptyRecord(localMatch?.tracking, ((p as any).checkoutSettings as any)?._tracking),
          checkoutSettings: ((p as any).checkoutSettings as any) || localMatch?.checkoutSettings,
          automation: mergeNonEmptyRecord(localMatch?.automation, ((p as any).checkoutSettings as any)?._automation),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
        productMemoryCache.set(p.id, { product: result, expiresAt: Date.now() + 30_000 });
        return result;
      });
    } catch (err: any) {
      console.error('[dbStore.getProducts] Database query failed, falling back to local store:', err?.message || err);
      // Fallback to local store
      const store = readLocalStore();
      return (store.products || [])
        .filter(p => !status || status === 'ALL' || p.status === status)
        .map(p => {
          const salesCount = store.orders?.filter(o => o.productId === p.id && o.status === 'APPROVED').length || 0;
          return {
            ...p,
            category: p.category || 'SoftwareSaaS',
            currency: p.currency || 'MZN',
            approvalStatus: p.approvalStatus || 'Aprovado',
            salesCount: p.salesCount !== undefined ? p.salesCount : salesCount,
          };
        });
    }
  },

  async getProductById(id: string): Promise<ProductItem | null> {
    const cleanId = (id || '').trim();
    if (!cleanId) return null;

    const cached = productMemoryCache.get(cleanId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.product;
    }

    try {
      let p = await prisma.product.findUnique({
        where: { id: cleanId },
        include: {
          _count: {
            select: {
              orders: {
                where: { status: 'APPROVED' },
              },
            },
          },
        },
      });
      if (!p) {
        p = await prisma.product.findFirst({
          where: { id: { equals: cleanId, mode: 'insensitive' } },
          include: {
            _count: {
              select: {
                orders: {
                  where: { status: 'APPROVED' },
                },
              },
            },
          },
        });
      }

      if (p) {
        const store = readLocalStore();
        const localMatch = store.products?.find(lp => lp.id.toLowerCase() === cleanId.toLowerCase());
        const dbSales = p._count?.orders ?? 0;
        const localSales = store.orders?.filter(o => o.productId === p!.id && o.status === 'APPROVED').length || 0;
        const totalSalesCount = Math.max(dbSales, localSales);
        const zenId = (p as any).checkoutSettings?.zenofyProductId || (p as any).checkoutSettings?.customCheckout?.zenofyProductId || localMatch?.zenofyProductId;
        const result: ProductItem = {
          id: p.id,
          name: p.name,
          description: p.description,
          price: p.price,
          imageUrl: p.imageUrl,
          status: p.status as 'ACTIVE' | 'INACTIVE',
          userId: p.userId,
          category: localMatch?.category || 'SoftwareSaaS',
          currency: localMatch?.currency || 'MZN',
          approvalStatus: localMatch?.approvalStatus || 'Aprovado',
          salesCount: totalSalesCount,
          contentDeliveryType: (p as any).contentDeliveryType || localMatch?.contentDeliveryType,
          contentUrl: (p as any).contentUrl || localMatch?.contentUrl,
          materials: ((p as any).materials as any) || localMatch?.materials,
          zenofyProductId: zenId || null,
          tracking: mergeNonEmptyRecord(localMatch?.tracking, ((p as any).checkoutSettings as any)?._tracking),
          checkoutSettings: ((p as any).checkoutSettings as any) || localMatch?.checkoutSettings,
          automation: mergeNonEmptyRecord(localMatch?.automation, ((p as any).checkoutSettings as any)?._automation),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
        productMemoryCache.set(p.id, { product: result, expiresAt: Date.now() + 30_000 });
        return result;
      }
    } catch (e) {
      console.error('Error fetching product from Prisma:', e);
    }

    const store = readLocalStore();
    const prod = store.products.find(p => p.id.toLowerCase() === cleanId.toLowerCase());
    if (!prod) return null;
    const salesCount = store.orders.filter(o => o.productId === prod.id && o.status === 'APPROVED').length;
    return {
      ...prod,
      category: prod.category || 'SoftwareSaaS',
      currency: prod.currency || 'MZN',
      approvalStatus: prod.approvalStatus || 'Aprovado',
      salesCount: prod.salesCount !== undefined ? prod.salesCount : salesCount,
      zenofyProductId: prod.zenofyProductId || prod.checkoutSettings?.zenofyProductId || prod.checkoutSettings?.customCheckout?.zenofyProductId,
    };
  },

  /**
   * Ultra-fast product lookup for checkout page & POST /api/checkout (no orders join/count, 60s memory cache).
   */
  async getCheckoutProductById(id: string): Promise<ProductItem | null> {
    const cleanId = (id || '').trim();
    if (!cleanId) return null;

    const cached = checkoutProductCache.get(cleanId.toLowerCase());
    if (cached && cached.expiresAt > Date.now()) {
      return cached.product;
    }

    try {
      let p = await prisma.product.findUnique({
        where: { id: cleanId },
      });
      if (!p) {
        p = await prisma.product.findFirst({
          where: { id: { equals: cleanId, mode: 'insensitive' } },
        });
      }
      if (p) {
        const store = readLocalStore();
        const localMatch = store.products?.find(lp => lp.id.toLowerCase() === cleanId.toLowerCase());
        const zenId =
          (p as any).checkoutSettings?.zenofyProductId ||
          (p as any).checkoutSettings?.customCheckout?.zenofyProductId ||
          localMatch?.zenofyProductId;
        const result: ProductItem = {
          id: p.id,
          name: p.name,
          description: p.description,
          price: p.price,
          imageUrl: p.imageUrl,
          status: p.status as 'ACTIVE' | 'INACTIVE',
          userId: p.userId,
          category: localMatch?.category || 'SoftwareSaaS',
          currency: localMatch?.currency || 'MZN',
          approvalStatus: localMatch?.approvalStatus || 'Aprovado',
          contentDeliveryType: (p as any).contentDeliveryType || localMatch?.contentDeliveryType,
          contentUrl: (p as any).contentUrl || localMatch?.contentUrl,
          materials: ((p as any).materials as any) || localMatch?.materials,
          zenofyProductId: zenId || null,
          tracking: mergeNonEmptyRecord(localMatch?.tracking, ((p as any).checkoutSettings as any)?._tracking),
          checkoutSettings: ((p as any).checkoutSettings as any) || localMatch?.checkoutSettings,
          automation: mergeNonEmptyRecord(localMatch?.automation, ((p as any).checkoutSettings as any)?._automation),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        };
        const expiresAt = Date.now() + CHECKOUT_PRODUCT_TTL_MS;
        checkoutProductCache.set(p.id.toLowerCase(), { product: result, expiresAt });
        checkoutProductCache.set(cleanId.toLowerCase(), { product: result, expiresAt });
        return result;
      }
    } catch (e) {
      console.error('Error fetching checkout product:', e);
    }

    const store = readLocalStore();
    const prod = store.products.find(p => p.id.toLowerCase() === cleanId.toLowerCase());
    return prod || null;
  },

  async getBumpImagesByIds(ids: string[]): Promise<Array<{ id: string; name: string; imageUrl?: string | null }>> {
    const cleanIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    if (cleanIds.length === 0) return [];
    try {
      return await prisma.product.findMany({
        where: { id: { in: cleanIds } },
        select: { id: true, name: true, imageUrl: true },
      });
    } catch {
      const store = readLocalStore();
      return store.products
        .filter((p) => cleanIds.includes(p.id))
        .map((p) => ({ id: p.id, name: p.name, imageUrl: p.imageUrl }));
    }
  },

  async createProduct(data: {
    name: string;
    price: number;
    description?: string;
    imageUrl?: string;
    userId?: string;
    category?: string;
    currency?: string;
    zenofyProductId?: string;
    checkoutSettings?: any;
    contentDeliveryType?: string;
    contentUrl?: string;
    materials?: { name: string; type: string; url?: string }[];
    paymentMethods?: string[];
    allowAffiliation?: boolean;
  }): Promise<ProductItem> {
    let resolvedUserId = data.userId;
    const resolvedZenofyId = data.zenofyProductId || data.checkoutSettings?.zenofyProductId || data.checkoutSettings?.customCheckout?.zenofyProductId;
    try {
      // Garantir que o userId pertence a um usuário real do banco Neon
      if (!resolvedUserId || resolvedUserId === 'admin-user-otterfy') {
        const adminUser = await prisma.user.findFirst({
          where: { email: { equals: 'nhacossfilipe@gmail.com', mode: 'insensitive' } }
        }) || await prisma.user.findFirst();

        if (adminUser) {
          resolvedUserId = adminUser.id;
        } else {
          const newAdmin = await prisma.user.create({
            data: {
              name: 'Pedro Hill',
              email: 'nhacossfilipe@gmail.com',
              passwordHash: '$2a$12$NqNkfS2sP4e0Q.G3wO85z.L499GfK9w3c7kP..',
            },
          });
          resolvedUserId = newAdmin.id;
        }
      }

      const p = await prisma.product.create({
        data: {
          name: data.name,
          price: data.price,
          description: data.description || null,
          imageUrl: data.imageUrl || null,
          userId: resolvedUserId!,
          status: 'ACTIVE',
          contentDeliveryType: data.contentDeliveryType || null,
          contentUrl: data.contentUrl || null,
          materials: (data.materials as any) || null,
          checkoutSettings: (data.checkoutSettings as any) || null,
        },
      });

      const createdItem: ProductItem = {
        id: p.id,
        name: p.name,
        description: p.description,
        price: p.price,
        imageUrl: p.imageUrl,
        status: p.status as 'ACTIVE' | 'INACTIVE',
        userId: p.userId,
        category: data.category || 'Outro',
        currency: data.currency || 'MZN',
        zenofyProductId: resolvedZenofyId || null,
        checkoutSettings: data.checkoutSettings ? {
          ...data.checkoutSettings,
          zenofyProductId: resolvedZenofyId,
          customCheckout: {
            ...(data.checkoutSettings?.customCheckout || {}),
            zenofyProductId: resolvedZenofyId,
          }
        } : (resolvedZenofyId ? { customCheckout: { zenofyProductId: resolvedZenofyId } } : undefined),
        contentDeliveryType: data.contentDeliveryType,
        contentUrl: data.contentUrl,
        materials: data.materials,
        paymentMethods: data.paymentMethods,
        allowAffiliation: data.allowAffiliation,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      };

      try {
        const store = readLocalStore();
        store.products.unshift(createdItem);
        writeLocalStore(store);
      } catch {}

      return createdItem;
    } catch (err) {
      console.error('Prisma createProduct fallback error:', err);
      // Fallback
      const store = readLocalStore();
      const newProduct: ProductItem = {
        id: `prod_${Date.now().toString(36)}`,
        name: data.name,
        price: data.price,
        description: data.description || null,
        imageUrl: data.imageUrl || null,
        userId: resolvedUserId || 'admin-user-otterfy',
        status: 'ACTIVE',
        category: data.category || 'Outro',
        currency: data.currency || 'MZN',
        zenofyProductId: resolvedZenofyId || null,
        checkoutSettings: data.checkoutSettings ? {
          ...data.checkoutSettings,
          zenofyProductId: resolvedZenofyId,
          customCheckout: {
            ...(data.checkoutSettings?.customCheckout || {}),
            zenofyProductId: resolvedZenofyId,
          }
        } : (resolvedZenofyId ? { customCheckout: { zenofyProductId: resolvedZenofyId } } : undefined),
        contentDeliveryType: data.contentDeliveryType,
        contentUrl: data.contentUrl,
        materials: data.materials,
        paymentMethods: data.paymentMethods,
        allowAffiliation: data.allowAffiliation,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      store.products.unshift(newProduct);
      writeLocalStore(store);
      return newProduct;
    }
  },

  async updateProduct(id: string, data: Partial<ProductItem>): Promise<ProductItem | null> {
    // 1. Update local JSON store so all advanced settings (tracking, checkoutSettings, automation, etc.) are always persisted
    const store = readLocalStore();
    const index = store.products.findIndex(p => p.id === id);
    let updatedItem: ProductItem;
    const resolvedZenofyId = data.zenofyProductId || (data.checkoutSettings as any)?.zenofyProductId || (data.checkoutSettings as any)?.customCheckout?.zenofyProductId;
    if (index !== -1) {
      store.products[index] = {
        ...store.products[index],
        ...data,
        zenofyProductId: resolvedZenofyId || store.products[index].zenofyProductId,
        tracking: data.tracking ? { ...store.products[index].tracking, ...data.tracking } : store.products[index].tracking,
        checkoutSettings: data.checkoutSettings ? {
          ...store.products[index].checkoutSettings,
          ...data.checkoutSettings,
          zenofyProductId: resolvedZenofyId || store.products[index].checkoutSettings?.zenofyProductId,
          customCheckout: {
            ...(store.products[index].checkoutSettings?.customCheckout || {}),
            ...(data.checkoutSettings?.customCheckout || {}),
            zenofyProductId: resolvedZenofyId || store.products[index].checkoutSettings?.customCheckout?.zenofyProductId,
          }
        } : store.products[index].checkoutSettings,
        automation: data.automation ? { ...store.products[index].automation, ...data.automation } : store.products[index].automation,
        updatedAt: new Date().toISOString(),
      };
      updatedItem = store.products[index];
      writeLocalStore(store);
    } else {
      updatedItem = {
        id,
        name: data.name || 'Produto',
        price: data.price || 0,
        status: data.status || 'ACTIVE',
        userId: 'admin-user-otterfy',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...data,
      };
      store.products.unshift(updatedItem);
      writeLocalStore(store);
    }

    // 2. Also try to update Prisma if database is connected (storing _tracking and _automation inside checkoutSettings JSON as well)
    try {
      const mergedCheckoutSettings = {
        ...(updatedItem.checkoutSettings || {}),
        ...(updatedItem.tracking ? { _tracking: updatedItem.tracking } : {}),
        ...(updatedItem.automation ? { _automation: updatedItem.automation } : {}),
      };
      await prisma.product.update({
        where: { id },
        data: {
          ...(data.name ? { name: data.name } : {}),
          ...(data.price !== undefined ? { price: data.price } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.imageUrl !== undefined ? { imageUrl: data.imageUrl } : {}),
          ...(data.contentDeliveryType !== undefined ? { contentDeliveryType: data.contentDeliveryType } : {}),
          ...(data.contentUrl !== undefined ? { contentUrl: data.contentUrl } : {}),
          ...(data.materials !== undefined ? { materials: data.materials as any } : {}),
          checkoutSettings: mergedCheckoutSettings as any,
          ...(data.status ? { status: data.status } : {}),
        },
      });
    } catch {
      // Prisma optional fallback
    }

    productMemoryCache.delete(id);
    checkoutProductCache.delete(id.toLowerCase());
    return updatedItem;
  },

  async deleteProduct(id: string): Promise<boolean> {
    const cleanId = (id || '').trim();
    if (!cleanId) return false;
    productMemoryCache.delete(cleanId);
    checkoutProductCache.delete(cleanId.toLowerCase());

    // 1. Delete from Prisma database if connected — NEVER delete APPROVED orders/revenue!
    try {
      const approvedCount = await prisma.order.count({
        where: { productId: cleanId, status: 'APPROVED' },
      });

      // Delete only non-approved transactions and orders linked to this product
      await prisma.transaction.deleteMany({
        where: {
          order: {
            productId: cleanId,
            status: { not: 'APPROVED' },
          },
        },
      });
      await prisma.order.deleteMany({
        where: {
          productId: cleanId,
          status: { not: 'APPROVED' },
        },
      });

      if (approvedCount > 0) {
        // Soft-delete product so it disappears from /dashboard/products while preserving APPROVED sales & revenue
        const existingProd = await prisma.product.findUnique({ where: { id: cleanId } });
        const existingSettings = ((existingProd as any)?.checkoutSettings as Record<string, unknown>) || {};
        await prisma.product.update({
          where: { id: cleanId },
          data: {
            status: 'INACTIVE',
            checkoutSettings: {
              ...existingSettings,
              _deleted: true,
            } as any,
          },
        });
      } else {
        await prisma.product.delete({
          where: { id: cleanId },
        });
      }
    } catch (err: any) {
      console.error('[dbStore.deleteProduct] Prisma delete error:', err?.message || err);
    }

    // 2. Delete from local JSON store (keep approved orders if any)
    try {
      const store = readLocalStore();
      store.products = store.products.filter(p => p.id !== cleanId);
      store.orders = store.orders.filter(o => o.productId !== cleanId || o.status === 'APPROVED');
      writeLocalStore(store);
    } catch (err) {
      console.error('[dbStore.deleteProduct] Local store delete error:', err);
    }

    return true;
  },

  // ORDERS & PAYMENTS
  async getOrders(filters?: { status?: string; startDate?: string; endDate?: string }): Promise<OrderItem[]> {
    try {
      const dbOrders = await prisma.order.findMany({
        where: {
          ...(filters?.status && filters.status !== 'ALL' ? { status: filters.status as any } : {}),
          ...(filters?.startDate || filters?.endDate
            ? {
                createdAt: {
                  ...(filters?.startDate ? { gte: new Date(filters.startDate) } : {}),
                  ...(filters?.endDate ? { lte: new Date(filters.endDate) } : {}),
                },
              }
            : {}),
        },
        orderBy: { createdAt: 'desc' },
        include: {
          product: {
            select: {
              id: true,
              name: true,
              price: true,
              status: true,
              userId: true,
              contentDeliveryType: true,
              contentUrl: true,
              materials: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          customer: {
            select: {
              id: true,
              name: true,
              phone: true,
              email: true,
            },
          },
          transaction: {
            select: {
              id: true,
              method: true,
              status: true,
              zenofyCheckoutId: true,
              zenofyCheckoutUrl: true,
              zenofyTransactionId: true,
            },
          },
        },
      });
      return dbOrders.map(o => {
        const rawMethod = (o.transaction?.method || '').toUpperCase().trim();
        const phoneDigits = (o.customer?.phone || '').replace(/\D/g, '').slice(-9);
        const isEmola = rawMethod.includes('EMOLA') || phoneDigits.startsWith('86') || phoneDigits.startsWith('87');
        const resolvedMethod = isEmola ? 'EMOLA' : (rawMethod || 'MPESA');
        const { utmParams, trackingContext } = splitUtmAndMetaContext(o.utmParams);

        return {
          id: o.id,
          productId: o.productId,
          customerId: o.customerId,
          customerName: o.customer.name,
          customerPhone: o.customer.phone,
          customerEmail: o.customer.email,
          amount: o.amount,
          status: o.status as any,
          hasOrderBump: o.hasOrderBump || false,
          orderBumpTitle: o.orderBumpTitle || undefined,
          orderBumpAmount: o.orderBumpAmount || undefined,
          affiliateRef: o.affiliateRef || undefined,
          utmParams,
          trackingContext,
          createdAt: o.createdAt.toISOString(),
          updatedAt: o.updatedAt.toISOString(),
          product: {
            id: o.product.id,
            name: o.product.name,
            price: o.product.price,
            status: o.product.status as any,
            userId: o.product.userId,
            contentDeliveryType: (o.product as any).contentDeliveryType,
            contentUrl: (o.product as any).contentUrl,
            materials: (o.product as any).materials,
            createdAt: o.product.createdAt.toISOString(),
            updatedAt: o.product.updatedAt.toISOString(),
          },
          transaction: o.transaction ? {
            id: o.transaction.id,
            method: resolvedMethod as any,
            status: o.transaction.status,
            zenofyCheckoutId: o.transaction.zenofyCheckoutId,
            zenofyCheckoutUrl: o.transaction.zenofyCheckoutUrl,
            zenofyTransactionId: o.transaction.zenofyTransactionId,
          } : null,
        };
      });
    } catch (err: any) {
      console.error('[dbStore.getOrders] Database query failed, falling back to local store:', err?.message || err);
      // Fallback
      const store = readLocalStore();
      let orders = store.orders.map(o => {
        const prod = store.products.find(p => p.id === o.productId);
        return { ...o, product: prod || o.product };
      });

      if (filters?.status && filters.status !== 'ALL') {
        orders = orders.filter(o => o.status === filters.status);
      }
      if (filters?.startDate) {
        const start = new Date(filters.startDate);
        orders = orders.filter(o => new Date(o.createdAt) >= start);
      }
      if (filters?.endDate) {
        const end = new Date(filters.endDate);
        orders = orders.filter(o => new Date(o.createdAt) <= end);
      }
      return orders;
    }
  },

  /** Orders persisted only in the local JSON fallback store (e.g. when the DB write failed). */
  getLocalOrders(): OrderItem[] {
    return readLocalStore().orders;
  },

  async getOrderById(id: string): Promise<OrderItem | null> {
    try {
      const o = await prisma.order.findUnique({
        where: { id },
        include: { product: true, customer: true, transaction: true },
      });
      if (o) {
        const rawMethod = (o.transaction?.method || '').toUpperCase().trim();
        const phoneDigits = (o.customer?.phone || '').replace(/\D/g, '').slice(-9);
        const isEmola = rawMethod.includes('EMOLA') || phoneDigits.startsWith('86') || phoneDigits.startsWith('87');
        const resolvedMethod = isEmola ? 'EMOLA' : (rawMethod || 'MPESA');
        const { utmParams, trackingContext } = splitUtmAndMetaContext(o.utmParams);

        return {
          id: o.id,
          productId: o.productId,
          customerId: o.customerId,
          customerName: o.customer.name,
          customerPhone: o.customer.phone,
          customerEmail: o.customer.email,
          amount: o.amount,
          status: o.status as any,
          hasOrderBump: o.hasOrderBump || false,
          orderBumpTitle: o.orderBumpTitle || undefined,
          orderBumpAmount: o.orderBumpAmount || undefined,
          affiliateRef: o.affiliateRef || undefined,
          utmParams,
          trackingContext,
          createdAt: o.createdAt.toISOString(),
          updatedAt: o.updatedAt.toISOString(),
          product: {
            id: o.product.id,
            name: o.product.name,
            price: o.product.price,
            status: o.product.status as any,
            userId: o.product.userId,
            contentDeliveryType: (o.product as any).contentDeliveryType,
            contentUrl: (o.product as any).contentUrl,
            materials: (o.product as any).materials,
            createdAt: o.product.createdAt.toISOString(),
            updatedAt: o.product.updatedAt.toISOString(),
          },
          transaction: o.transaction ? {
            id: o.transaction.id,
            method: resolvedMethod as any,
            status: o.transaction.status,
            zenofyCheckoutId: o.transaction.zenofyCheckoutId,
            zenofyCheckoutUrl: o.transaction.zenofyCheckoutUrl,
            zenofyTransactionId: o.transaction.zenofyTransactionId,
          } : null,
        };
      }
    } catch {
      // ignore
    }

    const store = readLocalStore();
    const order = store.orders.find(o => o.id === id);
    if (!order) return null;
    const prod = store.products.find(p => p.id === order.productId);
    return { ...order, product: prod || order.product };
  },

  async createOrder(data: {
    id?: string;
    productId: string;
    customerName: string;
    customerPhone: string;
    customerEmail?: string;
    amount: number;
    paymentMethod?: 'MPESA' | 'EMOLA';
    hasOrderBump?: boolean;
    orderBumpTitle?: string;
    orderBumpAmount?: number;
    affiliateRef?: string;
    utmParams?: {
      source?: string;
      medium?: string;
      campaign?: string;
      content?: string;
      term?: string;
    };
    trackingContext?: MetaTrackingContext;
  }): Promise<OrderItem> {
    const orderId = data.id || `OTF-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const storedUtmJson = buildStoredUtmPayload(data.utmParams, data.trackingContext);

    try {
      const customer = await prisma.customer.upsert({
        where: { phone: data.customerPhone },
        update: {
          name: data.customerName,
          ...(data.customerEmail ? { email: data.customerEmail } : {}),
        },
        create: {
          name: data.customerName,
          phone: data.customerPhone,
          email: data.customerEmail || null,
        },
      });

      const order = await prisma.order.create({
        data: {
          id: orderId,
          productId: data.productId,
          customerId: customer.id,
          amount: data.amount,
          status: 'PENDING',
          hasOrderBump: data.hasOrderBump || false,
          orderBumpTitle: data.orderBumpTitle || null,
          orderBumpAmount: data.orderBumpAmount || null,
          affiliateRef: data.affiliateRef || null,
          utmParams: (storedUtmJson as any) || null,
          transaction: {
            create: {
              status: 'PENDING',
              method: data.paymentMethod,
            },
          },
        },
        include: {
          customer: {
            select: {
              name: true,
              phone: true,
              email: true,
            },
          },
          transaction: {
            select: {
              id: true,
              method: true,
              status: true,
            },
          },
        },
      });

      return {
        id: order.id,
        productId: order.productId,
        customerId: order.customerId,
        customerName: order.customer.name,
        customerPhone: order.customer.phone,
        customerEmail: order.customer.email,
        amount: order.amount,
        status: order.status as any,
        createdAt: order.createdAt.toISOString(),
        updatedAt: order.updatedAt.toISOString(),
        hasOrderBump: data.hasOrderBump,
        orderBumpTitle: data.orderBumpTitle,
        orderBumpAmount: data.orderBumpAmount,
        affiliateRef: data.affiliateRef,
        utmParams: data.utmParams,
        trackingContext: data.trackingContext,
        transaction: order.transaction ? {
          id: order.transaction.id,
          method: order.transaction.method as any,
          status: order.transaction.status,
        } : null,
      };
    } catch {
      // Fallback
      const store = readLocalStore();
      const newOrder: OrderItem = {
        id: orderId,
        productId: data.productId,
        customerId: `cust_${Date.now()}`,
        customerName: data.customerName,
        customerPhone: data.customerPhone,
        customerEmail: data.customerEmail || null,
        amount: data.amount,
        status: 'PENDING',
        hasOrderBump: data.hasOrderBump,
        orderBumpTitle: data.orderBumpTitle,
        orderBumpAmount: data.orderBumpAmount,
        affiliateRef: data.affiliateRef,
        utmParams: data.utmParams,
        trackingContext: data.trackingContext,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        transaction: {
          id: `tx_${Date.now()}`,
          method: data.paymentMethod || null,
          status: 'PENDING',
        },
      };
      store.orders.unshift(newOrder);
      writeLocalStore(store);
      return newOrder;
    }
  },

  /**
   * Single-query gateway session attachment after checkout dispatch (saves findUnique + local disk write).
   */
  async attachGatewaySession(orderId: string, data: {
    zenofyCheckoutId?: string;
    zenofyCheckoutUrl?: string;
    method?: 'MPESA' | 'EMOLA';
  }) {
    try {
      const updated = await prisma.transaction.updateMany({
        where: { orderId },
        data: {
          ...(data.zenofyCheckoutId ? { zenofyCheckoutId: data.zenofyCheckoutId } : {}),
          ...(data.zenofyCheckoutUrl ? { zenofyCheckoutUrl: data.zenofyCheckoutUrl } : {}),
          ...(data.method ? { method: data.method } : {}),
        },
      });
      if (updated.count > 0) return;
    } catch {
      // fallback to local store below
    }
    await this.updateOrderTransaction(orderId, data);
  },

  async updateOrderTransaction(orderId: string, data: {
    zenofyCheckoutId?: string;
    zenofyCheckoutUrl?: string;
    status?: 'PENDING' | 'APPROVED' | 'DECLINED' | 'REFUNDED' | 'CHARGEBACK' | 'CANCELLED' | 'EXPIRED';
    zenofyTransactionId?: string;
    method?: 'MPESA' | 'EMOLA';
    responsePayload?: any;
  }) {
    try {
      const order = await prisma.order.findUnique({
        where: { id: orderId },
        include: { transaction: true },
      });
      if (order && order.transaction) {
        // Never downgrade an already APPROVED order back to PENDING or EXPIRED
        const safeStatus =
          order.status === 'APPROVED' && (data.status === 'PENDING' || data.status === 'EXPIRED')
            ? undefined
            : data.status;

        await prisma.transaction.update({
          where: { id: order.transaction.id },
          data: {
            ...(data.zenofyCheckoutId ? { zenofyCheckoutId: data.zenofyCheckoutId } : {}),
            ...(data.zenofyCheckoutUrl ? { zenofyCheckoutUrl: data.zenofyCheckoutUrl } : {}),
            ...(safeStatus ? { status: safeStatus as any } : {}),
            ...(data.zenofyTransactionId ? { zenofyTransactionId: data.zenofyTransactionId } : {}),
            ...(data.method ? { method: data.method } : {}),
            ...(data.responsePayload ? { responsePayload: data.responsePayload } : {}),
          },
        });
        if (safeStatus) {
          await prisma.order.update({
            where: { id: orderId },
            data: { status: safeStatus as any },
          });
        }
      }
    } catch {
      // ignore
    }

    // Always update local store too
    const store = readLocalStore();
    const orderIndex = store.orders.findIndex(o => o.id === orderId);
    if (orderIndex !== -1) {
      const ord = store.orders[orderIndex];
      const safeLocalStatus =
        ord.status === 'APPROVED' && (data.status === 'PENDING' || data.status === 'EXPIRED')
          ? ord.status
          : data.status || ord.status;
      store.orders[orderIndex] = {
        ...ord,
        status: safeLocalStatus,
        updatedAt: new Date().toISOString(),
        transaction: {
          ...(ord.transaction || { id: `tx_${Date.now()}`, status: 'PENDING' }),
          ...data,
          status: safeLocalStatus,
        },
      };
      writeLocalStore(store);
    }
  },

  // KPIS
  async getKPIs(cachedOrders?: OrderItem[]) {
    const orders = cachedOrders || (await this.getOrders());
    const approvedOrders = orders.filter(o => o.status === 'APPROVED');

    const mozNow = getMozambiqueDate();
    const startOfToday = createMozambiqueDateUtc(mozNow.getUTCFullYear(), mozNow.getUTCMonth(), mozNow.getUTCDate(), 0, 0, 0, 0);

    // Current calendar week in Mozambique (Segunda-feira às 00:00:00 CAT)
    const mozDayOfWeek = mozNow.getUTCDay();
    const diffToMonday = mozDayOfWeek === 0 ? 6 : mozDayOfWeek - 1;
    const startOfThisWeek = createMozambiqueDateUtc(
      mozNow.getUTCFullYear(),
      mozNow.getUTCMonth(),
      mozNow.getUTCDate() - diffToMonday,
      0, 0, 0, 0
    );

    // Current calendar month in Mozambique (Dia 1 às 00:00:00 CAT)
    const startOfThisMonth = createMozambiqueDateUtc(mozNow.getUTCFullYear(), mozNow.getUTCMonth(), 1, 0, 0, 0, 0);

    const todayOrders = approvedOrders.filter(o => new Date(o.createdAt) >= startOfToday);
    const weekOrders = approvedOrders.filter(o => new Date(o.createdAt) >= startOfThisWeek);
    const monthOrders = approvedOrders.filter(o => new Date(o.createdAt) >= startOfThisMonth);

    const todayRev = todayOrders.reduce((acc, curr) => acc + curr.amount, 0);
    const weekRev = weekOrders.reduce((acc, curr) => acc + curr.amount, 0);
    const monthRev = monthOrders.reduce((acc, curr) => acc + curr.amount, 0);

    return {
      today: { revenue: todayRev, salesCount: todayOrders.length, percentChange: 0 },
      thisWeek: { revenue: weekRev, salesCount: weekOrders.length, percentChange: 0 },
      thisMonth: { revenue: monthRev, salesCount: monthOrders.length, percentChange: 0 },
      recentTransactions: orders.slice(0, 20).map(o => ({
        id: o.id,
        reference: o.id,
        amount: o.amount,
        status: o.status,
        productName: o.product?.name || 'Produto',
        date: o.createdAt,
        method: o.transaction?.method || 'MPESA',
      })),
    };
  },
};

export default dbStore;
