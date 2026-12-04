/**
 * Keep worker reads inside the run's Jira project.
 *
 * Workers read Jira with `asApp()`: a step consumer has no end user to act
 * as. The app can see more projects than the person who asked for the run.
 * Before this module, a plan step could name the issues to read:
 *
 * - a research step whose input is JQL (`input.jql`, `input.query`, or a
 *   string that looks like JQL) ran that JQL as written;
 * - a check-deps step read the links of `input.issueKey`, any key.
 *
 * Either one put another project's issue keys, titles, and statuses into a
 * comment on this run's child issue. The plan comes from the Rovo agent, so
 * ticket text that steers the agent could do the same.
 *
 * Wrapping the JQL in `project = X AND (...)` would not close it: the JQL
 * can close the parenthesis itself. So results are filtered by key after
 * the search, and a link read for another project's key is refused. A run
 * with no project key reads nothing (fail closed).
 *
 * Linked issues are not filtered. They are links on an issue in this
 * project, which is the dependency the step exists to report.
 *
 * @module worker/projectScope
 */

/** A Jira issue key: `PAY-21`. */
export const ISSUE_KEY = /^[A-Z][A-Z0-9]*-\d+$/;

/**
 * True when `key` is an issue key in `projectKey`.
 *
 * @param {unknown} key
 * @param {unknown} projectKey
 * @returns {boolean}
 */
export function inProject(key, projectKey) {
  return typeof key === 'string'
    && typeof projectKey === 'string'
    && projectKey.length > 0
    && ISSUE_KEY.test(key)
    && key.startsWith(`${projectKey}-`);
}

/**
 * The issues of a search result that belong to `projectKey`.
 *
 * @template {{key?: unknown}} T
 * @param {T[]|unknown} issues
 * @param {unknown} projectKey
 * @returns {T[]}
 */
export function keepProjectIssues(issues, projectKey) {
  if (!Array.isArray(issues)) return [];
  return issues.filter((issue) => inProject(issue?.key, projectKey));
}

/**
 * Error thrown when a worker asks for another project's issue.
 */
export class OutOfProjectError extends Error {
  /**
   * @param {string} issueKey
   * @param {string} projectKey
   */
  constructor(issueKey, projectKey) {
    super(`Refused to read ${issueKey}: this run reads only project ${projectKey || '(none)'}.`);
    this.name = 'OutOfProjectError';
    this.code = 'OUT_OF_PROJECT';
  }
}

/**
 * The worker's Jira client, limited to one project. Searches keep only that
 * project's issues. A link or text read for another project's key throws
 * {@link OutOfProjectError}. Other methods pass through.
 *
 * @param {any} jira
 * @param {unknown} projectKey
 * @returns {any}
 */
export function scopedJira(jira, projectKey) {
  if (!jira || typeof jira !== 'object') return jira;
  const project = typeof projectKey === 'string' ? projectKey : '';
  // The production client (`defaultJiraClient`) is frozen. Assigning a
  // method on an object whose prototype has that name as a read-only
  // property throws in strict mode, so each wrapper is defined as an own
  // property instead. Other methods still pass through the prototype.
  const scoped = Object.create(jira);
  const own = (name, fn) => Object.defineProperty(scoped, name, {
    value: fn,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  if (typeof jira.searchIssues === 'function') {
    own('searchIssues', async (...args) => keepProjectIssues(
      await jira.searchIssues(...args),
      project,
    ));
  }
  for (const name of ['getIssueLinks', 'getIssueText']) {
    if (typeof jira[name] !== 'function') continue;
    own(name, async (issueKey, ...rest) => {
      if (!inProject(issueKey, project)) {
        throw new OutOfProjectError(String(issueKey), project);
      }
      return jira[name](issueKey, ...rest);
    });
  }
  return scoped;
}
