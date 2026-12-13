import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Icon } from '@astryxdesign/core/Icon';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  maxLunchMenuNumber,
  type EventLunchMenuEdit,
} from '../../shared/lunch-menu';
import { api, Rejected } from '../api/client';
import { TrashIcon } from './EventDisplaySettings';
import {
  emptyLunchChoice,
  lunchChoices,
  prepareLunchChoices,
  type LunchChoice,
} from './EventLunchEditor';

type MenuList = Awaited<ReturnType<typeof api.eventLunchMenus>>;
type Phase = 'ready' | 'saving' | 'loading' | 'confirm' | 'failed' | 'review';
type EditableMenu = Pick<LunchChoice, 'name' | 'price' | 'enabled'>;

const initialChoices = (data: MenuList) => lunchChoices(data.menus);
const quantityOf = (data: MenuList, menuNumber: number) => {
  const menu = data.menus[menuNumber - 1];
  return menu?.protectedOrderQuantity ?? menu?.orderedQuantity ?? 0;
};
const editableValues = ({ name, price, enabled }: EditableMenu) => ({
  name,
  price,
  enabled,
});
const draftKey = (choices: LunchChoice[]) =>
  JSON.stringify(choices.map(editableValues));

function rebaseDraft(before: MenuList, draft: LunchChoice[], latest: MenuList) {
  const old = initialChoices(before);
  const current = initialChoices(latest);
  return Array.from(
    { length: Math.max(current.length, draft.length) },
    (_, index) => {
      const oldChoice = old[index];
      const local = draft[index];
      const external = current[index];
      const base = external ?? emptyLunchChoice(index + 1);
      if (!local) return base;
      if (!oldChoice && !external) return local;
      return {
        ...base,
        name: local.name !== oldChoice?.name ? local.name : base.name,
        price: local.price !== oldChoice?.price ? local.price : base.price,
        enabled:
          local.enabled !== oldChoice?.enabled ? local.enabled : base.enabled,
      };
    },
  );
}

function sameMenus(after: MenuList, sent: EventLunchMenuEdit['menus']) {
  return (
    after.menus.length === sent.length &&
    sent.every((menu, index) => {
      const latest = after.menus[index];
      return (
        menu.menuNumber === latest.menuNumber &&
        menu.name === latest.name &&
        menu.priceYen === latest.priceYen &&
        menu.description === latest.description &&
        menu.enabled === latest.enabled
      );
    })
  );
}

