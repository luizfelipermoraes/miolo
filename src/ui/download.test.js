// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { i18n } from '../i18n.js';
import { createDownload, opensPdfInTab, paperText, sidesText } from './download.js';

const html = `<form id="bookbinder"></form><button id="anchor"></button>
  ${await readFile('src/html/download.html', 'utf8')}${await readFile('src/html/preview.html', 'utf8')}`;

const A4 = [595.28, 841.89];
const VIEW = {
  kind: 'signatures',
  format: 'standardsig',
  signatures: Array(17).fill({}),
  missing: 0,
  leftOut: null,
  paper: A4,
  paperName: 'A4',
  flip: 'short',
  duplex: true,
};

// jsdom has neither
HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};
URL.createObjectURL = vi.fn(() => 'blob:1');
URL.revokeObjectURL = vi.fn();
vi.spyOn(console, 'error').mockImplementation(() => {});

const byId = (id) => document.getElementById(id);

function setup(view = {}, createoutputfiles = async () => 'Livro (imposição).zip') {
  document.body.innerHTML = html;
  const book = { inputpdf: 'Livro.pdf', print_file: 'both', createoutputfiles };
  const onDownloaded = vi.fn();
  const download = createDownload({
    dialog: byId('download'),
    previewDialog: byId('preview'),
    getBook: () => book,
    getView: () => ({ ...VIEW, ...view }),
    onDownloaded,
  });
  download.open(byId('anchor'));
  return { book, download, onDownloaded };
}

describe('download popover', () => {
  beforeAll(() => i18n.init());
  beforeEach(() => vi.clearAllMocks());

  it('says what comes under the chosen option and keeps the choice in the form', () => {
    const { book } = setup();
    const checked = () => document.querySelector('input[name="print_file"]:checked');
    expect(byId('dl_contents').textContent).toBe(
      i18n.t('dl_zip_many', { n: 18, file: 'Livro (imposição).zip' })
    );
    expect(checked().closest('label').contains(byId('dl_contents'))).toBe(true);

    document.querySelector('input[value="aggregated"]').click();
    expect(byId('dl_contents').textContent).toBe('Livro - imposição.pdf');
    expect(checked().closest('label').contains(byId('dl_contents'))).toBe(true);
    expect(book.print_file).toBe('aggregated');
    expect(new FormData(byId('bookbinder')).get('print_file')).toBe('aggregated');
  });

  it('shows no choice when the format always makes one file, and leaves the setting alone', () => {
    setup({ kind: 'booklet', format: 'booklet' });
    expect(byId('dl_choice').hidden).toBe(true);
    expect(byId('dl_no_choice').textContent).toBe('Livro - imposição.pdf');
    expect(new FormData(byId('bookbinder')).get('print_file')).toBe('both');
  });

  it('warns about the pages left out', () => {
    setup({ missing: 5, leftOut: [239, 256] });
    expect(byId('dl_left_out').hidden).toBe(false);
    expect(byId('dl_save').textContent.trim()).toBe('Baixar mesmo assim');
  });

  it('downloads once however many clicks, then names the file', async () => {
    let finish;
    const make = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    const { onDownloaded } = setup({}, make);
    byId('dl_save').click();
    byId('dl_save').click();
    byId('dl_preview').click();
    await vi.waitFor(() => expect(make).toHaveBeenCalledTimes(1));
    expect(byId('dl_save').getAttribute('aria-disabled')).toBe('true');
    finish('Livro.zip');
    await vi.waitFor(() => expect(onDownloaded).toHaveBeenCalledWith('Livro.zip'));
    expect(onDownloaded).toHaveBeenCalledTimes(1);
    expect(byId('dl_done').textContent).toBe('Baixado: Livro.zip');
    expect(byId('dl_save').getAttribute('aria-disabled')).toBe('false');
  });

  it('shows an error and lets the person try again', async () => {
    const { onDownloaded } = setup({}, () => Promise.reject(new Error('no')));
    byId('dl_save').click();
    await vi.waitFor(() => expect(byId('dl_error').textContent).toBe(i18n.t('generate_error')));
    expect(onDownloaded).not.toHaveBeenCalled();
    expect(byId('dl_save').getAttribute('aria-disabled')).toBe('false');
  });

  it('opens the preview again after closing, revoking the previous file', async () => {
    const pdf = { bytes: new Uint8Array(1), title: 'Prévia: <b>', caption: 'Arquivo inteiro' };
    setup({}, async () => pdf);
    for (const revoked of [0, 1]) {
      byId('dl_preview').click();
      await vi.waitFor(() => expect(byId('preview').open).toBe(true));
      expect(byId('preview_title').textContent).toBe('Prévia: <b>');
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(revoked);
      byId('preview_close').click();
      await vi.waitFor(() =>
        expect(byId('dl_preview').getAttribute('aria-disabled')).toBe('false')
      );
    }
  });
});

describe('print dialog settings', () => {
  beforeAll(() => i18n.init());

  it('names the paper as the PDF has it', () => {
    expect(paperText(VIEW)).toBe(i18n.t('dl_portrait', { paper: 'A4' }));
    const strips = { ...VIEW, kind: 'single', format: 'a_4_8s' };
    expect(paperText(strips)).toBe(i18n.t('dl_landscape', { paper: 'A4' }));
    expect(paperText({ ...strips, paperName: undefined })).toBe(
      i18n.t('dl_landscape', { paper: '297 × 210 mm' })
    );
  });

  it('gives the flip edge of each kind', () => {
    expect(sidesText(VIEW)).toBe(i18n.t('dl_flip_short'));
    expect(sidesText({ ...VIEW, duplex: false })).toBe(i18n.t('dl_two_passes'));
    expect(sidesText({ ...VIEW, kind: 'single', format: '1_3rd' })).toBe(i18n.t('dl_flip_long'));
    expect(sidesText({ ...VIEW, kind: 'single', format: '8_zine' })).toBe(i18n.t('type_single'));
  });
});

describe('opensPdfInTab', () => {
  it('knows phones and tablets, and an iPad that says it is a Mac', () => {
    const mac = { userAgent: 'Macintosh; Intel Mac OS X', platform: 'MacIntel' };
    expect(opensPdfInTab({ ...mac, maxTouchPoints: 0 })).toBe(false);
    expect(opensPdfInTab({ ...mac, maxTouchPoints: 5 })).toBe(true);
    expect(opensPdfInTab({ userAgent: 'Linux; Android 15', platform: 'Linux' })).toBe(true);
  });
});
