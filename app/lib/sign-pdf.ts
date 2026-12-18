import {
  degrees,
  PDFDocument,
  PDFFont,
  rgb,
  StandardFonts,
} from 'pdf-lib';
import {
  formatBytes,
  getPdfjs,
  hexToRgbNormalized,
  sanitizePdfFilename,
  sanitizeTextForWinAnsi,
  stripPdfExtension,
  visualPointToPdfPoint,
} from './edit-pdf';

export {
  formatBytes,
  getPdfjs,
  sanitizePdfFilename,
  stripPdfExtension,
};

export type SignatureCreationMode = 'draw' | 'type' | 'upload';
export type SignatureCategory = 'signature' | 'initial' | 'stamp';
export type TypedSignatureStyleId = 'cursive' | 'formal' | 'modern' | 'bold-serif';

export interface SignatureAsset {
  id: string;
  label: string;
  category: SignatureCategory;
  mode: SignatureCreationMode;
  dataUrl: string; // PNG transparan
  width: number;
  height: number;
  createdAt: number;
}

export interface PlacedSignatureElement {
  id: string;
  kind: 'signature';
  pageNum: number; // 1-indexed
  assetId: string;
  label: string;
  dataUrl: string;
  x: number; // normalized 0..1 dari kiri visual
  y: number; // normalized 0..1 dari atas visual
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  aspectRatio: number; // pixel width / height
  opacity: number; // 0.1..1.0
}

export interface PlacedSignTextElement {
  id: string;
  kind: 'text';
  pageNum: number; // 1-indexed
  fieldType: 'date' | 'name' | 'title' | 'custom';
  text: string;
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  fontFamily: 'Helvetica' | 'TimesRoman' | 'Courier';
  isBold: boolean;
  fontSize: number; // PDF points
  colorHex: string;
  opacity: number;
}

export type PlacedSignElement = PlacedSignatureElement | PlacedSignTextElement;

export interface SignPdfPageItem {
  pageNum: number;
  width: number;
  height: number;
  aspectRatio: number;
  previewUrl: string;
  thumbnailUrl: string;
  detectedSigWidgets: number;
}

export interface InspectSignPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: SignPdfPageItem[];
  sha256Hash: string;
  totalDetectedSigWidgets: number;
}

export interface SignPdfOptions {
  signerName: string;
  signerRole: string;
  signerLocation: string;
  appendAuditPage: boolean;
  outputName?: string;
}

export interface SignPdfResult {
  blob: Blob;
  fileName: string;
  fileSize: number;
  totalPages: number;
  signedPagesCount: number;
  totalElementsCount: number;
  sha256Hash: string;
  hasAuditPage: boolean;
}

export const TYPED_SIGNATURE_STYLES: Array<{
  id: TypedSignatureStyleId;
  label: string;
  fontCss: string;
}> = [
  {
    id: 'cursive',
    label: 'Kursif Klasik',
    fontCss: 'italic 76px "Brush Script MT", "Segoe Script", "Lucida Handwriting", cursive',
  },
  {
    id: 'formal',
    label: 'Kaligrafi Formal',
    fontCss: 'italic 600 64px Georgia, "Palatino Linotype", "Book Antiqua", serif',
  },
  {
    id: 'modern',
    label: 'Modern Ringkas',
    fontCss: 'italic 500 60px "Trebuchet MS", "Segoe UI", sans-serif',
  },
  {
    id: 'bold-serif',
    label: 'Inisial Tegas',
    fontCss: '700 62px "Times New Roman", Georgia, serif',
  },
];

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return 'unavailable';
  }
  const digest = await window.crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function dataUrlToPngBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const binaryStr = atob(base64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

/**
 * Memangkas piksel transparan di tepi kanvas agar kotak tanda tangan presisi tanpa margin kosong.
 */
export function cropCanvasToTransparentPng(
  sourceCanvas: HTMLCanvasElement,
  padding = 10
): { dataUrl: string; width: number; height: number } | null {
  const ctx = sourceCanvas.getContext('2d');
  if (!ctx) return null;

  const { width, height } = sourceCanvas;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3];
      if (alpha > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    return null;
  }

  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + padding * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + padding * 2);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW;
  outCanvas.height = cropH;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  outCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  return {
    dataUrl: outCanvas.toDataURL('image/png'),
    width: cropW,
    height: cropH,
  };
}

export function renderTypedSignatureToPng(
  text: string,
  styleId: TypedSignatureStyleId,
  colorHex: string
): { dataUrl: string; width: number; height: number } | null {
  const clean = text.trim();
  if (!clean) return null;

  const style =
    TYPED_SIGNATURE_STYLES.find((s) => s.id === styleId) || TYPED_SIGNATURE_STYLES[0];

  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = style.fontCss;
  ctx.fillStyle = colorHex;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(clean, canvas.width / 2, canvas.height / 2);

  return cropCanvasToTransparentPng(canvas, 14);
}

