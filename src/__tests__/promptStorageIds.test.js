/**
 * The router tells the agent not to print storage ids when it explains
 * which lessons and memories changed a plan.
 *
 * Seen live on development 5.54.0, 2026-12-08 (run 52a73630): after
 * plan-split the Rovo reply read "Moved to the front based on Lesson
 * 9e7fac3a." and "Applied Decision e24ad039 regarding webhook behavior."
 * plan-split returns `usedLessons`, `usedMemory` and `planCard` with ids;
 * the prompt said nothing about them.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const router = readFileSync(new URL('../../prompts/router.md', import.meta.url), 'utf8');

test('the router quotes reused lessons and memories by their text, not their ids', () => {
  const planSplit = router.split('\n').find((line) => line.startsWith('1. `plan-split`')) || '';
  assert.match(planSplit, /`appliedLessons` and `appliedMemories`/);
  assert.match(planSplit, /quote their text/);
  assert.match(planSplit, /Do not print a `lessonId`, a `memId`/);
  for (const field of ['usedLessons', 'usedMemory', 'planCard']) {
    assert.ok(planSplit.includes(`\`${field}\``), `${field} is named as holding storage ids`);
  }
});
