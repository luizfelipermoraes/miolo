// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

import { PDFDocument, PDFEmbeddedPage, degrees } from '@cantoo/pdf-lib';
import { saveAs } from 'file-saver';
import { Signatures } from './signatures.js';
import { WackyImposition } from './wacky_imposition.js';
import { PAGE_LAYOUTS, PAGE_SIZES } from './constants.js';
import JSZip from 'jszip';
import { loadConfiguration } from './utils/formUtils.js';
import {
  drawFoldlines,
  drawCropmarks,
  drawSpineMark,
  drawSigOrderMark,
  drawSewingMarks,
} from './utils/drawing.js';
import { calculateDimensions, calculateLayout } from './utils/layout.js';
import { parsePageRange } from './utils/pageRange.js';
import { singleSheetLines, singleSheetSides } from './utils/singleSheet.js';
import { interleavePages, embedPagesInNewPdf } from './utils/pdf.js';
import { i18n } from './i18n.js';
import {
  makesSinglePdf,
  outputName,
  printsInOnePass,
  SPECIAL_LAYOUT_LABELS,
} from './utils/download.js';

// Some JSDoc typedefs we use multiple places
/**
 * @typedef PageInfo
 * @type {object}
 * @property {string|number} info - page # or 'b'
 * @property {boolean} isSigStart
 * @property {boolean} isSigEnd
 * @property {boolean} isSigMiddle
 * @property {number} signatureNum - which signature is this page in. 0 based
 */

/**
 * @typedef Position
 * @type {object}
 * @property {number} rotation - Rotation in degrees
 * @property {number} sx - x scale factor (where 1.0 is 100%)
 * @property {number} sy - y scale factor (where 1.0 is 100%)
 * @property {number} x - x position
 * @property {number} y - y position
 * @property {number[]} [spineMarkTop]: spineMarkTop,
 * @property {number[]} [spineMarkBottom]: spineMarkBottom,
 * @property {boolean} [isLeftPage]: isLeftPage,
 */

/**
 * @typedef SewingMarks
 * @type {object}
 * @property {boolean} isEnabled - specifies if marks should be drawed,
 * @property {number} amount - amount of places to saw.
 * @property {number} marginPt - distance from the end of page to a kettle point,
 * @property {number} tapeWidthPt - distance between two seing points
 */

export class Book {
  /** @param { import("./models/configuration.js").Configuration } configuration */
  constructor(configuration) {
    /** @type {string | null} */
    this.inputpdf = null; //  string with pdf filepath

    this.managedDoc = null; // original PDF with the pages rotated per source_rotation - use THIS for laying out pages

    this.signatureconfig = [];

    /** @type {boolean} */
    this.spineoffset = false;

    this.input = null; //  opened pdf file
    this.currentdoc = null; //  uploaded PDF [Itext PDFReader object] untouched by source_rotation - use managedDoc for layout
    this.pagecount = null;
    this.sourcePageCount = null;
    this.selectedPages = [];
    this.cropbox = null;

    this.orderedpages = []; //  ordered list of page numbers (consecutive)
    this.rearrangedpages = []; //  reordered list of page numbers (signatures etc.)
    this.filelist = []; //  list of ouput filenames and path
    this.zip = null;

    this.update(configuration);
  }

