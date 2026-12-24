// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The sheet builder of each single-sheet layout, as Book.buildOutputs() picks it
const BUILDERS = {
  '8_zine': 'page_8_zine_builder',
  '1_3rd': 'page_1_3rd_builder',
  A7_2_16s: 'a7_2_16s_builder',
  a_3_6s: 'a_3_6s_builder',
  a9_3_3_4: 'a9_3_3_4_builder',
  a_4_8s: 'a_4_8s_builder',
  a10_6_10s: 'a10_6_10s_builder',
};

/**
 * @typedef PlacedPage
 * @type {object}
 * @property {number | null} index - 0-based page of the PDF, null when blank
 * @property {number} x - where pdf-lib draws it from: the box's corner, or its opposite when turned
 * @property {number} y
 * @property {number} rotation - 0 or 180
 */

/**
 * Where write_single_page() puts each page on one side of a single-sheet layout, in paper points
 * with y up. The interface draws from the same numbers.
 * @param {import('../book.js').Book} book - after createpages()
 * @param {boolean} isLandscape - the paper's largest side is its width
 * @param {import('../book.js').Sheet[][]} rows - blank ones included: the back has to land behind the
 *   front, and the cut lines between the rows
 * @returns {{ paper: number[], rows: number, cols: number, scale: number, gap: number[],
 *   foreEdge: number, size: number[], pages: PlacedPage[] } | null} null when every page is blank
 */
export function placeSinglePages(book, isLandscape, rows) {
  const sourceIndex = (page) => (page.isBlank ? null : (book.selectedPages[page.num] ?? page.num));
  const first = rows.flat().find((page) => !page.isBlank);
  if (!first) return null;

  // TODO : make sure the max dimen is correct here...
  const paper = isLandscape
    ? [book.papersize[1], book.papersize[0]]
    : [book.papersize[0], book.papersize[1]];
  const source = book.managedDoc.getPage(sourceIndex(first)).getSize();
  const padding = book.fore_edge_padding_pt;
  const cols = rows[0].length;
  const heightRatio = paper[1] / rows.length / source.height;
  const widthRatio = paper[0] / cols / (source.width + padding);
  const scale = Math.min(heightRatio, widthRatio);
  const vGap = paper[1] - source.height * scale * rows.length;
  const topGap = book.pack_pages ? vGap / 2.0 : vGap / (rows.length * 2);
  const hGap = paper[0] - (source.width + padding) * scale * cols;
  const leftGap = book.pack_pages ? hGap / 2.0 : hGap / cols;
  const width = scale * source.width;
  const height = scale * source.height;
  const foreEdge = scale * padding;

  const pages = rows.flatMap((row, r) =>
    row.map((page, i) => {
      const x = (source.width + padding) * scale * i + ((padding * (i + 1)) % 2);
      const y = source.height * scale * r;
      const hOffset = book.pack_pages ? leftGap : (1 + i - (i % 2)) * leftGap;
      const vOffset = book.pack_pages ? topGap : topGap + 2 * topGap * r;
      return {
        index: sourceIndex(page),
        x: x + hOffset + (page.vFlip ? width : 0) + foreEdge * ((i + 1) % 2),
        y: y + vOffset + (page.vFlip ? height : 0),
        rotation: page.vFlip ? 180 : 0,
      };
    })
  );
  return {
    paper,
    rows: rows.length,
    cols,
    scale,
    gap: [leftGap, topGap],
    foreEdge,
    size: [width, height],
    pages,
  };
}

/**
 * @typedef SingleSide
 * @type {object}
 * @property {ReturnType<typeof placeSinglePages>} placed
 * @property {boolean} isFront - which side its cut and fold lines are for
 */

/**
 * Every sheet of a single-sheet layout, as it prints. A side without pages is left out; a sheet with
 * pages only on its back prints them as its front.
 * @param {import('../book.js').Book} book - after createpages()
 * @param {object} builder - from WackyImposition
 * @returns {{ front: SingleSide, back: SingleSide | null }[]}
 */
export function singleSheetSides(book, builder) {
  const sides = builder.sheetMaker(book.pagecount).map((rows, i) => {
    const placed = placeSinglePages(book, builder.isLandscape, rows);
    return placed && { placed, isFront: i % 2 === 0 };
  });
  // the zine prints on one side only
  if (book.format === '8_zine') return sides.map((front) => ({ front, back: null }));
  const sheets = [];
  for (let i = 0; i < sides.length; i += 2) {
    const [front, back] = [sides[i], sides[i + 1]].filter(Boolean);
    if (front) sheets.push({ front, back: back ?? null });
  }
  return sheets;
}

/** The cut and fold lines a single-sheet layout prints on one side. */
export function singleSheetLines(book, placed, isFront, lineMaker) {
  return lineMaker({
    isFront,
    gap: placed.gap,
    renderPageSize: [placed.size[0] + placed.foreEdge, placed.size[1]],
    paperSize: placed.paper,
    isPacked: book.pack_pages,
  });
}

/**
 * Every sheet of a single-sheet layout, in the shape sheetAt() gives for the folded formats.
 * @param {import('../book.js').Book} book - after createpages(), in a single-sheet format
 * @returns {{ paper: number[], cells: object[], grid: number[], scale: number, size: number[],
 *   front: import('./sheetGeometry.js').SheetSide,
 *   back: import('./sheetGeometry.js').SheetSide | null }[]}
 */
export function singleSheets(book) {
  const builder = book.book[BUILDERS[book.format]]();
  const lineMaker = builder.lineMaker();
  const side = ({ placed: place, isFront }) => {
    const [w, h] = place.size;
    return {
      pages: place.pages.map(({ index, x, y, rotation }) => {
        const way = rotation ? -1 : 1;
        const corner = (u, v) => [x + way * u, y + way * v];
        return {
          number: index === null ? null : index + 1,
          rotation,
          corners: [corner(0, 0), corner(w, 0), corner(w, h), corner(0, h)],
          center: corner(w / 2, h / 2),
        };
      }),
      marks: { lines: singleSheetLines(book, place, isFront, lineMaker), rects: [], points: [] },
    };
  };

  return singleSheetSides(book, builder).map(({ front, back }) => {
    const { paper, rows, cols, scale, size, pages } = front.placed;
    const [w, h] = [paper[0] / cols, paper[1] / rows];
    return {
      paper,
      // every line of the zine's grid is a fold; the other layouts print their own folds and cuts
      cells:
        book.format === '8_zine'
          ? pages.map((_, n) => ({ x: (n % cols) * w, y: Math.floor(n / cols) * h, w, h }))
          : [],
      grid: [rows, cols],
      scale,
      size,
      front: side(front),
      back: back && side(back),
    };
  });
}
