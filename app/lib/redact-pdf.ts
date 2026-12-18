import { PDFDocument } from 'pdf-lib';
import {
  formatBytes,
  getPdfjs,
  sanitizePdfFilename,
  stripPdfExtension,
} from './edit-pdf';

export {
  formatBytes,
  getPdfjs,
  sanitizePdfFilename,
  stripPdfExtension,
};

export type RedactToolMode = 'draw' | 'click-text' | 'select';
export type RedactRasterQuality = 'standard' | 'high';
export type PiiPresetId = 'email' | 'phone' | 'nik-npwp' | 'currency' | 'account';

export interface RedactionBox {
  id: string;
  pageNum: number; // 1-indexed
  x: number; // normalized 0..1 dari kiri visual
  y: number; // normalized 0..1 dari atas visual
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  fillColorHex: string;
  labelText: string; // misal '', '[DISENSOR]', 'RAHASIA'
  sourceHint?: string; // preview kata/pola yang disensor (hanya di UI editor sebelum disimpan)
}

export interface ExtractedLineRun {
  str: string;
  startIdx: number;
  endIdx: number;
  vx: number;
  vy: number;
  w: number;
  fontSize: number;
}

export interface ExtractedTextLine {
  id: string;
  pageNum: number;
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  viewportWidth: number;
  viewportHeight: number;
  runs: ExtractedLineRun[];
}

export interface RedactPdfPageItem {
  pageNum: number;
  width: number;
  height: number;
  aspectRatio: number;
  previewUrl: string;
  thumbnailUrl: string;
  textLines: ExtractedTextLine[];
}

export interface InspectRedactPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: RedactPdfPageItem[];
  hasMetadata: boolean;
}

export interface RedactPdfOptions {
  stripMetadata: boolean;
  rasterQuality: RedactRasterQuality;
  outputName?: string;
}

export interface RedactPdfResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  redactedPagesCount: number;
  losslessPagesCount: number;
  totalRedactionsCount: number;
  metadataStripped: boolean;
}

export const PII_PRESETS: Array<{
  id: PiiPresetId;
  label: string;
  description: string;
  pattern: RegExp;
}> = [
  {
    id: 'email',
    label: 'Email',
    description: 'Alamat surel (nama@domain.com)',
    pattern: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  },
  {
    id: 'phone',
    label: 'No. HP / Telp',
    description: 'Format 08xx / +628xx / (021)...',
    pattern: /(?:\+?62|0)[\s-]?(?:8\d{1,2}|\(?\d{2,4}\)?)[\s.-]?\d{3,4}[\s.-]?\d{3,5}/g,
  },
  {
    id: 'nik-npwp',
    label: 'NIK / NPWP',
    description: '16 digit NIK atau format NPWP',
    pattern: /\b\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}\b|\b\d{15,16}\b/g,
  },
  {
    id: 'currency',
    label: 'Nominal Rupiah',
    description: 'Nilai uang Rp / IDR',
    pattern: /(?:Rp\.?|IDR)\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?/gi,
  },
  {
    id: 'account',
    label: 'No. Rekening / Kartu',
    description: 'Deret 10-16 digit angka rekening/kartu',
    pattern: /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{2,4}\b|\b\d{10,14}\b/g,
  },
];

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function isDarkHex(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return true;
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
  return luminance < 145;
}

/**
 * Mencari seluruh posisi kotak teks (normalized 0..1) yang cocok dengan kata kunci atau RegExp
 * di seluruh halaman dokumen PDF.
 */
