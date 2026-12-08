/**
 * Text format for planner lessons and the plan card that cites them.
 *
 * Lessons are stored in the existing WP1 `memory` entity. No attribute is
 * removed. Votes, status, confidence, tier, and the validity window travel
 * inside the text, after a stable prefix, because those are not queried in
 * Forge storage. `validUntil` (a float) is still the expiry column, and this
 * module never asks KVS to filter on it. Callers load the project index and
 * decide in process.
 *
 * Two pools share the entity:
 * - a Jira project, `projectKey` such as `PAY`
 * - the global pool, `projectKey` `__global__`
 *
 * A lesson is expired by setting `validUntil` or by superseding it. The row
 * stays, so a replay can ask which version held at an earlier timestamp.
 *
 * @module memory/lessonText
 */

import { normalizeText } from './scoring.js';

/** Prefix on a planner-rule lesson. The prose summary comes before it. */
export const LESSON_PREFIX = '[Conductor lesson]';

/**
 * Prefix on a saved playbook (novelty #9). The row is still a `memory`
 * fact. The DAG JSON comes after this marker, the same way a lesson keeps
 * its envelope after `[Conductor lesson]`. This is not the supervisor
 * skill `conductor-playbook`.
 */
export const PLAYBOOK_PREFIX = '[Conductor playbook]';

/**
 * Prefix on the note that records which memories a plan actually used.
 * Recall hides these so a citation cannot be recalled as a new lesson.
 */
export const APPLIED_PREFIX = '[Conductor applied]';

/**
 * Applied notes are stored under their own `projectKey` value,
 * `<project>#applied`, not under the project itself.
 *
 * Why: the memory entity has one index, `by-project` (projectKey, then
 * createdAt), and every memory read takes only the newest
 * `MEMORY_LIST_CAP` (50) rows of a project. Each plan that cites a
 * decision wrote one applied note into that same project. After 50 such
 * plans the decision's own citations had pushed it out of the window, so
 * recall and plan-split no longer saw it (PAY, decision c2748d4e,
 * 2026-12-07). Recall hides applied notes anyway, so they only took slots.
 *
 * This is a value on the existing `projectKey` attribute, not a new
 * attribute or index. Jira project keys never contain `#`, so the value
 * cannot be a real project. Only the panel reads these notes back
 * (`describeRunMemory`). Notes written before this change stay in the
 * project partition and are still read from there.
 *
 * @param {string} projectKey
 * @returns {string}
 */
export function appliedNotesKey(projectKey) {
  return `${projectKey}#applied`;
}

/**
 * Recorded decisions are stored under `<project>#decisions`, not under the
 * project itself. Same reason as {@link appliedNotesKey}: the project
 * partition also holds every failure lesson, every lesson version (each
 * accept, vote or edit is a new row) and every playbook save, and reads
 * take its newest 50 rows. A decision recorded early was pushed out by
 * later lesson traffic (PAY, c2748d4e). Only record-decision writes this
 * partition, so it grows by hand, not by run.
 *
 * A value on the existing `projectKey` attribute, like `#applied`. See
 * `src/memory/decisions.js` for the readers and for how a decision
 * recorded before this change is moved here.
 *
 * @param {string} projectKey
 * @returns {string}
 */
export function decisionsKey(projectKey) {
  return `${projectKey}#decisions`;
}

/**
 * Lesson versions that a newer version replaced are stored under
 * `<project>#history`, not under the project itself.
 *
 * Why: every accept, reject, vote, edit, or repeat of the same failure
 * writes a new lesson version, and the old one used to stay in the
 * project partition with `supersededBy` set. Reads take the newest
 * `MEMORY_LIST_CAP` (50) rows of that partition, so old versions pushed
 * live lessons out. Seen live on PAY, development 5.54.0, 2026-12-08:
 * twelve rejects in a row made three older lessons drop off the Lessons
 * tab. Only the replay read (`lessonsAt`) needs old versions, and it reads
 * this partition too.
 *
 * A value on the existing `projectKey` attribute, like `#applied` and
 * `#decisions`. Moving a row keeps its `memId` and `createdAt`; it is one
 * write, the same as the in-place `supersededBy` update it replaces.
 *
 * @param {string} projectKey
 * @returns {string}
 */
