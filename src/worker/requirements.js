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
 * Words that state a rule outright. A sentence with one of these is a
 * requirement even inside a complaint ("Reports must load within 5
 * seconds").
 *
 * @constant {RegExp}
 */
// Access rules count as strong: "A user can only export invoices from
// accounts they can see" has no must/should, but dropping it from a spec
// drops a permission check (seen live on TMG-1, 2026-12-04).
const STRONG_RULE_WORDS = /\b(must|should|shall|cannot|can't|never|needs? to|required|requires?|idempotent|exceed|exceeds|at most|at least|within \d|no more than|less than|ensure|can only|may only|only (?:\w+ ){1,3}(?:can|may)|not allowed|unauthori[sz]ed|permissions?)\b/i;

/**
 * Words that say what must happen. Only these keep a first-person sentence:
 * "We must export in 10 seconds" is a rule, "I never get the file" is a
 * symptom even though "never" is a strong word.
 *
 * @constant {RegExp}
 */
const DEONTIC_WORDS = /\b(must|should|shall|needs? to|required|requires?|ensure|(I|we) (want|need))\b/i;

/**
 * Words that often mark a rule but also appear in plain narration
 * ("Every time I open it"). They count only when the sentence is not a
 * first-person story.
 *
 * @constant {RegExp}
 */
const WEAK_RULE_WORDS = /\b(only|each|every|per|one|no|not|duplicate|twice|keep|keeps|owns|before|after|limit)\b/i;

/**
 * A greeting on its own: "Hey Support Team,", "Hi all". It is short and
 * has no sentence after it, so "Hello world must print once." is not one.
 * Sign-offs are {@link SIGN_OFF}. Neither is a requirement or a headline.
 *
 * @constant {RegExp}
 */
const SALUTATION = /^(hi|hey|hello|dear|greetings)\b[^.!?]{0,40}[,!:]?\s*$/i;

/**
 * A first-person story: "I tried", "my report", "I'm stuck". Customer
 * tickets are written like this. The sentence describes a symptom, not a
 * rule, unless it also says what must happen.
 *
 * @constant {RegExp}
 */
const FIRST_PERSON = /(^|[^\p{L}])(I|I'm|I've|I'd|I'll|me|my|mine)(?=[^\p{L}]|$)/u;

/**
 * A sign-off line: "Thanks,", "Best regards". The short name line under
 * it is skipped too.
 *
 * @constant {RegExp}
 */
const SIGN_OFF = /^(thanks|thank you|many thanks|regards|best|best regards|kind regards|cheers|sincerely)\b[\s,.!]*$/i;

/** A list item: "- x", "* x", "• x", "1. x" or "1) x". */
const BULLET = /^\s*(?:[-*\u2022]|\d{1,2}[.)])\s+/;

/**
 * A heading line that opens a list of rules: "Acceptance criteria",
 * "Acceptance Criteria for the Reporting Ticket:", "Key objectives include:".
 *
 * @constant {RegExp}
 */
const RULE_HEADING = /^(key )?(acceptance criteria|acceptance|requirements?|criteria|definition of done|expected( behaviou?r)?|must haves?|goals?|objectives?|deliverables?|scope)\b/i;

/** A closing line that sums up rather than lists. */
const CLOSING = /^(this (epic|project|feature|work|initiative)|overall|in summary)\b/i;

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
      // "refund.succeeded" also counts as "refund" and "succeeded".
      .flatMap((word) => (word.includes('.') ? [word, ...word.split('.')] : [word]))
      .filter((word) => word.length > 2 && !STOP.has(word)),
  );
}

/**
 * One candidate line or sentence of the goal, with how strongly it reads
 * as a rule. `tier` 3: a strong rule word. 2: a list item or a line under an
 * "Acceptance criteria" heading. 1: a weak rule word. 0: background.
 *
 * Greetings, sign-offs, questions, short fragments and first-person
 * stories that do not say what must happen are dropped here, so a
 * customer complaint does not become a test case.
 *
 * @param {string} text
 * @returns {Array<{text: string, tier: number}>}
 */
