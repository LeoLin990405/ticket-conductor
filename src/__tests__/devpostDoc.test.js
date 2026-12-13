/**
 * Doc guard for docs/DEVPOST.md (M3, the 2026-11-27 item).
 *
 * The Devpost draft names Forge action keys and JavaScript functions.
 * A renamed action or a deleted export used to leave the draft describing
 * a module that was no longer there. This test reads the Markdown and
 * checks four things:
 *
 * - The Devpost section headings are present and each one has a body.
 *   The Try it section includes the production install link once.
 * - Only the allowlisted demo video and production Forge install URLs
 *   are present; arbitrary http URLs and `.atlassian.net` site hostnames
 *   remain forbidden.
 * - Every inline code span (the text between single backticks, not a
 *   fenced block) that is an action or module key, or a function name,
 *   exists in manifest.yml or under src/.
 * - The "What it does" sentence that says how many actions
 *   `conductor-router` may call names that agent's `actions` list from
 *   manifest.yml, in that order, and the count word matches the length.
 *   A leftover "five actions" fails even when `replay-run` and
 *   `fork-run` still appear later on the page. The same paragraph's
 *   "first N only" list has to be the handoff, tools, and MCP lists,
 *   and the keys that "stay on the supervisor" are the rest.
 *
 * The action lists are read with the `yaml` package, the same parser
 * scripts/gen-entity-schema.mjs and the architecture freeze test use.
 * It is a transitive dependency of the Forge CLI. This test does not
 * add a package and it does not import the app. Importing src/index.js
 * would load Forge.
 *
 * A key span is lowercase words joined by hyphens, such as `plan-split`
 * or `conductor-router`. It has to be a `key:` value in manifest.yml.
 * A function span is a camelCase identifier that starts with a lowercase
 * letter and contains a capital, such as `planSplit`. It has to be
 * exported from a file under src/, or be a manifest `function:` value
 * or function `key:`. Tests are not scanned, so a helper that exists
 * only in a test file does not count.
 *
 * Spans this test does not treat as keys: a repo path (`src/`,
 * `tests/simulation/budget.mjs`), a field with a dot, a status word
 * with no capital letter (`done`), an ALL_CAPS name (`CONDUCTOR_LLM`),
 * and anything with a space (`[Conductor plan]`). Scenario names
 * (`blast-undo`) and worker types (`draft-spec`) are hyphenated too.
 * The draft leaves them in prose, without backticks, because they are
 * not manifest keys. Backticking one fails this test on purpose.
 *
 * Export names for the backtick check are read as text from files
 * under src/. The router action list is the parsed manifest, not a
 * second scan of `key:` lines, so a key that belongs to another module
 * cannot satisfy the count.
 *
 * @module __tests__/devpostDoc
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));

/**
 * Headings a judge-facing Devpost form expects, plus the tagline and the
 * Try it block this draft adds. The match is the heading text, so a
 * renamed section fails before the body is considered.
 *
 * @constant {ReadonlyArray<string>}
 */
const REQUIRED_SECTIONS = Object.freeze([
  'Tagline',
  'Inspiration',
  'What it does',
  'How we built it',
  'Challenges',
  'Accomplishments',
  'What we learned',
  "What's next",
  'Built with',
  'Try it',
]);

/**
 * Action keys the frozen feature list has to keep naming. Dropping one
 * would let the draft describe a smaller app than manifest.yml. The
 * live `conductor-router` `actions` array is the source of truth; a
 * later test fails when this copy and that array disagree.
 *
 * @constant {ReadonlyArray<string>}
 */
const REQUIRED_ACTION_KEYS = Object.freeze([
  'plan-split',
  'dispatch-run',
  'get-run-status',
  'recall-memory',
  'record-decision',
  'replay-run',
  'fork-run',
]);

/**
 * English counts the Devpost is allowed to use in place of a digit.
 * "five actions" is 5. An unknown word fails the test instead of
 * being treated as zero.
 *
 * @constant {Readonly<Record<string, number>>}
 */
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
 * Functions the seven novelty items are built on. The draft has to name
 * each one in backticks so a prose-only rewrite cannot drop the code.
 *
 * @constant {ReadonlyArray<string>}
 */
const REQUIRED_FUNCTIONS = Object.freeze([
  'previewBlastRadius',
  'enqueueCompensations',
  'approveGate',
  'childIssueUpdated',
  'applyMemoriesToPlan',
  'scheduleFor',
  'injectFault',
  'replayRun',
  'forkRun',
]);

