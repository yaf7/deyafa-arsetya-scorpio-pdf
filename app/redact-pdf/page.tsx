import type { Metadata } from 'next';
import { RedactPdfWorkspace } from '@/app/components/RedactPdfWorkspace';

export const metadata: Metadata = {
  title: 'Sensor PDF Permanen — Hapus Teks & Data Sensitif | ScorpioPDF',
  description:
    'Tutup dan hapus permanen teks rahasia, email, NIK, NPWP, nomor HP, atau bagian sensitif dokumen PDF serta bersihkan metadata secara 100% lokal.',
};

export default function RedactPdfPage() {
  return <RedactPdfWorkspace />;
}
