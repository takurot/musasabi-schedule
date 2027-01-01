import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { e2eWorkerIp } from './worker-ip';
import { fixtureSuffix } from './fixture-name';
import { assertRenderedContrast } from './contrast';
import { expect, test, type Page } from '@playwright/test';

async function chooseMenu(page: Page, name: string) {
  await page.getByRole('button', { name: 'メニュー', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

async function rotatePersonalPassword(
  page: Page,
  name: string,
  verifyRejection = false,
  current = 'synthetic personal password',
) {
  const replacement =
    current === 'synthetic personal password'
      ? 'synthetic changed personal password'
      : 'synthetic final personal password';
  const settings = page.getByRole('region', { name: '個人パスワードの変更' });
  const submit = async (old: string, next: string) => {
    await settings.getByLabel('現在のパスワード').fill(old);
    await settings.getByLabel('新しいパスワード').fill(next);
    await settings.getByRole('button', { name: 'パスワードを変更' }).click();
  };
  if (verifyRejection) {
    await submit('wrong fixture password', replacement);
    await expect(settings.getByRole('alert')).toHaveText(
      '現在のパスワードが正しくありません',
    );
    expect((await page.request.get('/api/me')).status()).toBe(200);
    await submit(current, 'short');
    await expect(settings.getByRole('alert')).toHaveText(
      '新しいパスワードは10文字以上1024文字以内で入力してください',
    );
    expect((await page.request.get('/api/me')).status()).toBe(200);
    await submit(current, current);
    await expect(settings.getByRole('alert')).toHaveText(
      '現在と異なるパスワードを入力してください',
    );
    expect((await page.request.get('/api/me')).status()).toBe(200);

    await page.route(
      '**/api/account/password',
      async (route) => {
        const response = await route.fetch();
        try {
          expect(response.status()).toBe(200);
          await page.evaluate(() =>
            document.dispatchEvent(new Event('visibilitychange')),
          );
          await expect(
            page.getByRole('heading', { name: 'ログイン', exact: true }),
          ).toBeVisible();
        } finally {
          await route.fulfill({ response });
        }
      },
      { times: 1 },
    );
  }
  await submit(current, replacement);
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole('status').filter({
      hasText:
        'パスワードを変更しました。新しいパスワードでログインしてください。',
    }),
  ).toBeVisible();
  expect((await page.request.get('/api/me')).status()).toBe(401);
  const loginWith = async (password: string) => {
    await page.getByLabel('ログイン名').fill(name);
    await page.getByLabel(/^パスワード/).fill(password);
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  };
  if (verifyRejection) {
    await loginWith(current);
    await expect(page.getByRole('alert')).toContainText(
      'ログイン名またはパスワードが正しくありません',
    );
  }
  await loginWith(replacement);
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
}

test.use({
  launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
});

test('login and direct event URLs declare a public favicon', async ({
  page,
}) => {
  const iconPath = '/icons/musasabi-192.png';
  for (const path of ['/login', '/events/demo-event-01']) {
    expect((await page.goto(path))?.status()).toBe(200);
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    const favicon = page.locator('head link[rel="icon"]');
    await expect(favicon).toHaveAttribute('href', iconPath);
    await expect(favicon).toHaveAttribute('type', 'image/png');
    await expect(favicon).toHaveAttribute('sizes', '192x192');
  }
  const response = await page.request.get(iconPath);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/^image\/png(?:;|$)/);
  const png = await response.body();
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([192, 192]);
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
    await chooseMenu(page, 'ログアウト');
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
      .fill(`fixture-${fixtureSuffix(info)}-${colorScheme}`);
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
        page.getByRole('button', { name: 'メニュー', exact: true }),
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
    await row
      .getByRole('combobox', { name: /の出欠$/ })
      .selectOption('present');
    await expect(row.getByText('保存済み')).toBeVisible();
    await chooseMenu(page, '設定');
    await page.goBack();
    await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
      'present',
    );
    await chooseMenu(page, '設定');

    const other = await context.newPage();
    await other.goto(firstEvent);
    const otherRow = other
      .getByRole('listitem')
      .filter({ hasText: firstMember });
    await expect(
      otherRow.getByRole('combobox', { name: /の出欠$/ }),
    ).toHaveValue('present');
    await page.bringToFront();
    await chooseMenu(page, 'ログアウト');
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
    const secondTeamRow = page
      .locator('[data-answer-row]')
      .filter({ hasText: '別組 選手' });
    await expect(
      secondTeamRow
        .getByText('欠席', { exact: true })
        .filter({ visible: true })
        .or(
          secondTeamRow.locator('select:has(option[value="absent"]:checked)'),
        ),
    ).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
    await expect(row).toHaveCount(0);
    await expect(page.getByText('予定を取得できませんでした')).toBeVisible();
    const menu = page.getByRole('button', { name: 'メニュー', exact: true });
    await menu.click();
    await expect(
      page.getByRole('menuitem', { name: '設定', exact: true }),
    ).toHaveCount(0);
    await menu.press('Escape');
    await checkRestore('under second team');
  });
}

