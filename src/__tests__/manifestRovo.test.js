/**
 * The `app.rovo` metadata in manifest.yml.
 *
 * Forge requires it for apps with `rovo:skill` or `rovo:mcp` modules
 * (`forge lint` warned on 2026-12-08 that deploys fail without it after
 * 2027-01-05). The limits below are the ones in the Forge manifest
 * reference ("Rovo metadata"): a tag of at most 8 characters, a description
 * of at most 100, and keywords whose combined length is at most 50. A
 * longer value would fail validation at deploy time, so this test fails
 * first.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'yaml';

const manifest = parse(readFileSync(new URL('../../manifest.yml', import.meta.url), 'utf8'));

test('app.rovo is present when the app has a Rovo skill or MCP module', () => {
  const modules = manifest.modules || {};
  assert.ok(Array.isArray(modules['rovo:skill']) || Array.isArray(modules['rovo:mcp']));
  assert.equal(typeof manifest.app?.rovo, 'object');
});

test('app.rovo stays inside the Forge limits', () => {
  const { tag, description, keywords } = manifest.app.rovo;
  assert.equal(typeof tag, 'string');
  assert.ok(tag.length > 0 && tag.length <= 8, `tag "${tag}" is ${tag.length} characters`);
  assert.equal(typeof description, 'string');
  assert.ok(description.length > 0 && description.length <= 100, `description is ${description.length} characters`);
  assert.ok(Array.isArray(keywords) && keywords.length > 0);
  for (const keyword of keywords) assert.equal(typeof keyword, 'string');
  const combined = keywords.join('').length;
  assert.ok(combined <= 50, `keywords are ${combined} characters combined`);
});

test('every skill name still fits the 64-character limit with the tag in front', () => {
  // The full name is "<tag>-<skill-name>", so a skill name may use 55
  // characters when the tag uses all 8.
  const { tag } = manifest.app.rovo;
  for (const skill of manifest.modules['rovo:skill'] || []) {
    const name = `${tag}-${skill.key}`;
    assert.ok(name.length <= 64, `${name} is ${name.length} characters`);
  }
});
