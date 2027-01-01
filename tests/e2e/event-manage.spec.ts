import { createEvent } from './create-event';
import { fixtureSuffix } from './fixture-name';
import { assertRenderedContrast } from './contrast';
import { e2eNow } from './clock';
import { login } from './login';
import { devices, expect, test } from '@playwright/test';

test('v0.5.2 displays event metadata and keeps an unsaved admin draft', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await login(page);
  const title = `架空大会 ${fixtureSuffix(info)}`;
  const id = await createEvent(page, {
    title,
    eventType: 'tournament',
    eventDate: '2026-12-09',
    targetType: 'all',
    opponent: '架空クラブ',
    mapUrl: 'https://example.com/field',
    description: '集合は正門\n持ち物は水筒',
  });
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
  await expect(page).toHaveURL(new RegExp(`/events/${id}\\?`));
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});

test('#214 keeps weekday columns and event links on narrow screens', async ({
  page,
}, info) => {
  await login(page);
  const month = info.project.name === 'desktop' ? '2027-05' : '2026-08';
  const ids: string[] = [];
  const origin = new URL(page.url()).origin;
  const create = async (day: string, suffix: string) => {
    const id = await createEvent(page, {
      title: `架空カレンダー ${fixtureSuffix(info)} ${suffix}`,
      eventType: 'practice',
      eventDate: `${month}-${day}`,
      targetType: 'all',
    });
    ids.push(id);
    return id;
  };
  try {
    const first = await create('01', 'first');
    await create('02', 'second');
    await create('02', 'third');

    const openCalendar = async () => {
      await page.goto(`/?month=${month}`);
      await page
        .getByRole('button', { name: 'カレンダー', exact: true })
        .click();
    };
    await openCalendar();
    const calendar = page.getByRole('list', { name: '月間カレンダー' });
    const weekdays = ['日', '月', '火', '水', '木', '金', '土'].map((day) =>
      calendar
        .getByRole('listitem', { includeHidden: true })
        .filter({ hasText: new RegExp(`^${day}$`) }),
    );
    const one = calendar.getByRole('link', { name: '1日 1件', exact: true });
    const two = calendar.getByRole('link', { name: '2日 2件', exact: true });
    const bounds = async (element: typeof one) => {
      await expect(element).toBeVisible();
      const box = await element.boundingBox();
      if (!box) throw new Error('Expected a visible calendar cell');
      return box;
    };

    for (const width of [320, 360, 390, 416, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const headers = await Promise.all(weekdays.map(bounds));
      const firstDay = await bounds(one);
      const secondDay = await bounds(two);
      expect(new Set(headers.map(({ y }) => y)).size).toBe(1);
      expect(headers.map(({ x }) => x)).toEqual(
        headers.map(({ x }) => x).sort((a, b) => a - b),
      );
      expect(firstDay.x).toBeCloseTo(headers[6].x);
      expect(secondDay.x).toBeCloseTo(headers[0].x);
      expect(secondDay.y).toBeGreaterThan(firstDay.y);
      expect(firstDay.width).toBeLessThanOrEqual(headers[6].width);
      expect(secondDay.width).toBeLessThanOrEqual(headers[0].width);
      expect(firstDay.width).toBeGreaterThanOrEqual(44);
      expect(secondDay.width).toBeGreaterThanOrEqual(44);
      expect(firstDay.height).toBeGreaterThanOrEqual(44);
      expect(secondDay.height).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    }
    await page.setViewportSize({ width: 320, height: 900 });
    await one.click();
    await expect(page).toHaveURL(new RegExp(`/events/${first}(?:\\?|$)`));
    await openCalendar();
    await two.click();
    await expect(page).toHaveURL(new RegExp(`/schedule/${month}-02(?:\\?|$)`));
  } finally {
    for (const id of ids) {
      const removed = await page.request.delete(`/api/events/${id}`, {
        headers: { Origin: origin },
      });
      expect(removed.ok()).toBe(true);
    }
  }
});

test('#214 validates the recurrence end date before saving', async ({
  page,
}, info) => {
  await login(page);
  await page.goto('/admin/events/new');
  const title = `架空の終了日検証 ${fixtureSuffix(info)}`;
  await page.getByLabel('予定名').fill(title);
  const start = page.getByLabel('開催日');
  await start.fill('2027-07-03');
  await page.getByRole('radio', { name: '毎週', exact: true }).click();
  await page.getByRole('checkbox', { name: '土曜日' }).check();
  const end = page.getByLabel('繰り返し終了日');
  const save = page.getByRole('button', { name: '予定を保存' });
  await expect(end).toHaveAttribute('type', 'date');
  await save.click();
  await expect(
    page.getByRole('alert').filter({
      hasText: '繰り返しの曜日と終了日を確認してください。',
    }),
  ).toBeVisible();
  await end.fill('2027-07-17');
  await start.fill('2027-07-24');
  for (const invalidEnd of ['2027-07-17', '2028-07-25']) {
    await end.fill(invalidEnd);
    const rejected = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/events',
    );
    await save.click();
    expect((await rejected).status()).toBe(422);
    await expect(
      page.getByRole('alert').filter({ hasText: '確認' }),
    ).toBeVisible();
  }
  await end.fill('2027-07-24');
  const created = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/events',
  );
  await save.click();
  expect((await created).postDataJSON().recurrence.endDate).toBe('2027-07-24');
  await expect(
    page.getByRole('heading', { name: title, exact: true }),
  ).toBeVisible();

  await page.goto('/admin/events/new');
  await page.getByLabel('予定名').fill(`${title} 単発`);
  await start.fill('2027-07-24');
  await page.getByRole('radio', { name: '毎週', exact: true }).click();
  await end.fill('2027-07-31');
  await page.getByRole('radio', { name: '繰り返さない', exact: true }).click();
  await expect(end).toHaveCount(0);
  const single = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/events',
  );
  await save.click();
  expect((await single).postDataJSON()).not.toHaveProperty('recurrence');
  await expect(
    page.getByRole('heading', { name: `${title} 単発`, exact: true }),
  ).toBeVisible();
});

