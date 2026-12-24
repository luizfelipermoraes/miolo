// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { BOOKLET_LAYOUTS } from '../constants.js';
import { SPECIAL_LAYOUT_LABELS, outputName } from '../utils/download.js';
import { sheetAt } from '../utils/sheetGeometry.js';
import { singleSheets } from '../utils/singleSheet.js';
import { singleSheetFlip } from '../utils/singleSheetFlip.js';

/*
 * What to do with the printed sheets, step by step. Every claim about which pages meet is proved in
 * guideSteps.test.js by folding the sheets of the real imposition.
 */

// signatures: pages in each signature cut from one sheet, in the order of the book
const SINGLE_SHEET = {
  '8_zine': { builder: 'page_8_zine_builder', signatures: [8] },
  '1_3rd': { builder: 'page_1_3rd_builder', signatures: [12] },
  A7_2_16s: { builder: 'a7_2_16s_builder', signatures: [16, 16] },
  a_3_6s: { builder: 'a_3_6s_builder', signatures: [12, 12, 12] },
  a9_3_3_4: { builder: 'a9_3_3_4_builder', signatures: [12, 12, 16] },
  a_4_8s: { builder: 'a_4_8s_builder', signatures: [16, 16, 16, 16] },
  a10_6_10s: { builder: 'a10_6_10s_builder', signatures: Array(6).fill([8, 12]).flat() },
};

/**
 * A text to translate: its key and variables. A variable can be a list or a { from, to } range.
 * @typedef {[string, object?]} Line
 */

/**
 * @typedef Step
 * @type {object}
 * @property {string} id
 * @property {Line} title
 * @property {object[]} blocks - in order: { text: Line[] }, { list: Line[] }, { hint: Line },
 *   { sheet: Drawing, label?: Line, check?: Line }, { nested: number of sheets }
 * @property {Line} action - the button that says it is done
 */

/**
 * @typedef Drawing
 * @type {object}
 * @property {number[]} paper - [width, height] in pt
 * @property {object[]} pages - { box: [x, y, w, h], rotation, number }, y up,
 *   number null when blank
 * @property {number[][]} folds - [x1, y1, x2, y2]
 * @property {'top' | 'side' | undefined} edge - the edge to flip on
 * @property {number[]} [cut] - [x1, y1, x2, y2]
 */

/**
 * The names of the files the download makes, as saveClassicFiles() and buildSheets() name them.
 * @param {import('../book.js').Book} book
 * @param {(key: string, vars?: object) => string} t
 * @returns {{ file?: string, front?: string, back?: string, folder: string | null }} the one to
 *   print first (front and back when the sides are printed separately), and the folder it is in
 */
export function fileNames(book, t) {
  const name = outputName(book.inputpdf);
  const single = SPECIAL_LAYOUT_LABELS[book.format];
  const folder = !single && book.print_file === 'signatures' ? t('out_signatures_folder') : null;
  let path = t('out_imposed', { name });
  if (single) path = `${name} - ${t(single)}`;
  if (folder) {
    const total = book.book.pagelistdetails.length;
    const n = '1'.padStart(String(total).length, '0');
    path = `${folder}/${t('out_signature', { name, n, total })}`;
  }
  // the zine has no backs
  return book.duplex || book.format === '8_zine'
    ? { file: `${path}.pdf`, folder }
    : {
        front: `${path} - ${t('out_front')}.pdf`,
        back: `${path} - ${t('out_back')}.pdf`,
        folder,
      };
}

/**
 * The pages that meet at each fold, first fold first: 2 and 3, then 4 and 5, 8 and 9, 16 and 17 of
 * the pages on the sheet. Null when a fold has no pair without a blank page.
 * @param {(number | null)[]} numbers - pages on the sheet in reading order, from index 1
 * @returns {number[][] | null}
 */
export function foldPairs(numbers) {
  const count = numbers.length - 1;
  const pairs = [];
  for (let first = 2; first < count; first *= 2) {
    let pair = null;
    for (let i = first; i < count && !pair; i += first * 2) {
      if (numbers[i] && numbers[i + 1]) pair = [numbers[i], numbers[i + 1]];
    }
    if (!pair) return null;
    pairs.push(pair);
  }
  return pairs;
}

