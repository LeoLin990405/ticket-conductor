/**
 * Doc guard for docs/DESIGN.md (M3, the 2026-11-25 item).
 *
 * The design note cites blast-radius preview, compensating undo, approval
 * gates, the run budget, and chaos mode by path and by export. A renamed
 * file or a deleted function used to leave that note describing code that
 * was no longer there. This test reads the Markdown and checks two kinds
 * of inline code span (the text between single backticks, not a fenced
 * block):
 *
 * - A repo path. The span starts with src/, docs/, tests/, skills/,
 *   prompts/, scripts/, demo/, or spikes/, contains no spaces, and is
 *   either a directory or a file. It has to exist.
 * - An exported name. The span is one JavaScript identifier and it
 *   contains a capital letter (camelCase, or a CONSTANT_NAME). Some
 *   file under src/ must export it. Tests are not scanned, so a helper
 *   that exists only in a test file does not count.
 *
 * Spans that are status words (`done`), scenario names (`blast-preview`),
 * event kinds (`plan.created`), or field paths (`run.budget`) are left
 * alone. They are not exports. A field path has a dot, a scenario name
 * has a hyphen, and a status word has no capital letter.
 *
 * The parser does not import the app. Importing src/index.js would load
 * Forge. Export names are read as text.
 *
 * @module __tests__/designDoc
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
 * CamelCase or CONSTANT_NAME. `done` and `plan.created` do not match.
 * A status word has no capital letter. A field path has a dot.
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

test('design doc cites paths and exports that exist', () => {
  const markdown = readFileSync(join(root, 'docs/DESIGN.md'), 'utf8');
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
  // the blast card, the gate, the budget, and the chaos gate.
  assert.ok(pathCount >= 20, `expected file citations, found ${pathCount}`);
  assert.ok(nameCount >= 40, `expected export citations, found ${nameCount}`);
  assert.deepEqual(missingPaths, []);
  assert.deepEqual(missingNames, []);
});
