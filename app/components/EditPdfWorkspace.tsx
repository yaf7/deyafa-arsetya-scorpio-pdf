'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  DrawAnnotation,
  EditToolMode,
  executeEditPdf,
  ExportEditPdfResult,
  fileToPngBytes,
  FontFamily,
  FontStyle,
  formatBytes,
  getPdfjs,
  HighlightAnnotation,
  ImageAnnotation,
  InspectEditPdfResult,
  inspectPdfForEdit,
  LineAnnotation,
  OriginalTextBlock,
  PdfAnnotation,
  sanitizePdfFilename,
  ShapeAnnotation,
  stripPdfExtension,
  TextAnnotation,
} from '@/app/lib/edit-pdf';
import { Navbar } from './Navbar';

const TEXT_COLORS = [
  { label: 'Hitam', hex: '#0F172A' },
  { label: 'Merah Crimson', hex: '#DC2626' },
  { label: 'Biru Dokumen', hex: '#1D4ED8' },
  { label: 'Plum Scorpio', hex: '#9E5499' },
  { label: 'Hijau Tegas', hex: '#15803D' },
  { label: 'Putih', hex: '#FFFFFF' },
];

const HIGHLIGHT_COLORS = [
  { label: 'Kuning Stabilo', hex: '#FACC15' },
  { label: 'Hijau Stabilo', hex: '#4ADE80' },
  { label: 'Biru Cyan', hex: '#38BDF8' },
  { label: 'Merah Muda', hex: '#F472B6' },
  { label: 'Ungu Lembut', hex: '#C084FC' },
];

const TOOL_ITEMS: Array<{
  mode: EditToolMode;
  label: string;
  hint: string;
}> = [
  { mode: 'select', label: 'Pilih', hint: 'Pilih, geser, & ubah ukuran elemen' },
  { mode: 'text', label: 'Teks', hint: 'Klik halaman untuk menambah teks' },
  { mode: 'highlight', label: 'Stabilo', hint: 'Tarik untuk menyorot teks penting' },
  { mode: 'whiteout', label: 'Tutup Teks', hint: 'Tutup teks atau bagian salah (Whiteout)' },
  { mode: 'rectangle', label: 'Kotak', hint: 'Gambar bentuk persegi atau bingkai' },
  { mode: 'ellipse', label: 'Lingkaran', hint: 'Gambar bentuk lingkaran atau elips' },
  { mode: 'arrow', label: 'Panah', hint: 'Tarik panah penunjuk arah' },
  { mode: 'line', label: 'Garis', hint: 'Tarik garis lurus pemisah' },
  { mode: 'draw', label: 'Coretan', hint: 'Gambar bebas atau tanda tangan pena' },
  { mode: 'image', label: 'Gambar', hint: 'Sisipkan logo, stempel, atau foto' },
];

