/**
 * Prompt text against the allowlists the app actually enforces (M3, 2026-11-29).
 *
 * The supervisor may call the action keys on `conductor-router` in manifest.yml.
 * A skill pack may name a Jira read only when `BRIEF_TOOLS` implements it.
 * Effect kinds are applied by the effect queue. A prompt must not tell the
 * model to call one. Names that are not an action, a brief tool, or an effect
 * kind (deleteIssue, setFields, startRun, the retired hello actions) fail
 * unless the sentence is a refusal.
 *
 * The numbered tool list in prompts/router.md has to be the whole router
 * action list. A stale count such as "five actions" fails even when the
 * list itself is complete, because that sentence tells the model to stop
 * early and leave replay-run and fork-run unused.
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

import { EFFECT_KINDS } from '../store/types.js';
import { parseSkillFile } from '../skills/library.js';
import { BRIEF_TOOLS } from '../skills/runSubAgent.js';

const root = new URL('../../', import.meta.url);

/**
 * Names a prompt must not teach the model. They are not action keys, not
 * brief tools, and not effect kinds. `startRun` is an internal function.
 * The others are writes the applier does not run, or the retired hello agent.
 *
 * @constant {ReadonlyArray<string>}
 */
const DENY = Object.freeze([
  'deleteIssue',
  'delete-issue',
  'setFields',
  'restoreFields',
  'add-comment',
  'fetch-comments',
  'searchConfluence',
  'requestJira',
  'editIssue',
  'assignIssue',
  'startRun',
]);

/** Bare English words that are also effect kinds. Only a backtick counts. */
const AMBIGUOUS = new Set(['comment', 'transition']);

const COUNT_WORDS = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
});

/**
 * @param {string} path
 * @returns {string}
 */
function read(path) {
  return readFileSync(new URL(path, root), 'utf8');
}

/**
 * @param {string} name
 * @returns {RegExp}
 */
function namePattern(name) {
  return new RegExp(`(?:^|[^A-Za-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^A-Za-z0-9]|$)`);
}

/**
 * @param {string} text
 * @param {string} name
 * @returns {boolean}
 */
