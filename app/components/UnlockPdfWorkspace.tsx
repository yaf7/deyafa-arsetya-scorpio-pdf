'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  formatBytes,
  getPdfjs,
  inspectPdfSecurity,
  InspectUnlockPdfResult,
  sanitizePdfFilename,
  stripPdfExtension,
  UnlockPdfResult,
  UnlockProgressInfo,
  UnlockQualityPreset,
  verifyAndUnlockPdf,
} from '@/app/lib/unlock-pdf';
import { Navbar } from './Navbar';

export function UnlockPdfWorkspace() {
  // Berkas & Status Keamanan
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectUnlockPdfResult | null>(null);
  const [isInspecting, setIsInspecting] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Input Verifikasi & Pengaturan
  const [password, setPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [quality, setQuality] = useState<UnlockQualityPreset>('high');
  const [preserveSearchableText, setPreserveSearchableText] = useState<boolean>(true);
  const [hasPermissionConsent, setHasPermissionConsent] = useState<boolean>(true);
  const [outputName, setOutputName] = useState<string>('');

  // Status Eksekusi
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progressInfo, setProgressInfo] = useState<UnlockProgressInfo | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);

  // Hasil Eksekusi
  const [result, setResult] = useState<UnlockPdfResult | null>(null);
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
      setPassword('');
      setShowPassword(false);
      setOutputName(`${stripPdfExtension(file.name)}-terbuka`);

      try {
        const inspected = await inspectPdfSecurity(file);
        setInspectData(inspected);
      } catch (err) {
        console.error('Error saat memeriksa keamanan PDF:', err);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal memeriksa struktur berkas PDF. Pastikan berkas valid.'
        );
        setSelectedFile(null);
        setInspectData(null);
      } finally {
        setIsInspecting(false);
      }
    },
    [clearResults]
  );

  // Reset Dokumen
  const handleResetDocument = () => {
    clearResults();
    setSelectedFile(null);
    setInspectData(null);
    setPassword('');
    setShowPassword(false);
    setLoadError(null);
    setProcessError(null);
    setOutputName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Clipboard Paste (Ctrl + V)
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

  // Drag & Drop Handlers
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

  // Eksekusi Buka Kunci PDF
  const handleUnlockSubmit = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedFile || !inspectData) return;

    if (!hasPermissionConsent) {
      setProcessError('Centang pernyataan izin resmi atas dokumen terlebih dahulu.');
      return;
    }

    if (inspectData.status === 'user-password-required' && !password) {
      setProcessError('Masukkan kata sandi pembuka dokumen PDF terlebih dahulu.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const unlocked = await verifyAndUnlockPdf(
        selectedFile,
        inspectData,
        {
          password,
          quality,
          preserveSearchableText,
          outputName,
        },
        (info) => setProgressInfo(info)
      );

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-terbuka`
      );
      const finalResult: UnlockPdfResult = {
        ...unlocked,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat membuka kunci PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Gagal membuka kunci dokumen PDF.'
      );
    } finally {
      setIsProcessing(false);
      setProgressInfo(null);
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

  return (
    <div className="min-h-screen bg-[#F8F9FC] text-slate-900 bg-dot-grid flex flex-col">
      <Navbar />

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10">
        {/* Breadcrumb Navigasi */}
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-sm text-slate-500">
          <Link href="/" className="hover:text-slate-900 transition-colors">
            Beranda
          </Link>
          <span>/</span>
          <span className="text-slate-500">Keamanan PDF</span>
          <span>/</span>
          <span className="font-semibold text-blue-700">Buka Kunci PDF</span>
        </nav>

        {/* Header Judul Fitur */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-100 text-blue-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Buka Kunci PDF (Unlock PDF)
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                100% Lokal & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Hapus proteksi kata sandi dan pembatasan izin cetak, salin, atau sunting pada dokumen PDF resmi secara aman langsung di peramban Anda.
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
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                    Pilih atau Tarik Berkas PDF Terkunci ke Sini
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
                    Pilih File PDF Terkunci
                  </button>
                </div>

                <p className="text-xs text-slate-400">
                  Dekripsi berjalan 100% di memori browser Anda. Kata sandi tidak pernah dikirim ke server mana pun.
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
                <h4 className="font-bold text-slate-900 text-sm">Deteksi Jenis Proteksi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Memeriksa otomatis apakah PDF terkunci kata sandi pembuka atau pembatasan izin cetak/salin/edit.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Bebas Cetak & Sunting</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Menghapus pembatasan Owner Password secara instan sehingga PDF dapat dicetak, digabung, atau diedit.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Teks Tetap Terindeks</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Menyertakan lapisan teks asli agar dokumen terbuka tetap bisa dicari (<kbd className="font-mono">Ctrl+F</kbd>) dan disalin.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Privasi Tanpa Kompromi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Berkas rahasia dan kata sandi Anda tidak pernah keluar dari perangkat lokal Anda sedikit pun.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* STATE 2: LOADING PEMERIKSAAN KEAMANAN */}
        {isInspecting && (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200/80 shadow-sm space-y-4 max-w-lg mx-auto">
            <div className="w-12 h-12 mx-auto rounded-full border-3 border-blue-200 border-t-blue-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900">Memeriksa Status Enkripsi PDF...</h3>
            <p className="text-sm text-slate-500">
              Menganalisis kunci keamanan, kamus enkripsi, dan izin akses dokumen...
            </p>
          </div>
        )}

        {/* STATE 3: WORKSPACE VERIFIKASI & BUKA KUNCI */}
        {selectedFile && inspectData && !result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* KOLOM KIRI: STATUS KEAMANAN & MATRIKS IZIN */}
            <div className="lg:col-span-7 space-y-6">
              {/* Info Berkas & Badge Status */}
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
                      {inspectData.totalPages !== null && (
                        <>
                          <span>•</span>
                          <span>{inspectData.totalPages} Halaman</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Status Badge */}
                {inspectData.status === 'user-password-required' && (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                    🔒 Terkunci Kata Sandi Pembuka
                  </span>
                )}
                {inspectData.status === 'owner-restricted' && (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-50 text-blue-800 border border-blue-200">
                    🛡️ Pembatasan Izin (Owner Lock)
                  </span>
                )}
                {inspectData.status === 'not-encrypted' && (
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                    ✓ Sudah Terbuka (Tanpa Kunci)
                  </span>
                )}
              </div>

              {/* Card Pratinjau atau Visual Dokumen Terkunci + Matriks Izin */}
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-6">
                <div className="flex flex-col sm:flex-row items-center gap-6">
                  {/* Thumbnail jika dapat dibaca, atau ikon gembok jika user-password */}
                  <div className="w-40 flex-shrink-0 flex justify-center">
                    {inspectData.firstPageThumbnailUrl ? (
                      <div className="rounded-xl overflow-hidden border border-slate-200 shadow-sm bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={inspectData.firstPageThumbnailUrl}
                          alt="Halaman 1"
                          className="w-full h-auto block"
                        />
                      </div>
                    ) : (
                      <div className="w-36 h-48 rounded-2xl bg-slate-50 border-2 border-dashed border-amber-300 flex flex-col items-center justify-center p-4 text-center space-y-2">
                        <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
                          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                          </svg>
                        </div>
                        <span className="text-[11px] font-bold text-amber-900">
                          Isi Terenkripsi
                        </span>
                        <span className="text-[10px] text-slate-500">
                          Menunggu verifikasi kata sandi
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Ringkasan & Matriks Izin */}
                  <div className="flex-1 space-y-4 w-full">
                    <div>
                      <h4 className="text-sm font-extrabold text-slate-900 mb-1">
                        Hasil Analisis Keamanan Dokumen
                      </h4>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {inspectData.encryptionDetail}
                      </p>
                    </div>

                    <div className="space-y-2">
                      <span className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        Status Hak Akses Saat Ini:
                      </span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {inspectData.restrictions.map((item) => (
                          <div
                            key={item.key}
                            className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                              item.isAllowed
                                ? 'bg-emerald-50/50 border-emerald-200/70 text-emerald-800'
                                : 'bg-rose-50/60 border-rose-200/70 text-rose-800'
                            }`}
                          >
                            <span className="font-medium truncate pr-2">{item.label}</span>
                            <span className="font-bold flex-shrink-0">
                              {item.isAllowed ? '✓ Bebas' : '✕ Terkunci'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* KOLOM KANAN: PANEL VERIFIKASI & EKSEKUSI */}
            <div className="lg:col-span-5">
              <form
                onSubmit={handleUnlockSubmit}
                className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-5"
              >
                <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                  <h3 className="text-base font-extrabold text-slate-900">
                    Verifikasi & Buka Kunci PDF
                  </h3>
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                </div>

                {/* Input Password */}
                {inspectData.status === 'user-password-required' ? (
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-slate-800">
                      Kata Sandi Pembuka PDF <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Masukkan kata sandi dokumen..."
                        autoFocus
                        className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/25 pr-12"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-blue-700"
                      >
                        {showPassword ? 'Tutup' : 'Lihat'}
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Kata sandi diverifikasi langsung secara lokal di browser Anda untuk mendekripsi seluruh isi dokumen.
                    </p>
                  </div>
                ) : inspectData.status === 'owner-restricted' ? (
                  <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/70 text-xs text-blue-900 space-y-1.5">
                    <p className="font-bold">Siap Dibuka Tanpa Kata Sandi</p>
                    <p className="text-blue-800/90 leading-relaxed">
                      Dokumen ini hanya membatasi izin cetak/salin/edit. Anda dapat langsung membuka seluruh kunci pembatasannya dengan tombol di bawah.
                    </p>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/70 text-xs text-emerald-900 space-y-1">
                    <p className="font-bold">Dokumen Sudah Bebas Kunci</p>
                    <p className="text-emerald-800/90">
                      PDF ini tidak memiliki kata sandi maupun pembatasan izin. Anda tetap dapat menyimpan salinan bersihnya.
                    </p>
                  </div>
                )}

                {/* Opsi Kualitas Rekonstruksi & Teks (untuk PDF terenkripsi) */}
                {inspectData.status !== 'not-encrypted' && (
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <div>
                      <label className="block text-xs font-bold text-slate-800 mb-1.5">
                        Kualitas Visual Dokumen Terbuka
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 text-xs">
                        {(
                          [
                            { id: 'standard', label: 'Standar', desc: 'Ringan' },
                            { id: 'high', label: 'Tinggi', desc: 'Tajam' },
                            { id: 'ultra', label: 'Ultra HD', desc: 'Cetak' },
                          ] as Array<{ id: UnlockQualityPreset; label: string; desc: string }>
                        ).map((q) => (
                          <button
                            key={q.id}
                            type="button"
                            onClick={() => setQuality(q.id)}
                            className={`p-2 rounded-xl border text-center transition-all ${
                              quality === q.id
                                ? 'border-blue-600 bg-blue-50 text-blue-900 font-bold shadow-2xs'
                                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                            }`}
                          >
                            <span className="block">{q.label}</span>
                            <span className="block text-[10px] text-slate-500 font-normal">
                              {q.desc}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer text-xs pt-1">
                      <input
                        type="checkbox"
                        checked={preserveSearchableText}
                        onChange={(e) => setPreserveSearchableText(e.target.checked)}
                        className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                      />
                      <span className="text-slate-700 leading-relaxed">
                        <strong className="block text-slate-800">
                          Pertahankan Lapisan Teks (Ctrl+F & Salin)
                        </strong>
                        Menyematkan kembali teks hasil dekripsi agar dokumen tetap bisa dicari dan disalin bebas.
                      </span>
                    </label>
                  </div>
                )}

                {/* Pernyataan Hak Resmi */}
                <label className="flex items-start gap-2.5 cursor-pointer text-xs pt-2 border-t border-slate-100">
                  <input
                    type="checkbox"
                    checked={hasPermissionConsent}
                    onChange={(e) => setHasPermissionConsent(e.target.checked)}
                    className="mt-0.5 rounded text-blue-600 focus:ring-blue-500"
                  />
                  <span className="text-slate-600 leading-relaxed">
                    Saya menyatakan memiliki izin dan hak resmi atas dokumen PDF ini untuk menghapus proteksinya.
                  </span>
                </label>

                {/* Nama Berkas Hasil */}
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

                {/* Progress Bar saat eksekusi */}
                {isProcessing && progressInfo && (
                  <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200/80 space-y-2">
                    <div className="flex justify-between text-xs font-semibold text-blue-900">
                      <span>{progressInfo.message}</span>
                      <span>{progressInfo.percent}%</span>
                    </div>
                    <div className="w-full bg-blue-200/60 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-blue-600 h-2 transition-all duration-150"
                        style={{ width: `${progressInfo.percent}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Error Banner */}
                {processError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>{processError}</span>
                  </div>
                )}

                {/* Tombol Utama (Crimson Rose CTA) */}
                <button
                  type="submit"
                  disabled={
                    isProcessing ||
                    !hasPermissionConsent ||
                    (inspectData.status === 'user-password-required' && !password)
                  }
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>Membuka Kunci PDF...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                      </svg>
                      <span>Buka Kunci & Simpan PDF</span>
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
                Kunci & Pembatasan PDF Berhasil Dihapus!
              </h3>
              <p className="text-sm text-slate-500">
                Dokumen Anda kini bebas kata sandi dan dapat dicetak, disalin, digabung, maupun disunting tanpa hambatan.
              </p>
            </div>

            {/* Ringkasan */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-around gap-4 text-xs sm:text-sm text-slate-600">
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Nama Berkas</span>
                <span className="font-bold text-slate-800">{result.fileName}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Ukuran Berkas</span>
                <span className="font-bold text-slate-800">{formatBytes(result.unlockedSize)}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Halaman Terbuka</span>
                <span className="font-bold text-blue-700">{result.totalPages} Halaman</span>
              </div>
              {result.extractedTextCount > 0 && (
                <div>
                  <span className="block text-slate-400 text-xs font-semibold">Teks Terindeks</span>
                  <span className="font-bold text-emerald-700">✓ Siap Cari & Salin</span>
                </div>
              )}
            </div>

            {/* Mini Preview Thumbnail Halaman */}
            {result.thumbnails.length > 0 && (
              <div className="flex items-center justify-center gap-3 overflow-x-auto py-1">
                {result.thumbnails.map((thumb, idx) => (
                  <div
                    key={idx}
                    className="w-20 rounded-xl overflow-hidden border border-slate-200 shadow-xs bg-white flex-shrink-0"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={thumb} alt={`Halaman ${idx + 1}`} className="w-full h-auto block" />
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleDownload}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-sm transition-all"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Unduh PDF Terbuka
              </button>

              <button
                type="button"
                onClick={handleResetDocument}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Buka Berkas PDF Lain
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
