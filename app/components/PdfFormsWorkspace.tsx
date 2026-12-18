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
  createBlankFormPdfFile,
  executePdfForms,
  formatBytes,
  FormFieldItem,
  FormFieldType,
  getPdfjs,
  inspectPdfForForms,
  InspectPdfFormsResult,
  sanitizePdfFilename,
  SavePdfFormsResult,
  stripPdfExtension,
} from '@/app/lib/pdf-forms';
import { Navbar } from './Navbar';

type StudioMode = 'fill' | 'build';

const BUILD_TOOLS: Array<{
  type: FormFieldType;
  label: string;
  hint: string;
}> = [
  { type: 'text', label: 'Kolom Teks', hint: 'Isian teks satu baris (Nama, NIP, Tanggal)' },
  { type: 'textarea', label: 'Paragraf', hint: 'Kotak teks multi-baris (Alamat, Catatan)' },
  { type: 'checkbox', label: 'Checkbox', hint: 'Kotak centang Ya/Tidak atau Persetujuan' },
  { type: 'dropdown', label: 'Dropdown', hint: 'Daftar pilihan menu tarik-turun' },
  { type: 'radio', label: 'Radio', hint: 'Pilihan tunggal dalam satu grup opsi' },
];

const BORDER_COLORS = [
  { label: 'Slate Abu', hex: '#64748B' },
  { label: 'Plum Scorpio', hex: '#9E5499' },
  { label: 'Biru Dokumen', hex: '#2563EB' },
  { label: 'Hitam', hex: '#0F172A' },
];

const BG_COLORS = [
  { label: 'Biru Pucat (Standar Form)', hex: '#F1F5F9' },
  { label: 'Putih Bersih', hex: '#FFFFFF' },
  { label: 'Ungu Lembut', hex: '#FAF5FF' },
  { label: 'Kuning Lembut', hex: '#FEFCE8' },
];

