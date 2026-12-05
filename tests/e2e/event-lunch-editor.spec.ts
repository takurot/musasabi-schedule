import { expect, test } from '@playwright/test';

test('予定から弁当の価格と受付状態を変更し、停止した注文は減らせる', async ({
  page,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'メニュー' })).toBeVisible();

  await page.goto('/admin/events/new?date=2026-12-11&kind=practice');
  await expect(page.getByLabel('開催日')).toHaveValue('2026-12-11');
  await expect(
    page.getByRole('link', { name: '12月11日の予定に戻る' }),
  ).toHaveAttribute('href', '/schedule/2026-12-11?type=practice');
  await page.getByLabel('予定名').fill('架空の弁当受付');
  await expect(
    page.getByRole('checkbox', { name: '#5', exact: true }),
  ).toBeChecked();
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(
    page.getByRole('heading', { name: '架空の弁当受付' }),
  ).toBeVisible();

  const detailUrl = page.url();
  const eventPath = new URL(detailUrl).pathname;
  const menusPath = `/api${eventPath}/lunch-menus`;
  const initial = await page.request.get(menusPath);
  expect(initial.ok()).toBeTruthy();
  expect((await initial.json()).data.menus).toEqual(
    Array.from({ length: 5 }, (_, index) =>
      expect.objectContaining({
        menuNumber: index + 1,
        name: null,
        priceYen: null,
        enabled: true,
        orderedQuantity: 0,
      }),
    ),
  );

  const open = page.getByRole('button', { name: '弁当を編集', exact: true });
  const editor = page.getByRole('dialog', { name: 'この予定の弁当' });
  const save = editor.getByRole('button', { name: '弁当を保存' });
  await open.click();
  const add = editor.getByRole('button', { name: '選択肢を追加' });
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await save.click();
  await expect(editor).toHaveCount(0);
  const expanded = await page.request.get(menusPath);
  expect(expanded.status()).toBe(200);
  expect(
    (await expanded.json()).data.menus.map(
      ({ menuNumber }: { menuNumber: number }) => menuNumber,
    ),
  ).toEqual([1, 2, 3, 4, 5, 6, 7]);

  const answer = await page.request.patch(
    `/api${eventPath}/participants/demo-member-01`,
    {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        version: 1,
        attendance: 'present',
        lunchType: 7,
        lunchQuantity: 3,
      },
    },
  );
  expect(answer.ok()).toBeTruthy();

  await page.reload();
  await open.click();
  await expect(page).toHaveURL(detailUrl);
  await editor.getByRole('button', { name: /番号7.*注文3個/ }).click();
  await editor
    .getByRole('textbox', { name: 'メニュー名（任意）' })
    .fill('架空の弁当');
  await editor.getByRole('textbox', { name: '価格（円・任意）' }).fill('650');
  await save.click();
  const confirmation = editor.getByRole('alert');
  await expect(confirmation).toContainText('番号7');
  await editor.getByRole('button', { name: '価格変更を取り消す' }).click();

  const unchanged = await page.request.get(menusPath);
  expect((await unchanged.json()).data.menus[6]).toMatchObject({
    priceYen: null,
    orderedQuantity: 3,
  });
  await save.click();
  await editor.getByRole('button', { name: '価格変更を確定' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page).toHaveURL(detailUrl);
  await expect(open).toBeFocused();
  await expect(
    page
      .getByRole('region', { name: '弁当の選択肢' })
      .getByText(/7番.*架空の弁当/),
  ).toBeVisible();

  await open.click();
  await editor.getByRole('button', { name: /番号7.*注文3個/ }).click();
  await expect(
    editor.getByRole('textbox', { name: '価格（円・任意）' }),
  ).toHaveValue('650');
  const participants = await page.request.get(`/api${eventPath}/participants`);
  expect(participants.ok()).toBeTruthy();
  expect((await participants.json()).data.participants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        memberId: 'demo-member-01',
        lunchType: 7,
        lunchQuantity: 3,
      }),
    ]),
  );

  await editor.getByRole('checkbox', { name: '注文を受け付ける' }).uncheck();
  await save.click();
  await expect(editor).toHaveCount(0);
  const stoppedChoice = page
    .getByRole('region', { name: '弁当の選択肢' })
    .getByText(/^7番.*架空の弁当/);
  const stoppedSummary = page.locator('#summary').getByText(/^7番.*架空の弁当/);
  await expect(stoppedChoice).toBeVisible();
  await expect(stoppedSummary).toContainText('3 個');
  if (info.project.name === 'mobile')
    await page.setViewportSize({ width: 320, height: 400 });
  await page.getByText('絞り込み・並び替え', { exact: true }).click();
  const filter = page.getByRole('combobox', { name: '弁当で絞り込み' });
  await filter.selectOption('ordered');
  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('button', { name: /の弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: '弁当の注文', exact: true });
  const close = order.getByRole('button', { name: '閉じる', exact: true });
  await expect(order.getByRole('combobox')).toHaveCount(7);
  if (info.project.name === 'mobile') {
    const list = order.getByRole('region', { name: '弁当の数量一覧' });
    await list.focus();
    await expect(list).toBeFocused();
    await page.keyboard.press('PageDown');
    await expect
      .poll(() => list.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expect(close).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  }
  const stopped = order.getByRole('combobox', { name: '7番の個数' });
  const allowedQuantities = () =>
    stopped
      .locator('option:not([disabled])')
      .evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value),
      );
  await expect(stopped).toHaveValue('3');
  expect(await allowedQuantities()).toEqual(['0', '1', '2', '3']);
  await stopped.selectOption('2');
  await expect(order.getByText('保存済み', { exact: true })).toBeVisible();
  await expect.poll(allowedQuantities).toEqual(['0', '1', '2']);
  await stopped.selectOption('0');
  await expect(order.getByText('保存済み', { exact: true })).toBeVisible();
  await expect(stopped).toHaveCount(0);
  await expect(order.getByRole('combobox')).toHaveCount(6);
  await expect(row).toHaveCount(1);
  await close.click();
  await expect(order).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(stoppedChoice).toHaveCount(0);
  await expect(stoppedSummary).toHaveCount(0);
  await expect(filter).toHaveValue('ordered');
  await expect(
    page.getByRole('heading', { name: '回答一覧', exact: true }),
  ).toBeFocused();
});

