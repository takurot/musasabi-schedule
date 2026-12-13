import { lunchMenuList } from '../../src/shared/lunch-menu';
import { fixtureSuffix } from './fixture-name';
import { readFile } from 'node:fs/promises';
import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import {
  devices,
  expect,
  test,
  type Page,
  type Locator,
} from '@playwright/test';

async function login(
  page: Page,
  role: 'admin' | 'general' | 'other' = 'admin',
  password = role === 'admin'
    ? 'synthetic e2e password'
    : role === 'general'
      ? 'synthetic general password'
      : 'synthetic second team password',
) {
  await page.goto('/login');
  await page.getByLabel('ログイン名').fill(`e2e-${role}`);
  await page.getByLabel(/^パスワード/).fill(password);
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'メニュー', exact: true }),
  ).toBeVisible();
}

async function openLunchAnswer(page: Page, row: Locator) {
  await row.getByRole('button', { name: /のお弁当を編集/ }).click();
  return page.getByRole('dialog', { name: 'お弁当の注文', exact: true });
}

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

test('v0.5.2 displays event metadata and keeps an unsaved admin draft', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const title = `架空大会 ${fixtureSuffix(info)}`;
  const created = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title,
      eventType: 'tournament',
      eventDate: '2026-12-09',
      targetType: 'all',
      opponent: '架空クラブ',
      mapUrl: 'https://example.com/field',
      description: '集合は正門\n持ち物は水筒',
    },
  });
  expect(created.status()).toBe(200);
  const {
    data: { id },
  } = (await created.json()) as { data: { id: string } };
  await page.goto('/?month=2026-12&type=tournament');
  await expect(page.getByRole('combobox', { name: '予定種別' })).toHaveValue(
    'tournament',
  );
  await page.getByRole('link', { name: new RegExp(title) }).click();
  await expect(page.getByText('種別：大会', { exact: true })).toBeVisible();
  await expect(page.getByText('対戦相手：架空クラブ')).toBeVisible();
  await expect(page.getByText(/集合は正門\s+持ち物は水筒/)).toHaveCSS(
    'white-space',
    'pre-wrap',
  );
  await expect(page.getByRole('link', { name: '地図を開く' })).toHaveAttribute(
    'href',
    'https://example.com/field',
  );
  await page.getByRole('link', { name: '予定を編集' }).click();
  const eventName = page.getByRole('textbox', { name: '予定名' });
  await eventName.fill('架空の未保存名');
  await page.getByRole('link', { name: '回答に戻る' }).click();
  await expect(
    page.getByRole('alertdialog', { name: '未保存の変更を破棄しますか？' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '編集を続ける' }).click();
  await expect(eventName).toHaveValue('架空の未保存名');
  await page.getByRole('link', { name: '回答に戻る' }).click();
  await page.getByRole('button', { name: '破棄する' }).click();
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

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

for (const scheme of ['light', 'dark'] as const) {
  test(`SCR-011 ${scheme}: filter and page through team audit history`, async ({
    page,
  }) => {
    const operator = 'e2e-admin';
    await page.emulateMedia({ colorScheme: scheme });
    await login(page);
    await page.goto('/admin/settings');
    await page.getByRole('button', { name: '表示名設定を保存' }).click();
    await expect(page.getByText('表示名設定を保存しました')).toBeVisible();
    const currentChoice = await page
      .getByRole('combobox', { name: '一般ログインの表示' })
      .inputValue();
    // Generate the continuation through the same real local D1 mutation route.
    for (let i = 0; i < 25; i++) {
      const response = await page.request.patch('/api/admin/settings', {
        headers: {
          Origin: new URL(page.url()).origin,
          'X-Operator-Name': '%0A',
        },
        data: { memberNameDisplay: currentChoice },
      });
      expect(response.status()).toBe(200);
    }
    const history = page.getByRole('link', { name: '変更履歴', exact: true });
    await expect(history).toBeVisible();
    await history.press('Enter');
    const heading = page.getByRole('heading', {
      name: '変更履歴',
      exact: true,
    });
    await expect(heading).toBeVisible();
    await assertRenderedContrast(heading, 'audit history heading');
    const search = page.getByRole('button', { name: '絞り込む' });
    const operatorInput = page.getByRole('textbox', { name: '操作者' });
    await operatorInput.fill(operator);
    await page
      .getByRole('combobox', { name: '対象種別' })
      .selectOption('team_settings');
    await page
      .getByRole('textbox', { name: '対象ID' })
      .fill('team-musasabi-demo');
    const day = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Tokyo',
      dateStyle: 'short',
    }).format(e2eNow);
    await page.getByRole('textbox', { name: '開始日（JST）' }).fill(day);
    await page.getByRole('textbox', { name: '終了日（JST）' }).fill(day);
    await search.press('Enter');
    await expect(page.getByText(operator, { exact: true })).toHaveCount(25);
    const next = page.getByRole('button', { name: '次へ' });
    const previous = page.getByRole('button', { name: '前へ' });
    await expect(previous).toBeDisabled();
    await assertRenderedContrast(
      page.getByText(operator, { exact: true }).first(),
      'audit result',
    );
    const historyRows = page.getByRole('region', { name: '操作履歴一覧' });
    await historyRows.focus();
    await historyRows.press('End');
    await expect
      .poll(() => historyRows.evaluate((region) => region.scrollTop))
      .toBeGreaterThan(0);
    await next.press('Enter');
    await expect(page.getByText('2ページ', { exact: true })).toBeVisible();
    await expect(
      historyRows.getByText(operator, { exact: true }).first(),
    ).toBeVisible();
    await expect
      .poll(() => historyRows.evaluate((region) => region.scrollTop))
      .toBe(0);
    await previous.press('Enter');
    await expect(page.getByText(operator, { exact: true })).toHaveCount(25);
    await operatorInput.fill('一致なし');
    await search.click();
    await expect(page.getByText('一致する変更履歴はありません')).toBeVisible();
    await page.getByRole('textbox', { name: '開始日（JST）' }).fill('invalid');
    await search.click();
    const invalidFilters = page.getByRole('alert');
    await expect(invalidFilters).toHaveText(/形式・順序を確認/);
    await assertRenderedContrast(invalidFilters, 'audit validation alert');
    await page.getByRole('button', { name: 'リセット' }).click();
    await expect(operatorInput).toBeEmpty();
    await expect(
      page.getByText(operator, { exact: true }).first(),
    ).toBeVisible();
    await page.getByRole('button', { name: 'メニュー', exact: true }).click();
    await page.getByRole('menuitem', { name: 'ログアウト' }).click();
    const auditGets: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/admin/audit-logs')
        auditGets.push(r.method());
    });
    await login(page, 'general');
    await expect(
      page.getByRole('link', { name: '変更履歴', exact: true }),
    ).toHaveCount(0);
    await page.goto('/admin/audit-logs');
    await expect(
      page.getByRole('heading', { name: '管理権限が必要です' }),
    ).toBeVisible();
    await expect(heading).toHaveCount(0);
    expect(auditGets).toEqual([]);
  });
}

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

