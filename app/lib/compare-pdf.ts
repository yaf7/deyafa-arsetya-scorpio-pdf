import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
import {
  formatBytes,
  getPdfjs,
  sanitizePdfFilename,
  sanitizeTextForWinAnsi,
  stripPdfExtension,
} from './edit-pdf';

export {
  formatBytes,
  getPdfjs,
  sanitizePdfFilename,
  stripPdfExtension,
};

export type VisualSensitivity = 'high' | 'medium' | 'low';
export type PageDiffStatus = 'identical' | 'changed' | 'added-page' | 'removed-page';

export interface WordDiffToken {
  type: 'equal' | 'added' | 'removed';
  text: string;
}

export interface LineDiffItem {
  id: string;
  type: 'equal' | 'added' | 'removed' | 'modified';
  lineA?: string;
  lineB?: string;
  wordTokens?: WordDiffToken[];
}

export interface ComparedPageItem {
  pageNum: number;
  status: PageDiffStatus;
  aspectRatio: number;
  previewAUrl: string | null;
  previewBUrl: string | null;
  visualDiffUrl: string | null;
  visualDiffPercent: number; // 0..100
  changedPixels: number;
  addedLinesCount: number;
  removedLinesCount: number;
  modifiedLinesCount: number;
  lineDiffs: LineDiffItem[];
}

export interface ComparePdfOptions {
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  sensitivity: VisualSensitivity;
}

export interface ComparePdfResult {
  fileAName: string;
  fileASize: number;
  pagesACount: number;
  fileBName: string;
  fileBSize: number;
  pagesBCount: number;
  totalComparedPages: number;
  changedPagesCount: number;
  identicalPagesCount: number;
  totalAddedLines: number;
  totalRemovedLines: number;
  totalModifiedLines: number;
  overallVisualSimilarityPercent: number;
  pages: ComparedPageItem[];
  comparedAt: string;
}

interface RenderedPageData {
  pageNum: number;
  width: number;
  height: number;
  aspectRatio: number;
  previewUrl: string;
  imageData: ImageData;
  textLines: string[];
}

function getChannelDiffThreshold(sensitivity: VisualSensitivity): number {
  if (sensitivity === 'high') return 22;
  if (sensitivity === 'low') return 75;
  return 42;
}

function normalizeLineForCompare(line: string, opts: ComparePdfOptions): string {
  let s = line.trim();
  if (opts.ignoreWhitespace) {
    s = s.replace(/\s+/g, ' ');
  }
  if (opts.ignoreCase) {
    s = s.toLowerCase();
  }
  return s;
}

/**
 * Menghitung LCS (Longest Common Subsequence) untuk array token string.
 * Untuk daftar panjang (>350 baris di satu halaman), menggunakan pencocokan jendela cepat.
 */
