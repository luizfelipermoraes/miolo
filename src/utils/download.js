// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { i18n } from '../i18n.js';

// Special layouts name their file after the label the interface shows
export const SPECIAL_LAYOUT_LABELS = {
  '8_zine': 'sig_8_zine',
  '1_3rd': 'sig_1_3rd',
  A7_2_16s: 'sig_a7',
  a_3_6s: 'sig_a3',
  a9_3_3_4: 'sig_a9',
  a_4_8s: 'sig_a4',
  a10_6_10s: 'sig_a10',
};

/** Whether the person chooses between the whole book and a PDF per signature. */
export const choosesFiles = (sigFormat) => sigFormat === 'standardsig' || sigFormat === 'customsig';

/**
 * Whether one PDF holds every side, instead of one for the fronts and one for the backs.
 * The zine has no backs, however the printer is set.
 * @param {{ sigFormat: string, printerType: string }} settings
 */
export const printsInOnePass = ({ sigFormat, printerType }) =>
  printerType === 'duplex' || sigFormat === '8_zine';

/**
 * Whether the download is a single PDF, saved as is, rather than a .zip.
 * Booklets, perfect bound and the special layouts always make one file per printing side.
 * @param {{ sigFormat: string, printFile: string, printerType: string }} settings
 * @returns {boolean}
 */
export function makesSinglePdf({ sigFormat, printFile, printerType }) {
  return (
    printsInOnePass({ sigFormat, printerType }) &&
    (!choosesFiles(sigFormat) || printFile === 'aggregated')
  );
}

/**
 * The PDF's own name, without the extension and the characters file systems reject.
 * @param {string} inputpdf
 */
export function outputName(inputpdf) {
  return (
    inputpdf
      .replace(/\.pdf$/i, '')
      .replace(/[\\/:*?"<>|]+/g, '-')
      .trim() || 'Miolo'
  );
}

/**
 * What the download will hold, before generating it. download.test.js checks it against the real files.
 * @param {object} settings
 * @param {string} settings.inputpdf - the PDF's file name
 * @param {string} settings.sigFormat
 * @param {string} settings.printFile
 * @param {string} settings.printerType
 * @param {number} settings.signatures - how many the book has
 * @returns {{ pdfs: number, file: string, zip: boolean }} file: the saved file's name
 */
export function downloadContents({ inputpdf, sigFormat, printFile, printerType, signatures }) {
  const name = outputName(inputpdf);
  const perSide = { both: signatures + 1, aggregated: 1, signatures }[
    choosesFiles(sigFormat) ? printFile : 'aggregated'
  ];
  const pdfs = printsInOnePass({ sigFormat, printerType }) ? perSide : perSide * 2;
  if (!makesSinglePdf({ sigFormat, printFile, printerType })) {
    return { pdfs, file: `${i18n.t('out_zip', { name })}.zip`, zip: true };
  }
  const layout = SPECIAL_LAYOUT_LABELS[sigFormat];
  const file = layout ? `${name} - ${i18n.t(layout)}` : i18n.t('out_imposed', { name });
  return { pdfs, file: `${file}.pdf`, zip: false };
}