  /** @param { import("./models/configuration.js").Configuration } configuration */
  update(configuration) {
    /** @type {boolean} */
    this.duplex = configuration.printerType === 'duplex';
    this.duplexrotate = configuration.rotatePage;
    this.paper_rotation_90 = configuration.paperRotation90;
    /** @type {[number, number]} */
    this.papersize = PAGE_SIZES[configuration.paperSize];
    if (configuration.paperRotation90) {
      this.papersize = [this.papersize[1], this.papersize[0]];
    }

    this.source_rotation = configuration.sourceRotation;
    this.print_file = configuration.printFile;
    this.pageRange = configuration.pageRange;
    this.page_scaling = configuration.pageScaling;
    this.page_positioning = configuration.pagePositioning;
    this.flyleafs = configuration.flyleafs;
    this.cropmarks = configuration.cropMarks;
    this.sewingMarks = {
      sewingMarkLocation: configuration.sewingMarkLocation,
      isEnabled: configuration.sewingMarksEnabled,
      amount: configuration.sewingMarksAmount,
      marginPt: configuration.sewingMarksMarginPt,
      tapeWidthPt: configuration.sewingMarksTapeWidthPt,
    };
    this.pdfEdgeMarks = configuration.pdfEdgeMarks;
    this.sigOrderMarks = configuration.sigOrderMarks;
    this.cutmarks = configuration.cutMarks;
    this.format = configuration.sigFormat;
    if (configuration.sigFormat === 'standardsig') {
      this.sigsize = configuration.sigLength;
    }
    this.customsig = this.format === 'customsig';
    if (this.customsig) {
      this.signatureconfig = configuration.customSigLength;
    }

    const pageLayout = PAGE_LAYOUTS[configuration.pageLayout];

    this.page_layout = pageLayout;
    // Slightly messy hack because folio with duplex rotation is the only layout where different sides have different rotations
    this.alt_layout =
      configuration.rotatePage && configuration.pageLayout === 'folio'
        ? PAGE_LAYOUTS.folio_alt
        : null;
    this.per_sheet = pageLayout.per_sheet;
    this.pack_pages = configuration.wackySpacing === 'wacky_pack';
    this.fore_edge_padding_pt = configuration.foreEdgePaddingPt;

    this.padding_pt = {
      top: configuration.topEdgePaddingPt,
      bottom: configuration.bottomEdgePaddingPt,
      binding: configuration.bindingEdgePaddingPt,
      fore_edge: configuration.mainForeEdgePaddingPt,
    };
  }

  /**
   * Populates [this.currentdoc] from user's file system
   * @param {File} file input file
   */
  async openpdf(file) {
    this.inputpdf = file.name;
    this.input = await file.arrayBuffer(); //fs.readFileSync(filepath);
    this.currentdoc = await PDFDocument.load(this.input);
    this.fixBlankPages();
  }

  /**
   * Modifies pages with no content to have an invisible line on them.
   * Dumb hack because you can't embed blank pdf pages without errors.
   */
  fixBlankPages() {
    const pages = this.currentdoc.getPages();
    this.cropbox = null;

    pages.forEach((page) => {
      if (!page.node.Contents()) {
        page.drawLine({
          start: { x: 25, y: 26 },
          end: { x: 125, y: 126 },
          opacity: 0.0,
        });
      } else {
        if (!this.cropbox) {
          this.cropbox = page.getCropBox();
        }
      }
    });
  }

  /**
   * Populates [this.orderedpages] (array [0, 1, ... this.page_sheets * # of sheets])
   */
  createpagelist() {
    this.sourcePageCount = this.currentdoc.getPageCount();
    this.selectedPages = parsePageRange(this.pageRange, this.sourcePageCount);
    this.orderedpages = [...this.selectedPages];
    this.pagecount = this.selectedPages.length;

    for (let i = 0; i < this.flyleafs; i++) {
      this.orderedpages.unshift('b');
      this.orderedpages.unshift('b');

      this.orderedpages.push('b');
      this.orderedpages.push('b');
    }

    //      padding calculations if needed
    const pagetotal = this.orderedpages.length;

    //     calculate how many sheets of paper the output document needs
    let sheets = Math.floor(pagetotal / this.per_sheet);

    //      pad out end of document if necessary
    if (pagetotal % this.per_sheet > 0) {
      sheets += 1;
      const padding = sheets * this.per_sheet - pagetotal;
      for (let i = 0; i < padding; i++) {
        this.orderedpages.push('b');
      }
    }
    console.log(
      `Calculated pagecount [${this.pagecount}] from source pagecount [${this.sourcePageCount}] and ordered pages: ${this.orderedpages}`
    );
  }

