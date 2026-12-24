import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Book } from '../book.js';
import { schema } from '../models/configuration.js';
import { sheetAt } from '../utils/sheetGeometry.js';
import { bookView } from './bookView.js';
import {
  backToBack,
  fileNames,
  foldPairs,
  guideSteps,
  sheetNumbers,
  singleSides,
} from './guideSteps.js';

vi.spyOn(console, 'log').mockImplementation(() => {});

async function layOut(settings, pages = 64, name = 'Livro.pdf') {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    doc.addPage([420, 595]).drawLine({ start: { x: 1, y: 1 }, end: { x: 9, y: 9 } });
  }
  const book = new Book(schema.parse({ flyleafs: 0, ...settings }));
  book.inputpdf = name;
  book.currentdoc = await PDFDocument.load(await doc.save());
  book.fixBlankPages();
  await book.createpages();
  return book;
}

// the same call the interface makes, with the texts left as keys
const guide = (book) => {
  const names = fileNames(book, (key, vars = {}) => [key, ...Object.values(vars)].join(' '));
  return guideSteps(book, bookView(book), names);
};
const lines = (step) =>
  step.blocks.flatMap((block) => [
    ...(block.text ?? block.list ?? []),
    ...[block.hint, block.label, block.check].filter(Boolean),
  ]);
const line = (steps, key) => steps.flatMap(lines).find(([name]) => name === key);

/*
 * Folding, simulated. The sheet lies front up as piles of faces, top to bottom, one pile per page
 * position: { col, row, faces: [{ page, up }] }, up being the way the page stands, [x, y].
 */
const flipped = (faces, axis) =>
  [...faces]
    .reverse()
    .map(({ page, up: [x, y] }) => ({ page, up: axis === 'col' ? [-x, y] : [x, -y] }));

/** Folds what is past the line over (or under) the rest; tells which pages touched. */
function fold(piles, axis, at, over) {
  const other = axis === 'col' ? 'row' : 'col';
  const result = piles.filter((p) => p[axis] < at).map((p) => ({ ...p }));
  const touching = [];
  piles
    .filter((p) => p[axis] >= at)
    .forEach((moved) => {
      const place = { [axis]: 2 * at - 1 - moved[axis], [other]: moved[other] };
      const faces = flipped(moved.faces, axis);
      const under = result.find((p) => p[axis] === place[axis] && p[other] === place[other]);
      if (!under) {
        result.push({ ...place, faces });
        return;
      }
      const [top, bottom] = over ? [faces, under.faces] : [under.faces, faces];
      touching.push([top[top.length - 1].page, bottom[0].page].sort((a, b) => a - b));
      under.faces = [...top, ...bottom];
    });
  return { piles: result, touching };
}

const has = (touching, pair) => touching.some(([a, b]) => a === pair[0] && b === pair[1]);

/** The only fold in half that makes the pair meet. */
function foldInHalf(piles, pair) {
  const found = ['col', 'row'].flatMap((axis) => {
    const places = piles.map((p) => p[axis]);
    const [low, high] = [Math.min(...places), Math.max(...places)];
    if (low === high) return [];
    return [true, false]
      .map((over) => ({ axis, over, ...fold(piles, axis, (low + high + 1) / 2, over) }))
      .filter(({ touching }) => has(touching, pair));
  });
  expect(found).toHaveLength(1);
  return found[0];
}

/** One pile that reads like a book: in order, every page upright, bound on the left of page 1. */
function expectBook(piles, pages, lastFold) {
  expect(piles).toHaveLength(1);
  let { faces } = piles[0];
  // the last fold is at the high side of what is left; over a column it is on the right
  let spine = lastFold === 'col' ? [1, 0] : [0, 1];
  if (faces[0].page !== pages[0]) {
    faces = flipped(faces, 'col');
    spine = [-spine[0], spine[1]];
  }
  expect(faces.map(({ page }) => page)).toEqual(pages);
  const [[x, y]] = faces.map(({ up }) => up);
  faces.forEach(({ up }) => {
    expect(up[0]).toBeCloseTo(x);
    expect(up[1]).toBeCloseTo(y);
  });
  expect(spine[0]).toBeCloseTo(-y);
  expect(spine[1]).toBeCloseTo(x);
}

const up = (rotation) => [
  -Math.sin((rotation * Math.PI) / 180),
  Math.cos((rotation * Math.PI) / 180),
];

