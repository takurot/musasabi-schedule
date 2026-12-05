import { expect, test } from '@playwright/test';

test('予定から未定の弁当を受け付け、注文を残したまま価格を決める', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill('e2e-admin');
  await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();

  await page.goto('/admin/events/new?date=2026-12-11&kind=practice');
  await expect(page.getByLabel('開催日')).toHaveValue('2026-12-11');
  await expect(
    page.getByRole('link', { name: '12月11日の予定に戻る' }),
  ).toHaveAttribute('href', '/schedule/2026-12-11?type=practice');
  await page.getByLabel('予定名').fill('架空の弁当受付');
  await page.getByRole('checkbox', { name: '弁当を有効にする' }).check();
  const lunches = page.getByRole('region', { name: 'この予定の弁当' });
  await expect(lunches.getByRole('button', { name: /^番号[1-5]/ })).toHaveCount(
    5,
  );
  await expect(
    lunches.getByRole('textbox', { name: /^メニュー名/ }),
  ).toHaveCount(0);
  const add = lunches.getByRole('button', { name: '選択肢を追加' });
  await add.click();
  await add.click();
  await expect(add).toBeDisabled();
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(
    page.getByRole('heading', { name: '架空の弁当受付' }),
  ).toBeVisible();

  const eventPath = new URL(page.url()).pathname;
  const menusPath = `/api${eventPath}/lunch-menus`;
  const initial = await page.request.get(menusPath);
  expect(initial.ok()).toBeTruthy();
  expect((await initial.json()).data.menus).toEqual(
    Array.from({ length: 7 }, (_, index) =>
      expect.objectContaining({
        menuNumber: index + 1,
        name: null,
        priceYen: null,
        enabled: true,
        orderedQuantity: 0,
      }),
    ),
  );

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

  const edit = `/admin/events/${eventPath.split('/').at(-1)}#lunch`;
  await page.goto(edit);
  await lunches.getByRole('button', { name: /番号7.*注文3個/ }).click();
  await lunches
    .getByRole('textbox', { name: 'メニュー名（任意）' })
    .fill('架空の弁当');
  await lunches.getByRole('textbox', { name: '価格（円・任意）' }).fill('650');
  const save = page.getByRole('button', { name: '予定を保存' });
  await save.click();
  const confirmation = page.getByRole('alertdialog', {
    name: '価格を変更しますか？',
  });
  await expect(confirmation.getByText(/番号7/)).toBeVisible();
  await confirmation.getByRole('button', { name: '取り消す' }).click();

  const unchanged = await page.request.get(menusPath);
  expect((await unchanged.json()).data.menus[6]).toMatchObject({
    priceYen: null,
    orderedQuantity: 3,
  });
  await save.click();
  await confirmation.getByRole('button', { name: '確定する' }).click();
  await expect(
    page.getByRole('heading', { name: '架空の弁当受付' }),
  ).toBeVisible();

  await page.goto(edit);
  await lunches.getByRole('button', { name: /番号7.*注文3個/ }).click();
  await expect(
    lunches.getByRole('textbox', { name: '価格（円・任意）' }),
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
});
