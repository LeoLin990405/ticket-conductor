/**
 * Routing hint for a research step (novelty #8).
 *
 * The Teamwork Graph API can answer "who owns this component" and "which
 * team worked on these issues", but only after the app requests a
 * `read:graph:<object>:<product>` scope for every object the query touches
 * (`read:graph:issue:jira`, `read:graph:user:atlassian`,
 * `read:graph:component:compass`, and so on). Those scopes are not in the
 * frozen manifest. Adding one forces a reinstall. The same API is
 * read-only, so this app also cannot write the run as a linked graph
 * object. This module does not call the graph API.
 *
 * What we can do with the scopes we already have: the research worker
 * already searches Jira with `read:jira-work`. The search payload includes
 * `assignee`, `reporter`, and `components`. This function counts those
 * people and returns one suggestion. It does not assign the issue, edit a
 * field, or enqueue an effect. A missing person, an empty search, and a
 * permission-shaped empty list (objects with no account id) all return
 * null. Calling it twice on the same list returns the same object and
 * writes nothing.
 *
 * The suggestion is stored later on `step.output`, which is already an
 * `any` attribute. It is omitted when there is no person, so a plan whose
 * related issues have no assignee does not grow the stored row.
 *
 * @module worker/routingHint
 */

/**
 * Extra Jira fields on the search this app already runs.
 * `assignee` and `reporter` are people. `components` is the component
 * name on the issue, not the Compass component owner (that owner lives
 * on the Teamwork Graph).
 *
 * @constant {string}
 */
export const JIRA_ROUTING_FIELDS = 'assignee,reporter,components';

/** Search page size used by the research worker. The hint never counts past it. */
const MAX_ISSUES = 10;

/** Issue keys copied onto the hint. The count still reflects every match. */
const MAX_ISSUE_KEYS = 5;

/** Component names copied onto the hint. */
const MAX_COMPONENTS = 3;

const MAX_ACCOUNT_ID = 128;
const MAX_DISPLAY_NAME = 80;
const MAX_COMPONENT = 60;

/**
 * A display name or account id that looks like a credential is not a person
 * we should print on the panel or in a comment.
 *
 * @param {string} text
 * @returns {boolean}
 */
function looksLikeSecret(text) {
  return /\b(?:sk-[A-Za-z0-9]{8,}|Bearer\s+[A-Za-z0-9._-]{8,}|api[_-]?key\s*[:=]\s*\S+|password\s*[:=]\s*\S+|secret\s*[:=]\s*\S+|token\s*[:=]\s*\S+)/i.test(text);
}

/**
 * @param {unknown} value
 * @returns {{accountId: string, displayName: string}|null}
 */
