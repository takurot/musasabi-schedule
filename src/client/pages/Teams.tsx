import { useEffect, useRef, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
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

type Membership = Awaited<
  ReturnType<typeof api.teamMemberships>
>['members'][number];

export function TeamMemberships({
  teamId = '',
  promotionTeamName,
}: {
  teamId?: string;
  promotionTeamName?: string;
}) {
  const roster = useResource(teamId, api.teamMemberships);
  const rosterHeading = useRef<HTMLHeadingElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const restoreRosterFocus = useRef(false);
  const [invite, setInvite] =
    useState<Awaited<ReturnType<typeof api.inviteToTeam>>>();
  const [remove, setRemove] = useState<string>();
  const [promotion, setPromotion] = useState<{
    member: Membership;
    teamId: string;
    teamName: string;
  }>();
  const [lastPromotion, setLastPromotion] = useState<{
    member: Membership;
    result: 'acknowledged' | 'unknown' | 'rejected';
    error?: string;
  }>();
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');
  const canPromote = Boolean(teamId && promotionTeamName);

  useEffect(() => {
    if (!canPromote) return;
    const dialog = confirmation.current;
    if (!dialog) return;
    const restoreFocus = () => {
      if (!restoreRosterFocus.current) return;
      restoreRosterFocus.current = false;
      if (
        document.activeElement === document.body ||
        dialog.contains(document.activeElement)
      )
        rosterHeading.current?.focus({ preventScroll: true });
    };
    dialog.addEventListener('close', restoreFocus);
    return () => dialog.removeEventListener('close', restoreFocus);
  }, [canPromote]);

  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  let feedback: { message: string; error?: true } | undefined;
  if (lastPromotion) {
    const { accountId, loginName } = lastPromotion.member;
    const readback = roster.data?.members.find(
      (member) => member.accountId === accountId,
    );
    if (roster.pending) {
      feedback = { message: '所属一覧を再取得しています…' };
    } else if (roster.failed) {
      feedback = {
        message: '現在の権限を確認できません。所属一覧を再取得してください。',
        error: true,
      };
    } else if (readback?.role === 'admin') {
      feedback = {
        message:
          lastPromotion.result === 'acknowledged'
            ? `${loginName} を管理者にしました`
            : `${loginName} の現在の権限は管理者です`,
      };
    } else if (lastPromotion.result === 'rejected' && lastPromotion.error) {
      feedback = { message: lastPromotion.error, error: true };
    } else {
      feedback = {
        message: '現在の所属一覧で管理者権限を確認できませんでした。',
        error: true,
      };
    }
  }

  return (
    <section aria-label="チームへの招待と所属">
      <VStack gap={4}>
        <Heading level={2} tabIndex={-1} ref={rosterHeading}>
          チームへの招待と所属
        </Heading>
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
        {feedback && (
          <output role={feedback.error ? 'alert' : 'status'}>
            {feedback.message}
          </output>
        )}
        {roster.failed && (
          <Button label="所属一覧を再取得" clickAction={roster.retry} />
        )}
        {roster.data?.members.map((member) => (
          <HStack gap={2} wrap="wrap" vAlign="center" key={member.accountId}>
            <Text className="min-w-0 wrap-anywhere">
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
                <>
                  {teamId && promotionTeamName && (
                    <Button
                      label={member.loginName + ' を管理者にする'}
                      className="min-h-tap"
                      isDisabled={pending}
                      onClick={(event) => {
                        event.currentTarget.focus({ preventScroll: true });
                        setPromotion({
                          member,
                          teamId,
                          teamName: promotionTeamName,
                        });
                      }}
                    >
                      管理者にする
                    </Button>
                  )}
                  <Button
                    label={member.loginName + ' の所属を解除'}
                    clickAction={() => setRemove(member.accountId)}
                    isDisabled={pending}
                  />
                </>
              ))}
          </HStack>
        ))}
        {canPromote && (
          <AlertDialog
            ref={confirmation}
            isOpen={!!promotion}
            onOpenChange={(open) => {
              if (!open && !inFlight.current) setPromotion(undefined);
            }}
            title="管理者にしますか？"
            description={
              promotion
                ? `チーム「${promotion.teamName}」の「${promotion.member.loginName}」に管理権限を付与します。対象者はこのチームに入り直すと管理機能を使えます。`
                : ''
            }
            actionLabel="昇格を確定"
            cancelLabel="キャンセル"
            isActionLoading={pending}
            onAction={() =>
              run(async () => {
                if (!promotion) return;
                const { member, teamId } = promotion;
                try {
                  await api.promoteMembership(member.accountId, teamId);
                  setLastPromotion({ member, result: 'acknowledged' });
                } catch (cause) {
                  setLastPromotion(
                    cause instanceof Rejected
                      ? { member, result: 'rejected', error: cause.message }
                      : { member, result: 'unknown' },
                  );
                } finally {
                  restoreRosterFocus.current = true;
                  setPromotion(undefined);
                  roster.retry();
                }
              })
            }
          />
        )}
        {error && <output role="alert">{error}</output>}
      </VStack>
    </section>
  );
}
