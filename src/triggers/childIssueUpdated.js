/**
 * Jira issue trigger for child issues created by the effects queue (WP9).
 *
 * The worker normally reports its own result. This trigger covers the case
 * where a person marks the child issue Done, or comments on it, after the
 * issue exists. Events the app itself generates should be ignored in the
 * manifest (`filter.ignoreSelf`) so our own comments do not loop.
 *
 * @module triggers/childIssueUpdated
 */

import { resumeAwaitingRun } from '../run/leadLoop.js';
import { resolveDependencies } from '../run/dependencies.js';
import { reportStep } from '../run/stateMachine.js';
import { getStepByChildIssueKey, getStore } from '../store/index.js';

/** Status names that mean the child issue is finished. @constant */
const DONE_STATUS = /^(done|closed|resolved|complete|completed)$/i;

/**
 * @param {any} event
 * @returns {string}
 */
function issueKeyFrom(event) {
  const issue = event?.issue ?? event?.payload?.issue;
  if (issue && typeof issue.key === 'string') {
    return issue.key;
  }
  if (typeof event?.issueKey === 'string') {
    return event.issueKey;
  }
  return '';
}

/**
 * @param {any} event
 * @returns {string}
 */
function eventTypeFrom(event) {
  return String(event?.eventType ?? event?.payload?.eventType ?? '');
}

/**
 * @param {any} event
 * @returns {string}
 */
function statusToString(event) {
  const items = event?.changelog?.items ?? event?.payload?.changelog?.items ?? [];
  if (!Array.isArray(items)) {
    return '';
  }
  const status = items.find((item) => item && item.field === 'status');
  return typeof status?.toString === 'string' ? status.toString : '';
}

/**
 * @param {any} event
 * @returns {string}
 */
function commentText(event) {
  const comment = event?.comment ?? event?.payload?.comment;
  if (!comment) {
    return '';
  }
  if (typeof comment.body === 'string') {
    return comment.body;
  }
  if (typeof comment.body?.content === 'object') {
    return JSON.stringify(comment.body);
  }
  return '';
}

/**
 * Forge product trigger handler.
 *
 * @param {any} event
 * @param {{reportStep?: Function, getStepByChildIssueKey?: Function}} [deps]
 * @returns {Promise<{status: string, stepId?: string}>}
 */
export async function childIssueUpdated(event, deps = {}) {
  const lookup = deps.getStepByChildIssueKey ?? getStepByChildIssueKey;
  const report = deps.reportStep ?? reportStep;
  const issueKey = issueKeyFrom(event);
  if (!issueKey) {
    return { status: 'ignored', reason: 'missing-issue' };
  }
  const step = await lookup(issueKey);
  if (!step) {
    // A unit test that injects its own lookup is exercising the child-step
    // path. It does not open the Forge store. Production, and a test that
    // passes `listRunsByEpic`, can unpause a run that is waiting on this Epic.
    const canResume = typeof deps.listRunsByEpic === 'function' || !deps.getStepByChildIssueKey;
    if (canResume) {
      const listRuns = deps.listRunsByEpic
        ?? ((key, options) => getStore().listRunsByEpic(key, options));
      const dependencies = deps.leadDependencies
        ?? resolveDependencies({ allowLeadLlm: false });
      try {
        const resumed = await resumeAwaitingRun({
          issueKey,
          event,
          listRuns,
          dependencies,
        });
        if (resumed) {
          return resumed;
        }
      } catch {
        // An unrelated issue should stay ignored when storage is unavailable.
        // A real reply is delivered again; the pause stays in place until then.
      }
    }
    return { status: 'ignored', reason: 'not-a-child-step' };
  }

  const eventType = eventTypeFrom(event);
  if (DONE_STATUS.test(statusToString(event))) {
    // The product trigger is short. The lead still runs, on the deterministic
    // rules, so a person marking the last child Done can finish the wave
    // without a model call. The step worker (900s) is the path that may call
    // the model.
    const result = await report(step.stepId, { status: 'done' }, {
      allowLeadLlm: false,
    });
    return {
      status: 'reported',
      stepId: result.step.stepId,
      runStatus: result.run.status,
    };
  }

  // A comment must not claim a queued step. The worker still owns that claim.
  if (eventType.includes('commented:issue') && step.status === 'running') {
    const text = commentText(event).slice(0, 500);
    const result = await report(step.stepId, {
      status: 'running',
      output: {
        ...(step.output && typeof step.output === 'object' ? step.output : {}),
        lastComment: text,
      },
    });
    return { status: 'commented', stepId: result.step.stepId };
  }

  return { status: 'ignored', reason: 'no-matching-change', stepId: step.stepId };
}
