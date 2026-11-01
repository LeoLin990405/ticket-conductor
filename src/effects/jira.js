/**
 * Jira REST adapter for the effects applier (WP2).
 *
 * This module is pure: it takes a `requestJira` function and never imports
 * `@forge/api`. The production wiring in `index.js` supplies a lazily-created
 * `asApp().requestJira` function, while unit tests pass a small mock.
 *
 * Supported effect kinds and payloads (docs/TASKS.md):
 * - `createIssue` `{projectKey, parentKey, summary, description, issueType}`
 * - `comment` `{issueKey, bodyAdf|bodyText}`
 * - `transition` `{issueKey, toStatusName}`
 *
 * @module effects/jira
 */

import { EffectApplyError, EffectValidationError } from './errors.js';

/**
 * Build a minimal Atlassian Document Format paragraph for plain text.
 *
 * Jira Cloud REST v3 expects rich text fields as ADF. Callers may also pass a
 * complete ADF document when they need formatting.
 *
 * @param {string} text
 * @returns {{type: 'doc', version: 1, content: Array<object>}}
 */
export function textToAdf(text) {
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

/**
 * Accept either a complete ADF object or a JSON string containing one.
 * A plain string that is not JSON is wrapped as a text paragraph so an effect
 * never fails only because a caller passed prose.
 *
 * @param {unknown} value
 * @param {string} field
 * @returns {Record<string, unknown>}
 */
export function normalizeAdf(value, field) {
  if (value === undefined || value === null) {
    throw new EffectValidationError(`${field} is required`);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return /** @type {Record<string, unknown>} */ (parsed);
        }
      } catch {
        // Fall through to plain-text wrapping.
      }
    }
    if (trimmed.length === 0) {
      throw new EffectValidationError(`${field} must not be empty`);
    }
    return textToAdf(value);
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    return /** @type {Record<string, unknown>} */ (value);
  }
  throw new EffectValidationError(`${field} must be an ADF object or string`);
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {string}
 */
function requireString(value, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new EffectValidationError(`${field} must be a non-empty string`);
  }
  return value;
}

/**
 * @param {string} issueKey
 * @returns {string}
 */
function issuePath(issueKey) {
  return `/rest/api/3/issue/${encodeURIComponent(issueKey)}`;
}

/**
 * @param {Response|object|null|undefined} response
 * @returns {boolean}
 */
function isOk(response) {
  // Real fetch Responses always have `ok`. A hand-written test fake may return
  // the parsed body directly, so a missing `ok` means success unless it also
  // exposes an HTTP error status.
  if (response === null || response === undefined) {
    return true;
  }
  if (response.ok === false) {
    return false;
  }
  if (typeof response.status === 'number' && response.status >= 400) {
    return false;
  }
  return true;
}

/**
 * @param {Response|object|null|undefined} response
 * @returns {Promise<Record<string, any>|null>}
 */
async function readJsonBody(response) {
  if (response === null || response === undefined) {
    return null;
  }
  if (typeof response.json === 'function') {
    try {
      return await response.json();
    } catch {
      // Some successful Jira endpoints return 204 with no JSON body.
      return null;
    }
  }
  if (typeof response === 'object') {
    return /** @type {Record<string, any>} */ (response);
  }
  return null;
}

/**
 * @param {Response|object|null|undefined} response
 * @returns {Promise<string>}
 */
async function readErrorBody(response) {
  if (response === null || response === undefined) {
    return '';
  }
  try {
    if (typeof response.text === 'function') {
      return String(await response.text()).slice(0, 500);
    }
    if (typeof response === 'object') {
      return JSON.stringify(response).slice(0, 500);
    }
  } catch {
    // Ignore an unreadable error body; the HTTP status is enough.
  }
  return '';
}

/**
 * Throw a typed error when Jira returns a non-2xx response.
 *
 * @param {Response|object|null|undefined} response
 * @param {string} operation
 * @param {string} kind
 * @returns {Promise<void>}
 */
