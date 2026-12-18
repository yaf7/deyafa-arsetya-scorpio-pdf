'use client';

import Link from 'next/link';
import {
  ChangeEvent,
  DragEvent,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ComparedPageItem,
  ComparePdfResult,
  executeComparePdf,
  exportComparisonReportPdf,
  formatBytes,
  VisualSensitivity,
} from '@/app/lib/compare-pdf';
import { Navbar } from './Navbar';

type CompareViewMode = 'side-by-side' | 'visual-diff' | 'text-diff';

export function ComparePdfWorkspace() {
  // Dua berkas input
  const [fileA, setFileA] = useState<File | null>(null);
  const [fileB, setFileB] = useState<File | null>(null);
  const [dragTarget, setDragTarget] = useState<'A' | 'B' | null>(null);
  const inputARef = useRef<HTMLInputElement>(null);
  const inputBRef = useRef<HTMLInputElement>(null);

  // Opsi Perbandingan
  const [ignoreWhitespace, setIgnoreWhitespace] = useState<boolean>(true);
  const [ignoreCase, setIgnoreCase] = useState<boolean>(false);
  const [sensitivity, setSensitivity] = useState<VisualSensitivity>('medium');

  // Status Proses & Hasil
  const [isComparing, setIsComparing] = useState<boolean>(false);
  const [progress, setProgress] = useState<{ percent: number; message: string } | null>(null);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [result, setResult] = useState<ComparePdfResult | null>(null);

  // Navigasi & Mode Tampilan Hasil
  const [activePageNum, setActivePageNum] = useState<number>(1);
  const [viewMode, setViewMode] = useState<CompareViewMode>('side-by-side');
  const [onlyShowChangedLines, setOnlyShowChangedLines] = useState<boolean>(false);
  const [splitSliderPercent, setSplitSliderPercent] = useState<number>(50);
  const [visualDisplaySubMode, setVisualDisplaySubMode] = useState<'diff-map' | 'split-curtain'>('diff-map');
  const [isExportingReport, setIsExportingReport] = useState<boolean>(false);

  const validateAndAssignFile = useCallback((slot: 'A' | 'B', file: File) => {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setCompareError(`"${file.name}" bukan berkas PDF (.pdf) yang valid.`);
      return;
    }
    setCompareError(null);
    setResult(null);
    if (slot === 'A') {
      setFileA(file);
    } else {
      setFileB(file);
    }
  }, []);

  const handleFileInput = (slot: 'A' | 'B') => (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) validateAndAssignFile(slot, f);
  };

  const handleDropSlot = (slot: 'A' | 'B') => (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragTarget(null);
    const f = e.dataTransfer.files?.[0];
    if (f) validateAndAssignFile(slot, f);
  };

  const handleSwapFiles = () => {
    const prevA = fileA;
    const prevB = fileB;
    setFileA(prevB);
    setFileB(prevA);
    setResult(null);
    setCompareError(null);
  };

  const handleStartCompare = async () => {
    if (!fileA || !fileB) {
      setCompareError('Unggah Dokumen Asli (v1) dan Dokumen Revisi (v2) terlebih dahulu.');
      return;
    }

    setIsComparing(true);
    setCompareError(null);
    setResult(null);

    try {
      const res = await executeComparePdf(
        fileA,
        fileB,
        {
          ignoreWhitespace,
          ignoreCase,
          sensitivity,
        },
        (percent, message) => setProgress({ percent, message })
      );
      setResult(res);
      const firstChanged = res.pages.find((p) => p.status !== 'identical');
      setActivePageNum(firstChanged ? firstChanged.pageNum : 1);
    } catch (err) {
      console.error('Error saat membandingkan PDF:', err);
      setCompareError(
        err instanceof Error ? err.message : 'Gagal menganalisis perbandingan kedua PDF.'
      );
    } finally {
      setIsComparing(false);
      setProgress(null);
    }
  };

  const handleDownloadReport = async () => {
    if (!result) return;
    setIsExportingReport(true);
    try {
      const { blob, fileName } = await exportComparisonReportPdf(result);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setCompareError(
        err instanceof Error ? err.message : 'Gagal mengekspor laporan PDF.'
      );
    } finally {
      setIsExportingReport(false);
    }
  };

  const handleResetAll = () => {
    setFileA(null);
    setFileB(null);
    setResult(null);
    setCompareError(null);
    setActivePageNum(1);
  };

  const activePage: ComparedPageItem | null = useMemo(() => {
    if (!result) return null;
    return result.pages.find((p) => p.pageNum === activePageNum) || result.pages[0] || null;
  }, [result, activePageNum]);

  const nextChangedPage = useMemo(() => {
    if (!result) return null;
    return (
      result.pages.find((p) => p.pageNum > activePageNum && p.status !== 'identical') ||
      result.pages.find((p) => p.status !== 'identical' && p.pageNum !== activePageNum) ||
      null
    );
  }, [result, activePageNum]);

  const visibleLineDiffs = useMemo(() => {
    if (!activePage) return [];
    if (!onlyShowChangedLines) return activePage.lineDiffs;
    return activePage.lineDiffs.filter((d) => d.type !== 'equal');
  }, [activePage, onlyShowChangedLines]);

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
          <span className="font-semibold text-blue-700">Bandingkan PDF</span>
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
                    d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                  />
                </svg>
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
                Bandingkan PDF
              </h1>
              <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/60">
                Diff Teks & Piksel Visual • 100% Privat
              </span>
            </div>
            <p className="text-slate-600 text-sm sm:text-base max-w-2xl">
              Sandangkan dua versi kontrak atau laporan PDF sekaligus untuk mendeteksi setiap perubahan kata, kalimat, maupun pergeseran piksel gambar secara otomatis di browser.
            </p>
          </div>

          {result && (
            <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
              <button
                type="button"
                disabled={isExportingReport}
                onClick={handleDownloadReport}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white text-sm font-semibold shadow-sm transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                  />
                </svg>
                {isExportingReport ? 'Menyusun Laporan...' : 'Unduh Laporan PDF'}
              </button>
              <button
                type="button"
                onClick={handleResetAll}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 hover:text-rose-600 text-slate-700 text-sm font-medium transition-colors"
              >
                Bandingkan File Lain
              </button>
            </div>
          )}
        </div>

        {/* STATE 1: DUAL UPLOAD DROPZONE */}
        {!result && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 relative">
              {/* Slot A: Dokumen Asli */}
              <div
                onDragEnter={(e) => {
                  e.preventDefault();
                  setDragTarget('A');
                }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={() => setDragTarget(null)}
                onDrop={handleDropSlot('A')}
                onClick={() => inputARef.current?.click()}
                className={`border-2 border-dashed rounded-3xl p-8 text-center cursor-pointer transition-all bg-white ${
                  dragTarget === 'A'
                    ? 'border-blue-600 bg-blue-50/40 ring-4 ring-blue-500/10'
                    : fileA
                      ? 'border-blue-500 bg-blue-50/20 shadow-sm'
                      : 'border-slate-300 hover:border-blue-500 hover:bg-slate-50/50 shadow-sm'
                }`}
              >
                <input
                  ref={inputARef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={handleFileInput('A')}
                />
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700 mb-3">
                  Dokumen 1 — Versi Asli (v1)
                </span>

                {fileA ? (
                  <div className="space-y-1.5">
                    <div className="text-base font-bold text-slate-900 break-all">
                      {fileA.name}
                    </div>
                    <div className="text-xs text-slate-500">{formatBytes(fileA.size)}</div>
                    <div className="pt-2">
                      <span className="text-xs font-semibold text-blue-700 hover:underline">
                        Klik untuk ganti berkas v1
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-slate-900">
                      Pilih atau Tarik PDF Asli ke Sini
                    </h3>
                    <p className="text-xs text-slate-500">
                      Dokumen rujukan awal sebelum ada revisi.
                    </p>
                  </div>
                )}
              </div>

              {/* Slot B: Dokumen Revisi */}
              <div
                onDragEnter={(e) => {
                  e.preventDefault();
                  setDragTarget('B');
                }}
                onDragOver={(e) => e.preventDefault()}
                onDragLeave={() => setDragTarget(null)}
                onDrop={handleDropSlot('B')}
                onClick={() => inputBRef.current?.click()}
                className={`border-2 border-dashed rounded-3xl p-8 text-center cursor-pointer transition-all bg-white ${
                  dragTarget === 'B'
                    ? 'border-emerald-600 bg-emerald-50/40 ring-4 ring-emerald-500/10'
                    : fileB
                      ? 'border-emerald-500 bg-emerald-50/20 shadow-sm'
                      : 'border-slate-300 hover:border-emerald-500 hover:bg-slate-50/50 shadow-sm'
                }`}
              >
                <input
                  ref={inputBRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={handleFileInput('B')}
                />
                <span className="inline-block px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700 mb-3">
                  Dokumen 2 — Versi Revisi (v2)
                </span>

                {fileB ? (
                  <div className="space-y-1.5">
                    <div className="text-base font-bold text-slate-900 break-all">
                      {fileB.name}
                    </div>
                    <div className="text-xs text-slate-500">{formatBytes(fileB.size)}</div>
                    <div className="pt-2">
                      <span className="text-xs font-semibold text-emerald-700 hover:underline">
                        Klik untuk ganti berkas v2
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-slate-900">
                      Pilih atau Tarik PDF Revisi ke Sini
                    </h3>
                    <p className="text-xs text-slate-500">
                      Dokumen terbaru yang ingin diperiksa perubahannya.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Panel Pengaturan & Tombol Bandingkan */}
            <div className="bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-700">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignoreWhitespace}
                    onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Abaikan spasi berlebih</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ignoreCase}
                    onChange={(e) => setIgnoreCase(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-600"
                  />
                  <span>Abaikan kapital/kecil</span>
                </label>

                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Sensitivitas Piksel:</span>
                  <div className="inline-flex bg-slate-100 rounded-xl p-0.5">
                    {(
                      [
                        { id: 'high', label: 'Tinggi' },
                        { id: 'medium', label: 'Sedang' },
                        { id: 'low', label: 'Toleran' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSensitivity(s.id)}
                        className={`px-2.5 py-1 rounded-lg font-semibold transition-all ${
                          sensitivity === s.id
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {(fileA || fileB) && (
                  <button
                    type="button"
                    onClick={handleSwapFiles}
                    className="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition-colors"
                  >
                    ⇄ Tukar v1 / v2
                  </button>
                )}

                <button
                  type="button"
                  disabled={!fileA || !fileB || isComparing}
                  onClick={handleStartCompare}
                  className="px-6 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-sm font-bold shadow-sm transition-colors"
                >
                  {isComparing ? 'Menganalisis Perbedaan...' : 'Bandingkan Kedua PDF'}
                </button>
              </div>
            </div>

            {isComparing && progress && (
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2 shadow-2xs">
                <div className="flex justify-between text-xs font-semibold text-slate-700">
                  <span>{progress.message}</span>
                  <span>{progress.percent}%</span>
                </div>
                <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-200"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {compareError && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>{compareError}</span>
                {compareError.toLowerCase().includes('kata sandi') && (
                  <Link
                    href="/unlock-pdf"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700"
                  >
                    Buka Kunci PDF →
                  </Link>
                )}
              </div>
            )}
          </div>
        )}

        {/* STATE 2: HASIL ANALISIS INTERAKTIF */}
        {result && activePage && (
          <div className="space-y-5">
            {/* Ringkasan Statistik */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Kesamaan Visual</div>
                <div className="text-2xl font-extrabold text-blue-700 mt-1">
                  {result.overallVisualSimilarityPercent}%
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                  {result.identicalPagesCount} halaman identik
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Halaman Berubah</div>
                <div className="text-2xl font-extrabold text-rose-600 mt-1">
                  {result.changedPagesCount} / {result.totalComparedPages}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  v1: {result.pagesACount} hal. vs v2: {result.pagesBCount} hal.
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Baris Ditambah / Diubah</div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                  +{result.totalAddedLines + result.totalModifiedLines}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {result.totalAddedLines} baru, {result.totalModifiedLines} suntingan
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Baris Dihapus</div>
                <div className="text-2xl font-extrabold text-amber-700 mt-1">
                  -{result.totalRemovedLines}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                  Dibandingkan secara lokal
                </div>
              </div>
            </div>

            {/* Toolbar Mode Tampilan & Navigasi Halaman */}
            <div className="bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                {(
                  [
                    { id: 'side-by-side', label: 'Berdampingan (v1 vs v2)' },
                    { id: 'visual-diff', label: 'Sorotan Piksel Visual' },
                    { id: 'text-diff', label: 'Perbandingan Teks' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setViewMode(tab.id)}
                    className={`px-3.5 py-1.5 rounded-lg transition-all ${
                      viewMode === tab.id
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {nextChangedPage && (
                  <button
                    type="button"
                    onClick={() => setActivePageNum(nextChangedPage.pageNum)}
                    className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-colors"
                  >
                    Ke Perubahan (Hal. {nextChangedPage.pageNum}) →
                  </button>
                )}

                <div className="inline-flex items-center gap-1.5 bg-slate-100 rounded-xl px-2 py-1">
                  <button
                    type="button"
                    disabled={activePageNum <= 1}
                    onClick={() => setActivePageNum((p) => Math.max(1, p - 1))}
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                    </svg>
                  </button>
                  <span className="text-xs font-semibold text-slate-700 px-1.5">
                    Hal. {activePageNum} / {result.totalComparedPages}
                  </span>
                  <button
                    type="button"
                    disabled={activePageNum >= result.totalComparedPages}
                    onClick={() =>
                      setActivePageNum((p) => Math.min(result.totalComparedPages, p + 1))
                    }
                    className="p-1 rounded-lg text-slate-600 hover:bg-white disabled:opacity-40"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            {/* Strip Navigasi Status Per Halaman */}
            {result.totalComparedPages > 1 && (
              <div className="bg-white border border-slate-200 rounded-2xl p-2.5 flex items-center gap-2 overflow-x-auto">
                {result.pages.map((p) => {
                  const isActive = p.pageNum === activePageNum;
                  const badgeColor =
                    p.status === 'identical'
                      ? 'bg-emerald-500'
                      : p.status === 'added-page'
                        ? 'bg-blue-600'
                        : 'bg-rose-600';
                  return (
                    <button
                      key={p.pageNum}
                      type="button"
                      onClick={() => setActivePageNum(p.pageNum)}
                      className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-all ${
                        isActive
                          ? 'border-blue-600 bg-blue-50 text-blue-800 ring-2 ring-blue-500/20'
                          : 'border-slate-200 text-slate-600 hover:border-slate-300'
                      }`}
                    >
                      <span className={`w-2 h-2 rounded-full ${badgeColor}`} />
                      <span>Hal. {p.pageNum}</span>
                      {p.status === 'changed' && (
                        <span className="text-[10px] text-rose-600">
                          ({p.visualDiffPercent}%)
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* VIEW 1: BERDAMPINGAN (SIDE-BY-SIDE) */}
            {viewMode === 'side-by-side' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="bg-white border border-slate-200 rounded-3xl p-4 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-bold truncate max-w-[75%]">
                      v1 Asli: {result.fileAName}
                    </span>
                    <span className="text-slate-500 font-semibold">Hal. {activePage.pageNum}</span>
                  </div>
                  <div className="bg-slate-100 rounded-2xl p-3 flex justify-center min-h-[380px]">
                    {activePage.previewAUrl ? (
                      <img
                        src={activePage.previewAUrl}
                        alt={`Asli Hal ${activePage.pageNum}`}
                        className="max-w-full h-auto rounded-lg shadow border border-slate-200"
                      />
                    ) : (
                      <div className="self-center text-sm text-slate-500 font-medium">
                        Halaman ini belum ada pada Dokumen Asli (halaman baru di v2).
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-3xl p-4 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between text-xs">
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 font-bold truncate max-w-[75%]">
                      v2 Revisi: {result.fileBName}
                    </span>
                    <span className="text-slate-500 font-semibold">Hal. {activePage.pageNum}</span>
                  </div>
                  <div className="bg-slate-100 rounded-2xl p-3 flex justify-center min-h-[380px]">
                    {activePage.previewBUrl ? (
                      <img
                        src={activePage.previewBUrl}
                        alt={`Revisi Hal ${activePage.pageNum}`}
                        className="max-w-full h-auto rounded-lg shadow border border-slate-200"
                      />
                    ) : (
                      <div className="self-center text-sm text-rose-600 font-medium">
                        Halaman ini telah dihapus pada Dokumen Revisi.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* VIEW 2: SOROTAN PIKSEL VISUAL & SPLIT CURTAIN */}
            {viewMode === 'visual-diff' && (
              <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="font-bold text-slate-800">Legenda Piksel:</span>
                    <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                      <span className="w-3 h-3 rounded-xs bg-emerald-500" /> Ditambahkan di v2
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-rose-700 font-medium">
                      <span className="w-3 h-3 rounded-xs bg-rose-600" /> Dihapus dari v1
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-fuchsia-700 font-medium">
                      <span className="w-3 h-3 rounded-xs bg-fuchsia-600" /> Pergeseran / Warna
                    </span>
                  </div>

                  {activePage.previewAUrl && activePage.previewBUrl && (
                    <div className="inline-flex bg-slate-100 p-1 rounded-xl text-xs font-semibold">
                      <button
                        type="button"
                        onClick={() => setVisualDisplaySubMode('diff-map')}
                        className={`px-3 py-1 rounded-lg ${
                          visualDisplaySubMode === 'diff-map'
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Peta Sorotan Piksel
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisualDisplaySubMode('split-curtain')}
                        className={`px-3 py-1 rounded-lg ${
                          visualDisplaySubMode === 'split-curtain'
                            ? 'bg-white text-blue-700 shadow-2xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Tirai Geser v1 ↔ v2
                      </button>
                    </div>
                  )}
                </div>

                {visualDisplaySubMode === 'split-curtain' &&
                activePage.previewAUrl &&
                activePage.previewBUrl ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-3 text-xs font-semibold text-slate-600 max-w-md mx-auto">
                      <span>v1 Asli</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={splitSliderPercent}
                        onChange={(e) => setSplitSliderPercent(Number(e.target.value))}
                        className="flex-1 accent-blue-600"
                      />
                      <span>v2 Revisi</span>
                    </div>
                    <div className="bg-slate-100 rounded-2xl p-4 flex justify-center">
                      <div
                        className="relative max-w-2xl w-full shadow-lg border border-slate-300 bg-white overflow-hidden"
                        style={{ aspectRatio: `${activePage.aspectRatio}` }}
                      >
                        <img
                          src={activePage.previewBUrl}
                          alt="Versi B"
                          className="absolute inset-0 w-full h-full object-contain"
                        />
                        <div
                          className="absolute inset-0 overflow-hidden"
                          style={{ clipPath: `inset(0 ${100 - splitSliderPercent}% 0 0)` }}
                        >
                          <img
                            src={activePage.previewAUrl}
                            alt="Versi A"
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div
                          className="absolute top-0 bottom-0 w-0.5 bg-blue-600 shadow pointer-events-none"
                          style={{ left: `${splitSliderPercent}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-slate-100 rounded-2xl p-4 flex justify-center">
                    {activePage.visualDiffUrl ? (
                      <img
                        src={activePage.visualDiffUrl}
                        alt={`Diff Piksel Hal ${activePage.pageNum}`}
                        className="max-w-2xl w-full h-auto rounded-lg shadow-md border border-slate-300"
                      />
                    ) : (
                      <div className="py-16 text-sm text-slate-500">
                        Halaman ini hanya ada di satu versi sehingga tidak memiliki overlay piksel berpasangan.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* VIEW 3: PERBANDINGAN TEKS DETAIL */}
            {viewMode === 'text-diff' && (
              <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-2xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Perbedaan Teks — Halaman {activePage.pageNum}
                    </h3>
                    <p className="text-xs text-slate-500">
                      +{activePage.addedLinesCount} baris baru • -{activePage.removedLinesCount} dihapus • ~{activePage.modifiedLinesCount} diubah kata
                    </p>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={onlyShowChangedLines}
                      onChange={(e) => setOnlyShowChangedLines(e.target.checked)}
                      className="w-4 h-4 rounded accent-blue-600"
                    />
                    <span>Hanya tampilkan baris yang berubah</span>
                  </label>
                </div>

                {visibleLineDiffs.length === 0 ? (
                  <div className="p-8 text-center rounded-2xl bg-slate-50 border border-slate-200 text-sm text-slate-500">
                    {onlyShowChangedLines
                      ? 'Tidak ada perbedaan teks pada halaman ini.'
                      : 'Tidak ada teks terdeteksi pada halaman ini (dokumen mungkin berupa gambar pindaian). Gunakan tab Sorotan Piksel Visual.'}
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden text-sm">
                    {visibleLineDiffs.map((item) => {
                      if (item.type === 'equal') {
                        return (
                          <div key={item.id} className="px-4 py-2 text-slate-600 bg-white">
                            <span className="inline-block w-5 text-slate-300 select-none">=</span>
                            {item.lineB}
                          </div>
                        );
                      }
                      if (item.type === 'removed') {
                        return (
                          <div
                            key={item.id}
                            className="px-4 py-2 bg-rose-50/80 text-rose-900 line-through decoration-rose-400"
                          >
                            <span className="inline-block w-5 font-bold text-rose-600 no-underline">
                              -
                            </span>
                            {item.lineA}
                          </div>
                        );
                      }
                      if (item.type === 'added') {
                        return (
                          <div key={item.id} className="px-4 py-2 bg-emerald-50/80 text-emerald-900">
                            <span className="inline-block w-5 font-bold text-emerald-600">+</span>
                            {item.lineB}
                          </div>
                        );
                      }
                      return (
                        <div key={item.id} className="px-4 py-2.5 bg-amber-50/40 text-slate-800">
                          <span className="inline-block w-5 font-bold text-amber-600">~</span>
                          {item.wordTokens?.map((tok, tIdx) => {
                            if (tok.type === 'removed') {
                              return (
                                <span
                                  key={tIdx}
                                  className="bg-rose-100 text-rose-800 line-through px-0.5 rounded"
                                >
                                  {tok.text}
                                </span>
                              );
                            }
                            if (tok.type === 'added') {
                              return (
                                <span
                                  key={tIdx}
                                  className="bg-emerald-100 text-emerald-900 font-semibold px-0.5 rounded"
                                >
                                  {tok.text}
                                </span>
                              );
                            }
                            return <span key={tIdx}>{tok.text}</span>;
                          })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
