// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { expect, describe, it } from 'vitest';
import { PDFDocument, decodePDFRawStream } from '@cantoo/pdf-lib';
import { Book } from './book';
import { schema } from './models/configuration';

describe('Book model', () => {
  // TODO confirm that this is what a newly created book (that is, without any settings changed) should look like; I've copied the result from how it currently works assuming it's working as-intended
  const defaultBook = {
    inputpdf: null,
    duplex: true,
    duplexrotate: false,
    papersize: [595, 842],
    flyleafs: 1,
    spineoffset: false,
    format: 'standardsig',
    sigsize: 4,
    customsig: false,
    input: null,
    currentdoc: null,
    pagecount: null,
    sourcePageCount: null,
    selectedPages: [],
    cropbox: null,
    orderedpages: [],
    rearrangedpages: [],
    filelist: [],
    zip: null,
    page_layout: {
      rotations: [[-90], [-90]],
      landscape: true,
      rows: 2,
      cols: 1,
      per_sheet: 4,
    },
    alt_layout: null,
    per_sheet: 4,
    cropmarks: false,
    pdfEdgeMarks: false,
    cutmarks: false,
    fore_edge_padding_pt: 0,
    pack_pages: true,
    padding_pt: {
      binding: 0,
      bottom: 0,
      fore_edge: 0,
      top: 0,
    },
    sewingMarks: {
      sewingMarkLocation: 'all',
      amount: 3,
      isEnabled: false,
      marginPt: 72,
      tapeWidthPt: 36,
    },
    managedDoc: null,
    page_positioning: 'centered',
    page_scaling: 'lockratio',
    paper_rotation_90: false,
    source_rotation: 'none',
    pageRange: '',
    print_file: 'both',
    signatureconfig: [],
    sigOrderMarks: false,
  };

  it('returns a new Book', () => {
    const defaultConfiguration = schema.parse({});
    const expected = defaultBook;
    const actual = new Book(defaultConfiguration);
    expect(actual).toEqual(expected);
  });

  it('creates a pagelist from the selected page range before flyleaf and padding', async () => {
    const configuration = schema.parse({
      pageRange: '2-4',
      flyleafs: 1,
    });
    const book = new Book(configuration);
    const pdf = await PDFDocument.create();

    for (let i = 0; i < 8; i++) {
      pdf.addPage([100, 100]);
    }

    book.currentdoc = pdf;
    book.createpagelist();

    expect(book.sourcePageCount).toBe(8);
    expect(book.selectedPages).toEqual([1, 2, 3]);
    expect(book.pagecount).toBe(3);
    expect(book.orderedpages).toEqual(['b', 'b', 1, 2, 3, 'b', 'b', 'b']);
  });
  it('ignores zero-size pages when picking the reference crop box', async () => {
    const book = new Book(schema.parse({}));
    const pdf = await PDFDocument.create();
    pdf.addPage([100, 150]);
    pdf.addPage([100, 150]);
    pdf.addPage([0, 0]);

    book.currentdoc = pdf;
    book.fixBlankPages();
    await book.createpages();

    expect(book.cropbox.width).toBe(100);
    expect(book.cropbox.height).toBe(150);
  });

  const layOut = async (settings, sizes) => {
    const book = new Book(schema.parse(settings));
    book.currentdoc = await PDFDocument.create();
    sizes.forEach((size) => book.currentdoc.addPage(size));
    book.fixBlankPages();
    await book.createpages();
    return book;
  };

  it('fits the largest page of the range, wherever a smaller one is', async () => {
    const [a5, a6, a4] = [
      [420, 595],
      [298, 420],
      [595, 842],
    ];
    const last = await layOut({}, [a5, a5, a5, a6]);
    expect([last.cropbox.width, last.cropbox.height]).toEqual(a5);
    const outside = await layOut({ pageRange: '1-3' }, [a5, a5, a5, a4]);
    expect([outside.cropbox.width, outside.cropbox.height]).toEqual(a5);
  });

  it('turns pages towards the binding from the first one of the range', async () => {
    // a turned page is drawn by an operator of its own: compare where the first two are drawn from
    const origins = async (pageRange) => {
      const book = await layOut(
        { sourceRotation: 'in_binding', pageRange },
        Array(8).fill([420, 595])
      );
      const drawn = await PDFDocument.load(await book.managedDoc.save());
      return book.selectedPages.slice(0, 2).map((index) => {
        const contents = drawn.getPage(index).node.Contents();
        const streams = contents.asArray ? contents.asArray() : [contents];
        const text = streams
          .map((ref) => decodePDFRawStream(drawn.context.lookup(ref) ?? ref).decode())
          .map((bytes) => new TextDecoder().decode(bytes))
          .join(' ');
        return text.match(/1 0 0 1 (\d+) (\d+) cm/).slice(1, 3);
      });
    };
    expect(await origins('2-7')).toEqual(await origins('1-6'));
  });

  // TODO test update
  // TODO test openPDF
  // TODO test createoutputfiles
  // TODO test createPages
});
