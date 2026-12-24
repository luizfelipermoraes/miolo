// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { i18n } from '../i18n.js';
import { fileNames, guideSteps } from './guideSteps.js';
import { icon } from './icons.js';

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => escapes[c]);

/** Lists and ranges of numbers as the language writes them. */
function value(v) {
  if (Array.isArray(v)) {
    const locale = i18n.locale === 'pt' ? 'pt-BR' : 'en';
    return new Intl.ListFormat(locale, { type: 'conjunction' }).format(v.map(value));
  }
  if (v === null || typeof v !== 'object') return String(v);
  if (v.to === v.from) return String(v.from);
  if (v.to === v.from + 1) return value([v.from, v.to]);
  return i18n.t('guide_range', v);
}

/** A line as HTML. The only texts among the variables are file names, which stand out. */
function say([key, vars = {}]) {
  const texts = Object.entries(vars).map(([name, v]) => [
    name,
    typeof v === 'string' ? `<b class="guide-file">${escapeHtml(v)}</b>` : value(v),
  ]);
  return i18n.t(key, Object.fromEntries(texts));
}

/** The printed sheet, small: its text, folds, the edge to flip on and the cut. */
function sheetSvg({ paper, pages, folds, edge, cut, numbered }) {
  const [W, H] = paper;
  const scale = numbered ? Math.min(230 / W, 230 / H) : 116 / Math.max(W, H);
  const [w, h] = [W * scale, H * scale];
  const n = (v) => +v.toFixed(1);
  const line = ([x1, y1, x2, y2], over = 0) => {
    const [dx, dy] = [x1 === x2 ? 0 : over, y1 === y2 ? 0 : over];
    return `M${n(x1 * scale - dx)} ${n(h - y1 * scale + dy)}L${n(x2 * scale + dx)} ${n(h - y2 * scale - dy)}`;
  };
  const content = pages
    .map(({ box, rotation, number }) => {
      if (number === null) return '';
      const [x, y, width, height] = box.map((v) => v * scale);
      if (numbered) {
        const [cx, cy] = [n(x + width / 2), n(h - y - height / 2)];
        return `<text x="${cx}" y="${cy}" transform="rotate(${-rotation} ${cx} ${cy})">${number}</text>`;
      }
      return `<path class="guide-lines" d="${textLines(x, h - y - height, width, height, rotation)}"/>`;
    })
    .join('');
  const edgeLine = edge === 'side' ? `M0 0V${n(h)}` : `M0 0H${n(w)}`;
  const size = [n(w + 12), n(h + 12)];
  const foldLines = folds.map((fold) => line(fold, numbered ? 0 : 5)).join('');
  return `<svg class="guide-sheet" viewBox="-6 -6 ${size.join(' ')}" width="${size[0]}" height="${size[1]}" aria-hidden="true">
    <rect class="guide-paper" width="${n(w)}" height="${n(h)}"/>${content}
    <path class="guide-fold" d="${foldLines}"/>
    ${cut ? `<path class="guide-cut" d="${line(cut)}"/>` : ''}
    ${edge ? `<path class="guide-edge" d="${edgeLine}"/>` : ''}
  </svg>`;
}

/** Lines of text as strokes, running the way the page is turned. */
function textLines(x, y, width, height, rotation) {
  const sideways = Math.abs(rotation) === 90;
  const [length, depth] = sideways ? [height, width] : [width, height];
  const pad = Math.min(length, depth) * 0.16;
  const count = Math.max(2, Math.round((depth - 2 * pad) / 6));
  const step = (depth - 2 * pad) / count;
  const full = length - 2 * pad;
  let d = '';
  for (let i = 0; i < count; i++) {
    const across = pad + step * (i + 0.5);
    // every third line ends a paragraph; which end is short depends on how the page is turned
    const short = i % 3 === 2 ? full * 0.35 : 0;
    const start = pad + (rotation === 90 || Math.abs(rotation) === 180 ? short : 0);
    const run = full - short;
    d += sideways
      ? `M${(x + across).toFixed(1)} ${(y + start).toFixed(1)}v${run.toFixed(1)}`
      : `M${(x + start).toFixed(1)} ${(y + across).toFixed(1)}h${run.toFixed(1)}`;
  }
  return d;
}

/** The sheets of a signature one inside the other, seen from the head, the first in the guide colour. */
function nestedSvg(sheets) {
  const shown = Math.min(sheets, 8);
  const pitch = 10.5;
  const height = shown * 2 * pitch;
  const middle = height / 2;
  const paths = Array.from({ length: shown }, (_, i) => {
    const r = pitch * (i + 0.5);
    const left = height / 2;
    return `<path${i ? '' : ' class="is-first"'} d="M180 ${middle - r}H${left}A${r} ${r} 0 0 0 ${left} ${middle + r}H180"/>`;
  }).join('');
  const label = escapeHtml(i18n.t('guide_nested_label', { n: sheets }));
  return `<svg class="guide-nested" viewBox="0 0 180 ${height}" width="180" height="${height}" role="img" aria-label="${label}">${paths}</svg>`;
}

