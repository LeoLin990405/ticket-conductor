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
 * A checklist also gets up to three lines from the Epic: the rule
 * sentences that match the step (`worker/requirements.js`, a pure text
 * helper with no worker registry import), read from the Epic description
 * when the worker read it, then from the stored goal. They come first, so
 * the child comment opens with what this Epic asked for. A general line
 * from the skill file is dropped when an Epic line already covers the same
 * concern, so a comment does not say "do not write twice" two ways.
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
 * What the summary line calls one checklist line, singular then plural.
 * The summary is the step's line in the Epic run summary and in the wave
 * report, so it names the work ("4 risks to check"), not the skill and a
 * counter ("risk-review: 4 check(s)").
 */
const SUMMARY_NOUN = Object.freeze({
  'risk-review': ['risk to check', 'risks to check'],
  'test-plan': ['test case', 'test cases'],
});

/**
 * "4 risks to check", "1 test case": a count of checklist lines in the
 * words of the skill. A skill with no noun here counts "checks".
 *
 * @param {string} skillName
 * @param {number} count
 * @returns {string}
 */
export function checklistCount(skillName, count) {
  const [one, many] = SUMMARY_NOUN[skillName] || ['check', 'checks'];
  return `${count} ${count === 1 ? one : many}`;
}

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
  'test-plan': 'test tests testing verify verified regression within maximum seconds least exceed exceeds limit should must case',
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
 * The agent's own instruction at the start of a stored goal: "Plan and run
 * this Epic: ship refunds…", "Plan how to reconcile…". It tells Conductor
 * what to do. It is not a rule of the Epic, and "Risk if missed: Plan and
 * run this Epic: …" read like a copy error (seen on PAY-1).
 *
 * @constant {RegExp}
 */
const INSTRUCTION_PREFIX = /^\s*(?:please\s+)?(?:plan(?:\s+and\s+run)?(?:\s+(?:this|the)\s+epic)?\s*:\s*|plan\s+how\s+to\s+)/i;

/**
 * The goal without the agent's instruction prefix on any line. What is
 * left starts with a capital again: "Ship payment refunds that…".
 *
 * @param {unknown} goal
 * @returns {string}
 */
export function stripInstruction(goal) {
  return String(goal || '')
    .split('\n')
    .map((line) => {
      const match = line.match(INSTRUCTION_PREFIX);
      if (!match) return line;
      const rest = line.slice(match[0].length);
      return rest.charAt(0).toUpperCase() + rest.slice(1);
    })
    .join('\n');
}

/** Words that carry no meaning when two lines are compared. */
const FILLER = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was',
  'its', 'one', 'per', 'each', 'when', 'must', 'should', 'can', 'not', 'any',
]);

/**
 * @param {string} text
 * @returns {Set<string>}
 */
