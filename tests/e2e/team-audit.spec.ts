import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import { login } from './login';
import { expect, test } from '@playwright/test';

for (const scheme of ['light', 'dark'] as const) {
  test(`SCR-011 ${scheme}: filter and page through team audit history`, async ({
    page,
  }) => {
    const operator = 'e2e-admin';
    await page.emulateMedia({ colorScheme: scheme });
    await login(page);
    await page.goto('/admin/settings');
    await page.getByRole('button', { name: '表示名設定を保存' }).click();
    await expect(page.getByText('表示名設定を保存しました')).toBeVisible();
    const currentChoice = await page
      .getByRole('combobox', { name: '一般ログインの表示' })
      .inputValue();
    // Generate the continuation through the same real local D1 mutation route.
    for (let i = 0; i < 25; i++) {
      const response = await page.request.patch('/api/admin/settings', {
        headers: {
          Origin: new URL(page.url()).origin,
          'X-Operator-Name': '%0A',
        },
        data: { memberNameDisplay: currentChoice },
      });
      expect(response.status()).toBe(200);
    }
    const history = page.getByRole('link', { name: '変更履歴', exact: true });
    await expect(history).toBeVisible();
    await history.press('Enter');
    const heading = page.getByRole('heading', {
      name: '変更履歴',
      exact: true,
    });
    await expect(heading).toBeVisible();
    await assertRenderedContrast(heading, 'audit history heading');
    const search = page.getByRole('button', { name: '絞り込む' });
    const operatorInput = page.getByRole('textbox', { name: '操作者' });
    await operatorInput.fill(operator);
    await page
      .getByRole('combobox', { name: '対象種別' })
      .selectOption('team_settings');
    await page
      .getByRole('textbox', { name: '対象ID' })
      .fill('team-musasabi-demo');
    const day = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Tokyo',
      dateStyle: 'short',
    }).format(e2eNow);
    await page.getByRole('textbox', { name: '開始日（JST）' }).fill(day);
    await page.getByRole('textbox', { name: '終了日（JST）' }).fill(day);
    await search.press('Enter');
    await expect(page.getByText(operator, { exact: true })).toHaveCount(25);
    const next = page.getByRole('button', { name: '次へ' });
    const previous = page.getByRole('button', { name: '前へ' });
    await expect(previous).toBeDisabled();
    await assertRenderedContrast(
      page.getByText(operator, { exact: true }).first(),
      'audit result',
    );
    const historyRows = page.getByRole('region', { name: '操作履歴一覧' });
    await historyRows.focus();
    await historyRows.press('End');
    await expect
      .poll(() => historyRows.evaluate((region) => region.scrollTop))
      .toBeGreaterThan(0);
    await next.press('Enter');
    await expect(page.getByText('2ページ', { exact: true })).toBeVisible();
    await expect(
      historyRows.getByText(operator, { exact: true }).first(),
    ).toBeVisible();
    await expect
      .poll(() => historyRows.evaluate((region) => region.scrollTop))
      .toBe(0);
    await previous.press('Enter');
    await expect(page.getByText(operator, { exact: true })).toHaveCount(25);
    await operatorInput.fill('一致なし');
    await search.click();
    await expect(page.getByText('一致する変更履歴はありません')).toBeVisible();
    await page.getByRole('textbox', { name: '開始日（JST）' }).fill('invalid');
    await search.click();
    const invalidFilters = page.getByRole('alert');
    await expect(invalidFilters).toHaveText(/形式・順序を確認/);
    await assertRenderedContrast(invalidFilters, 'audit validation alert');
    await page.getByRole('button', { name: 'リセット' }).click();
    await expect(operatorInput).toBeEmpty();
    await expect(
      page.getByText(operator, { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'メニュー', exact: true }).click();
    await page.getByRole('menuitem', { name: 'ログアウト' }).click();
    const auditGets: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/admin/audit-logs')
        auditGets.push(r.method());
    });
    await login(page, 'general');
    await expect(
      page.getByRole('link', { name: '変更履歴', exact: true }),
    ).toHaveCount(0);
    await page.goto('/admin/audit-logs');
    await expect(
      page.getByRole('heading', { name: '管理権限が必要です' }),
    ).toBeVisible();
    await expect(heading).toHaveCount(0);
    expect(auditGets).toEqual([]);
  });
}
