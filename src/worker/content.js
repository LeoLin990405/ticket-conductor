/**
 * Turn retrieved evidence into step output and one ADF comment (WP11).
 *
 * Each composer asks `@forge/llm` for JSON, then keeps only fields that match
 * the worker's schema. The model cannot add an effect. The comment effect is
 * built here, and its issue key is `step.childIssueKey` (or a deferred
 * `childOfStepId` for the workers that `startRun` creates a child issue for).
 *
 * When the model is unavailable, or its JSON cannot be used, the composer
 * returns the same deterministic text the MVP workers produced. Tests and a
 * site that has not consented to the `llm` module still finish a run.
 *
 * @module worker/content
 */

import {
  bulletList,
  doc,
  heading,
  paragraph,
  sourceLabel,
  sourceLine,
  textNode,
} from './adf.js';
import {
  acceptFindings,
  acceptRisks,
  clip,
  parseModelJson,
  stringList,
} from './guard.js';
import { completeText } from './llm.js';
import {
  depsUserPrompt,
  draftUserPrompt,
  researchUserPrompt,
  summarizeUserPrompt,
  SYSTEM_PROMPT,
} from './prompts.js';
import {
  gatherResearch,
  loadUpstream,
  normalizeLinks,
  recalledDecisions,
  researchSubjectWords,
  splitRecallLines,
} from './sources.js';
import { inProject } from './projectScope.js';
import { goalHeadline, goalRequirements, relevantRequirements, requirementText } from './requirements.js';
import { stripPlaybookName } from '../memory/playbook.js';
import {
  issueWithoutRoutingFields,
  routingHintFromIssues,
  routingHintSentence,
} from './routingHint.js';
import { MEMORY_TYPES } from '../store/index.js';
import { countOf, stepGist } from '../run/digest.js';
import { sameRule, stripInstruction } from '../skills/procedures.js';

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
 * The Epic title and description, read once per step attempt by the
 * worker (`ctx.loadEpic`). Null when the worker was called without it, as
 * unit tests and replay do: the step then uses the stored goal only.
 *
 * @param {any} ctx
 * @returns {Promise<{summary: string, description: string}|null>}
 */
async function loadEpic(ctx) {
  if (typeof ctx?.loadEpic !== 'function') return null;
  try {
    return await ctx.loadEpic();
  } catch {
    return null;
  }
}

/**
 * The only Jira effect a built-in worker may return.
 *
 * `issueKey` is copied from the step record. It is not read from model JSON.
 * `defer` is false for the automatic summarize step: that step has no child
 * issue, and a deferred comment would wait on the effect queue forever.
 *
 * @param {import('../store/types.js').Step} step
 * @param {string} bodyText
 * @param {object} bodyAdf
 * @param {string} discriminator
 * @param {{defer?: boolean}} [options]
 * @returns {Array<Record<string, any>>}
 */
export function commentEffect(step, bodyText, bodyAdf, discriminator, options = {}) {
  const defer = options.defer !== false;
  if (!step.childIssueKey && !defer) {
    return [];
  }
  /** @type {Record<string, unknown>} */
  const payload = { bodyText, bodyAdf };
  if (step.childIssueKey) {
    payload.issueKey = step.childIssueKey;
  } else {
    payload.childOfStepId = step.stepId;
  }
  return [
    {
      kind: 'comment',
      payload,
      discriminator,
    },
  ];
}

/**
 * The transition the blast-radius card already lists when a step sets
 * `input.transitionTo`.
 *
 * Built-in workers do not invent transitions. This returns nothing unless
 * the plan named a destination, so a run that never set the field enqueues
 * the same effects it did before. The discriminator is `transition:<status>`,
 * the same string `plannedRequestKey` uses, so the card and the effect share
 * one request key.
 *
 * `transitionTarget: 'epic'` aims at the run's Epic. `transitionIssueKey`
 * aims at that issue. Otherwise the target is this step's child. Undo of a
 * child transition is covered by closing the child. Undo of an Epic (or any
 * issue this run did not create) is `restoreStatus`.
 *
 * @param {import('../store/types.js').Step} step
 * @param {{epicKey?: string}|null|undefined} run
 * @returns {Array<Record<string, any>>}
 */
export function transitionEffect(step, run) {
  const input = step?.input && typeof step.input === 'object' && !Array.isArray(step.input)
    ? /** @type {Record<string, unknown>} */ (step.input)
    : {};
  const toStatusName = typeof input.transitionTo === 'string' ? input.transitionTo.trim() : '';
  if (toStatusName.length === 0) {
    return [];
  }
  let issueKey = '';
  if (input.transitionTarget === 'epic') {
    issueKey = typeof run?.epicKey === 'string' ? run.epicKey : '';
  } else if (typeof input.transitionIssueKey === 'string' && input.transitionIssueKey.length > 0) {
    issueKey = input.transitionIssueKey;
  } else if (typeof step?.childIssueKey === 'string') {
    issueKey = step.childIssueKey;
  }
  if (issueKey.length === 0) {
    return [];
  }
  return [
    {
      kind: 'transition',
      payload: { issueKey, toStatusName },
      discriminator: `transition:${toStatusName}`,
    },
  ];
}

/**
 * Chaos checkpoint. Production workers do not have `ctx.faultCheckpoint`,
 * so this returns null and the caller does not await anything. The step
 * worker installs the hook only when fault injection is enabled, and the
 * hook throws after the worker has already read its evidence.
 *
 * @param {any} ctx
 * @param {string} at
 * @returns {Promise<void>|null}
 */
function beginFaultCheckpoint(ctx, at) {
  const hook = ctx?.faultCheckpoint;
  if (typeof hook !== 'function') return null;
  return hook(at);
}

/**
 * @param {any} ctx
 * @param {string} kind
 * @param {{ok: boolean, reason?: string}} llm
 */
