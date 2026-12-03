import { useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading } from '@astryxdesign/core/Text';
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
const icon = { present: '✓', absent: '×', unanswered: 'ⓘ' };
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
  reload,
}: {
  queue: SaveQueue;
  event: EventDetail;
  menus: LunchMenu[] | undefined;
  online: boolean;
  reload: () => Promise<void>;
}) {
  const row = queue.draft;
  const dialog = useRef<HTMLDialogElement>(null);
  const attendanceInput = useRef<HTMLSelectElement>(null);
  const [next, setNext] = useState<AnswerValues['attendance']>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const disabled = !online || queue.blocked || !row.editable;
  const menu = menus?.find(({ menuNumber }) => menuNumber === row.lunchType);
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
    <li>
      <Card>
        <VStack gap={2}>
          <Heading level={3}>
            {row.name}（{row.grade}年）
          </Heading>
          <p className={`rounded-lg bg-surface ${answerStyle[row.attendance]}`}>
            {icon[row.attendance]} {label[row.attendance]}
          </p>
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
                  disabled={disabled || row.attendance !== 'present' || !menus}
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
                      {name ?? `種類 ${menuNumber}`}
                      {enabled ? '' : '（注文停止）'}
                    </option>
                  ))}
                  {!menus && row.lunchType > 0 && (
                    <option value={row.lunchType}>種類 {row.lunchType}</option>
                  )}
                </select>
              </label>
            )}
            {event.lunchEnabled && row.lunchType > 0 && (
              <label className="grid gap-1">
                弁当の個数
                <select
                  className={selectClass}
                  disabled={disabled || row.attendance !== 'present' || !menus}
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
          {queue.state !== 'idle' && (
            <p role="status">{messages[queue.state]}</p>
          )}
          {queue.blocked &&
            (queue.state === 'reconciled' ? (
              <Button label="確認を閉じる" onClick={() => queue.dismiss()} />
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
      </Card>
    </li>
  );
}
