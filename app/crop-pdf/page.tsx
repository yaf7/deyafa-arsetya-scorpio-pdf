import type { Metadata } from 'next';
import { CropPdfWorkspace } from '@/app/components/CropPdfWorkspace';

export const metadata: Metadata = {
  title: 'Potong PDF — Pangkas Margin Dokumen PDF Presisi & Lossless | Deyafa Arsetya ScorpioPDF',
  description:
    'Potong dan pangkas margin berlebih pada dokumen PDF secara visual dengan bingkai interaktif, satuan milimeter atau poin, dan terapkan seragam ke seluruh halaman. 100% lokal & privat di browser Anda.',
};

export default function CropPdfPage() {
  return <CropPdfWorkspace />;
}
