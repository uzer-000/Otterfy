import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import { zenofyProvider, DEFAULT_ZENOFY_API_KEY, DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID } from './zenofy';
import { E2PaymentProvider } from './e2payment';
import { EscalePayProvider } from './escalepay';

const CONFIG_EMAIL_GATEWAYS = '__system_gateways__@otterfy.internal';
let memoryGateways: StoredGatewayConfig[] | null = null;
let memoryGatewaysExpiresAt = 0;
const GATEWAYS_CACHE_TTL_MS = 60_000;

export interface StoredGatewayConfig {
  id: string;
  name: string;
  status: 'Ativo' | 'Inativo';
  environment: 'Produção' | 'Sandbox';
  credentials: Record<string, string>;
  updatedAt?: string;
}

const GATEWAYS_FILE_PATH = path.join(process.cwd(), 'data', 'gateways.json');

function ensureGatewaysFile() {
  const dir = path.dirname(GATEWAYS_FILE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(GATEWAYS_FILE_PATH)) {
    const initial: StoredGatewayConfig[] = [
      {
        id: 'mpesa',
        name: 'M-Pesa (Vodacom)',
        status: 'Ativo',
        environment: 'Produção',
        credentials: {
          shortcode: '171717',
          passkey: '',
          consumerKey: '',
          consumerSecret: '',
        },
      },
      {
        id: 'emola',
        name: 'e-Mola (Movitel)',
        status: 'Ativo',
        environment: 'Produção',
        credentials: {
          merchantCode: 'EMOLA_OTF_01',
          apiKey: '',
        },
      },
      {
        id: 'stripe',
        name: 'Cards (Stripe)',
        status: 'Ativo',
        environment: 'Produção',
        credentials: {
          publishableKey: '',
          secretKey: '',
        },
      },
      {
        id: 'emis',
        name: 'Multicaixa (EMIS GPO)',
        status: 'Inativo',
        environment: 'Produção',
        credentials: {
          merchantId: '',
          terminalId: '',
        },
      },
      {
        id: 'payfast',
        name: 'PayFast (South Africa)',
        status: 'Inativo',
        environment: 'Produção',
        credentials: {
          merchantId: '',
          merchantKey: '',
        },
      },
      {
        id: 'zenofy',
        name: 'Zenofy APIs',
        status: 'Ativo',
        environment: 'Produção',
        credentials: {
          apiKey: '',
          productId: process.env.ZENOFY_PRODUCT_ID || '6a14cb656c431b52f6375dc2',
          gatewayProductId: process.env.ZENOFY_GATEWAY_PRODUCT_ID || DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID,
          webhookSecret: process.env.ZENOFY_WEBHOOK_SECRET || '',
        },
      },
      {
        id: 'e2payment',
        name: 'E2 Payment',
        status: 'Inativo',
        environment: 'Produção',
        credentials: {
          clientId: process.env.E2PAYMENT_CLIENT_ID || '',
          clientSecret: process.env.E2PAYMENT_CLIENT_SECRET || '',
          callbackUrl: '',
        },
      },
      {
        id: 'escalepay',
        name: 'EscalePay API',
        status: 'Inativo',
        environment: 'Produção',
        credentials: {
          publicKey: process.env.ESCALEPAY_PUBLIC_KEY || '',
          secretKey: process.env.ESCALEPAY_SECRET_KEY || '',
          accountToken: process.env.ESCALEPAY_ACCOUNT_TOKEN || '',
        },
      },
      {
        id: 'lojou',
        name: 'Lojou API',
        status: 'Inativo',
        environment: 'Produção',
        credentials: {
          merchantId: '',
          accessToken: '',
          webhookKey: '',
        },
      },
    ];
    fs.writeFileSync(GATEWAYS_FILE_PATH, JSON.stringify(initial, null, 2), 'utf8');
  }
}

export function getAllGateways(): StoredGatewayConfig[] {
  if (memoryGateways && memoryGateways.length > 0) return memoryGateways;
  try {
    ensureGatewaysFile();
    const content = fs.readFileSync(GATEWAYS_FILE_PATH, 'utf8');
    memoryGateways = JSON.parse(content);
    return memoryGateways || [];
  } catch (e) {
    console.error('Erro ao ler gateways.json:', e);
    return [];
  }
}

