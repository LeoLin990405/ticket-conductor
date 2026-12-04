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
 * @returns {Array<{stepId?: string, idx: number, title: string, workerType: string, status: string, dependsOn: number[], depth: number, wave: number}>}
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
 * The two strings on one plan row: the step, and what it waits for.
 *
 * A wave is one batch of steps the lead agent planned together. Most runs
 * have only the first wave, so the wave prefix is shown only when the plan
 * has more than one (`showWave`). Step numbers are the stored `idx`, the
 * same number the Fork field and the blocked banner use.
 *
 * @param {{idx: number, title: string, depth: number, wave: number, dependsOn: number[]}} node a row from `layoutDependencyGraph`
 * @param {boolean} [showWave]
 * @returns {{label: string, after: string}}
 */
export function graphRowCopy(node, showWave = false) {
  const wave = showWave ? `Wave ${node.wave} · ` : '';
  const title = node.title ? `: ${node.title}` : '';
  const deps = Array.isArray(node.dependsOn) ? node.dependsOn : [];
  const after = deps.length === 0
    ? 'starts right away'
    : `waits for ${deps.length === 1 ? 'step' : 'steps'} ${deps.join(', ')}`;
  return {
    label: `${dependencyIndent(node.depth)}${wave}Step ${node.idx}${title}`,
    after,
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
