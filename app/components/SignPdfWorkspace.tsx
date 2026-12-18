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
  executeSignPdf,
  formatBytes,
  formatIndonesianDate,
  getPdfjs,
  imageFileToSignaturePng,
  inspectPdfForSign,
  InspectSignPdfResult,
  PlacedSignatureElement,
  PlacedSignElement,
  PlacedSignTextElement,
  renderTypedSignatureToPng,
  sanitizePdfFilename,
  SignatureAsset,
  SignatureCategory,
  SignatureCreationMode,
  SignPdfResult,
  stripPdfExtension,
  TYPED_SIGNATURE_STYLES,
  TypedSignatureStyleId,
  cropCanvasToTransparentPng,
} from '@/app/lib/sign-pdf';
import { Navbar } from './Navbar';

const SAVED_SIGNATURES_STORAGE_KEY = 'scorpiopdf_saved_signatures_v1';

const INK_COLORS = [
  { label: 'Hitam Pekat', hex: '#0F172A' },
  { label: 'Biru Tinta', hex: '#1D4ED8' },
  { label: 'Merah Crimson', hex: '#DC2626' },
  { label: 'Hijau Tegas', hex: '#15803D' },
];

function createUid(prefix = 'sig'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getCssFontFamily(family: 'Helvetica' | 'TimesRoman' | 'Courier'): string {
  if (family === 'TimesRoman') return '"Times New Roman", Georgia, serif';
  if (family === 'Courier') return '"Courier New", Courier, monospace';
  return 'Helvetica, Arial, sans-serif';
}

interface DrawStroke {
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

export function SignPdfWorkspace() {
  // Berkas & Inspeksi PDF
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspectData, setInspectData] = useState<InspectSignPdfResult | null>(null);
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [loadProgress, setLoadProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Koleksi Tanda Tangan Tersimpan
  const [savedAssets, setSavedAssets] = useState<SignatureAsset[]>([]);
  const [elements, setElements] = useState<PlacedSignElement[]>([]);
  const [selectedElId, setSelectedElId] = useState<string | null>(null);
  const [armedAsset, setArmedAsset] = useState<SignatureAsset | null>(null);

  // Modal Buat Tanda Tangan
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [creationMode, setCreationMode] = useState<SignatureCreationMode>('draw');
  const [creationCategory, setCreationCategory] = useState<SignatureCategory>('signature');
  const [inkColor, setInkColor] = useState<string>('#0F172A');
  const [penWidth, setPenWidth] = useState<number>(4.5);
  const [assetLabel, setAssetLabel] = useState<string>('');

  // Tab Gambar (Canvas Draw)
  const drawCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef<boolean>(false);
  const currentStrokeRef = useRef<DrawStroke | null>(null);
  const [strokes, setStrokes] = useState<DrawStroke[]>([]);

  // Tab Ketik (Typed Signature)
  const [typedText, setTypedText] = useState<string>('Deyafa Arsetya');
  const [typedStyle, setTypedStyle] = useState<TypedSignatureStyleId>('cursive');

  // Tab Unggah (Upload Signature Image)
  const uploadSigInputRef = useRef<HTMLInputElement>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState<boolean>(true);
  const [uploadedPreview, setUploadedPreview] = useState<{
    dataUrl: string;
    width: number;
    height: number;
  } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Viewer Zoom & Drag/Resize Interaksi Canvas
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const pageContainerRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<{
    type: 'move' | 'resize';
    elId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    lockAspect: boolean;
    aspectRatio: number;
    pageAspectRatio: number;
  } | null>(null);

  // Informasi Penandatangan & Audit Trail
  const [signerName, setSignerName] = useState<string>('');
  const [signerRole, setSignerRole] = useState<string>('');
  const [signerLocation, setSignerLocation] = useState<string>('');
  const [appendAuditPage, setAppendAuditPage] = useState<boolean>(false);
  const [outputName, setOutputName] = useState<string>('');

  // Eksekusi & Hasil
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [processError, setProcessError] = useState<string | null>(null);
  const [result, setResult] = useState<SignPdfResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);

  // Dropzone File Utama
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeUrlRef = useRef<string | null>(null);

  // Muat tanda tangan tersimpan dari localStorage saat inisialisasi
  useEffect(() => {
    void getPdfjs().catch((e) => console.warn('Preload PDFjs notice:', e));
    try {
      const raw = localStorage.getItem(SAVED_SIGNATURES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SignatureAsset[];
        if (Array.isArray(parsed)) {
          setSavedAssets(parsed.slice(0, 12));
        }
      }
    } catch {
      // Abaikan jika localStorage diblokir
    }
  }, []);

  const persistAssets = useCallback((nextAssets: SignatureAsset[]) => {
    setSavedAssets(nextAssets);
    try {
      localStorage.setItem(SAVED_SIGNATURES_STORAGE_KEY, JSON.stringify(nextAssets.slice(0, 12)));
    } catch {
      // Abaikan jika quota penuh
    }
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
      setSelectedFile(file);
      setInspectData(null);
      setElements([]);
      setSelectedElId(null);
      setArmedAsset(null);
      setActivePageNum(1);
      setIsLoadingPdf(true);
      setLoadProgress({ loaded: 0, total: 1 });
      setOutputName(`${stripPdfExtension(file.name)}-ditandatangani`);

      try {
        const inspected = await inspectPdfForSign(file, (loaded, total) => {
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

  // Paste file PDF dari clipboard (Ctrl+V) saat dropzone aktif
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (selectedFile || isModalOpen) return;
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
  }, [selectedFile, isModalOpen, handleFileLoad]);

  // Drag & drop events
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
    setElements([]);
    setSelectedElId(null);
    setArmedAsset(null);
    setLoadError(null);
    setProcessError(null);
  };

  const activePage = useMemo(() => {
    if (!inspectData) return null;
    return inspectData.pages.find((p) => p.pageNum === activePageNum) || inspectData.pages[0];
  }, [inspectData, activePageNum]);

  const activePageElements = useMemo(
    () => elements.filter((el) => el.pageNum === activePageNum),
    [elements, activePageNum]
  );

  const selectedElement = useMemo(
    () => elements.find((el) => el.id === selectedElId) || null,
    [elements, selectedElId]
  );

  // Hitung jumlah elemen per halaman untuk badge thumbnail
  const countsPerPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const el of elements) {
      map.set(el.pageNum, (map.get(el.pageNum) || 0) + 1);
    }
    return map;
  }, [elements]);

  // --- MENGGAMBAR TANDA TANGAN DI MODAL CANVAS ---
  const redrawDrawCanvas = useCallback(
    (strokeList: DrawStroke[], activeStroke?: DrawStroke | null) => {
      const canvas = drawCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const paintStroke = (s: DrawStroke) => {
        if (s.points.length === 0) return;
        ctx.save();
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = s.width * 2; // kanvas internal 2x resolusi visual
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        if (s.points.length === 1) {
          ctx.beginPath();
          ctx.arc(s.points[0].x, s.points[0].y, s.width, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.moveTo(s.points[0].x, s.points[0].y);
          for (let i = 1; i < s.points.length - 1; i++) {
            const midX = (s.points[i].x + s.points[i + 1].x) / 2;
            const midY = (s.points[i].y + s.points[i + 1].y) / 2;
            ctx.quadraticCurveTo(s.points[i].x, s.points[i].y, midX, midY);
          }
          const last = s.points[s.points.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
        ctx.restore();
      };

      for (const s of strokeList) paintStroke(s);
      if (activeStroke) paintStroke(activeStroke);
    },
    []
  );

  useEffect(() => {
    if (isModalOpen && creationMode === 'draw') {
      redrawDrawCanvas(strokes, currentStrokeRef.current);
    }
  }, [isModalOpen, creationMode, strokes, redrawDrawCanvas]);

  const getCanvasPoint = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handleDrawPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getCanvasPoint(e);
    isDrawingRef.current = true;
    const stroke: DrawStroke = {
      color: inkColor,
      width: penWidth,
      points: [pt],
    };
    currentStrokeRef.current = stroke;
    redrawDrawCanvas(strokes, stroke);
  };

  const handleDrawPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || !currentStrokeRef.current) return;
    const pt = getCanvasPoint(e);
    currentStrokeRef.current.points.push(pt);
    redrawDrawCanvas(strokes, currentStrokeRef.current);
  };

  const handleDrawPointerUp = () => {
    if (!isDrawingRef.current || !currentStrokeRef.current) return;
    isDrawingRef.current = false;
    const finished = currentStrokeRef.current;
    currentStrokeRef.current = null;
    setStrokes((prev) => [...prev, finished]);
  };

  // --- PROSES UPLOAD FOTO TANDA TANGAN ---
  useEffect(() => {
    if (!uploadedFile) {
      setUploadedPreview(null);
      return;
    }
    let cancelled = false;
    setUploadError(null);
    void imageFileToSignaturePng(uploadedFile, removeWhiteBg)
      .then((res) => {
        if (!cancelled) setUploadedPreview(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setUploadError(
            err instanceof Error ? err.message : 'Gagal memproses gambar tanda tangan.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [uploadedFile, removeWhiteBg]);

  const handleSigUploadChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) setUploadedFile(f);
  };

  // --- MENEMPATKAN ASET TANDA TANGAN KE HALAMAN ---
  const placeAssetOnPage = useCallback(
    (asset: SignatureAsset, normCenterX?: number, normCenterY?: number) => {
      if (!activePage) return;
      clearResult();
      const pageRatio = activePage.aspectRatio || 0.707;
      const assetRatio = Math.max(0.25, asset.width / Math.max(1, asset.height));

      const defaultW = asset.category === 'initial' ? 0.14 : 0.24;
      const visualW = clamp(defaultW, 0.08, 0.55);
      // Konversi rasio piksel ke koordinat ternormalisasi halaman
      const visualH = clamp((visualW * pageRatio) / assetRatio, 0.035, 0.38);

      // Beri offset bertahap bila ditempatkan lewat tombol agar tidak menumpuk persis sama
      const samePageCount = elements.filter((el) => el.pageNum === activePageNum).length;
      const stagger = (samePageCount % 5) * 0.025;

      const x =
        normCenterX !== undefined
          ? clamp(normCenterX - visualW / 2, 0.01, 0.99 - visualW)
          : clamp(0.62 - stagger * 0.5, 0.05, 0.96 - visualW);
      const y =
        normCenterY !== undefined
          ? clamp(normCenterY - visualH / 2, 0.01, 0.99 - visualH)
          : clamp(0.72 - stagger, 0.05, 0.96 - visualH);

      const newEl: PlacedSignatureElement = {
        id: createUid('placed_sig'),
        kind: 'signature',
        pageNum: activePageNum,
        assetId: asset.id,
        label: asset.label,
        dataUrl: asset.dataUrl,
        x,
        y,
        width: visualW,
        height: visualH,
        aspectRatio: assetRatio,
        opacity: 1,
      };

      setElements((prev) => [...prev, newEl]);
      setSelectedElId(newEl.id);
      setArmedAsset(null);
    },
    [activePage, activePageNum, elements, clearResult]
  );

  const handleSaveCreatedSignature = () => {
    let generated: { dataUrl: string; width: number; height: number } | null = null;
    let defaultLabel =
      creationCategory === 'initial'
        ? 'Paraf'
        : creationCategory === 'stamp'
          ? 'Stempel'
          : 'Tanda Tangan';

    if (creationMode === 'draw') {
      const canvas = drawCanvasRef.current;
      if (!canvas || strokes.length === 0) return;
      redrawDrawCanvas(strokes, null);
      generated = cropCanvasToTransparentPng(canvas, 12);
    } else if (creationMode === 'type') {
      if (!typedText.trim()) return;
      generated = renderTypedSignatureToPng(typedText, typedStyle, inkColor);
      defaultLabel = typedText.trim().slice(0, 24);
    } else if (creationMode === 'upload') {
      if (!uploadedPreview) return;
      generated = uploadedPreview;
      if (uploadedFile) {
        defaultLabel = stripPdfExtension(uploadedFile.name).slice(0, 22);
      }
    }

    if (!generated) return;

    const newAsset: SignatureAsset = {
      id: createUid('asset'),
      label: assetLabel.trim() || defaultLabel,
      category: creationCategory,
      mode: creationMode,
      dataUrl: generated.dataUrl,
      width: generated.width,
      height: generated.height,
      createdAt: Date.now(),
    };

    const nextAssets = [newAsset, ...savedAssets];
    persistAssets(nextAssets);

    // Reset modal & langsung tempatkan ke halaman aktif jika PDF sudah dimuat
    setIsModalOpen(false);
    setStrokes([]);
    setAssetLabel('');
    setUploadedFile(null);
    setUploadedPreview(null);

    if (activePage) {
      placeAssetOnPage(newAsset);
    }
  };

  const handleDeleteAsset = (assetId: string) => {
    const next = savedAssets.filter((a) => a.id !== assetId);
    persistAssets(next);
    if (armedAsset?.id === assetId) setArmedAsset(null);
  };

  const addQuickTextElement = (fieldType: 'date' | 'name' | 'title') => {
    if (!activePage) return;
    clearResult();
    let text = '';
    if (fieldType === 'date') {
      text = formatIndonesianDate('long');
    } else if (fieldType === 'name') {
      text = signerName.trim() || 'Nama Lengkap Penanda Tangan';
    } else {
      text = signerRole.trim() || 'Jabatan / Keterangan';
    }

    const samePageCount = elements.filter((el) => el.pageNum === activePageNum).length;
    const stagger = (samePageCount % 5) * 0.03;

    const newEl: PlacedSignTextElement = {
      id: createUid('sig_txt'),
      kind: 'text',
      pageNum: activePageNum,
      fieldType,
      text,
      x: clamp(0.6, 0.05, 0.65),
      y: clamp(0.84 - stagger, 0.05, 0.92),
      width: 0.3,
      height: 0.045,
      fontFamily: 'Helvetica',
      isBold: fieldType === 'name',
      fontSize: 11,
      colorHex: '#0F172A',
      opacity: 1,
    };

    setElements((prev) => [...prev, newEl]);
    setSelectedElId(newEl.id);
  };

  // --- INTERAKSI DRAG & RESIZE OVERLAY DI KANVAS PDF ---
  useEffect(() => {
    const onPointerMove = (e: globalThis.PointerEvent) => {
      const act = interactionRef.current;
      const container = pageContainerRef.current;
      if (!act || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxNorm = (e.clientX - act.startClientX) / rect.width;
      const dyNorm = (e.clientY - act.startClientY) / rect.height;

      setElements((prev) =>
        prev.map((el) => {
          if (el.id !== act.elId) return el;

          if (act.type === 'move') {
            return {
              ...el,
              x: clamp(act.origX + dxNorm, 0, 1 - el.width),
              y: clamp(act.origY + dyNorm, 0, 1 - el.height),
            };
          }

          // Resize
          const newW = clamp(act.origW + dxNorm, 0.06, 1 - act.origX);
          let newH: number;
          if (act.lockAspect) {
            newH = (newW * act.pageAspectRatio) / Math.max(0.2, act.aspectRatio);
            if (act.origY + newH > 1) {
              newH = 1 - act.origY;
            }
          } else {
            newH = clamp(act.origH + dyNorm, 0.025, 1 - act.origY);
          }

          return {
            ...el,
            width: newW,
            height: clamp(newH, 0.022, 0.8),
          };
        })
      );
    };

    const onPointerUp = () => {
      interactionRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const startOverlayInteraction = (
    e: ReactPointerEvent<HTMLDivElement>,
    el: PlacedSignElement,
    mode: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    clearResult();
    setSelectedElId(el.id);

    interactionRef.current = {
      type: mode,
      elId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.width,
      origH: el.height,
      lockAspect: el.kind === 'signature',
      aspectRatio: el.kind === 'signature' ? el.aspectRatio : 4,
      pageAspectRatio: activePage?.aspectRatio || 0.707,
    };
  };

  const handlePageCanvasClick = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!armedAsset) {
      setSelectedElId(null);
      return;
    }
    const container = pageContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const normX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const normY = (e.clientY - rect.top) / Math.max(1, rect.height);
    placeAssetOnPage(armedAsset, normX, normY);
  };

  // --- AKSI ELEMEN TERPILIH ---
  const updateSelectedElement = (updater: (el: PlacedSignElement) => PlacedSignElement) => {
    if (!selectedElId) return;
    clearResult();
    setElements((prev) => prev.map((el) => (el.id === selectedElId ? updater(el) : el)));
  };

  const handleDuplicateSelected = () => {
    if (!selectedElement) return;
    clearResult();
    const copy: PlacedSignElement = {
      ...selectedElement,
      id: createUid('dup'),
      x: clamp(selectedElement.x + 0.03, 0, 1 - selectedElement.width),
      y: clamp(selectedElement.y + 0.03, 0, 1 - selectedElement.height),
    };
    setElements((prev) => [...prev, copy]);
    setSelectedElId(copy.id);
  };

  const handleApplySelectedToAllPages = () => {
    if (!selectedElement || !inspectData) return;
    clearResult();
    const newClones: PlacedSignElement[] = [];
    for (const p of inspectData.pages) {
      if (p.pageNum === selectedElement.pageNum) continue;
      newClones.push({
        ...selectedElement,
        id: createUid(`all_p${p.pageNum}`),
        pageNum: p.pageNum,
      });
    }
    if (newClones.length > 0) {
      setElements((prev) => [...prev, ...newClones]);
    }
  };

  const handleDeleteSelected = () => {
    if (!selectedElId) return;
    clearResult();
    setElements((prev) => prev.filter((el) => el.id !== selectedElId));
    setSelectedElId(null);
  };

  // --- EKSEKUSI PENYIMPANAN PDF BERTANDA TANGAN ---
  const handleSignSubmit = async () => {
    if (!selectedFile || !inspectData) return;
    if (elements.length === 0) {
      setProcessError(
        'Tambahkan minimal satu tanda tangan, paraf, atau tanggal ke halaman PDF terlebih dahulu.'
      );
      return;
    }

    setIsProcessing(true);
    setProcessError(null);
    clearResult();

    try {
      const res = await executeSignPdf(
        selectedFile,
        elements,
        {
          signerName,
          signerRole,
          signerLocation,
          appendAuditPage,
          outputName,
        },
        inspectData.sha256Hash,
        (percent, message) => setProgress({ percent, message })
      );

      const url = URL.createObjectURL(res.blob);
      activeUrlRef.current = url;
      setResult(res);
      setResultUrl(url);
    } catch (err) {
      console.error('Error saat menandatangani PDF:', err);
      setProcessError(
        err instanceof Error ? err.message : 'Gagal menyimpan berkas PDF bertanda tangan.'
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

  const canSaveModalSignature = useMemo(() => {
    if (creationMode === 'draw') return strokes.length > 0;
    if (creationMode === 'type') return typedText.trim().length > 0;
    return uploadedPreview !== null;
  }, [creationMode, strokes.length, typedText, uploadedPreview]);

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
          <span className="font-semibold text-blue-700">Tanda Tangan PDF</span>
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
                    d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                  />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Tanda Tangan PDF
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                Gambar • Ketik • Jejak Audit SHA-256
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Buat tanda tangan elektronik, paraf, stempel transparan, dan tanggal lalu tempatkan secara presisi di halaman dokumen Anda secara 100% lokal di browser.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start md:self-auto">
            {selectedFile && (
              <button
                onClick={handleResetDocument}
                type="button"
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 rounded-xl transition-all shadow-2xs"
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
                      d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                    />
                  </svg>
                </div>

                <div className="space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                    Pilih atau Tarik Kontrak / Dokumen PDF ke Sini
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
                <div className="flex items-start gap-2.5">
                  <svg className="w-5 h-5 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  <span>{loadError}</span>
                </div>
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
              Menyiapkan Pratinjau Dokumen...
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
                  Memuat halaman {loadProgress.loaded} dari {loadProgress.total}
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
                  Berhasil Ditandatangani Secara Lokal
                </span>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 truncate">
                  {result.fileName}
                </h2>
                <p className="text-sm text-slate-500 mt-1">
                  {formatBytes(result.fileSize)} • {result.totalPages} halaman total •{' '}
                  {result.totalElementsCount} elemen diterapkan pada {result.signedPagesCount} halaman
                  {result.hasAuditPage ? ' + 1 halaman jejak audit SHA-256' : ''}
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Sidik Jari SHA-256 Dokumen Sumber
              </div>
              <div className="font-mono text-xs text-slate-700 break-all">
                {result.sha256Hash}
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
                Unduh PDF Bertanda Tangan
              </button>

              <button
                type="button"
                onClick={clearResult}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold text-sm transition-colors"
              >
                Ubah Posisi Tanda Tangan
              </button>

              <button
                type="button"
                onClick={handleResetDocument}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 text-slate-600 font-medium text-sm transition-colors"
              >
                Tanda Tangani PDF Lain
              </button>
            </div>
          </div>
        )}

        {/* STATE 4: WORKSPACE INTERAKTIF 2 KOLOM */}
        {selectedFile && inspectData && !isLoadingPdf && !result && (
          <div className="space-y-5">
            {/* Toolbar Atas: Info File, Zoom, & Navigasi Halaman */}
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                    />
                  </svg>
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate max-w-[220px] sm:max-w-xs">
                    {inspectData.fileName}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatBytes(inspectData.fileSize)} • {inspectData.totalPages} halaman
                    {inspectData.totalDetectedSigWidgets > 0 && (
                      <span className="ml-2 text-blue-700 font-medium">
                        • {inspectData.totalDetectedSigWidgets} kolom tanda tangan terdeteksi
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Zoom Selector */}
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
                    onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 transition-colors"
                    aria-label="Halaman sebelumnya"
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
                    onClick={() => setActivePageNum((p) => Math.min(inspectData.totalPages, p + 1))}
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40 transition-colors"
                    aria-label="Halaman berikutnya"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            {armedAsset && (
              <div className="bg-blue-50 border border-blue-200 rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3 text-sm text-blue-800">
                <span>
                  Mode penempatan aktif: klik pada bagian mana pun di halaman PDF untuk membubuhkan{' '}
                  <strong>{armedAsset.label}</strong>.
                </span>
                <button
                  type="button"
                  onClick={() => setArmedAsset(null)}
                  className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-white border border-blue-200 text-blue-700 hover:bg-blue-100"
                >
                  Batal
                </button>
              </div>
            )}

            <div className="flex flex-col lg:flex-row gap-6 items-start">
              {/* KOLOM KIRI: PRATINJAU HALAMAN PDF INTERAKTIF */}
              <div className="flex-1 w-full min-w-0 space-y-4">
                <div className="bg-slate-200/60 border border-slate-200 rounded-3xl p-4 sm:p-6 overflow-auto flex justify-center">
                  {activePage && (
                    <div
                      ref={pageContainerRef}
                      onPointerDown={handlePageCanvasClick}
                      style={{
                        width: `${Math.round(680 * (zoomPercent / 100))}px`,
                        aspectRatio: `${activePage.aspectRatio}`,
                      }}
                      className={`relative bg-white shadow-lg border border-slate-300 select-none shrink-0 ${
                        armedAsset ? 'cursor-crosshair' : 'cursor-default'
                      }`}
                    >
                      {/* Gambar Halaman PDF */}
                      <img
                        src={activePage.previewUrl}
                        alt={`Halaman ${activePage.pageNum}`}
                        draggable={false}
                        className="w-full h-full object-contain pointer-events-none select-none"
                      />

                      {/* Overlay Elemen Tanda Tangan / Teks */}
                      {activePageElements.map((el) => {
                        const isSelected = el.id === selectedElId;
                        return (
                          <div
                            key={el.id}
                            onPointerDown={(e) => startOverlayInteraction(e, el, 'move')}
                            style={{
                              left: `${el.x * 100}%`,
                              top: `${el.y * 100}%`,
                              width: `${el.width * 100}%`,
                              height: `${el.height * 100}%`,
                              opacity: el.opacity,
                            }}
                            className={`group absolute touch-none cursor-move transition-shadow ${
                              isSelected
                                ? 'ring-2 ring-blue-600 bg-blue-50/15 shadow-sm z-20'
                                : 'hover:ring-1 hover:ring-blue-400 z-10'
                            }`}
                          >
                            {el.kind === 'signature' ? (
                              <img
                                src={el.dataUrl}
                                alt={el.label}
                                draggable={false}
                                className="w-full h-full object-contain pointer-events-none select-none"
                              />
                            ) : (
                              <div
                                style={{
                                  fontFamily: getCssFontFamily(el.fontFamily),
                                  fontWeight: el.isBold ? 700 : 400,
                                  fontSize: `${Math.max(9, Math.round(el.fontSize * (zoomPercent / 100) * 0.92))}px`,
                                  color: el.colorHex,
                                }}
                                className="w-full h-full px-1 py-0.5 leading-tight whitespace-pre-wrap break-words pointer-events-none overflow-hidden"
                              >
                                {el.text}
                              </div>
                            )}

                            {/* Handle Resize Pojok Kanan Bawah */}
                            {isSelected && (
                              <>
                                <div
                                  onPointerDown={(e) => startOverlayInteraction(e, el, 'resize')}
                                  title="Tarik untuk ubah ukuran"
                                  className="absolute -right-2 -bottom-2 w-4 h-4 rounded-full bg-blue-600 border-2 border-white shadow cursor-nwse-resize z-30"
                                />
                                {/* Aksi Cepat Melayang */}
                                <div
                                  onPointerDown={(e) => e.stopPropagation()}
                                  className="absolute -top-9 left-0 flex items-center gap-1 bg-slate-900 text-white rounded-lg px-1.5 py-1 shadow-md text-[11px] whitespace-nowrap z-30"
                                >
                                  <button
                                    type="button"
                                    onClick={handleDuplicateSelected}
                                    className="px-1.5 py-0.5 rounded hover:bg-slate-700"
                                    title="Duplikat elemen ini"
                                  >
                                    Duplikat
                                  </button>
                                  {inspectData.totalPages > 1 && (
                                    <button
                                      type="button"
                                      onClick={handleApplySelectedToAllPages}
                                      className="px-1.5 py-0.5 rounded hover:bg-slate-700 text-blue-300"
                                      title="Salin ke seluruh halaman"
                                    >
                                      Semua Hal.
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={handleDeleteSelected}
                                    className="px-1.5 py-0.5 rounded hover:bg-rose-600 text-rose-300 hover:text-white"
                                    title="Hapus elemen"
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

                {/* Strip Thumbnail Navigasi Halaman */}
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
                            setSelectedElId(null);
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
                            <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center shadow">
                              {count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* KOLOM KANAN: PANEL TANDA TANGAN & PENGATURAN */}
              <aside className="w-full lg:w-[390px] shrink-0 space-y-4 lg:sticky lg:top-24">
                {/* 1. Koleksi Tanda Tangan & Paraf */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900">
                      1. Tanda Tangan & Paraf
                    </h2>
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-2xs transition-colors"
                    >
                      + Buat Baru
                    </button>
                  </div>

                  {savedAssets.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => setIsModalOpen(true)}
                      className="w-full border-2 border-dashed border-slate-300 hover:border-blue-500 hover:bg-blue-50/30 rounded-2xl p-5 text-center transition-all"
                    >
                      <div className="text-sm font-semibold text-slate-800">
                        Belum Ada Tanda Tangan Tersimpan
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Klik untuk menggambar dengan mouse, mengetik gaya tulisan tangan, atau mengunggah foto tanda tangan.
                      </p>
                    </button>
                  ) : (
                    <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                      {savedAssets.map((asset) => {
                        const isArmed = armedAsset?.id === asset.id;
                        return (
                          <div
                            key={asset.id}
                            className={`rounded-2xl border p-2.5 transition-all ${
                              isArmed
                                ? 'border-blue-600 bg-blue-50/50'
                                : 'border-slate-200 bg-slate-50/60 hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 mb-2">
                              <span className="text-xs font-semibold text-slate-700 truncate">
                                {asset.label}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleDeleteAsset(asset.id)}
                                className="text-slate-400 hover:text-rose-600 p-0.5"
                                title="Hapus dari koleksi"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth={2}
                                    d="M6 18L18 6M6 6l12 12"
                                  />
                                </svg>
                              </button>
                            </div>
                            <div className="h-14 bg-white rounded-xl border border-slate-200/80 flex items-center justify-center p-2 mb-2">
                              <img
                                src={asset.dataUrl}
                                alt={asset.label}
                                className="max-h-full max-w-full object-contain"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => placeAssetOnPage(asset)}
                                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-500 hover:text-blue-700 text-xs font-semibold text-slate-700 transition-colors"
                              >
                                Taruh Langsung
                              </button>
                              <button
                                type="button"
                                onClick={() => setArmedAsset(isArmed ? null : asset)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                  isArmed
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                                }`}
                              >
                                {isArmed ? 'Klik Halaman...' : 'Pilih Posisi'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Tambah Elemen Pendukung Cepat */}
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-xs font-semibold text-slate-500 mb-2">
                      Sisipkan Kelengkapan Teks Cepat
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => addQuickTextElement('date')}
                        className="px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                      >
                        + Tanggal
                      </button>
                      <button
                        type="button"
                        onClick={() => addQuickTextElement('name')}
                        className="px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                      >
                        + Nama
                      </button>
                      <button
                        type="button"
                        onClick={() => addQuickTextElement('title')}
                        className="px-2.5 py-2 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors"
                      >
                        + Jabatan
                      </button>
                    </div>
                  </div>
                </div>

                {/* 2. Properti Elemen Terpilih */}
                {selectedElement && (
                  <div className="bg-white border border-blue-200 rounded-3xl p-5 shadow-2xs space-y-3.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-slate-900">
                        Pengaturan Elemen Terpilih
                      </h3>
                      <button
                        type="button"
                        onClick={handleDeleteSelected}
                        className="text-xs font-semibold text-rose-600 hover:underline"
                      >
                        Hapus
                      </button>
                    </div>

                    {selectedElement.kind === 'text' && (
                      <>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            Isi Teks
                          </label>
                          <input
                            type="text"
                            value={selectedElement.text}
                            onChange={(e) =>
                              updateSelectedElement((el) =>
                                el.kind === 'text' ? { ...el, text: e.target.value } : el
                              )
                            }
                            className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-600 mb-1">
                              Ukuran ({selectedElement.fontSize} pt)
                            </label>
                            <input
                              type="range"
                              min={8}
                              max={28}
                              value={selectedElement.fontSize}
                              onChange={(e) =>
                                updateSelectedElement((el) =>
                                  el.kind === 'text'
                                    ? { ...el, fontSize: Number(e.target.value) }
                                    : el
                                )
                              }
                              className="w-full accent-blue-600"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-600 mb-1">
                              Gaya Tebal
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updateSelectedElement((el) =>
                                  el.kind === 'text' ? { ...el, isBold: !el.isBold } : el
                                )
                              }
                              className={`w-full py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                                selectedElement.isBold
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-slate-700 border-slate-300'
                              }`}
                            >
                              {selectedElement.isBold ? 'Bold Aktif' : 'Normal'}
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-600">Warna:</span>
                          {INK_COLORS.map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              onClick={() =>
                                updateSelectedElement((el) =>
                                  el.kind === 'text' ? { ...el, colorHex: c.hex } : el
                                )
                              }
                              title={c.label}
                              className={`w-6 h-6 rounded-full border-2 ${
                                selectedElement.colorHex === c.hex
                                  ? 'border-blue-600 scale-110'
                                  : 'border-white shadow'
                              }`}
                              style={{ backgroundColor: c.hex }}
                            />
                          ))}
                        </div>
                      </>
                    )}

                    <div>
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-600 mb-1">
                        <span>Transparansi Tinta</span>
                        <span>{Math.round(selectedElement.opacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={Math.round(selectedElement.opacity * 100)}
                        onChange={(e) =>
                          updateSelectedElement((el) => ({
                            ...el,
                            opacity: Number(e.target.value) / 100,
                          }))
                        }
                        className="w-full accent-blue-600"
                      />
                    </div>

                    {inspectData.totalPages > 1 && (
                      <button
                        type="button"
                        onClick={handleApplySelectedToAllPages}
                        className="w-full py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition-colors"
                      >
                        Terapkan Elemen Ini ke Semua Halaman ({inspectData.totalPages})
                      </button>
                    )}
                  </div>
                )}

                {/* 3. Info Penandatangan & Jejak Audit + Simpan */}
                <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                  <h2 className="text-sm font-bold text-slate-900">
                    2. Detail & Simpan Dokumen
                  </h2>

                  <div className="space-y-2.5">
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">
                        Nama Penanda Tangan (Metadata Audit)
                      </label>
                      <input
                        type="text"
                        placeholder="Misal: Deyafa Arsetya"
                        value={signerName}
                        onChange={(e) => setSignerName(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Jabatan (Opsional)
                        </label>
                        <input
                          type="text"
                          placeholder="Direktur / Staf"
                          value={signerRole}
                          onChange={(e) => setSignerRole(e.target.value)}
                          className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-600 mb-1">
                          Lokasi (Opsional)
                        </label>
                        <input
                          type="text"
                          placeholder="Jakarta, ID"
                          value={signerLocation}
                          onChange={(e) => setSignerLocation(e.target.value)}
                          className="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={appendAuditPage}
                        onChange={(e) => setAppendAuditPage(e.target.checked)}
                        className="mt-0.5 w-4 h-4 rounded accent-blue-600"
                      />
                      <div className="text-xs leading-relaxed">
                        <span className="font-semibold text-slate-800 block">
                          Lampirkan Lembar Jejak Audit SHA-256 (+1 Hal.)
                        </span>
                        <span className="text-slate-500">
                          Menambahkan halaman sertifikat berisi sidik jari SHA-256 dokumen asli & catatan waktu tanda tangan.
                        </span>
                      </div>
                    </label>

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
                  </div>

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
                    disabled={isProcessing || elements.length === 0}
                    onClick={handleSignSubmit}
                    className="w-full py-3.5 px-5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold text-sm shadow-sm transition-colors flex items-center justify-center gap-2"
                  >
                    {isProcessing
                      ? 'Menyimpan Dokumen...'
                      : `Simpan PDF Bertanda Tangan (${elements.length})`}
                  </button>
                </div>
              </aside>
            </div>
          </div>
        )}
      </main>

      {/* MODAL PEMBUAT TANDA TANGAN / PARAF */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-3xl w-full max-w-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">
                  Buat Tanda Tangan / Paraf Baru
                </h3>
                <p className="text-xs text-slate-500">
                  Otomatis dipangkas dengan latar transparan agar menyatu rapi di atas dokumen.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Pilihan Tab Mode & Kategori */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                  {(
                    [
                      { id: 'draw', label: 'Gambar Bebas' },
                      { id: 'type', label: 'Ketik Nama' },
                      { id: 'upload', label: 'Unggah Foto' },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setCreationMode(t.id)}
                      className={`px-3.5 py-1.5 rounded-lg transition-all ${
                        creationMode === t.id
                          ? 'bg-white text-blue-700 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                  {(
                    [
                      { id: 'signature', label: 'Tanda Tangan' },
                      { id: 'initial', label: 'Paraf' },
                      { id: 'stamp', label: 'Stempel' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setCreationCategory(c.id)}
                      className={`px-3 py-1.5 rounded-lg transition-all ${
                        creationCategory === c.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* TAB 1: GAMBAR BEBAS */}
              {creationMode === 'draw' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-600">Warna Tinta:</span>
                      {INK_COLORS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => setInkColor(c.hex)}
                          title={c.label}
                          className={`w-6 h-6 rounded-full border-2 transition-transform ${
                            inkColor === c.hex ? 'border-blue-600 scale-110' : 'border-white shadow'
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-600">Ketebalan:</span>
                      {[
                        { label: 'Tipis', val: 3 },
                        { label: 'Sedang', val: 4.5 },
                        { label: 'Tebal', val: 7 },
                      ].map((w) => (
                        <button
                          key={w.label}
                          type="button"
                          onClick={() => setPenWidth(w.val)}
                          className={`px-2.5 py-1 rounded-lg border font-semibold ${
                            penWidth === w.val
                              ? 'bg-blue-50 border-blue-500 text-blue-700'
                              : 'bg-white border-slate-200 text-slate-600'
                          }`}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="relative rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50/70 overflow-hidden">
                    <canvas
                      ref={drawCanvasRef}
                      width={960}
                      height={320}
                      onPointerDown={handleDrawPointerDown}
                      onPointerMove={handleDrawPointerMove}
                      onPointerUp={handleDrawPointerUp}
                      className="w-full h-52 cursor-crosshair touch-none block"
                    />
                    {strokes.length === 0 && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
                        Goreskan tanda tangan atau paraf Anda di sini
                      </div>
                    )}
                    <div className="pointer-events-none absolute left-8 right-8 bottom-8 border-b border-slate-300/80" />
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={strokes.length === 0}
                      onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Urungkan Goresan
                    </button>
                    <button
                      type="button"
                      disabled={strokes.length === 0}
                      onClick={() => setStrokes([])}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                    >
                      Bersihkan Kanvas
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: KETIK NAMA */}
              {creationMode === 'type' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row gap-3">
                    <input
                      type="text"
                      value={typedText}
                      onChange={(e) => setTypedText(e.target.value)}
                      placeholder="Ketik nama lengkap atau inisial..."
                      className="flex-1 px-4 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      {INK_COLORS.map((c) => (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() => setInkColor(c.hex)}
                          className={`w-7 h-7 rounded-full border-2 ${
                            inkColor === c.hex ? 'border-blue-600 scale-110' : 'border-white shadow'
                          }`}
                          style={{ backgroundColor: c.hex }}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {TYPED_SIGNATURE_STYLES.map((style) => {
                      const active = typedStyle === style.id;
                      const previewFont =
                        style.id === 'cursive'
                          ? '"Brush Script MT", "Segoe Script", cursive'
                          : style.id === 'formal'
                            ? 'Georgia, "Palatino Linotype", serif'
                            : style.id === 'modern'
                              ? '"Trebuchet MS", sans-serif'
                              : '"Times New Roman", serif';
                      return (
                        <button
                          key={style.id}
                          type="button"
                          onClick={() => setTypedStyle(style.id)}
                          className={`p-4 rounded-2xl border text-left transition-all ${
                            active
                              ? 'border-blue-600 bg-blue-50/40 ring-2 ring-blue-500/20'
                              : 'border-slate-200 hover:border-slate-300 bg-white'
                          }`}
                        >
                          <div className="text-[11px] font-semibold text-slate-500 mb-1.5">
                            {style.label}
                          </div>
                          <div
                            className="text-2xl truncate py-1"
                            style={{
                              fontFamily: previewFont,
                              fontStyle: style.id === 'bold-serif' ? 'normal' : 'italic',
                              fontWeight: style.id === 'bold-serif' ? 700 : 500,
                              color: inkColor,
                            }}
                          >
                            {typedText.trim() || 'Tanda Tangan'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 3: UNGGAH FOTO */}
              {creationMode === 'upload' && (
                <div className="space-y-4">
                  <input
                    ref={uploadSigInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={handleSigUploadChange}
                  />

                  <label className="flex items-center gap-2.5 p-3 rounded-xl bg-blue-50/60 border border-blue-200/80 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={removeWhiteBg}
                      onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>
                      <strong>Hapus Latar Putih Kertas Otomatis</strong> — ubah foto tanda tangan di kertas putih menjadi PNG transparan.
                    </span>
                  </label>

                  <div
                    onClick={() => uploadSigInputRef.current?.click()}
                    className="border-2 border-dashed border-slate-300 hover:border-blue-500 rounded-2xl p-6 text-center cursor-pointer bg-slate-50/60 transition-colors"
                  >
                    {uploadedPreview ? (
                      <div className="space-y-2">
                        <img
                          src={uploadedPreview.dataUrl}
                          alt="Pratinjau tanda tangan"
                          className="max-h-36 mx-auto object-contain"
                        />
                        <p className="text-xs text-blue-700 font-semibold">
                          Klik untuk ganti gambar ({uploadedFile?.name})
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-slate-800">
                          Pilih Gambar Tanda Tangan atau Stempel (PNG / JPG / WebP)
                        </p>
                        <p className="text-xs text-slate-500">
                          Ideal untuk hasil pindaian tanda tangan di atas kertas putih polos.
                        </p>
                      </div>
                    )}
                  </div>

                  {uploadError && (
                    <div className="text-xs text-rose-600 font-medium">{uploadError}</div>
                  )}
                </div>
              )}

              {/* Footer Modal */}
              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                <input
                  type="text"
                  value={assetLabel}
                  onChange={(e) => setAssetLabel(e.target.value)}
                  placeholder="Nama label koleksi (opsional, misal: TTD Resmi)"
                  className="flex-1 px-3.5 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:border-blue-600"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={!canSaveModalSignature}
                    onClick={handleSaveCreatedSignature}
                    className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white text-xs font-bold shadow-sm transition-colors"
                  >
                    Simpan & Tempatkan
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
