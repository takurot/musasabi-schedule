import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { assertRenderedContrast } from './contrast';

async function login(page: Page) {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
}
test.beforeEach(async ({ page }) => login(page));

async function resetAttendance(page: Page, eventId: string, memberId: string) {
  const participantsPath = `/api/events/${eventId}/participants`;
  const current = await page.request.get(participantsPath);
  expect(current.ok()).toBe(true);
  const { participants } = (await current.json()).data as {
    participants: { memberId: string; version: number; attendance: string }[];
  };
  const answer = participants.find((entry) => entry.memberId === memberId)!;
  if (answer.attendance === 'unanswered') return;
  const restored = await page.request.patch(`${participantsPath}/${memberId}`, {
    headers: { Origin: new URL(page.url()).origin },
    data: { version: answer.version, attendance: 'unanswered' },
  });
  expect(restored.ok()).toBe(true);
}

async function fixedMonth(page: Page) {
  await page.addInitScript((instant) => {
    const RealDate = Date;
    globalThis.Date = new Proxy(RealDate, {
      construct(target, args) {
        return Reflect.construct(target, args.length ? args : [instant]);
      },
      get(target, key, receiver) {
        return key === 'now'
          ? () => instant
          : Reflect.get(target, key, receiver);
      },
    });
  }, Date.parse('2026-11-30T15:30:00Z'));
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-001/002/003/007/013/014 MVP-THEME ${colorScheme} mobile schedule and persisted attendance`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await fixedMonth(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '月間予定' })).toBeVisible();
    await expect(page.getByText('2026年12月', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'カレンダー', exact: true }).click();
    await page.getByRole('link', { name: '6日 2件', exact: true }).click();
    await page.getByRole('link', { name: /練習試合/ }).click();
    await expect(page.getByRole('heading', { name: '練習試合' })).toBeVisible();
    const name = colorScheme === 'light' ? '架空 選手01' : '架空 選手06';
    const row = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: new RegExp(name) }) });
    await row
      .getByRole('combobox', { name: /の出欠$/ })
      .selectOption('present');
    await expect(row.getByText('保存済み')).toBeVisible();
    await row
      .getByRole('combobox', { name: /の乗合$/ })
      .selectOption('round_trip');
    await expect(row.getByText('保存済み')).toBeVisible();
    await page.reload();
    await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
      'present',
    );
    await assertRenderedContrast(
      row.getByRole('combobox', { name: /の出欠$/ }),
      'persisted attendance',
    );
    expect(
      (await row.getByRole('combobox', { name: /の出欠$/ }).boundingBox())
        ?.height,
    ).toBeGreaterThanOrEqual(44);
    await expect(row.getByRole('combobox', { name: /の乗合$/ })).toHaveValue(
      'round_trip',
    );
    await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('absent');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
      'present',
    );
    await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('absent');
    await page.getByRole('button', { name: '変更する' }).click();
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(row.getByRole('combobox', { name: /の乗合$/ })).toBeDisabled();
    await expect(row.getByText('出席時のみ').first()).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-017/018/029 MVP-FILTER ${colorScheme} recovers a committed answer with lost response`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme });
    const id = colorScheme === 'light' ? 'demo-member-02' : 'demo-member-03';
    const name = colorScheme === 'light' ? '架空 選手02' : '架空 選手03';
    await resetAttendance(page, 'demo-event-01', id);
    try {
      const endpoint = `/api/events/demo-event-01/participants/${id}`;
      let patches = 0;
      let committedVersion: number | undefined;
      await page.route(`**${endpoint}`, async (route) => {
        patches++;
        const committed = await route.fetch();
        if (committed.ok())
          committedVersion = (await committed.json()).data.version;
        await route.abort();
      });
      const participantsPath = '/api/events/demo-event-01/participants';
      const summaryPath = '/api/events/demo-event-01/summary';
      const initialParticipants = await (
        await page.request.get(participantsPath)
      ).json();
      const initial = initialParticipants.data.participants.find(
        (item: { memberId: string }) => item.memberId === id,
      );
      const initialSummary = (
        await (await page.request.get(summaryPath)).json()
      ).data;
      await page.goto('/events/demo-event-01');
      const row = page
        .getByRole('listitem')
        .filter({ has: page.getByRole('heading', { name: new RegExp(name) }) });
      await page.getByLabel('出欠で絞り込み').selectOption('unanswered');
      await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
        'unanswered',
      );
      await row
        .getByRole('combobox', { name: /の出欠$/ })
        .selectOption('present');
      await expect(
        row.getByText('保存結果を確認できません。再取得してください'),
      ).toBeVisible();
      await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
        'unanswered',
      );
      await context.setOffline(true);
      await expect(
        page.getByText('オフラインです。変更できません。'),
      ).toBeVisible();
      await expect(
        row.getByRole('button', { name: '最新値を再取得' }),
      ).toBeDisabled();
      await context.setOffline(false);
      const readback = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === participantsPath &&
          r.request().method() === 'GET',
      );
      await row.getByRole('button', { name: '最新値を再取得' }).click();
      await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
        'present',
      );
      const recovered = (await (await readback).json()).data.participants.find(
        (item: { memberId: string }) => item.memberId === id,
      );
      expect(committedVersion).toBe(initial.version + 1);
      expect(recovered).toMatchObject({
        version: committedVersion,
        attendance: 'present',
      });
      await expect(
        page
          .locator('#summary')
          .getByText(`未回答 ${initialSummary.unanswered - 1}人`, {
            exact: true,
          }),
      ).toBeVisible();
      await expect(
        row.getByText('最新値を取得しました。内容を確認してください'),
      ).toBeVisible();
      await row.getByRole('button', { name: '確認を閉じる' }).click();
      await expect(row).toHaveCount(0);
      await expect(
        page.getByRole('heading', { name: '回答一覧' }),
      ).toBeFocused();
      expect(patches).toBe(1);
      await page.getByRole('button', { name: '絞り込みをリセット' }).click();
      await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
        'present',
      );
    } finally {
      await context.setOffline(false);
      await page.unrouteAll({ behavior: 'wait' });
      await resetAttendance(page, 'demo-event-01', id);
    }
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`MVP-A11Y ${colorScheme} 320px calendar has usable day targets`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme });
    await fixedMonth(page);
    await page.goto('/');
    const month = page.getByText('2026年12月', { exact: true });
    await expect(month).toBeVisible();
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      const [monthBox, previous, next] = await Promise.all([
        month.boundingBox(),
        page.getByRole('button', { name: '前月' }).boundingBox(),
        page.getByRole('button', { name: '翌月' }).boundingBox(),
      ]);
      for (const button of [previous, next]) {
        expect(
          Math.abs(
            monthBox!.y + monthBox!.height / 2 - button!.y - button!.height / 2,
          ),
        ).toBeLessThanOrEqual(2);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
    const results = page.getByRole('region', { name: '月間の予定' });
    const display = results.getByRole('group', { name: '予定の表示形式' });
    const list = display.getByRole('button', { name: '一覧', exact: true });
    const calendar = display.getByRole('button', {
      name: 'カレンダー',
      exact: true,
    });
    for (const button of [list, calendar]) {
      await expect(button.locator('svg')).toBeVisible();
      await expect(button).toHaveText('');
      const target = await button.boundingBox();
      expect(Math.min(target!.height, target!.width)).toBeGreaterThanOrEqual(
        44,
      );
    }
    await expect(list).toHaveAttribute('aria-pressed', 'true');
    await list.focus();
    await page.keyboard.press('Tab');
    await expect(calendar).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(calendar).toHaveAttribute('aria-pressed', 'true');
    await expect(list).toHaveAttribute('aria-pressed', 'false');
    await expect(
      results.getByRole('button', { name: '予定を登録', exact: true }),
    ).toHaveCount(1);
    const day = page.getByRole('link', { name: '6日 2件' });
    await expect(day).toBeVisible();
    const box = await day.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });
}

