// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import './utils/moved.js'; // first: it brings the saved language
import { Book } from './book.js';
import { i18n } from './i18n.js';
import { bookView } from './ui/bookView.js';
import { createDownload } from './ui/download.js';
import { createGuide } from './ui/guide.js';
import { createHistory } from './ui/history.js';
import { renderIcons } from './ui/icons.js';
import { paperLabel, setupInspector } from './ui/inspector.js';
import { emptyPileSvg, renderPile, renderStrip } from './ui/pile.js';
import { createSheets } from './ui/sheets.js';
import { loadConfiguration } from './utils/formUtils.js';

const $ = (id) => document.getElementById(id);
const { body } = document;
const phone = matchMedia('(max-width: 760px)');

window.addEventListener('DOMContentLoaded', () => {
  // a touch screen has nothing to drop, and may not be a computer
  if (matchMedia('(pointer: coarse)').matches) {
    for (const key of ['drop_title', 'privacy_note']) {
      document.querySelector(`[data-i18n="${key}"]`).dataset.i18n = `${key}_touch`;
    }
  }
  i18n.init();
  renderIcons();
  $('start_pile').innerHTML = emptyPileSvg({ width: 436, height: 376 });

  let configuration = loadConfiguration();
  let view = null; // the laid out book, null until a PDF is open
  let selected = 0; // signature on screen
  const book = new Book(configuration);
  const history = createHistory(configuration);

  const inspector = setupInspector($('bookbinder'), {
    onChange(next) {
      history.push(next);
      apply(next);
    },
  });
  const sheets = createSheets($('sheets'), { onSelect: select });
  const download = createDownload({
    dialog: $('download'),
    previewDialog: $('preview'),
    getBook: () => book,
    getView: () => view,
  });
  const guide = createGuide($('guide'), { onClose: () => showGuide(false) });

  /* ---------- the book on screen ---------- */

  function apply(next) {
    configuration = next;
    book.update(configuration);
    renderHistory();
    if (view) layOut();
    else inspector.update(null);
  }

  // createpages() is asynchronous: a change that arrives meanwhile lays the book out once more, with
  // the newest settings, instead of two runs writing to the same book.
  let running = null;
  let stale = false;
  function layOut() {
    stale = true;
    running ??= (async () => {
      try {
        while (stale) {
          stale = false;
          await book.createpages();
        }
        view = { ...bookView(book), paperName: paperLabel(configuration) };
        selected = Math.max(0, Math.min(selected, view.signatures.length - 1));
        render();
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function select(index) {
    if (index === selected || !view.signatures[index]) return;
    selected = index;
    renderSelection();
  }

  function renderSelection() {
    renderPile($('pile'), view, { selected, onSelect: select });
    renderStrip($('strip'), view, { selected, onSelect: select });
    sheets.render(book, view, { selected });
  }

  function render() {
    if (!view) return;
    body.dataset.kind = view.kind;
    $('book_title').textContent = title();
    $('book_meta').textContent = meta();
    $('file_meta').textContent = fileMeta();
    const label = view.missing ? 'app_download_anyway' : 'app_download';
    setText($('generate_label'), label);
    setText($('phone_generate_label'), view.missing ? label : 'app_download_short');
    // a book that leaves pages out isn't the main action: the fix in the settings is
    for (const button of [$('generate'), $('phone_generate')]) {
      const quiet = view.missing > 0 || body.dataset.side === 'guide';
      button.classList.toggle('btn-primary', !quiet);
      button.classList.toggle('btn-secondary', quiet);
    }
    renderSelection();
    inspector.update(view);
    download.update();
    guide.render(book, view);
  }

  const number = (value) => value.toLocaleString(document.documentElement.lang);
  const count = (key, n, vars) =>
    i18n.t(n === 1 ? `${key}_one` : `${key}_many`, { n: number(n), ...vars });

  function title() {
    const paper = view.paperName;
    const paperSheets = view.missing
      ? i18n.t('app_sheets_of', { n: view.sheets, needed: view.sheets + view.missing, paper })
      : count('app_sheets', view.sheets, { paper });
    if (view.kind === 'booklet') return i18n.t('app_booklet_of', { sheets: paperSheets });
    if (view.kind !== 'signatures') return paperSheets;
    return `${count('app_signatures', view.signatures.length)}, ${paperSheets}`;
  }

  function meta() {
    if (view.missing) return count('app_missing', view.missing);
    // the zine has room for eight
    const printed = view.format === '8_zine' ? Math.min(8, view.pages) : view.pages;
    const pages =
      printed === view.sourcePages
        ? count('app_pages', printed)
        : i18n.t('app_pages_of', { n: number(printed), total: number(view.sourcePages) });
    return view.blanks ? i18n.t('app_pages_blank', { pages, n: number(view.blanks) }) : pages;
  }

  function fileMeta() {
    const mm = (pt) => Math.round((pt * 25.4) / 72);
    // the PDF's own page, before any turn chosen in the settings
    const { width, height } = book.currentdoc.getPage(0).getCropBox();
    return `${count('app_pages', view.sourcePages)}, ${mm(width)} × ${mm(height)} mm`;
  }

  // Sets translated text and keeps the key, so a later language switch translates it again.
  function setText(el, key) {
    el.dataset.i18n = key;
    el.textContent = i18n.t(key);
  }

  function clearText(el) {
    delete el.dataset.i18n;
    el.textContent = '';
  }

  /* ---------- opening a PDF ---------- */

  const fileInput = $('input_file');

  function showFileError(key) {
    // with a book on screen, it stays there and the message goes above it
    const notice = $('file_error_loaded');
    const texts = [$('file_error'), notice.querySelector('span')];
    const [shown, other] = view ? texts.reverse() : texts;
    clearText(other);
    if (key) setText(shown, key);
    else clearText(shown);
    notice.hidden = !view || !key;
    if (view && key) $('stage').scrollTop = 0;
  }

  async function openFile(file) {
    if (!file || body.dataset.busy) return;
    showFileError(null);
    body.dataset.busy = 'true';
    if (!view) {
      body.dataset.state = 'reading';
      setText($('file_error'), 'file_reading');
    }
    const { inputpdf, input, currentdoc } = book;
    const before = selected;
    // one frame for the message to show: reading a big PDF holds the page
    await new Promise((resolve) => setTimeout(resolve, 30));
    try {
      await book.openpdf(file);
      selected = 0;
      await layOut();
      sheets.openPdf(book.input);
      const first = body.dataset.state !== 'loaded';
      clearText($('file_error'));
      $('file_name').textContent = file.name;
      document.title = `${file.name} · Miolo`;
      body.dataset.state = 'loaded';
      $('stage').scrollTop = 0;
      render(); // again, now that the stage is on screen and has a size
      // the start screen's button is gone: from here, a screen reader reads out the book
      if (first) $('book_title').focus({ preventScroll: true });
    } catch (error) {
      console.error(error);
      body.dataset.state = view ? 'loaded' : 'empty';
      if (view) {
        // the book on screen goes on as it was
        Object.assign(book, { inputpdf, input, currentdoc });
        selected = before;
        await layOut();
      }
      showFileError(/encrypt|password/i.test(error.message) ? 'app_file_locked' : 'file_error');
    } finally {
      delete body.dataset.busy;
      fileInput.value = '';
    }
  }

  const pick = () => fileInput.click();
  fileInput.addEventListener('change', () => openFile(fileInput.files[0]));
  $('file_pick').addEventListener('click', pick);
  $('file_change').addEventListener('click', pick);

  // A PDF can be dropped anywhere in the window.
  const holdsFile = (e) => e.dataTransfer?.types.includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!holdsFile(e)) return;
    e.preventDefault();
    body.classList.add('is-dragging');
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) body.classList.remove('is-dragging');
  });
  window.addEventListener('drop', (e) => {
    if (!holdsFile(e)) return;
    e.preventDefault();
    body.classList.remove('is-dragging');
    openFile(e.dataTransfer.files[0]);
  });

  /* ---------- undo and redo ---------- */

  function renderHistory() {
    const [undo, redo] = [$('undo'), $('redo')];
    const focused = document.activeElement;
    undo.disabled = !history.canUndo;
    redo.disabled = !history.canRedo;
    // a disabled button drops the keyboard's focus
    if (focused === undo && undo.disabled) redo.focus();
    if (focused === redo && redo.disabled) undo.focus();
  }

  function goTo(next) {
    if (!next) return;
    inspector.load(next); // saves it too, and before the layout: Book reads the custom paper from there
    apply(next);
  }

  $('undo').addEventListener('click', () => goTo(history.undo()));
  $('redo').addEventListener('click', () => goTo(history.redo()));
  window.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z' || !view) return;
    // a field being typed in has its own undo
    if (e.target.matches?.('input[type="text"], input[type="number"]')) return;
    e.preventDefault();
    goTo(e.shiftKey ? history.redo() : history.undo());
  });

  /* ---------- guide, download, language, phone ---------- */

  function showGuide(open) {
    body.dataset.side = open ? 'guide' : 'settings';
    $('guide_toggle').setAttribute('aria-expanded', open);
    setText($('guide_toggle_label'), open ? 'app_guide_close' : 'app_guide');
    render();
    for (const el of [
      $('stage'),
      document.querySelector('.topbar'),
      document.querySelector('.phonebar'),
    ]) {
      el.inert = open && phone.matches;
    }
    if (open) $('guide').querySelector('button')?.focus();
    else $('guide_toggle').focus();
  }

  $('guide_toggle').addEventListener('click', () => showGuide(body.dataset.side !== 'guide'));
  // full screen on a phone, so it closes as the settings do
  $('guide').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && phone.matches) showGuide(false);
  });
  $('generate').addEventListener('click', () => download.open($('generate')));
  $('phone_generate').addEventListener('click', () => download.open($('phone_generate')));

  function markLanguage() {
    document.querySelectorAll('[data-lang]').forEach((button) => {
      button.setAttribute('aria-pressed', button.dataset.lang === i18n.locale);
    });
  }

  // global because the Mac app's Settings call it
  window.setLanguage = (lang) => {
    i18n.setLanguage(lang);
    markLanguage();
    inspector.refreshTexts();
    if (view) view.paperName = paperLabel(configuration);
    render();
  };
  document
    .querySelectorAll('[data-lang]')
    .forEach((button) =>
      button.addEventListener('click', () => window.setLanguage(button.dataset.lang))
    );

  function showSettings(open) {
    if (!phone.matches && open) return;
    body.dataset.sheet = open ? 'settings' : '';
    $('settings_open').setAttribute('aria-expanded', open);
    for (const el of [
      $('stage'),
      document.querySelector('.topbar'),
      document.querySelector('.phonebar'),
    ]) {
      el.inert = open;
    }
    (open ? $('settings_handle') : $('settings_open')).focus({ preventScroll: true });
  }

  $('settings_open').addEventListener('click', () => showSettings(true));
  $('settings_done').addEventListener('click', () => showSettings(false));
  $('scrim').addEventListener('click', () => showSettings(false));
  $('inspector').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && body.dataset.sheet) showSettings(false);
  });
  phone.addEventListener('change', () => {
    if (body.dataset.sheet) showSettings(false);
    if (body.dataset.side === 'guide') showGuide(true);
  });

  // The handle drags the sheet down to close it; a tap closes it too.
  let dragFrom = null;
  let dragged = false;
  const handle = $('settings_handle');
  handle.addEventListener('pointerdown', (e) => {
    dragFrom = e.clientY;
    dragged = false;
    handle.setPointerCapture(e.pointerId);
    $('inspector').style.transition = 'none';
  });
  handle.addEventListener('pointermove', (e) => {
    if (dragFrom === null) return;
    if (Math.abs(e.clientY - dragFrom) > 4) dragged = true;
    $('inspector').style.transform = `translateY(${Math.max(0, e.clientY - dragFrom)}px)`;
  });
  const endDrag = (e) => {
    if (dragFrom === null) return;
    const moved = e.clientY - dragFrom;
    dragFrom = null;
    $('inspector').style.transition = '';
    $('inspector').style.transform = '';
    if (moved > 80) showSettings(false);
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('click', () => {
    // with a mouse, a click follows the drag too
    if (!dragged) showSettings(false);
    dragged = false;
  });

  const menu = $('file_menu');
  const showMenu = (open) => {
    menu.hidden = !open;
    $('file_menu_button').setAttribute('aria-expanded', open);
  };
  $('file_menu_button').addEventListener('click', () => showMenu(menu.hidden));
  $('file_menu_change').addEventListener('click', () => {
    showMenu(false);
    pick();
  });
  window.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !e.target.closest('#file_menu, .topbar-file')) showMenu(false);
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || menu.hidden) return;
    showMenu(false);
    $('file_menu_button').focus();
  });

  markLanguage();
  inspector.load(configuration);
  inspector.update(null);
  renderHistory();
});
