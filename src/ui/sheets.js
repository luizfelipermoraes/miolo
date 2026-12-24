// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { i18n } from '../i18n.js';
import { calculateDimensions } from '../utils/layout.js';
import { sheetAt } from '../utils/sheetGeometry.js';
import { singleSheets } from '../utils/singleSheet.js';
import { icon } from './icons.js';
import { createThumbs, sourceTurn } from './pageThumbs.js';

const MAX_TABS = 6; // sheets a phone shows as tabs; more get previous and next
const pct = (fraction) => `${+(fraction * 100).toFixed(3)}%`;
const language = () => (i18n.locale === 'pt' ? 'pt-BR' : 'en');

/**
 * The quarter turn, counterclockwise as pdf-lib counts it, that the drawing takes back so the pages
 * can be read. With pages turned both ways (octavo) it lays the paper on its side.
 */
function turnOf([width, height], pages) {
  const turns = new Set(pages.map((page) => page.rotation));
  if (![...turns].every((turn) => Math.abs(turn) === 90)) return 0;
  if (turns.size === 1) return pages[0].rotation;
  return height > width ? -90 : 0;
}

/**
 * One side of the sheet as the reader sees it: turned to be read, y down, everything in paper points.
 * @param {number[]} paper
 * @param {object[]} cells
 * @param {import('../utils/sheetGeometry.js').SheetSide} side
 */
export function readingView(paper, cells, side) {
  const [W, H] = paper;
  const turn = turnOf(paper, side.pages);
  const at = {
    0: ([x, y]) => [x, H - y],
    90: ([x, y]) => [y, x],
    '-90': ([x, y]) => [H - y, W - x],
  }[turn];
  const [width, height] = turn ? [H, W] : [W, H];
  const box = (x, y, w, h) => {
    const [[x1, y1], [x2, y2]] = [at([x, y]), at([x + w, y + h])];
    return [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x1 - x2), Math.abs(y1 - y2)];
  };

  const folds = { x: new Set(), y: new Set() };
  for (const cell of cells) {
    const [x, y] = box(cell.x, cell.y, cell.w, cell.h);
    if (x > 0.5) folds.x.add(+(x / width).toFixed(4));
    if (y > 0.5) folds.y.add(+(y / height).toFixed(4));
  }
  const pages = side.pages.map(({ number, rotation, corners: [a, b, c], center }) => {
    const [x, y] = at(center);
    return {
      number,
      x,
      y,
      w: Math.hypot(b[0] - a[0], b[1] - a[1]),
      h: Math.hypot(c[0] - b[0], c[1] - b[1]),
      angle: (((turn - rotation) % 360) + 360) % 360, // clockwise, as CSS turns
    };
  });
  // left to right, top to bottom
  pages.sort((a, b) => (Math.abs(a.y - b.y) > 1 ? a.y - b.y : a.x - b.x));
  return { width, height, at, box, pages, folds: { x: [...folds.x], y: [...folds.y] } };
}

function marksSvg({ width, height, at, box }, { lines, rects, points }) {
  const shapes = [
    ...lines.map(({ start, end, opacity = 1, dashArray = [] }) => {
      const [[x1, y1], [x2, y2]] = [at([start.x, start.y]), at([end.x, end.y])];
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" opacity="${opacity}" stroke-dasharray="${dashArray.join(' ')}"/>`;
    }),
    ...rects.map((rect) => {
      const [x, y, w, h] = box(rect.x, rect.y, rect.width, rect.height);
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" opacity="${rect.opacity ?? 1}"/>`;
    }),
    ...points.map((point) => {
      const [cx, cy] = at([point.x, point.y]);
      return `<circle cx="${cx}" cy="${cy}" r="${point.size}"/>`;
    }),
  ];
  if (!shapes.length) return '';
  return `<svg class="sheet-marks" viewBox="0 0 ${width} ${height}">${shapes.join('')}</svg>`;
}

/**
 * One side of a sheet as HTML: the paper, its pages, the marks it prints and the folds.
 * @param {(index: number) => number[]} pictureSize - a page's own size, as fractions of its box
 */
