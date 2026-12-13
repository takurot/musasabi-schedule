import { expect, type Page } from '@playwright/test';
import type { z } from 'zod';
import type { createEventInput } from '../../src/shared/event-input';

export async function createEvent(
  page: Page,
  data: z.input<typeof createEventInput>,
) {
  const response = await page.request.post('/api/events', {
    headers: { Origin: new URL(page.url()).origin },
    data,
  });
  expect(response.status()).toBe(200);
  const result = (await response.json()) as { data: { id: string } };
  return result.data.id;
}