for (const colorScheme of ['light', 'dark'] as const) {
  test(`SCR-006/007/012 ${colorScheme}: plans, member import and device preferences`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    const fixtureName = `${colorScheme}-${fixtureSuffix(info)}`;
    await login(page);
    await page.goto('/events/demo-event-01');
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手10' }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手12' }),
    ).toHaveCount(1);
    await page.goto('/admin/events/new');
    await assertRenderedContrast(
      page.getByRole('heading', { name: '予定登録' }),
      'event editor',
    );
    const title = `架空予定 ${fixtureName}`;
    await page.getByLabel('予定名').fill(title);
    await page.getByLabel('開催日').fill('2026-12-20');
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    const selected = page
      .getByRole('listitem')
      .filter({ hasText: '架空 選手10' });
    await selected
      .getByRole('combobox', { name: /の出欠$/ })
      .selectOption('present');
    await expect(selected.getByText('保存済み')).toBeVisible();
    const editor = page.getByRole('link', { name: '予定を編集' });
    if (info.project.name === 'desktop') {
      await editor.focus();
      await page.keyboard.press('Enter');
    } else await editor.click();
    await page
      .getByRole('combobox', { name: '対象', exact: true })
      .selectOption('members', { timeout: 5000 });
    await page.getByRole('checkbox', { name: '架空 選手11' }).check();
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.getByRole('button', { name: '取り消す' }).click();
    await expect(page.getByRole('heading', { name: '予定編集' })).toBeVisible();
    await page.getByRole('button', { name: '予定を保存' }).click();
    await page.getByRole('button', { name: '確定する' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(selected).toHaveCount(0);
    await page.getByRole('link', { name: '予定を編集' }).click();
    await page.getByLabel('予定状態').selectOption('cancelled');
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(page.getByText('中止', { exact: true })).toBeVisible();
    await page.goto('/admin/members');
    await assertRenderedContrast(
      page.getByRole('heading', { name: '選手管理' }),
      'member list',
    );
    await page.getByLabel('選手CSV').fill('姓,名,学年\n架空,無効,9');
    await page.getByRole('button', { name: 'CSVをプレビュー' }).click();
    await expect(page.getByText(/2行目/)).toBeVisible();
    await page.getByLabel('選手CSV').fill(`姓,名,学年\n架空,${fixtureName},3`);
    await page.getByRole('button', { name: 'CSVをプレビュー' }).click();
    await expect(
      page.getByRole('heading', { name: '確認: 1件' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: `架空 ${fixtureName}を編集` }),
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'CSVを確定' }).click();
    await expect(
      page.getByRole('button', { name: `架空 ${fixtureName}を編集` }),
    ).toBeVisible();
    await page.goto('/admin/settings');
    await expect(page.getByRole('list', { name: '操作履歴' })).toContainText(
      'e2e-admin',
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });

  test(`SCR-010 ${colorScheme}: admin reauth and other browser session revocation`, async ({
    browser,
    baseURL,
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    const other = await browser.newContext({ baseURL, colorScheme });
    const resetGeneralFixture = async () => {
      const response = await page.request.put(
        '/api/admin/logins/general/password',
        {
          headers: { Origin: baseURL! },
          data: {
            currentPassword: 'synthetic e2e password',
            newPassword: 'synthetic general password',
          },
        },
      );
      expect(response.status()).toBe(200);
    };
    let fixtureReady = false;
    try {
      const general = await other.newPage();
      await login(page);
      await resetGeneralFixture();
      fixtureReady = true;
      await login(general, 'general');
      await general.goto('/admin/settings');
      await expect(
        general.getByRole('heading', { name: '管理権限が必要です' }),
      ).toBeVisible();
      await page.goto('/admin/settings');
      await assertRenderedContrast(
        page.getByRole('heading', { name: '設定' }),
        'admin settings',
      );
      await page.getByLabel('現在の管理パスワード').fill('wrong phrase');
      await page
        .getByLabel('新しいパスワード')
        .fill(`synthetic general ${colorScheme}`);
      await page.getByRole('button', { name: 'パスワードを変更' }).click();
      await expect(page.getByRole('alert')).toContainText(
        '操作を許可できません',
      );
      expect((await general.request.get('/api/me')).status()).toBe(200);
      await page
        .getByLabel('現在の管理パスワード')
        .fill('synthetic e2e password');
      await page
        .getByLabel('新しいパスワード')
        .fill(`synthetic general ${colorScheme}`);
      await page.getByRole('button', { name: 'パスワードを変更' }).click();
      await expect(page.getByText('パスワードを変更しました')).toBeVisible();
      expect((await general.request.get('/api/me')).status()).toBe(401);
      expect((await page.request.get('/api/me')).status()).toBe(200);
    } finally {
      await other.close();
      // The next Chromium project shares this run's local D1 fixture.
      if (fixtureReady) await resetGeneralFixture();
    }
  });
}

