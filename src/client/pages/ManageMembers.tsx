import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  Layout,
  LayoutContent,
  VStack,
  HStack,
} from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { TextArea } from '@astryxdesign/core/TextArea';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import {
  activeMemberLimit,
  memberRecord,
  type MemberInput,
} from '../../shared/member-input';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

type Member = z.infer<typeof memberRecord>;
type RosterAction =
  'grade-preview' | 'grade-confirm' | 'grade-commit' | 'csv-commit';
const initial: MemberInput = {
  lastName: '',
  firstName: '',
  grade: 1,
  status: 'active',
};
const states = {
  active: '在籍',
  inactive: '休団',
  withdrawn: '退団',
  graduated: '卒団',
};
const limitError = z.object({
  activeMemberLimit: z.literal(activeMemberLimit),
});
const describe = (cause: unknown) => {
  if (!(cause instanceof Rejected))
    return '処理の結果を確認できません。選手一覧を再取得してください。';
  return cause.code === 'VALIDATION_ERROR' &&
    limitError.safeParse(cause.details).success
    ? `在籍中の選手は${activeMemberLimit}人まで登録できます。`
    : cause.message;
};
const csvErrors = z.object({
  rows: z.array(z.object({ row: z.number(), message: z.string() })),
});

export function ManageMembers() {
  const list = useResource('members', api.members);
  const [member, setMember] = useState<Member | 'new'>();
  const [query, setQuery] = useState('');
  const [recovering, setRecovering] = useState(false);
  const awaitingRecovery = recovering && !list.data;
  const [previousMembers, setPreviousMembers] = useState<Member[]>([]);
  const search = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement>(null);
  const savedOpener = useRef<HTMLElement>(null);
  const [bulk, setBulk] =
    useState<Awaited<ReturnType<typeof api.previewBulk>>>();
  const [rosterAction, setRosterAction] = useState<RosterAction>();
  const activeRosterAction = useRef<RosterAction | undefined>(undefined);
  const [message, setMessage] = useState('');
  const gradePath = '/members/advance-grades';
  const updateRosterAction = (next: RosterAction | undefined) => {
    activeRosterAction.current = next;
    setRosterAction(next);
  };
  const beginImport = () => {
    if (activeRosterAction.current) return false;
    updateRosterAction('csv-commit');
    return true;
  };
  const refresh = () => {
    if (list.data) setPreviousMembers(list.data.members);
    list.retry();
  };
  const recover = () => {
    setRecovering(true);
    refresh();
  };
  useEffect(() => {
    if (list.data) setRecovering(false);
    if (
      awaitingRecovery ||
      (!list.data && !list.failed) ||
      !savedOpener.current
    )
      return;
    if (document.activeElement === document.body) {
      const target = savedOpener.current.isConnected
        ? savedOpener.current
        : search.current;
      target?.focus({ preventScroll: true });
    }
    savedOpener.current = null;
  }, [awaitingRecovery, list.data, list.failed]);
  const openEditor = (next: Member | 'new', trigger: HTMLElement) => {
    if (awaitingRecovery) return;
    trigger.focus({ preventScroll: true });
    opener.current = trigger;
    setMember(next);
  };
  const reviewGrades = async () => {
    if (activeRosterAction.current || awaitingRecovery) return;
    updateRosterAction('grade-preview');
    try {
      setMessage('');
      setBulk(await api.previewBulk(gradePath));
      updateRosterAction('grade-confirm');
    } catch (cause) {
      setMessage(describe(cause));
      updateRosterAction(undefined);
    }
  };
  return (
    <Layout padding={0} height="fill">
      <LayoutContent padding={0}>
        <VStack padding={4} gap={8}>
          <VStack gap={6}>
            <Heading level={1}>選手管理</Heading>
            <HStack gap={3}>
              <Button
                label="選手を登録"
                variant="primary"
                isDisabled={awaitingRecovery}
                onClick={(event) => openEditor('new', event.currentTarget)}
              />
              <Button
                label="学年一括更新"
                isDisabled={
                  awaitingRecovery || !!bulk || rosterAction === 'csv-commit'
                }
                isLoading={rosterAction === 'grade-preview'}
                onClick={reviewGrades}
              />
            </HStack>
            <TextInput
              ref={search}
              label="選手名で検索"
              value={query}
              onChange={setQuery}
            />
            {list.failed && (
              <VStack gap={2}>
                <output role="alert">一覧を取得できませんでした</output>
                <Button label="選手一覧を再取得" onClick={refresh} />
              </VStack>
            )}
            {list.pending && (
              <output role="status">選手一覧を再取得しています…</output>
            )}
            <ul aria-label="選手一覧" className="grid gap-2">
              {(list.failed ? [] : (list.data?.members ?? previousMembers))
                .filter((row) =>
                  `${row.lastName} ${row.firstName} ${row.furigana ?? ''}`.includes(
                    query,
                  ),
                )
                .map((row) => (
                  <li className="border-b border-border py-2" key={row.id}>
                    <HStack gap={2} vAlign="center">
                      <Text>
                        {row.lastName} {row.firstName} · {row.grade}年 ·{' '}
                        {states[row.status]}
                      </Text>
                      <Button
                        label={`${row.lastName} ${row.firstName}を編集`}
                        size="sm"
                        isDisabled={awaitingRecovery}
                        onClick={(event) =>
                          openEditor(row, event.currentTarget)
                        }
                      />
                    </HStack>
                  </li>
                ))}
            </ul>
          </VStack>
          {member && (
            <MemberEditor
              key={member === 'new' ? 'new' : member.id}
              member={member}
              finish={(uncertain = false) => {
                setRecovering(uncertain);
                savedOpener.current = opener.current;
                refresh();
                setMember(undefined);
              }}
              cancel={() => setMember(undefined)}
              refresh={refresh}
            />
          )}
          <ImportMembers
            refresh={refresh}
            recover={recover}
            awaitingRecovery={awaitingRecovery}
            gradeOperationActive={
              !!rosterAction && rosterAction !== 'csv-commit'
            }
            beginImport={beginImport}
            finishImport={() => updateRosterAction(undefined)}
          />
          {message && <output aria-live="polite">{message}</output>}
          <AlertDialog
            isOpen={!!bulk}
            onOpenChange={(open) => {
              if (!open && activeRosterAction.current === 'grade-confirm') {
                setBulk(undefined);
                updateRosterAction(undefined);
              }
            }}
            title="学年を更新しますか？"
            description={`${bulk?.count ?? 0}件。${[1, 2, 3, 4, 5].map((grade) => `${grade}→${grade + 1}年: ${bulk?.changes?.filter((change) => change.from === grade).length ?? 0}件`).join('、')}。6年生は変更しません。`}
            actionLabel="確定する"
            cancelLabel="取り消す"
            isActionLoading={rosterAction === 'grade-commit'}
            onAction={async () => {
              if (
                !bulk ||
                activeRosterAction.current !== 'grade-confirm' ||
                awaitingRecovery
              )
                return;
              updateRosterAction('grade-commit');
              try {
                const result = await api.runBulk(gradePath, bulk.confirmation);
                setMessage(`${result.count}件を更新しました`);
                refresh();
              } catch (cause) {
                setMessage(describe(cause));
                if (!(cause instanceof Rejected)) recover();
              } finally {
                updateRosterAction(undefined);
                setBulk(undefined);
              }
            }}
          />
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

function MemberEditor({
  member,
  finish,
  cancel,
  refresh,
}: {
  member: Member | 'new';
  finish: (uncertain?: boolean) => void;
  cancel: () => void;
  refresh: () => void;
}) {
  const [saved] = useState<MemberInput>(() => {
    if (member === 'new') return initial;
    const { id: _id, ...rest } = member;
    void _id;
    return rest;
  });
  const [form, setForm] = useState(saved);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [future, setFuture] =
    useState<Awaited<ReturnType<typeof api.previewBulk>>>();
  const pending = useRef(false);
  const futurePath =
    member === 'new'
      ? undefined
      : `/members/${encodeURIComponent(member.id)}/future-events`;
  const close = (open: boolean) => {
    if (open || pending.current || future || discard) return;
    if (uncertain) {
      finish(true);
      return;
    }
    const changed = (Object.keys(form) as (keyof MemberInput)[]).some(
      (key) => (form[key] ?? null) !== (saved[key] ?? null),
    );
    if (changed) setDiscard(true);
    else cancel();
  };
  const previewFuture = async () => {
    if (!futurePath || pending.current || uncertain) return;
    pending.current = true;
    setError('');
    setMessage('');
    try {
      setFuture(await api.previewBulk(futurePath));
    } catch (cause) {
      setError(describe(cause));
    } finally {
      pending.current = false;
    }
  };
  const set = <K extends keyof MemberInput>(key: K, value: MemberInput[K]) =>
    setForm((old) => ({ ...old, [key]: value }));
  const fields = {
    lastName: '姓',
    firstName: '名',
    furigana: 'ふりがな',
    groupName: '所属グループ',
    joinedAt: '入団日（YYYY-MM-DD）',
    leftAt: '退団日（YYYY-MM-DD）',
  } as const;
  const numbers = {
    grade: '学年',
    jerseyNumber: '背番号',
    displayOrder: '表示順',
  } as const;
  return (
    <Dialog isOpen purpose="form" onOpenChange={close}>
      <VStack gap={4}>
        <DialogHeader
          title={member === 'new' ? '選手登録' : '選手編集'}
          onOpenChange={close}
        />
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending.current || future || discard || uncertain) return;
            pending.current = true;
            setBusy(true);
            setError('');
            try {
              await api.writeMember(
                form,
                member === 'new' ? undefined : member.id,
              );
              finish();
            } catch (cause) {
              if (cause instanceof Rejected) {
                setError(describe(cause));
              } else {
                setUncertain(true);
                setError(
                  '保存結果を確認できませんでした。一覧を再取得して、反映されているか確認してください。',
                );
              }
            } finally {
              pending.current = false;
              setBusy(false);
            }
          }}
        >
          <VStack gap={4}>
            {Object.entries(fields).map(([key, label]) => {
              const field = key as keyof typeof fields;
              return (
                <TextInput
                  key={key}
                  label={label}
                  value={form[field] ?? ''}
                  onChange={(value) =>
                    set(
                      field,
                      value ||
                        (field === 'lastName' || field === 'firstName'
                          ? ''
                          : null),
                    )
                  }
                  isDisabled={busy || uncertain}
                  isRequired={field === 'lastName' || field === 'firstName'}
                />
              );
            })}
            {Object.entries(numbers).map(([key, label]) => {
              const field = key as keyof typeof numbers;
              return (
                <TextInput
                  key={key}
                  label={label}
                  isDisabled={busy || uncertain}
                  inputMode="numeric"
                  value={String(form[field] ?? '')}
                  onChange={(value) => {
                    if (/^\d*$/.test(value))
                      set(
                        field,
                        value ? Number(value) : field === 'grade' ? 0 : null,
                      );
                  }}
                />
              );
            })}
            <label className="grid gap-2">
              在籍状態
              <select
                className="min-h-tap"
                value={form.status}
                disabled={busy || uncertain}
                onChange={(event) =>
                  set('status', event.target.value as MemberInput['status'])
                }
              >
                {Object.entries(states).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <HStack gap={2}>
              <Button
                label="選手情報を保存"
                type="submit"
                variant="primary"
                isLoading={busy}
                isDisabled={uncertain}
              />
              <Button
                label={uncertain ? '一覧を再取得して閉じる' : '編集を取り消す'}
                onClick={() => close(false)}
              />
            </HStack>
            {error && <output role="alert">{error}</output>}
          </VStack>
        </form>
        {futurePath && (
          <Button
            label="今後の予定に追加"
            isDisabled={busy || uncertain}
            clickAction={previewFuture}
          />
        )}
        {message && <output aria-live="polite">{message}</output>}
        <AlertDialog
          isOpen={discard}
          onOpenChange={setDiscard}
          title="変更を破棄しますか？"
          description="保存していない選手情報の変更を破棄します。"
          actionLabel="変更を破棄する"
          cancelLabel="編集を続ける"
          onAction={cancel}
        />
        <AlertDialog
          isOpen={!!future}
          onOpenChange={(open) => {
            if (!open && !pending.current) setFuture(undefined);
          }}
          title="今後の予定に追加しますか？"
          description={`対象条件に合う未登録の予定 ${future?.count ?? 0} 件に追加します。`}
          actionLabel="確定する"
          cancelLabel="取り消す"
          isActionLoading={busy}
          onAction={async () => {
            if (!future || !futurePath || pending.current) return;
            pending.current = true;
            setBusy(true);
            try {
              const result = await api.runBulk(futurePath, future.confirmation);
              setMessage(`${result.count}件を更新しました`);
              refresh();
            } catch (cause) {
              setError(describe(cause));
            } finally {
              pending.current = false;
              setBusy(false);
              setFuture(undefined);
            }
          }}
        />
      </VStack>
    </Dialog>
  );
}

