import {
  degrees,
  LineCapStyle,
  PDFDocument,
  PDFFont,
  PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';

export type EditToolMode =
  | 'select'
  | 'text'
  | 'highlight'
  | 'whiteout'
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'arrow'
  | 'draw'
  | 'image';

export type FontFamily = 'Helvetica' | 'TimesRoman' | 'Courier';
export type FontStyle = 'regular' | 'bold' | 'italic';

export interface BaseAnnotation {
  id: string;
  pageNum: number; // 1-indexed
  opacity: number; // 0.05 - 1.0
}

export interface TextAnnotation extends BaseAnnotation {
  type: 'text';
  x: number; // normalized 0..1 from visual left
  y: number; // normalized 0..1 from visual top
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  text: string;
  fontFamily: FontFamily;
  fontStyle: FontStyle;
  fontSize: number; // in PDF pt
  colorHex: string;
  bgColorHex: string | null; // null = transparan
  sourceBlockId?: string; // ID blok teks asli PDF jika menyunting teks bawaan
}

export interface HighlightAnnotation extends BaseAnnotation {
  type: 'highlight';
  x: number;
  y: number;
  width: number;
  height: number;
  colorHex: string;
}

export interface ShapeAnnotation extends BaseAnnotation {
  type: 'shape';
  shapeKind: 'rectangle' | 'ellipse' | 'whiteout';
  x: number;
  y: number;
  width: number;
  height: number;
  strokeColorHex: string;
  fillColorHex: string | null;
  strokeWidth: number; // in PDF pt
}

export interface LineAnnotation extends BaseAnnotation {
  type: 'line';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hasArrow: boolean;
  colorHex: string;
  strokeWidth: number; // in PDF pt
}

export interface DrawAnnotation extends BaseAnnotation {
  type: 'draw';
  points: Array<{ x: number; y: number }>; // normalized 0..1 from visual top-left
  colorHex: string;
  strokeWidth: number; // in PDF pt
}

export interface ImageAnnotation extends BaseAnnotation {
  type: 'image';
  x: number;
  y: number;
  width: number;
  height: number;
  previewUrl: string;
  pngBytes: Uint8Array;
  fileName: string;
  originalWidth: number;
  originalHeight: number;
}

export type PdfAnnotation =
  | TextAnnotation
  | HighlightAnnotation
  | ShapeAnnotation
  | LineAnnotation
  | DrawAnnotation
  | ImageAnnotation;

export interface OriginalTextBlock {
  id: string;
  pageNum: number;
  text: string;
  x: number; // normalized 0..1 from visual top-left
  y: number; // normalized 0..1 from visual top-left
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  fontSize: number; // in PDF points
  isBold: boolean;
}

export interface EditPdfPageItem {
  pageNum: number; // 1-indexed
  width: number; // visual PDF points
  height: number; // visual PDF points
  aspectRatio: number;
  previewUrl: string; // crisp high-res preview for canvas editor
  thumbnailUrl: string; // lightweight thumb for strip navigator
  textBlocks: OriginalTextBlock[];
}

export interface InspectEditPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: EditPdfPageItem[];
}

export interface ExportEditPdfResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  appliedAnnotationsCount: number;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Edit PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_diedit.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function hexToRgbNormalized(hex: string) {
  const cleanHex = hex.replace('#', '').trim();
  let r = 0;
  let g = 0;
  let b = 0;
  if (cleanHex.length === 3) {
    r = parseInt(cleanHex[0] + cleanHex[0], 16) || 0;
    g = parseInt(cleanHex[1] + cleanHex[1], 16) || 0;
    b = parseInt(cleanHex[2] + cleanHex[2], 16) || 0;
  } else if (cleanHex.length === 6) {
    r = parseInt(cleanHex.slice(0, 2), 16) || 0;
    g = parseInt(cleanHex.slice(2, 4), 16) || 0;
    b = parseInt(cleanHex.slice(4, 6), 16) || 0;
  }
  return rgb(r / 255, g / 255, b / 255);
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
  if (style === 'bold') return StandardFonts.HelveticaBold;
  if (style === 'italic') return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

/**
 * Mengonversi karakter non-WinAnsi agar `StandardFonts` di pdf-lib tidak melempar exception.
 */
export function sanitizeTextForWinAnsi(rawText: string, font: PDFFont): string {
  const mapped = rawText
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/[\u2713\u2714]/g, 'v')
    .replace(/[\u2717\u2718]/g, 'x')
    .replace(/\u2022/g, '*');

