import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import type {
  EventDetail,
  Participant,
  Summary as SummaryData,
} from '../../shared/schemas';
import { api } from '../api/client';
import { AnswerFilters } from '../components/AnswerFilters';
import { AnswerRow } from '../components/AnswerRow';
import { Summary } from '../components/Summary';
import { initialFilters, visibleRows } from '../hooks/filters';
import { SaveQueue } from '../hooks/saveQueue';
import { useResource } from '../hooks/useResource';
const load = async (id: string) => {
  const [event, answers, summary] = await Promise.all([
    api.event(id),
    api.participants(id),
    api.summary(id),
  ]);
  return { event, rows: answers.participants, summary };
};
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
}: {
  event: EventDetail;
  rows: Participant[];
  summary: SummaryData;
  summaryOnly: boolean;
}) {
  const [, render] = useState(0);
  const [summary, setSummary] = useState(initial);
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  const [filters, setFilters] = useState(initialFilters);
  const online = useOnline();
  async function refreshSummary() {
    const request = ++generation.current;
    setStale(true);
    try {
      const latest = await api.summary(event.id);
      if (request === generation.current) {
        setSummary(latest);
        setStale(false);
      }
    } catch {
      /* Keep the last confirmed summary marked as stale. */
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
            () => void refreshSummary(),
          ),
        ]),
      ),
  );
  const confirmed = Array.from(queues.values(), (q) => q.row);
  const visible = visibleRows(
    confirmed,
    filters,
    event.carpoolEnabled,
    event.lunchEnabled,
    (id) => queues.get(id)?.pinned ?? false,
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
            {event.eventDate} {event.startTime} {event.location}
          </Text>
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
          <Text>検証版では中止・終了・期限超過でも編集できます。</Text>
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
      <Summary data={summary} rows={confirmed} stale={stale} />
      {stale && (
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
            <ul className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
              {visible.map(({ memberId }) => {
                const queue = queues.get(memberId)!;
                return (
                  <AnswerRow
                    key={memberId}
                    queue={queue}
                    event={event}
                    online={online}
                    reload={async () => {
                      const [answers] = await Promise.all([
                        api.participants(event.id),
                        refreshSummary(),
                      ]);
                      const latest = answers.participants.find(
                        (r) => r.memberId === memberId,
                      );
                      if (!latest) throw new Error('Answer no longer visible');
                      queue.reconcile(latest);
                    }}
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
}: {
  id: string;
  summaryOnly: boolean;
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
          <Editor key={id} {...data} summaryOnly={summaryOnly} />
        ) : (
          <p role="status">回答を読み込み中…</p>
        )}
      </LayoutContent>
    </Layout>
  );
}
