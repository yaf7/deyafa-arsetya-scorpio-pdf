import { PDFDocument, PDFFont, StandardFonts } from 'pdf-lib';

export type PdfSecurityStatus =
  | 'user-password-required' // Terkunci kata sandi pembuka (User Password)
  | 'owner-restricted' // Terkunci izin/owner (bisa dilihat, tapi cetak/salin/edit dibatasi)
  | 'not-encrypted'; // Tidak terkunci sama sekali

export type UnlockQualityPreset = 'standard' | 'high' | 'ultra';

export interface RestrictionItem {
  key: string;
  label: string;
  isAllowed: boolean;
}

export interface InspectUnlockPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  status: PdfSecurityStatus;
  totalPages: number | null;
  firstPageThumbnailUrl: string | null;
  restrictions: RestrictionItem[];
  encryptionDetail: string;
}

export interface UnlockOptions {
  password: string;
  quality: UnlockQualityPreset;
  preserveSearchableText: boolean;
  outputName?: string;
}

export interface UnlockProgressInfo {
  currentPage: number;
  totalPages: number;
  percent: number;
  message: string;
}

export interface UnlockPdfResult {
  blob: Blob;
  fileName: string;
  originalSize: number;
  unlockedSize: number;
  totalPages: number;
  previousStatus: PdfSecurityStatus;
  extractedTextCount: number;
  thumbnails: string[];
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Buka Kunci PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_terbuka.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

function sanitizeTextForWinAnsi(rawText: string, font: PDFFont): string {
  const mapped = rawText
    .replace(/\r\n/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-');

  let result = '';
  for (const ch of mapped) {
    try {
      font.encodeText(ch);
      result += ch;
    } catch {
      result += ' ';
    }
  }
  return result;
}

function buildRestrictionList(
  permSet: Set<number> | null,
  PermissionFlag: {
    PRINT: number;
    MODIFY_CONTENTS: number;
    COPY: number;
    MODIFY_ANNOTATIONS: number;
    FILL_INTERACTIVE_FORMS: number;
    ASSEMBLE: number;
  }
): RestrictionItem[] {
  if (!permSet) {
    return [
      { key: 'print', label: 'Cetak Dokumen (Print)', isAllowed: true },
      { key: 'copy', label: 'Salin Teks & Gambar (Copy)', isAllowed: true },
      { key: 'modify', label: 'Sunting Isi Dokumen (Modify)', isAllowed: true },
      { key: 'annotate', label: 'Tambah Komentar & Anotasi', isAllowed: true },
      { key: 'forms', label: 'Isi Formulir Interaktif', isAllowed: true },
      { key: 'assemble', label: 'Susun / Putar / Hapus Halaman', isAllowed: true },
    ];
  }

  return [
    { key: 'print', label: 'Cetak Dokumen (Print)', isAllowed: permSet.has(PermissionFlag.PRINT) },
    { key: 'copy', label: 'Salin Teks & Gambar (Copy)', isAllowed: permSet.has(PermissionFlag.COPY) },
    {
      key: 'modify',
      label: 'Sunting Isi Dokumen (Modify)',
      isAllowed: permSet.has(PermissionFlag.MODIFY_CONTENTS),
    },
    {
      key: 'annotate',
      label: 'Tambah Komentar & Anotasi',
      isAllowed: permSet.has(PermissionFlag.MODIFY_ANNOTATIONS),
    },
    {
      key: 'forms',
      label: 'Isi Formulir Interaktif',
      isAllowed: permSet.has(PermissionFlag.FILL_INTERACTIVE_FORMS),
    },
    {
      key: 'assemble',
      label: 'Susun / Putar / Hapus Halaman',
      isAllowed: permSet.has(PermissionFlag.ASSEMBLE),
    },
  ];
}

/**
 * Memeriksa status enkripsi, kata sandi pembuka, dan pembatasan izin dokumen PDF.
 */
export async function inspectPdfSecurity(file: File): Promise<InspectUnlockPdfResult> {
  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();

  // Cek apakah pdf-lib mendeteksi kamus enkripsi tanpa ignoreEncryption
  let isPdfLibEncrypted = false;
  try {
    const doc = await PDFDocument.load(fileBuffer.slice(0));
    isPdfLibEncrypted = doc.isEncrypted;
  } catch {
    isPdfLibEncrypted = true;
  }

  // Coba muat tanpa password menggunakan PDF.js
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fileBuffer.slice(0)),
      cMapUrl: `${window.location.origin}/cmaps/`,
      cMapPacked: true,
    });

    const pdf = await loadingTask.promise;
    const totalPages = pdf.numPages;
    const permSet = await pdf.getPermissions();
    const restrictions = buildRestrictionList(permSet, pdfjs.PermissionFlag);

    // Render thumbnail halaman pertama
    let firstThumb: string | null = null;
    try {
      const p1 = await pdf.getPage(1);
      const vp1 = p1.getViewport({ scale: 1 });
      const scale = 280 / Math.max(vp1.width, 1);
      const vp = p1.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await p1.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        firstThumb = canvas.toDataURL('image/jpeg', 0.85);
      }
    } catch {
      firstThumb = null;
    }

    const hasRestrictedPerm = permSet !== null || isPdfLibEncrypted;

    return {
      file,
      fileName: file.name,
      fileSize: file.size,
      status: hasRestrictedPerm ? 'owner-restricted' : 'not-encrypted',
      totalPages,
      firstPageThumbnailUrl: firstThumb,
      restrictions,
      encryptionDetail: hasRestrictedPerm
        ? 'Dokumen terkunci oleh Izin Pemilik (Owner Password / Pembatasan Cetak & Edit). Dapat dibuka langsung tanpa kata sandi.'
        : 'Dokumen ini tidak terenkripsi dan tidak memiliki pembatasan kata sandi.',
    };
  } catch (err: unknown) {
    const errObj = err as { name?: string; code?: number; message?: string };
    if (errObj?.name === 'PasswordException' || errObj?.code === 1 || errObj?.code === 2) {
      return {
        file,
        fileName: file.name,
        fileSize: file.size,
        status: 'user-password-required',
        totalPages: null,
        firstPageThumbnailUrl: null,
        restrictions: [
          { key: 'open', label: 'Akses Buka Dokumen (User Password)', isAllowed: false },
          { key: 'print', label: 'Cetak Dokumen (Print)', isAllowed: false },
          { key: 'copy', label: 'Salin Teks & Gambar (Copy)', isAllowed: false },
          { key: 'modify', label: 'Sunting Isi Dokumen (Modify)', isAllowed: false },
        ],
        encryptionDetail:
          'Dokumen terenkripsi penuh dengan Kata Sandi Pembuka (User Password). Masukkan kata sandi resmi untuk membuka kunci.',
      };
    }

    throw new Error(
      errObj?.message ||
        'Gagal menganalisis struktur PDF. Pastikan berkas tidak rusak dan berformat PDF valid.'
    );
  }
}

