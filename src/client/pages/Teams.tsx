import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { api, Rejected, type Session } from '../api/client';
import { useResource } from '../hooks/useResource';

const roleName = { admin: '管理', general: '一般' };
const errorMessage = (cause: unknown) =>
  cause instanceof Rejected
    ? cause.message
    : '結果を確認できません。画面を再読み込みしてください。';

export function MyTeams({
  session,
  teams,
  failed,
  retry,
  onSwitch,
}: {
  session: Session;
  teams: Awaited<ReturnType<typeof api.accountTeams>>['teams'] | undefined;
  failed: boolean;
  retry: () => void;
  onSwitch: (session: Session) => void;
}) {
  const [teamName, setTeamName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const activate = async (request: () => Promise<Session>) => {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      onSwitch(await request());
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  };

  return (
    <section aria-label="所属チーム">
      <VStack gap={4}>
        <Heading level={2}>所属チーム</Heading>
        {!teams && !failed && <output>所属チームを読み込み中…</output>}
        {failed && <Button label="所属チームを再取得" clickAction={retry} />}
        <VStack gap={2}>
          {teams?.map((team) => (
            <HStack gap={2} wrap="wrap" vAlign="center" key={team.teamId}>
              <Text className="min-w-0 max-w-full wrap-anywhere">
                {team.teamName}（{roleName[team.role]}）
              </Text>
              {team.teamId === session.teamId ? (
                <Text>利用中</Text>
              ) : (
                <Button
                  label={team.teamName + ' に切り替え'}
                  isDisabled={pending}
                  clickAction={() =>
                    void activate(() => api.switchTeam(team.teamId))
                  }
                >
                  切り替える
                </Button>
              )}
            </HStack>
          ))}
        </VStack>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void activate(() => api.createTeam(teamName));
          }}
        >
          <VStack gap={2}>
            <TextInput
              label="新しいチーム名"
              value={teamName}
              onChange={setTeamName}
              isRequired
            />
            <Button type="submit" label="チームを作成" isDisabled={pending} />
          </VStack>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void activate(() => api.joinTeam(inviteCode));
          }}
        >
          <VStack gap={2}>
            <TextInput
              label="招待コード"
              value={inviteCode}
              onChange={setInviteCode}
              isRequired
              autoComplete="off"
            />
            <Button
              type="submit"
              label="招待コードで参加"
              isDisabled={pending}
            />
          </VStack>
        </form>
        {error && <output role="alert">{error}</output>}
      </VStack>
    </section>
  );
}

export function TeamMemberships() {
  const roster = useResource('memberships', api.teamMemberships);
  const [invite, setInvite] =
    useState<Awaited<ReturnType<typeof api.inviteToTeam>>>();
  const [remove, setRemove] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="チームへの招待と所属">
      <VStack gap={4}>
        <Heading level={2}>チームへの招待と所属</Heading>
        <Button
          label="一般メンバーの招待コードを発行"
          isDisabled={pending}
          clickAction={() =>
            void run(async () => setInvite(await api.inviteToTeam()))
          }
        />
        {invite && (
          <VStack gap={2}>
            <Text>招待コードは1回だけ使えます。</Text>
            <output aria-label="発行した招待コード" className="break-all">
              {invite.code}
            </output>
            <Text>
              期限{' '}
              {new Date(invite.expiresAt).toLocaleString('ja-JP', {
                timeZone: 'Asia/Tokyo',
              })}{' '}
              JST
            </Text>
          </VStack>
        )}
        {roster.failed && (
          <Button label="所属一覧を再取得" clickAction={roster.retry} />
        )}
        {roster.data?.members.map((member) => (
          <HStack gap={2} key={member.accountId}>
            <Text>
              {member.loginName}（{roleName[member.role]}）
            </Text>
            {member.role === 'general' &&
              (remove === member.accountId ? (
                <>
                  <Button
                    label="所属解除を確定"
                    isDisabled={pending}
                    clickAction={() =>
                      void run(async () => {
                        await api.removeMembership(member.accountId);
                        setRemove(undefined);
                        roster.retry();
                      })
                    }
                  />
                  <Button
                    label="キャンセル"
                    clickAction={() => setRemove(undefined)}
                    isDisabled={pending}
                  />
                </>
              ) : (
                <Button
                  label={member.loginName + ' の所属を解除'}
                  clickAction={() => setRemove(member.accountId)}
                  isDisabled={pending}
                />
              ))}
          </HStack>
        ))}
        {error && <output role="alert">{error}</output>}
      </VStack>
    </section>
  );
}
