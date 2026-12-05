import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import {
  answerLunchOrders,
  attendance,
  carpool,
  maxAnswerRemarksLength,
  maxLunchQuantity,
} from '../../shared/schemas';
import type { LunchMenu } from '../../shared/lunch-menu';
import type { AnswerValues, EventDetail } from '../../shared/schemas';
import type { SaveQueue } from '../hooks/saveQueue';
import { selectClass } from './AnswerFilters';

const label = { present: '出席', absent: '欠席', unanswered: '未回答' };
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

type LunchOrders = ReturnType<typeof answerLunchOrders>;
const quantityTotal = (orders: LunchOrders) =>
  orders.reduce((sum, order) => sum + order.quantity, 0);

function LunchValue({ orders }: { orders: LunchOrders }) {
  if (!orders.length) return '不要';
  return (
    <>
      {orders.map(({ menuNumber, quantity }, index) => (
        <Text
          as="span"
          color="inherit"
          className="inline-block whitespace-nowrap"
          key={menuNumber}
        >
          {index > 0 ? '・' : ''}
          {menuNumber}番 {quantity}個
        </Text>
      ))}
      {orders.length > 1 && (
        <Text
          as="span"
          color="inherit"
          className="inline-block whitespace-nowrap"
        >
          （計{quantityTotal(orders)}個）
        </Text>
      )}
    </>
  );
}

function LunchOrderInput({
  orders,
  menus,
  disabled,
  onChange,
}: {
  orders: LunchOrders;
  menus: LunchMenu[];
  disabled: boolean;
  onChange: (orders: LunchOrders) => void;
}) {
  const [added, setAdded] = useState<number[]>([]);
  const quantities = new Map(
    orders.map((order) => [order.menuNumber, order.quantity]),
  );
  const numbers = [...new Set([...quantities.keys(), ...added])].sort(
    (a, b) => a - b,
  );
  const remaining = maxLunchQuantity - quantityTotal(orders);
  const available = menus.filter(
    (menu) => menu.enabled && !numbers.includes(menu.menuNumber),
  );
  return (
    <VStack gap={2}>
      {numbers.map((menuNumber) => {
        const menu = menus.find((choice) => choice.menuNumber === menuNumber);
        const quantity = quantities.get(menuNumber) ?? 0;
        return (
          <label className="grid min-w-0 gap-1" key={menuNumber}>
            {menuNumber}番の個数
            <select
              className={selectClass}
              aria-label={`${menuNumber}番の個数`}
              value={quantity}
              disabled={disabled}
              onChange={(event) => {
                const next = Number(event.target.value);
                setAdded((current) =>
                  current.includes(menuNumber)
                    ? current
                    : [...current, menuNumber],
                );
                const others = orders.filter(
                  (order) => order.menuNumber !== menuNumber,
                );
                onChange(
                  (next
                    ? [...others, { menuNumber, quantity: next }]
                    : others
                  ).sort((a, b) => a.menuNumber - b.menuNumber),
                );
              }}
            >
              {Array.from(
                { length: 1 + quantity + (menu?.enabled ? remaining : 0) },
                (_, count) => (
                  <option key={count} value={count}>
                    {count}個
                  </option>
                ),
              )}
            </select>
            {(menu?.name || menu?.enabled === false) && (
              <Text type="supporting">
                {menu?.name}
                {menu?.enabled === false ? '（注文停止）' : ''}
              </Text>
            )}
          </label>
        );
      })}
      <label className="grid min-w-0 gap-1">
        弁当の種類を追加
        <select
          className={selectClass}
          value=""
          disabled={disabled || !available.length}
          onChange={(event) => {
            const menuNumber = Number(event.target.value);
            if (available.some((menu) => menu.menuNumber === menuNumber))
              setAdded((current) => [...current, menuNumber]);
          }}
        >
          <option value="">種類を選択</option>
          {available.map(({ menuNumber, name }) => (
            <option key={menuNumber} value={menuNumber}>
              {menuNumber}番{name ? ` ${name}` : ''}
            </option>
          ))}
        </select>
      </label>
      <Text type="supporting">残り {remaining}個</Text>
    </VStack>
  );
}