/** The pages on a sheet of a signature in reading order, from index 1; null when blank. */
export function sheetNumbers(book, signature, sheet) {
  const { front, back, rotate } = BOOKLET_LAYOUTS[book.per_sheet];
  const sides = sheetAt(book, signature, sheet);
  const numbers = [null];
  front.forEach((n, i) => (numbers[n] = sides.front.pages[i].number));
  (book.duplexrotate ? rotate : back).forEach((n, i) => (numbers[n] = sides.back.pages[i].number));
  return numbers;
}

/** A page on the front and the page printed behind it. */
export function backToBack(numbers) {
  for (let i = 2; i < numbers.length; i += 4) {
    if (numbers[i] && numbers[i - 1]) return { front: numbers[i], back: numbers[i - 1] };
    if (numbers[i + 1] && numbers[i + 2]) return { front: numbers[i + 1], back: numbers[i + 2] };
  }
  return null;
}

/**
 * @param {import('../book.js').Book} book - after createpages()
 * @param {import('./bookView.js').BookView} view
 * @param {ReturnType<typeof fileNames>} names
 * @returns {Step[]}
 */
export function guideSteps(book, view, names) {
  if (book.format === '8_zine') return zineSteps(book, names);
  return view.kind === 'single' ? singleSheetSteps(book, names) : foldedSteps(book, view, names);
}

function foldedSteps(book, view, names) {
  const { kind } = view;
  // from the page lists: sigconfig counts more sheets than there are when the pages run out
  const sizes = book.book.pagelistdetails.map(([front]) => (front.length * 2) / book.per_sheet);
  const sheets = sizes.reduce((a, b) => a + b);
  const inFile = names.folder ? sizes[0] : sheets;
  const [paperWidth, paperHeight] = view.paper;
  const steps = [
    testStep(names, {
      flip: view.flip,
      check: backToBack(sheetNumbers(book, 0, 0)),
      sheet: {
        ...sheetDrawing(sheetAt(book, 0, 0)),
        edge: (view.flip === 'long') === paperHeight >= paperWidth ? 'side' : 'top',
      },
    }),
  ];
  if (sheets > 1) {
    const second = sizes[0] > 1 ? [0, 1] : [1, 0];
    steps.push(
      restStep(names, {
        sheets,
        printed: inFile * 2,
        files: names.folder ? sizes.length - 1 : 0,
        check: inFile > 2 ? backToBack(sheetNumbers(book, ...second)) : null,
      })
    );
  }
  steps.push(foldStep(book, sizes));

  const last = [];
  if (kind === 'perfect') {
    if (sheets > 1)
      steps.push(stackStep('guide_stack_sheets', 'guide_stack_sheets_text', book.sigOrderMarks));
    last.push(['guide_glue_text']);
  } else if (sizes.length > 1) {
    steps.push(stackStep('guide_stack', 'guide_stack_text', book.sigOrderMarks));
    last.push(['guide_sew_text']);
  } else {
    last.push(['guide_staple_text']);
  }
  if (kind !== 'perfect' && book.sewingMarks.isEnabled) last.push(['guide_sew_marks']);
  if (book.per_sheet > 4) last.push(['guide_open_folds']);
  const title = kind === 'perfect' ? 'guide_glue' : 'guide_sew';
  steps.push({
    id: 'bind',
    title: [sizes.length > 1 || kind === 'perfect' ? title : 'guide_staple'],
    blocks: [{ text: last }],
    action: ['guide_done_bind'],
  });
  return steps;
}

function testStep(names, { flip, check, sheet }) {
  const blocks = [];
  if (names.file) {
    blocks.push({ text: [[`guide_test_${flip}`, { file: names.file }]] });
    if (sheet) {
      blocks.push({ sheet, label: [`guide_edge_${flip}`], check: check && ['guide_check', check] });
    }
    blocks.push({ hint: ['guide_test_flip'] });
  } else {
    const text = [['guide_test_single', names]];
    if (check) text.push(['guide_check', check]);
    blocks.push({ text }, { hint: ['guide_test_tray'] });
  }
  return { id: 'test', title: ['guide_test'], blocks, action: ['guide_done_test'] };
}

