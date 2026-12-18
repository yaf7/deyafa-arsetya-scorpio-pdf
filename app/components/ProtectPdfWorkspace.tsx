'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  executeProtectPdf,
  formatBytes,
  getPdfjs,
  inspectPdfForProtect,
  InspectProtectPdfResult,
  ProtectPdfResult,
  ProtectPermissions,
  sanitizePdfFilename,
  stripPdfExtension,
} from '@/app/lib/protect-pdf';
import { Navbar } from './Navbar';

function evaluatePasswordStrength(pwd: string): {
  score: number;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!pwd) {
    return {
      score: 0,
      label: 'Belum diisi',
      barClass: 'bg-slate-200',
      textClass: 'text-slate-400',
    };
  }
  let score = 0;
  if (pwd.length >= 6) score += 1;
  if (pwd.length >= 10) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (score <= 1) {
    return { score: 25, label: 'Lemah', barClass: 'bg-rose-500', textClass: 'text-rose-600' };
  }
  if (score <= 2) {
    return { score: 50, label: 'Sedang', barClass: 'bg-amber-500', textClass: 'text-amber-600' };
  }
  if (score <= 3) {
    return { score: 75, label: 'Kuat', barClass: 'bg-blue-600', textClass: 'text-blue-700' };
  }
  return {
    score: 100,
    label: 'Sangat Kuat',
    barClass: 'bg-emerald-500',
    textClass: 'text-emerald-700',
  };
}

