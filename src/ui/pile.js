// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The book as a pile of folded signatures, seen from the spine, and as the strip of standing
// signatures used on narrow screens. The colours are in styles/pile.css.
import { i18n } from '../i18n.js';

const FONT = 13;
const STRIP = { paper: 56, lift: 8, baseline: 70, height: 76, narrowest: 10, radius: 14 };

const n2 = (n) => String(Math.round(n * 100) / 100);
const half = (n) => Math.round(n * 2) / 2; // half pixels keep the gaps sharp on retina screens
// always the same number for the same signature
const noise = (i) => {
  const s = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};
const escapeXml = (text) =>
  String(text).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]
  );

/** The largest size per sheet, up to `max`, for which total(size) fits in `room`. */
function fitUnit(max, room, total) {
  if (total(max) <= room) return max;
  let low = 0;
  let high = max;
  for (let i = 0; i < 30; i++) {
    const middle = (low + high) / 2;
    if (total(middle) > room) high = middle;
    else low = middle;
  }
  return low;
}

const gradient = (id, stops, line) =>
  `<linearGradient id="${id}" ${line}>${stops
    .map(([offset, color]) => `<stop offset="${offset}" stop-color="var(--${color})"/>`)
    .join('')}</linearGradient>`;

const inUserSpace = (x1, y1, x2, y2) =>
  `gradientUnits="userSpaceOnUse" x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}"`;

const DOWN = 'x1="0" y1="0" x2="0" y2="1"';
const ACROSS = 'x1="0" y1="0" x2="1" y2="0"';

