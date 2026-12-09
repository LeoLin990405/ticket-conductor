/**
 * The panel prints `error` from a refused resolver call in its warning
 * banner. These tests pin those sentences to plain words and check that
 * the store's own messages (with run ids and field names) are mapped.
 * The resolver handlers themselves need `@forge/resolver`, so the shared
 * strings and the mapper live in `panelData.js` and are tested here.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { createMemoryStore, resetStore, setStore } from '../../store/index.js';
import { NotFoundError, StoreValidationError } from '../../store/errors.js';
import { PANEL_ERRORS, exportRunTrace, panelErrorMessage } from '../panelData.js';

const DEV_WORDS = /\b(stepId|runId|stepIdx|payload|op|required|schema|NOT_FOUND|VALIDATION)\b|[0-9a-f]{8}-[0-9a-f]{4}-/;

test('every panel error sentence is plain and points at a next step', () => {
  for (const [name, text] of Object.entries(PANEL_ERRORS)) {
    assert.doesNotMatch(text, DEV_WORDS, name);
    assert.match(text, /\.$/, name);
  }
});

test('fork and replay errors from the store are mapped to plain sentences', () => {
  const runId = '6b0f3a2c-1d2e-4f5a-9b8c-7d6e5f4a3b2c';
  assert.equal(
    panelErrorMessage(new StoreValidationError(`fork stepIdx 9 is not a step on run ${runId}`)),
    PANEL_ERRORS.notAStep,
  );
  assert.equal(
    panelErrorMessage(new StoreValidationError('fork stepIdx must be a non-negative integer')),
    PANEL_ERRORS.badStep,
  );
  assert.equal(panelErrorMessage(new NotFoundError('run', runId)), PANEL_ERRORS.runGone);
  assert.equal(panelErrorMessage(new StoreValidationError('fork runId is required')), PANEL_ERRORS.noRun);
  // Unknown failures keep their message so they can still be reported.
  assert.equal(panelErrorMessage(new Error('Jira is down')), 'Jira is down');
  assert.equal(panelErrorMessage('plain string'), 'plain string');
});

test('exportRunTrace on a missing run returns the plain sentence', async () => {
  setStore(createMemoryStore({ now: () => 1_700_000_000_000 }));
  try {
    assert.deepEqual(await exportRunTrace('missing'), { ok: false, error: PANEL_ERRORS.runGone });
  } finally {
    resetStore();
  }
});

test('the resolver keeps its seven frozen names and the {ok, error} shape', () => {
  const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const names = [...source.matchAll(/resolver\.define\('([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(names, ['getRunsForIssue', 'getRun', 'retryStep', 'lessonOp', 'replayRun', 'forkRun', 'exportRunTrace']);
  // The old developer messages are gone from the panel path.
  for (const gone of ["'stepId is required'", "'step not found'", "'only a failed or blocked step can be retried'", "'runId is required'", "'lesson op payload is required'"]) {
    assert.ok(!source.includes(gone), gone);
  }
  // Retry step's checks moved to `retryStoppedStep` in panelData.js, which
  // a test can drive without `@forge/resolver` (retryReopens.test.js).
  const panelSource = readFileSync(new URL('../panelData.js', import.meta.url), 'utf8');
  assert.match(source, /retryStoppedStep\(request\?\.payload\?\.stepId/);
  assert.match(panelSource, /error: PANEL_ERRORS\.notStopped/);
  assert.match(source, /error: panelErrorMessage\(error\)/);
});
