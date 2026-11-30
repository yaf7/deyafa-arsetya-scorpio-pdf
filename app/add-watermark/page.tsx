import type { Metadata } from 'next';
import { AddWatermarkWorkspace } from '@/app/components/AddWatermarkWorkspace';

export const metadata: Metadata = {
  title: 'Tambah Watermark PDF — Beri Cap Air Teks & Logo Transparan | Deyafa Arsetya ScorpioPDF',
  description:
    'Bubuhkan tanda air (watermark) teks kustom atau logo gambar pada dokumen PDF dengan kontrol transparansi halus, rotasi sudut diagonal presisi, tata letak ubin ubinan (mosaic), dan lewati cover. 100% lokal & privat di browser Anda.',
};

export default function AddWatermarkPage() {
  return <AddWatermarkWorkspace />;
}
