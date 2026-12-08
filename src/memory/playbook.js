/**
 * Learned playbooks (novelty #9).
 *
 * A playbook is the DAG of a run that reached `done`: step titles, worker
 * types, skills, `dependsOn` edges, and the planner input needed to build
 * those steps again. It is not the supervisor skill `conductor-playbook`,
 * and it is not a new Rovo action.
 *
 * Where it is stored
 * ------------------
 * The freeze keeps five entities and three memory categories (`decision`,
 * `lesson`, `fact`). A playbook is one `memory` row with `memType: 'fact'`.
 * The DAG is JSON after `[Conductor playbook]`, the same pattern a lesson
 * uses for its envelope. Nothing is written to Confluence: the only
 * Confluence scope is search, and page bodies are not expanded.
 *
 * A new entity, a fourth `memType`, or a Confluence page would each need a
 * manifest change this freeze forbids. A fact row does not.
 *
 * The name
 * --------
 * The name is an explicit slug, not a guess from overlapping words.
 * `plan-split` reads `playbook` when the caller passes it (tests, and any
 * client that forwards the field). The manifest does not grow an input for
 * it. The product path puts the same slug on its own line in the goal,
 * which is already a required input:
 *
 *     [Conductor playbook name] billing-close
 *
 * That line is copied onto `run.goal` and nowhere else. The done hook reads
 * it off the run it already holds, so a run that was not named does not
 * list or write memory. Blocked, failed, and awaiting-review runs are not
 * saved. A second plan that never finishes does not write a second row.
 *
 * A later successful run with the same name supersedes the old row, the
 * way a changed lesson does. The old row stays so a reader can see it was
 * replaced. Saving the same run twice (the lead and a later finish) does
 * not write a second row.
 *
 * Reuse
 * -----
 * `plan-split` is still the only planner entry. After the caller's steps
 * have parsed, it looks at the project memories that lesson injection was
 * going to load anyway. An explicit name wins. Otherwise one live playbook
 * whose stored goal is exactly this goal is a clear match. Two names for
 * the same goal are not clear, and the caller's steps are kept.
 *
 * A miss, an expired row (`validUntil` in the past), or a template that
 * does not parse or does not survive the existing plan checks falls back
 * to those caller steps. The fallback still runs lesson injection, the
 * blast-radius gate, and the budget merge. Reuse does not enqueue a Jira
 * write; plan-split never did, except the lesson citation comment, and a
 * playbook is hidden from that injector.
 *
 * What is left out of the template: child issue keys, step outputs, effect
 * results, briefs (they are rebuilt), the automatic summarize step, and
 * fields whose names are secrets (`apiKey`, `token`, `password`, and the
 * same kind of name).
 *
 * @module memory/playbook
 */

import { PLAYBOOK_PREFIX, parseTagged } from './lessonText.js';
import { moveRecordedDecisions } from './decisions.js';

/** Line in `run.goal` that names the playbook. Not a memory prefix. */
export const PLAYBOOK_NAME_MARK = '[Conductor playbook name]';

/** @constant {number} */
const MAX_NAME_LENGTH = 64;

/**
 * Field names that must not be copied into a template. Compared after
 * lowercasing and removing characters that are not letters or digits, so
 * `apiKey`, `api_key`, and `API-KEY` all match.
 *
 * @constant {ReadonlySet<string>}
 */
const DROPPED_INPUT_KEYS = new Set([
  'accesstoken',
  'apikey',
  'authorization',
  'brief',
  'childissuekey',
  'credential',
  'dependencycontext',
  'error',
  'output',
  'password',
  'result',
  'secret',
  'stepid',
  'token',
]);

/**
 * @param {unknown} value
 * @returns {string}
 */
export function slugPlaybookName(value) {
  if (typeof value !== 'string') return '';
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_NAME_LENGTH);
}

/**
 * Split a goal into the human sentence and the optional name line.
 * A goal with no marker comes back unchanged, which is every plan that
 * does not ask for a playbook.
 *
 * @param {unknown} goal
 * @returns {{goal: string, name: string}}
 */