/**
 * The KVS budget file is the engineering point this draft has to keep.
 * A citation that is only a Markdown link would not be checked below,
 * so the draft names the path in backticks.
 *
 * @constant {string}
 */
const BUDGET_PATH = 'tests/simulation/budget.mjs';

/**
 * Prefix for the production install line in Try it, plus allowlisted
 * public submission URL prefixes allowed in DEVPOST.md.
 *
 * @constant {string}
 */
const INSTALL_LINK_PREFIX =
  'Install link: https://developer.atlassian.com/console/install/bbd7f9e4-8fb6-4ce8-a3c4-98713e48dafd?';
const ALLOWED_URLS = Object.freeze([
  'https://youtu.be/3auU3Jbpp2A',
  'https://developer.atlassian.com/console/install/bbd7f9e4-8fb6-4ce8-a3c4-98713e48dafd?',
]);

/**
 * Roots a backticked path is allowed to start with. A span that starts
 * with one of these and has no spaces is checked on disk.
 *
 * @constant {ReadonlyArray<string>}
 */
const PATH_ROOTS = Object.freeze([
  'src/',
  'docs/',
  'tests/',
  'skills/',
  'prompts/',
  'scripts/',
  'demo/',
  'spikes/',
]);

/**
 * @param {string} markdown
 * @returns {string}
 */
function withoutFences(markdown) {
  return markdown.replace(/```[\s\S]*?```/g, '');
}

/**
 * @param {string} markdown
 * @returns {string[]}
 */
function inlineCodeSpans(markdown) {
  return [...withoutFences(markdown).matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim());
}

/**
 * @param {string} markdown
 * @param {string} title
 * @returns {string}
 */
function sectionBody(markdown, title) {
  const heading = `## ${title}`;
  const start = markdown.indexOf(`\n${heading}\n`);
  assert.notEqual(start, -1, `missing heading ${heading}`);
  const rest = markdown.slice(start + heading.length + 1);
  const next = rest.search(/\n## /);
  return (next === -1 ? rest : rest.slice(0, next)).trim();
}

/**
 * @param {string} span
 * @returns {boolean}
 */
function isRepoPath(span) {
  if (span.includes(' ') || span.includes('..')) {
    return false;
  }
  return PATH_ROOTS.some((prefix) => span === prefix.slice(0, -1) || span.startsWith(prefix));
}

/**
 * Manifest key: `plan-split`, `conductor-router`, `run-panel`.
 * A scenario name is the same shape. The draft must not backtick those.
 *
 * @param {string} span
 * @returns {boolean}
 */
function isActionOrModuleKey(span) {
  return /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(span);
}

/**
 * camelCase function. `planSplit` matches. `done` has no capital.
 * `CONDUCTOR_LLM` starts with a capital, so it is not a function span.
 * `run.budget` has a dot. `draft-spec` has a hyphen and is a key span
 * instead, when it is backticked.
 *
 * @param {string} span
 * @returns {boolean}
 */
function isFunctionName(span) {
  return /^[a-z][A-Za-z0-9]*$/.test(span) && /[A-Z]/.test(span);
}

/**
 * @param {string} directory
 * @param {string[]} files
 * @returns {void}
 */
function collectJsFiles(directory, files) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__tests__') {
      continue;
    }
    const full = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full, files);
    } else if (entry.name.endsWith('.js')) {
      files.push(full);
    }
  }
}

/**
 * Names a file exports. `export { a as b }` records `b`, the name other
 * modules import. Comments and the `from` clause are not names.
 *
 * @param {string} source
 * @returns {Set<string>}
 */
function exportsIn(source) {
  /** @type {Set<string>} */
  const names = new Set();
  const patterns = [
    /export\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)/g,
    /export\s+(?:const|let|var|class)\s+([A-Za-z_][A-Za-z0-9_]*)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      names.add(match[1]);
    }
  }
  for (const match of source.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const cleaned = part.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim();
      if (!cleaned || cleaned.startsWith('from ')) {
        continue;
      }
      const alias = cleaned.match(/\bas\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/);
      const direct = cleaned.match(/^([A-Za-z_][A-Za-z0-9_]*)/);
      const name = alias ? alias[1] : direct && direct[1];
      if (name) {
        names.add(name);
      }
    }
  }
  return names;
}