export function findMatchingRedactionAreas(
  pages: RedactPdfPageItem[],
  matcher: string | RegExp,
  fillColorHex: string,
  labelText: string,
  caseSensitive = false
): RedactionBox[] {
  const matches: RedactionBox[] = [];
  let regex: RegExp;

  if (typeof matcher === 'string') {
    const trimmed = matcher.trim();
    if (!trimmed) return [];
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
  } else {
    const flags = matcher.flags.includes('g') ? matcher.flags : `${matcher.flags}g`;
    regex = new RegExp(matcher.source, flags);
  }

  for (const page of pages) {
    for (const line of page.textLines) {
      regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(line.text)) !== null) {
        if (!m[0] || m[0].length === 0) {
          regex.lastIndex += 1;
          continue;
        }
        const mStart = m.index;
        const mEnd = mStart + m[0].length;

        const overlapping = line.runs.filter(
          (run) => run.endIdx > mStart && run.startIdx < mEnd && run.str.length > 0
        );
        if (overlapping.length === 0) continue;

        let minX = Infinity;
        let maxX = -Infinity;
        let baseY = Infinity;
        let maxFontSize = 10;

        for (const run of overlapping) {
          const overlapStart = Math.max(0, mStart - run.startIdx);
          const overlapEnd = Math.min(run.str.length, mEnd - run.startIdx);
          const fracStart = overlapStart / run.str.length;
          const fracEnd = overlapEnd / run.str.length;
          const rx1 = run.vx + fracStart * run.w;
          const rx2 = run.vx + fracEnd * run.w;
          if (rx1 < minX) minX = rx1;
          if (rx2 > maxX) maxX = rx2;
          if (run.vy < baseY) baseY = run.vy;
          if (run.fontSize > maxFontSize) maxFontSize = run.fontSize;
        }

        if (!Number.isFinite(minX) || !Number.isFinite(maxX)) continue;

        const padX = 2.5;
        const vTop = Math.max(0, baseY - maxFontSize * 0.96);
        const vH = maxFontSize * 1.32;
        const vW = Math.max(8, maxX - minX + padX * 2);

        const normX = Math.max(0, Math.min(0.98, (minX - padX) / Math.max(1, line.viewportWidth)));
        const normY = Math.max(0, Math.min(0.98, vTop / Math.max(1, line.viewportHeight)));
        const normW = Math.max(0.015, Math.min(1 - normX, vW / Math.max(1, line.viewportWidth)));
        const normH = Math.max(0.014, Math.min(1 - normY, vH / Math.max(1, line.viewportHeight)));

        matches.push({
          id: `red_${page.pageNum}_${Date.now().toString(36)}_${matches.length}_${Math.random().toString(36).slice(2, 6)}`,
          pageNum: page.pageNum,
          x: normX,
          y: normY,
          width: normW,
          height: normH,
          fillColorHex,
          labelText,
          sourceHint: m[0].slice(0, 32),
        });
      }
    }
  }

  return matches;
}

