// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// The Portuguese text is in index.html; en.json has the English one, with the same keys.
import en from './en.json';

const LANG_KEY = 'bookbinder_lang'; // shared with the app
const PROPERTIES = {
  'data-i18n': 'innerHTML',
  'data-i18n-alt': 'alt',
  'data-i18n-tooltip': 'ariaLabel',
  'data-i18n-content': 'content',
};

const texts = Object.entries(PROPERTIES).flatMap(([attribute, property]) =>
  [...document.querySelectorAll(`[${attribute}]`)].map((el) => ({
    el,
    property,
    pt: el[property],
    en: en[el.getAttribute(attribute)],
  }))
);

const buttons = document.querySelectorAll('[data-lang]');

function setLanguage(lang) {
  document.documentElement.lang = lang === 'pt' ? 'pt-BR' : 'en';
  texts.forEach((text) => {
    text.el[text.property] = text[lang];
  });
  buttons.forEach((button) => {
    button.setAttribute('aria-pressed', button.dataset.lang === lang);
  });
}

// localStorage throws when the browser blocks site data
function savedLanguage() {
  try {
    return localStorage.getItem(LANG_KEY);
  } catch {
    return null;
  }
}

buttons.forEach((button) => {
  button.addEventListener('click', () => {
    setLanguage(button.dataset.lang);
    try {
      localStorage.setItem(LANG_KEY, button.dataset.lang);
    } catch {
      // the choice lasts until the page closes
    }
  });
});

if (savedLanguage() === 'en') setLanguage('en');

// coming back from the app, the browser may show this page as it was left
window.addEventListener('pageshow', (e) => {
  if (e.persisted) setLanguage(savedLanguage() === 'en' ? 'en' : 'pt');
});