  /**
   * Populates [this.managedDoc] with potentially rotated pages
   *  & populates [this.book] with the correct Book instance
   */
  async createpages() {
    this.createpagelist();
    let pages;
    [this.managedDoc, pages] = await embedPagesInNewPdf(this.currentdoc);

    const isNone = this.source_rotation == 'none';
    const is90cw = this.source_rotation == '90cw';
    const is90ccw = this.source_rotation == '90ccw';
    const isInBinding = this.source_rotation == 'in_binding';
    const isOutBinding = this.source_rotation == 'out_binding';
    this.cropbox = null;
    const inUse = new Map(this.selectedPages.map((page, position) => [page, position]));
    for (var i = 0; i < pages.length; ++i) {
      const page = pages[i];
      const newPage = this.managedDoc.addPage();
      if (isNone) {
        newPage.setSize(page.width, page.height);
        newPage.drawPage(page);
      } else {
        // left and right pages alternate from the first page of the range, not of the PDF
        const isEvenPage = (inUse.get(i) ?? i) % 2 == 0;
        var rotate90cw = is90cw || (isOutBinding && isEvenPage) || (isInBinding && !isEvenPage);
        var rotate90ccw = is90ccw || (isOutBinding && !isEvenPage) || (isInBinding && isEvenPage);
        if (rotate90ccw) {
          newPage.setSize(page.height, page.width);
          newPage.drawPage(page, {
            x: page.height,
            y: 0,
            rotate: degrees(90),
          });
        } else if (rotate90cw) {
          newPage.setSize(page.height, page.width);
          newPage.drawPage(page, {
            x: 0,
            y: page.width,
            rotate: degrees(-90),
          });
        } else {
          var e = new Error("??? what sorta' layout you think you're going to get?");
          console.error(e);
          throw e;
        }
      }
      page.embed();
      // A 0x0 page (some exporters add one at the end) would turn the layout math into NaN
      const cropbox = newPage.getCropBox();
      if (inUse.has(i) && cropbox.width > 0 && cropbox.height > 0) {
        // pages of mixed sizes share one scale, the one the largest needs to fit
        this.cropbox = {
          ...cropbox,
          width: Math.max(cropbox.width, this.cropbox?.width ?? 0),
          height: Math.max(cropbox.height, this.cropbox?.height ?? 0),
        };
      }
    }

    // the sheets the pages fill, before custom signatures pad with blanks (or leave pages out)
    this.neededSheets = Math.ceil(this.orderedpages.length / this.per_sheet);

    switch (this.format) {
      case 'perfect':
      case 'booklet':
        if (this.format == 'perfect') {
          // Perfect bind is a special case where sig size is 1
          this.sigsize = 1;
        } else {
          // Booklets are a special case where sig size is the total book size
          this.sigsize = Math.ceil(this.orderedpages.length / this.per_sheet);
        }
        // Only generate aggragated file for perfectbound and booklets
        this.print_file = 'aggregated';
      /* falls through */
      case 'standardsig':
      case 'customsig':
        this.book = new Signatures(
          this.orderedpages,
          this.sigsize,
          this.per_sheet,
          this.duplexrotate
        );

        if (this.customsig) {
          this.book.setsigconfig(this.signatureconfig);
        } else {
          this.book.createsigconfig();
        }
        this.rearrangedpages = this.book.pagelistdetails;
        break;
      case 'a9_3_3_4':
      case 'a10_6_10s':
      case 'A7_2_16s':
      case '1_3rd':
      case '8_zine':
      case 'a_3_6s':
      case 'a_4_8s':
        this.book = new WackyImposition(
          this.orderedpages,
          this.duplex,
          this.format,
          this.pack_pages
        );
        break;
    }

    console.log('Created pages for : ', this.book);
    const dimensions = calculateDimensions(this);
    const positions = calculateLayout(this);

    return {
      dimensions,
      book: this.book,
      perSheet: this.per_sheet,
      papersize: this.papersize,
      cropbox: this.cropbox,
      managedDoc: this.managedDoc,
      positions,
    };
  }

