// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { calculateDimensions } from '../utils/layout.js';
import { flipEdge } from '../utils/sheetGeometry.js';
import { singleSheets } from '../utils/singleSheet.js';
import { singleSheetFlip } from '../utils/singleSheetFlip.js';

const KINDS = { booklet: 'booklet', perfect: 'perfect', standardsig: 'signatures' };
KINDS.customsig = 'signatures';

/**
 * @typedef SignatureView
 * @type {object}
 * @property {number} sheets
 * @property {number | null} first - first and last page of the PDF in it, 1-based; null if all blank
 * @property {number | null} last
 */

/**
 * @typedef BookView
 * @type {object}
 * @property {'signatures' | 'booklet' | 'perfect' | 'single'} kind - 'perfect': each sheet is its
 *   own signature; 'single': the single-sheet layouts, which have no signatures (signatures = [])
 * @property {string} format - the sigFormat setting
 * @property {SignatureView[]} signatures - in binding order
 * @property {number} sheets - sheets of paper printed
 * @property {number} missing - sheets that custom signatures leave out (0 when the book fits)
 * @property {number[] | null} leftOut - [first, last] page left out, when missing
 * @property {number} sourcePages - pages in the PDF
 * @property {number} pages - pages chosen by the page range
 * @property {number} blanks - blank pages printed
 * @property {number} perSheet - pages per sheet, both sides
 * @property {number[]} paper - [width, height] in pt; three single-sheet layouts print it turned
 * @property {'short' | 'long' | null} flip - the edge to flip on, null for the zine
 * @property {boolean} duplex
 * @property {number[]} scale - [x, y], 1 = 100%
 */

/**
 * Everything the interface says and draws about the laid out book, in one plain object.
 * @param {import('../book.js').Book} book - after createpages()
 * @returns {BookView}
 */
export function bookView(book) {
  const kind = KINDS[book.format] ?? 'single';
  const folded = kind !== 'single';
  const signatures = folded
    ? book.book.pagelistdetails.map((lists) => {
        const pages = lists
          .flat()
          .map((page) => page.info)
          .filter((info) => typeof info === 'number')
          .map((info) => info + 1);
        return {
          // not sigconfig, which counts a sheet too many when the pages end in the last signature
          sheets: (lists[0].length * 2) / book.per_sheet,
          first: pages.length ? pages.reduce((a, b) => Math.min(a, b)) : null,
          last: pages.length ? pages.reduce((a, b) => Math.max(a, b)) : null,
        };
      })
    : [];
  const single = folded ? null : singleSheets(book);
  const sheets = folded ? signatures.reduce((sum, s) => sum + s.sheets, 0) : single.length;
  const missing = folded ? Math.max(0, book.neededSheets - sheets) : 0;
  const printed = folded
    ? book.book.pagelistdetails.flat(2).filter((page) => typeof page.info === 'number').length
    : 0;
  const placed = new Set(folded ? book.book.pagelistdetails.flat(2).map((page) => page.info) : []);
  const out = missing ? book.selectedPages.filter((page) => !placed.has(page)) : [];
  return {
    kind,
    format: book.format,
    signatures,
    sheets,
    missing,
    leftOut: out.length ? [out[0] + 1, out[out.length - 1] + 1] : null,
    sourcePages: book.sourcePageCount,
    pages: book.pagecount,
    blanks: folded ? sheets * book.per_sheet - printed : 0,
    perSheet: book.per_sheet,
    paper: book.papersize,
    flip: folded
      ? flipEdge(book.papersize, book.duplexrotate)
      : singleSheetFlip(book.format, book.papersize, book.duplex),
    duplex: book.duplex,
    scale: folded ? calculateDimensions(book).pdfScale : [single[0].scale, single[0].scale],
  };
}
