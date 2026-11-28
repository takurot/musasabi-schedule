import { assertRenderedContrast } from './contrast';
import { expect, test, type Page } from '@playwright/test';

async function login(
  page: Page,
  role: 'admin' | 'general' = 'admin',
  password = role === 'admin'
    ? 'synthetic e2e password'
    : 'synthetic general password',
) {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill(`e2e-${role}`);
  await page.getByLabel(/^パスワード/).fill(password);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`SCR-006/007/012 ${colorScheme}: plans, member import and device preferences`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const fixtureName = `${colorScheme}-${info.project.name}`;
    await login(page);
    await page.goto('/account');
    await assertRenderedContrast(
      page.getByRole('heading', { name: 'この端末の設定' }),
      'device preferences',
    );
    await page.getByLabel('操作者名').fill('佐藤父');
    await page.getByRole('checkbox', { name: '架空 選手10' }).check();
    await page.getByRole('checkbox', { name: '架空 選手11' }).check();
    await page.getByRole('checkbox', { name: '自分の子供だけ表示' }).check();
    await page.getByRole('button', { name: '端末設定を保存' }).click();
    await expect(page.getByText('この端末に保存しました')).toBeVisible();
    await page.goto('/events/demo-event-01');
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手10' }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手12' }),
    ).toHaveCount(0);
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
    await selected.getByLabel('出欠').selectOption('present');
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
    await expect(page.getByText('⦸ 中止')).toBeVisible();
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
      '佐藤父',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });

  test(`SCR-010 ${colorScheme}: admin reauth and other browser session revocation`, async ({
    browser,
    baseURL,
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const other = await browser.newContext({ baseURL, colorScheme });
    try {
      const general = await other.newPage();
      await login(page);
      const reset = await page.request.put(
        '/api/admin/logins/general/password',
        {
          headers: { Origin: baseURL! },
          data: {
            currentPassword: 'synthetic e2e password',
            newPassword: 'synthetic general password',
          },
        },
      );
      expect(reset.status()).toBe(200);
      await login(general, 'general');
      await general.goto('/admin/settings');
      await expect(
        general.getByRole('heading', { name: '管理権限が必要です' }),
      ).toBeVisible();
      await page.goto('/admin/settings');
      await assertRenderedContrast(
        page.getByRole('heading', { name: '管理設定' }),
        'admin settings',
      );
      await page.getByLabel('現在の管理パスワード').fill('wrong phrase');
      await page
        .getByLabel('新しいパスワード')
        .fill(`synthetic general ${colorScheme}`);
      await page.getByRole('button', { name: 'パスワードを変更' }).click();
      await expect(page.getByRole('alert')).toContainText(
        '操作を許可できません',
      );
      expect((await general.request.get('/api/me')).status()).toBe(200);
      await page
        .getByLabel('現在の管理パスワード')
        .fill('synthetic e2e password');
      await page
        .getByLabel('新しいパスワード')
        .fill(`synthetic general ${colorScheme}`);
      await page.getByRole('button', { name: 'パスワードを変更' }).click();
      await expect(page.getByText('パスワードを変更しました')).toBeVisible();
      expect((await general.request.get('/api/me')).status()).toBe(401);
      expect((await page.request.get('/api/me')).status()).toBe(200);
    } finally {
      await other.close();
    }
  });
}

test('B1 foreground verification conceals a draft, then restores the same editor', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/events/new');
  const draft = page.getByLabel('予定名');
  await draft.fill('架空の未保存予定');
  let release!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let intercepted!: () => void;
  const requested = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  await page.route('**/api/me', async (route) => {
    intercepted();
    await responseGate;
    await route.continue();
  });
  try {
    // Chromium automation can keep all tabs visible; trigger the app's foreground boundary explicitly.
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await requested;
    await expect(draft).toBeHidden();
  } finally {
    release();
  }
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('架空の未保存予定');
  await page.unroute('**/api/me');
  await page.route('**/api/me', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(
    page.getByRole('heading', { name: 'ログイン状態を確認できません' }),
  ).toBeVisible();
  await expect(draft).toHaveCount(0);
});