export function stripPlaybookName(goal) {
  const text = typeof goal === 'string' ? goal : '';
  const at = text.indexOf(PLAYBOOK_NAME_MARK);
  if (at === -1) {
    return { goal: text.trim(), name: '' };
  }
  const clean = text.slice(0, at).trim();
  const rest = text.slice(at + PLAYBOOK_NAME_MARK.length).trim();
  const token = rest.split(/\s+/)[0] || '';
  return { goal: clean, name: slugPlaybookName(token) };
}

/**
 * @param {unknown} goal
 * @returns {string}
 */
export function playbookNameFromGoal(goal) {
  return stripPlaybookName(goal).name;
}

/**
 * The name the caller asked for. `playbook` on the payload wins. Otherwise
 * the marker line in the goal. An empty result means "do not save and do
 * not look up by name".
 *
 * @param {unknown} payload
 * @param {unknown} goal
 * @returns {string}
 */
export function requestedPlaybookName(payload, goal) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const fromField = slugPlaybookName(
    /** @type {{playbook?: unknown}} */ (source).playbook,
  );
  if (fromField) return fromField;
  return playbookNameFromGoal(goal);
}

/**
 * Store the name on the goal the run already persists. The clean sentence
 * stays first so a later exact-goal match still sees it.
 *
 * @param {unknown} goal
 * @param {unknown} name
 * @returns {string}
 */
export function goalWithPlaybookName(goal, name) {
  const clean = stripPlaybookName(goal).goal;
  const slug = slugPlaybookName(name);
  if (!slug) return clean;
  return `${clean}\n${PLAYBOOK_NAME_MARK} ${slug}`;
}

/**
 * @param {string} name
 * @param {object} envelope
 * @returns {string}
 */
export function buildPlaybookText(name, envelope) {
  return `Playbook ${name}\n${PLAYBOOK_PREFIX} ${JSON.stringify(envelope)}`;
}

/**
 * @param {object|null|undefined} memory
 * @returns {object|null}
 */
export function parsePlaybook(memory) {
  const body = parseTagged(memory?.text, PLAYBOOK_PREFIX);
  if (!body || body.v !== 1 || typeof body.name !== 'string' || !Array.isArray(body.steps)) {
    return null;
  }
  const name = slugPlaybookName(body.name);
  if (!name) return null;
  return { ...body, name };
}

/**
 * @param {string} key
 * @returns {boolean}
 */
function droppedInputKey(key) {
  const normal = String(key).toLowerCase().replace(/[^a-z0-9]/g, '');
  return DROPPED_INPUT_KEYS.has(normal);
}

/**
 * @param {unknown} value
 * @param {string[]} childKeys
 * @param {number} depth
 * @returns {unknown}
 */
function sanitizeInput(value, childKeys, depth) {
  if (typeof value === 'string') {
    let text = value;
    for (const key of childKeys) {
      if (key && text.includes(key)) text = text.split(key).join('');
    }
    return text;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (value === null || value === undefined) return value;
  if (depth > 4) return undefined;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeInput(item, childKeys, depth + 1));
  }
  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const copy = {};
    for (const [key, item] of Object.entries(value)) {
      if (droppedInputKey(key)) continue;
      const next = sanitizeInput(item, childKeys, depth + 1);
      if (next !== undefined) copy[key] = next;
    }
    return copy;
  }
  return undefined;
}

/**
 * @param {unknown} steps
 * @returns {string[]}
 */
function childIssueKeys(steps) {
  if (!Array.isArray(steps)) return [];
  /** @type {string[]} */
  const keys = [];
  for (const step of steps) {
    const key = step && typeof step === 'object'
      ? /** @type {{childIssueKey?: unknown}} */ (step).childIssueKey
      : '';
    if (typeof key === 'string' && key.trim()) keys.push(key.trim());
  }
  return keys;
}

/**
 * @param {object} step
 * @returns {number|undefined}
 */
