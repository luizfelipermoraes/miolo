// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThumbs, sourceTurn } from './pageThumbs.js';

const settle = () => new Promise((resolve) => setTimeout(resolve));

/** A stand-in for pdf.js whose renders wait to be released. */
function fakePdfjs({ broken = [] } = {}) {
  const renders = [];
  const page = (number) => ({
    view: [0, 0, 100, 200],
    userUnit: 1,
    getViewport: (options) => options,
    cleanup() {},
    render({ viewport }) {
      const render = { number, viewport, cancelled: false };
      renders.push(render);
      const promise = new Promise((resolve, reject) => {
        render.finish = () => (broken.includes(number) ? reject(new Error('broken')) : resolve());
        render.cancel = reject;
      });
      return {
        promise,
        cancel() {
          render.cancelled = true;
          render.cancel(new Error('cancelled'));
        },
      };
    },
  });
  const getDocument = vi.fn(() => ({
    promise: Promise.resolve({
      getPage: async (number) => page(number),
      loadingTask: { destroy: async () => {} },
    }),
  }));
  return {
    renders,
    getDocument,
    load: async () => ({ getDocument, AnnotationMode: { DISABLE: 0 } }),
  };
}

const thumb = (index, width = 50) => ({ index, turn: 0, size: [100, 200], width });
let painted;

beforeEach(() => {
  painted = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: painted });
});
afterEach(() => vi.restoreAllMocks());

describe('createThumbs', () => {
  it('draws two pages at a time and remembers them', async () => {
    const pdfjs = fakePdfjs();
    const thumbs = createThumbs(pdfjs.load);
    const buffer = new ArrayBuffer(8);
    thumbs.open(buffer);
    const canvases = [0, 1, 2].map(() => document.createElement('canvas'));
    canvases.forEach((canvas, i) => thumbs.draw(canvas, thumb(i)));
    await settle();
    expect(pdfjs.renders.map((r) => r.number)).toEqual([1, 2]);
    expect(pdfjs.getDocument.mock.calls[0][0].data.buffer).not.toBe(buffer);

    pdfjs.renders[0].finish();
    await settle();
    expect([canvases[0].width, canvases[0].height]).toEqual([50, 100]);
    expect(pdfjs.renders.map((r) => r.number)).toEqual([1, 2, 3]);

    thumbs.draw(document.createElement('canvas'), thumb(0));
    expect(painted).toHaveBeenCalledTimes(2);
    expect(pdfjs.renders).toHaveLength(3);
  });

  it('gives up on pages that left the screen, and on the previous PDF', async () => {
    const pdfjs = fakePdfjs();
    const thumbs = createThumbs(pdfjs.load);
    thumbs.open(new ArrayBuffer(8));
    const cancels = [0, 1, 2].map((i) => thumbs.draw(document.createElement('canvas'), thumb(i)));
    await settle();
    cancels[0]();
    cancels[2]();
    await settle();
    expect(pdfjs.renders.map((r) => [r.number, r.cancelled])).toEqual([
      [1, true],
      [2, false],
    ]);
    thumbs.open(null);
    await settle();
    expect(pdfjs.renders[1].cancelled).toBe(true);
    expect(painted).not.toHaveBeenCalled();
  });

  it('carries on after a broken page or a PDF that does not open', async () => {
    const pdfjs = fakePdfjs({ broken: [1] });
    const thumbs = createThumbs(pdfjs.load);
    thumbs.open(new ArrayBuffer(8));
    thumbs.draw(document.createElement('canvas'), thumb(0));
    thumbs.draw(document.createElement('canvas'), thumb(1));
    await settle();
    pdfjs.renders.forEach((render) => render.finish());
    await settle();
    expect(painted).toHaveBeenCalledTimes(1);

    pdfjs.getDocument.mockReturnValueOnce({ promise: Promise.reject(new Error('encrypted')) });
    thumbs.open(new ArrayBuffer(8));
    thumbs.draw(document.createElement('canvas'), thumb(0));
    await settle();
    expect(painted).toHaveBeenCalledTimes(1);
  });
});

describe('sourceTurn', () => {
  it('turns odd and even pages as createpages() does', () => {
    const turns = (setting) => [0, 1].map((index) => sourceTurn(setting, index));
    expect(turns('none')).toEqual([0, 0]);
    expect(turns('90cw')).toEqual([90, 90]);
    expect(turns('90ccw')).toEqual([270, 270]);
    expect(turns('out_binding')).toEqual([90, 270]);
    expect(turns('in_binding')).toEqual([270, 90]);
  });
});
