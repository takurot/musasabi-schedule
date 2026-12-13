import type { TestInfo } from '@playwright/test';

export function fixtureSuffix(info: TestInfo) {
  return `${info.project.name}-${info.repeatEachIndex}-${info.retry}`;
}
