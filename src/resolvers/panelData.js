/**
 * Store reads for the Run panel. Split from the Forge resolver so tests do
 * not have to construct `@forge/resolver`.
 *
 * @module resolvers/panelData
 */

import * as store from '../store/index.js';

const { getRun, listMemoriesByProject, listRunsByEpic, listSteps } = store;

/**
 * Effects for one run. Prefer the by-run index when the store exports it.
 * Older builds can scan the status indexes, which is the same data.
 *
 * @param {string} runId
 */
async function effectsForRun(runId) {
  if (typeof store.listEffectsByRun === 'function') {
    return store.listEffectsByRun(runId, { limit: 50 });
  }
  const statuses = ['pending', 'applied', 'retrying', 'failed'];
  const pages = await Promise.all(
    statuses.map((status) => store.listEffectsByStatus(status)),
  );
  return pages.flat().filter((effect) => effect.runId === runId);
}

/**
 * Issue key from the UI Kit context, with a payload override for tests.
 *
 * @param {{payload?: Record<string, unknown>, context?: any}} request
 * @returns {string}
 */
export function issueKeyFrom(request) {
  const payloadKey = request?.payload?.issueKey;
  if (typeof payloadKey === 'string' && payloadKey.length > 0) {
    return payloadKey;
  }
  const extensionKey = request?.context?.extension?.issue?.key;
  if (typeof extensionKey === 'string' && extensionKey.length > 0) {
    return extensionKey;
  }
  return '';
}

/**
 * @param {string} issueKey
 * @param {typeof listRunsByEpic} [listRuns]
 */
export async function loadRunsForIssue(issueKey, listRuns = listRunsByEpic) {
  if (!issueKey) {
    return { issueKey: '', runs: [] };
  }
  const runs = await listRuns(issueKey, { limit: 20 });
  return {
    issueKey,
    runs: runs.map((run) => ({
      runId: run.runId,
      goal: run.goal,
      status: run.status,
      createdAt: run.createdAt,
      projectKey: run.projectKey,
    })),
  };
}

/**
 * @param {string} runId
 */
export async function loadRun(runId) {
  const run = await getRun(runId);
  if (!run) {
    return { run: null, steps: [], effects: [], memories: [] };
  }
  const [steps, effects, memories] = await Promise.all([
    listSteps(runId),
    effectsForRun(runId),
    listMemoriesByProject(run.projectKey, { limit: 20 }),
  ]);
  return {
    run,
    steps,
    effects,
    memories: memories.filter((memory) => (
      memory.runId === runId || memory.sourceIssue === run.epicKey
    )),
  };
}