function noteFallback(ctx, kind, llm) {
  if (llm.ok || llm.reason === 'unavailable' || llm.reason === 'disabled') {
    return;
  }
  if (typeof ctx?.logger?.warn === 'function') {
    ctx.logger.warn(`WP11 ${kind} is using the deterministic fallback (${llm.reason}).`);
  }
}

/**
 * Why a retrieved issue is in the research comment, without a model.
 *
 * The description excerpt is the best reason when the issue has one. An
 * issue with no description used to repeat its own title here
 * ("PAY-3 Define the refund API — Define the refund API"). Now the line
 * names the search's subject words the title contains, then the type and
 * status Jira returned. Nothing is guessed: each part is read off the
 * search result.
 *
 * @param {Record<string, any>} issue
 * @param {string[]} words Subject words of the search, best first.
 * @returns {string}
 */
export function issueReason(issue, words = []) {
  if (issue.excerpt) return issue.excerpt;
  const title = String(issue.summary || '').toLowerCase();
  // "refunds" in the search still matches "refund" in a title.
  const stem = (/** @type {string} */ word) => word.toLowerCase().replace(/(ing|es|s)$/, '');
  const hits = words.filter((word) => word && title.includes(stem(word)));
  const parts = [];
  if (hits.length > 0) parts.push(`Mentions ${hits.join(', ')}.`);
  const meta = [issue.issueType, issue.status].filter(Boolean).join(', ');
  if (meta) parts.push(`${meta}.`);
  return parts.length > 0 ? parts.join(' ') : 'Related issue.';
}

/**
 * @param {Array<Record<string, any>>} issues
 * @param {Array<Record<string, any>>} pages
 * @param {string[]} [words] Subject words of the search.
 * @returns {Array<Record<string, any>>}
 */
function fallbackFindings(issues, pages, words = []) {
  return [
    ...issues.slice(0, 8).map((issue) => ({
      source: 'jira',
      key: issue.key,
      title: issue.summary,
      url: issue.url || '',
      why: issueReason(issue, words),
    })),
    ...pages.slice(0, 5).map((page) => ({
      source: 'confluence',
      key: page.id || page.title,
      title: page.title,
      url: page.url || '',
      why: page.excerpt || page.title || 'Related page.',
    })),
  ];
}

/**
 * @param {Record<string, any>} output
 * @returns {string}
 */
function renderResearchText(output) {
  const lines = ['Research', '', output.summary];
  // The sentence is ours, built from the assignee the search returned.
  // It is not a Jira write of its own: it rides on the research comment
  // this function already enqueues. No person means the comment is unchanged.
  const routing = routingHintSentence(output.routingHint);
  if (routing) {
    lines.push('', routing);
  }
  if (output.findings.length > 0) {
    lines.push('', 'Findings:');
    for (const finding of output.findings) {
      const where = finding.url ? `${finding.key} (${finding.url})` : finding.key;
      lines.push(`- ${where}: ${finding.title} — ${finding.why}`);
    }
  }
  if (output.gaps.length > 0) {
    lines.push('', 'Gaps:');
    for (const gap of output.gaps) {
      lines.push(`- ${gap}`);
    }
  }
  lines.push('', sourceLine(output));
  return lines.join('\n');
}

/**
 * @param {Record<string, any>} output
 * @returns {object}
 */
function renderResearchAdf(output) {
  /** @type {object[]} */
  const blocks = [
    heading(2, 'Research'),
    paragraph([textNode(output.summary)]),
  ];
  const routing = routingHintSentence(output.routingHint);
  if (routing) {
    blocks.push(paragraph([textNode(routing)]));
  }
  if (output.findings.length > 0) {
    blocks.push(heading(3, 'Findings'));
    blocks.push(bulletList(output.findings.map((finding) => [
      sourceLabel(finding.key, finding.url),
      textNode(finding.title ? ` ${finding.title}` : ''),
      textNode(finding.why ? ` — ${finding.why}` : ''),
    ])));
  }
  if (output.gaps.length > 0) {
    blocks.push(heading(3, 'Gaps'));
    blocks.push(bulletList(output.gaps.map((gap) => [textNode(gap)])));
  }
  blocks.push(paragraph([textNode(sourceLine(output))]));
  return doc(blocks);
}

/**
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<{output: object, effects: Array<object>}>}
 */
export async function composeResearch(step, ctx) {
  const gathered = await gatherResearch(step, ctx);
  const killCheckpoint = beginFaultCheckpoint(ctx, 'after-evidence');
  if (killCheckpoint) await killCheckpoint;
  const findings = fallbackFindings(gathered.issues, gathered.pages, researchSubjectWords(ctx.run, step));
  let summary = gathered.issues.length === 0
    ? `No related issues found for "${step.title}".`
    : `Found ${countOf(gathered.issues.length, 'related issue')}: ${gathered.issues
        .slice(0, 5)
        .map((issue) => `${issue.key} ${issue.summary}`.trim())
        .join('; ')}.`;
  if (gathered.pages.length > 0) {
    summary += ` ${countOf(gathered.pages.length, 'Confluence page')}: ${gathered.pages
      .slice(0, 5)
      .map((page) => page.title)
      .filter(Boolean)
      .join('; ')}.`;
  }

  /** @type {Record<string, any>} */
  let output = {
    workerType: 'research',
    jql: gathered.jql,
    cql: gathered.cql,
    confluence: gathered.confluence,
    count: gathered.issues.length,
    pageCount: gathered.pages.length,
    // Assignee and component stay off the stored issue list. The hint
    // below is the only extra key, and only when a person was named.
    issues: gathered.issues.map(issueWithoutRoutingFields),
    pages: gathered.pages,
    findings,
    gaps: [],
    summary,
    generator: 'fallback',
    model: null,
  };

  const llm = await completeText(
    {
      system: SYSTEM_PROMPT,
      user: researchUserPrompt(step, ctx.run, gathered),
      maxTokens: 1024,
      // Run budget meter. Not `brief.budget`, which caps tool calls.
      meter: ctx.modelMeter,
    },
    ctx.llm,
  );
  noteFallback(ctx, 'research', llm);
  if (llm.ok) {
    const data = parseModelJson(llm.text);
    if (data) {
      // Cited keys keep the model's explanation. Every other retrieved
      // source stays in the comment, so the model cannot hide a page or an
      // issue. Keys that were not retrieved never get in.
      const accepted = acceptFindings(data.findings, gathered.issues, gathered.pages);
      const cited = new Set(accepted.map((finding) => finding.key));
      const uncited = output.findings.filter((finding) => !cited.has(finding.key));
      const modelSummary = clip(data.summary, 1200);
      output = {
        ...output,
        summary: modelSummary || output.summary,
        findings: [...accepted, ...uncited].slice(0, 8),
        gaps: stringList(data.gaps, 5, 300),
        generator: 'llm',
        model: llm.model ?? null,
        usage: llm.usage ?? null,
      };
    }
  }

  // After the model pass, so a model JSON object cannot supply this field.
  // The same search result produces the same hint on a retry. Nothing here
  // assigns the issue or adds an effect.
  const routingHint = routingHintFromIssues(gathered.issues);
  if (routingHint) {
    output.routingHint = routingHint;
  }

  const bodyText = renderResearchText(output);
  return {
    output,
    effects: commentEffect(step, bodyText, renderResearchAdf(output), 'research-comment'),
  };
}