/** A sheet of a folded format, as sheetAt() says it prints, turned over the edge the guide gives. */
function printedSheet(book, signature, sheet) {
  const { paper, cells, front, back } = sheetAt(book, signature, sheet);
  const [W, H] = paper;
  const overSide = (bookView(book).flip === 'long') === H >= W;
  const { w, h } = cells[0];
  return front.pages.map((page) => {
    const [x, y] = page.center;
    const behind = back.pages.find(
      ({ center }) =>
        Math.hypot(
          (overSide ? W - center[0] : center[0]) - x,
          (overSide ? center[1] : H - center[1]) - y
        ) < 1
    );
    const [ux, uy] = up(behind.rotation);
    return {
      col: Math.floor(x / w),
      row: Math.floor(y / h),
      faces: [
        { page: page.number, up: up(page.rotation) },
        { page: behind.number, up: overSide ? [-ux, uy] : [ux, -uy] },
      ],
    };
  });
}

/** Part of a single-sheet layout, with its back behind it, turned over its side. */
function piece([front, back], rows, cols) {
  return front.slice(...rows).flatMap((row, r) =>
    row.slice(...cols).map((page, c) => {
      const behind = back[rows[0] + r][row.length - 1 - (cols[0] + c)];
      const way = (p) => [0, p.vFlip ? -1 : 1];
      return {
        col: c,
        row: r,
        faces: [
          { page: page.num + 1, up: way(page) },
          { page: behind.num + 1, up: way(behind) },
        ],
      };
    })
  );
}

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const layouts = ['folio', 'quarto', 'octavo', 'sextodecimo'];
const cases = layouts.flatMap((pageLayout) =>
  [false, true].flatMap((paperRotation90) =>
    [false, true].map((rotatePage) => ({ pageLayout, paperRotation90, rotatePage }))
  )
);

describe('folding', () => {
  it.each(cases)('reads in order after the folds it gives: %o', async (settings) => {
    const { per_sheet: count } = await layOut(settings);
    const book = await layOut({ ...settings, sigLength: 1 }, count);
    const pairs = foldPairs(sheetNumbers(book, 0, 0));
    expect(pairs).toHaveLength(Math.log2(count) - 1);
    let state = { piles: printedSheet(book, 0, 0) };
    pairs.forEach((pair, i) => {
      state = foldInHalf(state.piles, pair);
      // the front goes inside in the first fold
      if (i === 0) expect(state.over).toBe(true);
    });
    expectBook(state.piles, range(1, count), state.axis);
  });

  it.each(cases)('has the first sheet in the centre of the signature: %o', async (settings) => {
    const { per_sheet: count } = await layOut(settings);
    const book = await layOut({ ...settings, sigLength: 3 }, count * 3);
    const middle = (count * 3) / 2;
    const half = count / 2;
    [0, 1, 2].forEach((sheet) => {
      const pages = sheetNumbers(book, 0, sheet).slice(1);
      expect(pages).toEqual([
        ...range(middle - half * (sheet + 1) + 1, middle - half * sheet),
        ...range(middle + half * sheet + 1, middle + half * (sheet + 1)),
      ]);
      let state = { piles: printedSheet(book, 0, sheet) };
      foldPairs([null, ...pages]).forEach((pair) => (state = foldInHalf(state.piles, pair)));
      expectBook(state.piles, pages, state.axis);
    });
  });

  it.each(cases)('says what is on the back: %o', async (settings) => {
    const book = await layOut(settings);
    const { front, back } = backToBack(sheetNumbers(book, 0, 0));
    const pile = printedSheet(book, 0, 0).find(({ faces }) => faces[0].page === front);
    expect(pile.faces[1].page).toBe(back);
  });
});

