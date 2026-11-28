export function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(
    '',
  );
}

export const passwordIterations = 100_000;
const bytes = (value: string) =>
  Uint8Array.from(value.match(/../g) ?? [], (pair) =>
    Number.parseInt(pair, 16),
  );

async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: bytes(salt),
        iterations: passwordIterations,
      },
      key,
      256,
    ),
  );
}

export type Credential = {
  password_hash: string;
  salt: string;
  iterations: number;
};
const dummy = '0'.repeat(64);

export async function matchesPassword(
  password: string,
  credential: Credential | null,
) {
  const usable =
    credential?.iterations === passwordIterations &&
    /^[a-f0-9]{32}$/.test(credential.salt) &&
    /^[a-f0-9]{64}$/.test(credential.password_hash);
  const computed = await derive(
    password,
    usable ? credential.salt : dummy.slice(0, 32),
  );
  const expected = bytes(usable ? credential.password_hash : dummy);
  // Workerd's Web Crypto extension; the DOM/Node declaration is narrower.
  const subtle = crypto.subtle as SubtleCrypto & {
    timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean;
  };
  const equal = subtle.timingSafeEqual(computed, expected);
  return equal && usable === true;
}

export async function createCredential(password: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return {
    salt,
    passwordHash: hex(await derive(password, salt)),
    iterations: passwordIterations,
  };
}

export const normalizeLoginName = (value: string) =>
  value.normalize('NFKC').trim().toLowerCase();
export const loginNamePattern = /^[a-z0-9][a-z0-9_.-]{0,79}$/;
