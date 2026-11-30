import {
  degrees,
  PDFDocument,
  PDFFont,
  PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';

export type PageNumberPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type PageNumberFormat =
  | 'only-number'
  | 'page-n'
  | 'page-n-of-total'
  | 'n-slash-total'
  | 'custom';

export type NumberingStyle =
  | 'numbers'
  | 'roman-lower'
  | 'roman-upper'
  | 'alpha-lower'
  | 'alpha-upper';

export type FontFamily = 'Helvetica' | 'TimesRoman' | 'Courier';

export type FontStyle = 'regular' | 'bold' | 'italic';

export type PageRangeMode = 'all' | 'skip-first' | 'custom';

export type TotalCountMode = 'document' | 'numbered';

export interface PageNumberOptions {
  position: PageNumberPosition;
  format: PageNumberFormat;
  customFormat: string;
  numberingStyle: NumberingStyle;
  rangeMode: PageRangeMode;
  customRangeText: string;
  startNumber: number;
  totalCountMode: TotalCountMode;
  fontFamily: FontFamily;
  fontStyle: FontStyle;
  fontSize: number;
  colorHex: string;
  marginPt: number;
}

export interface NumberPageThumbnailItem {
  pageNum: number; // 1-indexed
  width: number;
  height: number;
  aspectRatio: number;
  thumbnailUrl: string;
}

export interface InspectPdfForNumberingResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: NumberPageThumbnailItem[];
}

