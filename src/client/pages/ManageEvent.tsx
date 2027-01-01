import { useContext, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { DateInput } from '@astryxdesign/core/DateInput';
import { TimeInput } from '@astryxdesign/core/TimeInput';
import {
  createISOTimeString,
  type ISODateString,
} from '@astryxdesign/core/utils';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  CheckboxList,
  CheckboxListItem,
} from '@astryxdesign/core/CheckboxList';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import {
  eventRecurrenceInput,
  eventTypeLabels,
  isEventType,
  targets,
  eventInput,
  type managedEventInput,
  type recurrenceScope,
} from '../../shared/event-input';
import { validScheduleDate } from '../../shared/jst';
import {
  defaultLunchMenuNumbers,
  lunchMenuNumbers,
} from '../../shared/lunch-menu';
import {
  dayDifference,
  occurrenceDates,
  previewDeadlines,
} from '../../shared/recurrence';
import {
  emptyLunchChoice,
  EventLunchEditor,
  lunchChoices,
  prepareLunchChoices,
  type LunchChoice,
} from '../components/EventLunchEditor';
import { TrashIcon } from '../components/EventDisplaySettings';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';
import {
  HomeNavigationContext,
  useHomeNavigation,
} from '../components/HomeLink';
import { ScheduleFormDialog } from '../components/ScheduleFormDialog';
import { scheduleReturn } from '../lib/schedule-return';

type Draft = z.infer<typeof eventInput>;
type ManagedDraft = z.infer<typeof managedEventInput>;
type Frequency = z.infer<typeof eventRecurrenceInput>['frequency'];
type EditScope = z.infer<typeof recurrenceScope>;
const initial: ManagedDraft = {
  title: '',
  eventType: 'practice',
  eventDate: '',
  carpoolEnabled: true,
  lunchEnabled: true,
  status: 'scheduled',
  targetType: 'all',
};
const readDraft = async (id: string) => {
  if (!id) return { event: initial, menus: null };
  const event = await api.managedEvent(id);
  return { event, menus: await api.eventLunchMenus(id) };
};
type EditorData = Awaited<ReturnType<typeof readDraft>>;
const fields = {
  title: '予定名',
  eventDate: '開催日（YYYY-MM-DD）',
  meetingTime: '集合時刻',
  startTime: '開始時刻',
  location: '場所',
  mapUrl: '地図のURL',
  opponent: '対戦相手',
} as const;
function displayDeadline(utc: string | null | undefined) {
  if (!utc) return '';
  const jst = new Date(Date.parse(utc) + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 16).replace('T', ' ');
}

const weekdayLabels = [
  '日曜日',
  '月曜日',
  '火曜日',
  '水曜日',
  '木曜日',
  '金曜日',
  '土曜日',
];

