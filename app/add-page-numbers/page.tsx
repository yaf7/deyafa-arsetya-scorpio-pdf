import type { Metadata } from 'next';
import { AddPageNumbersWorkspace } from '@/app/components/AddPageNumbersWorkspace';

export const metadata: Metadata = {
  title: 'Nomor Halaman PDF — Sisipkan Nomor Halaman Kustom & Rapi | Deyafa Arsetya ScorpioPDF',
  description:
    'Tambahkan nomor halaman pada dokumen PDF secara otomatis dengan pilihan 6 posisi visual, berbagai format angka (Arab, Romawi, Huruf), nomor awal kustom, dan fitur lewati halaman sampul. 100% lokal & privat di browser Anda.',
};

export default function AddPageNumbersPage() {
  return <AddPageNumbersWorkspace />;
}
