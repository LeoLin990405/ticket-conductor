/**
 * Replaced lesson versions leave the project's 50-row window.
 *
 * Every accept, reject, vote, edit, or repeat of a failure writes a new
 * lesson version. The old version used to stay in the project partition
 * with `supersededBy` set, and reads take the newest MEMORY_LIST_CAP (50)
 * rows there. Live on PAY (development 5.54.0, 2026-12-08), twelve rejects
 * in a row made three older lessons drop off the Lessons tab.
 *
 * Old versions now move to `<project>#history` (historyKey). The first
 * test fails on main eb2350a: lesson A is gone after 50 votes on lesson B.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createMemoryStore } from '../../store/index.js';
import { MEMORY_LIST_CAP } from '../../store/storeCore.js';
import {
  acceptLesson,
  addLesson,
  lessonsAt,
  listLessons,
  upvoteLesson,
} from '../lessons.js';
import { historyKey } from '../lessonText.js';

/** A store whose clock moves one second per call, as a live site would. */
function tickingStore() {
  let now = 1_765_000_000_000;
  const clock = () => (now += 1000);
  return { store: createMemoryStore({ now: clock }), clock };
}

async function lesson(store, clock, cause) {
  return addLesson({
    projectKey: 'PAY',
    scope: 'project',
    epicKey: 'PAY-1',
    text: `Last run failed on step "${cause}" (research).`,
    cause,
    goal: 'Ship payment refunds',
  }, { store, now: clock });
}

test('an accepted lesson stays listed through 60 votes on another lesson', async () => {
  const { store, clock } = tickingStore();
  const kept = await lesson(store, clock, 'refund search');
  const accepted = await acceptLesson({ projectKey: 'PAY', lessonId: kept.lessonId }, { store, now: clock });
  const other = await lesson(store, clock, 'label printer');
  let head = other.lessonId;
  const rounds = MEMORY_LIST_CAP + 10;
  for (let index = 0; index < rounds; index += 1) {
    head = (await upvoteLesson({ projectKey: 'PAY', lessonId: head }, { store, now: clock })).lessonId;
  }
  const listed = await listLessons({ projectKey: 'PAY' }, { store, now: clock });
  const found = listed.find((row) => row.lessonId === accepted.lessonId);
  assert.ok(found, `the accepted lesson is listed after ${rounds} votes on another lesson`);
  assert.equal(found.status, 'accepted');
  assert.equal(listed.find((row) => row.lessonId === head)?.votes, rounds);

  // The project partition holds the two heads; every replaced version is
  // under PAY#history, still pointing at its successor.
  const project = await store.listMemoriesByProject('PAY', { fresh: true, limit: 1000 });
  assert.deepEqual(project.map((row) => row.memId).sort(), [accepted.lessonId, head].sort());
  const history = await store.listMemoriesByProject(historyKey('PAY'), { fresh: true, limit: 1000 });
  assert.equal(history.length, rounds + 1, 'one replaced version per vote, plus the Proposed version of the accepted lesson');
  assert.ok(history.every((row) => typeof row.supersededBy === 'string' && row.supersededBy.length > 0));
});

test('replay still finds the version that held at the time', async () => {
  const { store, clock } = tickingStore();
  const first = await lesson(store, clock, 'refund search');
  const voted = await upvoteLesson({ projectKey: 'PAY', lessonId: first.lessonId }, { store, now: clock });
  const atFirst = await lessonsAt({ projectKey: 'PAY', asOf: first.validFrom }, { store, now: clock });
  assert.deepEqual(atFirst.map((row) => [row.lessonId, row.votes]), [[first.lessonId, 0]]);
  const atVote = await lessonsAt({ projectKey: 'PAY', asOf: voted.validFrom }, { store, now: clock });
  assert.deepEqual(atVote.map((row) => [row.lessonId, row.votes]), [[voted.lessonId, 1]]);
});

test('versions replaced before this change move out with the next lesson write, ten at a time', async () => {
  const { store, clock } = tickingStore();
  // The old layout: a version replaced in place, left in the project partition.
  // Lessons are added first: a lesson write would already move them.
  const legacy = [];
  for (let index = 0; index < 12; index += 1) {
    legacy.push((await lesson(store, clock, `legacy cause ${index}`)).lessonId);
  }
  for (const memId of legacy) {
    const next = await store.addMemory({
      projectKey: 'PAY', scope: 'project', memType: 'fact', text: `successor of ${memId}`, createdAt: clock(),
    });
    await store.supersedeMemory(memId, next.memId);
  }
  const stale = async () => (await store.listMemoriesByProject('PAY', { fresh: true, limit: 1000 }))
    .filter((row) => legacy.includes(row.memId)).length;
  assert.equal(await stale(), 12);
  await lesson(store, clock, 'a new failure');
  assert.equal(await stale(), 2, 'one write moves at most ten');
  await lesson(store, clock, 'another failure');
  assert.equal(await stale(), 0);
  const history = await store.listMemoriesByProject(historyKey('PAY'), { fresh: true, limit: 1000 });
  assert.equal(history.filter((row) => legacy.includes(row.memId)).length, 12);
});
