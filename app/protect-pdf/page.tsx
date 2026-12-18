import type { Metadata } from 'next';
import { ProtectPdfWorkspace } from '@/app/components/ProtectPdfWorkspace';

export const metadata: Metadata = {
  title: 'Lindungi PDF — Enkripsi & Kata Sandi Aman | ScorpioPDF',
  description:
    'Enkripsi file PDF sensitif dengan kata sandi buka dokumen, kata sandi pemilik, dan kontrol izin cetak/salin/edit secara 100% lokal di browser.',
};

export default function ProtectPdfPage() {
  return <ProtectPdfWorkspace />;
}
