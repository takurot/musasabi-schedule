import { useEffect, useRef, useState } from 'react';
import { AlertDialog } from '@astryxdesign/core/AlertDialog';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  api,
  currentSessionGeneration,
  Rejected,
  type Session,
} from '../api/client';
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
  const readbackTeam = teams?.find(
    (team) =>
      team.teamId !== session.teamId &&
      team.role === 'admin' &&
      pendingTransfer(team.teamId),
  );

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
        {readbackTeam && (
          <Text>
            オーナーの引き継ぎ結果を確認するには「{readbackTeam.teamName}
            」に切り替え、設定を開いてください。
          </Text>
        )}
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

const membershipRoleName = { admin: '管理者', general: '一般' };
const actions = {
  promote: {
    label: '管理者にする',
    title: '管理者にしますか？',
    confirm: '昇格を確定',
    impact:
      '一般から管理者になります。対象者は再ログインまたはこのチームへの入り直しが必要です。',
  },
  demote: {
    label: '一般に戻す',
    title: '一般に戻しますか？',
    confirm: '降格を確定',
    impact:
      '管理者から一般に戻ります。対象者は再ログインまたはこのチームへの入り直し後に、一般として参加・回答できます。',
  },
  remove: {
    label: 'チームから外す',
    title: 'チームから外しますか？',
    confirm: '所属解除を確定',
    impact:
      '対象者はこのチームにアクセスできなくなります。他チームの所属や過去の回答は保持されます。',
  },
  transfer: {
    label: 'オーナーを引き継ぐ',
    title: 'オーナーを引き継ぎますか？',
    confirm: '引き継ぎを確定',
    impact:
      '対象者は管理者からオーナーになり、あなたは管理者として残ります。双方のこのチームのセッションが失効します。再ログイン後にこのチームの設定で所属一覧を確認してください。',
  },
};
type Action = keyof typeof actions;
type Confirmation = {
  action: Action;
  member: Membership;
  teamId: string;
  teamName: string;
};
type Readback = {
  action: Exclude<Action, 'transfer'>;
  member: Membership;
  result: 'acknowledged' | 'unknown' | 'rejected';
  error?: string;
};
const transferKey = (teamId: string) => 'musasabi:ownership-readback:' + teamId;
const transferReadbacks = new Map<string, string>();

function pendingTransfer(teamId: string) {
  try {
    return (
      transferReadbacks.get(teamId) ??
      sessionStorage.getItem(transferKey(teamId))
    );
  } catch {
    return null;
  }
}

function rememberTransfer(teamId: string, accountId: string | null) {
  if (accountId) transferReadbacks.set(teamId, accountId);
  else transferReadbacks.delete(teamId);
  try {
    if (accountId) sessionStorage.setItem(transferKey(teamId), accountId);
    else sessionStorage.removeItem(transferKey(teamId));
  } catch {
    return;
  }
}

