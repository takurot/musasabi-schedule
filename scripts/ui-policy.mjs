export function tsxViolations(source, component) {
  return [
    [
      /<(?:div|span)\b/i.test(source),
      'Use an Astryx layout or semantic element',
    ],
    [
      /(?:#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})\b|\b\d+(?:\.\d+)?px\b)/i.test(
        source,
      ),
      'Use theme-backed tokens instead of raw color or px',
    ],
    [
      /@apply\b|style\s*=\s*\{\{/i.test(source),
      'Use component props or token-backed utilities',
    ],
    [
      component && /import\s+['"][^'"]+\.css['"]/i.test(source),
      'Import styles only in the entrypoint',
    ],
  ]
    .filter(([matched]) => matched)
    .map(([, explanation]) => explanation);
}
