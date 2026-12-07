'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  CSSProperties,
  DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AddPageNumbersResult,
  executeAddPageNumbers,
  FontFamily,
  FontStyle,
  formatBytes,
  formatNumberString,
  formatPageNumberText,
  getPdfjs,
  inspectPdfForNumbering,
  InspectPdfForNumberingResult,
  NumberingStyle,
  PageNumberFormat,
  PageNumberOptions,
  PageNumberPosition,
  PageRangeMode,
  parsePageRange,
  sanitizePdfFilename,
  stripPdfExtension,
  TotalCountMode,
} from '@/app/lib/page-numbers';
import { Navbar } from './Navbar';

const COLOR_PRESETS = [
  { label: 'Hitam', hex: '#000000' },
  { label: 'Slate Gelap', hex: '#334155' },
  { label: 'Abu Sedang', hex: '#64748B' },
  { label: 'Biru Dokumen', hex: '#1D4ED8' },
  { label: 'Plum Scorpio', hex: '#9E5499' },
  { label: 'Crimson Rose', hex: '#E11D48' },
];

const POSITION_LABELS: Record<PageNumberPosition, string> = {
  'top-left': 'Kiri Atas',
  'top-center': 'Tengah Atas',
  'top-right': 'Kanan Atas',
  'bottom-left': 'Kiri Bawah',
  'bottom-center': 'Tengah Bawah',
  'bottom-right': 'Kanan Bawah',
};

