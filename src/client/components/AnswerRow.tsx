import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextArea } from '@astryxdesign/core/TextArea';
import {
  attendanceLabels,
  carpoolLabels,
  isAttending,
  isRideRequested,
} from '../../shared/answer-options';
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

const attendanceOptions = { ...attendanceLabels, unanswered: '' };
const carpoolOptions = { ...carpoolLabels, unanswered: '' };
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
const fieldClass = 'row-span-3 grid min-w-0 grid-rows-subgrid';
const readOnlyValueClass = 'flex min-h-tap items-center rounded-lg px-2';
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
  onChange: (
    menuNumber: number,
    quantity: number,
    input: HTMLSelectElement,
  ) => void;
}) {
  const menuLabelId = useId();
  const quantities = new Map(
    orders.map((order) => [order.menuNumber, order.quantity]),
  );
  const numbers = [
    ...new Set([
      ...menus.filter((menu) => menu.enabled).map((menu) => menu.menuNumber),
      ...quantities.keys(),
    ]),
  ].sort((a, b) => a - b);
  const remaining = maxLunchQuantity - quantityTotal(orders);
  if (!numbers.length) return <Text>注文できる弁当はありません。</Text>;
  return (
    <VStack gap={1}>
      {numbers.map((menuNumber) => {
        const menu = menus.find((choice) => choice.menuNumber === menuNumber);
        const quantity = quantities.get(menuNumber) ?? 0;
        return (
          <label
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border py-1"
            key={menuNumber}
          >
            <Text
              as="span"
              id={`${menuLabelId}-${menuNumber}`}
              className="wrap-anywhere"
            >
              {menuNumber}番{menu?.name ? ` ${menu.name}` : ''}
              {!menu?.enabled && '（注文停止）'}
            </Text>
            <select
              className={selectClass}
              aria-label={`${menuNumber}番の個数`}
              aria-describedby={`${menuLabelId}-${menuNumber}`}
              data-lunch-number={menuNumber}
              value={quantity}
              disabled={disabled}
              onChange={(event) =>
                onChange(
                  menuNumber,
                  Number(event.target.value),
                  event.currentTarget,
                )
              }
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
          </label>
        );
      })}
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
  const legacyRideHintId = useId();
  const rowElement = useRef<HTMLLIElement>(null);
  const attendanceInput = useRef<HTMLSelectElement>(null);
  const carpoolInput = useRef<HTMLSelectElement>(null);
  const waitingForDismissFocus = useRef<SaveQueue['failedField']>(undefined);
  const lunchTrigger = useRef<HTMLButtonElement>(null);
  const remarksInput = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const modalClose = useRef<HTMLButtonElement>(null);
  const confirmReadback = useRef<HTMLButtonElement>(null);
  const lastLunchNumber = useRef<number>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);
  const [next, setNext] = useState<AnswerValues['attendance']>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);

  const disabled = !online || queue.blocked || !row.editable;
  const attending = isAttending(row.attendance);
  const orders = answerLunchOrders(row);
  const remarks = row.remarks ?? '';
  const [remarksDraft, setRemarksDraft] = useState(remarks);
  useLayoutEffect(() => {
    if (editing && queue.state === 'reconciled')
      confirmReadback.current?.focus();
  }, [editing, queue.state]);

  useLayoutEffect(() => {
    const field = waitingForDismissFocus.current;
    if (queue.state !== 'idle' || !field) return;
    waitingForDismissFocus.current = undefined;
    if (editing) {
      const input = panel.current?.querySelector<HTMLElement>(
        `select[data-lunch-number="${lastLunchNumber.current}"]:not(:disabled)`,
      );
      (input ?? modalClose.current)?.focus();
      return;
    }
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
  }, [editing, queue.state, onDismiss]);

  function respond(value: AnswerValues['attendance']) {
    if (isAttending(value)) {
      queue.enqueue({
        attendance: value,
        ...(value === 'present' &&
        isAttending(row.attendance) &&
        row.attendance !== 'present'
          ? { attendanceDetail: null }
          : {}),
      });
      return;
    }
    if (attending && (row.carpool !== 'unanswered' || orders.length > 0)) {
      setNext(value);
      dialog.current?.showModal();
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
  function changeLunch(
    menuNumber: number,
    quantity: number,
    input: HTMLSelectElement,
  ) {
    const current = answerLunchOrders(queue.draft);
    const previous = current.find((order) => order.menuNumber === menuNumber);
    const oldQuantity = previous?.quantity ?? 0;
    const available = menus?.some(
      (menu) => menu.menuNumber === menuNumber && menu.enabled,
    );
    const maximum = available
      ? oldQuantity + maxLunchQuantity - quantityTotal(current)
      : oldQuantity;
    if (
      disabled ||
      !attending ||
      !Number.isInteger(quantity) ||
      quantity < 0 ||
      quantity > maximum ||
      quantity === oldQuantity
    )
      return;
    if (!available && quantity === 0 && input.matches(':focus'))
      modalClose.current?.focus();
    lastLunchNumber.current = menuNumber;
    const next = current.filter((order) => order.menuNumber !== menuNumber);
    if (quantity > 0) next.push({ menuNumber, quantity });
    queue.enqueue({
      lunchOrders: next.sort((a, b) => a.menuNumber - b.menuNumber),
    });
  }
  function inlineChoice(
    item: 'attendance' | 'carpool',
    options: Record<string, string>,
    value: string,
    onChange: (value: string) => void,
  ) {
    const isAttendance = item === 'attendance';
    const name = isAttendance ? '出欠' : '乗合';
    const available = isAttendance || attending;
    const legacyRide =
      row.editable && available && !isAttendance && value === 'required';
    let background = '';
    if (available) {
      if (
        value === 'present' ||
        (!isAttendance && isRideRequested(carpool.parse(value)))
      )
        background = 'bg-schedule-success-surface!';
      else if (value === 'late' || value === 'early')
        background = 'bg-schedule-warning/15!';
      else if (value === 'absent') background = 'bg-schedule-danger-surface!';
      else if (value === 'not_required') background = 'bg-muted!';
    }
    const heading = (
      <Text as="span" type="supporting" color="secondary">
        {name}
      </Text>
    );
    const reason = (!available || legacyRide) && (
      <Text
        as="span"
        type="supporting"
        color="secondary"
        id={legacyRide ? legacyRideHintId : undefined}
      >
        {legacyRide ? `現在の回答：${carpoolLabels.required}` : '出席時のみ'}
      </Text>
    );
    if (!row.editable)
      return (
        <section className={`${fieldClass} border-s border-border ps-2`}>
          {heading}
          <Text
            color={available ? 'primary' : 'secondary'}
            className={`${readOnlyValueClass} ${background}`}
          >
            {available ? options[value] : '—'}
          </Text>
          {reason}
        </section>
      );
    return (
      <label className={fieldClass}>
        {heading}
        <select
          ref={isAttendance ? attendanceInput : carpoolInput}
          className={`${selectClass} h-full w-full ${background}`}
          aria-label={`${row.name}の${name}`}
          aria-describedby={legacyRide ? legacyRideHintId : undefined}
          disabled={disabled || !available}
          value={!available ? '' : legacyRide ? 'unanswered' : value}
          onChange={(event) => onChange(event.target.value)}
        >
          {available ? (
            Object.entries(options)
              .filter(([key]) => key !== 'required')
              .map(([key, text]) => (
                <option
                  key={key}
                  value={key}
                  disabled={!isAttendance && key === 'unanswered'}
                  aria-label={
                    key === 'unanswered'
                      ? legacyRide
                        ? '新しい乗合を選択'
                        : '未回答'
                      : undefined
                  }
                >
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
    const available = attending && !!menus;
    const showOrder = attending && orders.length > 0;
    const orderLabel = orders
      .map(({ menuNumber, quantity }) => `${menuNumber}番 ${quantity}個`)
      .join('、');
    const color = showOrder
      ? 'bg-schedule-success-surface! text-primary!'
      : available
        ? 'bg-muted! text-primary!'
        : 'text-secondary';
    const heading = (
      <Text as="span" type="supporting" color="secondary">
        弁当
      </Text>
    );
    if (!row.editable || !available) {
      return (
        <section className={`${fieldClass} border-s border-border ps-2`}>
          {heading}
          <Text className={`${readOnlyValueClass} ${color}`}>
            <Text as="span" color="inherit" className="min-w-0 wrap-anywhere">
              {available || showOrder ? <LunchValue orders={orders} /> : '—'}
            </Text>
          </Text>
          {!available && (
            <Text as="span" type="supporting" color="secondary">
              {attending ? '選択肢の取得待ち' : '出席時のみ'}
            </Text>
          )}
        </section>
      );
    }
    return (
      <section className={fieldClass}>
        {heading}
        <Button
          label={`${row.name}の弁当を編集（${orderLabel || '不要'}）`}
          className={`h-auto! min-h-tap min-w-0 w-full py-2! whitespace-normal text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${color}`}
          ref={lunchTrigger}
          aria-haspopup="dialog"
          aria-expanded={editing}
          aria-disabled={disabled}
          onClick={() => {
            if (!disabled) {
              lunchTrigger.current?.focus();
              onEdit();
            }
          }}
        >
          <Text
            as="span"
            color="inherit"
            className="block min-w-0 whitespace-normal wrap-anywhere"
          >
            <LunchValue orders={orders} />
          </Text>
        </Button>
      </section>
    );
  }
  const saveStatus = (
    <>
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
            ref={confirmReadback}
            onClick={() => {
              waitingForDismissFocus.current =
                queue.failedField ?? (editing ? 'lunch' : 'attendance');
              if (editing) modalClose.current?.focus();
              else if (rowElement.current?.contains(document.activeElement))
                rowElement.current.focus();
              queue.dismiss();
            }}
          />
        ) : (
          <Button
            label="最新値を再取得"
            isDisabled={refreshing || !online}
            onClick={() => {
              if (editing) modalClose.current?.focus();
              void reconcile();
            }}
          />
        ))}
      {refreshFailed && <p role="alert">最新値を取得できませんでした</p>}
    </>
  );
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
          className={`grid grid-cols-2 gap-x-2 gap-y-1 ${event.carpoolEnabled && event.lunchEnabled ? 'sm:grid-cols-3' : ''}`}
        >
          {inlineChoice(
            'attendance',
            attendanceOptions,
            next ?? row.attendance,
            (value) => respond(attendance.parse(value)),
          )}
          {event.carpoolEnabled &&
            inlineChoice('carpool', carpoolOptions, row.carpool, (value) =>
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
        {editing ? (
          <Dialog
            isOpen
            purpose="form"
            onOpenChange={(open) => {
              if (!open) closeEditor();
            }}
            width="min(36rem, 100%)"
            maxHeight="90dvh"
          >
            <VStack
              gap={2}
              className="min-h-0"
              data-answer-dialog={row.memberId}
            >
              <DialogHeader title="弁当の注文" subtitle={row.name} />
              <section
                aria-label="弁当の数量一覧"
                tabIndex={0}
                ref={panel}
                className="min-h-0 max-h-64 overflow-y-auto overscroll-contain rounded-lg focus-visible:outline-2 focus-visible:outline-accent md:max-h-96"
              >
                <LunchOrderInput
                  orders={orders}
                  menus={menus ?? []}
                  disabled={disabled || !attending || !menus}
                  onChange={changeLunch}
                />
              </section>
              <VStack gap={1} className="shrink-0">
                <Text type="supporting">
                  残り {maxLunchQuantity - quantityTotal(orders)}個
                </Text>
                {saveStatus}
                <HStack gap={2} justify="end">
                  <Button
                    label="閉じる"
                    ref={modalClose}
                    onClick={closeEditor}
                  />
                </HStack>
              </VStack>
            </VStack>
          </Dialog>
        ) : (
          saveStatus
        )}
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
            <p>欠席または未回答に変更すると、乗合と弁当は初期値に戻ります。</p>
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