const svgOf = (width, height, defs, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${n2(width)}" height="${n2(height)}" ` +
  `viewBox="0 0 ${n2(width)} ${n2(height)}"><defs>${defs.join('')}</defs>${body.join('')}</svg>`;

function rangeText({ first, last }, blank) {
  if (first == null) return blank;
  return first === last ? String(first) : `${first}–${last}`;
}

/**
 * The drawing and where each signature's spine is in it.
 * @returns {{ svg: string, pull: number,
 *   boxes: { x: number, y: number, width: number, height: number, labelled: boolean }[] }}
 */
function drawPile({ signatures, selected = -1, missing = 0, labels, width: W, height }) {
  const count = signatures.length;
  const book = missing ? [...signatures, { sheets: missing }] : signatures;
  const n = book.length;
  if (!n) return { svg: svgOf(W, 1, [], []), pull: 0, boxes: [] };
  const id = ['pile', n, selected, missing, labels ? 1 : 0, Math.round(W), Math.round(height)].join(
    '-'
  );

  // the head, on the right, recedes by headW and rises by `rise`
  const pull = selected >= 0 && selected < count ? W * 0.05 : 0;
  const headW = W * 0.115;
  const rise = headW * 0.5;
  const shadowW = W * 0.035;
  const foot = W * 0.016;
  const left = pull;
  const right = W - headW - shadowW;
  const top = Math.ceil(rise + 1);
  const room = height - top - foot;
  const thinnest = labels ? Math.min(15, (room * 0.94) / n, Math.max(0, room - 16) / n) : 0;
  const thickness = (s, k, unit) =>
    Math.max(s.sheets * unit, labels && k === selected ? 16 : thinnest);
  const total = (unit) => book.reduce((sum, s, k) => sum + thickness(s, k, unit), 0);
  const thickest = book.reduce((most, s) => Math.max(most, s.sheets), 0);
  const unit = fitUnit(Math.min(W * 0.0245, (W * 0.21) / thickest), room, total);

  let y = top;
  const pile = book.map((s, k) => {
    const y0 = half(y);
    y += thickness(s, k, unit);
    const isSelected = pull > 0 && k === selected;
    const isGhost = k === count;
    return { ...s, k, y0, y1: half(y), isSelected, isGhost, jitter: noise(k + 1) };
  });
  const bottom = half(y);
  const H = Math.min(height, Math.ceil(bottom + foot));
  const chosen = pile[pull ? selected : -1];
  const leastJitter = pile.reduce((least, s) => Math.min(least, s.jitter), 1);
  const lowest = pile.reduce((least, s) => Math.min(least, s.y1 - s.y0), Infinity);
  const every =
    lowest >= 21 || (lowest >= 14.9 && n <= 24)
      ? 1
      : 5 * Math.ceil(22 / ((5 * (bottom - top)) / n));

  const defs = [
    gradient(
      `${id}-shadow`,
      [
        [0, 'pile-shadow'],
        [1, 'pile-shadow-far'],
      ],
      inUserSpace(right - W * 0.1, 0, W, 0)
    ),
    gradient(
      `${id}-fold`,
      [
        [0, 'pile-fold-top'],
        [0.1, 'pile-face'],
        [0.56, 'pile-face'],
        [0.82, 'pile-fold-low'],
        [1, 'pile-fold-bottom'],
      ],
      DOWN
    ),
    gradient(
      `${id}-first`,
      [
        [0, 'pile-face'],
        [0.56, 'pile-face'],
        [0.82, 'pile-fold-low'],
        [1, 'pile-fold-bottom'],
      ],
      DOWN
    ),
    gradient(
      `${id}-selected`,
      [
        [0, 'guide'],
        [0.6, 'guide'],
        [1, 'pile-selected-bottom'],
      ],
      DOWN
    ),
  ];
  const body = [];

  // shadow on the table: the pile's outline moved down and to the right
  {
    const x = left - (chosen && chosen.k === n - 1 ? pull : 0);
    const yb = bottom + foot * 0.8;
    const front = right + W * 0.02 + shadowW * 0.55;
    const back = right + headW + shadowW * 0.85;
    const at = (px) => n2(yb - ((px - front) * rise) / headW);
    body.push(
      `<path d="M${n2(x + 6)} ${n2(bottom - 6)}V${n2(bottom)}` +
        `Q${n2(x + 7)} ${n2(yb)} ${n2(x + 16)} ${n2(yb)}H${n2(front - 8)}` +
        `Q${n2(front)} ${n2(yb)} ${n2(front + 8)} ${at(front + 8)}L${n2(back - 5)} ${at(back - 5)}` +
        `Q${n2(back)} ${at(back)} ${n2(back - 7)} ${at(back)}H${n2(right)}Z" fill="url(#${id}-shadow)"/>`
    );
  }

  const roundness = (s) => Math.min((s.y1 - s.y0) * 0.26, W * 0.02);
  const boxes = [];
  const overlaid = []; // labels taller than their signature, which the ones above would cover
  // from the bottom up, so that each one covers the one below it
  for (const s of [...pile].reverse()) {
    const { k, y0, y1, isSelected, isGhost } = s;
    const above = pile[k - 1];
    const h = y1 - y0;
    const middle = (y0 + y1) / 2;
    const dx = isSelected ? -pull : 0;
    // knocked up at the head, so only the tail end is a little uneven
    const xl = left + dx + (isGhost || isSelected ? 0 : (s.jitter - leastJitter) * W * 0.005);
    const xr = right + dx;
    const r = roundness(s);
    const hx = xr + headW;
    const hy = (rise * (headW - r)) / headW;
    const nose = (x, from, to) => {
      const bend = Math.sign(to - from) * h * 0.26;
      return (
        `C${n2(x + r * 0.3)} ${n2(from)} ${n2(x)} ${n2(middle - bend)} ${n2(x)} ${n2(middle)}` +
        `C${n2(x)} ${n2(middle + bend)} ${n2(x + r * 0.3)} ${n2(to)} ${n2(x + r)} ${n2(to)}`
      );
    };
    const fold = `M${n2(xl + r)} ${n2(y0)}H${n2(xr + r)}${nose(xr, y0, y1)}H${n2(xl + r)}${nose(xl, y1, y0)}Z`;
    // is the top in sight?
    const open = !above || above.isSelected;
    // the head goes a little under the fold and the one above, to leave no crack at the joint
    const under = open ? 0 : 0.8;
    const corner = open ? r : Math.min(r, roundness(above)); // a thinner one above bends sooner
    const rear = (rise * (headW - corner)) / headW;
    const head =
      `M${n2(xr - 1)} ${n2(y0 + 1)}L${n2(xr + corner)} ${n2(y0 - under)}L${n2(hx)} ${n2(y0 - rear - under)}` +
      `V${n2(y1 - hy)}L${n2(xr + r)} ${n2(y1)}L${n2(xr - 1)} ${n2(y1 - 1)}Z`;
    const parts = [];

    if (isGhost) {
      parts.push(
        `<path d="${head}" fill="var(--pile-ghost-head)"/><path d="${fold}" fill="var(--pile-ghost)"/>`,
        `<path d="M${n2(xl + r)} ${n2(y0 + 0.75)}H${n2(xr + r)}L${n2(hx - 0.75)} ${n2(y0 - hy + 0.75)}` +
          `V${n2(y1 - hy - 0.75)}L${n2(xr + r)} ${n2(y1 - 0.75)}H${n2(xl + r)}${nose(xl + 0.75, y1, y0)}Z" ` +
          `fill="none" stroke="var(--guide)" stroke-width="1.5" stroke-dasharray="5 4" stroke-linejoin="round"/>`
      );
    } else {
      const tone = isSelected ? 'pile-selected' : 'pile';
      if (open) {
        const topTone = above ? 'pile-under' : `${tone}-top`;
        defs.push(
          gradient(
            `${id}-top${k}`,
            [
              [0, `${topTone}-near`],
              [1, `${topTone}-far`],
            ],
            inUserSpace(0, y0, 0, y0 - hy)
          )
        );
        parts.push(
          `<path d="M${n2(xl + r)} ${n2(y0 + 1)}V${n2(y0)}L${n2(xl + headW)} ${n2(y0 - hy)}H${n2(hx)}` +
            `L${n2(xr + r)} ${n2(y0)}V${n2(y0 + 1)}Z" fill="url(#${id}-top${k})"/>`
        );
      }
      // Runs at right angles to the head's diagonal. On a thin signature it is longer than the
      // head, which then shows only its middle: less contrast.
      const contrast = Math.min(1, h / 30);
      const spread = (1 / contrast - 1) / 2;
      const [gx, gy] = [h * 0.4, h * 0.8];
      defs.push(
        gradient(
          `${id}-head${k}`,
          [
            [0, `${tone}-head-light`],
            [1, `${tone}-head-dark`],
          ],
          inUserSpace(
            xr + r - gx * spread,
            y0 - gy * spread,
            xr + r + gx * (1 + spread),
            y0 + gy * (1 + spread)
          )
        )
      );
      const face = isSelected ? 'selected' : above ? 'fold' : 'first';
      parts.push(
        `<path d="${head}" fill="url(#${id}-head${k})"/>`,
        `<path d="${fold}" fill="url(#${id}-${face})"/>`
      );
      // the gap to the one below, which fades out along the head
      const gap = Math.min(1, h * 0.05);
      parts.push(
        `<path d="M${n2(xl + r * 0.55)} ${n2(y1 - gap * 0.4)}` +
          `Q${n2(xl + r)} ${n2(y1 - gap)} ${n2(xl + r * 2)} ${n2(y1 - gap)}H${n2(xr + r)}` +
          `L${n2(xr + headW * 0.62)} ${n2(y1 - rise * 0.62 + (rise * r) / headW)}` +
          `L${n2(xr + r)} ${n2(y1)}H${n2(xl + r)}Z" fill="var(--${tone}-seam)"/>`
      );
    }

    const strong = isSelected || isGhost;
    const thin = h < FONT + 1.5;
    const crowded =
      chosen &&
      !isSelected &&
      (Math.abs(chosen.y0 - y0) < 15 ||
        (thin && Math.abs(chosen.y0 + chosen.y1 - y0 - y1) / 2 < 17));
    const labelled = Boolean(
      labels && (strong || (!crowded && (every === 1 || (k + 1) % every === 0)))
    );
    if (labelled) {
      const color = isSelected ? 'on-guide' : isGhost ? 'text' : 'ink';
      const textY = (thin ? Math.min(middle, bottom - 7) : middle) + FONT * 0.345;
      const text = (x, anchor, weight, fill, content) =>
        `<text x="${n2(x)}" y="${n2(textY)}" text-anchor="${anchor}" ` +
        `font-size="${FONT}" font-weight="${weight}" fill="var(--${fill})">${escapeXml(content)}</text>`;
      (thin ? overlaid : parts).push(
        text(left + dx + W * 0.045, 'start', 600, color, k + 1),
        text(
          xr - W * 0.035,
          'end',
          strong ? 600 : 400,
          strong ? color : 'pile-text-2',
          isGhost ? labels.missing : rangeText(s, labels.blank)
        )
      );
    }
    body.push(`<g ${isGhost ? 'data-missing=""' : `data-signature="${k}"`}>${parts.join('')}</g>`);
    if (!isGhost) boxes[k] = { x: xl, y: y0, width: xr + r - xl, height: h, labelled };
  }
  body.push(`<g class="pile-overlaid">${overlaid.join('')}</g>`);
  return { svg: svgOf(W, H, defs, body), pull, boxes };
}

/**
 * The pile as SVG text.
 * @param {object} options
 * @param {import('./bookView.js').SignatureView[]} options.signatures
 * @param {number} [options.selected] - index of the one pulled out
 * @param {number} [options.missing] - sheets missing, drawn as a dashed signature at the end
 * @param {{ blank: string, missing: string }} [options.labels] - text for a signature of blank
 *   pages only and for the missing one; leave it out to write nothing on the pile
 * @param {number} options.width
 * @param {number} options.height - the most it may take; a small pile is shorter
 */
export function pileSvg(options) {
  return drawPile(options).svg;
}

/** The unmarked pile of the start screen. */
export function emptyPileSvg({ width, height }) {
  return pileSvg({ signatures: Array(8).fill({ sheets: 4 }), width, height });
}

function drawStrip({ signatures, selected, missing, width }) {
  const count = signatures.length;
  const book = missing ? [...signatures, { sheets: missing }] : signatures;
  const n = book.length;
  const { paper, lift, baseline, height, narrowest, radius } = STRIP;
  const W = Math.max(width, n * narrowest);
  const id = ['strip', n, selected, missing, Math.round(W)].join('-');
  const widthOf = (s, unit) => Math.max(narrowest, s.sheets * unit);
  const unit = fitUnit(W, W, (size) => book.reduce((sum, s) => sum + widthOf(s, size), 0));

  let x = 0;
  const strip = book.map((s) => {
    const x0 = half(x);
    x += widthOf(s, unit);
    return { x0, x1: half(x) };
  });

  const body = strip.map(({ x0, x1 }, k) => {
    const isGhost = k === count;
    const inset = isGhost ? 0.75 : 0;
    const l = x0 + inset;
    const w = x1 - x0 - 1 - 2 * inset;
    const top = (k === selected ? 0 : lift) + inset;
    const rx = w / 2;
    const ry = Math.min(rx, radius);
    const shape =
      `M${n2(l)} ${paper - inset}V${n2(top + ry)}A${n2(rx)} ${n2(ry)} 0 0 1 ${n2(l + w)} ${n2(top + ry)}` +
      `V${paper - inset}Z`;
    if (isGhost) {
      return `<g data-missing=""><path d="${shape}" fill="var(--pile-ghost)" stroke="var(--guide)" stroke-width="1.5" stroke-dasharray="5 4"/></g>`;
    }
    const fill = k === selected ? 'selected' : 'paper';
    return `<g data-signature="${k}"><path d="${shape}" fill="url(#${id}-${fill})"/></g>`;
  });

  // the selected one's number first, then the ends, then 5, 10, 15… up to the last one's number
  const roomy = W / n >= 28;
  const wanted = [selected, count - 1, 0, ...strip.keys()].filter(
    (k, i) => k >= 0 && k < count && (i < 3 || roomy || ((k + 1) % 5 === 0 && k < count - 3))
  );
  const written = [];
  for (const k of wanted) {
    const reach = String(k + 1).length * 4;
    const center = (strip[k].x0 + strip[k].x1 - 1) / 2;
    const at = Math.min(Math.max(center, reach), W - reach);
    if (written.some((w) => Math.abs(w.at - at) < w.reach + reach + 8)) continue;
    written.push({ at, reach });
    body.push(
      `<text x="${n2(at)}" y="${baseline}" text-anchor="middle" font-size="${FONT}" ` +
        `font-weight="${k === selected ? 600 : 400}" fill="var(--text)">${k + 1}</text>`
    );
  }

  const defs = [
    gradient(
      `${id}-paper`,
      [
        [0, 'pile-fold-top'],
        [0.2, 'pile-face'],
        [0.6, 'pile-face'],
        [1, 'pile-head-light'],
      ],
      ACROSS
    ),
    gradient(
      `${id}-selected`,
      [
        [0, 'guide'],
        [0.6, 'guide'],
        [1, 'pile-selected-head-light'],
      ],
      ACROSS
    ),
  ];
  const boxes = strip.slice(0, count).map(({ x0, x1 }, k) => {
    const y = k === selected ? 0 : lift;
    return { x: x0, y, width: x1 - x0 - 1, height: paper - y, labelled: false };
  });
  // when it scrolls, room for the scroll bar under the numbers
  return { svg: svgOf(W, W > width ? height + 10 : height, defs, body), pull: 0, boxes };
}

const VARIANTS = {
  pile: {
    draw: drawPile,
    hit: (event) => Number(event.target.closest?.('[data-signature]')?.dataset.signature ?? -1),
    tipTop: (box, tipHeight) => Math.max(0, box.y - tipHeight - 4),
  },
  strip: {
    draw: drawStrip,
    // a tap anywhere in the strip counts: these are narrower than a finger
    hit(event, { el, boxes }) {
      const x = event.clientX - el.getBoundingClientRect().left + el.scrollLeft;
      return Math.max(
        0,
        boxes.findLastIndex((box) => box.x <= x)
      );
    },
    tipTop: () => STRIP.paper + 1,
  },
};

const mounted = new WeakMap();

function signatureName({ kind }, { first, last }, n) {
  const what = kind === 'perfect' ? 'sheet' : 'signature';
  const pages = first == null ? 'blank' : first === last ? 'page' : 'pages';
  return i18n.t(`pile_${what}_${pages}`, { n, first, last });
}

function missingText(n) {
  return n ? i18n.t(n === 1 ? 'pile_missing_one' : 'pile_missing_many', { n }) : '';
}

// Highlights the signature under the mouse and names the one under the mouse or the keyboard
// when the drawing has no room for its label.
function showHint(state) {
  const { el, art, tip, buttons, boxes, variant } = state;
  if (state.hovered >= boxes.length) state.hovered = -1;
  art.querySelector('.is-hovered')?.classList.remove('is-hovered');
  art.querySelector(`[data-signature="${state.hovered}"]`)?.classList.add('is-hovered');

  const focused = buttons.findIndex((button) => button.matches(':focus-visible'));
  const k = state.hovered >= 0 ? state.hovered : focused;
  tip.hidden = k < 0 || boxes[k].labelled;
  if (tip.hidden) return;
  tip.textContent = buttons[k].getAttribute('aria-label');
  const box = boxes[k];
  const start = el.scrollLeft;
  const x = Math.min(
    Math.max(box.x + (box.width - tip.offsetWidth) / 2, start),
    start + el.clientWidth - tip.offsetWidth
  );
  tip.style.left = `${x}px`;
  tip.style.top = `${variant.tipTop(box, tip.offsetHeight)}px`;
}

function setTabStop(state, k) {
  state.buttons.forEach((button, i) => (button.tabIndex = i === k ? 0 : -1));
}

function placeButtons(state) {
  const { el, tip, view, selected, buttons, boxes } = state;
  const hadFocus = buttons.indexOf(document.activeElement);
  while (buttons.length > boxes.length) buttons.pop().remove();
  while (buttons.length < boxes.length) {
    const button = document.createElement('button');
    button.type = 'button';
    el.insertBefore(button, tip);
    buttons.push(button);
  }
  boxes.forEach((box, k) => {
    const button = buttons[k];
    for (const [side, value] of Object.entries({ left: box.x, top: box.y })) {
      button.style[side] = `${n2(value)}px`;
    }
    button.style.width = `${n2(box.width)}px`;
    button.style.height = `${n2(box.height)}px`;
    button.classList.toggle('is-thin', Math.min(box.width, box.height) < 12);
    button.setAttribute('aria-label', signatureName(view, view.signatures[k], k + 1));
    if (k === selected) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  });
  if (hadFocus >= buttons.length) buttons[buttons.length - 1]?.focus();
  const focused = buttons.indexOf(document.activeElement);
  setTabStop(state, focused >= 0 ? focused : Math.max(0, selected));
}

// The one pulled out slides out and the one before it slides back.
function slide({ art, selected }, previous, pull) {
  if (!pull || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  for (const [k, from] of [
    [selected, pull],
    [previous, -pull],
  ]) {
    art
      .querySelector(`[data-signature="${k}"]`)
      ?.animate?.([{ transform: `translateX(${from}px)` }, { transform: 'none' }], {
        duration: 160,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
      });
  }
}

// Scrolls the strip only: scrollIntoView would move the page too.
function keepInView({ el, boxes, selected }, behavior) {
  const box = boxes[selected];
  if (!box) return;
  const margin = 24;
  const left = Math.min(el.scrollLeft, box.x - margin);
  const right = box.x + box.width + margin - el.clientWidth;
  const target = Math.max(0, left, right);
  if (target !== el.scrollLeft) el.scrollTo?.({ left: target, behavior });
}

function draw(state) {
  const { el, view, selected, variant } = state;
  const width = el.clientWidth;
  const height = el.clientHeight;
  if (el.hidden || !width) return;
  const { signatures, missing, kind } = view;
  const book = JSON.stringify([signatures, missing, kind, i18n.locale, width]);
  // the strip's height comes from its own drawing
  const setup = variant === VARIANTS.pile ? `${book}${height}` : book;
  if (setup === state.setup && selected === state.drawn) return;

  const labels = { blank: i18n.t('pile_blank'), missing: missingText(missing) };
  const { svg, pull, boxes } = variant.draw({
    signatures,
    selected,
    missing,
    labels,
    width,
    height,
  });
  state.art.innerHTML = svg;
  state.boxes = boxes;
  el.setAttribute('aria-label', i18n.t(kind === 'perfect' ? 'total_sheets' : 'num_signatures'));
  placeButtons(state);
  const sameBook = setup === state.setup;
  if (sameBook) slide(state, state.drawn, pull);
  if (variant === VARIANTS.strip) keepInView(state, sameBook ? 'auto' : 'instant');
  state.setup = setup;
  state.drawn = selected;
  showHint(state);
}

function mount(el, name) {
  const art = document.createElement('div');
  art.className = 'pile-art';
  art.setAttribute('aria-hidden', 'true');
  const tip = document.createElement('div');
  tip.className = 'pile-tip';
  tip.setAttribute('aria-hidden', 'true');
  tip.hidden = true;
  el.classList.add(name);
  el.setAttribute('role', 'group');
  el.replaceChildren(art, tip);
  const state = { el, art, tip, variant: VARIANTS[name], buttons: [], boxes: [], hovered: -1 };

  const hover = (k) => {
    if (k === state.hovered) return;
    state.hovered = k;
    showHint(state);
  };
  el.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'touch') hover(state.variant.hit(event, state));
  });
  el.addEventListener('scroll', () => showHint(state));
  el.addEventListener('pointerleave', () => hover(-1));
  el.addEventListener('click', (event) => {
    const pressed = state.buttons.indexOf(event.target);
    const k = pressed >= 0 ? pressed : state.variant.hit(event, state);
    if (!state.buttons[k]) return;
    // lets the arrow keys go on from here
    if (pressed < 0) state.buttons[k].focus({ preventScroll: true, focusVisible: false });
    if (k !== state.selected) state.onSelect(k);
  });
  el.addEventListener('keydown', (event) => {
    const { buttons } = state;
    const k = buttons.indexOf(event.target);
    if (k < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const to = {
      ArrowDown: k + 1,
      ArrowRight: k + 1,
      ArrowUp: k - 1,
      ArrowLeft: k - 1,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    state.hovered = -1;
    buttons[to]?.focus();
  });
  el.addEventListener('focusin', (event) => {
    setTabStop(state, state.buttons.indexOf(event.target));
    showHint(state);
  });
  el.addEventListener('focusout', (event) => {
    if (el.contains(event.relatedTarget)) return;
    setTabStop(state, Math.max(0, state.selected));
    showHint(state);
  });
  new ResizeObserver(() => draw(state)).observe(el);
  mounted.set(el, state);
  return state;
}

function render(el, name, view, { selected, onSelect }) {
  const state = mounted.get(el) ?? mount(el, name);
  Object.assign(state, { view, selected, onSelect });
  // a strip of one has nothing to choose, and nothing of a pile to show either
  const fewest = name === 'strip' ? 2 : 1;
  el.hidden = view.signatures.length + (view.missing ? 1 : 0) < fewest;
  draw(state);
}

/**
 * Draws the pile in `el`, which needs a height of its own: the drawing fills it.
 * @param {HTMLElement} el
 * @param {import('./bookView.js').BookView} view
 * @param {{ selected: number, onSelect: (signature: number) => void }} options
 */
export function renderPile(el, view, options) {
  render(el, 'pile', view, options);
}

/** Draws the strip of standing signatures in `el`, as wide as it is. Same options as renderPile. */
export function renderStrip(el, view, options) {
  render(el, 'strip', view, options);
}
