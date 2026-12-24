import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '../i18n.js';
import { emptyPileSvg, pileSvg, renderPile, renderStrip } from './pile.js';

const signatures = (count, sheets = 4) =>
  Array.from({ length: count }, (_, i) => ({
    sheets,
    first: i * sheets * 4 + 1,
    last: (i + 1) * sheets * 4,
  }));
const labels = { blank: 'blank', missing: '5 sheets missing' };
const parse = (svg) => new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;

// The end points of every path: all its commands are absolute.
function extent(svg) {
  const xs = [];
  const ys = [];
  for (const [, d] of svg.matchAll(/ d="([^"]+)"/g)) {
    for (const [, command, args] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
      const numbers = args.trim().split(/\s+/).map(Number);
      if (command === 'H') xs.push(numbers[0]);
      else if (command === 'V') ys.push(numbers[0]);
      else if (command !== 'Z') {
        xs.push(numbers.at(-2));
        ys.push(numbers.at(-1));
      }
    }
  }
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

describe('pileSvg', () => {
  describe.each([1, 17, 65, 200])('with %i signatures', (count) => {
    it.each([
      [260, 200],
      [260, 640],
      [440, 712],
    ])('draws them all inside %i × %i', (width, height) => {
      for (const selected of [-1, 0, count - 1]) {
        const svg = pileSvg({ signatures: signatures(count), selected, labels, width, height });
        expect(svg).not.toMatch(/NaN|Infinity|undefined/);
        const drawn = [...parse(svg).querySelectorAll('[data-signature]')];
        expect(drawn.map((g) => Number(g.dataset.signature)).sort((a, b) => a - b)).toEqual([
          ...Array(count).keys(),
        ]);
        const [left, right, top, bottom] = extent(svg);
        expect(left).toBeGreaterThanOrEqual(0);
        expect(right).toBeLessThanOrEqual(width);
        expect(top).toBeGreaterThanOrEqual(0);
        expect(bottom).toBeLessThanOrEqual(height);
      }
    });
  });

  it('writes numbers and page ranges, and nothing without labels', () => {
    const book = [...signatures(2), { sheets: 1, first: 33, last: 33 }];
    book.push({ sheets: 4, first: null, last: null });
    const options = { signatures: book, selected: 0, width: 440, height: 700 };
    const texts = (svg) => [...parse(svg).querySelectorAll('text')].map((t) => t.textContent);
    expect(texts(pileSvg({ ...options, labels })).sort()).toEqual(
      ['1', '1–16', '2', '17–32', '3', '33', '4', 'blank'].sort()
    );
    expect(texts(pileSvg(options))).toEqual([]);
  });

  it('always writes the selected one, and every fifth of the thin ones', () => {
    const svg = parse(
      pileSvg({ signatures: signatures(65, 1), selected: 31, labels, width: 440, height: 700 })
    );
    const numbers = [...svg.querySelectorAll('text[text-anchor=start]')].map((t) => t.textContent);
    expect(numbers).toContain('32');
    expect(numbers.filter((n) => n !== '32').every((n) => n % 5 === 0)).toBe(true);
    expect(numbers.length).toBeGreaterThan(8);
  });

  it('draws the missing sheets as one more signature, dashed', () => {
    const svg = pileSvg({
      signatures: signatures(10),
      missing: 5,
      labels,
      width: 440,
      height: 700,
    });
    const ghost = parse(svg).querySelector('[data-missing]');
    expect(ghost.textContent).toBe('115 sheets missing');
    expect(ghost.querySelector('[stroke-dasharray]')).not.toBeNull();
    expect(parse(svg).querySelectorAll('[data-signature]')).toHaveLength(10);
  });

  it('draws only the missing one when there are no signatures', () => {
    const svg = pileSvg({ signatures: [], missing: 5, labels, width: 440, height: 700 });
    expect(svg).not.toMatch(/NaN|Infinity/);
    expect(parse(svg).querySelector('[data-missing]')).not.toBeNull();
  });

  it('has an unmarked pile for the start screen', () => {
    const svg = parse(emptyPileSvg({ width: 436, height: 440 }));
    expect(svg.querySelectorAll('[data-signature]')).toHaveLength(8);
    expect(svg.querySelector('text')).toBeNull();
  });
});

describe.each([
  ['renderPile', renderPile],
  ['renderStrip', renderStrip],
])('%s', (_, render) => {
  let el;
  let onSelect;
  const view = { kind: 'signatures', missing: 0, signatures: signatures(17) };
  const buttons = () => [...el.querySelectorAll('button')];
  const press = (key) =>
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

  beforeEach(async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
      }
    );
    i18n.locale = 'pt';
    await i18n.init();
    el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: 400 });
    Object.defineProperty(el, 'clientHeight', { value: 700 });
    document.body.replaceChildren(el);
    onSelect = vi.fn((selected) => render(el, view, { selected, onSelect }));
    render(el, view, { selected: 0, onSelect });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has a button per signature and one tab stop, on the selected one', () => {
    expect(buttons()).toHaveLength(17);
    expect(buttons().filter((b) => b.tabIndex === 0)).toEqual([buttons()[0]]);
    expect(buttons()[0].getAttribute('aria-current')).toBe('true');
    expect(buttons()[1].hasAttribute('aria-current')).toBe(false);
  });

  it('moves with the keyboard and keeps the focus after selecting', () => {
    buttons()[0].focus();
    press('ArrowDown');
    press('ArrowRight');
    expect(document.activeElement).toBe(buttons()[2]);
    press('ArrowUp');
    expect(document.activeElement).toBe(buttons()[1]);
    press('End');
    press('ArrowDown');
    expect(document.activeElement).toBe(buttons()[16]);
    expect(onSelect).not.toHaveBeenCalled();
    document.activeElement.click();
    expect(onSelect).toHaveBeenCalledWith(16);
    expect(document.activeElement).toBe(buttons()[16]);
    expect(buttons()[16].getAttribute('aria-current')).toBe('true');
    press('Home');
    expect(document.activeElement).toBe(buttons()[0]);
    document.activeElement.blur();
    expect(buttons().filter((b) => b.tabIndex === 0)).toEqual([buttons()[16]]);
  });

  it('redraws only when something changed', () => {
    const drawing = el.querySelector('svg');
    render(el, { ...view }, { selected: 0, onSelect });
    expect(el.querySelector('svg')).toBe(drawing);
    render(el, { ...view, signatures: signatures(12) }, { selected: 0, onSelect });
    expect(el.querySelector('svg')).not.toBe(drawing);
    expect(buttons()).toHaveLength(12);
  });

  it('hides for the single-sheet layouts and comes back', () => {
    render(el, { kind: 'single', missing: 0, signatures: [] }, { selected: 0, onSelect });
    expect(el.hidden).toBe(true);
    render(el, view, { selected: 0, onSelect });
    expect(el.hidden).toBe(false);
  });
});
