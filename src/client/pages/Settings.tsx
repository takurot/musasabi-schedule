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
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <Layout>
      <LayoutContent>
        <VStack gap={4}>
          <Heading level={1}>設定</Heading>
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