/**
 * @returns {Set<string>}
 */
function exportedNames() {
  /** @type {string[]} */
  const files = [];
  collectJsFiles(join(root, 'src'), files);
  /** @type {Set<string>} */
  const names = new Set();
  for (const file of files) {
    for (const name of exportsIn(readFileSync(file, 'utf8'))) {
      names.add(name);
    }
  }
  return names;
}

/**
 * Every `key:` and `function:` in the Forge manifest. Action keys, module
 * keys, and function keys share those two fields. A queue name is not a
 * key, so `step-queue` is not in this set.
 *
 * @param {string} source
 * @returns {Set<string>}
 */
function manifestNames(source) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const match of source.matchAll(/^\s*-?\s*key:\s*([A-Za-z0-9-]+)\s*$/gm)) {
    names.add(match[1]);
  }
  for (const match of source.matchAll(/^\s*function:\s*([A-Za-z0-9]+)\s*$/gm)) {
    names.add(match[1]);
  }
  return names;
}

/**
 * Who may call which action keys. `conductor-router` is the supervisor.
 * `conductor-playbook` is its skill and must list the same keys.
 * `conductor-handoff`, `conductor-tools`, and `conductor-mcp` share a
 * shorter list. Descriptions and verbs are ignored.
 *
 * @param {string} source manifest.yml
 * @returns {{
 *   router: string[],
 *   playbook: string[],
 *   handoff: string[],
 *   tools: string[],
 *   mcp: string[],
 * }}
 */
function rovoActionLists(source) {
  const manifest = parse(source);
  const agents = manifest.modules['rovo:agent'];
  const skills = manifest.modules['rovo:skill'];
  const mcpModules = manifest.modules['rovo:mcp'];
  const router = agents.find((agent) => agent.key === 'conductor-router');
  const handoff = agents.find((agent) => agent.key === 'conductor-handoff');
  const playbook = skills.find((skill) => skill.key === 'conductor-playbook');
  const tools = skills.find((skill) => skill.key === 'conductor-tools');
  const mcp = mcpModules.find((entry) => entry.key === 'conductor-mcp');
  assert.ok(router && handoff && playbook && tools && mcp, 'manifest is missing a Rovo module');
  return {
    router: router.actions.slice(),
    playbook: playbook.dependencies.tools.slice(),
    handoff: handoff.actions.slice(),
    tools: tools.dependencies.tools.slice(),
    mcp: mcp.tools.slice(),
  };
}

/**
 * Turn "seven" or "7" into a number. An unknown word is undefined, and
 * the caller asserts that rather than treating it as zero.
 *
 * @param {string} word
 * @returns {number | undefined}
 */
function countWord(word) {
  const text = word.toLowerCase();
  if (/^\d+$/.test(text)) return Number(text);
  return COUNT_WORDS[text];
}

/**
 * One backticked key and the gap before the next one. The draft uses
 * an Oxford comma, so the gap is ", ", ", and ", or " and ". The gap
 * is optional so the last key still matches.
 *
 * @constant {string}
 */
const KEY_LIST = '(?:`[a-z0-9-]+`(?:,\\s*(?:and\\s+)?|\\s+and\\s+)?)+';

/**
 * Backticked keys in one comma-separated list. The text has to be only
 * that list, not a whole paragraph: the caller passes the capture
 * after the colon.
 *
 * @param {string} list
 * @returns {string[]}
 */
function keysInList(list) {
  return [...list.matchAll(/`([a-z0-9-]+)`/g)].map((match) => match[1]);
}

/**
 * "It may call seven actions: `plan-split`, ... and `fork-run`."
 * The count and the names are one claim. A count with no list, or a
 * list with no count, is not accepted.
 *
 * @param {string} section "What it does", or a fixture sentence
 * @returns {{count: number, names: string[]}}
 */
function statedRouterActionClaim(section) {
  const match = section.match(
    new RegExp(`\\b(?:may call|can call)\\s+([a-z]+|\\d+)\\s+actions:\\s*(${KEY_LIST})`, 'i'),
  );
  assert.ok(match, 'missing "may call N actions:" list for conductor-router');
  const count = countWord(match[1]);
  assert.equal(typeof count, 'number', `unknown action count "${match[1]}"`);
  const names = keysInList(match[2]);
  assert.equal(names.length, count, `"${match[1]} actions" lists ${names.length} keys`);
  return { count, names };
}

