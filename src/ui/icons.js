// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The icon set drawn for Miolo in Figma: 16 × 16, and 28 × 18 for the ways of binding.
const SMALL = {
  file: 'M9.2 2V5.2H12.4M9.3 1.8H3.5V14.2H12.5V5L9.3 1.8Z',
  download: 'M8 2V10.2M4.4 6.8L8 10.4L11.6 6.8M2.5 13.7H13.5',
  upload: 'M8 11V2.4M11.6 6L8 2.4L4.4 6M2.5 13.7H13.5',
  print: 'M4.3 5.5V2H11.7V5.5M4.3 11.5H2V5.5H14V11.5H11.7M4.3 9.5H11.7V14H4.3V9.5Z',
  eye: 'M1.2 8S3.6 3.6 8 3.6 14.8 8 14.8 8 12.4 12.4 8 12.4 1.2 8 1.2 8ZM8 10A2 2 0 1 0 8 6A2 2 0 0 0 8 10Z',
  lock: 'M5.3 7.3V5A2.7 2.7 0 0 1 10.7 5V7.3M3.3 7.3H12.7V13.7H3.3V7.3Z',
  'chevron-down': 'M4 6.2L8 10.2L12 6.2',
  'chevron-right': 'M6.2 4L10.2 8L6.2 12',
  'chevron-left': 'M9.8 4L5.8 8L9.8 12',
  check: 'M3 8.4L6.3 11.7L13 4.8',
  minus: 'M3.5 8H12.5',
  plus: 'M8 3.5V12.5M3.5 8H12.5',
  undo: 'M6 9.4L2.8 6.2L6 3M2.8 6.2H9.5A3.6 3.6 0 0 1 9.5 13.4H6',
  redo: 'M10 9.4L13.2 6.2L10 3M13.2 6.2H6.5A3.6 3.6 0 0 0 6.5 13.4H10',
  close: 'M4 4L12 12M12 4L4 12',
  alert: 'M8 6.5V9.9M8 11.2V12.4M8 2L1.5 13.7H14.5L8 2Z',
  settings: 'M2 4.7H8.5M12 4.7H14M2 11.3H4M7.5 11.3H14M10.2 3V6.4M5.8 9.6V13',
  guide:
    'M8 13.8C9.5 12.6 11.5 12.3 14 12.3V2.7C11.5 2.7 9.5 3 8 4.2C6.5 3 4.5 2.7 2 2.7V12.3C4.5 12.3 6.5 12.6 8 13.8ZM8 4.2V13.8',
  measure: 'M4.8 5V7.6M8 5V8.6M11.2 5V7.6M1.7 5H14.3V11H1.7V5Z',
  'face-2': 'M8 2.5V13.5M1.5 2.5H14.5V13.5H1.5Z',
  'face-4': 'M8 1.5V14.5M2.5 8H13.5M2.5 1.5H13.5V14.5H2.5Z',
  'face-8': 'M8 1.5V14.5M2.5 4.75H13.5M2.5 8H13.5M2.5 11.25H13.5M2.5 1.5H13.5V14.5H2.5Z',
  'face-16':
    'M5.25 1.5V14.5M8 1.5V14.5M10.75 1.5V14.5M2.5 4.75H13.5M2.5 8H13.5M2.5 11.25H13.5M2.5 1.5H13.5V14.5H2.5Z',
};

const BINDING = {
  booklet: 'M27 4H6A5 5 0 0 0 6 14H27M27 7H3A2 2 0 0 0 3 11H27',
  standardsig:
    'M27 1.5H3A2 2 0 0 0 3 5.5H27M27 7H3A2 2 0 0 0 3 11H27M27 12.5H3A2 2 0 0 0 3 16.5H27',
  customsig:
    'M27 1.5H5A4 4 0 0 0 5 9.5H27M27 4H2.5A1.5 1.5 0 0 0 2.5 7H27M27 13H2.75A1.75 1.75 0 0 0 2.75 16.5H27',
  perfect: 'M2 1V17M5 2H27M5 5.5H27M5 9H27M5 12.5H27M5 16H27',
  single: 'M8.5 1.7V16.3M14 1.7V16.3M19.5 1.7V16.3M3 9H25M3 1.7H25V16.3H3Z',
};

/**
 * An icon as inline SVG, drawn in the text colour.
 * @param {string} name - a key of SMALL or BINDING
 */
export function icon(name) {
  const [w, h, d] = BINDING[name] ? [28, 18, BINDING[name]] : [16, 16, SMALL[name]];
  if (!d) throw new Error(`Unknown icon: ${name}`);
  return `<svg class="icon" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" stroke="currentColor" stroke-width="${name.startsWith('face-') ? 1 : 1.33}" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** Fills every `<i data-icon="name">` placeholder in the static HTML. */
export function renderIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.firstChild) el.innerHTML = icon(el.dataset.icon);
  });
}
