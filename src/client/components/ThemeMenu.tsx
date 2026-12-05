import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Text } from '@astryxdesign/core/Text';

const modes = ['system', 'dark', 'light'] as const;
export type Mode = (typeof modes)[number];
const key = 'musasabi-theme';
const label = { system: '端末に合わせる', dark: 'ダーク', light: 'ライト' };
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
const icon = { system: '◐', light: '☀︎', dark: '☾' };

export function ThemeMenu({
  mode,
  onChange,
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
}) {
  const triggerLabel = `表示テーマ（${label[mode]}）`;
  return (
    <DropdownMenu
      hasChevron={false}
      menuWidth="max-content"
      button={{
        label: triggerLabel,
        tooltip: triggerLabel,
        isIconOnly: true,
        size: 'lg',
        icon: <Text aria-hidden="true">{icon[mode]}</Text>,
      }}
      items={modes.map((option) => ({
        id: option,
        label: option === mode ? `${label[option]}（選択中）` : label[option],
        onClick: () => onChange(option),
      }))}
    />
  );
}
