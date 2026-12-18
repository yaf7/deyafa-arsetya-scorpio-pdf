import type { Metadata } from 'next';
import { PdfFormsWorkspace } from '@/app/components/PdfFormsWorkspace';

export const metadata: Metadata = {
  title: 'Formulir PDF — Isi & Buat Kolom Formulir PDF Interaktif | Deyafa Arsetya ScorpioPDF',
  description:
    'Isi formulir PDF yang sudah ada atau buat dan tambahkan kolom teks, paragraf, checkbox, dropdown, dan radio button interaktif di atas dokumen PDF. Bisa disimpan tetap interaktif atau dikunci permanen (Flatten). 100% lokal & privat.',
};

export default function PdfFormsPage() {
  return <PdfFormsWorkspace />;
}
