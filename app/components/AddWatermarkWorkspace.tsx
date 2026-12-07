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
  AddWatermarkResult,
  executeAddWatermark,
  fileToPngBytes,
  FontFamily,
  FontStyle,
  formatBytes,
  getPdfjs,
  inspectPdfForWatermark,
  InspectPdfForWatermarkResult,
  PageRangeMode,
  parsePageRange,
  sanitizePdfFilename,
  stripPdfExtension,
  WatermarkOptions,
  WatermarkPlacement,
  WatermarkPosition,
  WatermarkType,
} from '@/app/lib/watermark-pdf';
import { Navbar } from './Navbar';

const COLOR_PRESETS = [
  { label: 'Slate Abu (Standar)', hex: '#94A3B8' },
  { label: 'Merah Scorpio', hex: '#DC2626' },
  { label: 'Hitam', hex: '#000000' },
  { label: 'Biru Dokumen', hex: '#2563EB' },
  { label: 'Plum Scorpio', hex: '#9E5499' },
  { label: 'Amber Peringatan', hex: '#D97706' },
];

const TEXT_PRESETS = [
  'RAHASIA',
  'CONFIDENTIAL',
  'DRAFT',
  'SALINAN',
  'ASLI',
  'SAMPEL',
  'TERBATAS',
  'JANGAN DIGANDAKAN',
];

const POSITION_LABELS: Record<WatermarkPosition, string> = {
  'top-left': 'Kiri Atas',
  'top-center': 'Tengah Atas',
  'top-right': 'Kanan Atas',
  'middle-left': 'Kiri Tengah',
  center: 'Tengah Halaman',
  'middle-right': 'Kanan Tengah',
  'bottom-left': 'Kiri Bawah',
  'bottom-center': 'Tengah Bawah',
  'bottom-right': 'Kanan Bawah',
};