function computeLcsPairs<T>(
  arrA: T[],
  arrB: T[],
  isEqual: (a: T, b: T) => boolean
): Array<{ idxA: number; idxB: number }> {
  const m = arrA.length;
  const n = arrB.length;
  if (m === 0 || n === 0) return [];

  if (m * n > 120000) {
    // Fallback greedy untuk halaman super padat agar tetap responsif di browser
    const pairs: Array<{ idxA: number; idxB: number }> = [];
    let jStart = 0;
    for (let i = 0; i < m; i++) {
      for (let j = jStart; j < Math.min(n, jStart + 25); j++) {
        if (isEqual(arrA[i], arrB[j])) {
          pairs.push({ idxA: i, idxB: j });
          jStart = j + 1;
          break;
        }
      }
    }
    return pairs;
  }

  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (isEqual(arrA[i], arrB[j])) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const pairs: Array<{ idxA: number; idxB: number }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (isEqual(arrA[i], arrB[j])) {
      pairs.push({ idxA: i, idxB: j });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return pairs;
}

function diffWords(lineA: string, lineB: string, opts: ComparePdfOptions): WordDiffToken[] {
  const tokensA = lineA.split(/(\s+)/).filter((t) => t.length > 0);
  const tokensB = lineB.split(/(\s+)/).filter((t) => t.length > 0);

  const pairs = computeLcsPairs(tokensA, tokensB, (a, b) =>
    normalizeLineForCompare(a, opts) === normalizeLineForCompare(b, opts)
  );

  const result: WordDiffToken[] = [];
  let curA = 0;
  let curB = 0;

  for (const p of pairs) {
    while (curA < p.idxA) {
      result.push({ type: 'removed', text: tokensA[curA++] });
    }
    while (curB < p.idxB) {
      result.push({ type: 'added', text: tokensB[curB++] });
    }
    result.push({ type: 'equal', text: tokensB[p.idxB] });
    curA = p.idxA + 1;
    curB = p.idxB + 1;
  }

  while (curA < tokensA.length) {
    result.push({ type: 'removed', text: tokensA[curA++] });
  }
  while (curB < tokensB.length) {
    result.push({ type: 'added', text: tokensB[curB++] });
  }

  return result;
}

function diffPageLines(
  linesA: string[],
  linesB: string[],
  pageNum: number,
  opts: ComparePdfOptions
): LineDiffItem[] {
  const pairs = computeLcsPairs(linesA, linesB, (a, b) =>
    normalizeLineForCompare(a, opts) === normalizeLineForCompare(b, opts)
  );

  const rawOps: Array<{ kind: 'equal' | 'removed' | 'added'; a?: string; b?: string }> = [];
  let curA = 0;
  let curB = 0;

  for (const p of pairs) {
    while (curA < p.idxA) {
      rawOps.push({ kind: 'removed', a: linesA[curA++] });
    }
    while (curB < p.idxB) {
      rawOps.push({ kind: 'added', b: linesB[curB++] });
    }
    rawOps.push({ kind: 'equal', a: linesA[p.idxA], b: linesB[p.idxB] });
    curA = p.idxA + 1;
    curB = p.idxB + 1;
  }

  while (curA < linesA.length) {
    rawOps.push({ kind: 'removed', a: linesA[curA++] });
  }
  while (curB < linesB.length) {
    rawOps.push({ kind: 'added', b: linesB[curB++] });
  }

  // Gabungkan pasangan removed + added yang berurutan menjadi 'modified' dengan diff tingkat kata
  const items: LineDiffItem[] = [];
  let idx = 0;
  while (idx < rawOps.length) {
    const op = rawOps[idx];
    if (op.kind === 'equal') {
      items.push({
        id: `ld_${pageNum}_${items.length}`,
        type: 'equal',
        lineA: op.a,
        lineB: op.b,
      });
      idx += 1;
    } else if (op.kind === 'removed') {
      // Kumpulkan blok removed beruntun dan added beruntun
      const removedBlock: string[] = [];
      while (idx < rawOps.length && rawOps[idx].kind === 'removed') {
        removedBlock.push(rawOps[idx].a || '');
        idx += 1;
      }
      const addedBlock: string[] = [];
      while (idx < rawOps.length && rawOps[idx].kind === 'added') {
        addedBlock.push(rawOps[idx].b || '');
        idx += 1;
      }

      const pairedCount = Math.min(removedBlock.length, addedBlock.length);
      for (let k = 0; k < pairedCount; k++) {
        items.push({
          id: `ld_${pageNum}_${items.length}`,
          type: 'modified',
          lineA: removedBlock[k],
          lineB: addedBlock[k],
          wordTokens: diffWords(removedBlock[k], addedBlock[k], opts),
        });
      }
      for (let k = pairedCount; k < removedBlock.length; k++) {
        items.push({
          id: `ld_${pageNum}_${items.length}`,
          type: 'removed',
          lineA: removedBlock[k],
        });
      }
      for (let k = pairedCount; k < addedBlock.length; k++) {
        items.push({
          id: `ld_${pageNum}_${items.length}`,
          type: 'added',
          lineB: addedBlock[k],
        });
      }
    } else {
      items.push({
        id: `ld_${pageNum}_${items.length}`,
        type: 'added',
        lineB: op.b,
      });
      idx += 1;
    }
  }

  return items;
}

async function loadAndRenderPdfPages(
  file: File,
  label: string,
  onPageDone?: (pageNum: number, total: number) => void
): Promise<RenderedPageData[]> {
  const fileBuffer = await file.arrayBuffer();
  const pdfjs = await getPdfjs();

  let pdf: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    pdf = await pdfjs.getDocument({
      data: new Uint8Array(fileBuffer.slice(0)),
      cMapUrl: `${window.location.origin}/cmaps/`,
      cMapPacked: true,
    }).promise;
  } catch (err: unknown) {
    const errObj = err as { name?: string; message?: string };
    if (
      errObj?.name === 'PasswordException' ||
      errObj?.message?.toLowerCase().includes('password')
    ) {
      throw new Error(
        `Berkas "${label}" (${file.name}) dilindungi kata sandi. Buka kuncinya terlebih dahulu di Buka Kunci PDF.`
      );
    }
    throw new Error(`Berkas "${label}" (${file.name}) bukan PDF valid atau mengalami kerusakan.`);
  }

  const totalPages = pdf.numPages;
  const rendered: RenderedPageData[] = [];

  for (let i = 1; i <= totalPages; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetWidth = 860;
    const scale = Math.min(2.0, targetWidth / Math.max(1, baseViewport.width));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    if (!ctx) {
      throw new Error('Gagal membuat kanvas perbandingan PDF.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    const previewUrl = canvas.toDataURL('image/jpeg', 0.88);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

    // Ekstrak baris teks secara terurut
    const textLines: string[] = [];
    try {
      const content = await page.getTextContent();
      const runs: Array<{ str: string; vx: number; vy: number; w: number; fontSize: number }> = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const m = pdfjs.Util.transform(baseViewport.transform, item.transform);
        const fontSize = Math.max(
          7,
          Math.min(72, Math.hypot(item.transform[2], item.transform[3]) || item.height || 10)
        );
        runs.push({
          str: item.str,
          vx: m[4],
          vy: m[5],
          w: Math.max(item.width || fontSize * 0.4, 2),
          fontSize,
        });
      }
      runs.sort((a, b) => (Math.abs(a.vy - b.vy) < 4 ? a.vx - b.vx : a.vy - b.vy));

      let lineRuns: typeof runs = [];
      const flush = () => {
        if (lineRuns.length === 0) return;
        lineRuns.sort((a, b) => a.vx - b.vx);
        let text = '';
        let prevEnd = lineRuns[0].vx;
        for (let rIdx = 0; rIdx < lineRuns.length; rIdx++) {
          const r = lineRuns[rIdx];
          if (
            rIdx > 0 &&
            r.vx - prevEnd > r.fontSize * 0.25 &&
            !text.endsWith(' ') &&
            !r.str.startsWith(' ')
          ) {
            text += ' ';
          }
          text += r.str;
          prevEnd = r.vx + r.w;
        }
        const trimmed = text.trim();
        if (trimmed) textLines.push(trimmed);
        lineRuns = [];
      };

      for (const r of runs) {
        if (lineRuns.length === 0) {
          lineRuns.push(r);
          continue;
        }
        const ref = lineRuns[0];
        if (Math.abs(r.vy - ref.vy) <= Math.max(4, ref.fontSize * 0.45)) {
          lineRuns.push(r);
        } else {
          flush();
          lineRuns.push(r);
        }
      }
      flush();
    } catch {
      // Abaikan jika ekstraksi teks halaman bermasalah
    }

    rendered.push({
      pageNum: i,
      width: canvas.width,
      height: canvas.height,
      aspectRatio: baseViewport.width / Math.max(1, baseViewport.height),
      previewUrl,
      imageData,
      textLines,
    });

    canvas.width = 0;
    canvas.height = 0;
    onPageDone?.(i, totalPages);
  }

  return rendered;
}

function computeVisualDiff(
  imgA: ImageData,
  imgB: ImageData,
  threshold: number
): { visualDiffUrl: string; changedPixels: number; visualDiffPercent: number } {
  const w = Math.min(imgA.width, imgB.width);
  const h = Math.min(imgA.height, imgB.height);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = Math.max(imgA.width, imgB.width);
  outCanvas.height = Math.max(imgA.height, imgB.height);
  const outCtx = outCanvas.getContext('2d');

  if (!outCtx) {
    return { visualDiffUrl: '', changedPixels: 0, visualDiffPercent: 0 };
  }

  const outData = outCtx.createImageData(outCanvas.width, outCanvas.height);
  const dA = imgA.data;
  const dB = imgB.data;
  const dOut = outData.data;

  // Isi latar putih pudar dahulu
  for (let i = 0; i < dOut.length; i += 4) {
    dOut[i] = 248;
    dOut[i + 1] = 250;
    dOut[i + 2] = 252;
    dOut[i + 3] = 255;
  }

  let changedPixels = 0;
  const totalPixels = outCanvas.width * outCanvas.height;

  for (let y = 0; y < outCanvas.height; y++) {
    for (let x = 0; x < outCanvas.width; x++) {
      const outIdx = (y * outCanvas.width + x) * 4;
      const inA = x < imgA.width && y < imgA.height;
      const inB = x < imgB.width && y < imgB.height;

      if (!inA || !inB) {
        // Area ukuran halaman berbeda -> sorot amber
        changedPixels += 1;
        dOut[outIdx] = 245;
        dOut[outIdx + 1] = 158;
        dOut[outIdx + 2] = 11;
        dOut[outIdx + 3] = 255;
        continue;
      }

      const idxA = (y * imgA.width + x) * 4;
      const idxB = (y * imgB.width + x) * 4;

      const rA = dA[idxA];
      const gA = dA[idxA + 1];
      const bA = dA[idxA + 2];

      const rB = dB[idxB];
      const gB = dB[idxB + 1];
      const bB = dB[idxB + 2];

      const delta = Math.abs(rA - rB) + Math.abs(gA - gB) + Math.abs(bA - bB);

      if (delta > threshold) {
        changedPixels += 1;
        const lumA = 0.299 * rA + 0.587 * gA + 0.114 * bA;
        const lumB = 0.299 * rB + 0.587 * gB + 0.114 * bB;

        if (lumB < lumA - 18) {
          // Konten baru ditambahkan (tinta lebih gelap di revisi B) -> Biru/Emerald tegas
          dOut[outIdx] = 16;
          dOut[outIdx + 1] = 185;
          dOut[outIdx + 2] = 129;
          dOut[outIdx + 3] = 255;
        } else if (lumA < lumB - 18) {
          // Konten dihapus dari asli A -> Merah Crimson tegas
          dOut[outIdx] = 225;
          dOut[outIdx + 1] = 29;
          dOut[outIdx + 2] = 72;
          dOut[outIdx + 3] = 255;
        } else {
          // Perubahan warna/pergeseran lain -> Magenta terang
          dOut[outIdx] = 192;
          dOut[outIdx + 1] = 38;
          dOut[outIdx + 2] = 211;
          dOut[outIdx + 3] = 255;
        }
      } else {
        // Piksel sama -> redupkan halus agar sorotan perbedaan kontras jelas
        const gray = Math.round(0.299 * rB + 0.587 * gB + 0.114 * bB);
        const faded = Math.round(gray * 0.35 + 255 * 0.65);
        dOut[outIdx] = faded;
        dOut[outIdx + 1] = faded;
        dOut[outIdx + 2] = faded;
        dOut[outIdx + 3] = 255;
      }
    }
  }

  outCtx.putImageData(outData, 0, 0);
  const visualDiffUrl = outCanvas.toDataURL('image/png');
  outCanvas.width = 0;
  outCanvas.height = 0;

  const pct = totalPixels > 0 ? Math.min(100, (changedPixels / totalPixels) * 100) : 0;
  // Filter noise mikroskopik < 0.002% akibat anti-aliasing font subpixel
  const cleanPct = changedPixels < Math.max(8, w * h * 0.00002) ? 0 : Number(pct.toFixed(2));

  return {
    visualDiffUrl,
    changedPixels: cleanPct === 0 ? 0 : changedPixels,
    visualDiffPercent: cleanPct,
  };
}

export async function executeComparePdf(
  fileA: File,
  fileB: File,
  options: ComparePdfOptions,
  onProgress?: (percent: number, message: string) => void
): Promise<ComparePdfResult> {
  onProgress?.(8, `Membaca Dokumen Asli (${fileA.name})...`);
  const pagesA = await loadAndRenderPdfPages(fileA, 'Dokumen Asli', (cur, total) => {
    onProgress?.(10 + Math.round((cur / Math.max(1, total)) * 30), `Merender Dokumen Asli hal. ${cur}/${total}...`);
  });

  onProgress?.(42, `Membaca Dokumen Revisi (${fileB.name})...`);
  const pagesB = await loadAndRenderPdfPages(fileB, 'Dokumen Revisi', (cur, total) => {
    onProgress?.(42 + Math.round((cur / Math.max(1, total)) * 30), `Merender Dokumen Revisi hal. ${cur}/${total}...`);
  });

  const maxPages = Math.max(pagesA.length, pagesB.length);
  const threshold = getChannelDiffThreshold(options.sensitivity);
  const comparedPages: ComparedPageItem[] = [];

  let changedPagesCount = 0;
  let identicalPagesCount = 0;
  let totalAddedLines = 0;
  let totalRemovedLines = 0;
  let totalModifiedLines = 0;
  let sumSimilarity = 0;

  for (let i = 0; i < maxPages; i++) {
    const pageNum = i + 1;
    onProgress?.(
      74 + Math.round((pageNum / Math.max(1, maxPages)) * 22),
      `Menganalisis perbedaan teks & piksel halaman ${pageNum}/${maxPages}...`
    );

    const pA = pagesA[i] || null;
    const pB = pagesB[i] || null;

    if (pA && !pB) {
      const lineDiffs: LineDiffItem[] = pA.textLines.map((line, idx) => ({
        id: `ld_${pageNum}_rem_${idx}`,
        type: 'removed',
        lineA: line,
      }));
      changedPagesCount += 1;
      totalRemovedLines += lineDiffs.length;

      comparedPages.push({
        pageNum,
        status: 'removed-page',
        aspectRatio: pA.aspectRatio,
        previewAUrl: pA.previewUrl,
        previewBUrl: null,
        visualDiffUrl: null,
        visualDiffPercent: 100,
        changedPixels: pA.width * pA.height,
        addedLinesCount: 0,
        removedLinesCount: lineDiffs.length,
        modifiedLinesCount: 0,
        lineDiffs,
      });
      continue;
    }

    if (!pA && pB) {
      const lineDiffs: LineDiffItem[] = pB.textLines.map((line, idx) => ({
        id: `ld_${pageNum}_add_${idx}`,
        type: 'added',
        lineB: line,
      }));
      changedPagesCount += 1;
      totalAddedLines += lineDiffs.length;

      comparedPages.push({
        pageNum,
        status: 'added-page',
        aspectRatio: pB.aspectRatio,
        previewAUrl: null,
        previewBUrl: pB.previewUrl,
        visualDiffUrl: null,
        visualDiffPercent: 100,
        changedPixels: pB.width * pB.height,
        addedLinesCount: lineDiffs.length,
        removedLinesCount: 0,
        modifiedLinesCount: 0,
        lineDiffs,
      });
      continue;
    }

    // Kedua halaman tersedia -> jalankan Text Diff + Visual Pixel Diff
    const lineDiffs = diffPageLines(pA!.textLines, pB!.textLines, pageNum, options);
    const addedLinesCount = lineDiffs.filter((d) => d.type === 'added').length;
    const removedLinesCount = lineDiffs.filter((d) => d.type === 'removed').length;
    const modifiedLinesCount = lineDiffs.filter((d) => d.type === 'modified').length;

    const visual = computeVisualDiff(pA!.imageData, pB!.imageData, threshold);
    const hasTextChange = addedLinesCount + removedLinesCount + modifiedLinesCount > 0;
    const hasVisualChange = visual.visualDiffPercent > 0;

    const status: PageDiffStatus = hasTextChange || hasVisualChange ? 'changed' : 'identical';
    if (status === 'changed') {
      changedPagesCount += 1;
    } else {
      identicalPagesCount += 1;
    }

    totalAddedLines += addedLinesCount;
    totalRemovedLines += removedLinesCount;
    totalModifiedLines += modifiedLinesCount;
    sumSimilarity += Math.max(0, 100 - visual.visualDiffPercent);

    comparedPages.push({
      pageNum,
      status,
      aspectRatio: pB!.aspectRatio,
      previewAUrl: pA!.previewUrl,
      previewBUrl: pB!.previewUrl,
      visualDiffUrl: visual.visualDiffUrl,
      visualDiffPercent: visual.visualDiffPercent,
      changedPixels: visual.changedPixels,
      addedLinesCount,
      removedLinesCount,
      modifiedLinesCount,
      lineDiffs,
    });
  }

  onProgress?.(100, 'Analisis perbandingan selesai.');

  const overallVisualSimilarityPercent =
    maxPages > 0 ? Number((sumSimilarity / maxPages).toFixed(1)) : 100;

  return {
    fileAName: fileA.name,
    fileASize: fileA.size,
    pagesACount: pagesA.length,
    fileBName: fileB.name,
    fileBSize: fileB.size,
    pagesBCount: pagesB.length,
    totalComparedPages: maxPages,
    changedPagesCount,
    identicalPagesCount,
    totalAddedLines,
    totalRemovedLines,
    totalModifiedLines,
    overallVisualSimilarityPercent,
    pages: comparedPages,
    comparedAt: new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'full',
      timeStyle: 'short',
    }).format(new Date()),
  };
}

