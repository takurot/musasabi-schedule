import { createEvent } from './create-event';
import { lunchMenuList } from '../../src/shared/lunch-menu';
import { fixtureSuffix } from './fixture-name';
import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import { login } from './login';
import { openLunchAnswer } from './lunch-answer';
import { devices, expect, test } from '@playwright/test';

test('TC-026 ignores legacy child filters and the old operator setting', async ({
  page,
}) => {
  const requested: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url());
    if (path.pathname.startsWith('/api/'))
      requested.push(path.pathname + path.search);
  });
  await login(page, 'general');
  await page.evaluate(() => {
    localStorage.setItem(
      'musasabi-device:team-musasabi-demo',
      JSON.stringify({
        childIds: ['demo-member-10'],
        pin: true,
        only: true,
        operator: '旧操作者',
      }),
    );
  });
  await page.goto('/events/demo-event-01');
  const answers = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: '回答一覧', exact: true }),
    })
    .last();
  await expect(answers.getByRole('listitem')).toHaveCount(30);
  await expect(page.getByText('自分の子供', { exact: false })).toHaveCount(0);
  await expect(page.getByText('操作者名の設定', { exact: true })).toHaveCount(
    0,
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '月間予定' })).toBeVisible();
  expect(
    requested.filter((url) => /children=|member-choices/.test(url)),
  ).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`BASIC-CORE ${colorScheme}: register, answer and read the management totals`, async ({
    browser,
    baseURL,
    page,
  }, info) => {
    const suffix = `${fixtureSuffix(info)}-${colorScheme}`;
    const firstName = `基本操作-${suffix}`;
    const player = `架空 ${firstName}`;
    const title = `架空の基本予定 ${suffix}`;
    const day = 24 * 60 * 60 * 1000;
    const now = e2eNow;
    await page.emulateMedia({ colorScheme });
    await login(page);
    await page.goto('/admin/members');
    const register = page.getByRole('button', {
      name: '選手を登録',
      exact: true,
    });
    await register.click();
    const memberForm = page.getByRole('dialog', {
      name: '選手登録',
      exact: true,
    });
    await memberForm.getByRole('textbox', { name: /^姓(?:\s|$)/ }).fill('架空');
    await memberForm
      .getByRole('textbox', { name: /^名(?:\s|$)/ })
      .fill(firstName);
    await memberForm.getByLabel('学年', { exact: true }).fill('3');
    await memberForm.getByRole('button', { name: '選手情報を保存' }).click();
    await expect(memberForm).toHaveCount(0);
    await expect(register).toBeFocused();
    const search = page.getByRole('textbox', { name: '選手名で検索' });
    await search.fill(firstName);
    const editMember = page.getByRole('button', {
      name: `${player}を編集`,
      exact: true,
    });
    await editMember.click();
    const memberEdit = page.getByRole('dialog', {
      name: '選手編集',
      exact: true,
    });
    const firstNameField = memberEdit.getByRole('textbox', {
      name: /^名(?:\s|$)/,
    });
    await firstNameField.fill('架空の未保存の名');
    const addFuture = memberEdit.getByRole('button', {
      name: '今後の予定に追加',
    });
    await addFuture.click();
    const confirmFuture = page.getByRole('alertdialog', {
      name: '今後の予定に追加しますか？',
    });
    const cancelFuture = confirmFuture.getByRole('button', {
      name: '取り消す',
      exact: true,
    });
    await expect(cancelFuture).toBeFocused();
    await cancelFuture.click();
    await expect(confirmFuture).toHaveCount(0);
    await expect(firstNameField).toHaveValue('架空の未保存の名');
    await page.keyboard.press('Escape');
    const confirmDiscard = page.getByRole('alertdialog', {
      name: '変更を破棄しますか？',
    });
    await confirmDiscard.getByRole('button', { name: '編集を続ける' }).click();
    await expect(firstNameField).toHaveValue('架空の未保存の名');
    await memberEdit.getByRole('button', { name: '編集を取り消す' }).click();
    await confirmDiscard
      .getByRole('button', { name: '変更を破棄する' })
      .click();
    await expect(memberEdit).toHaveCount(0);
    await expect(editMember).toBeFocused();
    await expect(search).toHaveValue(firstName);

    await page.goto('/admin/events/new');
    await page.getByLabel('予定名').fill(title);
    await page
      .getByLabel('開催日')
      .fill(new Date(now + 7 * day).toISOString().slice(0, 10));
    await page.getByLabel('集合時刻', { exact: true }).fill('08:30');
    await page.getByLabel('開始時刻', { exact: true }).fill('09:00');
    await expect(page.getByLabel('回答期限')).toHaveCount(0);
    await expect(page.getByLabel('終了時刻')).toHaveCount(0);
    await page.getByRole('checkbox', { name: '乗合を有効にする' }).check();
    for (const number of [1, 3, 4, 5])
      await page
        .getByRole('checkbox', { name: `#${number}`, exact: true })
        .uncheck();
    await expect(
      page.getByRole('checkbox', { name: '#2', exact: true }),
    ).toBeChecked();
    await page
      .getByRole('combobox', { name: '対象', exact: true })
      .selectOption('members');
    await page.getByRole('checkbox', { name: player, exact: true }).check();
    await page.getByRole('button', { name: '予定を保存' }).click();
    const heading = page.getByRole('heading', { name: title, exact: true });
    await expect(heading).toBeVisible();
    const eventPath = new URL(page.url()).pathname;
    expect(eventPath).toMatch(/^\/events\/[^/]+$/);
    const savedEvent = await page.request.get(`/api${eventPath}`);
    expect(savedEvent.ok()).toBe(true);
    expect((await savedEvent.json()).data).toMatchObject({
      responseDeadline: null,
      endTime: null,
      meetingTime: '08:30',
    });

    const context = await browser.newContext({
      ...devices[
        info.project.name === 'mobile' ? 'iPhone 13' : 'Desktop Chrome'
      ],
      baseURL,
      colorScheme,
      timezoneId: info.project.use.timezoneId,
    });
    try {
      const general = await context.newPage();
      await general.bringToFront();
      await login(general, 'general');
      await general.goto(eventPath);
      await expect(
        general.getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      const answers = general
        .getByRole('heading', { name: '回答一覧', exact: true })
        .locator('xpath=ancestor::section[1]');
      const rows = answers.getByRole('listitem');
      await expect(rows).toHaveCount(1);
      const row = rows.filter({ hasText: player });
      await expect(row).toHaveCount(1);
      const values = [
        ['出欠', '出欠', 'present'],
        ['乗合', '乗合', 'round_trip'],
        ['弁当', '2番の個数', '1'],
      ] as const;
      for (const [field, name, value] of values) {
        await test.step(`${field}を保存`, async () => {
          const form =
            field === '弁当' ? await openLunchAnswer(general, row) : row;
          if (field === '弁当')
            await expect(form.getByRole('combobox')).toHaveCount(1);
          const input = form.getByRole('combobox', {
            name: field === '弁当' ? name : `${player}の${name}`,
            exact: true,
          });
          await expect(input).toBeEnabled();
          const [saved] = await Promise.all([
            general.waitForResponse(
              (response) =>
                response.request().method() === 'PATCH' &&
                new URL(response.url()).pathname.startsWith(
                  `/api${eventPath}/participants/`,
                ),
              { timeout: 5000 },
            ),
            input.selectOption(value),
          ]);
          expect(saved.status()).toBe(200);
          await expect(
            form.getByRole('status').filter({ hasText: /^保存済み$/ }),
          ).toBeVisible();
        });
      }
      await general.reload();
      await expect(rows).toHaveCount(1);
      for (const [field, name, value] of values) {
        const form =
          field === '弁当' ? await openLunchAnswer(general, row) : row;
        await expect(
          form.getByRole('combobox', {
            name: field === '弁当' ? name : `${player}の${name}`,
            exact: true,
          }),
        ).toHaveValue(value);
      }

      await page.goto(eventPath);
      await expect(heading).toBeVisible();
      const summary = page.locator('#summary');
      await assertRenderedContrast(
        summary.getByRole('heading', { name: '日付別集計' }),
        'basic core summary',
      );
      await expect(summary.getByText('未回答 0人')).toBeVisible();
      await expect(
        summary.getByText('行き 0 ／ 帰り 0 ／ 往復 1', { exact: true }),
      ).toBeVisible();
      await expect(summary.getByText(`${player}（往復）`)).toBeVisible();
      await expect(summary.getByText(/^合計 1個 ·/)).toBeVisible();
      await expect(
        summary.getByText('2番: 1 個', { exact: true }),
      ).toBeVisible();

      await test.step('TC-019: 管理者が期限を変更し、一般は閲覧・管理者は訂正できる', async () => {
        const expired = new Date(now - day);
        expired.setUTCHours(3, 4, 0, 0);
        const legacyDeadline = await page.request.patch(`/api${eventPath}`, {
          headers: { Origin: new URL(page.url()).origin },
          data: {
            title,
            eventType: 'practice',
            eventDate: new Date(now + 7 * day).toISOString().slice(0, 10),
            meetingTime: '08:30',
            startTime: '09:00',
            responseDeadline: expired.toISOString(),
            targetType: 'members',
            targetFilter: [
              (
                await (
                  await page.request.get(`/api${eventPath}/participants`)
                ).json()
              ).data.participants[0].memberId,
            ],
          },
        });
        expect(legacyDeadline.ok()).toBeTruthy();
        await page.reload();
        await expect(heading).toBeVisible();
        await expect(page.getByText(/^回答期限:.*12:04 JST$/)).toBeVisible();

        await general.bringToFront();
        await general.reload();
        await expect(general.getByText(/^回答期限:.*12:04 JST$/)).toBeVisible();
        await expect(
          row.getByRole('combobox', { name: /の出欠$/ }),
        ).toHaveCount(0);
        await expect(row).toContainText('出席');
        const muted =
          colorScheme === 'dark' ? 'rgb(37, 37, 37)' : 'rgb(238, 240, 244)';
        await expect(
          row.getByRole('combobox', { name: /の乗合$/ }),
        ).toHaveCount(0);
        await expect(
          row.getByRole('button', { name: /のお弁当を編集/ }),
        ).toHaveCount(0);
        for (const value of ['往復', 'あり']) {
          await expect(row.getByText(value, { exact: true })).toHaveCSS(
            'background-color',
            muted,
          );
        }

        await page.bringToFront();
        const correction = page.getByRole('combobox', {
          name: /の乗合$/,
        });
        await expect(correction).toBeEnabled();
        let releaseSummary!: () => void;
        const summaryGate = new Promise<void>((resolve) => {
          releaseSummary = resolve;
        });
        await page.route(
          `**/api${eventPath}/summary`,
          async (route) => {
            await summaryGate;
            await route.continue();
          },
          { times: 1 },
        );
        try {
          await correction.selectOption('not_required');
          await expect(
            page.getByText('集計を更新中…', { exact: true }),
          ).toBeVisible();
          await expect(
            summary.getByText('行き 0 ／ 帰り 0 ／ 往復 1', { exact: true }),
          ).toBeVisible();
        } finally {
          releaseSummary();
        }
        await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
        await expect(
          summary.getByText('行き 0 ／ 帰り 0 ／ 往復 0', { exact: true }),
        ).toBeVisible();
        await general.bringToFront();
        await general.reload();
        await expect(row).toContainText('-');
        await expect(
          row.getByRole('combobox', { name: /の出欠$/ }),
        ).toHaveCount(0);
      });

      await test.step('ATT-008: 学年で絞り込んでも全体集計は維持される', async () => {
        await general.goto('/events/demo-event-01');
        await expect(rows).toHaveCount(30);
        const summary = general.locator('#summary');
        const totals = summary.getByText(
          /^遅刻 \d+人 ／ 早退 \d+人 ／ 欠席 \d+人$/,
        );
        await expect(totals).toBeVisible();
        const unanswered = summary.getByText(/^未回答 \d+人$/);
        await expect(unanswered).toBeVisible();
        const baseline = await totals.innerText();
        const unansweredBaseline = await unanswered.innerText();
        await answers.getByText('絞り込み・並び替え', { exact: true }).click();
        await answers
          .getByRole('combobox', { name: '学年で絞り込み' })
          .selectOption('4');
        await expect(rows.filter({ hasText: /^架空 選手10/ })).toBeVisible();
        await expect(rows.filter({ hasText: /^架空 選手12/ })).toHaveCount(0);
        await expect(totals).toHaveText(baseline);
        await expect(unanswered).toHaveText(unansweredBaseline);
      });
    } finally {
      await context.close();
    }
  });
}

