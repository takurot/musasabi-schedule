import { readFile } from 'node:fs/promises';

/**
 * @template T
 * @param {string} url
 * @param {string} token
 * @param {RequestInit} [init]
 * @returns {Promise<T>}
 */
async function d1Request(url, token, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('D1 API error');
  const body = /** @type {{ success?: boolean, result: T } | null} */ (
    await response.json()
  );
  if (body?.success !== true) throw new Error('D1 API error');
  return body.result;
}

export async function verifiedRemoteD1(configPath) {
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const { accountId, databaseId, databaseName } = config;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (
    Object.keys(config).length !== 3 ||
    typeof accountId !== 'string' ||
    !/^[a-f0-9]{32}$/.test(accountId) ||
    typeof databaseId !== 'string' ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(databaseId) ||
    typeof databaseName !== 'string' ||
    !databaseName ||
    !token?.trim()
  )
    throw new Error('Invalid remote target');

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}`;
  /** @type {{ uuid?: string, name?: string } | null} */
  const database = await d1Request(url, token);
  if (database?.uuid !== databaseId || database.name !== databaseName)
    throw new Error('Unexpected database identity');

  /** @type {(sql: string, params: string[]) => Promise<{success: boolean, meta?: {changes: number}, results?: Record<string, unknown>[]}[]>} */
  const query = (sql, params) =>
    d1Request(`${url}/query`, token, {
      method: 'POST',
      body: JSON.stringify({ sql, params }),
    });
  return query;
}