  /**
   * Imposes the book: returns the preview's PDF, or saves the download.
   * @param {boolean} isPreview - only impose what the preview shows, and save nothing
   * @returns {Promise<{ bytes: Uint8Array, caption: string, title: string } | string>} the preview,
   *   or the downloaded file's name
   */
  async createoutputfiles(isPreview) {
    const previewPdf = await this.buildOutputs(isPreview);
    return isPreview ? this.displayPreview(previewPdf) : this.saveDownload();
  }

  /**
   * Generates the imposed PDFs without touching the page: fills [this.zip] (unless isPreview)
   * and returns the PDF to preview. Used by the interface and by `impose()`.
   * @param {boolean} isPreview - only build what the preview shows
   * @returns {Promise<PDFDocument | null>}
   */
  async buildOutputs(isPreview) {
    let previewPdf = null;

    this.zip = new JSZip();
    this.filename = outputName(this.inputpdf);

    if (
      this.format == 'perfect' ||
      this.format == 'booklet' ||
      this.format == 'standardsig' ||
      this.format == 'customsig'
    ) {
      const signatures = [{}];
      previewPdf = await this.generateClassicFiles(isPreview, signatures);
      if (!isPreview) await this.saveClassicFiles(signatures);
    } else if (this.format == 'a9_3_3_4') {
      previewPdf = await this.buildSheets(this.filename, this.book.a9_3_3_4_builder());
    } else if (this.format == 'a10_6_10s') {
      previewPdf = await this.buildSheets(this.filename, this.book.a10_6_10s_builder());
    } else if (this.format == 'a_4_8s') {
      previewPdf = await this.buildSheets(this.filename, this.book.a_4_8s_builder());
    } else if (this.format == 'a_3_6s') {
      previewPdf = await this.buildSheets(this.filename, this.book.a_3_6s_builder());
    } else if (this.format == 'A7_2_16s') {
      previewPdf = await this.buildSheets(this.filename, this.book.a7_2_16s_builder());
    } else if (this.format == '1_3rd') {
      previewPdf = await this.buildSheets(this.filename, this.book.page_1_3rd_builder());
    } else if (this.format == '8_zine') {
      previewPdf = await this.buildSheets(this.filename, this.book.page_8_zine_builder());
    }
    return previewPdf;
  }

  /**
   * Generates the signatures for a file from the input
   * @param {boolean} isPreview - whether we're generating files for a preview, or to save
   * @param {Object[]} signatures - object to organize the generated signatures on
   * @returns reference to a PDF for preview, or null, depending on isPreview
   */

