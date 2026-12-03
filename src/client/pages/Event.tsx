import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Card } from '@astryxdesign/core/Card';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import type {
  EventDetail,
  Participant,
  Summary as SummaryData,
} from '../../shared/schemas';
import { api, Rejected } from '../api/client';
import { AnswerFilters } from '../components/AnswerFilters';
import { AnswerRow } from '../components/AnswerRow';
import { Summary } from '../components/Summary';
import { EventDrivers } from '../components/EventDrivers';
import { initialFilters, visibleRows } from '../hooks/filters';
import { SaveQueue } from '../hooks/saveQueue';
import { useResource } from '../hooks/useResource';
import { preferredRows, readDevice } from '../hooks/device-settings';
import { formatLineShare } from '../lib/line-share';
import { eventKindLabels } from './Dashboard';
import type { LunchMenu } from '../../shared/lunch-menu';

const notFound = (error: unknown) =>
  error instanceof Rejected && error.code === 'NOT_FOUND';
const load = async (id: string) => {
  const [event, answers, summary] = await Promise.all([
    api.event(id),
    api.participants(id),
    api.summary(id),
  ]);
  return { event, rows: answers.participants, summary };
};
const loadMenus = (id: string) =>
  id ? api.eventLunchMenus(id) : Promise.resolve(null);

