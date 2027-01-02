import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertRenderedContrast } from './contrast';
import type { AnswerPatch } from '../../src/shared/schemas';
import { defaultLunchMenuNumbers } from '../../src/shared/lunch-menu';

async function openFixture(
  page: Page,
  title: string,
  memberIds: string[],
  { carpoolEnabled, lunchEnabled } = {
    carpoolEnabled: true,
    lunchEnabled: true,
  },
) {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
  const result = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title,
      eventDate: '2026-12-11',
      eventType: 'practice',
      targetType: 'members',
      targetFilter: memberIds,
      lunchEnabled,
      ...(lunchEnabled && {
        eventLunchMenus: defaultLunchMenuNumbers.map((menuNumber) => ({
          menuNumber,
          enabled: true,
          name: null,
          priceYen: null,
          description: null,
        })),
      }),
      carpoolEnabled,
    },
  });
  expect(result.status()).toBe(200);
  const {
    data: { id },
  } = (await result.json()) as { data: { id: string } };
  await page.goto(`/events/${id}`);
}

async function expectChoiceFits(choice: Locator) {
  await expect(choice).toHaveCSS('appearance', 'none');
  const space = await choice.evaluate((element) => {
    const style = getComputedStyle(element);
    const size = (value: string) => parseFloat(value) || 0;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const label = element.querySelector('option:checked')?.textContent ?? '';
    const textWidth = context.measureText(label).width;
    const arrow = getComputedStyle(element.parentElement!, '::after');
    const bounds = element.getBoundingClientRect();
    return {
      spare:
        bounds.width -
        size(style.paddingLeft) -
        size(style.paddingRight) -
        size(style.borderLeftWidth) -
        size(style.borderRightWidth) -
        textWidth,
      arrowDoesNotOverlap:
        size(style.paddingRight) >= size(arrow.right) + size(arrow.width),
      arrowPointerEvents: arrow.pointerEvents,
    };
  });
  expect(space.spare).toBeGreaterThanOrEqual(0);
  expect(space.arrowDoesNotOverlap).toBe(true);
  expect(space.arrowPointerEvents).toBe('none');
}

