/* ========================================================================
 * MARKDOWN-IT AST PARSER (CommonMark + table + strikethrough, html: false)
 * ======================================================================== */

import MarkdownIt from 'markdown-it';

/**
 * Single shared parser instance aligned with vcxOpenOrq v2 (markdown-it-py):
 * CommonMark preset + GFM table + strikethrough, with raw HTML disabled (CWE-79).
 */
export const mdParser = new MarkdownIt('commonmark', { html: false }).enable(['table', 'strikethrough']);

/**
 * Parse Markdown body text into a markdown-it block token stream.
 * @param {string} src
 */
export function parseMarkdownTokens(src) {
  return mdParser.parse(String(src == null ? '' : src), {});
}

/**
 * Parse an inline Markdown snippet into inline child tokens.
 * @param {string} src
 */
export function parseInlineTokens(src) {
  const tokens = mdParser.parseInline(String(src == null ? '' : src), {});
  return tokens.length > 0 && tokens[0].children ? tokens[0].children : [];
}

/**
 * Normalize a 0-based half-open markdown-it token.map [start, end)
 * into a 1-based inclusive { startLine, endLine } range with frontmatter offset.
 * @param {number[]|null|undefined} map
 * @param {number} [lineOffset=0]
 */
export function normalizeTokenMap(map, lineOffset = 0) {
  if (!Array.isArray(map) || map.length < 2) {
    const startLine = 1 + lineOffset;
    return { startLine, endLine: startLine };
  }
  const startLine = map[0] + 1 + lineOffset;
  const endLine = Math.max(startLine, map[1] + lineOffset);
  return { startLine, endLine };
}