test('registers without leaving the calendar and guards unsaved input', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'メニュー' })).toBeVisible();

  await page.goto('/?month=2026-12&type=other');
  const calendar = page.getByRole('button', {
    name: 'カレンダー',
    exact: true,
  });
  await calendar.click();
  const open = page.getByRole('button', { name: '予定を登録', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '予定登録' });
  await dialog.getByLabel('予定名').fill('モーダルの架空予定');
  await dialog.getByLabel('開催日').fill('2026-12-15');
  await dialog.getByLabel('集合時刻', { exact: true }).fill('09:15');
  const start = dialog.getByLabel('開始時刻', { exact: true });
  await expect(start).toHaveAttribute('type', 'time');
  await start.fill('10:30');
  const lunchNumber = (number: number) =>
    dialog.getByRole('checkbox', { name: `#${number}`, exact: true });
  for (const number of [1, 2, 3, 4, 5]) await lunchNumber(number).uncheck();
  const cancel = dialog.getByRole('button', {
    name: 'キャンセル',
    exact: true,
  });
  await cancel.focus();
  await cancel.press('Enter');
  await expect(dialog.getByText('未保存の変更を破棄しますか？')).toBeVisible();
  await dialog.getByRole('button', { name: '編集を続ける' }).click();
  await expect(cancel).toBeFocused();
  for (const number of [1, 2, 3, 4, 5])
    await expect(lunchNumber(number)).not.toBeChecked();
  await expect(dialog.getByLabel('集合時刻', { exact: true })).toHaveValue(
    '09:15',
  );
  await dialog.getByRole('button', { name: '予定を保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/month=2026-12&type=other/);
  await expect(calendar).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toBeFocused();
  await page.getByRole('link', { name: '登録した予定を開く' }).click();
  await expect(
    page.getByRole('heading', { name: 'モーダルの架空予定' }),
  ).toBeVisible();
  await expect(page.getByText('集合：09:15')).toBeVisible();
  await expect(page.getByText('開始：10:30')).toBeVisible();
  const eventPath = new URL(page.url()).pathname;
  const event = await page.request.get('/api' + eventPath);
  expect(event.status()).toBe(200);
  expect((await event.json()).data.lunchEnabled).toBe(false);
  const alternatives = page.getByRole('region', { name: '弁当の選択肢' });
  await expect(alternatives).toHaveCount(0);
  await expect(
    page.locator('#summary').getByRole('heading', { name: '弁当集計' }),
  ).toHaveCount(0);
  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('present');
  await expect(row.getByText('保存済み', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /の弁当を編集/ })).toHaveCount(
    0,
  );
  await page.getByRole('link', { name: '予定を編集' }).click();
  const savedStart = page.getByLabel('開始時刻', { exact: true });
  await expect(savedStart).toHaveValue('10:30');
  await savedStart.fill('');
  await page.getByRole('checkbox', { name: '弁当を有効にする' }).check();
  const lunchSettings = page.getByRole('region', { name: 'この予定の弁当' });
  await lunchSettings.getByRole('button', { name: /^番号3/ }).click();
  await lunchSettings
    .getByRole('checkbox', { name: '注文を受け付ける' })
    .check();
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(page.getByText('集合：09:15')).toBeVisible();
  await expect(page.getByText('開始：未設定')).toBeVisible();
  await expect(alternatives.getByText('3番', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /の弁当を編集/ })).toBeVisible();
});

