/**
 * Per-scenario KVS byte budgets.
 *
 * The numbers are the billed totals from {@link createSimulationKvs}: every
 * get, query page, set, and compare-and-set, with a 1 KiB floor on each
 * operation. They were measured with `SIM_BUDGET_DEBUG=1 npm run test:simulation`
 * on 2026-11-06, after every run started storing `run.budget` and a batch of
 * work steps wrote that step count once. Each cap is that measurement plus
 * about 15 percent, rounded up to the next 1,000 bytes. A comment tweak stays
 * inside that margin. A new read loop does not.
 *
 * A scenario fails when it exceeds the cap. It also fails when the counter
 * stays at zero, because that would mean the run never touched the fake.
 *
 * @module tests/simulation/budget
 */

/**
 * @type {Record<string, {reads: number, writes: number}>}
 */
export const KVS_BUDGETS = Object.freeze({
  // Measured reads 689719, writes 207981. Two waves, five children.
  'dag-waves': { reads: 794_000, writes: 240_000 },
  // Measured reads 177579, writes 67229. One hang and one retry.
  watchdog: { reads: 205_000, writes: 78_000 },
  // Measured reads 258845, writes 100523. Pause, resume, one follow-up.
  approval: { reads: 298_000, writes: 116_000 },
  // Measured reads 76005, writes 53317. Fail, accept, second plan.
  lessons: { reads: 88_000, writes: 62_000 },
  // Measured reads 484498, writes 162887. Run, replay, fork.
  recorder: { reads: 558_000, writes: 188_000 },
  // Measured reads 338781, writes 119009. Tool handoff of a three-step chain.
  handoff: { reads: 390_000, writes: 137_000 },
  // Measured reads 140867, writes 62190. Model throws.
  'llm-throw': { reads: 162_000, writes: 72_000 },
  // Measured reads 129314, writes 62190. Empty model message.
  'llm-empty': { reads: 149_000, writes: 72_000 },
  // Measured reads 129321, writes 62193. Prose that is not JSON.
  'llm-malformed': { reads: 149_000, writes: 72_000 },
  // Measured reads 176965, writes 77805. Poisoned tickets.
  injection: { reads: 204_000, writes: 90_000 },
  // Measured reads 379540, writes 92916. Double dispatch, then redelivery.
  'duplicate-dispatch': { reads: 437_000, writes: 107_000 },
  // Measured reads 324837, writes 98077. Cycle reject, then one chain.
  'dependency-graph': { reads: 374_000, writes: 113_000 },
  // Measured reads 48934, writes 21181. One repair, then blocked.
  'schema-repair': { reads: 57_000, writes: 25_000 },
  // Measured reads 46722, writes 19815. Refused search, one child.
  'brief-tool': { reads: 54_000, writes: 23_000 },
  // Measured reads 348690, writes 119099. Plan, preview, drain, compare.
  'blast-preview': { reads: 401_000, writes: 137_000 },
  // Measured reads 791520, writes 197625. Undo, including the gate child.
  'blast-undo': { reads: 911_000, writes: 228_000 },
  // Measured reads 264285, writes 99894. Sibling finishes, gate stays waiting, then approve.
  'approval-gate': { reads: 304_000, writes: 115_000 },
  // Measured reads 116391, writes 61440. Five steps, one inserted gate, no worker runs.
  'approval-blast': { reads: 134_000, writes: 71_000 },
  // Measured reads 338645, writes 121831. Lesson inserts one gate; research finishes first.
  'approval-lesson': { reads: 390_000, writes: 141_000 },
  // Measured reads 158354, writes 59948. Gate stays waiting, then the child
  // transition approves it and the draft finishes. Includes one redelivery.
  'approval-trigger': { reads: 183_000, writes: 69_000 },
  // Measured reads 263983, writes 93471. Two steps, scripted model, five minutes.
  'run-budget': { reads: 304_000, writes: 108_000 },
  // Measured reads 33619, writes 22528 on 2026-11-07. Two plans, no dispatch.
  // The first shows the critical path. The second merges two cheap steps.
  'critical-path': { reads: 39_000, writes: 26_000 },
  // Measured reads 161912, writes 61097 on 2026-11-08. One duplicate fault,
  // one heal, the child issue created once. Other scenarios did not move.
  'chaos-counters': { reads: 187_000, writes: 71_000 },
  // Measured reads 262686, writes 80090 on 2026-11-08. Kill, duplicate, and
  // 429 in one run. Watchdog retry plus the effect retry. Other scenarios
  // did not move.
  'chaos-proof': { reads: 303_000, writes: 93_000 },
});

/**
 * @param {{usage: () => {reads: number, writes: number}}} sdk
 * @param {string} name Key in {@link KVS_BUDGETS}.
 */
export function assertWithinBudget(sdk, name) {
  const limit = KVS_BUDGETS[name];
  if (!limit) {
    throw new Error(`no KVS budget registered for ${name}`);
  }
  const used = sdk.usage();
  if (process.env.SIM_BUDGET_DEBUG) {
    console.log(`[kvs] ${name} reads=${used.reads} writes=${used.writes}`);
  }
  if (used.reads <= 0 || used.writes <= 0) {
    throw new Error(
      `${name} did not touch KVS (reads ${used.reads}, writes ${used.writes})`,
    );
  }
  if (used.reads > limit.reads || used.writes > limit.writes) {
    throw new Error(
      `${name} exceeded the KVS budget: reads ${used.reads}/${limit.reads}, writes ${used.writes}/${limit.writes}`,
    );
  }
}
