import type { Locator, Page } from '@playwright/test';

export async function openLunchAnswer(page: Page, row: Locator) {
  await row.getByRole('button', { name: /のお弁当を編集/ }).click();
  return page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
}