function ImportMembers({
  refresh,
  recover,
  awaitingRecovery,
  gradeOperationActive,
  beginImport,
  finishImport,
}: {
  refresh: () => void;
  recover: () => void;
  awaitingRecovery: boolean;
  gradeOperationActive: boolean;
  beginImport: () => boolean;
  finishImport: () => void;
}) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] =
    useState<Awaited<ReturnType<typeof api.previewMembers>>>();
  const [result, setResult] = useState('');
  const [errors, setErrors] = useState<{ row: number; message: string }[]>([]);
  const [request, setRequest] = useState<'preview' | 'commit'>();
  const pending = useRef(false);
  const showError = (cause: unknown) => {
    const parsed = csvErrors.safeParse(
      cause instanceof Rejected ? cause.details : null,
    );
    setErrors(parsed.success ? parsed.data.rows : []);
    setResult(describe(cause));
  };
  return (
    <section>
      <VStack gap={4}>
        <Heading level={2}>選手CSV一括登録</Heading>
        <Text>必須列は「姓,名,学年」です。プレビューの後に確定します。</Text>
        <TextArea
          label="選手CSV"
          value={csv}
          isDisabled={!!request}
          onChange={(value) => {
            if (pending.current) return;
            setCsv(value);
            setPreview(undefined);
            setErrors([]);
            setResult('');
          }}
          rows={5}
          htmlMaxLength={32000}
        />
        <Button
          label="CSVをプレビュー"
          isDisabled={!csv.trim() || request === 'commit' || awaitingRecovery}
          isLoading={request === 'preview'}
          onClick={async () => {
            if (pending.current || awaitingRecovery || !csv.trim()) return;
            pending.current = true;
            setRequest('preview');
            setResult('');
            setErrors([]);
            setPreview(undefined);
            try {
              setPreview(await api.previewMembers(csv));
            } catch (cause) {
              showError(cause);
            } finally {
              pending.current = false;
              setRequest(undefined);
            }
          }}
        />
        {errors.length > 0 && (
          <ul aria-label="CSVの行エラー">
            {errors.map((error) => (
              <li key={error.row}>
                {error.row}行目: {error.message}
              </li>
            ))}
          </ul>
        )}
        {preview && (
          <>
            <Heading level={3}>確認: {preview.members.length}件</Heading>
            <ul aria-label="CSVプレビュー">
              {preview.members.map((row, index) => (
                <li key={index}>
                  {row.lastName} {row.firstName} · {row.grade}年
                </li>
              ))}
            </ul>
            <HStack gap={2}>
              <Button
                label="CSVを確定"
                variant="primary"
                isDisabled={awaitingRecovery || gradeOperationActive}
                isLoading={request === 'commit'}
                onClick={async () => {
                  if (pending.current || awaitingRecovery || !beginImport())
                    return;
                  pending.current = true;
                  setRequest('commit');
                  setResult('');
                  setErrors([]);
                  try {
                    const value = await api.importMembers(csv);
                    setPreview(undefined);
                    setResult(`${value.count}件を登録しました`);
                    setCsv('');
                    refresh();
                  } catch (cause) {
                    showError(cause);
                    if (!(cause instanceof Rejected)) {
                      setPreview(undefined);
                      recover();
                    }
                  } finally {
                    finishImport();
                    pending.current = false;
                    setRequest(undefined);
                  }
                }}
              />
              <Button
                label="CSV確認を取り消す"
                isDisabled={!!request}
                onClick={() => {
                  if (!pending.current) setPreview(undefined);
                }}
              />
            </HStack>
          </>
        )}
        {result && <output aria-live="polite">{result}</output>}
      </VStack>
    </section>
  );
}
