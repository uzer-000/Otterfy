import crypto from 'crypto';

const PREFIX = 'enc:v1:';

function deriveKey(): Buffer | null {
  const rawSecret =
    process.env.ENCRYPTION_KEY ||
    process.env.AUTH_SECRET ||
    (process.env.NODE_ENV !== 'production' ? 'otterfy-dev-encryption-key' : '');
  if (!rawSecret) return null;
  return crypto.createHash('sha256').update(rawSecret).digest();
}

export function isEncryptedValue(value: string): boolean {
  return value.startsWith(PREFIX);
}

/**
 * Encrypts sensitive strings (tokens, API keys, secrets) with AES-256-GCM before persisting.
 */
export function encryptSecretValue(plaintext: string): string {
  if (!plaintext || isEncryptedValue(plaintext)) return plaintext;
  const key = deriveKey();
  if (!key) return plaintext;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return `${PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

/**
 * Decrypts AES-256-GCM encrypted secrets; transparently returns legacy plaintext values.
 */
export function decryptSecretValue(stored: string): string {
  if (!stored || !isEncryptedValue(stored)) return stored;
  const key = deriveKey();
  if (!key) return '';

  try {
    const body = stored.slice(PREFIX.length);
    const [ivB64, tagB64, dataB64] = body.split('.');
    if (!ivB64 || !tagB64 || !dataB64) return '';

    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const encrypted = Buffer.from(dataB64, 'base64url');

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
