import { useState } from 'react';
import { z } from 'zod';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import {
  CheckboxList,
  CheckboxListItem,
} from '@astryxdesign/core/CheckboxList';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import {
  eventRecurrenceInput,
  eventInput,
  type managedEventInput,
  type recurrenceScope,
} from '../../shared/event-input';
import { validScheduleDate } from '../../shared/jst';
import {
  defaultLunchMenuNumbers,
  lunchMenuUpdate,
  type EventLunchMenuDraft,
} from '../../shared/lunch-menu';
import {
  emptyLunchChoice,
  EventLunchEditor,
  type LunchChoice,
} from '../components/EventLunchEditor';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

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
const types = {
  practice: '通常練習',
  practice_game: '練習試合',
  official_game: '公式試合',
  tournament: '大会',
  event: 'イベント',
  meeting: '保護者会',
  other: 'その他',
};
const fields = {
  title: '予定名',
  eventDate: '開催日（YYYY-MM-DD）',
  meetingTime: '集合時刻（HH:mm）',
  startTime: '開始時刻（HH:mm）',
  endTime: '終了時刻（HH:mm）',
  location: '場所',
  mapUrl: '地図のURL',
  opponent: '対戦相手',
  responseDeadline: '回答期限（日本時間）',
} as const;
const deadlineExample = '2026-12-04 18:00';
function displayDeadline(utc: string | null | undefined) {
  if (!utc) return '';
  const jst = new Date(Date.parse(utc) + 9 * 60 * 60 * 1000);
  return jst.toISOString().slice(0, 16).replace('T', ' ');
}