export function ManageEvent({ id }: { id?: string }) {
  const resource = useResource(id ?? '', readDraft);
  const query = new URLSearchParams(location.search);
  const day = query.get(id ? 'day' : 'date');
  const kind = query.get('kind');
  const dayContext = day && validScheduleDate(day) ? day : undefined;
  const dayQuery = new URLSearchParams();
  if (dayContext) dayQuery.set('day', dayContext);
  if (dayContext && kind) dayQuery.set('kind', kind);
  const monthlyReturn = scheduleReturn(query);
  const eventUrl = (eventId: string, savedDate?: string) => {
    const params = new URLSearchParams(dayQuery);
    monthlyReturn?.forEach((value, name) => params.set(name, value));
    if (savedDate) {
      const savedMonth = savedDate.slice(0, 7);
      const originalMonth = resource.data?.event.eventDate.slice(0, 7);
      if (!id || savedMonth !== originalMonth) {
        params.set('month', savedMonth);
      }
      if (
        params.has('month') &&
        !params.has('type') &&
        kind &&
        isEventType(kind)
      ) {
        params.set('type', kind);
      }
    }
    const search = params.toString();
    return `/events/${encodeURIComponent(eventId)}${search ? `?${search}` : ''}`;
  };
  const dayUrl = dayContext
    ? `/schedule/${dayContext}${kind ? `?${new URLSearchParams({ type: kind })}` : ''}`
    : undefined;
  const cancelLabel = id
    ? '回答に戻る'
    : dayContext
      ? `${Number(dayContext.slice(5, 7))}月${Number(dayContext.slice(8))}日の予定に戻る`
      : '';
  return (
    <Layout height="fill">
      <LayoutContent padding={4}>
        <VStack gap={4}>
          <Heading level={1}>{id ? '予定編集' : '予定登録'}</Heading>
          {resource.data ? (
            <Editor
              key={id ?? 'new'}
              id={id}
              initialValue={
                id || !dayContext
                  ? resource.data.event
                  : {
                      ...resource.data.event,
                      eventDate: dayContext,
                    }
              }
              initialMenus={resource.data.menus}
              onSaved={(eventId, savedDate) =>
                location.assign(eventUrl(eventId, savedDate))
              }
              cancelUrl={id ? eventUrl(id) : dayUrl}
              cancelLabel={cancelLabel}
            />
          ) : resource.failed ? (
            <VStack gap={2}>
              <output role="alert">
                予定と弁当の設定を読み込めませんでした
              </output>
              <Button label="再試行" onClick={resource.retry} />
            </VStack>
          ) : (
            <output>読み込み中…</output>
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

export function ScheduleRegistration({
  date,
  onSaved,
  dismiss,
}: {
  date?: string;
  onSaved: (id: string, date: string) => void;
  dismiss: (pendingDate?: string) => void;
}) {
  return (
    <Editor
      initialValue={date ? { ...initial, eventDate: date } : initial}
      initialMenus={null}
      onSaved={onSaved}
      dismiss={dismiss}
      cancelLabel="キャンセル"
    />
  );
}

function RegistrationLunchChoices({
  choices,
  onChange,
}: {
  choices: LunchChoice[];
  onChange: (choices: LunchChoice[]) => void;
}) {
  const [removed, setRemoved] = useState<number[]>([]);
  const add = useRef<HTMLButtonElement>(null);
  const visible = choices.filter(
    ({ menuNumber }) => !removed.includes(menuNumber),
  );
  const nextNumber = lunchMenuNumbers.find(
    (number) => !visible.some(({ menuNumber }) => menuNumber === number),
  );

  function remove(number: number) {
    const lastNumber = Math.max(
      defaultLunchMenuNumbers.length,
      ...visible
        .filter(({ menuNumber }) => menuNumber !== number)
        .map(({ menuNumber }) => menuNumber),
    );
    setRemoved([...removed, number]);
    onChange(
      choices
        .slice(0, lastNumber)
        .map((choice) =>
          choice.menuNumber === number ? { ...choice, enabled: false } : choice,
        ),
    );
    add.current?.focus();
  }

  return (
    <VStack gap={2}>
      <CheckboxList
        label="お弁当の受付番号"
        density="compact"
        value={visible
          .filter(({ enabled }) => enabled)
          .map(({ menuNumber }) => String(menuNumber))}
        onChange={(selected) =>
          onChange(
            choices.map((choice) => ({
              ...choice,
              enabled: selected.includes(String(choice.menuNumber)),
            })),
          )
        }
      >
        {visible.map(({ menuNumber }) => (
          <CheckboxListItem
            key={menuNumber}
            label={`#${menuNumber}`}
            value={String(menuNumber)}
            endContent={
              <Button
                label={`お弁当 #${menuNumber} の行を削除`}
                icon={<Icon icon={TrashIcon} />}
                isIconOnly
                variant="ghost"
                className="min-h-tap min-w-11"
                onClick={() => remove(menuNumber)}
              />
            }
          />
        ))}
      </CheckboxList>
      <Button
        ref={add}
        label="お弁当の行を追加"
        aria-disabled={nextNumber === undefined}
        onClick={() => {
          if (nextNumber === undefined) return;
          setRemoved(removed.filter((number) => number !== nextNumber));
          const next = choices.slice();
          next[nextNumber - 1] = emptyLunchChoice(nextNumber);
          onChange(next);
        }}
      />
    </VStack>
  );
}

function Editor({
  id,
  initialValue,
  initialMenus,
  onSaved,
  cancelUrl,
  cancelLabel,
  dismiss,
}: {
  id?: string;
  initialValue: ManagedDraft;
  initialMenus: EditorData['menus'];
  onSaved: (eventId: string, date: string) => void;
  cancelUrl?: string;
  cancelLabel: string;
  dismiss?: (pendingDate?: string) => void;
}) {
  const { recurrenceId, editBaseline, recurrenceDeadlines, ...initialDraft } =
    initialValue;
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [initialChoices] = useState(() => lunchChoices(initialMenus?.menus));
  const [choices, setChoices] = useState(initialChoices);
  const canEditLunch =
    !id || (initialMenus?.editAllowed === true && draft.status === 'scheduled');
  const [frequency, setFrequency] = useState<Frequency | 'none'>('none');
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [endDate, setEndDate] = useState<ISODateString>();
  const [scope, setScope] = useState<EditScope>('single');
  const bulkEdit = scope !== 'single';
  const lunchEnabled = id
    ? canEditLunch && !bulkEdit
      ? draft.lunchEnabled
      : initialDraft.lunchEnabled
    : choices.some((choice) => choice.enabled);
  const initialFilter = Array.isArray(initialValue.targetFilter)
    ? initialValue.targetFilter.join(', ')
    : '';
  const [filter, setFilter] = useState(initialFilter);
  const [review, setReview] = useState<
    | { kind: 'targets'; confirmation: string; answered: string[] }
    | { kind: 'prices'; choices: string[] }
    | { kind: 'delete' }
  >();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [deletionUncertain, setDeletionUncertain] = useState(false);
  const [uncertainDate, setUncertainDate] = useState<string>();
  const navigation = useContext(HomeNavigationContext);
  const guardCancel = useHomeNavigation();
  const [discardNavigation, setDiscardNavigation] = useState<() => void>();
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(initialDraft) ||
    JSON.stringify(choices) !== JSON.stringify(initialChoices) ||
    frequency !== 'none' ||
    weekdays.length > 0 ||
    Boolean(endDate) ||
    filter !== initialFilter;
  useEffect(() => {
    if (dismiss || !navigation) return;
    const guard = (navigate: () => void) => {
      if (pending.current) return true;
      if (!dirty) return false;
      setDiscardNavigation(() => navigate);
      return true;
    };
    navigation.current = guard;
    return () => {
      if (navigation.current === guard) navigation.current = null;
    };
  }, [dismiss, navigation, dirty]);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const delta =
    id && validScheduleDate(draft.eventDate)
      ? dayDifference(draft.eventDate, initialDraft.eventDate)
      : 0;
  const initialDeadlines: [string, string][] = initialDraft.responseDeadline
    ? [[initialDraft.eventDate, initialDraft.responseDeadline]]
    : [];
  const affectedDeadlines = bulkEdit
    ? (recurrenceDeadlines ?? initialDeadlines).filter(
        ([date]) => scope === 'all' || date >= initialDraft.eventDate,
      )
    : initialDeadlines;
  const deadlinePreview = delta
    ? previewDeadlines(affectedDeadlines, delta)
    : undefined;
  const save = async (confirmation?: string, pricesConfirmed = false) => {
    if (pending.current || uncertainDate || deletionUncertain) return;
    if (bulkEdit && !editBaseline) {
      setError('予定を再読み込みしてからまとめて編集してください。');
      return;
    }
    let recurrence: z.infer<typeof eventRecurrenceInput> | undefined;
    if (!id && frequency !== 'none') {
      const parsed = eventRecurrenceInput.safeParse({
        frequency,
        weekdays: weekdays.map(Number).sort((a, b) => a - b),
        endDate,
      });
      if (!parsed.success) {
        setError('繰り返しの曜日と終了日を確認してください。');
        return;
      }
      recurrence = parsed.data;
    }
    const prepared =
      !bulkEdit && canEditLunch && lunchEnabled
        ? prepareLunchChoices(choices, initialMenus?.menus)
        : { menus: [], priceChanges: [], changed: false };
    if (prepared.error !== undefined) {
      setError(prepared.error);
      return;
    }
    const { menus: eventLunchMenus, priceChanges } = prepared;
    const menusChanged = prepared.changed || !id || !initialDraft.lunchEnabled;
    if (deadlinePreview === null) {
      setError('変更後の回答期限が入力可能な範囲を超えています。');
      return;
    }
    const values = filter
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const validated = eventInput.safeParse({
      ...draft,
      lunchEnabled,
      targetType: bulkEdit ? initialDraft.targetType : draft.targetType,
      targetFilter: bulkEdit
        ? initialDraft.targetFilter
        : draft.targetType === 'all'
          ? null
          : draft.targetType === 'grades'
            ? values.map((value) =>
                /^[1-6]$/.test(value) ? Number(value) : value,
              )
            : values,
      ...(eventLunchMenus.length > 0 && menusChanged && { eventLunchMenus }),
    });
    if (!validated.success) {
      const issue = validated.error.issues[0];
      const key = issue.path[0];
      const label =
        typeof key === 'string' && Object.hasOwn(fields, key)
          ? fields[key as keyof typeof fields]
          : key === 'description'
            ? '詳細'
            : '入力内容';
      setError(
        key === 'endTime' && issue.code === 'custom'
          ? `開始時刻は保存済みの終了時刻（${draft.endTime}）より前にしてください。`
          : key === 'mapUrl'
            ? '地図のURLは http:// または https:// で始まる400文字以内のURLを入力してください。'
            : `${label}を確認してください。`,
      );
      return;
    }
    const target = targets.safeParse(validated.data);
    if (!target.success) {
      const targetType = validated.data.targetType;
      setError(
        bulkEdit
          ? '保存済みの対象条件を確認してください。'
          : targetType === 'grades'
            ? '対象学年は1〜6の数字を重複なしで入力してください。'
            : targetType === 'groups'
              ? '対象グループを重複なしで入力してください（60文字以内、最大40件）。'
              : '対象選手を1〜80人選択してください。',
      );
      return;
    }
    if (priceChanges.length && !pricesConfirmed) {
      setError('');
      setReview({ kind: 'prices', choices: priceChanges });
      return;
    }
    const eventDate = validated.data.eventDate;
    const firstOccurrence = recurrence
      ? occurrenceDates(eventDate, recurrence)?.[0]
      : undefined;
    const savedDate = firstOccurrence ?? eventDate;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const {
        endTime: _end,
        responseDeadline: _deadline,
        ...input
      } = validated.data;
      void _end;
      void _deadline;
      const result = await api.writeEvent(
        {
          ...input,
          ...target.data,
          ...(deadlinePreview && { deadlinePreview }),
          ...(recurrence && { recurrence }),
          ...(bulkEdit && { recurrenceScope: scope }),
          ...(editBaseline && { editBaseline }),
          confirmation,
        },
        id,
      );
      onSaved(result.id, savedDate);
    } catch (cause) {
      if (!id && !(cause instanceof Rejected)) setUncertainDate(savedDate);
      if (cause instanceof Rejected && cause.code === 'VERSION_CONFLICT') {
        if (bulkEdit) {
          setError(
            `${cause.message}。予定を再読み込みしてから、変更をやり直してください。`,
          );
          return;
        }
        const details = z
          .object({ confirmation: z.string(), answered: z.array(z.string()) })
          .safeParse(cause.details);
        if (details.success) setReview({ kind: 'targets', ...details.data });
        else setError(cause.message);
      } else
        setError(
          cause instanceof Rejected
            ? cause.message
            : id
              ? '保存結果を確認できません。予定を再取得してください。'
              : '保存結果を確認できません。この画面を閉じて予定一覧で登録状況を確認してください。',
        );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const content = (cancel?: () => void) => (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!review) void save();
        }}
      >
        <fieldset disabled={busy} className="grid min-w-0 gap-4">
          <legend className="sr-only">予定の入力項目</legend>
          {recurrenceId && (
            <RadioList
              label="編集範囲"
              value={scope}
              onChange={(value) => setScope(value as EditScope)}
            >
              <RadioListItem label="この予定のみ" value="single" />
              <RadioListItem label="以降の予定" value="following" />
              <RadioListItem label="全予定" value="all" />
            </RadioList>
          )}
          {Object.entries(fields).map(([field, label]) => {
            const key = field as keyof typeof fields;
            if (key === 'eventDate') {
              return (
                <DateInput
                  key={key}
                  label="開催日"
                  value={
                    validScheduleDate(draft.eventDate)
                      ? (draft.eventDate as ISODateString)
                      : undefined
                  }
                  onChange={(value) => update('eventDate', value ?? '')}
                  presentation="native"
                  isRequired
                  size="lg"
                />
              );
            }
            if (key === 'meetingTime' || key === 'startTime') {
              return (
                <TimeInput
                  key={key}
                  label={label}
                  value={createISOTimeString(draft[key] ?? '') ?? undefined}
                  onChange={(value) => update(key, value?.slice(0, 5) ?? null)}
                  presentation="native"
                  hourFormat="24h"
                  hasClear
                  size="lg"
                />
              );
            }
            return (
              <TextInput
                key={key}
                label={label}
                value={draft[key] ?? ''}
                onChange={(value) =>
                  update(key, value || (key === 'title' ? '' : null))
                }
                isRequired={key === 'title'}
                size="lg"
              />
            );
          })}
          {!id && (
            <RadioList
              label="繰り返し"
              value={frequency}
              onChange={(value) => setFrequency(value as Frequency | 'none')}
            >
              <RadioListItem label="繰り返さない" value="none" />
              <RadioListItem label="毎週" value="weekly" />
              <RadioListItem label="隔週" value="biweekly" />
              <RadioListItem label="毎月（同じ順番の曜日）" value="monthly" />
            </RadioList>
          )}
          {!id && frequency !== 'none' && (
            <>
              {frequency === 'monthly' && (
                <Text>
                  開催日が8〜14日なら、毎月第2月曜日のように同じ順番の曜日に登録します。該当する曜日がない月は省きます。
                </Text>
              )}
              <CheckboxList
                label="繰り返す曜日"
                value={weekdays}
                onChange={setWeekdays}
                isRequired
              >
                {weekdayLabels.map((label, index) => (
                  <CheckboxListItem
                    key={label}
                    label={label}
                    value={String(index)}
                  />
                ))}
              </CheckboxList>
              <DateInput
                label="繰り返し終了日"
                value={endDate}
                onChange={setEndDate}
                presentation="native"
                size="lg"
                isRequired
              />
            </>
          )}
          <label className="grid gap-2">
            種別
            <select
              className="min-h-tap"
              value={draft.eventType}
              onChange={(e) =>
                update('eventType', e.target.value as Draft['eventType'])
              }
            >
              {Object.entries(eventTypeLabels).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <TextArea
            label="詳細"
            value={draft.description ?? ''}
            onChange={(value) => update('description', value)}
          />
          <CheckboxInput
            label="乗合を有効にする"
            value={draft.carpoolEnabled}
            onChange={(value) => update('carpoolEnabled', value)}
          />
          {!id ? (
            <RegistrationLunchChoices choices={choices} onChange={setChoices} />
          ) : bulkEdit ? (
            <Text type="supporting">
              弁当を編集する場合は「この予定のみ」を選んでください。
            </Text>
          ) : (
            <EventLunchEditor
              enabled={lunchEnabled}
              onEnabledChange={(value) => update('lunchEnabled', value)}
              choices={choices}
              onChange={setChoices}
              readOnly={!canEditLunch}
            />
          )}
          {bulkEdit ? (
            <Text>
              対象選手は予定ごとに維持されます。変更する場合は「この予定のみ」を選んでください。
            </Text>
          ) : (
            <>
              <label className="grid gap-2">
                対象
                <select
                  className="min-h-tap"
                  value={String(draft.targetType)}
                  onChange={(e) => {
                    update('targetType', e.target.value);
                    setFilter('');
                  }}
                >
                  <option value="all">全員</option>
                  <option value="grades">学年</option>
                  <option value="groups">グループ</option>
                  <option value="members">個別選手</option>
                </select>
              </label>
              {draft.targetType === 'members' ? (
                <MemberPicker filter={filter} onChange={setFilter} />
              ) : (
                draft.targetType !== 'all' && (
                  <TextInput
                    label="対象条件（カンマ区切り）"
                    value={filter}
                    onChange={setFilter}
                    size="lg"
                    isRequired
                  />
                )
              )}
            </>
          )}
          <label className="grid gap-2">
            予定状態
            <select
              className="min-h-tap"
              value={draft.status}
              onChange={(e) =>
                update(
                  'status',
                  e.target.value === 'cancelled' ? 'cancelled' : 'scheduled',
                )
              }
            >
              <option value="scheduled">開催予定</option>
              <option value="cancelled">中止</option>
            </select>
          </label>
          {deadlinePreview && deadlinePreview.length > 0 && (
            <section aria-label="変更後の回答期限">
              <Text>変更後の回答期限（日本時間）</Text>
              <ul>
                {deadlinePreview.map(([date, deadline], index) => (
                  <li key={`${date}-${index}`}>
                    {date}の予定 · {displayDeadline(deadline)}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <HStack gap={2} wrap="wrap" align="center">
            <Button
              label="予定を保存"
              type="submit"
              variant="primary"
              size="lg"
              isLoading={busy}
              isDisabled={!!uncertainDate || deletionUncertain}
            />
            {cancel ? (
              <Button
                label={cancelLabel}
                onClick={cancel}
                size="lg"
                isDisabled={busy}
              />
            ) : cancelUrl ? (
              <Button
                label={cancelLabel}
                href={cancelUrl}
                onClick={guardCancel}
                size="lg"
                isDisabled={busy}
              />
            ) : null}
          </HStack>
        </fieldset>
      </form>
      {id && (
        <Button
          label={recurrenceId ? 'この予定を削除' : '予定を削除'}
          variant="destructive"
          isDisabled={busy || deletionUncertain}
          onClick={() => {
            if (!pending.current && !deletionUncertain)
              setReview({ kind: 'delete' });
          }}
        />
      )}
      {error && <output role="alert">{error}</output>}
      {!dismiss && (
        <AlertDialog
          isOpen={!!discardNavigation}
          onOpenChange={(open) => {
            if (!open) setDiscardNavigation(undefined);
          }}
          title="未保存の変更を破棄しますか？"
          description="保存していない予定の変更は失われます。"
          actionLabel="破棄する"
          cancelLabel="編集を続ける"
          actionVariant="destructive"
          onAction={() => discardNavigation?.()}
        />
      )}
      <AlertDialog
        isOpen={!!review}
        onOpenChange={(open) => {
          if (!open && !pending.current) setReview(undefined);
        }}
        title={
          review?.kind === 'delete'
            ? '予定を削除しますか？'
            : review?.kind === 'prices'
              ? '価格を変更しますか？'
              : '回答済みの選手を除外しますか？'
        }
        description={
          review?.kind === 'delete'
            ? '回答は保持されますが、予定は一覧と集計から除外されます。'
            : review?.kind === 'prices'
              ? `${review.choices.join('・')}の表示注文数は読み込み時点のものです。読み込み後の注文も変更後の価格設定で集計します。注文済みの番号と個数は保持されます。`
              : `回答済み${review?.kind === 'targets' ? review.answered.length : 0}件を集計から除外します。保存済みの回答は保持されます。`
        }
        actionLabel="確定する"
        cancelLabel="取り消す"
        actionVariant={review?.kind === 'prices' ? 'primary' : 'destructive'}
        isActionLoading={busy}
        onAction={async () => {
          if (pending.current) return;
          const decision = review;
          if (decision?.kind === 'delete' && id) {
            pending.current = true;
            setBusy(true);
            setError('');
            try {
              await api.removeEvent(id);
              location.assign('/');
            } catch (cause) {
              if (cause instanceof Rejected) setError(cause.message);
              else {
                setDeletionUncertain(true);
                setError(
                  '削除結果を確認できません。予定一覧を再取得してください。',
                );
              }
            } finally {
              pending.current = false;
              setBusy(false);
              setReview(undefined);
            }
          } else if (
            decision?.kind === 'prices' ||
            decision?.kind === 'targets'
          ) {
            setReview(undefined);
            await save(
              decision.kind === 'targets' ? decision.confirmation : undefined,
              true,
            );
          }
        }}
      />
    </>
  );
  return dismiss ? (
    <ScheduleFormDialog
      title="予定登録"
      dismiss={() => dismiss(uncertainDate)}
      busy={busy}
      dirty={dirty}
    >
      {content}
    </ScheduleFormDialog>
  ) : (
    content()
  );
}

function MemberPicker({
  filter,
  onChange,
}: {
  filter: string;
  onChange: (value: string) => void;
}) {
  const resource = useResource('event-members', api.activeMembers);
  const selected = new Set(
    filter
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  );
  return (
    <fieldset>
      <legend>対象の選手</legend>
      <VStack gap={2}>
        {resource.failed && (
          <VStack gap={2}>
            <Text as="p" role="alert">
              選手を取得できませんでした。
            </Text>
            <Button label="対象選手を再取得" onClick={resource.retry} />
          </VStack>
        )}
        {resource.pending && <output>対象選手を読み込み中…</output>}
        {resource.data?.members
          .filter((member) => member.status === 'active')
          .map((member) => (
            <CheckboxInput
              key={member.id}
              label={`${member.lastName} ${member.firstName}`}
              value={selected.has(member.id)}
              onChange={(on) => {
                if (on) selected.add(member.id);
                else selected.delete(member.id);
                onChange([...selected].join(','));
              }}
            />
          ))}
      </VStack>
    </fieldset>
  );
}