function durationOf(step) {
  if (Number.isInteger(step.durationMs) && step.durationMs > 0) return step.durationMs;
  const input = step.input;
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const nested = /** @type {{durationMs?: unknown}} */ (input).durationMs;
    if (Number.isInteger(nested) && nested > 0) return nested;
  }
  return undefined;
}

/**
 * The planner-shaped steps of a finished run. Summarize is the closer the
 * state machine appends; putting it in the template would make the next
 * plan carry one and then append another.
 *
 * Indexes in `dependsOn` are rewritten to this list, so a gap left by
 * dropping summarize does not point at a missing step.
 *
 * @param {unknown} steps
 * @returns {object[]}
 */
export function templateFromSteps(steps) {
  const list = Array.isArray(steps) ? steps : [];
  const work = list.filter((step) => step && step.workerType !== 'summarize');
  /** @type {Map<number, number>} */
  const oldToNew = new Map();
  work.forEach((step, index) => {
    const idx = Number.isInteger(step.idx) ? step.idx : index;
    oldToNew.set(idx, index);
  });
  const childKeys = childIssueKeys(work);
  /** @type {object[]} */
  const template = [];
  for (let index = 0; index < work.length; index += 1) {
    const step = work[index];
    const title = typeof step.title === 'string' ? step.title.trim() : '';
    const workerType = typeof step.workerType === 'string' ? step.workerType.trim() : '';
    if (!title || !workerType) continue;
    const deps = Array.isArray(step.dependsOn) ? step.dependsOn : [];
    const dependsOn = deps
      .filter((entry) => Number.isInteger(entry) && oldToNew.has(entry))
      .map((entry) => oldToNew.get(entry));
    /** @type {Record<string, unknown>} */
    const draft = { title, workerType, dependsOn };
    if (typeof step.skill === 'string' && step.skill.trim()) {
      draft.skill = step.skill.trim();
    }
    if (Number.isInteger(step.wave) && step.wave > 1) draft.wave = step.wave;
    const durationMs = durationOf(step);
    if (durationMs) draft.durationMs = durationMs;
    if (step.input !== undefined && step.input !== '') {
      draft.input = sanitizeInput(step.input, childKeys, 0);
    }
    template.push(draft);
  }
  return template;
}

/**
 * Copy skill and wave back onto steps `parsePlanSteps` has already checked.
 * Those two fields are plan shape. The parser keeps title, worker, input,
 * and edges, and drops the rest.
 *
 * @param {object[]} parsed
 * @param {object[]} templateSteps
 * @returns {object[]}
 */
export function applyPlaybookShape(parsed, templateSteps) {
  return parsed.map((step, index) => {
    const source = templateSteps[index];
    if (!source || typeof source !== 'object') return step;
    const next = { ...step };
    if (typeof source.skill === 'string' && source.skill.trim()) {
      next.skill = source.skill.trim();
    }
    if (Number.isInteger(source.wave) && source.wave > 1) next.wave = source.wave;
    return next;
  });
}

/**
 * @param {object} memory
 * @param {number} now
 * @returns {boolean}
 */
function isExpired(memory, now) {
  return typeof memory?.validUntil === 'number'
    && memory.validUntil !== 0
    && memory.validUntil <= now;
}

/**
 * @param {object[]} rows
 * @returns {object|null}
 */
function newest(rows) {
  /** @type {object|null} */
  let head = null;
  for (const row of rows) {
    if (
      !head
      || (row.memory.createdAt ?? 0) > (head.memory.createdAt ?? 0)
      || (
        (row.memory.createdAt ?? 0) === (head.memory.createdAt ?? 0)
        && String(row.memory.memId) > String(head.memory.memId)
      )
    ) {
      head = row;
    }
  }
  return head;
}

/**
 * @param {object} envelope
 * @returns {boolean}
 */
function envelopeHasSteps(envelope) {
  if (!Array.isArray(envelope?.steps)) return false;
  if (envelope.steps.length < 1 || envelope.steps.length > 8) return false;
  return envelope.steps.every((step) => (
    step
    && typeof step === 'object'
    && typeof step.title === 'string'
    && step.title.trim().length > 0
    && typeof step.workerType === 'string'
    && step.workerType.trim().length > 0
  ));
}

