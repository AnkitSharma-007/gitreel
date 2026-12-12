import { UI } from '@/core/copy';

const LINK =
  'text-paper underline decoration-paper/30 underline-offset-4 transition-colors hover:decoration-paper ' +
  'focus-visible:outline-cyan rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 motion-reduce:transition-none';

export function Footer() {
  const f = UI.landing.footer;
  return (
    <footer className="text-paper-64 flex flex-col gap-1.5 font-mono text-xs font-medium">
      <p>{[f.notAffiliated, f.openSource, f.privacy].join(' · ')}</p>
      <p>
        {f.madeBy}{' '}
        <a href={f.authorUrl} className={LINK} rel="author noopener" target="_blank">
          {f.author}
        </a>
        {' · '}
        <a href={f.sourceUrl} className={LINK} rel="noopener" target="_blank">
          {f.source}
        </a>
      </p>
    </footer>
  );
}