describe('the steps', () => {
  it('uses the numbers of the book', async () => {
    const steps = guide(
      await layOut({ flyleafs: 1, sigOrderMarks: true }, 256, 'Dom Casmurro.pdf')
    );
    expect(steps.map(({ id }) => id)).toEqual(['test', 'rest', 'fold', 'stack', 'bind']);
    const file = 'out_imposed Dom Casmurro.pdf';
    expect(line(steps, 'guide_test_short')[1]).toEqual({ file });
    expect(line(steps, 'guide_check')[1]).toEqual({ front: 6, back: 5 });
    expect(steps[1].title).toEqual(['guide_rest_many', { n: 64 }]);
    expect(line(steps, 'guide_rest_pages_many')[1]).toMatchObject({
      file,
      pages: { from: 3, to: 130 },
    });
    expect(line(steps, 'guide_fold_once')[1]).toEqual({ a: 6, b: 7 });
    expect(line(steps, 'guide_nest')[1]).toEqual({ n: 4 });
    expect(line(steps, 'guide_nest_except_many')[1]).toEqual({ signatures: [15, 16, 17], n: 3 });
    expect(line(steps, 'guide_stack_marks')).toBeTruthy();
    expect(line(steps, 'guide_open_folds')).toBeUndefined();
  });

  it('lists every fold when there is more than one', async () => {
    const steps = guide(await layOut({ pageLayout: 'octavo', sigLength: 1 }, 32));
    const { list } = steps[2].blocks.find((block) => block.list);
    expect(list).toEqual([
      ['guide_fold_n', { n: 1, a: 2, b: 3 }],
      ['guide_fold_n', { n: 2, a: 4, b: 5 }],
      ['guide_fold_n', { n: 3, a: 8, b: 9 }],
    ]);
    expect(steps[2].title).toEqual(['guide_fold']);
    expect(line(steps, 'guide_open_folds')).toBeTruthy();
  });

  it('gives page numbers of the PDF when only some are printed', async () => {
    const steps = guide(await layOut({ pageRange: '1-5, 21-31' }));
    expect(line(steps, 'guide_check')[1]).toEqual({ front: 23, back: 22 });
    expect(line(steps, 'guide_fold_once')[1]).toEqual({ a: 23, b: 24 });
  });

  it('nests a booklet whole and has no stack', async () => {
    const steps = guide(await layOut({ sigFormat: 'booklet' }, 32));
    expect(steps.map(({ id }) => id)).toEqual(['test', 'rest', 'fold', 'bind']);
    expect(line(steps, 'guide_nest_all')[1]).toEqual({ n: 8 });
    expect(steps[3].title).toEqual(['guide_staple']);
  });

  it('folds and glues perfect binding, with nothing nested', async () => {
    const steps = guide(await layOut({ sigFormat: 'perfect' }, 32));
    expect(steps.map(({ title }) => title[0])).toEqual([
      'guide_test',
      'guide_rest_many',
      'guide_fold',
      'guide_stack_sheets',
      'guide_glue',
    ]);
    expect(steps[2].blocks.some((block) => block.nested)).toBe(false);
  });

  it('has nothing more to print when the book is one sheet', async () => {
    const steps = guide(await layOut({}, 4));
    expect(steps.map(({ id }) => id)).toEqual(['test', 'fold', 'bind']);
  });

  it('counts the sheets there are when the pages run out before the last signature', async () => {
    const steps = guide(await layOut({ sigLength: 4 }, 20));
    expect(steps[1].title).toEqual(['guide_rest_many', { n: 4 }]);
    expect(line(steps, 'guide_nest_sizes')[1]).toEqual({ sizes: [3, 2] });
  });

  it('lists the sizes of custom signatures', async () => {
    const custom = (customSigLength, pages) =>
      layOut({ sigFormat: 'customsig', customSigLength }, pages).then(guide);
    expect(line(await custom('4, 3, 5', 48), 'guide_nest_sizes')[1]).toEqual({ sizes: [4, 3, 5] });
    const steps = await custom('4, 4, 2, 4', 56);
    expect(line(steps, 'guide_nest_except_one')[1]).toEqual({ signatures: [3], n: 2 });
    const long = await custom('4,4,4,4,4,4,3,3,3,3', 144);
    expect(line(long, 'guide_nest_except_many')[1].signatures).toEqual([{ from: 7, to: 10 }]);
  });

  it('prints the sides one at a time without saying how the paper goes back', async () => {
    const steps = guide(await layOut({ printerType: 'single' }));
    expect(line(steps, 'guide_test_single')[1]).toMatchObject({
      front: 'out_imposed Livro - out_front.pdf',
      back: 'out_imposed Livro - out_back.pdf',
    });
    expect(line(steps, 'guide_rest_sides_many')[1].pages).toEqual({ from: 2, to: 16 });
    // the second sheet: 3 to 6 and 11 to 14
    expect(line(steps, 'guide_rest_order')[1]).toEqual({ front: 6, back: 5 });
    expect(line(steps, 'guide_test_flip')).toBeUndefined();
  });

  it('mentions the staircase of the order marks, whichever way the first page is turned', async () => {
    const settings = { sigOrderMarks: true, pageLayout: 'quarto', sigLength: 2 };
    expect(line(guide(await layOut(settings)), 'guide_stack_marks')).toBeTruthy();
    const turned = guide(await layOut({ ...settings, rotatePage: true }));
    expect(line(turned, 'guide_stack_marks')).toBeTruthy();
  });

  it('survives a book of blank pages', async () => {
    const book = await layOut({ flyleafs: 5, sigLength: 1, pageLayout: 'quarto' }, 1);
    expect(line(guide(book), 'guide_check')).toBeUndefined();
    expect(line(guide(book), 'guide_fold_times')).toBeTruthy();
  });
});

