import { fixtureSuffix } from './fixture-name';
import { assertRenderedContrast } from './contrast';
import { login } from './login';
import { expect, test } from '@playwright/test';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`SCR-006/007/012 ${colorScheme}: plans, member import and device preferences`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const fixtureName = `${colorScheme}-${fixtureSuffix(info)}`;
    await login(page);
    await page.goto('/events/demo-event-01');
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手10' }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手12' }),
    ).toHaveCount(1);
    await page.goto('/admin/events/new');
    await assertRenderedContrast(
      page.getByRole('heading', { name: '予定登録' }),
      'event editor',
    );
    const title = `架空予定 ${fixtureName}`;
    await page.getByLabel('予定名').fill(title);
    await page.getByLabel('開催日').fill('2026-12-20');
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const selected = page
      .getByRole('listitem')
      .filter({ hasText: '架空 選手10' });
    await selected
      .getByRole('combobox', { name: /の出欠$/ })
      .selectOption('present');
    await expect(selected.getByText('保存済み')).toBeVisible();
    const editor = page.getByRole('link', { name: '予定を編集' });
    if (info.project.name === 'desktop') {
      await editor.focus();
      await page.keyboard.press('Enter');
    } else await editor.click();
    await page
      .getByRole('combobox', { name: '対象', exact: true })
      .selectOption('members', { timeout: 5000 });
    await page.getByRole('checkbox', { name: '架空 選手11' }).check();
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.getByRole('button', { name: '取り消す' }).click();
    await expect(page.getByRole('heading', { name: '予定編集' })).toBeVisible();
    await page.getByRole('button', { name: '予定を保存' }).click();
    await page.getByRole('button', { name: '確定する' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(selected).toHaveCount(0);
    await page.getByRole('link', { name: '予定を編集' }).click();
    await page.getByLabel('予定状態').selectOption('cancelled');
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByText('中止', { exact: true })).toBeVisible();
    await page.goto('/admin/members');
    await assertRenderedContrast(
      page.getByRole('heading', { name: '選手管理' }),
      'member list',
    );
    await page.getByLabel('選手CSV').fill('姓,名,学年\n架空,無効,9');
    await page.getByRole('button', { name: 'CSVをプレビュー' }).click();
    await expect(page.getByText(/2行目/)).toBeVisible();
    await page.getByLabel('選手CSV').fill(`姓,名,学年\n架空,${fixtureName},3`);
    await page.getByRole('button', { name: 'CSVをプレビュー' }).click();
    await expect(
      page.getByRole('heading', { name: '確認: 1件' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: `架空 ${fixtureName}を編集` }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'CSVを確定' }).click();
    await expect(
      page.getByRole('button', { name: `架空 ${fixtureName}を編集` }),
    ).toBeVisible();
    await page.goto('/admin/settings');
    await expect(page.getByRole('list', { name: '操作履歴' })).toContainText(
      'e2e-admin',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}
