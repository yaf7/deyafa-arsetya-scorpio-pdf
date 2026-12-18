import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
} from 'pdf-lib';

export interface ProtectPermissions {
  allowPrint: boolean;
  allowCopy: boolean;
  allowModify: boolean;
  allowAnnotate: boolean;
  allowForms: boolean;
  allowAssemble: boolean;
}

export interface ProtectOptions {
  userPassword: string; // Kata sandi untuk membuka dokumen (opsional jika hanya ingin mengunci izin)
  ownerPassword: string; // Kata sandi pemilik untuk mengubah izin / membuka pembatasan
  permissions: ProtectPermissions;
  outputName?: string;
}

export interface InspectProtectPdfResult {
  file: File;
  fileName: string;
  fileSize: number;
  totalPages: number;
  isAlreadyEncrypted: boolean;
  firstPageThumbnailUrl: string | null;
}

export interface ProtectPdfResult {
  blob: Blob;
  fileName: string;
  originalSize: number;
  encryptedSize: number;
  totalPages: number;
  hasUserPassword: boolean;
  hasOwnerPassword: boolean;
  permissions: ProtectPermissions;
}

// Konstanta padding standar PDF ISO 32000-1 Section 7.6.3
const PDF_PADDING = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

let pdfjsLibPromise: Promise<typeof import('pdfjs-dist')> | null = null;

export async function getPdfjs() {
  if (typeof window === 'undefined') {
    throw new Error('Lindungi PDF hanya dapat dijalankan di lingkungan peramban (browser).');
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

export function sanitizePdfFilename(rawName: string, fallback = 'dokumen_terlindungi.pdf'): string {
  const trimmed = rawName.trim();
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(/[/\\?%*:|"<>]/g, '_');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

// Implementasi MD5 murni (RFC 1321) untuk Web Browser (Web Crypto tidak menyediakan MD5)
const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = Array.from({ length: 64 }, (_, i) =>
  Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
);

export function md5Bytes(input: Uint8Array): Uint8Array {
  const origLen = input.length;
  const bitLen = origLen * 8;
  const padLen = ((56 - ((origLen + 1) % 64)) + 64) % 64;
  const totalLen = origLen + 1 + padLen + 8;

  const buf = new Uint8Array(totalLen);
  buf.set(input, 0);
  buf[origLen] = 0x80;

  const view = new DataView(buf.buffer);
  view.setUint32(totalLen - 8, bitLen >>> 0, true);
  view.setUint32(totalLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301 >>> 0;
  let b0 = 0xefcdab89 >>> 0;
  let c0 = 0x98badcfe >>> 0;
  let d0 = 0x10325476 >>> 0;

  for (let offset = 0; offset < totalLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j++) {
      M[j] = view.getUint32(offset + j * 4, true);
    }

    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;

    for (let i = 0; i < 64; i++) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }

      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const s = MD5_S[i];
      B = (B + ((F << s) | (F >>> (32 - s)))) >>> 0;
    }

    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

function rc4Bytes(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const tmp = s[i];
    s[i] = s[j];
    s[j] = tmp;
  }

  const out = new Uint8Array(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k++) {
    a = (a + 1) & 0xff;
    b = (b + s[a]) & 0xff;
    const tmp = s[a];
    s[a] = s[b];
    s[b] = tmp;
    out[k] = data[k] ^ s[(s[a] + s[b]) & 0xff];
  }
  return out;
}

function padPasswordLatin1(pwd: string): Uint8Array {
  const out = new Uint8Array(32);
  const len = Math.min(32, pwd.length);
  for (let i = 0; i < len; i++) {
    out[i] = pwd.charCodeAt(i) & 0xff;
  }
  if (len < 32) {
    out.set(PDF_PADDING.subarray(0, 32 - len), len);
  }
  return out;
}

function bytesToHexUpper(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join('');
}

function generateRandomId16(): Uint8Array {
  const out = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < 16; i++) {
      out[i] = Math.floor(Math.random() * 256);
    }
  }
  return out;
}

function computePermissionInt(perms: ProtectPermissions): number {
  let p = -3904; // Base 32-bit int sesuai ISO 32000-1 Table 22 (Revision 3)
  if (perms.allowPrint) p |= 4 | 2048; // Print + High-Quality Print
  if (perms.allowModify) p |= 8;
  if (perms.allowCopy) p |= 16 | 512; // Copy + Accessibility extract
  if (perms.allowAnnotate) p |= 32;
  if (perms.allowForms) p |= 256;
  if (perms.allowAssemble) p |= 1024;
  return p;
}

function encryptObjectBytes(
  data: Uint8Array,
  objNum: number,
  genNum: number,
  fileKey: Uint8Array
): Uint8Array {
  const buf = new Uint8Array(fileKey.length + 5);
  buf.set(fileKey, 0);
  buf[fileKey.length] = objNum & 0xff;
  buf[fileKey.length + 1] = (objNum >> 8) & 0xff;
  buf[fileKey.length + 2] = (objNum >> 16) & 0xff;
  buf[fileKey.length + 3] = genNum & 0xff;
  buf[fileKey.length + 4] = (genNum >> 8) & 0xff;
  const objKey = md5Bytes(buf);
  return rc4Bytes(objKey, data);
}

export async function inspectPdfForProtect(file: File): Promise<InspectProtectPdfResult> {
  const fileBuffer = await file.arrayBuffer();

  // Cek apakah PDF sudah terenkripsi
  let isAlreadyEncrypted = false;
  let totalPages = 0;
  try {
    const doc = await PDFDocument.load(fileBuffer.slice(0));
    isAlreadyEncrypted = doc.isEncrypted;
    totalPages = doc.getPageCount();
  } catch {
    isAlreadyEncrypted = true;
  }

  let firstThumb: string | null = null;
  try {
    const pdfjs = await getPdfjs();
    const loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fileBuffer.slice(0)),
      cMapUrl: `${window.location.origin}/cmaps/`,
      cMapPacked: true,
    });
    const pdf = await loadingTask.promise;
    totalPages = pdf.numPages;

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
    // Jika file terenkripsi dengan User Password, PDF.js tanpa password akan melempar PasswordException
    isAlreadyEncrypted = true;
  }

  return {
    file,
    fileName: file.name,
    fileSize: file.size,
    totalPages,
    isAlreadyEncrypted,
    firstPageThumbnailUrl: firstThumb,
  };
}

