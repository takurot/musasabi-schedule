import { useState, type ReactNode } from 'react';
import { TextInput } from '@astryxdesign/core/TextInput';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Button } from '@astryxdesign/core/Button';
import { readDevice, writeDevice } from '../hooks/device-settings';
import { api } from '../api/client';
import { useResource } from '../hooks/useResource';
import { Layout, LayoutContent, VStack } from '@astryxdesign/core/Layout';
import { Heading, Text } from '@astryxdesign/core/Text';

export const modes = ['system', 'dark', 'light'] as const;
export type Mode = (typeof modes)[number];
const key = 'musasabi-theme';
const label = { system: 'システムに合わせる', dark: 'ダーク', light: 'ライト' };
export function readMode() {
  try {
    const saved = localStorage.getItem(key);
    return modes.find((m) => m === saved) ?? 'system';
  } catch {
    return 'system';
  }
}
export function rememberMode(mode: Mode) {
  try {
    localStorage.setItem(key, mode);
  } catch {
    /* The current page can still change theme. */
  }
}
export function Settings({
  mode,
  onChange,
  teamId,
  teams,
}: {
  mode: Mode;
  teamId: string;
  teams?: ReactNode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <Layout>
      <LayoutContent>
        <VStack gap={4}>
          <Heading level={1}>設定</Heading>
          {teams}
          <DevicePreferences key={teamId} teamId={teamId} />
          <Text>表示テーマ</Text>
          <fieldset className="grid gap-2">
            <legend>外観</legend>
            {modes.map((m) => (
              <label className="flex min-h-tap items-center gap-2" key={m}>
                <input
                  type="radio"
                  name="mode"
                  value={m}
                  checked={mode === m}
                  onChange={() => onChange(m)}
                />
                {label[m]}
              </label>
            ))}
          </fieldset>
        </VStack>
      </LayoutContent>
    </Layout>
  );
}

function DevicePreferences({ teamId }: { teamId: string }) {
  const [value, setValue] = useState(() => readDevice(teamId));
  const [message, setMessage] = useState('');
  const choices = useResource(teamId, api.memberChoices);
  return (
    <section>
      <VStack gap={4}>
        <Heading level={2}>この端末の設定</Heading>
        <TextInput
          label="操作者名"
          description="任意・20文字以内。操作履歴に記録されます。"
          value={value.operator}
          onChange={(operator) =>
            setValue((before) => ({ ...before, operator }))
          }
        />
        <fieldset>
          <legend>自分の子供（複数選択可）</legend>
          <VStack gap={2}>
            {choices.failed && (
              <output role="alert">選手を取得できませんでした</output>
            )}
            {choices.data?.members.map((member) => (
              <CheckboxInput
                key={member.id}
                label={member.name}
                value={value.childIds.includes(member.id)}
                onChange={(on) =>
                  setValue((before) => ({
                    ...before,
                    childIds: on
                      ? [...before.childIds, member.id]
                      : before.childIds.filter((id) => id !== member.id),
                  }))
                }
              />
            ))}
          </VStack>
        </fieldset>
        <CheckboxInput
          label="自分の子供を先頭に表示"
          value={value.pin}
          onChange={(pin) => setValue((before) => ({ ...before, pin }))}
        />
        <CheckboxInput
          label="自分の子供だけ表示"
          value={value.only}
          onChange={(only) => setValue((before) => ({ ...before, only }))}
        />
        <Button
          label="端末設定を保存"
          variant="primary"
          clickAction={() =>
            setMessage(
              writeDevice(teamId, value)
                ? 'この端末に保存しました'
                : '操作者名・選手の選択数を確認してください',
            )
          }
        />
        {message && <output aria-live="polite">{message}</output>}
      </VStack>
    </section>
  );
}
