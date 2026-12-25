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
  const [passwordChanged, setPasswordChanged] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const identity = useRef<Session | null | undefined>(undefined);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const epoch = useRef(0);
  const sessionAction = useRef(0);
  const signingOut = useRef(false);

  const update = useCallback((value: Session | null | undefined) => {
    identity.current = value;
    setActiveTeam(value?.teamId);
    setSession(value);
    if (value) setPasswordChanged(false);
  }, []);

  const invalidate = useCallback(() => {
    ++epoch.current;
    advanceSessionGeneration();
    update(null);
    setChecking(false);
    setUnavailable(false);
  }, [update]);

  useEffect(() => {
    const channel =
      typeof window.BroadcastChannel === 'function'
        ? new window.BroadcastChannel('musasabi:session-changed')
        : null;
    channelRef.current = channel;

    let foregroundEpoch: number | undefined;
    const check = async (
      kind: 'initial' | 'discard' | 'foreground' = 'initial',
    ) => {
      if (signingOut.current) return;
      const background = kind === 'foreground' && !!identity.current;
      if (background && foregroundEpoch === epoch.current) return;
      const requestEpoch = ++epoch.current;
      if (background) foregroundEpoch = requestEpoch;
      if (kind === 'discard') {
        advanceSessionGeneration();
        update(undefined);
      }
      if (!background) {
        setChecking(true);
        setUnavailable(false);
      }
      try {
        const value = await api.me();
        if (requestEpoch !== epoch.current) return;
        const previous = identity.current;
        if (
          previous &&
          (previous.teamId !== value.teamId ||
            previous.role !== value.role ||
            previous.personal !== value.personal)
        )
          advanceSessionGeneration();
        update(value);
        setChecking(false);
      } catch (error) {
        if (requestEpoch !== epoch.current) return;
        const failed = isUnavailable(error);
        if (background && failed) return;
        invalidate();
        setUnavailable(failed);
      } finally {
        if (foregroundEpoch === requestEpoch) foregroundEpoch = undefined;
      }
    };
    if (channel)
      channel.onmessage = () => {
        ++sessionAction.current;
        void check('discard');
      };
    const visibility = () => {
      if (document.visibilityState === 'visible') void check('foreground');
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void check('discard');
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
  }, [invalidate, update]);

  const signedIn = (value: Session) => {
    ++sessionAction.current;
    ++epoch.current;
    advanceSessionGeneration();
    update(value);
    setUnavailable(false);
    setChecking(false);
    channelRef.current?.postMessage(null);
  };

  const signOut = async () => {
    signingOut.current = true;
    ++sessionAction.current;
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

  const changePassword = async (
    accountId: string,
    current: string,
    next: string,
  ) => {
    const action = sessionAction.current;
    await api.changePersonalPassword(accountId, current, next);
    if (action !== sessionAction.current) return false;
    try {
      const value = await api.me();
      if (action === sessionAction.current && !identity.current) {
        ++epoch.current;
        advanceSessionGeneration();
        update(value);
        setUnavailable(false);
        setChecking(false);
      }
      return false;
    } catch (error) {
      if (isUnavailable(error)) throw error;
      if (action !== sessionAction.current) return false;
      invalidate();
      setPasswordChanged(true);
      channelRef.current?.postMessage(null);
      return true;
    }
  };

  return {
    session,
    checking,
    unavailable,
    signedIn,
    signOut,
    changePassword,
    passwordChanged,
  };
}
