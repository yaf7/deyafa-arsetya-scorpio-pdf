import type { Metadata } from 'next';
import { OcrPdfWorkspace } from '@/app/components/OcrPdfWorkspace';

export const metadata: Metadata = {
  title: 'OCR PDF — Kenali Teks Dokumen Scan, Searchable PDF & Word | Deyafa Arsetya ScorpioPDF',
  description:
    'Kenali dan ekstrak teks dari berkas PDF hasil pindaian scan atau foto kamera secara otomatis dengan Tesseract WebAssembly. Jadikan PDF searchable (Ctrl+F) atau ekspor ke Microsoft Word (.docx) dan teks (.txt). 100% lokal & privat di peramban Anda.',
};

export default function OcrPdfPage() {
  return <OcrPdfWorkspace />;
}
