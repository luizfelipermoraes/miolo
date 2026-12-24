// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Book } from '../book.js';
import { schema } from '../models/configuration.js';
import { singleSheets } from './singleSheet.js';

vi.spyOn(console, 'log').mockImplementation(() => {});

async function layOut(settings, pages) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([420, 595]).drawLine({ start: { x: 1, y: 1 }, end: { x: 9, y: 9 } });
  }
  const book = new Book(schema.parse(settings));
  book.inputpdf = 'test.pdf';
  book.currentdoc = await PDFDocument.load(await doc.save());
  book.fixBlankPages();
  await book.createpages();
  return book;
}

const numbers = (side) => (side?.pages ?? []).flatMap((page) => page.number ?? []);

describe('singleSheets', () => {
  it.each(['1_3rd', 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'])(
    'puts every page of %s on the paper once',
    async (sigFormat) => {
      const sheets = singleSheets(await layOut({ sigFormat, foreEdgePaddingPt: 10 }, 130));
      const placed = sheets.flatMap(({ front, back }) => [...numbers(front), ...numbers(back)]);
      expect(placed.sort((a, b) => a - b)).toEqual(Array.from({ length: 130 }, (_, i) => i + 1));
      for (const { paper, front, back } of sheets) {
        for (const [x, y] of [front, back]
          .flatMap((side) => side?.pages ?? [])
          .flatMap((p) => p.corners)) {
          expect(x).toBeGreaterThan(-2);
          expect(x).toBeLessThan(paper[0] + 2);
          expect(y).toBeGreaterThan(-2);
          expect(y).toBeLessThan(paper[1] + 2);
        }
      }
    }
  );

  it('prints the zine on one side, with the folds of its grid', async () => {
    const [sheet, ...rest] = singleSheets(await layOut({ sigFormat: '8_zine' }, 20));
    expect(rest).toEqual([]);
    expect(sheet.back).toBe(null);
    expect(numbers(sheet.front)).toEqual([8, 1, 2, 3, 7, 6, 5, 4]);
    expect(sheet.front.pages.map((page) => page.rotation)).toEqual([
      0, 0, 0, 0, 180, 180, 180, 180,
    ]);
    expect(sheet.cells).toHaveLength(8);
  });

  it('has no back when all of it would be blank', async () => {
    const [sheet] = singleSheets(await layOut({ sigFormat: '1_3rd' }, 1));
    expect(numbers(sheet.front)).toEqual([1]);
    expect(sheet.back).toBe(null);
  });

  it('keeps a last sheet whose only pages are on its back', async () => {
    const sheets = singleSheets(await layOut({ sigFormat: 'a_3_6s' }, 37));
    expect(sheets).toHaveLength(2);
    expect(numbers(sheets[1].front)).toEqual([37]);
    expect(sheets[1].back).toBe(null);
  });

  it.each(['1_3rd', 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'])(
    'puts the back of %s right behind its front, however few pages there are',
    async (sigFormat) => {
      for (const pages of [1, 5, 7, 13, 25]) {
        const [{ paper, front, back }] = singleSheets(await layOut({ sigFormat }, pages));
        if (!back) continue;
        // every place on the back is the mirror of one on the front, flipped on either edge
        const near = (a, b) => Math.abs(a - b) < 1;
        for (const {
          center: [x, y],
        } of back.pages) {
          const behind = front.pages.some(
            ({ center: [u, v] }) => near(u, paper[0] - x) && (near(v, y) || near(v, paper[1] - y))
          );
          expect(behind).toBe(true);
        }
      }
    }
  );

  it.each([{ wackySpacing: 'wacky_pack' }, { wackySpacing: 'wacky_gap' }])(
    'never draws a cut or fold line across a page (%o)',
    async (settings) => {
      for (const sigFormat of ['1_3rd', 'a9_3_3_4']) {
        for (const pages of [3, 40]) {
          const [{ front }] = singleSheets(await layOut({ sigFormat, ...settings }, pages));
          const long = front.marks.lines.filter(
            ({ start, end }) => start.y === end.y && Math.abs(start.x - end.x) > 100
          );
          expect(long.length).toBeGreaterThan(0);
          for (const { start } of long) {
            for (const { corners } of front.pages) {
              const ys = corners.map(([, y]) => y);
              const across = start.y > Math.min(...ys) + 1 && start.y < Math.max(...ys) - 1;
              expect(across).toBe(false);
            }
          }
        }
      }
    }
  );

  it('keeps both files in step when it prints in two passes', async () => {
    for (const [sigFormat, pages, count] of [
      ['a_3_6s', 37, 2],
      ['1_3rd', 1, 1],
    ]) {
      const book = await layOut({ sigFormat, printerType: 'single' }, pages);
      await book.buildOutputs(false);
      const files = Object.values(book.zip.files).filter((file) => file.name.endsWith('.pdf'));
      expect(files).toHaveLength(2);
      for (const file of files) {
        const pdf = await PDFDocument.load(await file.async('uint8array'));
        expect(pdf.getPageCount()).toBe(count);
      }
    }
  });
});