/**
 * Mendekripsi dokumen PDF dengan verifikasi izin dan membangun ulang PDF bersih tanpa enkripsi.
 */
export async function verifyAndUnlockPdf(
  file: File,
  inspected: InspectUnlockPdfResult,
  options: UnlockOptions,
  onProgress?: (info: UnlockProgressInfo) => void
): Promise<UnlockPdfResult> {
  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();

  // Fast path jika dokumen ternyata memang tidak terenkripsi sama sekali
  if (inspected.status === 'not-encrypted') {
    onProgress?.({
      currentPage: 1,
      totalPages: inspected.totalPages || 1,
      percent: 50,
      message: 'Menyalin berkas PDF bersih tanpa pembatasan...',
    });

    const cleanDoc = await PDFDocument.load(fileBuffer.slice(0));
    const savedBytes = await cleanDoc.save();
    const blob = new Blob([savedBytes as unknown as BlobPart], { type: 'application/pdf' });
    const rawBase = stripPdfExtension(file.name);
    const outName = sanitizePdfFilename(options.outputName || `${rawBase}_terbuka`);

    return {
      blob,
      fileName: outName,
      originalSize: file.size,
      unlockedSize: blob.size,
      totalPages: cleanDoc.getPageCount(),
      previousStatus: inspected.status,
      extractedTextCount: 0,
      thumbnails: inspected.firstPageThumbnailUrl ? [inspected.firstPageThumbnailUrl] : [],
    };
  }

  // 1. Buka & dekripsi PDF melalui PDF.js menggunakan password yang diberikan (atau kosong untuk owner-restricted)
  onProgress?.({
    currentPage: 0,
    totalPages: inspected.totalPages || 1,
    percent: 8,
    message: 'Memverifikasi kunci dekripsi dokumen...',
  });

  let pdf;
  try {
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fileBuffer.slice(0)),
      password: options.password || '',
      cMapUrl: `${window.location.origin}/cmaps/`,
      cMapPacked: true,
    });
    pdf = await loadingTask.promise;
  } catch (err: unknown) {
    const errObj = err as { name?: string; code?: number; message?: string };
    if (errObj?.name === 'PasswordException') {
      if (errObj.code === 2) {
        throw new Error('Kata sandi salah. Periksa huruf besar/kecil atau spasi lalu coba lagi.');
      }
      throw new Error('Dokumen ini membutuhkan kata sandi pembuka yang valid.');
    }
    throw new Error(errObj?.message || 'Gagal mendekripsi berkas PDF.');
  }

  const totalPages = pdf.numPages;
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.Helvetica);

  const renderScale =
    options.quality === 'ultra' ? 2.8 : options.quality === 'high' ? 2.1 : 1.6;
  const jpegQuality =
    options.quality === 'ultra' ? 0.94 : options.quality === 'high' ? 0.9 : 0.84;

  const thumbnails: string[] = [];
  let extractedTextCount = 0;

  for (let i = 1; i <= totalPages; i++) {
    onProgress?.({
      currentPage: i,
      totalPages,
      percent: Math.min(94, Math.round(10 + (i / Math.max(totalPages, 1)) * 82)),
      message: `Mendekripsi & menyusun ulang halaman ${i} dari ${totalPages}...`,
    });

    const page = await pdf.getPage(i);
    const initialViewport = page.getViewport({ scale: 1 });
    const vW = initialViewport.width;
    const vH = initialViewport.height;

    const renderViewport = page.getViewport({ scale: renderScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport: renderViewport,
      }).promise;
    }

    // Simpan thumbnail ringan (maks 4 halaman pertama untuk preview ringkas)
    if (thumbnails.length < 4) {
      const tCanvas = document.createElement('canvas');
      const tW = 200;
      const tH = Math.max(1, Math.round((tW * canvas.height) / Math.max(canvas.width, 1)));
      tCanvas.width = tW;
      tCanvas.height = tH;
      const tCtx = tCanvas.getContext('2d');
      if (tCtx) {
        tCtx.drawImage(canvas, 0, 0, tW, tH);
        thumbnails.push(tCanvas.toDataURL('image/jpeg', 0.78));
      }
    }

    const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
    const base64 = dataUrl.split(',')[1];
    const binaryStr = atob(base64);
    const jpgBytes = new Uint8Array(binaryStr.length);
    for (let b = 0; b < binaryStr.length; b++) {
      jpgBytes[b] = binaryStr.charCodeAt(b);
    }

    const embeddedImg = await outDoc.embedJpg(jpgBytes);
    const outPage = outDoc.addPage([vW, vH]);
    outPage.drawImage(embeddedImg, {
      x: 0,
      y: 0,
      width: vW,
      height: vH,
    });

    // Sisipkan lapisan teks tak terlihat agar PDF hasil tetap bisa dicari (Ctrl+F) & disalin
    if (options.preserveSearchableText) {
      try {
        const textContent = await page.getTextContent();
        for (const item of textContent.items) {
          if (!('str' in item) || !item.str || !item.str.trim()) continue;
          const safeStr = sanitizeTextForWinAnsi(item.str, font);
          if (!safeStr.trim()) continue;

          const m = pdfjs.Util.transform(initialViewport.transform, item.transform);
          const fontSize = Math.max(
            4,
            Math.min(72, Math.hypot(item.transform[2], item.transform[3]) || item.height || 10)
          );
          const pdfX = Math.max(0, Math.min(vW - 4, m[4]));
          const pdfY = Math.max(0, Math.min(vH - 4, vH - m[5]));

          outPage.drawText(safeStr, {
            x: pdfX,
            y: pdfY,
            size: fontSize,
            font,
            opacity: 0,
          });
          extractedTextCount += 1;
        }
      } catch {
        // Abaikan jika ekstraksi teks pada halaman terhambat
      }
    }
  }

  onProgress?.({
    currentPage: totalPages,
    totalPages,
    percent: 98,
    message: 'Menyelesaikan berkas PDF bebas kunci...',
  });

  const baseTitle = stripPdfExtension(options.outputName?.trim() || `${stripPdfExtension(file.name)}_terbuka`);
  outDoc.setTitle(baseTitle);
  outDoc.setProducer('Deyafa Arsetya ScorpioPDF (Unlock PDF)');
  outDoc.setModificationDate(new Date());

  const finalBytes = await outDoc.save({ useObjectStreams: true });
  const blob = new Blob([finalBytes as unknown as BlobPart], { type: 'application/pdf' });
  const outName = sanitizePdfFilename(options.outputName || `${stripPdfExtension(file.name)}_terbuka`);

  return {
    blob,
    fileName: outName,
    originalSize: file.size,
    unlockedSize: blob.size,
    totalPages,
    previousStatus: inspected.status,
    extractedTextCount,
    thumbnails,
  };
}
