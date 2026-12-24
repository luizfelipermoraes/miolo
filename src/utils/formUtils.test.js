// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_SIZES } from '../constants';
import { defaultConfig, schema } from '../models/configuration';
import {
  configuredFlipEdge,
  fillForm,
  fromFormToConfiguration,
  loadConfiguration,
  paperOrientation,
  saveConfiguration,
} from './formUtils';

// The test environment has no localStorage
const storage = new Map();
vi.stubGlobal('localStorage', {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
});

// The form as the page includes it
const include = (html) =>
  html.replace(/<load src="([^"]+)" \/>/g, (_, path) => include(readFileSync(path, 'utf8')));
const sections = ['presets', 'sig_format', 'printer', 'page_layout', 'file', 'crop_box'];

let form;
beforeEach(() => {
  storage.clear();
  window.history.replaceState({}, '', '/');
  form = document.createElement('form');
  form.innerHTML = include(sections.map((s) => `<load src="src/html/${s}.html" />`).join(''));
  form.id = 'bookbinder';
  document.body.innerHTML = include('<load src="src/html/download.html" />'); // some fields are there
  document.body.prepend(form);
  // inspector.js lists the papers
  form.elements.paper_size.append(
    ...['CUSTOM', ...Object.keys(PAGE_SIZES)].map((key) => new Option(key, key))
  );
});

const roundTrip = (configuration) => {
  fillForm(form, configuration);
  return fromFormToConfiguration(new FormData(form));
};

const everything = schema.parse({
  printFile: 'aggregated',
  pageRange: '3-40',
  sourceRotation: 'in_binding',
  paperSize: 'CUSTOM',
  paperSizeUnit: 'pt',
  printerType: 'single',
  pageLayout: 'octavo',
  cropMarks: true,
  cutMarks: true,
  pdfEdgeMarks: true,
  sigOrderMarks: true,
  pageScaling: 'stretch',
  pagePositioning: 'binding_aligned',
  mainForeEdgePaddingPt: 1.5,
  bindingEdgePaddingPt: 2.25,
  topEdgePaddingPt: 3,
  bottomEdgePaddingPt: -4,
  sigFormat: 'customsig',
  sigLength: 7,
  customSigLength: [5, 4],
  foreEdgePaddingPt: 6,
  wackySpacing: 'wacky_gap',
  flyleafs: 0,
  sewingMarksEnabled: true,
  sewingMarkLocation: 'in_n_out',
  sewingMarksMarginPt: 1200.5,
  sewingMarksAmount: 5,
  sewingMarksTapeWidthPt: 0,
  paperSizeCustomWidth: 640,
  paperSizeCustomHeight: 907.09,
});

const turns = [false, true].flatMap((paperRotation90) =>
  [false, true].map((rotatePage) => ({ paperRotation90, rotatePage }))
);

describe('the form', () => {
  it('changes every setting in the test configuration', () => {
    const turn = ['paperRotation90', 'rotatePage'];
    for (const key of Object.keys(defaultConfig).filter((name) => !turn.includes(name))) {
      expect(everything[key], key).not.toEqual(defaultConfig[key]);
    }
  });

  it.each(turns)('gives back the configuration it shows: %o', (turn) => {
    expect(roundTrip({ ...defaultConfig, ...turn })).toEqual({ ...defaultConfig, ...turn });
    expect(roundTrip({ ...everything, ...turn })).toEqual({ ...everything, ...turn });
  });

  it.each(['1_3rd', 'A7_2_16s', 'a_3_6s', 'a9_3_3_4', 'a_4_8s', 'a10_6_10s'])(
    'gives back the single-sheet layout %s',
    (sigFormat) => {
      for (const turn of turns) {
        const configuration = { ...defaultConfig, sigFormat, ...turn };
        expect(roundTrip(configuration)).toEqual(configuration);
      }
    }
  );

  it('keeps the flip edge when the sheet turns or its size changes', () => {
    fillForm(form, defaultConfig);
    const { elements } = form;
    for (const edge of ['short', 'long']) {
      for (const orientation of ['portrait', 'landscape']) {
        for (const paper of ['A4', 'LEDGER']) {
          elements.flip_edge.value = edge;
          elements.paper_orientation.value = orientation;
          elements.paper_size.value = paper;
          const configuration = fromFormToConfiguration(new FormData(form));
          expect(configuredFlipEdge(configuration)).toBe(edge);
          expect(paperOrientation(configuration)).toBe(orientation);
        }
      }
    }
  });

  it('says how the sheet stands once a single-sheet layout turned it', () => {
    expect(paperOrientation(defaultConfig)).toBe('portrait');
    expect(paperOrientation({ ...defaultConfig, sigFormat: 'a_3_6s' })).toBe('landscape');
  });

  it('reads lengths with a decimal comma and a unit', () => {
    fillForm(form, defaultConfig);
    form.elements.top_edge_padding_pt.value = '12,7 mm';
    expect(fromFormToConfiguration(new FormData(form)).topEdgePaddingPt).toBe(36);
  });
});

describe('saved settings', () => {
  it('come back from the address and from this browser', () => {
    saveConfiguration(everything);
    expect(loadConfiguration()).toEqual(everything);
    window.history.replaceState({}, '', '/');
    expect(loadConfiguration()).toEqual(everything);
  });

  it('leave the address when they go back to blank', () => {
    saveConfiguration(everything);
    saveConfiguration(defaultConfig);
    expect(window.location.search).toBe('');
  });

  it('put the custom paper where the imposition looks it up', () => {
    saveConfiguration(everything);
    expect(PAGE_SIZES.CUSTOM).toEqual([640, 907.09]);
  });

  it('fall back when a link names a paper without a size or signatures without sheets', () => {
    window.history.replaceState({}, '', '/?paperSize=CUSTOM&sigFormat=customsig');
    expect(loadConfiguration()).toMatchObject({ paperSize: 'A4', sigFormat: 'standardsig' });
  });
});
