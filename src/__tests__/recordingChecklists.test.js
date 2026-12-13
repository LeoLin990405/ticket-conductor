// docs/RECORDING.md shot 8 quotes the risk review and the test plan that L4's
// steps 5 and 6 write on PAY-188 (2026-12-13). This runs the real checklist
// on the seed Epic text and the L4 goal, so a change to `runChecklist`, the
// skill files, or the line cannot leave the runbook quoting old text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadSkill } from '../skills/library.js';
import { runChecklist } from '../skills/procedures.js';
import { renderFullOutput } from '../skills/runSubAgent.js';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const seed = JSON.parse(read('demo/seed.json'));
const epicText = seed.issues.find((issue) => issue.ref === 'epic-refunds').description;
const runbook = read('docs/RECORDING.md');
const GOAL = 'Refunds are idempotent on the payment id, with one ledger line and a webhook that keeps the original line.';

function checklist(skillName, title, input) {
  const skill = loadSkill(skillName);
  const brief = { objective: `${title}. ${input}` };
  const output = runChecklist({ skill, brief, step: { title, input }, run: { goal: GOAL }, epicText });
  return { output, text: renderFullOutput(skill, brief, output) };
}

test('L4 names the two checklist steps shot 8 films', () => {
  assert.match(runbook, /5\) Test the duplicate webhook case \(test-plan\)/);
  assert.match(runbook, /6\) Review the refund delivery risks \(risk-review\)/);
});

test('shot 8 quotes the risk review the L4 step writes', () => {
  const { output, text } = checklist(
    'risk-review',
    'Review the refund delivery risks',
    'Idempotency on the payment id, partial refunds, webhook delivery, and the capture dependency.',
  );
  assert.equal(output.notes.length, 5);
  for (const note of output.notes) {
    assert.ok(runbook.includes(`"${note}"`), `RECORDING.md does not quote: ${note}`);
  }
  assert.match(text, /5 risks to check:/);
  assert.ok(runbook.includes('"Source: built-in rules from skills/risk-review.md, no model call."'));
});

test('shot 8 quotes the first test case the L4 step writes', () => {
  const { output } = checklist(
    'test-plan',
    'Test the duplicate webhook case',
    'refund.succeeded delivered twice must keep the original ledger line.',
  );
  assert.equal(output.notes.length, 5);
  assert.ok(runbook.includes(`"${output.notes[0]}"`), `RECORDING.md does not quote: ${output.notes[0]}`);
});
