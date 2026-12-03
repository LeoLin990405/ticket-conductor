/**
 * Deterministic procedures for skill packs that have no JavaScript worker
 * (WP15).
 *
 * `checklist` reads a `## Checklist` section from the skill body and turns
 * each bullet into a note on the step. That is the whole extension point:
 * a new `skills/security-notes.md` with a checklist runs without a code
 * change. The notes are templated. They are not a model judgement.
 *
 * `builtin` is handled by the harness, which calls the registered worker
 * (`research`, `draft-spec`, `check-deps`, `summarize`). This module does
 * not import those workers, so the skill library stays free of the worker
 * registry.
 *
 * If WP11 later registers a model runner, the harness may ask it to fill
 * the same output shape. A null result falls back to this procedure.
 *
 * A checklist also gets up to three lines from the Epic goal: the rule
 * sentences that match the step (`worker/requirements.js`, a pure text
 * helper with no worker registry import), read from the stored goal and,
 * when the worker read it, the Epic description. They come first, so the
 * child comment opens with what this Epic asked for.
 *
 * @module skills/procedures
 */

import { goalRequirements, relevantRequirements, requirementText } from '../worker/requirements.js';

/**
 * How a goal sentence is introduced, per skill. A risk review asks what
 * breaks if the rule is missed. A test plan turns the rule into a case.
 *
 * @constant {Readonly<Record<string, string>>}
 */
const DERIVED_PREFIX = Object.freeze({
  'risk-review': 'Risk if missed',
  'test-plan': 'Case',
});

/**
 * Words that point a skill at the goal lines it cares about. A step titled
 * "Identify delivery risks" shares no word with "Reports load within 5
 * seconds", so without these every checklist quoted the same first three
 * lines. They only rank the Epic's own sentences. They add no text.
 *
 * @constant {Readonly<Record<string, string>>}
 */
const DERIVED_HINTS = Object.freeze({
  'risk-review': 'fail fails failed failure error errors exceed exceeds peak load loads concurrent degrade degrades degradation regression affected consistency synchronization duplicate twice retry idempotent security',
  'test-plan': 'test tests testing verify verified regression within maximum seconds least should must case',
});

/**
 * Bullets under the first `## Checklist` heading.
 *
 * @param {string} body
 * @returns {string[]}
 */
export function checklistItems(body) {
  const lines = String(body || '').split('\n');
  let inList = false;
  /** @type {string[]} */
  const items = [];
  for (const line of lines) {
    if (/^##\s+Checklist\b/i.test(line.trim())) {
      inList = true;
      continue;
    }
    if (inList && /^##\s+/.test(line.trim())) {
      break;
    }
    if (!inList) continue;
    const match = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (match) items.push(match[1]);
  }
  return items;
}

/**
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function shorten(text, max) {
  const single = String(text || '').replace(/\s+/g, ' ').trim();
  return single.length <= max ? single : `${single.slice(0, max - 1)}…`;
}

/**
 * @param {object} args
 * @param {import('./types.js').SkillPack} args.skill
 * @param {import('./types.js').SubAgentBrief} args.brief
 * @param {Record<string, any>} args.step
 * @param {Record<string, any>|null|undefined} [args.run]
 * @param {string} [args.epicText] The Epic description, when the worker
 *   read it. The stored goal is often only the agent's paraphrase.
 * @returns {Record<string, any>}
 */
export function runChecklist({ skill, brief, step, run, epicText }) {
  const items = checklistItems(skill.body);
  // The skill file holds the general checks. The goal-specific lines come
  // from the Epic itself: its rule sentences that match this step. Without
  // them, every Epic got the same fixed list, whatever it asked for.
  const derived = relevantRequirements(
    goalRequirements(requirementText(run?.goal, epicText)),
    `${step?.title || ''} ${brief?.objective || ''} ${DERIVED_HINTS[skill.name] || ''}`,
    // Three, like draft-spec. Each line is stored in the step's comment
    // effect as text and as ADF, so a fourth line cost KVS bytes on every
    // later read of the run without adding a different rule.
    3,
  ).map((sentence) => `${DERIVED_PREFIX[skill.name] || 'Check'}: ${sentence}`);
  const notes = [...derived, ...items].map((note) => shorten(note, 300));
  const summary = notes.length === 0
    ? `${skill.name}: no checklist items in the skill file.`
    : `${skill.name}: ${notes.length} check(s). ${shorten(notes[0], 240)}`;
  return {
    summary,
    result: summary,
    notes,
    confidence: notes.length > 0 ? 0.6 : 0.3,
  };
}