test('B1 foreground verification preserves a draft through a transient error and clears it on 401', async ({
  page,
}) => {
  await login(page);
  await page.goto('/admin/events/new');
  const draft = page.getByLabel('予定名');
  await draft.fill('架空の未保存予定');
  let release!: () => void;
  const responseGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let intercepted!: () => void;
  const requested = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  await page.route('**/api/me', async (route) => {
    intercepted();
    await responseGate;
    await route.fulfill({ status: 503, body: 'unavailable' });
  });
  const transient = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/me') && response.status() === 503,
  );
  try {
    // Chromium automation can keep all tabs visible; trigger the app's foreground boundary explicitly.
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await requested;
    await expect(draft).toBeVisible();
    await expect(draft).toHaveValue('架空の未保存予定');
  } finally {
    release();
  }
  await (await transient).finished();
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('架空の未保存予定');

  await page.unroute('**/api/me');
  await page.route('**/api/me', (route) => route.fulfill({ status: 401 }));
  const loginHeading = page.getByRole('heading', {
    name: 'ログイン',
    exact: true,
  });
  await expect(async () => {
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await expect(loginHeading).toBeVisible({ timeout: 250 });
  }).toPass({ timeout: 5000 });
  await expect(draft).toHaveCount(0);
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
    const event = await page.request.post('/api/events', {
      headers,
      data: {
        title: `月間集計用の練習 ${number} ${fixtureSuffix(info)}`,
        eventDate: '2026-11-29',
        eventType: 'practice',
        targetType: 'members',
        targetFilter: [memberId],
      },
    });
    expect(event.ok()).toBe(true);
    const {
      data: { id },
    } = await event.json();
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

test('#65 keeps ride answers with no driver or allocation controls', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const created = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title: `架空 配車 ${fixtureSuffix(info)}`,
      eventType: 'practice',
      eventDate: '2026-12-07',
      targetType: 'members',
      targetFilter: ['demo-member-01'],
    },
  });
  expect(created.status()).toBe(200);
  const {
    data: { id },
  } = (await created.json()) as { data: { id: string } };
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

