import { useRef, useState, type SVGProps } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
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
import { Help } from './pages/Help';
import { MonthlyReport } from './pages/MonthlyReport';
import {
  type Mode,
  readMode,
  rememberMode,
  ThemeMenu,
} from './components/ThemeMenu';
import {
  HomeLink,
  HomeNavigationContext,
  useHomeNavigation,
  type HomeNavigationGuard,
} from './components/HomeLink';
import { PwaUpdate } from './pwa/PwaUpdate';
import { validScheduleDate } from '../shared/jst';

function HomeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor">
      <path
        d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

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
  const homeGuard = useRef<HomeNavigationGuard>(null);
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
      <HomeNavigationContext value={homeGuard}>
        <AuthenticatedContent
          key={`${session.teamId}:${session.role}:${!!session.personal}`}
          session={session}
          checking={checking}
          signedIn={signedIn}
          signOut={signOut}
          mode={mode}
          setMode={setMode}
        />
      </HomeNavigationContext>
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
  const navigateHome = useHomeNavigation();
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
  const menuItems = [
    ...(admin
      ? [{ id: 'settings', label: '設定', href: '/settings' }]
      : session.personal
        ? [{ id: 'settings', label: '個人設定', href: '/account/settings' }]
        : []),
    { id: 'reports', label: '月間集計', href: '/reports' },
    { id: 'logout', label: 'ログアウト', onClick: signOut },
  ];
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
  const subpage =
    path === '/help' ? (
      <Help />
    ) : (settings || path.startsWith('/admin/')) && !admin ? (
      <Heading level={1}>管理権限が必要です</Heading>
    ) : path === '/admin/events/new' || edit ? (
      <ManageEvent id={path.endsWith('/new') ? undefined : edit?.[1]} />
    ) : path === '/admin/members' ? (
      <ManageMembers />
    ) : path === '/admin/lunch-menus' ? (
      <section className="grid gap-3">
        <Heading level={1}>弁当は予定から編集できます</Heading>
        <Text>
          月間予定から該当の予定を開き、「お弁当の選択肢」の鍵を解除してください。
        </Text>
      </section>
    ) : path === '/admin/audit-logs' ? (
      <AuditLogs />
    ) : settings ? (
      <AdminSettings
        personal={session.personal}
        teamId={session.teamId}
        teamName={active?.teamName}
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
      <Event id={match[1]} canExport={admin} />
    ) : path === '/answers' || path === '/summary' ? (
      <Heading level={1}>予定を選んでください</Heading>
    ) : invalidDate ? (
      <Heading level={1}>日付が正しくありません</Heading>
    ) : null;
  return (
    <section
      hidden={checking}
      inert={checking}
      className="min-h-screen bg-body text-primary"
    >
      <header
        role="banner"
        className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-2 py-2 md:px-4"
      >
        <Heading level={2}>
          <a
            href="/"
            aria-label="musasabi、予定トップへ"
            onClick={navigateHome}
            className="flex min-h-tap items-center rounded-lg text-primary focus-visible:outline-2 focus-visible:outline-accent"
          >
            musasabi
          </a>
        </Heading>
        <nav aria-label="メイン" className="bg-surface">
          <HStack gap={1} vAlign="center">
            <Button
              label="ホーム"
              href="/"
              onClick={navigateHome}
              aria-current={path === '/' ? 'page' : undefined}
              variant="ghost"
              isIconOnly
              icon={<Icon icon={HomeIcon} />}
              className="min-h-tap min-w-tap"
            />
            <ThemeMenu
              mode={mode}
              onChange={(next) => {
                setMode(next);
                rememberMode(next);
              }}
            />
            <Button
              label="ヘルプ"
              tooltip="ヘルプ"
              href="/help"
              onClick={navigateHome}
              aria-current={path === '/help' ? 'page' : undefined}
              variant={path === '/help' ? 'secondary' : 'ghost'}
              isIconOnly
              icon={
                <strong
                  aria-hidden="true"
                  className="grid size-5 place-items-center rounded-full border border-current text-xs leading-none"
                >
                  ?
                </strong>
              }
              className="min-h-tap min-w-tap"
            />
            <DropdownMenu
              alignment="end"
              hasChevron={false}
              menuWidth="max-content"
              button={{
                label: 'メニュー',
                tooltip: 'メニュー',
                isIconOnly: true,
                size: 'lg',
                icon: <Icon icon="menu" />,
              }}
              items={menuItems}
            />
          </HStack>
        </nav>
      </header>
      <section className="mx-auto max-w-6xl px-2 pb-4 md:px-4">
        {subpage ? (
          <>
            <HomeLink />
            {subpage}
          </>
        ) : (
          <Dashboard
            date={day}
            teamName={active?.teamName}
            teamNameFailed={teamsFailed}
            retryTeamName={teams.retry}
            canManage={admin}
          />
        )}
      </section>
    </section>
  );
}
