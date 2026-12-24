// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { saveAs } from 'file-saver';
import { Book } from '../book';
import { i18n } from '../i18n';
import { schema } from '../models/configuration';
import { downloadContents, makesSinglePdf } from './download';

vi.mock('file-saver', () => ({ saveAs: vi.fn() }));
vi.spyOn(console, 'log').mockImplementation(() => {});

// The test environment has no localStorage, which the saved settings read
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
});

describe('makesSinglePdf', () => {
  it('is a single PDF only when printing duplex', () => {
    expect(makesSinglePdf({ sigFormat: 'booklet', printFile: 'both', printerType: 'duplex' })).toBe(
      true
    );
    expect(makesSinglePdf({ sigFormat: 'booklet', printFile: 'both', printerType: 'single' })).toBe(
      false
    );
  });

  it('follows the chosen files for signatures', () => {
    const sig = { sigFormat: 'standardsig', printerType: 'duplex' };
    expect(makesSinglePdf({ ...sig, printFile: 'aggregated' })).toBe(true);
    expect(makesSinglePdf({ ...sig, printFile: 'both' })).toBe(false);
    expect(makesSinglePdf({ ...sig, printFile: 'signatures' })).toBe(false);
  });

  it('is a single PDF for the special layouts', () => {
    expect(makesSinglePdf({ sigFormat: '8_zine', printFile: 'both', printerType: 'duplex' })).toBe(
      true
    );
  });
});

describe('downloadContents', () => {
  beforeAll(() => i18n.init());

  const folded = ['standardsig', 'customsig'].flatMap((sigFormat) =>
    ['both', 'aggregated', 'signatures'].map((printFile) => ({ sigFormat, printFile }))
  );
  const others = [
    ...['booklet', 'perfect', '8_zine', '1_3rd', 'A7_2_16s'],
    ...['a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'],
  ].map((sigFormat) => ({ sigFormat, printFile: 'both' }));
  const cases = [...folded, ...others].flatMap((settings) =>
    ['duplex', 'single'].map((printerType) => ({ ...settings, printerType }))
  );

  it.each(cases)('matches the files made: %o', async (settings) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 40; i++) {
      doc.addPage([420, 595]).drawLine({ start: { x: 1, y: 1 }, end: { x: 9, y: 9 } });
    }
    const book = new Book(schema.parse({ ...settings, customSigLength: '5, 4, 2' }));
    book.inputpdf = 'Meu Livro: v2.PDF';
    book.currentdoc = await PDFDocument.load(await doc.save());
    book.fixBlankPages();
    await book.createpages();
    const saved = await book.createoutputfiles(false);

    expect(saveAs.mock.lastCall[1]).toBe(saved);
    expect(
      downloadContents({
        ...settings,
        inputpdf: book.inputpdf,
        signatures: book.book.pagelistdetails.length,
      })
    ).toEqual({
      pdfs: book.zip.file(/\.pdf$/).length,
      file: saved,
      zip: saved.endsWith('.zip'),
    });
  });
});