/**
 * @param {string} summary
 * @param {string} description
 * @param {string} context
 * @param {string[]} criteria
 * @returns {string}
 */
function legacySpecMarkdown(summary, description, context, criteria) {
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
  return lines.join('\n');
}

/**
 * @param {Record<string, any>} output
 * @returns {string}
 */
function specMarkdown(output) {
  const lines = [`# ${output.summary}`, ''];
  if (output.problem) {
    lines.push(output.problem, '');
  }
  if (output.proposal) {
    lines.push('## Proposal', output.proposal, '');
  }
  if (output.context) {
    lines.push('## Context', output.context, '');
  }
  if (output.acceptanceCriteria.length > 0) {
    lines.push('## Acceptance criteria');
    for (const item of output.acceptanceCriteria) {
      lines.push(`- ${item}`);
    }
    lines.push('');
  }
  if (output.outOfScope.length > 0) {
    lines.push('## Out of scope');
    for (const item of output.outOfScope) {
      lines.push(`- ${item}`);
    }
    lines.push('');
  }
  if (output.openQuestions.length > 0) {
    lines.push('## Open questions');
    for (const item of output.openQuestions) {
      lines.push(`- ${item}`);
    }
  }
  return lines.join('\n').trim();
}

/**
 * @param {Record<string, any>} output
 * @returns {object}
 */
function renderSpecAdf(output) {
  /** @type {object[]} */
  const blocks = [heading(2, output.summary)];
  if (output.problem) {
    blocks.push(paragraph([textNode(output.problem)]));
  }
  if (output.proposal) {
    blocks.push(heading(3, 'Proposal'));
    blocks.push(paragraph([textNode(output.proposal)]));
  }
  if (output.context) {
    blocks.push(heading(3, 'Context'));
    blocks.push(paragraph([textNode(output.context)]));
  }
  if (output.acceptanceCriteria.length > 0) {
    blocks.push(heading(3, 'Acceptance criteria'));
    blocks.push(bulletList(output.acceptanceCriteria.map((item) => [textNode(item)])));
  }
  if (output.outOfScope.length > 0) {
    blocks.push(heading(3, 'Out of scope'));
    blocks.push(bulletList(output.outOfScope.map((item) => [textNode(item)])));
  }
  if (output.openQuestions.length > 0) {
    blocks.push(heading(3, 'Open questions'));
    blocks.push(bulletList(output.openQuestions.map((item) => [textNode(item)])));
  }
  blocks.push(paragraph([textNode(sourceLine(output))]));
  return doc(blocks);
}

/**
 * @param {unknown} raw
 * @returns {string[]}
 */
function criteriaOf(raw) {
  if (Array.isArray(raw)) {
    return raw.map((item) => clip(String(item), 300)).filter(Boolean);
  }
  if (typeof raw === 'string' && raw.length > 0) {
    return [clip(raw, 300)];
  }
  return [];
}

/**
 * Plan criteria stay even when the model omits them or replaces them.
 *
 * @param {string[]} planCriteria
 * @param {string[]} modelCriteria
 * @returns {string[]}
 */
function unionCriteria(planCriteria, modelCriteria) {
  const seen = new Set();
  /** @type {string[]} */
  const merged = [];
  for (const item of [...planCriteria, ...modelCriteria]) {
    if (!item || seen.has(item)) {
      continue;
    }
    seen.add(item);
    merged.push(item);
    if (merged.length >= 12) {
      break;
    }
  }
  return merged;
}

/**
 * Acceptance criteria for one draft-spec step, without a model.
 *
 * The step's own rule sentences come first: "A partial refund cannot
 * exceed the captured amount" for the refund API, "One ledger line per
 * successful refund" for the ledger rule. Then the Epic's rules, the one
 * closest to this step first. A line that says what a chosen line already
 * says (`sameRule`) is skipped.
 *
 * Before, both PAY-1 specs listed the Epic's rules in the Epic's order,
 * so both opened with "Refunds are idempotent on the payment id…" and the
 * run summary showed the same "First:" line twice (live, development
 * 5.45.0). Each spec now opens with its own step.
 *
 * The run goal is not a criterion. On PAY-103 (run f70cb77e, development
 * 5.46.0) the goal "Refunds are idempotent on the payment id, with one
 * ledger line and a webhook that keeps the original line." was listed as
 * criterion 2, and the Epic's "A refund is idempotent on the payment id."
 * as criterion 3: the same rule twice, and the goal read as a test. A
 * line that is the whole goal is skipped. It is kept only when no other
 * line is left, so a spec with nothing else still names what it is for.
 * Two lines that differ only in "refund"/"refunds" count as one rule.
 *
 * The agent sometimes copies a recalled decision into the step input
 * itself, with a label of its own: "Constraint: Applied decision — Refunds
 * are idempotent …" (PAY, run 1508d612) or "Constraint: An invoice CSV
 * export only lists accounts …" (TMG-5, run 88735d8c, development 5.58.0),
 * which became criterion 1 with its label. The label is not part of the
 * rule (`stripAgentLabel`), and a line that says what a recalled decision
 * says is left out: the decision is already in the Context section, the
 * same rule as for the recall lines plan-split adds.
 *
 * @param {string} ownText The step's input text, or '' when the plan gave none.
 * @param {string[]} epicRules Rule sentences of the Epic, in the Epic's order.
 * @param {string} stepText Step title and description, to rank the Epic rules.
 * @param {number} max
 * @param {string} [goal] The run goal, without the agent's instruction.
 * @param {string[]} [decisions] Texts of the decisions recalled for this step.
 * @returns {string[]}
 */
