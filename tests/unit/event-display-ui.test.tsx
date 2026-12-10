// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import {
  EventDuty,
  EventPhotoPreviews,
} from '../../src/client/components/EventDisplaySettings';

it('includes the stored surname even after it leaves the active roster', async () => {
  const host = document.createElement('section');
  document.body.appendChild(host);
  const root = createRoot(host);
  const save = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () =>
      root.render(
        <EventDuty
          surname="前田"
          options={['山田', '佐藤']}
          editable
          busy={false}
          onChange={save}
        />,
      ),
    );
    const select = host.querySelector('select')!;
    expect(select.value).toBe('前田');
    expect([...select.options].map((option) => option.value)).toEqual([
      '',
      '山田',
      '佐藤',
      '前田',
    ]);
    await act(async () => {
      select.value = '佐藤';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(save).toHaveBeenCalledWith('佐藤');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('omits an empty photo slot and renders one zoom trigger for the registered photo', async () => {
  const host = document.createElement('section');
  document.body.appendChild(host);
  const root = createRoot(host);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    await act(async () =>
      root.render(
        <EventPhotoPreviews
          photos={[
            {
              slot: 1,
              url: '/api/events/event/display/photos/1?v=fixture',
              revision: null,
            },
            { slot: 2, url: null, revision: null },
          ]}
        />,
      ),
    );
    expect(
      [...host.querySelectorAll('button[aria-haspopup=dialog]')].map((button) =>
        button.getAttribute('aria-label'),
      ),
    ).toEqual(['写真1を拡大']);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