export function ProtectPdfWorkspace() {
  // Berkas & Inspeksi
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectProtectPdfResult | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Kata Sandi & Konfirmasi
  const [userPassword, setUserPassword] = useState<string>('');
  const [confirmUserPassword, setConfirmUserPassword] = useState<string>('');
  const [ownerPassword, setOwnerPassword] = useState<string>('');
  const [showUserPwd, setShowUserPwd] = useState<boolean>(false);
  const [showOwnerPwd, setShowOwnerPwd] = useState<boolean>(false);

  // Hak Akses / Permissions
  const [permissions, setPermissions] = useState<ProtectPermissions>({
    allowPrint: false,
    allowCopy: false,
    allowModify: false,
    allowAnnotate: false,
    allowForms: false,
    allowAssemble: false,
  });

  // Output & Status Eksekusi
  const [outputName, setOutputName] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [result, setResult] = useState<ProtectPdfResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop File
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);

  // Preload PDF.js
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup URL on unmount
  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  const clearResults = useCallback(() => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setResult(null);
    setResultUrl(null);
  }, []);

  // Seleksi File PDF
  const handleSelectFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        setLoadError('Pilih berkas berformat PDF yang valid (.pdf).');
        return;
      }

      setLoadError(null);
      setProcessError(null);
      clearResults();

      setIsInspecting(true);
      setSelectedFile(file);
      setInspectData(null);
      setUserPassword('');
      setConfirmUserPassword('');
      setOwnerPassword('');
      setOutputName(`${stripPdfExtension(file.name)}-terlindungi`);

      try {
        const inspected = await inspectPdfForProtect(file);
        setInspectData(inspected);
      } catch (err) {
        console.error('Error saat memeriksa PDF:', err);
        setLoadError(
          err instanceof Error ? err.message : 'Gagal membaca berkas PDF.'
        );
        setSelectedFile(null);
        setInspectData(null);
      } finally {
        setIsInspecting(false);
      }
    },
    [clearResults]
  );

  const handleResetDocument = () => {
    clearResults();
    setSelectedFile(null);
    setInspectData(null);
    setUserPassword('');
    setConfirmUserPassword('');
    setOwnerPassword('');
    setLoadError(null);
    setProcessError(null);
    setOutputName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Clipboard Paste
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (selectedFile || !e.clipboardData?.files?.length) return;
      const pdf = Array.from(e.clipboardData.files).find(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      if (pdf) {
        e.preventDefault();
        void handleSelectFile(pdf);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleSelectFile, selectedFile]);

  // Drag & Drop
  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current -= 1;
    if (dragDepthRef.current <= 0) {
      dragDepthRef.current = 0;
      setIsDraggingFile(false);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void handleSelectFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleSelectFile(e.target.files[0]);
    }
  };

  const strength = useMemo(() => evaluatePasswordStrength(userPassword), [userPassword]);
  const passwordsMismatch =
    userPassword.length > 0 &&
    confirmUserPassword.length > 0 &&
    userPassword !== confirmUserPassword;

  const hasAnyPassword = userPassword.length > 0 || ownerPassword.trim().length > 0;

  // Preset Izin Cepat
  const applyPreset = (preset: 'lock-all' | 'print-only' | 'read-only') => {
    if (preset === 'lock-all') {
      setPermissions({
        allowPrint: false,
        allowCopy: false,
        allowModify: false,
        allowAnnotate: false,
        allowForms: false,
        allowAssemble: false,
      });
    } else if (preset === 'print-only') {
      setPermissions({
        allowPrint: true,
        allowCopy: false,
        allowModify: false,
        allowAnnotate: false,
        allowForms: false,
        allowAssemble: false,
      });
    } else if (preset === 'read-only') {
      setUserPassword('');
      setConfirmUserPassword('');
      setPermissions({
        allowPrint: false,
        allowCopy: false,
        allowModify: false,
        allowAnnotate: false,
        allowForms: false,
        allowAssemble: false,
      });
    }
  };

  // Eksekusi Enkripsi PDF
  const handleProtectSubmit = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedFile || !inspectData) return;

    if (inspectData.isAlreadyEncrypted) {
      setProcessError(
        'PDF ini sudah terenkripsi. Buka kuncinya terlebih dahulu menggunakan fitur Buka Kunci PDF.'
      );
      return;
    }

    if (!hasAnyPassword) {
      setProcessError('Masukkan Kata Sandi Pembuka atau Kata Sandi Pemilik terlebih dahulu.');
      return;
    }

    if (userPassword && confirmUserPassword && userPassword !== confirmUserPassword) {
      setProcessError('Konfirmasi kata sandi pembuka tidak cocok.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const protectedRes = await executeProtectPdf(
        selectedFile,
        {
          userPassword,
          ownerPassword,
          permissions,
          outputName,
        },
        (percent, message) => setProgress({ percent, message })
      );

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-terlindungi`
      );
      const finalResult: ProtectPdfResult = {
        ...protectedRes,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat mengenkripsi PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Gagal mengenkripsi berkas PDF.'
      );
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const handleDownload = () => {
    if (!result || !resultUrl) return;
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = result.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const permissionItems: Array<{ key: keyof ProtectPermissions; label: string }> = [
    { key: 'allowPrint', label: 'Izinkan Cetak Dokumen (Print)' },
    { key: 'allowCopy', label: 'Izinkan Salin Teks & Gambar (Copy)' },
    { key: 'allowModify', label: 'Izinkan Sunting Isi Dokumen (Modify)' },
    { key: 'allowAnnotate', label: 'Izinkan Tambah Anotasi & Komentar' },
    { key: 'allowForms', label: 'Izinkan Isi Formulir Interaktif' },
    { key: 'allowAssemble', label: 'Izinkan Susun / Putar / Hapus Halaman' },
  ];

  return (
    <div className="min-h-screen bg-[#F8F9FC] text-slate-900 bg-dot-grid flex flex-col">
      <Navbar />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900 transition-colors">
            Beranda
          </Link>
          <span>/</span>
          <span className="text-slate-500">Keamanan PDF</span>
          <span>/</span>
          <span className="font-semibold text-blue-700">Lindungi PDF</span>
        </nav>

        {/* Header */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-100 text-blue-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Lindungi PDF (Protect & Encrypt PDF)
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                128-bit RC4 • 100% Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Enkripsi dokumen PDF sensitif dengan kata sandi pembuka serta atur izin cetak, salin teks, dan penyuntingan dokumen secara lossless di browser Anda.
            </p>
          </div>

          {selectedFile && (
            <button
              onClick={handleResetDocument}
              type="button"
              className="self-start md:self-auto inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 rounded-xl transition-all shadow-2xs"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Ganti Berkas PDF
            </button>
          )}
        </div>

        {/* STATE 1: DROPZONE BERSIH */}
        {!selectedFile && (
          <div className="space-y-8">
            <div
              onDragEnter={handleDragEnter}
              onDragLeave={handleDragLeave}
              onDragOver={handleDragOver}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`relative border-2 border-dashed rounded-3xl p-8 sm:p-14 text-center cursor-pointer transition-all duration-200 bg-white ${
                isDraggingFile
                  ? 'border-blue-600 bg-blue-50/40 ring-4 ring-blue-500/10 scale-[1.005]'
                  : 'border-slate-300 hover:border-blue-500 hover:bg-slate-50/50 shadow-sm'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                className="hidden"
                onChange={handleFileInputChange}
              />

              <div className="max-w-md mx-auto space-y-4">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-50 text-blue-600 border border-blue-200/60 flex items-center justify-center shadow-xs">
                  <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                    Pilih atau Tarik Berkas PDF ke Sini
                  </h3>
                  <p className="text-sm text-slate-500">
                    Bisa juga tempel langsung dari clipboard dengan tombol{' '}
                    <kbd className="px-1.5 py-0.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded shadow-2xs">
                      Ctrl
                    </kbd>{' '}
                    +{' '}
                    <kbd className="px-1.5 py-0.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded shadow-2xs">
                      V
                    </kbd>
                  </p>
                </div>

                <div className="pt-2">
                  <button
                    type="button"
                    className="inline-flex items-center justify-center px-6 py-3 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm transition-colors"
                  >
                    Pilih File PDF
                  </button>
                </div>

                <p className="text-xs text-slate-400">
                  Enkripsi berlangsung 100% lokal di browser Anda. Kata sandi dan dokumen tidak pernah diunggah ke server.
                </p>
              </div>
            </div>

            {loadError && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-3">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>{loadError}</span>
              </div>
            )}

            {/* 4 Kartu Keunggulan */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Enkripsi 128-bit Standar PDF</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Menggunakan spesifikasi kriptografi ISO 32000-1 sehingga kompatibel penuh di Adobe Reader, Chrome, dan Edge.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Dua Lapisan Kata Sandi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Atur Kata Sandi Pembuka (*User Password*) untuk mengunci akses baca, serta Kata Sandi Pemilik (*Owner Password*).
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Kontrol Izin Granular</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Batasi siapa saja yang boleh mencetak, menyalin teks, mengedit isi, mengisi formulir, atau menyusun halaman.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Lossless & Tanpa Server</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Kualitas vektor, teks, dan tata letak PDF terjaga 100% asli tanpa kompresi ulang dan tanpa unggah ke internet.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* STATE 2: LOADING */}
        {isInspecting && (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200/80 shadow-sm space-y-4 max-w-lg mx-auto">
            <div className="w-12 h-12 mx-auto rounded-full border-3 border-blue-200 border-t-blue-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900">Memeriksa Struktur Dokumen PDF...</h3>
            <p className="text-sm text-slate-500">
              Memvalidasi halaman dan kesiapan berkas untuk enkripsi...
            </p>
          </div>
        )}

        {/* STATE 3: WORKSPACE ATUR KATA SANDI & IZIN */}
        {selectedFile && inspectData && !result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* KOLOM KIRI: INFO DOKUMEN & RINGKASAN PROTEKSI LIVE */}
            <div className="lg:col-span-6 space-y-6">
              {/* Info Berkas */}
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center flex-shrink-0 font-bold">
                    <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm sm:text-base truncate" title={selectedFile.name}>
                      {selectedFile.name}
                    </h3>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      <span>{formatBytes(selectedFile.size)}</span>
                      {inspectData.totalPages > 0 && (
                        <>
                          <span>•</span>
                          <span>{inspectData.totalPages} Halaman</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {inspectData.isAlreadyEncrypted ? (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    🔒 Sudah Terenkripsi
                  </span>
                ) : (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
                    ✓ Siap Dienkripsi
                  </span>
                )}
              </div>

              {/* Warning jika PDF sudah terenkripsi */}
              {inspectData.isAlreadyEncrypted && (
                <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 space-y-2 text-xs sm:text-sm">
                  <p className="font-bold">Dokumen Ini Sudah Memiliki Proteksi / Kata Sandi</p>
                  <p className="text-amber-800 leading-relaxed">
                    Untuk mengubah atau memasang kata sandi baru pada berkas yang sudah terkunci, silakan buka kuncinya terlebih dahulu menggunakan fitur <strong>Buka Kunci PDF</strong>.
                  </p>
                  <div className="pt-1">
                    <Link
                      href="/unlock-pdf"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs transition-colors"
                    >
                      Buka Fitur Buka Kunci PDF →
                    </Link>
                  </div>
                </div>
              )}

              {/* Card Thumbnail & Ringkasan Hak Akses yang Akan Diterapkan */}
              <div className="p-6 sm:p-7 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-5">
                <div className="flex flex-col sm:flex-row items-center gap-6">
                  {inspectData.firstPageThumbnailUrl && (
                    <div className="w-36 flex-shrink-0 rounded-xl overflow-hidden border border-slate-200 shadow-sm bg-white relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={inspectData.firstPageThumbnailUrl}
                        alt="Halaman 1"
                        className="w-full h-auto block"
                      />
                      {userPassword.length > 0 && (
                        <div className="absolute inset-0 bg-slate-900/30 backdrop-blur-[1px] flex items-center justify-center">
                          <span className="px-2.5 py-1 rounded-full bg-slate-900/90 text-white text-[10px] font-bold shadow">
                            🔒 Sandi Aktif
                          </span>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex-1 space-y-3 w-full">
                    <div>
                      <h4 className="text-sm font-extrabold text-slate-900">
                        Pratinjau Kebijakan Keamanan
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {userPassword
                          ? 'Pengguna wajib memasukkan Kata Sandi Pembuka saat membuka PDF ini.'
                          : ownerPassword.trim()
                          ? 'PDF dapat dibuka tanpa sandi, tetapi hak cetak, salin, & edit dibatasi sesuai aturan.'
                          : 'Masukkan kata sandi di sebelah kanan untuk mengaktifkan proteksi.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {permissionItems.map((item) => {
                        const allowed = permissions[item.key];
                        return (
                          <div
                            key={item.key}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-[11px] ${
                              allowed
                                ? 'bg-emerald-50/60 border-emerald-200/70 text-emerald-800'
                                : 'bg-rose-50/60 border-rose-200/70 text-rose-800'
                            }`}
                          >
                            <span className="truncate pr-1 font-medium">
                              {item.label.replace('Izinkan ', '')}
                            </span>
                            <span className="font-bold flex-shrink-0">
                              {allowed ? '✓ Diizinkan' : '✕ Dilarang'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* KOLOM KANAN: FORM KATA SANDI & IZIN */}
            <div className="lg:col-span-6">
              <form
                onSubmit={handleProtectSubmit}
                className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-5"
              >
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h3 className="text-base font-extrabold text-slate-900">
                    Pengaturan Kata Sandi & Izin
                  </h3>
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                </div>

                {/* Preset Cepat */}
                <div className="space-y-2">
                  <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    1. Preset Keamanan Cepat
                  </span>
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => applyPreset('lock-all')}
                      className="p-2 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 text-slate-700 font-semibold transition-colors"
                    >
                      🔒 Kunci Penuh
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('print-only')}
                      className="p-2 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 text-slate-700 font-semibold transition-colors"
                    >
                      🖨️ Boleh Cetak
                    </button>
                    <button
                      type="button"
                      onClick={() => applyPreset('read-only')}
                      className="p-2 rounded-xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/50 text-slate-700 font-semibold transition-colors"
                    >
                      👁️ Hanya Baca
                    </button>
                  </div>
                </div>

                {/* Kata Sandi Pembuka (User Password) */}
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    2. Atur Kata Sandi
                  </span>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-800">
                        Kata Sandi Pembuka Dokumen (User Password)
                      </label>
                      {userPassword && (
                        <span className={`text-[11px] font-bold ${strength.textClass}`}>
                          {strength.label}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type={showUserPwd ? 'text' : 'password'}
                        value={userPassword}
                        onChange={(e) => setUserPassword(e.target.value)}
                        placeholder="Kosongkan jika ingin PDF bisa dibuka tanpa sandi..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/25 pr-14"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUserPwd((p) => !p)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-blue-700"
                      >
                        {showUserPwd ? 'Tutup' : 'Lihat'}
                      </button>
                    </div>

                    {/* Strength Bar */}
                    {userPassword && (
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-200 ${strength.barClass}`}
                          style={{ width: `${strength.score}%` }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Konfirmasi Sandi Pembuka */}
                  {userPassword.length > 0 && (
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        Ulangi Kata Sandi Pembuka
                      </label>
                      <input
                        type={showUserPwd ? 'text' : 'password'}
                        value={confirmUserPassword}
                        onChange={(e) => setConfirmUserPassword(e.target.value)}
                        placeholder="Ketik ulang kata sandi pembuka..."
                        className={`w-full px-3.5 py-2 text-sm rounded-xl border focus:outline-none focus:ring-2 ${
                          passwordsMismatch
                            ? 'border-rose-400 focus:ring-rose-500/20'
                            : 'border-slate-300 focus:ring-blue-500/25'
                        }`}
                      />
                      {passwordsMismatch && (
                        <p className="text-[11px] font-semibold text-rose-600">
                          Kata sandi tidak cocok.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Kata Sandi Pemilik (Owner Password) */}
                  <div className="space-y-1 pt-1">
                    <label className="block text-xs font-bold text-slate-800">
                      Kata Sandi Pemilik / Izin (Owner Password){' '}
                      <span className="font-normal text-slate-400">
                        {userPassword ? '(Opsional)' : '(Wajib jika tanpa sandi pembuka)'}
                      </span>
                    </label>
                    <div className="relative">
                      <input
                        type={showOwnerPwd ? 'text' : 'password'}
                        value={ownerPassword}
                        onChange={(e) => setOwnerPassword(e.target.value)}
                        placeholder="Sandi admin untuk mengubah pembatasan izin dokumen..."
                        className="w-full px-3.5 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/25 pr-14"
                      />
                      <button
                        type="button"
                        onClick={() => setShowOwnerPwd((p) => !p)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-blue-700"
                      >
                        {showOwnerPwd ? 'Tutup' : 'Lihat'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* Hak Akses Dokumen */}
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <span className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    3. Pembatasan Hak Akses Dokumen
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {permissionItems.map((item) => (
                      <label
                        key={item.key}
                        className="flex items-center gap-2 p-2 rounded-xl border border-slate-200/80 bg-slate-50/60 hover:bg-blue-50/40 cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={permissions[item.key]}
                          onChange={(e) =>
                            setPermissions((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="rounded text-blue-600 focus:ring-blue-500"
                        />
                        <span className="font-medium text-slate-700">{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Nama Berkas Output */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <label className="block text-xs font-bold text-slate-800">
                    Nama Berkas Hasil
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      placeholder="nama-berkas"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 pr-12 font-mono text-slate-700"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                      .pdf
                    </span>
                  </div>
                </div>

                {/* Progress Bar */}
                {isProcessing && progress && (
                  <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200/80 space-y-2">
                    <div className="flex justify-between text-xs font-semibold text-blue-900">
                      <span>{progress.message}</span>
                      <span>{progress.percent}%</span>
                    </div>
                    <div className="w-full bg-blue-200/60 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-blue-600 h-2 transition-all duration-150"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {processError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>{processError}</span>
                  </div>
                )}

                {/* Primary CTA Crimson Rose */}
                <button
                  type="submit"
                  disabled={
                    isProcessing ||
                    inspectData.isAlreadyEncrypted ||
                    !hasAnyPassword ||
                    passwordsMismatch
                  }
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>Mengenkripsi Dokumen PDF...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                      </svg>
                      <span>Lindungi & Enkripsi PDF</span>
                    </>
                  )}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* STATE 4: HASIL BERHASIL */}
        {result && resultUrl && (
          <div className="max-w-2xl mx-auto p-8 rounded-3xl bg-white border border-slate-200/80 shadow-md text-center space-y-6">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/60 flex items-center justify-center">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>

            <div className="space-y-2">
              <h3 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                Dokumen PDF Berhasil Dienkripsi!
              </h3>
              <p className="text-sm text-slate-500">
                File Anda kini terlindungi enkripsi 128-bit RC4 dan pembatasan hak akses sesuai pengaturan yang Anda pilih.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-around gap-4 text-xs sm:text-sm text-slate-600">
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Nama Berkas</span>
                <span className="font-bold text-slate-800">{result.fileName}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Ukuran Berkas</span>
                <span className="font-bold text-slate-800">{formatBytes(result.encryptedSize)}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Enkripsi</span>
                <span className="font-bold text-blue-700">128-bit RC4</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Sandi Pembuka</span>
                <span className="font-bold text-slate-800">
                  {result.hasUserPassword ? '🔒 Aktif' : '🔓 Tidak Ada (Hanya Izin)'}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleDownload}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-sm transition-all"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Unduh PDF Terenkripsi
              </button>

              <button
                type="button"
                onClick={handleResetDocument}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Lindungi Berkas Lain
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
