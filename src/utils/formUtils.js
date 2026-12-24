// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

/* eslint camelcase: off -- the form fields keep their names */
import { PAGE_SIZES } from '../constants';
import { i18n } from '../i18n.js';
import { schema } from '../models/configuration';
import { clearLocalSettings, getLocalSettings, setLocalSettings } from './localStorageUtils';
import { flipEdge, rotatePageFor } from './sheetGeometry.js';
import * as singleSheet from './singleSheetFlip.js';
import { fromPt, LENGTH_FIELDS, toPt } from './units';
import { clearUrlParams, setUrlParams, toUrlParams, updateWindowLocation } from './uri';

const FOLDED = ['booklet', 'standardsig', 'customsig', 'perfect'];
// The form fields for custom paper have their unit in a field of their own
const WITHOUT_UNIT = ['paper_size_custom_width', 'paper_size_custom_height'];

/** A typed number, with a decimal comma or point and maybe a unit after it; NaN when there is none. */
export const parseNumber = (value) => Number.parseFloat(String(value ?? '').replace(',', '.'));

/** A length kept in pt, as its field shows it: "12,7 mm". */
export function lengthText(name, pt, unit) {
  const number = Number(fromPt(pt, unit)).toLocaleString(i18n.locale, {
    maximumFractionDigits: 3,
    useGrouping: false,
  });
  return WITHOUT_UNIT.includes(name) ? number : `${number} ${unit}`;
}

const paperInPt = ({ paperSize, paperSizeCustomWidth, paperSizeCustomHeight }) =>
  paperSize === 'CUSTOM' ? [paperSizeCustomWidth, paperSizeCustomHeight] : PAGE_SIZES[paperSize];

// As Book keeps it (papersize), before a single-sheet layout turns it
const chosenPaper = (configuration) => {
  const [width, height] = paperInPt(configuration);
  return configuration.paperRotation90 ? [height, width] : [width, height];
};

/**
 * The sheet as it is printed.
 * @param {import("../models/configuration").Configuration} configuration
 * @returns {number[]} [width, height] in pt
 */
export const printedPaper = (configuration) =>
  singleSheet.printedPaper(configuration.sigFormat, chosenPaper(configuration));

/** @returns {'portrait' | 'landscape'} how the printed sheet stands */
export function paperOrientation(configuration) {
  const [width, height] = printedPaper(configuration);
  return width > height ? 'landscape' : 'portrait';
}

/** @returns {'short' | 'long' | null} the edge to flip the sheets on; null for the zine */
export const configuredFlipEdge = (configuration) =>
  FOLDED.includes(configuration.sigFormat)
    ? flipEdge(chosenPaper(configuration), configuration.rotatePage)
    : singleSheet.singleSheetFlip(
        configuration.sigFormat,
        chosenPaper(configuration),
        configuration.printerType === 'duplex'
      );

/**
 * Parses a Form into a common Configiration.
 * @param { FormData } form The form to parse into a configuration
 * @returns { import("../models/configuration").Configuration } The configuration
 */
export const fromFormToConfiguration = (form) => {
  // lengths are typed in the chosen unit and kept in pt
  const unit = form.get('paper_size_unit') ?? 'mm';
  const length = (name) => toPt(parseNumber(form.get(name)) || 0, unit);
  const binding = form.get('binding');
  const sigFormat = binding === 'single' ? form.get('single_layout') : binding;
  const configuration = schema.parse({
    pageRange: form.get('page_range'),
    sourceRotation: form.get('source_rotation'),
    paperSize: form.get('paper_size'),
    paperSizeUnit: form.get('paper_size_unit'),
    // the zine has no back: printing "one side" would add an empty file for it
    printerType: sigFormat === '8_zine' ? 'duplex' : form.get('printer_type'),
    pageLayout: form.get('pagelayout'),
    cropMarks: form.has('cropmarks'),
    sigOrderMarks: form.has('sig_order_marks'),
    pdfEdgeMarks: form.has('pdf_edge_marks'),
    cutMarks: form.has('cutmarks'),
    pageScaling: form.get('page_scaling'),
    pagePositioning: form.get('page_positioning'),
    mainForeEdgePaddingPt: length('main_fore_edge_padding_pt'),
    bindingEdgePaddingPt: length('binding_edge_padding_pt'),
    topEdgePaddingPt: length('top_edge_padding_pt'),
    bottomEdgePaddingPt: length('bottom_edge_padding_pt'),
    sigFormat,
    sigLength: form.get('sig_length'),
    customSigLength:
      form
        .get('custom_sig')
        .split(',')
        .map((sheets) => sheets.trim())
        .filter(Boolean)
        .join(',') || undefined,
    foreEdgePaddingPt: length('fore_edge_padding_pt'),
    wackySpacing: form.get('wacky_spacing'),
    printFile: form.get('print_file'),
    flyleafs: form.get('flyleafs'),
    paperSizeCustomWidth: length('paper_size_custom_width'),
    paperSizeCustomHeight: length('paper_size_custom_height'),

    sewingMarksEnabled: form.has('add_sewing_marks_checkbox'),
    sewingMarkLocation: form.get('sewing_mark_locations'),
    sewingMarksMarginPt: length('sewing_marks_margin_pt'),
    sewingMarksAmount: form.get('sewing_marks_amount'),
    sewingMarksTapeWidthPt: length('sewing_marks_tape_width_pt'),
  });
  // the form asks how the sheet stands and flips; the settings keep the turns that get it there
  configuration.paperRotation90 = paperOrientation(configuration) !== form.get('paper_orientation');
  configuration.rotatePage = rotatePageFor(chosenPaper(configuration), form.get('flip_edge'));
  return configuration;
};

