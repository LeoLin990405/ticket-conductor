import assert from 'node:assert/strict';
import test from 'node:test';

import { canRetry, eventAppearance, isRunning, lozengeAppearance } from '../status.js';

test('lozenge appearance covers run, step, and effect statuses', () => {
  assert.equal(lozengeAppearance('running'), 'inprogress');
  assert.equal(lozengeAppearance('done'), 'success');
  assert.equal(lozengeAppearance('blocked'), 'removed');
  assert.equal(lozengeAppearance('failed'), 'removed');
  assert.equal(lozengeAppearance('applied'), 'success');
  assert.equal(lozengeAppearance('mystery'), 'default');
});

test('flight-recorder markers use a distinct lozenge', () => {
  assert.equal(eventAppearance('watchdog.self-heal'), 'moved');
  assert.equal(eventAppearance('replan'), 'new');
  assert.equal(eventAppearance('step.succeeded'), 'success');
  assert.equal(eventAppearance('step.failed'), 'removed');
});

test('retry is offered only for failed and blocked steps', () => {
  assert.equal(canRetry('failed'), true);
  assert.equal(canRetry('blocked'), true);
  assert.equal(canRetry('running'), false);
  assert.equal(isRunning('running'), true);
});
