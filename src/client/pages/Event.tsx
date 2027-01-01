import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Button } from '@astryxdesign/core/Button';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { validScheduleDate } from '../../shared/jst';
import {
  eventMapUrl,
  eventTypeLabels,
  isEventType,
} from '../../shared/event-input';
import type { EventPhotoSlot } from '../../shared/event-display';
import type { LunchMenu } from '../../shared/lunch-menu';
import type {
  EventDetail,
  Participant,
  Summary as SummaryData,
} from '../../shared/schemas';
import { api, currentSessionGeneration, Rejected } from '../api/client';
import { AnswerFilters } from '../components/AnswerFilters';
import {
  answerColumns,
  answerRowGrid,
  AnswerRow,
} from '../components/AnswerRow';
import {
  EventDuty,
  EventLunchLock,
  EventPhotoEditor,
  EventPhotoPreviews,
} from '../components/EventDisplaySettings';
import { Summary } from '../components/Summary';
import { EventLunchDialog } from '../components/EventLunchDialog';
import { EventLunchSettings } from '../components/EventLunchSettings';
import {
  HomeNavigationContext,
  type HomeNavigationGuard,
} from '../components/HomeLink';
import { initialFilters, visibleRows } from '../hooks/filters';
import { SaveQueue } from '../hooks/saveQueue';
import { useResource } from '../hooks/useResource';
import { eventResponseState } from '../lib/event-response';
import { scheduleReturn } from '../lib/schedule-return';
import {
  PhotoPreparationError,
  prepareEventPhoto,
} from '../lib/event-photo-file';

const notFound = (error: unknown) =>
  error instanceof Rejected && error.code === 'NOT_FOUND';
type SummaryReadback =
  | { status: 'updated'; participants: Participant[] }
  | { status: 'missing' | 'failed' | 'superseded' };
type SummaryRequest = {
  result: Promise<SummaryReadback>;
  supersede: () => void;
};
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
function blockUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}
const responseLabels = {
  open: '受付中',
  deadline: '受付終了',
  finished: '終了',
  cancelled: '中止',
};