export interface AddPageNumbersResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  numberedPagesCount: number;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Nomor Halaman hanya dapat dijalankan di lingkungan peramban (browser).');
  }

  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('pdfjs-dist').then((pdfjs) => {
      if (typeof window !== 'undefined') {
        const workerUrl = `${window.location.origin}/pdf.worker.min.mjs`;
        pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjs;
    });
  }

  return pdfjsLibPromise;
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(Math.abs(bytes)) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(dm))} ${sizes[i]}`;
}

export function stripPdfExtension(fileName: string): string {
  return fileName.replace(/\.pdf$/i, '');
}

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_bernomor.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function toRoman(num: number, uppercase = true): string {
  if (num <= 0) return String(num);
  const lookup: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let roman = '';
  let n = num;
  for (const [val, sym] of lookup) {
    while (n >= val) {
      roman += sym;
      n -= val;
    }
  }
  return uppercase ? roman : roman.toLowerCase();
}

export function toAlpha(num: number, uppercase = true): string {
  if (num <= 0) return String(num);
  let res = '';
  let n = num;
  while (n > 0) {
    const rem = (n - 1) % 26;
    res = String.fromCharCode((uppercase ? 65 : 97) + rem) + res;
    n = Math.floor((n - 1) / 26);
  }
  return res;
}

export function formatNumberString(num: number, style: NumberingStyle): string {
  switch (style) {
    case 'roman-lower':
      return toRoman(num, false);
    case 'roman-upper':
      return toRoman(num, true);
    case 'alpha-lower':
      return toAlpha(num, false);
    case 'alpha-upper':
      return toAlpha(num, true);
    case 'numbers':
    default:
      return String(num);
  }
}

export function parsePageRange(rangeStr: string, totalPages: number): Set<number> {
  const result = new Set<number>();
  if (!rangeStr.trim()) return result;

  const parts = rangeStr.split(/[,;\s]+/);
  for (const part of parts) {
    if (!part) continue;
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-');
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      if (!isNaN(start) && !isNaN(end)) {
        const from = Math.max(1, Math.min(start, end));
        const to = Math.min(totalPages, Math.max(start, end));
        for (let i = from; i <= to; i++) {
          result.add(i);
        }
      }
    } else {
      const val = parseInt(part, 10);
      if (!isNaN(val) && val >= 1 && val <= totalPages) {
        result.add(val);
      }
    }
  }
  return result;
}

export function formatPageNumberText(
  numVal: number,
  totalNumbered: number,
  totalDocPages: number,
  options: PageNumberOptions
): string {
  const numStr = formatNumberString(numVal, options.numberingStyle);
  const totalVal =
    options.totalCountMode === 'numbered'
      ? formatNumberString(totalNumbered, options.numberingStyle)
      : formatNumberString(totalDocPages, options.numberingStyle);

  switch (options.format) {
    case 'only-number':
      return numStr;
    case 'page-n':
      return `Halaman ${numStr}`;
    case 'page-n-of-total':
      return `Halaman ${numStr} dari ${totalVal}`;
    case 'n-slash-total':
      return `${numStr} / ${totalVal}`;
    case 'custom': {
      const template = options.customFormat || '{n}';
      return template
        .replace(/\{n\}/g, numStr)
        .replace(/\{total\}/g, totalVal);
    }
    default:
      return numStr;
  }
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const cleanHex = hex.replace('#', '').trim();
  if (cleanHex.length === 3) {
    return {
      r: parseInt(cleanHex[0] + cleanHex[0], 16) || 0,
      g: parseInt(cleanHex[1] + cleanHex[1], 16) || 0,
      b: parseInt(cleanHex[2] + cleanHex[2], 16) || 0,
    };
  }
  if (cleanHex.length === 6) {
    return {
      r: parseInt(cleanHex.slice(0, 2), 16) || 0,
      g: parseInt(cleanHex.slice(2, 4), 16) || 0,
      b: parseInt(cleanHex.slice(4, 6), 16) || 0,
    };
  }
  return { r: 0, g: 0, b: 0 };
}

export function resolveStandardFont(
  family: FontFamily,
  style: FontStyle
): StandardFonts {
  if (family === 'TimesRoman') {
    if (style === 'bold') return StandardFonts.TimesRomanBold;
    if (style === 'italic') return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (family === 'Courier') {
    if (style === 'bold') return StandardFonts.CourierBold;
    if (style === 'italic') return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  // Helvetica (default)
  if (style === 'bold') return StandardFonts.HelveticaBold;
  if (style === 'italic') return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

export function getDrawParams(
  page: PDFPage,
  visualPos: PageNumberPosition,
  text: string,
  font: PDFFont,
  fontSize: number,
  marginPt: number
): { x: number; y: number; rotate: ReturnType<typeof degrees> } {
  const rotation = (page.getRotation().angle % 360 + 360) % 360;
  const cropBox = page.getCropBox() || page.getMediaBox();
  const boxX = cropBox ? cropBox.x : 0;
  const boxY = cropBox ? cropBox.y : 0;
  const boxWidth = cropBox ? cropBox.width : page.getWidth();
  const boxHeight = cropBox ? cropBox.height : page.getHeight();

  const vWidth = rotation === 90 || rotation === 270 ? boxHeight : boxWidth;
  const vHeight = rotation === 90 || rotation === 270 ? boxWidth : boxHeight;
  const tw = font.widthOfTextAtSize(text, fontSize);
  const th = font.heightAtSize(fontSize);

  let vx = 0;
  let vy = 0;

  switch (visualPos) {
    case 'top-left':
      vx = marginPt;
      vy = vHeight - marginPt - th;
      break;
    case 'top-center':
      vx = (vWidth - tw) / 2;
      vy = vHeight - marginPt - th;
      break;
    case 'top-right':
      vx = vWidth - marginPt - tw;
      vy = vHeight - marginPt - th;
      break;
    case 'bottom-left':
      vx = marginPt;
      vy = marginPt;
      break;
    case 'bottom-center':
      vx = (vWidth - tw) / 2;
      vy = marginPt;
      break;
    case 'bottom-right':
      vx = vWidth - marginPt - tw;
      vy = marginPt;
      break;
  }

  let x = 0;
  let y = 0;
  let rotateAngle = 0;

  if (rotation === 0) {
    x = vx;
    y = vy;
    rotateAngle = 0;
  } else if (rotation === 90) {
    x = boxWidth - vy;
    y = vx;
    rotateAngle = 90;
  } else if (rotation === 180) {
    x = boxWidth - vx;
    y = boxHeight - vy;
    rotateAngle = 180;
  } else if (rotation === 270) {
    x = vy;
    y = boxHeight - vx;
    rotateAngle = 270;
  }

  return {
    x: boxX + x,
    y: boxY + y,
    rotate: degrees(rotateAngle),
  };
}

export async function inspectPdfForNumbering(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectPdfForNumberingResult> {
  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();
  // Safe buffer clone
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(fileBuffer.slice(0)),
    cMapUrl: `${window.location.origin}/cmaps/`,
    cMapPacked: true,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: NumberPageThumbnailItem[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });
    const targetThumbWidth = 320;
    const thumbScale = targetThumbWidth / Math.max(initialViewport.width, 1);
    const viewport = page.getViewport({ scale: thumbScale });

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;
    }

    const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.82);

    pages.push({
      pageNum: i,
      width: Math.round(initialViewport.width),
      height: Math.round(initialViewport.height),
      aspectRatio: initialViewport.width / Math.max(initialViewport.height, 1),
      thumbnailUrl,
    });

    onProgress?.(i, totalPages);
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
  };
}

export async function executeAddPageNumbers(
  file: File,
  options: PageNumberOptions,
  onProgress?: (current: number, total: number) => void
): Promise<AddPageNumbersResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
    ignoreEncryption: true,
  });

  const fontName = resolveStandardFont(options.fontFamily, options.fontStyle);
  const font = await pdfDoc.embedFont(fontName);

  const rgbColor = hexToRgb(options.colorHex);
  const pdfColor = rgb(rgbColor.r / 255, rgbColor.g / 255, rgbColor.b / 255);

  const totalPages = pdfDoc.getPageCount();

  // Tentukan daftar nomor halaman yang akan diberi nomor (1-indexed)
  let pagesToNumber: number[] = [];
  if (options.rangeMode === 'all') {
    pagesToNumber = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (options.rangeMode === 'skip-first') {
    pagesToNumber = Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => i + 2);
  } else if (options.rangeMode === 'custom') {
    const rangeSet = parsePageRange(options.customRangeText, totalPages);
    pagesToNumber = Array.from(rangeSet).sort((a, b) => a - b);
  }

  const totalNumbered = pagesToNumber.length;

  for (let idx = 0; idx < totalNumbered; idx++) {
    const pageNum = pagesToNumber[idx];
    const pageIndex = pageNum - 1;
    const page = pdfDoc.getPage(pageIndex);

    const numValue = options.startNumber + idx;
    const text = formatPageNumberText(numValue, totalNumbered, totalPages, options);

    const params = getDrawParams(
      page,
      options.position,
      text,
      font,
      options.fontSize,
      options.marginPt
    );

    page.drawText(text, {
      x: params.x,
      y: params.y,
      size: options.fontSize,
      font,
      color: pdfColor,
      rotate: params.rotate,
    });

    onProgress?.(idx + 1, totalNumbered);
  }

  const modifiedBytes = await pdfDoc.save();
  const blob = new Blob([modifiedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBaseName = stripPdfExtension(file.name);
  const outputFileName = sanitizePdfFilename(`${rawBaseName}_bernomor.pdf`);

  return {
    blob,
    fileName: outputFileName,
    fileSize: blob.size,
    totalPages,
    numberedPagesCount: totalNumbered,
  };
}
