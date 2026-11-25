import { Document, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import { PDFDocument } from 'pdf-lib';

export type OcrLanguage = 'ind' | 'eng' | 'ind+eng';

export interface OcrLanguageConfig {
  id: OcrLanguage;
  name: string;
  tag: string;
  desc: string;
  flag: string;
}

export const OCR_LANGUAGES: Record<OcrLanguage, OcrLanguageConfig> = {
  ind: {
    id: 'ind',
    name: 'Bahasa Indonesia',
    tag: 'Rekomendasi Dokumen RI',
    desc: 'Dioptimalkan untuk teks resmi bahasa Indonesia, surat kedinasan, ijazah, KTP, dan arsip nasional.',
    flag: '🇮🇩',
  },
  eng: {
    id: 'eng',
    name: 'Bahasa Inggris (English)',
    tag: 'Standar Global',
    desc: 'Dioptimalkan untuk publikasi internasional, jurnal ilmiah, e-book, dan literatur berbahasa Inggris.',
    flag: '🇬🇧',
  },
  'ind+eng': {
    id: 'ind+eng',
    name: 'Bilingual (Indonesia + English)',
    tag: 'Paling Populer',
    desc: 'Mengenali perpaduan istilah bahasa Indonesia dan Inggris secara bersamaan (karya ilmiah, kontrak bisnis).',
    flag: '🌐',
  },
};

export interface OcrInspectedPage {
  pageNum: number;
  thumbnailUrl: string;
  width: number;
  height: number;
}

export interface InspectOcrPdfResult {
  fileName: string;
  fileSize: number;
  totalPages: number;
  pages: OcrInspectedPage[];
}

export interface OcrRecognizedPage {
  pageNum: number;
  text: string;
  confidence: number;
  thumbnailUrl?: string;
}

export interface GeneratedOcrResult {
  searchablePdfBlob: Blob;
  pdfFileName: string;
  txtBlob: Blob;
  txtFileName: string;
  docxBlob: Blob;
  docxFileName: string;
  fullText: string;
  pages: OcrRecognizedPage[];
  averageConfidence: number;
  processedPagesCount: number;
  languageUsed: OcrLanguage;
}

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('OCR PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let tesseractPromise: Promise<any> | null = null;

/**
 * Pemuat skrip Tesseract.js browser mandiri dari /public/tesseract/tesseract.min.js
 * Bebas dari konflik module format Turbopack maupun ketergantungan node worker_threads
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getTesseract(): Promise<any> {
  if (typeof window === 'undefined') {
    throw new Error('OCR PDF hanya dapat dijalankan di peramban.');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const existing = (window as any).Tesseract || (self as any).Tesseract || (globalThis as any).Tesseract;
  if (existing) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).Tesseract = existing;
    return existing;
  }

  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      // Cek apakah skrip sudah pernah disematkan di DOM
      const existingScript = document.querySelector('script[src*="tesseract.min.js"]');
      if (existingScript) {
        let attempts = 0;
        const checkInterval = setInterval(() => {
          attempts++;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const t = (window as any).Tesseract || (self as any).Tesseract || (globalThis as any).Tesseract;
          if (t) {
            clearInterval(checkInterval);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            (window as any).Tesseract = t;
            resolve(t);
          } else if (attempts > 50) {
            clearInterval(checkInterval);
            existingScript.remove();
            tesseractPromise = null;
            reject(new Error('Waktu tunggu pemuatan engine OCR Tesseract habis.'));
          }
        }, 100);
        return;
      }

      const script = document.createElement('script');
      script.src = '/tesseract/tesseract.min.js';
      script.async = true;
      script.onload = () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const t = (window as any).Tesseract || (self as any).Tesseract || (globalThis as any).Tesseract;
        if (t) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (window as any).Tesseract = t;
          resolve(t);
        } else {
          tesseractPromise = null;
          reject(new Error('Objek Tesseract tidak ditemukan setelah pemuatan skrip.'));
        }
      };
      script.onerror = () => {
        tesseractPromise = null;
        reject(new Error('Gagal memuat berkas /tesseract/tesseract.min.js dari server lokal.'));
      };
      document.head.appendChild(script);
    });
  }

  return tesseractPromise;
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

export function sanitizeFilename(name: string, ext = 'pdf', fallback = 'dokumen-ocr'): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '').trim();
  const base = clean || fallback;
  const cleanExt = ext.startsWith('.') ? ext.slice(1) : ext;
  return base.toLowerCase().endsWith(`.${cleanExt}`) ? base : `${base}.${cleanExt}`;
}

/**
 * Ekstrak teks digital tersemat dari halaman PDF jika dokumen bukan gambar murni
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function extractEmbeddedTextFromPage(page: any): Promise<string> {
  try {
    const textContent = await page.getTextContent();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lines = textContent.items.map((item: any) => item.str || '');
    return lines.join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

/**
 * Menganalisis berkas PDF dan merender thumbnail halaman untuk pratinjau seleksi
 */
export async function inspectPdfForOcr(
  file: File,
  onProgress?: (loaded: number, total: number) => void
): Promise<InspectOcrPdfResult> {
  const pdfjs = await getPdfjs();
  const buffer = await file.arrayBuffer();

  // Clone buffer agar tidak ter-detach oleh PDF.js transfer
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer.slice(0)),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
    cMapPacked: true,
  });

  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages;
  const pages: OcrInspectedPage[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 0.35 });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');

    let thumbnailUrl = '';
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({
        canvas,
        canvasContext: ctx,
        viewport,
      }).promise;
      thumbnailUrl = canvas.toDataURL('image/jpeg', 0.85);
    }

    pages.push({
      pageNum,
      thumbnailUrl,
      width: Math.round(viewport.width / 0.35),
      height: Math.round(viewport.height / 0.35),
    });
  }

  return {
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    pages,
  };
}