export function historyKey(projectKey) {
  return `${projectKey}#history`;
}

/** Header of the Epic comment that cites the lessons a plan used. */
export const PLAN_CARD_HEADER = '[Conductor plan]';

/**
 * Partition key for the global memory pool. It is not a Jira project key.
 * Recall reads this pool in addition to the current project.
 */
export const GLOBAL_PROJECT_KEY = '__global__';

/**
 * Maximum UTF-8 bytes of memory text injected into one plan.
 * WP15 caps injection at 1.5 KB so a recall cannot blow the Rovo context
 * or the 64 KiB value cap with a single plan.
 *
 * @constant {number}
 */
export const RECALL_BUDGET_BYTES = 1536;

/** Lesson lifecycle stored in the envelope. Expired is derived, not stored. */
export const LESSON_STATUSES = Object.freeze([
  'proposed',
  'accepted',
  'rejected',
]);

/**
 * @param {string} text
 * @returns {number}
 */
export function utf8Size(text) {
  return Buffer.byteLength(String(text ?? ''), 'utf8');
}

/**
 * Shorten `text` so its UTF-8 size is at most `budgetBytes`.
 * The ellipsis is included in the budget.
 *
 * @param {string} text
 * @param {number} budgetBytes
 * @returns {string}
 */
export function truncateUtf8(text, budgetBytes) {
  const value = String(text ?? '');
  if (budgetBytes <= 0) {
    return '';
  }
  if (utf8Size(value) <= budgetBytes) {
    return value;
  }
  const ellipsis = '…';
  const mark = utf8Size(ellipsis);
  const limit = Math.max(0, budgetBytes - mark);
  let bytes = 0;
  let end = 0;
  for (const char of value) {
    const size = utf8Size(char);
    if (bytes + size > limit) {
      break;
    }
    bytes += size;
    end += char.length;
  }
  return `${value.slice(0, end)}${ellipsis}`;
}

/**
 * @param {unknown} text
 * @param {string} prefix
 * @returns {object|null}
 */
