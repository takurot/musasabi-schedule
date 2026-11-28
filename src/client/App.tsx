import { useState } from 'react';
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
  const path = location.pathname;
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
    ['/settings', '設定'],
  ];
  const current = match
    ? summaryOnly
      ? '集計'
      : '回答'
    : path === '/answers'
      ? '回答'
      : path === '/summary'
        ? '集計'
        : path === '/settings'
          ? '設定'
          : '予定';
  return (
    <Theme theme={musasabiTheme} mode={mode}>
      <section className="min-h-screen bg-body text-primary">
        <header className="mx-auto max-w-6xl px-4 py-3">
          <Heading level={2}>musasabi</Heading>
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
          {match ? (
            <Event id={match[1]} summaryOnly={summaryOnly} />
          ) : path === '/settings' ? (
            <Settings
              mode={mode}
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
            <Dashboard date={day} />
          )}
        </section>
      </section>
    </Theme>
  );
}