describe('the file to open', () => {
  const formats = ['booklet', 'perfect', 'standardsig', 'customsig', '8_zine', '1_3rd'];
  const all = [...formats, 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'].flatMap(
    (sigFormat) =>
      ['duplex', 'single'].flatMap((printerType) =>
        ['aggregated', 'signatures', 'both'].map((printFile) => ({
          sigFormat,
          printerType,
          printFile,
        }))
      )
  );

  it.each(all)('is in the download: %o', async (settings) => {
    const { i18n } = await import('../i18n.js');
    await i18n.init();
    const book = await layOut({ ...settings, customSigLength: '2, 2' }, 16, 'Um: livro?.pdf');
    await book.buildOutputs(false);
    const { file, front, back } = fileNames(book, (key, vars) => i18n.t(key, vars));
    const names = file ? [file] : [front, back];
    names.forEach((name) => expect(book.filelist).toContain(name));
  });

  it('pads the number of the first signature', async () => {
    const book = await layOut({ printFile: 'signatures', sigLength: 1 }, 48);
    const names = fileNames(book, (key, vars = {}) => [key, ...Object.values(vars)].join(' '));
    expect(names.file).toBe('out_signatures_folder/out_signature Livro 01 12.pdf');
    const steps = guideSteps(book, bookView(book), names);
    expect(line(steps, 'guide_rest_pages_many')).toBeUndefined();
    expect(line(steps, 'guide_rest_files_many')[1]).toEqual({ n: 11 });
  });
});

