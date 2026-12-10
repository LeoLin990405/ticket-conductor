/**
 * Read-only Jira and Confluence retrieval for the research worker (WP11).
 *
 * Queries come from the plan (step input, or a keyword query built from the
 * goal and title). Issue bodies and page excerpts are never turned into JQL
 * or CQL. They are data for the model, fetched only after the query is fixed.
 *
 * In unit tests the worker's `ctx.jira.searchIssues` stub is used, and
 * Confluence is skipped unless the test passes `ctx.confluence.search`.
 * Inside a Forge function the same module also calls Jira and Confluence
 * with `asApp()`. A step consumer has no end user, so `asUser()` has no
 * account to act as. The calls are reads. Writes stay on the effects queue.
 *
 * Paths are passed to Forge `route` as a real template
 * (`route`/rest/api/3/search/jql?jql=${jql}``), not as one prebuilt string.
 * A prebuilt string is rejected at runtime as path manipulation.
 *
 * @module worker/sources
 */

import { stripPlaybookName } from '../memory/playbook.js';
import { clip, httpsUrl } from './guard.js';
import { runningInForge } from './llm.js';
import { routingFieldsFromJiraIssue } from './routingHint.js';
import { keepProjectIssues } from './projectScope.js';

/**
 * @param {unknown} value
 * @returns {Record<string, any>}
 */
function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, any>} */ (value)
    : {};
}

/**
 * Escape a value for a JQL or CQL double-quoted string.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeQuoted(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * True when a plan string is already a query, not a sentence.
 *
 * A sentence such as "Search TD for onboarding docs" must not be sent as
 * JQL. Jira answers that with HTTP 400 and the research step gets stuck.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeJql(text) {
  return /^\s*(project|key|issuekey|parent|text|summary|labels|status|assignee|issuetype|type)\s*(=|!=|~|!~|\bin\b|\bnot in\b|\bis\b)/i.test(text);
}

/**
 * Words that say nothing about the subject of a search. A plan title such
 * as "Find issues related to payment capture" should search for "payment"
 * and "capture", not for "find" or "issues". The second half are words that
 * appear in almost every ticket ("users", "support", "system") or only in
 * a customer's narration ("really", "frustrated"). On a live site, one of
 * them in an OR search matched most of the project.
 *
 * @constant {ReadonlySet<string>}
 */
const SEARCH_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'onto', 'over',
  'are', 'was', 'were', 'will', 'must', 'should', 'can', 'cannot', 'not',
  'all', 'any', 'each', 'per', 'one', 'two', 'its', 'our', 'your', 'their',
  'when', 'then', 'than', 'also', 'only', 'same', 'other', 'there', 'here',
  'find', 'search', 'research', 'review', 'check', 'draft', 'create', 'define', 'write',
  'list', 'identify', 'confirm', 'existing', 'related', 'issue', 'issues',
  'epic', 'project', 'step', 'work', 'item', 'items', 'ticket', 'tickets',
  'spec', 'plan', 'run', 'goal',
  'user', 'users', 'customer', 'customers', 'team', 'teams', 'able', 'allow',
  'allows', 'enable', 'enables', 'support', 'supports', 'need', 'needs',
  'want', 'wants', 'make', 'makes', 'add', 'adds', 'new', 'improve',
  'improved', 'feature', 'features', 'system', 'systems', 'data', 'time',
  'times', 'every', 'really', 'like', 'using', 'use', 'used', 'would',
  'could', 'them', 'they', 'have', 'has', 'been', 'being', 'more', 'most',
  'some', 'such', 'these', 'those', 'what', 'which', 'while', 'about',
  'very', 'just', 'please', 'thanks', 'thank', 'hello', 'frustrated',
  'currently', 'ensure', 'within', 'under', 'second', 'seconds', 'minute',
  'minutes', 'based', 'option', 'options', 'help',
  'acceptance', 'criteria', 'requirement', 'requirements', 'implement',
  'ship', 'build', 'deliver', 'update', 'change', 'provide', 'fix',
  'regarding', 'summarize', 'summarise', 'investigate', 'current', 'split',
  'smaller', 'task', 'tasks',
]);

/** How many subject words one search uses. */
const SEARCH_WORD_COUNT = 3;

