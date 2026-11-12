/**
 * Doc guard for docs/VIDEO.md (M3, the 2026-11-26 item).
 *
 * The shot list cites the flight recorder, lessons, approval gates,
 * blast-radius preview, compensating undo, the run budget, and chaos
 * mode by path and by export. A renamed file or a deleted function used
 * to leave that list describing code that was no longer there. This test
 * reads the Markdown and checks two kinds of inline code span (the text
 * between single backticks, not a fenced block):
 *
 * - A repo path. The span starts with src/, docs/, tests/, skills/,
 *   prompts/, scripts/, demo/, or spikes/, contains no spaces, and is
 *   either a directory or a file. It has to exist.
 * - An exported name. The span is one JavaScript identifier and it
 *   contains a capital letter (camelCase, or a CONSTANT_NAME). Some
 *   file under src/ must export it. Tests are not scanned, so a helper
 *   that exists only in a test file does not count.
 *
 * Spans that are status words (`done`), scenario names (`blast-undo`),
 * action keys (`plan-split`), or field paths (`run.budget`) are left
 * alone. They are not exports. A field path has a dot, an action key
 * has a hyphen, and a status word has no capital letter.
 *
 * A second check sums the Seconds column of the shot table. The Devpost
 * cut has to stay under 5 minutes. The spoken block has its own cap in
 * tests/scenarios/wp7.test.mjs (450 words). This file does not count words.
 *
 * The parser does not import the app. Importing src/index.js would load
 * Forge. Export names are read as text.
 *
 * @module __tests__/videoDoc
 */

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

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
 * Exports the shot list has to keep naming. Dropping one of these from
 * the page would drop a frozen flow from the demo even if some other
 * citation kept the count above the floor.
 *
 * @constant {ReadonlyArray<string>}
 */
const REQUIRED_EXPORTS = Object.freeze([
  'replayRun',
  'forkRun',
  'applyMemoriesToPlan',
  'acceptLesson',
  'approveGate',
  'childIssueUpdated',
  'previewBlastRadius',
  'enqueueCompensations',
  'scheduleFor',
  'chaosSummary',
]);

/**
 * @param {string} markdown
 * @returns {string[]}
 */
function inlineCodeSpans(markdown) {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, '');
  return [...withoutFences.matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim());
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
 * CamelCase or CONSTANT_NAME. `done` and `plan-split` do not match.
 * A status word has no capital letter. An action key has a hyphen.
 * A field path has a dot.
 *
 * @param {string} span
 * @returns {boolean}
 */
function isExportedName(span) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(span) && /[A-Z]/.test(span);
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
 * Integer cells in the Seconds column of the shot table. The undo
 * compensation table has no leading number, so it is not included.
 * The scan stops at the next heading so a later table cannot add time.
 *
 * @param {string} markdown
 * @returns {number[]}
 */
function shotSeconds(markdown) {
  const start = markdown.indexOf('## Shot list');
  assert.ok(start !== -1, 'missing Shot list heading');
  const rest = markdown.slice(start + '## Shot list'.length);
  const next = rest.search(/\n## /);
  const section = next === -1 ? rest : rest.slice(0, next);
  /** @type {number[]} */
  const seconds = [];
  for (const line of section.split('\n')) {
    const match = line.match(/^\| (\d+) \|/);
    if (match) seconds.push(Number(match[1]));
  }
  return seconds;
}

test('video shot list cites paths and exports that exist', () => {
  const markdown = readFileSync(join(root, 'docs/VIDEO.md'), 'utf8');
  const spans = inlineCodeSpans(markdown);
  const exported = exportedNames();
  /** @type {string[]} */
  const missingPaths = [];
  /** @type {string[]} */
  const missingNames = [];
  let pathCount = 0;
  let nameCount = 0;

  for (const span of spans) {
    if (isRepoPath(span)) {
      pathCount += 1;
      const onDisk = join(root, span);
      if (!existsSync(onDisk) || !statSync(onDisk)) {
        missingPaths.push(span);
      }
      continue;
    }
    if (isExportedName(span)) {
      nameCount += 1;
      if (!exported.has(span)) {
        missingNames.push(span);
      }
    }
  }

  // A doc that stopped citing the code would pass an empty check.
  // These floors are the citations this page is supposed to carry:
  // replay, the lesson, the gate, the card, the budget, and the chaos line.
  assert.ok(pathCount >= 20, `expected file citations, found ${pathCount}`);
  assert.ok(nameCount >= 40, `expected export citations, found ${nameCount}`);
  assert.deepEqual(missingPaths, []);
  assert.deepEqual(missingNames, []);

  for (const name of REQUIRED_EXPORTS) {
    assert.ok(markdown.includes('`' + name + '`'), `shot list dropped ${name}`);
  }
});

test('video shot list stays under five minutes', () => {
  const markdown = readFileSync(join(root, 'docs/VIDEO.md'), 'utf8');
  const seconds = shotSeconds(markdown);
  const total = seconds.reduce((sum, value) => sum + value, 0);
  // One row per beat on the page. A deleted shot fails this before the
  // five-minute cap can hide it.
  assert.ok(seconds.length >= 14, `expected a shot per frozen flow, found ${seconds.length}`);
  assert.ok(total >= 180, `shot list is only ${total}s`);
  assert.ok(total < 300, `shot list is ${total}s, max 299`);
});
