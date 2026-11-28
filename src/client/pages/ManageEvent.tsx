import { useState } from 'react';
import { z } from 'zod';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { eventInput } from '../../shared/event-input';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

type Draft = z.infer<typeof eventInput>;
const initial: Draft = {
  title: '',
  eventType: 'practice',
  eventDate: '',
  carpoolEnabled: true,
  lunchEnabled: true,
  status: 'scheduled',
  targetType: 'all',
};
const readDraft = (id: string) =>
  id ? api.managedEvent(id) : Promise.resolve(initial);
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
  responseDeadline: '回答期限（UTC ISO 8601）',
} as const;

export function ManageEvent({ id }: { id?: string }) {
  const resource = useResource(id ?? '', readDraft);
  return (
    <Layout height="fill">
      <LayoutContent padding={4}>
        <VStack gap={4}>
          <Heading level={1}>{id ? '予定編集' : '予定登録'}</Heading>
          {resource.data ? (
            <Editor key={id ?? 'new'} initialValue={resource.data} id={id} />
          ) : resource.failed ? (
            <output role="alert">予定を読み込めませんでした</output>
          ) : (
            <output>読み込み中…</output>
          )}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

function Editor({ id, initialValue }: { id?: string; initialValue: Draft }) {
  const [draft, setDraft] = useState(initialValue);
  const [filter, setFilter] = useState(() =>
    Array.isArray(initialValue.targetFilter)
      ? initialValue.targetFilter.join(', ')
      : '',
  );
  const [review, setReview] = useState<
    { confirmation: string; answered: string[] } | 'delete'
  >();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((old) => ({ ...old, [key]: value }));
  const save = async (confirmation?: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const values = filter
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const result = await api.writeEvent(
        {
          ...draft,
          targetFilter:
            draft.targetType === 'all'
              ? null
              : draft.targetType === 'grades'
                ? values.map(Number)
                : values,
          confirmation,
        },
        id,
      );
      location.assign(`/events/${encodeURIComponent(result.id)}`);
    } catch (cause) {
      if (cause instanceof Rejected && cause.code === 'VERSION_CONFLICT') {
        const details = z
          .object({ confirmation: z.string(), answered: z.array(z.string()) })
          .safeParse(cause.details);
        if (details.success) setReview(details.data);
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
          {Object.entries(fields).map(([field, label]) => {
            const key = field as keyof typeof fields;
            return (
              <TextInput
                key={key}
                label={label}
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
          <CheckboxInput
            label="弁当を有効にする"
            value={draft.lunchEnabled}
            onChange={(value) => update('lunchEnabled', value)}
          />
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
          <Button
            label="予定を保存"
            type="submit"
            variant="primary"
            size="lg"
            isLoading={busy}
          />
        </VStack>
      </form>
      {id && (
        <Button
          label="予定を削除"
          variant="destructive"
          onClick={() => setReview('delete')}
        />
      )}
      {error && <output role="alert">{error}</output>}
      <AlertDialog
        isOpen={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(undefined);
        }}
        title={
          review === 'delete'
            ? '予定を削除しますか？'
            : '回答済みの選手を除外しますか？'
        }
        description={
          review === 'delete'
            ? '回答は保持されますが、予定は一覧と集計から除外されます。'
            : `回答済み${review?.answered.length ?? 0}件を集計から除外します。保存済みの回答は保持されます。`
        }
        actionLabel="確定する"
        cancelLabel="取り消す"
        actionVariant="destructive"
        onAction={async () => {
          const decision = review;
          setReview(undefined);
          if (decision === 'delete' && id) {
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
          } else if (decision && decision !== 'delete')
            await save(decision.confirmation);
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
  const resource = useResource('event-members', api.memberChoices);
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
        {resource.data?.members.map((member) => (
          <CheckboxInput
            key={member.id}
            label={member.name}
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
