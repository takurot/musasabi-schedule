import { readFile } from 'node:fs/promises';
import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import { devices, expect, test, type Page } from '@playwright/test';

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
  await expect(page.getByRole('button', { name: 'ログアウト' })).toBeVisible();
}

test('TC-026 pins both siblings before filtering the participant list', async ({
  page,
}) => {
  const event = '/events/demo-event-01';
  const children = ['架空 選手10', '架空 選手11'];
  const rows = page
    .getByRole('heading', { name: '回答一覧', exact: true })
    .locator('xpath=ancestor::section[1]')
    .getByRole('listitem');
  const childName = /架空\s+選手(?:10|11)/;
  const save = async () => {
    await page.getByRole('button', { name: '端末設定を保存' }).click();
    await expect(page.getByText('この端末に保存しました')).toBeVisible();
  };
  const pin = page.getByRole('checkbox', { name: '自分の子供を先頭に表示' });
  const only = page.getByRole('checkbox', { name: '自分の子供だけ表示' });
  const assertPinned = async () => {
    await expect(rows).toHaveCount(30);
    await expect(rows.nth(0)).toHaveText(childName);
    await expect(rows.nth(1)).toHaveText(childName);
    await expect(rows.filter({ hasText: childName })).toHaveCount(2);
  };

  await login(page, 'general');
  await page.goto(event);
  await expect(rows).toHaveCount(30);
  await expect(rows.nth(0)).not.toHaveText(childName);
  await expect(rows.nth(1)).not.toHaveText(childName);
  await page.goto('/account');
  for (const name of children)
    await page.getByRole('checkbox', { name, exact: true }).check();
  await pin.check();
  await expect(only).not.toBeChecked();
  await save();
  await page.goto(event);
  await assertPinned();
  await page.reload();
  await assertPinned();

  await page.goto('/account');
  await only.check();
  await save();
  await page.goto(event);
  await expect(rows).toHaveCount(2);
  for (const name of children)
    await expect(rows.filter({ hasText: name })).toHaveCount(1);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`SCR-011 ${scheme}: filter and page through team audit history`, async ({
    page,
  }, info) => {
    const operator = `履歴-${scheme}-${info.project.name}`;
    await page.emulateMedia({ colorScheme: scheme });
    await login(page);
    await page.goto('/account');
    await page.getByLabel('操作者名').fill(operator);
    await page.getByRole('button', { name: '端末設定を保存' }).click();
    await expect(page.getByText('この端末に保存しました')).toBeVisible();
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
          'X-Operator-Name': encodeURIComponent(operator),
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
    await next.press('Enter');
    await expect(page.getByText('2ページ', { exact: true })).toBeVisible();
    await expect(page.getByText(operator, { exact: true })).toHaveCount(1);
    await expect(next).toBeDisabled();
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
    await page.getByRole('button', { name: 'ログアウト' }).click();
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
    const suffix = `${info.project.name}-${colorScheme}`;
    const firstName = `基本操作-${suffix}`;
    const player = `架空 ${firstName}`;
    const title = `架空の基本予定 ${suffix}`;
    const day = 24 * 60 * 60 * 1000;
    const now = e2eNow;
    await page.emulateMedia({ colorScheme });
    await login(page);
    await page.goto('/admin/members');
    await page.getByRole('button', { name: '選手を登録', exact: true }).click();
    await page.getByRole('textbox', { name: /^姓(?:\s|$)/ }).fill('架空');
    await page.getByRole('textbox', { name: /^名(?:\s|$)/ }).fill(firstName);
    await page.getByLabel('学年', { exact: true }).fill('3');
    await page.getByRole('button', { name: '選手情報を保存' }).click();
    await expect(
      page.getByRole('button', { name: `${player}を編集`, exact: true }),
    ).toBeVisible();

    await page.goto('/admin/events/new');
    await page.getByLabel('予定名').fill(title);
    await page
      .getByLabel('開催日')
      .fill(new Date(now + 7 * day).toISOString().slice(0, 10));
    await page
      .getByLabel('回答期限')
      .fill(new Date(now + 3 * day).toISOString());
    await page.getByRole('checkbox', { name: '乗合を有効にする' }).check();
    await page.getByRole('checkbox', { name: '弁当を有効にする' }).check();
    await page
      .getByRole('combobox', { name: '対象', exact: true })
      .selectOption('members');
    await page.getByRole('checkbox', { name: player, exact: true }).check();
    await page.getByRole('button', { name: '予定を保存' }).click();
    const heading = page.getByRole('heading', { name: title, exact: true });
    await expect(heading).toBeVisible();
    const eventPath = new URL(page.url()).pathname;
    expect(eventPath).toMatch(/^\/events\/[^/]+$/);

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
        ['出欠', 'present'],
        ['乗合', 'required'],
        ['弁当', '2'],
      ] as const;
      for (const [label, value] of values) {
        await test.step(`${label}を保存`, async () => {
          const input = row.getByRole('combobox', { name: label, exact: true });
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
          await expect(row.getByRole('status')).toHaveText('保存済み');
        });
      }
      await general.reload();
      await expect(rows).toHaveCount(1);
      for (const [label, value] of values) {
        await expect(
          row.getByRole('combobox', { name: label, exact: true }),
        ).toHaveValue(value);
      }

      await page.goto(eventPath);
      await expect(heading).toBeVisible();
      const summary = page.locator('#summary');
      await assertRenderedContrast(
        summary.getByRole('heading', { name: '日付別集計' }),
        'basic core summary',
      );
      for (const [label, value] of [
        ['出席', '1'],
        ['欠席', '0'],
        ['未回答', '0'],
      ]) {
        const term = summary
          .locator('dt')
          .and(summary.getByText(label, { exact: true }));
        await expect(term.locator('..').locator('dd')).toHaveText(value);
      }
      await expect(
        summary.getByText('必要 1 ／ 不要 0 ／ 未回答 0', { exact: true }),
      ).toBeVisible();
      await expect(
        summary.getByRole('listitem').filter({ hasText: player }),
      ).toHaveCount(1);
      await expect(summary.getByText('総数 1', { exact: true })).toBeVisible();
      await expect(
        summary.getByText('種類 2: 1 個', { exact: true }),
      ).toBeVisible();

      await test.step('REP-006: 確定集計をコピー、拒否時は手動選択', async () => {
        // Capture only this synthetic clipboard boundary; the OS clipboard stays intact.
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async (text: string) => {
                document.body.dataset.lineCopy = text;
              },
            },
          });
        });
        const copy = summary.getByRole('button', {
          name: 'LINE共有用テキストをコピー',
        });
        await expect(copy).toBeEnabled();
        await assertRenderedContrast(copy, 'LINE copy action');
        await copy.focus();
        await expect(copy).toBeFocused();
        await copy.press('Enter');
        await expect(
          summary.getByText('コピーしました', { exact: true }),
        ).toBeVisible();
        const copied = await page
          .locator('body')
          .getAttribute('data-line-copy');
        expect(copied).toContain(`）${title}】`);
        expect(copied).toContain('出席：1名\n欠席：0名\n未回答：0名');
        expect(copied).toContain('必要：1名\n不要：0名\n未回答：0名');
        expect(copied).toContain('2番：1個\n合計：1個');
        expect(copied).not.toContain(player);

        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: async () => {
                throw new DOMException('Synthetic refusal', 'NotAllowedError');
              },
            },
          });
        });
        await copy.click();
        await expect(
          summary.getByText('コピーしました', { exact: true }),
        ).toHaveCount(0);
        const fallback = summary.getByRole('textbox', {
          name: 'LINE共有用テキスト',
        });
        await expect(fallback).toHaveValue(copied!);
        await expect(fallback).toHaveAttribute('readonly', '');
        await fallback.focus();
        await expect(fallback).toBeFocused();
        await fallback.press('ControlOrMeta+a');
        await expect(fallback).toHaveJSProperty('selectionEnd', copied!.length);
      });

      await test.step('TC-019: 管理者が期限を変更し、一般は閲覧・管理者は訂正できる', async () => {
        const expired = new Date(now - day);
        expired.setUTCHours(3, 4, 0, 0);
        await page.getByRole('link', { name: '予定を編集' }).click();
        await page.getByLabel('回答期限').fill(expired.toISOString());
        await page.getByRole('button', { name: '予定を保存' }).click();
        await expect(heading).toBeVisible();
        await expect(page.getByText(/^回答期限:.*12:04 JST$/)).toBeVisible();

        await general.bringToFront();
        await general.reload();
        await expect(general.getByText(/^回答期限:.*12:04 JST$/)).toBeVisible();
        for (const [label, value] of values) {
          const input = row.getByRole('combobox', { name: label, exact: true });
          await expect(input).toHaveValue(value);
          await expect(input).toBeDisabled();
        }

        await page.bringToFront();
        const correction = page.getByRole('combobox', {
          name: '乗合',
          exact: true,
        });
        await expect(correction).toBeEnabled();
        const share = summary.getByRole('button', {
          name: 'LINE共有用テキストをコピー',
        });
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
          await expect(share).toBeDisabled();
        } finally {
          releaseSummary();
        }
        await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
        await expect(share).toBeEnabled();
        await expect(
          summary.getByText('必要 0 ／ 不要 1 ／ 未回答 0', { exact: true }),
        ).toBeVisible();
        await general.bringToFront();
        await general.reload();
        const updated = row.getByRole('combobox', {
          name: '乗合',
          exact: true,
        });
        await expect(updated).toHaveValue('not_required');
        await expect(updated).toBeDisabled();
      });

      await test.step('ATT-008: 端末の子供絞り込みと全体集計の分離', async () => {
        const event = '/events/demo-event-01';
        const own = ['架空 選手10', '架空 選手11'];
        const excluded = '架空 選手12';
        const summary = general.locator('#summary');
        const screen = async () => {
          const copy = summary.getByRole('button', {
            name: 'LINE共有用テキストをコピー',
          });
          await expect(copy).toBeEnabled();
          const totals = await summary.locator('dd').allTextContents();
          expect(totals).toHaveLength(5);
          await general.evaluate(() => {
            Object.defineProperty(navigator, 'clipboard', {
              configurable: true,
              value: {
                writeText: async () => {
                  throw new DOMException(
                    'Synthetic refusal',
                    'NotAllowedError',
                  );
                },
              },
            });
          });
          await copy.click();
          const text = await summary
            .getByRole('textbox', { name: 'LINE共有用テキスト' })
            .inputValue();
          expect(text).toContain('■ 出欠状況');
          return { totals, text };
        };
        const choose = async (selected: boolean, enabled: boolean) => {
          await general.goto('/account');
          for (const name of own) {
            await general
              .getByRole('checkbox', { name, exact: true })
              .setChecked(selected);
          }
          await general
            .getByRole('checkbox', { name: '自分の子供だけ表示' })
            .setChecked(enabled);
          await general.getByRole('button', { name: '端末設定を保存' }).click();
          await expect(
            general.getByText('この端末に保存しました'),
          ).toBeVisible();
        };

        await general.goto(event);
        await expect(rows).toHaveCount(30);
        const baseline = await screen();
        await choose(true, true);
        await general.goto(event);
        await expect(rows).toHaveCount(2);
        for (const name of own)
          await expect(rows.filter({ hasText: name })).toHaveCount(1);
        await expect(rows.filter({ hasText: excluded })).toHaveCount(0);
        expect(await screen()).toEqual(baseline);
        await answers
          .getByRole('combobox', { name: '学年で絞り込み' })
          .selectOption('4');
        await expect(rows).toHaveCount(1);
        await expect(rows.filter({ hasText: own[0] })).toHaveCount(1);
        expect(await screen()).toEqual(baseline);

        await general.reload();
        await expect(rows).toHaveCount(2);
        await general.getByRole('button', { name: 'ログアウト' }).click();
        await login(general, 'other');
        await general.goto('/events/other-event');
        await expect(rows).toHaveCount(1);
        await expect(rows.filter({ hasText: '別組 選手' })).toHaveCount(1);
        await general.goto('/account');
        await expect(
          general.getByRole('checkbox', { name: '自分の子供だけ表示' }),
        ).not.toBeChecked();
        await general.getByRole('button', { name: 'ログアウト' }).click();
        await login(general, 'general');
        await general.goto(event);
        await expect(rows).toHaveCount(2);

        await choose(false, true);
        await general.goto(event);
        await expect(rows).toHaveCount(0);
        await expect(
          general.getByText('絞り込み結果はありません'),
        ).toBeVisible();
        expect(await screen()).toEqual(baseline);
        await choose(true, false);
        await general.goto(event);
        await expect(rows).toHaveCount(30);
        await expect(rows.filter({ hasText: excluded })).toHaveCount(1);
        expect(await screen()).toEqual(baseline);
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
    const fixtureName = `${colorScheme}-${info.project.name}`;
    await login(page);
    await page.goto('/account');
    await assertRenderedContrast(
      page.getByRole('heading', { name: 'この端末の設定' }),
      'device preferences',
    );
    await page.getByLabel('操作者名').fill('佐藤父');
    await page.getByRole('checkbox', { name: '架空 選手10' }).check();
    await page.getByRole('checkbox', { name: '架空 選手11' }).check();
    await page.getByRole('checkbox', { name: '自分の子供だけ表示' }).check();
    await page.getByRole('button', { name: '端末設定を保存' }).click();
    await expect(page.getByText('この端末に保存しました')).toBeVisible();
    await page.goto('/events/demo-event-01');
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手10' }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('listitem').filter({ hasText: '架空 選手12' }),
    ).toHaveCount(0);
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
    await selected.getByLabel('出欠').selectOption('present');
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
    await expect(page.getByText('⦸ 中止')).toBeVisible();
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
      '佐藤父',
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
        page.getByRole('heading', { name: '管理設定' }),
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

test('B1 foreground verification conceals a draft, then restores the same editor', async ({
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
    await route.continue();
  });
  try {
    // Chromium automation can keep all tabs visible; trigger the app's foreground boundary explicitly.
    await page.evaluate(() =>
      document.dispatchEvent(new Event('visibilitychange')),
    );
    await requested;
    await expect(draft).toBeHidden();
  } finally {
    release();
  }
  await expect(draft).toBeVisible();
  await expect(draft).toHaveValue('架空の未保存予定');
  await page.unroute('**/api/me');
  await page.route('**/api/me', (route) =>
    route.fulfill({ status: 503, body: 'unavailable' }),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(
    page.getByRole('heading', { name: 'ログイン状態を確認できません' }),
  ).toBeVisible();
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
        title: `月間集計用の練習 ${number}`,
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
    const answer = await page.request.patch(
      `/api/events/${id}/participants/${memberId}`,
      {
        headers,
        data: { version: 1, attendance: 'present' },
      },
    );
    expect(answer.ok()).toBe(true);

    await page.getByRole('link', { name: '集計', exact: true }).click();
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByRole('heading', { name: '月間集計' })).toBeVisible();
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
  });
}