async function assertJiraOk(response, operation, kind) {
  if (isOk(response)) {
    return;
  }
  const status = typeof response?.status === 'number' ? response.status : undefined;
  const body = await readErrorBody(response);
  throw new EffectApplyError(
    `Jira ${operation} failed with status ${String(status)}` +
      (body ? `: ${body}` : ''),
    { status, kind, body },
  );
}

/**
 * @param {any} payload
 * @returns {{projectKey: string, parentKey?: string, summary: string, description?: unknown, issueType: string}}
 */
function validateCreateIssuePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new EffectValidationError('createIssue payload must be an object');
  }
  return {
    projectKey: requireString(payload.projectKey, 'createIssue.projectKey'),
    parentKey:
      payload.parentKey === undefined || payload.parentKey === null
        ? undefined
        : requireString(payload.parentKey, 'createIssue.parentKey'),
    summary: requireString(payload.summary, 'createIssue.summary'),
    description: payload.description,
    issueType: requireString(payload.issueType, 'createIssue.issueType'),
  };
}

/**
 * @param {any} payload
 * @returns {{issueKey: string, body: Record<string, unknown>}}
 */
function validateCommentPayload(payload, { allowDeferredKey = false } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new EffectValidationError('comment payload must be an object');
  }
  // A step comment may be enqueued before its child issue exists. It then
  // carries `childOfStepId`, and the applier fills `issueKey` from the step's
  // `childIssueKey` when it applies the effect.
  const deferred =
    allowDeferredKey &&
    payload.issueKey === undefined &&
    typeof payload.childOfStepId === 'string' &&
    payload.childOfStepId.length > 0;
  const issueKey = deferred
    ? undefined
    : requireString(payload.issueKey, 'comment.issueKey');
  if (payload.bodyAdf === undefined && payload.bodyText === undefined) {
    throw new EffectValidationError(
      'comment payload needs bodyAdf or bodyText',
    );
  }
  const body =
    payload.bodyAdf !== undefined
      ? normalizeAdf(payload.bodyAdf, 'comment.bodyAdf')
      : normalizeAdf(payload.bodyText, 'comment.bodyText');
  return { issueKey, body };
}

/**
 * @param {any} payload
 * @returns {{issueKey: string, toStatusName: string}}
 */
function validateTransitionPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new EffectValidationError('transition payload must be an object');
  }
  return {
    issueKey: requireString(payload.issueKey, 'transition.issueKey'),
    toStatusName: requireString(
      payload.toStatusName,
      'transition.toStatusName',
    ),
  };
}

/**
 * Build the Jira `fields` object for a child issue.
 *
 * `description` accepts either a plain string or an ADF document. Plain text
 * is wrapped in ADF because Jira Cloud REST v3 does not accept a bare string
 * for a rich-text field.
 *
 * @param {{projectKey: string, parentKey?: string, summary: string, description?: unknown, issueType: string}} payload
 * @returns {Record<string, unknown>}
 */
function createIssueFields(payload) {
  /** @type {Record<string, unknown>} */
  const fields = {
    project: { key: payload.projectKey },
    summary: payload.summary,
    issuetype: { name: payload.issueType },
  };
  if (payload.parentKey !== undefined) {
    fields.parent = { key: payload.parentKey };
  }
  if (payload.description !== undefined) {
    fields.description =
      typeof payload.description === 'string'
        ? textToAdf(payload.description)
        : normalizeAdf(payload.description, 'createIssue.description');
  }
  return fields;
}

/**
 * Find a Jira transition whose destination status matches `toStatusName`.
 *
 * Jira transition ids are workflow-specific, so the applier must read the
 * available transitions first instead of hardcoding an id.
 *
 * @param {Array<any>} transitions
 * @param {string} toStatusName
 * @returns {{id: string, name?: string}|null}
 */