/**
 * Mengenkripsi dokumen PDF dengan standar 128-bit RC4 (ISO 32000-1 V=2, R=3)
 * 100% lossless tanpa mengubah tata letak atau resolusi asli PDF.
 */
export async function executeProtectPdf(
  file: File,
  options: ProtectOptions,
  onProgress?: (percent: number, message: string) => void
): Promise<ProtectPdfResult> {
  const userPwd = options.userPassword || '';
  const effectiveOwnerPwd =
    options.ownerPassword.trim() ||
    userPwd ||
    bytesToHexUpper(generateRandomId16()).slice(0, 16);

  if (!userPwd && !options.ownerPassword.trim()) {
    throw new Error('Masukkan minimal kata sandi pembuka atau kata sandi pemilik.');
  }

  onProgress?.(15, 'Memuat struktur dokumen PDF asli...');
  const fileBuffer = await file.arrayBuffer();

  let srcDoc: PDFDocument;
  try {
    srcDoc = await PDFDocument.load(fileBuffer.slice(0));
  } catch {
    throw new Error(
      'Dokumen PDF ini sudah terkunci/terenkripsi. Silakan buka kuncinya terlebih dahulu menggunakan fitur Buka Kunci PDF sebelum menetapkan kata sandi baru.'
    );
  }

  const totalPages = srcDoc.getPageCount();
  srcDoc.setProducer('Deyafa Arsetya ScorpioPDF (128-bit RC4 Security)');
  srcDoc.setModificationDate(new Date());

  onProgress?.(35, 'Menyiapkan objek PDF tanpa object-stream...');
  // Serialize tanpa object streams agar setiap objek tak langsung bisa dienkripsi langsung
  const cleanBytes = await srcDoc.save({ useObjectStreams: false });
  const loaded = await PDFDocument.load(cleanBytes, { updateMetadata: false });

  onProgress?.(55, 'Menghitung kunci kriptografi 128-bit & hash izin...');
  const P = computePermissionInt(options.permissions);
  const fileId = generateRandomId16();

  // 1. Hitung nilai O (Algorithm 3.3, R=3)
  let oHash = md5Bytes(padPasswordLatin1(effectiveOwnerPwd));
  for (let i = 0; i < 50; i++) {
    oHash = md5Bytes(oHash);
  }
  let O = rc4Bytes(oHash, padPasswordLatin1(userPwd));
  for (let i = 1; i <= 19; i++) {
    const k = new Uint8Array(16);
    for (let j = 0; j < 16; j++) k[j] = oHash[j] ^ i;
    O = rc4Bytes(k, O);
  }

  // 2. Hitung kunci enkripsi berkas 128-bit (Algorithm 3.2, R=3)
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, P, true);
  const alg32In = new Uint8Array(32 + 32 + 4 + 16);
  alg32In.set(padPasswordLatin1(userPwd), 0);
  alg32In.set(O, 32);
  alg32In.set(pBytes, 64);
  alg32In.set(fileId, 68);

  let fileKey = md5Bytes(alg32In);
  for (let i = 0; i < 50; i++) {
    fileKey = md5Bytes(fileKey);
  }

  // 3. Hitung nilai U (Algorithm 3.5, R=3)
  const uIn = new Uint8Array(32 + 16);
  uIn.set(PDF_PADDING, 0);
  uIn.set(fileId, 32);
  let U16 = rc4Bytes(fileKey, md5Bytes(uIn));
  for (let i = 1; i <= 19; i++) {
    const k = new Uint8Array(16);
    for (let j = 0; j < 16; j++) k[j] = fileKey[j] ^ i;
    U16 = rc4Bytes(k, U16);
  }
  const U = new Uint8Array(32);
  U.set(U16, 0);
  U.set(generateRandomId16(), 16); // 16 byte padding arbitrer sesuai spesifikasi R=3

  onProgress?.(75, 'Mengenkripsi seluruh aliran konten & string dokumen...');

  // 4. Enkripsi rekursif semua PDFString, PDFHexString, dan PDFRawStream
  const walkAndEncrypt = (val: unknown, objNum: number, genNum: number): unknown => {
    if (val instanceof PDFString || val instanceof PDFHexString) {
      const raw = val.asBytes();
      const encrypted = encryptObjectBytes(raw, objNum, genNum, fileKey);
      return PDFHexString.of(bytesToHexUpper(encrypted));
    }
    if (val instanceof PDFArray) {
      const arr = val.asArray();
      for (let idx = 0; idx < arr.length; idx++) {
        val.set(idx, walkAndEncrypt(arr[idx], objNum, genNum) as never);
      }
      return val;
    }
    if (val instanceof PDFDict) {
      for (const [k, v] of val.entries()) {
        val.set(k, walkAndEncrypt(v, objNum, genNum) as never);
      }
      return val;
    }
    return val;
  };

  for (const [ref, obj] of Array.from(loaded.context.enumerateIndirectObjects())) {
    if (obj instanceof PDFRawStream) {
      walkAndEncrypt(obj.dict, ref.objectNumber, ref.generationNumber);
      const encrypted = encryptObjectBytes(
        obj.contents,
        ref.objectNumber,
        ref.generationNumber,
        fileKey
      );
      loaded.context.assign(ref, PDFRawStream.of(obj.dict, encrypted));
    } else {
      walkAndEncrypt(obj, ref.objectNumber, ref.generationNumber);
    }
  }

  // 5. Daftarkan kamus /Encrypt dan Trailer /ID
  const encryptDict = loaded.context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(P),
    O: PDFHexString.of(bytesToHexUpper(O)),
    U: PDFHexString.of(bytesToHexUpper(U)),
  });
  const encryptRef = loaded.context.register(encryptDict);
  loaded.context.trailerInfo.Encrypt = encryptRef;

  const idHex = PDFHexString.of(bytesToHexUpper(fileId));
  loaded.context.trailerInfo.ID = loaded.context.obj([idHex, idHex]);

  onProgress?.(92, 'Menyusun berkas PDF terenkripsi...');
  const encryptedBytes = await loaded.save({ useObjectStreams: false });
  const blob = new Blob([encryptedBytes as unknown as BlobPart], { type: 'application/pdf' });
  const rawBase = stripPdfExtension(file.name);
  const outputFileName = sanitizePdfFilename(
    options.outputName || `${rawBase}_terlindungi.pdf`
  );

  onProgress?.(100, 'Selesai!');

  return {
    blob,
    fileName: outputFileName,
    originalSize: file.size,
    encryptedSize: blob.size,
    totalPages,
    hasUserPassword: userPwd.length > 0,
    hasOwnerPassword: options.ownerPassword.trim().length > 0 || userPwd.length > 0,
    permissions: options.permissions,
  };
}
