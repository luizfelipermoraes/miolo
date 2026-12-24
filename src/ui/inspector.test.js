// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOKLET_LAYOUTS, PAGE_LAYOUTS } from '../constants.js';
import { i18n } from '../i18n.js';
import { defaultConfig, schema } from '../models/configuration.js';
import { FOLDS, paperLabel, setupInspector } from './inspector.js';

vi.spyOn(console, 'log').mockImplementation(() => {});
vi.stubGlobal('matchMedia', () => ({ matches: false }));
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
});

describe('FOLDS', () => {
  // each pile of leaves is listed from the top; folding over a half turns it upside down
  const turn = (pile) => pile.map(([up, down]) => [down, up]).reverse();
  const join = (moved, still, over) =>
    over ? [...turn(moved), ...still] : [...still, ...turn(moved)];
  const fold = (grid, step) => {
    const [side, way] = step.split('_');
    if (side === 'top') {
      const half = grid.length / 2;
      return grid
        .slice(half)
        .map((row, i) => row.map((pile, j) => join(grid[half - 1 - i][j], pile, way === 'over')));
    }
    return grid.map((row) => {
      const half = row.length / 2;
      const [still, moved] =
        side === 'left'
          ? [row.slice(half), row.slice(0, half)]
          : [row.slice(0, half), row.slice(half)];
      return still.map((pile, j) => join(moved[half - 1 - j], pile, way === 'over'));
    });
  };

  it.each(Object.keys(FOLDS))('puts the pages of a %s sheet in order', (name) => {
    const { rows, cols, per_sheet: perSheet } = PAGE_LAYOUTS[name];
    const { front } = BOOKLET_LAYOUTS[perSheet];
    const grid = Array.from({ length: rows }, (_, i) =>
      Array.from({ length: cols }, (_, j) => {
        const page = front[(rows - 1 - i) * cols + j]; // the layout's first row is the bottom one
        return [[page, page % 2 ? page + 1 : page - 1]];
      })
    );
    const folded = FOLDS[name].reduce(fold, grid);
    expect(folded.flat(3)).toEqual(Array.from({ length: perSheet }, (_, i) => i + 1));
  });
});

