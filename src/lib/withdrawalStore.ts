import fs from 'fs';
import path from 'path';
import prisma from '@/lib/prisma';
import dbStore from '@/lib/store';
import {
  calculateBalanceSummary,
  getSaleReleaseInfo,
  type ApprovedOrderForBalance,
} from '@/lib/financialRules';
import { dispatchWithdrawalWebPush } from '@/services/tracking/dispatcher';
import {
  formatWithdrawalNotificationMessage,
  WITHDRAWAL_NOTIFICATION_TITLE,
} from '@/lib/utils';

export interface WithdrawalRecord {
  id: string;
  recipientName: string;
  method: 'MPESA' | 'EMOLA' | 'BANK';
  destination: string;
  bankName?: string;
  amount: number;
  fee: number;
  netAmount: number;
  status: 'COMPLETED' | 'PENDING' | 'REJECTED';
  submittedAt: string;
  processedAt?: string;
  reference: string;
}

export interface PayoutAccount {
  id: string;
  type: 'MPESA' | 'EMOLA' | 'BANK';
  holderName: string;
  identifier: string; // phone or NIB
  bankName?: string;
  isDefault: boolean;
}

export interface WithdrawalPushState {
  notifiedReleasedOrderIds: string[];
  lastPushAt: string | null;
  lastPushAmount: number;
  lastPushBatchId: string | null;
  lastPushTitle: string | null;
  lastPushMessage: string | null;
}

export interface WithdrawalPushStatus {
  hasAvailableBalance: boolean;
  availableBalance: number;
  pushSent: boolean;
  justDispatched: boolean;
  lastPushAt: string | null;
  lastPushAmount: number;
  lastPushBatchId: string | null;
  title: string;
  message: string;
  unnotifiedOrderIds: string[];
}

const WITHDRAWALS_FILE = path.join(process.cwd(), 'data', 'withdrawals.json');
const ACCOUNTS_FILE = path.join(process.cwd(), 'data', 'payout-accounts.json');
const PUSH_STATE_FILE = path.join(process.cwd(), 'data', 'withdrawal-push-state.json');

const DB_KEY_WITHDRAWALS = '__system_withdrawals__@otterfy.internal';
const DB_KEY_ACCOUNTS = '__system_payout_accounts__@otterfy.internal';
const DB_KEY_PUSH_STATE = '__system_withdrawal_push_state__@otterfy.internal';

const DEFAULT_ACCOUNTS: PayoutAccount[] = [
  {
    id: 'acc-1',
    type: 'MPESA',
    holderName: 'Titular Otterfy',
    identifier: '+258 84 901 2345',
    isDefault: true,
  },
  {
    id: 'acc-2',
    type: 'BANK',
    holderName: 'Otterfy Digital Lda',
    identifier: '0001 0000 1234 5678 9012 3',
    bankName: 'Millennium BIM',
    isDefault: false,
  },
];

const DEFAULT_PUSH_STATE: WithdrawalPushState = {
  notifiedReleasedOrderIds: [],
  lastPushAt: null,
  lastPushAmount: 0,
  lastPushBatchId: null,
  lastPushTitle: null,
  lastPushMessage: null,
};