  async generateClassicFiles(isPreview, signatures) {
    // Only generate the first signature for preview
    const pagesArr = isPreview ? this.rearrangedpages.slice(0, 1) : this.rearrangedpages;
    let previewPdf = null;
    const makeSignatures = async () => {
      // zero-padded so a folder of 10 or more signatures sorts in order
      const pad = (n) => String(n).padStart(String(pagesArr.length).length, '0');
      const tasks = pagesArr.map(async (pages, i) => {
        console.log(pages);
        signatures[i] = {
          name: i18n.t('out_signature', {
            name: this.filename,
            n: pad(i + 1),
            total: pagesArr.length,
          }),
        };
        [signatures[i].front, signatures[i].back] = await this.createSignature({
          pageIndexDetails: pages,
          maxSigCount: pagesArr.length,
        });
      });
      await Promise.all(tasks);
    };
    await makeSignatures();

    // always duplex for preview
    if (this.duplex || isPreview) {
      const duplexSignatures = async () => {
        const tasks = signatures.map(async (sig, i) => {
          signatures[i].duplex = await interleavePages(sig.front, sig.back);
          signatures[i].back = signatures[i].front = null;
        });
        await Promise.all(tasks);
      };
      await duplexSignatures();
      previewPdf = signatures[0].duplex;
    }
    return previewPdf;
  }
  /**
   * Writes the generated files to the zip file, combining them to an aggregate file if necessary
   * @param {Object} signatures
   */
  async saveClassicFiles(signatures) {
    if (this.print_file != 'aggregated') {
      const saveSignatures = async () => {
        const folder = i18n.t('out_signatures_folder');
        const tasks = signatures.map(async (sig) => {
          await this.addSides(`${folder}/${sig.name}`, sig);
        });
        await Promise.all(tasks);
      };
      await saveSignatures();
    }

    if (this.print_file != 'signatures') {
      const saveAggregate = async () => {
        const aggregate = {
          front: !this.duplex ? await PDFDocument.create() : null,
          back: !this.duplex ? await PDFDocument.create() : null,
          duplex: this.duplex ? await PDFDocument.create() : null,
        };
        for (const sig of signatures) {
          // Adding pages to aggregate PDFs has to be done in order, not with promises
          if (aggregate.front) {
            const copiedPages = await aggregate.front.copyPages(
              sig.front,
              sig.front.getPageIndices()
            );
            copiedPages.forEach((page) => aggregate.front.addPage(page));
          }
          if (aggregate.back) {
            const copiedPages = await aggregate.back.copyPages(sig.back, sig.back.getPageIndices());
            copiedPages.forEach((page) => aggregate.back.addPage(page));
          }
          if (aggregate.duplex) {
            const copiedPages = await aggregate.duplex.copyPages(
              sig.duplex,
              sig.duplex.getPageIndices()
            );
            copiedPages.forEach((page) => aggregate.duplex.addPage(page));
          }
        }
        await this.addSides(i18n.t('out_imposed', { name: this.filename }), aggregate);
      };
      await saveAggregate();
    }
  }

  /**
   * The preview's PDF, with what the interface says about it.
   * @param {PDFDocument} previewPdf
   * @returns {Promise<{ bytes: Uint8Array, caption: string, title: string }>}
   */
  async displayPreview(previewPdf) {
    const title = i18n.t('preview_doc_title', { name: this.filename });
    // Set before saving, or the viewer shows the blob's id as the title
    previewPdf.setTitle(title);
    const viewerPrefs = previewPdf.catalog.getOrCreateViewerPreferences();
    viewerPrefs.setHideToolbar(false);
    viewerPrefs.setHideMenubar(false);
    viewerPrefs.setHideWindowUI(false);
    viewerPrefs.setFitWindow(true);
    viewerPrefs.setCenterWindow(true);
    viewerPrefs.setDisplayDocTitle(true);
    return { bytes: await previewPdf.save(), caption: this.previewCaption(), title };
  }

  /** Says which part of the book the preview shows: only the first signature is imposed for it. */
  previewCaption() {
    const signatures = this.book.sigconfig.length;
    if (this.format === 'perfect' && signatures > 1) {
      return i18n.t('preview_first_sheet', { total: signatures });
    }
    if ((this.format === 'standardsig' || this.format === 'customsig') && signatures > 1) {
      return i18n.t('preview_first_signature', { total: signatures });
    }
    // the single-sheet layouts put the backs in a PDF of their own
    if (!this.duplex && this.format in SPECIAL_LAYOUT_LABELS && this.format !== '8_zine') {
      return i18n.t('dl_preview_fronts');
    }
    return i18n.t('preview_whole');
  }

