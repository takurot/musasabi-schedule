// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  advanceSessionGeneration,
  downloadCsv,
} from '../../src/client/api/client';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('discards a download whose session changed while receiving the file', async () => {
  let complete!: (blob: Blob) => void;
  const bytes = new Promise<Blob>((resolve) => {
    complete = resolve;
  });
  const response = new Response(null, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition':
        'attachment; filename="monthly-2026-12-summary.csv"',
    },
  });
  const read = vi.spyOn(response, 'blob').mockReturnValue(bytes);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
  const pending = downloadCsv('/reports/export?month=2026-12&type=summary');
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  advanceSessionGeneration();
  complete(new Blob(['架空データ']));
  await expect(pending).rejects.toThrow();
  expect(click).not.toHaveBeenCalled();
});

it('reports an expired current session without opening a file', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
  );
  const expired = vi.spyOn(window, 'dispatchEvent');
  await expect(
    downloadCsv('/events/demo/export?type=attendance'),
  ).rejects.toThrow();
  expect(expired).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'musasabi:unauthorized' }),
  );
});
