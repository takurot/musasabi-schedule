import { expect, test, type Page } from '@playwright/test';
import { e2eNow } from './clock';

async function login(page: Page, role: 'admin' | 'general') {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill(`e2e-${role}`);
  await page
    .getByLabel(/^パスワード/)
    .fill(
      role === 'admin'
        ? 'synthetic e2e password'
        : 'synthetic general password',
    );
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'メイン' })).toBeVisible();
}

const chapters = [
  'create-event',
  'answer',
  'lunch',
  'attendance',
  'daily-summary',
  'lunch-management',
  'players',
  'teams',
  'invite',
];

test('opens Help from the shared header and reads the current guide chapters', async ({
  page,
}, info) => {
  if (info.project.name === 'mobile')
    await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page, 'general');
  const help = page.getByRole('link', { name: 'ヘルプ', exact: true });
  await expect(help).toBeVisible();
  const bounds = await help.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await help.click();
  await expect(page).toHaveURL(/\/help$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);

  await page.goto('/events/demo-event-01?day=2026-12-06');
  await help.focus();
  await expect(help).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { level: 1, name: 'ヘルプ' }),
  ).toBeVisible();
  await expect(help).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL(/\/events\/demo-event-01\?day=2026-12-06$/);
  await help.click();
  await expect(page).toHaveURL(/\/help$/);

  const contents = page.getByRole('navigation', { name: '目次' });
  for (const id of chapters) {
    await contents.locator(`a[href="#${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/help#${id}$`));
    const chapter = page.locator(`#${id}`);
    await expect(chapter.getByRole('heading', { level: 3 })).toBeVisible();
    const image = chapter.getByRole('img');
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute('alt', /\S/);
    await expect
      .poll(() =>
        image.evaluate((item: HTMLImageElement) => ({
          loaded: item.naturalWidth > 0,
          matchesDimensions:
            item.naturalWidth === Number(item.getAttribute('width')) &&
            item.naturalHeight === Number(item.getAttribute('height')),
        })),
      )
      .toEqual({ loaded: true, matchesDimensions: true });
  }

  const attendanceGuide = page.getByRole('article', {
    name: '回答一覧で出欠を確認する',
  });
  await expect(
    attendanceGuide.getByText(/^絞り込みを使っているときは/),
  ).toBeVisible();
  await expect(attendanceGuide.getByText(/保存済み/)).toBeVisible();
  await expect(attendanceGuide.getByRole('img')).toHaveAccessibleName(
    /予定詳細の回答一覧/,
  );
  const summaryGuide = page.getByRole('article', { name: '日付別集計を見る' });
  await expect(summaryGuide.getByText(/絞り込んでも.*全員/)).toBeVisible();
  await expect(summaryGuide.getByText(/選手別の注文内訳/)).toBeVisible();
  await expect(
    summaryGuide.getByText(/月間出欠CSV.*月間集計CSV/),
  ).toBeVisible();
  const lunchManagementGuide = page.getByRole('article', {
    name: 'お弁当の選択肢と写真を管理する',
  });
  await expect(
    lunchManagementGuide.getByText('管理者のみ', { exact: true }),
  ).toBeVisible();
  await expect(lunchManagementGuide.getByText(/編集ロック/)).toBeVisible();
  await expect(lunchManagementGuide.getByText(/HEIC.*JPEG.*PNG/)).toBeVisible();

  await expect(
    page.getByText('管理者のみ', { exact: true }).first(),
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
  for (const [id, title] of [
    ['daily-summary', '日付別集計を見る'],
    ['lunch-management', 'お弁当の選択肢と写真を管理する'],
    ['invite', 'ユーザーを招待・管理する'],
  ]) {
    await page.goto(`/help#${id}`);
    await expect(page.getByRole('heading', { name: title })).toBeInViewport();
  }
  await page.getByRole('link', { name: 'ホームに戻る', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('leaving a dirty schedule editor for Help requires confirmation', async ({
  page,
}) => {
  await login(page, 'admin');
  const help = page.getByRole('link', { name: 'ヘルプ', exact: true });
  await help.click();
  await expect(page).toHaveURL(/\/help$/);
  await page.goto('/events/demo-event-01');
  await help.click();
  await expect(page).toHaveURL(/\/help$/);
  await page.goto('/admin/events/new');
  const title = page.getByLabel('予定名');
  await title.fill('架空の未保存予定');
  await help.click();
  const confirm = page.getByRole('alertdialog', {
    name: '未保存の変更を破棄しますか？',
  });
  await confirm.getByRole('button', { name: '編集を続ける' }).click();
  await expect(title).toHaveValue('架空の未保存予定');
  await help.click();
  await confirm.getByRole('button', { name: '破棄する' }).click();
  await expect(page).toHaveURL(/\/help$/);
});

test('a guest Help deep link presents sign-in first', async ({ page }) => {
  await page.goto('/help#lunch');
  await expect(
    page.getByRole('heading', { level: 1, name: 'ログイン' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'ヘルプ' }),
  ).toHaveCount(0);
});

test('Help keeps an inline remark until its automatic save confirms', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page, 'general');
  await page.goto('/events/demo-event-01');
  const remarks = page.getByRole('textbox', { name: /の備考$/ }).first();
  const note = `架空の自動保存備考 ${info.project.name}`;
  const help = page.getByRole('link', { name: 'ヘルプ', exact: true });
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/events/demo-event-01/participants/*',
    async (route) => {
      if (route.request().method() === 'PATCH') await pending;
      await route.continue();
    },
  );
  try {
    await remarks.fill(note);
    await remarks.blur();
    await expect(page.getByText('保存中…', { exact: true })).toBeVisible();
    await help.click();
    await expect(
      page.getByText('回答の保存が終わってから、ヘルプを開いてください。'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
  } finally {
    release();
  }
  await expect(
    page.getByText('保存済み', { exact: true }).first(),
  ).toBeVisible();
  await help.click();
  await expect(page).toHaveURL(/\/help$/);
  await page.goto('/events/demo-event-01');
  await expect(remarks).toHaveValue(note);
});

test('Help waits until a submitted answer has finished saving', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page, 'general');
  await page.goto('/events/demo-event-01');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/events/demo-event-01/participants/*',
    async (route) => {
      await pending;
      await route.fulfill({
        status: 422,
        json: {
          success: false,
          data: null,
          error: {
            code: 'VALIDATION_ERROR',
            message: '入力内容を確認してください',
            details: null,
          },
        },
      });
    },
  );
  const attendance = page.getByRole('combobox', { name: /の出欠$/ }).first();
  const help = page.getByRole('link', { name: 'ヘルプ', exact: true });
  try {
    await attendance.selectOption('late');
    await expect(page.getByText('保存中…', { exact: true })).toBeVisible();
    await help.click();
    await expect(
      page.getByText('回答の保存が終わってから、ヘルプを開いてください。'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/events\/demo-event-01$/);
  } finally {
    release();
  }
  await expect(
    page.getByText('保存できませんでした', { exact: true }),
  ).toBeVisible();
  await help.click();
  await expect(page).toHaveURL(/\/help$/);
});
