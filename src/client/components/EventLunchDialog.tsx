import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Text } from '@astryxdesign/core/Text';
import { api, Rejected } from '../api/client';
import {
  EventLunchEditor,
  lunchChoices,
  prepareLunchChoices,
} from './EventLunchEditor';
import { ScheduleFormDialog } from './ScheduleFormDialog';

export function EventLunchDialog({
  eventId,
  initial,
  dismiss,
  onSaved,
}: {
  eventId: string;
  initial: Awaited<ReturnType<typeof api.eventLunchMenus>>;
  dismiss: (refreshNeeded: boolean) => void;
  onSaved: () => void;
}) {
  const [original] = useState(() => lunchChoices(initial.menus));
  const [choices, setChoices] = useState(original);
  const [prices, setPrices] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshNeeded, setRefreshNeeded] = useState(false);
  const dirty = JSON.stringify(choices) !== JSON.stringify(original);
  const save = async (confirmPrices = false) => {
    if (busy || refreshNeeded || !initial.editAllowed || !initial.editBaseline)
      return;
    const prepared = prepareLunchChoices(choices, initial.menus);
    if (prepared.error !== undefined) {
      setError(prepared.error);
      return;
    }
    if (!prepared.changed) {
      dismiss(false);
      return;
    }
    if (prepared.priceChanges.length && !confirmPrices) {
      setPrices(prepared.priceChanges);
      return;
    }
    setPrices([]);
    setError('');
    setBusy(true);
    try {
      await api.writeEventLunchMenus(eventId, {
        editBaseline: initial.editBaseline,
        menus: prepared.menus,
      });
      onSaved();
    } catch (cause) {
      setRefreshNeeded(
        !(cause instanceof Rejected) || cause.code === 'VERSION_CONFLICT',
      );
      setError(
        cause instanceof Rejected
          ? cause.code === 'VERSION_CONFLICT'
            ? '弁当の設定が変更されました。入力内容を確認し、弁当を開き直して最新の設定を取得してください。'
            : cause.message
          : '保存結果を確認できません。',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScheduleFormDialog
      title="この予定の弁当"
      dismiss={() => dismiss(refreshNeeded)}
      dirty={dirty}
      busy={busy}
    >
      {(cancel) => (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <VStack gap={3}>
            <EventLunchEditor
              enabled
              choices={choices}
              onChange={(next) => {
                setPrices([]);
                setChoices(next);
              }}
              readOnly={!initial.editAllowed || busy}
              recurring={false}
            />
            {error && <output role="alert">{error}</output>}
            {prices.length ? (
              <VStack gap={2}>
                <Text role="alert">
                  {prices.join('・')}の価格を変更しますか？
                  表示注文数は読み込み時点のものです。読み込み後の注文も変更後の価格設定で集計します。注文済みの番号と個数は保持されます。
                </Text>
                <HStack wrap="wrap" gap={2}>
                  <Button
                    label="価格変更を確定"
                    variant="primary"
                    onClick={() => void save(true)}
                  />
                  <Button
                    label="価格変更を取り消す"
                    onClick={() => setPrices([])}
                  />
                </HStack>
              </VStack>
            ) : (
              <HStack gap={2} wrap="wrap">
                {initial.editAllowed && (
                  <Button
                    type="submit"
                    label="弁当を保存"
                    variant="primary"
                    isLoading={busy}
                    isDisabled={refreshNeeded || !initial.editBaseline}
                  />
                )}
                <Button label="キャンセル" onClick={cancel} isDisabled={busy} />
              </HStack>
            )}
          </VStack>
        </form>
      )}
    </ScheduleFormDialog>
  );
}
