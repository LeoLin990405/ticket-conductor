/**
 * Dependency-graph layout for the Run panel.
 *
 * UI Kit has no graph widget. The panel draws one row per planned step,
 * indented by how many dependency links sit above it, with a lozenge for
 * the step status. A step that waits on two others is drawn once, at the
 * deeper of those two branches, and the row names both indexes.
 *
 * The automatic `summarize` step is not part of the plan graph. It always
 * runs after the planned steps, and the panel says so separately.
 *
 * Row order is structural and stable across polls. Nodes are sorted by
 * depth, then by `idx`. Depth is the longest dependency chain above the
 * step. `idx` is unique in one plan, so the pair is a total order. Wave is
 * drawn on the row and is not a sort key. Status, the hover reason, and
 * the order of the input array are not sort keys either, so a refresh that
 * only changes a lozenge cannot move a row.
 *
 * This file stays free of UI Kit so tests can import it.
 *
 * @module frontend/graph
 */

/**
 * @param {unknown} steps
 * @returns {Array<{stepId?: string, idx: number, title: string, workerType: string, status: string, dependsOn: number[], attempt: number, childIssueKey: string, depth: number, wave: number}>}
 */
export function layoutDependencyGraph(steps) {
  const list = (Array.isArray(steps) ? steps : []).filter(
    (step) => step && step.workerType !== 'summarize',
  );
  const byIdx = new Map(list.map((step) => [step.idx, step]));
  /** @type {Map<number, number>} */
  const memo = new Map();

  /**
   * Longest chain of dependencies above this step. A cycle stops at 0 so a
   * bad stored plan cannot recurse forever; plan time already rejects cycles.
   *
   * @param {number} idx
   * @param {Set<number>} trail
   * @returns {number}
   */
  function depth(idx, trail) {
    if (memo.has(idx)) {
      return memo.get(idx);
    }
    if (trail.has(idx)) {
      return 0;
    }
    const step = byIdx.get(idx);
    const dependsOn = Array.isArray(step?.dependsOn) ? step.dependsOn : [];
    if (dependsOn.length === 0) {
      memo.set(idx, 0);
      return 0;
    }
    trail.add(idx);
    let value = 0;
    for (const dep of dependsOn) {
      if (byIdx.has(dep)) {
        value = Math.max(value, depth(dep, trail) + 1);
      }
    }
    trail.delete(idx);
    memo.set(idx, value);
    return value;
  }

  const nodes = list.map((step) => ({
    stepId: step.stepId,
    idx: step.idx,
    title: typeof step.title === 'string' ? step.title : '',
    workerType: typeof step.workerType === 'string' ? step.workerType : '',
    status: typeof step.status === 'string' ? step.status : '',
    dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn : [],
    attempt: Number.isInteger(step.attempt) && step.attempt > 0 ? step.attempt : 0,
    childIssueKey: typeof step.childIssueKey === 'string' ? step.childIssueKey.trim() : '',
    depth: depth(step.idx, new Set()),
    wave: Number.isInteger(step.wave) && step.wave > 0 ? step.wave : 1,
  }));
  // Depth, then idx. Wave, status, title, and any `why` field on the step
  // are ignored here. See the module comment.
  nodes.sort((left, right) => left.depth - right.depth || left.idx - right.idx);
  return nodes;
}

/**
 * Visible indent. UI Kit text collapses leading spaces, so each level is a
 * middle dot rather than a padding prop.
 *
 * @param {number} depth
 * @returns {string}
 */
export function dependencyIndent(depth) {
  const level = Number.isInteger(depth) && depth > 0 ? depth : 0;
  return level === 0 ? '' : `${'· '.repeat(level)}`;
}

/**
 * What the plan rows need besides the row itself, from data the panel
 * already loaded: the run status, which steps are done (so a waiting row
 * names only the steps it still waits for), and which steps a fork copied.
 *
 * A fork stores its rerun list on the new run's own `run.forked` event
 * (`src/recorder/fork.js`). Every other planned step of that run was
 * copied: it is `done`, keeps its child issue, and does not run again.
 * When that event is not in the loaded list, no row says "copied" and the
 * row reads like any other done step.
 *
 * @param {Array<{idx: number, status: string, workerType?: string}>} nodes rows from `layoutDependencyGraph`
 * @param {{status?: string, forkedFromRunId?: string}|null|undefined} run
 * @param {Array<{kind?: string, detail?: {forkedFromRunId?: string, rerun?: unknown}}>|null|undefined} events
 * @returns {{runStatus: string, done: Set<number>, copied: Set<number>}}
 */
