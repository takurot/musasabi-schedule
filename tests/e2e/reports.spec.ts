import { createEvent } from './create-event';
import { fixtureSuffix } from './fixture-name';
import { readFile } from 'node:fs/promises';
import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import { login } from './login';
import { expect, test } from '@playwright/test';

test('v0.5.2 uses the report month and recovers from an unknown URL', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page, 'general');
  await page.goto('/reports');
  await page.getByRole('button', { name: '前月', exact: true }).click();
  const schedule = page.getByRole('link', { name: 'この月の予定を開く' });
  await expect(schedule).toHaveAttribute('href', '/?month=2026-11');
  await schedule.click();
  await expect(page.getByRole('heading', { name: /月間予定/ })).toBeVisible();
  await expect(page).toHaveURL(/\?month=2026-11$/);
  await page.goto('/admin/unknown-page');
  await expect(
    page.getByRole('heading', { name: /ページが見つかりません/ }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'ホームに戻る' }).click();
  await expect(page.getByRole('heading', { name: /月間予定/ })).toBeVisible();
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`SCR-005 ${colorScheme}: inspect monthly attendance and change the reporting month`, async ({
    page,
    baseURL,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    if (info.project.name === 'mobile')
      await page.setViewportSize({ width: 320, height: 640 });
    await page.clock.setFixedTime(new Date(e2eNow));
    await login(page);
    const number =
      info.project.name === 'mobile'
        ? colorScheme === 'light'
          ? '01'
          : '02'
        : colorScheme === 'light'
          ? '03'
          : '04';
    const memberId = `demo-member-${number}`;
    const player = `架空 選手${number}`;
    const headers = { Origin: baseURL! };
    const id = await createEvent(page, {
      title: `月間集計用の練習 ${number} ${fixtureSuffix(info)}`,
      eventDate: '2026-11-29',
      eventType: 'practice',
      targetType: 'members',
      targetFilter: [memberId],
    });
    try {
      const answer = await page.request.patch(
        `/api/events/${id}/participants/${memberId}`,
        {
          headers,
          data: { version: 1, attendance: 'present' },
        },
      );
      expect(answer.ok()).toBe(true);

      await page.getByRole('button', { name: 'メニュー', exact: true }).click();
      await page
        .getByRole('menuitem', { name: '月間集計', exact: true })
        .click();
      await expect(page).toHaveURL(/\/reports$/);
      await expect(
        page.getByRole('heading', { name: '月間集計' }),
      ).toBeVisible();
      const playerRow = page.getByRole('row').filter({
        has: page.getByText(player, { exact: true }),
      });
      await expect(playerRow).toBeVisible();
      await expect(playerRow.getByText('―', { exact: true })).toBeVisible();
      await expect(playerRow.getByText(/^未回答 [0-9]+$/)).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      expect(
        await page.getByRole('table').evaluate((table) => {
          const { left, right } = table.getBoundingClientRect();
          return left >= 0 && right <= document.documentElement.clientWidth;
        }),
      ).toBe(true);
      await assertRenderedContrast(
        playerRow.getByText(player, { exact: true }),
        'monthly player',
      );
      await page.getByRole('button', { name: '前月' }).click();
      await expect(page.getByText('2026年11月', { exact: true })).toBeVisible();
      await expect(playerRow.getByText('100%', { exact: true })).toBeVisible();
      await assertRenderedContrast(
        playerRow.getByText('100%', { exact: true }),
        'monthly attendance rate',
      );
      await page.getByRole('button', { name: '前月' }).click();
      await expect(
        page.getByText('対象の予定はありません', { exact: true }),
      ).toBeVisible();
      await expect(playerRow).toHaveCount(0);
    } finally {
      const removed = await page.request.delete(`/api/events/${id}`, {
        headers,
      });
      expect(removed.ok()).toBe(true);
    }
  });
}

test('TC-022/TC-015-CSV keeps the event export API and monthly downloads for administrators', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const eventUrl = '/events/demo-event-01?view=summary';
  const dailyCsv = '/api/events/demo-event-01/export?type=attendance';
  const exportIntent = { 'X-Musasabi-Export': '1' };
  await page.goto(eventUrl);
  await expect(page.locator('#summary')).toBeFocused();
  await expect(page.getByRole('heading', { name: '回答一覧' })).toBeAttached();
  await expect(
    page.getByRole('button', { name: '出力', exact: true }),
  ).toHaveCount(0);
  const dailyExport = await page.request.get(dailyCsv, {
    headers: exportIntent,
  });
  expect(dailyExport.status()).toBe(200);
  expect(dailyExport.headers()['content-disposition']).toContain(
    'event-2026-12-06-attendance.csv',
  );
  const dailyBytes = await dailyExport.body();
  expect([...dailyBytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  expect(dailyBytes.subarray(3).toString('utf8')).toMatch(
    /^選手名,学年,出欠,乗合,弁当\r\n/,
  );
  expect(dailyBytes.toString('utf8')).toContain('架空 選手01');

  await page.goto('/reports');
  for (const [label, filename, heading] of [
    [
      '月間出欠CSV',
      'monthly-2026-12-attendance.csv',
      '開催日,予定名,選手名,学年,出欠',
    ],
    [
      '月間集計CSV',
      'monthly-2026-12-summary.csv',
      '選手名,学年,対象予定数,出席,欠席,未回答,出席率,遅刻,早退',
    ],
  ]) {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: label, exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(filename);
    const bytes = await readFile((await download.path())!);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.subarray(3).toString('utf8')).toMatch(
      new RegExp(`^${heading}\r\n`),
    );
    expect(bytes.toString('utf8')).toContain('架空 選手01');
  }

  await page.route('**/api/reports/export?*', (route) =>
    route.fulfill({ status: 500 }),
  );
  await page.getByRole('button', { name: '月間集計CSV', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'CSVをダウンロードできませんでした',
  );
  await page.unrouteAll();
  await page.getByRole('button', { name: 'メニュー', exact: true }).click();
  await page.getByRole('menuitem', { name: 'ログアウト' }).click();
  await login(page, 'general');
  await page.goto(eventUrl);
  await expect(page.getByRole('heading', { name: '日付別集計' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '回答一覧' })).toBeAttached();
  await expect(
    page.getByRole('button', { name: '出力', exact: true }),
  ).toHaveCount(0);
  expect(
    (await page.request.get(dailyCsv, { headers: exportIntent })).status(),
  ).toBe(403);
  await page.goto('/reports');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(
    page.getByRole('button', { name: /月間(?:出欠|集計)CSV/ }),
  ).toHaveCount(0);
});
