import { degrees, PDFDocument } from 'pdf-lib';

export interface RotatePageItem {
  id: string;
  pageNum: number; // 1-indexed
  width: number;
  height: number;
  aspectRatio: number;
  thumbnailUrl: string;
  rotation: number; // Rotasi tambahan dalam derajat: 0, 90, 180, 270
  originalRotation: number; // Rotasi bawaan dokumen asli (0, 90, 180, 270)
  effectiveRotation: number; // Total rotasi efektif = (originalRotation + rotation) % 360
  isPortrait: boolean; // Orientasi setelah rotasi diterapkan
}

export interface InspectRotatePdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: RotatePageItem[];
}

export interface GeneratedRotateResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  rotatedPagesCount: number;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Putar PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(name: string, fallback = 'dokumen-diputar'): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim();
  const base = clean || fallback;
  return base.toLowerCase().endsWith('.pdf') ? base : `${base}.pdf`;
}

/**
 * Menghitung orientasi efektif (potret vs lanskap) berdasarkan dimensi dan rotasi
 */
export function calculateIsPortrait(
  width: number,
  height: number,
  effectiveRotation: number
): boolean {
  // Jika rotasi ganjil 90 atau 270 derajat, lebar dan tinggi tertukar
  const isSwapped = effectiveRotation === 90 || effectiveRotation === 270;
  const activeWidth = isSwapped ? height : width;
  const activeHeight = isSwapped ? width : height;
  return activeHeight >= activeWidth;
}

/**
 * Menganalisis berkas PDF dan merender thumbnail seluruh halaman untuk antarmuka pemutaran
 */
export async function inspectPdfForRotate(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectRotatePdfResult> {
  const pdfjs = await getPdfjs();
  const rawBuffer = await file.arrayBuffer();

  // Clone buffer agar tidak ter-detach oleh PDF.js worker
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(rawBuffer.slice(0)),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
    cMapPacked: true,
  });

  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const pages: RotatePageItem[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdfDoc.getPage(pageNum);
    const originalRotation = page.rotate || 0;
    const baseViewport = page.getViewport({ scale: 1.0 });

    const thumbScale = Math.min(1.0, 320 / Math.max(baseViewport.width, baseViewport.height));
    const thumbViewport = page.getViewport({ scale: thumbScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(thumbViewport.width));
    canvas.height = Math.max(1, Math.round(thumbViewport.height));
    const ctx = canvas.getContext('2d');

    let thumbnailUrl = '';
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport: thumbViewport,
      }).promise;

      thumbnailUrl = await new Promise<string>((resolve) => {
        canvas.toBlob((blob) => {
          if (blob) {
            resolve(URL.createObjectURL(blob));
          } else {
            resolve('');
          }
        }, 'image/jpeg', 0.85);
      });
    }

    const effectiveRotation = originalRotation % 360;
    const isPortrait = calculateIsPortrait(baseViewport.width, baseViewport.height, effectiveRotation);

    pages.push({
      id: `rotate-page-${pageNum}`,
      pageNum,
      width: Math.round(baseViewport.width),
      height: Math.round(baseViewport.height),
      aspectRatio: baseViewport.width / baseViewport.height,
      thumbnailUrl,
      rotation: 0,
      originalRotation,
      effectiveRotation,
      isPortrait,
    });
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
  };
}

/**
 * Menjalankan rotasi halaman pada dokumen PDF secara lossless dengan pdf-lib
 */
export async function executeRotatePdf(
  file: File,
  pages: RotatePageItem[],
  outputName?: string,
  onProgress?: (step: number, totalSteps: number, message: string) => void
): Promise<GeneratedRotateResult> {
  if (pages.length === 0) {
    throw new Error('Dokumen harus memiliki minimal 1 halaman untuk diputar.');
  }

  onProgress?.(1, 4, 'Membaca dan memvalidasi berkas PDF...');
  const buffer = await file.arrayBuffer();

  onProgress?.(2, 4, 'Menerapkan penyesuaian rotasi pada setiap halaman...');
  // Muat dokumen PDF dengan pdf-lib
  const pdfDoc = await PDFDocument.load(buffer.slice(0), { ignoreEncryption: true });
  const totalInDoc = pdfDoc.getPageCount();

  let rotatedPagesCount = 0;

  for (let i = 0; i < pages.length; i++) {
    const pageItem = pages[i];
    const pageIndex = pageItem.pageNum - 1;

    if (pageIndex < totalInDoc) {
      const page = pdfDoc.getPage(pageIndex);
      const totalRotation = ((pageItem.originalRotation || 0) + (pageItem.rotation || 0)) % 360;
      page.setRotation(degrees(totalRotation));

      if (pageItem.rotation !== 0) {
        rotatedPagesCount++;
      }
    }
  }

  onProgress?.(3, 4, 'Menyalin metadata dan struktur dokumen...');
  pdfDoc.setProducer('Deyafa Arsetya ScorpioPDF Page Rotation Engine (pdf-lib)');
  pdfDoc.setCreator('ScorpioPDF (https://scorpio-pdf.local)');
  pdfDoc.setModificationDate(new Date());

  onProgress?.(4, 4, 'Menyimpan berkas PDF akhir...');
  const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
  const copy = new Uint8Array(pdfBytes.byteLength);
  copy.set(pdfBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });

  const baseName = outputName?.trim() || `${stripPdfExtension(file.name)}-diputar`;
  const fileName = sanitizePdfFilename(baseName);

  return {
    blob,
    fileName,
    fileSize: blob.size,
    totalPages: pages.length,
    rotatedPagesCount,
  };
}