function words(text) {
  return new Set(
    (String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      .filter((word) => word.length > 2 && !FILLER.has(word)),
  );
}

/**
 * @param {string} sentence
 * @param {Set<string>} wanted
 * @returns {boolean}
 */
function sharesWord(sentence, wanted) {
  for (const word of words(sentence)) if (wanted.has(word)) return true;
  return false;
}

/**
 * True when one line says what the other already says: at least 80% of the
 * shorter line's words are in the longer one. "Keep one refund per payment
 * id." is inside "Keep one refund per payment id, and keep a duplicate
 * webhook on the original ledger line." (PAY-2 listed both).
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function sameRule(a, b) {
  const left = words(a);
  const right = words(b);
  const [small, large] = left.size <= right.size ? [left, right] : [right, left];
  if (small.size === 0) return false;
  let shared = 0;
  for (const word of small) if (large.has(word)) shared += 1;
  return shared / small.size >= 0.8;
}

/**
 * What a line is about, for two uses: a general checklist line is dropped
 * when an Epic line already covers the same concern, and a test case gets
 * one short instruction for that concern. First match wins.
 *
 * @constant {ReadonlyArray<{concern: string, pattern: RegExp, testHint: string, hintUnless?: RegExp}>}
 */
const CONCERNS = Object.freeze([
  { concern: 'access', pattern: /\b(permissions?|unauthori[sz]ed|can only|may only|not allowed|access|roles?)\b/i, testHint: 'Also try it as a user without access.' },
  { concern: 'limit', pattern: /\b(exceeds?|exceeded|at most|at least|no more than|less than|more than|within \d|up to|maximum|minimum|limits?)\b/i, testHint: 'Test at the limit and just past it.' },
  { concern: 'load', pattern: /\b(concurrent|peak|degrad\w*|performance|under load)\b/i, testHint: 'Run it again under peak load.' },
  // No hint when the rule already says how to repeat it ("when it is
  // delivered twice"): the instruction would only echo it.
  { concern: 'repeat', pattern: /\b(idempoten\w*|duplicates?|twice|retry|retries|repeated|again)\b/i, testHint: 'Send it twice; expect one result.', hintUnless: /\b(twice|duplicates?|again|repeated)\b/i },
  { concern: 'consistency', pattern: /\b(halfway|consisten\w*|rollback|roll back|atomic\w*|half-written)\b/i, testHint: 'Stop it halfway; check what was stored.' },
  { concern: 'error', pattern: /\b(errors?|fails?|failed|failure|invalid|reject\w*)\b/i, testHint: 'Force the failure; check the message.' },
  { concern: 'regression', pattern: /\b(regression|existing|backward)\b/i, testHint: 'Re-run the existing flows.' },
]);

/**
 * @param {string} text
 * @returns {{concern: string, pattern: RegExp, testHint: string, hintUnless?: RegExp}|null}
 */
export function concernOf(text) {
  return CONCERNS.find((entry) => entry.pattern.test(text)) || null;
}

/**
 * Up to `max` Epic lines for this step, description first. The description
 * is what the team wrote. The stored goal is the agent's paraphrase of it,
 * so it only fills slots the description left. A line that repeats one
 * already chosen is skipped.
 *
 * The first pass takes the best line of each concern. PAY-1 has three
 * ways of saying "do not write twice" and one limit ("A partial refund
 * cannot exceed the captured amount"). Ranked by words alone, all three
 * slots went to the duplicate rule and the limit was never named. The
 * second pass fills what is left, best first.
 *
 * @param {string[][]} sources Requirement lists, most trusted first.
 * @param {string} text Step title, objective and skill hints.
 * @param {number} max
 * @returns {string[]}
 */
function pickRules(sources, text, max) {
  /** @type {string[]} */
  const ranked = [];
  for (const list of sources) {
    // relevantRequirements sorts by score, then goal order, before it cuts
    // to k, so the top k is inside the top k+1. Growing k walks the list
    // best first.
    for (let k = 1; k <= list.length; k += 1) {
      for (const sentence of relevantRequirements(list, text, k)) {
        if (!ranked.includes(sentence)) ranked.push(sentence);
      }
    }
    // Lines that share no word with the step still belong to the Epic.
    // They come last, so they only fill a slot nothing better took.
    for (const sentence of list) {
      if (!ranked.includes(sentence)) ranked.push(sentence);
    }
  }
  const wanted = words(text);
  /** @type {string[]} */
  const chosen = [];
  const concerns = new Set();
  for (const onePerConcern of [true, false]) {
    for (const sentence of ranked) {
      if (chosen.length >= max) break;
      if (chosen.includes(sentence) || chosen.some((other) => sameRule(other, sentence))) continue;
      const concern = concernOf(sentence)?.concern;
      if (onePerConcern && concern && concerns.has(concern)) continue;
      // A line that shares no word with the step and names no concern
      // ("The payments service owns capture") waits for the second pass.
      if (onePerConcern && !concern && !sharesWord(sentence, wanted)) continue;
      chosen.push(sentence);
      if (concern) concerns.add(concern);
    }
  }
  return chosen;
}

/**
 * Which kind of Epic rule each skill opens with, most wanted first.
 *
 * A risk review leads with the rule that fails quietly when it is missed
 * (a second write, half-stored data). A test plan leads with a rule a
 * tester can push against (a limit, an access check, an error). Before,
 * both ranked the Epic's rules by the step text, which is mostly the goal,
 * so on PAY-1 "5 risks to check. First: …" and "5 test cases. First: …"
 * quoted the same rule (live, development 5.45.0).
 *
 * @constant {Readonly<Record<string, string[]>>}
 */
const LEAD_CONCERNS = Object.freeze({
  'risk-review': ['repeat', 'consistency', 'load', 'access', 'error', 'limit', 'regression'],
  'test-plan': ['limit', 'access', 'error', 'repeat', 'load', 'consistency', 'regression'],
});

/**
 * The Epic rule a skill's list opens with. It depends only on the Epic
 * text and the skill, not on the step title, so the test plan can work
 * out which rule the risk review opens with and pick another one.
 *
 * @param {string[][]} sources Requirement lists, most trusted first.
 * @param {string} skillName
 * @param {string[]} [avoid] Rules this lead must not repeat.
 * @returns {string} '' when the skill has no lead order or no rule is left.
 */
export function leadRule(sources, skillName, avoid = []) {
  const order = LEAD_CONCERNS[skillName];
  if (!order) return '';
  let best = '';
  let bestRank = Number.POSITIVE_INFINITY;
  for (const sentence of sources.flat()) {
    if (avoid.some((other) => other === sentence || sameRule(other, sentence))) continue;
    const concern = concernOf(sentence)?.concern;
    const at = concern ? order.indexOf(concern) : -1;
    const rank = at === -1 ? order.length : at;
    // Strictly lower: on a tie the earlier sentence (description first,
    // then the Epic's own order) keeps the lead.
    if (rank < bestRank) {
      best = sentence;
      bestRank = rank;
    }
  }
  return best;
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
  const goal = stripInstruction(run?.goal);
  const description = typeof epicText === 'string' ? epicText.trim() : '';
  // When the goal already holds the description, it is one source.
  // Otherwise the description comes first and the goal adds only sentences
  // that read as rules. The goal is often the chat request itself, and
  // without `rulesOnly` its every sentence became a "rule" when it had none
  // (live run 5da72441 listed "Plan a run for PAY-1 with exactly two
  // independent steps…" as a risk and as a test case).
  const squash = (/** @type {string} */ value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const sources = description && !squash(goal).includes(squash(description))
    ? [goalRequirements(description), goalRequirements(goal, 8, { rulesOnly: true })]
    : [goalRequirements(goal)];
  // The skill file holds the general checks. The goal-specific lines come
  // from the Epic itself: its rule sentences that match this step. Without
  // them, every Epic got the same fixed list, whatever it asked for.
  // Three, like draft-spec. Each line is stored in the step's comment
  // effect, so a fourth line cost KVS bytes on every later read of the run
  // without adding a different rule.
  const picked = pickRules(
    sources,
    `${step?.title || ''} ${brief?.objective || ''} ${DERIVED_HINTS[skill.name] || ''}`,
    3,
  );
  // The test plan steps around the rule the risk review opens with, so the
  // two "First: …" lines in the Epic comments are not the same sentence.
  const riskLead = skill.name === 'test-plan' ? leadRule(sources, 'risk-review') : '';
  const lead = leadRule(sources, skill.name, riskLead ? [riskLead] : []);
  const rules = lead
    ? [lead, ...picked.filter((sentence) => sentence !== lead && !sameRule(sentence, lead))].slice(0, 3)
    : picked;
  const covered = new Set(rules.map((sentence) => concernOf(sentence)?.concern).filter(Boolean));
  const prefix = DERIVED_PREFIX[skill.name] || 'Check';
  const hinted = new Set();
  const derived = rules.map((sentence) => {
    // One instruction per kind of case. Three "Send it twice" lines in a
    // row read as a template, not a plan.
    const found = skill.name === 'test-plan' ? concernOf(sentence) : null;
    if (!found || hinted.has(found.concern) || found.hintUnless?.test(sentence)) {
      return `${prefix}: ${sentence}`;
    }
    hinted.add(found.concern);
    return `${prefix}: ${sentence} ${found.testHint}`;
  });
  // A general line the Epic already covers says the same thing twice:
  // "A retry must not write twice" under "A refund is idempotent".
  const general = items.filter((item) => {
    const concern = concernOf(item)?.concern;
    return !concern || !covered.has(concern);
  });
  // An Epic with one rule gives the risk review and the test plan the same
  // sentence. The test plan then opens with its first general case (the
  // main flow) and lists the Epic case right after it.
  const ordered = riskLead && !lead && derived.length > 0 && general.length > 0
    ? [general[0], ...derived, ...general.slice(1)]
    : [...derived, ...general];
  const notes = ordered.map((note) => shorten(note, 300));
  // The count already says what kind of line it is, so the first line
  // drops its "Case:" or "Risk if missed:" label.
  const first = notes[0]?.startsWith(`${prefix}: `) ? notes[0].slice(prefix.length + 2) : notes[0];
  const summary = notes.length === 0
    ? `No checklist items in the ${skill.name} skill file.`
    : `${checklistCount(skill.name, notes.length)}. First: ${shorten(first, 240)}`;
  return {
    summary,
    result: summary,
    notes,
    confidence: notes.length > 0 ? 0.6 : 0.3,
  };
}
