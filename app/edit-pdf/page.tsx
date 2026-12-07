import type { Metadata } from 'next';
import { EditPdfWorkspace } from '@/app/components/EditPdfWorkspace';

export const metadata: Metadata = {
  title: 'Edit PDF — Tambah Teks, Stabilo, Bentuk, Tanda Tangan & Gambar | Deyafa Arsetya ScorpioPDF',
  description:
    'Sunting dan tambahkan teks, sorotan stabilo, tutup teks (whiteout), kotak, lingkaran, garis panah, coretan tanda tangan, dan logo langsung di atas halaman dokumen PDF. 100% lokal & privat di browser Anda.',
};

export default function EditPdfPage() {
  return <EditPdfWorkspace />;
}
