import { expect, test, type Page } from '@playwright/test';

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
  await page.setViewportSize({ width: 320, height: 740 });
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
  await row.getByRole('button', { name: /の備考を追加/ }).click();
  await row.getByRole('textbox', { name: '備考' }).fill('架空の理由\n二行目');
  await row.getByRole('button', { name: '備考を保存' }).click();
  await expect(row.getByText('保存済み')).toBeVisible();

  await row.getByRole('button', { name: '回答編集を閉じる' }).click();
  const attendanceInput = row.getByRole('combobox', { name: /の出欠$/ });
  await attendanceInput.selectOption('present');
  await expect(row.getByText('保存済み')).toBeVisible();
  const lunch = row.getByRole('button', { name: /の弁当を編集/ });
  await lunch.click();
  await expect(attendanceInput).toBeVisible();
  const add = row.getByRole('combobox', { name: '弁当の種類を追加' });
  await expect(add).toBeFocused();
  let patches = 0;
  page.on('request', (request) => {
    if (
      request.method() === 'PATCH' &&
      request.url().includes('/participants/')
    )
      patches++;
  });
  for (const number of ['1', '2', '3']) {
    await add.selectOption(number);
    await expect(
      row.getByRole('combobox', { name: `${number}番の個数` }),
    ).toHaveValue('0');
  }
  expect(patches).toBe(0);
  await row.getByRole('combobox', { name: '1番の個数' }).selectOption('1');
  await row.getByRole('combobox', { name: '3番の個数' }).selectOption('1');
  await expect(row.getByText('保存済み')).toBeVisible();
  expect(patches).toBe(2);
  await row.getByRole('button', { name: '回答編集を閉じる' }).click();
  await expect(lunch).toBeFocused();
  await expect(lunch).toHaveText(/1番 1個・3番 1個（計2個）/);

  await page.reload();
  await expect(lunch).toHaveText(/1番 1個・3番 1個（計2個）/);
  await expect(row.getByRole('button', { name: /の備考を編集/ })).toContainText(
    '架空の理由',
  );
  await lunch.click();
  await expect(row.getByRole('combobox', { name: '2番の個数' })).toHaveCount(0);
  await row.getByRole('combobox', { name: '1番の個数' }).selectOption('0');
  await expect(row.getByRole('combobox', { name: '1番の個数' })).toHaveValue(
    '0',
  );
  await expect(row.getByText('保存済み')).toBeVisible();
  await expect(lunch).toHaveText(/3番 1個/);
  await expect(lunch).not.toHaveText(/1番 1個/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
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
    await carpool.selectOption('required');
    await expect(row.getByText('保存済み')).toBeVisible();
    await expect(
      row.getByRole('region', { name: /^(出欠|乗合)の入力$/ }),
    ).toHaveCount(0);

    await row.getByRole('button', { name: /の弁当を編集/ }).click();
    await expect(
      row.getByRole('combobox', { name: '弁当の種類を追加' }),
    ).toBeVisible();
    await expect.poll(backgrounds).toEqual([first, second, first, second]);
    await row.getByRole('button', { name: '回答編集を閉じる' }).click();
    await expect(rows).toHaveCount(3);
    await expect.poll(backgrounds).toEqual([first, second, first]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
  });
}