test('reconciles an unknown registration against the submitted month before reopening', async ({
  page,
}, info) => {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'メニュー' })).toBeVisible();
  await page.goto('/?month=2026-12');

  let releaseReadback!: () => void;
  const readback = new Promise<void>((resolve) => {
    releaseReadback = resolve;
  });
  await page.route('**/api/admin/operations/*', (route) => route.abort());
  await page.route('**/api/events?month=2027-01', async (route) => {
    await readback;
    await route.continue();
  });
  await page.route('**/api/events', async (route) => {
    const committed = await route.fetch();
    expect(committed.status()).toBe(200);
    await route.abort();
  });

  const open = page.getByRole('button', { name: '予定を登録', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '予定登録' });
  const title = '結果を再確認する架空予定 ' + info.project.name;
  await dialog.getByLabel('予定名').fill(title);
  await dialog.getByLabel('開催日').fill('2027-01-02');
  await dialog.getByRole('button', { name: '予定を保存' }).click();
  await expect(dialog.getByText(/保存結果を確認できません/)).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: '予定を保存' }),
  ).toBeDisabled();
  await dialog.getByRole('button', { name: 'キャンセル', exact: true }).click();
  const discard = dialog.getByRole('button', { name: '破棄する' });
  if (await discard.isVisible()) await discard.click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeDisabled();
  await expect(page.getByText('登録先の予定を取得しています…')).toBeVisible();
  releaseReadback();
  await expect(open).toBeEnabled();
  await page.getByRole('link', { name: /1月2日.*の予定/ }).click();
  await expect(page.getByRole('link', { name: title })).toBeVisible();
});

test('registers only checked lunch numbers and reflects them in answers and totals', async ({
  page,
}, info) => {
  const mobile = info.project.name === 'mobile';
  await page.setViewportSize({
    width: mobile ? 320 : 1280,
    height: mobile ? 550 : 844,
  });
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  const open = page.getByRole('button', { name: '予定を登録', exact: true });
  await open.click();

  const dialog = page.getByRole('dialog', { name: '予定登録' });
  await dialog.getByLabel('予定名').fill('番号を絞った架空の弁当付き予定');
  await dialog.getByLabel('開催日').fill('2026-12-13');
  const checkbox = (number: number) =>
    dialog.getByRole('checkbox', { name: `#${number}`, exact: true });
  await expect(dialog.getByRole('checkbox', { name: /^#[1-5]$/ })).toHaveCount(
    5,
  );
  for (const number of [1, 2, 3, 4, 5])
    await expect(checkbox(number)).toBeChecked();
  await expect(
    dialog.getByRole('textbox', { name: /^(メニュー名|価格|説明)/ }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole('button', { name: '選択肢を追加' }),
  ).toHaveCount(0);

  if (mobile) {
    const scrollPosition = () =>
      dialog.evaluate((node) =>
        Math.max(
          node.scrollTop,
          ...[...node.querySelectorAll('*')].map((item) => item.scrollTop),
        ),
      );
    const initialPosition = await scrollPosition();
    await dialog.hover();
    await page.mouse.wheel(0, 2300);
    await expect.poll(scrollPosition).toBeGreaterThan(initialPosition);
    await expect(
      dialog.getByRole('heading', { name: '予定登録' }),
    ).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  }

  for (const number of [2, 4, 5]) await checkbox(number).uncheck();
  await dialog.getByRole('button', { name: '予定を保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await page.getByRole('link', { name: '登録した予定を開く' }).click();
  await expect(
    page.getByRole('heading', {
      name: '番号を絞った架空の弁当付き予定',
      exact: true,
    }),
  ).toBeVisible();

  const menu = page.getByRole('region', { name: '弁当の選択肢' });
  await expect(menu.getByRole('listitem')).toHaveCount(2);
  await expect(menu.getByRole('listitem').nth(0)).toContainText('1番');
  await expect(menu.getByRole('listitem').nth(1)).toContainText('3番');
  await page.getByText('絞り込み・並び替え', { exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '弁当で絞り込み' }).locator('option'),
  ).toHaveText(['すべて', '注文あり', '不要', '種類 1', '種類 3']);
  const summary = page.locator('#summary');
  await expect(summary.getByText(/^種類 1:.*0 個$/)).toBeVisible();
  await expect(summary.getByText(/^種類 3:.*0 個$/)).toBeVisible();
  await expect(summary.getByText(/^種類 [245]:/)).toHaveCount(0);

  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('present');
  await expect(row.getByText('保存済み', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: /の弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: '弁当の注文', exact: true });
  await expect(order.getByRole('combobox')).toHaveCount(2);
  await expect(order.getByRole('combobox').nth(0)).toHaveAccessibleName(
    '1番の個数',
  );
  const third = order.getByRole('combobox').nth(1);
  await expect(third).toHaveAccessibleName('3番の個数');
  await third.selectOption('2');
  await expect(order.getByText('保存済み', { exact: true })).toBeVisible();
  await order.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(summary.getByText(/^種類 3:.*2 個$/)).toBeVisible();
  await expect(summary.getByText(/^種類 [245]:/)).toHaveCount(0);
});
