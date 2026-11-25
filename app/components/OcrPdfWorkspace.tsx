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
  executeOcrPdf,
  formatBytes,
  GeneratedOcrResult,
  getPdfjs,
  getTesseract,
  inspectPdfForOcr,
  InspectOcrPdfResult,
  OCR_LANGUAGES,
  OcrLanguage,
  stripPdfExtension,
} from '@/app/lib/ocr-pdf';
import { Navbar } from './Navbar';

export function OcrPdfWorkspace() {
  // Berkas & Inspeksi
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectOcrPdfResult | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Seleksi Halaman
  const [selectedPageNumbers, setSelectedPageNumbers] = useState<number[]>([]);
  const [pageSelectionMode, setPageSelectionMode] = useState<'all' | 'custom'>('all');

  // Pengaturan OCR
  const [language, setLanguage] = useState<OcrLanguage>('ind');
  const [outputName, setOutputName] = useState<string>('');

  // Status Eksekusi
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processStatus, setProcessStatus] = useState<{
    message: string;
    percent: number;
    currentPage: number;
    totalPages: number;
  } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);

  // Hasil Eksekusi
  const [result, setResult] = useState<GeneratedOcrResult | null>(null);
  const [pdfResultUrl, setPdfResultUrl] = useState<string | null>(null);
  const [docxResultUrl, setDocxResultUrl] = useState<string | null>(null);
  const [txtResultUrl, setTxtResultUrl] = useState<string | null>(null);

  // Tab Pratinjau Teks Hasil
  const [activeTabPageIndex, setActiveTabPageIndex] = useState<number>(0);
  const [copyFeedback, setCopyFeedback] = useState<boolean>(false);

  // Drag & Drop
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlsRef = useRef<string[]>([]);

  // Preload Tesseract dan PDF.js di latar belakang saat halaman dibuka
  useEffect(() => {
    void getTesseract().catch((e) => console.warn('Preload Tesseract notice:', e));
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      activeUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      activeUrlsRef.current = [];
    };
  }, []);

  const clearResults = useCallback(() => {
    activeUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    activeUrlsRef.current = [];
    setResult(null);
    setPdfResultUrl(null);
    setDocxResultUrl(null);
    setTxtResultUrl(null);
    setCopyFeedback(false);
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
      setOutputName(`${stripPdfExtension(file.name)}-ocr`);

      try {
        const inspected = await inspectPdfForOcr(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });

        setInspectData(inspected);
        // Default seleksi seluruh halaman
        setSelectedPageNumbers(inspected.pages.map((p) => p.pageNum));
        setPageSelectionMode('all');
      } catch (err) {
        console.error(err);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal membaca berkas PDF. Pastikan file tidak rusak atau dilindungi kata sandi.'
        );
        setSelectedFile(null);
        setInspectData(null);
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
    setSelectedPageNumbers([]);
    setLoadError(null);
    setProcessError(null);
    setOutputName('');
    setActiveTabPageIndex(0);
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

  // Toggle Halaman Tunggal
  const handleTogglePage = (pageNum: number) => {
    setSelectedPageNumbers((prev) => {
      const exists = prev.includes(pageNum);
      const next = exists ? prev.filter((p) => p !== pageNum) : [...prev, pageNum].sort((a, b) => a - b);
      if (inspectData && next.length === inspectData.pages.length) {
        setPageSelectionMode('all');
      } else {
        setPageSelectionMode('custom');
      }
      return next;
    });
    clearResults();
  };

  // Pilih Semua Halaman
  const handleSelectAllPages = () => {
    if (!inspectData) return;
    setSelectedPageNumbers(inspectData.pages.map((p) => p.pageNum));
    setPageSelectionMode('all');
    clearResults();
  };

  // Batal Pilih Semua
  const handleDeselectAllPages = () => {
    setSelectedPageNumbers([]);
    setPageSelectionMode('custom');
    clearResults();
  };

  // Eksekusi OCR
  const handleRunOcr = async () => {
    if (!selectedFile || !inspectData) return;
    if (selectedPageNumbers.length === 0) {
      alert('Pilih minimal 1 halaman PDF untuk diproses OCR.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const res = await executeOcrPdf(
        selectedFile,
        selectedPageNumbers,
        language,
        { outputName: outputName.trim() || undefined },
        (info) => {
          setProcessStatus({
            message: info.message,
            percent: info.percent,
            currentPage: info.currentPage,
            totalPages: info.totalPages,
          });
        }
      );

      const pdfUrl = URL.createObjectURL(res.searchablePdfBlob);
      const docxUrl = URL.createObjectURL(res.docxBlob);
      const txtUrl = URL.createObjectURL(res.txtBlob);
      activeUrlsRef.current = [pdfUrl, docxUrl, txtUrl];

      setPdfResultUrl(pdfUrl);
      setDocxResultUrl(docxUrl);
      setTxtResultUrl(txtUrl);
      setResult(res);
      setActiveTabPageIndex(0);
    } catch (err) {
      console.error('OCR Process Error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      setProcessError(
        `Terjadi kegagalan saat menjalankan pengenalan teks OCR: ${msg}. Silakan coba kembali atau gunakan dokumen lain.`
      );
    } finally {
      setIsProcessing(false);
      setProcessStatus(null);
    }
  };

  // Salin Teks ke Clipboard
  const handleCopyText = (text: string) => {
    void navigator.clipboard.writeText(text);
    setCopyFeedback(true);
    setTimeout(() => setCopyFeedback(false), 2000);
  };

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
        <div className="fixed inset-0 z-50 bg-lime-950/80 backdrop-blur-md flex flex-col items-center justify-center border-4 border-dashed border-lime-500 pointer-events-none transition-all animate-in fade-in">
          <div className="w-24 h-24 rounded-3xl bg-lime-600/30 flex items-center justify-center text-5xl mb-4 border border-lime-500/50 shadow-2xl">
            🔍
          </div>
          <h3 className="text-2xl md:text-3xl font-black text-white">Lepaskan Berkas PDF untuk di-OCR</h3>
          <p className="text-lime-200 mt-2 text-sm md:text-base font-medium">
            Mesin Tesseract akan mengekstrak huruf dan membuat PDF dapat disalin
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
            <span className="text-slate-400">OPTIMALKAN PDF</span>
            <span>/</span>
            <span className="font-bold text-slate-900">OCR PDF</span>
          </div>

          {inspectData && (
            <div className="flex items-center gap-2">
              <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-xs font-bold text-slate-700 shadow-2xs border border-slate-200">
                <span className="text-lime-600 font-extrabold">🔍</span>
                <span className="max-w-[200px] truncate">{inspectData.fileName}</span>
                <span className="text-slate-400 font-mono text-[11px]">
                  ({selectedPageNumbers.length} dari {inspectData.totalPages} Hal • {formatBytes(inspectData.fileSize)})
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
          <div className="inline-flex items-center gap-2 rounded-full border border-lime-200/90 bg-lime-50/80 px-3.5 py-1 text-xs font-bold text-lime-900 uppercase tracking-wider shadow-2xs">
            <svg className="h-3.5 w-3.5 text-lime-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            OPTICAL CHARACTER RECOGNITION • Tesseract WebAssembly
          </div>
          <h1 className="mt-3 font-display text-2xl font-black tracking-tight text-slate-950 sm:text-3xl md:text-4xl">
            OCR PDF — <span className="text-lime-700">Kenali Teks pada Berkas Scan</span>
          </h1>
          <p className="mx-auto mt-2.5 max-w-2xl text-sm leading-relaxed text-slate-600 sm:text-base">
            Ubah dokumen PDF hasil scan, foto kertas, atau fotokopi menjadi PDF yang teksnya dapat dicari (<kbd className="rounded bg-slate-200 px-1 py-0.5 font-mono text-[11px] text-slate-800">Ctrl + F</kbd>), disalin, dan diekspor ke Microsoft Word (.docx) maupun Teks (.txt). 100% lokal di browser Anda.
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
                  ? 'border-lime-500 bg-lime-50/70 shadow-2xl scale-[1.01]'
                  : 'border-slate-300/80 bg-white/95 shadow-xl shadow-slate-200/50 hover:border-lime-500 hover:bg-white hover:shadow-2xl'
              }`}
            >
              {/* Visual Icon */}
              <div className="relative mb-6 flex h-24 w-24 items-center justify-center rounded-3xl bg-gradient-to-tr from-lime-600 to-emerald-500 text-white shadow-lg shadow-lime-500/30 transition-transform duration-300 group-hover:scale-110">
                <svg className="h-12 w-12" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
                <div className="absolute -bottom-2 -right-2 flex h-8 w-8 items-center justify-center rounded-xl bg-slate-900 text-white shadow-md border-2 border-white">
                  <span className="text-[10px] font-black font-mono">OCR</span>
                </div>
              </div>

              {isLoadingPdf ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="h-8 w-8 animate-spin rounded-full border-3 border-lime-600 border-t-transparent" />
                  <p className="text-base font-semibold text-slate-700">
                    Memuat dan menganalisis lembar dokumen PDF...
                  </p>
                  {loadProgress && (
                    <p className="text-xs text-slate-400 font-mono">
                      Merender pratinjau lembar {loadProgress.loaded} dari {loadProgress.total}
                    </p>
                  )}
                </div>
              ) : (
                <>
                  <p className="font-display text-lg sm:text-xl font-black text-slate-900">
                    Pilih atau Tarik Berkas PDF Hasil Scan ke Sini
                  </p>
                  <p className="mt-2 max-w-md text-xs sm:text-sm text-slate-500 leading-relaxed">
                    Unggah dokumen PDF hasil pindaian gambar yang ingin Anda buat agar teksnya dapat diseleksi dan disalin. Tempel langsung juga didukung dengan <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700 border border-slate-300">Ctrl + V</kbd>.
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
                      <span>Pilih Berkas PDF Scan dari Perangkat</span>
                    </button>
                  </div>

                  <div className="mt-8 flex flex-wrap items-center justify-center gap-4 text-[11px] font-semibold text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <span className="text-lime-600 font-bold">✓</span>
                      <span>Mendukung Bahasa Indonesia &amp; Inggris</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lime-600 font-bold">✓</span>
                      <span>Ekspor ke Searchable PDF, DOCX, &amp; TXT</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="text-lime-600 font-bold">✓</span>
                      <span>100% Client-Side Tanpa Server</span>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* 3 Kartu Keunggulan Fitur OCR */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-lime-500/10 border border-lime-500/20 text-lime-700 flex items-center justify-center text-xl mb-3 font-bold">
                  📄
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Searchable Sandwich PDF</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Menyematkan lapisan teks tersembunyi yang presisi di balik gambar scan, sehingga tata letak visual tetap asli namun teks bisa dicari (<kbd className="text-[10px]">Ctrl+F</kbd>).
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-700 flex items-center justify-center text-xl mb-3 font-bold">
                  📝
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Ekspor Word &amp; Teks Sekaligus</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Dapatkan teks hasil ekstraksi dalam format Microsoft Word (.docx) berstruktur rapi atau file teks mentah (.txt) yang siap disunting.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-white/90 p-5 shadow-xs">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 flex items-center justify-center text-xl mb-3 font-bold">
                  🔒
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Kerahasiaan Privasi 100%</h4>
                <p className="text-xs text-slate-500 mt-1">
                  Model AI Tesseract berjalan langsung di dalam WebAssembly memori komputer Anda. Tidak ada satu pun kata atau gambar yang dikirim ke internet.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ========================================================================================= */}
        {/* KONDISI 2: FILE TERPILIH & SIAP DIATUR */}
        {/* ========================================================================================= */}
        {inspectData && (
          <div className="space-y-6">
            {/* Panel Pengaturan Bahasa & Opsi */}
            <div className="rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-8 shadow-xl shadow-slate-200/50 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-5">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <span className="text-lime-600">⚙️</span> Konfigurasi Pengenalan Teks (OCR)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pilih bahasa dokumen untuk hasil akurasi glif dan kata yang paling optimal.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllPages}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 transition cursor-pointer"
                  >
                    Pilih Semua ({inspectData.totalPages})
                  </button>
                  <button
                    type="button"
                    onClick={handleDeselectAllPages}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-500 transition cursor-pointer"
                  >
                    Batal Pilih
                  </button>
                </div>
              </div>

              {/* Pemilih Bahasa OCR */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                  Pilih Bahasa Dokumen:
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {(Object.keys(OCR_LANGUAGES) as OcrLanguage[]).map((langKey) => {
                    const l = OCR_LANGUAGES[langKey];
                    const isSelected = language === langKey;
                    return (
                      <div
                        key={langKey}
                        onClick={() => {
                          setLanguage(langKey);
                          clearResults();
                        }}
                        className={`p-4 rounded-2xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                          isSelected
                            ? 'border-lime-500 bg-lime-50/50 shadow-sm'
                            : 'border-slate-200 bg-slate-50/50 hover:border-slate-300 hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-2xl">{l.flag}</span>
                            <span className="font-bold text-sm text-slate-900">{l.name}</span>
                          </div>
                          {isSelected && (
                            <span className="w-5 h-5 rounded-full bg-lime-600 text-white flex items-center justify-center text-xs font-bold">
                              ✓
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500 leading-relaxed">{l.desc}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Nama Berkas Output */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Nama Berkas Output</label>
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="dokumen-ocr"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-lime-500 font-medium"
                  />
                  <p className="text-[10px] text-slate-400">
                    Otomatis disimpan dalam format .pdf (Searchable), .docx (Word), dan .txt
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">Cakupan Lembar Terpilih</label>
                  <div className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs text-slate-700 flex items-center justify-between font-medium">
                    <span>
                      {selectedPageNumbers.length === inspectData.totalPages
                        ? 'Seluruh Halaman Dokumen'
                        : `${selectedPageNumbers.length} Halaman Terpilih`}
                    </span>
                    <span className="font-bold text-lime-700 font-mono">
                      {selectedPageNumbers.length} / {inspectData.totalPages} Lembar
                    </span>
                  </div>
                </div>
              </div>

              {/* Indikator Status Proses OCR */}
              {isProcessing && processStatus && (
                <div className="p-4 rounded-2xl bg-lime-50 border border-lime-200 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between text-xs font-bold text-lime-900">
                    <span>{processStatus.message}</span>
                    <span>{processStatus.percent}%</span>
                  </div>
                  <div className="w-full h-2.5 rounded-full bg-lime-200/60 overflow-hidden">
                    <div
                      className="h-full bg-lime-600 transition-all duration-300"
                      style={{
                        width: `${processStatus.percent}%`,
                      }}
                    ></div>
                  </div>
                  <p className="text-[10px] text-slate-500 text-center font-mono">
                    Sedang memindai glif dan struktur teks menggunakan model Tesseract WebAssembly...
                  </p>
                </div>
              )}

              {/* Tombol CTA Utama */}
              <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isProcessing || selectedPageNumbers.length === 0}
                  onClick={handleRunOcr}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-3 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none text-white font-bold py-4 px-8 rounded-2xl shadow-[0_12px_28px_-6px_rgba(225,29,72,0.48)] transition-all text-sm cursor-pointer"
                >
                  <span className="text-lg">🔍</span>
                  <span>
                    {isProcessing
                      ? 'Sedang Menjalankan OCR...'
                      : `Mulai OCR & Kenali Teks Sekarang (${selectedPageNumbers.length} Lembar)`}
                  </span>
                </button>
              </div>
            </div>

            {/* Grid Seleksi Halaman PDF */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-slate-900">
                  Pratinjau Lembar Dokumen — Klik untuk Memilih Lembar yang Akan Di-OCR:
                </h4>
                <span className="text-xs text-slate-500 font-medium">
                  {selectedPageNumbers.length} dari {inspectData.totalPages} lembar aktif
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                {inspectData.pages.map((p) => {
                  const isChecked = selectedPageNumbers.includes(p.pageNum);
                  return (
                    <div
                      key={p.pageNum}
                      onClick={() => handleTogglePage(p.pageNum)}
                      className={`relative rounded-2xl border-2 p-2.5 transition-all cursor-pointer flex flex-col items-center gap-2 select-none ${
                        isChecked
                          ? 'border-lime-500 bg-white shadow-md ring-2 ring-lime-500/20'
                          : 'border-slate-200 bg-slate-50/60 opacity-60 hover:opacity-100 hover:bg-white'
                      }`}
                    >
                      {/* Checkbox badge */}
                      <div className="w-full flex items-center justify-between">
                        <span className="text-[10px] font-bold text-slate-600 font-mono">
                          Hal. {p.pageNum}
                        </span>
                        <div
                          className={`w-4 h-4 rounded-md flex items-center justify-center text-[10px] font-bold border transition-colors ${
                            isChecked
                              ? 'bg-lime-600 text-white border-lime-600'
                              : 'bg-white text-transparent border-slate-300'
                          }`}
                        >
                          ✓
                        </div>
                      </div>

                      {/* Thumbnail Halaman */}
                      <div className="h-40 w-full rounded-xl bg-white border border-slate-100 flex items-center justify-center overflow-hidden p-1 shadow-2xs">
                        {p.thumbnailUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={p.thumbnailUrl}
                            alt={`Halaman ${p.pageNum}`}
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-xs text-slate-400">Hal. {p.pageNum}</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* HASIL EKSEKUSI OCR (RESULT CARD & SIDE-BY-SIDE INSPECTOR) */}
            {result && pdfResultUrl && docxResultUrl && txtResultUrl && (
              <div className="p-6 sm:p-8 rounded-3xl border-2 border-emerald-500/40 bg-white shadow-2xl space-y-6 animate-in fade-in zoom-in-95">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <div className="w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center text-3xl shadow-xs font-bold">
                      ✓
                    </div>
                    <div>
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold mb-1">
                        OCR Selesai (Rata-rata Akurasi: {result.averageConfidence}%)
                      </div>
                      <h3 className="text-xl sm:text-2xl font-black text-slate-900">
                        {result.pdfFileName}
                      </h3>
                      <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                        Berhasil mengenali <strong className="text-slate-800">{result.processedPagesCount} Halaman</strong> • Bahasa: <strong className="text-slate-800">{OCR_LANGUAGES[result.languageUsed].name}</strong> • Ukuran PDF: <strong className="text-slate-800">{formatBytes(result.searchablePdfBlob.size)}</strong>
                      </p>
                    </div>
                  </div>
                </div>

                {/* 3 TOMBOL EKSPOR HASIL OCR */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                  <a
                    href={pdfResultUrl}
                    download={result.pdfFileName}
                    className="inline-flex items-center justify-center gap-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.99] text-white font-bold py-4 px-6 rounded-2xl shadow-[0_12px_28px_-6px_rgba(225,29,72,0.48)] transition-all text-sm cursor-pointer"
                  >
                    <span>📄</span>
                    <span>Unduh Searchable PDF</span>
                  </a>

                  <a
                    href={docxResultUrl}
                    download={result.docxFileName}
                    className="inline-flex items-center justify-center gap-2.5 border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold py-4 px-6 rounded-2xl shadow-2xs transition-all text-sm cursor-pointer"
                  >
                    <span>📝</span>
                    <span>Unduh Dokumen Word (.docx)</span>
                  </a>

                  <a
                    href={txtResultUrl}
                    download={result.txtFileName}
                    className="inline-flex items-center justify-center gap-2.5 border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold py-4 px-6 rounded-2xl shadow-2xs transition-all text-sm cursor-pointer"
                  >
                    <span>📄</span>
                    <span>Unduh Teks Murni (.txt)</span>
                  </a>
                </div>

                {/* LIVE TEXT INSPECTOR TAB */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-800">
                        Pratinjau Teks yang Dikenali:
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600 font-semibold font-mono">
                        Hal. {result.pages[activeTabPageIndex]?.pageNum || 1} (Akurasi: {result.pages[activeTabPageIndex]?.confidence || 0}%)
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopyText(result.pages[activeTabPageIndex]?.text || '')}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer shadow-2xs"
                      >
                        {copyFeedback ? '✓ Teks Lembar Tersalin!' : '📋 Salin Teks Lembar Ini'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleCopyText(result.fullText)}
                        className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition cursor-pointer shadow-2xs"
                      >
                        📋 Salin Seluruh Dokumen
                      </button>
                    </div>
                  </div>

                  {/* Navigasi Tab Halaman */}
                  {result.pages.length > 1 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                      {result.pages.map((p, pIdx) => (
                        <button
                          key={p.pageNum}
                          type="button"
                          onClick={() => setActiveTabPageIndex(pIdx)}
                          className={`px-3 py-1 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                            activeTabPageIndex === pIdx
                              ? 'bg-slate-900 text-white shadow-sm'
                              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          Halaman {p.pageNum}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Kotak Teks Hasil OCR */}
                  <div className="relative">
                    <textarea
                      readOnly
                      rows={10}
                      value={result.pages[activeTabPageIndex]?.text || '[Tidak ada teks terdeteksi]'}
                      className="w-full rounded-xl bg-white border border-slate-200 p-4 text-xs sm:text-sm font-mono text-slate-800 leading-relaxed focus:outline-none resize-y shadow-inner"
                    />
                  </div>
                </div>

                {/* Tombol Aksi Lanjutan */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                  <a
                    href={pdfResultUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-slate-900 transition"
                  >
                    <span>👀</span> Buka Searchable PDF di Tab Baru
                  </a>

                  <button
                    type="button"
                    onClick={handleResetDocument}
                    className="inline-flex items-center gap-2 text-xs font-bold text-rose-600 hover:text-rose-700 transition cursor-pointer"
                  >
                    <span>🔄</span> OCR Berkas PDF Lain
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