function deadlineForSave(
  input: string | null | undefined,
  original: string | null | undefined,
) {
  const value = input?.trim();
  if (!value) return null;
  if (value === displayDeadline(original)) return original;
  if (eventInput.shape.responseDeadline.safeParse(value).success) return value;
  const match = /^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/.exec(
    value,
  );
  if (!match || !validScheduleDate(match[1])) return undefined;
  return new Date(`${match[1]}T${match[2]}:${match[3]}:00+09:00`).toISOString();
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
  const eventUrl = (id: string) =>
    `/events/${encodeURIComponent(id)}${dayContext ? `?${dayQuery}` : ''}`;
  const dayUrl = dayContext
    ? `/schedule/${dayContext}${kind ? `?${new URLSearchParams({ type: kind })}` : ''}`
    : '/';
  const cancelLabel = id
    ? '回答に戻る'
    : dayContext
      ? `${Number(dayContext.slice(5, 7))}月${Number(dayContext.slice(8))}日の予定に戻る`
      : '月間予定に戻る';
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
              onSaved={(eventId) => location.assign(eventUrl(eventId))}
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

function Editor({
  id,
  initialValue,
  initialMenus,
  onSaved,
  cancelUrl,
  cancelLabel,
}: {
  id?: string;
  initialValue: ManagedDraft;
  initialMenus: EditorData['menus'];
  onSaved: (eventId: string) => void;
  cancelUrl: string;
  cancelLabel: string;
}) {
  const { recurrenceId, editBaseline, ...initialDraft } = initialValue;
  const [draft, setDraft] = useState<Draft>({
    ...initialDraft,
    responseDeadline: displayDeadline(initialDraft.responseDeadline),
  });
  const [choices, setChoices] = useState<LunchChoice[]>(() =>
    initialMenus?.menus.length
      ? initialMenus.menus.map((menu) => ({
          ...emptyLunchChoice(menu.menuNumber),
          name: menu.name,
          price: menu.priceYen?.toString() ?? '',
          description: menu.description,
          enabled: menu.enabled,
          orderedQuantity: menu.orderedQuantity,
        }))
      : defaultLunchMenuNumbers.map(emptyLunchChoice),
  );
  const canEditLunch =
    !id || (initialMenus?.editAllowed === true && draft.status === 'scheduled');
  const [frequency, setFrequency] = useState<Frequency | 'none'>('none');
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [endDate, setEndDate] = useState('');
  const [scope, setScope] = useState<EditScope>('single');
  const bulkEdit = scope !== 'single';
  const lunchEnabled =
    canEditLunch && !bulkEdit ? draft.lunchEnabled : initialDraft.lunchEnabled;
  const [filter, setFilter] = useState(() =>
    Array.isArray(initialValue.targetFilter)
      ? initialValue.targetFilter.join(', ')
      : '',
  );
  const [review, setReview] = useState<
    | { kind: 'targets'; confirmation: string; answered: string[] }
    | { kind: 'prices'; choices: string[] }
    | { kind: 'delete' }
  >();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const save = async (confirmation?: string, pricesConfirmed = false) => {
    if (busy) return;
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
    const eventLunchMenus: EventLunchMenuDraft[] = [];
    const priceChanges: string[] = [];
    let menusChanged = !id || !initialDraft.lunchEnabled;
    if (!bulkEdit && canEditLunch && lunchEnabled) {
      for (const choice of choices) {
        const price = choice.price.trim();
        const parsed = lunchMenuUpdate.safeParse({
          name: choice.name?.trim() || null,
          priceYen:
            price === '' ? null : /^\d+$/.test(price) ? Number(price) : NaN,
          description: choice.description?.trim() || null,
          enabled: choice.enabled,
        });
        if (!parsed.success) {
          setError(
            `弁当の番号${choice.menuNumber}の名称・価格・説明を確認してください。`,
          );
          return;
        }
        const before = initialMenus?.menus.find(
          (menu) => menu.menuNumber === choice.menuNumber,
        );
        if (
          !before ||
          before.name !== parsed.data.name ||
          before.description !== parsed.data.description ||
          before.priceYen !== parsed.data.priceYen ||
          before.enabled !== parsed.data.enabled
        )
          menusChanged = true;
        if (before && before.priceYen !== parsed.data.priceYen)
          priceChanges.push(`番号${before.menuNumber}`);
        eventLunchMenus.push({ menuNumber: choice.menuNumber, ...parsed.data });
      }
    }
    const responseDeadline = deadlineForSave(
      draft.responseDeadline,
      initialDraft.responseDeadline,
    );
    if (responseDeadline === undefined) {
      setError(
        `回答期限は日本時間で入力してください（例 ${deadlineExample}）。`,
      );
      return;
    }
    const values = filter
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    const validated = eventInput.safeParse({
      ...draft,
      responseDeadline,
      lunchEnabled,
      targetType: bulkEdit ? initialDraft.targetType : draft.targetType,
      targetFilter: bulkEdit
        ? initialDraft.targetFilter
        : draft.targetType === 'all'
          ? null
          : draft.targetType === 'grades'
            ? values.map(Number)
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
          ? '終了時刻は開始時刻より後にしてください。'
          : key === 'mapUrl'
            ? '地図のURLは http:// または https:// で始まる400文字以内のURLを入力してください。'
            : `${label}を確認してください。`,
      );
      return;
    }
    if (priceChanges.length && !pricesConfirmed) {
      setError('');
      setReview({ kind: 'prices', choices: priceChanges });
      return;
    }
    setBusy(true);
    setError('');
    try {
      const result = await api.writeEvent(
        {
          ...validated.data,
          ...(recurrence && { recurrence }),
          ...(bulkEdit && { recurrenceScope: scope }),
          ...(editBaseline && { editBaseline }),
          confirmation,
        },
        id,
      );
      onSaved(result.id);
    } catch (cause) {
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
            : '保存結果を確認できません。予定を再取得してください。',
        );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <VStack gap={4}>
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
            return (
              <TextInput
                key={key}
                label={label}
                description={
                  key === 'responseDeadline'
                    ? `YYYY-MM-DD HH:mm（例 ${deadlineExample}）。未設定なら空欄のまま保存できます。`
                    : undefined
                }
                value={draft[key] ?? ''}
                onChange={(value) =>
                  update(
                    key,
                    value ||
                      (key === 'title' || key === 'eventDate' ? '' : null),
                  )
                }
                isRequired={key === 'title' || key === 'eventDate'}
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
              <TextInput
                label="繰り返し終了日（YYYY-MM-DD）"
                value={endDate}
                onChange={setEndDate}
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
              {Object.entries(types).map(([value, label]) => (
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
          {bulkEdit ? (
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
              recurring={!id && frequency !== 'none'}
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
          <HStack gap={2} wrap="wrap" align="center">
            <Button
              label="予定を保存"
              type="submit"
              variant="primary"
              size="lg"
              isLoading={busy}
            />
            <Button label={cancelLabel} href={cancelUrl} size="lg" />
          </HStack>
        </VStack>
      </form>
      {id && (
        <Button
          label={recurrenceId ? 'この予定を削除' : '予定を削除'}
          variant="destructive"
          onClick={() => setReview({ kind: 'delete' })}
        />
      )}
      {error && <output role="alert">{error}</output>}
      <AlertDialog
        isOpen={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(undefined);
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
        onAction={async () => {
          const decision = review;
          setReview(undefined);
          if (decision?.kind === 'delete' && id) {
            try {
              await api.removeEvent(id);
              location.assign('/');
            } catch (cause) {
              setError(
                cause instanceof Rejected
                  ? cause.message
                  : '削除結果を確認できません。',
              );
            }
          } else if (
            decision?.kind === 'prices' ||
            decision?.kind === 'targets'
          ) {
            await save(
              decision.kind === 'targets' ? decision.confirmation : undefined,
              true,
            );
          }
        }}
      />
    </>
  );
}

function MemberPicker({
  filter,
  onChange,
}: {
  filter: string;
  onChange: (value: string) => void;
}) {
  const resource = useResource('event-members', api.members);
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
        {resource.failed && <Text>選手を取得できませんでした。</Text>}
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
