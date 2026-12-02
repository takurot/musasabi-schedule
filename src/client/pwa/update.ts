export type UpdateAction = { worker: ServiceWorker; waiting: boolean };
export type UpdateState = { action: UpdateAction | null; applying: boolean };

export function watchUpdates(
  container: ServiceWorkerContainer,
  publish: (state: UpdateState) => void,
  reload: () => void,
) {
  let registration: ServiceWorkerRegistration | undefined;
  let observed: ServiceWorker | null = null;
  let lastController = container.controller;
  let passive: ServiceWorker | null = null;
  let applying: ServiceWorker | null = null;
  let disposed = false;

  function refresh() {
    if (disposed) return;
    if (applying?.state === 'redundant') applying = null;
    const waiting = registration?.waiting;
    const nextObserved =
      applying ?? registration?.installing ?? waiting ?? null;
    if (observed !== nextObserved) {
      observed?.removeEventListener('statechange', refresh);
      observed = nextObserved;
      observed?.addEventListener('statechange', refresh);
    }
    const current = container.controller;
    let action: UpdateAction | null = null;
    if (current && !applying) {
      if (waiting?.state === 'installed' && waiting !== current)
        action = { worker: waiting, waiting: true };
      else if (passive === current)
        action = { worker: current, waiting: false };
    }
    publish({ action, applying: applying !== null });
  }

  function controllerChanged() {
    const next = container.controller;
    if (!next) {
      refresh();
      return;
    }
    if (next === lastController) return;
    // The waiting worker and controller share one ServiceWorker object per realm.
    const reloadHere = next === applying;
    passive = lastController && !reloadHere ? next : null;
    lastController = next;
    applying = null;
    refresh();
    if (reloadHere) reload();
  }

  function checkOnVisible() {
    if (document.visibilityState === 'visible')
      void registration?.update().catch(() => undefined);
  }

  container.addEventListener('controllerchange', controllerChanged);
  document.addEventListener('visibilitychange', checkOnVisible);
  void container
    .register('/sw.js', { updateViaCache: 'none' })
    .then((registered) => {
      if (disposed) return;
      registration = registered;
      registration.addEventListener('updatefound', refresh);
      refresh();
    })
    .catch(() => undefined);

  return {
    apply({ worker, waiting }: UpdateAction) {
      if (disposed || applying || !container.controller) return;
      if (worker === passive && worker === container.controller) {
        passive = null;
        refresh();
        reload();
        return;
      }
      if (
        waiting &&
        registration?.waiting === worker &&
        worker.state === 'installed'
      ) {
        applying = worker;
        try {
          worker.postMessage({ type: 'apply-update' });
        } catch {
          applying = null;
        }
      }
      refresh();
    },
    dispose() {
      disposed = true;
      container.removeEventListener('controllerchange', controllerChanged);
      document.removeEventListener('visibilitychange', checkOnVisible);
      registration?.removeEventListener('updatefound', refresh);
      observed?.removeEventListener('statechange', refresh);
    },
  };
}
