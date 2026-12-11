import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import SpikeClient from '../../../spikes/gpu-encode/SpikeClient';

export const metadata: Metadata = {
  title: 'GPU encode spike (dev)',
  robots: { index: false, follow: false },
};

// Throwaway P03 spike: development builds only.
export default function SpikePage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <SpikeClient />;
}
