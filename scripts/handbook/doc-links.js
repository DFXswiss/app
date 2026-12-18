'use strict';

/**
 * Links between markdown documents in the handbook.
 *
 * The handbook renders every discovered markdown document to an HTML page
 * (docs/<path>.html, see build.js). A relative markdown link such as
 * `[docs/ci-workflows.md](docs/ci-workflows.md)` in CONTRIBUTING.md names the
 * markdown source, which is not part of the handbook output; it must point to
 * the rendered page of that source instead, relative to the HTML file that
 * shows the link. Every other link is left exactly as written, so the
 * integrity check of build.js still judges it.
 */

const path = require('path');

// Any absolute URI scheme (RFC 3986 §3.1), as in build.js.
const ABSOLUTE_URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

// Percent-decodes each path segment; null when a segment is malformed.
function decodeSegments(p) {
  try {
    return p
      .split('/')
      .map((seg) => decodeURIComponent(seg))
      .join('/');
  } catch {
    return null;
  }
}

function encodeSegments(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

/**
 * @param {string} href link target as marked hands it to the renderer
 * @param {string} fromSrc repo-relative posix path of the markdown source that holds the link
 * @param {string} fromOutDir posix directory, relative to the handbook root, of the HTML file
 *   that shows the link ('' for index.html)
 * @param {Map<string, string>} docOutBySrc repo-relative markdown source → handbook output path
 * @returns {string} the href of the rendered page when the link resolves to a discovered
 *   markdown document, otherwise href unchanged
 */
function rewriteDocLink(href, fromSrc, fromOutDir, docOutBySrc) {
  if (typeof href !== 'string' || href === '') return href;
  if (ABSOLUTE_URI_SCHEME_RE.test(href) || href.startsWith('/') || href.startsWith('#') || href.startsWith('?')) {
    return href;
  }
  const cut = href.search(/[?#]/);
  const pathPart = cut === -1 ? href : href.slice(0, cut);
  const suffix = cut === -1 ? '' : href.slice(cut);
  const decoded = decodeSegments(pathPart);
  if (decoded === null) return href;
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromSrc), decoded));
  const target = docOutBySrc.get(resolved);
  if (target === undefined) return href;
  const rel = path.posix.relative(fromOutDir || '.', target);
  return encodeSegments(rel) + suffix;
}

/**
 * Makes the link renderer of a marked renderer point links between markdown
 * documents to their rendered pages (rewriteDocLink); the renderer's own link
 * output is kept for everything else.
 *
 * @param {object} renderer a marked Renderer
 * @param {{ fromSrc: string, fromOutDir: string, docOutBySrc: Map<string, string> }} linkContext
 * @returns {object} the same renderer
 */
function installDocLinks(renderer, linkContext) {
  const defaultLink = renderer.link;
  renderer.link = function (token) {
    const href = rewriteDocLink(token.href, linkContext.fromSrc, linkContext.fromOutDir, linkContext.docOutBySrc);
    return defaultLink.call(this, { ...token, href });
  };
  return renderer;
}

/**
 * Renders one document twice: for its full page at doc.out (links relative to
 * that page) and for its preview in index.html (links relative to the root).
 *
 * @param {(md: string, linkContext: object) => string} parse markdown to HTML with a link context
 * @param {string} md markdown source
 * @param {{ src: string, out: string }} doc repo-relative source and handbook output path
 * @param {Map<string, string>} docOutBySrc repo-relative markdown source → handbook output path
 * @returns {{ page: string, preview: string }}
 */
function renderDocument(parse, md, doc, docOutBySrc) {
  return {
    page: parse(md, { fromSrc: doc.src, fromOutDir: path.posix.dirname(doc.out), docOutBySrc }),
    preview: parse(md, { fromSrc: doc.src, fromOutDir: '', docOutBySrc }),
  };
}

module.exports = { rewriteDocLink, installDocLinks, renderDocument };
