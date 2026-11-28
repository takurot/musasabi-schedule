import { expect, test } from '@playwright/test';
for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-001/002/003/007/013/014 MVP-THEME ${colorScheme} mobile schedule and persisted attendance`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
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
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '月間予定' })).toBeVisible();
    await expect(page.getByText('2026年12月', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'カレンダー', exact: true }).click();
    await page.getByRole('link', { name: '6日 2件', exact: true }).click();
    await page.getByRole('link', { name: /練習試合/ }).click();
    await expect(page.getByRole('heading', { name: '練習試合' })).toBeVisible();
    const row = page.getByRole('listitem').filter({ hasText: '架空 選手01' });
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
    await page.route(`**${endpoint}`, async (route) => {
      patches++;
      const committed = await route.fetch();
      expect(committed.status()).toBe(200);
      await route.abort();
    });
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
    await row.getByRole('button', { name: '最新値を再取得' }).click();
    await expect(row.getByLabel('出欠')).toHaveValue('present');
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
