/**
 * Doc guard for docs/DEVPOST.md (M3, the 2026-11-27 item).
 *
 * The Devpost draft names Forge action keys and JavaScript functions.
 * A renamed action or a deleted export used to leave the draft describing
 * a module that was no longer there. This test reads the Markdown and
 * checks three things:
 *
 * - The Devpost section headings are present and each one has a body.
 *   The install line in Try it is still the blank placeholder.
 * - The page has no http URL. The judge install link is filled later,
 *   in the same change that updates this test. A pasted site URL would
 *   read as a live result, and live end-to-end testing has not run.
 * - Every inline code span (the text between single backticks, not a
 *   fenced block) that is an action or module key, or a function name,
 *   exists in manifest.yml or under src/.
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
 * The parser does not import the app. Importing src/index.js would load
 * Forge. Export names and manifest keys are read as text.
 *
 * @module __tests__/devpostDoc
 */

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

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
 * would let the draft describe a smaller app than manifest.yml.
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
 * Exact install line. Parentheses, not a URL and not a bracket the
 * submitter could mistake for a link to fill in with a guess.
 *
 * @constant {string}
 */
const INSTALL_LINE = 'Install link: (blank)';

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

test('devpost draft has the form sections and a blank install link', () => {
  const markdown = readFileSync(join(root, 'docs/DEVPOST.md'), 'utf8');
  const plain = withoutFences(markdown);

  for (const title of REQUIRED_SECTIONS) {
    const body = sectionBody(markdown, title);
    assert.ok(body.length >= 40, `${title} is too short to paste (${body.length} chars)`);
  }

  const tryIt = sectionBody(markdown, 'Try it');
  assert.ok(
    tryIt.split('\n').some((line) => line.trim() === INSTALL_LINE),
    `Try it must contain a line that is exactly ${INSTALL_LINE}`,
  );
  // The notes may repeat the same placeholder. A second line in Try it
  // would mean one of them was filled in and the other left behind.
  assert.equal(
    tryIt.split('\n').filter((line) => line.trim() === INSTALL_LINE).length,
    1,
    'Try it should contain the blank install line once',
  );
  assert.ok(plain.includes(INSTALL_LINE), 'install placeholder was removed');

  // A filled link, including one hidden in the notes, is a live-site claim.
  assert.equal(/https?:\/\//i.test(plain), false, 'DEVPOST.md must not contain an http URL');
  assert.equal(/atlassian\.net/i.test(plain), false, 'DEVPOST.md must not name a site hostname');

  assert.match(plain, /verified in the simulation harness/);
  assert.match(plain, /Live end-to-end testing has not run\./);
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