test('MVP-SAVE hung network reaches uncertainty without automatic retries', async ({
  page,
}) => {
  const member = 'demo-member-05';
  let requests = 0;
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    `**/api/events/demo-event-01/participants/${member}`,
    async (route) => {
      requests++;
      await held;
      await route.abort().catch(() => {});
    },
  );
  await page.goto('/events/demo-event-01');
  const row = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: /架空 選手05/ }) });
  try {
    await row
      .getByRole('combobox', { name: /の出欠$/ })
      .selectOption('present');
    await expect(row.getByText('保存中…')).toBeVisible();
    await expect(
      row.getByText('保存結果を確認できません。再取得してください'),
    ).toBeVisible({ timeout: 12000 });
    const revalidation = page.waitForResponse('**/api/me');
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    expect((await revalidation).status()).toBe(200);
    await expect(
      row.getByText('保存結果を確認できません。再取得してください'),
    ).toBeVisible();
    expect(requests).toBe(1);
    await row.getByRole('button', { name: '最新値を再取得' }).click();
    await expect(
      row.getByText('最新値を取得しました。内容を確認してください'),
    ).toBeVisible();
    await expect(row.getByRole('combobox', { name: /の出欠$/ })).toHaveValue(
      'unanswered',
    );
    expect(requests).toBe(1);
  } finally {
    release();
  }
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`MVP-AA ${colorScheme} rendered colors on normal, focus, hover, and alert text`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      colorScheme,
      baseURL,
      viewport: { width: 900, height: 844 },
    });
    const page = await context.newPage();
    const memberId =
      colorScheme === 'light' ? 'demo-member-07' : 'demo-member-08';
    try {
      await login(page);
      await fixedMonth(page);
      await page.goto('/');
      await assertRenderedContrast(
        page.getByRole('heading', { name: '月間予定' }),
        'schedule heading',
      );
      const tab = page.getByRole('button', { name: '一覧' });
      await assertRenderedContrast(
        page.getByRole('link', { name: 'musasabi、予定トップへ', exact: true }),
        'brand navigation',
      );
      const menu = page.getByRole('button', { name: 'メニュー', exact: true });
      await menu.click();
      await assertRenderedContrast(
        page.getByRole('menuitem', { name: '設定', exact: true }),
        'settings navigation',
      );
      await page.keyboard.press('Escape');
      await assertRenderedContrast(tab, 'primary button');
      await tab.hover();
      await assertRenderedContrast(tab, 'primary button hover');
      await page.getByRole('button', { name: 'カレンダー' }).click();
      const day = page.getByRole('link', { name: '6日 2件' });
      await assertRenderedContrast(day, 'calendar link');
      await day.hover();
      expect(await day.evaluate((el) => el.matches(':hover'))).toBe(true);
      await assertRenderedContrast(day, 'calendar link hover');
      await page.keyboard.press('Tab');
      await day.focus();
      await expect(day).toBeFocused();
      expect(
        await day.evaluate((element) => element.matches(':focus-visible')),
      ).toBe(true);
      await assertRenderedContrast(day, 'calendar link focus');
      await assertRenderedContrast(
        page
          .getByRole('list', { name: '月間カレンダー' })
          .getByRole('listitem')
          .first(),
        'weekday: secondary/background',
      );
      await resetAttendance(page, 'demo-event-11', memberId);
      await page.goto('/events/demo-event-11');
      await assertRenderedContrast(
        page.getByText('中止', { exact: true }),
        'cancelled alert',
      );
      await assertRenderedContrast(
        page.locator('#summary').getByText(/^未回答 \d+人$/),
        'warning alert',
      );
      const row = page.getByRole('listitem').filter({
        has: page.getByRole('heading', {
          name: colorScheme === 'light' ? /架空 選手07/ : /架空 選手08/,
        }),
      });
      try {
        const attendance = row.getByRole('combobox', { name: /の出欠$/ });
        await expect(attendance).toHaveValue('unanswered');
        await assertRenderedContrast(attendance, 'unanswered');
        for (const value of ['present', 'absent']) {
          await attendance.selectOption(value);
          await expect(row.getByText('保存済み')).toBeVisible();
          await expect(attendance).toHaveValue(value);
          await assertRenderedContrast(attendance, value);
        }
        await context.setOffline(true);
        await assertRenderedContrast(
          page.getByText(/オフラインです/),
          'offline alert',
        );
      } finally {
        await context.setOffline(false);
        await resetAttendance(page, 'demo-event-11', memberId);
      }
    } finally {
      await context.close();
    }
  });
}

test('F3/F4 built preview serves hashed assets and follows OS theme changes without reloading', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/events/demo-event-11');
  await expect(
    page.locator('script[type="module"][src^="/assets/"]'),
  ).toHaveCount(1);
  const alert = page.getByText('中止', { exact: true });
  await expect(alert).toHaveCSS('color', 'rgb(198, 40, 40)');
  await assertRenderedContrast(alert, 'system light cancellation');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(alert).toHaveCSS('color', 'rgb(255, 69, 58)');
  await assertRenderedContrast(alert, 'system dark cancellation');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(alert).toHaveCSS('color', 'rgb(198, 40, 40)');
});