/** printed: sides in the first file; files: how many other files there are to print */
function restStep(names, { sheets, printed, files, check }) {
  const text = [];
  const from = names.file ? 3 : 2;
  const to = names.file ? printed : Math.ceil(printed / 2);
  if (to >= from) {
    const key = names.file ? 'guide_rest_pages' : 'guide_rest_sides';
    text.push([key + (to > from ? '_many' : '_one'), { ...names, pages: { from, to } }]);
  }
  if (files) text.push([`guide_rest_files_${files > 1 ? 'many' : 'one'}`, { n: files }]);
  const blocks = [{ text }];
  if (!names.file && check) blocks.push({ hint: ['guide_rest_order', check] });
  const others = sheets - 1;
  return {
    id: 'rest',
    title: [others > 1 ? 'guide_rest_many' : 'guide_rest_one', { n: others }],
    blocks,
    action: ['guide_done_rest'],
  };
}

function foldStep(book, sizes) {
  const pairs = foldPairs(sheetNumbers(book, 0, 0));
  const folds = Math.log2(book.per_sheet) - 1;
  const text = [];
  const blocks = [{ text }];
  if (folds > 1) {
    text.push(['guide_fold_times', { n: folds }]);
    if (pairs) {
      text.push(['guide_fold_sheet']);
      blocks.push({ list: foldLines(pairs) });
    }
  } else if (pairs) {
    text.push(['guide_fold_once', { a: pairs[0][0], b: pairs[0][1] }]);
  } else {
    text.push(['guide_fold_once_plain']);
  }

  const nested = Math.max(...sizes) > 1; // never in perfect binding, a sheet each
  if (nested) {
    if (blocks.length > 1) blocks.push({ text: nestLines(sizes) });
    else text.push(...nestLines(sizes));
    blocks.push({ nested: Math.max(...sizes) });
  }
  return {
    id: 'fold',
    title: [nested ? 'guide_fold_nest' : 'guide_fold'],
    blocks,
    action: ['guide_done_fold'],
  };
}

const foldLines = (pairs) => pairs.map(([a, b], i) => ['guide_fold_n', { n: i + 1, a, b }]);

/** How many sheets go in each signature. */
function nestLines(sizes) {
  const n = sizes[0];
  if (sizes.length === 1) return [['guide_nest_all', { n }]];
  const others = sizes.flatMap((size, i) => (size === n ? [] : [i]));
  const size = sizes[others[0]];
  if (!others.length) return [['guide_nest', { n }]];
  if (n > 1 && others.length < sizes.length / 2 && others.every((i) => sizes[i] === size)) {
    const key = others.length > 1 ? 'guide_nest_except_many' : 'guide_nest_except_one';
    return [
      ['guide_nest', { n }],
      [key, { signatures: runs(others.map((i) => i + 1)), n: size }],
    ];
  }
  return [['guide_nest_sizes', { sizes }]];
}

/** Numbers in order, with four or more in a row as a range. */
function runs(numbers) {
  const groups = [];
  numbers.forEach((n) => {
    const group = groups[groups.length - 1];
    if (group && group[group.length - 1] === n - 1) group.push(n);
    else groups.push([n]);
  });
  return groups.flatMap((g) => (g.length > 3 ? [{ from: g[0], to: g[g.length - 1] }] : g));
}

function stackStep(title, key, marks) {
  const text = [[key]];
  if (marks) text.push(['guide_stack_marks']);
  return { id: 'stack', title: [title], blocks: [{ text }], action: ['guide_done_stack'] };
}