function ensureDataDir() {
  try {
    const dataDir = path.join(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
  } catch {}
}

async function readDbJson<T>(emailKey: string): Promise<T | null> {
  try {
    const row = await prisma.user.findUnique({
      where: { email: emailKey },
      select: { avatarImage: true },
    });
    if (row?.avatarImage) {
      return JSON.parse(row.avatarImage) as T;
    }
  } catch {}
  return null;
}

async function writeDbJson(emailKey: string, name: string, value: unknown): Promise<void> {
  try {
    const serialized = JSON.stringify(value);
    await prisma.user.upsert({
      where: { email: emailKey },
      create: {
        email: emailKey,
        name,
        passwordHash: '__system_config_row__',
        avatarImage: serialized,
      },
      update: {
        avatarImage: serialized,
      },
    });
  } catch (err) {
    console.warn(`[WithdrawalStore DB Persist Warning (${name})]:`, err);
  }
}

export async function getWithdrawalsAsync(): Promise<WithdrawalRecord[]> {
  const fromDb = await readDbJson<WithdrawalRecord[]>(DB_KEY_WITHDRAWALS);
  if (Array.isArray(fromDb)) {
    return fromDb.filter((w) => w.id !== 'w-init-1' && w.id !== 'w-init-2');
  }

  try {
    ensureDataDir();
    if (fs.existsSync(WITHDRAWALS_FILE)) {
      const parsed: WithdrawalRecord[] = JSON.parse(fs.readFileSync(WITHDRAWALS_FILE, 'utf8'));
      const cleaned = Array.isArray(parsed)
        ? parsed.filter((w) => w.id !== 'w-init-1' && w.id !== 'w-init-2')
        : [];
      return cleaned;
    }
  } catch {}

  return [];
}

export async function saveWithdrawalsAsync(list: WithdrawalRecord[]): Promise<void> {
  await writeDbJson(DB_KEY_WITHDRAWALS, 'System Withdrawals', list);
  try {
    ensureDataDir();
    fs.writeFileSync(WITHDRAWALS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {}
}

export async function getPayoutAccountsAsync(): Promise<PayoutAccount[]> {
  const fromDb = await readDbJson<PayoutAccount[]>(DB_KEY_ACCOUNTS);
  if (Array.isArray(fromDb) && fromDb.length > 0) {
    return fromDb;
  }

  try {
    ensureDataDir();
    if (fs.existsSync(ACCOUNTS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    } else {
      fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(DEFAULT_ACCOUNTS, null, 2), 'utf8');
    }
  } catch {}

  return DEFAULT_ACCOUNTS;
}

export async function savePayoutAccountsAsync(list: PayoutAccount[]): Promise<void> {
  await writeDbJson(DB_KEY_ACCOUNTS, 'System Payout Accounts', list);
  try {
    ensureDataDir();
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(list, null, 2), 'utf8');
  } catch {}
}

export async function getWithdrawalPushStateAsync(): Promise<WithdrawalPushState> {
  const fromDb = await readDbJson<WithdrawalPushState>(DB_KEY_PUSH_STATE);
  if (fromDb && Array.isArray(fromDb.notifiedReleasedOrderIds)) {
    return { ...DEFAULT_PUSH_STATE, ...fromDb };
  }

  try {
    ensureDataDir();
    if (fs.existsSync(PUSH_STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PUSH_STATE_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.notifiedReleasedOrderIds)) {
        return { ...DEFAULT_PUSH_STATE, ...parsed };
      }
    }
  } catch {}

  return { ...DEFAULT_PUSH_STATE };
}

export async function saveWithdrawalPushStateAsync(state: WithdrawalPushState): Promise<void> {
  await writeDbJson(DB_KEY_PUSH_STATE, 'System Withdrawal Push State', state);
  try {
    ensureDataDir();
    fs.writeFileSync(PUSH_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
  } catch {}
}

export function getReleasedOrderIds(
  approvedOrders: ApprovedOrderForBalance[],
  nowMs: number = Date.now()
): string[] {
  return approvedOrders
    .filter((o) => getSaleReleaseInfo(o.amount, o.createdAt, nowMs).isReleased)
    .map((o) => o.id);
}

/**
 * Checks whether any released balance is available for withdrawal and ensures a
 * Web Push ("Saque a caminho") notification is sent once per released batch.
 * Withdrawals are unlocked only after this push has been dispatched.
 */
export async function checkAndDispatchWithdrawalAvailablePush(options?: {
  force?: boolean;
  approvedOrders?: ApprovedOrderForBalance[];
  withdrawals?: WithdrawalRecord[];
  nowMs?: number;
}): Promise<WithdrawalPushStatus> {
  const nowMs = options?.nowMs ?? Date.now();
  const approvedOrders =
    options?.approvedOrders ??
    (await dbStore.getOrders()).filter((o) => o.status === 'APPROVED');
  const withdrawals = options?.withdrawals ?? (await getWithdrawalsAsync());

  const summary = calculateBalanceSummary(approvedOrders, withdrawals, nowMs);
  const availableBalance = summary.availableBalance;
  const releasedIds = getReleasedOrderIds(approvedOrders, nowMs);
  const state = await getWithdrawalPushStateAsync();

  const notifiedSet = new Set(state.notifiedReleasedOrderIds);
  const unnotifiedOrderIds = releasedIds.filter((id) => !notifiedSet.has(id));

  if (availableBalance <= 0) {
    return {
      hasAvailableBalance: false,
      availableBalance: 0,
      pushSent: false,
      justDispatched: false,
      lastPushAt: state.lastPushAt,
      lastPushAmount: state.lastPushAmount,
      lastPushBatchId: state.lastPushBatchId,
      title: WITHDRAWAL_NOTIFICATION_TITLE,
      message: formatWithdrawalNotificationMessage(0),
      unnotifiedOrderIds: [],
    };
  }

  const needsPush =
    Boolean(options?.force) ||
    unnotifiedOrderIds.length > 0 ||
    !state.lastPushAt;

  if (needsPush) {
    const batchId = `${Date.now()}`;
    const dispatchResult = await dispatchWithdrawalWebPush(availableBalance, batchId);

    const nextIds = Array.from(new Set([...state.notifiedReleasedOrderIds, ...releasedIds]));
    const nextState: WithdrawalPushState = {
      notifiedReleasedOrderIds: nextIds,
      lastPushAt: new Date(nowMs).toISOString(),
      lastPushAmount: availableBalance,
      lastPushBatchId: batchId,
      lastPushTitle: dispatchResult.title,
      lastPushMessage: dispatchResult.body,
    };

    await saveWithdrawalPushStateAsync(nextState);

    return {
      hasAvailableBalance: true,
      availableBalance,
      pushSent: true,
      justDispatched: true,
      lastPushAt: nextState.lastPushAt,
      lastPushAmount: nextState.lastPushAmount,
      lastPushBatchId: nextState.lastPushBatchId,
      title: dispatchResult.title,
      message: dispatchResult.body,
      unnotifiedOrderIds: [],
    };
  }

  return {
    hasAvailableBalance: true,
    availableBalance,
    pushSent: true,
    justDispatched: false,
    lastPushAt: state.lastPushAt,
    lastPushAmount: state.lastPushAmount || availableBalance,
    lastPushBatchId: state.lastPushBatchId,
    title: state.lastPushTitle || WITHDRAWAL_NOTIFICATION_TITLE,
    message: state.lastPushMessage || formatWithdrawalNotificationMessage(availableBalance),
    unnotifiedOrderIds: [],
  };
}
