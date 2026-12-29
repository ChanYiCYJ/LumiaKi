import { base64ToBytes, bytesToBase64, randomBytes } from './crypto';

/**
 * Provider API keys optionally saved from the admin UI are encrypted with
 * AES-256-GCM before they reach D1. The 32-byte master key is a Worker Secret
 * and is never stored alongside the ciphertext.
 */
export const PROVIDER_CREDENTIAL_KEY_ENV = 'CREDENTIALS_ENCRYPTION_KEY';
const AAD_PREFIX = 'lumiaki-provider-key:v1';

export interface ProviderCredentialBinding {
  providerId: string;
  baseUrl: string;
  secretName: string;
}

export interface EncryptedProviderCredential {
  ciphertext: string;
  iv: string;
}

export type ProviderCredentialKeyStatus = 'ready' | 'missing' | 'invalid';

/**
 * Accepts a base64/base64url-encoded 32-byte key or 64 hex characters.
 * Invalid values are reported as a status, never echoed or logged.
 */
export function parseProviderCredentialKey(
  raw: string | undefined,
): Uint8Array<ArrayBuffer> | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;

  let bytes: Uint8Array<ArrayBuffer>;
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    bytes = new Uint8Array(32);
    for (let index = 0; index < 32; index += 1) {
      bytes[index] = Number.parseInt(trimmed.slice(index * 2, index * 2 + 2), 16);
    }
  } else {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    try {
      bytes = base64ToBytes(padded);
    } catch {
      return null;
    }
  }
  return bytes.length === 32 ? bytes : null;
}

export function providerCredentialKeyStatus(
  raw: string | undefined,
): ProviderCredentialKeyStatus {
  if (typeof raw !== 'string' || !raw.trim()) return 'missing';
  return parseProviderCredentialKey(raw) ? 'ready' : 'invalid';
}

function additionalData(binding: ProviderCredentialBinding): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(
    [AAD_PREFIX, binding.providerId, binding.baseUrl, binding.secretName].join('\n'),
  );
}

async function importEncryptionKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptProviderApiKey(
  rawKey: string,
  plaintext: string,
  binding: ProviderCredentialBinding,
): Promise<EncryptedProviderCredential> {
  const keyBytes = parseProviderCredentialKey(rawKey);
  if (!keyBytes) {
    throw new Error('Provider 凭据加密密钥未配置或格式不正确');
  }
  const key = await importEncryptionKey(keyBytes);
  const iv = randomBytes(12);
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(binding) },
    key,
    new TextEncoder().encode(plaintext),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(ciphertext)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Returns null for a missing/wrong master key, tampered ciphertext, or a
 * Provider binding mismatch. Callers should treat every null as unusable.
 */
export async function decryptProviderApiKey(
  rawKey: string,
  encrypted: EncryptedProviderCredential,
  binding: ProviderCredentialBinding,
): Promise<string | null> {
  const keyBytes = parseProviderCredentialKey(rawKey);
  if (!keyBytes) return null;
  try {
    const key = await importEncryptionKey(keyBytes);
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(encrypted.iv),
        additionalData: additionalData(binding),
      },
      key,
      base64ToBytes(encrypted.ciphertext),
    );
    const value = new TextDecoder().decode(plaintext).trim();
    return value.length > 0 ? value : null;
  } catch {
    return null;
  }
}
