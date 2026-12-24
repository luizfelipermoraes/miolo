// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

const RENDERS_AT_ONCE = 2;
const CACHE_PIXELS = 16e6; // about 64 MB of page images
const MAX_SIDE = 2400;

/** pdf.js and its worker, fetched only when the first PDF opens. */
async function loadPdfjs() {
  const [pdfjs, { default: Worker }] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.min.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker'),
  ]);
  pdfjs.GlobalWorkerOptions.workerPort = new Worker();
  return pdfjs;
}

// The decoders of scanned pages (JPEG 2000, JBIG2) and colour profiles, fetched when a PDF has them
const DECODERS = {
  'openjpeg.wasm': () => import('pdfjs-dist/wasm/openjpeg.wasm?url'),
  'jbig2.wasm': () => import('pdfjs-dist/wasm/jbig2.wasm?url'),
};

class WasmFactory {
  async fetch({ filename }) {
    const { default: url } = await DECODERS[filename]();
    return new Uint8Array(await (await fetch(url)).arrayBuffer());
  }
}

/**
 * How book.createpages() turns a page of the PDF, in degrees clockwise.
 * @param {string} sourceRotation - the source_rotation setting
 * @param {number} index - 0-based page
 */
export function sourceTurn(sourceRotation, index) {
  const even = index % 2 === 0;
  switch (sourceRotation) {
    case '90cw':
      return 90;
    case '90ccw':
      return 270;
    case 'out_binding':
      return even ? 90 : 270;
    case 'in_binding':
      return even ? 270 : 90;
    default:
      return 0;
  }
}

/**
 * @typedef Thumb
 * @type {object}
 * @property {number} index - 0-based page of the PDF
 * @property {number} turn - degrees clockwise, from sourceTurn()
 * @property {number[]} size - [width, height] in pt of the page once turned
 * @property {number} width - pixels wanted
 */

/**
 * Pictures of the PDF's pages, drawn in the background and kept while there is room for them.
 * A page that can't be drawn leaves its canvas untouched.
 * @param {() => Promise<object>} [load] - gives pdf.js
 */
export function createThumbs(load = loadPdfjs) {
  let pdfjs = null;
  let opened = Promise.resolve(null); // the open document, or null
  const cache = new Map(); // least recently used first
  let cachedPixels = 0;
  let waiting = [];
  const running = new Set();

  const stop = (job) => {
    job.cancelled = true;
    job.task?.cancel();
  };

  /** @param {ArrayBuffer | null} buffer */
  function open(buffer) {
    [...waiting, ...running].forEach(stop);
    waiting = [];
    cache.clear();
    cachedPixels = 0;
    const data = buffer && new Uint8Array(buffer.slice(0)); // pdf.js takes the memory it is given
    opened = opened
      .then((previous) => previous?.loadingTask.destroy())
      .then(async () => {
        if (!data) return null;
        pdfjs ??= await load();
        return pdfjs.getDocument({
          data,
          isEvalSupported: false,
          useWorkerFetch: false,
          WasmFactory,
          verbosity: 0,
        }).promise;
      })
      .catch(() => null);
  }

  const paint = (canvas, picture) => {
    canvas.width = picture.width;
    canvas.height = picture.height;
    canvas.getContext('2d').drawImage(picture, 0, 0);
  };

  function keep(key, picture) {
    cache.set(key, picture);
    cachedPixels += picture.width * picture.height;
    for (const [oldest, { width, height }] of cache) {
      if (cachedPixels <= CACHE_PIXELS) break;
      cache.delete(oldest);
      cachedPixels -= width * height;
    }
  }

  async function render(job) {
    const { index, turn, size, width } = job.thumb;
    const pdf = await opened;
    if (!pdf || job.cancelled) return;
    const page = await pdf.getPage(index + 1);
    if (job.cancelled) return;
    const scale = width / size[0];
    const picture = document.createElement('canvas');
    picture.width = width;
    picture.height = Math.round(size[1] * scale);
    // The imposition takes the page from the origin, as big as its media box, and leaves out its
    // own rotation and annotations. pdf.js shows the crop box, so this puts that origin back.
    const [x0, y0, x1, y1] = page.view;
    const [w, h] = turn % 180 ? [size[1], size[0]] : size;
    const offsets = { 0: [x0, h - y1], 90: [y0, x0], 270: [h - y1, w - x1] };
    const [offsetX, offsetY] = offsets[turn].map((pt) => pt * scale);
    job.task = page.render({
      canvas: picture,
      viewport: page.getViewport({
        scale: scale / page.userUnit,
        rotation: turn,
        offsetX,
        offsetY,
      }),
      annotationMode: pdfjs.AnnotationMode.DISABLE,
    });
    await job.task.promise;
    page.cleanup();
    if (job.cancelled) return;
    keep(job.key, picture);
    paint(job.canvas, picture);
  }

  function next() {
    while (running.size < RENDERS_AT_ONCE && waiting.length) {
      const job = waiting.shift();
      running.add(job);
      render(job)
        .catch(() => {}) // cancelled, or a broken page: the sheet stays with its numbers
        .finally(() => {
          running.delete(job);
          next();
        });
    }
  }

  /**
   * Draws a page on a canvas, right away when it is in memory.
   * @param {HTMLCanvasElement} canvas
   * @param {Thumb} thumb
   * @returns {() => void} gives up on it, if it isn't drawn yet
   */
  function draw(canvas, thumb) {
    thumb.width = Math.min(Math.round(thumb.width), MAX_SIDE);
    const key = [thumb.index, thumb.turn, thumb.width].join();
    const picture = cache.get(key);
    if (picture) {
      cache.delete(key);
      cache.set(key, picture);
      paint(canvas, picture);
      return () => {};
    }
    const job = { key, canvas, thumb };
    waiting.push(job);
    next();
    return () => {
      waiting = waiting.filter((other) => other !== job);
      stop(job);
    };
  }

  return { open, draw };
}