test('TC-035 creates a weekly series and edits following events without losing an answer', async ({
  page,
}, info) => {
  const title = `架空の繰り返し予定 ${fixtureSuffix(info)}`;
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  await page.goto('/admin/events/new');
  await page.getByLabel('予定名').fill(title);
  for (const number of [2, 4, 5])
    await page
      .getByRole('checkbox', { name: `#${number}`, exact: true })
      .uncheck();
  await page.getByLabel('開催日').fill('2026-12-05');
  await page.getByRole('radio', { name: '毎週', exact: true }).click();
  await page.getByRole('checkbox', { name: '土曜日' }).click();
  await page.getByLabel('繰り返し終了日').fill('2026-12-19');
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(
    page.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();

  const month = async () => {
    const response = await page.request.get('/api/events?month=2026-12');
    expect(response.status()).toBe(200);
    const { data } = (await response.json()) as {
      data: { events: { id: string; eventDate: string; title: string }[] };
    };
    return data.events;
  };
  const series = (await month())
    .filter((event) => event.title === title)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  expect(series.map((event) => event.eventDate)).toEqual([
    '2026-12-05',
    '2026-12-12',
    '2026-12-19',
  ]);
  expect(new Set(series.map((event) => event.id)).size).toBe(3);
  for (const event of series) {
    const response = await page.request.get(
      `/api/events/${event.id}/lunch-menus`,
    );
    expect(response.status()).toBe(200);
    const { data } = (await response.json()) as {
      data: { menus: { menuNumber: number; enabled: boolean }[] };
    };
    expect(
      data.menus.map(({ menuNumber, enabled }) => [menuNumber, enabled]),
    ).toEqual([
      [1, true],
      [2, false],
      [3, true],
      [4, false],
      [5, false],
    ]);
  }
  const [first, selected, last] = series;
  const participantPath = `/api/events/${selected.id}/participants`;
  const before = await page.request.get(participantPath);
  expect(before.status()).toBe(200);
  const participant = (await before.json()).data.participants[0];
  const result = await page.request.patch(
    `${participantPath}/${participant.memberId}`,
    {
      headers: { Origin: new URL(page.url()).origin },
      data: { attendance: 'present', version: participant.version },
    },
  );
  expect(result.status()).toBe(200);
  const updated = (await result.json()).data;

  await page.goto(`/admin/events/${selected.id}`);
  await page.getByRole('radio', { name: '以降の予定' }).click();
  await page.getByLabel('予定名').fill(`${title} 変更`);
  await page.getByLabel('開催日').fill('2026-12-13');
  await page.getByRole('button', { name: '予定を保存' }).click();
  await expect(
    page.getByRole('heading', { name: `${title} 変更`, exact: true }),
  ).toBeVisible();
  const edits = await month();
  expect(edits.find((event) => event.id === first.id)).toMatchObject(first);
  expect(edits.find((event) => event.id === selected.id)).toMatchObject({
    eventDate: '2026-12-13',
    title: `${title} 変更`,
  });
  expect(edits.find((event) => event.id === last.id)).toMatchObject({
    eventDate: '2026-12-20',
    title: `${title} 変更`,
  });
  const reread = await page.request.get(participantPath);
  expect(reread.status()).toBe(200);
  expect((await reread.json()).data.participants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        memberId: participant.memberId,
        attendance: 'present',
        version: updated.version,
      }),
    ]),
  );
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

    const created = await page.request.post('/api/events', {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        title: `TC-030 ${fixtureSuffix(info)}`,
        eventType: 'practice',
        eventDate: '2026-12-11',
        responseDeadline: '2026-12-08T12:00:00.000Z',
        targetType: 'members',
        targetFilter: ['demo-member-01'],
      },
    });
    expect(created.status()).toBe(200);
    const {
      data: { id },
    } = (await created.json()) as { data: { id: string } };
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

