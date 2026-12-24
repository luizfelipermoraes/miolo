// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The app used to live on GitHub Pages, and browsers keep saved data per address. The page left
// there (branch gh-pages) sends what it finds along in the link, as #moved=<JSON>. What is already
// saved here wins, so an old bookmark doesn't bring back a deleted preset.
import { schema } from '../models/configuration';

const valid = {
  bookbinder_lang: (value) => value === 'pt' || value === 'en',
  bookbinderPresets: (value) => Array.isArray(JSON.parse(value)), // loadPresets checks each one
  bookbinderSettings: (value) => schema.safeParse(JSON.parse(value)).success,
};

export function receiveMoved() {
  if (!location.hash.startsWith('#moved=')) return;
  try {
    const saved = JSON.parse(decodeURIComponent(location.hash.slice('#moved='.length)));
    for (const [key, isValid] of Object.entries(valid)) {
      const value = saved[key];
      if (typeof value === 'string' && localStorage.getItem(key) === null && isValid(value)) {
        localStorage.setItem(key, value);
      }
    }
  } catch {
    // a damaged link only means starting from the defaults
  }
  history.replaceState(null, '', location.pathname + location.search);
}

receiveMoved(); // on import: the texts read the saved language as soon as they load