/**
 * A row that claims to be a playbook but whose JSON does not parse.
 * Used when the caller named one and the only copy is garbage, so the
 * plan falls back instead of pretending the name was never saved.
 *
 * @param {object[]} memories
 * @param {string} name
 * @returns {boolean}
 */
function hasCorruptNamedRow(memories, name) {
  const label = `Playbook ${name}`;
  for (const memory of memories) {
    if (!memory || memory.supersededBy) continue;
    if (typeof memory.text !== 'string' || !memory.text.includes(PLAYBOOK_PREFIX)) continue;
    if (parsePlaybook(memory)) continue;
    if (memory.text.includes(label)) return true;
  }
  return false;
}

/**
 * Pick the playbook `plan-split` should seed from, or a reason to keep
 * the caller's steps.
 *
 * @param {object[]} memories Project memories already loaded. Superseded
 *   rows are ignored. This function does not read KVS.
 * @param {{name?: string, goal?: string, now?: number}} query
 * @returns {{
 *   hit: boolean,
 *   reason: 'reused'|'none'|'miss'|'expired'|'invalid',
 *   name: string|null,
 *   envelope: object|null,
 *   memory: object|null,
 * }}
 */
export function selectPlaybook(memories, query = {}) {
  const now = typeof query.now === 'number' ? query.now : Date.now();
  const list = Array.isArray(memories) ? memories : [];
  /** @type {Array<{memory: object, envelope: object}>} */
  const rows = [];
  for (const memory of list) {
    if (!memory || memory.supersededBy) continue;
    const envelope = parsePlaybook(memory);
    if (!envelope) continue;
    rows.push({ memory, envelope });
  }
  const requested = slugPlaybookName(query.name);
  if (requested) {
    const named = rows.filter((row) => row.envelope.name === requested);
    if (named.length === 0) {
      return {
        hit: false,
        reason: hasCorruptNamedRow(list, requested) ? 'invalid' : 'miss',
        name: requested,
        envelope: null,
        memory: null,
      };
    }
    const head = newest(named);
    if (!head) {
      return { hit: false, reason: 'miss', name: requested, envelope: null, memory: null };
    }
    if (isExpired(head.memory, now)) {
      return { hit: false, reason: 'expired', name: requested, envelope: null, memory: null };
    }
    if (!envelopeHasSteps(head.envelope)) {
      return { hit: false, reason: 'invalid', name: requested, envelope: null, memory: null };
    }
    return {
      hit: true,
      reason: 'reused',
      name: requested,
      envelope: head.envelope,
      memory: head.memory,
    };
  }

  const clean = stripPlaybookName(query.goal).goal;
  if (!clean) {
    return { hit: false, reason: 'none', name: null, envelope: null, memory: null };
  }
  const matched = rows.filter((row) => row.envelope.goal === clean);
  const live = matched.filter((row) => !isExpired(row.memory, now));
  const names = new Set(live.map((row) => row.envelope.name));
  // Two saved names for one goal is not a clear match. Inventing a winner
  // would dispatch the wrong DAG. The caller steps stay.
  if (names.size > 1) {
    return { hit: false, reason: 'miss', name: null, envelope: null, memory: null };
  }
  if (names.size === 1) {
    const head = newest(live);
    if (!head || !envelopeHasSteps(head.envelope)) {
      return {
        hit: false,
        reason: 'invalid',
        name: head?.envelope?.name || null,
        envelope: null,
        memory: null,
      };
    }
    return {
      hit: true,
      reason: 'reused',
      name: head.envelope.name,
      envelope: head.envelope,
      memory: head.memory,
    };
  }
  if (matched.length > 0) {
    const head = newest(matched);
    return {
      hit: false,
      reason: 'expired',
      name: head?.envelope?.name || null,
      envelope: null,
      memory: null,
    };
  }
  return { hit: false, reason: 'none', name: null, envelope: null, memory: null };
}

/**
 * @param {number} now
 * @param {object[]} memories
 * @returns {number}
 */