export function TeamMemberships({
  teamId,
  promotionTeamName,
}: {
  teamId: string;
  promotionTeamName?: string;
}) {
  const roster = useResource(teamId, api.teamMemberships);
  const rosterHeading = useRef<HTMLHeadingElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const restoreRosterFocus = useRef(false);
  const [invite, setInvite] =
    useState<Awaited<ReturnType<typeof api.inviteToTeam>>>();
  const [change, setChange] = useState<Confirmation>();
  const [password, setPassword] = useState('');
  const [lastChange, setLastChange] = useState<Readback>();
  const [transferTarget, setTransferTarget] = useState(() =>
    pendingTransfer(teamId),
  );
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = confirmation.current;
    if (!dialog) return;
    const restoreFocus = () => {
      if (!restoreRosterFocus.current) return;
      restoreRosterFocus.current = false;
      rosterHeading.current?.focus({ preventScroll: true });
    };
    dialog.addEventListener('close', restoreFocus);
    return () => dialog.removeEventListener('close', restoreFocus);
  }, []);

  useEffect(() => {
    if (transferTarget && roster.data) rememberTransfer(teamId, null);
  }, [roster.data, teamId, transferTarget]);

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

  function clearConfirmation() {
    setPassword('');
    setChange(undefined);
  }

  async function submitChange() {
    if (!change || change.teamId !== teamId) return;
    const { action, member } = change;
    const expectation = {
      expectedRole: member.role,
      revision: member.revision,
    };
    if (action === 'transfer' && !password) return;
    const generation = currentSessionGeneration();
    await run(async () => {
      setLastChange(undefined);
      setTransferTarget(null);
      if (action === 'transfer') {
        setPassword('');
        try {
          await api.transferTeamOwnership(
            teamId,
            member.accountId,
            expectation,
            password,
          );
        } catch (cause) {
          if (cause instanceof Rejected) {
            setError(cause.message);
            return;
          }
          rememberTransfer(teamId, member.accountId);
          setTransferTarget(member.accountId);
          return;
        } finally {
          clearConfirmation();
          roster.retry();
        }
        rememberTransfer(teamId, member.accountId);
        if (generation === currentSessionGeneration())
          window.dispatchEvent(new Event('musasabi:unauthorized'));
        return;
      }

      try {
        if (action === 'remove')
          await api.removeMembership(teamId, member.accountId, expectation);
        else
          await api.changeMembershipRole(
            teamId,
            member.accountId,
            action,
            expectation,
          );
        setLastChange({ action, member, result: 'acknowledged' });
      } catch (cause) {
        setLastChange(
          cause instanceof Rejected
            ? { action, member, result: 'rejected', error: cause.message }
            : { action, member, result: 'unknown' },
        );
      } finally {
        restoreRosterFocus.current = true;
        clearConfirmation();
        roster.retry();
      }
    });
  }

  let feedback: { message: string; error?: boolean } | undefined;
  if (lastChange || transferTarget) {
    if (roster.pending) {
      feedback = { message: '所属一覧を再取得しています…' };
    } else if (roster.failed) {
      feedback = {
        message: '現在の権限を確認できません。所属一覧を再取得してください。',
        error: true,
      };
    } else if (transferTarget) {
      const owner = roster.data?.members.find((member) => member.isOwner);
      feedback =
        owner?.accountId === transferTarget
          ? { message: `${owner.loginName} が現在のオーナーです` }
          : {
              message: '所属一覧で引き継ぎを確認できませんでした。',
              error: true,
            };
    } else if (lastChange) {
      const { action, member, result, error } = lastChange;
      const readback = roster.data?.members.find(
        (row) => row.accountId === member.accountId,
      );
      const role = action === 'promote' ? 'admin' : 'general';
      const verified =
        action === 'remove' ? !readback : readback?.role === role;
      if (result === 'rejected') {
        feedback = { message: error ?? '変更が拒否されました。', error: true };
      } else if (verified) {
        const name = member.loginName;
        const label = membershipRoleName[role];
        feedback = {
          message:
            result === 'acknowledged'
              ? action === 'remove'
                ? `${name} をチームから外しました`
                : `${name} を${label}にしました`
              : action === 'remove'
                ? `${name} は現在このチームに所属していません`
                : `${name} の現在の権限は${label}です`,
        };
      } else {
        feedback = {
          message: '所属一覧で変更を確認できませんでした。',
          error: true,
        };
      }
    }
  }

  const description = change
    ? `チーム「${change.teamName}」の「${change.member.loginName}」（${membershipRoleName[change.member.role]}）。${actions[change.action].impact}`
    : '';
  const confirmationAction =
    change && change.action !== 'transfer'
      ? actions[change.action]
      : actions.promote;
  const close = (open: boolean) => {
    if (!open && !inFlight.current) clearConfirmation();
  };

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
            void run(async () => setInvite(await api.inviteToTeam(teamId)))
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
        {roster.data?.ownerStatus === 'unset' && (
          <Text>
            オーナー未設定。所属の変更が必要な場合は運用担当に連絡してください。
          </Text>
        )}
        {feedback && (
          <output role={feedback.error ? 'alert' : 'status'}>
            {feedback.message}
          </output>
        )}
        {roster.failed && (
          <Button label="所属一覧を再取得" clickAction={roster.retry} />
        )}
        {roster.data?.members.map((member) => {
          const available: Action[] =
            member.role === 'general'
              ? ['promote', 'remove']
              : ['demote', 'remove', 'transfer'];
          return (
            <HStack gap={2} wrap="wrap" vAlign="center" key={member.accountId}>
              <Text className="min-w-0 wrap-anywhere">
                {member.loginName}（
                {member.isOwner ? 'オーナー' : membershipRoleName[member.role]}
                ）
              </Text>
              {promotionTeamName &&
                roster.data?.ownerStatus === 'owner' &&
                !member.isOwner &&
                available.map((action) => (
                  <Button
                    key={action}
                    label={`${member.loginName} ${action === 'transfer' ? 'に' : 'を'}${actions[action].label}`}
                    className="min-h-tap"
                    isDisabled={pending}
                    onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      setChange({
                        action,
                        member,
                        teamId,
                        teamName: promotionTeamName,
                      });
                    }}
                  >
                    {actions[action].label}
                  </Button>
                ))}
            </HStack>
          );
        })}
        <AlertDialog
          ref={confirmation}
          isOpen={!!change && change.action !== 'transfer'}
          onOpenChange={close}
          title={confirmationAction.title}
          description={description}
          actionLabel={confirmationAction.confirm}
          cancelLabel="キャンセル"
          isActionLoading={pending}
          onAction={submitChange}
        />
        {change?.action === 'transfer' && (
          <Dialog
            isOpen
            onOpenChange={close}
            purpose={pending ? 'required' : 'form'}
          >
            <DialogHeader title={actions.transfer.title} />
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submitChange();
              }}
            >
              <VStack gap={4}>
                <Text>{description}</Text>
                <TextInput
                  type="password"
                  label="現在のパスワード"
                  autoComplete="current-password"
                  value={password}
                  onChange={setPassword}
                  isRequired
                  isDisabled={pending}
                />
                <HStack gap={2} wrap="wrap">
                  <Button
                    label="キャンセル"
                    type="button"
                    isDisabled={pending}
                    onClick={clearConfirmation}
                  />
                  <Button
                    label={actions.transfer.confirm}
                    type="submit"
                    variant="destructive"
                    isDisabled={!password || pending}
                    isLoading={pending}
                  />
                </HStack>
              </VStack>
            </form>
          </Dialog>
        )}
        {error && <output role="alert">{error}</output>}
      </VStack>
    </section>
  );
}