function createUid(): string {
  return `fld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function getFieldTypeLabel(type: FormFieldType): string {
  switch (type) {
    case 'text':
      return 'Kolom Teks';
    case 'textarea':
      return 'Paragraf';
    case 'checkbox':
      return 'Checkbox';
    case 'dropdown':
      return 'Dropdown';
    case 'radio':
      return 'Radio';
  }
}

export function PdfFormsWorkspace() {
  // Berkas & Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectPdfFormsResult | null>(null);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Fields & History
  const [fields, setFields] = useState<FormFieldItem[]>([]);
  const [history, setHistory] = useState<FormFieldItem[][]>([[]]);
  const [historyIndex, setHistoryIndex] = useState<number>(0);

  // Studio Mode: 'fill' (Isi Formulir) vs 'build' (Tambah/Susun Kolom)
  const [studioMode, setStudioMode] = useState<StudioMode>('fill');
  const [buildTool, setBuildTool] = useState<FormFieldType>('text');
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);

  // Zoom & Ukuran Stage
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [stagePixelWidth, setStagePixelWidth] = useState<number>(720);

  // Pointer & Dragging
  const stageRef = useRef<HTMLDivElement>(null);
  const [draftBox, setDraftBox] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const dragActionRef = useRef<{
    kind: 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se';
    fieldId: string;
    startX: number;
    startY: number;
    snapshot: FormFieldItem;
    hasMoved: boolean;
  } | null>(null);

  // Output & Eksekusi
  const [flattenOutput, setFlattenOutput] = useState<boolean>(false);
  const [outputName, setOutputName] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processStatus, setProcessStatus] = useState<{ current: number; total: number } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [result, setResult] = useState<SavePdfFormsResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Drag & Drop File
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);
  const fieldsRef = useRef<FormFieldItem[]>(fields);
  useEffect(() => {
    fieldsRef.current = fields;
  }, [fields]);

  // Preload PDF.js
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
  }, []);

  // Cleanup URL
  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  // Track pixel width stage via ResizeObserver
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

  // History helpers
  const commitFields = useCallback(
    (nextList: FormFieldItem[]) => {
      fieldsRef.current = nextList;
      setFields(nextList);
      setHistory((prev) => [...prev.slice(0, historyIndex + 1), nextList]);
      setHistoryIndex((prev) => prev + 1);
    },
    [historyIndex]
  );

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    const idx = historyIndex - 1;
    const list = history[idx];
    fieldsRef.current = list;
    setHistoryIndex(idx);
    setFields(list);
    setSelectedFieldId(null);
  }, [canUndo, history, historyIndex]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    const idx = historyIndex + 1;
    const list = history[idx];
    fieldsRef.current = list;
    setHistoryIndex(idx);
    setFields(list);
    setSelectedFieldId(null);
  }, [canRedo, history, historyIndex]);

  const updateFieldById = useCallback(
    (id: string, updater: (prev: FormFieldItem) => FormFieldItem, recordHistory = true) => {
      const next = fieldsRef.current.map((f) => (f.id === id ? updater(f) : f));
      fieldsRef.current = next;
      if (recordHistory) {
        commitFields(next);
      } else {
        setFields(next);
      }
    },
    [commitFields]
  );

  const selectRadioOption = useCallback(
    (groupName: string, optionValue: string) => {
      const next = fieldsRef.current.map((f) =>
        f.type === 'radio' && f.name === groupName
          ? { ...f, value: optionValue, checked: f.optionValue === optionValue }
          : f
      );
      commitFields(next);
    },
    [commitFields]
  );

  const deleteFieldById = useCallback(
    (id: string) => {
      const next = fieldsRef.current.filter((f) => f.id !== id);
      commitFields(next);
      if (selectedFieldId === id) setSelectedFieldId(null);
    },
    [commitFields, selectedFieldId]
  );

  const duplicateFieldById = useCallback(
    (id: string) => {
      const target = fieldsRef.current.find((f) => f.id === id);
      if (!target) return;
      const newId = createUid();
      const offset = 0.025;
      const cloned: FormFieldItem = {
        ...target,
        id: newId,
        name:
          target.type === 'radio'
            ? target.name
            : `${target.name}_salinan`,
        optionValue:
          target.type === 'radio'
            ? `${target.optionValue}_2`
            : target.optionValue,
        x: clamp01(Math.min(1 - target.width, target.x + offset)),
        y: clamp01(Math.min(1 - target.height, target.y + offset)),
        isExisting: false,
        originalFieldName: undefined,
        originalWidgetIndex: undefined,
      };
      commitFields([...fieldsRef.current, cloned]);
      setSelectedFieldId(newId);
    },
    [commitFields]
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
      setOutputName(`${stripPdfExtension(file.name)}-formulir`);
      fieldsRef.current = [];
      setFields([]);
      setHistory([[]]);
      setHistoryIndex(0);
      setSelectedFieldId(null);

      try {
        const inspected = await inspectPdfForForms(file, (loaded, total) => {
          setLoadProgress({ loaded, total });
        });
        setInspectData(inspected);
        setActivePageNum(1);
        fieldsRef.current = inspected.fields;
        setFields(inspected.fields);
        setHistory([inspected.fields]);
        setHistoryIndex(0);

        // Jika PDF sudah punya kolom formulir, langsung buka mode Isi Formulir; jika belum, buka mode Tambah Kolom
        setStudioMode(inspected.fields.length > 0 ? 'fill' : 'build');
      } catch (err) {
        console.error('Error saat membaca Formulir PDF:', err);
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

  // Buat Formulir Kosong A4
  const handleCreateBlankForm = async () => {
    try {
      const blankFile = await createBlankFormPdfFile('formulir_baru.pdf');
      await handleSelectFile(blankFile);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Gagal membuat dokumen formulir kosong.'
      );
    }
  };

  // Reset Dokumen
  const handleResetDocument = () => {
    clearResults();
    setSelectedFile(null);
    setInspectData(null);
    setActivePageNum(1);
    fieldsRef.current = [];
    setFields([]);
    setHistory([[]]);
    setHistoryIndex(0);
    setSelectedFieldId(null);
    setLoadError(null);
    setProcessError(null);
    setOutputName('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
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

      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedFieldId && !isTyping) {
        e.preventDefault();
        deleteFieldById(selectedFieldId);
        return;
      }

      if (e.key === 'Escape') {
        setSelectedFieldId(null);
      }
    };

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

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('paste', handlePaste);
    };
  }, [deleteFieldById, handleRedo, handleSelectFile, handleUndo, selectedFieldId, selectedFile]);

  // Drag & Drop File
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

  const pageFields = useMemo(
    () => fields.filter((f) => f.pageNum === activePageNum),
    [fields, activePageNum]
  );

  const selectedField = useMemo(
    () => fields.find((f) => f.id === selectedFieldId) || null,
    [fields, selectedFieldId]
  );

  const fieldCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const f of fields) {
      map.set(f.pageNum, (map.get(f.pageNum) || 0) + 1);
    }
    return map;
  }, [fields]);

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    if (!stageRef.current) return { x: 0, y: 0 };
    const rect = stageRef.current.getBoundingClientRect();
    return {
      x: clamp01((clientX - rect.left) / Math.max(rect.width, 1)),
      y: clamp01((clientY - rect.top) / Math.max(rect.height, 1)),
    };
  };

  // Canvas Interaction (Mode Build)
  const handleStageMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if (studioMode !== 'build') {
      setSelectedFieldId(null);
      return;
    }

    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setSelectedFieldId(null);
    setDraftBox({
      startX: pt.x,
      startY: pt.y,
      currX: pt.x,
      currY: pt.y,
    });
  };

  const handleFieldMouseDown = (
    e: ReactMouseEvent,
    field: FormFieldItem,
    kind: 'move' | 'resize-nw' | 'resize-ne' | 'resize-sw' | 'resize-se'
  ) => {
    if (studioMode !== 'build') return;
    e.stopPropagation();
    setSelectedFieldId(field.id);

    const pt = getNormalizedPoint(e.clientX, e.clientY);
    dragActionRef.current = {
      kind,
      fieldId: field.id,
      startX: pt.x,
      startY: pt.y,
      snapshot: field,
      hasMoved: false,
    };
  };

  // Global Mouse Move / Up for creating, moving, resizing fields
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (dragActionRef.current) {
        const drag = dragActionRef.current;
        const pt = getNormalizedPoint(e.clientX, e.clientY);
        const dx = pt.x - drag.startX;
        const dy = pt.y - drag.startY;
        if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
          drag.hasMoved = true;
        }
        const snap = drag.snapshot;

        setFields((prev) =>
          prev.map((item) => {
            if (item.id !== drag.fieldId) return item;
            if (drag.kind === 'move') {
              return {
                ...snap,
                x: Math.max(0, Math.min(1 - snap.width, snap.x + dx)),
                y: Math.max(0, Math.min(1 - snap.height, snap.y + dy)),
              };
            }

            const minW = snap.type === 'checkbox' || snap.type === 'radio' ? 0.02 : 0.05;
            const minH = snap.type === 'checkbox' || snap.type === 'radio' ? 0.015 : 0.022;
            let newX = snap.x;
            let newY = snap.y;
            let newW = snap.width;
            let newH = snap.height;

            if (drag.kind === 'resize-se') {
              newW = Math.max(minW, Math.min(1 - snap.x, snap.width + dx));
              newH = Math.max(minH, Math.min(1 - snap.y, snap.height + dy));
            } else if (drag.kind === 'resize-sw') {
              const right = snap.x + snap.width;
              newX = Math.max(0, Math.min(right - minW, snap.x + dx));
              newW = right - newX;
              newH = Math.max(minH, Math.min(1 - snap.y, snap.height + dy));
            } else if (drag.kind === 'resize-ne') {
              const bottom = snap.y + snap.height;
              newW = Math.max(minW, Math.min(1 - snap.x, snap.width + dx));
              newY = Math.max(0, Math.min(bottom - minH, snap.y + dy));
              newH = bottom - newY;
            } else if (drag.kind === 'resize-nw') {
              const right = snap.x + snap.width;
              const bottom = snap.y + snap.height;
              newX = Math.max(0, Math.min(right - minW, snap.x + dx));
              newY = Math.max(0, Math.min(bottom - minH, snap.y + dy));
              newW = right - newX;
              newH = bottom - newY;
            }

            return { ...snap, x: newX, y: newY, width: newW, height: newH };
          })
        );
        return;
      }

      if (draftBox) {
        const pt = getNormalizedPoint(e.clientX, e.clientY);
        setDraftBox((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
      }
    };

    const handleMouseUp = () => {
      if (dragActionRef.current) {
        const moved = dragActionRef.current.hasMoved;
        dragActionRef.current = null;
        if (moved) {
          setFields((curr) => {
            fieldsRef.current = curr;
            setHistory((hPrev) => [...hPrev.slice(0, historyIndex + 1), curr]);
            setHistoryIndex((idx) => idx + 1);
            return curr;
          });
        }
        return;
      }

      if (draftBox && activePage) {
        const minX = Math.min(draftBox.startX, draftBox.currX);
        const minY = Math.min(draftBox.startY, draftBox.currY);
        const rawW = Math.abs(draftBox.currX - draftBox.startX);
        const rawH = Math.abs(draftBox.currY - draftBox.startY);
        const isClick = rawW < 0.02 && rawH < 0.02;

        const newId = createUid();
        const count = fieldsRef.current.length + 1;

        let w = 0.28;
        let h = 0.036;
        if (buildTool === 'textarea') {
          w = isClick ? 0.36 : Math.max(0.14, rawW);
          h = isClick ? 0.09 : Math.max(0.05, rawH);
        } else if (buildTool === 'checkbox' || buildTool === 'radio') {
          const boxPt = 18;
          w = isClick ? Math.max(0.026, boxPt / Math.max(activePage.width, 1)) : Math.max(0.022, rawW);
          h = isClick ? Math.max(0.02, boxPt / Math.max(activePage.height, 1)) : Math.max(0.018, rawH);
        } else {
          w = isClick ? 0.28 : Math.max(0.08, rawW);
          h = isClick ? 0.036 : Math.max(0.024, rawH);
        }

        // Untuk radio baru, gabungkan ke grup radio terakhir jika ada atau buat grup baru
        const existingRadios = fieldsRef.current.filter((f) => f.type === 'radio');
        const defaultRadioGroup =
          existingRadios.length > 0
            ? existingRadios[existingRadios.length - 1].name
            : 'pilihan_radio';
        const radioCountInGroup = fieldsRef.current.filter(
          (f) => f.type === 'radio' && f.name === defaultRadioGroup
        ).length;

        const newField: FormFieldItem = {
          id: newId,
          name:
            buildTool === 'radio'
              ? defaultRadioGroup
              : `${buildTool === 'textarea' ? 'catatan' : buildTool}_${count}`,
          type: buildTool,
          pageNum: activePageNum,
          x: Math.min(minX, 1 - w),
          y: Math.min(minY, 1 - h),
          width: w,
          height: h,
          value: buildTool === 'dropdown' ? 'Pilihan 1' : '',
          checked: false,
          options: buildTool === 'dropdown' ? ['Pilihan 1', 'Pilihan 2', 'Pilihan 3'] : [],
          optionValue: buildTool === 'radio' ? `Opsi_${radioCountInGroup + 1}` : '',
          fontSize: 11,
          borderColorHex: '#64748B',
          backgroundColorHex: buildTool === 'checkbox' || buildTool === 'radio' ? '#FFFFFF' : '#F1F5F9',
          textColorHex: '#0F172A',
          readOnly: false,
          isExisting: false,
        };

        setDraftBox(null);
        commitFields([...fieldsRef.current, newField]);
        setSelectedFieldId(newId);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [activePage, activePageNum, buildTool, commitFields, draftBox, historyIndex]);

  // Ekspor & Simpan Formulir PDF
  const handleSaveForms = async () => {
    if (!selectedFile || !inspectData) return;
    setIsProcessing(true);
    setProcessError(null);
    clearResults();

    try {
      const saved = await executePdfForms(
        selectedFile,
        fields,
        inspectData.existingFieldNames,
        flattenOutput,
        (current, total) => setProcessStatus({ current, total })
      );

      const resolvedName = sanitizePdfFilename(
        outputName || `${stripPdfExtension(selectedFile.name)}-formulir`
      );
      const finalResult: SavePdfFormsResult = {
        ...saved,
        fileName: resolvedName,
      };

      const url = URL.createObjectURL(finalResult.blob);
      activeUrlRef.current = url;
      setResult(finalResult);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat menyimpan Formulir PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan Formulir PDF.'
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

  const existingCount = fields.filter((f) => f.isExisting).length;
  const newCount = fields.filter((f) => !f.isExisting).length;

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
          <span className="text-slate-500">Edit PDF</span>
          <span>/</span>
          <span className="font-semibold text-purple-700">Formulir PDF</span>
        </nav>

        {/* Header Judul */}
        <div className="mb-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3 mb-2">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-xl bg-purple-100 text-purple-700 font-bold shadow-xs">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Formulir PDF — Isi & Buat Kolom Interaktif
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 border border-purple-200/60">
                100% Lokal & Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Isi formulir PDF yang sudah ada secara langsung, atau rancang dan tambahkan kolom teks, paragraf, checkbox, dropdown, dan radio button interaktif di atas dokumen PDF Anda.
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
                    Pilih atau Tarik Formulir PDF ke Sini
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

                <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    className="inline-flex items-center justify-center px-6 py-3 text-sm font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm transition-colors"
                  >
                    Pilih File PDF
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCreateBlankForm();
                    }}
                    className="inline-flex items-center justify-center px-5 py-3 text-sm font-semibold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200 rounded-xl transition-colors"
                  >
                    + Buat Formulir Kosong (A4)
                  </button>
                </div>

                <p className="text-xs text-slate-400">
                  Pemrosesan 100% lokal di browser Anda. Data formulir tidak pernah dikirim ke server.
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
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  1
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Deteksi Kolom Otomatis</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Membaca semua kolom AcroForm yang sudah ada di dokumen PDF agar bisa langsung diisi di browser.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  2
                </div>
                <h4 className="font-bold text-slate-900 text-sm">5 Jenis Kolom Interaktif</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tambahkan Kolom Teks, Paragraf Multi-baris, Checkbox, Dropdown menu, dan Radio Button.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  3
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Geser & Atur Ukuran Presisi</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tata letak kolom di atas PDF dengan drag-and-drop dan handle sudut yang akurat hingga milimeter.
                </p>
              </div>

              <div className="p-5 rounded-2xl bg-white border border-slate-200/80 shadow-2xs space-y-2">
                <div className="w-9 h-9 rounded-xl bg-purple-50 text-purple-600 flex items-center justify-center font-bold text-sm">
                  4
                </div>
                <h4 className="font-bold text-slate-900 text-sm">Interaktif atau Kunci (Flatten)</h4>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Simpan sebagai formulir yang bisa diisi ulang, atau kunci isian (Flatten) menjadi dokumen final siap kirim.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* STATE 2: LOADING */}
        {isLoadingPdf && (
          <div className="p-12 text-center bg-white rounded-3xl border border-slate-200/80 shadow-sm space-y-4 max-w-lg mx-auto">
            <div className="w-12 h-12 mx-auto rounded-full border-3 border-purple-200 border-t-purple-600 animate-spin" />
            <h3 className="text-lg font-bold text-slate-900">Memuat & Memeriksa Kolom Formulir...</h3>
            <p className="text-sm text-slate-500">
              {loadProgress
                ? `Memproses halaman ${loadProgress.loaded} dari ${loadProgress.total}...`
                : 'Menganalisis struktur AcroForm PDF...'}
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

        {/* STATE 3: STUDIO FORMULIR INTERAKTIF */}
        {selectedFile && inspectData && !result && (
          <div className="space-y-6">
            {/* TOOLBAR UTAMA */}
            <div className="sticky top-3 z-20 p-3 sm:p-4 rounded-2xl bg-white/95 backdrop-blur-md border border-slate-200/90 shadow-md space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* Switch Mode Utama: Isi Formulir vs Tambah/Susun Kolom */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => {
                        setStudioMode('fill');
                        setSelectedFieldId(null);
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        studioMode === 'fill'
                          ? 'bg-purple-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      ✏️ Isi Formulir ({fields.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setStudioMode('build')}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                        studioMode === 'build'
                          ? 'bg-purple-600 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      + Tambah & Susun Kolom
                    </button>
                  </div>

                  {/* Alat Kolom jika dalam mode Tambah & Susun Kolom */}
                  {studioMode === 'build' && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-1">
                      {BUILD_TOOLS.map((item) => (
                        <button
                          key={item.type}
                          type="button"
                          title={item.hint}
                          onClick={() => setBuildTool(item.type)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                            buildTool === item.type
                              ? 'bg-purple-50 text-purple-800 border-purple-500 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          + {item.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Undo, Redo, Hapus Terpilih */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    title="Urungkan (Ctrl+Z)"
                    className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                  >
                    ↶ Undo
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={!canRedo}
                    title="Ulangi (Ctrl+Y)"
                    className="px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                  >
                    ↷ Redo
                  </button>

                  {selectedFieldId && (
                    <button
                      type="button"
                      onClick={() => deleteFieldById(selectedFieldId)}
                      className="px-2.5 py-1.5 rounded-xl text-xs font-bold border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700"
                    >
                      Hapus Kolom
                    </button>
                  )}
                </div>
              </div>

              {/* Info Status Mode */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                <span>
                  {studioMode === 'fill' ? (
                    <>
                      <strong className="text-purple-700">Mode Isi Formulir:</strong> Klik langsung pada kolom di atas halaman PDF (atau daftar di kanan) untuk mengetik, mencentang, atau memilih opsi.
                    </>
                  ) : (
                    <>
                      <strong className="text-purple-700">
                        Mode Tambah ({BUILD_TOOLS.find((t) => t.type === buildTool)?.label}):
                      </strong>{' '}
                      Klik atau seret di atas halaman PDF untuk menempatkan kolom, lalu geser & atur ukurannya.
                    </>
                  )}
                </span>
                <span className="font-medium text-slate-600">
                  {existingCount} Bawaan • {newCount} Baru
                </span>
              </div>
            </div>

            {/* GRID UTAMA */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* KOLOM KIRI: KANVAS FORMULIR PDF */}
              <div className="lg:col-span-8 space-y-5">
                {/* Bar Navigasi & Zoom */}
                <div className="p-3.5 sm:p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold text-slate-800 text-xs sm:text-sm truncate max-w-[220px]">
                      {selectedFile.name}
                    </span>
                    <span className="text-xs text-slate-400">({formatBytes(selectedFile.size)})</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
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

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePageNum((p) => Math.max(1, p - 1));
                          setSelectedFieldId(null);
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
                          setSelectedFieldId(null);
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
                        studioMode === 'build' ? 'cursor-crosshair' : 'cursor-default'
                      }`}
                    >
                      {/* Gambar Halaman PDF */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={activePage.previewUrl}
                        alt={`Halaman ${activePageNum}`}
                        className="w-full h-full block select-none pointer-events-none"
                      />

                      {/* KOLOM FORMULIR INTERAKTIF DI ATAS HALAMAN PDF */}
                      {pageFields.map((field) => {
                        const isSelected = field.id === selectedFieldId;
                        const scaledFontSize = Math.max(8, field.fontSize * pageScaleRatio);

                        return (
                          <div
                            key={field.id}
                            onMouseDown={(e) => {
                              if (studioMode === 'build') {
                                handleFieldMouseDown(e, field, 'move');
                              } else {
                                e.stopPropagation();
                                setSelectedFieldId(field.id);
                              }
                            }}
                            style={{
                              left: `${field.x * 100}%`,
                              top: `${field.y * 100}%`,
                              width: `${field.width * 100}%`,
                              height: `${field.height * 100}%`,
                            }}
                            className={`absolute ${
                              studioMode === 'build' ? 'cursor-move' : ''
                            } ${
                              isSelected && studioMode === 'build'
                                ? 'ring-2 ring-purple-600 ring-offset-1 z-10'
                                : isSelected
                                ? 'ring-1 ring-purple-500 z-10'
                                : ''
                            }`}
                          >
                            {/* 1. TEXT FIELD */}
                            {field.type === 'text' && (
                              <input
                                type="text"
                                value={field.value}
                                readOnly={studioMode === 'build' || field.readOnly}
                                placeholder={field.name}
                                onChange={(e) =>
                                  updateFieldById(
                                    field.id,
                                    (p) => ({ ...p, value: e.target.value }),
                                    false
                                  )
                                }
                                onBlur={() => commitFields(fieldsRef.current)}
                                style={{
                                  fontSize: `${scaledFontSize}px`,
                                  backgroundColor: field.backgroundColorHex,
                                  borderColor: field.borderColorHex,
                                  color: field.textColorHex,
                                }}
                                className={`w-full h-full px-1.5 border rounded-[2px] outline-none focus:ring-2 focus:ring-purple-500/40 ${
                                  studioMode === 'build' ? 'pointer-events-none' : ''
                                }`}
                              />
                            )}

                            {/* 2. TEXTAREA (MULTILINE) */}
                            {field.type === 'textarea' && (
                              <textarea
                                value={field.value}
                                readOnly={studioMode === 'build' || field.readOnly}
                                placeholder={field.name}
                                onChange={(e) =>
                                  updateFieldById(
                                    field.id,
                                    (p) => ({ ...p, value: e.target.value }),
                                    false
                                  )
                                }
                                onBlur={() => commitFields(fieldsRef.current)}
                                style={{
                                  fontSize: `${scaledFontSize}px`,
                                  lineHeight: 1.25,
                                  backgroundColor: field.backgroundColorHex,
                                  borderColor: field.borderColorHex,
                                  color: field.textColorHex,
                                }}
                                className={`w-full h-full p-1.5 border rounded-[2px] resize-none outline-none focus:ring-2 focus:ring-purple-500/40 ${
                                  studioMode === 'build' ? 'pointer-events-none' : ''
                                }`}
                              />
                            )}

                            {/* 3. CHECKBOX */}
                            {field.type === 'checkbox' && (
                              <button
                                type="button"
                                disabled={studioMode === 'build' || field.readOnly}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateFieldById(field.id, (p) => ({
                                    ...p,
                                    checked: !p.checked,
                                  }));
                                }}
                                style={{
                                  backgroundColor: field.backgroundColorHex,
                                  borderColor: field.checked ? '#7E22CE' : field.borderColorHex,
                                  color: field.textColorHex,
                                }}
                                className={`w-full h-full border-[1.5px] rounded-[3px] flex items-center justify-center font-bold transition-colors ${
                                  studioMode === 'build' ? 'pointer-events-none' : 'cursor-pointer hover:border-purple-500'
                                }`}
                                title={field.name}
                              >
                                {field.checked && (
                                  <svg className="w-4/5 h-4/5 text-purple-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3.2} d="M5 13l4 4L19 7" />
                                  </svg>
                                )}
                              </button>
                            )}

                            {/* 4. DROPDOWN */}
                            {field.type === 'dropdown' && (
                              <select
                                value={field.value}
                                disabled={studioMode === 'build' || field.readOnly}
                                onChange={(e) =>
                                  updateFieldById(field.id, (p) => ({
                                    ...p,
                                    value: e.target.value,
                                  }))
                                }
                                style={{
                                  fontSize: `${scaledFontSize}px`,
                                  backgroundColor: field.backgroundColorHex,
                                  borderColor: field.borderColorHex,
                                  color: field.textColorHex,
                                }}
                                className={`w-full h-full px-1 border rounded-[2px] outline-none focus:ring-2 focus:ring-purple-500/40 ${
                                  studioMode === 'build' ? 'pointer-events-none' : ''
                                }`}
                              >
                                {(field.options.length > 0
                                  ? field.options
                                  : ['Pilihan 1', 'Pilihan 2']
                                ).map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            )}

                            {/* 5. RADIO BUTTON */}
                            {field.type === 'radio' && (
                              <button
                                type="button"
                                disabled={studioMode === 'build' || field.readOnly}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  selectRadioOption(field.name, field.optionValue);
                                }}
                                style={{
                                  backgroundColor: field.backgroundColorHex,
                                  borderColor: field.checked ? '#7E22CE' : field.borderColorHex,
                                }}
                                className={`w-full h-full border-[1.5px] rounded-full flex items-center justify-center transition-colors ${
                                  studioMode === 'build' ? 'pointer-events-none' : 'cursor-pointer hover:border-purple-500'
                                }`}
                                title={`${field.name}: ${field.optionValue}`}
                              >
                                {field.checked && (
                                  <span className="w-1/2 h-1/2 rounded-full bg-purple-700 block" />
                                )}
                              </button>
                            )}

                            {/* Label Nama Kolom Kecil + Handle Resize saat Mode Susun */}
                            {studioMode === 'build' && isSelected && (
                              <>
                                <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-purple-700 text-white text-[9px] font-bold whitespace-nowrap shadow-xs pointer-events-none">
                                  {field.type === 'radio'
                                    ? `${field.name} (${field.optionValue})`
                                    : field.name}
                                </span>
                                <div
                                  onMouseDown={(e) => handleFieldMouseDown(e, field, 'resize-nw')}
                                  className="absolute -top-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nwse-resize"
                                />
                                <div
                                  onMouseDown={(e) => handleFieldMouseDown(e, field, 'resize-ne')}
                                  className="absolute -top-1.5 -right-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nesw-resize"
                                />
                                <div
                                  onMouseDown={(e) => handleFieldMouseDown(e, field, 'resize-sw')}
                                  className="absolute -bottom-1.5 -left-1.5 w-3 h-3 bg-white border-2 border-purple-600 rounded-xs cursor-nesw-resize"
                                />
                                <div
                                  onMouseDown={(e) => handleFieldMouseDown(e, field, 'resize-se')}
                                  className="absolute -bottom-1.5 -right-1.5 w-3 h-3 bg-purple-600 border-2 border-white rounded-xs cursor-nwse-resize"
                                />
                              </>
                            )}
                          </div>
                        );
                      })}

                      {/* Draft Box saat menggambar kolom baru */}
                      {draftBox && studioMode === 'build' && (
                        <div
                          style={{
                            left: `${Math.min(draftBox.startX, draftBox.currX) * 100}%`,
                            top: `${Math.min(draftBox.startY, draftBox.currY) * 100}%`,
                            width: `${Math.abs(draftBox.currX - draftBox.startX) * 100}%`,
                            height: `${Math.abs(draftBox.currY - draftBox.startY) * 100}%`,
                          }}
                          className="absolute pointer-events-none border-2 border-dashed border-purple-600 bg-purple-500/15 rounded-xs"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Strip Thumbnail Halaman */}
                <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-2xs">
                  <div className="flex items-center justify-between mb-3 text-xs text-slate-500">
                    <span className="font-semibold text-slate-700">Halaman Dokumen:</span>
                    <span>Lencana ungu menandakan jumlah kolom formulir di halaman tersebut</span>
                  </div>
                  <div className="flex gap-3 overflow-x-auto pb-2 pt-1 scrollbar-thin">
                    {inspectData.pages.map((p) => {
                      const count = fieldCountByPage.get(p.pageNum) || 0;
                      const isActive = activePageNum === p.pageNum;
                      return (
                        <button
                          key={p.pageNum}
                          type="button"
                          onClick={() => {
                            setActivePageNum(p.pageNum);
                            setSelectedFieldId(null);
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
                              <span className="px-1.5 rounded-full bg-purple-600 text-white text-[10px]">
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

              {/* KOLOM KANAN: PROPERTI KOLOM, DAFTAR ISIAN CEPAT & EKSPOR */}
              <div className="lg:col-span-4 space-y-6">
                <div className="p-5 sm:p-6 rounded-3xl bg-white border border-slate-200/80 shadow-sm space-y-5">
                  <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                    <h3 className="text-base font-extrabold text-slate-900">
                      {studioMode === 'build' && selectedField
                        ? 'Pengaturan Kolom Terpilih'
                        : `Daftar Kolom Formulir (${fields.length})`}
                    </h3>
                    <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                  </div>

                  {/* A. PENGATURAN KOLOM TERPILIH (SAAT MODE TAMBAH/SUSUN) */}
                  {studioMode === 'build' && selectedField && (
                    <div className="space-y-4 pb-4 border-b border-slate-100">
                      <div className="flex items-center justify-between gap-2 bg-purple-50/70 px-3 py-2 rounded-xl border border-purple-100">
                        <span className="text-xs font-bold text-purple-800">
                          {getFieldTypeLabel(selectedField.type)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => duplicateFieldById(selectedField.id)}
                            className="px-2 py-1 text-[11px] font-semibold bg-white border border-purple-200 rounded-lg text-purple-700 hover:bg-purple-100"
                          >
                            Duplikat
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteFieldById(selectedField.id)}
                            className="px-2 py-1 text-[11px] font-semibold bg-rose-50 border border-rose-200 rounded-lg text-rose-700 hover:bg-rose-100"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>

                      {/* Nama Field / Grup */}
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">
                          {selectedField.type === 'radio'
                            ? 'Nama Grup Radio:'
                            : 'Nama Kolom (ID Field):'}
                        </label>
                        <input
                          type="text"
                          value={selectedField.name}
                          disabled={selectedField.isExisting}
                          onChange={(e) =>
                            updateFieldById(selectedField.id, (p) => ({
                              ...p,
                              name: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-300 disabled:bg-slate-100 font-mono"
                        />
                      </div>

                      {/* Opsi Nilai untuk Radio */}
                      {selectedField.type === 'radio' && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            Label / Nilai Opsi Ini:
                          </label>
                          <input
                            type="text"
                            value={selectedField.optionValue}
                            disabled={selectedField.isExisting}
                            onChange={(e) =>
                              updateFieldById(selectedField.id, (p) => ({
                                ...p,
                                optionValue: e.target.value,
                              }))
                            }
                            className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-300 disabled:bg-slate-100"
                          />
                        </div>
                      )}

                      {/* Opsi Pilihan untuk Dropdown */}
                      {selectedField.type === 'dropdown' && (
                        <div>
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            Daftar Pilihan (pisahkan baris baru):
                          </label>
                          <textarea
                            rows={3}
                            disabled={selectedField.isExisting}
                            value={selectedField.options.join('\n')}
                            onChange={(e) => {
                              const opts = e.target.value
                                .split('\n')
                                .map((s) => s.trim())
                                .filter((s) => s.length > 0);
                              updateFieldById(selectedField.id, (p) => ({
                                ...p,
                                options: opts,
                                value: opts.includes(p.value) ? p.value : opts[0] || '',
                              }));
                            }}
                            className="w-full px-3 py-1.5 text-xs rounded-xl border border-slate-300 disabled:bg-slate-100"
                          />
                        </div>
                      )}

                      {/* Ukuran Font untuk Teks / Paragraf / Dropdown */}
                      {(selectedField.type === 'text' ||
                        selectedField.type === 'textarea' ||
                        selectedField.type === 'dropdown') && (
                        <div>
                          <div className="flex justify-between text-xs mb-1">
                            <span className="text-slate-600 font-medium">Ukuran Huruf:</span>
                            <span className="font-bold text-purple-700">{selectedField.fontSize} pt</span>
                          </div>
                          <input
                            type="range"
                            min={8}
                            max={24}
                            step={1}
                            value={selectedField.fontSize}
                            onChange={(e) =>
                              updateFieldById(selectedField.id, (p) => ({
                                ...p,
                                fontSize: parseInt(e.target.value, 10),
                              }))
                            }
                            className="w-full accent-purple-600 cursor-pointer"
                          />
                        </div>
                      )}

                      {/* Warna Latar & Garis Tepi */}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Latar Kolom:
                          </span>
                          <div className="flex items-center gap-1.5">
                            {BG_COLORS.map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                onClick={() =>
                                  updateFieldById(selectedField.id, (p) => ({
                                    ...p,
                                    backgroundColorHex: c.hex,
                                  }))
                                }
                                className={`w-5 h-5 rounded-full border ${
                                  selectedField.backgroundColorHex === c.hex
                                    ? 'ring-2 ring-purple-600 ring-offset-1'
                                    : 'border-slate-300'
                                }`}
                                style={{ backgroundColor: c.hex }}
                                title={c.label}
                              />
                            ))}
                          </div>
                        </div>

                        <div>
                          <span className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Garis Tepi:
                          </span>
                          <div className="flex items-center gap-1.5">
                            {BORDER_COLORS.map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                onClick={() =>
                                  updateFieldById(selectedField.id, (p) => ({
                                    ...p,
                                    borderColorHex: c.hex,
                                  }))
                                }
                                className={`w-5 h-5 rounded-full border ${
                                  selectedField.borderColorHex === c.hex
                                    ? 'ring-2 ring-purple-600 ring-offset-1'
                                    : 'border-slate-300'
                                }`}
                                style={{ backgroundColor: c.hex }}
                                title={c.label}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* B. DAFTAR ISIAN CEPAT SEMUA KOLOM */}
                  <div className="space-y-2.5">
                    {fields.length === 0 ? (
                      <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-center space-y-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Dokumen ini belum memiliki kolom formulir interaktif.
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Aktifkan mode <strong>+ Tambah & Susun Kolom</strong> di atas lalu klik halaman PDF untuk membuat kolom isian baru.
                        </p>
                        {studioMode !== 'build' && (
                          <button
                            type="button"
                            onClick={() => setStudioMode('build')}
                            className="px-3 py-1.5 rounded-xl bg-purple-600 text-white text-xs font-bold hover:bg-purple-700"
                          >
                            Mulai Tambah Kolom
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
                        {fields.map((f) => {
                          const isSelected = f.id === selectedFieldId;
                          return (
                            <div
                              key={f.id}
                              onClick={() => {
                                setActivePageNum(f.pageNum);
                                setSelectedFieldId(f.id);
                              }}
                              className={`p-2.5 rounded-xl border text-xs space-y-1.5 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-purple-50/70 border-purple-300'
                                  : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100/70'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-slate-800 truncate">
                                  {f.type === 'radio' ? `${f.name}: ${f.optionValue}` : f.name}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-400 flex-shrink-0">
                                  Hal #{f.pageNum} • {getFieldTypeLabel(f.type)}
                                </span>
                              </div>

                              {(f.type === 'text' || f.type === 'textarea') && (
                                <input
                                  type="text"
                                  value={f.value}
                                  disabled={f.readOnly}
                                  placeholder="Ketik isi kolom..."
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    updateFieldById(
                                      f.id,
                                      (p) => ({ ...p, value: e.target.value }),
                                      false
                                    )
                                  }
                                  onBlur={() => commitFields(fieldsRef.current)}
                                  className="w-full px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                                />
                              )}

                              {f.type === 'checkbox' && (
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-2 cursor-pointer text-xs text-slate-700"
                                >
                                  <input
                                    type="checkbox"
                                    checked={f.checked}
                                    disabled={f.readOnly}
                                    onChange={() =>
                                      updateFieldById(f.id, (p) => ({
                                        ...p,
                                        checked: !p.checked,
                                      }))
                                    }
                                    className="rounded text-purple-600 focus:ring-purple-500"
                                  />
                                  <span>{f.checked ? 'Tercentang (Ya)' : 'Belum dicentang'}</span>
                                </label>
                              )}

                              {f.type === 'dropdown' && (
                                <select
                                  value={f.value}
                                  disabled={f.readOnly}
                                  onClick={(e) => e.stopPropagation()}
                                  onChange={(e) =>
                                    updateFieldById(f.id, (p) => ({
                                      ...p,
                                      value: e.target.value,
                                    }))
                                  }
                                  className="w-full px-2 py-1 text-xs rounded-lg border border-slate-300 bg-white"
                                >
                                  {(f.options.length > 0
                                    ? f.options
                                    : ['Pilihan 1', 'Pilihan 2']
                                  ).map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              )}

                              {f.type === 'radio' && (
                                <label
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-2 cursor-pointer text-xs text-slate-700"
                                >
                                  <input
                                    type="radio"
                                    name={`sidebar_rg_${f.name}`}
                                    checked={f.checked}
                                    disabled={f.readOnly}
                                    onChange={() => selectRadioOption(f.name, f.optionValue)}
                                    className="text-purple-600 focus:ring-purple-500"
                                  />
                                  <span>Pilih {f.optionValue}</span>
                                </label>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* C. MODE SIMPAN & EKSPOR */}
                  <div className="pt-3 border-t border-slate-100 space-y-3">
                    <div className="space-y-2">
                      <label className="block text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Mode Penyimpanan PDF
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer text-xs">
                        <input
                          type="radio"
                          name="flattenMode"
                          checked={!flattenOutput}
                          onChange={() => setFlattenOutput(false)}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <span>
                          <strong className="text-slate-800 block">Tetap Interaktif (AcroForm)</strong>
                          <span className="text-[11px] text-slate-500">
                            Kolom tetap bisa diisi ulang oleh penerima di PDF viewer.
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2 cursor-pointer text-xs">
                        <input
                          type="radio"
                          name="flattenMode"
                          checked={flattenOutput}
                          onChange={() => setFlattenOutput(true)}
                          className="mt-0.5 text-purple-600 focus:ring-purple-500"
                        />
                        <span>
                          <strong className="text-slate-800 block">Kunci & Ratakan (Flatten PDF)</strong>
                          <span className="text-[11px] text-slate-500">
                            Mengunci isian menjadi teks permanen tidak dapat diubah lagi.
                          </span>
                        </span>
                      </label>
                    </div>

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
                      <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                        {processError}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleSaveForms}
                      disabled={isProcessing}
                      className="w-full py-3.5 px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-bold text-sm shadow-sm transition-all flex items-center justify-center gap-2"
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
                            Simpan Formulir PDF ({fields.length} Kolom)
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
                Formulir PDF Berhasil Disimpan!
              </h3>
              <p className="text-sm text-slate-500">
                {result.flattened
                  ? 'Seluruh isian formulir telah diratakan dan dikunci permanen sebagai dokumen final.'
                  : 'Formulir PDF interaktif Anda siap diisi atau dibagikan kepada penerima.'}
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
                <span className="block text-slate-400 text-xs font-semibold">Total Kolom</span>
                <span className="font-bold text-purple-700">
                  {result.totalFieldsCount} Kolom pada {result.totalPages} Halaman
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
                Unduh Formulir PDF
              </button>

              <button
                type="button"
                onClick={() => setResult(null)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-all shadow-2xs"
              >
                Kembali ke Formulir
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