export function stepCriteria(ownText, epicRules, stepText, max = 3, goal = '', decisions = []) {
  const decided = decisions
    .flatMap((text) => String(text || '').split(/(?<=[.!?])\s+/))
    .map(ruleKey)
    .filter(Boolean);
  // `rulesOnly`: a step input with no rule in it ("POST /refunds.") adds
  // nothing here. Its words still rank the Epic rules below.
  const own = (ownText ? goalRequirements(ownText, max + decided.length, { rulesOnly: true }) : [])
    .map(stripAgentLabel)
    .filter((sentence) => sentence && !decided.includes(ruleKey(sentence)));
  // relevantRequirements sorts by score before it cuts to k and then puts
  // the cut back in goal order, so growing k walks the list best first.
  /** @type {string[]} */
  const ranked = [];
  for (let k = 1; k <= epicRules.length; k += 1) {
    for (const sentence of relevantRequirements(epicRules, stepText, k)) {
      if (!ranked.includes(sentence)) ranked.push(sentence);
    }
  }
  /** @type {string[]} */
  const chosen = [];
  /** @type {string[]} */
  const goalLines = [];
  for (const sentence of [...own, ...ranked]) {
    if (chosen.length >= max) break;
    if (isWholeGoal(sentence, goal)) {
      goalLines.push(sentence);
      continue;
    }
    if (chosen.some((other) => other === sentence || sameRule(singular(other), singular(sentence)))) continue;
    chosen.push(sentence);
  }
  return chosen.length > 0 ? chosen : goalLines.slice(0, Math.min(1, max));
}

/**
 * Labels the agent puts before a rule it copied into a step input. Only at
 * the start of a line, and repeated ("Constraint: Applied decision — ").
 * "Note" is the label it used on TMG-1 on development 5.71.0 (2026-12-10);
 * `JQL_AGENT_TAIL` in sources.js lists the same words. A plain hyphen
 * after "Note" only counts with a space before it ("Note - …"), so a rule
 * that starts "Note-taking …" keeps its first word.
 *
 * @constant {RegExp}
 */
const AGENT_LABEL = /^\s*(?:(?:constraints?|applied decision|recorded decision|decision|requirement|rule)\s*(?::|—|–|-)|notes?\s*(?::|—|–|\s-))\s*/i;

/**
 * @param {string} sentence
 * @returns {string}
 */
export function stripAgentLabel(sentence) {
  let text = String(sentence || '');
  for (let guard = 0; guard < 3 && AGENT_LABEL.test(text); guard += 1) {
    text = text.replace(AGENT_LABEL, '');
  }
  text = text.trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

/**
 * One rule for comparing a criterion with a decision sentence: no label,
 * case, spacing, closing punctuation or plural "s".
 *
 * @param {string} sentence
 * @returns {string}
 */
function ruleKey(sentence) {
  return singular(stripAgentLabel(sentence))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s.!?;:,]+$/, '')
    .trim();
}

/**
 * True when a criterion line is the run goal itself. `goalRequirements`
 * may cut a long sentence with "…", so a cut line matches the goal's start.
 *
 * @param {string} sentence
 * @param {string} goal
 * @returns {boolean}
 */
function isWholeGoal(sentence, goal) {
  const flat = (/** @type {string} */ text) => String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.!?;:,]+$/, '')
    .toLowerCase();
  const line = flat(sentence);
  const whole = flat(stripPlaybookName(goal).goal);
  if (!line || !whole) return false;
  if (line === whole) return true;
  return line.endsWith('…') && line.length > 40 && whole.startsWith(line.slice(0, -1).trimEnd());
}

/**
 * "Refunds are idempotent" and "A refund is idempotent" say one rule. Only
 * for comparing; the spec shows each line as written.
 *
 * @param {string} text
 * @returns {string}
 */
function singular(text) {
  return String(text || '').replace(/\b(\p{L}{3,})s\b/gu, '$1');
}

/**
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<{output: object, effects: Array<object>}>}
 */
