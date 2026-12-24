// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The builders in wacky_imposition.js that ask for a landscape page (isLandscape)
const LANDSCAPE = ['a_3_6s', 'a_4_8s', 'a10_6_10s'];

/**
 * The page the PDF has: three of the single-sheet layouts turn the chosen paper.
 * @param {string} format - the sigFormat setting
 * @param {number[]} paper - [width, height] of the chosen paper
 * @returns {number[]}
 */
export function printedPaper(format, [width, height]) {
  return LANDSCAPE.includes(format) ? [height, width] : [width, height];
}

/**
 * The edge to flip a single-sheet layout on so each page's back lands behind it. Duplex sheets turn
 * over their side edge. Printing in two passes, the three landscape layouts turn over the top one,
 * because build_strips_sheetList() rotates their backs. singleSheetFlip.test.js proves it.
 * @param {string} format - the sigFormat setting
 * @param {number[]} paper - [width, height] of the chosen paper
 * @param {boolean} [duplex]
 * @returns {'short' | 'long' | null} null for the zine, printed on one side only
 */
export function singleSheetFlip(format, paper, duplex = true) {
  if (format === '8_zine') return null;
  const [width, height] = printedPaper(format, paper);
  const overSide = duplex || !LANDSCAPE.includes(format);
  return overSide === height >= width ? 'long' : 'short';
}