function resetTeamCreationLimits() {
  const state = process.env.MUSASABI_E2E_STATE;
  if (!/^e2e-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(state ?? ''))
    throw new Error('Missing local Playwright database');
  const keys = ['signup', 'account'].map((scope) =>
    createHash('sha256')
      .update(JSON.stringify(['team-creation', scope, e2eWorkerIp]))
      .digest('hex'),
  );
  execFileSync(process.execPath, [
    'node_modules/wrangler/bin/wrangler.js',
    'd1',
    'execute',
    'DB',
    '--local',
    '--persist-to',
    join('.wrangler', state!),
    '--command',
    `DELETE FROM team_creation_limits WHERE key IN ('${keys.join("','")}')`,
  ]);
}

test('personal onboarding and team switching preserve membership roles', async ({
  page,
  browser,
}, info) => {
  resetTeamCreationLimits();
  const name = 'e2e-owner-' + fixtureSuffix(info);
  const guestName = 'e2e-guest-' + fixtureSuffix(info);
  const white = '架空チーム白'.repeat(8);
  const teamInHeader = page.getByRole('banner');
  await page.goto('/login');
  await page.getByRole('button', { name: 'アカウント作成' }).click();
  await page.getByLabel('ログイン名').fill(name);
  await page.getByLabel(/^パスワード/).fill('synthetic personal password');
  await page.getByLabel(/^チーム名/).fill('架空チーム青');
  await page.getByRole('button', { name: '作成して開始' }).click();
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '架空チーム青 月間予定', exact: true }),
  ).toBeVisible();
  await expect(
    teamInHeader.getByText('架空チーム青', { exact: true }),
  ).toHaveCount(0);
  await expect(
    teamInHeader.getByRole('link', { name: '所属チーム' }),
  ).toHaveCount(0);
  await chooseMenu(page, '設定');
  await expect(page.getByText('操作者名の設定', { exact: true })).toHaveCount(
    0,
  );
  await page.getByLabel('一般ログインの表示').selectOption('last_name');
  await page.getByRole('button', { name: '表示名設定を保存' }).click();
  await expect(page.getByRole('list', { name: '操作履歴' })).toContainText(
    name,
  );
  await expect(
    page
      .getByRole('region', { name: '所属チーム' })
      .getByText('架空チーム青（管理）'),
  ).toBeVisible();
  await page.getByLabel('新しいチーム名').fill('架空チーム緑');
  await page.getByRole('button', { name: 'チームを作成', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', { name: '架空チーム緑 月間予定', exact: true }),
  ).toBeVisible();
  await page.goto('/teams');
  await expect(
    page.getByRole('heading', { name: '設定', exact: true }),
  ).toBeVisible();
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
    await joined.getByRole('button', { name: 'アカウント作成' }).click();
    await joined.getByLabel('ログイン名').fill(guestName);
    await joined.getByLabel(/^パスワード/).fill('synthetic personal password');
    await joined.getByLabel('チームへの参加方法').selectOption('join');
    await joined.getByRole('textbox', { name: /^招待コード/ }).fill(code);
    await joined.getByRole('button', { name: '作成して開始' }).click();
    await expect(
      joined.getByRole('button', { name: 'メニュー', exact: true }),
    ).toBeVisible();
    await expect(
      joined.getByRole('heading', {
        name: '架空チーム青 月間予定',
        exact: true,
      }),
    ).toBeVisible();
    await chooseMenu(joined, '個人設定');
    await expect(joined.getByText('架空チーム青（一般）')).toBeVisible();
    await expect(joined.getByText('架空チーム緑（管理）')).toHaveCount(0);
    await rotatePersonalPassword(joined, guestName, true);
    await chooseMenu(joined, '個人設定');
    await joined.getByLabel('新しいチーム名').fill(white);
    await joined
      .getByRole('button', { name: 'チームを作成', exact: true })
      .click();
    await expect(
      joined.getByRole('heading', { name: white + ' 月間予定', exact: true }),
    ).toBeVisible();
    if (info.project.name === 'mobile') {
      await joined.setViewportSize({ width: 320, height: 844 });
      expect(
        await joined.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
    }
    await chooseMenu(joined, '設定');
    const switchToBlue = joined.getByRole('button', {
      name: '架空チーム青 に切り替え',
    });
    await expect(switchToBlue).toBeVisible();
    await joined.route('**/api/account/teams', async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({ status: 503, json: {} });
    });
    await switchToBlue.click();
    await expect(
      joined.getByRole('heading', { name: '月間予定', exact: true }),
    ).toBeVisible();
    const retryName = joined.getByRole('button', {
      name: 'チーム名を再取得',
    });
    await expect(retryName).toBeVisible();
    await joined.unroute('**/api/account/teams');
    await retryName.click();
    await expect(
      joined.getByRole('heading', {
        name: '架空チーム青 月間予定',
        exact: true,
      }),
    ).toBeVisible();
    await joined.goto('/teams');
    await expect(
      joined.getByRole('heading', { name: '個人設定' }),
    ).toBeVisible();
    await expect(joined.getByRole('link', { name: '選手管理' })).toHaveCount(0);
    for (const legacyPath of ['/admin/settings', '/settings', '/account']) {
      await joined.goto(legacyPath);
      await expect(
        joined.getByRole('heading', { name: '管理権限が必要です' }),
      ).toBeVisible();
      await expect(
        joined.getByRole('link', { name: 'ホームに戻る', exact: true }),
      ).toHaveAttribute('href', '/');
    }
    await expect(
      joined.getByRole('button', { name: /を管理者にする/ }),
    ).toHaveCount(0);
    if (info.project.name === 'mobile')
      await page.setViewportSize({ width: 320, height: 844 });
    await page.reload();
    const promote = page.getByRole('button', {
      name: guestName + ' を管理者にする',
    });
    const confirmation = page.getByRole('alertdialog', {
      name: '管理者にしますか？',
    });
    if (info.project.name === 'mobile') {
      await expect(promote).toBeVisible();
      const box = await promote.boundingBox();
      expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
    }
    let patches = 0;
    page.on('request', (request) => {
      if (
        request.method() === 'PATCH' &&
        new URL(request.url()).pathname.startsWith(
          '/api/admin/team-memberships/',
        )
      )
        patches++;
    });
    await promote.click();
    await expect(confirmation).toContainText('架空チーム青');
    await expect(confirmation).toContainText(guestName);
    await confirmation.getByRole('button', { name: 'キャンセル' }).click();
    await expect(confirmation).toHaveCount(0);
    await expect(promote).toBeFocused();
    await expect(
      page.getByText(guestName + '（一般）', { exact: true }),
    ).toBeVisible();
    expect(patches).toBe(0);
    expect((await joined.request.get('/api/me')).status()).toBe(200);

    await promote.press('Enter');
    await confirmation.getByRole('button', { name: '昇格を確定' }).click();
    await expect(
      page.getByText(guestName + '（管理者）', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(guestName + ' を管理者にしました', { exact: true }),
    ).toBeVisible();
    await expect(promote).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: 'チームへの招待と所属' }),
    ).toBeFocused();
    expect(patches).toBe(1);
    expect((await joined.request.get('/api/me')).status()).toBe(401);
    await joined.goto('/settings');
    await joined.getByLabel('ログイン名').fill(guestName);
    await joined
      .getByLabel(/^パスワード/)
      .fill('synthetic changed personal password');
    await joined.getByRole('button', { name: 'ログイン', exact: true }).click();
    await expect(
      joined.getByRole('heading', { name: '設定', exact: true }),
    ).toBeVisible();
    const memberships = joined.getByRole('region', { name: '所属チーム' });
    await expect(memberships.getByText('架空チーム青（管理）')).toBeVisible();
    await expect(memberships.getByText(white + '（管理）')).toBeVisible();
    await page.getByRole('link', { name: '変更履歴' }).click();
    const audit = page.getByRole('region', { name: '操作履歴一覧' });
    await expect(
      audit.getByText('管理権限の付与', { exact: true }),
    ).toBeVisible();
    const roster = page.getByRole('region', { name: 'チームへの招待と所属' });
    await expect(
      joined.getByRole('button', {
        name: /を一般に戻す|をチームから外す|にオーナーを引き継ぐ/,
      }),
    ).toHaveCount(0);
    await page.goto('/settings');
    await expect(roster.getByText(name + '（オーナー）')).toBeVisible();
    await roster
      .getByRole('button', { name: guestName + ' にオーナーを引き継ぐ' })
      .click();
    const transfer = page.getByRole('dialog', {
      name: 'オーナーを引き継ぎますか？',
    });
    await expect(transfer).toContainText('再ログイン');
    await expect(
      transfer.getByRole('button', { name: '引き継ぎを確定' }),
    ).toBeDisabled();
    await transfer
      .getByLabel('現在のパスワード')
      .fill('synthetic personal password');
    await transfer.getByRole('button', { name: '引き継ぎを確定' }).click();
    await expect(
      page.getByRole('heading', { name: 'ログイン', exact: true }),
    ).toBeVisible();
    await page.getByLabel('ログイン名').fill(name);
    await page.getByLabel(/^パスワード/).fill('synthetic personal password');
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    const backToBlue = page.getByRole('button', {
      name: '架空チーム青 に切り替え',
    });
    await expect(
      page
        .getByRole('region', { name: '所属チーム' })
        .getByText('架空チーム青（管理）'),
    ).toBeVisible();
    if (await backToBlue.isVisible()) {
      await backToBlue.click();
      await expect(page).toHaveURL(/\/$/);
      await chooseMenu(page, '設定');
    }
    await expect(roster.getByText(guestName + '（オーナー）')).toBeVisible();
    await expect(roster.getByText(name + '（管理者）')).toBeVisible();
    await expect(
      roster.getByText(guestName + ' が現在のオーナーです'),
    ).toBeVisible();
    await page.getByRole('link', { name: '変更履歴' }).click();
    await expect(
      audit.getByText('オーナーの引き継ぎ', { exact: true }),
    ).toBeVisible();
    await chooseMenu(page, '設定');
    await rotatePersonalPassword(page, name);
    await joined.goto('/settings');
    const guestSession = await joined.request.get('/api/me');
    expect([200, 401]).toContain(guestSession.status());
    if (guestSession.status() === 401) {
      await joined.getByLabel('ログイン名').fill(guestName);
      await joined
        .getByLabel(/^パスワード/)
        .fill('synthetic changed personal password');
      await joined
        .getByRole('button', { name: 'ログイン', exact: true })
        .click();
    }
    await rotatePersonalPassword(
      joined,
      guestName,
      false,
      'synthetic changed personal password',
    );
  } finally {
    await guest.close();
  }
});