function MenuDetails({ menus }: { menus: LunchMenu[] }) {
  return (
    <ul className="grid gap-2">
      {menus.map((menu) => (
        <li key={menu.menuNumber}>
          <VStack gap={1}>
            <Text>{menu.name ?? `種類 ${menu.menuNumber}`}</Text>
            {menu.priceYen !== null && (
              <Text>{menu.priceYen.toLocaleString('ja-JP')} 円</Text>
            )}
            {!menu.enabled && (
              <Text className="text-schedule-warning">⦸ 注文停止</Text>
            )}
            {menu.description && <Text>{menu.description}</Text>}
            {menu.imageUrl && (
              <img
                src={menu.imageUrl}
                alt={`${menu.name ?? `種類 ${menu.menuNumber}`}の弁当`}
                loading="lazy"
                className="w-full max-w-sm rounded-lg"
              />
            )}
          </VStack>
        </li>
      ))}
    </ul>
  );
}
function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}
function Editor({
  event,
  rows,
  summary: initial,
  summaryOnly,
  teamId,
  manageDrivers,
  canExport,
}: {
  event: EventDetail;
  rows: Participant[];
  summary: SummaryData;
  summaryOnly: boolean;
  teamId?: string;
  manageDrivers?: boolean;
  canExport?: boolean;
}) {
  const [, render] = useState(0);
  const [summary, setSummary] = useState(initial);
  const [planVersion, setPlanVersion] = useState(0);
  const [freshness, setFreshness] = useState<'latest' | 'loading' | 'failed'>(
    'latest',
  );
  const [missing, setMissing] = useState<string[]>([]);
  const generation = useRef(0);
  const [filters, setFilters] = useState(initialFilters);
  const online = useOnline();
  const menuResource = useResource(
    event.lunchEnabled && !summaryOnly ? event.id : '',
    loadMenus,
  );
  const [refreshedMenus, setRefreshedMenus] =
    useState<Awaited<ReturnType<typeof api.eventLunchMenus>>>();
  const [menuConfirmation, setMenuConfirmation] = useState(false);
  const [menuRefresh, setMenuRefresh] = useState<
    'saving' | 'failed' | 'saved'
  >();
  const eventMenus = refreshedMenus ?? menuResource.data;
  const menuDetails =
    eventMenus?.menus.filter(
      (menu) =>
        menu.name ||
        menu.priceYen !== null ||
        menu.description ||
        menu.imageUrl ||
        !menu.enabled,
    ) ?? [];
  async function refreshSummary() {
    const request = ++generation.current;
    setFreshness('loading');
    try {
      const latest = await api.summary(event.id);
      if (request !== generation.current) return false;
      setSummary(latest);
      setFreshness('latest');
      return true;
    } catch (error) {
      if (request === generation.current) setFreshness('failed');
      if (notFound(error)) return null;
      return false;
    }
  }
  const [queues] = useState(
    () =>
      new Map(
        rows.map((row) => [
          row.memberId,
          new SaveQueue(
            row,
            async (patch) => {
              const saved = await api.save(event.id, row.memberId, patch);
              if (saved.eventId !== event.id)
                throw new Error('Unexpected event');
              return saved;
            },
            () => render((r) => r + 1),
            () => {
              if (manageDrivers) setPlanVersion((revision) => revision + 1);
              void refreshSummary();
            },
          ),
        ]),
      ),
  );
  const confirmed = Array.from(queues.values(), (q) => q.row).filter(
    (row) => !missing.includes(row.memberId),
  );
  async function recover(memberId: string, queue: SaveQueue) {
    function markMissing() {
      setMissing((prev) =>
        prev.includes(memberId) ? prev : [...prev, memberId],
      );
    }
    try {
      const answers = await api.participants(event.id);
      const latest = answers.participants.find(
        (row) => row.memberId === memberId,
      );
      const summaryResult = await refreshSummary();
      if (!latest || summaryResult === null) {
        markMissing();
        return;
      }
      if (!summaryResult) throw new Error('Summary readback not confirmed');
      queue.reconcile(latest);
    } catch (error) {
      if (!notFound(error)) throw error;
      markMissing();
      void refreshSummary();
    }
  }
  const awaitingReadback = [...queues.values()].some(
    (queue) =>
      queue.state === 'uncertain' && !missing.includes(queue.row.memberId),
  );
  const hasUnconfirmedChange = [...queues.values()].some(
    (queue) => queue.state === 'saving' || queue.state === 'conflict',
  );
  const shareText =
    online &&
    freshness === 'latest' &&
    !awaitingReadback &&
    !hasUnconfirmedChange
      ? formatLineShare(event, summary)
      : undefined;
  const visible = preferredRows(
    visibleRows(
      confirmed,
      filters,
      event.carpoolEnabled,
      event.lunchEnabled,
      (id) => queues.get(id)?.pinned ?? false,
    ),
    readDevice(teamId),
  );
  return (
    <VStack gap={4}>
      <a
        className="flex min-h-tap items-center text-accent focus-visible:outline-2 focus-visible:outline-accent"
        href="/"
      >
        月間予定に戻る
      </a>
      <Card>
        <VStack gap={2}>
          <Heading level={1}>{event.title}</Heading>
          <Text>
            {event.eventDate} {event.location}
          </Text>
          <Text>
            種別：{eventKindLabels[event.eventType] ?? event.eventType}
          </Text>
          <Text>集合：{event.meetingTime ?? '未設定'}</Text>
          <Text>開始：{event.startTime ?? '未設定'}</Text>
          <Text>終了：{event.endTime ?? '未設定'}</Text>
          {event.status === 'cancelled' && (
            <p className="bg-schedule-danger-surface p-2 text-schedule-danger">
              ⦸ 中止
            </p>
          )}
          {event.status === 'finished' && <Text>✓ 終了</Text>}
          {event.responseDeadline && (
            <Text>
              回答期限:{' '}
              {new Intl.DateTimeFormat('ja-JP', {
                timeZone: 'Asia/Tokyo',
                dateStyle: 'short',
                timeStyle: 'short',
              }).format(new Date(event.responseDeadline))}{' '}
              JST
            </Text>
          )}
          <Text>
            中止・終了・期限超過の場合、管理ログインだけが回答を訂正できます。
          </Text>
        </VStack>
      </Card>
      {!online && (
        <p
          role="status"
          className="bg-schedule-danger-surface p-2 text-schedule-danger"
        >
          ⦸ オフラインです。変更できません。
        </p>
      )}
      {manageDrivers && event.carpoolEnabled && (
        <EventDrivers
          eventId={event.id}
          online={online}
          planVersion={planVersion}
        />
      )}
      {event.lunchEnabled &&
        !summaryOnly &&
        (menuDetails.length > 0 ||
          eventMenus?.refreshAllowed ||
          menuResource.failed) && (
          <Card>
            <VStack gap={2}>
              <Heading level={2}>弁当メニュー</Heading>
              {menuDetails.length > 0 && <MenuDetails menus={menuDetails} />}
              {menuResource.failed && (
                <>
                  <p role="alert" className="text-schedule-danger">
                    ⚠ 弁当メニューを取得できませんでした
                  </p>
                  <Button
                    label="弁当メニューを再読み込み"
                    onClick={menuResource.retry}
                    isDisabled={!online}
                  />
                </>
              )}
              {!!eventMenus?.refreshAllowed && (
                <Button
                  label="弁当メニューを再取得"
                  onClick={() => setMenuConfirmation(true)}
                  isDisabled={
                    !online || menuRefresh === 'saving' || hasUnconfirmedChange
                  }
                />
              )}
              {menuRefresh === 'saved' && (
                <p role="status" className="text-schedule-success">
                  ✓ 弁当メニューを更新しました
                </p>
              )}
              {menuRefresh === 'failed' && (
                <p role="alert" className="text-schedule-danger">
                  ⚠ 弁当メニューを更新できませんでした
                </p>
              )}
              {menuConfirmation && (
                <AlertDialog
                  isOpen
                  onOpenChange={setMenuConfirmation}
                  title="最新の弁当メニューを反映しますか？"
                  description="回答と注文数は保持します。名称や価格は最新の設定に更新され、集計金額が変わることがあります。"
                  actionLabel="反映する"
                  cancelLabel="取り消す"
                  onAction={async () => {
                    setMenuConfirmation(false);
                    if (!online) return;
                    setMenuRefresh('saving');
                    try {
                      setRefreshedMenus(
                        await api.refreshEventLunchMenus(event.id),
                      );
                      setMenuRefresh('saved');
                      void refreshSummary();
                    } catch {
                      setMenuRefresh('failed');
                    }
                  }}
                />
              )}
            </VStack>
          </Card>
        )}
      <Summary
        data={summary}
        rows={confirmed}
        stale={freshness === 'failed'}
        shareText={shareText}
        canExport={canExport}
      />
      {freshness === 'loading' && <p role="status">集計を更新中…</p>}
      {freshness === 'latest' && (
        <p role="status">
          {awaitingReadback ? '集計は保存結果の確認待ちです' : '最新の集計'}
        </p>
      )}
      {freshness === 'failed' && (
        <Button
          label="集計を再取得"
          isDisabled={!online}
          onClick={() => void refreshSummary()}
        />
      )}
      {!summaryOnly && (
        <section>
          <VStack gap={3}>
            <Heading level={2}>回答一覧</Heading>
            <AnswerFilters
              value={filters}
              carpool={event.carpoolEnabled}
              lunch={event.lunchEnabled}
              onChange={setFilters}
            />
            {visible.length === 0 && (
              <Text>
                {confirmed.length
                  ? '絞り込み結果はありません'
                  : '対象者はいません'}
              </Text>
            )}
            {missing.map((id) => (
              <section
                role="alert"
                key={id}
                className="bg-schedule-danger-surface p-2 text-schedule-danger"
              >
                <p>回答対象が見つかりません：{queues.get(id)?.row.name}</p>
                <Button
                  label="対象外の回答を閉じる"
                  onClick={() => {
                    queues.delete(id);
                    setMissing((rows) =>
                      rows.filter((memberId) => memberId !== id),
                    );
                  }}
                />
              </section>
            ))}
            <ul className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
              {visible.map(({ memberId }) => {
                const queue = queues.get(memberId)!;
                return (
                  <AnswerRow
                    key={memberId}
                    queue={queue}
                    event={event}
                    menus={eventMenus?.menus}
                    online={online}
                    reload={() => recover(memberId, queue)}
                  />
                );
              })}
            </ul>
          </VStack>
        </section>
      )}
    </VStack>
  );
}
export function Event({
  id,
  summaryOnly,
  teamId,
  manageDrivers,
  canExport,
}: {
  id: string;
  summaryOnly: boolean;
  teamId?: string;
  manageDrivers?: boolean;
  canExport?: boolean;
}) {
  const { data, failed, retry } = useResource(id, load);
  return (
    <Layout>
      <LayoutContent>
        {failed ? (
          <section role="alert">
            <Text>予定を取得できませんでした</Text>
            <Button label="再試行" onClick={retry} />
          </section>
        ) : data ? (
          <Editor
            key={id}
            {...data}
            summaryOnly={summaryOnly}
            teamId={teamId}
            manageDrivers={manageDrivers}
            canExport={canExport}
          />
        ) : (
          <p role="status">回答を読み込み中…</p>
        )}
      </LayoutContent>
    </Layout>
  );
}