export async function getAllGatewaysAsync(): Promise<StoredGatewayConfig[]> {
  if (memoryGateways && memoryGateways.length > 0 && memoryGatewaysExpiresAt > Date.now()) return memoryGateways;
  try {
    const row = await prisma.user.findUnique({
      where: { email: CONFIG_EMAIL_GATEWAYS },
      select: { avatarImage: true },
    });
    if (row?.avatarImage) {
      const parsed = JSON.parse(row.avatarImage);
      if (Array.isArray(parsed) && parsed.length > 0) {
        memoryGateways = parsed;
        memoryGatewaysExpiresAt = Date.now() + GATEWAYS_CACHE_TTL_MS;
        return parsed;
      }
    }
  } catch {}
  const local = getAllGateways();
  memoryGatewaysExpiresAt = Date.now() + GATEWAYS_CACHE_TTL_MS;
  return local;
}

export function saveGatewayConfig(
  id: string,
  updates: Partial<StoredGatewayConfig>
): StoredGatewayConfig[] {
  ensureGatewaysFile();
  const all = getAllGateways();
  const index = all.findIndex((g) => g.id === id);

  if (index >= 0) {
    all[index] = {
      ...all[index],
      ...updates,
      credentials: {
        ...all[index].credentials,
        ...(updates.credentials || {}),
      },
      updatedAt: new Date().toISOString(),
    };
  } else {
    all.push({
      id,
      name: updates.name || id,
      status: updates.status || 'Inativo',
      environment: updates.environment || 'Produção',
      credentials: updates.credentials || {},
      updatedAt: new Date().toISOString(),
    });
  }

  memoryGateways = all;
  memoryGatewaysExpiresAt = Date.now() + GATEWAYS_CACHE_TTL_MS;

  // Persist to Neon DB asynchronously so changes are immediately live across all serverless instances
  prisma.user.upsert({
    where: { email: CONFIG_EMAIL_GATEWAYS },
    create: {
      email: CONFIG_EMAIL_GATEWAYS,
      name: 'System Gateways Config',
      passwordHash: '__system_gateways_hash__',
      avatarImage: JSON.stringify(all),
    },
    update: {
      avatarImage: JSON.stringify(all),
    },
  }).catch(() => {});

  try {
    fs.writeFileSync(GATEWAYS_FILE_PATH, JSON.stringify(all, null, 2), 'utf8');
  } catch {}
  return all;
}

export function getActiveGateway(): StoredGatewayConfig | null {
  const all = getAllGateways();
  const realIds = ['zenofy', 'e2payment', 'escalepay'];
  return (
    all.find((g) => realIds.includes(g.id) && g.status === 'Ativo') ||
    all.find((g) => g.status === 'Ativo') ||
    all[0] ||
    null
  );
}

export async function getActiveGatewayAsync(): Promise<StoredGatewayConfig | null> {
  const all = await getAllGatewaysAsync();
  const realIds = ['zenofy', 'e2payment', 'escalepay'];
  return (
    all.find((g) => realIds.includes(g.id) && g.status === 'Ativo') ||
    all.find((g) => g.status === 'Ativo') ||
    all[0] ||
    null
  );
}

export interface DispatchCheckoutParams {
  orderId: string;
  amount: number;
  productName: string;
  hasOrderBump?: boolean;
  orderBumpTitle?: string;
  zenofyProductId?: string;
  customer: {
    name: string;
    phone: string;
    email?: string;
  };
  paymentMethod?: 'MPESA' | 'EMOLA';
  baseUrl: string;
}

export interface DispatchCheckoutResult {
  gatewayId: string;
  checkoutUrl: string;
  transactionId?: string;
  status: 'PENDING' | 'APPROVED' | 'REDIRECT';
  mode: 'real' | 'demo';
  message?: string;
}

