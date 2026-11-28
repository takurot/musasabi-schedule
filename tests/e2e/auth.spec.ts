import { assertRenderedContrast } from './contrast';
import { expect, test } from '@playwright/test';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-023/036 ${colorScheme} real browser cookie and logout`, async ({
    page,
    context,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    await assertRenderedContrast(
      page.getByRole('heading', { name: 'ログイン' }),
      'login',
    );
    expect(await page.evaluate(() => isSecureContext)).toBe(true);
    expect((await page.request.get('/api/me')).status()).toBe(401);
    await page.getByLabel('ログイン名').fill('e2e-admin');
    await page.getByLabel(/^パスワード/).fill('synthetic e2e password');
    const login = page.waitForResponse((response) =>
      response.url().endsWith('/api/auth/login'),
    );
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    expect(await (await login).headerValue('set-cookie')).toMatch(
      /; Secure; HttpOnly; SameSite=Lax/,
    );
    expect(
      (await context.cookies()).find(
        (cookie) => cookie.name === '__Host-musasabi',
      ),
    ).toMatchObject({ secure: true, httpOnly: true, sameSite: 'Lax' });
    expect((await page.request.get('/api/me')).status()).toBe(200);
    await page.getByRole('button', { name: 'ログアウト' }).click();
    await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible();
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`TC-032 ${colorScheme} reports rejected login and lock without session`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme });
    await page.goto('/login');
    await page
      .getByLabel('ログイン名')
      .fill(`fixture-${info.project.name}-${colorScheme}`);
    for (let attempt = 1; attempt <= 5; attempt++) {
      await page.getByLabel(/^パスワード/).fill('unknown fixture password');
      const response = page.waitForResponse('**/api/auth/login');
      await page.getByRole('button', { name: 'ログイン', exact: true }).click();
      const result = await response;
      expect(result.status()).toBe(attempt === 5 ? 429 : 401);
      await expect(page.getByRole('alert')).toContainText(
        attempt === 5
          ? '時間をおいて再試行してください'
          : 'ログイン名またはパスワードが正しくありません',
      );
      if (attempt === 5)
        expect(await result.headerValue('Retry-After')).toBe('900');
    }
    expect((await page.request.get('/api/me')).status()).toBe(401);
  });
}