test('NTF-001 retains the notification API without requesting it from schedules', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  const create = async (title: string, responseDeadline: string) => {
    const response = await page.request.post('/api/events', {
      headers: { Origin: new URL(page.url()).origin },
      data: {
        title,
        eventType: 'practice',
        eventDate: '2026-12-04',
        responseDeadline,
        targetType: 'members',
        targetFilter: ['demo-member-01', 'demo-member-02'],
      },
    });
    expect(response.status()).toBe(200);
    const { data } = (await response.json()) as { data: { id: string } };
    return data.id;
  };
  const openTitle = `架空の受付中予定 ${fixtureSuffix(info)}`;
  const closedTitle = `架空の回答締切済み予定 ${fixtureSuffix(info)}`;
  const openId = await create(openTitle, '2026-12-02T00:00:00.000Z');
  const closedId = await create(closedTitle, '2026-11-30T15:00:00.000Z');
  const ride = await page.request.patch(
    `/api/events/${openId}/participants/demo-member-02`,
    {
      headers: { Origin: new URL(page.url()).origin },
      data: { attendance: 'present', version: 1 },
    },
  );
  expect(ride.status()).toBe(200);
  const notificationRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/notifications')
      notificationRequests.push(request.url());
  });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'チームの通知' })).toHaveCount(
    0,
  );
  const feed = await page.request.get('/api/notifications');
  expect(feed.status()).toBe(200);
  const { data } = (await feed.json()) as {
    data: { entries: { kind: string; eventId: string; title: string }[] };
  };
  // The fixed clock timestamps all fixture notifications equally; the feed is bounded.
  const registrations = data.entries.filter(
    ({ kind }) => kind === 'event_created',
  );
  const entry =
    registrations.find(({ eventId }) => eventId === openId) ?? registrations[0];
  expect(entry).toBeDefined();
  const card = (id: string, title: string) =>
    page
      .getByRole('list', { name: '予定一覧' })
      .getByRole('link', { name: title })
      .and(page.locator(`a[href="/events/${id}"]`))
      .locator('xpath=ancestor::li[1]');
  await expect(card(openId, openTitle)).toBeVisible();
  await expect(card(closedId, closedTitle)).toBeVisible();
  await expect(page.getByText(/自分の子供/)).toHaveCount(0);
  await page.getByRole('button', { name: 'カレンダー', exact: true }).click();
  await expect(
    page
      .getByRole('list', { name: '月間カレンダー' })
      .getByRole('link', { name: /^4日 \d+件$/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: '一覧', exact: true }).click();
  const openLink = card(openId, openTitle).getByRole('link');
  await expect(openLink).toHaveAttribute('href', `/events/${openId}`);
  await assertRenderedContrast(openLink, 'schedule link');
  await openLink.focus();
  await expect(openLink).toBeFocused();
  await openLink.press('Enter');
  await expect(
    page.getByRole('heading', { name: openTitle, exact: true }),
  ).toBeVisible();
  expect(notificationRequests).toEqual([]);
});