export async function composeDraft(step, ctx) {
  const input = asRecord(step.input);
  const summary = typeof input.summary === 'string' && input.summary.length > 0
    ? input.summary
    : step.title;
  // The stored goal can open with the agent's own instruction ("Plan and
  // run this Epic: …"). The spec said "for the goal: Plan and run this
  // Epic: Ship …" and could list that line as a criterion. The checklist
  // procedure strips it the same way.
  const goal = stripInstruction(ctx.run?.goal ?? '');
  // What the plan wrote for this step, and nothing else. The fallback
  // sentence below quotes the goal, so it is not the step's own text.
  // Recall lines the planner appended ("Memory <id> (confidence …, scope
  // …): …") are not the step's own text either: a recalled decision goes
  // to the Context section in plain words, never to the criteria.
  const ownText = typeof input.description === 'string' && input.description.length > 0
    ? splitRecallLines(input.description).text
    : typeof step.input === 'string' && step.input.trim().length > 0
      ? splitRecallLines(step.input).text
      : '';
  const decisions = [
    ...recalledDecisions(step.input),
    ...(typeof input.description === 'string' ? splitRecallLines(input.description).decisions : []),
  ];
  const decisionText = [...new Set(decisions)]
    .map((text) => `Decision recorded for this project: ${text}`)
    .join(' ');
  const description = ownText || `Implement "${step.title}" for the goal: ${stripPlaybookName(goal).goal}`;
  const planCriteria = criteriaOf(
    input.acceptanceCriteria ?? input.acceptance ?? input.criteria,
  );
  // Without plan criteria, the spec takes its acceptance criteria from the
  // rule sentences of the Epic goal that match this step. Before, a spec
  // with no model and no plan criteria was only the step input repeated.
  const epic = planCriteria.length > 0 ? null : await loadEpic(ctx);
  const goalCriteria = planCriteria.length > 0
    ? []
    // Three is enough to make the spec concrete. Each line is stored on the
    // step output, in the markdown and in the comment effect, so more lines
    // cost KVS bytes on every later read of the run.
    // The Epic description joins the goal when the worker could read it:
    // the agent often passes only a paraphrase as the goal.
    : stepCriteria(
      ownText,
      goalRequirements(requirementText(goal, epic?.description)),
      `${step.title} ${description}`,
      3,
      goal,
      decisions,
    );
  const criteria = planCriteria.length > 0 ? planCriteria : goalCriteria;
  const context = [typeof input.context === 'string' ? input.context : '', decisionText]
    .filter(Boolean)
    .join('\n');
  const upstream = await loadUpstream(step, ctx);
  const killCheckpoint = beginFaultCheckpoint(ctx, 'after-evidence');
  if (killCheckpoint) await killCheckpoint;
  const markdown = legacySpecMarkdown(summary, description, context, criteria);

  /** @type {Record<string, any>} */
  let output = {
    workerType: 'draft-spec',
    summary,
    description: markdown,
    problem: '',
    proposal: description,
    acceptanceCriteria: criteria,
    outOfScope: [],
    openQuestions: [],
    context,
    upstreamStepIds: upstream.map((prior) => prior.stepId),
    generator: 'fallback',
    model: null,
  };

  const llm = await completeText(
    {
      system: SYSTEM_PROMPT,
      // The model reads the same plain decision line as the spec, not the
      // memory id and confidence it could copy into a criterion.
      user: draftUserPrompt(
        typeof step.input === 'string' && decisionText
          ? { ...step, input: [ownText, decisionText].filter(Boolean).join('\n') }
          : step,
        ctx.run,
        upstream,
      ),
      maxTokens: 1400,
      // Run budget meter. Not `brief.budget`, which caps tool calls.
      meter: ctx.modelMeter,
    },
    ctx.llm,
  );
  noteFallback(ctx, 'draft-spec', llm);
  if (llm.ok) {
    const data = parseModelJson(llm.text);
    const problem = data ? clip(data.problem, 800) : '';
    const proposal = data ? clip(data.proposal, 1200) : '';
    if (data && (problem || proposal)) {
      const next = {
        ...output,
        summary: clip(data.summary, 200) || summary,
        problem,
        proposal,
        acceptanceCriteria: unionCriteria(planCriteria, stringList(data.acceptanceCriteria, 8, 300)),
        outOfScope: stringList(data.outOfScope, 6, 240),
        openQuestions: stringList(data.openQuestions, 6, 240),
        generator: 'llm',
        model: llm.model ?? null,
        usage: llm.usage ?? null,
      };
      next.description = specMarkdown(next);
      output = next;
    }
  }

  // bodyText matches output.description. The draft-spec tests compare them.
  // The source line lives in the ADF document only.
  return {
    output,
    effects: commentEffect(
      step,
      output.description,
      renderSpecAdf(output),
      'draft-spec-comment',
    ),
  };
}

/**
 * @param {Record<string, any>} output
 * @returns {string}
 */
function renderDepsText(output) {
  const lines = ['Dependencies', '', output.summary];
  if (output.risks.length > 0) {
    lines.push('', 'Risks:');
    for (const risk of output.risks) {
      const who = risk.key ? `${risk.key} ${risk.summary}`.trim() : 'General';
      const status = risk.status ? ` (${risk.status})` : '';
      lines.push(`- ${who}${status}: ${risk.risk}`);
    }
  }
  lines.push('', sourceLine(output));
  return lines.join('\n');
}

/**
 * @param {Record<string, any>} output
 * @returns {object}
 */
function renderDepsAdf(output) {
  /** @type {object[]} */
  const blocks = [
    heading(2, 'Dependencies'),
    paragraph([textNode(output.summary)]),
  ];
  if (output.risks.length > 0) {
    blocks.push(heading(3, 'Risks'));
    blocks.push(bulletList(output.risks.map((risk) => {
      const label = risk.key || 'General';
      const detail = [
        risk.summary ? ` ${risk.summary}` : '',
        risk.status ? ` (${risk.status})` : '',
        risk.risk ? `: ${risk.risk}` : '',
      ].join('');
      return [textNode(label, risk.key ? [{ type: 'code' }] : undefined), textNode(detail)];
    })));
  }
  blocks.push(paragraph([textNode(sourceLine(output))]));
  return doc(blocks);
}

/**
 * What an open link means for the checked issue, read from the Jira link
 * phrase. `simplifyLinks` stores the phrase as seen from the checked issue:
 * "is blocked by" means the other issue blocks it.
 *
 * - `blocker`: the other issue has to finish first.
 * - `downstream`: the other issue waits on the checked one.
 * - `related`: any other phrase ("relates to", "duplicates", "clones").
 *
 * @param {{type?: string}} link
 * @returns {'blocker'|'downstream'|'related'}
 */
