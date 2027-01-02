import {
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import {
  attendanceLabels,
  carpoolLabels,
  isAttending,
  isRideRequested,
  rideWithDefault,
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
import { compactCarpoolLabels } from './answer-presentation';

const attendanceOptions = { ...attendanceLabels, unanswered: '' };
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
export const answerRowGrid =
  'grid min-w-0 items-center gap-1 px-1 sm:gap-2 sm:px-2';
export function answerColumns({
  carpoolEnabled,
  lunchEnabled,
}: Pick<EventDetail, 'carpoolEnabled' | 'lunchEnabled'>) {
  if (carpoolEnabled && lunchEnabled)
    return 'grid-cols-[minmax(0,1fr)_3.5rem_3.75rem_2.75rem_minmax(0,1.15fr)] sm:grid-cols-[minmax(0,1.2fr)_minmax(4.5rem,0.7fr)_minmax(4.5rem,0.7fr)_minmax(3.5rem,0.7fr)_minmax(0,1.5fr)]';
  if (carpoolEnabled)
    return 'grid-cols-[minmax(0,1fr)_3.5rem_3.75rem_minmax(0,1.15fr)] sm:grid-cols-[minmax(0,1.2fr)_minmax(4.5rem,0.7fr)_minmax(4.5rem,0.7fr)_minmax(0,1.5fr)]';
  if (lunchEnabled)
    return 'grid-cols-[minmax(0,1fr)_3.5rem_2.75rem_minmax(0,1.15fr)] sm:grid-cols-[minmax(0,1.2fr)_minmax(4.5rem,0.7fr)_minmax(3.5rem,0.7fr)_minmax(0,1.5fr)]';
  return 'grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1.15fr)] sm:grid-cols-[minmax(0,1.2fr)_minmax(4.5rem,0.7fr)_minmax(0,1.5fr)]';
}

const rowControl =
  'min-h-tap min-w-0 w-full rounded-lg border border-border bg-surface text-primary focus-visible:outline-2 focus-visible:outline-accent';
const selectChevron =
  'after:pointer-events-none after:absolute after:top-1/2 after:right-1.5 after:size-1.5 after:-translate-y-2/3 after:rotate-45 after:border-r after:border-b after:content-[""]';
const readOnlyValueClass =
  'flex min-h-tap min-w-0 items-center justify-center rounded-lg text-sm sm:text-base';
const quantityTotal = (orders: LunchOrders) =>
  orders.reduce((sum, order) => sum + order.quantity, 0);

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
  if (!numbers.length) return <Text>注文できるお弁当はありません。</Text>;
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
  lunchPhotos,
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
  lunchPhotos?: ReactNode;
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
  const remarksTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const composingRemarks = useRef(false);
  const lastSentRemarks = useRef<string>(undefined);
  const saveRemarksAfterQueue = useRef(false);
  useLayoutEffect(() => () => clearTimeout(remarksTimer.current), [disabled]);

  function saveRemarks(value: string) {
    clearTimeout(remarksTimer.current);
    if (disabled || queue.blocked || composingRemarks.current) return;
    if (queue.state === 'saving') {
      saveRemarksAfterQueue.current = true;
      return;
    }
    saveRemarksAfterQueue.current = false;
    const normalized = value.trim();
    if (normalized !== (queue.draft.remarks ?? '')) {
      lastSentRemarks.current = normalized;
      queue.enqueue({ remarks: normalized || null });
    }
    onRemarksDirty(false);
  }

  const flushRemarksAfterSave = useEffectEvent(() => {
    if (saveRemarksAfterQueue.current) saveRemarks(remarksDraft);
  });
  useLayoutEffect(() => {
    if (queue.state === 'saved') flushRemarksAfterSave();
  }, [queue.state]);

  function editRemarks(value: string) {
    setRemarksDraft(value);
    clearTimeout(remarksTimer.current);
    const dirty = value.trim() !== (queue.draft.remarks ?? '');
    onRemarksDirty(dirty);
    if (dirty && !composingRemarks.current)
      remarksTimer.current = setTimeout(() => saveRemarks(value), 450);
  }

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
    if (attending && (isRideRequested(row.carpool) || orders.length > 0)) {
      setNext(value);
      dialog.current?.showModal();
    } else {
      queue.enqueue({ attendance: value, lunchOrders: [] });
    }
  }
  async function reconcile() {
    const draft = remarksDraft.trim();
    const keepDraft =
      draft !== (queue.row.remarks ?? '') &&
      (queue.failedField !== 'remarks' || draft !== lastSentRemarks.current);
    saveRemarksAfterQueue.current = false;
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
    const choiceDisabled = disabled || !available;
    const legacyRide = available && !isAttendance && value === 'required';
    let background = '';
    if (!isAttendance && choiceDisabled) {
      background = 'bg-muted!';
    } else {
      if (value === 'present') background = 'bg-answer-present! text-white!';
      else if (!isAttendance && isRideRequested(carpool.parse(value)))
        background = 'bg-schedule-success-surface!';
      else if (value === 'late' || value === 'early')
        background = 'bg-schedule-warning/15!';
      else if (value === 'absent') background = 'bg-answer-absent! text-white!';
    }
    if (!row.editable)
      return (
        <Text as="p" className={`${readOnlyValueClass} ${background}`}>
          {available ? options[value] : '-'}
        </Text>
      );
    const lightChevron = value === 'present' || value === 'absent';
    const showChevron = isAttendance || !choiceDisabled;
    return (
      <label
        className={`relative block min-w-0 ${showChevron ? selectChevron : ''} ${lightChevron ? 'text-white' : 'text-primary'}`}
      >
        <select
          ref={isAttendance ? attendanceInput : carpoolInput}
          className={`${rowControl} block appearance-none rounded-md! ${legacyRide ? 'pr-3.5 pl-1 text-xs sm:pr-4 sm:pl-2' : 'pr-4 pl-1.5 text-sm sm:pl-2 sm:text-base'} ${background}`}
          aria-label={`${row.name}の${name}`}
          aria-describedby={legacyRide ? legacyRideHintId : undefined}
          disabled={choiceDisabled}
          value={!available || legacyRide ? '' : value}
          onChange={(event) => onChange(event.target.value)}
        >
          {legacyRide && (
            <option value="" disabled>
              未指定
            </option>
          )}
          {available ? (
            Object.entries(options)
              .filter(
                ([key]) =>
                  key !== 'required' && (isAttendance || key !== 'unanswered'),
              )
              .map(([key, text]) => (
                <option
                  key={key}
                  value={key}
                  aria-label={
                    key === 'unanswered'
                      ? '未回答'
                      : key === 'not_required'
                        ? '不要'
                        : undefined
                  }
                >
                  {text}
                </option>
              ))
          ) : (
            <option value="">-</option>
          )}
        </select>
      </label>
    );
  }
  function lunchField() {
    const available = attending && !!menus;
    const showOrder = attending && orders.length > 0;
    const state = showOrder ? 'あり' : '-';
    if (!row.editable || !available)
      return (
        <Text
          as="p"
          className={`${readOnlyValueClass} bg-muted! text-primary!`}
        >
          {state}
        </Text>
      );
    let appearance = 'border! border-secondary! bg-surface!';
    if (disabled) appearance = 'bg-muted!';
    else if (showOrder) appearance = 'bg-answer-lunch!';
    return (
      <Button
        label={`${row.name}のお弁当を編集（${state}）`}
        className={`min-h-tap w-full min-w-0 px-0! text-xs! text-primary! sm:text-base! ${appearance}`}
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
        {state}
      </Button>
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
      className="bg-surface py-1 first:rounded-t-lg last:rounded-b-lg even:bg-body"
      onFocus={() => onFocusChange(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onFocusChange(false);
      }}
    >
      <section className={`${answerRowGrid} ${answerColumns(event)}`}>
        <Heading
          level={3}
          className="min-w-0 wrap-anywhere text-sm sm:text-base"
        >
          {row.name}
          <Text
            as="span"
            className="sr-only sm:not-sr-only"
            color="inherit"
          >{`（${row.grade}年）`}</Text>
        </Heading>
        {inlineChoice(
          'attendance',
          attendanceOptions,
          next ?? row.attendance,
          (value) => respond(attendance.parse(value)),
        )}
        {event.carpoolEnabled &&
          inlineChoice(
            'carpool',
            compactCarpoolLabels,
            rideWithDefault(row.carpool),
            (value) => queue.enqueue({ carpool: carpool.parse(value) }),
          )}
        {event.lunchEnabled && lunchField()}
        {row.editable ? (
          <textarea
            ref={remarksInput}
            aria-label={`${row.name}の備考`}
            className={`${rowControl} block max-h-tap resize-none px-1.5 py-1 text-sm sm:p-2 sm:text-base`}
            rows={1}
            value={remarksDraft}
            maxLength={maxAnswerRemarksLength}
            disabled={disabled}
            onChange={(change) => editRemarks(change.currentTarget.value)}
            onBlur={(blur) => saveRemarks(blur.currentTarget.value)}
            onCompositionStart={() => {
              composingRemarks.current = true;
              clearTimeout(remarksTimer.current);
            }}
            onCompositionEnd={(composition) => {
              composingRemarks.current = false;
              editRemarks(composition.currentTarget.value);
            }}
          />
        ) : (
          <Text
            as="p"
            type="supporting"
            className="min-w-0 whitespace-pre-wrap wrap-anywhere"
          >
            {remarks}
          </Text>
        )}
      </section>
      {(event.carpoolEnabled || event.lunchEnabled) && !attending && (
        <Text as="p" type="supporting" className="sr-only">
          出席時のみ
        </Text>
      )}
      {event.carpoolEnabled && row.carpool === 'required' && attending && (
        <Text as="p" type="supporting" className="px-1" id={legacyRideHintId}>
          現在の回答：{carpoolLabels.required}
        </Text>
      )}
      <VStack gap={1} className="px-1 sm:px-2">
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
              <DialogHeader title="お弁当の注文" subtitle={row.name} />
              {lunchPhotos}
              <section
                aria-label="お弁当の数量一覧"
                // eslint-disable-next-line jsx-a11y-x/no-noninteractive-tabindex -- Keyboard users need focus to scroll this region.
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
            <p>
              欠席または未回答に変更すると、乗合とお弁当は初期値に戻ります。
            </p>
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
