import type { Metadata } from 'next';
import { UnlockPdfWorkspace } from '@/app/components/UnlockPdfWorkspace';

export const metadata: Metadata = {
  title: 'Buka Kunci PDF — Hapus Kata Sandi & Pembatasan Izin PDF | Deyafa Arsetya ScorpioPDF',
  description:
    'Hapus pembatasan cetak, salin, sunting, dan proteksi kata sandi pada dokumen PDF resmi dengan cepat dan aman langsung di peramban Anda. 100% lokal & privat.',
};

export default function UnlockPdfPage() {
  return <UnlockPdfWorkspace />;
}