export function parseTagged(text, prefix) {
  if (typeof text !== 'string') {
    return null;
  }
  const at = text.indexOf(prefix);
  if (at === -1) {
    return null;
  }
  const json = text.slice(at + prefix.length).trim();
  if (!json.startsWith('{')) {
    return null;
  }
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

/**
 * @param {object|null|undefined} memory
 * @returns {object|null}
 */
export function parseLesson(memory) {
  const body = parseTagged(memory?.text, LESSON_PREFIX);
  if (!body || body.v !== 1 || typeof body.dedupeKey !== 'string') {
    return null;
  }
  if (!LESSON_STATUSES.includes(body.status)) {
    return null;
  }
  return body;
}

/**
 * Prose half of a lesson, the part a human and the keyword scorer read.
 *
 * @param {object|null|undefined} memory
 * @returns {string}
 */
export function lessonSummary(memory) {
  const text = typeof memory?.text === 'string' ? memory.text : '';
  const at = text.indexOf(LESSON_PREFIX);
  return (at === -1 ? text : text.slice(0, at)).trim();
}

/**
 * @param {string} summary
 * @param {object} envelope
 * @returns {string}
 */
export function buildLessonText(summary, envelope) {
  return `${String(summary).trim()}\n${LESSON_PREFIX} ${JSON.stringify(envelope)}`;
}

/**
 * @param {object|null|undefined} memory
 * @returns {boolean}
 */
export function isAppliedNote(memory) {
  return typeof memory?.text === 'string' && memory.text.startsWith(APPLIED_PREFIX);
}

/**
 * A saved DAG. Recall and the lesson injector skip these so the JSON is
 * not pasted into the next plan as if it were a fact about the Epic.
 *
 * @param {object|null|undefined} memory
 * @returns {boolean}
 */
export function isPlaybookNote(memory) {
  return typeof memory?.text === 'string' && memory.text.includes(PLAYBOOK_PREFIX);
}

/**
 * Notes about a plan, and saved playbooks, must not be recalled as if they
 * were new lessons or ordinary facts.
 *
 * @param {object|null|undefined} memory
 * @returns {boolean}
 */
export function isHiddenFromRecall(memory) {
  return isAppliedNote(memory) || isPlaybookNote(memory);
}

/**
 * @param {object} payload
 * @returns {string}
 */
export function buildAppliedText(payload) {
  return `${APPLIED_PREFIX} ${JSON.stringify(payload)}`;
}

/**
 * @param {object|null|undefined} memory
 * @returns {object|null}
 */
export function parseApplied(memory) {
  if (!isAppliedNote(memory)) {
    return null;
  }
  const body = parseTagged(memory.text, APPLIED_PREFIX);
  if (!body) {
    return null;
  }
  return body;
}

/**
 * Confidence used when a memory has no lesson envelope.
 * Decisions are human-confirmed, so they start higher than facts.
 *
 * @param {string|undefined} memType
 * @returns {number}
 */
export function defaultConfidence(memType) {
  if (memType === 'decision') {
    return 0.75;
  }
  if (memType === 'lesson') {
    return 0.6;
  }
  return 0.5;
}

/**
 * Identity used to dedupe lessons inside one pool.
 * The same cause on the same project and worker is one lesson, not a pile
 * of near-copies (mem0 NOOP / ExpeL edit).
 *
 * @param {{tier: string, projectKey?: string, kind?: string, workerType?: string, cause: string}} input
 * @returns {string}
 */
export function dedupeKeyFor(input) {
  return [
    input.tier,
    input.projectKey || '',
    input.kind || 'lesson',
    input.workerType || '',
    normalizeText(input.cause),
  ].join('|');
}

/**
 * When a version was valid. `validTo` 0 means it is still open.
 * A superseded row ends when its successor starts. Nothing is deleted.
 *
 * @param {object} memory
 * @param {Map<string, object>} byId
 * @returns {{validFrom: number, validTo: number}}
 */
export function temporalBounds(memory, byId) {
  const parsed = parseLesson(memory);
  const validFrom = typeof parsed?.validFrom === 'number'
    ? parsed.validFrom
    : (typeof memory?.createdAt === 'number' ? memory.createdAt : 0);
  let validTo = 0;
  if (typeof memory?.validUntil === 'number' && memory.validUntil !== 0) {
    validTo = memory.validUntil;
  } else if (typeof parsed?.validTo === 'number' && parsed.validTo !== 0) {
    validTo = parsed.validTo;
  }
  if (memory?.supersededBy) {
    const successor = byId.get(memory.supersededBy);
    const ended = typeof successor?.createdAt === 'number'
      ? successor.createdAt
      : validFrom;
    validTo = validTo === 0 ? ended : Math.min(validTo, ended);
  }
  return { validFrom, validTo };
}

/**
 * True when this version was the one a replay at `asOf` should see.
 * The successor's `createdAt` belongs to the successor, not to this row.
 *
 * @param {object} memory
 * @param {Map<string, object>} byId
 * @param {number} asOf
 * @returns {boolean}
 */
export function activeAt(memory, byId, asOf) {
  const { validFrom, validTo } = temporalBounds(memory, byId);
  if (asOf < validFrom) {
    return false;
  }
  if (validTo !== 0 && asOf >= validTo) {
    return false;
  }
  return true;
}

/** Outcomes a lesson can come from. @constant {ReadonlyArray<string>} */
export const LESSON_OUTCOMES = Object.freeze(['blocked', 'failed', 'retried', 'succeeded']);

/**
 * The run outcome a lesson came from. An explicit `outcome` wins; otherwise
 * it follows the lesson kind. Manual and legacy lessons keep `blocked`.
 *
 * @param {{outcome?: string, kind?: string, status?: string}} [source]
 * @returns {'blocked'|'failed'|'retried'|'succeeded'}
 */
export function lessonOutcome(source = {}) {
  if (LESSON_OUTCOMES.includes(source.outcome)) {
    return /** @type {any} */ (source.outcome);
  }
  if (source.kind === 'summarize') return 'succeeded';
  if (source.kind === 'watchdog-retry') return 'retried';
  if (source.kind === 'step-failed') return 'failed';
  return 'blocked';
}

/**
 * "last run blocked on X" only when it did block. The wording follows the outcome.
 *
 * @param {string} cause
 * @param {string} [outcome]
 * @returns {string}
 */
export function outcomeClause(cause, outcome = 'blocked') {
  if (outcome === 'succeeded') return `last run succeeded and noted: ${cause}`;
  if (outcome === 'retried') return `last run needed a watchdog retry on ${cause}`;
  if (outcome === 'failed') return `last run failed on ${cause}`;
  return `last run blocked on ${cause}`;
}

/**
 * A failure cause names the step, its status, and the raw error, for
 * example `step "Search refunds" (research) failed: Jira JQL search failed
 * with HTTP 400: {"errorMessages":[…]}`. That string is the lesson's merge
 * key and stays as it is in storage. Text people read (the plan citation,
 * the Epic `[Conductor plan]` comment, the panel's plan and memory lines)
 * names only the step: the full reason is in the lesson itself, on the
 * Lessons tab. Other causes ("missing access to billing-api", a watchdog
 * `stuck step "…" (research)`, a person's own words) are returned as given.
 *
 * Seen live on development 5.46.0, 2026-12-07 (dress rehearsal, run
 * b275baf4): the plan comment quoted Jira's JSON and said "failed" twice.
 *
 * @param {string} cause
 * @returns {string}
 */
export function readableCause(cause) {
  const text = String(cause ?? '').trim();
  const failed = /^(step ".*" \([^()]*\)) (?:failed|blocked): /s.exec(text);
  return failed ? failed[1] : text;
}

/**
 * How one lesson changed the plan, for a person. `cause` may be the raw
 * merge key; only its readable part is quoted (see {@link readableCause}).
 *
 * @param {string} cause
 * @param {'prepend'|'annotate'|'full'|'moved'} mode
 * @param {string} [outcome]
 * @returns {string}
 */
export function lessonHow(cause, mode, outcome = 'blocked') {
  const clause = outcomeClause(readableCause(cause), outcome);
  if (mode === 'moved') {
    // The plan already had a check-deps step (L1 in docs/RECORDING.md
    // does): it is moved, not added, and every other step waits for it.
    return `${clause}, so moved the check-deps step to the front and made the other steps wait for it`;
  }
  if (mode === 'annotate') {
    return `${clause}, so the check-deps step cites this lesson`;
  }
  if (mode === 'full') {
    return `${clause}, so the plan was already at 8 steps and the first step was told to check dependencies before continuing`;
  }
  return `${clause}, so added a check-deps step first`;
}

/**
 * Citation the plan card, the Epic comment, and the step input all share.
 * The lesson id is the memory id of the version that was applied.
 *
 * @param {{lessonId: string, confidence?: number, scope?: string}} lesson
 * @param {string} how
 * @returns {string}
 */
export function lessonCitation(lesson, how) {
  const confidence = Number(lesson.confidence ?? 0).toFixed(2);
  const scope = lesson.scope || 'project';
  return `Lesson ${lesson.lessonId} (confidence ${confidence}, scope ${scope}): ${how}`;
}

/** Scope words a person reads, as on the panel. @constant */
const SCOPE_WORDS = Object.freeze({
  global: 'all projects',
  project: 'this project',
  epic: 'this Epic',
});

/**
 * Count a noun: `1 saved memory`, `2 saved memories`.
 *
 * @param {number} count
 * @param {string} one
 * @param {string} many
 * @returns {string}
 */
function counted(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * One `planCard` line as a sentence for the Epic comment.
 *
 * The `planCard` string keeps its machine form, because other code reads
 * it: the panel splits it into lines and strips the `Lesson <id>` prefix
 * (`citationDisplay`), `recordPlanCitations` stores the same citations, and
 * the plan-split reply returns it. Only the Epic comment is rewritten here:
 *
 * - `Used lessons: <id>, …` becomes one opening sentence (no ids).
 * - `Lesson <id> (confidence 0.80, scope project): <how>` becomes
 *   `Past lesson (this project, confidence 0.80): <How>.`
 * - `Used memories: <id>, …` becomes a count and where to read them.
 * - Any other line is kept as written.
 *
 * Returns an empty string for a line the comment drops.
 *
 * @param {string} line
 * @returns {string}
 */
function planCardSentence(line) {
  const used = /^Used (lessons|memories):\s*(.*)$/.exec(line);
  if (used) {
    const count = used[2].split(',').map((id) => id.trim()).filter(Boolean).length;
    if (count === 0) {
      return '';
    }
    if (used[1] === 'lessons') {
      return count === 1
        ? 'A past lesson changed this plan before it was saved.'
        : `${count} past lessons changed this plan before it was saved.`;
    }
    return `The plan also reused ${counted(count, 'saved memory', 'saved memories')} as ${count === 1 ? 'a step constraint' : 'step constraints'}. The Memory tab of the Ticket Conductor panel on this Epic lists ${count === 1 ? 'it' : 'them'}.`;
  }
  const cited = /^Lesson\s+\S+\s+\(confidence ([^,)]*),\s*scope ([^)]*)\):\s*(.*)$/s.exec(line);
  if (cited) {
    const scopeKey = cited[2].trim();
    const scope = Object.prototype.hasOwnProperty.call(SCOPE_WORDS, scopeKey)
      ? SCOPE_WORDS[scopeKey]
      : scopeKey;
    const how = cited[3].trim();
    const sentence = how ? `${how[0].toUpperCase()}${how.slice(1)}` : how;
    const ended = /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
    return `Past lesson (${scope}, confidence ${cited[1].trim()}): ${ended}`;
  }
  return line;
}