test('#65 keeps ride answers with no driver or allocation controls', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const id = await createEvent(page, {
    title: `架空 配車 ${fixtureSuffix(info)}`,
    eventType: 'practice',
    eventDate: '2026-12-07',
    targetType: 'members',
    targetFilter: ['demo-member-01'],
  });
  await page.goto(`/events/${id}`);
  await page.getByRole('combobox', { name: /の出欠$/ }).selectOption('present');
  await page
    .getByRole('combobox', { name: /の乗合$/ })
    .selectOption('outbound');
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: '運転手と空席数' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '自動で割り当て' }),
  ).toHaveCount(0);
  await expect(
    page.locator('#summary').getByText('行き 1 ／ 帰り 0 ／ 往復 0'),
  ).toBeVisible();
});

test('TC-030 preserves the event lunch price and image after the team preset changes', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  const menuName = `架空の弁当 ${fixtureSuffix(info)}`;
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  const presetPath = '/api/lunch-menus/5';
  const headers = { Origin: new URL(page.url()).origin };
  const currentPreset = await page.request.get('/api/lunch-menus');
  expect(currentPreset.ok()).toBe(true);
  const { menus } = lunchMenuList.parse((await currentPreset.json()).data);
  const { imageUrl, name, priceYen, description, enabled } = menus[4]!;
  const originalImage = imageUrl ? await page.request.get(imageUrl) : null;
  if (originalImage) expect(originalImage.ok()).toBe(true);
  const imagePath = `${presetPath}/image`;
  const preset = {
    name: menuName,
    priceYen: 650,
    description: '検証用メニュー',
    enabled: true,
  };
  try {
    const savedPreset = await page.request.patch(presetPath, {
      headers,
      data: preset,
    });
    expect(savedPreset.status()).toBe(200);
    const uploaded = await page.request.put(imagePath, {
      headers: { ...headers, 'Content-Type': 'image/png' },
      data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
        'base64',
      ),
    });
    expect(uploaded.status()).toBe(200);

    const id = await createEvent(page, {
      title: `TC-030 ${fixtureSuffix(info)}`,
      eventType: 'practice',
      eventDate: '2026-12-11',
      responseDeadline: '2026-12-08T12:00:00.000Z',
      targetType: 'members',
      targetFilter: ['demo-member-01'],
    });
    const path = `/events/${id}`;
    await page.goto(path);
    const attendance = page.getByRole('combobox', { name: /の出欠$/ });
    await attendance.selectOption('present');
    const participant = page
      .getByRole('heading', { name: /^架空 選手01/ })
      .locator('xpath=ancestor::li[1]');
    const meal = await openLunchAnswer(page, participant);
    const quantity = meal.getByRole('combobox', { name: '5番の個数' });
    await expect(quantity).toHaveValue('0');
    await quantity.selectOption('3');
    await expect(
      meal.getByRole('status').filter({ hasText: /^保存済み$/ }),
    ).toBeVisible();
    await meal.getByRole('button', { name: '閉じる', exact: true }).click();
    const summary = page.locator('#summary');
    await expect(summary.getByText(/合計 3個 · 1,950 円/)).toBeVisible();

    const changedPreset = await page.request.patch(presetPath, {
      headers,
      data: { ...preset, priceYen: 725, enabled: false },
    });
    expect(changedPreset.status()).toBe(200);
    const clearedImage = await page.request.delete(imagePath, {
      headers,
    });
    expect(clearedImage.status()).toBe(200);
    await page.goto(path);
    await expect(summary.getByText(/合計 3個 · 1,950 円/)).toBeVisible();
    await page.getByText('従来のお弁当の写真・説明', { exact: true }).click();
    const oldImage = page.getByRole('img', { name: `${menuName}のお弁当` });
    await expect(oldImage).toBeVisible();
    await expect
      .poll(() =>
        oldImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
      )
      .toBe(1);
    await openLunchAnswer(page, participant);
    await expect(quantity).toHaveValue('3');
  } finally {
    const restoredImage = originalImage
      ? await page.request.put(imagePath, {
          headers: {
            ...headers,
            'Content-Type': originalImage.headers()['content-type']!,
          },
          data: await originalImage.body(),
        })
      : await page.request.delete(imagePath, { headers });
    const restoredPreset = await page.request.patch(presetPath, {
      headers,
      data: { name, priceYen, description, enabled },
    });
    expect(restoredImage.ok()).toBe(true);
    expect(restoredPreset.ok()).toBe(true);
  }
});