export function sideHtml({ paper, cells }, side, pictureSize) {
  const view = readingView(paper, cells, side);
  const { width, height, pages, folds } = view;
  const under = pages.length === 2;
  const place = ({ x, y, w, h, angle }) =>
    `left:${pct((x - w / 2) / width)};top:${pct((y - h / 2) / height)};width:${pct(w / width)};` +
    `height:${pct(h / height)}${angle ? `;transform:rotate(${angle}deg)` : ''}`;

  const pictures = pages
    .filter((page) => page.number !== null)
    .map((page) => {
      const [w, h] = pictureSize(page.number - 1);
      return `<div class="sheet-page" style="${place(page)}"><canvas data-page="${page.number - 1}" style="width:${pct(w)};height:${pct(h)}"></canvas></div>`;
    });
  const labels = pages
    .filter((page) => page.number === null || !under)
    .map((page) => {
      const text = page.number ?? i18n.t('sheet_blank');
      // read upside down, 6 is 9 and 68 is 89: a line marks the foot, as on billiard balls
      const mirrored = page.angle && /^[0689]+$/.test(text) ? ' is-mirrored' : '';
      const kind = page.number === null ? 'sheet-blank' : `sheet-number${mirrored}`;
      return `<div class="sheet-label" style="${place(page)}"><span class="${kind}">${text}</span></div>`;
    });
  const guides = [
    ...folds.x.map((x) => `<i class="sheet-fold is-vertical" style="left:${pct(x)}"></i>`),
    ...folds.y.map((y) => `<i class="sheet-fold" style="top:${pct(y)}"></i>`),
  ];
  const numbers = pages.map(
    ({ x, number }) => `<span style="left:${pct(x / width)}">${number ?? ''}</span>`
  );
  return (
    `<div class="sheet-fit" style="--ratio:${(width / height).toFixed(4)}">` +
    `<div class="sheet-paper" data-pages="${pages.length}"><div class="sheet-pages">${pictures.join('')}</div>` +
    `${labels.join('')}${guides.join('')}${marksSvg(view, side.marks)}</div>` +
    `${under ? `<div class="sheet-numbers t-group">${numbers.join('')}</div>` : ''}</div>`
  );
}

/**
 * Where a sheet sits in its signature: the folded sheets one inside the other, seen from the head.
 * @param {number} sheets
 * @param {number} current - 0-based, from the innermost
 */
export function positionSvg(sheets, current) {
  const [width, middle] = [84, 22];
  // up to 4 sheets are 5.65 apart; more share the height, and past a dozen the lines would merge
  const step = Math.min(5.65, (middle - 1.5) / (sheets - 0.1));
  const merged = step < 1.8;
  const stroke = merged ? 2 : step * 0.73;
  const inner = Math.min(3, step * 0.55);
  const outer = inner + (sheets - 1) * step;
  const arc = (r) => {
    const x = 1 + stroke / 2 + outer;
    return `M${width} ${(middle - r).toFixed(2)}H${x.toFixed(2)}A${r.toFixed(2)} ${r.toFixed(2)} 0 0 0 ${x.toFixed(2)} ${(middle + r).toFixed(2)}H${width}`;
  };
  const radius = inner + current * step;
  const others = merged
    ? `<path class="is-pile" d="${arc(outer)}Z"/>`
    : Array.from({ length: sheets }, (_, i) =>
        i === current ? '' : `<path d="${arc(inner + i * step)}"/>`
      ).join('');
  let where = i18n.t('sheet_where', { n: current + 1 });
  if (current === 0) where = i18n.t('sheet_where_inner');
  else if (current === sheets - 1) where = i18n.t('sheet_where_outer');
  return (
    `<svg class="sheet-position" width="${width}" height="44" viewBox="0 0 ${width} 44" stroke-width="${stroke.toFixed(2)}" role="img" aria-label="${where}">` +
    `${others}<path class="is-current" d="${arc(radius)}"/></svg>`
  );
}

const pagesText = (first, last) => {
  if (first === null) return i18n.t('sheet_blank');
  return first === last
    ? i18n.t('sheet_page_one', { n: first })
    : i18n.t('sheet_page_many', { first, last });
};