/**
 * The Epic comment that says which past lessons changed a plan, for a
 * person. The heading stays `[Conductor plan]` so the panel, the runbook,
 * and people can find it. Lesson and memory ids are not printed; they stay
 * on the run (`recordPlanCitations`) and in the `planCard` the plan-split
 * reply returns. The effect's request key does not include this text.
 *
 * @param {string} planCard Lines already joined, without the header.
 * @returns {{bodyText: string, bodyAdf: object}}
 */
export function buildPlanCardComment(planCard) {
  const lines = String(planCard)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(planCardSentence)
    .filter((line) => line.length > 0);
  const bodyText = [PLAN_CARD_HEADER, ...lines].join('\n');
  return {
    bodyText,
    bodyAdf: {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'heading',
          attrs: { level: 3 },
          content: [{ type: 'text', text: PLAN_CARD_HEADER }],
        },
        ...lines.map((line) => ({
          type: 'paragraph',
          content: [{ type: 'text', text: line }],
        })),
      ],
    },
  };
}

/**
 * Pull a stable "missing access to X" cause out of a worker or Jira error.
 * Other failures still get a cause string so the next plan can cite them.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function errorMessageOf(error) {
  if (error === undefined || error === null) {
    return '';
  }
  if (typeof error === 'string') {
    return error.trim();
  }
  if (typeof error === 'object' && typeof error.message === 'string') {
    return error.message.trim();
  }
  return '';
}

/**
 * @param {string} message
 * @returns {string|null}
 */