/**
 * Subject words from the step title and the goal, best first.
 *
 * Punctuation is removed first, so a URL in the goal becomes words. It is
 * not fetched. Stop words and very short words are dropped. The playbook
 * name line is not part of the goal a person wrote, so it is ignored.
 *
 * Names come last (see below). Then words in the step title come first.
 * Goal words are ranked by how often the goal uses them ("report",
 * "reports" and "reporting" count as one), then by length, then by first
 * use. A long description repeats its subject; a passing word is used
 * once.
 *
 * @param {import('../store/types.js').Run} run
 * @param {{title?: string}} step
 * @param {number} [max]
 * @returns {string[]}
 */
function searchWords(run, step, max = SEARCH_WORD_COUNT) {
  const goal = stripPlaybookName(run?.goal ?? '').goal;
  /** @param {string} word */
  const stem = (word) => word.replace(/(ing|es|s)$/, '');
  /** @type {Map<string, {word: string, title: boolean, count: number, first: number, proper: boolean}>} */
  const byStem = new Map();
  let position = 0;
  for (const [text, inTitle] of /** @type {Array<[string, boolean]>} */ ([[String(step?.title ?? ''), true], [goal, false]])) {
    for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
      const raws = sentence.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
      raws.forEach((raw, index) => {
        const word = raw.toLowerCase().replace(/^-+|-+$/g, '');
        if (word.length <= 3 || SEARCH_STOP_WORDS.has(word) || /^\d+$/.test(word)) return;
        // A name: "ReloMee", "SLA", or "Stripe" in the middle of a
        // sentence. A product or company name is in most of a project's
        // issues, so it is a poor subject word. One lower-case use clears it.
        const proper = /\p{Lu}/u.test(raw.slice(1)) || (index > 0 && /^\p{Lu}/u.test(raw));
        const key = stem(word);
        const entry = byStem.get(key);
        if (entry) {
          entry.count += 1;
          entry.title = entry.title || inTitle;
          entry.proper = entry.proper && proper;
        } else {
          byStem.set(key, { word, title: inTitle, count: 1, first: position, proper });
        }
        position += 1;
      });
    }
  }
  const ranked = [...byStem.values()].sort((a, b) => (
    Number(a.proper) - Number(b.proper)
    || Number(b.title) - Number(a.title)
    || b.count - a.count
    || b.word.length - a.word.length
    || a.first - b.first
  ));
  const words = ranked.slice(0, max).map((entry) => entry.word);
  return words.length > 0 ? words : [String(step?.title ?? 'work')];
}

/**
 * The subject words the default research search uses, for a reader that
 * wants to say why an issue matched. Same ranking as the JQL builder.
 *
 * @param {import('../store/types.js').Run} run
 * @param {{title?: string}} step
 * @returns {string[]}
 */
export function researchSubjectWords(run, step) {
  return searchWords(run, step);
}

/**
 * Text clauses that need two subject words each: `"a b" OR "a c" OR "b c"`.
 *
 * Jira and Confluence text search match every term of a quoted string, in
 * any order. One word alone ("dashboard" in a mobile project) matched most
 * of the project on a live site. All words at once matched almost nothing.
 * Two of three is the middle. With one word there is one clause.
 *
 * @param {string[]} words
 * @returns {string}
 */
function mentionClauses(words) {
  if (words.length < 2) {
    return words.map((word) => `text ~ "${escapeQuoted(word)}"`).join(' OR ');
  }
  /** @type {string[]} */
  const clauses = [];
  for (let left = 0; left < words.length; left += 1) {
    for (let right = left + 1; right < words.length; right += 1) {
      clauses.push(`text ~ "${escapeQuoted(`${words[left]} ${words[right]}`)}"`);
    }
  }
  return clauses.join(' OR ');
}

/**
 * Build a JQL query when the plan did not provide one.
 *
 * The search looks in two places inside the run's project:
 *
 * 1. Work already filed under the Epic (`parent = EPIC`).
 * 2. Issues that mention two of the subject words (see
 *    {@link mentionClauses}).
 *
 * Sub-tasks are left out, so a run does not find the child issues it just
 * created for its own steps. In a team-managed project those children are
 * Tasks, not sub-tasks. They are created as the app and this search runs as
 * the app, so `currentUser()` is the app and the reporter clause leaves them
 * out too. The Epic itself is left out.
 *
 * @param {import('../store/types.js').Run} run
 * @param {{title?: string}} step
 * @returns {string}
 */
