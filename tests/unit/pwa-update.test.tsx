// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/client/App';
import { watchUpdates } from '../../src/client/pwa/update';

class WorkerFixture extends EventTarget {
  readonly postMessage = vi.fn();
  constructor(public state: ServiceWorkerState) {
    super();
  }
  change(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
  }
}

class RegistrationFixture extends EventTarget {
  waiting: WorkerFixture | null = null;
  installing: WorkerFixture | null = null;
  readonly update = vi.fn(async () => this);
  found(worker: WorkerFixture) {
    this.installing = worker;
    this.dispatchEvent(new Event('updatefound'));
  }
  installed(worker: WorkerFixture) {
    this.installing = null;
    this.waiting = worker;
    worker.change('installed');
  }
}

class ContainerFixture extends EventTarget {
  readonly registration = new RegistrationFixture();
  readonly register = vi.fn(async () => this.registration);
  constructor(public controller: WorkerFixture | null = null) {
    super();
  }
  activate(worker: WorkerFixture) {
    this.registration.waiting = null;
    this.controller = worker;
    worker.change('activated');
    this.dispatchEvent(new Event('controllerchange'));
  }
  get serviceWorkers() {
    return this as unknown as ServiceWorkerContainer;
  }
}

const flush = async () => {
  await Promise.resolve();
};
const dispose: (() => void)[] = [];
function watch(container: ContainerFixture) {
  const report = vi.fn<Parameters<typeof watchUpdates>[1]>();
  const reload = vi.fn();
  const subscription = watchUpdates(container.serviceWorkers, report, reload);
  dispose.push(subscription.dispose);
  return { report, reload, ...subscription };
}

afterEach(() => {
  for (const teardown of dispose.splice(0)) teardown();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('registers once, keeps the first install silent and applies only after confirmation', async () => {
  const fixture = new ContainerFixture();
  const restore = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: fixture.serviceWorkers,
  });
  vi.stubEnv('PROD', true);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 503 })),
  );
  const host = document.createElement('section');
  document.body.appendChild(host);
  const root = createRoot(host);
  const dialogPrototype = HTMLDialogElement.prototype;
  const showModal = Object.getOwnPropertyDescriptor(
    dialogPrototype,
    'showModal',
  );
  if (!showModal)
    Object.defineProperties(dialogPrototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
  const click = (label: string) =>
    act(async () => {
      const button = [...document.querySelectorAll('button')].find(
        (node) => node.textContent?.trim() === label,
      );
      expect(button, label).toBeDefined();
      button!.click();
    });
  try {
    await act(async () => root.render(<App />));
    expect(fixture.register).toHaveBeenCalledExactlyOnceWith('/sw.js', {
      updateViaCache: 'none',
    });
    await act(async () => fixture.activate(new WorkerFixture('activating')));
    expect(host.textContent).not.toContain('アプリの更新があります');
    const waiting = new WorkerFixture('installing');
    await act(async () => {
      fixture.registration.found(waiting);
      fixture.registration.installed(waiting);
    });
    expect(host.textContent).toContain('アプリの更新があります');
    await click('更新して再読み込み');
    const warning = document.querySelector('[role=alertdialog]');
    expect(warning?.textContent).toContain('未保存の入力が失われます');
    await click('あとで');
    expect(waiting.postMessage).not.toHaveBeenCalled();
    await click('更新して再読み込み');
    await click('再読み込みする');
    expect(waiting.postMessage).toHaveBeenCalledExactlyOnceWith({
      type: 'apply-update',
    });
    expect(fixture.register).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    if (!showModal) {
      Reflect.deleteProperty(dialogPrototype, 'showModal');
      Reflect.deleteProperty(dialogPrototype, 'close');
    }
    if (restore) Object.defineProperty(navigator, 'serviceWorker', restore);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  }
});

it('observes waiting workers, applies only the chosen identity and reloads once on matching activation', async () => {
  const fixture = new ContainerFixture(new WorkerFixture('activated'));
  const { report, reload, apply } = watch(fixture);
  await flush();
  const first = new WorkerFixture('installing');
  fixture.registration.found(first);
  fixture.registration.installed(first);
  const chosen = report.mock.lastCall![0].action!;
  expect(chosen).toEqual({ worker: first, waiting: true });
  expect(first.postMessage).not.toHaveBeenCalled();
  const replacement = new WorkerFixture('installed');
  fixture.registration.waiting = replacement;
  first.change('redundant');
  apply(chosen);
  expect(first.postMessage).not.toHaveBeenCalled();
  expect(replacement.postMessage).not.toHaveBeenCalled();
  const current = report.mock.lastCall![0].action!;
  apply(current);
  expect(replacement.postMessage).toHaveBeenCalledExactlyOnceWith({
    type: 'apply-update',
  });
  expect(reload).not.toHaveBeenCalled();
  fixture.activate(replacement);
  fixture.dispatchEvent(new Event('controllerchange'));
  expect(reload).toHaveBeenCalledTimes(1);
});

it('does not auto-reload the passive tab or when a different worker becomes controller', async () => {
  const fixture = new ContainerFixture(new WorkerFixture('activated'));
  const pending = new WorkerFixture('installed');
  fixture.registration.waiting = pending;
  const { report, apply, reload } = watch(fixture);
  await flush();
  apply(report.mock.lastCall![0].action!);
  const other = new WorkerFixture('activating');
  fixture.activate(other);
  expect(reload).not.toHaveBeenCalled();
  const passive = report.mock.lastCall![0].action!;
  expect(passive).toEqual({ worker: other, waiting: false });
  apply(passive);
  apply(passive);
  expect(other.postMessage).not.toHaveBeenCalled();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('refreshes on visibility and cleans up on disposal even when offline', async () => {
  const fixture = new ContainerFixture(new WorkerFixture('activated'));
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  const remove = vi.spyOn(fixture, 'removeEventListener');
  const removeRegistration = vi.spyOn(
    fixture.registration,
    'removeEventListener',
  );
  const { report, dispose } = watch(fixture);
  await flush();
  const waiting = new WorkerFixture('installing');
  const removeWaiting = vi.spyOn(waiting, 'removeEventListener');
  fixture.registration.found(waiting);
  fixture.registration.update.mockRejectedValueOnce(new Error('offline'));
  visibility.mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  expect(fixture.registration.update).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  expect(fixture.registration.update).toHaveBeenCalledTimes(1);
  dispose();
  const reports = report.mock.calls.length;
  document.dispatchEvent(new Event('visibilitychange'));
  fixture.registration.installed(waiting);
  fixture.activate(waiting);
  expect(fixture.registration.update).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledTimes(reports);
  expect(remove).toHaveBeenCalledWith('controllerchange', expect.any(Function));
  expect(removeRegistration).toHaveBeenCalledWith(
    'updatefound',
    expect.any(Function),
  );
  expect(removeWaiting).toHaveBeenCalledWith(
    'statechange',
    expect.any(Function),
  );
});

it('tolerates rejected registration and disposal before registration completes', async () => {
  const failed = new ContainerFixture();
  failed.register.mockRejectedValueOnce(new Error('offline'));
  const nonregistered = watch(failed);
  await flush();
  expect(
    nonregistered.report.mock.calls.every(([state]) => state.action === null),
  ).toBe(true);
  const fixture = new ContainerFixture(new WorkerFixture('activated'));
  const attached = vi.spyOn(fixture.registration, 'addEventListener');
  const subscription = watch(fixture);
  subscription.dispose();
  await flush();
  expect(attached).not.toHaveBeenCalled();
});
