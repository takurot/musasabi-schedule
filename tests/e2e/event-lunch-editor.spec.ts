import { e2eNow } from './clock';
import { login } from './login';
import { fixtureSuffix } from './fixture-name';
import { expect, test, type Locator } from '@playwright/test';

async function fillWeeklyRegistration(dialog: Locator) {
  await dialog.getByRole('radio', { name: '毎週', exact: true }).click();
  await dialog.getByRole('checkbox', { name: '土曜日', exact: true }).check();
  await dialog.getByLabel('繰り返し終了日').fill('2027-01-09');
}

test.beforeEach(async ({ page }) => page.clock.setFixedTime(new Date(e2eNow)));

test('予定から弁当の価格と受付状態を変更し、停止した注文は減らせる', async ({
  page,
}, info) => {
  const title = `架空の弁当受付 ${fixtureSuffix(info)}`;
  await login(page);

  await page.goto(
    '/admin/events/new?date=2026-12-11&kind=practice&month=2026-12&view=calendar',
  );
  await expect(page.getByLabel('開催日')).toHaveValue('2026-12-11');
  await expect(
    page.getByRole('link', { name: '12月11日の予定に戻る' }),
  ).toHaveAttribute('href', '/schedule/2026-12-11?type=practice');
  await page.getByLabel('予定名').fill(title);
  await expect(
    page.getByRole('checkbox', { name: '#5', exact: true }),
  ).toBeChecked();
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();

  const detailUrl = page.url();
  await page.getByRole('link', { name: '戻る', exact: true }).click();
  await expect(page.getByRole('combobox', { name: '予定種別' })).toHaveValue(
    'practice',
  );
  await expect(
    page.getByRole('button', { name: 'カレンダー', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goto(detailUrl);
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

  const unlock = page.getByRole('button', { name: 'お弁当の編集ロックを解除' });
  const open = page.getByRole('button', {
    name: 'お弁当の説明・受付停止を設定',
  });
  const editor = page.getByRole('dialog', { name: 'この予定の弁当' });
  const save = editor.getByRole('button', { name: '弁当を保存' });
  await unlock.click();
  const add = page.getByRole('button', { name: 'お弁当の行を追加' });
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await expect
    .poll(async () => {
      const expanded = await page.request.get(menusPath);
      return (await expanded.json()).data.menus.map(
        ({ menuNumber }: { menuNumber: number }) => menuNumber,
      );
    })
    .toEqual([1, 2, 3, 4, 5, 6, 7]);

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
  await unlock.click();
  await expect(page).toHaveURL(detailUrl);
  const inlineName = page.getByRole('textbox', {
    name: 'お弁当 #7 のメニュー名',
  });
  const inlinePrice = page.getByRole('textbox', { name: 'お弁当 #7 の価格' });
  await inlineName.fill('架空の弁当');
  await expect
    .poll(
      async () =>
        (await (await page.request.get(menusPath)).json()).data.menus[6].name,
    )
    .toBe('架空の弁当');
  await inlinePrice.fill('650');
  await expect(page.getByText(/#7の注文済み分/)).toBeVisible();
  await page.getByRole('button', { name: '価格変更を取り消す' }).click();
  const unchanged = await page.request.get(menusPath);
  expect((await unchanged.json()).data.menus[6]).toMatchObject({
    priceYen: null,
    orderedQuantity: 3,
  });
  await inlinePrice.fill('650');
  await page.getByRole('button', { name: '価格変更を確定' }).click();
  await expect
    .poll(
      async () =>
        (await (await page.request.get(menusPath)).json()).data.menus[6]
          .priceYen,
    )
    .toBe(650);
  await expect(
    page.getByRole('button', { name: 'お弁当 #7 の行を削除' }),
  ).toBeDisabled();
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
  const stoppedChoice = page.getByRole('textbox', {
    name: 'お弁当 #7 のメニュー名',
  });
  const stoppedSummary = page.locator('#summary').getByText(/^7番.*架空の弁当/);
  await expect(stoppedChoice).toBeVisible();
  await expect(stoppedSummary).toContainText('3 個');
  if (info.project.name === 'mobile')
    await page.setViewportSize({ width: 320, height: 400 });
  await page.getByText('絞り込み・並び替え', { exact: true }).click();
  const filter = page.getByRole('combobox', { name: '弁当で絞り込み' });
  await filter.selectOption('ordered');
  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('button', { name: /のお弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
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
}, info) => {
  const title = `モーダルの架空予定 ${fixtureSuffix(info)}`;
  await login(page);

  await page.goto('/?month=2026-12&type=other');
  const calendar = page.getByRole('button', {
    name: 'カレンダー',
    exact: true,
  });
  await calendar.click();
  const open = page.getByRole('button', { name: '予定を登録', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '予定登録' });
  await dialog.getByLabel('予定名').fill(title);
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
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('集合：09:15')).toBeVisible();
  await expect(page.getByText('開始：10:30')).toBeVisible();
  const eventPath = new URL(page.url()).pathname;
  const event = await page.request.get('/api' + eventPath);
  expect(event.status()).toBe(200);
  expect((await event.json()).data.lunchEnabled).toBe(false);
  const alternatives = page.getByRole('region', { name: 'お弁当の選択肢' });
  await expect(alternatives).toHaveCount(0);
  await expect(
    page.locator('#summary').getByRole('heading', { name: 'お弁当集計' }),
  ).toHaveCount(0);
  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('present');
  await expect(row.getByText('保存済み', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /のお弁当を編集/ })).toHaveCount(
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
  await expect(
    alternatives.getByRole('textbox', { name: 'お弁当 #3 のメニュー名' }),
  ).toBeVisible();
  await expect(
    row.getByRole('button', { name: /のお弁当を編集/ }),
  ).toBeVisible();
});

for (const registration of ['single', 'weekly'] as const) {
  test(`#224 reconciles an unknown ${registration} registration against the saved month before reopening`, async ({
    page,
  }, info) => {
    await login(page);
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
    const title = `結果を再確認する架空予定 ${registration} ${fixtureSuffix(info)}`;
    try {
      await open.click();
      const dialog = page.getByRole('dialog', { name: '予定登録' });
      await dialog.getByLabel('予定名').fill(title);
      await dialog
        .getByLabel('開催日')
        .fill(registration === 'weekly' ? '2026-12-31' : '2027-01-02');
      if (registration === 'weekly') await fillWeeklyRegistration(dialog);
      await dialog.getByRole('button', { name: '予定を保存' }).click();
      await expect(dialog.getByText(/保存結果を確認できません/)).toBeVisible();
      await expect(
        dialog.getByRole('button', { name: '予定を保存' }),
      ).toBeDisabled();
      await dialog
        .getByRole('button', { name: 'キャンセル', exact: true })
        .click();
      const discard = dialog.getByRole('button', { name: '破棄する' });
      await expect(discard).toBeVisible();
      await discard.click();
      await expect(dialog).toHaveCount(0);
      await expect(open).toBeDisabled();
      await expect(
        page.getByText('登録先の予定を取得しています…'),
      ).toBeVisible();
    } finally {
      releaseReadback();
    }
    await expect(open).toBeEnabled();
    await page.getByRole('link', { name: /1月2日.*の予定/ }).click();
    await expect(page.getByRole('link', { name: title })).toBeVisible();
  });
}

test('registers only checked lunch numbers and reflects them in answers and totals', async ({
  page,
}, info) => {
  const title = `番号を絞った架空の弁当付き予定 ${fixtureSuffix(info)}`;
  const mobile = info.project.name === 'mobile';
  await page.setViewportSize({
    width: mobile ? 320 : 1280,
    height: mobile ? 550 : 844,
  });
  await login(page);
  const open = page.getByRole('button', { name: '予定を登録', exact: true });
  await open.click();

  const dialog = page.getByRole('dialog', { name: '予定登録' });
  await dialog.getByLabel('予定名').fill(title);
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
  await dialog.getByRole('button', { name: 'お弁当の行を追加' }).click();
  await expect(checkbox(6)).toBeChecked();
  await dialog.getByRole('button', { name: 'お弁当 #6 の行を削除' }).click();
  await expect(checkbox(6)).toHaveCount(0);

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
      name: title,
      exact: true,
    }),
  ).toBeVisible();

  const menu = page.getByRole('region', { name: 'お弁当の選択肢' });
  await expect(menu.getByRole('textbox', { name: /のメニュー名/ })).toHaveCount(
    2,
  );
  await expect(
    menu.getByRole('textbox', { name: 'お弁当 #1 のメニュー名' }),
  ).toBeVisible();
  await expect(
    menu.getByRole('textbox', { name: 'お弁当 #3 のメニュー名' }),
  ).toBeVisible();
  await page.getByText('絞り込み・並び替え', { exact: true }).click();
  await expect(
    page.getByRole('combobox', { name: '弁当で絞り込み' }).locator('option'),
  ).toHaveText(['すべて', '注文あり', '不要', '種類 1', '種類 3']);
  const summary = page.locator('#summary');
  await expect(summary.getByText(/^1番:.*0 個$/)).toBeVisible();
  await expect(summary.getByText(/^3番:.*0 個$/)).toBeVisible();
  await expect(summary.getByText(/^[245]番:/)).toHaveCount(0);

  const row = page.locator('[data-answer-row="demo-member-01"]');
  await row.getByRole('combobox', { name: /の出欠$/ }).selectOption('present');
  await expect(row.getByText('保存済み', { exact: true })).toBeVisible();
  await row.getByRole('button', { name: /のお弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
  await expect(order.getByRole('combobox')).toHaveCount(2);
  await expect(order.getByRole('combobox').nth(0)).toHaveAccessibleName(
    '1番の個数',
  );
  const third = order.getByRole('combobox').nth(1);
  await expect(third).toHaveAccessibleName('3番の個数');
  await third.selectOption('2');
  await expect(order.getByText('保存済み', { exact: true })).toBeVisible();
  await order.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(summary.getByText(/^3番:.*2 個$/)).toBeVisible();
  await expect(summary.getByText(/^[245]番:/)).toHaveCount(0);
});

test('persists duty and both shared photos with the compact answer layout', async ({
  page,
}, info) => {
  const title = `当番と写真を確認する架空予定 ${fixtureSuffix(info)}`;
  await page.setViewportSize({
    width: info.project.name === 'mobile' ? 320 : 1280,
    height: 750,
  });
  await login(page);
  await page.goto('/admin/events/new?date=2026-12-10&kind=practice');
  await page.getByLabel('予定名').fill(title);
  await page.getByRole('button', { name: '予定を保存' }).click();
  const duty = page.getByRole('combobox', { name: '当番', exact: true });
  await expect(duty).toBeEnabled();
  const selected = await duty.locator('option').nth(1).getAttribute('value');
  expect(selected).toBeTruthy();
  await duty.selectOption(selected!);
  await expect(duty).toHaveValue(selected!);
  const unlock = page.getByRole('button', { name: 'お弁当の編集ロックを解除' });
  await expect(
    page.getByRole('button', { name: '写真1を選ぶ' }),
  ).toBeDisabled();
  await unlock.click();
  const photo = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaPgPAAIDAYAkYfWXAAAAAElFTkSuQmCC',
    'base64',
  );
  for (const slot of [1, 2]) {
    const file = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: `写真${slot}を選ぶ` }).click();
    await (
      await file
    ).setFiles({
      name: '架空のお弁当.png',
      mimeType: 'image/png',
      buffer: photo,
    });
    await expect(
      page.getByRole('button', { name: `写真${slot}を拡大` }),
    ).toBeVisible();
  }
  await page.reload();
  await expect(duty).toHaveValue(selected!);
  const answer = page.locator('[data-answer-row="demo-member-01"]');
  await answer
    .getByRole('combobox', { name: /の出欠$/ })
    .selectOption('present');
  await expect(answer.getByText('保存済み', { exact: true })).toBeVisible();
  await answer.getByRole('button', { name: /のお弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
  await order.getByRole('button', { name: '写真2を拡大' }).click();
  const photoDialog = page.getByRole('dialog', {
    name: 'お弁当の写真 2',
    exact: true,
  });
  const enlarged = photoDialog.getByRole('img');
  await expect
    .poll(() =>
      enlarged.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await photoDialog
    .getByRole('button', { name: '閉じる', exact: true })
    .click();
  await expect(
    order.getByRole('button', { name: '写真2を拡大' }),
  ).toBeFocused();
  await order.getByRole('button', { name: '閉じる', exact: true }).click();
  await unlock.click();
  await page.getByRole('button', { name: '写真1を削除' }).click();
  await expect(page.getByRole('button', { name: '写真1を拡大' })).toHaveCount(
    0,
  );
  await expect(page.getByRole('button', { name: '写真2を拡大' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    info.project.name === 'mobile' ? 320 : 1280,
  );
});

test('compresses a large photo and keeps the saved preview after a failed replacement', async ({
  page,
}, info) => {
  const title = `架空の大きなお弁当写真 ${fixtureSuffix(info)}`;
  await page.setViewportSize({ width: 390, height: 760 });
  await login(page);
  await page.goto('/admin/events/new?date=2026-12-10&kind=practice');
  await page.getByLabel('予定名').fill(title);
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(
    page.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();

  const photoArea = page.getByRole('region', { name: 'お弁当の写真' });
  const unlock = page.getByRole('button', { name: 'お弁当の編集ロックを解除' });
  await expect(unlock).toBeEnabled();
  const preview = photoArea
    .getByRole('button', { name: '写真1を拡大' })
    .locator('img');
  const endpoint = '**/display/photos/1*';
  let puts = 0;
  let interruptedReadbacks = 0;
  let rejectWrite = false;
  let photosReadOnly = false;
  await page.route('**/display', async (route) => {
    if (puts === 1 && interruptedReadbacks === 0) {
      interruptedReadbacks++;
      return route.abort();
    }
    if (!photosReadOnly) return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, data: { ...body.data, editablePhotos: false } },
    });
  });
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    puts++;
    if (rejectWrite) {
      photosReadOnly = true;
      return route.abort();
    }
    expect(route.request().postDataBuffer()?.length).toBeLessThanOrEqual(
      1024 * 1024,
    );
    await route.continue();
  });
  const thumbnailWidth = () =>
    preview.evaluate((node: HTMLImageElement) => node.naturalWidth);

  const raster = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 800;
    const context = canvas.getContext('2d')!;
    const pixels = context.createImageData(800, 800);
    let state = 2384133;
    for (let index = 0; index < pixels.data.length; index++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      pixels.data[index] = index % 4 === 3 ? 255 : state & 255;
    }
    context.putImageData(pixels, 0, 0);
    return {
      png: canvas.toDataURL('image/png').split(',')[1],
      jpeg: canvas.toDataURL('image/jpeg', 0.8).split(',')[1],
    };
  });
  const largePhoto = Buffer.from(raster.png, 'base64');
  expect(largePhoto.length).toBeGreaterThan(1024 * 1024);

  await unlock.click();
  const selectPhoto = async (
    action: '選ぶ' | '変更',
    file: { name: string; mimeType: string; buffer: Buffer },
  ) => {
    const chooser = page.waitForEvent('filechooser');
    await photoArea.getByRole('button', { name: `写真1を${action}` }).click();
    await (await chooser).setFiles(file);
  };
  await selectPhoto('選ぶ', {
    name: '架空の大容量写真.png',
    mimeType: '',
    buffer: largePhoto,
  });
  await expect(preview).toBeVisible();
  await expect.poll(thumbnailWidth).toBeGreaterThan(0);
  expect(puts).toBe(1);
  expect(interruptedReadbacks).toBe(1);
  await expect(photoArea.getByRole('alert')).toHaveCount(0);
  const savedSource = await preview.getAttribute('src');

  await selectPhoto('変更', {
    name: '未対応の架空ファイル.heic',
    mimeType: 'image/heic',
    buffer: Buffer.from('unsupported image'),
  });
  await expect(photoArea.getByRole('alert')).toContainText('JPEGまたはPNG');
  await expect(preview).toHaveAttribute('src', savedSource!);
  expect(puts).toBe(1);

  rejectWrite = true;
  await selectPhoto('変更', {
    name: '送信に失敗する架空写真.jpg',
    mimeType: 'image/jpeg',
    buffer: Buffer.from(raster.jpeg, 'base64'),
  });
  await expect(
    photoArea.getByRole('button', { name: '写真1を変更' }),
  ).toHaveCount(0);
  await expect(photoArea.getByRole('alert')).toContainText(
    '保存結果を確認できませんでした',
  );
  await expect(preview).toHaveAttribute('src', savedSource!);
  expect(puts).toBe(2);

  await page.reload();
  await expect(preview).toHaveAttribute('src', savedSource!);
  await expect.poll(thumbnailWidth).toBeGreaterThan(0);
});