export function EventLunchSettings({
  eventId,
  initial,
  online,
  locked,
  onSaved,
  onDirtyChange,
}: {
  eventId: string;
  initial: MenuList;
  online: boolean;
  locked: boolean;
  onSaved: (latest: MenuList) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [confirmed, setConfirmed] = useState(initial);
  const [draft, setDraft] = useState(() => initialChoices(initial));
  const [phase, setPhase] = useState<Phase>('ready');
  const [issue, setIssue] = useState('');
  const [saved, setSaved] = useState(false);
  const [composing, setComposing] = useState(false);
  const busy = useRef(false);
  const dirty = draftKey(draft) !== draftKey(initialChoices(confirmed));
  const editable =
    online && confirmed.editAllowed && !locked && phase !== 'loading';
  const uncertain =
    phase === 'saving' || phase === 'loading' || phase === 'failed';
  const prepared = prepareLunchChoices(draft, confirmed.menus);
  const impact =
    prepared.menus?.flatMap(({ menuNumber, priceYen }) => {
      const quantity = quantityOf(confirmed, menuNumber);
      return quantity && priceYen !== confirmed.menus[menuNumber - 1]?.priceYen
        ? [{ menuNumber, quantity }]
        : [];
    }) ?? [];

  useEffect(() => {
    onDirtyChange?.(dirty || uncertain);
  }, [dirty, onDirtyChange, uncertain]);

  // A parent readback can arrive after an answer or image edit. Keep pending
  // values attached to the baseline they were composed against.
  const adoptParentReadback = useEffectEvent((initial: MenuList) => {
    if (initial !== confirmed && !dirty && !busy.current) {
      setConfirmed(initial);
      setDraft(initialChoices(initial));
    }
  });
  useEffect(() => adoptParentReadback(initial), [initial]);

  function change(index: number, values: Partial<EditableMenu>) {
    setSaved(false);
    setDraft((current) =>
      current.map((choice, position) =>
        position === index ? { ...choice, ...values } : choice,
      ),
    );
    if (phase === 'confirm') setPhase('ready');
  }

  async function persist(approved = false) {
    const { editBaseline } = confirmed;
    if (
      busy.current ||
      composing ||
      !online ||
      !confirmed.editAllowed ||
      !editBaseline ||
      !prepared.menus
    )
      return;
    if (!prepared.changed) {
      setDraft(initialChoices(confirmed));
      setPhase('ready');
      return;
    }
    if (impact.length && !approved) {
      setPhase('confirm');
      return;
    }
    const key = draftKey(draft);
    const { menus } = prepared;
    busy.current = true;
    setPhase('saving');
    setIssue('');
    try {
      await api.writeEventLunchMenus(eventId, {
        editBaseline,
        menus,
        inlineProtection: {
          removed: menus.flatMap((menu, index) =>
            !menu.enabled && confirmed.menus[index]?.enabled
              ? [menu.menuNumber]
              : [],
          ),
          priceConfirmations: impact,
        },
      });
      const latest = await api.eventLunchMenus(eventId);
      if (!sameMenus(latest, menus))
        throw new Error('Unexpected menu readback');
      setConfirmed(latest);
      setDraft((current) =>
        draftKey(current) === key ? initialChoices(latest) : current,
      );
      setPhase('ready');
      setSaved(true);
      onSaved(latest);
    } catch (cause) {
      setPhase('failed');
      setIssue(
        cause instanceof Rejected && cause.code !== 'VERSION_CONFLICT'
          ? cause.message
          : 'お弁当の設定または注文数が変わったか、保存結果を確認できません。最新の設定を取得してください。',
      );
    } finally {
      busy.current = false;
    }
  }

  const saveAfterPause = useEffectEvent(() => void persist());
  useEffect(() => {
    if (phase !== 'ready' || !dirty || !online || composing) return;
    const timer = window.setTimeout(() => saveAfterPause(), 400);
    return () => window.clearTimeout(timer);
  }, [confirmed, composing, dirty, draft, online, phase]);

  async function reconcile() {
    if (busy.current || !online) return;
    busy.current = true;
    setPhase('loading');
    setIssue('');
    try {
      const latest = await api.eventLunchMenus(eventId);
      const rebased = rebaseDraft(confirmed, draft, latest);
      setConfirmed(latest);
      setDraft(rebased);
      setPhase(
        draftKey(rebased) === draftKey(initialChoices(latest))
          ? 'ready'
          : 'review',
      );
      onSaved(latest);
    } catch {
      setPhase('failed');
      setIssue('最新のお弁当の設定を取得できませんでした。');
    } finally {
      busy.current = false;
    }
  }

  const vacant = draft.findIndex(
    ({ enabled, menuNumber }) =>
      !enabled &&
      confirmed.menus[menuNumber - 1]?.enabled !== true &&
      !quantityOf(confirmed, menuNumber),
  );
  const canEditRows = editable && (phase === 'ready' || phase === 'confirm');
  const canAdd = vacant !== -1 || draft.length < maxLunchMenuNumber;
  const shown = draft.filter(
    ({ enabled, menuNumber }) => enabled || quantityOf(confirmed, menuNumber),
  );

  return (
    <VStack gap={2}>
      <section
        aria-label="お弁当のメニュー名と価格"
        className="divide-y divide-border"
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onBlur={() => {
          if (phase === 'ready' && dirty) void persist();
        }}
      >
        {shown.map(({ menuNumber, name, price, enabled }) => {
          const index = menuNumber - 1;
          const ordered = quantityOf(confirmed, menuNumber);
          const label = `お弁当 #${menuNumber}`;
          return (
            <section
              key={menuNumber}
              className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)_5rem_auto] items-center gap-1 py-1 sm:grid-cols-[2rem_minmax(0,24rem)_7rem_auto]"
            >
              <Text as="span" type="supporting">
                #{menuNumber}
              </Text>
              <TextInput
                label={`${label} のメニュー名`}
                isLabelHidden
                isReadOnly={!editable || !enabled}
                value={name ?? ''}
                placeholder="名称未定"
                containerClassName="min-w-0"
                controlClassName="min-h-tap"
                onChange={(value) => change(index, { name: value })}
              />
              <section className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
                <TextInput
                  label={`${label} の価格`}
                  isLabelHidden
                  isReadOnly={!editable || !enabled}
                  inputMode="numeric"
                  value={price}
                  placeholder="未定"
                  containerClassName="min-w-0"
                  controlClassName="min-h-tap"
                  onChange={(value) => change(index, { price: value })}
                />
                <Text type="supporting" aria-hidden="true">
                  円
                </Text>
              </section>
              <Button
                label={`${label} の行を削除`}
                isIconOnly
                tooltip={ordered ? '注文があるため削除できません' : '削除'}
                icon={<Icon icon={TrashIcon} />}
                className="min-h-tap min-w-tap"
                isDisabled={!canEditRows || !enabled || ordered > 0}
                onClick={() =>
                  change(index, { enabled: false, name: '', price: '' })
                }
              />
              {!enabled && (
                <Text
                  as="p"
                  className="col-start-2 col-end-5"
                  type="supporting"
                >
                  受付停止 · 注文 {ordered}個
                </Text>
              )}
              {phase === 'review' && (
                <Text
                  as="p"
                  className="col-start-2 col-end-5"
                  type="supporting"
                >
                  最新の設定: {confirmed.menus[index]?.name ?? '名称未定'} /{' '}
                  {confirmed.menus[index]?.priceYen ?? '価格未定'} /{' '}
                  {confirmed.menus[index]?.enabled ? '受付中' : '受付停止'}
                </Text>
              )}
            </section>
          );
        })}
      </section>
      <HStack gap={2} wrap="wrap">
        <Button
          label="お弁当の行を追加"
          isDisabled={!canEditRows || !canAdd}
          onClick={() => {
            setSaved(false);
            if (vacant !== -1)
              change(vacant, { enabled: true, name: '', price: '' });
            else
              setDraft((current) => [
                ...current,
                emptyLunchChoice(current.length + 1),
              ]);
          }}
        />
        <Text type="supporting">
          最大{maxLunchMenuNumber}種類。注文がある行は削除できません。
        </Text>
      </HStack>
      {prepared.error && <p role="alert">{prepared.error}</p>}
      {phase === 'saving' && <p role="status">お弁当の設定を更新中…</p>}
      {phase === 'loading' && <p role="status">最新の設定を取得中…</p>}
      {phase === 'ready' && saved && !dirty && (
        <p role="status">お弁当の設定を保存しました</p>
      )}
      {phase === 'confirm' && (
        <VStack gap={1}>
          <p role="status">
            {impact.map(({ menuNumber }) => `#${menuNumber}`).join('、')}
            の注文済み分も新しい価格で集計します。変更を確定しますか？
          </p>
          <HStack gap={2} wrap="wrap">
            <Button
              label="価格変更を確定"
              isDisabled={!editable}
              onClick={() => void persist(true)}
            />
            <Button
              label="価格変更を取り消す"
              onClick={() => {
                const affected = new Set(
                  impact.map(({ menuNumber }) => menuNumber),
                );
                setDraft((current) =>
                  current.map((choice) =>
                    affected.has(choice.menuNumber)
                      ? {
                          ...choice,
                          price:
                            confirmed.menus[
                              choice.menuNumber - 1
                            ]?.priceYen?.toString() ?? '',
                        }
                      : choice,
                  ),
                );
                setPhase('ready');
              }}
            />
          </HStack>
        </VStack>
      )}
      {issue && (
        <VStack gap={1}>
          <p role="alert">{issue}</p>
          <Button
            label="最新の設定を読み込む"
            isDisabled={!online}
            onClick={() => void reconcile()}
          />
        </VStack>
      )}
      {phase === 'review' && (
        <VStack gap={1}>
          <p role="status">
            最新の設定と入力内容を確認してから保存してください。
          </p>
          <HStack gap={2} wrap="wrap">
            <Button
              label="確認した設定を保存"
              isDisabled={!editable || !!prepared.error}
              onClick={() => void persist()}
            />
            <Button
              label="入力を取り消す"
              onClick={() => {
                setDraft(initialChoices(confirmed));
                setPhase('ready');
              }}
            />
          </HStack>
        </VStack>
      )}
    </VStack>
  );
}