export async function dispatchCheckout(params: DispatchCheckoutParams): Promise<DispatchCheckoutResult> {
  const activeGateway = await getActiveGatewayAsync();
  const description = params.hasOrderBump
    ? `${params.productName} + ${params.orderBumpTitle || 'Order Bump'}`
    : params.productName;

  // 1. Zenofy
  if (activeGateway?.id === 'zenofy') {
    const creds = activeGateway.credentials || {};
    const apiKey = process.env.ZENOFY_API_KEY || creds.apiKey || DEFAULT_ZENOFY_API_KEY;
    const targetProductId =
      params.zenofyProductId ||
      creds.gatewayProductId ||
      process.env.ZENOFY_GATEWAY_PRODUCT_ID ||
      DEFAULT_ZENOFY_GATEWAY_PRODUCT_ID;

    if (apiKey) {
      const res = await zenofyProvider.createCheckoutOrder({
        productId: targetProductId,
        amount: params.amount,
        reference: params.orderId,
        description,
        customer: params.customer,
        apiKey,
        successUrl: `${params.baseUrl}/pay/success?ref=${params.orderId}`,
        cancelUrl: `${params.baseUrl}/pay/cancel?ref=${params.orderId}`,
      });

      return {
        gatewayId: 'zenofy',
        checkoutUrl: res.checkout_url,
        transactionId: res.checkout_id,
        status: 'REDIRECT',
        mode: 'real',
      };
    }
  }

  // 2. E2Payment (USSD Push Native)
  if (activeGateway?.id === 'e2payment') {
    const creds = activeGateway.credentials;
    const clientId = creds.clientId || process.env.E2PAYMENT_CLIENT_ID;
    const clientSecret = creds.clientSecret || process.env.E2PAYMENT_CLIENT_SECRET;

    if (clientId && clientSecret) {
      const e2 = new E2PaymentProvider({
        clientId,
        clientSecret,
        environment: activeGateway.environment,
      });

      const res = await e2.createCharge({
        amount: params.amount,
        reference: params.orderId,
        description,
        customer: params.customer,
        callbackUrl: `${params.baseUrl}/api/webhooks/e2payment`,
      });

      return {
        gatewayId: 'e2payment',
        checkoutUrl: `${params.baseUrl}/pay/success?ref=${params.orderId}&gateway=e2payment&status=pending`,
        transactionId: res.transaction_id,
        status: 'PENDING',
        mode: 'real',
        message: 'Pedido de pagamento USSD enviado para o telemóvel do cliente.',
      };
    }
  }

  // 3. EscalePay
  if (activeGateway?.id === 'escalepay') {
    const creds = activeGateway.credentials;
    const publicKey = creds.publicKey || process.env.ESCALEPAY_PUBLIC_KEY;
    const secretKey = creds.secretKey || process.env.ESCALEPAY_SECRET_KEY;

    if (publicKey && secretKey) {
      const ep = new EscalePayProvider({
        publicKey,
        secretKey,
        accountToken: creds.accountToken,
        environment: activeGateway.environment,
      });

      const res = await ep.createCheckout({
        amount: params.amount,
        reference: params.orderId,
        description,
        customer: params.customer,
        paymentMethod: params.paymentMethod,
        returnUrl: `${params.baseUrl}/pay/success?ref=${params.orderId}`,
        callbackUrl: `${params.baseUrl}/api/webhooks/escalepay`,
      });

      return {
        gatewayId: 'escalepay',
        checkoutUrl: res.checkout_url,
        transactionId: res.checkout_id,
        status: 'REDIRECT',
        mode: 'real',
      };
    }
  }

  // 4. Fallback to Zenofy with default credentials
  const fallbackApiKey = process.env.ZENOFY_API_KEY || DEFAULT_ZENOFY_API_KEY;
  const fallbackProductId = params.zenofyProductId || process.env.ZENOFY_PRODUCT_ID || '6a14cb656c431b52f6375dc2';

  const res = await zenofyProvider.createCheckoutOrder({
    productId: fallbackProductId,
    amount: params.amount,
    reference: params.orderId,
    description,
    customer: params.customer,
    apiKey: fallbackApiKey,
    successUrl: `${params.baseUrl}/pay/success?ref=${params.orderId}`,
    cancelUrl: `${params.baseUrl}/pay/cancel?ref=${params.orderId}`,
  });

  return {
    gatewayId: 'zenofy',
    checkoutUrl: res.checkout_url,
    transactionId: res.checkout_id,
    status: 'REDIRECT',
    mode: 'real',
  };
}
