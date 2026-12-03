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
 * A checklist also gets up to four lines from the Epic goal: the rule
 * sentences that match the step (`worker/requirements.js`, a pure text
 * helper with no worker registry import). They come first, so the child
 * comment opens with what this Epic asked for.
 *
 * @module skills/procedures
 */

import { goalRequirements, relevantRequirements } from '../worker/requirements.js';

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
 * @returns {Record<string, any>}
 */
export function runChecklist({ skill, brief, step, run }) {
  const items = checklistItems(skill.body);
  // The skill file holds the general checks. The goal-specific lines come
  // from the Epic itself: its rule sentences that match this step. Without
  // them, every Epic got the same fixed list, whatever it asked for.
  const derived = relevantRequirements(
    goalRequirements(run?.goal),
    `${step?.title || ''} ${brief?.objective || ''}`,
    4,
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