  /**
   * Part of the Classic (non-Wacky) flow. Called by [createsignature].
   *   (conditionally) populates the destPdf and (conditionally) generates the outname PDF
   *
   * @param {Object} config - object /w the following parameters:
   * @param {PageInfo[]} config.pageList : see documentation at top of file
   * @param {boolean} config.back : is 'back' of page  (boolean)
   * @param {number} config.maxSigCount
   * @return reference to the new PDF created
   */
  async writepages(config) {
    const pagelist = config.pageList;
    const back = config.back;
    const maxSigCount = config.maxSigCount;
    const filteredList = [];
    const blankIndices = [];
    pagelist.forEach((pageInfo, i) => {
      if (pageInfo.info != 'b') {
        filteredList.push(pageInfo.info);
      } else {
        blankIndices.push(i);
      }
    });

    const [outPDF, embeddedPages] = await embedPagesInNewPdf(this.managedDoc, filteredList);

    blankIndices.forEach((i) => embeddedPages.splice(i, 0, 'b'));

    let block_start = 0;
    const offset = this.per_sheet / 2;
    let block_end = offset;

    // const alt_folio = this.per_sheet == 4 && back;

    const positions =
      this.alt_layout && !back ? calculateLayout(this) : calculateLayout(this, true);

    while (block_end <= pagelist.length) {
      const sigDetails = config.pageList.slice(block_start, block_end);
      this.draw_block_onto_page({
        outPDF: outPDF,
        embeddedPages: embeddedPages,
        block_start: block_start,
        block_end: block_end,
        sigDetails: sigDetails,
        papersize: this.papersize,
        positions: positions,
        cropmarks: this.cropmarks,
        sigOrderMarks: this.sigOrderMarks,
        pdfEdgeMarks: this.pdfEdgeMarks,
        cutmarks: this.cutmarks,
        back: back,
        maxSigCount: maxSigCount,
        sewingMarks: this.sewingMarks,
      });
      block_start += offset;
      block_end += offset;
    }

    return outPDF;
  }
  /**
   *
   * @param {Object} config - object /w the following parameters:
   * @param {PageInfo[]} config.sigDetails : see documentation at top of file
   * @param {number} config.maxSigCount: Total number of signatures
   * @param {boolean} config.back : is 'back' of page  (boolean)
   * @param {[number, number]} config.papersize : paper size (as [number, number])
   * @param {number} config.block_start: Starting page index
   * @param {number} config.block_end: Ending page index
   * @param {boolean} config.cutmarks: whether to print cutmarks
   * @param {boolean} config.cropmarks: whether to print cropmarks
   * @param {boolean} config.pdfEdgeMarks: whether to print PDF edge marks
   * @param {Position[]} config.positions: list of page positions
   * @param {PDFDocument} [config.outPDF]: PDF to write to, in addition to PDF created w/ `outname` (or null)
   * @param {(PDFEmbeddedPage|string)[]} [config.embeddedPages] : pages already embedded in the `destPdf` to assemble in addition (or null)
   * @param {SewingMarks} config.sewingMarks: config for drawing FrenchMarks
   */