export function AddPageNumbersWorkspace() {
  // Berkas & Data Inspeksi
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectPdfForNumberingResult | null>(null);
  const [activePreviewPage, setActivePreviewPage] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Opsi Penomoran Halaman
  const [position, setPosition] = useState<PageNumberPosition>('bottom-center');
  const [format, setFormat] = useState<PageNumberFormat>('page-n-of-total');
  const [customFormat, setCustomFormat] = useState<string>('Halaman {n} dari {total}');
  const [numberingStyle, setNumberingStyle] = useState<NumberingStyle>('numbers');
  const [rangeMode, setRangeMode] = useState<PageRangeMode>('all');
  const [customRangeText, setCustomRangeText] = useState<string>('');
  const [startNumber, setStartNumber] = useState<number>(1);
  const [totalCountMode, setTotalCountMode] = useState<TotalCountMode>('document');
  const [fontFamily, setFontFamily] = useState<FontFamily>('Helvetica');
  const [fontStyle, setFontStyle] = useState<FontStyle>('regular');
  const [fontSize, setFontSize] = useState<number>(10);
  const [colorHex, setColorHex] = useState<string>('#000000');
  const [marginPt, setMarginPt] = useState<number>(30);

  // Nama berkas output
  const [outputName, setOutputName] = useState<string>('');

  // Status Eksekusi
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processStatus, setProcessStatus] = useState<{
    current: number;
    total: number;
    percent: number;
  } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);

  // Hasil Eksekusi
  const [result, setResult] = useState<AddPageNumbersResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);

  // Preload PDF.js
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup blob URL on unmount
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
      setOutputName(`${stripPdfExtension(file.name)}-bernomor`);

      try {
        const inspected = await inspectPdfForNumbering(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });

        setInspectData(inspected);
        setActivePreviewPage(1);
      } catch (err) {
        console.error('Error saat membaca PDF:', err);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal membaca berkas PDF. Pastikan berkas tidak rusak atau dilindungi kata sandi.'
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
    setActivePreviewPage(1);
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
      const droppedFile = e.dataTransfer.files[0];
      void handleSelectFile(droppedFile);
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleSelectFile(e.target.files[0]);
    }
  };

  // Hitung daftar halaman yang akan diberi nomor
  const totalDocPages = inspectData?.totalPages || 0;

  const numberedPagesList = useMemo(() => {
    if (!totalDocPages) return [];
    if (rangeMode === 'all') {
      return Array.from({ length: totalDocPages }, (_, i) => i + 1);
    }
    if (rangeMode === 'skip-first') {
      return Array.from({ length: Math.max(0, totalDocPages - 1) }, (_, i) => i + 2);
    }
    if (rangeMode === 'custom') {
      const set = parsePageRange(customRangeText, totalDocPages);
      return Array.from(set).sort((a, b) => a - b);
    }
    return [];
  }, [totalDocPages, rangeMode, customRangeText]);

  const totalNumberedCount = numberedPagesList.length;

  // Options snapshot
  const currentOptions: PageNumberOptions = useMemo(
    () => ({
      position,
      format,
      customFormat,
      numberingStyle,
      rangeMode,
      customRangeText,
      startNumber,
      totalCountMode,
      fontFamily,
      fontStyle,
      fontSize,
      colorHex,
      marginPt,
    }),
    [
      position,
      format,
      customFormat,
      numberingStyle,
      rangeMode,
      customRangeText,
      startNumber,
      totalCountMode,
      fontFamily,
      fontStyle,
      fontSize,
      colorHex,
      marginPt,
    ]
  );

  // Status halaman aktif di preview
  const activePageInfo = useMemo(() => {
    const isNumbered = numberedPagesList.includes(activePreviewPage);
    let previewText = '';
    if (isNumbered) {
      const idxInSeq = numberedPagesList.indexOf(activePreviewPage);
      const numVal = startNumber + idxInSeq;
      previewText = formatPageNumberText(
        numVal,
        totalNumberedCount,
        totalDocPages,
        currentOptions
      );
    }
    return {
      isNumbered,
      previewText,
    };
  }, [
    activePreviewPage,
    numberedPagesList,
    startNumber,
    totalNumberedCount,
    totalDocPages,
    currentOptions,
  ]);

  // Eksekusi penomoran halaman
  const handleExecuteAddPageNumbers = async () => {
    if (!selectedFile || !inspectData) return;
    if (numberedPagesList.length === 0) {
      setProcessError('Tidak ada halaman yang dipilih untuk diberi nomor. Periksa pengaturan rentang halaman.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const generated = await executeAddPageNumbers(
        selectedFile,
        currentOptions,
        (current, total) => {
          setProcessStatus({
            current,
            total,
            percent: Math.round((current / Math.max(total, 1)) * 100),
          });
        }
      );

      const resolvedName = sanitizePdfFilename(outputName || `${stripPdfExtension(selectedFile.name)}-bernomor`);
      const finalResult: AddPageNumbersResult = {
        ...generated,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat menyisipkan nomor halaman:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Terjadi kegagalan sistem saat memproses penomoran PDF.'
      );
    } finally {
      setIsProcessing(false);
      setProcessStatus(null);
    }
  };

  // Unduh otomatis
  const handleDownload = () => {
    if (!result || !resultUrl) return;
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = result.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // Resolusi CSS untuk font live preview
  const previewFontFamilyCss =
    fontFamily === 'TimesRoman'
      ? '"Times New Roman", Georgia, serif'
      : fontFamily === 'Courier'
      ? '"Courier New", Courier, monospace'
      : 'Helvetica, Arial, sans-serif';

  const previewFontWeightClass = fontStyle === 'bold' ? 'font-bold' : 'font-normal';
  const previewFontStyleClass = fontStyle === 'italic' ? 'italic' : 'not-italic';

  // Resolusi posisi & margin CSS dinamis untuk live overlay pratinjau halaman
  const activeDocPage = inspectData?.pages[activePreviewPage - 1];
  const previewMarginPx = Math.max(4, Math.round(marginPt * 0.55));
  const previewFontSizePx = activeDocPage
    ? Math.max(7, Math.round(fontSize * (Math.min(500, activeDocPage.height) / Math.max(activeDocPage.height, 1)) * 1.15))
    : fontSize;

  const getOverlayPositionStyle = (pos: PageNumberPosition): CSSProperties => {
    switch (pos) {
      case 'top-left':
        return { top: `${previewMarginPx}px`, left: `${previewMarginPx}px` };
      case 'top-center':
        return { top: `${previewMarginPx}px`, left: '50%', transform: 'translateX(-50%)' };
      case 'top-right':
        return { top: `${previewMarginPx}px`, right: `${previewMarginPx}px` };
      case 'bottom-left':
        return { bottom: `${previewMarginPx}px`, left: `${previewMarginPx}px` };
      case 'bottom-center':
        return { bottom: `${previewMarginPx}px`, left: '50%', transform: 'translateX(-50%)' };
      case 'bottom-right':
        return { bottom: `${previewMarginPx}px`, right: `${previewMarginPx}px` };
    }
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
          <span className="text-slate-500">Edit PDF</span>
          <span>/</span>
          <span className="font-semibold text-purple-700">Nomor Halaman</span>
        </nav>

        {/* Header Judul Fitur */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-purple-100 text-purple-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Nomor Halaman PDF
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200/60">
                100% Lossless & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Sisipkan penomoran halaman otomatis pada dokumen PDF Anda dengan posisi visual akurat, format angka fleksibel, lewati halaman cover, dan pratinjau langsung di browser.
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

        {/* STATE 1: BELUM ADA FILE (DROPZONE) */}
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
                  ? 'border-purple-600 bg-purple-50/40 ring-4 ring-purple-500/10 scale-[1.005]'
                  : 'border-slate-300 hover:border-purple-500 hover:bg-slate-50/50 shadow-sm'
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
                <div className="w-16 h-16 mx-auto rounded-2xl bg-purple-50 text-purple-600 border border-purple-200/60 flex items-center justify-center shadow-xs">
                  <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                    Pilih atau Tarik Berkas PDF ke Sini
                  </h3>
                  <p className="text-sm text-slate-500">
                    Bisa juga tempel langsung dari clipboard dengan tombol <kbd className="px-1.5 py-0.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded shadow-2xs">Ctrl</kbd> + <kbd className="px-1.5 py-0.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded shadow-2xs">V</kbd>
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
                  Pemrosesan 100% di browser Anda. Dokumen tidak pernah diunggah ke internet.
                </p>
              </div>
            </div>

            {/* Error Message */}
            {loadError && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex items-center gap-3">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>{loadError}</span>
              </div>
            )}

            {/* Fitur Unggulan Nomor Halaman */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">6 Posisi Visual Akurat</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Pilih posisi atas atau bawah (kiri, tengah, kanan) dengan margin yang rapi dan tidak tumpang tindih.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Format & Angka Fleksibel</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Mendukung angka latin (1, 2), romawi (i, I), huruf (a, A), serta format kustom &quot;Halaman X dari Y&quot;.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Lewati Cover & Skripsi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Lewati halaman judul/sampul dengan 1 klik atau tentukan rentang halaman kustom sesuai format karya ilmiah.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Pratinjau Interaktif Nyata</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Lihat langsung nomor halaman terpampang di atas thumbnail dokumen Anda sebelum mengunduhnya.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* STATE 2: LOADING MEMBACA PDF */}
        {isLoadingPdf && (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200/80 shadow-sm space-y-4 max-w-lg mx-auto">
            <div className="w-12 h-12 mx-auto rounded-full border-3 border-purple-200 border-t-purple-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900">Menganalisis Dokumen PDF...</h3>
            <p className="text-sm text-slate-500">
              {loadProgress
                ? `Memuat halaman ${loadProgress.loaded} dari ${loadProgress.total}...`
                : 'Menyiapkan pratinjau halaman visual...'}
            </p>
            {loadProgress && (
              <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-purple-600 h-2 transition-all duration-150"
                  style={{
                    width: `${Math.round((loadProgress.loaded / Math.max(loadProgress.total, 1)) * 100)}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}

        {/* STATE 3: EDITOR WORKSPACE (FILE TERPILIH) */}
        {selectedFile && inspectData && !result && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* KOLOM KIRI: PRATINJAU INTERAKTIF DOKUMEN & THUMBNAIL (7 KANAN / 5 KIRI) */}
            <div className="lg:col-span-7 xl:col-span-8 space-y-6">
              {/* Berkas Info Card */}
              <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center flex-shrink-0 font-bold">
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm sm:text-base truncate" title={selectedFile.name}>
                      {selectedFile.name}
                    </h3>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5">
                      <span>{formatBytes(selectedFile.size)}</span>
                      <span>•</span>
                      <span>{totalDocPages} Halaman</span>
                      <span>•</span>
                      <span className="font-semibold text-purple-700">
                        {totalNumberedCount} halaman diberi nomor
                      </span>
                    </div>
                  </div>
                </div>

                {/* Kontrol Navigasi Halaman */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActivePreviewPage((prev) => Math.max(1, prev - 1))}
                    disabled={activePreviewPage <= 1}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none text-slate-600 transition-colors"
                    title="Halaman Sebelumnya"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <span className="text-xs font-semibold text-slate-700 px-2">
                    Hal. {activePreviewPage} / {totalDocPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActivePreviewPage((prev) => Math.min(totalDocPages, prev + 1))}
                    disabled={activePreviewPage >= totalDocPages}
                    className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none text-slate-600 transition-colors"
                    title="Halaman Berikutnya"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
              </div>

              {/* AREA PRATINJAU LANGSUNG DENGAN OVERLAY LIVE */}
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200/80 shadow-sm flex flex-col items-center justify-center min-h-[480px]">
                {/* Status Penomoran pada Halaman Aktif */}
                <div className="mb-4">
                  {activePageInfo.isNumbered ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                      </svg>
                      Diberi Nomor: &ldquo;{activePageInfo.previewText}&rdquo;
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                      Halaman ini dilewati (tanpa penomoran)
                    </span>
                  )}
                </div>

                {/* Lembar Halaman PDF Canvas / Thumbnail Wrapper */}
                {inspectData.pages[activePreviewPage - 1] && (
                  <div className="relative inline-block max-w-full rounded-xl shadow-md border border-slate-200/90 bg-white overflow-hidden select-none transition-all">
                    {/* Gambar Pratinjau Dokumen Asli */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={inspectData.pages[activePreviewPage - 1].thumbnailUrl}
                      alt={`Halaman ${activePreviewPage}`}
                      className="max-h-[500px] w-auto block select-none pointer-events-none"
                    />

                    {/* OVERLAY BADGE NOMOR HALAMAN */}
                    {activePageInfo.isNumbered ? (
                      <div
                        style={getOverlayPositionStyle(position)}
                        className="absolute pointer-events-none transition-all duration-150"
                      >
                        <div
                          style={{
                            color: colorHex,
                            fontFamily: previewFontFamilyCss,
                            fontSize: `${previewFontSizePx}px`,
                          }}
                          className={`px-2 py-0.5 rounded-md bg-white/95 border border-purple-400/80 shadow-md backdrop-blur-xs ring-2 ring-purple-500/20 text-center whitespace-nowrap ${previewFontWeightClass} ${previewFontStyleClass}`}
                        >
                          {activePageInfo.previewText}
                        </div>
                      </div>
                    ) : (
                      <div className="absolute inset-0 bg-slate-900/10 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
                        <span className="px-3.5 py-1.5 rounded-full bg-slate-900/85 text-white text-xs font-semibold shadow-sm flex items-center gap-1.5">
                          <svg className="w-3.5 h-3.5 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                          </svg>
                          Sampul / Dilewati
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Info Penempatan */}
                <p className="mt-4 text-xs text-slate-400 text-center">
                  Posisi aktif: <span className="font-semibold text-slate-600">{POSITION_LABELS[position]}</span> • Margin:{' '}
                  <span className="font-semibold text-slate-600">{marginPt} pt</span>
                </p>
              </div>

              {/* STRIP CAROUSEL THUMBNAIL SEMUA HALAMAN */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
                <div className="flex items-center justify-between mb-3 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Daftar Halaman Dokumen:</span>
                  <span>Klik halaman untuk melihat pratinjaunya</span>
                </div>

                <div className="flex gap-3 overflow-x-auto pb-2 pt-1 scrollbar-thin">
                  {inspectData.pages.map((p) => {
                    const isNum = numberedPagesList.includes(p.pageNum);
                    const isActive = activePreviewPage === p.pageNum;

                    return (
                      <button
                        key={p.pageNum}
                        type="button"
                        onClick={() => setActivePreviewPage(p.pageNum)}
                        className={`relative flex-shrink-0 w-20 sm:w-24 text-left rounded-xl p-1.5 border-2 transition-all ${
                          isActive
                            ? 'border-purple-600 bg-purple-50/50 shadow-sm'
                            : 'border-slate-200 hover:border-purple-300 bg-slate-50/60'
                        }`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={p.thumbnailUrl}
                          alt={`Hal ${p.pageNum}`}
                          className="w-full h-auto rounded shadow-2xs block pointer-events-none aspect-[3/4] object-cover"
                        />

                        <div className="mt-1 flex items-center justify-between text-[11px] font-bold">
                          <span className={isActive ? 'text-purple-700' : 'text-slate-600'}>
                            #{p.pageNum}
                          </span>
                          {isNum ? (
                            <span className="w-2 h-2 rounded-full bg-emerald-500" title="Diberi nomor" />
                          ) : (
                            <span className="w-2 h-2 rounded-full bg-slate-300" title="Dilewati" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* KOLOM KANAN: SIDEBAR PENGATURAN NOMOR HALAMAN */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-6">
              <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-6">
                <h3 className="text-base font-extrabold text-slate-900 pb-3 border-b border-slate-100 flex items-center justify-between">
                  <span>Pengaturan Nomor Halaman</span>
                  <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                </h3>

                {/* 1. POSISI PENEMPATAN (INTERACTIVE 3x2 MINI PAGE GRID) */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      1. Posisi Penomoran
                    </label>
                    <span className="text-xs font-semibold text-purple-700">
                      {POSITION_LABELS[position]}
                    </span>
                  </div>

                  {/* Representasi Visual Lembar Kertas */}
                  <div className="w-full max-w-[260px] mx-auto h-36 bg-slate-50 border-2 border-slate-200 rounded-2xl p-3 flex flex-col justify-between shadow-inner relative">
                    {/* Baris Atas (3 Posisi) */}
                    <div className="flex justify-between items-center">
                      <button
                        type="button"
                        onClick={() => setPosition('top-left')}
                        title="Kiri Atas"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'top-left'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↖
                      </button>
                      <button
                        type="button"
                        onClick={() => setPosition('top-center')}
                        title="Tengah Atas"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'top-center'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => setPosition('top-right')}
                        title="Kanan Atas"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'top-right'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↗
                      </button>
                    </div>

                    {/* Garis Dummy Teks Dokumen */}
                    <div className="space-y-1.5 px-3 pointer-events-none opacity-40">
                      <div className="h-1 bg-slate-300 rounded w-full" />
                      <div className="h-1 bg-slate-300 rounded w-4/5 mx-auto" />
                      <div className="h-1 bg-slate-300 rounded w-3/4 mx-auto" />
                    </div>

                    {/* Baris Bawah (3 Posisi) */}
                    <div className="flex justify-between items-center">
                      <button
                        type="button"
                        onClick={() => setPosition('bottom-left')}
                        title="Kiri Bawah"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'bottom-left'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↙
                      </button>
                      <button
                        type="button"
                        onClick={() => setPosition('bottom-center')}
                        title="Tengah Bawah"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'bottom-center'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        onClick={() => setPosition('bottom-right')}
                        title="Kanan Bawah"
                        className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition-all ${
                          position === 'bottom-right'
                            ? 'bg-purple-600 text-white shadow-sm ring-2 ring-purple-300 ring-offset-1'
                            : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                        }`}
                      >
                        ↘
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. FORMAT TEKS PENOMORAN */}
                <div className="space-y-2.5">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    2. Format Teks Nomor
                  </label>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setFormat('page-n-of-total')}
                      className={`p-2.5 rounded-xl border text-left font-medium transition-all ${
                        format === 'page-n-of-total'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold shadow-2xs'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      Halaman X dari Y
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('n-slash-total')}
                      className={`p-2.5 rounded-xl border text-left font-medium transition-all ${
                        format === 'n-slash-total'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold shadow-2xs'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      X / Y
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('page-n')}
                      className={`p-2.5 rounded-xl border text-left font-medium transition-all ${
                        format === 'page-n'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold shadow-2xs'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      Halaman X
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormat('only-number')}
                      className={`p-2.5 rounded-xl border text-left font-medium transition-all ${
                        format === 'only-number'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold shadow-2xs'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      Hanya Angka (X)
                    </button>
                  </div>

                  {/* Format Kustom Toggle */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setFormat(format === 'custom' ? 'page-n-of-total' : 'custom')}
                      className={`text-xs font-semibold inline-flex items-center gap-1.5 ${
                        format === 'custom' ? 'text-purple-700' : 'text-slate-500 hover:text-purple-600'
                      }`}
                    >
                      <span>{format === 'custom' ? '✓ Format Kustom Aktif' : '+ Gunakan Format Teks Kustom'}</span>
                    </button>

                    {format === 'custom' && (
                      <div className="mt-2 space-y-1">
                        <input
                          type="text"
                          value={customFormat}
                          onChange={(e) => setCustomFormat(e.target.value)}
                          placeholder="Contoh: - {n} - atau Dokumen Hal. {n} dari {total}"
                          className="w-full px-3 py-2 text-xs rounded-xl border border-purple-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20 bg-purple-50/30"
                        />
                        <p className="text-[10px] text-slate-400">
                          Gunakan <code className="text-purple-700 font-bold">{'{n}'}</code> untuk nomor halaman dan <code className="text-purple-700 font-bold">{'{total}'}</code> untuk jumlah halaman.
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* 3. GAYA ANGKA (LATIN, ROMAWI, HURUF) */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    3. Gaya Angka
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setNumberingStyle('numbers')}
                      className={`py-2 px-1 rounded-lg border text-center font-medium transition-all ${
                        numberingStyle === 'numbers'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      1, 2, 3
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumberingStyle('roman-lower')}
                      className={`py-2 px-1 rounded-lg border text-center font-medium transition-all ${
                        numberingStyle === 'roman-lower'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      i, ii, iii
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumberingStyle('roman-upper')}
                      className={`py-2 px-1 rounded-lg border text-center font-medium transition-all ${
                        numberingStyle === 'roman-upper'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      I, II, III
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumberingStyle('alpha-lower')}
                      className={`py-2 px-1 rounded-lg border text-center font-medium transition-all ${
                        numberingStyle === 'alpha-lower'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      a, b, c
                    </button>
                    <button
                      type="button"
                      onClick={() => setNumberingStyle('alpha-upper')}
                      className={`py-2 px-1 rounded-lg border text-center font-medium transition-all ${
                        numberingStyle === 'alpha-upper'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      A, B, C
                    </button>
                  </div>
                </div>

                {/* 4. RENTANG HALAMAN & AWAL NOMOR */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    4. Rentang Halaman & Hitungan
                  </label>

                  {/* Mode Rentang */}
                  <div className="space-y-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="rangeMode"
                        checked={rangeMode === 'all'}
                        onChange={() => setRangeMode('all')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">Beri nomor di Semua Halaman (1 - {totalDocPages})</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="rangeMode"
                        checked={rangeMode === 'skip-first'}
                        onChange={() => setRangeMode('skip-first')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">
                        Lewati Halaman Pertama (Sampul / Cover)
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="rangeMode"
                        checked={rangeMode === 'custom'}
                        onChange={() => setRangeMode('custom')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">Rentang Halaman Kustom</span>
                    </label>

                    {rangeMode === 'custom' && (
                      <input
                        type="text"
                        value={customRangeText}
                        onChange={(e) => setCustomRangeText(e.target.value)}
                        placeholder="Contoh: 2-5, 8, 10-12"
                        className="w-full px-3 py-1.5 mt-1 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                      />
                    )}
                  </div>

                  {/* Mulai Angka & Mode Total */}
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Mulai dari angka:
                      </label>
                      <input
                        type="number"
                        min={1}
                        value={startNumber}
                        onChange={(e) => setStartNumber(Math.max(1, parseInt(e.target.value, 10) || 1))}
                        className="w-full px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Nilai Total ({'{total}'}):
                      </label>
                      <select
                        value={totalCountMode}
                        onChange={(e) => setTotalCountMode(e.target.value as TotalCountMode)}
                        className="w-full px-2 py-1.5 text-xs rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                      >
                        <option value="document">Total Dokumen ({totalDocPages})</option>
                        <option value="numbered">Total Bernomor ({totalNumberedCount})</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* 5. TIPOGRAFI & MARGIN */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    5. Tipografi & Margin
                  </label>

                  {/* Font Family & Style */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <select
                      value={fontFamily}
                      onChange={(e) => setFontFamily(e.target.value as FontFamily)}
                      className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                    >
                      <option value="Helvetica">Helvetica (Sans)</option>
                      <option value="TimesRoman">Times Roman (Serif)</option>
                      <option value="Courier">Courier (Mono)</option>
                    </select>

                    <select
                      value={fontStyle}
                      onChange={(e) => setFontStyle(e.target.value as FontStyle)}
                      className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                    >
                      <option value="regular">Normal (Regular)</option>
                      <option value="bold">Tebal (Bold)</option>
                      <option value="italic">Miring (Italic)</option>
                    </select>
                  </div>

                  {/* Slider Ukuran Font */}
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-600 font-medium">Ukuran Teks:</span>
                      <span className="font-bold text-purple-700">{fontSize} pt</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={20}
                      step={1}
                      value={fontSize}
                      onChange={(e) => setFontSize(parseInt(e.target.value, 10))}
                      className="w-full accent-purple-600 cursor-pointer"
                    />
                  </div>

                  {/* Slider Margin Tepi */}
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-600 font-medium">Margin dari Tepi:</span>
                      <span className="font-bold text-purple-700">{marginPt} pt</span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={60}
                      step={5}
                      value={marginPt}
                      onChange={(e) => setMarginPt(parseInt(e.target.value, 10))}
                      className="w-full accent-purple-600 cursor-pointer"
                    />
                  </div>

                  {/* Pilihan Warna Teks */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-semibold text-slate-600">Warna Huruf:</span>
                    <div className="flex items-center gap-2">
                      {COLOR_PRESETS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => setColorHex(c.hex)}
                          title={c.label}
                          className={`w-6 h-6 rounded-full border transition-all ${
                            colorHex.toLowerCase() === c.hex.toLowerCase()
                              ? 'ring-2 ring-purple-600 ring-offset-1 scale-110'
                              : 'border-slate-300 hover:scale-105'
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                      <input
                        type="color"
                        value={colorHex}
                        onChange={(e) => setColorHex(e.target.value)}
                        className="w-7 h-7 rounded border border-slate-300 cursor-pointer p-0"
                        title="Pilih warna kustom"
                      />
                    </div>
                  </div>
                </div>

                {/* NAMA BERKAS OUTPUT */}
                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold text-slate-800">Nama Berkas Hasil</label>
                  <div className="relative">
                    <input
                      type="text"
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      placeholder="nama-berkas"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20 pr-12 font-mono text-slate-700"
                    />
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">
                      .pdf
                    </span>
                  </div>
                </div>

                {/* Error Banner */}
                {processError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                    <svg className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <span>{processError}</span>
                  </div>
                )}

                {/* TOMBOL EKSEKUSI UTAMA (CRIMSON ROSE CTA) */}
                <button
                  type="button"
                  onClick={handleExecuteAddPageNumbers}
                  disabled={isProcessing || totalNumberedCount === 0}
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>
                        Menyisipkan ({processStatus?.current || 0}/{processStatus?.total || 0})...
                      </span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" />
                      </svg>
                      <span>Sisipkan Nomor ({totalNumberedCount} Halaman)</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STATE 4: HASIL BERHASIL & UNDUHAN */}
        {result && resultUrl && (
          <div className="max-w-2xl mx-auto p-8 rounded-3xl bg-white border border-slate-200/80 shadow-md text-center space-y-6">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200/60 flex items-center justify-center">
              <svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>

            <div className="space-y-2">
              <h3 className="text-xl sm:text-2xl font-extrabold text-slate-900">
                Nomor Halaman Berhasil Disisipkan!
              </h3>
              <p className="text-sm text-slate-500">
                Dokumen Anda kini memiliki penomoran rapi dan siap untuk dicetak atau dibagikan.
              </p>
            </div>

            {/* Ringkasan Hasil */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-around gap-4 text-xs sm:text-sm text-slate-600">
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Nama Berkas</span>
                <span className="font-bold text-slate-800">{result.fileName}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Ukuran Berkas</span>
                <span className="font-bold text-slate-800">{formatBytes(result.fileSize)}</span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Halaman Bernomor</span>
                <span className="font-bold text-purple-700">
                  {result.numberedPagesCount} dari {result.totalPages} Halaman
                </span>
              </div>
            </div>

            {/* Tombol Aksi Download & Edit Lagi */}
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={handleDownload}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-sm transition-all"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Unduh PDF Bernomor
              </button>

              <button
                type="button"
                onClick={() => setResult(null)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Ubah Pengaturan Lagi
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