export function linkRole(link) {
  const phrase = String(link?.type || '').toLowerCase();
  if (/\bis blocked by\b|\bdepends on\b|\bis caused by\b|\brequires\b/.test(phrase)) return 'blocker';
  if (/\bblocks\b|\bis depended on by\b|\bcauses\b|\bis required by\b/.test(phrase)) return 'downstream';
  return 'related';
}

/**
 * @param {{key: string, status?: string, type?: string}} link
 * @param {'blocker'|'downstream'|'related'} role
 * @param {string} issueKey
 * @returns {string}
 */
function linkRisk(link, role, issueKey) {
  // The status is not repeated: the comment prints it next to the key.
  // Each risk is stored on the step output, so a shorter line is fewer KVS
  // bytes on every later read of the run.
  const phrase = link.type ? ` (${link.type})` : '';
  if (role === 'blocker') return `Blocks ${issueKey}${phrase}. Finish it first.`;
  if (role === 'downstream') return `Waits on ${issueKey}${phrase}.`;
  return `Related${phrase}, not blocking.`;
}

/** An issue key written in plan text: "PAY-21". */
const ISSUE_KEY_IN_TEXT = /\b[A-Z][A-Z0-9_]+-\d+\b/g;

/**
 * Words of a check-deps step that say nothing about its subject. "Check the
 * payment capture dependency" is about "capture", not about "check" or
 * "dependency".
 *
 * @constant {ReadonlySet<string>}
 */
const DEPS_FILLER = new Set([
  'check', 'checks', 'verify', 'confirm', 'find', 'list', 'review', 'name', 'look',
  'dependency', 'dependencies', 'depend', 'depends', 'blocker', 'blockers', 'blocking',
  'block', 'blocks', 'blocked', 'issue', 'issues', 'link', 'links', 'linked', 'ticket',
  'bug', 'bugs', 'step', 'this', 'that', 'with', 'from', 'into', 'must', 'should',
  'require', 'requires', 'required', 'unknown', 'whether', 'still', 'open', 'done',
  'epic', 'there', 'what', 'which', 'have', 'been', 'when', 'then', 'they', 'them',
  // Words about the work itself, not its subject: "Check implementation
  // dependencies" names no subject, and "None of them mentions
  // implementation" would be noise.
  'implementation', 'implement', 'implemented', 'work', 'task', 'tasks', 'plan',
  'spec', 'specs', 'release', 'delivery', 'change', 'changes', 'item', 'items',
  'related', 'other', 'upstream', 'downstream', 'external', 'internal', 'team',
]);

/**
 * "captured" and "capture" are one word here, and so are "refunds" and
 * "refund". Only for comparing; the text shows the word as written.
 *
 * @param {string} word
 * @returns {string}
 */
function depsStem(word) {
  return word.replace(/(ing|ed|es|s|e)$/, '');
}

/**
 * Lower-case words longer than three letters, in order, without filler.
 *
 * @param {unknown} text
 * @returns {string[]}
 */
function depsWords(text) {
  return (String(text || '').toLowerCase().match(/\p{L}[\p{L}\p{N}]*/gu) || [])
    .filter((word) => word.length > 3 && !DEPS_FILLER.has(word));
}

/**
 * The first issue key the step's own text names, inside the run's project.
 * `input.issueKey` is read by the caller first. This covers a plan that
 * wrote the key in the step input or title ("Check the unknown dependency
 * in PAY-21") instead of the field.
 *
 * @param {import('../store/types.js').Step} step
 * @param {string|undefined} projectKey
 * @returns {string}
 */
function keyNamedByStep(step, projectKey) {
  const input = asRecord(step.input);
  const texts = [
    typeof step.input === 'string' ? step.input : '',
    typeof input.description === 'string' ? input.description : '',
    typeof step.title === 'string' ? step.title : '',
  ];
  for (const text of texts) {
    for (const key of text.match(ISSUE_KEY_IN_TEXT) || []) {
      if (inProject(key, projectKey)) return key;
    }
  }
  return '';
}

/**
 * What this check-deps step is about, in its own words, and whether a
 * linked issue mentions it.
 *
 * Two check-deps steps on one Epic read the same links. Before, both
 * printed "1 linked issue on PAY-1; 1 not done, 0 blocking." word for word
 * (live, PAY-1, development 5.45.0), so the second step looked like a copy.
 * The words come from the step title, then its input. Words the run goal
 * already uses ("payment", "refunds") are left out: every step shares
 * them, so they do not say what this step checks.
 *
 * A step whose title names no subject of its own ("Check the unknown
 * dependency in PAY-21", the lead's follow-up) still gets a last sentence
 * when the issue has no links: that is what the step checked. Before,
 * PAY-110 read only "No linked issues on PAY-21." (run f70cb77e,
 * development 5.46.0).
 *
 * @param {import('../store/types.js').Step} step
 * @param {unknown} goal
 * @param {Array<{key: string, summary?: string}>} links
 * @returns {string} One sentence, or '' when the step names no subject
 *   and the issue has links (the count sentence already says it all).
 */
export function depsFocus(step, goal, links) {
  const goalStems = new Set(depsWords(stripPlaybookName(stripInstruction(String(goal || ''))).goal).map(depsStem));
  const own = (/** @type {unknown} */ text) => depsWords(text).filter((word) => !goalStems.has(depsStem(word)));
  const input = asRecord(step.input);
  const inputText = typeof step.input === 'string' ? step.input : input.description;
  const titleWords = own(step.title);
  const allWords = [...titleWords, ...own(inputText)];
  /** @type {string[]} */
  const shown = [];
  const seen = new Set();
  for (const word of titleWords.length > 0 ? titleWords : allWords) {
    const stem = depsStem(word);
    if (seen.has(stem)) continue;
    seen.add(stem);
    shown.push(word);
    if (shown.length >= 2) break;
  }
  if (shown.length === 0) {
    if (links.length > 0) return '';
    // Only what an empty link list proves: Jira records no issue this one
    // waits on, not that nothing blocks the work outside Jira. Never the
    // words "unknown dependency": the lead (`leadLoop`) reads them in a
    // step summary as a new finding and would spawn the same check again.
    return 'No dependency is recorded for it in Jira yet.';
  }
  const stems = new Set(allWords.map(depsStem));
  for (const link of links) {
    const hit = depsWords(link.summary).find((word) => stems.has(depsStem(word)));
    if (hit) return `${link.key} mentions "${hit}".`;
  }
  const quoted = shown.map((word) => `"${word}"`).join(' or ');
  return links.length === 0
    ? `Nothing linked blocks ${quoted}.`
    : `None of them mentions ${quoted}.`;
}