/**
 * Shows a configuration in the form, without firing any event.
 * @param {HTMLFormElement} form
 * @param {import("../models/configuration").Configuration} configuration
 */
export function fillForm(form, configuration) {
  const folded = FOLDED.includes(configuration.sigFormat);
  const unit = configuration.paperSizeUnit;
  const values = {
    binding: folded ? configuration.sigFormat : 'single',
    sig_length: configuration.sigLength,
    custom_sig: configuration.customSigLength?.join(', ') ?? '',
    wacky_spacing: configuration.wackySpacing,
    pagelayout: configuration.pageLayout,
    paper_size: configuration.paperSize,
    paper_size_unit: unit,
    paper_orientation: paperOrientation(configuration),
    printer_type: configuration.printerType,
    flip_edge: flipEdge(chosenPaper(configuration), configuration.rotatePage),
    page_scaling: configuration.pageScaling,
    page_positioning: configuration.pagePositioning,
    page_range: configuration.pageRange,
    flyleafs: configuration.flyleafs,
    source_rotation: configuration.sourceRotation,
    print_file: configuration.printFile,
    sewing_mark_locations: configuration.sewingMarkLocation,
    sewing_marks_amount: configuration.sewingMarksAmount,
  };
  // otherwise the layout last chosen stays, for whoever goes back to it
  if (!folded) values.single_layout = configuration.sigFormat;
  const lengths = {
    paper_size_custom_width: configuration.paperSizeCustomWidth,
    paper_size_custom_height: configuration.paperSizeCustomHeight,
    top_edge_padding_pt: configuration.topEdgePaddingPt,
    binding_edge_padding_pt: configuration.bindingEdgePaddingPt,
    main_fore_edge_padding_pt: configuration.mainForeEdgePaddingPt,
    bottom_edge_padding_pt: configuration.bottomEdgePaddingPt,
    fore_edge_padding_pt: configuration.foreEdgePaddingPt,
    sewing_marks_margin_pt: configuration.sewingMarksMarginPt,
    sewing_marks_tape_width_pt: configuration.sewingMarksTapeWidthPt,
  };
  for (const name of LENGTH_FIELDS) values[name] = lengthText(name, lengths[name], unit);
  for (const [name, value] of Object.entries(values)) form.elements[name].value = value;

  const checks = {
    sig_order_marks: configuration.sigOrderMarks,
    cropmarks: configuration.cropMarks,
    cutmarks: configuration.cutMarks,
    pdf_edge_marks: configuration.pdfEdgeMarks,
    add_sewing_marks_checkbox: configuration.sewingMarksEnabled,
  };
  for (const [name, checked] of Object.entries(checks)) form.elements[name].checked = checked;
}

// The imposition looks the custom paper up in PAGE_SIZES, so it has to be there before a layout
const registerCustomPaper = (configuration) => {
  if (configuration.paperSize === 'CUSTOM') PAGE_SIZES.CUSTOM = paperInPt(configuration);
};

// Starts from an address without settings, so one that went back to blank leaves it too
const setConfigurationToUrl = (configuration) => {
  updateWindowLocation(setUrlParams(clearUrlParams(window.location.href), configuration));
};

/**
 * Keeps a configuration in this browser and in the address.
 * @param { import("../models/configuration").Configuration } configuration
 */
export function saveConfiguration(configuration) {
  registerCustomPaper(configuration);
  setLocalSettings(configuration);
  setConfigurationToUrl(configuration);
}

/**
 * Loads settings from the URL or local storage.
 * @returns { import("../models/configuration").Configuration } The configuration
 */
export const loadConfiguration = () => {
  const urlParams = toUrlParams(window.location.href);
  const hasUrlParams = Object.keys(urlParams).length > 0;

  const localSettings = hasUrlParams ? urlParams : getLocalSettings();

  const configuration = schema.parse(localSettings);
  // an edited link can name a paper without a size, or signatures without sheets: neither lays out
  if (configuration.paperSize === 'CUSTOM' && !paperInPt(configuration).every((side) => side > 0)) {
    configuration.paperSize = 'A4';
  }
  const sheets = configuration.customSigLength ?? [];
  if (!sheets.length || !sheets.every((n) => Number.isInteger(n) && n > 0)) {
    delete configuration.customSigLength; // the form gives no such key either
    if (configuration.sigFormat === 'customsig') configuration.sigFormat = 'standardsig';
  }
  registerCustomPaper(configuration);
  setConfigurationToUrl(configuration);
  return configuration;
};

/** Forgets the saved settings. Only clickHandlers.js uses it. */
export const resetForm = () => {
  clearLocalSettings();
  updateWindowLocation(clearUrlParams(window.location.href));
  return loadConfiguration();
};