  draw_block_onto_page(config) {
    const sigDetails = config.sigDetails;
    const block_start = config.block_start;
    const block_end = config.block_end;
    const papersize = config.papersize;
    const outPDF = config.outPDF;
    const positions = config.positions;
    const foldmarks = config.cropmarks;
    const sigOrderMarks = config.sigOrderMarks;
    const pdfEdgeMarks = config.pdfEdgeMarks;
    const cutmarks = config.cutmarks;
    const back = config.back;
    const maxSigCount = config.maxSigCount;
    const sewingMarks = config.sewingMarks;

    const block = config.embeddedPages.slice(block_start, block_end);
    const currPage = outPDF.addPage(papersize);
    const cropLines = cutmarks ? drawCropmarks(papersize, this.per_sheet) : [];
    const foldLines = foldmarks
      ? drawFoldlines(back, this.duplexrotate, papersize, this.per_sheet)
      : [];
    const drawLines = [...cropLines, ...foldLines];
    const drawRects = [];
    const drawPoints = [];

    block.forEach((page, i) => {
      if (page == 'b' || page === undefined) {
        // blank page, move on.
      } else if (page instanceof PDFEmbeddedPage) {
        const { y, x, sx, sy, rotation } = positions[i];
        currPage.drawPage(page, {
          y,
          x,
          xScale: sx,
          yScale: sy,
          rotate: degrees(rotation),
        });
      } else {
        console.error('Unexpected type for page: ', page);
      }

      if (sigDetails[i].isSigStart) {
        if (pdfEdgeMarks) {
          drawLines.push(drawSpineMark(true, positions[i], 5));
        }
        if (sigOrderMarks) {
          drawRects.push(drawSigOrderMark(sigDetails[i], positions[i], maxSigCount, 5, 20));
        }
      } else if (sigDetails[i].isSigEnd) {
        if (pdfEdgeMarks) {
          drawLines.push(drawSpineMark(false, positions[i], 5));
        }
      }
      const sewingMarkPoints = sewingMarks.isEnabled
        ? drawSewingMarks(
            sigDetails[i],
            positions[i],
            sewingMarks.sewingMarkLocation,
            sewingMarks.amount,
            sewingMarks.marginPt,
            sewingMarks.tapeWidthPt
          )
        : [];
      drawPoints.push(...sewingMarkPoints);
    });

    drawLines.forEach((line) => {
      currPage.drawLine(line);
    });
    drawRects.forEach((rect) => {
      currPage.drawRectangle(rect);
    });

    drawPoints.forEach((point) => {
      currPage.drawCircle(point);
    });
  }

  /**
   * PDF builder base function for Classic (non-Wacky) layouts. Called by [createoutputfiles]
   * Generates a single signature  (or is it just a single sheet? -- comments left long after coding)
   * TODO : re-examine this logic and clean up this comment. What is going on??
   *
   * @param {Object} config
   * @param {number} config.maxSigCount
   * @param {PageInfo[][]} config.pageIndexDetails : a nested list of objects.
   */
  async createSignature(config) {
    const pages = config.pageIndexDetails;
    const tasks = [
      this.writepages({
        pageList: pages[0],
        back: false,
        maxSigCount: config.maxSigCount,
      }),
      this.writepages({
        pageList: pages[1],
        back: true,
        maxSigCount: config.maxSigCount,
      }),
    ];
    const [pdfFront, pdfBack] = await Promise.all(tasks);

    return [pdfFront, pdfBack];
  }

  /**
   * Adds a PDF to the download, titled after its file and noting the settings that made it,
   * so a PDF downloaded on its own still says how to make it again.
   * @param {string} path - file path in the .zip, without the extension
   * @param {PDFDocument} pdf
   */
  async addPdf(path, pdf) {
    pdf.setTitle(path.split('/').pop());
    pdf.setCreator('Miolo');
    // outside a browser (e.g. impose()) there is no settings link to note
    const link = globalThis.location?.href;
    if (link) pdf.setSubject(`${i18n.t('out_settings_link')} ${link}`);
    this.zip.file(`${path}.pdf`, await pdf.save());
    this.filelist.push(`${path}.pdf`);
  }

  /**
   * Adds one file for duplex printing, or a front and a back file to print in two passes.
   * @param {string} path - file path in the .zip, without the extension
   * @param {{ duplex?: PDFDocument, front?: PDFDocument, back?: PDFDocument }} sides
   */
  async addSides(path, { duplex, front, back }) {
    if (duplex) await this.addPdf(path, duplex);
    if (front) await this.addPdf(`${path} - ${i18n.t('out_front')}`, front);
    if (back) await this.addPdf(`${path} - ${i18n.t('out_back')}`, back);
  }