export async function inspectPdfForRedact(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectRedactPdfResult> {
  const fileBuffer = await file.arrayBuffer();
  const pdfjs = await getPdfjs();

  let pdf: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fileBuffer.slice(0)),
      cMapUrl: `${window.location.origin}/cmaps/`,
      cMapPacked: true,
    });
    pdf = await loadingTask.promise;
  } catch (err: unknown) {
    const errObj = err as { name?: string; message?: string };
    if (
      errObj?.name === 'PasswordException' ||
      errObj?.message?.toLowerCase().includes('password')
    ) {
      throw new Error(
        'Berkas PDF ini dilindungi kata sandi. Buka kuncinya terlebih dahulu lewat fitur Buka Kunci PDF sebelum disensor.'
      );
    }
    throw new Error('Berkas PDF tidak valid atau rusak sehingga gagal dimuat.');
  }

  let hasMetadata = false;
  try {
    const meta = await pdf.getMetadata();
    const info = (meta?.info || {}) as Record<string, unknown>;
    hasMetadata = Boolean(info.Title || info.Author || info.Subject || info.Keywords || info.Creator);
  } catch {
    hasMetadata = false;
  }

  const totalPages = pdf.numPages;
  const pages: RedactPdfPageItem[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });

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

    // Ekstrak baris teks & posisi tiap run agar fitur Klik-Teks & Cari-Sensor Otomatis akurat
    const textLines: ExtractedTextLine[] = [];
    try {
      const textContent = await page.getTextContent();
      const rawRuns: Array<{
        str: string;
        vx: number;
        vy: number;
        w: number;
        fontSize: number;
      }> = [];

      for (const rawItem of textContent.items) {
        if (!('str' in rawItem) || !rawItem.str || !rawItem.str.trim()) continue;
        const m = pdfjs.Util.transform(initialViewport.transform, rawItem.transform);
        const fontSize = Math.max(
          7,
          Math.min(72, Math.hypot(rawItem.transform[2], rawItem.transform[3]) || rawItem.height || 10)
        );
        const vx = m[4];
        const vy = m[5];
        const w = Math.max(rawItem.width || fontSize * 0.5, 3);
        rawRuns.push({ str: rawItem.str, vx, vy, w, fontSize });
      }

      rawRuns.sort((a, b) => (Math.abs(a.vy - b.vy) < 4 ? a.vx - b.vx : a.vy - b.vy));

      let currentLine: typeof rawRuns = [];
      const flushLine = () => {
        if (currentLine.length === 0) return;
        currentLine.sort((a, b) => a.vx - b.vx);

        let combinedText = '';
        let prevEnd = currentLine[0].vx;
        const mappedRuns: ExtractedLineRun[] = [];

        for (let rIdx = 0; rIdx < currentLine.length; rIdx++) {
          const run = currentLine[rIdx];
          if (
            rIdx > 0 &&
            run.vx - prevEnd > run.fontSize * 0.25 &&
            !combinedText.endsWith(' ') &&
            !run.str.startsWith(' ')
          ) {
            combinedText += ' ';
          }
          const startIdx = combinedText.length;
          combinedText += run.str;
          const endIdx = combinedText.length;
          mappedRuns.push({
            str: run.str,
            startIdx,
            endIdx,
            vx: run.vx,
            vy: run.vy,
            w: run.w,
            fontSize: run.fontSize,
          });
          prevEnd = run.vx + run.w;
        }

        if (combinedText.trim()) {
          const minX = Math.min(...mappedRuns.map((r) => r.vx));
          const maxX = Math.max(...mappedRuns.map((r) => r.vx + r.w));
          const avgFontSize =
            mappedRuns.reduce((sum, r) => sum + r.fontSize, 0) / mappedRuns.length;
          const baseY = Math.min(...mappedRuns.map((r) => r.vy));
          const vTop = Math.max(0, baseY - avgFontSize * 0.94);
          const vH = avgFontSize * 1.32;
          const vW = Math.max(maxX - minX + 4, avgFontSize);

          textLines.push({
            id: `line_${i}_${textLines.length}`,
            pageNum: i,
            text: combinedText,
            x: Math.max(0, Math.min(0.98, (minX - 2) / Math.max(initialViewport.width, 1))),
            y: Math.max(0, Math.min(0.98, vTop / Math.max(initialViewport.height, 1))),
            width: Math.max(0.02, Math.min(1, vW / Math.max(initialViewport.width, 1))),
            height: Math.max(0.014, Math.min(0.3, vH / Math.max(initialViewport.height, 1))),
            viewportWidth: initialViewport.width,
            viewportHeight: initialViewport.height,
            runs: mappedRuns,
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
      textLines,
    });

    onProgress?.(i, totalPages);
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
    hasMetadata,
  };
}

export async function executeRedactPdf(
  file: File,
  redactions: RedactionBox[],
  options: RedactPdfOptions,
  onProgress?: (percent: number, message: string) => void
): Promise<RedactPdfResult> {
  if (redactions.length === 0) {
    throw new Error('Tandai minimal satu bagian atau teks yang ingin disensor terlebih dahulu.');
  }

  onProgress?.(8, 'Memuat berkas PDF sumber...');
  const fileBuffer = await file.arrayBuffer();

  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(fileBuffer.slice(0));
  } catch {
    throw new Error(
      'Dokumen PDF memiliki pembatasan enkripsi. Buka kunci dokumen terlebih dahulu melalui Buka Kunci PDF.'
    );
  }

  const byPage = new Map<number, RedactionBox[]>();
  for (const r of redactions) {
    const list = byPage.get(r.pageNum) || [];
    list.push(r);
    byPage.set(r.pageNum, list);
  }

  const pdfjs = await getPdfjs();
  const pdfjsDoc = await pdfjs.getDocument({
    data: new Uint8Array(fileBuffer.slice(0)),
    cMapUrl: `${window.location.origin}/cmaps/`,
    cMapPacked: true,
  }).promise;

  const outDoc = await PDFDocument.create();
  const totalPages = srcDoc.getPageCount();
  let redactedPagesCount = 0;
  let losslessPagesCount = 0;

  const maxTargetScale = options.rasterQuality === 'high' ? 3.0 : 2.2;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const pageBoxes = byPage.get(pageNum);
    const pct = 12 + Math.round((pageNum / totalPages) * 78);

    if (!pageBoxes || pageBoxes.length === 0) {
      // Salin halaman tanpa sensor secara lossless
      onProgress?.(pct, `Menyalin halaman ${pageNum} (tanpa sensor)...`);
      const [copied] = await outDoc.copyPages(srcDoc, [pageNum - 1]);
      outDoc.addPage(copied);
      losslessPagesCount += 1;
      continue;
    }

    // Halaman memiliki area sensor -> Rasterisasi permanen + timpa piksel solid sehingga teks asli musnah
    onProgress?.(
      pct,
      `Menghapus permanen konten tersensor di halaman ${pageNum} (${pageBoxes.length} area)...`
    );
    redactedPagesCount += 1;

    const pdfjsPage = await pdfjsDoc.getPage(pageNum);
    const baseViewport = pdfjsPage.getViewport({ scale: 1 });
    const safeMaxScale = Math.min(
      maxTargetScale,
      2800 / Math.max(baseViewport.width, baseViewport.height, 1)
    );
    const renderViewport = pdfjsPage.getViewport({ scale: Math.max(1.2, safeMaxScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const ctx = canvas.getContext('2d');

    if (!ctx) {
      throw new Error('Gagal menginisialisasi kanvas perenderan sensor permanen.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfjsPage.render({
      canvas,
      canvasContext: ctx,
      viewport: renderViewport,
    }).promise;

    // Timpa area sensor langsung ke piksel kanvas
    for (const box of pageBoxes) {
      const rx = Math.round(box.x * canvas.width);
      const ry = Math.round(box.y * canvas.height);
      const rw = Math.max(4, Math.round(box.width * canvas.width));
      const rh = Math.max(4, Math.round(box.height * canvas.height));

      ctx.fillStyle = box.fillColorHex;
      ctx.fillRect(rx, ry, rw, rh);

      if (box.labelText.trim()) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(rx, ry, rw, rh);
        ctx.clip();

        const fontPx = Math.max(10, Math.min(24, Math.floor(rh * 0.56)));
        ctx.font = `700 ${fontPx}px Arial, Helvetica, sans-serif`;
        ctx.fillStyle = isDarkHex(box.fillColorHex) ? '#FFFFFF' : '#0F172A';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(box.labelText.trim(), rx + rw / 2, ry + rh / 2, Math.max(10, rw - 6));
        ctx.restore();
      }
    }

    const jpgDataUrl = canvas.toDataURL('image/jpeg', 0.94);
    const jpgBytes = dataUrlToUint8Array(jpgDataUrl);
    const embeddedJpg = await outDoc.embedJpg(jpgBytes);

    const outPage = outDoc.addPage([baseViewport.width, baseViewport.height]);
    outPage.drawImage(embeddedJpg, {
      x: 0,
      y: 0,
      width: baseViewport.width,
      height: baseViewport.height,
    });

    // Bebaskan memori kanvas segera
    canvas.width = 0;
    canvas.height = 0;
  }

  // Pengelolaan Metadata
  if (options.stripMetadata) {
    onProgress?.(92, 'Membersihkan metadata tersembunyi dokumen...');
    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setCreator('');
    outDoc.setProducer('Deyafa Arsetya ScorpioPDF — Sensor PDF Permanen');
  } else {
    const t = srcDoc.getTitle();
    const a = srcDoc.getAuthor();
    const s = srcDoc.getSubject();
    if (t) outDoc.setTitle(t);
    if (a) outDoc.setAuthor(a);
    if (s) outDoc.setSubject(s);
    outDoc.setProducer('Deyafa Arsetya ScorpioPDF — Sensor PDF Permanen');
  }

  onProgress?.(96, 'Menyusun berkas PDF tersensor...');
  const savedBytes = await outDoc.save();
  const blob = new Blob([savedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const baseName = stripPdfExtension(file.name);
  const fileName = sanitizePdfFilename(
    options.outputName || `${baseName}-tersensor`,
    `${baseName}-tersensor.pdf`
  );

  return {
    blob,
    fileName,
    fileSize: blob.size,
    totalPages,
    redactedPagesCount,
    losslessPagesCount,
    totalRedactionsCount: redactions.length,
    metadataStripped: options.stripMetadata,
  };
}