describe('single-sheet layouts', () => {
  /** Zigzag: each fold goes the other way from the one before. Then in half. */
  function zigzagThenHalf(piles, axis, folds, middle, half) {
    const ways = [true, false].map((first) => {
      let state = piles;
      folds.forEach((at, i) => (state = fold(state, axis, at, i % 2 === 0 ? first : !first).piles));
      return state;
    });
    const found = ways.flatMap((state) =>
      [true, false]
        .map((over) => fold(state, 'col', half, over))
        .filter(({ touching }) => has(touching, middle))
    );
    return found.map(({ piles: result }) => result);
  }
  const reads = (results, pages) =>
    results.some((piles) => {
      const order = piles[0].faces.map(({ page }) => page);
      if (order[0] !== pages[0]) order.reverse();
      return piles.length === 1 && order.join() === pages.join();
    });
  const middles = (steps) => steps.flatMap(lines).filter(([key]) => key === 'guide_cut_middle');

  it('folds thirds in a zigzag and then in half', async () => {
    const book = await layOut({ sigFormat: '1_3rd' }, 24);
    const sides = singleSides(book);
    expect(middles(guide(book))).toEqual([['guide_cut_middle', { n: 1, a: 6, b: 7 }]]);
    const results = zigzagThenHalf(piece(sides, [0, 3], [0, 2]), 'row', [2, 1], [6, 7], 1);
    expect(reads(results, range(1, 12))).toBe(true);
  });

  it.each([
    ['a_3_6s', 36, 6, [4, 2], [6, 7], 12],
    ['a_4_8s', 64, 8, [6, 4, 2], [8, 9], 16],
  ])('folds each strip of %s in a zigzag and then in half', async (...args) => {
    const [sigFormat, pages, cols, folds, middle, count] = args;
    const book = await layOut({ sigFormat }, pages);
    const [front, back] = singleSides(book);
    const steps = guide(book);
    expect(middles(steps)).toEqual([['guide_cut_middle', { n: 1, a: middle[0], b: middle[1] }]]);
    expect(line(steps, 'guide_test_short')).toBeTruthy();
    // the first signature is the strip at the top
    const strip = piece([front, back], [front.length - 1, front.length], [0, cols]);
    expect(reads(zigzagThenHalf(strip, 'col', folds, middle, 1), range(1, count))).toBe(true);
  });

  it('makes two signatures of each strip of 60 per side', async () => {
    const book = await layOut({ sigFormat: 'a10_6_10s' }, 120);
    const [front, back] = singleSides(book);
    expect(middles(guide(book)).map(([, vars]) => vars)).toEqual([
      { n: 1, a: 4, b: 5 },
      { n: 2, a: 14, b: 15 },
    ]);
    const cut = (cols) => piece([front, back], [5, 6], cols);
    expect(reads(zigzagThenHalf(cut([0, 4]), 'col', [2], [4, 5], 1), range(1, 8))).toBe(true);
    expect(reads(zigzagThenHalf(cut([4, 10]), 'col', [4, 2], [14, 15], 1), range(9, 20))).toBe(
      true
    );
  });

  const foldList = (steps, s) =>
    steps
      .flatMap(lines)
      .filter(([key, vars]) => key === 'guide_cut_fold' && vars.s === s)
      .map(([, { a, b }]) => [a, b]);

  it('folds each half of 16 per side three times', async () => {
    const book = await layOut({ sigFormat: 'A7_2_16s' }, 32);
    const steps = guide(book);
    let state = { piles: piece(singleSides(book), [0, 4], [0, 2]) };
    foldList(steps, 1).forEach((pair) => (state = foldInHalf(state.piles, pair)));
    expectBook(state.piles, range(1, 16), state.axis);
    expect(line(steps, 'guide_test_long')).toBeTruthy();
  });

  it('folds the three pieces of 20 per side', async () => {
    const book = await layOut({ sigFormat: 'a9_3_3_4' }, 40);
    const sides = singleSides(book);
    const steps = guide(book);
    expect(middles(steps).map(([, vars]) => vars)).toEqual([
      { n: 1, a: 6, b: 7 },
      { n: 2, a: 18, b: 19 },
    ]);
    [
      [[0, 2], [6, 7], range(1, 12)],
      [[2, 4], [18, 19], range(13, 24)],
    ].forEach(([cols, middle, pages]) => {
      const results = zigzagThenHalf(piece(sides, [2, 5], cols), 'row', [2, 1], middle, 1);
      expect(reads(results, pages)).toBe(true);
    });
    let state = { piles: piece(sides, [0, 2], [0, 4]) };
    foldList(steps, 3).forEach((pair) => (state = foldInHalf(state.piles, pair)));
    expectBook(state.piles, range(25, 40), state.axis);
  });

  it('counts the sheets that get printed, whatever the flyleaves', async () => {
    const steps = guide(await layOut({ sigFormat: '1_3rd', flyleafs: 3 }, 24));
    expect(steps[1].title).toEqual(['guide_rest_one', { n: 1 }]);
    expect(line(steps, 'guide_rest_pages_many')[1].pages).toEqual({ from: 3, to: 4 });
  });

  it.each(['8_zine', '1_3rd', 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'])(
    'has steps for %s with a single page',
    async (sigFormat) => {
      expect(guide(await layOut({ sigFormat }, 1)).length).toBeGreaterThan(2);
    }
  );

  it('cuts the zine where different leaves are joined, and nowhere else', async () => {
    const book = await layOut({ sigFormat: '8_zine' }, 8);
    const [bottom, top] = singleSides(book)[0];
    const leaf = ({ num }) => Math.floor(num / 2);
    const cutColumns = [0, 1, 2, 3].filter((i) => leaf(bottom[i]) !== leaf(top[i]));
    expect(cutColumns).toEqual([1, 2]);
    // the two rows meet head to head, and the front cover is beside the back cover
    expect(bottom.every((page) => !page.vFlip) && top.every((page) => page.vFlip)).toBe(true);
    expect(bottom.slice(0, 2).map(({ num }) => num + 1)).toEqual([8, 1]);

    const { sheet } = guide(book)[1].blocks.find((block) => block.sheet);
    const [width, height] = sheet.paper;
    expect(sheet.cut).toEqual([width / 4, height / 2, (width * 3) / 4, height / 2]);
  });
});