function stampAfter(now, memories) {
  let stamp = now;
  for (const memory of memories) {
    if (typeof memory?.createdAt === 'number' && memory.createdAt >= stamp) {
      stamp = memory.createdAt + 1;
    }
  }
  return stamp;
}

/**
 * @param {object[]} memories
 * @param {string} name
 * @returns {object|null}
 */
function liveHead(memories, name) {
  /** @type {object|null} */
  let head = null;
  for (const memory of memories) {
    if (!memory || memory.supersededBy) continue;
    const envelope = parsePlaybook(memory);
    if (!envelope || envelope.name !== name) continue;
    if (
      !head
      || (memory.createdAt ?? 0) > (head.createdAt ?? 0)
      || (
        (memory.createdAt ?? 0) === (head.createdAt ?? 0)
        && String(memory.memId) > String(head.memId)
      )
    ) {
      head = memory;
    }
  }
  return head;
}

/**
 * Persist the DAG when a named run is `done`. Any other status returns
 * before a KVS read. A missing name returns before a KVS read, which is
 * why the scenarios that do not opt in keep their budgets.
 *
 * Failures are logged and swallowed. A playbook write must not turn a
 * finished run into a blocked one.
 *
 * @param {{
 *   store?: {listMemoriesByProject: Function, addMemory: Function, supersedeMemory: Function},
 *   run?: {status?: string, goal?: string, projectKey?: string, epicKey?: string, runId?: string},
 *   steps?: object[],
 *   now?: number,
 *   logger?: {error?: Function},
 * }} input
 * @returns {Promise<{saved: boolean, reason: string, memId?: string, name?: string}>}
 */
export async function savePlaybookFromRun(input) {
  const source = input && typeof input === 'object' ? input : {};
  const run = source.run;
  const logger = source.logger;
  try {
    if (!run || run.status !== 'done') {
      return { saved: false, reason: 'not-done' };
    }
    const name = playbookNameFromGoal(run.goal);
    if (!name) return { saved: false, reason: 'unnamed' };
    const store = source.store;
    if (!store || typeof store.listMemoriesByProject !== 'function' || typeof store.addMemory !== 'function') {
      return { saved: false, reason: 'no-store' };
    }
    const template = templateFromSteps(source.steps);
    if (template.length < 1 || template.length > 8) {
      return { saved: false, reason: 'empty' };
    }
    // fresh: a dedupe check must see the row this process just wrote.
    // Unnamed runs never reach this query.
    const memories = await store.listMemoriesByProject(run.projectKey, { fresh: true });
    const previous = liveHead(Array.isArray(memories) ? memories : [], name);
    if (previous && previous.runId === run.runId) {
      return { saved: false, reason: 'already-saved', memId: previous.memId, name };
    }
    // The playbook row takes a slot in the project window. Move an old
    // recorded decision out of it first (memory/decisions.js).
    await moveRecordedDecisions(store, run.projectKey, Array.isArray(memories) ? memories : []);
    const now = typeof source.now === 'number' ? source.now : Date.now();
    const envelope = {
      v: 1,
      name,
      goal: stripPlaybookName(run.goal).goal,
      goalSlug: slugPlaybookName(stripPlaybookName(run.goal).goal),
      runId: run.runId,
      steps: template,
    };
    const memory = await store.addMemory({
      projectKey: run.projectKey,
      scope: 'project',
      memType: 'fact',
      text: buildPlaybookText(name, envelope),
      sourceIssue: run.epicKey,
      runId: run.runId,
      validUntil: 0,
      createdAt: stampAfter(now, Array.isArray(memories) ? memories : []),
    });
    if (previous && typeof store.supersedeMemory === 'function') {
      await store.supersedeMemory(previous.memId, memory.memId);
      return { saved: true, reason: 'superseded', memId: memory.memId, name };
    }
    return { saved: true, reason: 'created', memId: memory.memId, name };
  } catch (error) {
    logger?.error?.('Could not save the playbook for a finished run', error);
    return { saved: false, reason: 'error' };
  }
}