export function defaultResearchJql(run, step) {
  const epic = escapeQuoted(run.epicKey);
  const mentions = mentionClauses(searchWords(run, step));
  return (
    `project = "${escapeQuoted(run.projectKey)}" ` +
    `AND key != "${epic}" ` +
    'AND issuetype not in subTaskIssueTypes() ' +
    'AND (reporter is EMPTY OR reporter != currentUser()) ' +
    `AND (parent = "${epic}" OR ${mentions}) ` +
    'ORDER BY updated DESC'
  );
}

/**
 * Build a CQL page search from the same words as {@link defaultResearchJql}.
 *
 * The plan's JQL string is not reused. JQL is not valid CQL, and a plan
 * string that embeds a URL must not be sent to Confluence unchanged.
 *
 * @param {import('../store/types.js').Run} run
 * @param {{title?: string}} step
 * @returns {string}
 */
export function defaultResearchCql(run, step) {
  const mentions = mentionClauses(searchWords(run, step));
  return `type = page AND (${mentions}) ORDER BY lastmodified DESC`;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
export function clampLimit(value) {
  if (!Number.isInteger(value)) {
    return 10;
  }
  return Math.min(10, Math.max(1, value));
}

/**
 * One line `applyMemoriesToPlan` (src/memory/lessons.js) appends to a step
 * input that is plain text: "Memory <memId> (confidence 0.75, scope
 * project): <text>" for a recalled fact or decision, "Lesson <lessonId>
 * (confidence 0.80, scope project): <how>" for a lesson. Object inputs get
 * `memoryNotes` / `citations` fields instead and are not touched here.
 *
 * @constant {RegExp}
 */
const RECALL_LINE = /^\s*(Memory|Lesson)\s+\S+\s+\(confidence [^,)]*,\s*scope [^)]*\):\s*(.*)$/;

/**
 * Split the recall lines out of a step's own text.
 *
 * The plan stores a recalled decision as one more line of the step input.
 * Read as the step's own words, it became the draft spec's first
 * acceptance criterion: "Memory c2748d4e-… (confidence 0.75, scope
 * project): A refund is idempotent …" on PAY-113, in its wave report and
 * in the memory comment (dress rehearsal, development 5.46.0). A
 * recalled decision may guide a step. It is not a rule this step adds,
 * and its id and confidence are bookkeeping for the plan citation.
 *
 * @param {unknown} text
 * @returns {{text: string, decisions: string[], lessons: number}}
 *   `text`: the step's own lines; `decisions`: each recalled memory's
 *   text, without the id, confidence and scope; `lessons`: how many lesson
 *   lines were dropped (their citation is on the plan comment already).
 */
export function splitRecallLines(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return { text: typeof text === 'string' ? text : '', decisions: [], lessons: 0 };
  }
  /** @type {string[]} */
  const own = [];
  /** @type {string[]} */
  const decisions = [];
  let lessons = 0;
  for (const line of text.split('\n')) {
    const found = RECALL_LINE.exec(line);
    if (!found) {
      own.push(line);
    } else if (found[1] === 'Lesson') {
      lessons += 1;
    } else if (found[2].trim()) {
      decisions.push(found[2].trim());
    }
  }
  return { text: own.join('\n').trim(), decisions, lessons };
}

/**
 * The recalled decisions on a step, from either input shape: recall lines
 * in a text input, or the `memoryNotes` list on an object input.
 *
 * @param {unknown} input
 * @returns {string[]}
 */
export function recalledDecisions(input) {
  if (typeof input === 'string') {
    return splitRecallLines(input).decisions;
  }
  const notes = asRecord(input).memoryNotes;
  if (!Array.isArray(notes)) return [];
  return notes.flatMap((note) => splitRecallLines(String(note ?? '')).decisions);
}

/**
 * The JQL the research worker will run. Plan text only.
 *
 * @param {import('../store/types.js').Step} step
 * @param {{run: import('../store/types.js').Run}} ctx
 * @returns {string}
 */
export function resolveResearchJql(step, ctx) {
  const input = asRecord(step.input);
  if (typeof step.input === 'string') {
    if (looksLikeJql(step.input)) {
      return cleanResearchJql(step.input);
    }
    // A recalled memory line appended to a text input is not search words.
    // Without one, the input is used as before.
    const split = splitRecallLines(step.input);
    if (split.decisions.length === 0 && split.lessons === 0) {
      return defaultResearchJql(ctx.run, { ...step, title: step.input });
    }
    if (split.text && looksLikeJql(split.text)) {
      return cleanResearchJql(split.text);
    }
    return defaultResearchJql(ctx.run, split.text ? { ...step, title: split.text } : step);
  }
  if (typeof input.jql === 'string' && input.jql.length > 0) {
    return cleanResearchJql(input.jql);
  }
  if (typeof input.query === 'string' && input.query.length > 0) {
    return cleanResearchJql(input.query);
  }
  return defaultResearchJql(ctx.run, step);
}