/**
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<{output: object, effects: Array<object>}>}
 */
export async function composeDeps(step, ctx) {
  const input = asRecord(step.input);
  // The Epic carries the dependencies a plan cares about. The step's own
  // child issue was created a moment ago by this run, so it has no links
  // yet: checking it always answered "No linked issues". The child key is
  // only a last resort when the run has no Epic. A key from the step
  // input is used only inside the run's project: this read runs as the
  // app, so another project's key would report issues the person who
  // planned the run may not be allowed to see (worker/projectScope).
  const issueKey = inProject(input.issueKey, ctx.run?.projectKey)
    ? input.issueKey
    : keyNamedByStep(step, ctx.run?.projectKey) || ctx.run?.epicKey || step.childIssueKey;
  const links = normalizeLinks(await ctx.jira.getIssueLinks(issueKey));
  const killCheckpoint = beginFaultCheckpoint(ctx, 'after-evidence');
  if (killCheckpoint) await killCheckpoint;
  const doneStatuses = new Set(
    Array.isArray(input.doneStatuses)
      ? input.doneStatuses.map((status) => String(status).toLowerCase())
      : ['done', 'closed', 'resolved', 'complete'],
  );
  // `blockers` keeps its stored meaning (every link that is not done), so
  // older runs and the sub-agent schema read the same key.
  const blockers = links.filter(
    (link) => !doneStatuses.has(String(link.status).toLowerCase()),
  );
  const blocking = blockers.filter((link) => linkRole(link) === 'blocker');
  const counted = links.length === 0
    ? `No linked issues on ${issueKey}.`
    : `${countOf(links.length, 'linked issue')} on ${issueKey}; ${blockers.length} not done, ${blocking.length} blocking.`;
  // The count is the same for every step that checks this issue. The
  // focus sentence is this step's own: what it checks for, and whether a
  // link mentions it.
  const focus = depsFocus(step, ctx.run?.goal, links);
  const summary = focus ? `${counted} ${focus}` : counted;
  // Blockers first, then work that waits on this issue, then the rest.
  const order = { blocker: 0, downstream: 1, related: 2 };
  const fallbackRisks = blockers
    .map((link, index) => ({ link, index, role: linkRole(link) }))
    .sort((a, b) => order[a.role] - order[b.role] || a.index - b.index)
    .map(({ link, role }) => ({
      key: link.key,
      summary: link.summary,
      status: link.status,
      risk: linkRisk(link, role, issueKey),
    }));

  /** @type {Record<string, any>} */
  let output = {
    workerType: 'check-deps',
    issueKey,
    count: links.length,
    links,
    blockers,
    risks: fallbackRisks,
    summary,
    generator: 'fallback',
    model: null,
  };

  const llm = await completeText(
    {
      system: SYSTEM_PROMPT,
      user: depsUserPrompt(step, ctx.run, issueKey, links),
      maxTokens: 800,
      // Run budget meter. Not `brief.budget`, which caps tool calls.
      meter: ctx.modelMeter,
    },
    ctx.llm,
  );
  noteFallback(ctx, 'check-deps', llm);
  if (llm.ok) {
    const data = parseModelJson(llm.text);
    if (data) {
      const risks = acceptRisks(data.risks, links);
      const modelSummary = clip(data.summary, 800);
      output = {
        ...output,
        // Keep the deterministic sentence so "N not done" stays visible, then
        // the model's explanation.
        summary: modelSummary ? `${summary} ${modelSummary}` : summary,
        risks: risks.length > 0 ? risks : fallbackRisks,
        generator: 'llm',
        model: llm.model ?? null,
        usage: llm.usage ?? null,
      };
    }
  }

  return {
    output,
    effects: commentEffect(step, renderDepsText(output), renderDepsAdf(output), 'check-deps-comment'),
  };
}

/**
 * Same test as `isApprovalGate` in run/approval.js. That module pulls in
 * the blast preview and lessons, which this worker module does not need.
 *
 * @param {{workerType?: string}} step
 * @returns {boolean}
 */
function isApprovalGate(step) {
  return step?.workerType === 'approval';
}

/**
 * @param {import('../store/types.js').Step} step
 * @returns {string}
 */
function summarizeStepOutput(step) {
  // An approval gate has no worker output. Its line said "completed", and
  // the lead line counted it as work.
  if (isApprovalGate(step)) return `- ${step.title}: approved.`;
  return `- ${step.title}: ${stepGist(step, 180)}`;
}

/**
 * Decisions already stored on completed steps. Unknown types stay `decision`,
 * matching the MVP collector WP6 tests rely on.
 *
 * @param {Array<import('../store/types.js').Step>} steps
 * @returns {Array<{text: string, type: string}>}
 */