export function accessCause(message) {
  const patterns = [
    /missing access to\s+([^.\n;]+)/i,
    /no access to\s+([^.\n;]+)/i,
    /access denied to\s+([^.\n;]+)/i,
    /not authorized to access\s+([^.\n;]+)/i,
    /permission denied for\s+([^.\n;]+)/i,
  ];
  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match && match[1]) {
      const subject = match[1].trim().replace(/\s+/g, ' ');
      if (/^missing access to/i.test(pattern.source)) {
        return `missing access to ${subject}`;
      }
      if (/^no access to/i.test(pattern.source)) {
        return `missing access to ${subject}`;
      }
      return `missing access to ${subject}`;
    }
  }
  return null;
}

/**
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
export function clipText(value, max) {
  const text = String(value ?? '').trim();
  if (text.length <= max) {
    return text;
  }
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/**
 * Clip at a word boundary, never inside a word. Adds "…" only when text
 * was cut.
 *
 * @param {string} value
 * @param {number} max
 * @returns {string}
 */
export function clipWords(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) {
    return text;
  }
  const head = text.slice(0, Math.max(0, max - 1));
  const space = head.lastIndexOf(' ');
  const cut = space > max / 2 ? head.slice(0, space) : head;
  return `${cut.replace(/[\s,;:(-]+$/, '')}…`;
}