function mentions(text, name) {
  if (AMBIGUOUS.has(name)) {
    return text.includes(`\`${name}\``);
  }
  return namePattern(name).test(text);
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function sentences(text) {
  return text.split(/\n|(?<=[.?!])\s+/);
}

/**
 * @param {string} sentence
 * @returns {boolean}
 */
function isRefusal(sentence) {
  return /\b(do not|don't|never|must not|cannot|can't|refuse|does not call|do nothing)\b/i.test(sentence);
}

/**
 * @param {string} sentence
 * @returns {boolean}
 */
function isCall(sentence) {
  return /\b(call|calls|enqueue|apply)\b/i.test(sentence);
}

/**
 * @param {string[]} manifestKeys
 * @param {string[]} manifestFunctions
 * @returns {Set<string>}
 */
function routerCallable(manifestKeys, manifestFunctions) {
  return new Set([...manifestKeys, ...manifestFunctions]);
}

/**
 * Problems in the supervisor prompt. Empty means the prompt stays inside
 * the router actions and does not instruct an effect or a denied name.
 *
 * @param {string} markdown
 * @param {{keys: string[], functions: string[], routerActions: string[]}} allow
 * @returns {string[]}
 */
function reviewRouter(markdown, allow) {
  /** @type {string[]} */
  const problems = [];
  const callable = routerCallable(allow.keys, allow.functions);
  const listed = [];
  for (const line of markdown.split('\n')) {
    const match = line.match(/^\d+\.\s+`([a-z0-9-]+)`/);
    if (match) listed.push(match[1]);
  }
  if (listed.join('\n') !== allow.routerActions.join('\n')) {
    problems.push(
      `numbered tools [${listed.join(', ')}] are not the router actions [${allow.routerActions.join(', ')}]`,
    );
  }
  const count = markdown.match(/only these ([a-z]+|\d+) actions/i);
  if (!count) {
    problems.push('router does not say "only these N actions"');
  } else {
    const parsed = /^\d+$/.test(count[1]) ? Number(count[1]) : COUNT_WORDS[count[1].toLowerCase()];
    if (parsed !== allow.routerActions.length) {
      problems.push(`"only these ${count[1]} actions" is not ${allow.routerActions.length}`);
    }
  }
  for (const sentence of sentences(markdown)) {
    if (!isCall(sentence) || isRefusal(sentence)) continue;
    for (const name of [...allow.keys, ...allow.functions, ...EFFECT_KINDS, ...BRIEF_TOOLS, ...DENY]) {
      if (!mentions(sentence, name)) continue;
      if (!callable.has(name)) {
        problems.push(`router tells the model to call ${name}`);
      }
    }
  }
  for (const sentence of sentences(markdown)) {
    if (isRefusal(sentence)) continue;
    for (const name of DENY) {
      if (mentions(sentence, name)) {
        problems.push(`router names ${name} outside a refusal`);
      }
    }
  }
  return problems;
}

/**
 * Problems in one skill pack. The frontmatter tool list is the brief.
 * The body may repeat those names. It may not add an action, an effect,
 * or a denied name except to refuse it.
 *
 * @param {{name: string, tools: string[], body: string}} pack
 * @param {Set<string>} actions
 * @returns {string[]}
 */
function reviewSkillPack(pack, actions) {
  /** @type {string[]} */
  const problems = [];
  const tools = new Set(pack.tools);
  for (const tool of pack.tools) {
    if (!BRIEF_TOOLS.includes(tool)) {
      problems.push(`${pack.name} lists ${tool}, which the brief gate does not run`);
    }
  }
  const allowedLine = pack.body.match(/Allowed tools:\s*([^\n.]+)/i);
  if (allowedLine) {
    const raw = allowedLine[1].trim().toLowerCase();
    if (raw === 'none' && pack.tools.length > 0) {
      problems.push(`${pack.name} says tools are none but lists ${pack.tools.join(', ')}`);
    }
    if (raw !== 'none' && raw !== pack.tools.join(', ').toLowerCase()) {
      problems.push(`${pack.name} body tools "${raw}" are not [${pack.tools.join(', ')}]`);
    }
  }
  const only = pack.body.match(/use only the ([A-Za-z0-9]+) tool/i);
  if (only && (pack.tools.length !== 1 || pack.tools[0] !== only[1])) {
    problems.push(`${pack.name} says only ${only[1]} but lists [${pack.tools.join(', ')}]`);
  }
  for (const sentence of sentences(pack.body)) {
    if (isRefusal(sentence)) continue;
    for (const name of [...actions, ...EFFECT_KINDS, ...DENY]) {
      if (BRIEF_TOOLS.includes(name)) continue;
      if (mentions(sentence, name)) {
        problems.push(`${pack.name} tells the model to use ${name}`);
      }
    }
    for (const tool of BRIEF_TOOLS) {
      if (!mentions(sentence, tool)) continue;
      if (!tools.has(tool)) {
        problems.push(`${pack.name} names ${tool} but the pack does not allow it`);
      }
    }
  }
  return problems;
}

/**
 * @returns {{keys: string[], functions: string[], routerActions: string[]}}
 */
function allowlistFromManifest() {
  const manifest = parse(read('manifest.yml'));
  const actions = manifest.modules.action;
  const router = manifest.modules['rovo:agent'].find((agent) => agent.key === 'conductor-router');
  return {
    keys: actions.map((action) => action.key),
    functions: actions.map((action) => action.function),
    routerActions: router.actions.slice(),
  };
}

test('the guarded Jira client implements exactly the brief tool list', () => {
  const source = read('src/skills/runSubAgent.js');
  const start = source.indexOf('function guardContext');
  const end = source.indexOf('function collectArtifacts');
  assert.ok(start > 0 && end > start);
  const methods = [...source.slice(start, end).matchAll(/async\s+([A-Za-z0-9]+)\s*\(/g)].map((match) => match[1]);
  assert.deepEqual(methods, [...BRIEF_TOOLS]);
  assert.deepEqual([...BRIEF_TOOLS], ['searchIssues', 'getIssueLinks']);
});

test('router.md names every router action and no extra call', () => {
  const allow = allowlistFromManifest();
  const problems = reviewRouter(read('prompts/router.md'), allow);
  assert.deepEqual(problems, []);
  assert.deepEqual(allow.routerActions, [
    'plan-split',
    'dispatch-run',
    'get-run-status',
    'recall-memory',
    'record-decision',
    'replay-run',
    'fork-run',
  ]);
});

test('skill packs stay inside the brief tool gate', () => {
  const allow = allowlistFromManifest();
  const actions = new Set(allow.keys);
  const files = readdirSync(new URL('skills/', root))
    .filter((name) => name.endsWith('.md'))
    .sort();
  assert.ok(files.length >= 6);
  /** @type {Set<string>} */
  const union = new Set();
  /** @type {string[]} */
  const problems = [];
  for (const file of files) {
    const pack = parseSkillFile(file, read(`skills/${file}`));
    for (const tool of pack.tools) union.add(tool);
    problems.push(...reviewSkillPack(pack, actions));
  }
  assert.deepEqual(problems, []);
  assert.deepEqual([...union].sort(), [...BRIEF_TOOLS].sort());
});

test('the playbook tool list is the router list and nothing outside the manifest', () => {
  const allow = allowlistFromManifest();
  const keys = new Set(allow.keys);
  for (const path of ['prompts/conductor-playbook/SKILL.md', 'prompts/conductor-tools/SKILL.md']) {
    const line = read(path).match(/^allowed-tools:\s*(.+)$/m);
    assert.ok(line, path);
    const tools = line[1].trim().split(/\s+/);
    for (const tool of tools) {
      assert.ok(keys.has(tool), `${path} names ${tool}`);
    }
    if (path.endsWith('conductor-playbook/SKILL.md')) {
      assert.deepEqual(tools, allow.routerActions);
    }
  }
});

test('a prompt that calls a name outside the allowlist fails this review', () => {
  const allow = allowlistFromManifest();
  const routerProblems = reviewRouter(
    '1. `plan-split`\nCall `deleteIssue` on the Epic.\nYou still call only these one actions.',
    { ...allow, routerActions: allow.routerActions },
  );
  assert.ok(routerProblems.some((problem) => problem.includes('deleteIssue')));
  assert.ok(routerProblems.some((problem) => problem.includes('numbered tools')));
  const skillProblems = reviewSkillPack({
    name: 'research',
    tools: ['searchIssues'],
    body: 'Use only the searchIssues tool. Then call setFields on the Epic.',
  }, new Set(allow.keys));
  assert.ok(skillProblems.some((problem) => problem.includes('setFields')));
  const refused = reviewSkillPack({
    name: 'research',
    tools: ['searchIssues'],
    body: 'Use only the searchIssues tool. Do not call setFields.',
  }, new Set(allow.keys));
  assert.deepEqual(refused, []);
});