export function AddWatermarkWorkspace() {
  // Berkas & Data Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectPdfForWatermarkResult | null>(null);
  const [activePreviewPage, setActivePreviewPage] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Tipe & Tata Letak
  const [watermarkType, setWatermarkType] = useState<WatermarkType>('text');
  const [placement, setPlacement] = useState<WatermarkPlacement>('single');
  const [position, setPosition] = useState<WatermarkPosition>('center');
  const [rotation, setRotation] = useState<number>(45);
  const [opacity, setOpacity] = useState<number>(0.25);

  // Opsi Teks
  const [text, setText] = useState<string>('RAHASIA');
  const [fontFamily, setFontFamily] = useState<FontFamily>('Helvetica');
  const [fontStyle, setFontStyle] = useState<FontStyle>('bold');
  const [fontSize, setFontSize] = useState<number>(44);
  const [colorHex, setColorHex] = useState<string>('#94A3B8');

  // Opsi Gambar
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [imagePngBytes, setImagePngBytes] = useState<Uint8Array | null>(null);
  const [imageOriginalWidth, setImageOriginalWidth] = useState<number>(0);
  const [imageOriginalHeight, setImageOriginalHeight] = useState<number>(0);
  const [imageTargetWidthPt, setImageTargetWidthPt] = useState<number>(220);
  const [isProcessingImage, setIsProcessingImage] = useState<boolean>(false);
  const [imageError, setImageError] = useState<string | null>(null);

  // Cakupan Halaman
  const [rangeMode, setRangeMode] = useState<PageRangeMode>('all');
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
  const [result, setResult] = useState<AddWatermarkResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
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
      setOutputName(`${stripPdfExtension(file.name)}-watermark`);

      try {
        const inspected = await inspectPdfForWatermark(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });

        setInspectData(inspected);
        setActivePreviewPage(1);
      } catch (err) {
        console.error('Error saat membaca PDF:', err);
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Gagal membaca berkas PDF. Pastikan file tidak rusak atau terenkripsi password.'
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

  // Unggah & Proses Gambar Watermark
  const handleSelectImage = async (file: File) => {
    setIsProcessingImage(true);
    setImageError(null);
    try {
      const res = await fileToPngBytes(file);
      setImageFile(file);
      setImagePreviewUrl(res.previewUrl);
      setImagePngBytes(res.pngBytes);
      setImageOriginalWidth(res.width);
      setImageOriginalHeight(res.height);
      setWatermarkType('image');
    } catch (err) {
      console.error('Error saat memproses gambar:', err);
      setImageError(
        err instanceof Error ? err.message : 'Gagal memproses gambar watermark yang dipilih.'
      );
    } finally {
      setIsProcessingImage(false);
    }
  };

  // Clipboard Paste (Ctrl + V)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files?.length) return;
      const files = Array.from(e.clipboardData.files);

      // Jika belum ada file PDF, prioritaskan PDF
      if (!selectedFile) {
        const pdf = files.find(
          (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
        );
        if (pdf) {
          e.preventDefault();
          void handleSelectFile(pdf);
          return;
        }
      }

      // Jika ada file gambar di clipboard, jadikan watermark gambar
      const image = files.find((f) => f.type.startsWith('image/'));
      if (image) {
        e.preventDefault();
        void handleSelectImage(image);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleSelectFile, selectedFile]);

  // Drag & Drop PDF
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

  // Hitung daftar halaman yang diberi watermark
  const totalDocPages = inspectData?.totalPages || 0;

  const watermarkedPagesList = useMemo(() => {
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

  const totalWatermarkedCount = watermarkedPagesList.length;

  // Snapshot Opsi
  const currentOptions: WatermarkOptions = useMemo(
    () => ({
      type: watermarkType,
      placement,
      position,
      rotation,
      opacity,
      textOptions: {
        text: text.trim() || 'WATERMARK',
        fontFamily,
        fontStyle,
        fontSize,
        colorHex,
      },
      imageOptions: {
        file: imageFile,
        previewUrl: imagePreviewUrl,
        pngBytes: imagePngBytes,
        originalWidth: imageOriginalWidth,
        originalHeight: imageOriginalHeight,
        targetWidthPt: imageTargetWidthPt,
      },
      rangeMode,
      customRangeText,
    }),
    [
      watermarkType,
      placement,
      position,
      rotation,
      opacity,
      text,
      fontFamily,
      fontStyle,
      fontSize,
      colorHex,
      imageFile,
      imagePreviewUrl,
      imagePngBytes,
      imageOriginalWidth,
      imageOriginalHeight,
      imageTargetWidthPt,
      rangeMode,
      customRangeText,
    ]
  );

  // Status halaman aktif di preview
  const isCurrentPageWatermarked = watermarkedPagesList.includes(activePreviewPage);

  // Eksekusi penambahan watermark
  const handleExecuteAddWatermark = async () => {
    if (!selectedFile || !inspectData) return;
    if (watermarkedPagesList.length === 0) {
      setProcessError('Tidak ada halaman yang dipilih untuk diberi watermark.');
      return;
    }
    if (watermarkType === 'image' && !imagePngBytes) {
      setProcessError('Pilih atau unggah berkas logo/gambar terlebih dahulu.');
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const generated = await executeAddWatermark(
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

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-watermark`
      );
      const finalResult: AddWatermarkResult = {
        ...generated,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat menyisipkan watermark:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Terjadi kegagalan sistem saat memproses watermark PDF.'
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

  // Resolusi CSS Font untuk Live Preview
  const previewFontFamilyCss =
    fontFamily === 'TimesRoman'
      ? '"Times New Roman", Georgia, serif'
      : fontFamily === 'Courier'
      ? '"Courier New", Courier, monospace'
      : 'Helvetica, Arial, sans-serif';
  const previewFontWeightClass = fontStyle === 'bold' ? 'font-bold' : 'font-normal';
  const previewFontStyleClass = fontStyle === 'italic' ? 'italic' : 'not-italic';

  // Resolusi Posisi Overlay 3x3 untuk Mode Single
  const getSinglePositionClasses = (pos: WatermarkPosition) => {
    switch (pos) {
      case 'top-left':
        return 'top-8 left-8';
      case 'top-center':
        return 'top-8 left-1/2 -translate-x-1/2';
      case 'top-right':
        return 'top-8 right-8';
      case 'middle-left':
        return 'top-1/2 left-8 -translate-y-1/2';
      case 'center':
        return 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2';
      case 'middle-right':
        return 'top-1/2 right-8 -translate-y-1/2';
      case 'bottom-left':
        return 'bottom-8 left-8';
      case 'bottom-center':
        return 'bottom-8 left-1/2 -translate-x-1/2';
      case 'bottom-right':
        return 'bottom-8 right-8';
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
          <span className="font-semibold text-purple-700">Tambah Watermark</span>
        </nav>

        {/* Header Judul Fitur */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-purple-100 text-purple-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Tambah Watermark PDF
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200/60">
                100% Lossless & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Bubuhkan cap air teks kustom atau logo gambar dengan transparansi halus, rotasi sudut diagonal presisi, tata letak ubin ubinan (mosaic), dan pratinjau langsung di browser.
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
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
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

            {/* Fitur Unggulan Watermark */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Teks & Logo Gambar</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Gunakan teks peringatan (RAHASIA, DRAFT) atau unggah logo PNG transparan institusi/perusahaan Anda.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Sudut & Transparansi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Atur kemiringan sudut diagonal (45°) atau horizontal, dengan opasitas tembus pandang yang elegan.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Pola Tunggal atau Ubin</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Pilih cap di tengah halaman atau aktifkan pola ubin (mosaic) berulang di seluruh lembaran untuk keamanan maksimal.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Pratinjau Interaktif Nyata</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Lihat langsung penampakan watermark di atas halaman dokumen secara real-time sebelum menyimpannya.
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
            {/* KOLOM KIRI: PRATINJAU INTERAKTIF DOKUMEN & THUMBNAIL (7 KIRI / 5 KANAN) */}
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
                        {totalWatermarkedCount} halaman diberi watermark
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

              {/* AREA PRATINJAU LANGSUNG (LIVE INTERACTIVE WATERMARK OVERLAY) */}
              <div className="p-6 sm:p-8 rounded-3xl bg-white border border-slate-200/80 shadow-sm flex flex-col items-center justify-center min-h-[480px]">
                {/* Status Watermark pada Halaman Aktif */}
                <div className="mb-4">
                  {isCurrentPageWatermarked ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                      </svg>
                      Watermark Aktif di Halaman Ini
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                      </svg>
                      Halaman ini dilewati (tanpa watermark)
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

                    {/* OVERLAY LIVE WATERMARK */}
                    {isCurrentPageWatermarked && (
                      <div className="absolute inset-0 pointer-events-none overflow-hidden">
                        {placement === 'single' ? (
                          /* Mode Tunggal */
                          <div
                            className={`absolute ${getSinglePositionClasses(position)} transition-all duration-200 flex items-center justify-center`}
                          >
                            <div
                              style={{
                                transform: `rotate(${-rotation}deg)`,
                                opacity,
                                color: colorHex,
                              }}
                              className="select-none transition-transform duration-150"
                            >
                              {watermarkType === 'text' ? (
                                <span
                                  className={`block tracking-widest text-center whitespace-nowrap ${previewFontWeightClass} ${previewFontStyleClass}`}
                                  style={{
                                    fontFamily: previewFontFamilyCss,
                                    fontSize: `${Math.max(11, Math.round(fontSize * 0.62))}px`,
                                  }}
                                >
                                  {text || 'WATERMARK'}
                                </span>
                              ) : imagePreviewUrl ? (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={imagePreviewUrl}
                                  alt="Watermark Logo"
                                  style={{
                                    width: `${Math.max(48, Math.round(imageTargetWidthPt * 0.62))}px`,
                                  }}
                                  className="h-auto block pointer-events-none"
                                />
                              ) : (
                                <span className="text-xs font-bold text-purple-700 bg-white/80 px-2 py-1 rounded">
                                  Unggah logo gambar
                                </span>
                              )}
                            </div>
                          </div>
                        ) : (
                          /* Mode Ubin / Mosaic (Pola Berulang di Seluruh Halaman) */
                          <div className="w-full h-full grid grid-cols-2 grid-rows-3 p-4 items-center justify-items-center">
                            {Array.from({ length: 6 }).map((_, idx) => (
                              <div
                                key={idx}
                                style={{
                                  transform: `rotate(${-rotation}deg)`,
                                  opacity,
                                  color: colorHex,
                                }}
                                className="select-none transition-transform duration-150"
                              >
                                {watermarkType === 'text' ? (
                                  <span
                                    className={`block tracking-widest text-center whitespace-nowrap ${previewFontWeightClass} ${previewFontStyleClass}`}
                                    style={{
                                      fontFamily: previewFontFamilyCss,
                                      fontSize: `${Math.max(9, Math.round(fontSize * 0.38))}px`,
                                    }}
                                  >
                                    {text || 'WATERMARK'}
                                  </span>
                                ) : imagePreviewUrl ? (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={imagePreviewUrl}
                                    alt="Watermark Logo"
                                    style={{
                                      width: `${Math.max(32, Math.round(imageTargetWidthPt * 0.36))}px`,
                                    }}
                                    className="h-auto block pointer-events-none"
                                  />
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Jika Halaman Dilewati */}
                    {!isCurrentPageWatermarked && (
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

                {/* Info Penempatan Live */}
                <p className="mt-4 text-xs text-slate-400 text-center">
                  Tata Letak:{' '}
                  <span className="font-semibold text-slate-600">
                    {placement === 'mosaic' ? 'Pola Ubin (Mosaic)' : POSITION_LABELS[position]}
                  </span>{' '}
                  • Sudut: <span className="font-semibold text-slate-600">{rotation}°</span> • Opasitas:{' '}
                  <span className="font-semibold text-slate-600">{Math.round(opacity * 100)}%</span>
                </p>
              </div>

              {/* STRIP CAROUSEL THUMBNAIL SEMUA HALAMAN */}
              <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
                <div className="flex items-center justify-between mb-3 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">Daftar Halaman Dokumen:</span>
                  <span>Klik halaman untuk melihat pratinjau</span>
                </div>

                <div className="flex gap-3 overflow-x-auto pb-2 pt-1 scrollbar-thin">
                  {inspectData.pages.map((p) => {
                    const isWm = watermarkedPagesList.includes(p.pageNum);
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
                          {isWm ? (
                            <span className="w-2 h-2 rounded-full bg-emerald-500" title="Diberi watermark" />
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

            {/* KOLOM KANAN: SIDEBAR PENGATURAN WATERMARK */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-6">
              <div className="p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-6">
                <h3 className="text-base font-extrabold text-slate-900 pb-3 border-b border-slate-100 flex items-center justify-between">
                  <span>Rancang Watermark</span>
                  <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                </h3>

                {/* 1. PILIH TIPE WATERMARK (TEKS VS GAMBAR) */}
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    1. Tipe Watermark
                  </label>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setWatermarkType('text')}
                      className={`p-2.5 rounded-xl border font-semibold flex items-center justify-center gap-2 transition-all ${
                        watermarkType === 'text'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 shadow-2xs font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h12M9 5v14m0 0H7m2 0h2m4 0h6m-3-6v6m0 0h-2m2 0h2" />
                      </svg>
                      Teks Cap Air
                    </button>

                    <button
                      type="button"
                      onClick={() => setWatermarkType('image')}
                      className={`p-2.5 rounded-xl border font-semibold flex items-center justify-center gap-2 transition-all ${
                        watermarkType === 'image'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 shadow-2xs font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                      </svg>
                      Logo / Gambar
                    </button>
                  </div>
                </div>

                {/* FORM TIPE TEKS */}
                {watermarkType === 'text' && (
                  <div className="space-y-4 pt-1">
                    {/* Input Teks */}
                    <div className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-800">Teks Watermark</label>
                      <input
                        type="text"
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        placeholder="Contoh: RAHASIA atau DRAFT"
                        className="w-full px-3 py-2 text-sm font-semibold rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                      />

                      {/* Preset Teks Cepat */}
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {TEXT_PRESETS.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setText(t)}
                            className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 hover:bg-purple-100 hover:text-purple-700 text-slate-600 transition-colors"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Font Family & Style */}
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Jenis Huruf:
                        </label>
                        <select
                          value={fontFamily}
                          onChange={(e) => setFontFamily(e.target.value as FontFamily)}
                          className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                        >
                          <option value="Helvetica">Helvetica (Sans)</option>
                          <option value="TimesRoman">Times Roman (Serif)</option>
                          <option value="Courier">Courier (Mono)</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Gaya Huruf:
                        </label>
                        <select
                          value={fontStyle}
                          onChange={(e) => setFontStyle(e.target.value as FontStyle)}
                          className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                        >
                          <option value="bold">Tebal (Bold)</option>
                          <option value="regular">Normal (Regular)</option>
                          <option value="italic">Miring (Italic)</option>
                        </select>
                      </div>
                    </div>

                    {/* Slider Ukuran Teks */}
                    <div>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-slate-600 font-medium">Ukuran Teks:</span>
                        <span className="font-bold text-purple-700">{fontSize} pt</span>
                      </div>
                      <input
                        type="range"
                        min={18}
                        max={84}
                        step={2}
                        value={fontSize}
                        onChange={(e) => setFontSize(parseInt(e.target.value, 10))}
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
                )}

                {/* FORM TIPE GAMBAR */}
                {watermarkType === 'image' && (
                  <div className="space-y-4 pt-1">
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          void handleSelectImage(e.target.files[0]);
                        }
                      }}
                    />

                    {imagePreviewUrl ? (
                      <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={imagePreviewUrl}
                            alt="Logo"
                            className="w-12 h-12 object-contain bg-white rounded-lg p-1 border border-slate-200"
                          />
                          <div className="min-w-0 text-xs">
                            <span className="block font-bold text-slate-800 truncate">
                              {imageFile?.name || 'Logo Watermark'}
                            </span>
                            <span className="text-slate-400">
                              {imageOriginalWidth} × {imageOriginalHeight} px
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => imageInputRef.current?.click()}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-white"
                        >
                          Ganti
                        </button>
                      </div>
                    ) : (
                      <div
                        onClick={() => imageInputRef.current?.click()}
                        className="p-6 border-2 border-dashed border-slate-300 rounded-2xl text-center cursor-pointer hover:border-purple-500 hover:bg-purple-50/30 transition-colors"
                      >
                        <div className="w-10 h-10 mx-auto rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center mb-2">
                          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                          </svg>
                        </div>
                        <span className="block text-xs font-bold text-slate-800">
                          {isProcessingImage ? 'Memproses gambar...' : 'Klik untuk Unggah Gambar/Logo'}
                        </span>
                        <span className="block text-[11px] text-slate-400 mt-0.5">
                          Format PNG (transparan), JPG, SVG, WebP
                        </span>
                      </div>
                    )}

                    {imageError && (
                      <p className="text-xs text-rose-600 font-medium">{imageError}</p>
                    )}

                    {/* Slider Ukuran Gambar */}
                    {imagePreviewUrl && (
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 font-medium">Ukuran Lebar Logo:</span>
                          <span className="font-bold text-purple-700">{imageTargetWidthPt} pt</span>
                        </div>
                        <input
                          type="range"
                          min={80}
                          max={380}
                          step={10}
                          value={imageTargetWidthPt}
                          onChange={(e) => setImageTargetWidthPt(parseInt(e.target.value, 10))}
                          className="w-full accent-purple-600 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* 2. TATA LETAK & POSISI (TUNGGAL VS MOSAIC) */}
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      2. Tata Letak & Posisi
                    </label>
                  </div>

                  {/* Mode Placement Toggle */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setPlacement('single')}
                      className={`p-2 rounded-xl border text-center font-medium transition-all ${
                        placement === 'single'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      Satu Posisi (Tunggal)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlacement('mosaic')}
                      className={`p-2 rounded-xl border text-center font-medium transition-all ${
                        placement === 'mosaic'
                          ? 'border-purple-600 bg-purple-50 text-purple-900 font-bold'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      Pola Ubin (Mosaic)
                    </button>
                  </div>

                  {/* 3x3 Mini Page Selector jika Mode Single */}
                  {placement === 'single' && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500">Pilih Titik Posisi:</span>
                        <span className="font-semibold text-purple-700">{POSITION_LABELS[position]}</span>
                      </div>

                      <div className="w-full max-w-[220px] mx-auto h-32 bg-slate-50 border-2 border-slate-200 rounded-2xl p-2.5 flex flex-col justify-between shadow-inner">
                        {/* Baris Atas */}
                        <div className="flex justify-between items-center">
                          {(['top-left', 'top-center', 'top-right'] as WatermarkPosition[]).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setPosition(pos)}
                              className={`w-6 h-6 rounded-md text-[10px] font-bold flex items-center justify-center transition-all ${
                                position === pos
                                  ? 'bg-purple-600 text-white shadow-xs scale-105'
                                  : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                              }`}
                            >
                              •
                            </button>
                          ))}
                        </div>

                        {/* Baris Tengah */}
                        <div className="flex justify-between items-center">
                          {(['middle-left', 'center', 'middle-right'] as WatermarkPosition[]).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setPosition(pos)}
                              className={`w-6 h-6 rounded-md text-[10px] font-bold flex items-center justify-center transition-all ${
                                position === pos
                                  ? 'bg-purple-600 text-white shadow-xs scale-105'
                                  : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                              }`}
                            >
                              {pos === 'center' ? '★' : '•'}
                            </button>
                          ))}
                        </div>

                        {/* Baris Bawah */}
                        <div className="flex justify-between items-center">
                          {(['bottom-left', 'bottom-center', 'bottom-right'] as WatermarkPosition[]).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setPosition(pos)}
                              className={`w-6 h-6 rounded-md text-[10px] font-bold flex items-center justify-center transition-all ${
                                position === pos
                                  ? 'bg-purple-600 text-white shadow-xs scale-105'
                                  : 'bg-white hover:bg-purple-50 text-slate-500 border border-slate-300'
                              }`}
                            >
                              •
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. ROTASI SUDUT & TRANSPARANSI */}
                <div className="space-y-4 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    3. Rotasi & Transparansi
                  </label>

                  {/* Rotasi Sudut */}
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-600 font-medium">Sudut Kemiringan:</span>
                      <span className="font-bold text-purple-700">{rotation}°</span>
                    </div>

                    <input
                      type="range"
                      min={-90}
                      max={90}
                      step={5}
                      value={rotation}
                      onChange={(e) => setRotation(parseInt(e.target.value, 10))}
                      className="w-full accent-purple-600 cursor-pointer"
                    />

                    {/* Preset Rotasi Cepat */}
                    <div className="flex justify-between text-[11px] font-medium text-slate-500 pt-1">
                      <button
                        type="button"
                        onClick={() => setRotation(0)}
                        className={`hover:text-purple-700 ${rotation === 0 ? 'font-bold text-purple-700' : ''}`}
                      >
                        0° (Mendatar)
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotation(45)}
                        className={`hover:text-purple-700 ${rotation === 45 ? 'font-bold text-purple-700' : ''}`}
                      >
                        45° (Diagonal Standar)
                      </button>
                      <button
                        type="button"
                        onClick={() => setRotation(90)}
                        className={`hover:text-purple-700 ${rotation === 90 ? 'font-bold text-purple-700' : ''}`}
                      >
                        90° (Tegak)
                      </button>
                    </div>
                  </div>

                  {/* Transparansi / Opacity */}
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-600 font-medium">Tingkat Transparansi:</span>
                      <span className="font-bold text-purple-700">{Math.round(opacity * 100)}%</span>
                    </div>

                    <input
                      type="range"
                      min={0.05}
                      max={1.0}
                      step={0.05}
                      value={opacity}
                      onChange={(e) => setOpacity(parseFloat(e.target.value))}
                      className="w-full accent-purple-600 cursor-pointer"
                    />

                    <p className="text-[10px] text-slate-400 mt-1">
                      Rekomendasi: 20% - 30% agar teks dokumen di belakangnya tetap mudah dibaca.
                    </p>
                  </div>
                </div>

                {/* 4. RENTANG HALAMAN */}
                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <label className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    4. Cakupan Halaman
                  </label>

                  <div className="space-y-2 text-xs">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        name="rangeMode"
                        checked={rangeMode === 'all'}
                        onChange={() => setRangeMode('all')}
                        className="text-purple-600 focus:ring-purple-500"
                      />
                      <span className="text-slate-700 font-medium">Semua Halaman (1 - {totalDocPages})</span>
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
                        placeholder="Contoh: 1, 3-5, 8"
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
                  onClick={handleExecuteAddWatermark}
                  disabled={
                    isProcessing ||
                    totalWatermarkedCount === 0 ||
                    (watermarkType === 'image' && !imagePngBytes)
                  }
                  className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                >
                  {isProcessing ? (
                    <>
                      <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                      <span>
                        Membubuhkan ({processStatus?.current || 0}/{processStatus?.total || 0})...
                      </span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                      </svg>
                      <span>Terapkan Watermark ({totalWatermarkedCount} Halaman)</span>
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
                Watermark Berhasil Dibubuhkan!
              </h3>
              <p className="text-sm text-slate-500">
                Dokumen PDF Anda telah terlindungi dengan tanda air transparan yang rapi dan siap untuk dibagikan.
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
                <span className="block text-slate-400 text-xs font-semibold">Halaman Terproteksi</span>
                <span className="font-bold text-purple-700">
                  {result.watermarkedPagesCount} dari {result.totalPages} Halaman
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
                Unduh PDF Ber-Watermark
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
