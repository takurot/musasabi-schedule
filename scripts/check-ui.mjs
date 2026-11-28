import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tsxViolations } from './ui-policy.mjs';

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}
let failures = 0;
for (const file of files('src/client').filter(
  (f) =>
    (f.endsWith('.tsx') || f.endsWith('.css')) &&
    f !== 'src/client/styles/musasabi.css',
)) {
  const issues = tsxViolations(
    readFileSync(file, 'utf8'),
    file.endsWith('.tsx') && file !== 'src/client/main.tsx',
  );
  for (const issue of issues) console.error(`${file}: ${issue}`);
  failures += issues.length;
}
if (failures) process.exitCode = 1;
