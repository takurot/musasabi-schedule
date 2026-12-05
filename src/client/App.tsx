import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { api, type Session } from './api/client';
import { useResource } from './hooks/useResource';
import { useSession } from './hooks/use-session';
import { Login } from './pages/Login';
import { AdminSettings } from './pages/AdminSettings';
import { MyTeams } from './pages/Teams';
import { AuditLogs } from './pages/AuditLogs';
import { ManageEvent } from './pages/ManageEvent';
import { ManageMembers } from './pages/ManageMembers';
import { Theme } from '@astryxdesign/core/theme';
import { HStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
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
  return (
    <>
      {checking && verifying}
      <AuthenticatedContent
        key={`${session.teamId}:${session.role}:${!!session.personal}`}
        session={session}
        checking={checking}
        signedIn={signedIn}
        signOut={signOut}
        mode={mode}
        setMode={setMode}
      />
    </>
  );
}

function AuthenticatedContent({
  session,
  checking,
  signedIn,
  signOut,
  mode,
  setMode,
}: Pick<ReturnType<typeof useSession>, 'checking' | 'signedIn' | 'signOut'> & {
  session: Session;
  mode: Mode;
  setMode: (mode: Mode) => void;
}) {
  const teams = useResource(session.teamId, api.accountTeams);
  const active = teams.data?.teams.find(
    (team) => team.teamId === session.teamId && team.role === session.role,
  );
  const teamsFailed = teams.failed || (teams.data !== null && !active);
  const path = location.pathname;
  const edit = /^\/admin\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const match = /^\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const schedulePrefix = '/schedule/';
  const day = path.startsWith(schedulePrefix)
    ? path.slice(schedulePrefix.length)
    : undefined;
  const invalidDate = day !== undefined && !validScheduleDate(day);
  const admin = session.role === 'admin';
  const accountSettings =
    session.personal && (path === '/teams' || path === '/account/settings');
  const settings =
    ['/settings', '/account', '/admin/settings'].includes(path) ||
    (admin && accountSettings);
  const personalSettings = accountSettings && !admin;
  const current =
    settings || path.startsWith('/admin/')
      ? '設定'
      : personalSettings
        ? '個人設定'
        : '予定';
  const nav = [['/', '予定']];
  if (admin) nav.push(['/settings', '設定']);
  else if (session.personal) nav.push(['/account/settings', '個人設定']);
  const teamSettings = session.personal && (
    <MyTeams
      session={session}
      teams={active ? teams.data?.teams : undefined}
      failed={teamsFailed}
      retry={teams.retry}
      onSwitch={(value) => {
        history.replaceState(null, '', '/');
        signedIn(value);
      }}
    />
  );
  return (
    <section
      hidden={checking}
      inert={checking}
      className="min-h-screen bg-body text-primary"
    >
      <header
        role="banner"
        className="mx-auto max-w-6xl px-2 py-2 md:flex md:items-center md:justify-between md:gap-4 md:px-4"
      >
        <HStack gap={2} wrap="wrap" vAlign="center" className="min-w-0">
          <Heading level={2}>
            <a
              href="/"
              aria-label="musasabi、予定トップへ"
              className="flex min-h-tap items-center rounded-lg text-primary focus-visible:outline-2 focus-visible:outline-accent"
            >
              musasabi
            </a>
          </Heading>
          {active && (
            <Text className="min-w-0 max-w-full wrap-anywhere">
              {active.teamName}
            </Text>
          )}
          {teamsFailed && (
            <Button
              label="チーム名を再取得"
              variant="ghost"
              onClick={teams.retry}
            />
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
          <section className="grid gap-3">
            <Heading level={1}>弁当は予定から編集できます</Heading>
            <Text>
              月間予定から該当の予定を開き、「弁当を編集」を選んでください。
            </Text>
            <a href="/" className="flex min-h-tap items-center text-accent">
              月間予定に戻る
            </a>
          </section>
        ) : path === '/admin/audit-logs' ? (
          <AuditLogs />
        ) : settings ? (
          <AdminSettings
            personal={session.personal}
            teamId={session.teamId}
            teams={teamSettings}
          />
        ) : personalSettings ? (
          <section className="grid gap-4">
            <Heading level={1}>個人設定</Heading>
            {teamSettings}
          </section>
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
  );
}
