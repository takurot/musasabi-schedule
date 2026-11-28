import { useState } from 'react';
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
import { memberRecord, type MemberInput } from '../../shared/member-input';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

type Member = z.infer<typeof memberRecord>;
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
const describe = (cause: unknown) =>
  cause instanceof Rejected
    ? cause.message
    : '処理の結果を確認できません。選手一覧を再取得してください。';
const csvErrors = z.object({
  rows: z.array(z.object({ row: z.number(), message: z.string() })),
});

export function ManageMembers() {
  const list = useResource('members', api.members);
  const [member, setMember] = useState<Member | 'new'>();
  const [query, setQuery] = useState('');
  const [bulk, setBulk] = useState<{
    path: string;
    confirmation: string;
    count: number;
    changes?: { memberId: string; from: number; to: number }[];
  }>();
  const [message, setMessage] = useState('');
  const reviewBulk = async (path: string) => {
    try {
      setMessage('');
      setBulk({ path, ...(await api.previewBulk(path)) });
    } catch (cause) {
      setMessage(describe(cause));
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
                onClick={() => setMember('new')}
              />
              <Button
                label="学年一括更新"
                clickAction={() => reviewBulk('/members/advance-grades')}
              />
            </HStack>
            <TextInput label="選手名で検索" value={query} onChange={setQuery} />
            {list.failed && (
              <output role="alert">一覧を取得できませんでした</output>
            )}
            <ul aria-label="選手一覧" className="grid gap-2">
              {list.data?.members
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
                        onClick={() => setMember(row)}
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
              finish={() => {
                list.retry();
                setMember(undefined);
              }}
              cancel={() => setMember(undefined)}
              onFuture={reviewBulk}
            />
          )}
          <ImportMembers refresh={list.retry} />
          {message && <output aria-live="polite">{message}</output>}
          <AlertDialog
            isOpen={!!bulk}
            onOpenChange={(open) => {
              if (!open) setBulk(undefined);
            }}
            title={
              bulk?.changes
                ? '学年を更新しますか？'
                : '今後の予定に追加しますか？'
            }
            description={
              bulk?.changes
                ? `${bulk.count}件。${[1, 2, 3, 4, 5].map((grade) => `${grade}→${grade + 1}年: ${bulk.changes?.filter((change) => change.from === grade).length}件`).join('、')}。6年生は変更しません。`
                : `対象条件に合う未登録の予定 ${bulk?.count ?? 0} 件に追加します。`
            }
            actionLabel="確定する"
            cancelLabel="取り消す"
            onAction={async () => {
              if (!bulk) return;
              try {
                const result = await api.runBulk(bulk.path, bulk.confirmation);
                setMessage(`${result.count}件を更新しました`);
                list.retry();
              } catch (cause) {
                setMessage(describe(cause));
              } finally {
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
  onFuture,
}: {
  member: Member | 'new';
  finish: () => void;
  cancel: () => void;
  onFuture: (path: string) => Promise<void>;
}) {
  const [form, setForm] = useState<MemberInput>(() => {
    if (member === 'new') return initial;
    const { id: _id, ...rest } = member;
    void _id;
    return rest;
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
    <section>
      <VStack gap={4}>
        <Heading level={2}>
          {member === 'new' ? '選手登録' : '選手編集'}
        </Heading>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setBusy(true);
            setError('');
            try {
              await api.writeMember(
                form,
                member === 'new' ? undefined : member.id,
              );
              finish();
            } catch (cause) {
              setError(describe(cause));
            } finally {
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
              />
              <Button label="編集を取り消す" onClick={cancel} />
            </HStack>
            {error && <output role="alert">{error}</output>}
          </VStack>
        </form>
        {member !== 'new' && (
          <Button
            label="今後の予定に追加"
            clickAction={() =>
              onFuture(
                `/members/${encodeURIComponent(member.id)}/future-events`,
              )
            }
          />
        )}
      </VStack>
    </section>
  );
}

function ImportMembers({ refresh }: { refresh: () => void }) {
  const [csv, setCsv] = useState('');
  const [preview, setPreview] =
    useState<Awaited<ReturnType<typeof api.previewMembers>>>();
  const [result, setResult] = useState('');
  const [errors, setErrors] = useState<{ row: number; message: string }[]>([]);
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
          onChange={(value) => {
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
          isDisabled={!csv.trim()}
          clickAction={async () => {
            setResult('');
            setErrors([]);
            setPreview(undefined);
            try {
              setPreview(await api.previewMembers(csv));
            } catch (cause) {
              showError(cause);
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
                clickAction={async () => {
                  setPreview(undefined);
                  try {
                    const value = await api.importMembers(csv);
                    setResult(`${value.count}件を登録しました`);
                    setCsv('');
                    refresh();
                  } catch (cause) {
                    showError(cause);
                  }
                }}
              />
              <Button
                label="CSV確認を取り消す"
                onClick={() => setPreview(undefined)}
              />
            </HStack>
          </>
        )}
        {result && <output aria-live="polite">{result}</output>}
      </VStack>
    </section>
  );
}
