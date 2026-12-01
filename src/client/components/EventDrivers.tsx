import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import {
  driverDraft,
  type DriverDraft,
  type DriverPatch,
  type DriverRecord,
} from '../../shared/event-drivers';
import { api, Rejected } from '../api/client';
import { useResource } from '../hooks/useResource';

type DriverForm = { driver?: DriverRecord; displayName: string; seats: string };

export function EventDrivers({
  eventId,
  online,
}: {
  eventId: string;
  online: boolean;
}) {
  const { data, failed, retry } = useResource(eventId, api.eventDrivers);
  const [form, setForm] = useState<DriverForm>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const editable = online && !!data?.editable && !saving;
  const headingId = `event-drivers-${eventId}`;

  function edit(driver?: DriverRecord) {
    setError('');
    setForm({
      driver,
      displayName: driver?.displayName ?? '',
      seats: driver ? String(driver.seats) : '',
    });
  }

  async function write(input: DriverDraft | DriverPatch, id?: string) {
    if (!editable) return;
    setSaving(true);
    setError('');
    try {
      await api.writeEventDriver(eventId, input, id);
    } catch (cause) {
      setError(
        cause instanceof Rejected
          ? cause.message
          : '保存結果を確認できませんでした。一覧を再取得します。',
      );
    } finally {
      setForm(undefined);
      retry();
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={headingId}>
      <VStack gap={3}>
        <Heading id={headingId} level={2}>
          運転手と空席数
        </Heading>
        {error && <p role="alert">{error}</p>}
        {failed ? (
          <HStack gap={2} wrap="wrap">
            <Text>運転手一覧を取得できませんでした</Text>
            <Button label="一覧を再取得" isDisabled={!online} onClick={retry} />
          </HStack>
        ) : !data ? (
          <p role="status">運転手一覧を取得中…</p>
        ) : (
          <>
            {!data.editable && <Text>この予定の運転手は変更できません。</Text>}
            {data.drivers.length === 0 ? (
              <Text>登録済みの運転手はいません。</Text>
            ) : (
              <ul className="grid gap-2">
                {data.drivers.map((driver) => (
                  <li key={driver.id} className="border-b border-border py-2">
                    <HStack gap={2} vAlign="center" wrap="wrap">
                      <p className="break-all">{driver.displayName}</p>
                      <Text>空席 {driver.seats}席</Text>
                      <Button
                        label="変更"
                        onClick={() => edit(driver)}
                        isDisabled={!editable}
                      />
                      <Button
                        label="登録を取り消す"
                        isDisabled={!editable}
                        onClick={() =>
                          void write(
                            { version: driver.version, cancelled: true },
                            driver.id,
                          )
                        }
                      />
                    </HStack>
                  </li>
                ))}
              </ul>
            )}
            {data.editable && !form && (
              <Button
                label="運転手を登録"
                onClick={() => edit()}
                isDisabled={!editable}
              />
            )}
            {form && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const parsed = driverDraft.safeParse({
                    displayName: form.displayName,
                    seats: /^\d+$/.test(form.seats) ? Number(form.seats) : 0,
                  });
                  if (!parsed.success) {
                    setError(
                      '運転手の表示名と1以上の空席数を入力してください。',
                    );
                    return;
                  }
                  const { driver } = form;
                  void write(
                    driver
                      ? { ...parsed.data, version: driver.version }
                      : parsed.data,
                    driver?.id,
                  );
                }}
              >
                <VStack gap={2}>
                  <TextInput
                    label="運転手の表示名"
                    value={form.displayName}
                    onChange={(displayName) =>
                      setForm({ ...form, displayName })
                    }
                    isRequired
                    isDisabled={!editable}
                  />
                  <TextInput
                    label="空席数"
                    value={form.seats}
                    onChange={(seats) => setForm({ ...form, seats })}
                    inputMode="numeric"
                    isRequired
                    isDisabled={!editable}
                  />
                  <HStack gap={2}>
                    <Button label="保存" type="submit" isDisabled={!editable} />
                    <Button
                      label="入力を閉じる"
                      isDisabled={saving}
                      onClick={() => {
                        setForm(undefined);
                        setError('');
                      }}
                    />
                  </HStack>
                </VStack>
              </form>
            )}
          </>
        )}
      </VStack>
    </section>
  );
}
