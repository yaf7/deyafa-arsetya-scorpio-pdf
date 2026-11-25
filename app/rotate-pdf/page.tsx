import type { Metadata } from 'next';
import { RotatePdfWorkspace } from '@/app/components/RotatePdfWorkspace';

export const metadata: Metadata = {
  title: 'Putar PDF — Rotasi Halaman Dokumen PDF Permanen & Lossless | Deyafa Arsetya ScorpioPDF',
  description:
    'Putar halaman PDF 90 derajat searah atau berlawanan jarum jam, 180 derajat terbalik, atau sesuaikan orientasi per halaman maupun seluruh dokumen secara permanen dan lossless tanpa mengurangi kualitas teks atau gambar. 100% lokal & privat di browser Anda.',
};

export default function RotatePdfPage() {
  return <RotatePdfWorkspace />;
}
