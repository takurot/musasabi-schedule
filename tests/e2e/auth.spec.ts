import { assertRenderedContrast } from './contrast';
import { expect, test } from '@playwright/test';

test.use({
  launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-023/036 ${colorScheme} real browser cookie and logout`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    await assertRenderedContrast(
      page.getByRole('heading', { name: 'ログイン' }),
      'login',
    );
    expect(await page.evaluate(() => isSecureContext)).toBe(true);
    expect((await page.request.get('/api/me')).status()).toBe(401);
    await page.getByLabel('ログイン名').fill('e2e-admin');
    await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
    const login = page.waitForResponse((response) =>
      response.url().endsWith('/api/auth/login'),
    );
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    expect(await (await login).headerValue('set-cookie')).toMatch(
      /; Secure; HttpOnly; SameSite=Lax/,
    );
    expect(
      (await context.cookies()).find(
        (cookie) => cookie.name === '__Host-musasabi',
      ),
    ).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
    expect((await page.request.get('/api/me')).status()).toBe(200);
    await page.getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-032 ${colorScheme} reports rejected login and lock without session`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/login');
    await page
      .getByLabel('ログイン名')
      .fill(`fixture-${info.project.name}-${colorScheme}`);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await page.getByLabel(/^パスワード/).fill('unknown fixture password');
      const response = page.waitForResponse('**/api/auth/login');
      await page.getByRole('button', { name: 'ログイン', exact: true }).click();
      const result = await response;
      expect(result.status()).toBe(attempt === 5 ? 429 : 401);
      await expect(page.getByRole('alert')).toContainText(
        attempt === 5
          ? '時間をおいて再試行してください'
          : 'ログイン名またはパスワードが正しくありません',
      );
      if (attempt === 5)
        expect(await result.headerValue('Retry-After')).toBe('900');
    }
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });
}

const firstMember = '架空 選手10';
const firstEvent = '/events/demo-event-01';
const otherEvent = '/events/other-event';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`S11 ${colorScheme} history, revoked tab and another team never redisplay old answers`, async ({
    page,
    context,
  }) => {
    const signIn = async (name: string, password: string) => {
      await page.getByLabel('ログイン名').fill(name);
      await page.getByLabel(/^パスワード/).fill(password);
      await page.getByRole('button', { name: 'ログイン', exact: true }).click();
      await expect(
        page.getByRole('button', { name: 'ログアウト' }),
      ).toBeVisible();
    };
    await context.addInitScript((previousName) => {
      window.addEventListener('pageshow', ({ persisted }) => {
        document.documentElement.dataset.historyRestore = JSON.stringify({
          persisted,
          showsPreviousName:
            document.body.textContent?.includes(previousName) ?? false,
        });
      });
    }, firstMember);
    const checkRestore = async (step: string) => {
      const result = await page
        .locator('html')
        .getAttribute('data-history-restore');
      expect(result).not.toBeNull();
      const { persisted, showsPreviousName } = JSON.parse(result!);
      const { annotations } = test.info();
      annotations.push({
        type: 'history',
        description: `${step}: pageshow.persisted=${persisted}`,
      });
      expect(showsPreviousName).toBe(false);
    };
    await page.emulateMedia({ colorScheme });
    await page.goto('/login');
    await signIn('e2e-admin', 'synthetic e2e password');
    await page.goto(firstEvent);
    const row = page.getByRole('listitem').filter({ hasText: firstMember });
    await expect(row).toBeVisible();
    await row.getByLabel('出欠').selectOption('present');
    await expect(row.getByText('保存済み')).toBeVisible();
    await page.getByRole('link', { name: '設定', exact: true }).click();
    await page.goBack();
    await expect(row.getByLabel('出欠')).toHaveValue('present');
    await page.getByRole('link', { name: '設定', exact: true }).click();

    const other = await context.newPage();
    await other.goto(firstEvent);
    const otherRow = other
      .getByRole('listitem')
      .filter({ hasText: firstMember });
    await expect(otherRow.getByLabel('出欠')).toHaveValue('present');
    await page.bringToFront();
    await page.getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    await expect(
      other.getByRole('heading', { name: 'ログイン' }),
    ).toBeVisible();
    await expect(otherRow).toHaveCount(0);

    await page.bringToFront();
    await page.goBack();
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    await expect(row).toHaveCount(0);
    await checkRestore('after logout');
    await signIn('e2e-other', 'synthetic second team password');
    await expect(row).toHaveCount(0);
    await expect(other.getByText('予定を取得できませんでした')).toBeVisible();
    await expect(otherRow).toHaveCount(0);
    await page.goto(otherEvent);
    await expect(
      page.getByRole('heading', { name: '第二チーム予定' }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('listitem')
        .filter({ hasText: '別組 選手' })
        .getByLabel('出欠'),
    ).toHaveValue('absent');
    await page.goBack();
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
    await expect(row).toHaveCount(0);
    await expect(page.getByText('予定を取得できませんでした')).toBeVisible();
    await expect(page.getByRole('link', { name: '管理設定' })).toHaveCount(0);
    await checkRestore('under second team');
  });
}

test('personal onboarding and team switching preserve membership roles', async ({
  page,
  browser,
}, info) => {
  const name = 'e2e-owner-' + info.project.name;
  await page.goto('/login');
  await page.getByLabel('ログイン方法').selectOption('signup');
  await page.getByLabel('ログイン名').fill(name);
  await page.getByLabel(/^パスワード/).fill('synthetic personal password');
  await page.getByLabel(/^チーム名/).fill('架空チーム青');
  await page.getByRole('button', { name: '作成して開始' }).click();
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
  await page.goto('/account');
  await expect(page.getByText('架空チーム青（管理）')).toBeVisible();
  await page.getByLabel('新しいチーム名').fill('架空チーム緑');
  await page.getByRole('button', { name: 'チームを作成', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/account');
  await expect(page.getByText('架空チーム緑（管理）')).toBeVisible();
  await page.getByRole('button', { name: '架空チーム青 に切り替え' }).click();
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/admin/settings');
  await page
    .getByRole('button', { name: '一般メンバーの招待コードを発行' })
    .click();
  const invitation = page.getByLabel('発行した招待コード');
  await expect(invitation).toHaveText(/\S{32,}/);
  const code = await invitation.innerText();
  const guest = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  try {
    const joined = await guest.newPage();
    await joined.goto('/login');
    await joined.getByLabel('ログイン方法').selectOption('signup');
    await joined
      .getByLabel('ログイン名')
      .fill('e2e-guest-' + info.project.name);
    await joined.getByLabel(/^パスワード/).fill('synthetic personal password');
    await joined.getByLabel('チームへの参加方法').selectOption('join');
    await joined.getByRole('textbox', { name: /^招待コード/ }).fill(code);
    await joined.getByRole('button', { name: '作成して開始' }).click();
    await expect(
      joined.getByRole('button', { name: 'ログアウト' }),
    ).toBeVisible();
    await joined.goto('/account');
    await expect(joined.getByText('架空チーム青（一般）')).toBeVisible();
    await expect(joined.getByText('架空チーム緑（管理）')).toHaveCount(0);
    await joined.goto('/admin/settings');
    await expect(
      joined.getByRole('heading', { name: '管理権限が必要です' }),
    ).toBeVisible();
  } finally {
    await guest.close();
  }
});
