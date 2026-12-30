const BUNDLE_MAGIC = 'orbital-relay-encrypted-bundle-v1';
const PBKDF2_ITERATIONS = 250_000;

export interface EncryptedBundle {
  schema: typeof BUNDLE_MAGIC;
  createdAt: string;
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function isEncryptedBundle(rawText: string): boolean {
  try {
    const parsed = JSON.parse(rawText) as { schema?: string };
    return parsed.schema === BUNDLE_MAGIC;
  } catch {
    return false;
  }
}

export async function encryptWorkflowBundle(
  plainJson: string,
  passphrase: string,
): Promise<string> {
  if (passphrase.length < 8) {
    throw new Error('Passphrase must be at least 8 characters long.');
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const encoded = new TextEncoder().encode(plainJson);

  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    encoded as BufferSource,
  );

  const bundle: EncryptedBundle = {
    schema: BUNDLE_MAGIC,
    createdAt: new Date().toISOString(),
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
  return JSON.stringify(bundle, null, 2);
}

export async function decryptWorkflowBundle(
  bundleText: string,
  passphrase: string,
): Promise<string> {
  const parsed = JSON.parse(bundleText) as Partial<EncryptedBundle>;
  if (
    parsed.schema !== BUNDLE_MAGIC ||
    typeof parsed.salt !== 'string' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ciphertext !== 'string'
  ) {
    throw new Error('Invalid encrypted bundle format.');
  }
  const iterations =
    typeof parsed.iterations === 'number' && parsed.iterations >= 100_000 && parsed.iterations <= 1_000_000
      ? parsed.iterations
      : PBKDF2_ITERATIONS;

  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const ciphertext = base64ToBytes(parsed.ciphertext);
  const key = await deriveAesKey(passphrase, salt, iterations);

  try {
    const plainBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource,
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted bundle.');
  }
}
