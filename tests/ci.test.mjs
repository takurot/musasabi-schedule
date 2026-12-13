import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('CI pins actions, avoids checkout credentials and cancels superseded PR runs', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  );
  const actions = [...workflow.matchAll(/^\s*- uses: (\S+)@(\S+)/gm)];
  assert.ok(actions.length > 0);
  for (const [, name, version] of actions) {
    assert.match(version, /^[a-f0-9]{40}$/, name);
  }
  assert.match(workflow, /^permissions:\n {2}contents: read$/m);
  assert.match(
    workflow,
    /uses: actions\/checkout@[^\n]+\n\s+with:\n\s+persist-credentials: false/,
  );
  assert.match(
    workflow,
    /^concurrency:\n {2}group: .*github\.event\.pull_request\.number \|\| github\.run_id.*\n {2}cancel-in-progress: true$/m,
  );
});

test('CI checks main pushes, migration history, Node tests and both delivery targets', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  );
  assert.match(workflow, / {2}push:\n {4}branches: \[main\]/);
  assert.match(workflow, /- run: npm run test:scripts/);
  assert.match(workflow, /- run: npm run db:check/);
  const afterBuild = workflow.split('- run: npm run build')[1];
  assert.ok(afterBuild);
  for (const script of ['verify-delivery', 'verify-backup']) {
    for (const target of ['staging', 'production']) {
      assert.ok(afterBuild.includes(`node scripts/${script}.mjs ${target}`));
    }
  }
});