export async function imageFileToSignaturePng(
  file: File,
  removeWhiteBg: boolean,
  whiteThreshold = 215
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1200;
        const rawW = img.naturalWidth || img.width || 400;
        const rawH = img.naturalHeight || img.height || 200;
        const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
        const w = Math.max(1, Math.round(rawW * scale));
        const h = Math.max(1, Math.round(rawH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Gagal membuat kanvas pemroses gambar tanda tangan.'));
          return;
        }

        ctx.drawImage(img, 0, 0, w, h);

        if (removeWhiteBg) {
          const imgData = ctx.getImageData(0, 0, w, h);
          const d = imgData.data;
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i];
            const g = d[i + 1];
            const b = d[i + 2];
            const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
            if (luminance >= whiteThreshold) {
              d[i + 3] = 0;
            } else if (luminance >= whiteThreshold - 30) {
              // Feather lembut di tepi tinta agar tidak bergerigi
              const factor = (whiteThreshold - luminance) / 30;
              d[i + 3] = Math.round(d[i + 3] * factor);
            }
          }
          ctx.putImageData(imgData, 0, 0);
        }

        const cropped = cropCanvasToTransparentPng(canvas, 8);
        if (cropped) {
          resolve(cropped);
        } else {
          resolve({
            dataUrl: canvas.toDataURL('image/png'),
            width: w,
            height: h,
          });
        }
      };
      img.onerror = () => reject(new Error('Berkas gambar tanda tangan tidak dapat dibaca.'));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    reader.readAsDataURL(file);
  });
}

export function formatIndonesianDate(mode: 'long' | 'short' = 'long'): string {
  const now = new Date();
  if (mode === 'short') {
    const dd = String(now.getDate()).padStart(2, '0');
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now);
}

export async function inspectPdfForSign(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectSignPdfResult> {
  const fileBuffer = await file.arrayBuffer();
  const sha256Hash = await computeSha256Hex(fileBuffer.slice(0));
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
        'Berkas PDF ini dilindungi kata sandi. Buka kuncinya terlebih dahulu lewat fitur Buka Kunci PDF sebelum menandatangani.'
      );
    }
    throw new Error('Berkas PDF tidak valid atau rusak sehingga gagal dimuat.');
  }

  const totalPages = pdf.numPages;
  const pages: SignPdfPageItem[] = [];
  let totalDetectedSigWidgets = 0;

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

    let detectedSigWidgets = 0;
    try {
      const annotations = await page.getAnnotations();
      for (const ann of annotations) {
        const rec = ann as { subtype?: string; fieldType?: string };
        if (rec.subtype === 'Widget' && rec.fieldType === 'Sig') {
          detectedSigWidgets += 1;
        }
      }
    } catch {
      // Abaikan jika gagal membaca anotasi widget
    }
    totalDetectedSigWidgets += detectedSigWidgets;

    pages.push({
      pageNum: i,
      width: Math.round(initialViewport.width * 100) / 100,
      height: Math.round(initialViewport.height * 100) / 100,
      aspectRatio: initialViewport.width / Math.max(initialViewport.height, 1),
      previewUrl,
      thumbnailUrl,
      detectedSigWidgets,
    });

    onProgress?.(i, totalPages);
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
    sha256Hash,
    totalDetectedSigWidgets,
  };
}

