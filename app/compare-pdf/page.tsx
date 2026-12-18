import type { Metadata } from 'next';
import { ComparePdfWorkspace } from '@/app/components/ComparePdfWorkspace';

export const metadata: Metadata = {
  title: 'Bandingkan PDF — Analisis Perbedaan Teks & Visual | ScorpioPDF',
  description:
    'Bandingkan dua versi dokumen PDF berdampingan untuk mendeteksi perbedaan kata, baris, maupun perubahan visual piksel serta unduh laporan PDF 100% lokal.',
};

export default function ComparePdfPage() {
  return <ComparePdfWorkspace />;
}