/**
 * Pembungkus dengan batas waktu (timeout) agar inisialisasi worker tidak menggantung
 */
function withTimeout<T>(promise: Promise<T>, ms: number, errorMsg: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(errorMsg)), ms)),
  ]);
}

/**
 * Buat Tesseract worker dengan strategi fallback bertingkat (Lokal Direct -> Lokal Blob -> CDN Default)
 */
async function createResilientOcrWorker(
  language: OcrLanguage,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onLog: (m: any) => void
// eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const Tesseract = await getTesseract();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  // Strategi 1: Paling optimal — Pekerja lokal tanpa blob URL agar .wasm dimuat relatif dari /tesseract/
  try {
    const worker = await withTimeout(
      Tesseract.createWorker(language, 1, {
        workerPath: `${origin}/tesseract/worker.min.js`,
        corePath: `${origin}/tesseract`,
        langPath: `${origin}/tesseract/lang`,
        workerBlobURL: false,
        gzip: true,
        logger: onLog,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        errorHandler: (e: any) => console.warn('Tesseract Strategi 1 warning:', e),
      }),
      15000,
      'Timeout Strategi 1 (local worker direct)'
    );
    return worker;
  } catch (err1) {
    console.warn('Strategi 1 gagal, mencoba Strategi 2 (local worker blob):', err1);
  }

  // Strategi 2: Pekerja lokal dengan blob URL
  try {
    const worker = await withTimeout(
      Tesseract.createWorker(language, 1, {
        workerPath: `${origin}/tesseract/worker.min.js`,
        corePath: `${origin}/tesseract`,
        langPath: `${origin}/tesseract/lang`,
        workerBlobURL: true,
        gzip: true,
        logger: onLog,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        errorHandler: (e: any) => console.warn('Tesseract Strategi 2 warning:', e),
      }),
      15000,
      'Timeout Strategi 2 (local worker blob)'
    );
    return worker;
  } catch (err2) {
    console.warn('Strategi 2 gagal, mencoba Strategi 3 (default Tesseract worker):', err2);
  }

  // Strategi 3: Default worker fallback (jsdelivr CDN)
  try {
    const worker = await withTimeout(
      Tesseract.createWorker(language, 1, {
        logger: onLog,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        errorHandler: (e: any) => console.warn('Tesseract Strategi 3 warning:', e),
      }),
      25000,
      'Timeout Strategi 3 (default worker)'
    );
    return worker;
  } catch (err3) {
    console.error('Seluruh strategi inisialisasi Tesseract gagal:', err3);
    throw new Error(
      'Gagal menginisialisasi engine OCR Tesseract di browser. Pastikan WebAssembly dan Web Worker diaktifkan.'
    );
  }
}