for (const registration of ['single', 'weekly'] as const) {
  test(`#224 returns to the saved month from the new ${registration} event detail`, async ({
    page,
  }, info) => {
    if (registration === 'single') {
      await page.addInitScript(() => {
        Reflect.deleteProperty(URLSearchParams.prototype, 'size');
      });
    }
    await login(page);
    const title = `架空の翌月予定 ${registration} ${fixtureSuffix(info)}`;
    await page.goto('/?month=2026-12&type=other');
    const calendar = page.getByRole('button', {
      name: 'カレンダー',
      exact: true,
    });
    await calendar.click();
    await page.getByRole('button', { name: '予定を登録', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '予定登録' });
    await dialog.getByLabel('予定名').fill(title);
    await dialog
      .getByLabel('開催日')
      .fill(registration === 'weekly' ? '2026-12-31' : '2027-01-16');
    if (registration === 'weekly') await fillWeeklyRegistration(dialog);
    await dialog.getByRole('button', { name: '予定を保存' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole('region', { name: '表示する月' }),
    ).toContainText('2027年1月');

    await page.getByRole('button', { name: '一覧', exact: true }).click();
    const filter = page.getByRole('combobox', { name: '予定種別' });
    await filter.selectOption('practice');

    await page.getByRole('link', { name: '登録した予定を開く' }).click();
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible();
    const detail = page.url();
    await page.getByRole('link', { name: '戻る', exact: true }).click();
    await expect(
      page.getByRole('region', { name: '表示する月' }),
    ).toContainText('2027年1月');
    await expect(calendar).toHaveAttribute('aria-pressed', 'true');
    await expect(filter).toHaveValue('other');

    if (registration === 'single') {
      await page.goto(detail);
      await page.getByRole('link', { name: '予定を編集' }).click();
      await page.getByLabel('開催日').fill('2027-02-16');
      await page
        .getByRole('button', { name: '予定を保存', exact: true })
        .click();
      await expect(
        page.getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      await page.getByRole('link', { name: '戻る', exact: true }).click();
      await expect(
        page.getByRole('region', { name: '表示する月' }),
      ).toContainText('2027年2月');
      await expect(calendar).toHaveAttribute('aria-pressed', 'true');
      await expect(filter).toHaveValue('other');
    }
  });
}
