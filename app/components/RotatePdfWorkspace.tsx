'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  calculateIsPortrait,
  executeRotatePdf,
  formatBytes,
  GeneratedRotateResult,
  getPdfjs,
  inspectPdfForRotate,
  InspectRotatePdfResult,
  RotatePageItem,
  stripPdfExtension,
} from '@/app/lib/rotate-pdf';
import { Navbar } from './Navbar';

export function RotatePdfWorkspace() {
  // Berkas & Inspeksi
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectRotatePdfResult | null>(null);
  const [pages, setPages] = useState<RotatePageItem[]>([]);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Seleksi Halaman Aktif (Multi-Select)
  const [selectedPageNums, setSelectedPageNums] = useState<number[]>([]);

  // Pengaturan Output
  const [outputName, setOutputName] = useState<string>('');

  // Status Eksekusi
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processStatus, setProcessStatus] = useState<{
    message: string;
    percent: number;
  } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);

  // Hasil Eksekusi
  const [result, setResult] = useState<GeneratedRotateResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);

  // Preload PDF.js di latar belakang saat halaman dibuka
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup object URLs on unmount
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

      setIsLoadingPdf(true);
      setSelectedFile(file);
      setOutputName(`${stripPdfExtension(file.name)}-diputar`);

      try {
        const inspected = await inspectPdfForRotate(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });

        setInspectData(inspected);
        setPages(inspected.pages);
        // Default: semua halaman terpilih untuk kemudahan aksi massal
        setSelectedPageNums(inspected.pages.map((p) => p.pageNum));
      } catch (err) {
        console.error('Error saat membaca PDF:', err);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal membaca berkas PDF. Pastikan file tidak rusak atau dilindungi kata sandi.'
        );
        setSelectedFile(null);
        setInspectData(null);
        setPages([]);
      } finally {
        setIsLoadingPdf(false);
        setLoadProgress(null);
      }
    },
    [clearResults]
  );

  // Reset Dokumen
  const handleResetDocument = () => {
    clearResults();
    setSelectedFile(null);
    setInspectData(null);
    setPages([]);
    setSelectedPageNums([]);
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
      if (selectedFile) return;
      if (!e.clipboardData?.files?.length) return;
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

  // Drag & Drop File
  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current++;
    if (e.dataTransfer.types.includes('Files')) {
      setIsDraggingFile(true);
    }
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current--;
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

  // =========================================================================
  // LOGIKA MANIPULASI ROTASI HALAMAN
  // =========================================================================

  // Putar halaman tertentu (+90 atau -90 derajat)
  const rotateSinglePage = (pageNum: number, delta: number) => {
    setPages((prev) =>
      prev.map((item) => {
        if (item.pageNum !== pageNum) return item;
        const newRotation = (item.rotation + delta + 360) % 360;
        const effective = (item.originalRotation + newRotation) % 360;
        const isPortrait = calculateIsPortrait(item.width, item.height, effective);
        return {
          ...item,
          rotation: newRotation,
          effectiveRotation: effective,
          isPortrait,
        };
      })
    );
    clearResults();
  };

  // Putar seluruh halaman dalam dokumen
  const rotateAllPages = (delta: number) => {
    setPages((prev) =>
      prev.map((item) => {
        const newRotation = (item.rotation + delta + 360) % 360;
        const effective = (item.originalRotation + newRotation) % 360;
        const isPortrait = calculateIsPortrait(item.width, item.height, effective);
        return {
          ...item,
          rotation: newRotation,
          effectiveRotation: effective,
          isPortrait,
        };
      })
    );
    clearResults();
  };

  // Putar hanya halaman terpilih
  const rotateSelectedPages = (delta: number) => {
    if (selectedPageNums.length === 0) return;
    setPages((prev) =>
      prev.map((item) => {
        if (!selectedPageNums.includes(item.pageNum)) return item;
        const newRotation = (item.rotation + delta + 360) % 360;
        const effective = (item.originalRotation + newRotation) % 360;
        const isPortrait = calculateIsPortrait(item.width, item.height, effective);
        return {
          ...item,
          rotation: newRotation,
          effectiveRotation: effective,
          isPortrait,
        };
      })
    );
    clearResults();
  };

  // Reset seluruh rotasi ke posisi dokumen asli
  const resetAllRotations = () => {
    setPages((prev) =>
      prev.map((item) => ({
        ...item,
        rotation: 0,
        effectiveRotation: item.originalRotation % 360,
        isPortrait: calculateIsPortrait(item.width, item.height, item.originalRotation % 360),
      }))
    );
    clearResults();
  };

  // Preset Orientasi: Jadikan semua halaman Potret
  const makeAllPortrait = () => {
    setPages((prev) =>
      prev.map((item) => {
        if (item.isPortrait) return item;
        // Jika sedang lanskap, putar 90 searah jarum jam agar menjadi potret
        const newRotation = (item.rotation + 90) % 360;
        const effective = (item.originalRotation + newRotation) % 360;
        const isPortrait = calculateIsPortrait(item.width, item.height, effective);
        return {
          ...item,
          rotation: newRotation,
          effectiveRotation: effective,
          isPortrait,
        };
      })
    );
    clearResults();
  };

  // Preset Orientasi: Jadikan semua halaman Lanskap
  const makeAllLandscape = () => {
    setPages((prev) =>
      prev.map((item) => {
        if (!item.isPortrait) return item;
        // Jika sedang potret, putar 90 searah jarum jam agar menjadi lanskap
        const newRotation = (item.rotation + 90) % 360;
        const effective = (item.originalRotation + newRotation) % 360;
        const isPortrait = calculateIsPortrait(item.width, item.height, effective);
        return {
          ...item,
          rotation: newRotation,
          effectiveRotation: effective,
          isPortrait,
        };
      })
    );
    clearResults();
  };

  // =========================================================================
  // LOGIKA SELEKSI FILTER
  // =========================================================================

  const handleToggleSelectPage = (pageNum: number) => {
    setSelectedPageNums((prev) =>
      prev.includes(pageNum) ? prev.filter((p) => p !== pageNum) : [...prev, pageNum].sort((a, b) => a - b)
    );
  };

  const handleSelectAll = () => {
    setSelectedPageNums(pages.map((p) => p.pageNum));
  };

  const handleDeselectAll = () => {
    setSelectedPageNums([]);
  };

  const handleSelectOdd = () => {
    setSelectedPageNums(pages.filter((p) => p.pageNum % 2 !== 0).map((p) => p.pageNum));
  };

  const handleSelectEven = () => {
    setSelectedPageNums(pages.filter((p) => p.pageNum % 2 === 0).map((p) => p.pageNum));
  };

  // =========================================================================
  // EKSEKUSI PENYIMPANAN ROTASI
  // =========================================================================

  const handleSaveRotatedPdf = async () => {
    if (!selectedFile || pages.length === 0) return;

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const res = await executeRotatePdf(
        selectedFile,
        pages,
        outputName.trim() || undefined,
        (step, totalSteps, message) => {
          setProcessStatus({
            message,
            percent: Math.round((step / totalSteps) * 100),
          });
        }
      );

      const url = URL.createObjectURL(res.blob);
      activeUrlRef.current = url;
      setResultUrl(url);
      setResult(res);
    } catch (err) {
      console.error('Error saat menyimpan rotasi PDF:', err);
      const msg = err instanceof Error ? err.message : String(err);
      setProcessError(
        `Terjadi kegagalan saat menyimpan rotasi berkas PDF: ${msg}. Silakan coba kembali.`
      );
    } finally {
      setIsProcessing(false);
      setProcessStatus(null);
    }
  };

  // Hitung jumlah halaman yang mengalami perubahan rotasi
  const alteredPagesCount = pages.filter((p) => p.rotation !== 0).length;

  return (
    <div
      className="relative flex min-h-screen flex-col bg-[#F8F9FC] text-slate-900"
      onDragEnter={handleDragEnter}
      onDragLeave={handleDragLeave}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div
        className="bg-dot-grid pointer-events-none fixed inset-0 z-0 opacity-75"
        aria-hidden="true"
      />

      <Navbar />

      {/* OVERLAY DRAG & DROP FILE */}
      {isDraggingFile && (
        <div className="fixed inset-0 z-50 bg-purple-950/80 backdrop-blur-md flex flex-col items-center justify-center border-4 border-dashed border-purple-500 pointer-events-none transition-all animate-in fade-in">
          <div className="w-24 h-24 rounded-3xl bg-purple-600/30 flex items-center justify-center text-5xl mb-4 border border-purple-500/50 shadow-2xl">
            🔄
          </div>
          <h3 className="text-2xl md:text-3xl font-black text-white">Lepaskan Berkas PDF untuk Diputar</h3>
          <p className="text-purple-200 mt-2 text-sm md:text-base font-medium">
            Atur orientasi lembar halaman PDF secara satuan atau massal
          </p>
        </div>
      )}

      {/* Input File Tersembunyi */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        className="hidden"
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleSelectFile(e.target.files[0]);
          }
        }}
      />

      <main className="relative z-10 mx-auto flex w-full max-w-[1400px] flex-1 flex-col px-4 py-6 sm:px-6 lg:px-8">
        {/* Breadcrumb Navigasi */}
        <div className="mb-6 flex items-center justify-between gap-3 text-xs font-semibold text-slate-500">
          <div className="flex items-center gap-2">
            <Link href="/" className="hover:text-slate-800 transition flex items-center gap-1">
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                <path strokeLinecap="round" strokeLinejoin="round" d="m15 18-6-6 6-6" />
              </svg>
              <span>Semua Alat</span>
            </Link>
            <span>/</span>
            <span className="text-slate-400">EDIT PDF</span>
            <span>/</span>
            <span className="font-bold text-slate-900">Putar PDF</span>
          </div>

          {inspectData && (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-700 shadow-2xs border border-slate-200">
                <span className="text-purple-600 font-extrabold">🔄</span>
                <span className="max-w-[200px] truncate">{inspectData.fileName}</span>
                <span className="text-slate-400 font-mono text-[11px]">
                  ({inspectData.totalPages} Hal • {formatBytes(inspectData.fileSize)})
                </span>
              </span>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 shadow-2xs transition hover:border-slate-300 hover:bg-slate-50 cursor-pointer"
              >
                Ganti File
              </button>
              <button
                type="button"
                onClick={handleResetDocument}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 shadow-2xs transition hover:bg-rose-100 cursor-pointer"
              >
                Hapus
              </button>
            </div>
          )}
        </div>

        {/* Hero Section */}
        <div className="mb-8 text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-purple-200/90 bg-purple-50/80 px-3.5 py-1 text-xs font-bold text-purple-900 uppercase tracking-wider shadow-2xs">
            <svg className="h-3.5 w-3.5 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            EDIT PDF • Rotasi Halaman Lossless 90°, 180°, 270°
          </div>
          <h1 className="mt-3 font-display text-2xl font-black tracking-tight text-slate-950 sm:text-3xl md:text-4xl">
            Putar PDF — <span className="text-purple-700">Perbaiki Orientasi Lembar Halaman</span>
          </h1>
          <p className="mx-auto mt-2.5 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            Putar halaman yang terbalik atau miring ke kiri/kanan secara permanen tanpa merusak kualitas tulisan, font, maupun gambar. Putar per lembar satuan atau langsung seluruh berkas sekaligus. 100% lokal di browser Anda.
          </p>
        </div>

        {/* Notifikasi Pesan Kesalahan */}
        {(loadError || processError) && (
          <div className="mb-6 flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:text-sm shadow-xs">
            <div className="flex-1 font-medium">{loadError || processError}</div>
            <button
              onClick={() => {
                setLoadError(null);
                setProcessError(null);
              }}
              className="text-rose-500 hover:text-rose-700 font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* ========================================================================================= */}
        {/* KONDISI 1: BELUM ADA FILE (DROPZONE BERSIH TANPA PREVIEW DUMMY) */}
        {/* ========================================================================================= */}
        {!inspectData && (
          <div className="mx-auto w-full max-w-3xl space-y-8 animate-in fade-in zoom-in-95 duration-200">
            <div
              onClick={() => fileInputRef.current?.click()}
              className={`group relative flex cursor-pointer flex-col items-center justify-center rounded-3xl border-2 border-dashed p-10 sm:p-14 text-center transition-all duration-300 ${
                isDraggingFile
                  ? 'border-purple-500 bg-purple-50/70 shadow-2xl scale-[1.01]'
                  : 'border-slate-300/80 bg-white/95 shadow-xl shadow-slate-200/50 hover:border-purple-500 hover:bg-white hover:shadow-2xl'
              }`}
            >
              {/* Visual Icon */}
              <div className="relative mb-6 flex h-24 w-24 items-center justify-center rounded-3xl bg-gradient-to-tr from-purple-600 to-fuchsia-500 text-white shadow-lg shadow-purple-500/30 transition-transform duration-300 group-hover:scale-110">
                <svg className="h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <div className="absolute -bottom-2 -right-2 flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white shadow-md border-2 border-white">
                  <span className="text-[10px] font-black font-mono">90°</span>
                </div>
              </div>

              {isLoadingPdf ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-3 border-purple-600 border-t-transparent" />
                  <p className="text-base font-semibold text-slate-700">
                    Memuat dan merender pratinjau lembar PDF...
                  </p>
                  {loadProgress && (
                    <p className="text-xs text-slate-400 font-mono">
                      Merender lembar {loadProgress.loaded} dari {loadProgress.total}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <p className="font-display text-lg sm:text-xl font-black text-slate-900">
                    Pilih atau Tarik Berkas PDF ke Sini untuk Diputar
                  </p>
                  <p className="mt-2 max-w-md text-xs sm:text-sm text-slate-500 leading-relaxed">
                    Unggah berkas PDF yang orientasi halamannya ingin diperbaiki. Anda juga dapat menempelkan langsung dengan <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 border border-slate-300">Ctrl + V</kbd>.
                  </p>

                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        fileInputRef.current?.click();
                      }}
                      className="inline-flex items-center gap-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-bold py-3.5 px-6 shadow-[0_12px_28px_-6px_rgba(225,29,72,0.48)] transition-all cursor-pointer text-sm"
                    >
                      <svg className="h-4.5 w-4.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                      </svg>
                      <span>Pilih Berkas PDF dari Perangkat</span>
                    </button>
                  </div>

                  <div className="mt-8 flex flex-wrap items-center justify-center gap-4 text-[11px] font-semibold text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <span className="text-purple-600 font-bold">✓</span>
                      <span>Rotasi Lossless Tanpa Re-Kompresi</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-purple-600 font-bold">✓</span>
                      <span>Putar Satuan Lembar atau Seluruh Dokumen</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-purple-600 font-bold">✓</span>
                      <span>100% Client-Side Tanpa Server</span>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* 3 Kartu Keunggulan Fitur Putar PDF */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-purple-500/10 border border-purple-500/20 text-purple-700 flex items-center justify-center text-xl mb-3 font-bold">
                  ⚡
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Lossless &amp; Sangat Cepat</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Hanya memperbarui kamus rotasi internal PDF. Teks, gambar, dan elemen vektor tetap mempertahankan resolusi aslinya 100%.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-fuchsia-500/10 border border-fuchsia-500/20 text-fuchsia-700 flex items-center justify-center text-xl mb-3 font-bold">
                  🎯
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Seleksi Halaman Fleksibel</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Tersedia filter pintar untuk memilih halaman Ganjil/Genap secara instan—sangat berguna bagi dokumen scan bolak-balik.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 flex items-center justify-center text-xl mb-3 font-bold">
                  🔒
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Privasi Dokumen Terjaga</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Seluruh pemutaran orientasi dilakukan langsung di memori browser Anda. Tidak ada data yang diunggah ke cloud atau server luar.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================================= */}
        {/* KONDISI 2: FILE TERPILIH & WORKSPACE ROTASI AKTIF */}
        {/* ========================================================================================= */}
        {inspectData && (
          <div className="space-y-6">
            {/* Panel Pengaturan & Tombol Aksi Putar Massal */}
            <div className="rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-xl shadow-slate-200/50 space-y-6">
              {/* Header Panel */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-5">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <span className="text-purple-600">⚙️</span> Kontrol Orientasi Halaman
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Gunakan tombol di bawah untuk memutar seluruh dokumen sekaligus atau gunakan filter halaman.
                  </p>
                </div>

                {/* Indikator Status Perubahan Rotasi */}
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-xs font-bold border transition ${
                      alteredPagesCount > 0
                        ? 'bg-purple-50 text-purple-800 border-purple-200 shadow-2xs'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                    }`}
                  >
                    <span>🔄</span>
                    <span>
                      {alteredPagesCount > 0
                        ? `${alteredPagesCount} dari ${pages.length} Lembar Berubah Posisi`
                        : 'Posisi Masih Bawaan Asli'}
                    </span>
                  </span>
                  {alteredPagesCount > 0 && (
                    <button
                      type="button"
                      onClick={resetAllRotations}
                      className="px-3 py-1 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-rose-200 transition cursor-pointer"
                    >
                      Reset Asli
                    </button>
                  )}
                </div>
              </div>

              {/* Baris Tombol Aksi Cepat Massal */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* 1. Putar Kiri Semua */}
                <button
                  type="button"
                  onClick={() => rotateAllPages(-90)}
                  className="flex items-center justify-center gap-2.5 p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 font-bold text-xs transition cursor-pointer shadow-2xs"
                >
                  <span className="text-base">↺</span>
                  <span>Putar Kiri Semua (90°)</span>
                </button>

                {/* 2. Putar Kanan Semua */}
                <button
                  type="button"
                  onClick={() => rotateAllPages(90)}
                  className="flex items-center justify-center gap-2.5 p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 font-bold text-xs transition cursor-pointer shadow-2xs"
                >
                  <span className="text-base">↻</span>
                  <span>Putar Kanan Semua (90°)</span>
                </button>

                {/* 3. Semua Jadi Potret */}
                <button
                  type="button"
                  onClick={makeAllPortrait}
                  className="flex items-center justify-center gap-2.5 p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 font-bold text-xs transition cursor-pointer shadow-2xs"
                >
                  <span className="text-base">📱</span>
                  <span>Semua Jadi Potret</span>
                </button>

                {/* 4. Semua Jadi Lanskap */}
                <button
                  type="button"
                  onClick={makeAllLandscape}
                  className="flex items-center justify-center gap-2.5 p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 font-bold text-xs transition cursor-pointer shadow-2xs"
                >
                  <span className="text-base">🖥️</span>
                  <span>Semua Jadi Lanskap</span>
                </button>
              </div>

              {/* Baris Filter Pintar & Seleksi Lembar */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-700">Pilih Halaman:</span>
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold transition cursor-pointer"
                  >
                    Semua ({pages.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectOdd}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold transition cursor-pointer"
                  >
                    Ganjil (1, 3, 5...)
                  </button>
                  <button
                    type="button"
                    onClick={handleSelectEven}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold transition cursor-pointer"
                  >
                    Genap (2, 4, 6...)
                  </button>
                  <button
                    type="button"
                    onClick={handleDeselectAll}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-500 font-bold transition cursor-pointer"
                  >
                    Bersihkan
                  </button>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-slate-500 font-medium">
                    {selectedPageNums.length} terpilih:
                  </span>
                  <button
                    type="button"
                    disabled={selectedPageNums.length === 0}
                    onClick={() => rotateSelectedPages(-90)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-slate-200 hover:border-purple-300 hover:bg-purple-50 text-slate-700 hover:text-purple-800 font-bold disabled:opacity-40 transition cursor-pointer"
                  >
                    <span>↺ Putar Kiri</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedPageNums.length === 0}
                    onClick={() => rotateSelectedPages(90)}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-white border border-slate-200 hover:border-purple-300 hover:bg-purple-50 text-slate-700 hover:text-purple-800 font-bold disabled:opacity-40 transition cursor-pointer"
                  >
                    <span>↻ Putar Kanan</span>
                  </button>
                </div>
              </div>

              {/* Input Nama File Output & Tombol Simpan Utama */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Nama Berkas Keluaran</label>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="dokumen-diputar"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500 font-medium"
                  />
                  <p className="text-[10px] text-slate-400">
                    Otomatis disimpan dalam format .pdf standar yang kompatibel dengan seluruh PDF viewer
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Ringkasan Dokumen</label>
                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-700 flex items-center justify-between font-medium">
                    <span>{inspectData.fileName}</span>
                    <span className="font-bold text-purple-700 font-mono">
                      {pages.length} Halaman
                    </span>
                  </div>
                </div>
              </div>

              {/* Status Pemrosesan */}
              {isProcessing && processStatus && (
                <div className="p-4 rounded-2xl bg-purple-50 border border-purple-200 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs font-bold text-purple-900">
                    <span>{processStatus.message}</span>
                    <span>{processStatus.percent}%</span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-purple-200/60 overflow-hidden">
                    <div
                      className="h-full bg-purple-600 transition-all duration-300"
                      style={{
                        width: `${processStatus.percent}%`,
                      }}
                    ></div>
                  </div>
                </div>
              )}

              {/* Tombol CTA Utama */}
              <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isProcessing || pages.length === 0}
                  onClick={handleSaveRotatedPdf}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none text-white font-bold py-4 px-8 rounded-2xl shadow-[0_12px_28px_-6px_rgba(225,29,72,0.48)] transition-all text-sm cursor-pointer"
                >
                  <span className="text-lg">💾</span>
                  <span>
                    {isProcessing
                      ? 'Sedang Memutar Dokumen...'
                      : `Simpan & Unduh PDF yang Diputar (${pages.length} Lembar)`}
                  </span>
                </button>
              </div>
            </div>

            {/* Grid Interaktif Halaman PDF */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">
                  Pratinjau Lembar Halaman — Klik Tombol ↺ / ↻ pada Kartu untuk Memutar Satuan:
                </h4>
                <span className="text-xs text-slate-500 font-medium">
                  {selectedPageNums.length} dari {pages.length} lembar terpilih
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5">
                {pages.map((p) => {
                  const isChecked = selectedPageNums.includes(p.pageNum);
                  const isModified = p.rotation !== 0;

                  return (
                    <div
                      key={p.id}
                      className={`relative rounded-2xl border-2 p-2.5 transition-all select-none flex flex-col justify-between ${
                        isChecked
                          ? 'border-purple-500 bg-white shadow-md ring-2 ring-purple-500/20'
                          : 'border-slate-200 bg-white shadow-2xs hover:border-slate-300'
                      }`}
                    >
                      {/* Header Kartu: Checkbox & Nomor Lembar */}
                      <div className="w-full flex items-center justify-between mb-2">
                        <div
                          onClick={() => handleToggleSelectPage(p.pageNum)}
                          className="flex items-center gap-1.5 cursor-pointer"
                        >
                          <div
                            className={`w-4 h-4 rounded-md flex items-center justify-center text-[10px] font-bold border transition-colors ${
                              isChecked
                                ? 'bg-purple-600 text-white border-purple-600'
                                : 'bg-white text-transparent border-slate-300'
                            }`}
                          >
                            ✓
                          </div>
                          <span className="text-[11px] font-bold text-slate-700 font-mono">
                            Hal. {p.pageNum}
                          </span>
                        </div>

                        {/* Badge Derajat Rotasi */}
                        <span
                          className={`text-[10px] font-bold font-mono px-1.5 py-0.5 rounded-md ${
                            isModified
                              ? 'bg-purple-100 text-purple-800'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {p.rotation}°
                        </span>
                      </div>

                      {/* Area Pratinjau Visual Thumbnail (Merespons CSS transform rotate) */}
                      <div className="h-44 w-full rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center overflow-hidden p-2 shadow-2xs relative">
                        {p.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.thumbnailUrl}
                            alt={`Halaman ${p.pageNum}`}
                            style={{
                              transform: `rotate(${p.rotation}deg)`,
                            }}
                            className="max-h-full max-w-full object-contain transition-transform duration-300 ease-out shadow-xs"
                          />
                        ) : (
                          <span className="text-xs text-slate-400">Hal. {p.pageNum}</span>
                        )}

                        {/* Indikator Tipe Orientasi (Potret / Lanskap) */}
                        <div className="absolute bottom-1 right-1 bg-slate-900/70 text-white text-[9px] px-1.5 py-0.5 rounded font-medium backdrop-blur-xs">
                          {p.isPortrait ? 'Potret' : 'Lanskap'}
                        </div>
                      </div>

                      {/* Baris Tombol Aksi Putar Satuan per Lembar */}
                      <div className="mt-2.5 grid grid-cols-3 gap-1">
                        <button
                          type="button"
                          title="Putar Kiri 90° (Berlawanan Jarum Jam)"
                          onClick={() => rotateSinglePage(p.pageNum, -90)}
                          className="h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 flex items-center justify-center text-xs font-bold transition cursor-pointer"
                        >
                          ↺
                        </button>
                        <button
                          type="button"
                          title="Balik 180°"
                          onClick={() => rotateSinglePage(p.pageNum, 180)}
                          className="h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 flex items-center justify-center text-[10px] font-bold transition cursor-pointer"
                        >
                          180°
                        </button>
                        <button
                          type="button"
                          title="Putar Kanan 90° (Searah Jarum Jam)"
                          onClick={() => rotateSinglePage(p.pageNum, 90)}
                          className="h-8 rounded-lg border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 text-slate-700 hover:text-purple-800 flex items-center justify-center text-xs font-bold transition cursor-pointer"
                        >
                          ↻
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* HASIL EKSEKUSI (RESULT CARD) */}
            {result && resultUrl && (
              <div className="p-6 sm:p-8 rounded-3xl border-2 border-emerald-500/40 bg-white shadow-2xl space-y-6 animate-in fade-in zoom-in-95">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center text-3xl shadow-xs font-bold">
                      ✓
                    </div>
                    <div>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold mb-1">
                        Rotasi Selesai (Lossless 100%)
                      </div>
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                        {result.fileName}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Berhasil memproses <strong className="text-slate-800">{result.totalPages} Halaman</strong> • <strong className="text-slate-800">{result.rotatedPagesCount} lembar diputar</strong> • Ukuran berkas: <strong className="text-slate-800">{formatBytes(result.fileSize)}</strong>
                      </p>
                    </div>
                  </div>
                </div>

                {/* Tombol Unduh Utama */}
                <div className="flex flex-col sm:flex-row items-center gap-3 pt-2">
                  <a
                    href={resultUrl}
                    download={result.fileName}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-bold py-4 px-8 rounded-2xl shadow-[0_12px_28px_-6px_rgba(225,29,72,0.48)] transition-all text-sm cursor-pointer"
                  >
                    <span>📄</span>
                    <span>Unduh Berkas PDF yang Diputar</span>
                  </a>

                  <a
                    href={resultUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold py-4 px-6 rounded-2xl shadow-2xs transition-all text-sm cursor-pointer"
                  >
                    <span>👀</span>
                    <span>Buka Pratinjau di Tab Baru</span>
                  </a>

                  <button
                    type="button"
                    onClick={handleResetDocument}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 text-xs font-bold text-rose-600 hover:text-rose-700 transition py-4 px-4 cursor-pointer"
                  >
                    <span>🔄</span>
                    <span>Putar Berkas PDF Lain</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
