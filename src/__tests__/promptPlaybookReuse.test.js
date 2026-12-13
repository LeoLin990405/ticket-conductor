import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => readFileSync(join(root, file), 'utf8');

// Live on 2026-12-12 (development 5.73.0, TCS-1): "Plan a run for TCS-1 from
// the playbook refund-checks-rehearsal." reached plan-split with that request
// as the goal and no playbook name line, so the app could not find the
// playbook and kept five steps the agent made up. The app looks a playbook up
// by the name line on the goal, so both prompts must say how to reuse one.
for (const file of ['prompts/router.md', 'prompts/conductor-playbook/SKILL.md']) {
  test(`${file} says how a playbook is reused`, () => {
    const text = read(file);
    assert.match(text, /To reuse a saved playbook/);
    assert.match(text, /never the request itself/);
    assert.match(text, /ends with the same playbook name line and that slug/);
  });
}
