// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { i18n } from '../i18n.js';
import { schema } from '../models/configuration';

const STORAGE_KEY = 'bookbinderPresets';

// The page range belongs to one PDF, not to a way of binding, so presets leave it out.
function presetSettings(configuration) {
  const settings = { ...configuration };
  delete settings.pageRange;
  return settings;
}

/**
 * Reads the saved presets, dropping any that no longer fit the settings schema.
 * @returns {{ name: string, settings: object }[]}
 */
export function loadPresets() {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((preset) => {
    const parsed = schema.safeParse(preset?.settings);
    if (typeof preset?.name !== 'string' || !parsed.success) return [];
    // A value that is no longer valid parses to undefined; dropping it (the JSON round trip) and
    // parsing again gives that setting its default.
    const settings = schema.parse(JSON.parse(JSON.stringify(parsed.data)));
    return [{ name: preset.name, settings: presetSettings(settings) }];
  });
}

export function savePresets(presets) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
}

/** Adds a preset, replacing one with the same name (ignoring case) in place. */
export function withPreset(presets, name, configuration) {
  const preset = { name, settings: presetSettings(configuration) };
  const same = (other) => other.name.toLocaleLowerCase() === name.toLocaleLowerCase();
  return presets.some(same)
    ? presets.map((other) => (same(other) ? preset : other))
    : [...presets, preset];
}

export function withoutPreset(presets, name) {
  return presets.filter((preset) => preset.name !== name);
}

export function matchesPreset(preset, configuration) {
  return JSON.stringify(preset.settings) === JSON.stringify(presetSettings(configuration));
}

/**
 * The presets row: a list to apply one, and a button that saves the current settings under a name
 * or, while they are a saved preset's, deletes it.
 * @param {HTMLElement} root - src/html/presets.html
 * @param {object} options
 * @param {() => object} options.read - the current configuration
 * @param {(settings: object) => void} options.apply - puts a preset's settings in the form
 * @param {() => string} options.suggestName - a name that describes the current settings
 * @returns {() => void} re-renders the row for the current settings and language
 */
export function setupPresets(root, { read, apply, suggestName }) {
  const find = (id) => root.querySelector(`#${id}`);
  const [row, select, shown, action] = ['row', 'select', 'current', 'action'].map((id) =>
    find(`preset_${id}`)
  );
  const naming = find('preset_naming');
  const nameInput = find('preset_name');
  let presets = loadPresets();
  let current; // the saved preset the settings match
  let disarm;

  const render = () => {
    clearTimeout(disarm);
    disarm = null;
    const configuration = read();
    current = presets.find((preset) => matchesPreset(preset, configuration));
    const none = i18n.t('set_preset_none');
    select.replaceChildren(
      ...(current ? [] : [new Option(none, '')]),
      ...presets.map((preset) => new Option(preset.name, preset.name))
    );
    select.value = current?.name ?? '';
    shown.textContent = current?.name ?? none;
    action.textContent = i18n.t(current ? 'set_preset_delete' : 'preset_save');
    if (current) {
      action.setAttribute('aria-label', i18n.t('preset_delete', { name: current.name }));
    } else {
      action.removeAttribute('aria-label');
    }
  };

  const showNaming = (open) => {
    naming.hidden = !open;
    row.hidden = open;
    if (!open) return action.focus();
    nameInput.value = suggestName();
    nameInput.focus();
    nameInput.select();
  };

  const store = (next) => {
    presets = next;
    savePresets(presets);
    render();
  };

  const save = () => {
    const name = nameInput.value.trim();
    if (!name) return nameInput.focus();
    store(withPreset(presets, name, read()));
    showNaming(false);
  };

  // deleting takes a second click within 3 s: there is no undo for it
  const remove = () => {
    if (disarm) return store(withoutPreset(presets, current.name));
    action.textContent = i18n.t('preset_delete_confirm');
    action.setAttribute('aria-label', `${i18n.t('preset_delete', { name: current.name })}?`);
    disarm = setTimeout(render, 3000);
  };

  select.addEventListener('change', () => {
    const chosen = presets.find((preset) => preset.name === select.value);
    if (!chosen) return;
    apply(chosen.settings);
    // the form may correct an old preset (a rounded paper, the zine's printing): keep what it applies
    if (!matchesPreset(chosen, read())) store(withPreset(presets, chosen.name, read()));
  });
  action.addEventListener('click', () => (current ? remove() : showNaming(true)));
  find('preset_confirm').addEventListener('click', save);
  find('preset_cancel').addEventListener('click', () => showNaming(false));
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault(); // it would submit the form
      save();
    } else if (e.key === 'Escape') {
      e.stopPropagation(); // the phone's sheet closes on Escape too
      showNaming(false);
    }
  });

  return render;
}