function collectDecisions(steps) {
  const seen = new Set();
  /** @type {Array<{text: string, type: string}>} */
  const decisions = [];
  for (const step of steps) {
    const output = asRecord(step.output);
    const raw = Array.isArray(output.decisions) ? output.decisions : [];
    for (const item of raw) {
      const record = typeof item === 'string' ? { text: item } : asRecord(item);
      const text = clip(String(record.text ?? ''), 500);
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
 * Lessons the model proposed. A missing or unknown type is dropped, not
 * coerced: model text must not become a stored decision by default.
 *
 * @param {unknown} raw
 * @param {string} defaultType
 * @returns {Array<{text: string, type: string}>}
 */
function modelMemory(raw, defaultType) {
  if (!Array.isArray(raw)) {
    return [];
  }
  /** @type {Array<{text: string, type: string}>} */
  const items = [];
  for (const entry of raw) {
    const record = typeof entry === 'string' ? { text: entry, type: defaultType } : asRecord(entry);
    const text = clip(typeof record.text === 'string' ? record.text : '', 500);
    const type = typeof entry === 'string'
      ? defaultType
      : MEMORY_TYPES.includes(record.type)
        ? record.type
        : '';
    if (!text || !type) {
      continue;
    }
    items.push({ text, type });
    if (items.length >= 8) {
      break;
    }
  }
  return items;
}

/**
 * @param {Array<{text: string, type: string}>} existing
 * @param {Array<{text: string, type: string}>} extra
 * @returns {Array<{text: string, type: string}>}
 */
function mergeMemory(existing, extra) {
  const seen = new Set(existing.map((item) => item.text));
  const merged = [...existing];
  for (const item of extra) {
    if (seen.has(item.text)) {
      continue;
    }
    seen.add(item.text);
    merged.push(item);
    if (merged.length >= 16) {
      break;
    }
  }
  return merged;
}

/**
 * @param {Record<string, any>} output
 * @returns {object}
 */
function renderSummaryAdf(output) {
  /** @type {object[]} */
  const blocks = [
    heading(2, 'Run summary'),
    paragraph([textNode(output.summary)]),
  ];
  const decisions = output.decisions.filter((item) => item.type === 'decision');
  const lessons = output.decisions.filter((item) => item.type === 'lesson' || item.type === 'fact');
  if (decisions.length > 0) {
    blocks.push(heading(3, 'Decisions'));
    blocks.push(bulletList(decisions.map((item) => [textNode(item.text)])));
  }
  if (lessons.length > 0) {
    blocks.push(heading(3, 'Lessons'));
    blocks.push(bulletList(lessons.map((item) => [
      textNode(item.type === 'fact' ? `[fact] ${item.text}` : item.text),
    ])));
  }
  blocks.push(paragraph([textNode(sourceLine(output))]));
  return doc(blocks);
}

/**
 * @param {import('../store/types.js').Step} step
 * @param {any} ctx
 * @returns {Promise<{output: object, effects: Array<object>}>}
 */
export async function composeSummary(step, ctx) {
  const steps = await ctx.store.listSteps(ctx.run.runId);
  const killCheckpoint = beginFaultCheckpoint(ctx, 'after-evidence');
  if (killCheckpoint) await killCheckpoint;
  const completed = steps.filter(
    (candidate) => candidate.status === 'done' && candidate.stepId !== step.stepId,
  );
  const collected = collectDecisions(completed);
  // The Epic's own title when the worker read it. Otherwise the first goal
  // sentence that is not a greeting: a support ticket that opens with
  // "Hey Support Team," must not name the run "Hey Support Team,".
  // The stored goal can open with the starter's instruction. Without the
  // Epic read, the run was named "Plan and run this Epic: Ship payment
  // refunds" (live, PAY-1, development 5.45.0). The instruction is removed
  // first, so the name is the Epic title the person typed after it.
  const epic = await loadEpic(ctx);
  const headline = clip(epic?.summary || '', 160)
    || goalHeadline(stripInstruction(ctx.run.goal ?? ''), 160);
  // Gates are listed, not counted: "completed 6 steps" for five pieces of
  // work and one approval overstated what the run did.
  const workCount = completed.filter((candidate) => !isApprovalGate(candidate)).length;
  const lead = completed.length === 0
    ? `Run "${headline}" finished with no completed steps.`
    : `Run "${headline}" completed ${countOf(workCount, 'step')}.`;
  const fallbackSummary = completed.length === 0
    ? lead
    : [lead, ...completed.map(summarizeStepOutput)].join('\n');

  /** @type {Record<string, any>} */
  let output = {
    workerType: 'summarize',
    summary: fallbackSummary,
    decisions: collected,
    lessons: collected.filter((item) => item.type === 'lesson'),
    stepCount: completed.length,
    completedAt: typeof ctx.now === 'function' ? ctx.now() : Date.now(),
    generator: 'fallback',
    model: null,
  };

  const llm = await completeText(
    {
      system: SYSTEM_PROMPT,
      user: summarizeUserPrompt(step, ctx.run, completed),
      maxTokens: 1000,
      // Run budget meter. Not `brief.budget`, which caps tool calls.
      meter: ctx.modelMeter,
    },
    ctx.llm,
  );
  noteFallback(ctx, 'summarize', llm);
  if (llm.ok) {
    const data = parseModelJson(llm.text);
    const modelSummary = data ? clip(data.summary, 1500) : '';
    if (data && modelSummary) {
      const extra = [
        ...modelMemory(data.lessons, 'lesson'),
        ...modelMemory(data.decisions, 'decision'),
      ];
      const decisions = mergeMemory(collected, extra);
      output = {
        ...output,
        // The lead line keeps "completed N steps" in run.summary. The
        // model text follows it. Step bullets stay so the Epic comment still
        // names the work.
        summary: [lead, '', modelSummary, '', ...completed.map(summarizeStepOutput)].join('\n'),
        decisions,
        lessons: decisions.filter((item) => item.type === 'lesson'),
        generator: 'llm',
        model: llm.model ?? null,
        usage: llm.usage ?? null,
      };
    }
  }

  const bodyText = `${output.summary}\n\n${sourceLine(output)}`;
  return {
    output,
    // No deferred comment. The automatic summarize step is not given a child
    // issue. WP6 posts the Epic "[Conductor memory]" comment from this output.
    // A planned summarize step that already has a child key gets the ADF too.
    effects: commentEffect(
      step,
      bodyText,
      renderSummaryAdf(output),
      'summarize-comment',
      { defer: false },
    ),
  };
}
