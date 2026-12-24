// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { drawCropmarks, drawFoldlines, drawSewingMarks } from './drawing.js';
import { drawSigOrderMark, drawSpineMark } from './drawing.js';
import { calculateDimensions, calculateLayout } from './layout.js';

/**
 * @typedef SheetPage
 * @type {object}
 * @property {number | null} number - 1-based page of the PDF, null when blank
 * @property {number} rotation - degrees, counterclockwise, as pdf-lib turns it
 * @property {number[][]} corners - the page's box in paper points, y up, from its own bottom left
 * @property {number[]} center
 */

/**
 * @typedef SheetSide
 * @type {object}
 * @property {SheetPage[]} pages
 * @property {{ lines: object[], rects: object[], points: object[] }} marks - as printed, y up
 */

/**
 * One sheet of the book, both sides, laid out by the same functions writepages() uses for the PDF:
 * what the interface draws can't disagree with the file.
 * @param {import('../book.js').Book} book - after createpages(), in one of the folded formats
 * @param {number} signature - 0-based
 * @param {number} sheet - 0-based, from the innermost sheet of the signature
 * @returns {{ paper: number[], cells: object[], front: SheetSide, back: SheetSide } | null}
 */
export function sheetAt(book, signature, sheet) {
  const lists = book.book?.pagelistdetails?.[signature];
  if (!lists?.[0]?.length) return null;
  const perSide = book.per_sheet / 2;
  const dimensions = calculateDimensions(book);
  const [cellWidth, cellHeight] = dimensions.layoutCell;
  const [pdfWidth, pdfHeight] = dimensions.rawPdfSize;
  const [sx, sy] = dimensions.pdfScale;

  const side = (list, back) => {
    const pages = (list ?? []).slice(sheet * perSide, (sheet + 1) * perSide);
    const positions =
      book.alt_layout && !back ? calculateLayout(book) : calculateLayout(book, true);
    return {
      pages: pages.map((page, i) => {
        const { x, y, rotation } = positions[i];
        // pdf-lib turns the page counterclockwise about (x, y)
        const angle = (rotation * Math.PI) / 180;
        const corner = (u, v) => [
          x + u * Math.cos(angle) - v * Math.sin(angle),
          y + u * Math.sin(angle) + v * Math.cos(angle),
        ];
        const w = pdfWidth * sx;
        const h = pdfHeight * sy;
        return {
          number: page.info === 'b' || page.info === undefined ? null : page.info + 1,
          rotation,
          corners: [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)],
          center: corner(w / 2, h / 2),
        };
      }),
      marks: printedMarks(book, pages, positions, back),
    };
  };

  // each layout row and column is a cell; a quarter-turned page takes the cell on its side
  const cells = dimensions.layout.rotations.flatMap((row, i) =>
    row.map((rotation, j) => {
      const [w, h] = Math.abs(rotation) === 90 ? [cellHeight, cellWidth] : [cellWidth, cellHeight];
      return { x: j * w, y: i * h, w, h };
    })
  );
  return { paper: book.papersize, cells, front: side(lists[0], false), back: side(lists[1], true) };
}

/** The marks draw_block_onto_page() prints on one side, from the same functions. */
export function printedMarks(book, pages, positions, back) {
  const lines = [
    ...(book.cutmarks ? drawCropmarks(book.papersize, book.per_sheet) : []),
    ...(book.cropmarks
      ? drawFoldlines(back, book.duplexrotate, book.papersize, book.per_sheet)
      : []),
  ];
  const rects = [];
  const points = [];
  const sewing = book.sewingMarks;
  pages.forEach((page, i) => {
    if (page.isSigStart) {
      if (book.pdfEdgeMarks) lines.push(drawSpineMark(true, positions[i], 5));
      if (book.sigOrderMarks) {
        rects.push(drawSigOrderMark(page, positions[i], book.book.pagelistdetails.length, 5, 20));
      }
    } else if (page.isSigEnd && book.pdfEdgeMarks) {
      lines.push(drawSpineMark(false, positions[i], 5));
    }
    if (sewing.isEnabled) {
      points.push(
        ...drawSewingMarks(
          page,
          positions[i],
          sewing.sewingMarkLocation,
          sewing.amount,
          sewing.marginPt,
          sewing.tapeWidthPt
        )
      );
    }
  });
  return { lines, rects, points };
}

/**
 * The edge to flip on so each page's back lands behind it. Without rotatePage the imposition turns
 * the sheet over its top edge, with it over its side edge; which one is the short edge depends on
 * how the paper stands. sheetGeometry.test.js proves it for every layout.
 * @param {number[]} paper - [width, height] as printed
 * @param {boolean} rotatePage
 * @returns {'short' | 'long'}
 */
export function flipEdge([width, height], rotatePage) {
  return rotatePage === height >= width ? 'long' : 'short';
}

/** The rotatePage setting that makes the sheets flip on the wanted edge. */
export function rotatePageFor([width, height], edge) {
  return (edge === 'long') === height >= width;
}
