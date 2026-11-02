/**
 * Per-scenario KVS byte budgets.
 *
 * The numbers are the billed totals from {@link createSimulationKvs}: every
 * get, query page, set, and compare-and-set, with a 1 KiB floor on each
 * operation. They were measured on a green run and then given a little room
 * so a comment tweak does not fail CI, while a new read loop still does.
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
  // Measured reads 638773, writes 195111. Two waves, five children.
  'dag-waves': { reads: 850_000, writes: 260_000 },
  // Measured reads 148331, writes 66082. One hang and one retry.
  watchdog: { reads: 200_000, writes: 90_000 },
  // Measured reads 231189, writes 92608. Pause, resume, one follow-up.
  approval: { reads: 310_000, writes: 130_000 },
  // Measured reads 69861, writes 50245. Fail, accept, second plan.
  lessons: { reads: 110_000, writes: 75_000 },
  // Measured reads 479291, writes 160523. Run, replay, fork.
  recorder: { reads: 650_000, writes: 220_000 },
  // Measured reads 336121, writes 117832. Tool handoff of a three-step chain.
  handoff: { reads: 450_000, writes: 160_000 },
  // Measured reads 120507, writes 57848. Model throws.
  'llm-throw': { reads: 170_000, writes: 80_000 },
  // Measured reads 119483, writes 57848. Empty model message.
  'llm-empty': { reads: 170_000, writes: 80_000 },
  // Same shape as the empty-message run. Prose that is not JSON.
  'llm-malformed': { reads: 170_000, writes: 80_000 },
  // Measured reads 157193, writes 73370. Poisoned tickets.
  injection: { reads: 220_000, writes: 100_000 },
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