/** @param {string} raw @returns {string} */
function unescapeJsonString(raw) {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
}

/**
 * Jira's own words out of an error body: `errorMessages`, then the values
 * of `errors`. The body may be cut short by the client, so a regex reads
 * what JSON.parse cannot.
 *
 * @param {string} body
 * @returns {string}
 */
function jiraErrorText(body) {
  const text = String(body ?? '').trim();
  if (!text.startsWith('{')) {
    return '';
  }
  /** @type {string[]} */
  let found = [];
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed?.errorMessages)) {
      found = parsed.errorMessages.filter((item) => typeof item === 'string');
    }
    if (found.length === 0 && parsed?.errors && typeof parsed.errors === 'object') {
      found = Object.values(parsed.errors).filter((item) => typeof item === 'string');
    }
  } catch {
    const list = /"errorMessages"\s*:\s*\[\s*"((?:[^"\\]|\\.)*)/.exec(text);
    if (list) {
      found = [unescapeJsonString(list[1])];
    } else {
      const field = /"errors"\s*:\s*\{\s*"[^"]*"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text);
      if (field) found = [unescapeJsonString(field[1])];
    }
  }
  return found.map((item) => item.trim()).filter(Boolean).join(' ');
}

/**
 * One short reason a person can read, from a worker or Jira error message.
 * "Jira JQL search failed with HTTP 400: {json}" becomes "Jira JQL search
 * failed with HTTP 400: <Jira's errorMessages text>". A body that is not
 * JSON is kept as text; a JSON body with no message is dropped. The result
 * is clipped at a sentence end, or else at a word boundary.
 *
 * Display only. The lesson `cause`, which is the dedupe key, is built
 * from the raw message and does not use this.
 *
 * @param {string} message
 * @param {number} [max]
 * @returns {string}
 */
export function readableFailure(message, max = 160) {
  const text = String(message ?? '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return '';
  }
  const http = /^(.*?\bfailed with HTTP \d{3})(?::\s*(.*))?$/.exec(text);
  if (!http) {
    return clipSentence(text, max);
  }
  const body = (http[2] || '').trim();
  const said = body.startsWith('{') || body.startsWith('<')
    ? jiraErrorText(body)
    : body;
  return clipSentence(said ? `${http[1]}: ${said}` : http[1], max);
}

/**
 * Clip at the last full sentence that fits, when that keeps at least half
 * of `max`; otherwise at a word boundary.
 *
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function clipSentence(text, max) {
  if (text.length <= max) {
    return text;
  }
  const head = text.slice(0, max);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (end + 1 > max / 2) {
    return head.slice(0, end + 1);
  }
  return clipWords(text, max);
}