  let result = '';
  for (const ch of mapped) {
    if (ch === '\n' || ch === '\t') {
      result += ch === '\t' ? '  ' : '\n';
      continue;
    }
    try {
      font.encodeText(ch);
      result += ch;
    } catch {
      // Abaikan atau ganti karakter yang tidak didukung font standar WinAnsi
      result += '?';
    }
  }
  return result;
}

export async function fileToPngBytes(file: File): Promise<{
  pngBytes: Uint8Array;
  width: number;
  height: number;
  previewUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Gagal menginisialisasi kanvas gambar.'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        const base64 = dataUrl.split(',')[1];
        const binaryStr = atob(base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }
        resolve({
          pngBytes: bytes,
          width: canvas.width,
          height: canvas.height,
          previewUrl: dataUrl,
        });
      };
      img.onerror = () => reject(new Error('Gagal memuat berkas gambar yang dipilih.'));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Mengonversi titik koordinat visual (origin kiri-bawah, dalam PDF points)
 * ke koordinat ruang fisik PDF dengan memperhitungkan CropBox dan rotasi halaman.
 */
export function visualPointToPdfPoint(
  box: { x: number; y: number; width: number; height: number },
  pageRotation: number,
  vx: number,
  vy: number
): { x: number; y: number } {
  const { width: boxWidth, height: boxHeight } = box;
  let px = vx;
  let py = vy;

  if (pageRotation === 90) {
    px = boxWidth - vy;
    py = vx;
  } else if (pageRotation === 180) {
    px = boxWidth - vx;
    py = boxHeight - vy;
  } else if (pageRotation === 270) {
    px = vy;
    py = boxHeight - vx;
  }

  return {
    x: box.x + px,
    y: box.y + py,
  };
}

