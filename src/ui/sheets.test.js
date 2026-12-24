// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Book } from '../book.js';
import { i18n } from '../i18n.js';
import { schema } from '../models/configuration.js';
import { sheetAt } from '../utils/sheetGeometry.js';
import { bookView } from './bookView.js';
import { createSheets, positionSvg, readingView } from './sheets.js';

vi.spyOn(console, 'log').mockImplementation(() => {});

const media = { matches: false, addEventListener() {} };
vi.stubGlobal('matchMedia', () => media);
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
  }
);
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    unobserve() {}
  }
);

async function layOut(settings, pages = 64) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([420, 595]).drawLine({ start: { x: 1, y: 1 }, end: { x: 9, y: 9 } });
  }
  const book = new Book(schema.parse({ flyleafs: 0, ...settings }));
  book.inputpdf = 'test.pdf';
  book.currentdoc = await PDFDocument.load(await doc.save());
  book.fixBlankPages();
  await book.createpages();
  return book;
}

const texts = {
  sheet_signature: 'Caderno {n}',
  sheet_title: 'Folha {n}',
  sheet_count_many: '{n} folhas',
  sheet_page_many: 'páginas {first} a {last}',
  sheet_blank: 'em branco',
  sheet_place: '{n} de {total}',
  sheet_place_sheet: 'Folha {n} de {total}',
};

let root, sheets, onSelect;
const $ = (selector) => root.querySelector(selector);
const heading = () => $('h2').textContent;
const press = (key) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const show = (book, selected = 0) => sheets.render(book, bookView(book), { selected });

beforeEach(async () => {
  await i18n.init();
  Object.assign(i18n.translations, texts);
  media.matches = false;
  document.body.innerHTML = '<section></section>';
  root = document.querySelector('section');
  root.scrollIntoView = () => {};
  onSelect = vi.fn();
  sheets = createSheets(root, { onSelect, thumbs: { open() {}, draw: () => () => {} } });
});

describe('readingView', () => {
  const layouts = ['folio', 'quarto', 'octavo', 'sextodecimo'];
  const cases = layouts.flatMap((pageLayout) =>
    [false, true].map((rotatePage) => ({ pageLayout, rotatePage }))
  );
  it.each(cases)('turns %o to be read, and keeps every page on the paper', async (settings) => {
    const book = await layOut(settings);
    const sheet = sheetAt(book, 0, 0);
    for (const side of [sheet.front, sheet.back]) {
      const view = readingView(sheet.paper, sheet.cells, side);
      expect(view.pages.every((page) => page.angle % 180 === 0)).toBe(true);
      expect(view.width > view.height).toBe(['folio', 'octavo'].includes(settings.pageLayout));
      for (const { x, y, w, h } of view.pages) {
        expect(x - w / 2).toBeGreaterThan(-1);
        expect(x + w / 2).toBeLessThan(view.width + 1);
        expect(y - h / 2).toBeGreaterThan(-1);
        expect(y + h / 2).toBeLessThan(view.height + 1);
      }
    }
    const front = readingView(sheet.paper, sheet.cells, sheet.front);
    if (settings.pageLayout === 'folio') {
      expect(front.pages.map((page) => page.number)).toEqual([8, 9]);
      expect(front.folds).toEqual({ x: [0.5], y: [] });
    }
  });
});

describe('positionSvg', () => {
  it.each([1, 2, 4, 6, 12, 65, 300])('fits %i sheets in the drawing', (count) => {
    for (const current of [0, count - 1]) {
      const svg = positionSvg(count, current);
      const stroke = Number(svg.match(/stroke-width="([\d.]+)"/)[1]);
      const numbers = [...svg.matchAll(/M84 (-?[\d.]+)H([\d.]+)/g)];
      expect(svg.match(/<path/g).length).toBeLessThanOrEqual(12);
      for (const [, top, straight] of numbers) {
        expect(Number(top) - stroke / 2).toBeGreaterThanOrEqual(0);
        expect(Number(straight)).toBeLessThan(84);
      }
    }
  });
});

describe('createSheets', () => {
  it('lists the sheets of the signature with their page numbers', async () => {
    show(await layOut({ sigLength: 4 }), 1);
    expect(heading()).toBe('Caderno 2, páginas 17 a 32');
    expect(root.querySelectorAll('.sheet')).toHaveLength(4);
    expect($('.sheet .sheet-side.is-front .sheet-numbers').textContent).toBe('2425');
    expect($('.sheets-nav span').textContent).toBe('2 de 4');
    $('.sheets-nav [data-step="1"]').click();
    expect(onSelect).toHaveBeenCalledWith(2);
  });

  it('says the sheets of booklets and custom signatures, and hides the arrows for one', async () => {
    show(await layOut({ sigFormat: 'booklet' }));
    expect(heading()).toBe('Caderno 1, 16 folhas, páginas 1 a 64');
    expect($('.sheets-nav').hidden).toBe(true);
  });

  it('enlarges a sheet, goes through them with the arrows and comes back', async () => {
    const book = await layOut({ sigLength: 4 });
    show(book);
    root.querySelectorAll('.sheet-where button')[1].click();
    expect(heading()).toBe('Caderno 1, folha 2');
    press('ArrowRight');
    expect($('.sheets-nav span').textContent).toBe('Folha 3 de 4');
    show(book);
    expect(heading()).toBe('Caderno 1, folha 3');
    press('Escape');
    expect(root.classList.contains('is-enlarged')).toBe(false);
    expect(document.activeElement).toBe(root.querySelectorAll('.sheet-where button')[2]);

    root.querySelectorAll('.sheet-where button')[1].click();
    show(book, 1);
    expect(root.classList.contains('is-enlarged')).toBe(false);
  });

  it('shows perfect binding one sheet at a time', async () => {
    show(await layOut({ sigFormat: 'perfect' }));
    expect(heading()).toBe('Folha 1, páginas 1 a 4');
    expect($('.sheets-back').hidden).toBe(true);
    press('ArrowRight');
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('goes through the sheets of a single-sheet layout', async () => {
    show(await layOut({ sigFormat: '1_3rd' }, 24));
    expect(heading()).toBe('Folha 1, páginas 1 a 12');
    press('ArrowRight');
    expect(heading()).toBe('Folha 2, páginas 13 a 24');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('gives a phone a tab per sheet, or arrows when they are many', async () => {
    media.matches = true;
    show(await layOut({ sigLength: 4 }));
    root.querySelectorAll('.sheets-tabs input')[2].click();
    expect(root.querySelectorAll('.sheet')[2].classList.contains('is-current')).toBe(true);
    show(await layOut({ sigLength: 8 }));
    expect($('.sheets-tabs').hidden).toBe(true);
    expect($('.sheets-stepper').hidden).toBe(false);
  });

  it('says when a signature is all blank', async () => {
    show(await layOut({ sigLength: 1, flyleafs: 2 }));
    expect(heading()).toBe('Caderno 1, em branco');
  });
});
