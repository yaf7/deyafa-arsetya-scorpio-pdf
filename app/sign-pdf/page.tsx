import type { Metadata } from 'next';
import { SignPdfWorkspace } from '@/app/components/SignPdfWorkspace';

export const metadata: Metadata = {
  title: 'Tanda Tangan PDF — Gambar, Ketik, Paraf & Jejak Audit | ScorpioPDF',
  description:
    'Bubuhkan tanda tangan elektronik, paraf, stempel transparan, tanggal, dan lembar jejak audit SHA-256 pada kontrak atau dokumen PDF secara 100% lokal.',
};

export default function SignPdfPage() {
  return <SignPdfWorkspace />;
}