test('edits distinct answer fields and keeps numbered lunch orders through reload', async ({
  page,
  context,
}, info) => {
  const width = info.project.name === 'mobile' ? 320 : 1280;
  const dark = info.project.name === 'desktop';
  await page.setViewportSize({ width, height: 740 });
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
  const green = dark ? 'rgb(21, 53, 30)' : 'rgb(230, 245, 233)';
  const gray = dark ? 'rgb(37, 37, 37)' : 'rgb(238, 240, 244)';
  const blue = dark ? 'rgb(36, 78, 144)' : 'rgb(30, 86, 160)';
  const red = dark ? 'rgb(155, 39, 51)' : 'rgb(161, 32, 43)';
  const lightBlue = dark ? 'rgb(32, 65, 82)' : 'rgb(219, 242, 250)';
  await openFixture(page, `架空の番号別弁当と備考 ${info.project.name}`, [
    'demo-member-01',
  ]);
  const row = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: /^架空 選手01/ }),
  });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /のお弁当を編集/ })).toHaveCount(
    0,
  );
  const remarks = row.getByRole('textbox', { name: /の備考$/ });
  const attendanceInput = row.getByRole('combobox', { name: /の出欠$/ });
  const carpool = row.getByRole('combobox', { name: /の乗合$/ });
  await expect(remarks).toHaveAttribute('maxlength', '500');
  await expect(row.getByRole('button', { name: '備考を保存' })).toHaveCount(0);
  const inactiveLunch = row.locator('p').filter({ hasText: /^-$/ });
  const expectInactiveFields = async () => {
    await expect(carpool).toBeDisabled();
    await expect(carpool).toHaveCSS('background-color', gray);
    expect(
      await carpool.evaluate(
        (element) =>
          getComputedStyle(element.parentElement!, '::after').content,
      ),
    ).toBe('none');
    await expect(inactiveLunch).toHaveCSS('background-color', gray);
  };
  await expectInactiveFields();
  const expectInputSurface = async (control: Locator) => {
    await expect(control).toBeEnabled();
    const background = await remarks.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(background).not.toBe(gray);
    await expect(control).toHaveCSS('background-color', background);
  };
  await expect(attendanceInput).toHaveValue('unanswered');
  expect(await attendanceInput.locator('option').allTextContents()).toEqual([
    '',
    '出席',
    '遅刻',
    '早退',
    '欠席',
  ]);
  await expect(attendanceInput).not.toHaveCSS('background-color', blue);
  await remarks.fill('架空の理由\n二行目');
  await attendanceInput.focus();
  await expect(remarks).toHaveValue('架空の理由\n二行目');
  await expect(row.getByText('保存済み')).toBeVisible();

  await attendanceInput.selectOption('present');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(attendanceInput).toHaveCSS('background-color', blue);
  await assertRenderedContrast(attendanceInput, 'blue attendance');
  await expect(carpool).toHaveValue('not_required');
  expect(
    await carpool.locator('option:not(:disabled)').allTextContents(),
  ).toEqual(['行き', '帰り', '往復', '-']);
  await expect(carpool.locator('option')).toHaveCount(4);
  const lunch = row.getByRole('button', { name: /のお弁当を編集/ });
  const meal = page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
  await expectInputSurface(carpool);
  await expectInputSurface(lunch);
  await context.setOffline(true);
  try {
    await expect(carpool).toBeDisabled();
    await expect(carpool).toHaveCSS('background-color', gray);
    await expect(lunch).toBeDisabled();
    await expect(lunch).toHaveCSS('background-color', gray);
    await lunch.press('Enter');
    await expect(meal).toHaveCount(0);
  } finally {
    await context.setOffline(false);
  }
  await expectInputSurface(carpool);
  await expectInputSurface(lunch);
  await expect(carpool).toHaveValue('not_required');
  await expect(lunch).toHaveText('-');
  await carpool.selectOption('round_trip');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(carpool).toHaveCSS('background-color', green);
  const close = meal.getByRole('button', { name: '閉じる', exact: true });
  const quantity = (number: number) =>
    meal.getByRole('combobox', { name: `${number}番の個数`, exact: true });
  const filter = page.getByRole('combobox', { name: '出欠で絞り込み' });
  await filter.selectOption('present');
  await remarks.fill('架空の未保存の備考');
  await attendanceInput.focus();
  await expect(row.getByText('保存済み')).toBeVisible();
  await expectInputSurface(lunch);
  await expect(lunch).toHaveCSS('border-top-style', 'solid');
  await expect(lunch).toHaveCSS('border-top-width', '1px');
  await assertRenderedContrast(lunch, 'editable lunch without orders');
  await assertRenderedContrast(
    lunch,
    'editable lunch button boundary',
    'border-top-color',
  );
  const controlBounds = async () =>
    Promise.all(
      [attendanceInput, carpool, lunch, remarks].map((control) =>
        control.evaluate((element) => {
          const { top, height } = element.getBoundingClientRect();
          return { top, height };
        }),
      ),
    );
  const expectAlignedControls = async () => {
    const [attendance, ride, meal, note] = await controlBounds();
    expect(attendance.height).toBeGreaterThanOrEqual(44);
    expect(ride).toEqual(attendance);
    expect(meal).toEqual(attendance);
    expect(note).toEqual(attendance);
    const choices = [attendanceInput, carpool];
    for (const choice of choices) {
      await expectChoiceFits(choice);
    }
    const boxes = await Promise.all(
      [attendanceInput, carpool, lunch, remarks].map((control) =>
        control.boundingBox(),
      ),
    );
    for (let i = 1; i < boxes.length; i++) {
      const previous = boxes[i - 1]!;
      expect(
        boxes[i]!.x - (previous.x + previous.width),
      ).toBeGreaterThanOrEqual(3.9);
    }
  };
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    await expectAlignedControls();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  }
  await page.setViewportSize({ width, height: 740 });

  const endpoint = `**/api${new URL(page.url()).pathname}/participants/demo-member-01`;
  const patches: AnswerPatch[] = [];
  let releaseFirst!: () => void;
  const firstResponse = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  await page.route(endpoint, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const patch = route.request().postDataJSON() as AnswerPatch;
    patches.push(patch);
    const first = patches.length === 1;
    const response = await route.fetch();
    if (first) await firstResponse;
    await route.fulfill({ response });
  });
  try {
    await lunch.press('Enter');
    await expect(meal.getByText('架空 選手01', { exact: true })).toBeVisible();
    await expect(meal.getByRole('combobox')).toHaveCount(5);
    for (const number of [1, 2, 3, 4, 5])
      await expect(quantity(number)).toHaveValue('0');
    await quantity(1).selectOption('0');
    await page.keyboard.press('Escape');
    await expect(meal).toHaveCount(0);
    await expect(lunch).toBeFocused();
    expect(patches).toEqual([]);
    await expect(filter).toHaveValue('present');
    await expect(remarks).toHaveValue('架空の未保存の備考');

    await lunch.click();
    await quantity(1).selectOption('1');
    await expect(meal.getByText('保存中…', { exact: true })).toBeVisible();
    await expect.poll(() => patches.length).toBe(1);
    await expect(
      quantity(3).locator('option[value="10"]:not([disabled])'),
    ).toHaveCount(0);
    await quantity(3).selectOption('1');
    await expect(quantity(1)).toHaveValue('1');
    await expect(quantity(3)).toHaveValue('1');
    expect(patches).toHaveLength(1);
  } finally {
    releaseFirst();
  }
  await expect(meal.getByText('保存済み', { exact: true })).toBeVisible();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches).toEqual([
    {
      version: patches[0].version,
      lunchOrders: [{ menuNumber: 1, quantity: 1 }],
    },
    {
      version: patches[0].version + 1,
      lunchOrders: [
        { menuNumber: 1, quantity: 1 },
        { menuNumber: 3, quantity: 1 },
      ],
    },
  ]);
  await page.unroute(endpoint);
  await close.click();
  await expect(lunch).toBeFocused();
  await expect(lunch).toHaveText('あり');
  await expect(filter).toHaveValue('present');
  await expect(remarks).toHaveValue('架空の未保存の備考');
  await expect(attendanceInput).toHaveValue('present');
  await expect(carpool).toHaveValue('round_trip');

  await page.reload();
  await expect(lunch).toHaveText('あり');
  await expect(lunch).toHaveCSS('background-color', lightBlue);
  await expectAlignedControls();
  await assertRenderedContrast(lunch, 'ordered lunch');
  await expect(remarks).toHaveValue('架空の未保存の備考');
  for (const value of ['late', 'early', 'present']) {
    await attendanceInput.selectOption(value);
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(attendanceInput).toHaveValue(value);
    await expect(carpool).toHaveValue('round_trip');
    await expect(lunch).toHaveText('あり');
    await expect(carpool).toBeEnabled();
    await expect(lunch).toBeEnabled();
  }
  await lunch.click();
  await expect(quantity(1)).toHaveValue('1');
  await expect(quantity(2)).toHaveValue('0');
  await expect(quantity(3)).toHaveValue('1');

  await page.route(
    endpoint,
    async (route) => {
      const committed = await route.fetch();
      expect(committed.status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await quantity(1).selectOption('0');
  await expect(meal.getByText(/保存結果を確認できません/)).toBeVisible();
  await expect(quantity(3)).toBeDisabled();
  await expect(carpool).toBeDisabled();
  await expect(carpool).toHaveValue('round_trip');
  await expect(carpool).toHaveCSS('background-color', gray);
  await expect(lunch).toBeDisabled();
  await expect(lunch).toHaveText('あり');
  await expect(lunch).toHaveCSS('background-color', gray);
  await meal.getByRole('button', { name: '最新値を再取得' }).click();
  await meal.getByRole('button', { name: '確認を閉じる' }).click();
  await expect(quantity(1)).toHaveValue('0');
  await expect(quantity(3)).toHaveValue('1');
  await quantity(3).selectOption('0');
  await expect(meal.getByText('保存済み', { exact: true })).toBeVisible();
  await close.click();
  await expect(lunch).toHaveText('-');
  await expectInputSurface(lunch);
  await attendanceInput.selectOption('absent');
  const confirmation = page.getByRole('dialog', { name: '回答の変更を確認' });
  await confirmation.getByRole('button', { name: '取消' }).click();
  await expect(attendanceInput).toHaveValue('present');
  await expect(attendanceInput).toHaveCSS('background-color', blue);
  await attendanceInput.selectOption('absent');
  await confirmation.getByRole('button', { name: '変更する' }).click();
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(attendanceInput).toHaveCSS('background-color', red);
  await assertRenderedContrast(attendanceInput, 'red attendance');
  await expectInactiveFields();
  await expect(lunch).toHaveCount(0);
  await remarks.fill('');
  await attendanceInput.focus();
  await expect(row.getByText('保存済み')).toBeVisible();
  await page.reload();
  await expect(remarks).toHaveValue('');
  await expect(attendanceInput).toHaveValue('absent');
  await attendanceInput.selectOption('unanswered');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(
    page.locator('#summary').getByText('未回答 1人', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(attendanceInput).toHaveValue('unanswered');
  await expect(attendanceInput.locator('option:checked')).toHaveText('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});

for (const [label, carpoolEnabled, lunchEnabled] of [
  ['乗合のみ', true, false],
  ['お弁当のみ', false, true],
  ['出欠と備考のみ', false, false],
] as const) {
  test(`fits optional answer columns at 320px: ${label}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 744 });
    await openFixture(
      page,
      `架空の予定 ${label} ${info.project.name}`,
      ['demo-member-01'],
      { carpoolEnabled, lunchEnabled },
    );
    const answers = page.getByRole('region', { name: '回答一覧' });
    const row = answers.locator('[data-answer-row]');
    await expect(row).toHaveCount(1);
    await expect(answers.getByText('乗合', { exact: true })).toHaveCount(
      Number(carpoolEnabled),
    );
    await expect(answers.getByText('お弁当', { exact: true })).toHaveCount(
      Number(lunchEnabled),
    );
    const cell = row.getByRole('combobox', { name: /の出欠$/ });
    const header = answers.getByText('出欠', { exact: true });
    await expect(cell).toBeVisible();
    expect((await cell.boundingBox())!.x).toBe((await header.boundingBox())!.x);
    if (carpoolEnabled) {
      await page.route(
        `**/api${new URL(page.url()).pathname}/participants`,
        async (route) => {
          const response = await route.fetch();
          const json = (await response.json()) as {
            data: { participants: Record<string, unknown>[] };
          };
          Object.assign(json.data.participants[0], {
            attendance: 'present',
            attendanceDetail: null,
            carpool: 'required',
            carpoolDetail: null,
          });
          await route.fulfill({ response, json });
        },
      );
      await page.reload();
      const legacy = row.getByRole('combobox', { name: /の乗合$/ });
      await expect(legacy.locator('option:checked')).toHaveText('未指定');
      await expectChoiceFits(legacy);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(320);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`selects answers inline and retains alternating rows in ${colorScheme} mode`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const width = info.project.name === 'mobile' ? 320 : 1280;
    await page.setViewportSize({ width, height: 844 });
    await openFixture(
      page,
      `架空の行内入力と交互背景 ${info.project.name} ${colorScheme}`,
      ['demo-member-01', 'demo-member-02', 'demo-member-03', 'demo-member-04'],
    );
    const rows = page.locator('[data-answer-row]');
    const backgrounds = () =>
      rows.evaluateAll((elements) =>
        elements.map((element) => getComputedStyle(element).backgroundColor),
      );
    await expect(rows).toHaveCount(4);
    const [first, second, third] = await backgrounds();
    expect(first).toBe(third);
    expect(first).not.toBe(second);

    await page.getByText('絞り込み・並び替え', { exact: true }).click();
    const sort = page.getByRole('combobox', { name: '並び順', exact: true });
    await sort.selectOption('name');
    await expect.poll(backgrounds).toEqual([first, second, first, second]);
    await sort.selectOption('attendance');
    await page.getByLabel('出欠で絞り込み').selectOption('unanswered');
    const firstMember = (await rows.first().getAttribute('data-answer-row'))!;
    const row = page.locator(`[data-answer-row="${firstMember}"]`);
    const attendance = row.getByRole('combobox', { name: /の出欠$/ });
    const carpool = row.getByRole('combobox', { name: /の乗合$/ });
    await expect(carpool).toBeDisabled();
    expect(await attendance.evaluate((element) => element.tagName)).toBe(
      'SELECT',
    );
    await attendance.focus();
    await attendance.selectOption('present');
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(rows).toHaveCount(4);
    await expect(rows.first()).toHaveAttribute('data-answer-row', firstMember);
    await expect(attendance).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(carpool).toBeFocused();
    await carpool.selectOption('outbound');
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(
      row.getByRole('region', { name: /^(出欠|乗合)の入力$/ }),
    ).toHaveCount(0);

    await row.getByRole('button', { name: /のお弁当を編集/ }).click();
    const meal = page.getByRole('dialog', {
      name: 'お弁当の注文',
      exact: true,
    });
    await expect(
      meal.getByRole('combobox', { name: '1番の個数' }),
    ).toBeVisible();
    await expect.poll(backgrounds).toEqual([first, second, first, second]);
    await meal.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(rows).toHaveCount(3);
    await expect.poll(backgrounds).toEqual([first, second, first]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
}

test('reads the full answer list after resetting filters and separates remarks and payments', async ({
  page,
}, info) => {
  const width = info.project.name === 'mobile' ? 320 : 1280;
  await page.setViewportSize({ width, height: 744 });
  await openFixture(page, '架空の回答一覧 ' + info.project.name, [
    'demo-member-01',
    'demo-member-02',
    'demo-member-03',
    'demo-member-04',
  ]);

  const rows = page.locator('[data-answer-row]');
  await expect(rows).toHaveCount(4);
  const absent = rows.nth(0);
  const late = rows.nth(1);
  const attending = rows.nth(2);
  const remarks = '架空の備考\n' + '長い連絡'.repeat(20);
  const attendance = (row: typeof absent) =>
    row.getByRole('combobox', { name: /の出欠$/ });
  await absent.getByRole('textbox', { name: /の備考$/ }).fill(remarks);
  await attendance(absent).focus();
  await expect(absent.getByText('保存済み')).toBeVisible();
  await attendance(absent).selectOption('absent');
  await expect(absent.getByText('保存済み')).toBeVisible();
  await attendance(late).selectOption('late');
  await expect(late.getByText('保存済み')).toBeVisible();
  await attendance(attending).selectOption('present');
  await expect(attending.getByText('保存済み')).toBeVisible();
  await attending.getByRole('button', { name: /のお弁当を編集/ }).click();
  const order = page.getByRole('dialog', { name: 'お弁当の注文' });
  await order.getByLabel('1番の個数').selectOption('1');
  await expect(order.getByText('保存済み')).toBeVisible();
  await order.getByLabel('2番の個数').selectOption('2');
  await expect(order.getByText('保存済み')).toBeVisible();
  await order.getByRole('button', { name: '閉じる' }).click();

  await expect(page.getByRole('button', { name: '出欠リスト' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '出力', exact: true }),
  ).toHaveCount(0);
  const filter = page.getByLabel('出欠で絞り込み');
  await filter.focus();
  await filter.selectOption('unanswered');
  await expect(rows).toHaveCount(1);
  await page.getByRole('button', { name: '絞り込みをリセット' }).click();
  await expect(rows).toHaveCount(4);
  await expect(absent.getByRole('textbox', { name: /の備考$/ })).toHaveValue(
    remarks,
  );

  const summary = page.getByRole('region', { name: '日付別集計' });
  await expect(summary.getByText('未回答 1人')).toBeVisible();
  const absence = summary.getByRole('listitem').filter({
    has: page.getByText('欠席', { exact: true }),
  });
  const note = absence.getByText(/架空の備考/);
  await expect(note).toHaveCSS('white-space', 'pre-wrap');
  const badge = (await absence
    .getByText('欠席', { exact: true })
    .boundingBox())!;
  expect((await note.boundingBox())!.y).toBeGreaterThan(badge.y + badge.height);
  await expect(
    summary
      .getByRole('listitem')
      .filter({
        has: page.getByText('遅刻', { exact: true }),
      })
      .getByText(/架空の備考/),
  ).toHaveCount(0);
  await summary.getByText('選手別の注文内訳').click();
  const details = summary
    .getByRole('listitem')
    .filter({ hasText: '#1 × 1、#2 × 2' });
  const total = details.getByText('合計 未確定', { exact: true });
  const items = details.getByText('#1 × 1、#2 × 2', { exact: true });
  const payment = (await total.boundingBox())!;
  expect((await items.boundingBox())!.y).toBeGreaterThan(
    payment.y + payment.height,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});
