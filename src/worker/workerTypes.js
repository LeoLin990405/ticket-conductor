/**
 * Built-in deterministic worker types for Ticket Conductor (WP3).
 *
 * The MVP does not call an LLM from a worker (docs/SPIKES.md, Q1 fallback).
 * Each built-in worker turns the step input and a small read-only Jira lookup
 * into structured output plus zero or more Jira effects. Effects are returned
 * to `stepWorkerHandler`, which hands them to WP2's idempotent queue; workers
 * never call Jira mutating APIs themselves.
 *
 * Effect descriptor shape:
 * ```js
 * { kind: 'comment', payload: { issueKey, bodyText }, discriminator: 'name' }
 * ```
 * `discriminator` must be stable across retries of the same step, because WP2
 * derives the request key from `(runId, stepId, kind, discriminator)`.
 *
 * @module worker/workerTypes
 */

import { MEMORY_TYPES } from '../store/index.js';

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
 * Escape a value for use inside a JQL double-quoted string.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeJql(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Build a conservative JQL query when the plan did not provide one.
 *
 * The goal may be a full sentence; using up to six words as a `text ~ "..."` term
 * is a deliberately simple keyword search, not a semantic one.
 *
 * @param {import('../store/types.js').Run} run
 * @param {import('../store/types.js').Step} step
 * @returns {string}
 */
/**
 * @param {string} text
 * @returns {boolean}
 */
export function looksLikeJql(text) {
  return /^\s*(project|key|issuekey|parent|text|summary|labels|status|assignee|issuetype|type)\s*(=|!=|~|!~|\bin\b|\bnot in\b|\bis\b)/i.test(text);
}

export function defaultResearchJql(run, step) {
  const words = `${step.title} ${run.goal}`
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2)
    .slice(0, 6);
  const searchTerm = words.length > 0 ? words.join(' ') : step.title;
  return (
    `project = "${escapeJql(run.projectKey)}" ` +
    `AND text ~ "${escapeJql(searchTerm)}" ` +
    `AND key != "${escapeJql(run.epicKey)}" ` +
    'ORDER BY updated DESC'
  );
}

/**
 * Normalise the two shapes a Jira search stub may return.
 *
 * @param {any} result
 * @returns {Array<Record<string, any>>}
 */
function normalizeIssues(result) {
  const raw = Array.isArray(result)
    ? result
    : Array.isArray(result?.issues)
      ? result.issues
      : [];
  return raw.map((issue) => {
    if (issue && typeof issue === 'object' && 'summary' in issue) {
      return {
        key: String(issue.key ?? ''),
        summary: String(issue.summary ?? ''),
        status: String(issue.status ?? ''),
        issueType: String(issue.issueType ?? ''),
      };
    }
    const fields = asRecord(issue?.fields);
    return {
      key: String(issue?.key ?? ''),
      summary: String(fields.summary ?? ''),
      status: String(asRecord(fields.status).name ?? ''),
      issueType: String(asRecord(fields.issuetype).name ?? ''),
    };
  });
}

/**
 * Normalise linked-issue results from a Jira client or a test stub.
 *
 * @param {any} result
 * @returns {Array<Record<string, any>>}
 */
function normalizeLinks(result) {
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
  }));
}

/**
 * @param {string} text
 * @returns {string}
 */
function shorten(text, max = 180) {
  const singleLine = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return singleLine.length <= max
    ? singleLine
    : `${singleLine.slice(0, max - 1)}…`;
}

/**
 * Turn an output object into one human-readable bullet for the summary worker.
 *
 * @param {import('../store/types.js').Step} step
 * @returns {string}
 */
function summarizeStepOutput(step) {
  const output = asRecord(step.output);
  const candidate =
    output.summary ??
    output.description ??
    output.text ??
    output.note ??
    (Array.isArray(output.issues)
      ? `${output.issues.length} related issue(s)`
      : '');
  return `- ${step.title}: ${shorten(candidate || 'completed')}`;
}