/**
 * Eksekusi OCR pada halaman terpilih:
 * 1. Menghasilkan Searchable PDF (.pdf) dengan teks yang bisa diblok/dicari
 * 2. Menghasilkan Teks Murni (.txt)
 * 3. Menghasilkan Dokumen Word (.docx)
 */
export async function executeOcrPdf(
  file: File,
  targetPageNumbers: number[],
  language: OcrLanguage,
  options: { outputName?: string } = {},
  onProgress?: (info: {
    step: number;
    totalSteps: number;
    currentPage: number;
    totalPages: number;
    message: string;
    percent: number;
  }) => void
): Promise<GeneratedOcrResult> {
  if (targetPageNumbers.length === 0) {
    throw new Error('Pilih minimal satu halaman untuk dipindai OCR.');
  }

  const pdfjs = await getPdfjs();
  const fileBuffer = await file.arrayBuffer();

  // Clone buffer untuk pdfjs agar buffer fileBuffer asli tidak neutered
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(fileBuffer.slice(0)),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
    cMapPacked: true,
  });
  const pdfDoc = await loadingTask.promise;

  onProgress?.({
    step: 1,
    totalSteps: targetPageNumbers.length + 2,
    currentPage: 0,
    totalPages: targetPageNumbers.length,
    message: `Menyiapkan engine OCR client-side (${language})...`,
    percent: 5,
  });

  // Buat pekerja OCR resilien
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let worker: any = null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    worker = await createResilientOcrWorker(language, (m: any) => {
      if (m.status === 'recognizing text') {
        const p = Math.round((m.progress || 0) * 100);
        onProgress?.({
          step: 2,
          totalSteps: targetPageNumbers.length + 2,
          currentPage: 1,
          totalPages: targetPageNumbers.length,
          message: `Menganalisis huruf & glif: ${p}%`,
          percent: Math.min(95, 10 + Math.round(p * 0.8)),
        });
      }
    });
  } catch (workerInitErr) {
    console.warn('Worker OCR tidak dapat diinisialisasi, beralih ke ekstraksi teks tersemat:', workerInitErr);
  }

  const recognizedPages: OcrRecognizedPage[] = [];
  const singlePdfByteArrays: Uint8Array[] = [];
  let totalConfidence = 0;

  try {
    for (let i = 0; i < targetPageNumbers.length; i++) {
      const pageNum = targetPageNumbers[i];
      const pageStep = i + 1;

      onProgress?.({
        step: pageStep + 1,
        totalSteps: targetPageNumbers.length + 2,
        currentPage: pageStep,
        totalPages: targetPageNumbers.length,
        message: `Memproses OCR pada lembar ke-${pageNum} (${pageStep}/${targetPageNumbers.length})...`,
        percent: Math.round(((pageStep - 0.5) / targetPageNumbers.length) * 80) + 10,
      });

      const page = await pdfDoc.getPage(pageNum);

      // Cek apakah halaman sudah memiliki teks digital tersemat
      const embeddedText = await extractEmbeddedTextFromPage(page);

      let pageText = embeddedText;
      let pageConf = embeddedText ? 95 : 0;

      // Jika ada pekerja Tesseract, jalankan pemindaian OCR dari kanvas
      if (worker) {
        try {
          // Batasi skala agar resolusi optimal untuk OCR tanpa membebani memori browser
          const baseViewport = page.getViewport({ scale: 1.0 });
          const targetWidth = Math.min(2000, Math.max(1200, Math.round(baseViewport.width * 1.5)));
          const dynamicScale = targetWidth / baseViewport.width;
          const viewport = page.getViewport({ scale: dynamicScale });

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(viewport.width));
          canvas.height = Math.max(1, Math.floor(viewport.height));
          const ctx = canvas.getContext('2d');

          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({
              canvas,
              canvasContext: ctx,
              viewport,
            }).promise;
            const dataUrl = canvas.toDataURL('image/png');

            // 1. Coba dengan opsi PDF & teks
            let recognizedOk = false;
            try {
              const ret = await worker.recognize(
                dataUrl,
                {},
                {
                  text: true,
                  pdf: true,
                }
              );
              const ocrText = (ret.data?.text || '').trim();
              if (ocrText.length > pageText.length) {
                pageText = ocrText;
              }
              pageConf = Math.round(ret.data?.confidence || (pageText ? 85 : 0));

              if (ret.data?.pdf) {
                if (ret.data.pdf instanceof Uint8Array) {
                  singlePdfByteArrays.push(ret.data.pdf);
                  recognizedOk = true;
                } else if (Array.isArray(ret.data.pdf)) {
                  singlePdfByteArrays.push(new Uint8Array(ret.data.pdf));
                  recognizedOk = true;
                }
              }
            } catch (pdfOcrErr) {
              console.warn(`Recognize dengan PDF gagal pada lembar ${pageNum}, mencoba teks saja:`, pdfOcrErr);
            }

            // 2. Fallback recognize teks saja jika PDF recognition gagal
            if (!recognizedOk) {
              try {
                const textOnlyRet = await worker.recognize(dataUrl, {}, { text: true });
                const ocrText = (textOnlyRet.data?.text || '').trim();
                if (ocrText.length > pageText.length) {
                  pageText = ocrText;
                }
                pageConf = Math.round(textOnlyRet.data?.confidence || (pageText ? 85 : 0));
              } catch (textErr) {
                console.warn(`Recognize teks saja pada lembar ${pageNum} gagal:`, textErr);
              }
            }
          }
        } catch (pageOcrErr) {
          console.warn(`Pemindaian OCR pada lembar ${pageNum} gagal, menggunakan teks tersemat:`, pageOcrErr);
        }
      }

      totalConfidence += pageConf;
      recognizedPages.push({
        pageNum,
        text: pageText || '[Tidak ada teks terdeteksi pada halaman ini]',
        confidence: pageConf,
      });
    }
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch (tErr) {
        console.warn('Worker terminate notice:', tErr);
      }
    }
  }

  onProgress?.({
    step: targetPageNumbers.length + 2,
    totalSteps: targetPageNumbers.length + 2,
    currentPage: targetPageNumbers.length,
    totalPages: targetPageNumbers.length,
    message: 'Mengompilasi Searchable PDF, dokumen Word, dan berkas teks...',
    percent: 95,
  });

  // 1. Kompilasi Searchable Multi-Page PDF
  let finalPdfDoc = await PDFDocument.create();
  if (singlePdfByteArrays.length > 0) {
    for (const pageBytes of singlePdfByteArrays) {
      try {
        const subDoc = await PDFDocument.load(pageBytes);
        const indices = subDoc.getPageIndices();
        const copied = await finalPdfDoc.copyPages(subDoc, indices);
        for (const p of copied) {
          finalPdfDoc.addPage(p);
        }
      } catch (subErr) {
        console.warn('Gagal menggabungkan halaman PDF OCR:', subErr);
      }
    }
  }

  // Fallback jika tidak ada halaman PDF terkompilasi dari Tesseract
  if (finalPdfDoc.getPageCount() === 0) {
    try {
      const srcDoc = await PDFDocument.load(fileBuffer.slice(0));
      const zeroBasedIndices = targetPageNumbers.map((n) => n - 1);
      const copied = await finalPdfDoc.copyPages(srcDoc, zeroBasedIndices);
      for (const p of copied) {
        finalPdfDoc.addPage(p);
      }
    } catch (fallbackPdfErr) {
      console.warn('Fallback copy original pages notice:', fallbackPdfErr);
    }
  }

  const baseTitle = options.outputName?.trim() || `${stripPdfExtension(file.name)}-ocr`;
  finalPdfDoc.setTitle(baseTitle);
  finalPdfDoc.setProducer('Deyafa Arsetya ScorpioPDF OCR Engine (Tesseract.js)');
  finalPdfDoc.setCreator('ScorpioPDF (https://scorpio-pdf.local)');
  finalPdfDoc.setModificationDate(new Date());

  const pdfBytes = await finalPdfDoc.save({ useObjectStreams: true });
  const copyPdf = new Uint8Array(pdfBytes.byteLength);
  copyPdf.set(pdfBytes);
  const searchablePdfBlob = new Blob([copyPdf.buffer], { type: 'application/pdf' });
  const pdfFileName = sanitizeFilename(baseTitle, 'pdf');

  // 2. Kompilasi Teks Murni (.txt)
  const fullText = recognizedPages
    .map(
      (p) =>
        `========================================\n` +
        `HALAMAN ${p.pageNum} (Akurasi: ${p.confidence}%)\n` +
        `========================================\n\n` +
        `${p.text || '[Tidak ada teks terdeteksi pada halaman ini]'}\n`
    )
    .join('\n\n');

  const txtBlob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
  const txtFileName = sanitizeFilename(baseTitle, 'txt');

  // 3. Kompilasi Dokumen Microsoft Word (.docx)
  let docxBlob: Blob;
  try {
    const docxSections: Paragraph[] = [];
    recognizedPages.forEach((p, idx) => {
      docxSections.push(
        new Paragraph({
          children: [
            new TextRun({
              text: `HALAMAN ${p.pageNum}`,
              bold: true,
              size: 28,
              color: '1E293B',
            }),
            new TextRun({
              text: `   (Skor Akurasi OCR: ${p.confidence}%)`,
              italics: true,
              size: 20,
              color: '64748B',
            }),
          ],
          spacing: { after: 200, before: idx > 0 ? 300 : 0 },
        })
      );

      const lines = (p.text || '').split('\n');
      lines.forEach((line) => {
        const trimmed = line.trim();
        if (trimmed) {
          docxSections.push(
            new Paragraph({
              children: [
                new TextRun({
                  text: trimmed,
                  size: 24,
                  font: 'Calibri',
                  color: '0F172A',
                }),
              ],
              spacing: { after: 120, line: 360 },
            })
          );
        }
      });

      if (idx < recognizedPages.length - 1) {
        docxSections.push(
          new Paragraph({
            children: [new PageBreak()],
          })
        );
      }
    });

    const wordDocument = new Document({
      title: baseTitle,
      creator: 'Deyafa Arsetya ScorpioPDF OCR',
      description: 'Teks hasil ekstraksi OCR client-side ScorpioPDF.',
      sections: [
        {
          properties: {
            page: {
              margin: {
                top: 1440,
                bottom: 1440,
                left: 1440,
                right: 1440,
              },
            },
          },
          children: docxSections,
        },
      ],
    });

    docxBlob = await Packer.toBlob(wordDocument);
  } catch (docxErr) {
    console.warn('Gagal mengompilasi docx, membuat fallback docx blob:', docxErr);
    docxBlob = new Blob([fullText], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  }
  const docxFileName = sanitizeFilename(baseTitle, 'docx');

  const avgConfidence =
    recognizedPages.length > 0 ? Math.round(totalConfidence / recognizedPages.length) : 0;

  onProgress?.({
    step: targetPageNumbers.length + 2,
    totalSteps: targetPageNumbers.length + 2,
    currentPage: targetPageNumbers.length,
    totalPages: targetPageNumbers.length,
    message: 'Selesai! Seluruh dokumen berhasil dikenali.',
    percent: 100,
  });

  return {
    searchablePdfBlob,
    pdfFileName,
    txtBlob,
    txtFileName,
    docxBlob,
    docxFileName,
    fullText,
    pages: recognizedPages,
    averageConfidence: avgConfidence,
    processedPagesCount: recognizedPages.length,
    languageUsed: language,
  };
}
