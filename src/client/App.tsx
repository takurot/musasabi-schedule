import {
  Component,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type SVGProps,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Icon } from '@astryxdesign/core/Icon';
import { api, type Session } from './api/client';
import { useResource } from './hooks/useResource';
import { useSession } from './hooks/use-session';
import { Login } from './pages/Login';
import { AdminSettings } from './pages/AdminSettings';
import { PersonalPasswordSettings } from './pages/PersonalPasswordSettings';
import { MyTeams } from './pages/Teams';
import { AuditLogs } from './pages/AuditLogs';
import { ManageEvent } from './pages/ManageEvent';
import { ManageMembers } from './pages/ManageMembers';
import { Theme } from '@astryxdesign/core/theme';
import { HStack, VStack } from '@astryxdesign/core/Layout';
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
import { scheduleReturn } from './lib/schedule-return';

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

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section role="alert" className="mx-auto max-w-6xl p-4">
        <VStack gap={3}>
          <Heading level={1}>画面を表示できませんでした</Heading>
          <HStack gap={3} wrap="wrap">
            <Button label="再読み込み" onClick={() => location.reload()} />
            <HomeLink />
          </HStack>
        </VStack>
      </section>
    );
  }
}

export function App() {
  const [mode, setMode] = useState(readMode);
  return (
    <Theme theme={musasabiTheme} mode={mode}>
      <AppErrorBoundary>
        <PwaUpdate />
        <AppContent mode={mode} setMode={setMode} />
      </AppErrorBoundary>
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
  const {
    session,
    checking,
    unavailable,
    signedIn,
    signOut,
    changePassword,
    passwordChanged,
  } = useSession();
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
            {passwordChanged && <Text>パスワードを変更しました。</Text>}
            <Button label="再読み込み" onClick={() => location.reload()} />
          </section>
        ) : session === undefined ? (
          verifying
        ) : (
          <Login
            passwordChanged={passwordChanged}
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
          key={`${session.teamId}:${session.role}:${session.accountId ?? ''}`}
          session={session}
          checking={checking}
          signedIn={signedIn}
          signOut={signOut}
          changePassword={async (accountId, current, next) => {
            if (await changePassword(accountId, current, next))
              history.replaceState(null, '', '/login');
          }}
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
  changePassword,
  mode,
  setMode,
}: Pick<ReturnType<typeof useSession>, 'checking' | 'signedIn' | 'signOut'> & {
  session: Session;
  changePassword: (
    accountId: string,
    current: string,
    next: string,
  ) => Promise<void>;
  mode: Mode;
  setMode: (mode: Mode) => void;
}) {
  const navigateHome = useHomeNavigation();
  const teams = useResource(session.teamId, api.accountTeams);
  const active = teams.data?.teams.find(
    (team) => team.teamId === session.teamId && team.role === session.role,
  );
  const teamsFailed = teams.failed || (teams.data !== null && !active);
  const atLogin = location.pathname === '/login';
  const path = atLogin ? '/' : location.pathname;
  useEffect(() => {
    if (atLogin) {
      history.replaceState(
        history.state,
        '',
        `/${location.search}${location.hash}`,
      );
    }
  }, [atLogin]);
  const edit = /^\/admin\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const match = /^\/events\/([A-Za-z0-9_-]+)$/.exec(path);
  const monthlyReturn = match
    ? scheduleReturn(new URLSearchParams(location.search))
    : undefined;
  const day = /^\/schedule\/([^/]*)$/.exec(path)?.[1];
  const invalidDate = day !== undefined && !validScheduleDate(day);
  const admin = session.role === 'admin';
  const accountSettings =
    session.personal && (path === '/teams' || path === '/account/settings');
  const settings =
    ['/settings', '/account', '/admin/settings'].includes(path) ||
    (admin && accountSettings);
  const adminPage =
    settings ||
    edit !== null ||
    ['/admin/members', '/admin/lunch-menus', '/admin/audit-logs'].includes(
      path,
    );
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
  const accountId = session.accountId;
  const passwordSettings = session.personal && accountId && (
    <PersonalPasswordSettings
      key={accountId}
      changePassword={(current, next) =>
        changePassword(accountId, current, next)
      }
    />
  );
  const subpage =
    path === '/help' ? (
      <Help />
    ) : adminPage && !admin ? (
      <Heading level={1}>管理権限が必要です</Heading>
    ) : edit ? (
      <ManageEvent id={edit[1] === 'new' ? undefined : edit[1]} />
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
        passwordSettings={passwordSettings}
      />
    ) : personalSettings ? (
      <section className="grid gap-4">
        <Heading level={1}>個人設定</Heading>
        {teamSettings}
        {passwordSettings}
      </section>
    ) : path === '/reports' ? (
      <MonthlyReport canExport={admin} />
    ) : match ? (
      <Event id={match[1]} canExport={admin} />
    ) : path === '/answers' || path === '/summary' ? (
      <VStack gap={2}>
        <Heading level={1}>予定を選んでください</Heading>
        <Text as="p">
          月間予定から、回答や日付別集計を見たい予定を開いてください。
        </Text>
      </VStack>
    ) : invalidDate ? (
      <Heading level={1}>日付が正しくありません</Heading>
    ) : path === '/' || day !== undefined ? null : (
      <Heading level={1}>404 ページが見つかりません</Heading>
    );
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
            {monthlyReturn ? (
              <HomeLink href={`/?${monthlyReturn}`} label="戻る" />
            ) : (
              <HomeLink />
            )}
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
