import { PDFDocument } from 'pdf-lib';

export type CropScopeMode = 'all' | 'current' | 'custom';

export type MarginUnit = 'pt' | 'mm';

export interface CropMargins {
  top: number; // in points
  bottom: number; // in points
  left: number; // in points
  right: number; // in points
}

export interface CropOptions {
  margins: CropMargins;
  scopeMode: CropScopeMode;
  customRangeText: string;
  activePageNum: number;
}

export interface CropPageThumbnailItem {
  pageNum: number; // 1-indexed
  width: number; // visual viewport width
  height: number; // visual viewport height
  aspectRatio: number;
  thumbnailUrl: string;
}

export interface InspectCropPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: CropPageThumbnailItem[];
}

export interface GeneratedCropResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  croppedPagesCount: number;
  croppedWidthPt: number;
  croppedHeightPt: number;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Potong PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_terpotong.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function ptToMm(pt: number): number {
  return Math.round(pt * 0.352778 * 10) / 10;
}

export function mmToPt(mm: number): number {
  return Math.round((mm / 0.352778) * 10) / 10;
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

export function computePdfCrop(
  box: { x: number; y: number; width: number; height: number },
  pageRotation: number,
  vx: number,
  vy: number,
  vCropWidth: number,
  vCropHeight: number
): { x: number; y: number; width: number; height: number } {
  const boxWidth = box.width;
  const boxHeight = box.height;
  let pdfX = 0;
  let pdfY = 0;
  let pdfW = 0;
  let pdfH = 0;

  if (pageRotation === 0) {
    pdfX = box.x + vx;
    pdfY = box.y + vy;
    pdfW = vCropWidth;
    pdfH = vCropHeight;
  } else if (pageRotation === 90) {
    pdfX = box.x + (boxWidth - vy - vCropHeight);
    pdfY = box.y + vx;
    pdfW = vCropHeight;
    pdfH = vCropWidth;
  } else if (pageRotation === 180) {
    pdfX = box.x + (boxWidth - vx - vCropWidth);
    pdfY = box.y + (boxHeight - vy - vCropHeight);
    pdfW = vCropWidth;
    pdfH = vCropHeight;
  } else if (pageRotation === 270) {
    pdfX = box.x + vy;
    pdfY = box.y + (boxHeight - vx - vCropWidth);
    pdfW = vCropHeight;
    pdfH = vCropWidth;
  }

  return {
    x: Math.round(pdfX * 100) / 100,
    y: Math.round(pdfY * 100) / 100,
    width: Math.max(10, Math.round(pdfW * 100) / 100),
    height: Math.max(10, Math.round(pdfH * 100) / 100),
  };
}

export async function inspectCropPdf(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectCropPdfResult> {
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
  const pages: CropPageThumbnailItem[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });
    const targetThumbWidth = 420;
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

    const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.85);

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

export async function executeCropPdf(
  file: File,
  options: CropOptions,
  onProgress?: (current: number, total: number) => void
): Promise<GeneratedCropResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfDoc = await PDFDocument.load(fileBuffer.slice(0), {
    ignoreEncryption: true,
  });
  const totalPages = pdfDoc.getPageCount();

  let targetPages: number[] = [];
  if (options.scopeMode === 'all') {
    targetPages = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else if (options.scopeMode === 'current') {
    targetPages = [options.activePageNum];
  } else if (options.scopeMode === 'custom') {
    const set = parsePageRange(options.customRangeText, totalPages);
    targetPages = Array.from(set).sort((a, b) => a - b);
  }

  const croppedCount = targetPages.length;
  let sampleWidth = 0;
  let sampleHeight = 0;

  for (let idx = 0; idx < croppedCount; idx++) {
    const pageNum = targetPages[idx];
    const page = pdfDoc.getPage(pageNum - 1);
    const pageRotation = (page.getRotation().angle % 360 + 360) % 360;
    const box = page.getCropBox() || page.getMediaBox() || {
      x: 0,
      y: 0,
      width: page.getWidth(),
      height: page.getHeight(),
    };

    const vWidth = pageRotation === 90 || pageRotation === 270 ? box.height : box.width;
    const vHeight = pageRotation === 90 || pageRotation === 270 ? box.width : box.height;

    // Batasi margin agar tidak melebihi ukuran halaman
    const leftMargin = Math.max(0, Math.min(options.margins.left, vWidth - 20));
    const rightMargin = Math.max(0, Math.min(options.margins.right, vWidth - leftMargin - 10));
    const topMargin = Math.max(0, Math.min(options.margins.top, vHeight - 20));
    const bottomMargin = Math.max(0, Math.min(options.margins.bottom, vHeight - topMargin - 10));

    const vCropWidth = vWidth - leftMargin - rightMargin;
    const vCropHeight = vHeight - topMargin - bottomMargin;
    const vx = leftMargin;
    const vy = bottomMargin;

    const pdfCrop = computePdfCrop(box, pageRotation, vx, vy, vCropWidth, vCropHeight);

    page.setCropBox(pdfCrop.x, pdfCrop.y, pdfCrop.width, pdfCrop.height);
    page.setMediaBox(pdfCrop.x, pdfCrop.y, pdfCrop.width, pdfCrop.height);

    sampleWidth = vCropWidth;
    sampleHeight = vCropHeight;

    onProgress?.(idx + 1, croppedCount);
  }

  const modifiedBytes = await pdfDoc.save();
  const blob = new Blob([modifiedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBaseName = stripPdfExtension(file.name);
  const outputFileName = sanitizePdfFilename(`${rawBaseName}_terpotong.pdf`);

  return {
    blob,
    fileName: outputFileName,
    fileSize: blob.size,
    totalPages,
    croppedPagesCount: croppedCount,
    croppedWidthPt: Math.round(sampleWidth),
    croppedHeightPt: Math.round(sampleHeight),
  };
}