for (const scenario of [
  {
    frequency: '隔週',
    weekday: '日曜日',
    start: '2027-06-06',
    end: '2027-06-30',
    months: ['2027-06'],
    dates: ['2027-06-06', '2027-06-20'],
  },
  {
    frequency: '毎月（同じ順番の曜日）',
    weekday: '木曜日',
    start: '2027-04-29',
    end: '2027-07-29',
    months: ['2027-04', '2027-05', '2027-06', '2027-07'],
    dates: ['2027-04-29', '2027-07-29'],
  },
]) {
  test(`#214 registers ${scenario.frequency} events through the date field`, async ({
    page,
  }, info) => {
    await login(page);
    await page.goto('/admin/events/new');
    const title = `架空の${scenario.frequency} ${fixtureSuffix(info)}`;
    await page.getByLabel('予定名').fill(title);
    await page.getByLabel('開催日').fill(scenario.start);
    await page
      .getByRole('radio', { name: scenario.frequency, exact: true })
      .click();
    await page.getByRole('checkbox', { name: scenario.weekday }).check();
    await page.getByLabel('繰り返し終了日').fill(scenario.end);
    await page.getByRole('button', { name: '予定を保存' }).click();
    await expect(
      page.getByRole('heading', { name: title, exact: true }),
    ).toBeVisible();

    const dates: string[] = [];
    for (const month of scenario.months) {
      const response = await page.request.get(`/api/events?month=${month}`);
      expect(response.ok()).toBe(true);
      const { data } = (await response.json()) as {
        data: { events: { eventDate: string; title: string }[] };
      };
      dates.push(
        ...data.events
          .filter((event) => event.title === title)
          .map((event) => event.eventDate),
      );
    }
    expect(dates.sort()).toEqual(scenario.dates);
  });
}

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

test('NTF-001 retains the notification API without requesting it from schedules', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date(e2eNow));
  await page.emulateMedia({
    colorScheme: info.project.name === 'mobile' ? 'dark' : 'light',
  });
  await login(page);
  const create = (title: string, responseDeadline: string) =>
    createEvent(page, {
      title,
      eventType: 'practice',
      eventDate: '2026-12-04',
      responseDeadline,
      targetType: 'members',
      targetFilter: ['demo-member-01', 'demo-member-02'],
    });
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
      .and(page.locator(`a[href^="/events/${id}?"]`))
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
  await expect(openLink).toHaveAttribute(
    'href',
    new RegExp(`^/events/${openId}\\?`),
  );
  await assertRenderedContrast(openLink, 'schedule link');
  await openLink.focus();
  await expect(openLink).toBeFocused();
  await openLink.press('Enter');
  await expect(
    page.getByRole('heading', { name: openTitle, exact: true }),
  ).toBeVisible();
  expect(notificationRequests).toEqual([]);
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
  const id = await createEvent(page, {
    title,
    eventType: 'practice',
    eventDate: '2027-02-12',
    targetType: 'members',
    targetFilter: ['demo-member-01'],
  });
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

