// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

/* eslint camelcase: off -- layouts and form fields are looked up by their own names */
import { PAGE_LAYOUTS, PAGE_SIZES } from '../constants.js';
import { i18n } from '../i18n.js';
import { defaultConfig } from '../models/configuration.js';
import { customSignatureError } from '../utils/customSignatures.js';
import {
  configuredFlipEdge,
  fillForm,
  fromFormToConfiguration,
  lengthText,
  loadConfiguration,
  paperOrientation,
  parseNumber,
  printedPaper,
  saveConfiguration,
} from '../utils/formUtils.js';
import { pageRangeError } from '../utils/pageRange.js';
import { setupPresets } from '../utils/presets.js';
import { fromPt, LENGTH_FIELDS, toPt } from '../utils/units.js';

/**
 * How to fold one sheet so its pages end up in order with the first on top, starting from its front
 * as it stands in the PDF. inspector.test.js folds the imposition this way.
 */
export const FOLDS = {
  quarto: ['top_over', 'left_behind'],
  octavo: ['top_over', 'right_behind', 'top_behind'],
  sextodecimo: ['top_over', 'left_behind', 'top_over', 'left_over'],
};

const MARGINS = [
  'binding_edge_padding_pt',
  'main_fore_edge_padding_pt',
  'top_edge_padding_pt',
  'bottom_edge_padding_pt',
];
const FORE_EDGE = ['fore_edge_padding_pt'];
const CUSTOM_PAPER = ['paper_size_custom_width', 'paper_size_custom_height'];

const BINDING_NAMES = {
  booklet: 'booklet',
  standardsig: 'standard_sig',
  customsig: 'custom_sig',
  perfect: 'perfectbound',
  '1_3rd': 'sig_1_3rd',
  '8_zine': 'set_zine',
  A7_2_16s: 'set_single_16',
  a_3_6s: 'set_single_18',
  a9_3_3_4: 'set_single_20',
  a_4_8s: 'set_single_32',
  a10_6_10s: 'set_single_60',
};

const MARK_NAMES = {
  sigOrderMarks: 'set_sum_order',
  cropMarks: 'add_foldlines',
  cutMarks: 'add_cutlines',
  pdfEdgeMarks: 'set_sum_bounds',
  sewingMarksEnabled: 'add_sewing_marks',
};

// The sizes people print on most come first; the rest keep the library's order
const COMMON_PAPERS = ['A4', 'A5', 'A3', 'FLSA', 'SRA3', 'LETTER'];
// The library's sizes are rounded pt, so whole millimetres read true (A4, 210 × 297, not 209,9)
const PAPER_DECIMALS = { mm: 0, cm: 1, in: 2, pt: 2 };

const number = (value, options) => value.toLocaleString(i18n.locale, options);
const percent = (value) => number(value, { style: 'percent', maximumFractionDigits: 0 });

function sizeText([width, height], unit) {
  const side = (pt) =>
    number(Number(fromPt(pt, unit)), { maximumFractionDigits: PAPER_DECIMALS[unit] });
  return `${side(width)} × ${side(height)} ${unit}`;
}

/**
 * A paper's readable name: its translation when it has one ("Carta", "Ofício"), otherwise the
 * constant made readable ("JIS_B5" → "JIS B5", "CROWN_QUARTO" → "Crown quarto").
 * @param {string} key - a PAGE_SIZES key
 */
export function paperName(key) {
  const translated = i18n.t(`paper_${key}`);
  if (translated !== `paper_${key}`) return translated;
  const words = key.replace(/^_/, '').split('_');
  // short words, words with digits and a few acronyms are codes (A4, JIS, ARCH, B10); the rest
  // are names, DEMY included
  return words
    .map((word, i) => {
      if (word.length <= 3 || /\d/.test(word) || ['ARCH', 'FLSA', 'FLSE'].includes(word)) {
        return word;
      }
      return i === 0 ? word[0] + word.slice(1).toLowerCase() : word.toLowerCase();
    })
    .join(' ');
}