function createUid(): string {
  return `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function getCssFontFamily(family: FontFamily): string {
  if (family === 'TimesRoman') return '"Times New Roman", Georgia, serif';
  if (family === 'Courier') return '"Courier New", Courier, monospace';
  return 'Helvetica, Arial, sans-serif';
}

function getAnnotationLabel(ann: PdfAnnotation): string {
  switch (ann.type) {
    case 'text':
      return ann.text.trim() ? `Teks: "${ann.text.trim().slice(0, 20)}"` : 'Kotak Teks';
    case 'highlight':
      return 'Sorotan Stabilo';
    case 'shape':
      if (ann.shapeKind === 'whiteout') return 'Tutup Teks (Whiteout)';
      return ann.shapeKind === 'ellipse' ? 'Lingkaran / Elips' : 'Kotak / Persegi';
    case 'line':
      return ann.hasArrow ? 'Panah Penunjuk' : 'Garis Lurus';
    case 'draw':
      return 'Coretan / Tanda Tangan';
    case 'image':
      return `Gambar: ${ann.fileName.slice(0, 18)}`;
  }
}

export function EditPdfWorkspace() {
  // Berkas & Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectEditPdfResult | null>(null);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Daftar Anotasi & Riwayat Undo/Redo
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([]);
  const [history, setHistory] = useState<PdfAnnotation[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  // Alat Aktif & Seleksi
  const [toolMode, setToolMode] = useState<EditToolMode>('text');
  const [selectedAnnId, setSelectedAnnId] = useState<string | null>(null);
  const [inlineEditingId, setInlineEditingId] = useState<string | null>(null);

  const editedOrigBlockIds = useMemo(
    () =>
      new Set(
        annotations
          .filter((a): a is TextAnnotation => a.type === 'text' && Boolean(a.sourceBlockId))
          .map((a) => a.sourceBlockId!)
      ),
    [annotations]
  );

  // Default Gaya Alat Baru
  const [defaultFontFamily, setDefaultFontFamily] = useState<FontFamily>('Helvetica');
  const [defaultFontStyle, setDefaultFontStyle] = useState<FontStyle>('regular');
  const [defaultFontSize, setDefaultFontSize] = useState<number>(15);
  const [defaultTextColor, setDefaultTextColor] = useState<string>('#0F172A');
  const [defaultTextBg, setDefaultTextBg] = useState<string | null>(null);
  const [defaultHighlightColor, setDefaultHighlightColor] = useState<string>('#FACC15');
  const [defaultShapeColor, setDefaultShapeColor] = useState<string>('#DC2626');
  const [defaultShapeFill, setDefaultShapeFill] = useState<string | null>(null);
  const [defaultStrokeWidth, setDefaultStrokeWidth] = useState<number>(2.5);
  const [defaultOpacity, setDefaultOpacity] = useState<number>(1);

  // Zoom Tampilan Kanvas (%)
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [stagePixelWidth, setStagePixelWidth] = useState<number>(720);

  // State Interaksi Pointer di Kanvas
  const stageRef = useRef<HTMLDivElement>(null);
  const [draftBox, setDraftBox] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [draftDrawPoints, setDraftDrawPoints] = useState<Array<{ x: number; y: number }> | null>(
    null
  );
  const dragActionRef = useRef<{
    kind: 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se' | 'line-start' | 'line-end';
    annId: string;
    startX: number;
    startY: number;
    snapshot: PdfAnnotation;
    hasMoved: boolean;
  } | null>(null);

  // Output & Eksekusi
  const [outputName, setOutputName] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processStatus, setProcessStatus] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportEditPdfResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop File PDF
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs Input
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);
  const annotationsRef = useRef<PdfAnnotation[]>(annotations);
  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  // Preload PDF.js
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup blob URL
  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  // Lacak ukuran pixel stage agar ukuran font/garis DOM proporsional dengan PDF asli
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateWidth = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) setStagePixelWidth(rect.width);
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [inspectData, activePageNum, zoomPercent, result]);

  const clearResults = useCallback(() => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
    setResult(null);
    setResultUrl(null);
  }, []);

  // Helper History Push
  const commitAnnotations = useCallback(
    (nextList: PdfAnnotation[]) => {
      annotationsRef.current = nextList;
      setAnnotations(nextList);
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        return [...sliced, nextList];
      });
      setHistoryIndex((prev) => prev + 1);
    },
    [historyIndex]
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    const nextIdx = historyIndex - 1;
    const list = history[nextIdx];
    annotationsRef.current = list;
    setHistoryIndex(nextIdx);
    setAnnotations(list);
    setSelectedAnnId(null);
    setInlineEditingId(null);
  }, [canUndo, history, historyIndex]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    const nextIdx = historyIndex + 1;
    const list = history[nextIdx];
    annotationsRef.current = list;
    setHistoryIndex(nextIdx);
    setAnnotations(list);
    setSelectedAnnId(null);
    setInlineEditingId(null);
  }, [canRedo, history, historyIndex]);

  // Update properti anotasi tertentu
  const updateAnnotationById = useCallback(
    (id: string, updater: (prev: PdfAnnotation) => PdfAnnotation, recordHistory = true) => {
      const next = annotationsRef.current.map((a) => (a.id === id ? updater(a) : a));
      annotationsRef.current = next;
      if (recordHistory) {
        commitAnnotations(next);
      } else {
        setAnnotations(next);
      }
    },
    [commitAnnotations]
  );

  const deleteAnnotationById = useCallback(
    (id: string) => {
      const next = annotations.filter((a) => a.id !== id);
      commitAnnotations(next);
      if (selectedAnnId === id) setSelectedAnnId(null);
      if (inlineEditingId === id) setInlineEditingId(null);
    },
    [annotations, commitAnnotations, selectedAnnId, inlineEditingId]
  );

  const duplicateAnnotationById = useCallback(
    (id: string) => {
      const target = annotations.find((a) => a.id === id);
      if (!target) return;
      const newId = createUid();
      const offset = 0.025;
      let cloned: PdfAnnotation;

      if (target.type === 'line') {
        cloned = {
          ...target,
          id: newId,
          x1: clamp01(target.x1 + offset),
          y1: clamp01(target.y1 + offset),
          x2: clamp01(target.x2 + offset),
          y2: clamp01(target.y2 + offset),
        };
      } else if (target.type === 'draw') {
        cloned = {
          ...target,
          id: newId,
          points: target.points.map((p) => ({
            x: clamp01(p.x + offset),
            y: clamp01(p.y + offset),
          })),
        };
      } else {
        cloned = {
          ...target,
          id: newId,
          x: clamp01(target.x + offset),
          y: clamp01(target.y + offset),
        };
      }

      commitAnnotations([...annotations, cloned]);
      setSelectedAnnId(newId);
    },
    [annotations, commitAnnotations]
  );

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
      setOutputName(`${stripPdfExtension(file.name)}-diedit`);
      annotationsRef.current = [];
      setAnnotations([]);
      setHistory([[]]);
      setHistoryIndex(0);
      setSelectedAnnId(null);
      setInlineEditingId(null);

      try {
        const inspected = await inspectPdfForEdit(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });
        setInspectData(inspected);
        setActivePageNum(1);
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
    setActivePageNum(1);
    annotationsRef.current = [];
    setAnnotations([]);
    setHistory([[]]);
    setHistoryIndex(0);
    setSelectedAnnId(null);
    setInlineEditingId(null);
    setLoadError(null);
    setProcessError(null);
    setOutputName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Sisipkan Gambar / Logo ke Halaman Aktif
  const handleInsertImageFile = useCallback(
    async (file: File) => {
      if (!inspectData) return;
      try {
        const res = await fileToPngBytes(file);
        const page = inspectData.pages[activePageNum - 1];
        const aspect = res.width / Math.max(res.height, 1);
        const normWidth = 0.28;
        const normHeight = clamp01(
          (normWidth * page.width) / (aspect * Math.max(page.height, 1))
        );

        const newImg: ImageAnnotation = {
          id: createUid(),
          type: 'image',
          pageNum: activePageNum,
          x: 0.36,
          y: clamp01(0.5 - normHeight / 2),
          width: normWidth,
          height: Math.max(0.04, normHeight),
          previewUrl: res.previewUrl,
          pngBytes: res.pngBytes,
          fileName: file.name || 'gambar.png',
          originalWidth: res.width,
          originalHeight: res.height,
          opacity: 1,
        };

        commitAnnotations([...annotations, newImg]);
        setSelectedAnnId(newImg.id);
        setToolMode('select');
      } catch (err) {
        console.error('Gagal menyisipkan gambar:', err);
        setProcessError(
          err instanceof Error ? err.message : 'Gagal memuat gambar yang dipilih.'
        );
      }
    },
    [activePageNum, annotations, commitAnnotations, inspectData]
  );

  // Keyboard Shortcuts: Ctrl+Z, Ctrl+Y, Delete, Escape, Ctrl+V Paste
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && !isTyping) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnId && !isTyping) {
        e.preventDefault();
        deleteAnnotationById(selectedAnnId);
        return;
      }

      if (e.key === 'Escape') {
        setInlineEditingId(null);
        setSelectedAnnId(null);
      }
    };

    const handlePaste = (e: ClipboardEvent) => {
      if (!e.clipboardData?.files?.length) return;
      const files = Array.from(e.clipboardData.files);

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

      if (selectedFile && inspectData) {
        const img = files.find((f) => f.type.startsWith('image/'));
        if (img) {
          e.preventDefault();
          void handleInsertImageFile(img);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    deleteAnnotationById,
    handleInsertImageFile,
    handleRedo,
    handleSelectFile,
    handleUndo,
    inspectData,
    selectedAnnId,
    selectedFile,
  ]);

  // Drag & Drop PDF Handlers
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

  // Data Halaman Aktif
  const activePage = inspectData?.pages[activePageNum - 1] || null;
  const totalDocPages = inspectData?.totalPages || 0;
  const pageScaleRatio = activePage ? stagePixelWidth / Math.max(activePage.width, 1) : 1;

  const pageAnnotations = useMemo(
    () => annotations.filter((a) => a.pageNum === activePageNum),
    [annotations, activePageNum]
  );

  const selectedAnnotation = useMemo(
    () => annotations.find((a) => a.id === selectedAnnId) || null,
    [annotations, selectedAnnId]
  );

  // Klik blok teks asli PDF untuk menyunting langsung di tempat
  const handleSelectOriginalTextBlock = useCallback(
    (block: OriginalTextBlock) => {
      const newId = createUid();
      const textAnn: TextAnnotation = {
        id: newId,
        type: 'text',
        pageNum: block.pageNum,
        x: block.x,
        y: block.y,
        width: Math.max(0.12, block.width + 0.02),
        height: Math.max(0.03, block.height),
        text: block.text,
        fontFamily: defaultFontFamily,
        fontStyle: block.isBold ? 'bold' : 'regular',
        fontSize: Math.round(block.fontSize),
        colorHex: defaultTextColor,
        bgColorHex: '#FFFFFF',
        opacity: 1,
        sourceBlockId: block.id,
      };
      commitAnnotations([...annotationsRef.current, textAnn]);
      setSelectedAnnId(newId);
      setInlineEditingId(newId);
      setToolMode('select');
    },
    [commitAnnotations, defaultFontFamily, defaultTextColor]
  );

  // Terapkan perubahan pengaturan langsung pada elemen di halaman aktif (atau buat jika belum ada)
  const applySettingOnPage = useCallback(
    (
      targetCategory: 'text' | 'highlight' | 'shape' | 'line' | 'any',
      updater: (ann: PdfAnnotation) => PdfAnnotation,
      fallbackOverrides?: {
        fontFamily?: FontFamily;
        fontStyle?: FontStyle;
        fontSize?: number;
        textColor?: string;
        textBg?: string | null;
        highlightColor?: string;
        shapeColor?: string;
        shapeFill?: string | null;
        strokeWidth?: number;
        opacity?: number;
      }
    ) => {
      if (!activePage) return;
      const currentList = annotationsRef.current;
      const onThisPage = currentList.filter((a) => a.pageNum === activePageNum);

      // Cari elemen terakhir yang sesuai kategori di halaman aktif
      let targetAnn: PdfAnnotation | undefined;
      if (targetCategory === 'any') {
        targetAnn = onThisPage[onThisPage.length - 1];
      } else {
        targetAnn = [...onThisPage].reverse().find((a) => a.type === targetCategory);
      }

      if (targetAnn) {
        const next = currentList.map((a) => (a.id === targetAnn!.id ? updater(a) : a));
        commitAnnotations(next);
        setSelectedAnnId(targetAnn.id);
        return;
      }

      // Jika belum ada elemen yang sesuai di halaman ini, langsung buat elemen nyata di atas PDF
      const newId = createUid();
      const effectiveCat =
        targetCategory === 'any'
          ? toolMode === 'highlight'
            ? 'highlight'
            : toolMode === 'rectangle' || toolMode === 'ellipse' || toolMode === 'whiteout'
            ? 'shape'
            : toolMode === 'line' || toolMode === 'arrow'
            ? 'line'
            : 'text'
          : targetCategory;

      let created: PdfAnnotation;
      const op = fallbackOverrides?.opacity ?? defaultOpacity;

      if (effectiveCat === 'highlight') {
        created = {
          id: newId,
          type: 'highlight',
          pageNum: activePageNum,
          x: 0.34,
          y: 0.45,
          width: 0.32,
          height: 0.036,
          colorHex: fallbackOverrides?.highlightColor ?? defaultHighlightColor,
          opacity: 0.38,
        };
      } else if (effectiveCat === 'shape') {
        const shapeKind = toolMode === 'ellipse' ? 'ellipse' : 'rectangle';
        created = {
          id: newId,
          type: 'shape',
          shapeKind,
          pageNum: activePageNum,
          x: 0.36,
          y: 0.38,
          width: 0.28,
          height: 0.16,
          strokeColorHex: fallbackOverrides?.shapeColor ?? defaultShapeColor,
          fillColorHex:
            fallbackOverrides && 'shapeFill' in fallbackOverrides
              ? fallbackOverrides.shapeFill ?? null
              : defaultShapeFill,
          strokeWidth: fallbackOverrides?.strokeWidth ?? defaultStrokeWidth,
          opacity: op,
        };
      } else if (effectiveCat === 'line') {
        created = {
          id: newId,
          type: 'line',
          pageNum: activePageNum,
          x1: 0.34,
          y1: 0.46,
          x2: 0.66,
          y2: 0.46,
          hasArrow: toolMode === 'arrow',
          colorHex: fallbackOverrides?.shapeColor ?? defaultShapeColor,
          strokeWidth: fallbackOverrides?.strokeWidth ?? defaultStrokeWidth,
          opacity: op,
        };
      } else {
        const fs = fallbackOverrides?.fontSize ?? defaultFontSize;
        created = {
          id: newId,
          type: 'text',
          pageNum: activePageNum,
          x: 0.32,
          y: 0.42,
          width: 0.36,
          height: Math.max(0.06, (fs * 2.2) / Math.max(activePage.height, 1)),
          text: 'Tulis teks di sini',
          fontFamily: fallbackOverrides?.fontFamily ?? defaultFontFamily,
          fontStyle: fallbackOverrides?.fontStyle ?? defaultFontStyle,
          fontSize: fs,
          colorHex: fallbackOverrides?.textColor ?? defaultTextColor,
          bgColorHex:
            fallbackOverrides && 'textBg' in fallbackOverrides
              ? fallbackOverrides.textBg ?? null
              : defaultTextBg,
          opacity: op,
        };
      }

      commitAnnotations([...currentList, created]);
      setSelectedAnnId(created.id);
    },
    [
      activePage,
      activePageNum,
      commitAnnotations,
      defaultFontFamily,
      defaultFontSize,
      defaultFontStyle,
      defaultHighlightColor,
      defaultOpacity,
      defaultShapeColor,
      defaultShapeFill,
      defaultStrokeWidth,
      defaultTextBg,
      defaultTextColor,
      toolMode,
    ]
  );

  // Konversi koordinat client ke normalized 0..1 pada stage
  const getNormalizedPoint = (clientX: number, clientY: number) => {
    if (!stageRef.current) return { x: 0, y: 0 };
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: clamp01((clientX - rect.left) / Math.max(rect.width, 1)),
      y: clamp01((clientY - rect.top) / Math.max(rect.height, 1)),
    };
  };

  // Mouse Down pada Kanvas Kosong (untuk membuat anotasi baru)
  const handleStageMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Jika klik terjadi saat sedang edit inline teks lain, keluar dari inline mode
    setInlineEditingId(null);

    if (toolMode === 'select') {
      setSelectedAnnId(null);
      return;
    }

    if (toolMode === 'image') {
      imageInputRef.current?.click();
      return;
    }

    const pt = getNormalizedPoint(e.clientX, e.clientY);

    if (toolMode === 'draw') {
      setSelectedAnnId(null);
      setDraftDrawPoints([pt]);
      return;
    }

    setSelectedAnnId(null);
    setDraftBox({
      startX: pt.x,
      startY: pt.y,
      currX: pt.x,
      currY: pt.y,
    });
  };

  // Mouse Down pada Anotasi atau Handle Resize
  const handleAnnotationMouseDown = (
    e: ReactMouseEvent,
    ann: PdfAnnotation,
    kind: 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se' | 'line-start' | 'line-end'
  ) => {
    e.stopPropagation();
    if (inlineEditingId === ann.id && kind === 'move') return;

    setSelectedAnnId(ann.id);
    if (inlineEditingId && inlineEditingId !== ann.id) {
      setInlineEditingId(null);
    }

    const pt = getNormalizedPoint(e.clientX, e.clientY);
    dragActionRef.current = {
      kind,
      annId: ann.id,
      startX: pt.x,
      startY: pt.y,
      snapshot: ann,
      hasMoved: false,
    };
  };

  // Global Mouse Move & Up untuk Canvas Drawing / Dragging / Resizing
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      // 1. Sedang menggeser/mengubah ukuran anotasi terpilih
      if (dragActionRef.current) {
        const drag = dragActionRef.current;
        const pt = getNormalizedPoint(e.clientX, e.clientY);
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
          drag.hasMoved = true;
        }

        const snap = drag.snapshot;

        setAnnotations((prev) =>
          prev.map((item) => {
            if (item.id !== drag.annId) return item;

            if (snap.type === 'line') {
              if (drag.kind === 'move') {
                return {
                  ...snap,
                  x1: clamp01(snap.x1 + dx),
                  y1: clamp01(snap.y1 + dy),
                  x2: clamp01(snap.x2 + dx),
                  y2: clamp01(snap.y2 + dy),
                };
              }
              if (drag.kind === 'line-start') {
                return {
                  ...snap,
                  x1: clamp01(snap.x1 + dx),
                  y1: clamp01(snap.y1 + dy),
                };
              }
              if (drag.kind === 'line-end') {
                return {
                  ...snap,
                  x2: clamp01(snap.x2 + dx),
                  y2: clamp01(snap.y2 + dy),
                };
              }
              return item;
            }

            if (snap.type === 'draw') {
              if (drag.kind === 'move') {
                return {
                  ...snap,
                  points: snap.points.map((p) => ({
                    x: clamp01(p.x + dx),
                    y: clamp01(p.y + dy),
                  })),
                };
              }
              return item;
            }

            // Box-based annotations: text, highlight, shape, image
            if (drag.kind === 'move') {
              return {
                ...snap,
                x: Math.max(0, Math.min(1 - snap.width, snap.x + dx)),
                y: Math.max(0, Math.min(1 - snap.height, snap.y + dy)),
              };
            }

            const minSize = 0.025;
            let newX = snap.x;
            let newY = snap.y;
            let newW = snap.width;
            let newH = snap.height;

            if (drag.kind === 'resize-se') {
              newW = Math.max(minSize, Math.min(1 - snap.x, snap.width + dx));
              newH = Math.max(minSize, Math.min(1 - snap.y, snap.height + dy));
            } else if (drag.kind === 'resize-sw') {
              const right = snap.x + snap.width;
              newX = Math.max(0, Math.min(right - minSize, snap.x + dx));
              newW = right - newX;
              newH = Math.max(minSize, Math.min(1 - snap.y, snap.height + dy));
            } else if (drag.kind === 'resize-ne') {
              const bottom = snap.y + snap.height;
              newW = Math.max(minSize, Math.min(1 - snap.x, snap.width + dx));
              newY = Math.max(0, Math.min(bottom - minSize, snap.y + dy));
              newH = bottom - newY;
            } else if (drag.kind === 'resize-nw') {
              const right = snap.x + snap.width;
              const bottom = snap.y + snap.height;
              newX = Math.max(0, Math.min(right - minSize, snap.x + dx));
              newY = Math.max(0, Math.min(bottom - minSize, snap.y + dy));
              newW = right - newX;
              newH = bottom - newY;
            }

            return {
              ...snap,
              x: newX,
              y: newY,
              width: newW,
              height: newH,
            };
          })
        );
        return;
      }

      // 2. Sedang menggambar kotak/garis baru
      if (draftBox) {
        const pt = getNormalizedPoint(e.clientX, e.clientY);
        setDraftBox((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
        return;
      }

      // 3. Sedang menggambar coretan bebas
      if (draftDrawPoints) {
        const pt = getNormalizedPoint(e.clientX, e.clientY);
        setDraftDrawPoints((prev) => {
          if (!prev || prev.length === 0) return [pt];
          const last = prev[prev.length - 1];
          if (Math.hypot(pt.x - last.x, pt.y - last.y) < 0.004) {
            return prev;
          }
          return [...prev, pt];
        });
      }
    };

    const handleMouseUp = () => {
      // Selesaikan move/resize -> catat ke history bila ada perubahan posisi
      if (dragActionRef.current) {
        const wasMoved = dragActionRef.current.hasMoved;
        dragActionRef.current = null;
        if (wasMoved) {
          setAnnotations((curr) => {
            setHistory((hPrev) => [...hPrev.slice(0, historyIndex + 1), curr]);
            setHistoryIndex((idx) => idx + 1);
            return curr;
          });
        }
        return;
      }

      // Selesaikan pembuatan anotasi berbasis drag box
      if (draftBox) {
        const minX = Math.min(draftBox.startX, draftBox.currX);
        const minY = Math.min(draftBox.startY, draftBox.currY);
        const rawW = Math.abs(draftBox.currX - draftBox.startX);
        const rawH = Math.abs(draftBox.currY - draftBox.startY);
        const isTinyClick = rawW < 0.02 && rawH < 0.02;

        let created: PdfAnnotation | null = null;
        const newId = createUid();

        if (toolMode === 'text') {
          const w = isTinyClick ? 0.32 : Math.max(0.14, rawW);
          const h = isTinyClick ? 0.07 : Math.max(0.05, rawH);
          const textAnn: TextAnnotation = {
            id: newId,
            type: 'text',
            pageNum: activePageNum,
            x: Math.min(minX, 1 - w),
            y: Math.min(minY, 1 - h),
            width: w,
            height: h,
            text: 'Tulis teks di sini',
            fontFamily: defaultFontFamily,
            fontStyle: defaultFontStyle,
            fontSize: defaultFontSize,
            colorHex: defaultTextColor,
            bgColorHex: defaultTextBg,
            opacity: defaultOpacity,
          };
          created = textAnn;
        } else if (toolMode === 'highlight') {
          const w = isTinyClick ? 0.28 : Math.max(0.03, rawW);
          const h = isTinyClick ? 0.032 : Math.max(0.018, rawH);
          const hlAnn: HighlightAnnotation = {
            id: newId,
            type: 'highlight',
            pageNum: activePageNum,
            x: Math.min(minX, 1 - w),
            y: Math.min(minY, 1 - h),
            width: w,
            height: h,
            colorHex: defaultHighlightColor,
            opacity: 0.38,
          };
          created = hlAnn;
        } else if (toolMode === 'whiteout') {
          const w = isTinyClick ? 0.22 : Math.max(0.03, rawW);
          const h = isTinyClick ? 0.045 : Math.max(0.02, rawH);
          const whiteAnn: ShapeAnnotation = {
            id: newId,
            type: 'shape',
            shapeKind: 'whiteout',
            pageNum: activePageNum,
            x: Math.min(minX, 1 - w),
            y: Math.min(minY, 1 - h),
            width: w,
            height: h,
            strokeColorHex: '#FFFFFF',
            fillColorHex: '#FFFFFF',
            strokeWidth: 0,
            opacity: 1,
          };
          created = whiteAnn;
        } else if (toolMode === 'rectangle' || toolMode === 'ellipse') {
          const w = isTinyClick ? 0.22 : Math.max(0.03, rawW);
          const h = isTinyClick ? 0.14 : Math.max(0.03, rawH);
          const shapeAnn: ShapeAnnotation = {
            id: newId,
            type: 'shape',
            shapeKind: toolMode,
            pageNum: activePageNum,
            x: Math.min(minX, 1 - w),
            y: Math.min(minY, 1 - h),
            width: w,
            height: h,
            strokeColorHex: defaultShapeColor,
            fillColorHex: defaultShapeFill,
            strokeWidth: defaultStrokeWidth,
            opacity: defaultOpacity,
          };
          created = shapeAnn;
        } else if (toolMode === 'line' || toolMode === 'arrow') {
          const x2 = isTinyClick ? clamp01(draftBox.startX + 0.22) : draftBox.currX;
          const y2 = isTinyClick ? draftBox.startY : draftBox.currY;
          const lineAnn: LineAnnotation = {
            id: newId,
            type: 'line',
            pageNum: activePageNum,
            x1: draftBox.startX,
            y1: draftBox.startY,
            x2,
            y2,
            hasArrow: toolMode === 'arrow',
            colorHex: defaultShapeColor,
            strokeWidth: defaultStrokeWidth,
            opacity: defaultOpacity,
          };
          created = lineAnn;
        }

        setDraftBox(null);

        if (created) {
          commitAnnotations([...annotations, created]);
          setSelectedAnnId(created.id);
          if (created.type === 'text') {
            setInlineEditingId(created.id);
            setToolMode('select');
          }
        }
        return;
      }

      // Selesaikan pembuatan coretan bebas (pen)
      if (draftDrawPoints) {
        if (draftDrawPoints.length >= 2) {
          const newId = createUid();
          const drawAnn: DrawAnnotation = {
            id: newId,
            type: 'draw',
            pageNum: activePageNum,
            points: draftDrawPoints,
            colorHex: defaultShapeColor,
            strokeWidth: defaultStrokeWidth,
            opacity: defaultOpacity,
          };
          commitAnnotations([...annotations, drawAnn]);
          setSelectedAnnId(newId);
        }
        setDraftDrawPoints(null);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [
    activePageNum,
    annotations,
    commitAnnotations,
    defaultFontFamily,
    defaultFontSize,
    defaultFontStyle,
    defaultHighlightColor,
    defaultOpacity,
    defaultShapeColor,
    defaultShapeFill,
    defaultStrokeWidth,
    defaultTextBg,
    defaultTextColor,
    draftBox,
    draftDrawPoints,
    historyIndex,
    toolMode,
  ]);

  // Ekspor PDF Hasil Edit
  const handleExecuteExport = async () => {
    if (!selectedFile || !inspectData) return;
    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const exported = await executeEditPdf(selectedFile, annotations, (current, total) => {
        setProcessStatus({ current, total });
      });

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-diedit`
      );
      const finalResult: ExportEditPdfResult = {
        ...exported,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat mengekspor Edit PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Terjadi kegagalan saat menyimpan suntingan PDF.'
      );
    } finally {
      setIsProcessing(false);
      setProcessStatus(null);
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

  const handleClearCurrentPage = () => {
    const next = annotations.filter((a) => a.pageNum !== activePageNum);
    commitAnnotations(next);
    setSelectedAnnId(null);
    setInlineEditingId(null);
  };

  // Hitung jumlah anotasi per halaman untuk badge thumbnail
  const annotationCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const a of annotations) {
      map.set(a.pageNum, (map.get(a.pageNum) || 0) + 1);
    }
    return map;
  }, [annotations]);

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
          <span className="font-semibold text-purple-700">Edit PDF</span>
        </nav>

        {/* Header Judul Fitur */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-purple-100 text-purple-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Edit PDF — Anotasi & Sunting Dokumen
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200/60">
                100% Lokal & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Tambahkan teks baru, sorotan stabilo, tutup teks (whiteout), bentuk geometri, panah, coretan tanda tangan, hingga gambar langsung di atas halaman PDF Anda.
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

        {/* STATE 1: BELUM ADA FILE (DROPZONE BERSIH) */}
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
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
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
                  Pemrosesan 100% lokal di browser Anda. Dokumen tidak pernah diunggah ke server.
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

            {/* 4 Kartu Keunggulan Fitur Edit PDF */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Sisipkan & Sunting Teks</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tambahkan paragraf atau catatan di mana saja dengan kontrol font, ukuran, warna, dan kotak penutup teks.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Sorotan Stabilo & Whiteout</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tandai kalimat penting dengan stabilo warna cerah atau tutupi bagian teks yang salah secara rapi.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Bentuk, Panah & Tanda Tangan</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Gambar kotak, lingkaran, garis panah penunjuk, hingga coretan pena bebas untuk tanda tangan.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Sisipkan Logo & Gambar</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tempel gambar PNG/JPG atau stempel resmi langsung dari folder maupun clipboard (<kbd className="font-mono">Ctrl+V</kbd>).
                </p>
              </div>
            </div>
          </div>
        )}

        {/* STATE 2: LOADING MEMBACA PDF */}
        {isLoadingPdf && (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200/80 shadow-sm space-y-4 max-w-lg mx-auto">
            <div className="w-12 h-12 mx-auto rounded-full border-3 border-purple-200 border-t-purple-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900">Menyiapkan Kanvas Editor PDF...</h3>
            <p className="text-sm text-slate-500">
              {loadProgress
                ? `Merender halaman resolusi tinggi ${loadProgress.loaded} dari ${loadProgress.total}...`
                : 'Memuat struktur dokumen PDF...'}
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

        {/* STATE 3: STUDIO EDITOR PDF INTERAKTIF */}
        {selectedFile && inspectData && !result && (
          <div className="space-y-6">
            {/* Hidden Image Picker */}
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleInsertImageFile(e.target.files[0]);
                  e.target.value = '';
                }
              }}
            />

            {/* TOOLBAR ALAT UTAMA (STICKY RIBBON) */}
            <div className="sticky top-3 z-20 p-3 sm:p-4 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Daftar Tombol Alat */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {TOOL_ITEMS.map((item) => {
                    const active = toolMode === item.mode;
                    return (
                      <button
                        key={item.mode}
                        type="button"
                        title={item.hint}
                        onClick={() => {
                          if (item.mode === 'image') {
                            imageInputRef.current?.click();
                          } else {
                            setToolMode(item.mode);
                          }
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 border ${
                          active
                            ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                            : 'bg-slate-50 hover:bg-purple-50 text-slate-700 border-slate-200/80 hover:border-purple-200'
                        }`}
                      >
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Aksi Cepat: Undo, Redo, Hapus Terpilih, Bersihkan Halaman */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    title="Urungkan (Ctrl+Z)"
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    ↶ Undo
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={!canRedo}
                    title="Ulangi (Ctrl+Y)"
                    className="px-2.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    ↷ Redo
                  </button>

                  {selectedAnnId && (
                    <button
                      type="button"
                      onClick={() => deleteAnnotationById(selectedAnnId)}
                      title="Hapus Elemen Terpilih (Delete)"
                      className="px-2.5 py-2 rounded-xl text-xs font-bold border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700"
                    >
                      Hapus Elemen
                    </button>
                  )}

                  {pageAnnotations.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearCurrentPage}
                      title="Bersihkan semua edit di halaman ini"
                      className="px-2.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-700 text-slate-600"
                    >
                      Bersihkan Hal. Ini
                    </button>
                  )}
                </div>
              </div>

              {/* Petunjuk Singkat Alat Aktif */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                <span>
                  Mode Aktif:{' '}
                  <strong className="text-purple-700">
                    {TOOL_ITEMS.find((t) => t.mode === toolMode)?.label}
                  </strong>{' '}
                  — {TOOL_ITEMS.find((t) => t.mode === toolMode)?.hint}
                </span>
                <span className="font-medium text-slate-600">
                  Total Edit: <strong className="text-purple-700">{annotations.length}</strong> elemen di{' '}
                  {totalDocPages} halaman
                </span>
              </div>
            </div>

            {/* GRID UTAMA: KANVAS (KIRI) & PANEL PROPERTI (KANAN) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* KOLOM KIRI: AREA KANVAS EDITOR */}
              <div className="lg:col-span-8 space-y-5">
                {/* Bar Navigasi Halaman & Zoom */}
                <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-800 text-xs sm:text-sm truncate max-w-[200px]">
                      {selectedFile.name}
                    </span>
                    <span className="text-xs text-slate-400">({formatBytes(selectedFile.size)})</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {/* Zoom */}
                    <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1 text-xs">
                      {[75, 100, 125].map((z) => (
                        <button
                          key={z}
                          type="button"
                          onClick={() => setZoomPercent(z)}
                          className={`px-2 py-1 rounded-lg font-bold transition-colors ${
                            zoomPercent === z
                              ? 'bg-white text-purple-700 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {z}%
                        </button>
                      ))}
                    </div>

                    {/* Halaman Prev / Next */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePageNum((p) => Math.max(1, p - 1));
                          setSelectedAnnId(null);
                          setInlineEditingId(null);
                        }}
                        disabled={activePageNum <= 1}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                        title="Halaman Sebelumnya"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                        </svg>
                      </button>
                      <span className="text-xs font-bold text-slate-700 px-1.5">
                        Hal. {activePageNum} / {totalDocPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActivePageNum((p) => Math.min(totalDocPages, p + 1));
                          setSelectedAnnId(null);
                          setInlineEditingId(null);
                        }}
                        disabled={activePageNum >= totalDocPages}
                        className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-40"
                        title="Halaman Berikutnya"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                      </button>
                    </div>
                  </div>
                </div>

                {/* STAGE KANVAS INTERAKTIF */}
                <div className="p-4 sm:p-6 rounded-3xl bg-slate-100/80 border border-slate-200/80 shadow-inner overflow-auto flex justify-center min-h-[540px]">
                  {activePage && (
                    <div
                      ref={stageRef}
                      onMouseDown={handleStageMouseDown}
                      style={{
                        width: `${zoomPercent}%`,
                        maxWidth: zoomPercent === 100 ? '760px' : 'none',
                        aspectRatio: `${activePage.width} / ${activePage.height}`,
                      }}
                      className={`relative bg-white shadow-lg border border-slate-300/80 rounded-lg overflow-hidden select-none shrink-0 ${
                        toolMode === 'select'
                          ? 'cursor-default'
                          : toolMode === 'text'
                          ? 'cursor-text'
                          : 'cursor-crosshair'
                      }`}
                    >
                      {/* Gambar Halaman PDF Resolusi Tinggi */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activePage.previewUrl}
                        alt={`Halaman ${activePageNum}`}
                        className="w-full h-full block select-none pointer-events-none"
                      />

                      {/* LAYER SVG UNTUK GARIS, PANAH, DAN CORETAN BEBAS */}
                      <svg
                        viewBox={`0 0 ${activePage.width} ${activePage.height}`}
                        className="absolute inset-0 w-full h-full pointer-events-none"
                      >
                        {pageAnnotations.map((ann) => {
                          if (ann.type === 'line') {
                            const x1 = ann.x1 * activePage.width;
                            const y1 = ann.y1 * activePage.height;
                            const x2 = ann.x2 * activePage.width;
                            const y2 = ann.y2 * activePage.height;
                            const sw = Math.max(0.8, ann.strokeWidth);

                            const dx = x2 - x1;
                            const dy = y2 - y1;
                            const angle = Math.atan2(dy, dx);
                            const headLen = Math.max(8, sw * 3.8);
                            const wing = Math.PI / 6;
                            const lx = x2 - headLen * Math.cos(angle - wing);
                            const ly = y2 - headLen * Math.sin(angle - wing);
                            const rx = x2 - headLen * Math.cos(angle + wing);
                            const ry = y2 - headLen * Math.sin(angle + wing);

                            return (
                              <g key={ann.id} opacity={ann.opacity}>
                                <line
                                  x1={x1}
                                  y1={y1}
                                  x2={x2}
                                  y2={y2}
                                  stroke={ann.colorHex}
                                  strokeWidth={sw}
                                  strokeLinecap="round"
                                />
                                {ann.hasArrow && Math.hypot(dx, dy) > 2 && (
                                  <>
                                    <line
                                      x1={x2}
                                      y1={y2}
                                      x2={lx}
                                      y2={ly}
                                      stroke={ann.colorHex}
                                      strokeWidth={sw}
                                      strokeLinecap="round"
                                    />
                                    <line
                                      x1={x2}
                                      y1={y2}
                                      x2={rx}
                                      y2={ry}
                                      stroke={ann.colorHex}
                                      strokeWidth={sw}
                                      strokeLinecap="round"
                                    />
                                  </>
                                )}
                              </g>
                            );
                          }

                          if (ann.type === 'draw' && ann.points.length >= 2) {
                            const d = ann.points
                              .map(
                                (p, i) =>
                                  `${i === 0 ? 'M' : 'L'} ${(p.x * activePage.width).toFixed(2)} ${(p.y * activePage.height).toFixed(2)}`
                              )
                              .join(' ');
                            const sw = Math.max(0.8, ann.strokeWidth);
                            return (
                              <path
                                key={ann.id}
                                d={d}
                                fill="none"
                                stroke={ann.colorHex}
                                strokeWidth={sw}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                opacity={ann.opacity}
                              />
                            );
                          }

                          return null;
                        })}

                        {/* Draft Coretan Aktif */}
                        {draftDrawPoints && draftDrawPoints.length >= 2 && (
                          <path
                            d={draftDrawPoints
                              .map(
                                (p, i) =>
                                  `${i === 0 ? 'M' : 'L'} ${(p.x * activePage.width).toFixed(2)} ${(p.y * activePage.height).toFixed(2)}`
                              )
                              .join(' ')}
                            fill="none"
                            stroke={defaultShapeColor}
                            strokeWidth={Math.max(0.8, defaultStrokeWidth)}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            opacity={defaultOpacity}
                          />
                        )}

                        {/* Draft Garis / Panah Aktif */}
                        {draftBox && (toolMode === 'line' || toolMode === 'arrow') && (
                          <line
                            x1={draftBox.startX * activePage.width}
                            y1={draftBox.startY * activePage.height}
                            x2={draftBox.currX * activePage.width}
                            y2={draftBox.currY * activePage.height}
                            stroke={defaultShapeColor}
                            strokeWidth={Math.max(0.8, defaultStrokeWidth)}
                            strokeLinecap="round"
                            strokeDasharray="6 4"
                          />
                        )}
                      </svg>

                      {/* LAYER TEKS ASLI PDF YANG DAPAT DIKLIK UNTUK DISUNTING LANGSUNG */}
                      {(toolMode === 'select' || toolMode === 'text') &&
                        activePage.textBlocks.map((block) => {
                          if (editedOrigBlockIds.has(block.id)) return null;
                          return (
                            <div
                              key={block.id}
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                handleSelectOriginalTextBlock(block);
                              }}
                              style={{
                                left: `${block.x * 100}%`,
                                top: `${block.y * 100}%`,
                                width: `${block.width * 100}%`,
                                height: `${block.height * 100}%`,
                              }}
                              title={`Klik untuk menyunting teks: "${block.text}"`}
                              className="absolute cursor-text hover:bg-purple-500/10 hover:ring-1 hover:ring-purple-400/70 rounded-[2px] transition-colors"
                            />
                          );
                        })}

                      {/* LAYER HTML OVERLAY UNTUK TEKS, STABILO, BENTUK, GAMBAR, DAN HANDLE SELEKSI */}
                      {pageAnnotations.map((ann) => {
                        const isSelected = ann.id === selectedAnnId;

                        // 1. Line Selection Overlay
                        if (ann.type === 'line') {
                          const minX = Math.min(ann.x1, ann.x2);
                          const minY = Math.min(ann.y1, ann.y2);
                          const maxX = Math.max(ann.x1, ann.x2);
                          const maxY = Math.max(ann.y1, ann.y2);

                          return (
                            <div key={ann.id}>
                              {/* Hitbox area untuk klik & geser garis */}
                              <div
                                onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'move')}
                                style={{
                                  left: `${Math.max(0, minX - 0.015) * 100}%`,
                                  top: `${Math.max(0, minY - 0.015) * 100}%`,
                                  width: `${Math.max(0.04, maxX - minX + 0.03) * 100}%`,
                                  height: `${Math.max(0.04, maxY - minY + 0.03) * 100}%`,
                                }}
                                className={`absolute cursor-move ${
                                  isSelected ? 'ring-1 ring-dashed ring-purple-500 bg-purple-500/5' : ''
                                }`}
                              />

                              {isSelected && (
                                <>
                                  <div
                                    onMouseDown={(e) =>
                                      handleAnnotationMouseDown(e, ann, 'line-start')
                                    }
                                    style={{
                                      left: `${ann.x1 * 100}%`,
                                      top: `${ann.y1 * 100}%`,
                                    }}
                                    className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-purple-600 shadow cursor-grab"
                                    title="Geser titik awal"
                                  />
                                  <div
                                    onMouseDown={(e) =>
                                      handleAnnotationMouseDown(e, ann, 'line-end')
                                    }
                                    style={{
                                      left: `${ann.x2 * 100}%`,
                                      top: `${ann.y2 * 100}%`,
                                    }}
                                    className="absolute -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-purple-600 border-2 border-white shadow cursor-grab"
                                    title="Geser titik ujung"
                                  />
                                </>
                              )}
                            </div>
                          );
                        }

                        // 2. Freehand Draw Selection Hitbox
                        if (ann.type === 'draw') {
                          if (ann.points.length === 0) return null;
                          const xs = ann.points.map((p) => p.x);
                          const ys = ann.points.map((p) => p.y);
                          const minX = Math.max(0, Math.min(...xs) - 0.01);
                          const minY = Math.max(0, Math.min(...ys) - 0.01);
                          const maxX = Math.min(1, Math.max(...xs) + 0.01);
                          const maxY = Math.min(1, Math.max(...ys) + 0.01);

                          return (
                            <div
                              key={ann.id}
                              onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'move')}
                              style={{
                                left: `${minX * 100}%`,
                                top: `${minY * 100}%`,
                                width: `${Math.max(0.03, maxX - minX) * 100}%`,
                                height: `${Math.max(0.03, maxY - minY) * 100}%`,
                              }}
                              className={`absolute cursor-move ${
                                isSelected
                                  ? 'border-2 border-dashed border-purple-500 bg-purple-500/5 rounded-md'
                                  : 'hover:bg-purple-500/5'
                              }`}
                            />
                          );
                        }

                        // 3. Box-based annotations (text, highlight, shape, image)
                        return (
                          <div
                            key={ann.id}
                            onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'move')}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              if (ann.type === 'text') {
                                setSelectedAnnId(ann.id);
                                setInlineEditingId(ann.id);
                              }
                            }}
                            style={{
                              left: `${ann.x * 100}%`,
                              top: `${ann.y * 100}%`,
                              width: `${ann.width * 100}%`,
                              height: `${ann.height * 100}%`,
                            }}
                            className={`absolute group ${
                              inlineEditingId === ann.id ? 'cursor-text' : 'cursor-move'
                            } ${
                              isSelected
                                ? 'ring-2 ring-purple-600 ring-offset-1 shadow-xs'
                                : 'hover:ring-1 hover:ring-purple-400/70'
                            }`}
                          >
                            {/* Visual Highlight */}
                            {ann.type === 'highlight' && (
                              <div
                                className="w-full h-full rounded-[2px]"
                                style={{
                                  backgroundColor: ann.colorHex,
                                  opacity: ann.opacity,
                                }}
                              />
                            )}

                            {/* Visual Shape (Rectangle / Ellipse / Whiteout) */}
                            {ann.type === 'shape' && (
                              <div
                                className={`w-full h-full ${
                                  ann.shapeKind === 'ellipse' ? 'rounded-full' : 'rounded-[2px]'
                                }`}
                                style={{
                                  backgroundColor: ann.fillColorHex || 'transparent',
                                  borderColor:
                                    ann.strokeWidth > 0 && ann.shapeKind !== 'whiteout'
                                      ? ann.strokeColorHex
                                      : 'transparent',
                                  borderWidth:
                                    ann.strokeWidth > 0 && ann.shapeKind !== 'whiteout'
                                      ? `${Math.max(1, ann.strokeWidth * pageScaleRatio)}px`
                                      : '0px',
                                  borderStyle: 'solid',
                                  opacity: ann.opacity,
                                }}
                              />
                            )}

                            {/* Visual Image */}
                            {ann.type === 'image' && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={ann.previewUrl}
                                alt={ann.fileName}
                                style={{ opacity: ann.opacity }}
                                className="w-full h-full object-fill block pointer-events-none"
                              />
                            )}

                            {/* Visual Text Box */}
                            {ann.type === 'text' && (
                              <div
                                style={{
                                  backgroundColor: ann.bgColorHex || 'transparent',
                                  opacity: ann.opacity,
                                  padding: `${Math.max(2, (ann.bgColorHex ? 4 : 2) * pageScaleRatio)}px`,
                                }}
                                className="w-full h-full overflow-visible"
                              >
                                {inlineEditingId === ann.id ? (
                                  <textarea
                                    autoFocus
                                    value={ann.text}
                                    onChange={(e) =>
                                      updateAnnotationById(
                                        ann.id,
                                        (prev) =>
                                          prev.type === 'text'
                                            ? { ...prev, text: e.target.value }
                                            : prev,
                                        false
                                      )
                                    }
                                    onBlur={() => {
                                      setInlineEditingId(null);
                                      const currList = annotationsRef.current;
                                      const prevSnap = history[historyIndex];
                                      if (currList !== prevSnap) {
                                        commitAnnotations(currList);
                                      }
                                    }}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    style={{
                                      fontFamily: getCssFontFamily(ann.fontFamily),
                                      fontSize: `${Math.max(8, ann.fontSize * pageScaleRatio)}px`,
                                      lineHeight: 1.25,
                                      color: ann.colorHex,
                                    }}
                                    className={`w-full h-full bg-transparent resize-none outline-none ${
                                      ann.fontStyle === 'bold' ? 'font-bold' : 'font-normal'
                                    } ${ann.fontStyle === 'italic' ? 'italic' : 'not-italic'}`}
                                  />
                                ) : (
                                  <div
                                    style={{
                                      fontFamily: getCssFontFamily(ann.fontFamily),
                                      fontSize: `${Math.max(8, ann.fontSize * pageScaleRatio)}px`,
                                      lineHeight: 1.25,
                                      color: ann.colorHex,
                                    }}
                                    className={`w-full h-full whitespace-pre-wrap break-words ${
                                      ann.fontStyle === 'bold' ? 'font-bold' : 'font-normal'
                                    } ${ann.fontStyle === 'italic' ? 'italic' : 'not-italic'}`}
                                  >
                                    {ann.text || ' '}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* 4 Corner Resize Handles jika terpilih */}
                            {isSelected && inlineEditingId !== ann.id && (
                              <>
                                <div
                                  onMouseDown={(e) =>
                                    handleAnnotationMouseDown(e, ann, 'resize-nw')
                                  }
                                  className="absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nwse-resize"
                                />
                                <div
                                  onMouseDown={(e) =>
                                    handleAnnotationMouseDown(e, ann, 'resize-ne')
                                  }
                                  className="absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nesw-resize"
                                />
                                <div
                                  onMouseDown={(e) =>
                                    handleAnnotationMouseDown(e, ann, 'resize-sw')
                                  }
                                  className="absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nesw-resize"
                                />
                                <div
                                  onMouseDown={(e) =>
                                    handleAnnotationMouseDown(e, ann, 'resize-se')
                                  }
                                  className="absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-purple-600 border-2 border-white rounded-xs cursor-nwse-resize"
                                />
                              </>
                            )}
                          </div>
                        );
                      })}

                      {/* Draft Box Visual saat menarik area baru */}
                      {draftBox &&
                        toolMode !== 'line' &&
                        toolMode !== 'arrow' && (
                          <div
                            style={{
                              left: `${Math.min(draftBox.startX, draftBox.currX) * 100}%`,
                              top: `${Math.min(draftBox.startY, draftBox.currY) * 100}%`,
                              width: `${Math.abs(draftBox.currX - draftBox.startX) * 100}%`,
                              height: `${Math.abs(draftBox.currY - draftBox.startY) * 100}%`,
                            }}
                            className={`absolute pointer-events-none border-2 border-dashed border-purple-600 bg-purple-500/15 ${
                              toolMode === 'ellipse' ? 'rounded-full' : 'rounded-xs'
                            }`}
                          />
                        )}
                    </div>
                  )}
                </div>

                {/* STRIP CAROUSEL THUMBNAIL HALAMAN */}
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
                  <div className="flex items-center justify-between mb-3 text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">Pilih Halaman Dokumen:</span>
                    <span>Klik halaman untuk menyunting isinya</span>
                  </div>

                  <div className="flex gap-3 overflow-x-auto pb-2 pt-1 scrollbar-thin">
                    {inspectData.pages.map((p) => {
                      const count = annotationCountByPage.get(p.pageNum) || 0;
                      const isActive = activePageNum === p.pageNum;

                      return (
                        <button
                          key={p.pageNum}
                          type="button"
                          onClick={() => {
                            setActivePageNum(p.pageNum);
                            setSelectedAnnId(null);
                            setInlineEditingId(null);
                          }}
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
                            {count > 0 && (
                              <span className="px-1.5 py-0.2 rounded-full bg-purple-600 text-white text-[10px]">
                                {count}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* KOLOM KANAN: SIDEBAR PROPERTI & EKSPOR PDF */}
              <div className="lg:col-span-4 space-y-6">
                <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-5">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 className="text-base font-extrabold text-slate-900">
                      {selectedAnnotation ? 'Properti Elemen Terpilih' : 'Pengaturan Alat & Dokumen'}
                    </h3>
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                  </div>

                  {/* A. KONTROL KHUSUS ELEMEN TERPILIH */}
                  {selectedAnnotation ? (
                    <div className="space-y-4">
                      {/* Badge Tipe & Aksi Cepat */}
                      <div className="flex items-center justify-between gap-2 bg-purple-50/70 px-3 py-2 rounded-xl border border-purple-100">
                        <span className="text-xs font-bold text-purple-800 truncate">
                          {getAnnotationLabel(selectedAnnotation)}
                        </span>
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => duplicateAnnotationById(selectedAnnotation.id)}
                            className="px-2 py-1 text-[11px] font-semibold bg-white border border-purple-200 rounded-lg text-purple-700 hover:bg-purple-100"
                          >
                            Duplikat
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteAnnotationById(selectedAnnotation.id)}
                            className="px-2 py-1 text-[11px] font-semibold bg-rose-50 border border-rose-200 rounded-lg text-rose-700 hover:bg-rose-100"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>

                      {/* PROPERTI TEKS */}
                      {selectedAnnotation.type === 'text' && (
                        <div className="space-y-3.5">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 mb-1">
                              Isi Teks (atau klik 2× di kanvas):
                            </label>
                            <textarea
                              rows={3}
                              value={selectedAnnotation.text}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateAnnotationById(
                                  selectedAnnotation.id,
                                  (p) => {
                                    if (p.type !== 'text') return p;
                                    const linesCount = Math.max(1, val.split('\n').length);
                                    const minH = activePage
                                      ? Math.min(0.6, (p.fontSize * 1.35 * linesCount + 8) / Math.max(activePage.height, 1))
                                      : p.height;
                                    return {
                                      ...p,
                                      text: val,
                                      height: Math.max(p.height, minH),
                                    };
                                  }
                                );
                              }}
                              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                            />
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <select
                              value={selectedAnnotation.fontFamily}
                              onChange={(e) => {
                                const fam = e.target.value as FontFamily;
                                setDefaultFontFamily(fam);
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'text' ? { ...p, fontFamily: fam } : p
                                );
                              }}
                              className="px-2 py-1.5 rounded-xl border border-slate-300 bg-white"
                            >
                              <option value="Helvetica">Helvetica (Sans)</option>
                              <option value="TimesRoman">Times Roman (Serif)</option>
                              <option value="Courier">Courier (Mono)</option>
                            </select>
                            <select
                              value={selectedAnnotation.fontStyle}
                              onChange={(e) => {
                                const st = e.target.value as FontStyle;
                                setDefaultFontStyle(st);
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'text' ? { ...p, fontStyle: st } : p
                                );
                              }}
                              className="px-2 py-1.5 rounded-xl border border-slate-300 bg-white"
                            >
                              <option value="regular">Normal</option>
                              <option value="bold">Tebal (Bold)</option>
                              <option value="italic">Miring (Italic)</option>
                            </select>
                          </div>

                          <div>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="text-slate-600 font-medium">Ukuran Font:</span>
                              <span className="font-bold text-purple-700">
                                {selectedAnnotation.fontSize} pt
                              </span>
                            </div>
                            <input
                              type="range"
                              min={8}
                              max={64}
                              step={1}
                              value={selectedAnnotation.fontSize}
                              onChange={(e) => {
                                const sz = parseInt(e.target.value, 10);
                                setDefaultFontSize(sz);
                                updateAnnotationById(selectedAnnotation.id, (p) => {
                                  if (p.type !== 'text') return p;
                                  const linesCount = Math.max(1, (p.text || ' ').split('\n').length);
                                  const minH = activePage
                                    ? Math.min(0.6, (sz * 1.45 * linesCount + 8) / Math.max(activePage.height, 1))
                                    : p.height;
                                  return {
                                    ...p,
                                    fontSize: sz,
                                    height: Math.max(p.height, minH),
                                  };
                                });
                              }}
                              className="w-full accent-purple-600 cursor-pointer"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-semibold text-slate-600">
                              Warna Teks:
                            </span>
                            <div className="flex items-center gap-2">
                              {TEXT_COLORS.map((c) => (
                                <button
                                  key={c.hex}
                                  type="button"
                                  onClick={() => {
                                    setDefaultTextColor(c.hex);
                                    updateAnnotationById(selectedAnnotation.id, (p) =>
                                      p.type === 'text' ? { ...p, colorHex: c.hex } : p
                                    );
                                  }}
                                  className={`w-6 h-6 rounded-full border ${
                                    selectedAnnotation.colorHex === c.hex
                                      ? 'ring-2 ring-purple-600 ring-offset-1'
                                      : 'border-slate-300'
                                  }`}
                                  style={{ backgroundColor: c.hex }}
                                  title={c.label}
                                />
                              ))}
                              <input
                                type="color"
                                value={selectedAnnotation.colorHex}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDefaultTextColor(val);
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'text' ? { ...p, colorHex: val } : p
                                  );
                                }}
                                className="w-7 h-7 rounded border border-slate-300 cursor-pointer p-0"
                              />
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <span className="block text-[11px] font-semibold text-slate-600">
                              Latar Belakang Kotak Teks:
                            </span>
                            <div className="flex flex-wrap gap-1.5 text-[11px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setDefaultTextBg(null);
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'text' ? { ...p, bgColorHex: null } : p
                                  );
                                }}
                                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                  selectedAnnotation.bgColorHex === null
                                    ? 'border-purple-600 bg-purple-50 text-purple-800'
                                    : 'border-slate-200 text-slate-600'
                                }`}
                              >
                                Transparan
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDefaultTextBg('#FFFFFF');
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'text' ? { ...p, bgColorHex: '#FFFFFF' } : p
                                  );
                                }}
                                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                  selectedAnnotation.bgColorHex === '#FFFFFF'
                                    ? 'border-purple-600 bg-purple-50 text-purple-800'
                                    : 'border-slate-200 text-slate-600'
                                }`}
                              >
                                Putih (Tutup)
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDefaultTextBg('#FEF08A');
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'text' ? { ...p, bgColorHex: '#FEF08A' } : p
                                  );
                                }}
                                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                  selectedAnnotation.bgColorHex === '#FEF08A'
                                    ? 'border-purple-600 bg-purple-50 text-purple-800'
                                    : 'border-slate-200 text-slate-600'
                                }`}
                              >
                                Catatan Kuning
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* PROPERTI STABILO */}
                      {selectedAnnotation.type === 'highlight' && (
                        <div className="space-y-3">
                          <span className="block text-xs font-semibold text-slate-600">
                            Warna Sorotan Stabilo:
                          </span>
                          <div className="flex items-center gap-2">
                            {HIGHLIGHT_COLORS.map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                onClick={() => {
                                  setDefaultHighlightColor(c.hex);
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'highlight' ? { ...p, colorHex: c.hex } : p
                                  );
                                }}
                                className={`w-7 h-7 rounded-full border ${
                                  selectedAnnotation.colorHex === c.hex
                                    ? 'ring-2 ring-purple-600 ring-offset-1'
                                    : 'border-slate-300'
                                }`}
                                style={{ backgroundColor: c.hex }}
                                title={c.label}
                              />
                            ))}
                            <input
                              type="color"
                              value={selectedAnnotation.colorHex}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDefaultHighlightColor(val);
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'highlight' ? { ...p, colorHex: val } : p
                                );
                              }}
                              className="w-7 h-7 rounded border border-slate-300 cursor-pointer p-0"
                            />
                          </div>
                        </div>
                      )}

                      {/* PROPERTI SHAPE (KOTAK / LINGKARAN / WHITEOUT) */}
                      {selectedAnnotation.type === 'shape' && (
                        <div className="space-y-3">
                          {selectedAnnotation.shapeKind !== 'whiteout' && (
                            <>
                              <div>
                                <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Warna Garis Tepi:
                                </span>
                                <div className="flex items-center gap-2">
                                  {TEXT_COLORS.slice(0, 5).map((c) => (
                                    <button
                                      key={c.hex}
                                      type="button"
                                      onClick={() => {
                                        setDefaultShapeColor(c.hex);
                                        updateAnnotationById(selectedAnnotation.id, (p) =>
                                          p.type === 'shape'
                                            ? {
                                                ...p,
                                                strokeColorHex: c.hex,
                                                fillColorHex:
                                                  p.fillColorHex === p.strokeColorHex
                                                    ? c.hex
                                                    : p.fillColorHex,
                                              }
                                            : p
                                        );
                                      }}
                                      className={`w-6 h-6 rounded-full border ${
                                        selectedAnnotation.strokeColorHex === c.hex
                                          ? 'ring-2 ring-purple-600 ring-offset-1'
                                          : 'border-slate-300'
                                      }`}
                                      style={{ backgroundColor: c.hex }}
                                    />
                                  ))}
                                  <input
                                    type="color"
                                    value={selectedAnnotation.strokeColorHex}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDefaultShapeColor(val);
                                      updateAnnotationById(selectedAnnotation.id, (p) =>
                                        p.type === 'shape'
                                          ? {
                                              ...p,
                                              strokeColorHex: val,
                                              fillColorHex:
                                                p.fillColorHex === p.strokeColorHex
                                                  ? val
                                                  : p.fillColorHex,
                                            }
                                          : p
                                      );
                                    }}
                                    className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                                  />
                                </div>
                              </div>

                              <div>
                                <div className="flex justify-between text-xs mb-1">
                                  <span className="text-slate-600 font-medium">Ketebalan Garis:</span>
                                  <span className="font-bold text-purple-700">
                                    {selectedAnnotation.strokeWidth} pt
                                  </span>
                                </div>
                                <input
                                  type="range"
                                  min={0}
                                  max={10}
                                  step={0.5}
                                  value={selectedAnnotation.strokeWidth}
                                  onChange={(e) => {
                                    const sw = parseFloat(e.target.value);
                                    setDefaultStrokeWidth(sw);
                                    updateAnnotationById(selectedAnnotation.id, (p) =>
                                      p.type === 'shape' ? { ...p, strokeWidth: sw } : p
                                    );
                                  }}
                                  className="w-full accent-purple-600 cursor-pointer"
                                />
                              </div>

                              <div className="space-y-1.5">
                                <span className="block text-[11px] font-semibold text-slate-600">
                                  Warna Isi (Fill):
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setDefaultShapeFill(null);
                                      updateAnnotationById(selectedAnnotation.id, (p) =>
                                        p.type === 'shape' ? { ...p, fillColorHex: null } : p
                                      );
                                    }}
                                    className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                      selectedAnnotation.fillColorHex === null
                                        ? 'border-purple-600 bg-purple-50 text-purple-800'
                                        : 'border-slate-200 text-slate-600'
                                    }`}
                                  >
                                    Transparan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const fill = selectedAnnotation.strokeColorHex;
                                      setDefaultShapeFill(fill);
                                      updateAnnotationById(selectedAnnotation.id, (p) =>
                                        p.type === 'shape' ? { ...p, fillColorHex: fill } : p
                                      );
                                    }}
                                    className={`px-2.5 py-1 rounded-lg border font-semibold ${
                                      selectedAnnotation.fillColorHex !== null
                                        ? 'border-purple-600 bg-purple-50 text-purple-800'
                                        : 'border-slate-200 text-slate-600'
                                    }`}
                                  >
                                    Isi Berwarna
                                  </button>
                                  {selectedAnnotation.fillColorHex !== null && (
                                    <input
                                      type="color"
                                      value={selectedAnnotation.fillColorHex}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDefaultShapeFill(val);
                                        updateAnnotationById(selectedAnnotation.id, (p) =>
                                          p.type === 'shape' ? { ...p, fillColorHex: val } : p
                                        );
                                      }}
                                      className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                                      title="Pilih warna isi kustom"
                                    />
                                  )}
                                </div>
                              </div>
                            </>
                          )}
                        </div>
                      )}

                      {/* PROPERTI GARIS / PANAH */}
                      {selectedAnnotation.type === 'line' && (
                        <div className="space-y-3">
                          <div className="flex gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() =>
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'line' ? { ...p, hasArrow: false } : p
                                )
                              }
                              className={`flex-1 py-1.5 rounded-xl border font-semibold ${
                                !selectedAnnotation.hasArrow
                                  ? 'border-purple-600 bg-purple-50 text-purple-800'
                                  : 'border-slate-200 text-slate-600'
                              }`}
                            >
                              Garis Biasa
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'line' ? { ...p, hasArrow: true } : p
                                )
                              }
                              className={`flex-1 py-1.5 rounded-xl border font-semibold ${
                                selectedAnnotation.hasArrow
                                  ? 'border-purple-600 bg-purple-50 text-purple-800'
                                  : 'border-slate-200 text-slate-600'
                              }`}
                            >
                              Ujung Panah ➔
                            </button>
                          </div>

                          <div>
                            <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Warna Garis:
                            </span>
                            <div className="flex items-center gap-2">
                              {TEXT_COLORS.slice(0, 5).map((c) => (
                                <button
                                  key={c.hex}
                                  type="button"
                                  onClick={() => {
                                    setDefaultShapeColor(c.hex);
                                    updateAnnotationById(selectedAnnotation.id, (p) =>
                                      p.type === 'line' ? { ...p, colorHex: c.hex } : p
                                    );
                                  }}
                                  className={`w-6 h-6 rounded-full border ${
                                    selectedAnnotation.colorHex === c.hex
                                      ? 'ring-2 ring-purple-600 ring-offset-1'
                                      : 'border-slate-300'
                                  }`}
                                  style={{ backgroundColor: c.hex }}
                                />
                              ))}
                              <input
                                type="color"
                                value={selectedAnnotation.colorHex}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDefaultShapeColor(val);
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'line' ? { ...p, colorHex: val } : p
                                  );
                                }}
                                className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                              />
                            </div>
                          </div>

                          <div>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="text-slate-600 font-medium">Ketebalan:</span>
                              <span className="font-bold text-purple-700">
                                {selectedAnnotation.strokeWidth} pt
                              </span>
                            </div>
                            <input
                              type="range"
                              min={1}
                              max={10}
                              step={0.5}
                              value={selectedAnnotation.strokeWidth}
                              onChange={(e) => {
                                const sw = parseFloat(e.target.value);
                                setDefaultStrokeWidth(sw);
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'line' ? { ...p, strokeWidth: sw } : p
                                );
                              }}
                              className="w-full accent-purple-600 cursor-pointer"
                            />
                          </div>
                        </div>
                      )}

                      {/* PROPERTI CORETAN BEBAS */}
                      {selectedAnnotation.type === 'draw' && (
                        <div className="space-y-3">
                          <div>
                            <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Warna Tinta:
                            </span>
                            <div className="flex items-center gap-2">
                              {TEXT_COLORS.slice(0, 5).map((c) => (
                                <button
                                  key={c.hex}
                                  type="button"
                                  onClick={() => {
                                    setDefaultShapeColor(c.hex);
                                    updateAnnotationById(selectedAnnotation.id, (p) =>
                                      p.type === 'draw' ? { ...p, colorHex: c.hex } : p
                                    );
                                  }}
                                  className={`w-6 h-6 rounded-full border ${
                                    selectedAnnotation.colorHex === c.hex
                                      ? 'ring-2 ring-purple-600 ring-offset-1'
                                      : 'border-slate-300'
                                  }`}
                                  style={{ backgroundColor: c.hex }}
                                />
                              ))}
                              <input
                                type="color"
                                value={selectedAnnotation.colorHex}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setDefaultShapeColor(val);
                                  updateAnnotationById(selectedAnnotation.id, (p) =>
                                    p.type === 'draw' ? { ...p, colorHex: val } : p
                                  );
                                }}
                                className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                              />
                            </div>
                          </div>

                          <div>
                            <div className="flex justify-between text-xs mb-1">
                              <span className="text-slate-600 font-medium">Ketebalan Tinta:</span>
                              <span className="font-bold text-purple-700">
                                {selectedAnnotation.strokeWidth} pt
                              </span>
                            </div>
                            <input
                              type="range"
                              min={1}
                              max={12}
                              step={0.5}
                              value={selectedAnnotation.strokeWidth}
                              onChange={(e) => {
                                const sw = parseFloat(e.target.value);
                                setDefaultStrokeWidth(sw);
                                updateAnnotationById(selectedAnnotation.id, (p) =>
                                  p.type === 'draw' ? { ...p, strokeWidth: sw } : p
                                );
                              }}
                              className="w-full accent-purple-600 cursor-pointer"
                            />
                          </div>
                        </div>
                      )}

                      {/* PROPERTI GAMBAR */}
                      {selectedAnnotation.type === 'image' && (
                        <div className="space-y-3">
                          <div className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={selectedAnnotation.previewUrl}
                              alt={selectedAnnotation.fileName}
                              className="w-12 h-12 object-contain rounded bg-white border border-slate-200 p-1"
                            />
                            <div className="min-w-0 text-xs">
                              <p className="font-bold text-slate-800 truncate">
                                {selectedAnnotation.fileName}
                              </p>
                              <p className="text-slate-500">
                                {selectedAnnotation.originalWidth} × {selectedAnnotation.originalHeight} px
                              </p>
                            </div>
                          </div>
                          {activePage && (
                            <button
                              type="button"
                              onClick={() => {
                                const aspect =
                                  selectedAnnotation.originalWidth /
                                  Math.max(selectedAnnotation.originalHeight, 1);
                                updateAnnotationById(selectedAnnotation.id, (p) => {
                                  if (p.type !== 'image') return p;
                                  const idealH = clamp01(
                                    (p.width * activePage.width) /
                                      (aspect * Math.max(activePage.height, 1))
                                  );
                                  return { ...p, height: Math.max(0.03, idealH) };
                                });
                              }}
                              className="w-full py-1.5 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
                            >
                              Kembalikan Rasio Proporsional
                            </button>
                          )}
                        </div>
                      )}

                      {/* OPASITAS UMUM UNTUK SEMUA ELEMEN */}
                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 font-medium">Transparansi (Opacity):</span>
                          <span className="font-bold text-purple-700">
                            {Math.round(selectedAnnotation.opacity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={selectedAnnotation.opacity}
                          onChange={(e) => {
                            const op = parseFloat(e.target.value);
                            setDefaultOpacity(op);
                            updateAnnotationById(selectedAnnotation.id, (p) => ({
                              ...p,
                              opacity: op,
                            }));
                          }}
                          className="w-full accent-purple-600 cursor-pointer"
                        />
                      </div>
                    </div>
                  ) : (
                    /* B. PENGATURAN GAYA LANGSUNG (OTOMATIS MENERAPKAN KE ELEMEN DI PDF) */
                    <div className="space-y-4">
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Klik teks mana saja pada halaman PDF untuk menyunting langsung, atau ubah pengaturan di bawah agar langsung diterapkan pada halaman PDF.
                      </p>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Font Teks:
                          </label>
                          <select
                            value={defaultFontFamily}
                            onChange={(e) => {
                              const fam = e.target.value as FontFamily;
                              setDefaultFontFamily(fam);
                              applySettingOnPage(
                                'text',
                                (p) => (p.type === 'text' ? { ...p, fontFamily: fam } : p),
                                { fontFamily: fam }
                              );
                            }}
                            className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white"
                          >
                            <option value="Helvetica">Helvetica</option>
                            <option value="TimesRoman">Times Roman</option>
                            <option value="Courier">Courier</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Gaya Teks:
                          </label>
                          <select
                            value={defaultFontStyle}
                            onChange={(e) => {
                              const st = e.target.value as FontStyle;
                              setDefaultFontStyle(st);
                              applySettingOnPage(
                                'text',
                                (p) => (p.type === 'text' ? { ...p, fontStyle: st } : p),
                                { fontStyle: st }
                              );
                            }}
                            className="w-full px-2 py-1.5 rounded-xl border border-slate-300 bg-white"
                          >
                            <option value="regular">Normal</option>
                            <option value="bold">Tebal</option>
                            <option value="italic">Miring</option>
                          </select>
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 font-medium">Ukuran Font:</span>
                          <span className="font-bold text-purple-700">{defaultFontSize} pt</span>
                        </div>
                        <input
                          type="range"
                          min={8}
                          max={48}
                          step={1}
                          value={defaultFontSize}
                          onChange={(e) => {
                            const sz = parseInt(e.target.value, 10);
                            setDefaultFontSize(sz);
                            applySettingOnPage(
                              'text',
                              (p) => (p.type === 'text' ? { ...p, fontSize: sz } : p),
                              { fontSize: sz }
                            );
                          }}
                          className="w-full accent-purple-600 cursor-pointer"
                        />
                      </div>

                      <div>
                        <span className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                          Warna Teks / Bentuk / Tinta:
                        </span>
                        <div className="flex items-center gap-2">
                          {TEXT_COLORS.slice(0, 5).map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => {
                                setDefaultTextColor(c.hex);
                                setDefaultShapeColor(c.hex);
                                if (defaultShapeFill) setDefaultShapeFill(c.hex);
                                applySettingOnPage(
                                  'any',
                                  (p) => {
                                    if (p.type === 'text') return { ...p, colorHex: c.hex };
                                    if (p.type === 'shape')
                                      return {
                                        ...p,
                                        strokeColorHex: c.hex,
                                        fillColorHex:
                                          p.fillColorHex === p.strokeColorHex
                                            ? c.hex
                                            : p.fillColorHex,
                                      };
                                    if (p.type === 'line' || p.type === 'draw')
                                      return { ...p, colorHex: c.hex };
                                    return p;
                                  },
                                  {
                                    textColor: c.hex,
                                    shapeColor: c.hex,
                                    shapeFill: defaultShapeFill ? c.hex : null,
                                  }
                                );
                              }}
                              className={`w-6 h-6 rounded-full border ${
                                defaultShapeColor === c.hex
                                  ? 'ring-2 ring-purple-600 ring-offset-1'
                                  : 'border-slate-300'
                              }`}
                              style={{ backgroundColor: c.hex }}
                              title={c.label}
                            />
                          ))}
                          <input
                            type="color"
                            value={defaultShapeColor}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDefaultTextColor(val);
                              setDefaultShapeColor(val);
                              if (defaultShapeFill) setDefaultShapeFill(val);
                              applySettingOnPage(
                                'any',
                                (p) => {
                                  if (p.type === 'text') return { ...p, colorHex: val };
                                  if (p.type === 'shape')
                                    return {
                                      ...p,
                                      strokeColorHex: val,
                                      fillColorHex:
                                        p.fillColorHex === p.strokeColorHex
                                          ? val
                                          : p.fillColorHex,
                                    };
                                  if (p.type === 'line' || p.type === 'draw')
                                    return { ...p, colorHex: val };
                                  return p;
                                },
                                {
                                  textColor: val,
                                  shapeColor: val,
                                  shapeFill: defaultShapeFill ? val : null,
                                }
                              );
                            }}
                            className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                          />
                        </div>
                      </div>

                      <div>
                        <span className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                          Warna Stabilo:
                        </span>
                        <div className="flex items-center gap-2">
                          {HIGHLIGHT_COLORS.map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() => {
                                setDefaultHighlightColor(c.hex);
                                applySettingOnPage(
                                  'highlight',
                                  (p) => (p.type === 'highlight' ? { ...p, colorHex: c.hex } : p),
                                  { highlightColor: c.hex }
                                );
                              }}
                              className={`w-6 h-6 rounded-full border ${
                                defaultHighlightColor === c.hex
                                  ? 'ring-2 ring-purple-600 ring-offset-1'
                                  : 'border-slate-300'
                              }`}
                              style={{ backgroundColor: c.hex }}
                              title={c.label}
                            />
                          ))}
                          <input
                            type="color"
                            value={defaultHighlightColor}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDefaultHighlightColor(val);
                              applySettingOnPage(
                                'highlight',
                                (p) => (p.type === 'highlight' ? { ...p, colorHex: val } : p),
                                { highlightColor: val }
                              );
                            }}
                            className="w-7 h-7 rounded border border-slate-300 p-0 cursor-pointer"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 font-medium">Ketebalan Garis & Tinta:</span>
                          <span className="font-bold text-purple-700">{defaultStrokeWidth} pt</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={10}
                          step={0.5}
                          value={defaultStrokeWidth}
                          onChange={(e) => {
                            const sw = parseFloat(e.target.value);
                            setDefaultStrokeWidth(sw);
                            const cat =
                              toolMode === 'line' || toolMode === 'arrow' ? 'line' : 'shape';
                            applySettingOnPage(
                              cat,
                              (p) =>
                                p.type === 'shape' || p.type === 'line' || p.type === 'draw'
                                  ? { ...p, strokeWidth: sw }
                                  : p,
                              { strokeWidth: sw }
                            );
                          }}
                          className="w-full accent-purple-600 cursor-pointer"
                        />
                      </div>

                      {/* Opsi Background Teks & Fill */}
                      <div className="grid grid-cols-2 gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => {
                            const nextBg = defaultTextBg ? null : '#FFFFFF';
                            setDefaultTextBg(nextBg);
                            applySettingOnPage(
                              'text',
                              (p) => (p.type === 'text' ? { ...p, bgColorHex: nextBg } : p),
                              { textBg: nextBg }
                            );
                          }}
                          className={`py-1.5 px-2 rounded-xl border font-semibold ${
                            defaultTextBg
                              ? 'border-purple-600 bg-purple-50 text-purple-800'
                              : 'border-slate-200 text-slate-600'
                          }`}
                        >
                          {defaultTextBg ? '✓ Latar Teks Putih' : 'Latar Teks Transparan'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextFill = defaultShapeFill ? null : defaultShapeColor;
                            setDefaultShapeFill(nextFill);
                            applySettingOnPage(
                              'shape',
                              (p) => (p.type === 'shape' ? { ...p, fillColorHex: nextFill } : p),
                              { shapeFill: nextFill }
                            );
                          }}
                          className={`py-1.5 px-2 rounded-xl border font-semibold ${
                            defaultShapeFill
                              ? 'border-purple-600 bg-purple-50 text-purple-800'
                              : 'border-slate-200 text-slate-600'
                          }`}
                        >
                          {defaultShapeFill ? '✓ Bentuk Berwarna' : 'Bentuk Garis Saja'}
                        </button>
                      </div>

                      <div>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="text-slate-600 font-medium">Transparansi:</span>
                          <span className="font-bold text-purple-700">
                            {Math.round(defaultOpacity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={defaultOpacity}
                          onChange={(e) => {
                            const op = parseFloat(e.target.value);
                            setDefaultOpacity(op);
                            applySettingOnPage(
                              'any',
                              (p) => ({ ...p, opacity: op }),
                              { opacity: op }
                            );
                          }}
                          className="w-full accent-purple-600 cursor-pointer"
                        />
                      </div>
                    </div>
                  )}

                  {/* DAFTAR ELEMEN DI HALAMAN AKTIF */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800">
                        Elemen di Halaman #{activePageNum} ({pageAnnotations.length})
                      </span>
                    </div>

                    {pageAnnotations.length === 0 ? (
                      <p className="text-[11px] text-slate-400 italic">
                        Belum ada suntingan di halaman ini.
                      </p>
                    ) : (
                      <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                        {pageAnnotations.map((ann) => (
                          <div
                            key={ann.id}
                            onClick={() => setSelectedAnnId(ann.id)}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-xs cursor-pointer transition-colors ${
                              ann.id === selectedAnnId
                                ? 'bg-purple-50 text-purple-900 border border-purple-200 font-bold'
                                : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border border-transparent'
                            }`}
                          >
                            <span className="truncate">{getAnnotationLabel(ann)}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteAnnotationById(ann.id);
                              }}
                              className="text-slate-400 hover:text-rose-600 font-bold px-1"
                              title="Hapus"
                            >
                              ×
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* NAMA BERKAS HASIL & TOMBOL EKSPOR */}
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-800 mb-1">
                        Nama Berkas Hasil
                      </label>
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

                    {processError && (
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                        <span>{processError}</span>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleExecuteExport}
                      disabled={isProcessing}
                      className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:pointer-events-none text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
                    >
                      {isProcessing ? (
                        <>
                          <div className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                          <span>
                            Menyimpan ({processStatus?.current || 0}/{processStatus?.total || 0})...
                          </span>
                        </>
                      ) : (
                        <>
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                          <span>
                            Simpan & Ekspor PDF ({annotations.length} Edit)
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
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
                Dokumen PDF Berhasil Disunting!
              </h3>
              <p className="text-sm text-slate-500">
                Seluruh teks, sorotan, bentuk, coretan, dan gambar telah tertanam permanen dan rapi di dalam PDF Anda.
              </p>
            </div>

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
                <span className="block text-slate-400 text-xs font-semibold">Total Suntingan</span>
                <span className="font-bold text-purple-700">
                  {result.appliedAnnotationsCount} Elemen pada {result.totalPages} Halaman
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
                Unduh PDF Hasil Edit
              </button>

              <button
                type="button"
                onClick={() => setResult(null)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Kembali ke Editor
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
