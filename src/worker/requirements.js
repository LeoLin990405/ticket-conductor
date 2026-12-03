/**
 * Requirement sentences from an Epic goal, without a model.
 *
 * When `CONDUCTOR_LLM` is off (the default for judges and for most of the
 * development pass), the draft-spec, risk-review and test-plan steps still
 * need something specific to say. Before this module they repeated the
 * step input, or listed a fixed checklist written for the refunds demo.
 * A different Epic got the same refund risks, which reads as a hardcoded
 * demo path.
 *
 * This module only splits and ranks text the person already wrote in the
 * goal. It does not invent requirements, call Jira, or call a model, so a
 * retry produces the same output and costs nothing extra.
 *
 * @module worker/requirements
 */

import { stripPlaybookName } from '../memory/playbook.js';

/** Longest sentence kept, in characters. Longer ones are clipped. */
const MAX_SENTENCE = 240;

/**
 * Words that mark a sentence as a rule rather than background. A goal such
 * as "Ship refunds. A refund is idempotent on the payment id." keeps the
 * second sentence as a requirement.
 *
 * @constant {RegExp}
 */
const RULE_WORDS = /\b(must|should|shall|cannot|can't|never|only|each|every|per|one|no|not|exceed|idempotent|duplicate|twice|keep|keeps|owns|requires?|required|before|after|within|limit|at most|at least)\b/i;

/**
 * Words ignored when two texts are compared for overlap.
 *
 * @constant {ReadonlySet<string>}
 */
const STOP = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was',
  'will', 'must', 'should', 'can', 'cannot', 'not', 'one', 'per', 'each',
  'when', 'then', 'than', 'its', 'their', 'also', 'only', 'same', 'step',
  'draft', 'define', 'write', 'review', 'create', 'check', 'list', 'plan',
]);

/**
 * @param {string} text
 * @returns {string}
 */
function clipSentence(text) {
  const single = text.replace(/\s+/g, ' ').trim();
  return single.length <= MAX_SENTENCE ? single : `${single.slice(0, MAX_SENTENCE - 1)}…`;
}

/**
 * Lower-case content words of a text, for overlap scoring.
 *
 * @param {string} text
 * @returns {Set<string>}
 */
function contentWords(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
      .split(/[\s]+/)
      .map((word) => word.replace(/^[.-]+|[.-]+$/g, ''))
      .filter((word) => word.length > 2 && !STOP.has(word)),
  );
}

/**
 * Split the goal into sentences and keep the ones that state a rule.
 *
 * The playbook name line is removed first: it is a label, not part of what
 * the person asked for. When no sentence contains a rule word, every
 * sentence is returned, so a short goal still produces something.
 *
 * @param {unknown} goal
 * @param {number} [max]
 * @returns {string[]}
 */
export function goalRequirements(goal, max = 8) {
  const clean = stripPlaybookName(goal).goal;
  const sentences = clean
    // Split after . ! ? or a line break, but not inside "refund.succeeded".
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 3);
  const rules = sentences.filter((sentence) => RULE_WORDS.test(sentence));
  const chosen = rules.length > 0 ? rules : sentences;
  /** @type {string[]} */
  const out = [];
  for (const sentence of chosen) {
    const clipped = clipSentence(sentence);
    if (!out.includes(clipped)) out.push(clipped);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The requirements that share the most words with `text` (a step title and
 * input). Ties keep the goal's order. When nothing overlaps, the first
 * `max` requirements are returned, because every requirement belongs to the
 * Epic the step is part of.
 *
 * @param {string[]} requirements
 * @param {string} text
 * @param {number} [max]
 * @returns {string[]}
 */
export function relevantRequirements(requirements, text, max = 5) {
  const wanted = contentWords(text);
  const scored = requirements.map((sentence, index) => {
    let score = 0;
    for (const word of contentWords(sentence)) {
      if (wanted.has(word)) score += 1;
    }
    return { sentence, index, score };
  });
  const hits = scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, max)
    // Back to the goal's order, so the list reads like the Epic.
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.sentence);
  return hits.length > 0 ? hits : requirements.slice(0, max);
}