for (const role of ['admin', 'general'] as const) {
  test(`theme menu on the schedule and event preserves preferences for ${role}`, async ({
    page,
  }, info) => {
    if (info.project.name === 'mobile')
      await page.setViewportSize({ width: 320, height: 720 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/login');
    await page.evaluate(() => localStorage.setItem('musasabi-theme', 'dark'));
    await page.getByLabel('ログイン名').fill(`e2e-${role}`);
    await page
      .getByLabel(/^パスワード/)
      .fill(
        role === 'admin'
          ? 'synthetic e2e password'
          : 'synthetic general password',
      );
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'メニュー', exact: true }),
    ).toBeVisible();
    await page.goto('/?month=2026-12');

    const nav = page.getByRole('navigation', { name: 'メイン' });
    const theme = nav.getByRole('button', { name: /^表示テーマ/ });
    await expect(theme).toHaveAccessibleName('表示テーマ（ダーク）');
    const bounds = (await theme.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(44);
    expect(bounds.height).toBeGreaterThanOrEqual(44);
    await expect(nav).toHaveCSS('background-color', 'rgb(30, 30, 30)');
    const home = nav.getByRole('link', { name: 'ホーム', exact: true });
    await expect(home).toHaveAttribute('href', '/');
    await expect(home).toHaveAttribute('aria-current', 'page');
    await expect(home).toHaveText('');
    const homeIcon = home.locator('svg');
    await expect(homeIcon).toBeVisible();
    await expect(homeIcon).toHaveAttribute('aria-hidden', 'true');
    await expect(page.getByRole('link', { name: 'ホームに戻る' })).toHaveCount(
      0,
    );
    const homeBounds = (await home.boundingBox())!;
    expect(
      Math.min(homeBounds.width, homeBounds.height),
    ).toBeGreaterThanOrEqual(44);
    expect(homeBounds.x + homeBounds.width).toBeLessThanOrEqual(bounds.x);
    const menu = nav.getByRole('button', { name: 'メニュー', exact: true });
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    const menuBounds = (await menu.boundingBox())!;
    expect(menuBounds.width).toBeGreaterThanOrEqual(44);
    expect(menuBounds.height).toBeGreaterThanOrEqual(44);
    expect(menuBounds.x).toBeGreaterThan(bounds.x);
    await menu.press('ArrowDown');
    await expect(menu).toHaveAttribute('aria-expanded', 'true');
    await expect(
      page.getByRole('menuitem', { name: '設定', exact: true }),
    ).toHaveCount(role === 'admin' ? 1 : 0);
    const reports = page.getByRole('menuitem', {
      name: '月間集計',
      exact: true,
    });
    await expect(reports).toHaveAttribute('href', '/reports');
    await expect(
      page.getByRole('menuitem', { name: 'ログアウト' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeFocused();

    const monthlyFixture = page.locator('a[href^="/events/demo-event-01?"]');
    await expect(
      monthlyFixture.getByText('集合未定', { exact: true }),
    ).toBeVisible();
    await expect(
      monthlyFixture.getByText('練習試合', { exact: true }),
    ).toBeVisible();
    await expect(
      monthlyFixture.getByText('09:00', { exact: true }),
    ).toHaveCount(0);
    const calendar = page.getByRole('button', {
      name: 'カレンダー',
      exact: true,
    });
    const list = page.getByRole('button', { name: '一覧', exact: true });
    await calendar.click();
    const calendarDay = page.getByRole('link', { name: /^6日 \d+件$/ });
    await expect(calendarDay).toBeVisible();
    if (info.project.name === 'mobile') {
      for (const target of [calendar, list, calendarDay]) {
        const rect = (await target.boundingBox())!;
        expect(Math.min(rect.width, rect.height)).toBeGreaterThanOrEqual(44);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(320);
    }
    await theme.focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('menuitem', { name: 'ダーク（選択中）' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(theme).toBeFocused();
    await theme.press('Enter');
    await expect(
      page.getByRole('menuitem', { name: '端末に合わせる', exact: true }),
    ).toBeFocused();
    await page.keyboard.press('End');
    await expect(
      page.getByRole('menuitem', { name: 'ライト', exact: true }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(theme).toHaveAccessibleName('表示テーマ（ライト）');
    await expect(nav).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(calendarDay).toBeVisible();

    await calendarDay.click();
    await expect(
      page.getByRole('heading', { name: '12月6日（日）の予定' }),
    ).toBeFocused();
    const create = page.getByRole('button', {
      name: '予定を登録',
      exact: true,
    });
    if (role === 'admin') {
      await create.click();
      const registration = page.getByRole('dialog', { name: '予定登録' });
      await expect(registration.getByLabel('開催日')).toHaveValue('2026-12-06');
      await expect(page).toHaveURL(/\/schedule\/2026-12-06/);
      await page.keyboard.press('Escape');
      await expect(registration).toHaveCount(0);
      await expect(create).toBeFocused();
    } else {
      await expect(create).toHaveCount(0);
    }

    await expect(
      page.getByRole('link', { name: '戻る', exact: true }),
    ).toBeVisible();
    await page.goto(firstEvent + '?day=2026-12-06&kind=practice_game');
    await expect(
      page.getByRole('link', { name: 'ホームに戻る' }),
    ).toHaveAttribute('href', '/');
    await expect(
      page.getByRole('link', { name: '12月6日の予定に戻る' }),
    ).toHaveAttribute('href', '/schedule/2026-12-06?type=practice_game');
    await page.goto(
      firstEvent +
        '?day=2026-12-06&kind=practice_game&month=2026-12&view=calendar',
    );
    await page.getByRole('link', { name: '12月6日の予定に戻る' }).click();
    await expect(
      page.getByRole('link').filter({ hasText: '練習試合' }),
    ).toBeVisible();
    await expect(
      page.getByRole('link').filter({ hasText: '午後練習' }),
    ).toHaveCount(0);
    await page.getByRole('link', { name: '戻る', exact: true }).click();
    await expect(page.getByRole('combobox', { name: '予定種別' })).toHaveValue(
      'practice_game',
    );
    await page.goto(firstEvent);
    await expect(page.getByRole('heading', { name: '回答一覧' })).toBeVisible();
    await expect(
      page.getByRole('button', { name: '出欠リスト', exact: true }),
    ).toHaveCount(0);
    const filter = page.getByRole('combobox', {
      name: '出欠で絞り込み',
      exact: true,
    });
    await filter.selectOption('absent');
    await expect(theme).toHaveAccessibleName('表示テーマ（ライト）');
    await theme.press('Enter');
    await page
      .getByRole('menuitem', { name: '端末に合わせる', exact: true })
      .press('Enter');
    await expect(theme).toHaveAccessibleName('表示テーマ（端末に合わせる）');
    await expect(filter).toHaveValue('absent');
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(nav).toHaveCSS('background-color', 'rgb(30, 30, 30)');
    await page.reload();
    await expect(theme).toHaveAccessibleName('表示テーマ（端末に合わせる）');
    await expect(home).not.toHaveAttribute('aria-current');
    if (role === 'general') {
      if (info.project.name === 'mobile') await home.tap();
      else {
        await home.focus();
        await expect(home).toBeFocused();
        await home.press('Enter');
      }
      await expect(page).toHaveURL(/\/$/);
      await expect(home).toHaveAttribute('aria-current', 'page');
      await page.goto(firstEvent);
    }
    const header = page.getByRole('banner');
    await expect(
      header.getByText('架空むささびチーム', { exact: true }),
    ).toHaveCount(0);
    const brand = header.getByRole('link', {
      name: 'musasabi、予定トップへ',
      exact: true,
    });
    if (info.project.name === 'mobile') await brand.tap();
    else {
      await brand.focus();
      await expect(brand).toBeFocused();
      await brand.press('Enter');
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole('heading', {
        name: '架空むささびチーム 月間予定',
        exact: true,
      }),
    ).toBeVisible();
  });
}

test('home links use the editor discard confirmation before leaving', async ({
  page,
}) => {
  await page.goto('/login');
  await expect(
    page.getByRole('link', { name: 'ホーム', exact: true }),
  ).toHaveCount(0);
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.getByRole('link', { name: 'ホーム', exact: true }).waitFor();
  await page.goto('/admin/events/new');
  const title = page.getByLabel('予定名');
  await title.fill('架空の未保存予定');
  const discard = page.getByRole('alertdialog', {
    name: '未保存の変更を破棄しますか？',
  });
  for (const name of ['ホーム', 'ホームに戻る', 'musasabi、予定トップへ']) {
    const link = page.getByRole('link', { name, exact: true });
    await expect(link).toHaveAttribute('href', '/');
    await link.click();
    await expect(discard).toBeVisible();
    await discard.getByRole('button', { name: '編集を続ける' }).click();
    await expect(title).toHaveValue('架空の未保存予定');
    await expect(link).toBeFocused();
    await expect(page).toHaveURL(/\/admin\/events\/new$/);
  }
  await page.getByRole('link', { name: 'ホームに戻る' }).press('Enter');
  await discard.getByRole('button', { name: '破棄する' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: /月間予定$/ })).toBeVisible();
});
