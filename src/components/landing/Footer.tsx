import { UI } from '@/core/copy';

export function Footer() {
  const f = UI.landing.footer;
  return (
    <footer className="text-paper-64 font-mono text-xs font-medium">
      <p>{[f.notAffiliated, f.openSource, f.privacy].join(' · ')}</p>
    </footer>
  );
}