/**
 * Build a comment effect only when a Jira child issue exists.
 *
 * `createIssue` is asynchronous. A worker may finish before WP2 stores the
 * child issue key, so child-issue comments are best effort; the step output is
 * always persisted.
 *
 * @param {import('../store/types.js').Step} step
 * @param {string} bodyText
 * @param {string} discriminator
 * @returns {Array<Record<string, any>>}
 */
function childCommentEffect(step, bodyText, discriminator) {
  // The worker can run before the step's createIssue effect has applied. In
  // that case defer the key: the applier resolves it from the step later. The
  // request key does not depend on the payload, so a retry cannot double-post.
  const payload = step.childIssueKey
    ? { issueKey: step.childIssueKey, bodyText }
    : { childOfStepId: step.stepId, bodyText };
  return [
    {
      kind: 'comment',
      payload,
      discriminator,
    },
  ];
}

/**
 * `research`: search for related Jira issues.
 *
 * Input: `{jql?: string, query?: string, issueKey?: string, limit?: number}`.
 * A plain string input is treated as JQL. Output lists the matching issues.
 *
 * @type {(step: import('../store/types.js').Step, ctx: any) => Promise<{output: any, effects: Array<any>}>}
 */
export async function researchWorker(step, ctx) {
  const input = asRecord(step.input);
  // Rovo plans usually carry plain-language input. Treat a string as JQL only
  // when it looks like JQL; otherwise search for its words in the project.
  const jql =
    typeof step.input === 'string'
      ? looksLikeJql(step.input)
        ? step.input
        : defaultResearchJql(ctx.run, { ...step, title: step.input })
      : typeof input.jql === 'string' && input.jql.length > 0
        ? input.jql
        : typeof input.query === 'string' && input.query.length > 0
          ? input.query
          : defaultResearchJql(ctx.run, step);
  const limit = Number.isInteger(input.limit) ? input.limit : 10;
  const issues = normalizeIssues(
    await ctx.jira.searchIssues(jql, { limit }),
  );

  const summary =
    issues.length === 0
      ? `No related issues found for "${step.title}".`
      : `Found ${issues.length} related issue(s): ${issues
          .slice(0, 5)
          .map((issue) => `${issue.key} ${issue.summary}`.trim())
          .join('; ')}.`;

  return {
    output: { workerType: 'research', jql, count: issues.length, issues, summary },
    effects: childCommentEffect(step, `**Research**\n\n${summary}`, 'research-comment'),
  };
}

/**
 * `draft-spec`: build a templated implementation draft.
 *
 * Input: `{summary?, description?, acceptanceCriteria?: string[]|string,
 * context?}`. No model call: the plan supplies the content and this worker
 * formats it consistently for the child issue comment.
 *
 * @type {(step: import('../store/types.js').Step, ctx: any) => Promise<{output: any, effects: Array<any>}>}
 */
export async function draftSpecWorker(step, ctx) {
  const input = asRecord(step.input);
  const summary =
    typeof input.summary === 'string' && input.summary.length > 0
      ? input.summary
      : step.title;
  const description =
    typeof input.description === 'string' && input.description.length > 0
      ? input.description
      : `Implement "${step.title}" for the goal: ${ctx.run.goal}`;

  const rawAcceptance =
    input.acceptanceCriteria ?? input.acceptance ?? input.criteria;
  const criteria = Array.isArray(rawAcceptance)
    ? rawAcceptance.map(String)
    : typeof rawAcceptance === 'string' && rawAcceptance.length > 0
      ? [rawAcceptance]
      : [];
  const context =
    typeof input.context === 'string' && input.context.length > 0
      ? input.context
      : '';

  const lines = [`# ${summary}`, '', description];
  if (context) {
    lines.push('', '## Context', context);
  }
  if (criteria.length > 0) {
    lines.push('', '## Acceptance criteria');
    for (const criterion of criteria) {
      lines.push(`- ${criterion}`);
    }
  }
  const markdown = lines.join('\n');

  return {
    output: {
      workerType: 'draft-spec',
      summary,
      description: markdown,
      acceptanceCriteria: criteria,
    },
    effects: childCommentEffect(step, markdown, 'draft-spec-comment'),
  };
}

