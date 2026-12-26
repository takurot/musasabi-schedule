import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import {
  HStack,
  Layout,
  LayoutContent,
  VStack,
} from '@astryxdesign/core/Layout';
import { Table } from '@astryxdesign/core/Table';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  auditFilters,
  auditTargetTypes,
  type AuditEntry,
} from '../../shared/audit-list';
import { api } from '../api/client';
import { useResource } from '../hooks/useResource';
import { selectClass } from '../components/AnswerFilters';

const fields = { operator: '', entityType: '', entityId: '', from: '', to: '' };
const labels = {
  answer: '回答',
  event: '予定',
  event_driver: '配車担当',
  event_carpool_plan: '配車割り当て',
  member: '選手',
  report: '帳票',
  team_settings: 'チーム設定',
  team_login: '共有ログイン',
  personal_account: '個人アカウント',
  team_membership: 'チーム所属',
  lunch_menu: '弁当メニュー',
};
const jst = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo',
  dateStyle: 'short',
  timeStyle: 'medium',
});
const columns = [
  {
    key: 'createdAt',
    header: '日時（JST）',
    renderCell: (row: AuditEntry) => {
      const date = new Date(row.createdAt);
      return Number.isFinite(date.getTime()) ? jst.format(date) : '不明';
    },
  },
  {
    key: 'operatorName',
    header: '操作者',
    renderCell: (row: AuditEntry) => (
      <p className="wrap-anywhere">{row.operatorName || '（未設定）'}</p>
    ),
  },
  {
    key: 'action',
    header: '操作',
    renderCell: (row: AuditEntry) => {
      if (row.action === 'team_membership.bootstrap_admin')
        return '最初の個人管理者の設定';
      if (row.action === 'team_membership.owner_setup')
        return 'オーナーの初期設定';
      if (row.action === 'team_membership.owner_recover')
        return 'オーナーの復旧';
      if (row.action === 'team_membership.promote') return '管理権限の付与';
      if (row.action === 'team_membership.demote') return '管理権限の解除';
      if (row.action === 'team_membership.transfer')
        return 'オーナーの引き継ぎ';
      if (
        row.action === 'password_change' &&
        row.entityType === 'personal_account'
      )
        return '個人パスワードの変更';
      if (row.action === 'team_membership.remove') return 'チーム所属の解除';
      return row.action;
    },
  },
  {
    key: 'target',
    header: '対象',
    renderCell: (row: AuditEntry) => (
      <p className="break-all">
        {labels[row.entityType as keyof typeof labels] ?? row.entityType} ·{' '}
        {row.entityId}
      </p>
    ),
  },
];
const readPage = (key: string) =>
  api.auditPage(key.slice(key.indexOf(':') + 1));

export function AuditLogs() {
  const [draft, setDraft] = useState(fields);
  const [error, setError] = useState(false);
  const [nav, setNav] = useState({ filters: '', cursors: [''], revision: 0 });
  const cursor = nav.cursors.at(-1);
  const query = new URLSearchParams(nav.filters);
  query.set('limit', '25');
  if (cursor) query.set('cursor', cursor);
  const list = useResource(`${nav.revision}:${query}`, readPage);
  const update = (field: keyof typeof fields, value: string) => {
    setDraft((old) => ({ ...old, [field]: value }));
    setError(false);
  };
  const apply = (filters: string) =>
    setNav((old) => ({ filters, cursors: [''], revision: old.revision + 1 }));
  const navigate = (cursors: string[]) =>
    setNav((old) => ({ ...old, cursors, revision: old.revision + 1 }));
  return (
    <Layout>
      <LayoutContent padding={0}>
        <VStack padding={4} gap={8}>
          <VStack gap={6} paddingBlockEnd={4}>
            <Heading level={1}>変更履歴</Heading>
            <Button label="管理設定に戻る" href="/admin/settings" />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const filters = Object.fromEntries(
                  Object.entries(draft)
                    .map(([name, value]) => [name, value.trim()])
                    .filter(([, value]) => value),
                );
                const checked = auditFilters.safeParse(filters);
                setError(!checked.success);
                if (checked.success)
                  apply(new URLSearchParams(filters).toString());
              }}
            >
              <VStack gap={4}>
                <TextInput
                  label="操作者"
                  description="ログイン名、または旧履歴に記録された操作者名と完全一致。"
                  value={draft.operator}
                  onChange={(v) => update('operator', v)}
                />
                <label className="grid gap-1">
                  対象種別
                  <select
                    className={selectClass}
                    value={draft.entityType}
                    onChange={(e) => update('entityType', e.target.value)}
                  >
                    <option value="">すべて</option>
                    {auditTargetTypes.map((value) => (
                      <option key={value} value={value}>
                        {labels[value]}
                      </option>
                    ))}
                  </select>
                </label>
                <TextInput
                  label="対象ID"
                  description={
                    '対象種別の指定が必要です。回答は ["予定ID","選手ID"]、帳票は YYYY-MM の形式です。'
                  }
                  value={draft.entityId}
                  onChange={(v) => update('entityId', v)}
                />
                <TextInput
                  label="開始日（JST）"
                  placeholder="YYYY-MM-DD"
                  value={draft.from}
                  onChange={(v) => update('from', v)}
                />
                <TextInput
                  label="終了日（JST）"
                  placeholder="YYYY-MM-DD"
                  value={draft.to}
                  onChange={(v) => update('to', v)}
                />
                {error && (
                  <p
                    role="alert"
                    className="bg-schedule-danger-surface p-2 text-schedule-danger"
                  >
                    ⚠ 操作者名、対象ID、日付の形式・順序を確認してください。
                  </p>
                )}
                <HStack gap={2} wrap="wrap">
                  <Button label="絞り込む" type="submit" variant="primary" />
                  <Button
                    label="リセット"
                    type="button"
                    onClick={() => {
                      setDraft(fields);
                      setError(false);
                      apply('');
                    }}
                  />
                </HStack>
              </VStack>
            </form>
          </VStack>
          <VStack gap={6}>
            <Heading level={2}>検索結果</Heading>
            {list.failed ? (
              <VStack gap={2}>
                <p
                  role="alert"
                  className="bg-schedule-danger-surface p-2 text-schedule-danger"
                >
                  ⚠ 変更履歴を取得できませんでした
                </p>
                <Button label="再試行" onClick={list.retry} />
              </VStack>
            ) : !list.data ? (
              <p role="status">… 変更履歴を読み込み中</p>
            ) : list.data.entries.length === 0 ? (
              <p role="status">一致する変更履歴はありません</p>
            ) : (
              <section
                key={nav.revision}
                aria-label="操作履歴一覧"
                // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- Keyboard users need focus to scroll this region.
                tabIndex={0}
                className="max-h-96 overflow-auto rounded-lg focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Table data={list.data.entries} columns={columns} idKey="id" />
              </section>
            )}
            <HStack gap={2} wrap="wrap">
              <Button
                label="前へ"
                isDisabled={nav.cursors.length === 1}
                onClick={() => navigate(nav.cursors.slice(0, -1))}
              />
              <Text>{nav.cursors.length}ページ</Text>
              <Button
                label="次へ"
                isDisabled={!list.data?.nextCursor}
                onClick={() => {
                  if (list.data?.nextCursor)
                    navigate([...nav.cursors, list.data.nextCursor]);
                }}
              />
            </HStack>
          </VStack>
        </VStack>
      </LayoutContent>
    </Layout>
  );
}