test('#224 highlights schedule dates in both views and themes', async ({
  page,
}, info) => {
  await page.clock.setFixedTime(new Date('2026-09-20T15:00:00Z'));
  await login(page);
  for (const day of [19, 20, 21, 22, 24]) {
    await createEvent(page, {
      title: `架空の祝日確認 ${fixtureSuffix(info)} ${day}`,
      eventType: 'practice',
      eventDate: `2026-09-${day}`,
      targetType: 'all',
    });
  }
  const headings = [19, 20, 21, 22, 24].map((day) =>
    page.getByRole('heading', { level: 2, name: new RegExp(`^9月${day}日`) }),
  );
  const cell = (date: string) =>
    page
      .getByRole('list', { name: '月間カレンダー' })
      .locator(`time[datetime="${date}"]`)
      .locator('..');
  const calendar = page.getByRole('button', {
    name: 'カレンダー',
    exact: true,
  });
  const list = page.getByRole('button', { name: '一覧', exact: true });
  await page.goto('/?month=2026-09');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await list.click();
    const [blue, pink, green, neutral] =
      colorScheme === 'light'
        ? [
            'rgb(232, 242, 252)',
            'rgb(252, 236, 241)',
            'rgb(230, 245, 233)',
            'rgb(255, 255, 255)',
          ]
        : [
            'rgb(32, 50, 71)',
            'rgb(65, 42, 54)',
            'rgb(21, 53, 30)',
            'rgb(30, 30, 30)',
          ];
    const colors = [blue, pink, green, pink, neutral];
    for (const [index, heading] of headings.entries()) {
      await expect(heading).toHaveCSS('background-color', colors[index]);
      await assertRenderedContrast(
        heading,
        `${colorScheme} list date ${index}`,
      );
    }
    await expect(headings[2]).toHaveAttribute('aria-current', 'date');
    await expect(headings[2].getByText('今日', { exact: true })).toBeVisible();
    await expect(headings[3]).toContainText('祝日');

    await calendar.click();
    for (const [index, day] of [19, 20, 21, 22, 24].entries()) {
      const target = cell(`2026-09-${day}`);
      await expect(target).toHaveRole('link');
      await expect(target).toHaveCSS('background-color', colors[index]);
      await assertRenderedContrast(
        target,
        `${colorScheme} calendar date ${day}`,
      );
      await assertRenderedContrast(
        target.getByText(/^\d+件$/),
        `${colorScheme} calendar count ${day}`,
      );
    }
    await expect(cell('2026-09-21')).toHaveAttribute('aria-current', 'date');
    await expect(
      cell('2026-09-21').getByText('今日', { exact: true }),
    ).toBeVisible();
    await expect(cell('2026-09-22')).toHaveAccessibleName(/祝日/);
    await expect(cell('2026-09-23')).toHaveCSS('background-color', pink);
    await expect(cell('2026-09-23')).toContainText('祝');
  }

  for (const [month, holiday] of [
    ['2027-03', '2027-03-22'],
    ['2023-04', '2023-04-29'],
  ]) {
    await page.goto(`/?month=${month}`);
    await calendar.click();
    await expect(cell(holiday)).toHaveCSS(
      'background-color',
      'rgb(65, 42, 54)',
    );
  }
});

test('#224 moves the highlight at midnight JST without reopening the calendar', async ({
  page,
}) => {
  await login(page);
  await page.clock.install({ time: new Date('2027-05-09T14:59:00Z') });
  await page.clock.pauseAt(new Date('2027-05-09T14:59:30Z'));
  await page.goto('/?month=2027-05&view=calendar');
  const calendar = page.getByRole('list', { name: '月間カレンダー' });
  const sunday = calendar.locator('time[datetime="2027-05-09"]').locator('..');
  const monday = calendar.locator('time[datetime="2027-05-10"]').locator('..');
  await expect(sunday).toHaveAttribute('aria-current', 'date');

  await page.clock.fastForward(30_000);
  await expect(monday).toHaveAttribute('aria-current', 'date');
  await expect(sunday).not.toHaveAttribute('aria-current', 'date');
  await expect(monday.getByText('今日', { exact: true })).toBeVisible();
});

