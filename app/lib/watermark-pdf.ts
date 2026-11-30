import {
  degrees,
  PDFDocument,
  PDFFont,
  PDFImage,
  PDFPage,
  rgb,
  StandardFonts,
} from 'pdf-lib';

export type WatermarkType = 'text' | 'image';

export type WatermarkPlacement = 'single' | 'mosaic';

export type WatermarkPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type FontFamily = 'Helvetica' | 'TimesRoman' | 'Courier';

export type FontStyle = 'regular' | 'bold' | 'italic';

export type PageRangeMode = 'all' | 'skip-first' | 'custom';

export interface WatermarkTextOptions {
  text: string;
  fontFamily: FontFamily;
  fontStyle: FontStyle;
  fontSize: number; // pt, misal 48
  colorHex: string; // misal #94A3B8 atau #E11D48
}

export interface WatermarkImageOptions {
  file: File | null;
  previewUrl: string | null;
  pngBytes: Uint8Array | null;
  originalWidth: number;
  originalHeight: number;
  targetWidthPt: number; // lebar gambar dalam poin PDF, misal 220
}

export interface WatermarkOptions {
  type: WatermarkType;
  placement: WatermarkPlacement;
  position: WatermarkPosition;
  rotation: number; // derajat, misal 45
  opacity: number; // 0.05 - 1.0, misal 0.25
  textOptions: WatermarkTextOptions;
  imageOptions: WatermarkImageOptions;
  rangeMode: PageRangeMode;
  customRangeText: string;
}

export interface WatermarkPageThumbnailItem {
  pageNum: number; // 1-indexed
  width: number;
  height: number;
  aspectRatio: number;
  thumbnailUrl: string;
}

export interface InspectPdfForWatermarkResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: WatermarkPageThumbnailItem[];
}

export interface AddWatermarkResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  watermarkedPagesCount: number;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Watermark PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_watermark.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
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
  return { r: 148, g: 163, b: 184 }; // Default slate-400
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
          reject(new Error('Gagal menginisialisasi kanvas gambar untuk konversi.'));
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

export function getWatermarkDrawParams(
  page: PDFPage,
  vcx: number,
  vcy: number,
  w: number,
  h: number,
  userAngle: number
): { x: number; y: number; rotate: ReturnType<typeof degrees> } {
  const pageRotation = (page.getRotation().angle % 360 + 360) % 360;
  const cropBox = page.getCropBox() || page.getMediaBox();
  const boxX = cropBox ? cropBox.x : 0;
  const boxY = cropBox ? cropBox.y : 0;
  const boxWidth = cropBox ? cropBox.width : page.getWidth();
  const boxHeight = cropBox ? cropBox.height : page.getHeight();

  let pcx = vcx;
  let pcy = vcy;

  if (pageRotation === 90) {
    pcx = boxWidth - vcy;
    pcy = vcx;
  } else if (pageRotation === 180) {
    pcx = boxWidth - vcx;
    pcy = boxHeight - vcy;
  } else if (pageRotation === 270) {
    pcx = vcy;
    pcy = boxHeight - vcx;
  }

  const pdfAngle = (userAngle + pageRotation) % 360;
  const theta = (pdfAngle * Math.PI) / 180;
  const center_offset_x = (w / 2) * Math.cos(theta) - (h / 2) * Math.sin(theta);
  const center_offset_y = (w / 2) * Math.sin(theta) + (h / 2) * Math.cos(theta);

  const x = boxX + (pcx - center_offset_x);
  const y = boxY + (pcy - center_offset_y);

  return { x, y, rotate: degrees(pdfAngle) };
}

export function getVisualCenter(
  position: WatermarkPosition,
  vWidth: number,
  vHeight: number,
  w: number,
  h: number
): { vcx: number; vcy: number } {
  const margin = Math.min(vWidth, vHeight) * 0.08;

  switch (position) {
    case 'top-left':
      return { vcx: margin + w / 2, vcy: vHeight - margin - h / 2 };
    case 'top-center':
      return { vcx: vWidth / 2, vcy: vHeight - margin - h / 2 };
    case 'top-right':
      return { vcx: vWidth - margin - w / 2, vcy: vHeight - margin - h / 2 };
    case 'middle-left':
      return { vcx: margin + w / 2, vcy: vHeight / 2 };
    case 'center':
      return { vcx: vWidth / 2, vcy: vHeight / 2 };
    case 'middle-right':
      return { vcx: vWidth - margin - w / 2, vcy: vHeight / 2 };
    case 'bottom-left':
      return { vcx: margin + w / 2, vcy: margin + h / 2 };
    case 'bottom-center':
      return { vcx: vWidth / 2, vcy: margin + h / 2 };
    case 'bottom-right':
      return { vcx: vWidth - margin - w / 2, vcy: margin + h / 2 };
    default:
      return { vcx: vWidth / 2, vcy: vHeight / 2 };
  }
}