function blockHtml(block) {
  if (block.text) return `<p>${block.text.map(say).join(' ')}</p>`;
  if (block.hint) return `<p class="t-2">${say(block.hint)}</p>`;
  if (block.list) return `<ul>${block.list.map((line) => `<li>${say(line)}</li>`).join('')}</ul>`;
  if (block.nested) return nestedSvg(block.nested);
  const { sheet, label, check } = block;
  const text =
    (label ? `<strong class="guide-label">${say(label)}</strong>` : '') +
    (check ? `<span>${say(check)}</span>` : '');
  return `<div class="guide-figure">${sheetSvg(sheet)}${text && `<p>${text}</p>`}</div>`;
}

/** What makes sheets already printed useless when it changes. The files they came in don't. */
function printedSetup(book) {
  return JSON.stringify([
    book.inputpdf,
    book.sourcePageCount,
    book.selectedPages,
    book.flyleafs,
    book.format,
    book.book.sigconfig,
    book.per_sheet,
    book.papersize,
    book.duplex,
    book.duplexrotate,
    book.source_rotation,
    book.page_scaling,
    book.page_positioning,
    book.padding_pt,
    book.fore_edge_padding_pt,
    book.pack_pages,
    book.cropmarks,
    book.cutmarks,
    book.pdfEdgeMarks,
    book.sigOrderMarks,
    book.sewingMarks,
  ]);
}

/**
 * The print guide: what to do with the sheets, one step at a time.
 * @param {HTMLElement} root
 * @param {{ onClose: () => void }} handlers
 */
export function createGuide(root, { onClose }) {
  let setup = null;
  let steps = [];
  let open = 0; // -1 when every step is closed
  let done = new Set();

  root.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.guide === 'close') return onClose();
    if (button.dataset.guide === 'print') return window.print();
    const step = Number(button.dataset.step);
    if (button.dataset.guide === 'done') {
      done.add(step);
      const next = steps.findIndex((_, i) => i > step && !done.has(i));
      open = next === -1 ? steps.findIndex((_, i) => !done.has(i)) : next;
      draw();
      focusStep(open === -1 ? step : open);
    } else {
      open = open === step ? -1 : step;
      draw();
      focusStep(step);
    }
  });

  function focusStep(step) {
    const button = root.querySelector(`[data-guide="toggle"][data-step="${step}"]`);
    button.focus({ preventScroll: true });
    button.closest('li').scrollIntoView({ block: 'nearest' });
  }

  function stepHtml(step, i) {
    const isOpen = i === open;
    const isDone = done.has(i);
    return (
      `<li class="guide-step${isOpen ? ' is-open' : ''}${isDone ? ' is-done' : ''}">` +
      `<h3><button type="button" class="guide-toggle" data-guide="toggle" data-step="${i}" aria-expanded="${isOpen}" aria-controls="guide_step_${i}">` +
      `<span class="guide-number"><span>${i + 1}</span>${isDone ? icon('check') : ''}</span>` +
      `<span>${say(step.title)}${isDone ? `<span class="visually-hidden">, ${say(['guide_done'])}</span>` : ''}</span>` +
      `</button></h3>` +
      `<div class="guide-body" id="guide_step_${i}">${step.blocks.map(blockHtml).join('')}` +
      `<button type="button" class="btn btn-primary" data-guide="done" data-step="${i}">${icon('check')}${say(step.action)}</button>` +
      `</div></li>`
    );
  }

  function draw() {
    const list = root.querySelector('.guide-steps');
    const top = list?.scrollTop ?? 0;
    root.innerHTML =
      `<div class="guide-panel"><header class="guide-head"><h2 class="t-group">${say(['guide_title'])}</h2>` +
      `<button type="button" class="btn btn-quiet btn-icon" data-guide="close" aria-label="${say(['guide_close'])}">${icon('close')}</button></header>` +
      `<ol class="guide-steps">${steps.map(stepHtml).join('')}</ol>` +
      `<footer class="guide-foot"><button type="button" class="btn btn-secondary" data-guide="print">${icon('print')}${say(['guide_print'])}</button></footer></div>`;
    root.querySelector('.guide-steps').scrollTop = top;
  }

  return {
    /**
     * @param {import('../book.js').Book} book - after createpages()
     * @param {import('./bookView.js').BookView} view
     */
    render(book, view) {
      const next = printedSetup(book);
      if (next !== setup) {
        setup = next;
        open = 0;
        done = new Set();
      }
      steps = guideSteps(
        book,
        view,
        fileNames(book, (key, vars) => i18n.t(key, vars))
      );
      // drawing again replaces the buttons, so the focus goes to the new one
      const { guide, step } = root.contains(document.activeElement)
        ? document.activeElement.dataset
        : {};
      draw();
      if (guide) {
        const same = `[data-guide="${guide}"]${step ? `[data-step="${step}"]` : ''}`;
        root.querySelector(same)?.focus({ preventScroll: true });
      }
    },
  };
}
