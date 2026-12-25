import { useRef, useState, type ReactNode } from 'react';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Button } from '@astryxdesign/core/Button';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';
import { TeamMemberships } from './Teams';

export function AdminSettings({
  personal,
  teamId,
  teamName,
  teams,
  passwordSettings,
}: {
  personal?: true;
  teamId?: string;
  teamName?: string;
  teams?: ReactNode;
  passwordSettings?: ReactNode;
}) {
  return (
    <Layout>
      <LayoutContent>
        <VStack gap={4}>
          <Heading level={1}>設定</Heading>
          <Button label="選手管理" href="/admin/members" />
          {teams}
          <TeamSettings />
          {teamId && (
            <TeamMemberships
              key={teamId}
              teamId={teamId}
              promotionTeamName={personal ? teamName : undefined}
            />
          )}
          {personal ? passwordSettings : <SharedPasswordSettings />}
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

function SharedPasswordSettings() {
  const [role, setRole] = useState<'general' | 'admin'>('general');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  return (
    <section>
      <VStack gap={4}>
        <Heading level={2}>共有パスワードの変更</Heading>
        <Text>
          変更した共有ログインは、他の端末で再ログインが必要になります。
        </Text>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (pending) return;
            setPending(true);
            setMessage(undefined);
            try {
              await api.changePassword(role, current, next);
              setMessage({ text: 'パスワードを変更しました', error: false });
            } catch (cause) {
              setMessage({
                text:
                  cause instanceof Rejected
                    ? cause.message
                    : '変更を確認できません。再ログインして確認してください。',
                error: true,
              });
            } finally {
              setCurrent('');
              setNext('');
              setPending(false);
            }
          }}
        >
          <VStack gap={4}>
            <label className="grid gap-2">
              変更対象
              <select
                className="min-h-tap"
                value={role}
                onChange={(event) =>
                  setRole(event.target.value === 'admin' ? 'admin' : 'general')
                }
              >
                <option value="general">一般ログイン</option>
                <option value="admin">管理ログイン</option>
              </select>
            </label>
            <TextInput
              type="password"
              label="現在の管理パスワード"
              value={current}
              onChange={setCurrent}
              autoComplete="current-password"
              size="lg"
              isRequired
            />
            <TextInput
              type="password"
              label="新しいパスワード"
              description="10文字以上"
              value={next}
              onChange={setNext}
              autoComplete="new-password"
              size="lg"
              isRequired
            />
            <Button
              label="パスワードを変更"
              type="submit"
              variant="primary"
              size="lg"
              isLoading={pending}
            />
            {message && (
              <output role={message.error ? 'alert' : 'status'}>
                {message.text}
              </output>
            )}
          </VStack>
        </form>
      </VStack>
    </section>
  );
}

function TeamSettings() {
  const settings = useResource('admin-settings', api.teamSettings);
  const audit = useResource('audit', api.audit);
  const [choice, setChoice] = useState<'full_name' | 'last_name'>();
  const [message, setMessage] = useState('');
  const saving = useRef(false);
  const [pending, setPending] = useState(false);
  const mode = choice ?? settings.data?.memberNameDisplay;
  return (
    <section>
      <VStack gap={4}>
        <Heading level={2}>選手の表示名</Heading>
        {settings.failed && (
          <VStack gap={2}>
            <output role="alert">現在の設定を取得できませんでした</output>
            <Button label="表示名設定を再取得" onClick={settings.retry} />
          </VStack>
        )}
        <label className="grid gap-2">
          一般ログインの表示
          <select
            className="min-h-tap"
            value={mode ?? ''}
            disabled={!settings.data || pending}
            onChange={(event) =>
              setChoice(
                event.target.value === 'last_name' ? 'last_name' : 'full_name',
              )
            }
          >
            <option value="full_name">姓名</option>
            <option value="last_name">姓のみ</option>
          </select>
        </label>
        <Button
          label="表示名設定を保存"
          isDisabled={!settings.data || !mode}
          isLoading={pending}
          clickAction={async () => {
            if (!settings.data || !mode || saving.current) return;
            saving.current = true;
            setPending(true);
            setMessage('');
            try {
              await api.writeTeamSettings(mode);
              setMessage('表示名設定を保存しました');
              setChoice(undefined);
              settings.retry();
              audit.retry();
            } catch (cause) {
              if (cause instanceof Rejected) setMessage(cause.message);
              else {
                setMessage(
                  '保存結果を確認できなかったため、現在の設定を読み直します。',
                );
                setChoice(undefined);
                settings.retry();
              }
            } finally {
              saving.current = false;
              setPending(false);
            }
          }}
        />
        {message && <output aria-live="polite">{message}</output>}
        <Heading level={2}>最近の操作履歴</Heading>
        <Button label="変更履歴" href="/admin/audit-logs" />
        {audit.failed && (
          <VStack gap={2}>
            <output role="alert">操作履歴を取得できませんでした</output>
            <Button label="操作履歴を再取得" onClick={audit.retry} />
          </VStack>
        )}
        <ul
          aria-label="操作履歴"
          // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- Keyboard users need focus to scroll this list.
          tabIndex={0}
          className="max-h-60 overflow-auto rounded-lg focus-visible:outline-2 focus-visible:outline-accent"
        >
          {audit.data?.entries.map((row) => (
            <li key={row.id} className="wrap-anywhere">
              {row.operatorName ?? '（未設定）'} · {row.action} ·{' '}
              {row.entityType}
            </li>
          ))}
        </ul>
      </VStack>
    </section>
  );
}
