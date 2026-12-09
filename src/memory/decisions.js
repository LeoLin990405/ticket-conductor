/**
 * Where recorded decisions live, and how readers find them.
 *
 * A recorded decision is a memory row with `memType: 'decision'` and no
 * `runId`: what record-decision writes. (Write-back can also store a
 * decision, from the model's summary. That row always carries the run id,
 * stays in the project partition, and only exists with CONDUCTOR_LLM on.)
 *
 * Recorded decisions are stored under {@link decisionsKey}. Readers that
 * plan or show memory (recall, applyMemoriesToPlan, the panel's Memory
 * tab) read that partition next to the project and see the rows under the
 * Jira project key, so nothing downstream can tell where a row is stored.
 *
 * A decision recorded before this change is still in the project
 * partition. Every write that adds a row to the project partition reads
 * the project's newest rows first (fresh) and calls
 * {@link moveRecordedDecisions}, which rewrites any such decision under
 * the decisions partition with the same memId, text and createdAt. A
 * decision can only leave the 50-row window when a row is added after
 * it, and that add moves it first. The move is one `set` of the same
 * key, so there is never a second copy and never a moment without one.
 *
 * @module memory/decisions
 */

import { GLOBAL_PROJECT_KEY, decisionsKey } from './lessonText.js';

export { decisionsKey };

/**
 * True for a decision a person or the agent recorded with record-decision.
 *
 * @param {object} memory
 * @returns {boolean}
 */
export function isRecordedDecision(memory) {
  return Boolean(memory)
    && (memory.memType ?? memory.type) === 'decision'
    && (memory.runId === undefined || memory.runId === null || memory.runId === '');
}

/**
 * Where a new row of this type and run goes. The global pool keeps its
 * decisions in place: no reader looks for `__global__#decisions`.
 *
 * @param {string} projectKey
 * @param {{memType: string, runId?: string}} row
 * @returns {string}
 */
export function storageKeyFor(projectKey, row) {
  if (projectKey !== GLOBAL_PROJECT_KEY && isRecordedDecision(row)) {
    return decisionsKey(projectKey);
  }
  return projectKey;
}

/**
 * The project's recorded decisions, newest first, shown under the project
 * key. Same store cache as the project read; `fresh` bypasses it.
 *
 * @param {import('../store/types.js').Store} store
 * @param {string} projectKey
 * @param {{fresh?: boolean}} [options]
 * @returns {Promise<object[]>}
 */
export async function listRecordedDecisions(store, projectKey, options) {
  if (projectKey === GLOBAL_PROJECT_KEY) {
    return [];
  }
  const rows = await store.listMemoriesByProject(
    decisionsKey(projectKey),
    options?.fresh ? { fresh: true } : undefined,
  );
  return rows.map((memory) => ({ ...memory, projectKey }));
}

/**
 * Project rows plus the project's recorded decisions, newest first. A row
 * read from both places (a move between two reads) is listed once.
 *
 * @param {object[]} projectRows
 * @param {object[]} decisionRows
 * @returns {object[]}
 */
export function mergeDecisions(projectRows, decisionRows) {
  if (decisionRows.length === 0) {
    return projectRows;
  }
  const seen = new Set(decisionRows.map((memory) => memory.memId));
  return decisionRows
    .concat(projectRows.filter((memory) => !seen.has(memory.memId)))
    .sort((left, right) => (
      (right.createdAt ?? 0) - (left.createdAt ?? 0)
      || String(left.memId).localeCompare(String(right.memId))
    ));
}

/**
 * The project rows a plan or the panel reads: the newest 50 of the
 * project, then its recorded decisions. Two queries, both cached.
 *
 * @param {import('../store/types.js').Store} store
 * @param {string} projectKey
 * @param {{fresh?: boolean}} [options]
 * @returns {Promise<object[]>}
 */
export async function listProjectWithDecisions(store, projectKey, options) {
  const project = await store.listMemoriesByProject(
    projectKey,
    options?.fresh ? { fresh: true } : undefined,
  );
  const decisions = await listRecordedDecisions(store, projectKey, options);
  return mergeDecisions(project, decisions);
}

/**
 * Text compared for a repeated decision: case, runs of spaces, and the
 * closing punctuation do not count. Different words are a different
 * decision, even when they mean the same.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function decisionTextKey(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.!?;:,]+$/, '')
    .trim();
}

/**
 * A live recorded decision of this project with the same text and scope,
 * or null. Reads the decisions partition and the project partition, where
 * a decision from before the decisions partition may still be (two fresh
 * queries). A superseded or expired decision does not count, so the same
 * text can be recorded again after it lapsed.
 *
 * @param {import('../store/types.js').Store} store
 * @param {string} projectKey
 * @param {{text: string, scope?: string, now: number}} wanted
 * @returns {Promise<object|null>}
 */
export async function findSameDecision(store, projectKey, wanted) {
  const key = decisionTextKey(wanted.text);
  if (!key) {
    return null;
  }
  const scope = wanted.scope ?? 'project';
  const rows = await listProjectWithDecisions(store, projectKey, { fresh: true });
  return rows.find((memory) => (
    isRecordedDecision(memory)
    && !memory.supersededBy
    && (memory.scope ?? 'project') === scope
    && !(typeof memory.validUntil === 'number' && memory.validUntil !== 0 && memory.validUntil <= wanted.now)
    && decisionTextKey(memory.text) === key
  )) ?? null;
}

/**
 * Move recorded decisions that are still in the project partition to the
 * decisions partition. Call it with the fresh rows a write path has just
 * read, before it adds its own row. Returns how many rows moved. With
 * no old decision in `rows` it writes nothing. Never throws for a failed
 * move.
 *
 * @param {import('../store/types.js').Store} store
 * @param {string} projectKey
 * @param {object[]} rows
 * @returns {Promise<number>}
 */
export async function moveRecordedDecisions(store, projectKey, rows) {
  if (projectKey === GLOBAL_PROJECT_KEY || !Array.isArray(rows)) {
    return 0;
  }
  let moved = 0;
  for (const memory of rows) {
    if (memory.projectKey !== projectKey || !isRecordedDecision(memory)) {
      continue;
    }
    // Same key: this replaces the row, it does not copy it. A failed move
    // leaves the row where it was, still read from the project window, and
    // the next write tries again. It must not fail the lesson, playbook or
    // fact write that called it.
    try {
      await store.addMemory({
        memId: memory.memId,
        projectKey: decisionsKey(projectKey),
        scope: memory.scope,
        memType: 'decision',
        text: memory.text,
        sourceIssue: memory.sourceIssue,
        validUntil: typeof memory.validUntil === 'number' ? memory.validUntil : 0,
        supersededBy: memory.supersededBy,
        createdAt: memory.createdAt,
      });
      moved += 1;
    } catch (error) {
      console.warn(`[memory] could not move decision ${memory.memId} to ${decisionsKey(projectKey)}; it stays in ${projectKey} for now`, error instanceof Error ? error.message : error);
    }
  }
  return moved;
}