export function planRowContext(nodes, run, events) {
  const list = Array.isArray(nodes) ? nodes : [];
  const done = new Set(list.filter((node) => node?.status === 'done').map((node) => node.idx));
  /** @type {Set<number>} */
  const copied = new Set();
  const forkedFrom = typeof run?.forkedFromRunId === 'string' ? run.forkedFromRunId : '';
  if (forkedFrom) {
    const forked = (Array.isArray(events) ? events : []).find((event) => (
      event?.kind === 'run.forked'
      && event.detail?.forkedFromRunId === forkedFrom
      && Array.isArray(event.detail?.rerun)
    ));
    if (forked) {
      const rerun = new Set(/** @type {number[]} */ (forked.detail.rerun));
      for (const node of list) {
        if (node?.status === 'done' && !rerun.has(node.idx)) copied.add(node.idx);
      }
    }
  }
  return {
    runStatus: typeof run?.status === 'string' ? run.status : '',
    done,
    copied,
  };
}

/**
 * @param {number[]} idxs
 * @returns {string}
 */
function stepList(idxs) {
  return `${idxs.length === 1 ? 'step' : 'steps'} ${idxs.join(', ')}`;
}

/** Same words as the Dispatch hover in `stepWhy`. */
const PLANNING_AFTER = 'starts after you confirm the Dispatch run card';

/**
 * The short hint after the lozenge. It says what the step is doing or
 * waiting for now, so it follows the status, not only the plan edges.
 * First match wins:
 *
 * 1. A step a fork copied: it did not run in this run.
 * 2. Done, blocked, failed: finished or stopped. The blocked banner above
 *    the tabs says why and where Retry step is.
 * 3. Running: now, or again after a retry (`attempt` > 0).
 * 4. Queued: before Dispatch, the Dispatch card starts it; after, it is
 *    in the queue, again after a retry.
 * 5. A waiting approval gate: the steps it still waits for, then a
 *    person. With no step left, the same instruction as the gate banner
 *    (`awaitingReviewCopy`): move the child issue to Done.
 * 6. Waiting on dependencies: only the steps that are not done yet.
 *
 * @param {{idx?: number, status?: string, workerType?: string, dependsOn?: number[], attempt?: number, childIssueKey?: string}} node
 * @param {{runStatus?: string, done?: Set<number>, copied?: Set<number>}} [context] from `planRowContext`
 * @returns {string}
 */
export function planRowAfter(node, context = {}) {
  const deps = Array.isArray(node?.dependsOn) ? node.dependsOn : [];
  const done = context.done instanceof Set ? context.done : null;
  const pending = done ? deps.filter((dep) => !done.has(dep)) : deps;
  const retry = Number.isInteger(node?.attempt) && /** @type {number} */ (node.attempt) > 0
    ? /** @type {number} */ (node.attempt)
    : 0;
  const key = typeof node?.childIssueKey === 'string' ? node.childIssueKey.trim() : '';

  if (context.copied instanceof Set && context.copied.has(/** @type {number} */ (node?.idx))) {
    return 'copied from the earlier run, not run again';
  }
  switch (node?.status) {
    case 'done':
      return 'finished';
    case 'blocked':
    case 'failed':
      return 'stopped, see the banner above';
    case 'running':
      return retry > 0 ? `running again (retry ${retry})` : 'running now';
    case 'queued':
      if (context.runStatus === 'planning') return PLANNING_AFTER;
      return retry > 0 ? `queued to run again (retry ${retry})` : 'queued to run';
    case 'waiting':
      if (node.workerType === 'approval') {
        if (pending.length > 0) return `waits for ${stepList(pending)}, then for a person`;
        return key
          ? `waits for a person to move ${key} to Done`
          : 'waits for a person, its issue is not created yet';
      }
      if (pending.length > 0) return `waits for ${stepList(pending)}`;
      return context.runStatus === 'planning' ? PLANNING_AFTER : 'about to start';
    default:
      return pending.length > 0 ? `waits for ${stepList(pending)}` : '';
  }
}

/**
 * The two strings on one plan row: the step, and its hint.
 *
 * A wave is one batch of steps the lead agent planned together. Most runs
 * have only the first wave, so the wave prefix is shown only when the plan
 * has more than one (`showWave`). Step numbers are the stored `idx`, the
 * same number the Fork field and the blocked banner use. `after` comes
 * from `planRowAfter`.
 *
 * @param {{idx: number, title: string, depth: number, wave: number, dependsOn: number[], status?: string, workerType?: string, attempt?: number, childIssueKey?: string}} node a row from `layoutDependencyGraph`
 * @param {boolean} [showWave]
 * @param {{runStatus?: string, done?: Set<number>, copied?: Set<number>}} [context] from `planRowContext`
 * @returns {{label: string, after: string}}
 */
export function graphRowCopy(node, showWave = false, context = {}) {
  const wave = showWave ? `Wave ${node.wave} · ` : '';
  const title = node.title ? `: ${node.title}` : '';
  return {
    label: `${dependencyIndent(node.depth)}${wave}Step ${node.idx}${title}`,
    after: planRowAfter(node, context),
  };
}

/**
 * True when a plan spans more than one wave, so the rows should say which.
 *
 * @param {Array<{wave?: number}>} nodes
 * @returns {boolean}
 */
export function hasSeveralWaves(nodes) {
  return (Array.isArray(nodes) ? nodes : []).some((node) => Number.isInteger(node?.wave) && node.wave > 1);
}