export async function inspectPdfForEdit(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectEditPdfResult> {
  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();

  // Safe buffer clone agar PDF.js tidak memutus ArrayBuffer sumber
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(fileBuffer.slice(0)),
    cMapUrl: `${window.location.origin}/cmaps/`,
    cMapPacked: true,
  });

  const pdf = await loadingTask.promise;
  const totalPages = pdf.numPages;
  const pages: EditPdfPageItem[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });

    // Render pratinjau resolusi tinggi agar teks tajam di kanvas editor
    const targetPreviewWidth = 1050;
    const previewScale = Math.min(2.4, targetPreviewWidth / Math.max(initialViewport.width, 1));
    const previewViewport = page.getViewport({ scale: previewScale });

    const previewCanvas = document.createElement('canvas');
    const previewCtx = previewCanvas.getContext('2d');
    previewCanvas.width = Math.floor(previewViewport.width);
    previewCanvas.height = Math.floor(previewViewport.height);

    if (previewCtx) {
      previewCtx.fillStyle = '#FFFFFF';
      previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);
      await page.render({
        canvas: previewCanvas,
        canvasContext: previewCtx,
        viewport: previewViewport,
      }).promise;
    }

    const previewUrl = previewCanvas.toDataURL('image/jpeg', 0.9);

    // Buat thumbnail ringan untuk strip navigasi bawah
    const thumbCanvas = document.createElement('canvas');
    const thumbCtx = thumbCanvas.getContext('2d');
    const thumbWidth = 180;
    const thumbHeight = Math.max(
      1,
      Math.round((thumbWidth * previewCanvas.height) / Math.max(previewCanvas.width, 1))
    );
    thumbCanvas.width = thumbWidth;
    thumbCanvas.height = thumbHeight;
    if (thumbCtx) {
      thumbCtx.drawImage(previewCanvas, 0, 0, thumbWidth, thumbHeight);
    }
    const thumbnailUrl = thumbCanvas.toDataURL('image/jpeg', 0.78);

    // Ekstrak blok baris teks asli dari PDF agar bisa diklik & disunting langsung di atas dokumen
    const textBlocks: OriginalTextBlock[] = [];
    try {
      const textContent = await page.getTextContent();
      const rawRuns: Array<{
        str: string;
        vx: number;
        vy: number;
        w: number;
        fontSize: number;
        isBold: boolean;
      }> = [];

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
        const m = pdfjs.Util.transform(initialViewport.transform, rawItem.transform);
        const fontSize = Math.max(
          8,
          Math.min(72, Math.hypot(rawItem.transform[2], rawItem.transform[3]) || rawItem.height || 11)
        );
        const vx = m[4];
        const vy = m[5]; // baseline in visual coords (0 = top)
        const w = Math.max(rawItem.width || fontSize * 0.5, 4);
        const styleInfo = textContent.styles?.[rawItem.fontName];
        const fontFamilyHint = `${rawItem.fontName || ''} ${styleInfo?.fontFamily || ''}`.toLowerCase();
        const isBold = fontFamilyHint.includes('bold') || fontFamilyHint.includes('black');

        rawRuns.push({
          str: rawItem.str,
          vx,
          vy,
          w,
          fontSize,
          isBold,
        });
      }

      rawRuns.sort((a, b) => (Math.abs(a.vy - b.vy) < 4 ? a.vx - b.vx : a.vy - b.vy));

      let currentLine: typeof rawRuns = [];
      const flushLine = () => {
        if (currentLine.length === 0) return;
        currentLine.sort((a, b) => a.vx - b.vx);
        let combinedText = '';
        let prevEnd = currentLine[0].vx;
        for (let rIdx = 0; rIdx < currentLine.length; rIdx++) {
          const run = currentLine[rIdx];
          if (rIdx > 0 && run.vx - prevEnd > run.fontSize * 0.25 && !combinedText.endsWith(' ') && !run.str.startsWith(' ')) {
            combinedText += ' ';
          }
          combinedText += run.str;
          prevEnd = run.vx + run.w;
        }
        const trimmed = combinedText.trim();
        if (trimmed) {
          const minX = Math.min(...currentLine.map((r) => r.vx));
          const maxX = Math.max(...currentLine.map((r) => r.vx + r.w));
          const avgFontSize =
            currentLine.reduce((sum, r) => sum + r.fontSize, 0) / currentLine.length;
          const baseY = Math.min(...currentLine.map((r) => r.vy));
          const vTop = Math.max(0, baseY - avgFontSize * 0.92);
          const vH = avgFontSize * 1.38;
          const vW = Math.max(maxX - minX + 6, avgFontSize);

          textBlocks.push({
            id: `orig_${i}_${textBlocks.length}`,
            pageNum: i,
            text: trimmed,
            x: Math.max(0, Math.min(0.98, minX / Math.max(initialViewport.width, 1))),
            y: Math.max(0, Math.min(0.98, vTop / Math.max(initialViewport.height, 1))),
            width: Math.max(0.03, Math.min(1, vW / Math.max(initialViewport.width, 1))),
            height: Math.max(0.018, Math.min(0.4, vH / Math.max(initialViewport.height, 1))),
            fontSize: Math.round(avgFontSize * 10) / 10,
            isBold: currentLine.some((r) => r.isBold),
          });
        }
        currentLine = [];
      };

      for (const run of rawRuns) {
        if (currentLine.length === 0) {
          currentLine.push(run);
          continue;
        }
        const ref = currentLine[0];
        const last = currentLine[currentLine.length - 1];
        const sameBaseline = Math.abs(run.vy - ref.vy) <= Math.max(4, ref.fontSize * 0.45);
        const closeHoriz = run.vx - (last.vx + last.w) <= ref.fontSize * 3.5;
        if (sameBaseline && closeHoriz) {
          currentLine.push(run);
        } else {
          flushLine();
          currentLine.push(run);
        }
      }
      flushLine();
    } catch (textErr) {
      console.warn(`Ekstraksi teks halaman ${i} dilewati:`, textErr);
    }

    pages.push({
      pageNum: i,
      width: Math.round(initialViewport.width * 100) / 100,
      height: Math.round(initialViewport.height * 100) / 100,
      aspectRatio: initialViewport.width / Math.max(initialViewport.height, 1),
      previewUrl,
      thumbnailUrl,
      textBlocks,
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

export async function executeEditPdf(
  file: File,
  annotations: PdfAnnotation[],
  onProgress?: (current: number, total: number) => void
): Promise<ExportEditPdfResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
    ignoreEncryption: true,
  });

  const totalPages = pdfDoc.getPageCount();
  const fontCache = new Map<StandardFonts, PDFFont>();
  const imageCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();

  const getEmbeddedFont = async (family: FontFamily, style: FontStyle): Promise<PDFFont> => {
    const stdFont = resolveStandardFont(family, style);
    const cached = fontCache.get(stdFont);
    if (cached) return cached;
    const embedded = await pdfDoc.embedFont(stdFont);
    fontCache.set(stdFont, embedded);
    return embedded;
  };

  // Kelompokkan anotasi per halaman
  const byPage = new Map<number, PdfAnnotation[]>();
  for (const ann of annotations) {
    const list = byPage.get(ann.pageNum) || [];
    list.push(ann);
    byPage.set(ann.pageNum, list);
  }

  const totalAnns = annotations.length;
  let processedAnns = 0;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const pageAnns = byPage.get(pageNum);
    if (!pageAnns || pageAnns.length === 0) continue;

    const page: PDFPage = pdfDoc.getPage(pageNum - 1);
    const pageRotation = (page.getRotation().angle % 360 + 360) % 360;
    const box = page.getCropBox() ||
      page.getMediaBox() || {
        x: 0,
        y: 0,
        width: page.getWidth(),
        height: page.getHeight(),
      };

    const vWidth = pageRotation === 90 || pageRotation === 270 ? box.height : box.width;
    const vHeight = pageRotation === 90 || pageRotation === 270 ? box.width : box.height;

    for (const ann of pageAnns) {
      if (ann.type === 'highlight') {
        const vw = ann.width * vWidth;
        const vh = ann.height * vHeight;
        const vx = ann.x * vWidth;
        const vy = (1 - (ann.y + ann.height)) * vHeight;
        const pt = visualPointToPdfPoint(box, pageRotation, vx, vy);

        page.drawRectangle({
          x: pt.x,
          y: pt.y,
          width: vw,
          height: vh,
          color: hexToRgbNormalized(ann.colorHex),
          opacity: Math.max(0.05, Math.min(1, ann.opacity)),
          rotate: degrees(pageRotation),
        });
      } else if (ann.type === 'shape') {
        const vw = ann.width * vWidth;
        const vh = ann.height * vHeight;
        const opacity = Math.max(0.05, Math.min(1, ann.opacity));

        if (ann.shapeKind === 'ellipse') {
          const vcx = (ann.x + ann.width / 2) * vWidth;
          const vcy = (1 - (ann.y + ann.height / 2)) * vHeight;
          const centerPt = visualPointToPdfPoint(box, pageRotation, vcx, vcy);
          const xScale = pageRotation === 90 || pageRotation === 270 ? vh / 2 : vw / 2;
          const yScale = pageRotation === 90 || pageRotation === 270 ? vw / 2 : vh / 2;

          page.drawEllipse({
            x: centerPt.x,
            y: centerPt.y,
            xScale,
            yScale,
            color: ann.fillColorHex ? hexToRgbNormalized(ann.fillColorHex) : undefined,
            opacity: ann.fillColorHex ? opacity : undefined,
            borderColor:
              ann.strokeWidth > 0 ? hexToRgbNormalized(ann.strokeColorHex) : undefined,
            borderWidth: ann.strokeWidth > 0 ? ann.strokeWidth : undefined,
            borderOpacity: ann.strokeWidth > 0 ? opacity : undefined,
          });
        } else {
          // rectangle atau whiteout
          const vx = ann.x * vWidth;
          const vy = (1 - (ann.y + ann.height)) * vHeight;
          const pt = visualPointToPdfPoint(box, pageRotation, vx, vy);

          page.drawRectangle({
            x: pt.x,
            y: pt.y,
            width: vw,
            height: vh,
            color: ann.fillColorHex ? hexToRgbNormalized(ann.fillColorHex) : undefined,
            opacity: ann.fillColorHex ? opacity : undefined,
            borderColor:
              ann.strokeWidth > 0 && ann.shapeKind !== 'whiteout'
                ? hexToRgbNormalized(ann.strokeColorHex)
                : undefined,
            borderWidth:
              ann.strokeWidth > 0 && ann.shapeKind !== 'whiteout' ? ann.strokeWidth : undefined,
            borderOpacity:
              ann.strokeWidth > 0 && ann.shapeKind !== 'whiteout' ? opacity : undefined,
            rotate: degrees(pageRotation),
          });
        }
      } else if (ann.type === 'line') {
        const vx1 = ann.x1 * vWidth;
        const vy1 = (1 - ann.y1) * vHeight;
        const vx2 = ann.x2 * vWidth;
        const vy2 = (1 - ann.y2) * vHeight;

        const p1 = visualPointToPdfPoint(box, pageRotation, vx1, vy1);
        const p2 = visualPointToPdfPoint(box, pageRotation, vx2, vy2);
        const lineColor = hexToRgbNormalized(ann.colorHex);
        const opacity = Math.max(0.05, Math.min(1, ann.opacity));

        page.drawLine({
          start: p1,
          end: p2,
          thickness: ann.strokeWidth,
          color: lineColor,
          opacity,
          lineCap: LineCapStyle.Round,
        });

        if (ann.hasArrow) {
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const len = Math.hypot(dx, dy);
          if (len > 2) {
            const angle = Math.atan2(dy, dx);
            const headLen = Math.max(8, ann.strokeWidth * 3.8);
            const wingAngle = Math.PI / 6; // 30 derajat

            const leftWing = {
              x: p2.x - headLen * Math.cos(angle - wingAngle),
              y: p2.y - headLen * Math.sin(angle - wingAngle),
            };
            const rightWing = {
              x: p2.x - headLen * Math.cos(angle + wingAngle),
              y: p2.y - headLen * Math.sin(angle + wingAngle),
            };

            page.drawLine({
              start: p2,
              end: leftWing,
              thickness: ann.strokeWidth,
              color: lineColor,
              opacity,
              lineCap: LineCapStyle.Round,
            });
            page.drawLine({
              start: p2,
              end: rightWing,
              thickness: ann.strokeWidth,
              color: lineColor,
              opacity,
              lineCap: LineCapStyle.Round,
            });
          }
        }
      } else if (ann.type === 'draw') {
        if (ann.points.length >= 2) {
          const drawColor = hexToRgbNormalized(ann.colorHex);
          const opacity = Math.max(0.05, Math.min(1, ann.opacity));

          for (let i = 0; i < ann.points.length - 1; i++) {
            const pA = ann.points[i];
            const pB = ann.points[i + 1];
            const pdfA = visualPointToPdfPoint(
              box,
              pageRotation,
              pA.x * vWidth,
              (1 - pA.y) * vHeight
            );
            const pdfB = visualPointToPdfPoint(
              box,
              pageRotation,
              pB.x * vWidth,
              (1 - pB.y) * vHeight
            );

            page.drawLine({
              start: pdfA,
              end: pdfB,
              thickness: ann.strokeWidth,
              color: drawColor,
              opacity,
              lineCap: LineCapStyle.Round,
            });
          }
        }
      } else if (ann.type === 'text') {
        const opacity = Math.max(0.05, Math.min(1, ann.opacity));
        const vw = ann.width * vWidth;
        const vh = ann.height * vHeight;
        const pad = ann.bgColorHex ? 4 : 2;

        // Gambar latar belakang kotak teks jika dipilih
        if (ann.bgColorHex) {
          const rectVx = ann.x * vWidth;
          const rectVy = (1 - (ann.y + ann.height)) * vHeight;
          const rectPt = visualPointToPdfPoint(box, pageRotation, rectVx, rectVy);
          page.drawRectangle({
            x: rectPt.x,
            y: rectPt.y,
            width: vw,
            height: vh,
            color: hexToRgbNormalized(ann.bgColorHex),
            opacity,
            rotate: degrees(pageRotation),
          });
        }

        const font = await getEmbeddedFont(ann.fontFamily, ann.fontStyle);
        const safeText = sanitizeTextForWinAnsi(ann.text || '', font);

        if (safeText.trim().length > 0) {
          const vxText = ann.x * vWidth + pad;
          const vyBaseline = (1 - ann.y) * vHeight - pad - ann.fontSize * 0.85;
          const textPt = visualPointToPdfPoint(box, pageRotation, vxText, vyBaseline);

          page.drawText(safeText, {
            x: textPt.x,
            y: textPt.y,
            size: ann.fontSize,
            lineHeight: ann.fontSize * 1.25,
            maxWidth: Math.max(20, vw - pad * 2),
            font,
            color: hexToRgbNormalized(ann.colorHex),
            opacity,
            rotate: degrees(pageRotation),
          });
        }
      } else if (ann.type === 'image') {
        let embeddedImg = imageCache.get(ann.id);
        if (!embeddedImg) {
          embeddedImg = await pdfDoc.embedPng(ann.pngBytes);
          imageCache.set(ann.id, embeddedImg);
        }

        const vw = ann.width * vWidth;
        const vh = ann.height * vHeight;
        const vx = ann.x * vWidth;
        const vy = (1 - (ann.y + ann.height)) * vHeight;
        const pt = visualPointToPdfPoint(box, pageRotation, vx, vy);

        page.drawImage(embeddedImg, {
          x: pt.x,
          y: pt.y,
          width: vw,
          height: vh,
          opacity: Math.max(0.05, Math.min(1, ann.opacity)),
          rotate: degrees(pageRotation),
        });
      }

      processedAnns += 1;
      onProgress?.(processedAnns, totalAnns);
    }
  }

  const modifiedBytes = await pdfDoc.save();
  const blob = new Blob([modifiedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBaseName = stripPdfExtension(file.name);
  const outputFileName = sanitizePdfFilename(`${rawBaseName}_diedit.pdf`);

  return {
    blob,
    fileName: outputFileName,
    fileSize: blob.size,
    totalPages,
    appliedAnnotationsCount: totalAnns,
  };
}