function candidates(text) {
  /** @type {Array<{text: string, tier: number}>} */
  const out = [];
  let underRuleHeading = false;
  let sawBullet = false;
  let afterSignOff = false;
  for (const rawLine of String(text || '').split(/\n+/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    // A sign-off and the name under it are skipped. The text does not end
    // there: a support ticket can carry its acceptance criteria after the
    // signature (MSD-4 on the demo site does).
    if (SIGN_OFF.test(line)) {
      afterSignOff = true;
      continue;
    }
    if (afterSignOff && !BULLET.test(line) && line.split(/\s+/).length <= 2 && !/[.!?:]$/.test(line)) {
      afterSignOff = false;
      continue;
    }
    afterSignOff = false;
    if (SALUTATION.test(line)) continue;
    if (CLOSING.test(line)) {
      // "This epic aims to…" sums up. It ends a list of objectives.
      underRuleHeading = false;
    }
    const heading = line.replace(/^#+\s*/, '').replace(/[*_]/g, '').trim();
    const looksLikeHeading = /^#+\s/.test(line) || (/:$/.test(line) && line.length < 120);
    if (looksLikeHeading && RULE_HEADING.test(heading)) {
      underRuleHeading = true;
      continue;
    }
    if (looksLikeHeading) {
      // A sub-heading inside an acceptance section ("Load Testing:") keeps
      // the section. A markdown heading of another kind ends it.
      if (/^#+\s/.test(line)) underRuleHeading = false;
      continue;
    }
    const bullet = BULLET.test(line);
    // Prose after the list ends the rule section.
    if (underRuleHeading && !bullet && sawBullet) underRuleHeading = false;
    if (bullet) sawBullet = true;
    // A list item stays whole. Prose is split after . ! ? but not inside
    // "refund.succeeded".
    const pieces = bullet
      ? [line.replace(BULLET, '')]
      : line.split(/(?<=[.!?])\s+/);
    for (const piece of pieces) {
      const sentence = piece.trim();
      if (sentence.length <= 3) continue;
      if (SALUTATION.test(sentence) || /\?$/.test(sentence)) continue;
      // One word on its own line ("Dana") is not a rule.
      if (!bullet && sentence.split(/\s+/).length < 2) continue;
      if (FIRST_PERSON.test(sentence) && !DEONTIC_WORDS.test(sentence)) continue;
      const strong = STRONG_RULE_WORDS.test(sentence);
      let tier = 0;
      // "This Epic owns the refund API, the ledger line, and the webhook
      // handler" states scope. It shares many words with any step, so it
      // used to beat a real rule into a three-line spec. It stays a
      // requirement only if it also says what must happen.
      if (CLOSING.test(sentence) && !DEONTIC_WORDS.test(sentence)) {
        out.push({ text: sentence, tier: 0 });
        continue;
      }
      if (strong) tier = 3;
      else if (bullet || underRuleHeading) tier = 2;
      else if (WEAK_RULE_WORDS.test(sentence)) tier = 1;
      out.push({ text: sentence, tier });
    }
  }
  return out;
}

/**
 * The Epic text a requirement can come from: the goal the plan stored and,
 * when the worker read it, the Epic description. The agent decides what
 * goes into `goal` and often passes one paraphrased sentence. The
 * description is what the team wrote. It is added only when the goal does
 * not already contain it.
 *
 * @param {unknown} goal
 * @param {unknown} [description]
 * @returns {string}
 */
export function requirementText(goal, description) {
  const clean = stripPlaybookName(goal).goal;
  const extra = typeof description === 'string' ? description.trim() : '';
  if (!extra) return clean;
  const squash = (/** @type {string} */ value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  if (squash(clean).includes(squash(extra))) return clean;
  return `${clean}\n${extra}`;
}

/**
 * Split the goal into sentences and keep the ones that state a rule.
 *
 * The playbook name line is removed first: it is a label, not part of what
 * the person asked for. Strong rules come first, then list items, then
 * sentences with a weak rule word, each group in the goal's order. When no
 * line reads as a rule, every remaining sentence is returned, so a short
 * goal still produces something.
 *
 * @param {unknown} goal
 * @param {number} [max]
 * @param {{rulesOnly?: boolean}} [options] `rulesOnly`: return nothing
 *   when no sentence reads as a rule.
 * @returns {string[]}
 */
export function goalRequirements(goal, max = 8, options = {}) {
  const clean = stripPlaybookName(goal).goal;
  const all = candidates(clean);
  const rules = all.filter((entry) => entry.tier > 0);
  // `rulesOnly` turns the "every sentence" fallback off. A caller that
  // already has the Epic description uses it for the stored goal: that goal
  // is often the chat request ("Plan a run for PAY-1 with exactly two
  // steps…"), which states no rule and is not one (seen live, run
  // 5da72441, 2026-12-05).
  if (rules.length === 0 && options.rulesOnly) return [];
  const chosen = (rules.length > 0 ? rules : all)
    .map((entry, index) => ({ ...entry, index }))
    .sort((a, b) => b.tier - a.tier || a.index - b.index);
  /** @type {string[]} */
  const out = [];
  for (const entry of chosen) {
    const clipped = clipSentence(entry.text);
    if (!out.includes(clipped)) out.push(clipped);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * A short headline for the goal: the first sentence that is not a
 * greeting and has at least three words. "Hey Support Team," is skipped.
 *
 * @param {unknown} goal
 * @param {number} [max]
 * @returns {string}
 */
export function goalHeadline(goal, max = 160) {
  const clean = stripPlaybookName(goal).goal;
  const sentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.replace(BULLET, '').replace(/^#+\s*/, '').trim())
    .filter(Boolean);
  const pick = sentences.find(
    (sentence) => !SALUTATION.test(sentence) && sentence.split(/\s+/).length >= 3,
  ) || sentences[0] || '';
  const single = pick.replace(/\s+/g, ' ');
  return single.length <= max ? single : `${single.slice(0, max - 1)}…`;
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
