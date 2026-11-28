import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { api, Rejected, type Session } from './api/client';
import { setActiveTeam } from './hooks/device-settings';
import { Login } from './pages/Login';
import { AdminSettings } from './pages/AdminSettings';
import { ManageEvent } from './pages/ManageEvent';
import { ManageMembers } from './pages/ManageMembers';
import { Theme } from '@astryxdesign/core/theme';
import { HStack } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
import { musasabiTheme } from './styles/musasabi.js';
import { Dashboard } from './pages/Dashboard';
import { Event } from './pages/Event';
import { readMode, rememberMode, Settings } from './pages/Settings';
import { validScheduleDate } from '../shared/jst';

export function App() {
  const [mode, setMode] = useState(readMode);
  const [session, setSession] = useState<Session | null>();
  const [unavailable, setUnavailable] = useState(false);
  const sessionChannel = useRef<BroadcastChannel | null>(null);
  const notifySessionChanged = () => sessionChannel.current?.postMessage(null);
  useEffect(() => {
    const channel =
      typeof window.BroadcastChannel === 'function'
        ? new BroadcastChannel('musasabi:session-changed')
        : null;
    sessionChannel.current = channel;
    let epoch = 0;
    const check = async () => {
      const id = ++epoch;
      try {
        const value = await api.me();
        if (epoch === id) {
          setActiveTeam(value.teamId);
          setSession(value);
          setUnavailable(false);
        }
      } catch (error) {
        if (epoch !== id) return;
        setSession(null);
        setUnavailable(
          !(error instanceof Rejected && error.code === 'UNAUTHORIZED'),
        );
      }
    };
    const invalidate = () => {
      setActiveTeam();
      ++epoch;
      setSession(null);
    };
    const recheck = () => {
      setActiveTeam();
      setSession(undefined);
      void check();
    };
    if (channel) channel.onmessage = recheck;
    const visibility = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) recheck();
    };
    void check();
    window.addEventListener('musasabi:unauthorized', invalidate);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      ++epoch;
      channel?.close();
      sessionChannel.current = null;
      window.removeEventListener('musasabi:unauthorized', invalidate);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  if (!session)
    return (
      <Theme theme={musasabiTheme} mode={mode}>
        {unavailable ? (
          <section role="alert">
            <Heading level={1}>ログイン状態を確認できません</Heading>
            <Button label="再読み込み" onClick={() => location.reload()} />
          </section>
        ) : session === undefined ? (
          <output aria-live="polite">ログイン状態を確認しています…</output>
        ) : (
          <Login
            onLogin={(value) => {
              if (location.pathname === '/login')
                history.replaceState(null, '', '/');
              setActiveTeam(value.teamId);
              setSession(value);
              notifySessionChanged();
            }}
          />
        )}
      </Theme>
    );
  const path = location.pathname;
  const edit = /^\/admin\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const match = /^\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const schedulePrefix = '/schedule/';
  const day = path.startsWith(schedulePrefix)
    ? path.slice(schedulePrefix.length)
    : undefined;
  const invalidDate = day !== undefined && !validScheduleDate(day);
  const summaryOnly =
    new URLSearchParams(location.search).get('view') === 'summary';
  const nav = [
    ['/', '予定'],
    [match ? match[0] : '/answers', '回答'],
    [match ? `${match[0]}?view=summary` : '/summary', '集計'],
    ['/account', '設定'],
  ];
  const current = match
    ? summaryOnly
      ? '集計'
      : '回答'
    : path === '/answers'
      ? '回答'
      : path === '/summary'
        ? '集計'
        : path === '/settings' || path === '/account'
          ? '設定'
          : '予定';
  return (
    <Theme theme={musasabiTheme} mode={mode}>
      <section className="min-h-screen bg-body text-primary">
        <header className="mx-auto max-w-6xl px-4 py-3">
          <HStack gap={2}>
            <Heading level={2}>musasabi</Heading>
            {session.role === 'admin' && (
              <a
                href="/admin/settings"
                className="flex min-h-tap items-center text-accent"
              >
                管理設定
              </a>
            )}
            <Button
              label="ログアウト"
              clickAction={async () => {
                setActiveTeam();
                setSession(undefined);
                try {
                  await api.logout();
                  setSession(null);
                } catch (error) {
                  setSession(null);
                  setUnavailable(
                    !(
                      error instanceof Rejected && error.code === 'UNAUTHORIZED'
                    ),
                  );
                } finally {
                  notifySessionChanged();
                }
              }}
            />
          </HStack>
        </header>
        <nav
          aria-label="メイン"
          className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-surface px-2 md:static md:border-y"
        >
          <HStack gap={1}>
            {nav.map(([href, label]) => (
              <a
                href={href}
                key={label}
                aria-current={label === current ? 'page' : undefined}
                className={`grid min-h-tap min-w-tap flex-1 place-items-center rounded-lg p-2 focus-visible:outline-2 focus-visible:outline-accent ${label === current ? 'font-bold text-accent' : 'text-primary'}`}
              >
                {label}
              </a>
            ))}
          </HStack>
        </nav>
        <section className="mx-auto max-w-6xl px-2 pb-20 pt-2 md:px-4 md:pb-4">
          {path.startsWith('/admin/') && session.role !== 'admin' ? (
            <Heading level={1}>管理権限が必要です</Heading>
          ) : path === '/admin/events/new' || edit ? (
            <ManageEvent id={path.endsWith('/new') ? undefined : edit?.[1]} />
          ) : path === '/admin/members' ? (
            <ManageMembers />
          ) : path === '/admin/settings' ? (
            session.role === 'admin' ? (
              <AdminSettings />
            ) : (
              <Heading level={1}>管理権限が必要です</Heading>
            )
          ) : match ? (
            <>
              {session.role === 'admin' && (
                <a
                  className="flex min-h-tap items-center text-accent"
                  href={`/admin/events/${match[1]}`}
                >
                  予定を編集
                </a>
              )}
              <Event
                id={match[1]}
                summaryOnly={summaryOnly}
                teamId={session.teamId}
              />
            </>
          ) : path === '/settings' || path === '/account' ? (
            <Settings
              mode={mode}
              teamId={session.teamId}
              onChange={(next) => {
                setMode(next);
                rememberMode(next);
              }}
            />
          ) : path === '/answers' || path === '/summary' ? (
            <>
              <Heading level={1}>予定を選んでください</Heading>
              <a href="/" className="flex min-h-tap items-center text-accent">
                月間予定を開く
              </a>
            </>
          ) : invalidDate ? (
            <section>
              <Heading level={1}>日付が正しくありません</Heading>
              <a href="/" className="flex min-h-tap items-center text-accent">
                月間予定に戻る
              </a>
            </section>
          ) : (
            <>
              {session.role === 'admin' && (
                <HStack gap={3} wrap="wrap">
                  <a
                    className="flex min-h-tap items-center text-accent"
                    href="/admin/events/new"
                  >
                    予定を登録
                  </a>
                  <a
                    className="flex min-h-tap items-center text-accent"
                    href="/admin/members"
                  >
                    選手管理
                  </a>
                </HStack>
              )}
              <Dashboard date={day} teamId={session.teamId} />
            </>
          )}
        </section>
      </section>
    </Theme>
  );
}
