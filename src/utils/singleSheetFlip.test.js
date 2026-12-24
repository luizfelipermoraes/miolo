// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFPage } from '@cantoo/pdf-lib';
import { Book } from '../book.js';
import { i18n } from '../i18n.js';
import { schema } from '../models/configuration.js';
import { printedPaper, singleSheetFlip } from './singleSheetFlip.js';

vi.spyOn(console, 'log').mockImplementation(() => {});

// pages on one sheet, both sides
const LAYOUTS = {
  '1_3rd': 12,
  A7_2_16s: 32,
  a_3_6s: 36,
  a9_3_3_4: 40,
  a_4_8s: 64,
  a10_6_10s: 120,
};

/** Builds one full sheet and records where write_single_page() draws each page on each side. */
async function printedSides(settings, pageCount) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([420, 595]).drawLine({ start: { x: 1, y: 1 }, end: { x: 9, y: 9 } });
  }
  const book = new Book(schema.parse({ flyleafs: 0, ...settings }));
  book.inputpdf = 'test.pdf';
  book.currentdoc = await PDFDocument.load(await doc.save());
  book.fixBlankPages();
  await book.createpages();

  const numbers = new Map(); // embedded page -> page number
  const embedPdf = PDFDocument.prototype.embedPdf;
  vi.spyOn(PDFDocument.prototype, 'embedPdf').mockImplementation(async function (pdf, indices) {
    const embedded = await embedPdf.call(this, pdf, indices);
    embedded.forEach((page, i) => numbers.set(page, indices[i] + 1));
    return embedded;
  });
  const sides = new Map(); // printed page -> what is on it
  vi.spyOn(PDFPage.prototype, 'drawPage').mockImplementation(function (page, options) {
    const { x, y, width, height, rotate } = options;
    const down = rotate.angle === 180;
    if (!sides.has(this)) sides.set(this, []);
    sides.get(this).push({
      number: numbers.get(page),
      down,
      center: down ? [x - width / 2, y - height / 2] : [x + width / 2, y + height / 2],
    });
  });
  await book.buildOutputs(false);
  return { book, sides: [...sides].map(([page, pages]) => ({ size: page.getSize(), pages })) };
}

// Turns the sheet over the given edge and checks that every page has its own back behind it.
function backsMatch([front, back], edge) {
  const { width, height } = front.size;
  const overSide = (edge === 'long') === height >= width;
  return front.pages.every(({ number, down, center }) => {
    const mate = back.pages.find((p) => p.number === (number % 2 ? number + 1 : number - 1));
    if (!mate) return false;
    const [x, y] = mate.center;
    const [cx, cy] = overSide ? [width - x, y] : [x, height - y];
    return (
      Math.hypot(cx - center[0], cy - center[1]) < 3 && (overSide ? mate.down : !mate.down) === down
    );
  });
}

describe('singleSheetFlip', () => {
  beforeAll(() => i18n.init());
  afterEach(() => vi.mocked(PDFPage.prototype.drawPage).mockRestore?.());

  const cases = Object.keys(LAYOUTS).flatMap((sigFormat) =>
    ['duplex', 'single'].flatMap((printerType) =>
      [false, true].flatMap((paperRotation90) =>
        ['wacky_pack', 'wacky_gap'].map((wackySpacing) => ({
          sigFormat,
          printerType,
          paperRotation90,
          wackySpacing,
        }))
      )
    )
  );

  it.each(cases)('puts each page behind its front: %o', async (settings) => {
    const { book, sides } = await printedSides(settings, LAYOUTS[settings.sigFormat]);
    vi.mocked(PDFDocument.prototype.embedPdf).mockRestore();
    expect(sides).toHaveLength(2);
    const { width, height } = sides[0].size;
    expect([width, height]).toEqual(printedPaper(settings.sigFormat, book.papersize));
    const edge = singleSheetFlip(settings.sigFormat, book.papersize, book.duplex);
    expect(backsMatch(sides, edge)).toBe(true);
    expect(backsMatch(sides, edge === 'long' ? 'short' : 'long')).toBe(false);
  });

  it('has no edge for the zine, printed on one side', async () => {
    const { book, sides } = await printedSides({ sigFormat: '8_zine' }, 8);
    vi.mocked(PDFDocument.prototype.embedPdf).mockRestore();
    expect(sides).toHaveLength(1);
    expect(singleSheetFlip('8_zine', book.papersize)).toBe(null);
  });
});
