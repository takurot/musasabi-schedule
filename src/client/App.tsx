import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { useSession } from './hooks/use-session';
import { Login } from './pages/Login';
import { AdminSettings } from './pages/AdminSettings';
import { MyTeams } from './pages/Teams';
import { AuditLogs } from './pages/AuditLogs';
import { ManageEvent } from './pages/ManageEvent';
import { ManageLunchMenus } from './pages/ManageLunchMenus';
import { ManageMembers } from './pages/ManageMembers';
import { Theme } from '@astryxdesign/core/theme';
import { HStack } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
import { musasabiTheme } from './styles/musasabi.js';
import { Dashboard } from './pages/Dashboard';
import { Event } from './pages/Event';
import { MonthlyReport } from './pages/MonthlyReport';
import {
  type Mode,
  readMode,
  rememberMode,
  ThemeMenu,
} from './components/ThemeMenu';
import { PwaUpdate } from './pwa/PwaUpdate';
import { validScheduleDate } from '../shared/jst';

export function App() {
  const [mode, setMode] = useState(readMode);
  return (
    <Theme theme={musasabiTheme} mode={mode}>
      <PwaUpdate />
      <AppContent mode={mode} setMode={setMode} />
    </Theme>
  );
}

function AppContent({
  mode,
  setMode,
}: {
  mode: Mode;
  setMode: (mode: Mode) => void;
}) {
  const { session, checking, unavailable, signedIn, signOut } = useSession();
  const verifying = (
    <output aria-live="polite">ログイン状態を確認しています…</output>
  );
  if (!session)
    return (
      <>
        {unavailable ? (
          <section role="alert">
            <Heading level={1}>ログイン状態を確認できません</Heading>
            <Button label="再読み込み" onClick={() => location.reload()} />
          </section>
        ) : session === undefined ? (
          verifying
        ) : (
          <Login
            onLogin={(value) => {
              if (location.pathname === '/login')
                history.replaceState(null, '', '/');
              signedIn(value);
            }}
          />
        )}
      </>
    );
  const path = location.pathname;
  const edit = /^\/admin\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const match = /^\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const schedulePrefix = '/schedule/';
  const day = path.startsWith(schedulePrefix)
    ? path.slice(schedulePrefix.length)
    : undefined;
  const invalidDate = day !== undefined && !validScheduleDate(day);
  const admin = session.role === 'admin';
  const settings = ['/settings', '/account', '/admin/settings'].includes(path);
  const current = settings || path.startsWith('/admin/') ? '設定' : '予定';
  const nav = admin
    ? [
        ['/', '予定'],
        ['/settings', '設定'],
      ]
    : [['/', '予定']];
  return (
    <>
      {checking && verifying}
      <section
        key={`${session.teamId}:${session.role}`}
        hidden={checking}
        inert={checking}
        className="min-h-screen bg-body text-primary"
      >
        <header className="mx-auto max-w-6xl px-4 py-2 md:flex md:items-center md:justify-between md:gap-4">
          <HStack gap={2} wrap="wrap">
            <Heading level={2}>musasabi</Heading>
            {session.personal && (
              <a
                href="/teams"
                aria-current={path === '/teams' ? 'page' : undefined}
                className="flex min-h-tap items-center text-accent focus-visible:outline-2 focus-visible:outline-accent"
              >
                所属チーム
              </a>
            )}
            <Button label="ログアウト" variant="ghost" clickAction={signOut} />
          </HStack>
          <nav
            aria-label="メイン"
            className="border-y border-border bg-surface md:border-0"
          >
            <HStack gap={1} wrap="wrap">
              {nav.map(([href, label]) => (
                <a
                  href={href}
                  key={label}
                  aria-current={label === current ? 'page' : undefined}
                  className={`grid min-h-tap min-w-tap place-items-center rounded-lg px-3 focus-visible:outline-2 focus-visible:outline-accent ${label === current ? 'font-bold text-accent' : 'text-primary'}`}
                >
                  {label}
                </a>
              ))}
              <ThemeMenu
                mode={mode}
                onChange={(next) => {
                  setMode(next);
                  rememberMode(next);
                }}
              />
            </HStack>
          </nav>
        </header>
        <section className="mx-auto max-w-6xl px-2 pb-4 md:px-4">
          {(settings || path.startsWith('/admin/')) && !admin ? (
            <section>
              <Heading level={1}>管理権限が必要です</Heading>
              <a href="/" className="flex min-h-tap items-center text-accent">
                月間予定に戻る
              </a>
            </section>
          ) : path === '/admin/events/new' || edit ? (
            <ManageEvent id={path.endsWith('/new') ? undefined : edit?.[1]} />
          ) : path === '/admin/members' ? (
            <ManageMembers />
          ) : path === '/admin/lunch-menus' ? (
            <ManageLunchMenus />
          ) : path === '/admin/audit-logs' ? (
            <AuditLogs />
          ) : settings ? (
            <AdminSettings
              personal={session.personal}
              teamId={session.teamId}
            />
          ) : path === '/teams' && session.personal ? (
            <MyTeams
              session={session}
              onSwitch={(value) => {
                history.replaceState(null, '', '/');
                signedIn(value);
              }}
            />
          ) : path === '/reports' ? (
            <MonthlyReport canExport={admin} />
          ) : match ? (
            <Event id={match[1]} teamId={session.teamId} canExport={admin} />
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
            <Dashboard date={day} teamId={session.teamId} canManage={admin} />
          )}
        </section>
      </section>
    </>
  );
}
