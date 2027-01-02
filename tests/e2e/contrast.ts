import { expect, test } from '@playwright/test';

export async function assertRenderedContrast(
  locator: import('@playwright/test').Locator,
  name: string,
  foregroundProperty: 'color' | 'border-top-color' = 'color',
) {
  await expect(locator).toBeVisible();
  const ratio = await locator.evaluate((element, property) => {
    const ctx = document
      .createElement('canvas')
      .getContext('2d', { willReadFrequently: true })!;
    const color = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r, g, b, a / 255];
    };
    const mix = (fg: number[], bg: number[]) =>
      bg.map((n, i) => (i === 3 ? 1 : fg[i] * fg[3] + n * (1 - fg[3])));
    const stack: Element[] = [];
    for (let node: Element | null = element; node; node = node.parentElement)
      stack.unshift(node);
    const bg = stack.reduce(
      (under, node) =>
        mix(color(getComputedStyle(node).backgroundColor), under),
      [255, 255, 255, 1],
    );
    const foreground = mix(
      color(getComputedStyle(element).getPropertyValue(property)),
      bg,
    );
    const luminance = (rgb: number[]) =>
      rgb
        .slice(0, 3)
        .map((n) => n / 255)
        .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
        .reduce((a, n, i) => a + n * [0.2126, 0.7152, 0.0722][i], 0);
    const [a, b] = [luminance(foreground), luminance(bg)].sort((x, y) => y - x);
    return (a + 0.05) / (b + 0.05);
  }, foregroundProperty);
  test.info().annotations.push({
    type: 'WCAG contrast',
    description: `${name}: ${ratio}`,
  });
  expect(ratio, name).toBeGreaterThanOrEqual(
    foregroundProperty === 'color' ? 4.5 : 3,
  );
}
