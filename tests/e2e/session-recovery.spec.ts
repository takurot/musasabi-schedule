import { assertRenderedContrast } from './contrast';
import { login } from './login';
import { expect, test } from '@playwright/test';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`SCR-010 ${colorScheme}: admin reauth and other browser session revocation`, async ({
    browser,
    baseURL,
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const other = await browser.newContext({ baseURL, colorScheme });
    const resetGeneralFixture = async () => {
      const response = await page.request.put(
        '/api/admin/logins/general/password',
        {
          headers: { Origin: baseURL! },
          data: {
            currentPassword: 'synthetic e2e password',
            newPassword: 'synthetic general password',
          },
        },
      );
      expect(response.status()).toBe(200);
    };
    let fixtureReady = false;
    try {
      const general = await other.newPage();
      await login(page);
      await resetGeneralFixture();
      fixtureReady = true;
      await login(general, 'general');
      await general.goto('/admin/settings');
      await expect(
        general.getByRole('heading', { name: '管理権限が必要です' }),
      ).toBeVisible();
      await page.goto('/admin/settings');
      await assertRenderedContrast(
        page.getByRole('heading', { name: '設定' }),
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
      // The next Chromium project shares this run's local D1 fixture.
      if (fixtureReady) await resetGeneralFixture();
    }
  });
}

test('B1 foreground verification preserves a draft through a transient error and clears it on 401', async ({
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
    await route.fulfill({ status: 503, body: 'unavailable' });
  });
  const transient = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/me') && response.status() === 503,
  );
  try {
    // Chromium automation can keep all tabs visible; trigger the app's foreground boundary explicitly.
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await requested;
    await expect(draft).toBeVisible();
    await expect(draft).toHaveValue('架空の未保存予定');
  } finally {
    release();
  }
  await (await transient).finished();
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('架空の未保存予定');

  await page.unroute('**/api/me');
  await page.route('**/api/me', (route) => route.fulfill({ status: 401 }));
  const loginHeading = page.getByRole('heading', {
    name: 'ログイン',
    exact: true,
  });
  await expect(async () => {
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await expect(loginHeading).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 5000 });
  await expect(draft).toHaveCount(0);
});