  bundleSettings() {
    const json = JSON.stringify(loadConfiguration(), null, 2);
    const settings = `${i18n.t('out_settings_link')}\n${window.location.href}\n\n${json}`;
    this.zip.file(`${i18n.t('out_settings_file')}.txt`, settings);
  }

  /**
   * Saves a lone PDF as is, so it opens straight away; several files go in a .zip with the settings.
   * @returns {Promise<string>} the downloaded file's name
   */
  async saveDownload() {
    const pdfs = this.zip.file(/\.pdf$/);
    const single = makesSinglePdf({
      sigFormat: this.format,
      printFile: this.print_file,
      printerType: this.duplex ? 'duplex' : 'single',
    });
    if (pdfs.length === 1 && single) {
      const bytes = await pdfs[0].async('uint8array');
      saveAs(new Blob([bytes], { type: 'application/pdf' }), pdfs[0].name);
      return pdfs[0].name;
    }
    this.bundleSettings();
    const blob = await this.zip.generateAsync({ type: 'blob' });
    const name = `${i18n.t('out_zip', { name: this.filename })}.zip`;
    saveAs(blob, name);
    return name;
  }

  /**
   * @typedef Sheet
   * @type {object}
   * @property {string} num - page number from original doc
   * @property {boolean} isBlank - true renders it blank-- will override any `num` included,
   * @property {boolean} vFlip - true if rendered upside down (180 rotation)
   */

  /**
   * @callback LineMaker
   */

  /**
   * @callback SheetMaker
   * @param {number} pageCount
   * @returns {Sheet[]}
   */

  /**
   * @param {string} id - base for the final PDF name
   * @param {Object} builder
   * @param {SheetMaker} builder.sheetMaker: function that takes the page count as a param and returns an array of sheets
   * @param {LineMaker} builder.lineMaker: function that makes a function that generates trim lines for the PDF
   * @param {boolean} builder.isLandscape: true if we need to have largest dimension be width
   * @param {boolean} builder.isPacked: boolean - true if white spaces goes on the outside, false if white space goes everywhere (non-binding edge)
   */
  async buildSheets(id, builder) {
    const lineMaker = builder.lineMaker();
    const outPDF = await PDFDocument.create();
    const outPDF_back = await PDFDocument.create();

    for (const { front, back } of singleSheetSides(this, builder)) {
      await this.write_single_page(outPDF, front, lineMaker);
      if (back) await this.write_single_page(this.duplex ? outPDF : outPDF_back, back, lineMaker);
      // printing in two passes, page n of both files has to be the same sheet
      else if (!this.duplex) outPDF_back.addPage(front.placed.paper);
    }
    const onePass = printsInOnePass({
      sigFormat: this.format,
      printerType: this.duplex ? 'duplex' : 'single',
    });
    await this.addSides(
      `${id} - ${i18n.t(SPECIAL_LAYOUT_LABELS[this.format])}`,
      onePass ? { duplex: outPDF } : { front: outPDF, back: outPDF_back }
    );
    console.log('buildSheets complete');
    return outPDF;
  }

  /**
   * Adds one side of a single-sheet layout to a document.
   * @param {PDFDocument} outPDF
   * @param {import('./utils/singleSheet.js').SingleSide} side
   * @param {LineMaker} lineMaker - makes the cut and fold lines, as pdf-lib's drawLine() takes them
   */
  async write_single_page(outPDF, { placed, isFront }, lineMaker) {
    const printed = placed.pages.filter((page) => page.index !== null);
    const embeddedPages = await outPDF.embedPdf(
      this.managedDoc,
      printed.map((page) => page.index)
    );
    const curPage = outPDF.addPage(placed.paper);
    const [width, height] = placed.size;
    printed.forEach(({ x, y, rotation }, i) => {
      curPage.drawPage(embeddedPages[i], { x, y, width, height, rotate: degrees(rotation) });
    });
    singleSheetLines(this, placed, isFront, lineMaker).forEach((line) => {
      curPage.drawLine(line);
    });
  }
}