test('PWA registers on the real Worker and stores only immutable static assets', async ({
  page,
  context,
}) => {
  await login(page);
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  const manifest = await page.request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  expect(manifest.headers()['content-type']).toContain(
    'application/manifest+json',
  );
  expect(await manifest.json()).toMatchObject({
    id: '/',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    lang: 'ja',
    icons: [
      expect.objectContaining({ sizes: '192x192' }),
      expect.objectContaining({ sizes: '512x512' }),
    ],
  });
  const cdp = await context.newCDPSession(page);
  const browserManifest = await cdp.send('Page.getAppManifest');
  expect(new URL(browserManifest.url).pathname).toBe('/manifest.webmanifest');
  expect(browserManifest.errors).toEqual([]);
  await cdp.detach();
  for (const size of [180, 192, 512]) {
    const icon = await page.request.get(`/icons/musasabi-${size}.png`);
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toMatch(/^image\/png(?:;|$)/);
    const bytes = await icon.body();
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      size,
      size,
    ]);
  }
  const sw = await page.request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(sw.headers()['cache-control']).toBe('no-cache');
  expect(sw.headers()['content-type']).toMatch(/javascript/);
  await page.goto('/events/demo-event-01');
  const asset = await page
    .locator('script[type="module"][src]')
    .getAttribute('src');
  expect(asset).toMatch(/^\/assets\//);
  const cachePaths = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) =>
        name.startsWith('musasabi-static-'),
      );
      return (
        await Promise.all(
          names.map(async (name) =>
            (await (await caches.open(name)).keys()).map(
              (request) => new URL(request.url).pathname,
            ),
          ),
        )
      ).flat();
    });
  await expect.poll(cachePaths).toContain(asset);

  const imagePath = '/api/lunch-menus/4/image';
  const headers = { Origin: new URL(page.url()).origin };
  try {
    const testImages = await page.request.put(imagePath, {
      headers: {
        ...headers,
        'Content-Type': 'image/png',
      },
      data: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
        'base64',
      ),
    });
    expect(testImages.status()).toBe(200);
    const {
      data: { imageUrl },
    } = (await testImages.json()) as { data: { imageUrl: string } };
    const uncached = await page.evaluate(async (image) => {
      const paths = [
        '/login',
        '/events/demo-event-01',
        '/api/me',
        '/api/events/demo-event-01/participants',
        image,
      ];
      const responses = await Promise.all(paths.map((path) => fetch(path)));
      await Promise.all(responses.map((response) => response.arrayBuffer()));
      return responses.map(({ status, headers }) => [
        status,
        headers.get('Cache-Control'),
      ]);
    }, imageUrl);
    expect(uncached).toEqual(
      Array.from({ length: 5 }, () => [200, 'private, no-store']),
    );
    const stored = await cachePaths();
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.every((path) => path.startsWith('/assets/'))).toBe(true);
  } finally {
    const removed = await page.request.delete(imagePath, { headers });
    expect(removed.ok()).toBe(true);
  }

  const member = page.locator('[data-answer-row="demo-member-20"]');
  const attendance = member.getByRole('combobox', { name: /の出欠$/ });
  await expect(attendance).toBeEnabled();
  const answerVersion = async () => {
    const r = await page.request.get('/api/events/demo-event-01/participants');
    expect(r.status()).toBe(200);
    const body = (await r.json()) as {
      data: { participants: { memberId: string; version: number }[] };
    };
    return body.data.participants.find(
      (row) => row.memberId === 'demo-member-20',
    )?.version;
  };
  const version = await answerVersion();
  expect(version).toEqual(expect.any(Number));
  let patches = 0;
  page.on('request', (request) => {
    if (request.method() === 'PATCH') patches++;
  });
  await context.setOffline(true);
  try {
    await expect(
      page.getByText('⦸ オフラインです。変更できません。'),
    ).toBeVisible();
    await expect(attendance).toBeDisabled();
    const carpool = member.getByRole('combobox', { name: /の乗合$/ });
    if (await carpool.count()) await expect(carpool).toBeDisabled();
    const lunch = member.getByRole('button', { name: /のお弁当を編集/ });
    if (await lunch.count()) await expect(lunch).toBeDisabled();
    await expect(
      page.getByRole('dialog', { name: 'お弁当の注文', exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        fetch('/api/me').then(
          () => false,
          () => true,
        ),
      ),
    ).toBe(true);
    expect(patches).toBe(0);
  } finally {
    await context.setOffline(false);
  }
  expect(await answerVersion()).toBe(version);
});