/** Previous and next with the place between them. */
function stepper(element, onStep) {
  element.innerHTML =
    `<button type="button" class="btn btn-secondary btn-icon" data-step="-1">${icon('chevron-left')}</button>` +
    `<span class="t-strong" aria-live="polite"></span>` +
    `<button type="button" class="btn btn-secondary btn-icon" data-step="1">${icon('chevron-right')}</button>`;
  const [previous, place, next] = element.children;
  for (const button of [previous, next]) {
    button.addEventListener('click', () => onStep(Number(button.dataset.step)));
  }
  return ({ index, total, text, labels }) => {
    const focused = document.activeElement;
    place.textContent = text;
    previous.setAttribute('aria-label', i18n.t(labels[0]));
    next.setAttribute('aria-label', i18n.t(labels[1]));
    previous.disabled = index <= 0;
    next.disabled = index >= total - 1;
    // the last step disables the button in use: the keyboard goes on from the other one
    if (focused === previous && previous.disabled) next.focus();
    if (focused === next && next.disabled) previous.focus();
  };
}

/** The measures of the page on the sheet, as [label, value] pairs. */
function measures(book, sheets) {
  const decimal = new Intl.NumberFormat(language(), { maximumFractionDigits: 1 });
  const whole = new Intl.NumberFormat(language(), { maximumFractionDigits: 0 });
  const mm = (pt, format = decimal) => format.format((pt * 25.4) / 72);
  // breaks only between the two units
  const size = ([w, h]) =>
    [`${mm(w, whole)} × ${mm(h, whole)} mm`, `${decimal.format(w)} × ${decimal.format(h)} pt`]
      .map((text) => text.replaceAll(' ', '\u00a0'))
      .join(' · ');
  const source = [i18n.t('source'), size([book.cropbox.width, book.cropbox.height])];
  if (sheets) {
    const { grid, paper, size: page } = sheets[0];
    return [
      [i18n.t('layout'), grid.join(' × ')],
      [i18n.t('max_page_size'), size([paper[0] / grid[1], paper[1] / grid[0]])],
      source,
      [i18n.t('on_page'), size(page)],
    ];
  }
  const d = calculateDimensions(book);
  const turned = Math.abs(d.layout.rotations[0][0]) === 90;
  return [
    [i18n.t('layout'), `${d.layout.rows} × ${d.layout.cols}`],
    [i18n.t('max_page_size'), size(d.layoutCell)],
    source,
    [i18n.t('on_page'), size([d.xPdfWidthFunc(), d.yPdfHeightFunc()])],
    [i18n.t('rotated'), i18n.t(turned ? 'yes' : 'no')],
    [
      i18n.t('offset'),
      [
        ['binding_margin', d.xBindingShiftFunc()],
        ['top_margin', d.yTopShiftFunc()],
        ['fore_edge_margin', d.xForeEdgeShiftFunc()],
        ['bottom_margin', d.yBottomShiftFunc()],
      ]
        .map(([key, pt]) => `${i18n.t(key)} ${mm(pt)} mm`)
        .join('\n'),
    ],
  ];
}

function scaleText([x, y]) {
  const percent = (value) => Math.round(value * 100);
  const value = Math.abs(x - y) > 0.01 ? `${percent(x)} × ${percent(y)}` : percent(x);
  return i18n.t('sheet_scale', { value });
}

// Leaves what is already there alone, with the page pictures drawn on it
const setHtml = (element, html) => {
  if (element.shown === html) return;
  element.shown = html;
  element.innerHTML = html;
};

/**
 * The sheets of the chosen signature, front and back, with the PDF's own pages on them.
 * @param {HTMLElement} root
 * @param {{ onSelect: (signature: number) => void, thumbs?: ReturnType<typeof createThumbs> }} options
 */