export async function inspectPdfForWatermark(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectPdfForWatermarkResult> {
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
  const pages: WatermarkPageThumbnailItem[] = [];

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

export async function executeAddWatermark(
  file: File,
  options: WatermarkOptions,
  onProgress?: (current: number, total: number) => void
): Promise<AddWatermarkResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
    ignoreEncryption: true,
  });

  const totalPages = pdfDoc.getPageCount();

  // Siapkan Font atau Gambar
  let font: PDFFont | null = null;
  let embeddedImage: PDFImage | null = null;

  if (options.type === 'text') {
    const fontName = resolveStandardFont(
      options.textOptions.fontFamily,
      options.textOptions.fontStyle
    );
    font = await pdfDoc.embedFont(fontName);
  } else if (options.type === 'image' && options.imageOptions.pngBytes) {
    embeddedImage = await pdfDoc.embedPng(options.imageOptions.pngBytes);
  }

  // Tentukan daftar halaman yang diberi watermark (1-indexed)
  let pagesToWatermark: number[] = [];
  if (options.rangeMode === 'all') {
    pagesToWatermark = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (options.rangeMode === 'skip-first') {
    pagesToWatermark = Array.from({ length: Math.max(0, totalPages - 1) }, (_, i) => i + 2);
  } else if (options.rangeMode === 'custom') {
    const rangeSet = parsePageRange(options.customRangeText, totalPages);
    pagesToWatermark = Array.from(rangeSet).sort((a, b) => a - b);
  }

  const totalWatermarked = pagesToWatermark.length;
  const rgbColor = hexToRgb(options.textOptions.colorHex);
  const pdfColor = rgb(rgbColor.r / 255, rgbColor.g / 255, rgbColor.b / 255);

  for (let idx = 0; idx < totalWatermarked; idx++) {
    const pageNum = pagesToWatermark[idx];
    const pageIndex = pageNum - 1;
    const page = pdfDoc.getPage(pageIndex);

    const pageRotation = (page.getRotation().angle % 360 + 360) % 360;
    const cropBox = page.getCropBox() || page.getMediaBox();
    const boxWidth = cropBox ? cropBox.width : page.getWidth();
    const boxHeight = cropBox ? cropBox.height : page.getHeight();

    const vWidth = pageRotation === 90 || pageRotation === 270 ? boxHeight : boxWidth;
    const vHeight = pageRotation === 90 || pageRotation === 270 ? boxWidth : boxHeight;

    // Hitung dimensi objek watermark (lebar & tinggi)
    let itemWidth = 0;
    let itemHeight = 0;

    if (options.type === 'text' && font) {
      const txt = options.textOptions.text || 'WATERMARK';
      itemWidth = font.widthOfTextAtSize(txt, options.textOptions.fontSize);
      itemHeight = font.heightAtSize(options.textOptions.fontSize);
    } else if (options.type === 'image' && embeddedImage) {
      const targetWidth = Math.min(options.imageOptions.targetWidthPt, vWidth * 0.9);
      const scale = targetWidth / embeddedImage.width;
      itemWidth = targetWidth;
      itemHeight = embeddedImage.height * scale;
    }

    // Tentukan daftar titik pusat visual (vcx, vcy) yang akan digambar
    const centers: { vcx: number; vcy: number }[] = [];

    if (options.placement === 'single') {
      centers.push(getVisualCenter(options.position, vWidth, vHeight, itemWidth, itemHeight));
    } else {
      // Mosaic / Tiled layout (Pola ubin tersebar di halaman)
      const cols = 2;
      const rows = 3;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          centers.push({
            vcx: (c + 0.5) * (vWidth / cols),
            vcy: (r + 0.5) * (vHeight / rows),
          });
        }
      }
    }

    // Gambar masing-masing watermark pada halaman
    for (const center of centers) {
      const drawParams = getWatermarkDrawParams(
        page,
        center.vcx,
        center.vcy,
        itemWidth,
        itemHeight,
        options.rotation
      );

      if (options.type === 'text' && font) {
        page.drawText(options.textOptions.text || 'WATERMARK', {
          x: drawParams.x,
          y: drawParams.y,
          size: options.textOptions.fontSize,
          font,
          color: pdfColor,
          opacity: Math.max(0.05, Math.min(1.0, options.opacity)),
          rotate: drawParams.rotate,
        });
      } else if (options.type === 'image' && embeddedImage) {
        page.drawImage(embeddedImage, {
          x: drawParams.x,
          y: drawParams.y,
          width: itemWidth,
          height: itemHeight,
          opacity: Math.max(0.05, Math.min(1.0, options.opacity)),
          rotate: drawParams.rotate,
        });
      }
    }

    onProgress?.(idx + 1, totalWatermarked);
  }

  const modifiedBytes = await pdfDoc.save();
  const blob = new Blob([modifiedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBaseName = stripPdfExtension(file.name);
  const outputFileName = sanitizePdfFilename(`${rawBaseName}_watermark.pdf`);

  return {
    blob,
    fileName: outputFileName,
    fileSize: blob.size,
    totalPages,
    watermarkedPagesCount: totalWatermarked,
  };
}
