import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import {
  attendance,
  carpool,
  lunchQuantity,
  lunchType,
  maxLunchQuantity,
} from '../../shared/schemas';
import { type LunchMenu } from '../../shared/lunch-menu';
import type { AnswerValues, EventDetail } from '../../shared/schemas';
import type { SaveQueue } from '../hooks/saveQueue';
import { selectClass } from './AnswerFilters';
const label = { present: '出席', absent: '欠席', unanswered: '未回答' };
const answerStyle = {
  present: 'text-schedule-success',
  absent: 'text-schedule-danger',
  unanswered: 'text-schedule-warning',
};
const ride = { required: '必要', not_required: '不要', unanswered: '未回答' };
const messages = {
  idle: '',
  saving: '保存中…',
  saved: '保存済み',
  rejected: '保存できませんでした',
  uncertain: '保存結果を確認できません。再取得してください',
  conflict: '別の回答が先に保存されました。最新値を確認してください',
  reconciled: '最新値を取得しました。内容を確認してください',
};

export function AnswerRow({
  queue,
  event,
  menus,
  online,
  editing,
  onEdit,
  onDone,
  onDismiss,
  reload,
}: {
  queue: SaveQueue;
  event: EventDetail;
  menus: LunchMenu[] | undefined;
  online: boolean;
  editing: boolean;
  onEdit: () => void;
  onDone: (button: HTMLButtonElement) => void;
  onDismiss: (button: HTMLButtonElement | null) => void;
  reload: () => Promise<void>;
}) {
  const row = queue.draft;
  const toggle = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const attendanceInput = useRef<HTMLSelectElement>(null);
  const [next, setNext] = useState<AnswerValues['attendance']>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const disabled = !online || queue.blocked || !row.editable;
  const menu = menus?.find(({ menuNumber }) => menuNumber === row.lunchType);
  useEffect(() => {
    if (editing) attendanceInput.current?.focus();
  }, [editing]);

  function respond(value: AnswerValues['attendance']) {
    if (
      value !== 'present' &&
      row.attendance === 'present' &&
      (row.carpool !== 'unanswered' || row.lunchType !== 0)
    ) {
      setNext(value);
      dialog.current?.showModal();
    } else queue.enqueue({ attendance: value });
  }
  async function reconcile() {
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await reload();
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }
  return (
    <li className="px-2 py-1">
      <VStack gap={1}>
        <section className="grid grid-cols-2 items-center gap-x-2 sm:grid-cols-4">
          <Heading level={3} className="min-w-0 break-words text-base">
            {row.name}（{row.grade}年）
          </Heading>
          <section className="col-span-2 row-start-2 sm:col-start-2 sm:row-start-1">
            <HStack gap={2} wrap="wrap">
              <Text
                className={`whitespace-nowrap ${answerStyle[row.attendance]}`}
              >
                {label[row.attendance]}
              </Text>
              {event.carpoolEnabled && (
                <Text>
                  乗合 {row.attendance === 'present' ? ride[row.carpool] : '—'}
                </Text>
              )}
              {event.lunchEnabled && (
                <Text>
                  弁当{' '}
                  {row.attendance !== 'present'
                    ? '—'
                    : row.lunchType > 0
                      ? `${row.lunchType}番 ${row.lunchQuantity}個`
                      : '不要'}
                </Text>
              )}
            </HStack>
          </section>
          {row.editable && (
            <Button
              ref={toggle}
              className="col-start-2 row-start-1 min-h-tap min-w-tap justify-self-end sm:col-start-4"
              variant="ghost"
              label={
                editing
                  ? `${row.name}の回答編集を閉じる`
                  : `${row.name}の回答を編集`
              }
              aria-expanded={editing}
              isDisabled={!online && !editing}
              onClick={() => {
                if (editing && toggle.current) onDone(toggle.current);
                else onEdit();
              }}
            >
              {editing ? '閉じる' : '編集'}
            </Button>
          )}
        </section>
        {editing && row.editable && (
          <section className="rounded-lg border border-border p-2">
            <HStack gap={2} wrap="wrap">
              <label className="grid gap-1">
                出欠
                <select
                  className={selectClass}
                  ref={attendanceInput}
                  disabled={disabled}
                  value={next ?? row.attendance}
                  onChange={(e) => respond(attendance.parse(e.target.value))}
                >
                  {Object.entries(label).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {event.carpoolEnabled && (
                <label className="grid gap-1">
                  乗合
                  <select
                    className={selectClass}
                    disabled={disabled || row.attendance !== 'present'}
                    value={row.carpool}
                    onChange={(e) =>
                      queue.enqueue({ carpool: carpool.parse(e.target.value) })
                    }
                  >
                    <option value="unanswered">未回答</option>
                    <option value="required">必要</option>
                    <option value="not_required">不要</option>
                  </select>
                </label>
              )}
              {event.lunchEnabled && (
                <label className="grid gap-1">
                  弁当
                  <select
                    className={selectClass}
                    disabled={
                      disabled || row.attendance !== 'present' || !menus
                    }
                    value={row.lunchType}
                    onChange={(e) => {
                      const type = lunchType.parse(Number(e.target.value));
                      queue.enqueue({
                        lunchType: type,
                        lunchQuantity: type === 0 ? 0 : row.lunchQuantity || 1,
                      });
                    }}
                  >
                    <option value="0">不要</option>
                    {menus?.map(({ menuNumber, name, enabled }) => (
                      <option
                        key={menuNumber}
                        value={menuNumber}
                        disabled={!enabled}
                      >
                        {name
                          ? `${menuNumber}番 ${name}`
                          : `種類 ${menuNumber}`}
                        {enabled ? '' : '（注文停止）'}
                      </option>
                    ))}
                    {!menu && row.lunchType > 0 && (
                      <option value={row.lunchType} disabled>
                        種類 {row.lunchType}
                      </option>
                    )}
                  </select>
                </label>
              )}
              {event.lunchEnabled && row.lunchType > 0 && (
                <label className="grid gap-1">
                  弁当の個数
                  <select
                    className={selectClass}
                    disabled={
                      disabled || row.attendance !== 'present' || !menus
                    }
                    value={row.lunchQuantity}
                    onChange={(e) =>
                      queue.enqueue({
                        lunchQuantity: lunchQuantity.parse(
                          Number(e.target.value),
                        ),
                      })
                    }
                  >
                    {Array.from(
                      {
                        length:
                          menu?.enabled === false
                            ? row.lunchQuantity
                            : maxLunchQuantity,
                      },
                      (_, i) => i + 1,
                    ).map((quantity) => (
                      <option key={quantity} value={quantity}>
                        {quantity}個
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </HStack>
          </section>
        )}
        <p
          role="status"
          className={queue.state === 'idle' ? 'sr-only' : undefined}
        >
          {messages[queue.state]}
        </p>
        {queue.blocked &&
          (queue.state === 'reconciled' ? (
            <Button
              label="確認を閉じる"
              onClick={() => {
                queue.dismiss();
                onDismiss(toggle.current);
              }}
            />
          ) : (
            <Button
              label="最新値を再取得"
              isDisabled={refreshing || !online}
              onClick={() => void reconcile()}
            />
          ))}
        {refreshFailed && <p role="alert">最新値を取得できませんでした</p>}
        <dialog
          ref={dialog}
          aria-label="回答の変更を確認"
          className="m-auto max-w-sm rounded-lg border border-border bg-surface p-4 text-primary"
          onClose={() => {
            setNext(undefined);
            attendanceInput.current?.focus();
          }}
        >
          <VStack gap={3}>
            <Heading level={2}>回答の変更を確認</Heading>
            <p>出席から変更すると、乗合と弁当の値は初期値に戻ります。</p>
            <HStack gap={2} wrap="wrap">
              <Button label="取消" onClick={() => dialog.current?.close()} />
              <Button
                label="変更する"
                variant="primary"
                onClick={() => {
                  if (next && online) queue.enqueue({ attendance: next });
                  dialog.current?.close();
                }}
              />
            </HStack>
          </VStack>
        </dialog>
      </VStack>
    </li>
  );
}
