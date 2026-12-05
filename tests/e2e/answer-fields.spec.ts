import { expect, test, type Page } from '@playwright/test';
import { assertRenderedContrast } from './contrast';
import type { AnswerPatch } from '../../src/shared/schemas';
import { defaultLunchMenuNumbers } from '../../src/shared/lunch-menu';

async function openFixture(page: Page, title: string, memberIds: string[]) {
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
      lunchEnabled: true,
      eventLunchMenus: defaultLunchMenuNumbers.map((menuNumber) => ({
        menuNumber,
        enabled: true,
        name: null,
        priceYen: null,
        description: null,
      })),
      carpoolEnabled: true,
    },
  });
  expect(result.status()).toBe(200);
  const {
    data: { id },
  } = (await result.json()) as { data: { id: string } };
  await page.goto(`/events/${id}`);
}

test('edits distinct answer fields and keeps numbered lunch orders through reload', async ({
  page,
}, info) => {
  const width = info.project.name === 'mobile' ? 320 : 1280;
  const dark = info.project.name === 'desktop';
  await page.setViewportSize({ width, height: 740 });
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
  const green = dark ? 'rgb(21, 53, 30)' : 'rgb(230, 245, 233)';
  const gray = dark ? 'rgb(37, 37, 37)' : 'rgb(238, 240, 244)';
  const red = dark ? 'rgb(58, 28, 28)' : 'rgb(253, 236, 234)';
  await openFixture(page, `架空の番号別弁当と備考 ${info.project.name}`, [
    'demo-member-01',
  ]);
  const row = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: /^架空 選手01/ }),
  });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /の弁当を編集/ })).toHaveCount(
    0,
  );
  await expect(row.getByText('出席時のみ').first()).toBeVisible();
  const remarks = row.getByRole('textbox', { name: /の備考$/ });
  const saveRemarks = row.getByRole('button', { name: '備考を保存' });
  const attendanceInput = row.getByRole('combobox', { name: /の出欠$/ });
  const carpool = row.getByRole('combobox', { name: /の乗合$/ });
  await expect(remarks).toHaveAttribute('maxlength', '500');
  await expect(saveRemarks).toBeDisabled();
  await expect(carpool).toBeDisabled();
  await expect(attendanceInput).toHaveValue('unanswered');
  expect(await attendanceInput.locator('option').allTextContents()).toEqual([
    '',
    '出席',
    '遅刻',
    '早退',
    '欠席',
  ]);
  await expect(attendanceInput).not.toHaveCSS('background-color', green);
  await remarks.fill('架空の理由\n二行目');
  await attendanceInput.focus();
  await expect(remarks).toHaveValue('架空の理由\n二行目');
  await expect(saveRemarks).toBeEnabled();
  await saveRemarks.click();
  await expect(row.getByText('保存済み')).toBeVisible();

  await attendanceInput.selectOption('present');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(attendanceInput).toHaveCSS('background-color', green);
  await assertRenderedContrast(attendanceInput, 'green attendance');
  await expect(carpool).toHaveValue('not_required');
  expect(
    await carpool.locator('option:not(:disabled)').allTextContents(),
  ).toEqual(['行きのみ', '帰りのみ', '往復', '不要']);
  await expect(carpool.locator('option')).toHaveCount(4);
  await expect(carpool).toHaveCSS('background-color', gray);
  await carpool.selectOption('round_trip');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(carpool).toHaveCSS('background-color', green);
  const lunch = row.getByRole('button', { name: /の弁当を編集/ });
  const meal = page.getByRole('dialog', { name: '弁当の注文', exact: true });
  const close = meal.getByRole('button', { name: '閉じる', exact: true });
  const quantity = (number: number) =>
    meal.getByRole('combobox', { name: `${number}番の個数`, exact: true });
  const filter = page.getByRole('combobox', { name: '出欠で絞り込み' });
  await filter.selectOption('present');
  await remarks.fill('架空の未保存の備考');
  await expect(lunch).toHaveCSS('background-color', gray);
  const controlBounds = async () =>
    Promise.all(
      [attendanceInput, carpool, lunch].map((control) =>
        control.evaluate((element) => {
          const { top, height } = element.getBoundingClientRect();
          return { top, height };
        }),
      ),
    );
  const expectAlignedControls = async () => {
    const [attendance, ride, meal] = await controlBounds();
    expect(attendance.height).toBeGreaterThanOrEqual(44);
    expect(ride).toEqual(attendance);
    if (info.project.name === 'desktop') expect(meal).toEqual(attendance);
    else {
      expect(meal.top).toBeGreaterThan(attendance.top);
      expect(meal.height).toBeGreaterThanOrEqual(44);
    }
  };
  await expectAlignedControls();
  if (info.project.name === 'mobile') {
    const [attendance, , meal] = await controlBounds();
    expect(meal.height).toBe(attendance.height);
  }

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
    await lunch.click();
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
  await expect(lunch).toHaveText(/1番 1個・3番 1個（計2個）/);
  await expect(filter).toHaveValue('present');
  await expect(remarks).toHaveValue('架空の未保存の備考');
  await expect(attendanceInput).toHaveValue('present');
  await expect(carpool).toHaveValue('round_trip');

  await page.reload();
  await expect(lunch).toHaveText(/1番 1個・3番 1個（計2個）/);
  await expect(lunch).toHaveCSS('background-color', green);
  await expectAlignedControls();
  const { button, parts } = await lunch.evaluate((element) => ({
    button: element.getBoundingClientRect().toJSON(),
    parts: Array.from(
      element.querySelectorAll('span.whitespace-nowrap'),
      (part) => part.getBoundingClientRect().toJSON(),
    ),
  }));
  expect(parts).toHaveLength(3);
  for (const part of parts) {
    expect(part.left).toBeGreaterThanOrEqual(button.left);
    expect(part.right).toBeLessThanOrEqual(button.right);
    expect(part.top).toBeGreaterThanOrEqual(button.top);
    expect(part.bottom).toBeLessThanOrEqual(button.bottom);
  }
  await assertRenderedContrast(
    lunch.getByText('1番 1個', { exact: true }),
    'ordered lunch',
  );
  await expect(remarks).toHaveValue('架空の理由\n二行目');
  for (const value of ['late', 'early', 'present']) {
    await attendanceInput.selectOption(value);
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(attendanceInput).toHaveValue(value);
    await expect(carpool).toHaveValue('round_trip');
    await expect(lunch).toHaveText(/1番 1個・3番 1個（計2個）/);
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
  await meal.getByRole('button', { name: '最新値を再取得' }).click();
  await meal.getByRole('button', { name: '確認を閉じる' }).click();
  await expect(quantity(1)).toHaveValue('0');
  await expect(quantity(3)).toHaveValue('1');
  await quantity(3).selectOption('0');
  await expect(meal.getByText('保存済み', { exact: true })).toBeVisible();
  await close.click();
  await expect(lunch).toContainText('不要');
  await expect(lunch).toHaveCSS('background-color', gray);
  await attendanceInput.selectOption('absent');
  const confirmation = page.getByRole('dialog', { name: '回答の変更を確認' });
  await confirmation.getByRole('button', { name: '取消' }).click();
  await expect(attendanceInput).toHaveValue('present');
  await expect(attendanceInput).toHaveCSS('background-color', green);
  await attendanceInput.selectOption('absent');
  await confirmation.getByRole('button', { name: '変更する' }).click();
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(attendanceInput).toHaveCSS('background-color', red);
  await assertRenderedContrast(attendanceInput, 'red attendance');
  await expect(carpool).toBeDisabled();
  await expect(lunch).toHaveCount(0);
  await remarks.fill('');
  await saveRemarks.click();
  await expect(row.getByText('保存済み')).toBeVisible();
  await page.reload();
  await expect(remarks).toHaveValue('');
  await expect(attendanceInput).toHaveValue('absent');
  await attendanceInput.selectOption('unanswered');
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(
    page.locator('#summary').getByText('ⓘ 未回答が 1 人います'),
  ).toBeVisible();
  await page.reload();
  await expect(attendanceInput).toHaveValue('unanswered');
  await expect(attendanceInput.locator('option:checked')).toHaveText('');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});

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

    await row.getByRole('button', { name: /の弁当を編集/ }).click();
    const meal = page.getByRole('dialog', { name: '弁当の注文', exact: true });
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

