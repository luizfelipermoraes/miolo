import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Book } from '../book.js';
import { schema } from '../models/configuration.js';
import { bookView } from '../ui/bookView.js';
import { flipEdge, rotatePageFor, sheetAt } from './sheetGeometry.js';

vi.spyOn(console, 'log').mockImplementation(() => {});

async function layOut(settings, pages = 64) {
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

// Turns the printed sheet over the given edge and checks that every page has its own back behind it.
function backsMatch({ paper: [W, H], front, back }, edge) {
  const overSide = (edge === 'long') === H >= W;
  const up = (r) => [-Math.sin((r * Math.PI) / 180), Math.cos((r * Math.PI) / 180)];
  return front.pages.every((page) => {
    const mate = back.pages.find(
      (p) => p.number === (page.number % 2 ? page.number + 1 : page.number - 1)
    );
    if (!mate) return false;
    const [x, y] = mate.center;
    const [ux, uy] = up(mate.rotation);
    const [cx, cy, vx, vy] = overSide ? [W - x, y, -ux, uy] : [x, H - y, ux, -uy];
    const [px, py] = up(page.rotation);
    return (
      Math.hypot(cx - page.center[0], cy - page.center[1]) < 1 &&
      Math.hypot(vx - px, vy - py) < 0.01
    );
  });
}

describe('flipEdge', () => {
  const layouts = ['folio', 'quarto', 'octavo', 'sextodecimo'];
  const cases = layouts.flatMap((pageLayout) =>
    [false, true].flatMap((paperRotation90) =>
      [false, true].map((rotatePage) => ({ pageLayout, paperRotation90, rotatePage }))
    )
  );

  it.each(cases)('puts each page behind its front: %o', async (settings) => {
    const book = await layOut({ ...settings, flyleafs: 0, sigLength: 2 });
    const edge = flipEdge(book.papersize, settings.rotatePage);
    const sheet = sheetAt(book, 0, 1);
    expect(backsMatch(sheet, edge)).toBe(true);
    expect(backsMatch(sheet, edge === 'long' ? 'short' : 'long')).toBe(false);
    expect(rotatePageFor(book.papersize, edge)).toBe(settings.rotatePage);
  });
});

describe('bookView', () => {
  it('describes signatures, blanks and page ranges', async () => {
    const view = bookView(await layOut({ sigLength: 4 }, 28));
    expect(view).toMatchObject({ kind: 'signatures', sheets: 8, blanks: 4, missing: 0 });
    expect(view.signatures).toEqual([
      { sheets: 4, first: 1, last: 14 },
      { sheets: 4, first: 15, last: 28 },
    ]);
  });

  it('says which pages custom signatures leave out', async () => {
    const view = bookView(await layOut({ sigFormat: 'customsig', customSigLength: '4, 3' }, 28));
    expect(view).toMatchObject({ sheets: 7, missing: 1, leftOut: [27, 28] });
  });

  it.each(['booklet', 'perfect'])('counts the sheets of %s', async (sigFormat) => {
    const view = bookView(await layOut({ sigFormat, flyleafs: 0 }, 32));
    expect(view).toMatchObject({ kind: sigFormat, sheets: 8 });
  });

  it.each(['8_zine', '1_3rd', 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'])(
    'has no signatures in %s',
    async (sigFormat) => {
      const view = bookView(await layOut({ sigFormat }, 32));
      expect(view.kind).toBe('single');
      expect(view.signatures).toEqual([]);
    }
  );
});