export function createSheets(root, { onSelect, thumbs = createThumbs() }) {
  root.classList.add('sheets');
  root.innerHTML = `
    <header class="sheets-head">
      <h2 class="t-title sheets-title"></h2>
      <div class="sheets-about t-2">
        <span class="sheets-scale"></span>
        <details class="sheets-measures">
          <summary class="link"></summary>
          <dl></dl>
        </details>
        <button type="button" class="link sheets-back"></button>
      </div>
      <nav class="sheets-nav"></nav>
    </header>
    <div class="sheets-tabs segments" role="radiogroup"></div>
    <div class="sheets-stepper"></div>
    <div class="sheets-columns t-caption t-strong" aria-hidden="true"><span></span><span></span></div>
    <ol class="sheets-list"></ol>`;
  const $ = (name) => root.querySelector(`.sheets-${name}`);
  const [title, about, scale, details, back] = ['title', 'about', 'scale', 'measures', 'back'].map(
    $
  );
  const [nav, tabs, steps, columns, list] = ['nav', 'tabs', 'stepper', 'columns', 'list'].map($);
  const phone = window.matchMedia('(max-width: 760px)');

  let shown = null; // { book, view, selected, singles, count, sizes }
  let signatureKey = '';
  let current = 0; // the sheet of the enlarged view, and of the phone
  let enlarged = false;
  let scrolled = 0;
  const rows = [];

  const isSingle = () => shown.view.kind === 'single';
  const alwaysOne = () => isSingle() || shown.view.kind === 'perfect';
  const isEnlarged = () => alwaysOne() || (enlarged && !phone.matches);
  // the arrows go through the sheets when one is shown at a time, through the signatures otherwise
  const stepsSheets = () => isSingle() || (isEnlarged() && !alwaysOne());
  const scroller = () => root.closest('.stage') ?? document.scrollingElement;

  const goTo = (sheet) => {
    current = Math.min(Math.max(sheet, 0), shown.count - 1);
    update();
  };
  const step = (by) => {
    if (stepsSheets()) return goTo(current + by);
    const next = shown.selected + by;
    if (next >= 0 && next < shown.view.signatures.length) onSelect(next);
  };
  const updateNav = stepper(nav, step);
  const updateSteps = stepper(steps, (by) => goTo(current + by));

  function enlarge(sheet) {
    scrolled = scroller()?.scrollTop ?? 0;
    enlarged = true;
    goTo(sheet);
    back.focus({ preventScroll: true });
    if (root.getBoundingClientRect().top < 0) root.scrollIntoView();
  }

  function showAll() {
    const opened = current;
    enlarged = false;
    update();
    if (scroller()) scroller().scrollTop = scrolled;
    rows[opened].enlarge.focus(); // scrolls only if the arrows went to a sheet out of sight
  }

  back.addEventListener('click', showAll);
  tabs.addEventListener('change', (e) => goTo(Number(e.target.value)));
  phone.addEventListener('change', () => shown && update());
  document.addEventListener('click', (e) => {
    if (details.open && !details.contains(e.target)) details.open = false;
  });
  document.addEventListener('keydown', (e) => {
    if (!shown || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (e.key === 'Escape' && details.open) {
      details.open = false;
      details.firstElementChild.focus();
      return;
    }
    const here = e.target === document.body || root.contains(e.target);
    if (!here || !isEnlarged() || phone.matches) return;
    if (e.key === 'Escape' && !alwaysOne()) showAll();
    else if (e.key === 'ArrowLeft') step(-1);
    else if (e.key === 'ArrowRight') step(1);
  });

  // Page pictures: only for the sheets in sight, and let go of once they leave
  const watcher = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const row = rows.find((other) => other.element === target);
        if (!row) continue;
        row.inSight = isIntersecting;
        if (isIntersecting) draw(row);
        else drop(row);
      }
    },
    { scrollMargin: '200px' }
  );

  function drop(row) {
    row.pending.forEach((cancel) => cancel());
    row.pending = [];
    row.element.querySelectorAll('canvas[data-drawn]').forEach((canvas) => {
      canvas.width = 0;
      delete canvas.dataset.drawn;
    });
  }

  function draw(row) {
    const wanted = [...row.element.querySelectorAll('canvas')]
      .map((canvas) => ({ canvas, width: Math.round(canvas.clientWidth * devicePixelRatio) }))
      .filter(({ canvas, width }) => width && canvas.dataset.drawn !== String(width));
    if (!wanted.length) return;
    row.pending.forEach((cancel) => cancel());
    row.pending = wanted.map(({ canvas, width }) => {
      const index = Number(canvas.dataset.page);
      const turn = sourceTurn(shown.book.source_rotation, shown.book.selectedPages.indexOf(index));
      canvas.dataset.drawn = width;
      return thumbs.draw(canvas, { index, turn, size: pageSize(index), width });
    });
  }

  let resizing;
  new ResizeObserver(() => {
    clearTimeout(resizing);
    resizing = setTimeout(() => rows.filter((row) => row.inSight).forEach(draw), 150);
  }).observe(root);

  function pageSize(index) {
    const { width, height } = shown.book.managedDoc.getPage(index).getSize();
    return [width, height];
  }

  // pages of mixed sizes share one scale in the folded formats; the single-sheet ones stretch them
  function pictureSize(index) {
    if (isSingle()) return [1, 1];
    const [w, h] = pageSize(index);
    return [w / shown.book.cropbox.width, h / shown.book.cropbox.height];
  }

  function createRow(index) {
    const element = document.createElement('li');
    element.className = 'sheet';
    element.innerHTML = `
      <div class="sheet-where">
        <div class="sheet-diagram"></div>
        <h3 class="t-strong"></h3>
        <button type="button" class="link"></button>
      </div>
      <p class="sheet-side-title is-front" aria-hidden="true"></p>
      <div class="sheet-side is-front" role="img"></div>
      <p class="sheet-side-title is-back" aria-hidden="true"></p>
      <div class="sheet-side is-back" role="img"></div>`;
    const find = (selector) => element.querySelector(selector);
    const row = {
      element,
      diagram: find('.sheet-diagram'),
      name: find('h3'),
      enlarge: find('button'),
      titles: element.querySelectorAll('.sheet-side-title'),
      sides: element.querySelectorAll('.sheet-side'),
      pending: [],
      inSight: false,
    };
    row.enlarge.addEventListener('click', () => enlarge(index));
    watcher.observe(element);
    return row;
  }

  function updateRow(row, index) {
    const { book, selected, singles, count } = shown;
    const sheet = singles ? singles[index] : sheetAt(book, selected, index);
    const name = i18n.t('sheet_title', { n: index + 1 });
    row.element.classList.toggle('is-current', index === current);
    row.element.classList.toggle(
      'is-upright',
      Boolean(sheet.back) && sheet.paper[0] < sheet.paper[1]
    );
    setHtml(row.diagram, alwaysOne() ? '' : positionSvg(count, index));
    row.name.textContent = name;
    row.enlarge.textContent = i18n.t('sheet_enlarge');
    row.enlarge.setAttribute('aria-label', i18n.t('sheet_enlarge_n', { n: index + 1 }));
    [sheet.front, sheet.back].forEach((side, i) => {
      const label = i18n.t(i ? 'sheet_back' : 'sheet_front');
      row.titles[i].textContent = label;
      row.titles[i].hidden = row.sides[i].hidden = !side;
      if (!side) return;
      setHtml(row.sides[i], sideHtml(sheet, side, pictureSize));
      const names = new Intl.ListFormat(language()).format(
        side.pages.map((page) => String(page.number ?? i18n.t('sheet_blank')))
      );
      row.sides[i].setAttribute('aria-label', `${label}: ${names}`);
    });
  }

  function heading() {
    const { view, selected, singles, count } = shown;
    if (singles) {
      const numbers = [singles[current].front, singles[current].back]
        .flatMap((side) => side?.pages ?? [])
        .flatMap((page) => page.number ?? []);
      return [
        i18n.t('sheet_title', { n: current + 1 }),
        pagesText(Math.min(...numbers), Math.max(...numbers)),
      ];
    }
    const { first, last } = view.signatures[selected];
    if (view.kind === 'perfect') {
      return [i18n.t('sheet_title', { n: selected + 1 }), pagesText(first, last)];
    }
    const signature = i18n.t('sheet_signature', { n: selected + 1 });
    if (isEnlarged()) {
      return [signature, i18n.t('sheet_title', { n: current + 1 }).toLowerCase()];
    }
    const sheets = i18n.t(count === 1 ? 'sheet_count_one' : 'sheet_count_many', { n: count });
    return view.format === 'standardsig'
      ? [signature, pagesText(first, last)]
      : [signature, sheets, pagesText(first, last)];
  }

  function updateHead() {
    const { book, view, selected, singles, count } = shown;
    title.textContent = heading().join(', ');
    scale.textContent = scaleText(singles ? [singles[0].scale, singles[0].scale] : view.scale);
    const zoomed = isEnlarged() && !alwaysOne();
    back.hidden = !zoomed;
    back.textContent = i18n.t('sheet_all');
    details.hidden = zoomed;
    details.firstElementChild.textContent = i18n.t('sheet_details');
    setHtml(
      details.lastElementChild,
      measures(book, singles)
        .map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`)
        .join('')
    );

    const bySheet = stepsSheets();
    const [index, total] = bySheet ? [current, count] : [selected, view.signatures.length];
    nav.hidden = total < 2;
    updateNav({
      index,
      total,
      text: i18n.t(zoomed ? 'sheet_place_sheet' : 'sheet_place', { n: index + 1, total }),
      labels:
        bySheet || view.kind === 'perfect'
          ? ['sheet_previous', 'sheet_next']
          : ['sheet_previous_signature', 'sheet_next_signature'],
    });
  }

  function updateTabs() {
    const { count } = shown;
    const none = alwaysOne() || count < 2;
    tabs.hidden = none || count > MAX_TABS;
    steps.hidden = none || count <= MAX_TABS;
    if (!steps.hidden) {
      updateSteps({
        index: current,
        total: count,
        text: i18n.t('sheet_place_sheet', { n: current + 1, total: count }),
        labels: ['sheet_previous', 'sheet_next'],
      });
    }
    if (tabs.hidden) return;
    tabs.setAttribute('aria-label', i18n.t('sheet_tabs'));
    const name = (i) => i18n.t('sheet_title', { n: i + 1 });
    setHtml(
      tabs,
      Array.from(
        { length: count },
        (_, i) =>
          `<label><input type="radio" name="sheet_tab" value="${i}" aria-label="${name(i)}"><span>${i ? i + 1 : name(0)}</span></label>`
      ).join('')
    );
    tabs.querySelectorAll('input')[current].checked = true;
  }

  function update() {
    const { count, singles } = shown;
    root.classList.toggle('is-enlarged', isEnlarged());
    root.classList.toggle('is-plain', alwaysOne());
    updateHead();
    updateTabs();
    [i18n.t('sheet_front'), i18n.t('sheet_back')].forEach((text, i) => {
      columns.children[i].textContent = text;
    });
    while (rows.length > count) {
      const row = rows.pop();
      watcher.unobserve(row.element);
      drop(row);
      row.element.remove();
    }
    while (rows.length < count) {
      const row = createRow(rows.length);
      rows.push(row);
      list.append(row.element);
    }
    rows.forEach(updateRow);
    rows.filter((row) => row.inSight).forEach(draw);
    about.hidden = columns.hidden = count === 0 && !singles;
  }

  /**
   * Shows a signature, on every change of the book, the settings, the language or the selection.
   * @param {import('../book.js').Book} book - after createpages()
   * @param {import('./bookView.js').BookView} view
   * @param {{ selected: number }} options - 0-based signature
   */
  function render(book, view, { selected }) {
    const singles = view.kind === 'single' ? singleSheets(book) : null;
    const signature = view.signatures[selected];
    root.hidden = singles ? !singles.length : !signature;
    if (root.hidden) return;
    const key = [view.kind, singles ? view.format : selected].join();
    if (key !== signatureKey) {
      signatureKey = key;
      current = 0;
      enlarged = false;
    }
    const lists = singles ? null : book.book.pagelistdetails[selected];
    const count = singles ? singles.length : lists[0].length / (book.per_sheet / 2);
    current = Math.min(current, Math.max(count - 1, 0));
    shown = { book, view, selected, singles, count };
    update();
  }

  /** @param {ArrayBuffer | null} buffer - the PDF whose pages go on the sheets */
  function openPdf(buffer) {
    signatureKey = '';
    rows.forEach(drop);
    thumbs.open(buffer);
    if (buffer && shown) rows.filter((row) => row.inSight).forEach(draw);
  }

  return { render, openPdf };
}
