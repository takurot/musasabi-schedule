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
  const foregroundEpoch = useRef<number | undefined>(undefined);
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

  const check = useCallback(
    async (
      kind:
        | 'initial'
        | 'discard'
        | 'foreground'
        | 'refresh'
        | 'revoked' = 'initial',
    ) => {
      if (signingOut.current) return;
      const background =
        (kind === 'foreground' || kind === 'refresh') && !!identity.current;
      if (kind === 'foreground' && foregroundEpoch.current === epoch.current)
        return;
      const requestEpoch = ++epoch.current;
      if (background || kind === 'discard' || kind === 'revoked')
        foregroundEpoch.current = requestEpoch;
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
            previous.personal !== value.personal ||
            previous.accountId !== value.accountId)
        ) {
          ++sessionAction.current;
          advanceSessionGeneration();
        }
        update(value);
        setChecking(false);
        return 'active';
      } catch (error) {
        if (requestEpoch !== epoch.current) return;
        const failed = isUnavailable(error);
        if (background && failed) return;
        invalidate();
        setUnavailable(failed);
        return failed ? 'unavailable' : 'signed-out';
      } finally {
        if (foregroundEpoch.current === requestEpoch)
          foregroundEpoch.current = undefined;
      }
    },
    [invalidate, update],
  );

  useEffect(() => {
    const channel =
      typeof window.BroadcastChannel === 'function'
        ? new window.BroadcastChannel('musasabi:session-changed')
        : null;
    channelRef.current = channel;

    if (channel)
      channel.onmessage = (event) => {
        if (typeof event.data?.passwordAccountId === 'string') {
          if (event.data.passwordAccountId === identity.current?.accountId)
            void check('revoked');
          return;
        }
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
  }, [check, invalidate]);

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
    try {
      await api.changePersonalPassword(accountId, current, next);
    } catch (error) {
      if (!isUnavailable(error)) {
        const result = await check(
          action === sessionAction.current ? 'discard' : 'refresh',
        );
        if (result === 'active')
          throw new Rejected(
            'VERSION_CONFLICT',
            null,
            'ログイン状態が変わりました',
          );
      }
      throw error;
    }
    channelRef.current?.postMessage({ passwordAccountId: accountId });
    const result = await check(
      action === sessionAction.current
        ? 'discard'
        : identity.current?.accountId === accountId
          ? 'revoked'
          : 'refresh',
    );
    if (
      action !== sessionAction.current ||
      (result !== 'signed-out' && result !== 'unavailable')
    )
      return false;
    setPasswordChanged(true);
    return result === 'signed-out';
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