/**
 * The paper as people call it: "A4", "Ofício", "225 × 320 mm".
 * @param {import('../models/configuration.js').Configuration} configuration
 */
export const paperLabel = (configuration) =>
  configuration.paperSize === 'CUSTOM'
    ? sizeText(
        [configuration.paperSizeCustomWidth, configuration.paperSizeCustomHeight],
        configuration.paperSizeUnit
      )
    : paperName(configuration.paperSize);

export { paperLabel as describePaper };

function fillPaperList(select) {
  // 11 × 17 in is Tabloid under another name
  const rest = Object.keys(PAGE_SIZES).filter(
    (key) => !COMMON_PAPERS.includes(key) && key !== '_11X17' && key !== 'CUSTOM'
  );
  const take = (test) => rest.filter(test);
  const groups = [
    ['paper_iso_a', take((key) => /^A\d+$/.test(key))],
    ['paper_iso_b', take((key) => /^B\d+$/.test(key))],
    ['paper_jis', take((key) => key.startsWith('JIS_'))],
    ['paper_books', take((key) => /QUARTO|OCTAVO|PAPERBACK/.test(key))],
    ['paper_cards', take((key) => key.startsWith('ID_') || key === 'POSTCARD')],
  ];
  const grouped = groups.flatMap(([, keys]) => keys);
  // US sizes and anything a new library version adds
  groups.push(['paper_us', rest.filter((key) => !grouped.includes(key))]);
  for (const [label, keys] of [['paper_common', [...COMMON_PAPERS, 'CUSTOM']], ...groups]) {
    const group = document.createElement('optgroup');
    group.dataset.label = label;
    group.append(...keys.map((key) => new Option(key, key)));
    select.append(group);
  }
}

/** What happens to the pages' size, in words; null when they print near their real size. */
function scaleText([x, y]) {
  if (Math.abs(x - 1) < 0.1 && Math.abs(y - 1) < 0.1) return null;
  if (Math.abs(x - y) > 0.01) {
    return i18n.t('set_scale_stretch', { x: percent(x), y: percent(y) });
  }
  return i18n.t(x < 1 ? 'set_scale_down' : 'set_scale_up', {
    pct: percent(x),
    size: number(10 * x, { maximumFractionDigits: 1 }),
  });
}

/**
 * The layout with fewer pages per side that brings reduced pages closest to their real size.
 * @returns {string | null} a pageLayout setting
 */
function roomierLayout(configuration, scale) {
  const paper = printedPaper(configuration);
  const cell = (name) => {
    const { rows, cols, landscape } = PAGE_LAYOUTS[name];
    const size = [paper[0] / cols, paper[1] / rows];
    return landscape ? size.reverse() : size;
  };
  const [width, height] = cell(configuration.pageLayout);
  const off = (s) => Math.abs(s - 1);
  const [best] = ['folio', 'quarto', 'octavo', 'sextodecimo']
    .slice(0, ['folio', 'quarto', 'octavo', 'sextodecimo'].indexOf(configuration.pageLayout))
    .map((name) => {
      const [w, h] = cell(name);
      return { name, scale: scale * Math.min(w / width, h / height) };
    })
    .sort((a, b) => off(a.scale) - off(b.scale));
  return best && off(best.scale) < off(scale) - 0.05 ? best.name : null;
}

const perFace = (pageLayout) => PAGE_LAYOUTS[pageLayout].per_sheet / 2;

/**
 * The settings panel.
 * @param {HTMLFormElement} form - holds src/html/*.html
 * @param {{ onChange: (configuration: import('../models/configuration.js').Configuration) => void }} options
 */