export async function executeSignPdf(
  file: File,
  elements: PlacedSignElement[],
  options: SignPdfOptions,
  sha256Hash: string,
  onProgress?: (percent: number, message: string) => void
): Promise<SignPdfResult> {
  if (elements.length === 0) {
    throw new Error('Tambahkan setidaknya satu tanda tangan, paraf, atau teks sebelum menyimpan.');
  }

  onProgress?.(12, 'Memuat struktur dokumen PDF...');
  const fileBuffer = await file.arrayBuffer();

  let pdfDoc: PDFDocument;
  try {
    pdfDoc = await PDFDocument.load(fileBuffer.slice(0));
  } catch {
    throw new Error(
      'Dokumen PDF memiliki enkripsi pembatasan izin. Buka kunci dokumen terlebih dahulu melalui Buka Kunci PDF.'
    );
  }

  const totalPages = pdfDoc.getPageCount();
  const imageCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
  const fontCache = new Map<StandardFonts, PDFFont>();

  const getFont = async (
    family: 'Helvetica' | 'TimesRoman' | 'Courier',
    isBold: boolean
  ): Promise<PDFFont> => {
    let stdFont: StandardFonts = StandardFonts.Helvetica;
    if (family === 'TimesRoman') {
      stdFont = isBold ? StandardFonts.TimesRomanBold : StandardFonts.TimesRoman;
    } else if (family === 'Courier') {
      stdFont = isBold ? StandardFonts.CourierBold : StandardFonts.Courier;
    } else {
      stdFont = isBold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica;
    }
    const cached = fontCache.get(stdFont);
    if (cached) return cached;
    const embedded = await pdfDoc.embedFont(stdFont);
    fontCache.set(stdFont, embedded);
    return embedded;
  };

  const byPage = new Map<number, PlacedSignElement[]>();
  for (const el of elements) {
    const list = byPage.get(el.pageNum) || [];
    list.push(el);
    byPage.set(el.pageNum, list);
  }

  const signedPagesSet = new Set<number>();
  let processed = 0;

  onProgress?.(35, 'Membubuhkan tanda tangan & elemen ke halaman...');

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const pageEls = byPage.get(pageNum);
    if (!pageEls || pageEls.length === 0) continue;

    signedPagesSet.add(pageNum);
    const page = pdfDoc.getPage(pageNum - 1);
    const pageRotation = ((page.getRotation().angle % 360) + 360) % 360;
    const box = page.getCropBox() ||
      page.getMediaBox() || {
        x: 0,
        y: 0,
        width: page.getWidth(),
        height: page.getHeight(),
      };

    const vWidth = pageRotation === 90 || pageRotation === 270 ? box.height : box.width;
    const vHeight = pageRotation === 90 || pageRotation === 270 ? box.width : box.height;

    for (const el of pageEls) {
      const opacity = Math.max(0.1, Math.min(1, el.opacity));

      if (el.kind === 'signature') {
        let embeddedImg = imageCache.get(el.assetId);
        if (!embeddedImg) {
          embeddedImg = await pdfDoc.embedPng(dataUrlToPngBytes(el.dataUrl));
          imageCache.set(el.assetId, embeddedImg);
        }

        const vw = el.width * vWidth;
        const vh = el.height * vHeight;
        const vx = el.x * vWidth;
        const vy = (1 - (el.y + el.height)) * vHeight;
        const pt = visualPointToPdfPoint(box, pageRotation, vx, vy);

        page.drawImage(embeddedImg, {
          x: pt.x,
          y: pt.y,
          width: vw,
          height: vh,
          opacity,
          rotate: degrees(pageRotation),
        });
      } else {
        const font = await getFont(el.fontFamily, el.isBold);
        const safeText = sanitizeTextForWinAnsi(el.text || '', font);
        if (safeText.trim().length > 0) {
          const vw = el.width * vWidth;
          const vxText = el.x * vWidth + 2;
          const vyBaseline = (1 - el.y) * vHeight - 2 - el.fontSize * 0.85;
          const pt = visualPointToPdfPoint(box, pageRotation, vxText, vyBaseline);

          page.drawText(safeText, {
            x: pt.x,
            y: pt.y,
            size: el.fontSize,
            lineHeight: el.fontSize * 1.25,
            maxWidth: Math.max(24, vw - 4),
            font,
            color: hexToRgbNormalized(el.colorHex),
            opacity,
            rotate: degrees(pageRotation),
          });
        }
      }

      processed += 1;
      const pct = 35 + Math.round((processed / elements.length) * 45);
      onProgress?.(pct, `Memproses elemen ${processed} dari ${elements.length}...`);
    }
  }

  // Sematkan metadata audit penanda tangan
  const signedTimestamp = new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'full',
    timeStyle: 'medium',
  }).format(new Date());

  const signerSummary = options.signerName.trim() || 'Pengguna ScorpioPDF';
  pdfDoc.setProducer('Deyafa Arsetya ScorpioPDF — Tanda Tangan PDF');
  pdfDoc.setSubject(
    `Ditandatangani secara elektronik oleh ${signerSummary} pada ${signedTimestamp}`
  );
  pdfDoc.setKeywords([
    'ScorpioPDF',
    'Electronic Signature',
    `Signer:${signerSummary}`,
    `SHA256:${sha256Hash.slice(0, 24)}`,
  ]);

  // Lampirkan Halaman Ringkasan Jejak Audit SHA-256 jika diaktifkan
  if (options.appendAuditPage) {
    onProgress?.(84, 'Membuat halaman ringkasan jejak audit SHA-256...');
    const auditPage = pdfDoc.addPage([595.28, 841.89]);
    const fontBold = await getFont('Helvetica', true);
    const fontReg = await getFont('Helvetica', false);
    const fontMono = await getFont('Courier', false);

    // Header bar biru elegan
    auditPage.drawRectangle({
      x: 44,
      y: 742,
      width: 507,
      height: 54,
      color: rgb(0.11, 0.31, 0.85),
    });
    auditPage.drawText(
      sanitizeTextForWinAnsi('LEMBAR JEJAK AUDIT TANDA TANGAN ELEKTRONIK', fontBold),
      {
        x: 60,
        y: 771,
        size: 13,
        font: fontBold,
        color: rgb(1, 1, 1),
      }
    );
    auditPage.drawText(
      sanitizeTextForWinAnsi('Deyafa Arsetya ScorpioPDF - Pemrosesan Lokal 100% Di Browser', fontReg),
      {
        x: 60,
        y: 754,
        size: 9,
        font: fontReg,
        color: rgb(0.86, 0.92, 1),
      }
    );

    const rows: Array<{ label: string; value: string; mono?: boolean }> = [
      { label: 'Nama Dokumen Sumber', value: file.name },
      { label: 'Ukuran File Sumber', value: formatBytes(file.size) },
      { label: 'Penanda Tangan', value: signerSummary },
      {
        label: 'Jabatan / Peran',
        value: options.signerRole.trim() || '-',
      },
      {
        label: 'Lokasi Penandatanganan',
        value: options.signerLocation.trim() || '-',
      },
      { label: 'Waktu Pembuatan', value: signedTimestamp },
      {
        label: 'Halaman Ditandatangani',
        value: `Halaman ${Array.from(signedPagesSet).sort((a, b) => a - b).join(', ')} (${elements.length} elemen)`,
      },
      { label: 'Sidik Jari SHA-256 Asli', value: sha256Hash, mono: true },
    ];

    let cursorY = 702;
    for (const row of rows) {
      auditPage.drawRectangle({
        x: 44,
        y: cursorY - 22,
        width: 507,
        height: 36,
        color: rgb(0.97, 0.98, 0.99),
        borderColor: rgb(0.88, 0.91, 0.95),
        borderWidth: 0.75,
      });
      auditPage.drawText(sanitizeTextForWinAnsi(row.label, fontBold), {
        x: 56,
        y: cursorY,
        size: 8.5,
        font: fontBold,
        color: rgb(0.39, 0.45, 0.55),
      });
      const valFont = row.mono ? fontMono : fontReg;
      auditPage.drawText(sanitizeTextForWinAnsi(row.value, valFont), {
        x: 56,
        y: cursorY - 13,
        size: row.mono ? 8 : 10,
        maxWidth: 482,
        font: valFont,
        color: rgb(0.06, 0.09, 0.16),
      });
      cursorY -= 44;
    }

    // Kotak pratinjau tanda tangan pertama jika ada
    const firstSig = elements.find((el): el is PlacedSignatureElement => el.kind === 'signature');
    if (firstSig) {
      const embeddedPreview = imageCache.get(firstSig.assetId);
      if (embeddedPreview) {
        auditPage.drawRectangle({
          x: 44,
          y: cursorY - 92,
          width: 507,
          height: 82,
          color: rgb(1, 1, 1),
          borderColor: rgb(0.88, 0.91, 0.95),
          borderWidth: 0.75,
        });
        auditPage.drawText(
          sanitizeTextForWinAnsi('Spesimen Tanda Tangan / Paraf Digunakan:', fontBold),
          {
            x: 56,
            y: cursorY - 24,
            size: 8.5,
            font: fontBold,
            color: rgb(0.39, 0.45, 0.55),
          }
        );
        const maxH = 44;
        const drawW = Math.min(180, maxH * firstSig.aspectRatio);
        const drawH = drawW / Math.max(0.2, firstSig.aspectRatio);
        auditPage.drawImage(embeddedPreview, {
          x: 56,
          y: cursorY - 78,
          width: drawW,
          height: Math.min(maxH, drawH),
        });
      }
    }

    auditPage.drawText(
      sanitizeTextForWinAnsi(
        'Catatan: Halaman ini merangkum jejak audit visual & sidik jari SHA-256 dokumen asli sebelum pembubuhan tanda tangan elektronik.',
        fontReg
      ),
      {
        x: 44,
        y: 54,
        size: 8,
        maxWidth: 507,
        font: fontReg,
        color: rgb(0.45, 0.51, 0.6),
      }
    );
  }

  onProgress?.(94, 'Menyimpan berkas PDF bertanda tangan...');
  const savedBytes = await pdfDoc.save();
  const blob = new Blob([savedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const baseName = stripPdfExtension(file.name);
  const fileName = sanitizePdfFilename(
    options.outputName || `${baseName}-ditandatangani`,
    `${baseName}-ditandatangani.pdf`
  );

  return {
    blob,
    fileName,
    fileSize: blob.size,
    totalPages: pdfDoc.getPageCount(),
    signedPagesCount: signedPagesSet.size,
    totalElementsCount: elements.length,
    sha256Hash,
    hasAuditPage: options.appendAuditPage,
  };
}