/**
 * "have the first four only: `plan-split`, ... and `recall-memory`."
 *
 * @param {string} section
 * @returns {{count: number, names: string[]}}
 */
function statedSharedActionClaim(section) {
  const match = section.match(new RegExp(`\\bfirst\\s+([a-z]+|\\d+)\\s+only:\\s*(${KEY_LIST})`, 'i'));
  assert.ok(match, 'missing "first N only:" list for the shared actions');
  const count = countWord(match[1]);
  assert.equal(typeof count, 'number', `unknown shared-action count "${match[1]}"`);
  const names = keysInList(match[2]);
  assert.equal(names.length, count, `"first ${match[1]} only" lists ${names.length} keys`);
  return { count, names };
}

/**
 * Keys that the paragraph says stay on the supervisor, which is
 * `conductor-router` and not the handoff, the tools skill, or MCP.
 *
 * @param {string} section
 * @returns {string[]}
 */
function statedSupervisorOnly(section) {
  const match = section.match(new RegExp(`(${KEY_LIST})\\s+stay on the supervisor`, 'i'));
  assert.ok(match, 'missing "stay on the supervisor" keys');
  return keysInList(match[1]);
}

test('devpost draft has the form sections, production install link, and demo video', () => {
  const markdown = readFileSync(join(root, 'docs/DEVPOST.md'), 'utf8');
  const plain = withoutFences(markdown);

  for (const title of REQUIRED_SECTIONS) {
    const body = sectionBody(markdown, title);
    assert.ok(body.length >= 40, `${title} is too short to paste (${body.length} chars)`);
  }

  const tryIt = sectionBody(markdown, 'Try it');
  const installLines = tryIt
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(INSTALL_LINK_PREFIX) && line.endsWith('&product=jira'));
  assert.equal(
    installLines.length,
    1,
    `Try it must contain the production install link line once (${INSTALL_LINK_PREFIX}...&product=jira)`,
  );
  assert.equal(plain.includes('Install link: (blank)'), false, 'blank install placeholder must be removed');

  // Only the live demo video and production Forge install URLs are allowed.
  const urls = plain.match(/https?:\/\/[^\s)]+/gi) || [];
  assert.ok(urls.length >= 2, 'DEVPOST.md should include both the demo video and production install URLs');
  for (const url of urls) {
    assert.ok(
      ALLOWED_URLS.some((prefix) => url.startsWith(prefix)),
      `unexpected URL in DEVPOST.md: ${url}`,
    );
  }
  assert.equal(/atlassian\.net/i.test(plain), false, 'DEVPOST.md must not name a site hostname');

  assert.match(plain, /verified in the simulation harness/);
  // Honest live status: what ran live, and that the rest has not.
  // Since 2026-12-09 the chaos proof and undo have run live too, and the
  // draft says so rather than claiming more than the development site.
  assert.match(plain, /ran live on a development site/);
  assert.match(plain, /chaos proof and undo ran live on development/);
  assert.match(plain, /CONDUCTOR_LLM/);
  assert.ok(plain.includes('`' + BUDGET_PATH + '`'), `draft dropped ${BUDGET_PATH}`);
  assert.match(plain, /KVS/);
});

test('devpost draft names action keys and functions that exist', () => {
  const markdown = readFileSync(join(root, 'docs/DEVPOST.md'), 'utf8');
  const spans = inlineCodeSpans(markdown);
  const exported = exportedNames();
  const manifest = manifestNames(readFileSync(join(root, 'manifest.yml'), 'utf8'));
  /** @type {string[]} */
  const missingKeys = [];
  /** @type {string[]} */
  const missingFunctions = [];
  let keyCount = 0;
  let functionCount = 0;

  for (const span of spans) {
    if (isRepoPath(span)) {
      const onDisk = join(root, span);
      // A path that is also a key shape does not happen (`src/foo` has a
      // slash). Existence is the whole check. stat is unnecessary: a
      // broken path throws from exists via the assertion below.
      assert.equal(
        // existsSync would treat a dangling path as false. readFileSync
        // on a directory throws, so use a directory listing probe that
        // accepts both files and directories.
        directoryOrFileExists(onDisk),
        true,
        `missing path ${span}`,
      );
      continue;
    }
    if (isActionOrModuleKey(span)) {
      keyCount += 1;
      if (!manifest.has(span)) missingKeys.push(span);
      continue;
    }
    if (isFunctionName(span)) {
      functionCount += 1;
      if (!exported.has(span) && !manifest.has(span)) missingFunctions.push(span);
    }
  }

  // An empty draft would pass a check of zero names. These floors are
  // the action list plus the functions the seven novelty items use.
  assert.ok(keyCount >= REQUIRED_ACTION_KEYS.length, `expected action keys, found ${keyCount}`);
  assert.ok(functionCount >= REQUIRED_FUNCTIONS.length, `expected functions, found ${functionCount}`);
  assert.deepEqual(missingKeys, []);
  assert.deepEqual(missingFunctions, []);

  for (const key of REQUIRED_ACTION_KEYS) {
    assert.ok(markdown.includes('`' + key + '`'), `draft dropped action ${key}`);
    assert.ok(manifest.has(key), `${key} is not a manifest key`);
  }
  for (const name of REQUIRED_FUNCTIONS) {
    assert.ok(markdown.includes('`' + name + '`'), `draft dropped function ${name}`);
    assert.ok(exported.has(name) || manifest.has(name), `${name} is not in src/ or manifest.yml`);
  }
});