for (const role of ['admin', 'general'] as const) {
  test(`#218 restores monthly schedule navigation for ${role}`, async ({
    page,
    browser,
    baseURL,
  }, info) => {
    const setup = await browser.newPage({ baseURL });
    const ids: string[] = [];
    const title = `架空の2月練習 ${fixtureSuffix(info)}`;
    try {
      await login(setup);
      for (const [day, name] of [
        ['03', title],
        ['04', `${title} 午前`],
        ['04', `${title} 午後`],
      ]) {
        ids.push(
          await createEvent(setup, {
            title: name,
            eventDate: `2027-02-${day}`,
            eventType: 'practice',
            targetType: 'all',
          }),
        );
      }

      await page.clock.setFixedTime(new Date('2027-01-15T12:00:00+09:00'));
      await login(page, role);
      const month = page.getByRole('region', { name: '表示する月' });
      const kind = page.getByRole('combobox', { name: '予定種別' });
      const calendar = page.getByRole('button', {
        name: 'カレンダー',
        exact: true,
      });
      const list = page.getByRole('button', { name: '一覧', exact: true });
      const back = page.getByRole('link', { name: '戻る', exact: true });
      const single = page.getByRole('link', { name: '3日 1件', exact: true });
      const multiple = page.getByRole('link', { name: '4日 2件', exact: true });

      await expect(month).toContainText('2027年1月');
      await page.getByRole('button', { name: '翌月' }).click();
      await kind.selectOption('practice');
      const event = page.getByRole('link').filter({
        has: page.getByText(title, { exact: true }),
      });
      await event.click();
      await expect(
        page.getByRole('heading', { name: title, exact: true }),
      ).toBeVisible();
      await page.reload();
      await expect(back).toBeVisible();
      await back.click();
      await expect(month).toContainText('2027年2月');
      await expect(list).toHaveAttribute('aria-pressed', 'true');
      await expect(kind).toHaveValue('practice');
      await expect(event).toBeVisible();

      await calendar.click();
      await single.click();
      await back.click();
      await expect(month).toContainText('2027年2月');
      await expect(calendar).toHaveAttribute('aria-pressed', 'true');
      await expect(kind).toHaveValue('practice');

      await multiple.click();
      await back.click();
      await expect(month).toContainText('2027年2月');
      await expect(calendar).toHaveAttribute('aria-pressed', 'true');
      await expect(kind).toHaveValue('practice');

      for (const viaDay of [false, true]) {
        await multiple.click();
        await page
          .getByRole('link')
          .filter({ hasText: `${title} 午前` })
          .click();
        if (viaDay) {
          await page.getByRole('link', { name: '2月4日の予定に戻る' }).click();
          await expect(
            page.getByRole('heading', { name: '2月4日（木）の予定' }),
          ).toBeVisible();
        }
        await back.click();
        await expect(month).toContainText('2027年2月');
        await expect(calendar).toHaveAttribute('aria-pressed', 'true');
        await expect(kind).toHaveValue('practice');
      }

      await page.goto('/schedule/2027-02-04?type=practice');
      await page
        .getByRole('link', { name: 'ホームに戻る', exact: true })
        .click();
      await expect(month).toContainText('2027年2月');
      await expect(list).toHaveAttribute('aria-pressed', 'true');
      await expect(kind).toHaveValue('practice');

      await page.goto(`/events/${ids[0]}`);
      await page
        .getByRole('link', { name: 'ホームに戻る', exact: true })
        .click();
      await expect(month).toContainText('2027年1月');

      if (role === 'admin') {
        await page.goto(`/events/${ids[0]}`);
        await page.getByRole('link', { name: '予定を編集' }).click();
        await page.getByLabel('開催日').fill('2027-03-03');
        await page.getByRole('button', { name: '予定を保存' }).click();
        await back.click();
        await expect(month).toContainText('2027年3月');
        await expect(event).toBeVisible();

        await page.goto(
          '/schedule/2027-02-04?month=2027-03&type=practice&view=calendar',
        );
        await page
          .getByRole('link')
          .filter({ hasText: `${title} 午前` })
          .click();
        await page.getByRole('link', { name: '予定を編集' }).click();
        await page.getByLabel('予定名').fill(`${title} 午前変更`);
        await page.getByRole('button', { name: '予定を保存' }).click();
        await back.click();
        await expect(month).toContainText('2027年3月');
        await expect(calendar).toHaveAttribute('aria-pressed', 'true');
        await expect(kind).toHaveValue('practice');
      }
    } finally {
      for (const id of ids) {
        const removed = await setup.request.delete(`/api/events/${id}`, {
          headers: { Origin: new URL(setup.url()).origin },
        });
        expect(removed.ok()).toBe(true);
      }
      await setup.close();
    }
  });
}