describe('the inspector', () => {
  const include = (html) =>
    html.replace(/<load src="([^"]+)" \/>/g, (_, path) => include(readFileSync(path, 'utf8')));
  const view = {
    kind: 'signatures',
    format: 'standardsig',
    signatures: [{ sheets: 4 }, { sheets: 4 }, { sheets: 3 }],
    sheets: 11,
    missing: 0,
    leftOut: null,
    sourcePages: 38,
    pages: 38,
    perSheet: 4,
    scale: [1, 1],
  };
  let form;
  let onChange;
  let inspector;
  const change = (name, value) => {
    const field = form.elements[name] ?? form.querySelector(`#${name}`);
    const target =
      field instanceof RadioNodeList ? [...field].find((r) => r.value === value) : field;
    if (target.type === 'radio') target.checked = true;
    else target.value = value;
    target.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const visible = (selector) => !form.querySelector(selector).closest('[hidden]');

  beforeEach(async () => {
    storage.clear();
    window.history.replaceState({}, '', '/');
    i18n.locale = 'pt';
    await i18n.init();
    form = document.createElement('form');
    form.innerHTML = include(
      ['presets', 'sig_format', 'printer', 'page_layout', 'file', 'crop_box']
        .map((section) => `<load src="src/html/${section}.html" />`)
        .join('')
    );
    form.id = 'bookbinder';
    document.body.innerHTML = readFileSync('src/html/download.html', 'utf8');
    document.body.prepend(form);
    onChange = vi.fn();
    inspector = setupInspector(form, { onChange });
    inspector.load(defaultConfig);
    inspector.update(view);
  });

  it('loads without reporting a change, and reports each change once, already saved', () => {
    expect(onChange).not.toHaveBeenCalled();
    form.querySelector('#sig_length + [data-step]').click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].sigLength).toBe(5);
    expect(JSON.parse(storage.get('bookbinderSettings')).sigLength).toBe(5);
    expect(window.location.search).toBe('?sigLength=5');
  });

  it('saves what the download window chooses', () => {
    expect(new FormData(form).getAll('print_file')).toEqual(['both']);
    document.querySelector('[name="print_file"][value="aggregated"]').click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(inspector.read().printFile).toBe('aggregated');
  });

  it('starts custom signatures from the arrangement on screen and adds the missing one', () => {
    change('binding', 'customsig');
    expect(inspector.read().customSigLength).toEqual([4, 4, 3]);
    change('custom_sig', '4, 4');
    inspector.update({ ...view, format: 'customsig', sheets: 8, missing: 3, leftOut: [31, 38] });
    expect(visible('#custom_sig_fix')).toBe(true);
    form.querySelector('#custom_sig_fix').click();
    expect(inspector.read().customSigLength).toEqual([4, 4, 3]);
  });

  it('keeps the last signatures that could be read', () => {
    change('binding', 'customsig');
    change('custom_sig', '4, x');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(inspector.read().customSigLength).toEqual([4, 4, 3]);
    expect(form.elements.custom_sig.getAttribute('aria-invalid')).toBe('true');
  });

  it('clears the extra margins and brings them back', () => {
    change('margins_mode', 'custom');
    expect(onChange).not.toHaveBeenCalled();
    change('top_edge_padding_pt', '12,7');
    expect(form.elements.top_edge_padding_pt.value).toBe('12,7 mm');
    change('margins_mode', 'none');
    expect(inspector.read().topEdgePaddingPt).toBe(0);
    change('margins_mode', 'custom');
    expect(inspector.read().topEdgePaddingPt).toBe(36);
  });

  it('starts a custom paper from the one in use and refuses a side of zero', () => {
    change('paper_size', 'CUSTOM');
    expect(inspector.read()).toMatchObject({
      paperSizeCustomWidth: 595.28,
      paperRotation90: false,
    });
    change('paper_size_custom_width', '0');
    expect(form.elements.paper_size_custom_width.value).toBe('210');
    change('paper_size_unit', 'cm');
    expect(form.elements.paper_size_custom_width.value).toBe('21');
    expect(paperLabel(inspector.read())).toBe('21 × 29,7 cm');
  });

  it('shows the unit only next to lengths', () => {
    expect(visible('#unit_row')).toBe(false);
    form.elements.add_sewing_marks_checkbox.click();
    expect(form.querySelector('#set_marks').contains(form.querySelector('#unit_row'))).toBe(true);
    expect(visible('#unit_row')).toBe(true);
  });

  it('shows what applies to a single sheet, turned as its layout prints it', () => {
    change('binding', 'single');
    expect(inspector.read().sigFormat).toBe('8_zine');
    expect(visible('[name="printer_type"]')).toBe(false);
    change('single_layout', 'a_3_6s');
    expect(form.elements.paper_orientation.value).toBe('landscape');
    expect(inspector.read().paperRotation90).toBe(false);
    for (const id of ['#set_page', '#set_marks', '[name="flip_edge"]', '#flyleafs']) {
      expect(visible(id), id).toBe(false);
    }
  });

  it('offers the layout that brings reduced pages back to size', () => {
    change('pagelayout', 'octavo');
    inspector.update({ ...view, perSheet: 16, scale: [0.5, 0.5] });
    form.querySelector('#scale_fix').click();
    expect(inspector.read().pageLayout).toBe('folio');
  });

  it('restores the defaults in one click', () => {
    inspector.load(schema.parse({ sigFormat: 'booklet', paperSize: 'A3', flyleafs: 0 }));
    form.querySelector('#reset_settings').click();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(inspector.read()).toEqual(defaultConfig);
  });

  it('saves a preset, applies it with the page range kept, and deletes it on the second click', () => {
    const action = form.querySelector('#preset_action');
    const list = form.querySelector('#preset_select');
    action.click();
    form.querySelector('#preset_name').value = '<b>Meu</b>';
    form.querySelector('#preset_confirm').click();
    expect(form.querySelector('#preset_current').textContent).toBe('<b>Meu</b>');
    change('page_range', '1-8');
    change('sig_length', '6');
    list.value = '<b>Meu</b>';
    list.dispatchEvent(new Event('change', { bubbles: true }));
    expect(inspector.read()).toMatchObject({ sigLength: 4, pageRange: '1-8' });
    action.click();
    expect(list.options).toHaveLength(1);
    action.click();
    expect(list.value).toBe('');
  });
});