/**
 * A label the agent puts before a decision it copies into a step input,
 * after the end of a sentence: ". Constraint: …", "; Decision — …", or on a
 * new line. The same words as `AGENT_LABEL` in content.js.
 *
 * "Note" joined the list after development 5.71.0 (TMG-1, 2026-12-10): the
 * agent sent "project = TMG ORDER BY created ASC. Note: An invoice CSV
 * export only lists accounts the requesting user can see.", which the list
 * without it left whole, and Jira rejects with HTTP 400.
 *
 * @constant {RegExp}
 */
const JQL_AGENT_TAIL = /(?:[.;]\s*|\n\s*)(?:constraints?|applied decision|recorded decision|decision|requirement|rule|notes?)\s*(?::|—|–)/gi;

/**
 * True when `index` is inside a double-quoted JQL string.
 *
 * @param {string} text
 * @param {number} index
 * @returns {boolean}
 */
function insideQuotes(text, index) {
  let inside = false;
  for (let at = 0; at < index; at += 1) {
    if (text[at] === '\\') {
      at += 1;
    } else if (text[at] === '"') {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * The JQL a research step runs, without what the plan or the agent added
 * after it.
 *
 * Live on development 5.68.0 (run a991ae7d, TMG-1, 2026-12-09) the agent
 * sent the input "project = TMG AND issuetype = Epic ORDER BY created DESC.
 * Constraint: An invoice CSV export only lists accounts …", the recalled
 * decision copied onto the only step. Jira answered HTTP 400 ("Expecting
 * either 'ASC' or 'DESC' but got 'DESC.'"), which is not retried, and the
 * run was blocked. A decision is context for a step, not a search clause,
 * so it is dropped here: recall lines the plan appended, an agent-labelled
 * sentence after the query (outside quotes), and a full stop or semicolon
 * at the end. A query that is wrong on its own stays wrong.
 *
 * @param {string} jql
 * @returns {string}
 */
export function cleanResearchJql(jql) {
  let text = splitRecallLines(String(jql ?? '')).text;
  for (const match of text.matchAll(JQL_AGENT_TAIL)) {
    if (!insideQuotes(text, match.index)) {
      text = text.slice(0, match.index);
      break;
    }
  }
  return text.trim().replace(/[\s.;]+$/, '').trim();
}

/**
 * The CQL the research worker will run, or null when the plan opts out.
 *
 * @param {import('../store/types.js').Step} step
 * @param {{run: import('../store/types.js').Run}} ctx
 * @returns {string|null}
 */
export function resolveResearchCql(step, ctx) {
  const input = asRecord(step.input);
  if (input.confluence === false || input.cql === false) {
    return null;
  }
  if (typeof input.cql === 'string' && input.cql.trim().length > 0) {
    return input.cql.trim();
  }
  return defaultResearchCql(ctx.run, step);
}

/**
 * Flatten an ADF node to plain text. Descriptions are data, not markup we run.
 *
 * @param {unknown} node
 * @param {number} [max]
 * @returns {string}
 */
export function adfToText(node, max = 500) {
  /** @type {string[]} */
  const parts = [];
  /**
   * @param {unknown} value
   */
  function walk(value) {
    if (parts.join(' ').length >= max || value === null || value === undefined) {
      return;
    }
    if (typeof value === 'string') {
      parts.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const child of value) {
        walk(child);
      }
      return;
    }
    if (typeof value === 'object') {
      const record = /** @type {Record<string, unknown>} */ (value);
      if (typeof record.text === 'string') {
        parts.push(record.text);
      }
      if (Array.isArray(record.content)) {
        walk(record.content);
      }
    }
  }
  walk(node);
  return clip(parts.join(' '), max);
}

/**
 * @param {string} excerpt
 * @returns {string}
 */
function cleanExcerpt(excerpt) {
  return String(excerpt ?? '')
    .replace(/@@@hl@@@|@@@endhl@@@/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

/**
 * `https://site.atlassian.net/browse/KEY` from a Jira `self` URL.
 *
 * @param {unknown} self
 * @param {string} key
 * @returns {string}
 */
export function browseUrlFromSelf(self, key) {
  if (typeof self !== 'string' || !key) {
    return '';
  }
  const match = /^(https:\/\/[^/]+)\/rest\/api\/3\/issue\//.exec(self);
  if (!match) {
    return '';
  }
  return httpsUrl(`${match[1]}/browse/${encodeURIComponent(key)}`);
}

/**
 * Normalise a Jira search payload or a test stub.
 *
 * @param {any} result
 * @returns {Array<Record<string, any>>}
 */
export function normalizeIssues(result) {
  const raw = Array.isArray(result)
    ? result
    : Array.isArray(result?.issues)
      ? result.issues
      : [];
  return raw.map((issue) => {
    if (issue && typeof issue === 'object' && 'summary' in issue && !issue.fields) {
      const key = String(issue.key ?? '');
      // Spread is empty when the issue has no assignee, reporter, or
      // component, so the stored issue keeps the keys it had before.
      return {
        key,
        summary: String(issue.summary ?? ''),
        status: String(issue.status ?? ''),
        issueType: String(issue.issueType ?? ''),
        excerpt: clip(cleanExcerpt(issue.excerpt ?? issue.description ?? ''), 500),
        url: httpsUrl(issue.url) || browseUrlFromSelf(issue.self, key),
        ...routingFieldsFromJiraIssue(issue),
      };
    }
    const fields = asRecord(issue?.fields);
    const key = String(issue?.key ?? '');
    return {
      key,
      summary: String(fields.summary ?? ''),
      status: String(asRecord(fields.status).name ?? ''),
      issueType: String(asRecord(fields.issuetype).name ?? ''),
      excerpt: adfToText(fields.description, 500),
      url: browseUrlFromSelf(issue?.self, key),
      ...routingFieldsFromJiraIssue(issue),
    };
  }).filter((issue) => issue.key.length > 0);
}

/**
 * Normalise a Confluence CQL search payload or a test stub.
 *
 * @param {any} result
 * @returns {Array<Record<string, any>>}
 */
export function normalizePages(result) {
  const raw = Array.isArray(result)
    ? result
    : Array.isArray(result?.results)
      ? result.results
      : Array.isArray(result?.pages)
        ? result.pages
        : [];
  const base = typeof result?._links?.base === 'string' ? result._links.base : '';
  return raw.map((page) => {
    const content = asRecord(page?.content);
    const id = String(page?.id ?? content.id ?? '');
    const relative = typeof page?.url === 'string' ? page.url : '';
    let url = httpsUrl(relative);
    if (!url && relative.startsWith('/') && base.startsWith('https://')) {
      url = httpsUrl(`${base.replace(/\/$/, '')}${relative}`);
    }
    return {
      id,
      title: String(page?.title ?? content.title ?? ''),
      excerpt: clip(cleanExcerpt(page?.excerpt ?? page?.excerptText ?? ''), 500),
      url,
      spaceKey: String(
        page?.spaceKey ??
          asRecord(page?.resultGlobalContainer).title ??
          '',
      ),
    };
  }).filter((page) => page.id.length > 0 || page.title.length > 0);
}

/**
 * Normalise linked-issue results from a Jira client or a test stub.
 *
 * @param {any} result
 * @returns {Array<Record<string, any>>}
 */
export function normalizeLinks(result) {
  const raw = Array.isArray(result)
    ? result
    : Array.isArray(result?.links)
      ? result.links
      : [];
  return raw.map((link) => ({
    key: String(link.key ?? ''),
    summary: String(link.summary ?? ''),
    status: String(link.status ?? ''),
    type: String(link.type ?? ''),
    direction: String(link.direction ?? ''),
  })).filter((link) => link.key.length > 0);
}

/**
 * @param {any} ctx
 * @returns {Promise<boolean>}
 */
async function useForgeRetrieval(ctx) {
  if (ctx?.useForgeRetrieval === false) {
    return false;
  }
  if (ctx?.useForgeRetrieval === true) {
    return true;
  }
  return runningInForge();
}

/**
 * @param {Response|object} response
 * @param {string} operation
 * @returns {Promise<any>}
 */
async function readJson(response, operation) {
  if (response && response.ok === false) {
    let detail = '';
    try {
      detail = typeof response.text === 'function' ? await response.text() : '';
    } catch {
      detail = '';
    }
    throw new Error(
      `${operation} failed with HTTP ${response.status}: ${String(detail).slice(0, 180)}`,
    );
  }
  if (response && typeof response.json === 'function') {
    return response.json();
  }
  return response;
}

/**
 * Richer Jira search used inside Forge. Includes the description excerpt and
 * the browse URL. The product client in `src/run` stays unchanged so this
 * package does not collide with other work.
 *
 * @param {string} jql
 * @param {number} limit
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function searchJiraWithForge(jql, limit) {
  const forgeApi = await import('@forge/api');
  const api = forgeApi.default;
  const { route } = forgeApi;
  const maxResults = String(limit);
  const response = await api.asApp().requestJira(
    // The last three names are `JIRA_ROUTING_FIELDS`. They stay a literal
    // inside `route` so Forge does not treat the field list as a built path.
    // `read:jira-work` already allows them. This is not a Teamwork Graph call.
    route`/rest/api/3/search/jql?jql=${jql}&maxResults=${maxResults}&fields=summary,status,issuetype,description,assignee,reporter,components`,
    { headers: { Accept: 'application/json' } },
  );
  const data = await readJson(response, 'Jira JQL search');
  return normalizeIssues(data);
}

/**
 * CQL search. `search:confluence` is the classic scope for this endpoint.
 * The request does not expand page bodies, so it does not need
 * `read:confluence-content.all`.
 *
 * @param {string} cql
 * @param {number} limit
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function searchConfluenceWithForge(cql, limit) {
  const forgeApi = await import('@forge/api');
  const api = forgeApi.default;
  const { route } = forgeApi;
  const max = String(Math.min(limit, 5));
  const response = await api.asApp().requestConfluence(
    route`/wiki/rest/api/search?cql=${cql}&limit=${max}`,
    { headers: { Accept: 'application/json' } },
  );
  const data = await readJson(response, 'Confluence CQL search');
  return normalizePages(data);
}

/**
 * @param {any} ctx
 * @param {string} message
 */
function warn(ctx, message) {
  if (typeof ctx?.logger?.warn === 'function') {
    ctx.logger.warn(message);
  }
}

/**
 * Issues for one research step.
 *
 * @param {any} ctx
 * @param {string} jql
 * @param {number} limit
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function loadIssues(ctx, jql, limit) {
  // The JQL can come from the plan, and the search runs as the app. Keep
  // only this run's project, whichever path ran it (worker/projectScope).
  const projectKey = ctx?.run?.projectKey;
  if (await useForgeRetrieval(ctx)) {
    try {
      return keepProjectIssues(await searchJiraWithForge(jql, limit), projectKey);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warn(ctx, `WP11 rich Jira search failed, using the worker client: ${message.slice(0, 180)}`);
    }
  }
  if (typeof ctx?.jira?.searchIssues !== 'function') {
    throw new TypeError('research needs ctx.jira.searchIssues');
  }
  return keepProjectIssues(normalizeIssues(await ctx.jira.searchIssues(jql, { limit })), projectKey);
}

/**
 * Pages for one research step. A missing Confluence client is an empty list,
 * not a failed step: Jira findings still stand.
 *
 * @param {any} ctx
 * @param {string|null} cql
 * @param {number} limit
 * @returns {Promise<{pages: Array<Record<string, any>>, confluence: string}>}
 */
async function loadPages(ctx, cql, limit) {
  if (!cql) {
    return { pages: [], confluence: 'skipped' };
  }
  if (typeof ctx?.confluence?.search === 'function') {
    try {
      return {
        pages: normalizePages(await ctx.confluence.search(cql, { limit })),
        confluence: 'client',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warn(ctx, `WP11 Confluence client search failed: ${message.slice(0, 180)}`);
      return { pages: [], confluence: 'error' };
    }
  }
  if (await useForgeRetrieval(ctx)) {
    try {
      return {
        pages: await searchConfluenceWithForge(cql, limit),
        confluence: 'forge',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      warn(ctx, `WP11 Confluence search failed: ${message.slice(0, 180)}`);
      return { pages: [], confluence: 'error' };
    }
  }
  return { pages: [], confluence: 'skipped' };
}

/**
 * Run the plan's JQL and CQL. The returned records are the only sources the
 * model is allowed to cite.
 *
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<{jql: string, cql: string|null, limit: number, issues: Array<Record<string, any>>, pages: Array<Record<string, any>>, confluence: string}>}
 */
export async function gatherResearch(step, ctx) {
  const input = asRecord(step.input);
  const jql = resolveResearchJql(step, ctx);
  const cql = resolveResearchCql(step, ctx);
  const limit = clampLimit(input.limit);
  // The Epic is the run's own subject, not work related to it. The default
  // JQL already says `key != EPIC`, but a plan's own JQL often does not:
  // "labels = refunds" matched PAY-1 itself, and the research comment
  // listed "PAY-1 Ship payment refunds" as a related issue (live, PAY-1,
  // development 5.45.0). Dropping it here keeps it out of the summary, the
  // findings and the model prompt alike.
  const epicKey = typeof ctx?.run?.epicKey === 'string' ? ctx.run.epicKey : '';
  const issues = (await loadIssues(ctx, jql, limit)).filter((issue) => !epicKey || issue.key !== epicKey);
  const { pages, confluence } = await loadPages(ctx, cql, limit);
  return { jql, cql, limit, issues, pages, confluence };
}

/**
 * The Epic's title and description for the steps that quote the Epic
 * (draft-spec, the checklist skills, summarize). One Jira read per step
 * attempt. No KVS read or write: the text lives on `ctx` for this attempt
 * only and is never stored whole.
 *
 * A client without `getIssueText` (an older test fake, replay) or a failed
 * read returns null. The step then works from the stored goal, as it did
 * before this read existed.
 *
 * @param {any} jira
 * @param {string|undefined} epicKey
 * @param {any} [logger]
 * @returns {Promise<{summary: string, description: string}|null>}
 */
export async function readEpicText(jira, epicKey, logger) {
  if (typeof epicKey !== 'string' || epicKey.length === 0) return null;
  if (typeof jira?.getIssueText !== 'function') return null;
  try {
    const record = asRecord(await jira.getIssueText(epicKey));
    const summary = clip(String(record.summary ?? ''), 200);
    const description = String(record.description ?? '').slice(0, 3000);
    return summary || description ? { summary, description } : null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    warn({ logger }, `Epic text read failed for ${epicKey}, using the stored goal: ${message.slice(0, 180)}`);
    return null;
  }
}

/**
 * Earlier steps whose output a draft or summary may read.
 *
 * `dependsOn` is optional. WP10 owns the scheduler. When the field is absent
 * this returns completed steps with a lower `idx`. A parallel run may see
 * none of them yet; the draft then uses the goal and the step input only.
 *
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<Array<import('../store/types.js').Step>>}
 */
export async function loadUpstream(step, ctx) {
  if (typeof ctx?.store?.listSteps !== 'function') {
    return [];
  }
  let steps = [];
  try {
    steps = await ctx.store.listSteps(step.runId);
  } catch {
    return [];
  }
  if (!Array.isArray(steps)) {
    return [];
  }
  const explicit = step.dependsOn ?? asRecord(step.input).dependsOn;
  if (Array.isArray(explicit) && explicit.length > 0) {
    const wanted = new Set(explicit.map((value) => String(value)));
    return presentUpstream(step, steps.filter(
      (candidate) =>
        candidate.stepId !== step.stepId &&
        (wanted.has(candidate.stepId) || wanted.has(String(candidate.idx))),
    ));
  }
  return presentUpstream(step, steps.filter(
    (candidate) =>
      candidate.stepId !== step.stepId &&
      candidate.status === 'done' &&
      typeof candidate.idx === 'number' &&
      typeof step.idx === 'number' &&
      candidate.idx < step.idx,
  ));
}

/**
 * Later waves read the digest stored on the step, not the upstream output.
 * Wave 1 still receives the real output. That is the plan graph the
 * existing steps already share.
 *
 * @param {import('../store/types.js').Step} step
 * @param {Array<import('../store/types.js').Step>} upstream
 * @returns {Array<import('../store/types.js').Step>}
 */
function presentUpstream(step, upstream) {
  const digest = asRecord(step?.input).waveDigest;
  const wave = Number.isInteger(step?.wave) && step.wave > 0 ? step.wave : 1;
  if (wave <= 1 || typeof digest !== 'string' || digest.length === 0) {
    return upstream;
  }
  return upstream.map((prior, index) => ({
    ...prior,
    output: index === 0
      ? { summary: digest, digest: true }
      : { summary: `${prior.title} is included in the wave digest`, digest: true },
  }));
}