test('#192 reflects a duty assignment and its removal in the monthly list', async ({
  page,
  browser,
  baseURL,
}, info) => {
  if (info.project.name === 'mobile') {
    await page.setViewportSize({ width: 320, height: 750 });
  }
  await login(page);
  const title = `架空の当番確認 ${fixtureSuffix(info)}`;
  const created = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title,
      eventType: 'practice',
      eventDate: '2027-02-12',
      targetType: 'members',
      targetFilter: ['demo-member-01'],
    },
  });
  expect(created.status()).toBe(200);
  const {
    data: { id },
  } = (await created.json()) as { data: { id: string } };
  const month = '/?month=2027-02';
  const row = page.getByRole('link', { name: new RegExp(title) });
  const picker = page.getByRole('combobox', { name: '当番', exact: true });
  const setDuty = async (value: string) => {
    const save = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/events/${id}/display/duty` &&
        response.request().method() === 'PATCH',
    );
    await picker.selectOption(value);
    expect((await save).ok()).toBe(true);
    await expect(picker).toBeEnabled();
  };

  await page.goto(month);
  await expect(row.getByText('当番：-', { exact: true })).toBeVisible();
  await row.click();
  await setDuty('架空');
  await page.goto(month);
  await expect(row.getByText('当番：架空', { exact: true })).toBeInViewport();

  const generalContext = await browser.newContext({
    ...devices[info.project.name === 'mobile' ? 'iPhone 13' : 'Desktop Chrome'],
    baseURL,
    viewport: page.viewportSize(),
  });
  try {
    const general = await generalContext.newPage();
    await login(general, 'general');
    await general.goto(month);
    const generalRow = general.getByRole('link', { name: new RegExp(title) });
    await expect(
      generalRow.getByText('当番：架空', { exact: true }),
    ).toBeVisible();
    await generalRow.click();
    await expect(
      general.getByText('当番：架空', { exact: true }),
    ).toBeVisible();
    await expect(
      general.getByRole('combobox', { name: '当番', exact: true }),
    ).toHaveCount(0);
  } finally {
    await generalContext.close();
  }

  await row.click();
  await setDuty('');
  await page.goto(month);
  await expect(row.getByText('当番：-', { exact: true })).toBeVisible();
});
