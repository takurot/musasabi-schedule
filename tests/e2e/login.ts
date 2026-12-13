import { expect, type Page } from '@playwright/test';

export async function login(
  page: Page,
  role: 'admin' | 'general' | 'other' = 'admin',
  password = role === 'admin'
    ? 'synthetic e2e password'
    : role === 'general'
      ? 'synthetic general password'
      : 'synthetic second team password',
) {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill(`e2e-${role}`);
  await page.getByLabel(/^パスワード/).fill(password);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
}
