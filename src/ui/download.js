// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { i18n } from '../i18n.js';
import { choosesFiles, downloadContents } from '../utils/download.js';
import { printedPaper, singleSheetFlip } from '../utils/singleSheetFlip.js';

/**
 * Phones and tablets show no PDF inside a page, or only its first page, so the preview opens in a
 * tab there. An iPad introduces itself as a Mac, but no Mac has a touch screen.
 */
export function opensPdfInTab({ userAgent, platform, maxTouchPoints } = navigator) {
  return (
    /Android|iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)
  );
}

const mm = (pt) => Math.round((pt * 25.4) / 72);

/** The paper to choose in the print dialog, standing the way the PDF's pages do. */
export function paperText({ kind, format, paper, paperName }) {
  const [width, height] = kind === 'single' ? printedPaper(format, paper) : paper;
  return i18n.t(height >= width ? 'dl_portrait' : 'dl_landscape', {
    paper: paperName ?? `${mm(width)} × ${mm(height)} mm`,
  });
}

/** One or both sides, and the edge to flip on. */
export function sidesText({ kind, format, paper, flip, duplex }) {
  const edge = kind === 'single' ? singleSheetFlip(format, paper) : flip;
  if (!edge) return i18n.t('type_single');
  return i18n.t(duplex ? `dl_flip_${edge}` : 'dl_two_passes');
}

function leftOutText({ missing, leftOut }) {
  if (!missing) return '';
  if (!leftOut) return i18n.t('dl_left_out_blank');
  const [first, last] = leftOut;
  return i18n.t(first === last ? 'dl_left_out_one' : 'dl_left_out_many', { first, last });
}

/**
 * The download popover (a bottom sheet on the phone) and the PDF preview it opens.
 * @param {object} options
 * @param {HTMLDialogElement} options.dialog
 * @param {HTMLDialogElement} options.previewDialog
 * @param {() => import('../book.js').Book} options.getBook
 * @param {() => import('./bookView.js').BookView & { paperName?: string }} options.getView
 * @param {(fileName: string) => void} [options.onDownloaded]
 */
export function createDownload({ dialog, previewDialog, getBook, getView, onDownloaded }) {
  const el = (id) => dialog.querySelector(`#dl_${id}`);
  const radios = [...dialog.querySelectorAll('input[name="print_file"]')];
  const save = el('save');
  const preview = el('preview');
  let anchor = null;
  let busy = null; // the button at work
  let error = null; // locale key
  let done = null; // name of the file saved

  const render = () => {
    const view = getView();
    if (!view) return;
    const book = getBook();
    const choice = choosesFiles(view.format);
    if (choice) radios.forEach((radio) => (radio.checked = radio.value === book.print_file));

    const { pdfs, file, zip } = downloadContents({
      inputpdf: book.inputpdf,
      sigFormat: view.format,
      printFile: book.print_file,
      printerType: view.duplex ? 'duplex' : 'single',
      signatures: view.signatures.length,
    });
    const contents = el('contents');
    contents.textContent = zip
      ? i18n.t(pdfs === 1 ? 'dl_zip_one' : 'dl_zip_many', { n: pdfs, file })
      : file;
    el('choice').hidden = !choice;
    const chosen = radios.find((radio) => radio.checked);
    (choice ? chosen.closest('label') : el('no_choice')).append(contents);

    const leftOut = leftOutText(view);
    el('left_out').hidden = !leftOut;
    el('left_out').querySelector('span').textContent = leftOut;
    el('paper').textContent = paperText(view);
    el('sides').textContent = sidesText(view);

    let saveLabel = zip ? 'dl_save_zip' : 'dl_save_pdf';
    if (view.missing) saveLabel = 'btn_generate_anyway';
    for (const [button, label] of [
      [preview, 'dl_preview'],
      [save, saveLabel],
    ]) {
      button.querySelector('span').textContent = i18n.t(busy === button ? 'dl_busy' : label);
      // not `disabled`, which would drop the keyboard focus
      button.setAttribute('aria-disabled', Boolean(busy));
      button.setAttribute('aria-busy', busy === button);
    }
    el('error').textContent = error ? i18n.t(error) : '';
    el('done').textContent = done ? i18n.t('download_done', { name: done }) : '';
  };

  const run = async (button, errorKey, work) => {
    if (busy) return;
    button.style.minWidth = `${button.offsetWidth}px`;
    busy = button;
    error = done = null;
    render();
    // lets the label paint before the imposition takes the thread
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      await work();
    } catch (e) {
      console.error(e);
      error = errorKey;
    }
    busy = null;
    render();
    button.style.minWidth = '';
  };

  const place = () => {
    if (!dialog.open) return;
    const { bottom, right } = anchor.getBoundingClientRect();
    dialog.style.setProperty('--dl-top', `${bottom + 16}px`);
    dialog.style.setProperty('--dl-right', `${document.documentElement.clientWidth - right}px`);
  };

  const showPreview = setupPreview(previewDialog);

  preview.addEventListener('click', () =>
    run(preview, 'preview_error', async () => {
      const pdf = await getBook().createoutputfiles(true);
      if (!dialog.open) return;
      preview.focus(); // as in open(), for Safari
      showPreview(pdf);
    })
  );
  save.addEventListener('click', async () => {
    if (busy) return;
    await run(save, 'generate_error', async () => {
      done = await getBook().createoutputfiles(false);
    });
    if (done) onDownloaded?.(done);
  });
  el('choice').addEventListener('change', (event) => {
    getBook().print_file = event.target.value;
    error = done = null;
    render();
  });

  el('close').addEventListener('click', () => dialog.close());
  // Closes on a click outside, but not on a drag that began inside, such as selecting text
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (event) => (pressedOutside = event.target === dialog));
  dialog.addEventListener('click', (event) => {
    if (pressedOutside && event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => {
    // one that ends after closing stays, to be seen on the next opening
    if (!busy) error = done = null;
  });
  window.addEventListener('resize', place);

  return {
    /** @param {HTMLElement} button - the one it hangs from, which gets the focus back */
    open(button) {
      if (dialog.open) return;
      anchor = button;
      render();
      anchor.focus(); // Safari doesn't focus a clicked button, and closing returns to what had it
      dialog.showModal();
      place();
      (choosesFiles(getView().format) ? radios.find((radio) => radio.checked) : save).focus();
    },
    update() {
      if (dialog.open) render();
    },
  };
}

/** @returns {(pdf: { bytes: Uint8Array, caption: string, title: string }) => void} shows it */
function setupPreview(dialog) {
  const frame = dialog.querySelector('iframe');
  const link = dialog.querySelector('#preview_link');
  const inTab = opensPdfInTab();
  frame.hidden = inTab;
  link.hidden = !inTab;
  // replace() adds no history entry: setting src would make the browser's Back button step through
  // past previews
  const load = (url) => frame.contentWindow.location.replace(url);
  let url = null;

  dialog.querySelector('#preview_close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!inTab) load('about:blank');
  });

  return ({ bytes, caption, title }) => {
    if (url) URL.revokeObjectURL(url);
    // A blob URL rather than a data URI: Chrome won't load a data URI over ~2 MB in a frame
    url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    dialog.querySelector('#preview_title').textContent = title;
    dialog.querySelector('#preview_caption').textContent = caption;
    dialog.showModal();
    // Browsers block a tab opened after the wait for the PDF, so there the person taps a link
    if (inTab) link.href = url;
    else load(url);
  };
}
