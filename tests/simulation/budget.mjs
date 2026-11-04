/**
 * Per-scenario KVS byte budgets.
 *
 * The numbers are the billed totals from {@link createSimulationKvs}: every
 * get, query page, set, and compare-and-set, with a 1 KiB floor on each
 * operation. They were measured with `SIM_BUDGET_DEBUG=1 npm run test:simulation`
 * on 2026-11-03, after the scenario assertions were tightened, then raised by
 * about 15 percent and rounded up to the next 1,000 bytes. The
 * `dependency-graph`, `schema-repair`, and `brief-tool` caps were measured
 * the same way on 2026-11-05. `blast-preview` was measured on 2026-11-03
 * (reads 346183, writes 117922) and raised by about 15 percent.
 * `blast-undo` was measured on 2026-11-04 (reads 609260, writes 169209)
 * and raised by about 15 percent. A comment tweak stays inside that margin.
 * A new read loop does not.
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
  // Measured reads 663998, writes 195507. Two waves, five children.
  'dag-waves': { reads: 764_000, writes: 225_000 },
  // Measured reads 175162, writes 66082. One hang and one retry.
  watchdog: { reads: 202_000, writes: 76_000 },
  // Measured reads 243432, writes 92896. Pause, resume, one follow-up.
  approval: { reads: 280_000, writes: 107_000 },
  // Measured reads 69861, writes 50245. Fail, accept, second plan.
  lessons: { reads: 81_000, writes: 58_000 },
  // Measured reads 479291, writes 160523. Run, replay, fork.
  recorder: { reads: 552_000, writes: 185_000 },
  // Measured reads 336121, writes 117832. Tool handoff of a three-step chain.
  handoff: { reads: 387_000, writes: 136_000 },
  // Measured reads 132060, writes 57848. Model throws.
  'llm-throw': { reads: 152_000, writes: 67_000 },
  // Measured reads 120507, writes 57848. Empty model message.
  'llm-empty': { reads: 139_000, writes: 67_000 },
  // Measured reads 120507, writes 57848. Prose that is not JSON.
  'llm-malformed': { reads: 139_000, writes: 67_000 },
  // Measured reads 167941, writes 73370. Poisoned tickets.
  injection: { reads: 194_000, writes: 85_000 },
  // Measured reads 376880, writes 91739. Double dispatch, then redelivery.
  'duplicate-dispatch': { reads: 434_000, writes: 106_000 },
  // Measured reads 322330, writes 96900. Cycle reject, then one chain.
  'dependency-graph': { reads: 371_000, writes: 112_000 },
  // Measured reads 44838, writes 19133. One repair, then blocked.
  'schema-repair': { reads: 52_000, writes: 23_000 },
  // Measured reads 44674, writes 18791. Refused search, one child.
  'brief-tool': { reads: 52_000, writes: 22_000 },
  // Measured reads 346183, writes 117922. Plan, preview, drain, compare.
  'blast-preview': { reads: 399_000, writes: 136_000 },
  // Measured reads 609260, writes 169209. Finish a 3-step run, undo, redeliver.
  'blast-undo': { reads: 701_000, writes: 195_000 },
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
