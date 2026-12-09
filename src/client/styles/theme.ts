import { defineTheme } from '@astryxdesign/core/theme';

export const palette = {
  background: ['#F6F7F9', '#121212'],
  surface: ['#FFFFFF', '#1E1E1E'],
  hover: ['#EEF0F4', '#252525'],
  border: ['#E1E4EA', '#2C2C2E'],
  text: ['#14161A', '#FFFFFF'],
  secondary: ['#5C6370', '#98989D'],
  accent: ['#00778C', '#00E5FF'],
  onAccent: ['#FFFFFF', '#121212'],
  success: ['#1B7F34', '#32D74B'],
  successSurface: ['#E6F5E9', '#15351E'],
  danger: ['#C62828', '#FF453A'],
  dangerSurface: ['#FDECEA', '#3A1C1C'],
  warning: ['#8A5A00', '#FFD60A'],
  answerPresent: ['#1E56A0', '#244E90'],
  answerAbsent: ['#A1202B', '#9B2733'],
  answerLunch: ['#DBF2FA', '#204152'],
} satisfies Record<string, [string, string]>;

export const musasabiTheme = defineTheme({
  name: 'musasabi',
  tokens: {
    '--color-background-body': palette.background,
    '--color-background-surface': palette.surface,
    '--color-background-muted': palette.hover,
    '--color-border': palette.border,
    '--color-text-primary': palette.text,
    '--color-text-secondary': palette.secondary,
    '--color-accent': palette.accent,
    '--color-on-accent': palette.onAccent,
    '--focus-outline-color': 'var(--color-accent)',
    '--font-family-body': 'Inter, "Noto Sans JP", system-ui, sans-serif',
  },
  localTokens: {
    '--musasabi-success': palette.success,
    '--musasabi-success-surface': palette.successSurface,
    '--musasabi-danger': palette.danger,
    '--musasabi-danger-surface': palette.dangerSurface,
    '--musasabi-warning': palette.warning,
    '--musasabi-answer-present': palette.answerPresent,
    '--musasabi-answer-absent': palette.answerAbsent,
    '--musasabi-answer-lunch': palette.answerLunch,
    '--musasabi-tap': '2.75rem',
    '--musasabi-kpi': '"JetBrains Mono", ui-monospace, monospace',
  },
  components: {
    button: { base: { minHeight: 'var(--musasabi-tap)' } },
    card: { base: { borderRadius: 'var(--spacing-4)' } },
  },
});