function personFrom(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = /** @type {Record<string, unknown>} */ (value);
  const accountId = typeof record.accountId === 'string' ? record.accountId.trim() : '';
  // A blank id is what Jira sends for "unassigned", and what a search
  // returns when the app cannot see the person. Both are "no suggestion".
  if (!accountId || accountId.length > MAX_ACCOUNT_ID) return null;
  if (/\s/.test(accountId) || accountId.includes('@') || accountId.includes('/') || accountId.includes('\\')) {
    return null;
  }
  if (looksLikeSecret(accountId)) return null;
  let displayName = typeof record.displayName === 'string'
    ? record.displayName.replace(/\s+/g, ' ').trim()
    : '';
  if (displayName.length > MAX_DISPLAY_NAME) displayName = displayName.slice(0, MAX_DISPLAY_NAME);
  if (looksLikeSecret(displayName)) displayName = '';
  return { accountId, displayName };
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function componentNames(value) {
  const raw = Array.isArray(value) ? value : [];
  /** @type {string[]} */
  const names = [];
  const seen = new Set();
  for (const item of raw) {
    const text = typeof item === 'string'
      ? item
      : item && typeof item === 'object' && typeof /** @type {Record<string, unknown>} */ (item).name === 'string'
        ? /** @type {string} */ (/** @type {Record<string, unknown>} */ (item).name)
        : '';
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_COMPONENT);
    if (!clean || looksLikeSecret(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(clean);
  }
  return names;
}

/**
 * Assignee, reporter, and component names from one Jira issue.
 *
 * Accepts the raw search payload (`fields.assignee`) and the small object
 * the worker client already returns (`assignee`). Empty when the issue
 * has none of those, so a caller can spread the result and leave the old
 * object shape unchanged.
 *
 * @param {unknown} issue
 * @returns {{assignee?: {accountId: string, displayName: string}, reporter?: {accountId: string, displayName: string}, components?: string[]}}
 */
export function routingFieldsFromJiraIssue(issue) {
  if (!issue || typeof issue !== 'object') return {};
  const record = /** @type {Record<string, unknown>} */ (issue);
  const fields = record.fields && typeof record.fields === 'object' && !Array.isArray(record.fields)
    ? /** @type {Record<string, unknown>} */ (record.fields)
    : record;
  /** @type {{assignee?: {accountId: string, displayName: string}, reporter?: {accountId: string, displayName: string}, components?: string[]}} */
  const extra = {};
  const assignee = personFrom(fields.assignee);
  const reporter = personFrom(fields.reporter);
  const components = componentNames(fields.components);
  if (assignee) extra.assignee = assignee;
  if (reporter) extra.reporter = reporter;
  if (components.length > 0) extra.components = components;
  return extra;
}

/**
 * Drop the routing fields before the issue list is stored on `step.output`.
 * The hint object carries the suggestion. The issue list keeps the shape
 * the research comment and the model prompt already used, so a search
 * with no person does not change the stored JSON.
 *
 * Returns the same object when those fields are absent.
 *
 * @param {Record<string, any>} issue
 * @returns {Record<string, any>}
 */
export function issueWithoutRoutingFields(issue) {
  if (!issue || typeof issue !== 'object') return issue;
  if (
    !Object.prototype.hasOwnProperty.call(issue, 'assignee')
    && !Object.prototype.hasOwnProperty.call(issue, 'reporter')
    && !Object.prototype.hasOwnProperty.call(issue, 'components')
  ) {
    return issue;
  }
  const copy = { ...issue };
  delete copy.assignee;
  delete copy.reporter;
  delete copy.components;
  return copy;
}

/**
 * @param {Array<Record<string, any>>} issues
 * @param {'assignee'|'reporter'} role
 * @returns {Array<{accountId: string, displayName: string, count: number, components: string[], issueKeys: string[]}>}
 */
function tally(issues, role) {
  /** @type {Map<string, {accountId: string, displayName: string, count: number, components: Set<string>, issueKeys: string[]}>} */
  const rows = new Map();
  for (const issue of issues) {
    if (!issue || typeof issue !== 'object') continue;
    const person = personFrom(issue[role]);
    if (!person) continue;
    let row = rows.get(person.accountId);
    if (!row) {
      row = {
        accountId: person.accountId,
        displayName: person.displayName,
        count: 0,
        components: new Set(),
        issueKeys: [],
      };
      rows.set(person.accountId, row);
    }
    if (!row.displayName && person.displayName) row.displayName = person.displayName;
    row.count += 1;
    const key = typeof issue.key === 'string' ? issue.key.trim() : '';
    if (key && !row.issueKeys.includes(key)) row.issueKeys.push(key);
    for (const name of componentNames(issue.components)) row.components.add(name);
  }
  return [...rows.values()].map((row) => ({
    accountId: row.accountId,
    displayName: row.displayName,
    count: row.count,
    components: [...row.components].sort((left, right) => left.localeCompare(right)),
    issueKeys: row.issueKeys.slice().sort((left, right) => left.localeCompare(right)),
  }));
}

/**
 * Highest count, then the account id, so two equal people do not trade
 * places between calls.
 *
 * @param {ReturnType<typeof tally>} rows
 * @returns {ReturnType<typeof tally>[number]|null}
 */
function pickWinner(rows) {
  if (rows.length === 0) return null;
  const ordered = rows.slice().sort((left, right) => (
    right.count - left.count || left.accountId.localeCompare(right.accountId)
  ));
  return ordered[0];
}

/**
 * One likely owner or prior contributor, or null when the search did not
 * name a person.
 *
 * Assignees win over reporters. A component name with nobody assigned is
 * not a team, and it is not a Compass owner. The function reads the issue
 * objects it is given. It does not call Jira.
 *
 * @param {unknown} issues
 * @returns {{
 *   source: 'jira-work',
 *   accountId: string,
 *   displayName: string,
 *   role: 'assignee'|'reporter',
 *   count: number,
 *   components: string[],
 *   issueKeys: string[],
 * }|null}
 */
export function routingHintFromIssues(issues) {
  const list = Array.isArray(issues) ? issues.slice(0, MAX_ISSUES) : [];
  const assigned = pickWinner(tally(list, 'assignee'));
  const winner = assigned || pickWinner(tally(list, 'reporter'));
  if (!winner) return null;
  return {
    source: 'jira-work',
    accountId: winner.accountId,
    displayName: winner.displayName,
    role: assigned ? 'assignee' : 'reporter',
    count: winner.count,
    components: winner.components.slice(0, MAX_COMPONENTS),
    issueKeys: winner.issueKeys.slice(0, MAX_ISSUE_KEYS),
  };
}

/**
 * The hint as `get-run-status` and the panel may show it.
 * Anything that is not the shape this module writes is dropped, so a
 * step output cannot smuggle a second object through the status payload.
 *
 * @param {unknown} value
 * @returns {ReturnType<typeof routingHintFromIssues>}
 */
export function publicRoutingHint(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = /** @type {Record<string, unknown>} */ (value);
  if (record.source !== 'jira-work') return null;
  if (record.role !== 'assignee' && record.role !== 'reporter') return null;
  const accountId = typeof record.accountId === 'string' ? record.accountId.trim() : '';
  if (!accountId || accountId.length > MAX_ACCOUNT_ID || /\s/.test(accountId) || accountId.includes('@')) {
    return null;
  }
  if (!Number.isInteger(record.count) || record.count < 1 || record.count > MAX_ISSUES) return null;
  let displayName = typeof record.displayName === 'string'
    ? record.displayName.replace(/\s+/g, ' ').trim()
    : '';
  if (displayName.length > MAX_DISPLAY_NAME) displayName = displayName.slice(0, MAX_DISPLAY_NAME);
  if (looksLikeSecret(displayName)) displayName = '';
  const components = Array.isArray(record.components)
    ? record.components
      .filter((item) => typeof item === 'string' && item.trim() && !looksLikeSecret(item))
      .map((item) => item.replace(/\s+/g, ' ').trim().slice(0, MAX_COMPONENT))
      .slice(0, MAX_COMPONENTS)
    : [];
  const issueKeys = Array.isArray(record.issueKeys)
    ? record.issueKeys
      .filter((item) => typeof item === 'string' && /^[A-Z][A-Z0-9]+-\d+$/.test(item))
      .slice(0, MAX_ISSUE_KEYS)
    : [];
  return {
    source: 'jira-work',
    accountId,
    displayName,
    role: record.role,
    count: record.count,
    components,
    issueKeys,
  };
}

/**
 * One sentence for the research comment and the panel. Empty when the
 * value is not a hint, so the comment text stays as it was.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function routingHintSentence(value) {
  const hint = publicRoutingHint(value);
  if (!hint) return '';
  const who = hint.displayName || hint.accountId;
  const noun = hint.count === 1 ? 'related issue' : 'related issues';
  const lead = hint.role === 'reporter' ? 'Likely prior contributor' : 'Likely owner';
  const component = hint.components.length > 0
    ? `, component ${hint.components.join(', ')}`
    : '';
  return `${lead}: ${who} (${hint.role} on ${hint.count} ${noun}${component}).`;
}