test('F34 registers drivers, allocates a passenger, and invalidates a changed plan', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const created = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title: `架空 配車 ${info.project.name}`,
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
  await page
    .getByRole('combobox', { name: '出欠', exact: true })
    .selectOption('present');
  await page
    .getByRole('combobox', { name: '乗合', exact: true })
    .selectOption('required');
  await expect(page.getByText('保存済み', { exact: true })).toBeVisible();
  const drivers = page.getByRole('region', { name: '運転手と空席数' });
  const name = `架空 運転手 ${info.project.name}`;
  await drivers.getByRole('button', { name: '運転手を登録' }).click();
  await drivers.getByRole('textbox', { name: '運転手の表示名' }).fill(name);
  await drivers.getByRole('textbox', { name: '空席数' }).fill('4');
  await drivers.getByRole('button', { name: '保存' }).click();
  const row = drivers
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({
      has: page.getByRole('button', { name: '変更', exact: true }),
    });
  await expect(row.getByText('空席 4席')).toBeVisible();
  await drivers.getByRole('button', { name: '自動で割り当て' }).click();
  const allocation = drivers.getByRole('list', { name: '車両ごとの割り当て' });
  await expect(allocation.getByText('架空 選手01')).toBeVisible();
  await expect(drivers.getByText('未割り当て 0人')).toBeVisible();

  await page.reload();
  await expect(row.getByText('空席 4席')).toBeVisible();
  await expect(allocation.getByText('架空 選手01')).toBeVisible();
  await row.getByRole('button', { name: '変更' }).click();
  await drivers.getByRole('textbox', { name: '空席数' }).fill('3');
  await drivers.getByRole('button', { name: '保存' }).click();
  await expect(row.getByText('空席 3席')).toBeVisible();
  await expect(allocation).toHaveCount(0);
  await expect(drivers.getByText('未割り当て 1人')).toBeVisible();

  await row.getByRole('button', { name: '登録を取り消す' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(
    drivers.getByRole('button', { name: '運転手を登録' }),
  ).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('TC-022/TC-015-CSV downloads real daily and monthly CSV files for administrators', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const eventUrl = '/events/demo-event-01?view=summary';
  for (const [url, label, filename, heading] of [
    [
      eventUrl,
      '日付別出欠CSV',
      'event-2026-12-06-attendance.csv',
      '選手名,学年,出欠,乗合,弁当',
    ],
    [
      '/reports',
      '月間集計CSV',
      'monthly-2026-12-summary.csv',
      '選手名,学年,対象予定数,出席,欠席,未回答,出席率',
    ],
  ]) {
    await page.goto(url);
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
  await page.getByRole('button', { name: 'ログアウト' }).click();
  await login(page, 'general');
  await page.goto(eventUrl);
  await expect(page.getByRole('heading', { name: '日付別集計' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: '日付別出欠CSV', exact: true }),
  ).toHaveCount(0);
  await page.goto('/reports');
  await expect(page.getByRole('table')).toBeVisible();
  await expect(
    page.getByRole('button', { name: '月間集計CSV', exact: true }),
  ).toHaveCount(0);
});

test('TC-035 creates a weekly series and edits following events without losing an answer', async ({
  page,
}, info) => {
  const title = `架空の繰り返し予定 ${info.project.name}`;
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  await page.goto('/admin/events/new');
  await page.getByLabel('予定名').fill(title);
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

test('TC-030 keeps the event lunch price and image until an explicit refresh', async ({
  page,
}, info) => {
  const menuName = `架空の弁当 ${info.project.name}`;
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  const editMenu = async () => {
    await page.goto('/admin/settings');
    await page.getByRole('link', { name: '弁当メニュー管理' }).click();
    await page.getByRole('button', { name: 'メニュー5を編集' }).click();
    const editor = page.getByRole('dialog');
    await expect(editor).toBeVisible();
    return editor;
  };
  let editor = await editMenu();
  await editor.getByLabel('メニュー名').fill(menuName);
  await editor.getByLabel('価格（円）').fill('650');
  await editor.getByLabel('説明').fill('検証用メニュー');
  await editor
    .getByRole('checkbox', { name: '注文を受け付ける' })
    .setChecked(true);
  await editor.getByRole('button', { name: '設定を保存', exact: true }).click();
  await expect(editor.getByText('メニュー設定を保存しました。')).toBeVisible();
  await editor.locator('input[type="file"]').setInputFiles({
    name: 'synthetic-lunch.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
      'base64',
    ),
  });
  await editor.getByRole('button', { name: '画像を保存' }).click();
  await expect(editor.getByText('画像を保存しました。')).toBeVisible();
  const preview = editor.getByRole('img', {
    name: 'メニュー5の画像プレビュー',
  });
  await expect(preview).toBeVisible();
  await expect
    .poll(() =>
      preview.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);

  const created = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data: {
      title: `TC-030 ${info.project.name}`,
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
  const choices = page.getByRole('combobox', { name: '弁当', exact: true });
  const row = choices.locator('xpath=ancestor::li[1]');
  await row
    .getByRole('combobox', { name: '出欠', exact: true })
    .selectOption('present');
  await expect(choices).toBeEnabled();
  await choices.selectOption({ label: menuName });
  await expect(row.getByRole('status')).toHaveText('保存済み');
  const quantity = row.getByRole('combobox', {
    name: '弁当の個数',
    exact: true,
  });
  await quantity.selectOption('3');
  await expect(row.getByRole('status')).toHaveText('保存済み');
  const summary = page.locator('#summary');
  await expect(
    summary.getByText('総額 1,950 円', { exact: true }),
  ).toBeVisible();

  editor = await editMenu();
  await editor.getByLabel('価格（円）').fill('725');
  await editor
    .getByRole('checkbox', { name: '注文を受け付ける' })
    .setChecked(false);
  await editor.getByRole('button', { name: '設定を保存', exact: true }).click();
  await expect(editor.getByText('メニュー設定を保存しました。')).toBeVisible();
  await editor.getByRole('button', { name: '画像を削除' }).click();
  await expect(editor.getByText('画像を削除しました。')).toBeVisible();
  await page.goto(path);
  await expect(
    summary.getByText('総額 1,950 円', { exact: true }),
  ).toBeVisible();
  const oldImage = page.getByRole('img', { name: `${menuName}の弁当` });
  await expect(oldImage).toBeVisible();
  await expect
    .poll(() =>
      oldImage.evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBe(1);
  await page.getByRole('button', { name: '弁当メニューを再取得' }).click();
  await page.getByRole('button', { name: '反映する', exact: true }).click();
  await expect(page.getByText('弁当メニューを更新しました')).toBeVisible();
  await expect(
    summary.getByText('総額 2,175 円', { exact: true }),
  ).toBeVisible();
  await expect(choices).toHaveValue('5');
  await expect(quantity).toHaveValue('3');
  await expect(quantity.locator('option')).toHaveCount(3);
  await expect(
    choices.getByRole('option', { name: `${menuName}（注文停止）` }),
  ).toBeDisabled();
  await expect(oldImage).toHaveCount(0);
});

test('NTF-001 shows team notices and only highlights open child replies', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  await page.goto('/account');
  for (const member of ['架空 選手01', '架空 選手02']) {
    await page.getByRole('checkbox', { name: member, exact: true }).check();
  }
  await page.getByRole('button', { name: '端末設定を保存' }).click();
  await expect(page.getByText('この端末に保存しました')).toBeVisible();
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
  const openTitle = `架空の受付中予定 ${info.project.name}`;
  const closedTitle = `架空の回答締切済み予定 ${info.project.name}`;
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
  await page.goto('/');
  const notices = page.getByRole('region', { name: 'チームの通知' });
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
  const path = `/events/${entry.eventId}`;
  const recorded = notices
    .getByRole('link', {
      name: `＋ 予定を登録しました · ${entry.title}`,
    })
    .and(notices.locator(`a[href="${path}"]`));
  await expect(recorded).toHaveAttribute('href', path);
  await assertRenderedContrast(recorded, 'team notification');
  const card = (id: string, title: string) =>
    page
      .getByRole('link', { name: title, exact: true })
      .and(page.locator(`a[href="/events/${id}"]`))
      .locator('xpath=ancestor::li[1]');
  const activeHint = card(openId, openTitle).getByText(
    /自分の子供の出欠未回答 1人.*乗合未回答 1人/,
  );
  await expect(activeHint).toBeVisible();
  await assertRenderedContrast(activeHint, 'my children reminder');
  const ended = card(closedId, closedTitle);
  await expect(ended).toBeVisible();
  await expect(ended.getByText(/自分の子供の/)).toHaveCount(0);
  await page.getByRole('button', { name: 'カレンダー', exact: true }).click();
  const day = page
    .getByRole('list', { name: '月間カレンダー' })
    .getByRole('link', {
      name: /^4日 \d+件 自分の子供に未回答あり$/,
    });
  await expect(day.getByText('◷ 未回答')).toBeVisible();
  await recorded.focus();
  await expect(recorded).toBeFocused();
  await recorded.press('Enter');
  await expect(
    page.getByRole('heading', { name: entry.title, exact: true }),
  ).toBeVisible();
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

  const testImages = await page.request.put('/api/lunch-menus/4/image', {
    headers: {
      Origin: new URL(page.url()).origin,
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

  const member = page
    .getByRole('listitem')
    .filter({ has: page.getByRole('heading', { name: /^架空 選手20/ }) });
  const attendance = member.getByRole('combobox', { name: '出欠' });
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
    for (const name of ['乗合', '弁当'])
      await expect(
        member.getByRole('combobox', { name, exact: true }),
      ).toBeDisabled();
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