function MenuDetails({ menus }: { menus: LunchMenu[] }) {
  if (!menus.length) return <Text>注文できるお弁当はありません。</Text>;
  return (
    <ul className="divide-y divide-border">
      {menus.map((menu) => (
        <li key={menu.menuNumber} className="py-2">
          <VStack gap={1}>
            <HStack gap={2} wrap="wrap">
              <Text>
                {menu.menuNumber}番{menu.name ? `　${menu.name}` : ''}
              </Text>
              <Text>
                {menu.priceYen === null
                  ? '価格未定'
                  : `${menu.priceYen.toLocaleString('ja-JP')} 円`}
              </Text>
              {!menu.enabled && (
                <Text className="text-schedule-warning">注文停止</Text>
              )}
            </HStack>
            {menu.description && <Text>{menu.description}</Text>}
            {menu.imageUrl && (
              <img
                src={menu.imageUrl}
                alt={`${menu.name ?? `種類 ${menu.menuNumber}`}のお弁当`}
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
  canExport,
}: {
  event: EventDetail;
  rows: Participant[];
  summary: SummaryData;
  canExport?: boolean;
}) {
  const [, render] = useState(0);
  const [{ summary, participants: summaryRows }, setSummaryReadback] = useState(
    { summary: initial, participants: rows },
  );
  const [freshness, setFreshness] = useState<'latest' | 'loading' | 'failed'>(
    'latest',
  );
  const [missing, setMissing] = useState<string[]>([]);
  const [editing, setEditing] = useState<string>();
  const [dirtyRemarks, setDirtyRemarks] = useState(new Set<string>());
  const navigation = useContext(HomeNavigationContext);
  const [discardForHelp, setDiscardForHelp] = useState<() => void>();
  const [helpWaiting, setHelpWaiting] = useState(false);
  const [focusedMember, setFocusedMember] = useState<{
    id: string;
    attendance: Participant['attendance'];
  }>();
  const answersHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterOrderClose = useRef(false);
  const latestSummaryRequest = useRef<SummaryRequest>(null);
  const [filters, setFilters] = useState(initialFilters);
  const online = useOnline();
  const menuResource = useResource(
    event.lunchEnabled ? event.id : '',
    loadMenus,
  );
  const [menuReadback, setMenuReadback] =
    useState<Awaited<ReturnType<typeof api.eventLunchMenus>>>();
  const menuData = menuReadback ?? menuResource.data;
  const eventMenus = menuData?.menus;
  const menuRequestVersion = useRef(0);
  async function refreshMenuReadback() {
    if (!canExport || !event.lunchEnabled) return;
    const version = ++menuRequestVersion.current;
    try {
      const latest = await api.eventLunchMenus(event.id);
      if (version === menuRequestVersion.current) setMenuReadback(latest);
    } catch {
      // Existing confirmed settings remain usable; the write CAS still checks the server.
    }
  }
  const [menuLocked, setMenuLocked] = useState(true);
  const menuUnlocked = useRef(false);
  const [menuDirty, setMenuDirty] = useState(false);
  const [advancedLunch, setAdvancedLunch] = useState(false);
  const displayResource = useResource(event.id, api.eventDisplay, {
    retainOnRetry: true,
  });
  const [displayReadback, setDisplayReadback] =
    useState<Awaited<ReturnType<typeof api.eventDisplay>>>();
  const display = displayReadback ?? displayResource.data;
  const displayPending = useRef(false);
  const [displayBusy, setDisplayBusy] = useState(false);
  const [displayError, setDisplayError] = useState<string>();
  const [photoFeedback, setPhotoFeedback] = useState<{
    slot: EventPhotoSlot;
    error?: string;
  }>();
  const displayLifetime = useRef(0);
  useLayoutEffect(() => {
    const lifetime = displayLifetime.current;
    return () => {
      displayLifetime.current = lifetime + 1;
    };
  }, []);
  async function updateDisplay(
    write: (current: () => boolean) => Promise<unknown>,
    slot?: EventPhotoSlot,
  ) {
    if (displayPending.current || !online) return;
    const lifetime = displayLifetime.current;
    const session = currentSessionGeneration();
    const current = () =>
      lifetime === displayLifetime.current &&
      session === currentSessionGeneration();
    displayPending.current = true;
    setDisplayBusy(true);
    if (slot) setPhotoFeedback({ slot });
    else setDisplayError(undefined);
    let writeConfirmed = false;
    try {
      await write(current);
      if (!current()) return;
      writeConfirmed = true;
      const latest = await api.eventDisplay(event.id);
      if (current()) {
        setDisplayReadback(latest);
        if (slot) setPhotoFeedback(undefined);
      }
    } catch (error) {
      if (!current()) return;
      let message =
        '保存結果を確認できませんでした。最新の内容を確認してください。';
      if (error instanceof PhotoPreparationError) message = error.message;
      if (error instanceof Rejected) {
        message = error.message;
        if (error.code === 'VERSION_CONFLICT')
          message =
            'ほかの変更がありました。最新の内容を確認してから変更してください。';
        else if (slot && error.code === 'VALIDATION_ERROR')
          message =
            '画像を保存できませんでした。別のJPEGまたはPNGを選んでください。';
      }
      if (slot) {
        setPhotoFeedback({ slot, error: message });
        if (!(error instanceof PhotoPreparationError)) {
          try {
            const latest = await api.eventDisplay(event.id);
            if (current()) {
              setDisplayReadback(latest);
              if (writeConfirmed) setPhotoFeedback(undefined);
            }
          } catch {
            // Retain the last confirmed photo if the readback is unavailable.
          }
        }
      } else {
        setDisplayError(message);
        setDisplayReadback(undefined);
        displayResource.retry();
      }
    } finally {
      displayPending.current = false;
      if (lifetime === displayLifetime.current) setDisplayBusy(false);
    }
  }
  const params = new URLSearchParams(window.location.search);
  const day = params.get('day');
  const kind = params.get('kind');
  const dayContext = !!day && validScheduleDate(day);
  const monthlyReturn = scheduleReturn(params);
  const dayQuery = new URLSearchParams(monthlyReturn);
  if (!dayQuery.has('type') && kind && (kind === 'all' || isEventType(kind))) {
    dayQuery.set('type', kind);
  }
  const daySearch = dayQuery.toString();
  const editQuery = new URLSearchParams(monthlyReturn);
  if (dayContext) {
    editQuery.set('day', day);
    if (kind) editQuery.set('kind', kind);
  }
  const editSearch = editQuery.toString();
  const editPath = `/admin/events/${encodeURIComponent(event.id)}${editSearch ? `?${editSearch}` : ''}`;
  const response = eventResponseState(event, Date.now());

  useEffect(() => {
    const jump = () => {
      const query = new URLSearchParams(window.location.search);
      if (
        window.location.hash !== '#summary' &&
        query.get('view') !== 'summary'
      )
        return;
      const summary = document.getElementById('summary');
      summary?.scrollIntoView?.();
      summary?.focus({ preventScroll: true });
    };
    jump();
    window.addEventListener('hashchange', jump);
    window.addEventListener('popstate', jump);
    return () => {
      window.removeEventListener('hashchange', jump);
      window.removeEventListener('popstate', jump);
    };
  }, []);

  useEffect(() => {
    if (editing || !focusAfterOrderClose.current) return;
    focusAfterOrderClose.current = false;
    answersHeading.current?.focus();
  }, [editing]);

  function refreshSummary() {
    setFreshness('loading');
    let finish!: (result: SummaryReadback) => void;
    const request: SummaryRequest = {
      result: new Promise((resolve) => {
        finish = resolve;
      }),
      supersede: () => finish({ status: 'superseded' }),
    };
    // Release recovery from the old request even if it has not responded.
    latestSummaryRequest.current?.supersede();
    latestSummaryRequest.current = request;
    void Promise.all([api.summary(event.id), api.participants(event.id)]).then(
      ([latest, { participants }]) => {
        if (request !== latestSummaryRequest.current) return;
        setSummaryReadback({ summary: latest, participants });
        setFreshness('latest');
        finish({ status: 'updated', participants });
      },
      (error: unknown) => {
        if (request !== latestSummaryRequest.current) return;
        setFreshness('failed');
        finish({ status: notFound(error) ? 'missing' : 'failed' });
      },
    );
    return request;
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
              void refreshSummary();
              if (menuUnlocked.current) void refreshMenuReadback();
            },
          ),
        ]),
      ),
  );
  const confirmed = Array.from(queues.values(), (q) => q.row).filter(
    (row) => !missing.includes(row.memberId),
  );
  const visibleLunchNumbers = new Set(
    eventMenus
      ?.filter(({ enabled }) => enabled)
      .map(({ menuNumber }) => menuNumber),
  );
  // Use the same last confirmed aggregate as the summary cards while refreshing.
  summary.lunch?.byType.forEach((count, index) => {
    if (count > 0) visibleLunchNumbers.add(index + 1);
  });
  const visibleMenus = eventMenus?.filter(({ menuNumber }) =>
    visibleLunchNumbers.has(menuNumber),
  );
  const unavailableLunchFilter =
    visibleMenus !== undefined &&
    Number(filters.lunch) > 0 &&
    !visibleMenus.some(
      ({ menuNumber }) => String(menuNumber) === filters.lunch,
    );
  const currentFilters = unavailableLunchFilter
    ? { ...filters, lunch: 'all' }
    : filters;
  useEffect(() => {
    if (unavailableLunchFilter)
      setFilters((current) =>
        current.lunch === filters.lunch
          ? { ...current, lunch: 'all' }
          : current,
      );
  }, [unavailableLunchFilter, filters.lunch]);

  async function recover(memberId: string, queue: SaveQueue) {
    function markMissing() {
      setMissing((prev) =>
        prev.includes(memberId) ? prev : [...prev, memberId],
      );
      setEditing((current) => (current === memberId ? undefined : current));
      markRemarksDirty(memberId, false);
      setFocusedMember((current) =>
        current?.id === memberId ? undefined : current,
      );
      if (
        document
          .querySelector('dialog[open] [data-answer-dialog]')
          ?.getAttribute('data-answer-dialog') === memberId
      )
        focusAfterOrderClose.current = true;
      else if (answerOwnsFocus(memberId)) focusAnswers();
    }
    let request = refreshSummary();
    let readback = await request.result;
    while (
      latestSummaryRequest.current &&
      request !== latestSummaryRequest.current
    ) {
      request = latestSummaryRequest.current;
      readback = await request.result;
    }
    if (readback.status === 'missing') {
      markMissing();
      return;
    }
    if (readback.status !== 'updated')
      throw new Error('Summary readback not confirmed');
    const latest = readback.participants.find(
      (row) => row.memberId === memberId,
    );
    if (!latest) {
      markMissing();
      return;
    }
    queue.reconcile(latest);
  }

  function matchingRows(
    source: Participant[],
    pinned: (memberId: string) => boolean,
  ) {
    return visibleRows(
      source,
      currentFilters,
      event.carpoolEnabled,
      event.lunchEnabled,
      pinned,
    );
  }

  function focusAnswers() {
    answersHeading.current?.focus();
  }

  function answerOwnsFocus(memberId: string) {
    return (
      document.activeElement
        ?.closest('[data-answer-row]')
        ?.getAttribute('data-answer-row') === memberId
    );
  }

  function markRemarksDirty(memberId: string, dirty: boolean) {
    setDirtyRemarks((current) => {
      if (current.has(memberId) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(memberId);
      else next.delete(memberId);
      return next;
    });
  }

  function answerRemains(queue: SaveQueue) {
    return (
      queue.pinned ||
      dirtyRemarks.has(queue.row.memberId) ||
      matchingRows([queue.row], () => false).length > 0
    );
  }

  function restoreAnswerFocus(
    queue: SaveQueue,
    target: Pick<HTMLElement, 'focus'> | null,
  ) {
    if (answerRemains(queue)) target?.focus();
    else if (answerOwnsFocus(queue.row.memberId)) focusAnswers();
  }

  const awaitingReadback = [...queues.values()].some(
    (queue) =>
      queue.state === 'uncertain' && !missing.includes(queue.row.memberId),
  );
  const hasUnconfirmedChange = [...queues.values()].some(
    (queue) => queue.state === 'saving' || queue.state === 'conflict',
  );
  const answerSaving = [...queues.values()].some(
    (queue) => queue.state === 'saving',
  );
  const hasDirtyRemarks = dirtyRemarks.size > 0;
  const needsAnswerReadback = awaitingReadback || hasUnconfirmedChange;
  useEffect(() => {
    if (!answerSaving) setHelpWaiting(false);
  }, [answerSaving]);
  useEffect(() => {
    if (!navigation) return;
    const guard: HomeNavigationGuard = (navigate, pathname) => {
      if (pathname !== '/help' && !menuDirty && !displayBusy) return false;
      if ([...queues.values()].some((queue) => queue.state === 'saving')) {
        setHelpWaiting(true);
        return true;
      }
      if (
        !hasDirtyRemarks &&
        !menuDirty &&
        !displayBusy &&
        !needsAnswerReadback
      )
        return false;
      setDiscardForHelp(() => () => {
        window.removeEventListener('beforeunload', blockUnload);
        navigate();
      });
      return true;
    };
    navigation.current = guard;
    return () => {
      if (navigation.current === guard) navigation.current = null;
    };
  }, [
    navigation,
    queues,
    hasDirtyRemarks,
    menuDirty,
    displayBusy,
    needsAnswerReadback,
  ]);
  useEffect(() => {
    if (!hasDirtyRemarks && !menuDirty && !displayBusy && !needsAnswerReadback)
      return;
    window.addEventListener('beforeunload', blockUnload);
    return () => window.removeEventListener('beforeunload', blockUnload);
  }, [hasDirtyRemarks, menuDirty, displayBusy, needsAnswerReadback]);
  // Moving a focused select in the DOM can drop keyboard focus. Apply its
  // new position in attendance order when focus leaves the row.
  const visibleSource =
    filters.sort === 'attendance' && focusedMember
      ? confirmed.map((row) =>
          row.memberId === focusedMember.id
            ? { ...row, attendance: focusedMember.attendance }
            : row,
        )
      : confirmed;
  const visible = matchingRows(
    visibleSource,
    (id) =>
      id === editing ||
      dirtyRemarks.has(id) ||
      id === focusedMember?.id ||
      (queues.get(id)?.pinned ?? false),
  );

  const mapUrl = eventMapUrl.safeParse(event.mapUrl);

  return (
    <VStack gap={4}>
      {helpWaiting && answerSaving && (
        <Text as="p" role="status">
          回答の保存が終わってから、ヘルプを開いてください。
        </Text>
      )}
      <AlertDialog
        isOpen={!!discardForHelp}
        onOpenChange={(open) => {
          if (!open) setDiscardForHelp(undefined);
        }}
        title={
          hasDirtyRemarks || menuDirty
            ? '未保存の変更を破棄しますか？'
            : '回答を確認せずに移動しますか？'
        }
        description={
          hasDirtyRemarks || menuDirty
            ? '保存していない変更は失われます。'
            : '保存結果を確認していない変更があります。移動すると確認を終了します。'
        }
        actionLabel={hasDirtyRemarks || menuDirty ? '破棄する' : '移動する'}
        cancelLabel="編集を続ける"
        actionVariant="destructive"
        onAction={() => discardForHelp?.()}
      />
      {dayContext && (
        <a
          className="flex min-h-tap items-center text-accent focus-visible:outline-2 focus-visible:outline-accent"
          href={`/schedule/${day}${daySearch ? `?${daySearch}` : ''}`}
        >
          {`${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日の予定に戻る`}
        </a>
      )}
      <header>
        <VStack gap={1}>
          <HStack gap={2} wrap="wrap" justify="between">
            <Heading level={1} className="min-w-0 wrap-anywhere">
              {event.title}
            </Heading>
            {canExport && (
              <Button
                label="予定を編集"
                href={editPath}
                variant="secondary"
                className="min-h-tap"
              />
            )}
          </HStack>
          <HStack gap={2} wrap="wrap">
            <Text>{event.eventDate}</Text>
            <Text>集合：{event.meetingTime ?? '未設定'}</Text>
            <Text>開始：{event.startTime ?? '未設定'}</Text>
            {event.endTime && <Text>終了：{event.endTime}</Text>}
          </HStack>
          <HStack gap={2} wrap="wrap">
            <Text>
              種別：
              {isEventType(event.eventType)
                ? eventTypeLabels[event.eventType]
                : event.eventType}
            </Text>
            {event.location && (
              <Text className="min-w-0 wrap-anywhere">{event.location}</Text>
            )}
          </HStack>
          {event.opponent?.trim() && (
            <Text className="min-w-0 wrap-anywhere">
              対戦相手：{event.opponent}
            </Text>
          )}
          {event.description?.trim() && (
            <Text as="p" className="min-w-0 whitespace-pre-wrap wrap-anywhere">
              {event.description}
            </Text>
          )}
          {mapUrl.success && (
            <a
              href={mapUrl.data}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-h-tap w-fit items-center rounded-lg text-accent underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              地図を開く
            </a>
          )}
          {display && (
            <EventDuty
              surname={display.dutySurname}
              options={display.dutyOptions ?? []}
              editable={display.editableDuty}
              busy={
                !online ||
                displayBusy ||
                displayResource.pending ||
                displayResource.failed
              }
              onChange={(surname) =>
                void updateDisplay(() =>
                  api.writeEventDuty(event.id, surname, display.dutySurname),
                )
              }
            />
          )}
          {displayError && (
            <Text as="p" role="alert">
              {displayError}
            </Text>
          )}
          {displayResource.failed && (
            <Button
              label="当番・お弁当の写真を再取得"
              onClick={displayResource.retry}
              isDisabled={!online}
            />
          )}
          <HStack gap={2} wrap="wrap">
            <Text
              className={`whitespace-nowrap font-semibold ${response === 'open' ? 'text-schedule-success' : 'text-schedule-danger'}`}
            >
              {responseLabels[response]}
            </Text>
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
          </HStack>
          {response !== 'open' && (
            <Text type="supporting">管理者は回答を訂正できます。</Text>
          )}
        </VStack>
      </header>
      {!online && (
        <p
          role="status"
          className="bg-schedule-danger-surface p-2 text-schedule-danger"
        >
          ⦸ オフラインです。変更できません。
        </p>
      )}
      <section aria-labelledby="answers-title">
        <VStack gap={2}>
          <HStack gap={2} wrap="wrap">
            <Heading
              ref={answersHeading}
              level={2}
              id="answers-title"
              tabIndex={-1}
            >
              回答一覧
            </Heading>
            <Text type="supporting">
              {visible.length} / {confirmed.length}人
            </Text>
          </HStack>
          <AnswerFilters
            value={currentFilters}
            carpool={event.carpoolEnabled}
            lunch={event.lunchEnabled}
            menus={visibleMenus}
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
                  focusAnswers();
                }}
              />
            </section>
          ))}
          {visible.length > 0 && (
            <header
              className={`${answerRowGrid} ${answerColumns(event)} border border-transparent text-xs font-semibold text-secondary`}
            >
              <Text as="span" type="inherit">
                選手
              </Text>
              <Text as="span" type="inherit">
                出欠
              </Text>
              {event.carpoolEnabled && (
                <Text as="span" type="inherit">
                  乗合
                </Text>
              )}
              {event.lunchEnabled && (
                <Text as="span" type="inherit">
                  お弁当
                </Text>
              )}
              <Text as="span" type="inherit">
                備考
              </Text>
            </header>
          )}
          <ul
            role="list"
            className="divide-y divide-border rounded-lg border border-border bg-surface"
          >
            {visible.map(({ memberId }) => {
              const queue = queues.get(memberId)!;
              return (
                <AnswerRow
                  key={memberId}
                  queue={queue}
                  event={event}
                  menus={eventMenus}
                  lunchPhotos={
                    display && <EventPhotoPreviews photos={display.photos} />
                  }
                  online={online}
                  editing={editing === memberId}
                  onEdit={() => setEditing(memberId)}
                  onRemarksDirty={(dirty) => markRemarksDirty(memberId, dirty)}
                  onFocusChange={(focused) =>
                    setFocusedMember((current) => {
                      if (focused)
                        return current?.id === memberId
                          ? current
                          : { id: memberId, attendance: queue.row.attendance };
                      return current?.id === memberId ? undefined : current;
                    })
                  }
                  onDone={(target) => {
                    if (!target || !answerRemains(queue)) {
                      focusAfterOrderClose.current = true;
                      setFocusedMember((current) =>
                        current?.id === memberId ? undefined : current,
                      );
                    }
                    setEditing(undefined);
                  }}
                  onDismiss={(target) => restoreAnswerFocus(queue, target)}
                  reload={() => recover(memberId, queue)}
                />
              );
            })}
          </ul>
        </VStack>
      </section>
      {event.lunchEnabled && (
        <section aria-labelledby="lunch-title">
          <VStack gap={2}>
            <HStack gap={2} wrap="wrap" justify="between">
              <Heading level={2} id="lunch-title">
                お弁当の選択肢
              </Heading>
              {canExport &&
                (menuData?.editAllowed || display?.editablePhotos) && (
                  <EventLunchLock
                    locked={menuLocked}
                    onToggle={() => {
                      menuUnlocked.current = menuLocked;
                      setMenuLocked(!menuLocked);
                      if (menuLocked) void refreshMenuReadback();
                    }}
                  />
                )}
            </HStack>
            {display &&
              (display.editablePhotos ? (
                <EventPhotoEditor
                  photos={display.photos}
                  feedback={photoFeedback}
                  disabled={
                    menuLocked ||
                    !online ||
                    displayBusy ||
                    displayResource.pending ||
                    displayResource.failed
                  }
                  onChange={(photo, file) =>
                    void updateDisplay(async (current) => {
                      const prepared = file && (await prepareEventPhoto(file));
                      if (!current()) return;
                      await api.writeEventPhoto(
                        event.id,
                        photo.slot,
                        photo.revision,
                        prepared,
                      );
                    }, photo.slot)
                  }
                />
              ) : (
                <EventPhotoPreviews
                  photos={display.photos}
                  feedback={photoFeedback}
                />
              ))}
            {canExport && menuData ? (
              <EventLunchSettings
                eventId={event.id}
                initial={menuData}
                online={online}
                locked={menuLocked}
                onDirtyChange={setMenuDirty}
                onSaved={(latest) => {
                  menuRequestVersion.current++;
                  setMenuReadback(latest);
                  void refreshSummary();
                }}
              />
            ) : (
              visibleMenus && <MenuDetails menus={visibleMenus} />
            )}
            {canExport &&
              visibleMenus?.some(
                (menu) => menu.imageUrl || menu.description,
              ) && (
                <details>
                  <summary>従来のお弁当の写真・説明</summary>
                  <MenuDetails
                    menus={visibleMenus.filter(
                      (menu) => menu.imageUrl || menu.description,
                    )}
                  />
                </details>
              )}
            {canExport && menuData?.editAllowed && !menuLocked && (
              <Button
                label="お弁当の説明・受付停止を設定"
                aria-haspopup="dialog"
                isDisabled={!online || menuDirty}
                onClick={() => setAdvancedLunch(true)}
              />
            )}
            {advancedLunch && menuData && (
              <EventLunchDialog
                eventId={event.id}
                initial={menuData}
                dismiss={(refreshNeeded) => {
                  setAdvancedLunch(false);
                  if (refreshNeeded) {
                    setMenuReadback(undefined);
                    menuResource.retry();
                    void refreshSummary();
                  }
                }}
                onSaved={() => {
                  setAdvancedLunch(false);
                  setMenuReadback(undefined);
                  menuResource.retry();
                  void refreshSummary();
                }}
              />
            )}
            {menuResource.failed && (
              <>
                <p role="alert" className="text-schedule-danger">
                  お弁当の選択肢を取得できませんでした
                </p>
                <Button
                  label="お弁当の選択肢を再取得"
                  onClick={() => {
                    setMenuReadback(undefined);
                    menuResource.retry();
                  }}
                  isDisabled={!online}
                />
              </>
            )}
          </VStack>
        </section>
      )}
      <Summary
        data={summary}
        visibleLunchNumbers={visibleLunchNumbers}
        rows={summaryRows}
        stale={freshness === 'failed'}
      />
      {freshness === 'loading' && <p role="status">集計を更新中…</p>}
      {freshness === 'latest' && awaitingReadback && (
        <p role="status">集計は保存結果の確認待ちです</p>
      )}
      {freshness === 'failed' && (
        <Button
          label="集計を再取得"
          isDisabled={!online}
          onClick={() => void refreshSummary()}
        />
      )}
    </VStack>
  );
}
export function Event({ id, canExport }: { id: string; canExport?: boolean }) {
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
          <Editor key={id} {...data} canExport={canExport} />
        ) : (
          <p role="status">回答を読み込み中…</p>
        )}
      </LayoutContent>
    </Layout>
  );
}