export function setupInspector(form, { onChange }) {
  const fields = form.elements;
  const find = (id) => form.querySelector(`#${id}`);
  const unitRow = find('unit_row');
  let configuration = defaultConfig;
  let view = null;
  // margins typed before "none" was chosen, by the id of the select that chose it
  const typed = {};

  const unit = () => fields.paper_size_unit.value;
  const valueInPt = (name) => toPt(parseNumber(fields[name].value) || 0, unit());
  const setLength = (name, pt, to = unit()) => {
    fields[name].value = lengthText(name, pt, to);
    fields[name].defaultValue = fields[name].value;
  };
  // sheets the pages fill, as createpagelist() counts them
  const neededSheets = () =>
    view && Math.ceil((view.pages + 4 * configuration.flyleafs) / view.perSheet);

  const setNote = (id, text) => {
    const note = find(id);
    note.hidden = !text;
    (note.querySelector('span') ?? note).textContent = text ?? '';
  };

  // ---- what depends on the settings alone

  const activeConditions = () => {
    const { sigFormat } = configuration;
    const binding = fields.binding.value;
    const folded = binding !== 'single';
    const has = {
      folded,
      folds: folded && configuration.pageLayout !== 'folio',
      'has-back': sigFormat !== '8_zine',
      'custom-paper': configuration.paperSize === 'CUSTOM',
      margins: folded && find('margins_mode').value === 'custom',
      'fore-edge': !folded && find('fore_edge_mode').value === 'custom',
      sewing: folded && configuration.sewingMarksEnabled,
    };
    return new Set([
      binding,
      sigFormat,
      configuration.sourceRotation,
      ...Object.keys(has).filter((condition) => has[condition]),
    ]);
  };

  const summaries = () => {
    const { sigFormat, sigLength, pageRange, flyleafs } = configuration;
    const folded = fields.binding.value !== 'single';
    const name = i18n.t(BINDING_NAMES[sigFormat]);
    const landscape = paperOrientation(configuration) === 'landscape';
    const paper = paperLabel(configuration);
    const edge =
      configuration.printerType === 'single' ? 'one_side' : configuredFlipEdge(configuration);
    const scaled = view?.kind !== 'single' && view && scaleText(view.scale);
    const marks = Object.keys(MARK_NAMES).filter((mark) => configuration[mark]);
    const pages = pageRange || i18n.t('set_sum_all');
    return {
      set_binding:
        sigFormat === 'standardsig'
          ? i18n.t('set_sig_name', { binding: name, n: sigLength })
          : name,
      set_paper: [
        landscape ? i18n.t('set_paper_landscape', { paper }) : paper,
        folded && i18n.t(`set_sum_${edge}`),
      ],
      set_page: [
        scaled
          ? i18n.t('set_sum_scale', { pct: percent(Math.min(...view.scale)) })
          : fields.page_positioning.selectedOptions[0].text.trim(),
        MARGINS.some((margin) => valueInPt(margin)) && i18n.t('set_sum_margins'),
      ],
      set_pages: rangeError()
        ? i18n.t('set_sum_range_error')
        : folded && flyleafs
          ? i18n.t('set_sum_flyleafs', { pages })
          : pages,
      set_marks:
        marks.length > 1
          ? i18n.t('set_sum_marks', { n: marks.length })
          : i18n.t(MARK_NAMES[marks[0]] ?? 'set_sum_none'),
    };
  };

  const rangeError = () => pageRangeError(fields.page_range.value, view?.sourcePages);

  const renderRange = () => {
    const error = rangeError();
    fields.page_range.setAttribute('aria-invalid', Boolean(error));
    setNote(
      'page_range_note',
      error && i18n.t(error === 'syntax' ? 'set_range_syntax' : 'set_range_outside')
    );
  };

  const renderSettings = () => {
    const active = activeConditions();
    form.querySelectorAll('[data-when]').forEach((el) => {
      el.hidden = !active.has(el.dataset.when);
    });
    // the unit goes next to the first lengths on screen
    const slot = [...form.querySelectorAll('[data-unit-slot]')].find((el) =>
      active.has(el.dataset.unitSlot)
    );
    unitRow.hidden = !slot;
    if (slot && unitRow.parentElement !== slot) slot.append(unitRow);

    form.querySelectorAll('.stepper').forEach((stepper) => {
      const input = stepper.querySelector('input');
      const [less, more] = stepper.querySelectorAll('[data-step]');
      const focused = document.activeElement;
      less.disabled = input.value === input.min;
      more.disabled = input.value === input.max;
      // a disabled button drops the keyboard's focus
      if (focused === less && less.disabled) more.focus();
      if (focused === more && more.disabled) less.focus();
    });

    const folds = FOLDS[configuration.pageLayout];
    if (folds) {
      find('fold_title').textContent = i18n.t('set_fold_title', {
        n: perFace(configuration.pageLayout),
      });
      const steps = ['start', ...folds].map((step) => i18n.t(`set_fold_${step}`));
      steps.push(`${steps.pop()} ${i18n.t('set_fold_end')}`);
      find('fold_steps').replaceChildren(
        ...steps.map((textContent) => Object.assign(document.createElement('li'), { textContent }))
      );
    }

    const edge = configuredFlipEdge(configuration);
    find('make_flip').hidden = !edge;
    find('make_flip').textContent = edge ? i18n.t(`set_make_flip_${edge}`) : '';

    renderRange();
    for (const [id, text] of Object.entries(summaries())) {
      const summary = find(id).querySelector('.set-summary');
      summary.textContent = [text].flat().filter(Boolean).join(', ');
      summary.classList.toggle('field-error', id === 'set_pages' && Boolean(rangeError()));
    }
    renderPresets();
  };

  // ---- what depends on the laid out book

  const customSignatureNote = () => {
    if (fields.binding.value !== 'customsig') return null;
    const error = customSignatureError(fields.custom_sig.value, neededSheets());
    if (!error) return null;
    if (error.kind === 'syntax') return { kind: 'syntax', text: i18n.t('custom_sig_syntax') };
    // until this arrangement is laid out, the view describes another one
    if (view.format !== 'customsig' || view.sheets !== error.sum) return null;
    if (error.kind === 'long') return { kind: 'long', text: i18n.t('set_custom_long', error) };
    const [first, last] = view.leftOut ?? [];
    const key = !first ? '_blank' : first === last ? '_one' : '';
    return {
      kind: 'short',
      text: i18n.t(`set_custom_short${key}`, { ...error, first, last }),
    };
  };

  const renderBook = () => {
    const custom = customSignatureNote();
    const invalid = custom !== null && custom.kind !== 'long';
    setNote('custom_sig_note', custom?.text);
    find('custom_sig_note').classList.toggle('field-error', invalid);
    fields.custom_sig.setAttribute('aria-invalid', invalid);
    const fix = find('custom_sig_fix');
    fix.hidden = custom?.kind !== 'short';
    fix.querySelector('span').textContent = i18n.t('custom_sig_add', { n: view?.missing });

    // past a dozen sheets a single fold gets thick, and the inner sheets push out at the edge
    const thick = view?.kind === 'booklet' && view.sheets > 12;
    setNote('booklet_notice', thick && i18n.t('booklet_thick', { n: view.sheets }));

    const scaled = view && scaleText(view.scale);
    setNote('scale_notice', view?.kind !== 'single' && scaled);
    const [x, y] = view?.scale ?? [1, 1];
    const layout = scaled && x < 1 && roomierLayout(configuration, Math.min(x, y));
    const scaleFix = find('scale_fix');
    scaleFix.hidden = !layout && !(scaled && x > 1 && y > 1);
    scaleFix.dataset.layout = layout || '';
    scaleFix.textContent = layout
      ? i18n.t('set_scale_fix', { n: perFace(layout) })
      : i18n.t('scale_keep_original');

    const extraPages = view?.format === '8_zine' && view.pages > 8;
    setNote(
      'single_notice',
      view?.kind === 'single' &&
        [extraPages && i18n.t('zine_page_warning', { total: view.pages }), scaled]
          .filter(Boolean)
          .join(' ')
    );
  };

  // ---- changes

  // Custom signatures start from the arrangement on screen, so the book still prints whole
  const fillCustomSignatures = () => {
    if (fields.binding.value !== 'customsig' || fields.custom_sig.value.trim()) return;
    const each = configuration.sigLength;
    const needed = neededSheets() ?? each;
    const even = [...Array(Math.floor(needed / each)).fill(each), needed % each].filter(Boolean);
    const sheets = view?.kind === 'signatures' ? view.signatures.map((s) => s.sheets) : even;
    fields.custom_sig.value = sheets.join(', ');
  };

  const changed = () => {
    fillCustomSignatures();
    const invalid =
      fields.binding.value === 'customsig' &&
      customSignatureError(fields.custom_sig.value)?.kind === 'syntax';
    const data = new FormData(form);
    // signatures that can't be read can't be laid out: the last ones that could stay in use
    if (invalid) {
      const last = configuration.customSigLength;
      data.set('custom_sig', last?.join(',') ?? '');
      if (!last) data.set('binding', 'standardsig');
    }
    const next = fromFormToConfiguration(data);
    const same = JSON.stringify(next) === JSON.stringify(configuration);
    configuration = next;
    if (!same) saveConfiguration(configuration);
    renderSettings();
    renderBook();
    if (!same) onChange(configuration);
  };

  // The selects that turn a group of lengths on follow the lengths
  const renderModes = () => {
    const mode = (names) => (names.some((name) => valueInPt(name)) ? 'custom' : 'none');
    find('margins_mode').value = mode(MARGINS);
    find('fore_edge_mode').value = mode(FORE_EDGE);
  };

  const fill = (settings) => {
    fillForm(form, settings);
    unitRow.dataset.shown = settings.paperSizeUnit;
    for (const name of LENGTH_FIELDS) fields[name].defaultValue = fields[name].value;
    renderModes();
  };

  const switchLengths = (select, names) => {
    if (select.value === 'none') {
      typed[select.id] = names.map(valueInPt);
      names.forEach((name) => setLength(name, 0));
    } else {
      typed[select.id]?.forEach((pt, i) => setLength(names[i], pt));
    }
  };

  // A paper turned on its side by the settings stays so when the layout or its size changes
  const keepTurn = (paperRotation90) => {
    const settings = fromFormToConfiguration(new FormData(form));
    fields.paper_orientation.value = paperOrientation({ ...settings, paperRotation90 });
  };

  const choosePaper = () => {
    if (fields.paper_size.value !== 'CUSTOM') return;
    if (!CUSTOM_PAPER.every((name) => valueInPt(name) > 0)) {
      // from the size the list shows: A4 is 595 pt here, and 209,9 mm would read as a mistake
      PAGE_SIZES[configuration.paperSize].forEach((pt, i) => {
        const shown = Number(fromPt(pt, unit())).toFixed(PAPER_DECIMALS[unit()]);
        setLength(CUSTOM_PAPER[i], toPt(shown, unit()));
      });
    }
    keepTurn(false);
  };

  const clampNumber = (input) => {
    const value = Math.round(parseNumber(input.value));
    const min = Number(input.min);
    input.value = Number.isNaN(value) ? min : Math.min(Number(input.max), Math.max(min, value));
  };

  const changeLength = (input) => {
    const value = parseNumber(input.value);
    const paper = CUSTOM_PAPER.includes(input.name);
    if (Number.isNaN(value) || (paper && value <= 0)) input.value = input.defaultValue;
    else setLength(input.name, toPt(value, unit()));
    if (paper) keepTurn(false);
  };

  const changeUnit = () => {
    const from = unitRow.dataset.shown;
    unitRow.dataset.shown = unit();
    for (const name of LENGTH_FIELDS) {
      setLength(name, toPt(parseNumber(fields[name].value) || 0, from));
    }
    renderTexts();
  };

  const prepare = {
    binding: () => keepTurn(configuration.paperRotation90),
    single_layout: () => keepTurn(configuration.paperRotation90),
    paper_size: choosePaper,
    paper_size_unit: changeUnit,
    margins_mode: (select) => switchLengths(select, MARGINS),
    fore_edge_mode: (select) => switchLengths(select, FORE_EDGE),
  };

  // on the document, because the download window has fields of this form too
  document.addEventListener('change', ({ target }) => {
    if (target.form !== form || target.closest('#presets')) return;
    if (LENGTH_FIELDS.includes(target.name)) changeLength(target);
    else if (target.type === 'number') clampNumber(target);
    else prepare[target.name || target.id]?.(target);
    changed();
  });

  form.addEventListener('click', ({ target }) => {
    const button = target.closest('[data-step]');
    if (!button) return;
    const input = button.parentElement.querySelector('input');
    input.value = Number(input.value) + Number(button.dataset.step);
    clampNumber(input);
    changed();
  });

  form.addEventListener('submit', (e) => e.preventDefault());

  // a range is judged once typed, and cleared as soon as it is right
  fields.page_range.addEventListener('input', () => {
    if (!find('page_range_note').hidden) renderRange();
  });
  // blank, the field reads "all pages"; an example shows once there is something to type
  fields.page_range.addEventListener('focus', () => {
    fields.page_range.placeholder = i18n.t('set_range_example');
  });
  fields.page_range.addEventListener('blur', () => {
    fields.page_range.placeholder = i18n.t('page_range_placeholder');
  });

  find('custom_sig_fix').addEventListener('click', () => {
    const sheets = fields.custom_sig.value.trim().replace(/,\s*$/, '');
    fields.custom_sig.value = `${sheets}, ${view.missing}`;
    changed();
    // the button is gone by now; the field would bring up a phone's keyboard
    form.querySelector('[name="binding"]:checked').focus();
  });

  find('scale_fix').addEventListener('click', ({ currentTarget }) => {
    if (currentTarget.dataset.layout) fields.pagelayout.value = currentTarget.dataset.layout;
    else fields.page_scaling.value = 'centered';
    changed();
    fields.page_scaling.focus();
  });

  find('reset_settings').addEventListener('click', () => {
    fill(defaultConfig);
    changed();
  });

  const renderPresets = setupPresets(find('presets'), {
    read: () => configuration,
    // the page range stays, since it belongs to the PDF on screen
    apply: (settings) => {
      fill({ ...settings, pageRange: configuration.pageRange });
      changed();
    },
    suggestName: () =>
      [summaries().set_binding, paperLabel(configuration)].filter(Boolean).join(', '),
  });

  // ---- texts no data-i18n covers

  const renderTexts = () => {
    for (const option of fields.paper_size.options) {
      const size = PAGE_SIZES[option.value];
      const custom = option.value === 'CUSTOM';
      const name = paperName(option.value);
      option.text = custom ? name : `${name}, ${sizeText(size, unit())}`;
    }
    for (const group of fields.paper_size.querySelectorAll('optgroup')) {
      group.label = i18n.t(group.dataset.label);
    }
  };

  fillPaperList(fields.paper_size);
  // a phone shows the ways of binding and one row for each of the rest
  if (matchMedia('(max-width: 760px)').matches) {
    for (const id of ['set_paper', 'set_page']) find(id).open = false;
  }

  return {
    /** Shows a configuration and keeps it as the current one; onChange is not called. */
    load(settings) {
      configuration = settings;
      if (JSON.stringify(loadConfiguration()) !== JSON.stringify(settings)) {
        saveConfiguration(settings);
      }
      fill(settings);
      renderTexts();
      renderSettings();
      renderBook();
    },
    /** @returns {import('../models/configuration.js').Configuration} the settings in use */
    read: () => configuration,
    /** @param {import('./bookView.js').BookView | null} laidOut */
    update(laidOut) {
      view = laidOut;
      renderSettings();
      renderBook();
    },
    /** Writes everything in the current language, once data-i18n has been translated. */
    refreshTexts() {
      for (const name of LENGTH_FIELDS) setLength(name, valueInPt(name));
      renderTexts();
      renderSettings();
      renderBook();
    },
  };
}