test('devpost router action count and names match conductor-router', () => {
  const markdown = readFileSync(join(root, 'docs/DEVPOST.md'), 'utf8');
  const lists = rovoActionLists(readFileSync(join(root, 'manifest.yml'), 'utf8'));
  const section = sectionBody(markdown, 'What it does');

  // The constant above is what the backtick check requires the draft to
  // name. It has to be the live agent list, not a second inventory that
  // can quietly stay at five after the manifest grows.
  assert.deepEqual(lists.router, [...REQUIRED_ACTION_KEYS]);
  assert.ok(lists.router.length > lists.handoff.length, 'router list is not longer than the shared list');
  assert.deepEqual(lists.playbook, lists.router);
  assert.deepEqual(lists.tools, lists.handoff);
  assert.deepEqual(lists.mcp, lists.handoff);
  assert.deepEqual(lists.handoff, lists.router.slice(0, lists.handoff.length));

  // One count phrase for the whole section. A second "five actions"
  // left over from the older draft would be a second match.
  const phrases = [...section.matchAll(/\b([A-Za-z]+|\d+)\s+actions\b/g)].map((match) => match[1].toLowerCase());
  assert.equal(phrases.length, 1, `expected one action count, found ${phrases.join(', ')}`);

  const claim = statedRouterActionClaim(section);
  assert.equal(countWord(phrases[0]), lists.router.length);
  assert.equal(claim.count, lists.router.length);
  assert.deepEqual(claim.names, lists.router);

  const shared = statedSharedActionClaim(section);
  assert.equal(shared.count, lists.handoff.length);
  assert.deepEqual(shared.names, lists.handoff);

  // replay-run and fork-run (and any later supervisor-only key) are the
  // router keys the shared modules do not get.
  const supervisorOnly = lists.router.filter((key) => !lists.handoff.includes(key));
  assert.deepEqual(statedSupervisorOnly(section), supervisorOnly);
  assert.ok(
    section.includes('also on `conductor-playbook`'),
    'draft no longer says the playbook has the router list',
  );
});

test('a five-action sentence does not match the conductor-router list', () => {
  const lists = rovoActionLists(readFileSync(join(root, 'manifest.yml'), 'utf8'));
  // The sentence the draft used before replay-run and fork-run existed.
  // The count and the names agree with each other and disagree with
  // the manifest, which is the drift this guard exists to catch.
  const stale = [
    'It may call five actions: `plan-split`, `dispatch-run`, `get-run-status`,',
    '`recall-memory`, and `record-decision`.',
  ].join(' ');
  const claim = statedRouterActionClaim(stale);
  assert.equal(claim.count, 5);
  assert.deepEqual(claim.names, [
    'plan-split',
    'dispatch-run',
    'get-run-status',
    'recall-memory',
    'record-decision',
  ]);
  assert.notEqual(claim.count, lists.router.length);
  assert.notDeepEqual(claim.names, lists.router);
});

/**
 * @param {string} onDisk
 * @returns {boolean}
 */
function directoryOrFileExists(onDisk) {
  try {
    // readFileSync throws EISDIR for a directory and ENOENT for a miss.
    // A directory is a valid citation (`src/`). A file has to be readable.
    readFileSync(onDisk);
    return true;
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
    if (code === 'EISDIR') return true;
    return false;
  }
}