/**
 * `check-deps`: list linked issues and surface the ones that are not done.
 *
 * Input: `{issueKey?}`. Defaults to the step's child issue, then the Epic.
 * A link is treated as a blocker when its status is not one of the configured
 * done statuses (`Done`, `Closed`, `Resolved`, `Complete`).
 *
 * @type {(step: import('../store/types.js').Step, ctx: any) => Promise<{output: any, effects: Array<any>}>}
 */
export async function checkDepsWorker(step, ctx) {
  const input = asRecord(step.input);
  const issueKey =
    typeof input.issueKey === 'string' && input.issueKey.length > 0
      ? input.issueKey
      : step.childIssueKey ?? ctx.run.epicKey;

  const links = normalizeLinks(await ctx.jira.getIssueLinks(issueKey));
  const doneStatuses = new Set(
    Array.isArray(input.doneStatuses)
      ? input.doneStatuses.map(String)
      : ['done', 'closed', 'resolved', 'complete'],
  );
  const blockers = links.filter(
    (link) => !doneStatuses.has(link.status.toLowerCase()),
  );

  const summary =
    links.length === 0
      ? `No linked issues on ${issueKey}.`
      : `${links.length} linked issue(s) on ${issueKey}; ${blockers.length} not done.`;

  return {
    output: {
      workerType: 'check-deps',
      issueKey,
      count: links.length,
      links,
      blockers,
      summary,
    },
    effects: childCommentEffect(
      step,
      `**Dependencies**\n\n${summary}`,
      'check-deps-comment',
    ),
  };
}

/**
 * Collect decisions from completed step outputs.
 *
 * Workers may emit `output.decisions = [{text, type}]`. The summary worker
 * preserves them (deduplicated by text) for WP6's write-back. Accepted types
 * are the WP1 memory types `decision`, `lesson`, and `fact`.
 *
 * @param {import('../store/types.js').Step[]} steps
 * @returns {Array<{text: string, type: string}>}
 */
function collectDecisions(steps) {
  const seen = new Set();
  const decisions = [];
  for (const step of steps) {
    const output = asRecord(step.output);
    const raw = Array.isArray(output.decisions) ? output.decisions : [];
    for (const item of raw) {
      const record = typeof item === 'string' ? { text: item } : asRecord(item);
      const text = String(record.text ?? '').trim();
      if (text.length === 0 || seen.has(text)) {
        continue;
      }
      const type = MEMORY_TYPES.includes(record.type) ? record.type : 'decision';
      seen.add(text);
      decisions.push({ text, type });
    }
  }
  return decisions;
}

/**
 * `summarize`: aggregate the run's step outputs for WP6.
 *
 * WP6 `writeBack` is the only writer of the `[Conductor memory]` Epic
 * comment. This worker returns the summary and decisions and no effects.
 *
 * This is the automatic closing step created by `recomputeRunStatus`. It is not
 * a model call: it concatenates step summaries and forwards structured
 * decisions for WP6 to persist as memory records. `stepWorkerHandler` copies
 * `output.summary` onto `run.summary`.
 *
 * @type {(step: import('../store/types.js').Step, ctx: any) => Promise<{output: any, effects: Array<any>}>}
 */
export async function summarizeWorker(step, ctx) {
  const steps = await ctx.store.listSteps(ctx.run.runId);
  const completed = steps.filter(
    (candidate) => candidate.status === 'done' && candidate.stepId !== step.stepId,
  );
  const decisions = collectDecisions(completed);

  const summaryText =
    completed.length === 0
      ? `Run "${ctx.run.goal}" finished with no completed steps.`
      : [
          `Run "${ctx.run.goal}" completed ${completed.length} step(s).`,
          ...completed.map(summarizeStepOutput),
        ].join('\n');

  return {
    output: {
      workerType: 'summarize',
      summary: summaryText,
      decisions,
      stepCount: completed.length,
      completedAt: ctx.now(),
    },
    // No Jira effect. The step worker calls WP6 writeBack, which enqueues
    // the single `[Conductor memory]` comment.
    effects: [],
  };
}
