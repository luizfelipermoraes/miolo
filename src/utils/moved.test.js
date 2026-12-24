import { beforeEach, describe, expect, it, vi } from 'vitest';
import { receiveMoved } from './moved';

const open = (saved) => {
  window.location.hash = `#moved=${encodeURIComponent(JSON.stringify(saved))}`;
  receiveMoved();
};

describe('data brought from the old address', () => {
  let store;
  beforeEach(() => {
    store = {};
    vi.stubGlobal('localStorage', {
      getItem: (key) => store[key] ?? null,
      setItem: (key, value) => {
        store[key] = value;
      },
    });
  });

  it('saves presets, settings and language, and cleans the address', () => {
    const saved = {
      bookbinder_lang: 'en',
      bookbinderPresets: '[{"name":"Ação","settings":{"paperSize":"A3"}}]',
      bookbinderSettings: '{"paperSize":"A5"}',
    };
    open(saved);
    expect(store).toEqual(saved);
    expect(window.location.hash).toBe('');
  });

  it('keeps what is already saved here', () => {
    store.bookbinderPresets = '[]';
    open({ bookbinderPresets: '[{"name":"old","settings":{}}]' });
    expect(store.bookbinderPresets).toBe('[]');
  });

  it('ignores unknown keys and invalid values', () => {
    open({ other: 'x', bookbinder_lang: 'xx', bookbinderSettings: '3' });
    expect(store).toEqual({});
    window.location.hash = '#moved=%7Bbroken';
    expect(() => receiveMoved()).not.toThrow();
  });
});