function findTransition(transitions, toStatusName) {
  const wanted = toStatusName.trim().toLowerCase();
  for (const transition of transitions) {
    const destination =
      transition?.to?.name ?? transition?.name ?? transition?.toStatusName;
    if (
      typeof destination === 'string' &&
      destination.trim().toLowerCase() === wanted
    ) {
      if (transition.id === undefined || transition.id === null) {
        return null;
      }
      return {
        id: String(transition.id),
        name: typeof transition.name === 'string' ? transition.name : undefined,
      };
    }
  }
  return null;
}

/**
 * Perform one Jira mutation described by an effect.
 *
 * The caller is responsible for deduplication and for persisting the returned
 * result. This function only talks to Jira.
 *
 * @param {import('../store/types.js').Effect} effect
 * @param {{requestJira: (path: string, init?: object) => Promise<any>}} options
 * @returns {Promise<Record<string, unknown>>} `{issueKey}`, `{commentId}`, or `{transitionId}`.
 */
export async function applyJiraEffect(effect, options) {
  const requestJira = options?.requestJira;
  if (typeof requestJira !== 'function') {
    throw new EffectValidationError(
      'applyJiraEffect needs a requestJira function',
    );
  }

  if (effect.kind === 'createIssue') {
    const payload = validateCreateIssuePayload(effect.payload);
    const response = await requestJira('/rest/api/3/issue', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields: createIssueFields(payload) }),
    });
    await assertJiraOk(response, 'create issue', effect.kind);
    const body = await readJsonBody(response);
    const issueKey = body?.key ?? body?.issueKey;
    if (typeof issueKey !== 'string' || issueKey.length === 0) {
      throw new EffectApplyError(
        'Jira create issue response did not include an issue key',
        { kind: effect.kind },
      );
    }
    return { issueKey };
  }

  if (effect.kind === 'comment') {
    const payload = validateCommentPayload(effect.payload);
    const response = await requestJira(
      `${issuePath(payload.issueKey)}/comment`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ body: payload.body }),
      },
    );
    await assertJiraOk(response, 'add comment', effect.kind);
    const body = await readJsonBody(response);
    const commentId = body?.id ?? body?.commentId;
    if (commentId === undefined || commentId === null) {
      throw new EffectApplyError(
        'Jira add comment response did not include a comment id',
        { kind: effect.kind },
      );
    }
    return { commentId: String(commentId) };
  }

  if (effect.kind === 'transition') {
    const payload = validateTransitionPayload(effect.payload);
    const listResponse = await requestJira(
      `${issuePath(payload.issueKey)}/transitions`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
      },
    );
    await assertJiraOk(listResponse, 'list transitions', effect.kind);
    const listBody = await readJsonBody(listResponse);
    const transitions = Array.isArray(listBody)
      ? listBody
      : Array.isArray(listBody?.transitions)
        ? listBody.transitions
        : [];
    const transition = findTransition(transitions, payload.toStatusName);
    if (!transition) {
      throw new EffectApplyError(
        `No Jira transition to status "${payload.toStatusName}" on ${payload.issueKey}`,
        { kind: effect.kind },
      );
    }

    const response = await requestJira(
      `${issuePath(payload.issueKey)}/transitions`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ transition: { id: transition.id } }),
      },
    );
    await assertJiraOk(response, 'transition issue', effect.kind);
    return { transitionId: transition.id };
  }

  throw new EffectValidationError(`Unsupported effect kind: ${effect.kind}`);
}

/**
 * Validate an enqueue payload for a known kind. Called by `enqueueEffect` so a
 * malformed action input fails before an effect or queue message is written.
 *
 * @param {string} kind
 * @param {unknown} payload
 * @returns {void}
 */
export function validateEffectPayload(kind, payload) {
  if (kind === 'createIssue') {
    validateCreateIssuePayload(payload);
  } else if (kind === 'comment') {
    validateCommentPayload(payload, { allowDeferredKey: true });
  } else if (kind === 'transition') {
    validateTransitionPayload(payload);
  } else {
    throw new EffectValidationError(`Unsupported effect kind: ${kind}`);
  }
}
