import { useCallback, useEffect, useRef, useState } from 'react';
import {
  advanceSessionGeneration,
  api,
  Rejected,
  type Session,
} from '../api/client';
import { setActiveTeam } from './device-settings';

const isUnavailable = (error: unknown) =>
  !(error instanceof Rejected && error.code === 'UNAUTHORIZED');

export function useSession() {
  const [session, setSession] = useState<Session | null>();
  const [checking, setChecking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const identity = useRef<Session | null | undefined>(undefined);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const epoch = useRef(0);
  const signingOut = useRef(false);

  const update = useCallback((value: Session | null | undefined) => {
    identity.current = value;
    setActiveTeam(value?.teamId);
    setSession(value);
  }, []);

  useEffect(() => {
    const channel =
      typeof window.BroadcastChannel === 'function'
        ? new window.BroadcastChannel('musasabi:session-changed')
        : null;
    channelRef.current = channel;

    const invalidate = () => {
      ++epoch.current;
      advanceSessionGeneration();
      update(null);
      setChecking(false);
      setUnavailable(false);
    };

    const check = async (discard = false) => {
      if (signingOut.current) return;
      const requestEpoch = ++epoch.current;
      if (discard) {
        advanceSessionGeneration();
        update(undefined);
      }
      setChecking(true);
      setUnavailable(false);
      try {
        const value = await api.me();
        if (requestEpoch !== epoch.current) return;
        const previous = identity.current;
        if (
          previous &&
          (previous.teamId !== value.teamId || previous.role !== value.role)
        )
          advanceSessionGeneration();
        update(value);
        setChecking(false);
      } catch (error) {
        if (requestEpoch !== epoch.current) return;
        invalidate();
        setUnavailable(isUnavailable(error));
      }
    };
    if (channel) channel.onmessage = () => void check(true);
    const visibility = () => {
      if (document.visibilityState === 'visible') void check();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void check(true);
    };
    void check();
    window.addEventListener('musasabi:unauthorized', invalidate);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      ++epoch.current;
      channel?.close();
      channelRef.current = null;
      window.removeEventListener('musasabi:unauthorized', invalidate);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [update]);

  const signedIn = (value: Session) => {
    ++epoch.current;
    advanceSessionGeneration();
    update(value);
    setUnavailable(false);
    setChecking(false);
    channelRef.current?.postMessage(null);
  };

  const signOut = async () => {
    signingOut.current = true;
    ++epoch.current;
    advanceSessionGeneration();
    update(undefined);
    setChecking(true);
    try {
      await api.logout();
    } catch (error) {
      setUnavailable(isUnavailable(error));
    } finally {
      signingOut.current = false;
      update(null);
      setChecking(false);
      channelRef.current?.postMessage(null);
    }
  };

  return { session, checking, unavailable, signedIn, signOut };
}