/** The front of the sheet, for the drawing beside the instructions. */
function sheetDrawing({ paper, cells, front }) {
  const [width, height] = paper;
  const inner = (values, end) => [...new Set(values)].filter((v) => v > 0.5 && v < end - 0.5);
  return {
    paper,
    pages: front.pages.map(({ corners, rotation, number }) => {
      const xs = corners.map(([x]) => x);
      const ys = corners.map(([, y]) => y);
      const [x, y] = [Math.min(...xs), Math.min(...ys)];
      const box = [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
      return { box, rotation, number };
    }),
    folds: [
      ...inner(
        cells.map(({ x }) => x),
        width
      ).map((x) => [x, 0, x, height]),
      ...inner(
        cells.map(({ y }) => y),
        height
      ).map((y) => [0, y, width, y]),
    ],
  };
}

/* The single-sheet layouts */

/**
 * @param {import('../book.js').Book} book - in a single-sheet format
 * @returns {object[][][]} the sides that get printed, as the builder lays them: rows from the bottom
 *   up, each a list of { num, isBlank, vFlip }
 */
export function singleSides(book) {
  const { builder } = SINGLE_SHEET[book.format];
  return book.book[builder]()
    .sheetMaker(book.pagecount)
    .filter((side) => side.flat().some((page) => !page.isBlank));
}

function singleSheetSteps(book, names) {
  const { signatures } = SINGLE_SHEET[book.format];
  const perSheet = signatures.reduce((a, b) => a + b);
  const sheets = Math.ceil(book.pagecount / perSheet);
  // the page of the PDF at each place in the book, from index 1
  const page = (n) => (n <= book.pagecount ? book.selectedPages[n - 1] + 1 : null);
  const behind = (first) => page(first + 1) && { front: page(first), back: page(first + 1) };

  const [first] = singleSheets(book);
  const steps = [
    testStep(names, {
      flip: singleSheetFlip(book.format, book.papersize),
      check: behind(1),
      // printed on both sides, they all turn over their side
      sheet: first && { ...sheetDrawing(first), edge: 'side' },
    }),
  ];
  if (sheets > 1) {
    steps.push(
      restStep(names, {
        sheets,
        printed: singleSides(book).length,
        files: 0,
        check: sheets > 2 ? behind(perSheet + 1) : null,
      })
    );
  }

  // where each signature of the first sheet starts
  const starts = signatures.map((_, i) => signatures.slice(0, i).reduce((a, b) => a + b, 1));
  const middles = (indexes) =>
    indexes
      .filter((i) => page(starts[i] + signatures[i] / 2))
      .map((i) => {
        const a = starts[i] + signatures[i] / 2 - 1;
        return ['guide_cut_middle', { n: i + 1, a: page(a), b: page(a + 1) }];
      });
  const folds = (i) =>
    foldPairs([null, ...Array.from({ length: 16 }, (_, k) => page(starts[i] + k))]);
  const blocks = [{ text: [[`guide_cut_${book.format}`]] }];
  let list = middles(book.format === 'a10_6_10s' ? [0, 1] : [0]);
  if (book.format === 'A7_2_16s') {
    list = (folds(0) ?? []).map(([a, b], i) => ['guide_cut_fold', { s: 1, n: i + 1, a, b }]);
  }
  if (book.format === 'a9_3_3_4') {
    const four = folds(2) ?? [];
    list = [
      ...middles([0, 1]),
      ...four.map(([a, b], i) => ['guide_cut_fold', { s: 3, n: i + 1, a, b }]),
    ];
  }
  if (list.length) blocks.push({ list });
  steps.push({
    id: 'fold',
    title: [book.format === '1_3rd' ? 'guide_fold' : 'guide_cut'],
    blocks,
    action: ['guide_done_fold'],
  });

  const several = book.pagecount > signatures[0];
  if (several) steps.push(stackStep('guide_stack', 'guide_stack_text', false));
  steps.push({
    id: 'bind',
    title: [several ? 'guide_sew' : 'guide_staple'],
    blocks: [{ text: [[several ? 'guide_sew_text' : 'guide_staple_text'], ['guide_open_folds']] }],
    action: ['guide_done_bind'],
  });
  return steps;
}

/*
 * The zine folds flat without a cut, but it doesn't open: along the middle of the sheet, 1 is joined
 * to 6 and 2 to 5, which are on different leaves. The cut frees those; 7 and 8, 3 and 4 are the two
 * sides of one leaf and stay joined.
 */
function zineSteps(book, names) {
  const drawing = sheetDrawing(singleSheets(book)[0]);
  const [width, height] = drawing.paper;
  const middle = height / 2;
  return [
    {
      id: 'rest',
      title: ['guide_zine_print'],
      blocks: [{ text: [['guide_zine_print_text', { file: names.file }]] }],
      action: ['guide_done_rest'],
    },
    {
      id: 'fold',
      title: ['guide_zine_cut'],
      blocks: [
        { text: [['guide_zine_cut_text']] },
        {
          sheet: {
            ...drawing,
            numbered: true,
            folds: [
              ...[1, 2, 3].map((i) => [(width * i) / 4, 0, (width * i) / 4, height]),
              [0, middle, width / 4, middle],
              [(width * 3) / 4, middle, width, middle],
            ],
            cut: [width / 4, middle, (width * 3) / 4, middle],
          },
        },
      ],
      action: ['guide_done_cut'],
    },
    {
      id: 'bind',
      title: ['guide_zine_close'],
      blocks: [{ text: [['guide_zine_close_text', { a: book.selectedPages[0] + 1 }]] }],
      action: ['guide_done_bind'],
    },
  ];
}
