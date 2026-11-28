import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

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
    await row.getByLabel('出欠').selectOption('present');
    await expect(row.getByText('保存済み')).toBeVisible();
    await row.getByLabel('乗合').selectOption('required');
    await expect(row.getByText('保存済み')).toBeVisible();
    await page.reload();
    await expect(row.getByLabel('出欠')).toHaveValue('present');
    await expect(row.getByText('✓ 出席')).toHaveCSS(
      'color',
      colorScheme === 'light' ? 'rgb(27, 127, 52)' : 'rgb(50, 215, 75)',
    );
    expect(
      (await row.getByLabel('出欠').boundingBox())?.height,
    ).toBeGreaterThanOrEqual(44);
    await expect(row.getByLabel('乗合')).toHaveValue('required');
    await row.getByLabel('出欠').selectOption('absent');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row.getByLabel('出欠')).toHaveValue('present');
    await row.getByLabel('出欠').selectOption('absent');
    await page.getByRole('button', { name: '変更する' }).click();
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(row.getByLabel('乗合')).toBeDisabled();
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
    const initialSummary = (await (await page.request.get(summaryPath)).json())
      .data;
    await page.goto('/events/demo-event-01');
    const row = page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: new RegExp(name) }) });
    await expect(row.getByLabel('出欠')).toHaveValue('unanswered');
    await page.getByLabel('出欠で絞り込み').selectOption('unanswered');
    await row.getByLabel('出欠').selectOption('present');
    await expect(
      row.getByText('保存結果を確認できません。再取得してください'),
    ).toBeVisible();
    await expect(row.getByLabel('出欠')).toHaveValue('unanswered');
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
    await expect(row.getByLabel('出欠')).toHaveValue('present');
    const recovered = (await (await readback).json()).data.participants.find(
      (item: { memberId: string }) => item.memberId === id,
    );
    expect(committedVersion).toBe(initial.version + 1);
    expect(recovered).toMatchObject({
      version: committedVersion,
      attendance: 'present',
    });
    await expect(page.locator('#summary dd').nth(0)).toHaveText(
      String(initialSummary.present + 1),
    );
    await expect(page.locator('#summary dd').nth(2)).toHaveText(
      String(initialSummary.unanswered - 1),
    );
    await expect(
      row.getByText('最新値を取得しました。内容を確認してください'),
    ).toBeVisible();
    await row.getByRole('button', { name: '確認を閉じる' }).click();
    await expect(row).toHaveCount(0);
    expect(patches).toBe(1);
    await page.getByRole('button', { name: '絞り込みをリセット' }).click();
    await expect(row.getByLabel('出欠')).toHaveValue('present');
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
    await page.getByRole('button', { name: 'カレンダー' }).click();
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
    await row.getByLabel('出欠').selectOption('present');
    await expect(row.getByText('保存中…')).toBeVisible();
    await expect(
      row.getByText('保存結果を確認できません。再取得してください'),
    ).toBeVisible({ timeout: 12000 });
    await row.getByRole('button', { name: '最新値を再取得' }).click();
    await expect(
      row.getByText('最新値を取得しました。内容を確認してください'),
    ).toBeVisible();
    await expect(row.getByLabel('出欠')).toHaveValue('unanswered');
    expect(requests).toBe(1);
  } finally {
    release();
  }
});

async function assertRenderedContrast(
  locator: import('@playwright/test').Locator,
  name: string,
) {
  await expect(locator).toBeVisible();
  const ratio = await locator.evaluate((element) => {
    const ctx = document
      .createElement('canvas')
      .getContext('2d', { willReadFrequently: true })!;
    const color = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const mix = (fg: number[], bg: number[]) =>
      bg.map((n, i) => (i === 3 ? 1 : fg[i] * fg[3] + n * (1 - fg[3])));
    const stack: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement)
      stack.unshift(node);
    const bg = stack.reduce(
      (under, node) =>
        mix(color(getComputedStyle(node).backgroundColor), under),
      [255, 255, 255, 1],
    );
    const foreground = mix(color(getComputedStyle(element).color), bg);
    const luminance = (rgb: number[]) =>
      rgb
        .slice(0, 3)
        .map((n) => n / 255)
        .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        .reduce((a, n, i) => a + n * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [luminance(foreground), luminance(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  });
  test.info().annotations.push({
    type: 'WCAG contrast',
    description: `${name}: ${ratio}`,
  });
  expect(ratio, name).toBeGreaterThanOrEqual(4.5);
}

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
    try {
      const page = await context.newPage();
      await fixedMonth(page);
      await page.goto('/');
      await assertRenderedContrast(
        page.getByRole('heading', { name: '月間予定' }),
        'schedule heading',
      );
      const tab = page.getByRole('button', { name: '一覧' });
      await assertRenderedContrast(
        page.getByRole('link', { name: '予定', exact: true }),
        'active navigation: accent/surface',
      );
      await assertRenderedContrast(
        page.getByRole('link', { name: '回答', exact: true }),
        'inactive navigation: text/surface',
      );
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
      await page.goto('/events/demo-event-11');
      await assertRenderedContrast(page.getByText('⦸ 中止'), 'cancelled alert');
      await assertRenderedContrast(
        page.getByText(/ⓘ 未回答が/),
        'warning alert',
      );
      const row = page.getByRole('listitem').filter({
        has: page.getByRole('heading', {
          name: colorScheme === 'light' ? /架空 選手07/ : /架空 選手08/,
        }),
      });
      const attendance = row.getByLabel('出欠');
      await assertRenderedContrast(
        row.getByText('ⓘ 未回答', { exact: true }),
        'unanswered',
      );
      for (const [value, label] of [
        ['present', '✓ 出席'],
        ['absent', '× 欠席'],
      ]) {
        await attendance.selectOption(value);
        await expect(row.getByText('保存済み')).toBeVisible();
        await assertRenderedContrast(
          row.getByText(label, { exact: true }),
          value,
        );
      }
      await context.setOffline(true);
      await assertRenderedContrast(
        page.getByText(/オフラインです/),
        'offline alert',
      );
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
  const alert = page.getByText('⦸ 中止', { exact: true });
  await expect(alert).toHaveCSS('color', 'rgb(198, 40, 40)');
  await assertRenderedContrast(alert, 'system light cancellation');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(alert).toHaveCSS('color', 'rgb(255, 69, 58)');
  await assertRenderedContrast(alert, 'system dark cancellation');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(alert).toHaveCSS('color', 'rgb(198, 40, 40)');
});
