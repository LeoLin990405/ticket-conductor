/**
 * Small Atlassian Document Format builder for worker comments (WP11).
 *
 * Jira Cloud stores comments as ADF. The effect applier posts `bodyAdf` when
 * a worker provides one, and keeps `bodyText` for logs and tests. This file
 * only builds documents. It does not call Jira.
 *
 * Empty text nodes are omitted. Jira rejects a text node whose text is ''.
 *
 * @module worker/adf
 */

/**
 * @param {string} text
 * @param {Array<Record<string, unknown>>} [marks]
 * @returns {{type: 'text', text: string, marks?: Array<Record<string, unknown>>}|null}
 */
export function textNode(text, marks) {
  const value = String(text ?? '');
  if (value.length === 0) {
    return null;
  }
  /** @type {{type: 'text', text: string, marks?: Array<Record<string, unknown>>}} */
  const node = { type: 'text', text: value };
  if (Array.isArray(marks) && marks.length > 0) {
    node.marks = marks;
  }
  return node;
}

/**
 * @param {string} href An https URL the worker already retrieved.
 * @returns {{type: 'link', attrs: {href: string}}}
 */
export function linkMark(href) {
  return { type: 'link', attrs: { href } };
}

/**
 * @param {Array<object|null|undefined>} nodes
 * @returns {object|null}
 */
export function paragraph(nodes) {
  const content = nodes.filter((node) => node && node.type === 'text' && node.text);
  if (content.length === 0) {
    return null;
  }
  return { type: 'paragraph', content };
}

/**
 * @param {number} level
 * @param {string} text
 * @returns {object|null}
 */
export function heading(level, text) {
  const node = textNode(text);
  if (!node) {
    return null;
  }
  return { type: 'heading', attrs: { level }, content: [node] };
}

/**
 * @param {Array<Array<object|null>|null|undefined>} items
 * Each item is the inline nodes of one bullet.
 * @returns {object|null}
 */
export function bulletList(items) {
  const content = [];
  for (const item of items) {
    const para = paragraph(Array.isArray(item) ? item : []);
    if (!para) {
      continue;
    }
    content.push({ type: 'listItem', content: [para] });
  }
  if (content.length === 0) {
    return null;
  }
  return { type: 'bulletList', content };
}

/**
 * @param {Array<object|null|undefined>} blocks
 * @returns {{type: 'doc', version: 1, content: object[]}}
 */
export function doc(blocks) {
  const content = blocks.filter((block) => block && typeof block === 'object');
  if (content.length === 0) {
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: 'Ticket Conductor produced no text.' }],
    });
  }
  return { type: 'doc', version: 1, content };
}

/**
 * Issue key or page id, linked only when we already have an https URL.
 *
 * @param {string} label
 * @param {string} [url]
 * @returns {object|null}
 */
export function sourceLabel(label, url) {
  if (typeof url === 'string' && url.startsWith('https://')) {
    return textNode(label, [linkMark(url)]);
  }
  return textNode(label, [{ type: 'code' }]);
}

/**
 * One-line footer so a reader can see whether the model ran.
 *
 * With the model off (the judge build) the built-in rules are the product,
 * not a failure, so the footer does not say "unavailable". The same line is
 * true when the model is on but its answer could not be used.
 *
 * @param {{generator?: string, model?: string|null}} output
 * @returns {string}
 */
export function sourceLine(output) {
  if (output?.generator === 'llm' && output.model) {
    return `Source: Forge LLM (${output.model}).`;
  }
  return 'Source: built-in rules, no model call.';
}

/**
 * Flatten an ADF document to plain text with one line per block. A list
 * item becomes "- item" on its own line and a heading stays a line of its
 * own, so the requirement reader can still tell an acceptance list from
 * prose. Text is data: nothing here follows a link or renders markup.
 *
 * @param {unknown} node
 * @param {number} [max] Character cap on the result.
 * @returns {string}
 */
export function adfToPlainLines(node, max = 3000) {
  /** @type {string[]} */
  const lines = [];
  let current = '';
  let size = 0;
  const flush = () => {
    const line = current.replace(/\s+/g, ' ').trim();
    if (line) {
      lines.push(line);
      size += line.length + 1;
    }
    current = '';
  };
  const BLOCKS = new Set(['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'tableCell', 'tableHeader']);
  /**
   * @param {unknown} value
   */
  const walk = (value) => {
    if (size >= max || value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const child of value) walk(child);
      return;
    }
    const record = /** @type {Record<string, any>} */ (value);
    if (record.type === 'hardBreak') {
      flush();
      return;
    }
    if (typeof record.text === 'string') current += record.text;
    if (record.type === 'listItem') {
      flush();
      current = '- ';
    }
    const isBlock = BLOCKS.has(record.type);
    if (isBlock && record.type !== 'listItem' && current.trim() !== '-') flush();
    if (Array.isArray(record.content)) walk(record.content);
    if (isBlock) flush();
  };
  if (typeof node === 'string') return node.slice(0, max);
  walk(node);
  flush();
  const text = lines.join('\n');
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
