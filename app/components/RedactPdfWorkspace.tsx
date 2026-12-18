'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  executeRedactPdf,
  ExtractedTextLine,
  findMatchingRedactionAreas,
  formatBytes,
  getPdfjs,
  inspectPdfForRedact,
  InspectRedactPdfResult,
  PII_PRESETS,
  PiiPresetId,
  RedactionBox,
  RedactPdfResult,
  RedactRasterQuality,
  RedactToolMode,
  sanitizePdfFilename,
  stripPdfExtension,
} from '@/app/lib/redact-pdf';
import { Navbar } from './Navbar';

const REDACT_COLORS = [
  { label: 'Hitam Pekat', hex: '#000000' },
  { label: 'Slate Gelap', hex: '#0F172A' },
  { label: 'Abu-abu', hex: '#64748B' },
  { label: 'Putih Bersih', hex: '#FFFFFF' },
];

const LABEL_PRESETS = ['', '[DISENSOR]', 'RAHASIA', 'CONFIDENTIAL'];

function createUid(prefix = 'red'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isDarkHex(hex: string): boolean {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return true;
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return 0.299 * r + 0.587 * g + 0.114 * b < 145;
}

export function RedactPdfWorkspace() {
  // Berkas & Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectRedactPdfResult | null>(null);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Mode & Daftar Area Sensor
  const [toolMode, setToolMode] = useState<RedactToolMode>('draw');
  const [redactions, setRedactions] = useState<RedactionBox[]>([]);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null);

  // Gaya Penutup Sensor
  const [fillColorHex, setFillColorHex] = useState<string>('#000000');
  const [labelText, setLabelText] = useState<string>('');

  // Pencarian & Deteksi Otomatis
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [caseSensitive, setCaseSensitive] = useState<boolean>(false);
  const [autoScanNotice, setAutoScanNotice] = useState<string | null>(null);

  // Opsi Output Permanen
  const [stripMetadata, setStripMetadata] = useState<boolean>(true);
  const [rasterQuality, setRasterQuality] = useState<RedactRasterQuality>('standard');
  const [outputName, setOutputName] = useState<string>('');

  // Zoom & Interaksi Gambar/Move/Resize pada Kanvas
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const [draftRect, setDraftRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const interactionRef = useRef<
    | {
        type: 'draw-new';
        startNormX: number;
        startNormY: number;
      }
    | {
        type: 'move' | 'resize';
        boxId: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        origW: number;
        origH: number;
      }
    | null
  >(null);

  // Eksekusi & Hasil
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [result, setResult] = useState<RedactPdfResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Dropzone
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);

  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  const clearResult = useCallback(() => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setResult(null);
    setResultUrl(null);
  }, []);

  const handleFileLoad = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        setLoadError('Mohon unggah berkas berformat PDF (.pdf) yang valid.');
        return;
      }

      clearResult();
      setProcessError(null);
      setLoadError(null);
      setAutoScanNotice(null);
      setSelectedFile(file);
      setInspectData(null);
      setRedactions([]);
      setSelectedBoxId(null);
      setActivePageNum(1);
      setIsLoadingPdf(true);
      setLoadProgress({ loaded: 0, total: 1 });
      setOutputName(`${stripPdfExtension(file.name)}-tersensor`);

      try {
        const inspected = await inspectPdfForRedact(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });
        setInspectData(inspected);
      } catch (err) {
        setSelectedFile(null);
        setLoadError(
          err instanceof Error ? err.message : 'Gagal membaca berkas PDF yang dipilih.'
        );
      } finally {
        setIsLoadingPdf(false);
        setLoadProgress(null);
      }
    },
    [clearResult]
  );

  // Paste file PDF dari clipboard
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (selectedFile) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f && (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))) {
            e.preventDefault();
            void handleFileLoad(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [selectedFile, handleFileLoad]);

  // Dropzone handlers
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
    const f = e.dataTransfer.files?.[0];
    if (f) void handleFileLoad(f);
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) void handleFileLoad(f);
  };

  const handleResetDocument = () => {
    clearResult();
    setSelectedFile(null);
    setInspectData(null);
    setRedactions([]);
    setSelectedBoxId(null);
    setAutoScanNotice(null);
    setLoadError(null);
    setProcessError(null);
  };

  const activePage = useMemo(() => {
    if (!inspectData) return null;
    return inspectData.pages.find((p) => p.pageNum === activePageNum) || inspectData.pages[0];
  }, [inspectData, activePageNum]);

  const activePageBoxes = useMemo(
    () => redactions.filter((r) => r.pageNum === activePageNum),
    [redactions, activePageNum]
  );

  const selectedBox = useMemo(
    () => redactions.find((r) => r.id === selectedBoxId) || null,
    [redactions, selectedBoxId]
  );

  const countsPerPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const r of redactions) {
      map.set(r.pageNum, (map.get(r.pageNum) || 0) + 1);
    }
    return map;
  }, [redactions]);

  // --- INTERAKSI GAMBAR KOTAK / MOVE / RESIZE DI KANVAS PDF ---
  useEffect(() => {
    const onPointerMove = (e: globalThis.PointerEvent) => {
      const act = interactionRef.current;
      const container = pageContainerRef.current;
      if (!act || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      if (act.type === 'draw-new') {
        const curNormX = clamp((e.clientX - rect.left) / rect.width, 0, 1);
        const curNormY = clamp((e.clientY - rect.top) / rect.height, 0, 1);
        const x = Math.min(act.startNormX, curNormX);
        const y = Math.min(act.startNormY, curNormY);
        const width = Math.abs(curNormX - act.startNormX);
        const height = Math.abs(curNormY - act.startNormY);
        setDraftRect({ x, y, width, height });
        return;
      }

      const dxNorm = (e.clientX - act.startClientX) / rect.width;
      const dyNorm = (e.clientY - act.startClientY) / rect.height;

      setRedactions((prev) =>
        prev.map((box) => {
          if (box.id !== act.boxId) return box;
          if (act.type === 'move') {
            return {
              ...box,
              x: clamp(act.origX + dxNorm, 0, 1 - box.width),
              y: clamp(act.origY + dyNorm, 0, 1 - box.height),
            };
          }
          return {
            ...box,
            width: clamp(act.origW + dxNorm, 0.015, 1 - act.origX),
            height: clamp(act.origH + dyNorm, 0.012, 1 - act.origY),
          };
        })
      );
    };

    const onPointerUp = () => {
      const act = interactionRef.current;
      if (act?.type === 'draw-new') {
        setDraftRect((currentDraft) => {
          if (currentDraft && currentDraft.width >= 0.012 && currentDraft.height >= 0.01) {
            const newBox: RedactionBox = {
              id: createUid('manual'),
              pageNum: activePageNum,
              x: currentDraft.x,
              y: currentDraft.y,
              width: currentDraft.width,
              height: currentDraft.height,
              fillColorHex,
              labelText,
              sourceHint: 'Area Manual',
            };
            setRedactions((prev) => [...prev, newBox]);
            setSelectedBoxId(newBox.id);
          }
          return null;
        });
      }
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [activePageNum, fillColorHex, labelText]);

  const handleCanvasPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setSelectedBoxId(null);
    if (toolMode !== 'draw') return;
    const container = pageContainerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const startNormX = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    const startNormY = clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1);

    clearResult();
    interactionRef.current = {
      type: 'draw-new',
      startNormX,
      startNormY,
    };
    setDraftRect({ x: startNormX, y: startNormY, width: 0, height: 0 });
  };

  const handleBoxPointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    box: RedactionBox,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    clearResult();
    setSelectedBoxId(box.id);

    interactionRef.current = {
      type: mode,
      boxId: box.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: box.x,
      origY: box.y,
      origW: box.width,
      origH: box.height,
    };
  };

  const handleClickTextLine = (e: ReactPointerEvent<HTMLDivElement>, line: ExtractedTextLine) => {
    e.stopPropagation();
    clearResult();
    const newBox: RedactionBox = {
      id: createUid('txt'),
      pageNum: activePageNum,
      x: line.x,
      y: line.y,
      width: line.width,
      height: line.height,
      fillColorHex,
      labelText,
      sourceHint: line.text.trim().slice(0, 32),
    };
    setRedactions((prev) => [...prev, newBox]);
    setSelectedBoxId(newBox.id);
  };

  // --- PENCARIAN & DETEKSI OTOMATIS ---
  const appendNonDuplicateBoxes = (incoming: RedactionBox[]): number => {
    let added = 0;
    setRedactions((prev) => {
      const next = [...prev];
      for (const item of incoming) {
        const dup = next.some(
          (ex) =>
            ex.pageNum === item.pageNum &&
            Math.abs(ex.x - item.x) < 0.008 &&
            Math.abs(ex.y - item.y) < 0.008 &&
            Math.abs(ex.width - item.width) < 0.015
        );
        if (!dup) {
          next.push(item);
          added += 1;
        }
      }
      return next;
    });
    return added;
  };

  const handleSearchAndRedact = () => {
    if (!inspectData || !searchQuery.trim()) return;
    clearResult();
    const matches = findMatchingRedactionAreas(
      inspectData.pages,
      searchQuery,
      fillColorHex,
      labelText,
      caseSensitive
    );
    if (matches.length === 0) {
      setAutoScanNotice(`Kata "${searchQuery.trim()}" tidak ditemukan di lapisan teks dokumen ini.`);
      return;
    }
    const added = appendNonDuplicateBoxes(matches);
    const firstPage = matches[0].pageNum;
    setActivePageNum(firstPage);
    setAutoScanNotice(
      added > 0
        ? `Berhasil menandai ${added} kemunculan "${searchQuery.trim()}" untuk disensor.`
        : `Semua kemunculan "${searchQuery.trim()}" sudah ditandai sebelumnya.`
    );
  };

  const handleRunPiiPreset = (presetId: PiiPresetId) => {
    if (!inspectData) return;
    const preset = PII_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    clearResult();
    const matches = findMatchingRedactionAreas(
      inspectData.pages,
      preset.pattern,
      fillColorHex,
      labelText
    );
    if (matches.length === 0) {
      setAutoScanNotice(`Tidak ditemukan pola ${preset.label} pada teks PDF.`);
      return;
    }
    const added = appendNonDuplicateBoxes(matches);
    setActivePageNum(matches[0].pageNum);
    setAutoScanNotice(
      added > 0
        ? `Ditemukan & ditandai ${added} data ${preset.label} secara otomatis.`
        : `Semua pola ${preset.label} sudah ditandai sebelumnya.`
    );
  };

  // --- AKSI KOTAK TERPILIH & MASSAL ---
  const handleDuplicateSelected = () => {
    if (!selectedBox) return;
    clearResult();
    const copy: RedactionBox = {
      ...selectedBox,
      id: createUid('dup'),
      x: clamp(selectedBox.x + 0.02, 0, 1 - selectedBox.width),
      y: clamp(selectedBox.y + 0.02, 0, 1 - selectedBox.height),
    };
    setRedactions((prev) => [...prev, copy]);
    setSelectedBoxId(copy.id);
  };

  const handleApplySelectedToAllPages = () => {
    if (!selectedBox || !inspectData) return;
    clearResult();
    const clones: RedactionBox[] = [];
    for (const p of inspectData.pages) {
      if (p.pageNum === selectedBox.pageNum) continue;
      clones.push({
        ...selectedBox,
        id: createUid(`all_p${p.pageNum}`),
        pageNum: p.pageNum,
      });
    }
    if (clones.length > 0) {
      appendNonDuplicateBoxes(clones);
    }
  };

  const handleDeleteBox = (id: string) => {
    clearResult();
    setRedactions((prev) => prev.filter((r) => r.id !== id));
    if (selectedBoxId === id) setSelectedBoxId(null);
  };

  const handleApplyStyleToAllBoxes = () => {
    if (redactions.length === 0) return;
    clearResult();
    setRedactions((prev) =>
      prev.map((r) => ({
        ...r,
        fillColorHex,
        labelText,
      }))
    );
  };

  // --- EKSEKUSI SENSOR PERMANEN ---
  const handleExecuteRedact = async () => {
    if (!selectedFile || !inspectData) return;
    if (redactions.length === 0) {
      setProcessError(
        'Tandai minimal satu bagian sensitif pada dokumen sebelum menerapkan sensor permanen.'
      );
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResult();

    try {
      const res = await executeRedactPdf(
        selectedFile,
        redactions,
        {
          stripMetadata,
          rasterQuality,
          outputName,
        },
        (percent, message) => setProgress({ percent, message })
      );

      const url = URL.createObjectURL(res.blob);
      activeUrlRef.current = url;
      setResult(res);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat menyensor PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Gagal menerapkan sensor permanen pada PDF.'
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
          <span className="font-semibold text-blue-700">Sensor PDF</span>
        </nav>

        {/* Header */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-blue-100 text-blue-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"
                  />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Sensor PDF Permanen
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                Anti-Ekstraksi • Hapus Metadata
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Tutup dan musnahkan permanen teks rahasia, NIK, email, nomor rekening, atau area sensitif sebelum PDF dibagikan agar tidak bisa disalin maupun dicari ulang.
            </p>
          </div>

          {selectedFile && (
            <button
              onClick={handleResetDocument}
              type="button"
              className="self-start md:self-auto inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 rounded-xl transition-all shadow-2xs"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
                />
              </svg>
              Ganti Berkas PDF
            </button>
          )}
        </div>

        {/* STATE 1: DROPZONE */}
        {!selectedFile && (
          <div className="space-y-6">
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
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.8}
                      d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"
                    />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                    Pilih atau Tarik Dokumen PDF ke Sini
                  </h3>
                  <p className="text-sm text-slate-500">
                    Atau tempel file langsung dengan{' '}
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
                  <span className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm shadow-sm transition-colors">
                    Pilih Berkas PDF
                  </span>
                </div>
              </div>
            </div>

            {loadError && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>{loadError}</span>
                {loadError.toLowerCase().includes('kata sandi') && (
                  <Link
                    href="/unlock-pdf"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition-colors"
                  >
                    Buka Kunci PDF →
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* STATE 2: MEMUAT PDF */}
        {selectedFile && isLoadingPdf && (
          <div className="bg-white border border-slate-200 rounded-3xl p-10 text-center shadow-sm max-w-xl mx-auto">
            <div className="w-12 h-12 mx-auto mb-4 rounded-full border-4 border-blue-100 border-t-blue-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900 mb-1">
              Memindai Teks & Merender Pratinjau...
            </h3>
            <p className="text-sm text-slate-500 mb-4">
              {selectedFile.name} ({formatBytes(selectedFile.size)})
            </p>
            {loadProgress && (
              <div className="max-w-xs mx-auto">
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{
                      width: `${Math.round((loadProgress.loaded / Math.max(1, loadProgress.total)) * 100)}%`,
                    }}
                  />
                </div>
                <p className="text-xs text-slate-500 mt-2">
                  Memproses halaman {loadProgress.loaded} dari {loadProgress.total}
                </p>
              </div>
            )}
          </div>
        )}

        {/* STATE 3: HASIL UNDUH SIAP */}
        {selectedFile && inspectData && result && resultUrl && (
          <div className="bg-white border border-emerald-200 rounded-3xl p-6 sm:p-10 shadow-sm max-w-3xl mx-auto space-y-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 mb-2">
                  Sensor Permanen Berhasil Diterapkan
                </span>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 truncate">
                  {result.fileName}
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  {formatBytes(result.fileSize)} • {result.totalRedactionsCount} bagian disensor permanen pada{' '}
                  {result.redactedPagesCount} halaman ({result.losslessPagesCount} halaman tanpa sensor disalin lossless)
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500 mb-0.5">Keamanan Konten</div>
                <div className="font-bold text-slate-800">Teks & piksel asal ditimpa permanen</div>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500 mb-0.5">Metadata PDF</div>
                <div className="font-bold text-slate-800">
                  {result.metadataStripped ? 'Dibersihkan total' : 'Dipertahankan'}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <div className="text-slate-500 mb-0.5">Total Halaman</div>
                <div className="font-bold text-slate-800">{result.totalPages} halaman</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm shadow-sm transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                  />
                </svg>
                Unduh PDF Tersensor
              </button>

              <button
                type="button"
                onClick={clearResult}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-colors"
              >
                Ubah Area Sensor
              </button>

              <button
                type="button"
                onClick={handleResetDocument}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 text-slate-600 font-medium text-sm transition-colors"
              >
                Sensor PDF Lain
              </button>
            </div>
          </div>
        )}

        {/* STATE 4: WORKSPACE INTERAKTIF */}
        {selectedFile && inspectData && !isLoadingPdf && !result && (
          <div className="space-y-5">
            {/* Toolbar Mode & Navigasi */}
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-slate-500 mr-1">Mode Penandaan:</span>
                {(
                  [
                    { id: 'draw', label: 'Tarik Kotak Manual' },
                    { id: 'click-text', label: 'Klik Baris Teks' },
                    { id: 'select', label: 'Pilih & Geser' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setToolMode(m.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                      toolMode === m.id
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Zoom */}
                <div className="inline-flex items-center bg-slate-100 rounded-xl p-1 text-xs font-semibold">
                  {[75, 100, 125].map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setZoomPercent(z)}
                      className={`px-2.5 py-1 rounded-lg transition-all ${
                        zoomPercent === z
                          ? 'bg-white text-blue-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {z}%
                    </button>
                  ))}
                </div>

                {/* Page Stepper */}
                <div className="inline-flex items-center gap-1.5 bg-slate-100 rounded-xl px-2 py-1">
                  <button
                    type="button"
                    disabled={activePageNum <= 1}
                    onClick={() => {
                      setActivePageNum((p) => Math.max(1, p - 1));
                      setSelectedBoxId(null);
                    }}
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <span className="text-xs font-semibold text-slate-700 px-1.5">
                    Hal. {activePageNum} / {inspectData.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={activePageNum >= inspectData.totalPages}
                    onClick={() => {
                      setActivePageNum((p) => Math.min(inspectData.totalPages, p + 1));
                      setSelectedBoxId(null);
                    }}
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 transition-colors"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col lg:flex-row gap-6 items-start">
              {/* KOLOM KIRI: PRATINJAU KANVAS INTERAKTIF */}
              <div className="flex-1 w-full min-w-0 space-y-4">
                <div className="bg-slate-200/60 border border-slate-200 rounded-3xl p-4 sm:p-6 overflow-auto flex justify-center">
                  {activePage && (
                    <div
                      ref={pageContainerRef}
                      onPointerDown={handleCanvasPointerDown}
                      style={{
                        width: `${Math.round(680 * (zoomPercent / 100))}px`,
                        aspectRatio: `${activePage.aspectRatio}`,
                      }}
                      className={`relative bg-white shadow-lg border border-slate-300 select-none shrink-0 ${
                        toolMode === 'draw' ? 'cursor-crosshair' : 'cursor-default'
                      }`}
                    >
                      <img
                        src={activePage.previewUrl}
                        alt={`Halaman ${activePage.pageNum}`}
                        draggable={false}
                        className="w-full h-full object-contain pointer-events-none select-none"
                      />

                      {/* Hitbox Baris Teks Saat Mode Klik-Teks Aktif */}
                      {toolMode === 'click-text' &&
                        activePage.textLines.map((line) => (
                          <div
                            key={line.id}
                            onPointerDown={(e) => handleClickTextLine(e, line)}
                            title={`Klik untuk menyensor: "${line.text}"`}
                            style={{
                              left: `${line.x * 100}%`,
                              top: `${line.y * 100}%`,
                              width: `${line.width * 100}%`,
                              height: `${line.height * 100}%`,
                            }}
                            className="absolute hover:bg-rose-500/25 hover:ring-1 hover:ring-rose-500 rounded-[2px] cursor-pointer transition-colors z-10"
                          />
                        ))}

                      {/* Preview Kotak yang Sedang Ditarik */}
                      {draftRect && draftRect.width > 0.002 && (
                        <div
                          style={{
                            left: `${draftRect.x * 100}%`,
                            top: `${draftRect.y * 100}%`,
                            width: `${draftRect.width * 100}%`,
                            height: `${draftRect.height * 100}%`,
                            backgroundColor: fillColorHex,
                          }}
                          className="absolute opacity-75 ring-2 ring-rose-500 pointer-events-none z-30"
                        />
                      )}

                      {/* Kotak Sensor Terpasang */}
                      {activePageBoxes.map((box) => {
                        const isSelected = box.id === selectedBoxId;
                        const dark = isDarkHex(box.fillColorHex);
                        return (
                          <div
                            key={box.id}
                            onPointerDown={(e) => handleBoxPointerDown(e, box, 'move')}
                            style={{
                              left: `${box.x * 100}%`,
                              top: `${box.y * 100}%`,
                              width: `${box.width * 100}%`,
                              height: `${box.height * 100}%`,
                              backgroundColor: box.fillColorHex,
                              color: dark ? '#FFFFFF' : '#0F172A',
                            }}
                            className={`absolute touch-none cursor-move flex items-center justify-center overflow-hidden ${
                              isSelected
                                ? 'ring-2 ring-blue-600 shadow-md z-20'
                                : 'ring-1 ring-rose-500/70 hover:ring-blue-400 z-15'
                            }`}
                          >
                            {box.labelText && (
                              <span className="text-[10px] sm:text-xs font-bold tracking-wider truncate px-1 pointer-events-none">
                                {box.labelText}
                              </span>
                            )}

                            {isSelected && (
                              <>
                                <div
                                  onPointerDown={(e) => handleBoxPointerDown(e, box, 'resize')}
                                  className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-full bg-blue-600 border-2 border-white shadow cursor-nwse-resize z-30"
                                />
                                <div
                                  onPointerDown={(e) => e.stopPropagation()}
                                  className="fixed sm:absolute -top-9 left-0 flex items-center gap-1 bg-slate-900 text-white rounded-lg px-1.5 py-1 shadow-md text-[11px] whitespace-nowrap z-40"
                                >
                                  <button
                                    type="button"
                                    onClick={handleDuplicateSelected}
                                    className="px-1.5 py-0.5 rounded hover:bg-slate-700"
                                  >
                                    Duplikat
                                  </button>
                                  {inspectData.totalPages > 1 && (
                                    <button
                                      type="button"
                                      onClick={handleApplySelectedToAllPages}
                                      className="px-1.5 py-0.5 rounded hover:bg-slate-700 text-blue-300"
                                    >
                                      Semua Hal.
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteBox(box.id)}
                                    className="px-1.5 py-0.5 rounded hover:bg-rose-600 text-rose-300 hover:text-white"
                                  >
                                    Hapus
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Strip Thumbnail Halaman */}
                {inspectData.totalPages > 1 && (
                  <div className="bg-white border border-slate-200 rounded-2xl p-3 flex items-center gap-3 overflow-x-auto">
                    {inspectData.pages.map((p) => {
                      const count = countsPerPage.get(p.pageNum) || 0;
                      const isActive = p.pageNum === activePageNum;
                      return (
                        <button
                          key={p.pageNum}
                          type="button"
                          onClick={() => {
                            setActivePageNum(p.pageNum);
                            setSelectedBoxId(null);
                          }}
                          className={`relative shrink-0 rounded-xl p-1.5 border transition-all ${
                            isActive
                              ? 'border-blue-600 bg-blue-50/50 ring-2 ring-blue-500/20'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <img
                            src={p.thumbnailUrl}
                            alt={`Thumb ${p.pageNum}`}
                            className="h-20 w-auto rounded-md border border-slate-100"
                          />
                          <div className="mt-1 text-[11px] font-semibold text-slate-600">
                            Hal. {p.pageNum}
                          </div>
                          {count > 0 && (
                            <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center shadow">
                              {count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* KOLOM KANAN: PANEL SENSOR OTOMATIS & PENGATURAN */}
              <aside className="w-full lg:w-[390px] shrink-0 space-y-4 lg:sticky lg:top-24">
                {/* 1. Cari & Sensor Otomatis */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-3.5">
                  <h2 className="text-sm font-bold text-slate-900">
                    1. Cari & Sensor Otomatis
                  </h2>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSearchAndRedact();
                      }}
                      placeholder="Ketik kata, nama, atau nomor rahasia..."
                      className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                    <button
                      type="button"
                      disabled={!searchQuery.trim()}
                      onClick={handleSearchAndRedact}
                      className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold transition-colors"
                    >
                      Tandai
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={caseSensitive}
                      onChange={(e) => setCaseSensitive(e.target.checked)}
                      className="rounded accent-blue-600"
                    />
                    <span>Peka huruf besar/kecil (Case sensitive)</span>
                  </label>

                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-500 mb-2">
                      Deteksi Pola Data Sensitif (PII):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {PII_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => handleRunPiiPreset(preset.id)}
                          title={preset.description}
                          className="px-2.5 py-1.5 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                        >
                          + {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {autoScanNotice && (
                    <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800">
                      {autoScanNotice}
                    </div>
                  )}
                </div>

                {/* 2. Tampilan Penutup & Daftar Area */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-3.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">
                      2. Gaya Penutup & Daftar ({redactions.length})
                    </h2>
                    {redactions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          clearResult();
                          setRedactions([]);
                          setSelectedBoxId(null);
                        }}
                        className="text-xs font-semibold text-rose-600 hover:underline"
                      >
                        Reset Semua
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">Warna Blok:</span>
                    <div className="flex items-center gap-2">
                      {REDACT_COLORS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => setFillColorHex(c.hex)}
                          title={c.label}
                          className={`w-6 h-6 rounded-full border-2 ${
                            fillColorHex === c.hex
                              ? 'border-blue-600 scale-110'
                              : 'border-slate-300 shadow-2xs'
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-slate-600 mb-1.5">
                      Label di Atas Blok Sensor:
                    </div>
                    <div className="flex flex-wrap gap-1.5 mb-2">
                      {LABEL_PRESETS.map((lbl) => (
                        <button
                          key={lbl || 'solid'}
                          type="button"
                          onClick={() => setLabelText(lbl)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                            labelText === lbl
                              ? 'bg-blue-50 border-blue-500 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {lbl || 'Polos'}
                        </button>
                      ))}
                    </div>
                    {redactions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleApplyStyleToAllBoxes}
                        className="text-[11px] font-semibold text-blue-700 hover:underline"
                      >
                        Terapkan warna & label ini ke seluruh {redactions.length} kotak →
                      </button>
                    )}
                  </div>

                  {/* Daftar Kotak di Halaman Aktif */}
                  {activePageBoxes.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-1.5 max-h-40 overflow-y-auto pr-1">
                      {activePageBoxes.map((b, idx) => (
                        <div
                          key={b.id}
                          onClick={() => setSelectedBoxId(b.id)}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs cursor-pointer ${
                            b.id === selectedBoxId
                              ? 'border-blue-500 bg-blue-50/50'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-3 h-3 rounded-xs shrink-0 border border-slate-300"
                              style={{ backgroundColor: b.fillColorHex }}
                            />
                            <span className="truncate font-medium text-slate-700">
                              #{idx + 1} {b.sourceHint || 'Area Sensor'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteBox(b.id);
                            }}
                            className="text-slate-400 hover:text-rose-600 font-bold px-1"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 3. Opsi Permanen & Eksekusi */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-3.5">
                  <h2 className="text-sm font-bold text-slate-900">
                    3. Keamanan Permanen & Unduh
                  </h2>

                  <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stripMetadata}
                      onChange={(e) => setStripMetadata(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-blue-600"
                    />
                    <div className="text-xs leading-relaxed">
                      <span className="font-semibold text-slate-800 block">
                        Hapus Metadata Rahasia PDF
                        {inspectData.hasMetadata ? ' (Terdeteksi ada metadata)' : ''}
                      </span>
                      <span className="text-slate-500">
                        Menghapus nama penulis, judul internal, subjek, dan kata kunci tersembunyi.
                      </span>
                    </div>
                  </label>

                  <div>
                    <div className="text-xs font-semibold text-slate-600 mb-1.5">
                      Kualitas Raster Halaman Tersensor
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          { id: 'standard', label: 'Standar (Ringkas 2.2x)' },
                          { id: 'high', label: 'Tajam (3.0x Hi-Res)' },
                        ] as const
                      ).map((q) => (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setRasterQuality(q.id)}
                          className={`py-2 px-2.5 rounded-xl border text-xs font-semibold transition-colors ${
                            rasterQuality === q.id
                              ? 'bg-blue-50 border-blue-500 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {q.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">
                      Nama Berkas Output
                    </label>
                    <input
                      type="text"
                      value={outputName}
                      onChange={(e) => setOutputName(e.target.value)}
                      className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                  </div>

                  <p className="text-[11px] text-slate-500 leading-relaxed bg-amber-50/70 border border-amber-200/70 rounded-xl p-2.5">
                    Halaman yang disensor akan dirasterisasi permanen agar teks di balik kotak sensor benar-benar musnah dan tidak bisa disalin. Halaman tanpa sensor tetap disalin lossless.
                  </p>

                  {processError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
                      {processError}
                    </div>
                  )}

                  {isProcessing && progress && (
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs font-medium text-slate-600">
                        <span>{progress.message}</span>
                        <span>{progress.percent}%</span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-rose-600 transition-all duration-200"
                          style={{ width: `${progress.percent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isProcessing || redactions.length === 0}
                    onClick={handleExecuteRedact}
                    className="w-full py-3.5 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-sm shadow-sm transition-colors"
                  >
                    {isProcessing
                      ? 'Menghapus Konten Sensitif...'
                      : `Terapkan Sensor Permanen (${redactions.length})`}
                  </button>
                </div>
              </aside>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