export async function exportComparisonReportPdf(result: ComparePdfResult): Promise<{
  blob: Blob;
  fileName: string;
}> {
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  let page = pdfDoc.addPage([595.28, 841.89]);
  let cursorY = 780;

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < 56) {
      page = pdfDoc.addPage([595.28, 841.89]);
      cursorY = 790;
    }
  };

  // Header biru laporan
  page.drawRectangle({
    x: 42,
    y: 748,
    width: 511,
    height: 54,
    color: rgb(0.11, 0.31, 0.85),
  });
  page.drawText(sanitizeTextForWinAnsi('LAPORAN PERBANDINGAN DOKUMEN PDF', fontBold), {
    x: 56,
    y: 777,
    size: 13.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    sanitizeTextForWinAnsi(`Deyafa Arsetya ScorpioPDF - ${result.comparedAt}`, fontReg),
    {
      x: 56,
      y: 760,
      size: 9,
      font: fontReg,
      color: rgb(0.86, 0.92, 1),
    }
  );

  cursorY = 720;
  const summaryLines = [
    `Dokumen Asli (v1)   : ${result.fileAName} (${result.pagesACount} hal., ${formatBytes(result.fileASize)})`,
    `Dokumen Revisi (v2) : ${result.fileBName} (${result.pagesBCount} hal., ${formatBytes(result.fileBSize)})`,
    `Kesamaan Visual     : ${result.overallVisualSimilarityPercent}%`,
    `Ringkasan Halaman   : ${result.changedPagesCount} berubah, ${result.identicalPagesCount} identik dari ${result.totalComparedPages} hal.`,
    `Ringkasan Teks      : +${result.totalAddedLines} baris ditambah, -${result.totalRemovedLines} dihapus, ~${result.totalModifiedLines} diubah`,
  ];

  for (const sLine of summaryLines) {
    page.drawText(sanitizeTextForWinAnsi(sLine, fontReg), {
      x: 44,
      y: cursorY,
      size: 9.5,
      font: fontReg,
      color: rgb(0.08, 0.12, 0.2),
    });
    cursorY -= 16;
  }

  cursorY -= 10;

  for (const p of result.pages) {
    ensureSpace(70);
    const statusLabel =
      p.status === 'identical'
        ? 'IDENTIK'
        : p.status === 'added-page'
          ? 'HALAMAN BARU'
          : p.status === 'removed-page'
            ? 'HALAMAN DIHAPUS'
            : `BERUBAH (Piksel beda ${p.visualDiffPercent}%)`;

    page.drawRectangle({
      x: 42,
      y: cursorY - 6,
      width: 511,
      height: 22,
      color: p.status === 'identical' ? rgb(0.93, 0.98, 0.95) : rgb(0.99, 0.94, 0.95),
    });
    page.drawText(sanitizeTextForWinAnsi(`Halaman ${p.pageNum} - ${statusLabel}`, fontBold), {
      x: 50,
      y: cursorY,
      size: 10,
      font: fontBold,
      color: rgb(0.1, 0.14, 0.22),
    });
    cursorY -= 24;

    const changedDiffs = p.lineDiffs.filter((d) => d.type !== 'equal').slice(0, 25);
    if (changedDiffs.length === 0 && p.status === 'identical') {
      ensureSpace(16);
      page.drawText(
        sanitizeTextForWinAnsi('Tidak ditemukan perbedaan teks maupun visual pada halaman ini.', fontReg),
        { x: 52, y: cursorY, size: 8.5, font: fontReg, color: rgb(0.4, 0.46, 0.54) }
      );
      cursorY -= 16;
    } else {
      for (const d of changedDiffs) {
        ensureSpace(24);
        if (d.type === 'removed' || d.type === 'modified') {
          page.drawText(
            sanitizeTextForWinAnsi(`[-] ${(d.lineA || '').slice(0, 95)}`, fontReg),
            { x: 52, y: cursorY, size: 8.2, font: fontReg, color: rgb(0.75, 0.12, 0.24) }
          );
          cursorY -= 13;
        }
        if (d.type === 'added' || d.type === 'modified') {
          ensureSpace(16);
          page.drawText(
            sanitizeTextForWinAnsi(`[+] ${(d.lineB || '').slice(0, 95)}`, fontReg),
            { x: 52, y: cursorY, size: 8.2, font: fontReg, color: rgb(0.06, 0.5, 0.31) }
          );
          cursorY -= 13;
        }
      }
    }
    cursorY -= 8;
  }

  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' });
  const baseA = stripPdfExtension(result.fileAName).slice(0, 24);
  const baseB = stripPdfExtension(result.fileBName).slice(0, 24);
  const fileName = sanitizePdfFilename(`laporan-perbandingan_${baseA}_vs_${baseB}.pdf`);

  return { blob, fileName };
}