test('reads all attendance in a scrollable dialog without changing answers or filters', async ({
  page,
}, info) => {
  const width = info.project.name === 'mobile' ? 320 : 1280;
  await page.setViewportSize({ width, height: 744 });
  const dark = info.project.name === 'desktop';
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
  const green = dark ? 'rgb(21, 53, 30)' : 'rgb(230, 245, 233)';
  const red = dark ? 'rgb(58, 28, 28)' : 'rgb(253, 236, 234)';
  const memberIds = Array.from(
    { length: 30 },
    (_, index) => 'demo-member-' + String(index + 1).padStart(2, '0'),
  );
  await openFixture(page, '架空の出欠リスト ' + info.project.name, memberIds);
  const rows = page.locator('[data-answer-row]');
  await expect(rows).toHaveCount(30);
  const serverOrder = await rows.getByRole('heading').allTextContents();
  const confirmed = rows.first().getByRole('combobox', { name: /の出欠$/ });
  await confirmed.selectOption('present');
  await expect(rows.first().getByText('保存済み')).toBeVisible();
  await rows
    .first()
    .getByRole('combobox', { name: /の乗合$/ })
    .selectOption('return');
  await expect(rows.first().getByText('保存済み')).toBeVisible();
  const savedRemarks = '架空の共有備考\n' + '長い連絡'.repeat(30);
  await rows
    .first()
    .getByRole('textbox', { name: /の備考$/ })
    .fill(savedRemarks);
  await rows.first().getByRole('button', { name: '備考を保存' }).click();
  await expect(rows.first().getByText('保存済み')).toBeVisible();
  const withoutRide = rows.nth(1);
  const changingAttendance = withoutRide.getByRole('combobox', {
    name: /の出欠$/,
  });
  await changingAttendance.selectOption('late');
  await expect(withoutRide.getByText('保存済み')).toBeVisible();
  await expect(
    withoutRide.getByRole('combobox', { name: /の乗合$/ }),
  ).toHaveValue('not_required');
  for (const [index, value] of ['absent', 'late', 'early'].entries()) {
    const row = rows.nth(index + 1);
    await row.getByRole('combobox', { name: /の出欠$/ }).selectOption(value);
    await expect(row.getByText('保存済み')).toBeVisible();
  }
  await expect(
    page.getByRole('dialog', { name: '回答の変更を確認' }),
  ).toHaveCount(0);
  const filter = page.getByRole('combobox', { name: '出欠で絞り込み' });
  await filter.focus();
  await filter.selectOption('unanswered');
  await expect(rows).toHaveCount(26);
  await page.getByText('絞り込み・並び替え', { exact: true }).click();
  const sort = page.getByRole('combobox', { name: '並び順' });
  await sort.selectOption('name');
  const editingMember = await rows.first().getAttribute('data-answer-row');
  const edit = page.locator(`[data-answer-row="${editingMember}"]`);
  const draft = edit.getByRole('textbox', { name: /の備考$/ });
  await expect(draft).toHaveCount(1);
  await draft.fill('架空の未保存の備考');
  const requests: string[] = [];
  const eventPath = new URL(page.url()).pathname;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api' + eventPath))
      requests.push(request.method() + ' ' + request.url());
  });

  const trigger = page.getByRole('button', { name: '出欠リスト', exact: true });
  const dialog = page.getByRole('dialog', { name: '出欠リスト', exact: true });
  await expect(trigger).toHaveAttribute('data-variant', 'primary');
  const [redChannel, greenChannel, blueChannel] = await trigger.evaluate(
    (button) => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d')!;
      context.fillStyle = getComputedStyle(button).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    },
  );
  expect(blueChannel).toBeGreaterThan(2 * Math.max(redChannel, greenChannel));
  await assertRenderedContrast(trigger, 'attendance list trigger');
  await trigger.click();
  await expect(dialog.getByText('対象者全員', { exact: true })).toBeVisible();
  const list = dialog.getByRole('region', { name: '対象者全員の出欠' });
  await expect(list.getByRole('columnheader')).toHaveText([
    '選手名',
    '出欠',
    '乗合',
    '備考',
  ]);
  const entries = list.getByRole('row').filter({ has: page.getByRole('cell') });
  await expect(entries).toHaveCount(30);
  expect(await entries.getByRole('cell').allTextContents()).toEqual(
    serverOrder.flatMap((name, index) => [
      name.replace(/（\d年）$/, ''),
      ['出席', '欠席', '遅刻', '早退'][index] ?? '',
      index === 0 ? '帰りのみ' : index === 2 || index === 3 ? '不要' : '—',
      index === 0 ? savedRemarks : '',
    ]),
  );
  await expect(entries.first()).toHaveCSS('background-color', green);
  await expect(entries.nth(1)).toHaveCSS('background-color', red);
  const background = (index: number) =>
    entries
      .nth(index)
      .evaluate((element) => getComputedStyle(element).backgroundColor);
  const partialColor = await background(2);
  expect(partialColor).toBe(await background(3));
  expect([green, red, await background(4)]).not.toContain(partialColor);
  await expect(entries.first().getByText(savedRemarks)).toHaveCSS(
    'white-space',
    'pre-wrap',
  );
  for (const index of [0, 1, 2, 3])
    await assertRenderedContrast(
      entries.nth(index).getByRole('cell').nth(1),
      'attendance list status',
    );
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  const close = dialog.getByRole('button', { name: '閉じる', exact: true });
  const footerScrollOffsets = () =>
    close.evaluate((element) => {
      const offsets: number[] = [];
      for (
        let ancestor = element.parentElement;
        ancestor;
        ancestor = ancestor.parentElement
      ) {
        offsets.push(ancestor.scrollTop);
        if (ancestor.tagName === 'DIALOG') break;
      }
      return offsets;
    });
  const beforeScroll = await footerScrollOffsets();
  await expect(entries.first()).toBeInViewport();
  await list.focus();
  await expect(list).toBeFocused();
  await page.keyboard.press('End');
  await expect
    .poll(() => list.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(0);
  await expect(entries.first()).not.toBeInViewport();
  await expect(close).toBeInViewport();
  expect(await footerScrollOffsets()).toEqual(beforeScroll);
  await close.click();
  await expect(trigger).toBeFocused();
  await expect(draft).toHaveValue('架空の未保存の備考');
  await expect(filter).toHaveValue('unanswered');
  await expect(sort).toHaveValue('name');

  await trigger.press('Enter');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    width,
  );
});