export function AnswerRow({
  queue,
  event,
  menus,
  online,
  editing,
  onEdit,
  onFocusChange,
  onRemarksDirty,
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
  onFocusChange: (focused: boolean) => void;
  onRemarksDirty: (dirty: boolean) => void;
  onDone: (target: Pick<HTMLElement, 'focus'> | null) => void;
  onDismiss: (target: Pick<HTMLElement, 'focus'> | null) => void;
  reload: () => Promise<void>;
}) {
  const row = queue.draft;
  const rowElement = useRef<HTMLLIElement>(null);
  const attendanceInput = useRef<HTMLSelectElement>(null);
  const carpoolInput = useRef<HTMLSelectElement>(null);
  const waitingForDismissFocus = useRef<SaveQueue['failedField']>(undefined);
  const editorId = useId();
  const lunchTrigger = useRef<HTMLButtonElement>(null);
  const remarksInput = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [next, setNext] = useState<AnswerValues['attendance']>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const disabled = !online || queue.blocked || !row.editable;
  const present = row.attendance === 'present';
  const orders = answerLunchOrders(row);
  const remarks = row.remarks ?? '';
  const [remarksDraft, setRemarksDraft] = useState(remarks);
  useEffect(() => {
    if (!editing) return;
    const first = panel.current?.querySelector<HTMLElement>(
      'select:not(:disabled)',
    );
    (first ?? panel.current)?.focus();
  }, [editing]);

  useLayoutEffect(() => {
    const field = waitingForDismissFocus.current;
    if (queue.state !== 'idle' || !field) return;
    waitingForDismissFocus.current = undefined;
    const active = document.activeElement;
    if (active !== document.body && !rowElement.current?.contains(active))
      return;
    const target =
      field === 'attendance'
        ? attendanceInput.current
        : field === 'carpool'
          ? carpoolInput.current
          : field === 'remarks'
            ? remarksInput.current
            : lunchTrigger.current;
    onDismiss(target && !target.disabled ? target : rowElement.current);
  }, [queue.state, onDismiss]);

  function respond(value: AnswerValues['attendance']) {
    if (
      value !== 'present' &&
      present &&
      (row.carpool !== 'unanswered' || orders.length > 0)
    ) {
      setNext(value);
      dialog.current?.showModal();
    } else if (value === 'present') {
      queue.enqueue({ attendance: value });
    } else {
      queue.enqueue({ attendance: value, lunchOrders: [] });
    }
  }
  async function reconcile() {
    const keepDraft =
      queue.failedField !== 'remarks' &&
      remarksDraft.trim() !== (queue.row.remarks ?? '');
    setRefreshing(true);
    setRefreshFailed(false);
    try {
      await reload();
      if (queue.state === 'reconciled') {
        const latestRemarks = queue.row.remarks ?? '';
        if (!keepDraft) setRemarksDraft(latestRemarks);
        onRemarksDirty(keepDraft && remarksDraft.trim() !== latestRemarks);
      }
    } catch {
      setRefreshFailed(true);
    } finally {
      setRefreshing(false);
    }
  }
  function closeEditor() {
    onDone(lunchTrigger.current);
  }
  function inlineChoice(
    item: 'attendance' | 'carpool',
    options: Record<string, string>,
    value: string,
    onChange: (value: string) => void,
  ) {
    const isAttendance = item === 'attendance';
    const name = isAttendance ? '出欠' : '乗合';
    const available = isAttendance || present;
    let background = '';
    if (available) {
      if (value === 'present' || value === 'required')
        background = 'bg-schedule-success-surface!';
      else if (value === 'absent') background = 'bg-schedule-danger-surface!';
      else if (value === 'not_required') background = 'bg-muted!';
    }
    const heading = (
      <Text as="span" type="supporting" color="secondary">
        {name}
      </Text>
    );
    const reason = !available && (
      <Text as="span" type="supporting" color="secondary">
        出席時のみ
      </Text>
    );
    if (!row.editable)
      return (
        <section className="grid min-w-0 content-start gap-1 border-s border-border ps-2">
          {heading}
          <Text
            color={available ? 'primary' : 'secondary'}
            className={`rounded-lg px-2 ${background}`}
          >
            {available ? options[value] : '—'}
          </Text>
          {reason}
        </section>
      );
    return (
      <label className="grid min-w-0 content-start gap-1">
        {heading}
        <select
          ref={isAttendance ? attendanceInput : carpoolInput}
          className={`${selectClass} w-full ${background}`}
          aria-label={`${row.name}の${name}`}
          disabled={disabled || !available}
          value={available ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        >
          {available ? (
            Object.entries(options).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))
          ) : (
            <option value="">—</option>
          )}
        </select>
        {reason}
      </label>
    );
  }
  function lunchField() {
    const available = present && !!menus;
    const showOrder = present && orders.length > 0;
    const orderLabel = orders
      .map(({ menuNumber, quantity }) => `${menuNumber}番 ${quantity}個`)
      .join('、');
    const color = showOrder
      ? 'bg-schedule-order-surface! text-schedule-order-text!'
      : available
        ? 'bg-muted! text-primary!'
        : 'text-secondary';
    const content = (
      <Text as="span" color="inherit" className="block min-w-0 text-start">
        <Text as="span" type="supporting" color="inherit" className="block">
          弁当
        </Text>
        <Text as="span" color="inherit" className="block wrap-anywhere">
          {available || showOrder ? <LunchValue orders={orders} /> : '—'}
        </Text>
      </Text>
    );
    if (!row.editable || !available) {
      return (
        <section
          className={`min-w-0 rounded-lg border-s border-border px-2 ${color}`}
        >
          {content}
          {!available && (
            <Text as="span" type="supporting" color="inherit" className="block">
              {present ? '選択肢の取得待ち' : '出席時のみ'}
            </Text>
          )}
        </section>
      );
    }
    return (
      <Button
        label={`${row.name}の弁当を編集（${orderLabel || '不要'}）`}
        className={`min-h-tap min-w-0 w-full whitespace-normal text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${color}`}
        ref={lunchTrigger}
        aria-expanded={editing}
        aria-controls={editing ? editorId : undefined}
        aria-disabled={disabled && !editing}
        onClick={() => {
          if (editing) closeEditor();
          else if (!disabled) onEdit();
        }}
      >
        {content}
      </Button>
    );
  }
  return (
    <li
      ref={rowElement}
      data-answer-row={row.memberId}
      tabIndex={-1}
      className="bg-surface px-2 py-1 first:rounded-t-lg last:rounded-b-lg even:bg-body"
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onFocusChange(false);
      }}
    >
      <VStack gap={2}>
        <Heading level={3} className="min-w-0 break-words text-base">
          {row.name}（{row.grade}年）
        </Heading>
        <section
          className={`grid grid-cols-2 items-stretch gap-2 ${event.carpoolEnabled && event.lunchEnabled ? 'sm:grid-cols-3' : ''}`}
        >
          {inlineChoice('attendance', label, next ?? row.attendance, (value) =>
            respond(attendance.parse(value)),
          )}
          {event.carpoolEnabled &&
            inlineChoice('carpool', ride, row.carpool, (value) =>
              queue.enqueue({ carpool: carpool.parse(value) }),
            )}
          {event.lunchEnabled && lunchField()}
        </section>
        {row.editable ? (
          <section className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
            <TextArea
              ref={remarksInput}
              label={`${row.name}の備考`}
              description="チーム内で共有されます。"
              rows={1}
              size="sm"
              containerClassName="min-w-0 wrap-anywhere"
              value={remarksDraft}
              htmlMaxLength={maxAnswerRemarksLength}
              isDisabled={disabled}
              onChange={(value) => {
                setRemarksDraft(value);
                onRemarksDirty(value.trim() !== remarks);
              }}
            />
            <Button
              label="備考を保存"
              isDisabled={disabled || remarksDraft.trim() === remarks}
              onClick={(event) => {
                const value = remarksDraft.trim();
                if (document.activeElement === event.currentTarget)
                  remarksInput.current?.focus();
                setRemarksDraft(value);
                queue.enqueue({ remarks: value || null });
                onRemarksDirty(false);
              }}
            />
          </section>
        ) : (
          remarks && (
            <section>
              <Text type="supporting" color="secondary">
                備考
              </Text>
              <Text className="whitespace-pre-wrap wrap-anywhere">
                {remarks}
              </Text>
            </section>
          )
        )}
        {editing && row.editable && (
          <section
            id={editorId}
            ref={panel}
            tabIndex={-1}
            aria-label="弁当の入力"
            className="rounded-lg border border-border p-2"
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !dialog.current?.open)
                closeEditor();
            }}
          >
            <VStack gap={2}>
              <LunchOrderInput
                orders={orders}
                menus={menus ?? []}
                disabled={disabled || !present || !menus}
                onChange={(lunchOrders) => queue.enqueue({ lunchOrders })}
              />
              <Button label="回答編集を閉じる" onClick={closeEditor} />
            </VStack>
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
                waitingForDismissFocus.current =
                  queue.failedField ?? (editing ? 'lunch' : 'attendance');
                if (rowElement.current?.contains(document.activeElement))
                  rowElement.current.focus();
                queue.dismiss();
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
                  if (next && !disabled)
                    queue.enqueue({ attendance: next, lunchOrders: [] });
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
