'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  CropMargins,
  CropOptions,
  CropScopeMode,
  executeCropPdf,
  formatBytes,
  GeneratedCropResult,
  getPdfjs,
  inspectCropPdf,
  InspectCropPdfResult,
  MarginUnit,
  mmToPt,
  parsePageRange,
  ptToMm,
  sanitizePdfFilename,
  stripPdfExtension,
} from '@/app/lib/crop-pdf';
import { Navbar } from './Navbar';

export function CropPdfWorkspace() {
  // Berkas & Data Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectCropPdfResult | null>(null);
  const [activePreviewPage, setActivePreviewPage] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Satuan & Margin (dalam satuan poin PDF)
  const [unit, setUnit] = useState<MarginUnit>('mm');
  const [marginTop, setMarginTop] = useState<number>(40); // pt (~14 mm)
  const [marginBottom, setMarginBottom] = useState<number>(40); // pt (~14 mm)
  const [marginLeft, setMarginLeft] = useState<number>(40); // pt (~14 mm)
  const [marginRight, setMarginRight] = useState<number>(40); // pt (~14 mm)

  // Cakupan Pemotongan
  const [scopeMode, setScopeMode] = useState<CropScopeMode>('all');
  const [customRangeText, setCustomRangeText] = useState<string>('');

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
  const [result, setResult] = useState<GeneratedCropResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Dragging handles pada overlay interaktif
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const [isDraggingHandle, setIsDraggingHandle] = useState<string | null>(null);
  const dragStartPosRef = useRef<{ x: number; y: number; initialMargins: CropMargins }>({
    x: 0,
    y: 0,
    initialMargins: { top: 0, bottom: 0, left: 0, right: 0 },
  });

  // Drag & Drop File PDF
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

  // Seleksi Berkas PDF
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
      setOutputName(`${stripPdfExtension(file.name)}-terpotong`);

      try {
        const inspected = await inspectCropPdf(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });

        setInspectData(inspected);
        setActivePreviewPage(1);

        // Inisialisasi margin default yang proporsional (sekitar 5% dari dimensi halaman)
        if (inspected.pages.length > 0) {
          const first = inspected.pages[0];
          const defaultTop = Math.round(first.height * 0.05);
          const defaultBottom = Math.round(first.height * 0.05);
          const defaultSide = Math.round(first.width * 0.05);
          setMarginTop(defaultTop);
          setMarginBottom(defaultBottom);
          setMarginLeft(defaultSide);
          setMarginRight(defaultSide);
        }
      } catch (err) {
        console.error('Error saat membaca PDF:', err);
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

  // Dimensi Halaman Aktif
  const activePageItem = inspectData?.pages[activePreviewPage - 1];
  const pageRawWidth = activePageItem ? activePageItem.width : 595;
  const pageRawHeight = activePageItem ? activePageItem.height : 842;

  // Nilai margin yang aman (tidak saling tumpang tindih)
  const safeLeft = Math.max(0, Math.min(marginLeft, pageRawWidth - 30));
  const safeRight = Math.max(0, Math.min(marginRight, pageRawWidth - safeLeft - 20));
  const safeTop = Math.max(0, Math.min(marginTop, pageRawHeight - 30));
  const safeBottom = Math.max(0, Math.min(marginBottom, pageRawHeight - safeTop - 20));

  // Dimensi setelah dipotong
  const croppedWidthPt = Math.max(10, pageRawWidth - safeLeft - safeRight);
  const croppedHeightPt = Math.max(10, pageRawHeight - safeTop - safeBottom);
  const areaPercentageCut = Math.round(
    (1 - (croppedWidthPt * croppedHeightPt) / Math.max(pageRawWidth * pageRawHeight, 1)) * 100
  );

  // Persentase untuk visual overlay CSS
  const leftPct = (safeLeft / pageRawWidth) * 100;
  const rightPct = (safeRight / pageRawWidth) * 100;
  const topPct = (safeTop / pageRawHeight) * 100;
  const bottomPct = (safeBottom / pageRawHeight) * 100;

  // Interaktivitas Drag Handle pada Frame Crop
  const handleStartDrag = (handle: string, clientX: number, clientY: number) => {
    setIsDraggingHandle(handle);
    dragStartPosRef.current = {
      x: clientX,
      y: clientY,
      initialMargins: {
        top: safeTop,
        bottom: safeBottom,
        left: safeLeft,
        right: safeRight,
      },
    };
  };

  useEffect(() => {
    if (!isDraggingHandle) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!previewContainerRef.current) return;
      const rect = previewContainerRef.current.getBoundingClientRect();
      const scaleX = pageRawWidth / Math.max(rect.width, 1);
      const scaleY = pageRawHeight / Math.max(rect.height, 1);

      const deltaX = (e.clientX - dragStartPosRef.current.x) * scaleX;
      const deltaY = (e.clientY - dragStartPosRef.current.y) * scaleY;
      const { initialMargins } = dragStartPosRef.current;

      if (isDraggingHandle.includes('t')) {
        setMarginTop(Math.max(0, Math.round(initialMargins.top + deltaY)));
      }
      if (isDraggingHandle.includes('b')) {
        setMarginBottom(Math.max(0, Math.round(initialMargins.bottom - deltaY)));
      }
      if (isDraggingHandle.includes('l')) {
        setMarginLeft(Math.max(0, Math.round(initialMargins.left + deltaX)));
      }
      if (isDraggingHandle.includes('r')) {
        setMarginRight(Math.max(0, Math.round(initialMargins.right - deltaX)));
      }
    };

    const handleMouseUp = () => {
      setIsDraggingHandle(null);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDraggingHandle, pageRawWidth, pageRawHeight]);

  // Daftar halaman yang akan dipotong
  const totalDocPages = inspectData?.totalPages || 0;

  const croppedPagesList = useMemo(() => {
    if (!totalDocPages) return [];
    if (scopeMode === 'all') {
      return Array.from({ length: totalDocPages }, (_, i) => i + 1);
    }
    if (scopeMode === 'current') {
      return [activePreviewPage];
    }
    if (scopeMode === 'custom') {
      const set = parsePageRange(customRangeText, totalDocPages);
      return Array.from(set).sort((a, b) => a - b);
    }
    return [];
  }, [totalDocPages, scopeMode, activePreviewPage, customRangeText]);

  const totalCroppedCount = croppedPagesList.length;

  // Preset Margin Cepat
  const applyMarginPreset = (topPt: number, bottomPt: number, leftPt: number, rightPt: number) => {
    setMarginTop(topPt);
    setMarginBottom(bottomPt);
    setMarginLeft(leftPt);
    setMarginRight(rightPt);
  };

  // Helper tampilan nilai input berdasarkan satuan
  const displayValue = (ptVal: number): number => {
    return unit === 'mm' ? ptToMm(ptVal) : ptVal;
  };

  const handleUnitChange = (ptSetter: (val: number) => void, rawInput: string) => {
    const num = parseFloat(rawInput) || 0;
    const resolvedPt = unit === 'mm' ? mmToPt(num) : num;
    ptSetter(Math.max(0, Math.round(resolvedPt)));
  };

  // Eksekusi Pemotongan PDF
  const handleExecuteCrop = async () => {
    if (!selectedFile || !inspectData) return;
    if (totalCroppedCount === 0) {
      setProcessError('Tidak ada halaman yang dipilih untuk dipotong.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    const options: CropOptions = {
      margins: {
        top: safeTop,
        bottom: safeBottom,
        left: safeLeft,
        right: safeRight,
      },
      scopeMode,
      customRangeText,
      activePageNum: activePreviewPage,
    };

    try {
      const generated = await executeCropPdf(selectedFile, options, (current, total) => {
        setProcessStatus({
          current,
          total,
          percent: Math.round((current / Math.max(total, 1)) * 100),
        });
      });

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-terpotong`
      );
      const finalResult: GeneratedCropResult = {
        ...generated,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat memotong PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Terjadi kegagalan sistem saat memotong PDF.'
      );
    } finally {
      setIsProcessing(false);
      setProcessStatus(null);
    }
  };

  // Unduh Berkas Hasil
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
          <span className="text-slate-500">Edit PDF</span>
          <span>/</span>
          <span className="font-semibold text-purple-700">Potong PDF</span>
        </nav>

        {/* Header Judul Fitur */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-purple-100 text-purple-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.242-4.243 3 3 0 004.242 4.243z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Potong PDF (Crop PDF)
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200/60">
                100% Lossless & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Pangkas margin tepi berlebih, buang spasi kosong, atau fokuskan isi dokumen PDF pada area tertentu secara seragam langsung di browser Anda.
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
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.242-4.243 3 3 0 004.242 4.243z" />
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
                  Pemrosesan 100% lokal di browser Anda. Dokumen tidak pernah diunggah ke internet.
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

            {/* Fitur Unggulan Potong PDF */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Bingkai Potong Interaktif</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tarik handle visual langsung di atas lembar dokumen untuk mengatur margin pangkas secara leluasa.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Presisi Milimeter / Poin</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Ketik angka margin atas, bawah, kiri, dan kanan dalam satuan milimeter (mm) atau poin PDF (pt).
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Seragam ke Semua Halaman</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Terapkan ukuran potong yang sama ke seluruh dokumen buku, laporan, atau skripsi secara instan.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Lossless & Kualitas Asli</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Memodifikasi CropBox dokumen tanpa kompresi ulang, resolusi teks dan foto tetap tajam 100%.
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
            {/* KOLOM KIRI: PRATINJAU INTERAKTIF DOKUMEN & BINGKAI POTONG (7 KIRI / 5 KANAN) */}
            <div className="lg:col-span-7 xl:col-span-8 space-y-6">
              {/* Info Berkas Card */}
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
                        {totalCroppedCount} halaman dipotong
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

              {/* AREA PRATINJAU LANGSUNG DENGAN BINGKAI POTONG (CROP OVERLAY) */}
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200/80 shadow-sm flex flex-col items-center justify-center min-h-[480px]">
                {/* Status Dimensi Pemotongan */}
                <div className="mb-4 flex flex-wrap items-center justify-center gap-2 text-xs">
                  <span className="px-3 py-1 rounded-full font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    Asli: {ptToMm(pageRawWidth)} × {ptToMm(pageRawHeight)} mm ({pageRawWidth} × {pageRawHeight} pt)
                  </span>
                  <span className="text-purple-600 font-bold">➔</span>
                  <span className="px-3 py-1 rounded-full font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    Hasil: {ptToMm(croppedWidthPt)} × {ptToMm(croppedHeightPt)} mm ({croppedWidthPt} × {croppedHeightPt} pt)
                  </span>
                  <span className="px-2.5 py-1 rounded-full font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                    -{areaPercentageCut}% area
                  </span>
                </div>

                {/* Canvas Lembar Halaman PDF dengan Frame Potong Interaktif */}
                {activePageItem && (
                  <div
                    ref={previewContainerRef}
                    className="relative inline-block max-w-full rounded-xl shadow-md border border-slate-200/90 bg-white overflow-hidden select-none transition-all"
                  >
                    {/* Gambar Pratinjau Dokumen Asli */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activePageItem.thumbnailUrl}
                      alt={`Halaman ${activePreviewPage}`}
                      className="max-h-[500px] w-auto block select-none pointer-events-none"
                    />

                    {/* OVERLAY GELAP UNTUK AREA YANG DIBUANG */}
                    {/* Atas */}
                    <div
                      style={{ height: `${topPct}%` }}
                      className="absolute inset-x-0 top-0 bg-slate-900/40 backdrop-blur-[0.5px] pointer-events-none transition-all duration-75"
                    />
                    {/* Bawah */}
                    <div
                      style={{ height: `${bottomPct}%` }}
                      className="absolute inset-x-0 bottom-0 bg-slate-900/40 backdrop-blur-[0.5px] pointer-events-none transition-all duration-75"
                    />
                    {/* Kiri */}
                    <div
                      style={{
                        top: `${topPct}%`,
                        bottom: `${bottomPct}%`,
                        width: `${leftPct}%`,
                      }}
                      className="absolute left-0 bg-slate-900/40 backdrop-blur-[0.5px] pointer-events-none transition-all duration-75"
                    />
                    {/* Kanan */}
                    <div
                      style={{
                        top: `${topPct}%`,
                        bottom: `${bottomPct}%`,
                        width: `${rightPct}%`,
                      }}
                      className="absolute right-0 bg-slate-900/40 backdrop-blur-[0.5px] pointer-events-none transition-all duration-75"
                    />

                    {/* BINGKAI TERANG AREA YANG DIPERTAHANKAN (CROP BOX) */}
                    <div
                      style={{
                        top: `${topPct}%`,
                        bottom: `${bottomPct}%`,
                        left: `${leftPct}%`,
                        right: `${rightPct}%`,
                      }}
                      className="absolute border-2 border-dashed border-purple-500 ring-2 ring-purple-500/20 shadow-sm pointer-events-auto"
                    >
                      {/* Grid Garis Bantu Rule-of-Thirds */}
                      <div className="w-full h-full grid grid-cols-3 grid-rows-3 pointer-events-none opacity-30">
                        <div className="border-r border-b border-purple-400" />
                        <div className="border-r border-b border-purple-400" />
                        <div className="border-b border-purple-400" />
                        <div className="border-r border-b border-purple-400" />
                        <div className="border-r border-b border-purple-400" />
                        <div className="border-b border-purple-400" />
                        <div className="border-r border-purple-400" />
                        <div className="border-r border-purple-400" />
                        <div />
                      </div>

                      {/* 4 HANDLES SISI (TEPI) */}
                      {/* Handle Atas */}
                      <div
                        onMouseDown={(e) => handleStartDrag('t', e.clientX, e.clientY)}
                        className="absolute -top-2 left-1/2 -translate-x-1/2 w-8 h-3.5 bg-white border-2 border-purple-600 rounded-full shadow-sm cursor-ns-resize hover:scale-110 transition-transform"
                        title="Tarik untuk atur batas atas"
                      />
                      {/* Handle Bawah */}
                      <div
                        onMouseDown={(e) => handleStartDrag('b', e.clientX, e.clientY)}
                        className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-8 h-3.5 bg-white border-2 border-purple-600 rounded-full shadow-sm cursor-ns-resize hover:scale-110 transition-transform"
                        title="Tarik untuk atur batas bawah"
                      />
                      {/* Handle Kiri */}
                      <div
                        onMouseDown={(e) => handleStartDrag('l', e.clientX, e.clientY)}
                        className="absolute top-1/2 -left-2 -translate-y-1/2 w-3.5 h-8 bg-white border-2 border-purple-600 rounded-full shadow-sm cursor-ew-resize hover:scale-110 transition-transform"
                        title="Tarik untuk atur batas kiri"
                      />
                      {/* Handle Kanan */}
                      <div
                        onMouseDown={(e) => handleStartDrag('r', e.clientX, e.clientY)}
                        className="absolute top-1/2 -right-2 -translate-y-1/2 w-3.5 h-8 bg-white border-2 border-purple-600 rounded-full shadow-sm cursor-ew-resize hover:scale-110 transition-transform"
                        title="Tarik untuk atur batas kanan"
                      />

                      {/* 4 HANDLES SUDUT (POJOK) */}
                      {/* Kiri Atas */}
                      <div
                        onMouseDown={(e) => handleStartDrag('tl', e.clientX, e.clientY)}
                        className="absolute -top-2 -left-2 w-4 h-4 bg-purple-600 border-2 border-white rounded-md shadow-sm cursor-nwse-resize hover:scale-125 transition-transform"
                        title="Tarik sudut kiri atas"
                      />
                      {/* Kanan Atas */}
                      <div
                        onMouseDown={(e) => handleStartDrag('tr', e.clientX, e.clientY)}
                        className="absolute -top-2 -right-2 w-4 h-4 bg-purple-600 border-2 border-white rounded-md shadow-sm cursor-nesw-resize hover:scale-125 transition-transform"
                        title="Tarik sudut kanan atas"
                      />
                      {/* Kiri Bawah */}
                      <div
                        onMouseDown={(e) => handleStartDrag('bl', e.clientX, e.clientY)}
                        className="absolute -bottom-2 -left-2 w-4 h-4 bg-purple-600 border-2 border-white rounded-md shadow-sm cursor-nesw-resize hover:scale-125 transition-transform"
                        title="Tarik sudut kiri bawah"
                      />
                      {/* Kanan Bawah */}
                      <div
                        onMouseDown={(e) => handleStartDrag('br', e.clientX, e.clientY)}
                        className="absolute -bottom-2 -right-2 w-4 h-4 bg-purple-600 border-2 border-white rounded-md shadow-sm cursor-nwse-resize hover:scale-125 transition-transform"
                        title="Tarik sudut kanan bawah"
                      />
                    </div>
                  </div>
                )}

                <p className="mt-4 text-xs text-slate-400 text-center">
                  💡 Tarik handle pada bingkai ungu di atas atau gunakan isian angka di sebelah kanan untuk kepresisian.
                </p>
              </div>

              {/* STRIP CAROUSEL THUMBNAIL SEMUA HALAMAN */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
                <div className="flex items-center justify-between mb-3 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Daftar Halaman Dokumen:</span>
                  <span>Klik halaman untuk memeriksa pratinjau</span>
                </div>

                <div className="flex gap-3 overflow-x-auto pb-2 pt-1 scrollbar-thin">
                  {inspectData.pages.map((p) => {
                    const isCropped = croppedPagesList.includes(p.pageNum);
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
                          {isCropped ? (
                            <span className="w-2 h-2 rounded-full bg-emerald-500" title="Ikut dipotong" />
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

            {/* KOLOM KANAN: SIDEBAR PENGATURAN MARGIN POTONG */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-6">
              <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-6">
                <h3 className="text-base font-extrabold text-slate-900 pb-3 border-b border-slate-100 flex items-center justify-between">
                  <span>Atur Batas Potong</span>
                  {/* Satuan Toggle */}
                  <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-100 text-xs">
                    <button
                      type="button"
                      onClick={() => setUnit('mm')}
                      className={`px-2 py-0.5 rounded-md font-bold transition-colors ${
                        unit === 'mm' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      mm
                    </button>
                    <button
                      type="button"
                      onClick={() => setUnit('pt')}
                      className={`px-2 py-0.5 rounded-md font-bold transition-colors ${
                        unit === 'pt' ? 'bg-white text-purple-700 shadow-2xs' : 'text-slate-600'
                      }`}
                    >
                      pt
                    </button>
                  </div>
                </h3>

                {/* 1. INPUT 4 SISI MARGIN (ATAS, BAWAH, KIRI, KANAN) */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    1. Jarak Pangkas Tepi ({unit.toUpperCase()})
                  </label>

                  {/* Tata Letak Diamond / Grid Margin */}
                  <div className="space-y-2">
                    {/* Atas */}
                    <div className="max-w-[160px] mx-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 text-center mb-0.5">
                        Atas (Top)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          value={displayValue(marginTop)}
                          onChange={(e) => handleUnitChange(setMarginTop, e.target.value)}
                          className="w-full text-center px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-semibold">
                          {unit}
                        </span>
                      </div>
                    </div>

                    {/* Kiri & Kanan */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5">
                          Kiri (Left)
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            value={displayValue(marginLeft)}
                            onChange={(e) => handleUnitChange(setMarginLeft, e.target.value)}
                            className="w-full px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-semibold">
                            {unit}
                          </span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-0.5 text-right">
                          Kanan (Right)
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            value={displayValue(marginRight)}
                            onChange={(e) => handleUnitChange(setMarginRight, e.target.value)}
                            className="w-full text-right px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20 pr-7"
                          />
                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-semibold">
                            {unit}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Bawah */}
                    <div className="max-w-[160px] mx-auto">
                      <label className="block text-[11px] font-semibold text-slate-600 text-center mb-0.5">
                        Bawah (Bottom)
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          min={0}
                          value={displayValue(marginBottom)}
                          onChange={(e) => handleUnitChange(setMarginBottom, e.target.value)}
                          className="w-full text-center px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-semibold">
                          {unit}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. PRESET PANGKAS CEPAT */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    2. Preset Pangkas Cepat
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(0, 0, 0, 0)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Reset (0 mm)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(28, 28, 28, 28)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Pangkas 10 mm
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(57, 57, 57, 57)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Pangkas 20 mm
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(42, 0, 0, 0)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Header Saja (15 mm)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(0, 42, 0, 0)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Footer Saja (15 mm)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyMarginPreset(0, 0, 42, 42)}
                      className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium text-left transition-colors"
                    >
                      Tepi Samping (15 mm)
                    </button>
                  </div>
                </div>

                {/* 3. CAKUPAN HALAMAN */}
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    3. Cakupan Halaman
                  </label>

                  <div className="space-y-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="scopeMode"
                        checked={scopeMode === 'all'}
                        onChange={() => setScopeMode('all')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">
                        Semua Halaman Dokumen (1 - {totalDocPages})
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="scopeMode"
                        checked={scopeMode === 'current'}
                        onChange={() => setScopeMode('current')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">
                        Hanya Halaman Ini Saja (#{activePreviewPage})
                      </span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="scopeMode"
                        checked={scopeMode === 'custom'}
                        onChange={() => setScopeMode('custom')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">Rentang Halaman Kustom</span>
                    </label>

                    {scopeMode === 'custom' && (
                      <input
                        type="text"
                        value={customRangeText}
                        onChange={(e) => setCustomRangeText(e.target.value)}
                        placeholder="Contoh: 1-5, 8, 10-12"
                        className="w-full px-3 py-1.5 mt-1 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                      />
                    )}
                  </div>
                </div>

                {/* NAMA BERKAS HASIL */}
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
                  onClick={handleExecuteCrop}
                  disabled={isProcessing || totalCroppedCount === 0}
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>
                        Memotong ({processStatus?.current || 0}/{processStatus?.total || 0})...
                      </span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.121 14.121L19 19m-7-7l7-7m-7 7l-2.879 2.879M12 12L9.121 9.121m0 5.758a3 3 0 10-4.243 4.243 3 3 0 004.243-4.243zm0-5.758a3 3 0 10-4.242-4.243 3 3 0 004.242 4.243z" />
                      </svg>
                      <span>Potong PDF ({totalCroppedCount} Halaman)</span>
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
                PDF Berhasil Dipotong!
              </h3>
              <p className="text-sm text-slate-500">
                Margin berlebih telah dipangkas secara rapi dengan kualitas visual 100% terjaga.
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
                <span className="block text-slate-400 text-xs font-semibold">Dimensi Baru</span>
                <span className="font-bold text-purple-700">
                  {ptToMm(result.croppedWidthPt)} × {ptToMm(result.croppedHeightPt)} mm
                </span>
              </div>
              <div>
                <span className="block text-slate-400 text-xs font-semibold">Halaman Terpotong</span>
                <span className="font-bold text-slate-800">
                  {result.croppedPagesCount} dari {result.totalPages} Halaman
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
                Unduh PDF Terpotong
              </button>

              <button
                type="button"
                onClick={() => setResult(null)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Ubah Pengaturan Potong
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
