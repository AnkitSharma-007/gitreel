'use client';
/**
 * The two-step export sheet (plan §5.6, §5.8): a bottom sheet on phones and tablets, a
 * right side panel on desktop. Generate (gesture #1) → progress → ready preview →
 * Share / Download / Copy caption (gesture #2). PNG cards when the browser can't encode.
 *
 * A native modal `<dialog>`: the page behind is inert (focus stays inside), Esc closes,
 * and focus returns to the opener on close. Closing cancels and revokes everything.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { APP_NAME, getSiteUrl, TARGET_YEAR } from '@/config/app';
import { buildCaption, siteHostFromUrl, UI } from '@/core/copy';
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import { Button } from '@/components/ui/Button';
import { Toast } from '@/components/ui/Toast';
import { useCapabilities } from '@/hooks/useCapabilities';
import { useExport } from '@/hooks/useExport';
import { useObjectUrl } from '@/hooks/useObjectUrl';
import { cn } from '@/lib/cn';
import { canShareFiles, copyText, shareNow } from '@/lib/share';
import { isMobilePlatform, type Platform } from '@/lib/ua';
import type { ExportResult, PngCardsResult } from '@/video/types';
import { exportClient } from './client';
import type { ExportController } from './export-controller';
import { progressText, type ExportState, type VideoStatus } from './export-machine';
import { capturePoster } from './poster';
import { SHEET } from './strings';

export interface ExportSheetProps {
  stats: WrappedStats;
  tone: Tone;
  onClose(): void;
}

/** Longest the Share button stays in its "opening" state if the share never settles. */
const SHARE_PENDING_MAX_MS = 8_000;

const RATIOS: readonly { value: Ratio; label: string }[] = [
  { value: '9:16', label: SHEET.ratioPortrait },
  { value: '16:9', label: SHEET.ratioLandscape },
];

export function ExportSheet({ stats, tone, onClose }: ExportSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { state, controller } = useExport(exportClient, stats, tone);
  const { platform } = useCapabilities();
  const [toast, setToast] = useState<string | null>(null);
  const clearToast = useCallback(() => setToast(null), []);

  // Open as a modal before the first paint; give focus back to the opener on close.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement as HTMLElement | null;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      opener?.focus?.();
    };
  }, []);

  const exporting = state.video.kind === 'progress';

  // "Keep this tab open" when the tab is hidden or comes back mid-export (plan §2.3).
  useEffect(() => {
    if (!exporting) return;
    const on = () => setToast(SHEET.keepTabOpen);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [exporting]);

  const caption = useMemo(
    () =>
      buildCaption({
        stats,
        tone,
        year: TARGET_YEAR,
        siteHost: siteHostFromUrl(getSiteUrl()),
        appName: APP_NAME,
      }),
    [stats, tone],
  );

  const announce = liveText(state);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="export-sheet-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        // A click on the dialog box itself = the backdrop. Keep a running export safe.
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
      className={cn(
        'bg-ink-950 text-paper ring-ink-700 fixed m-0 open:flex max-w-none flex-col p-0 ring-1',
        'backdrop:bg-black/55 lg:backdrop:bg-black/25',
        // Phones: bottom sheet, 90 dvh. Tablets: centered, max 560 px.
        'inset-x-0 top-auto bottom-0 max-h-[90dvh] w-full rounded-t-3xl',
        'sm:mx-auto sm:max-w-[560px]',
        // Desktop: right side panel, full height.
        'lg:inset-y-0 lg:right-0 lg:left-auto lg:mx-0 lg:h-dvh lg:max-h-none lg:w-[420px] lg:rounded-none lg:rounded-l-3xl',
        'transition-[translate,opacity] duration-200 starting:translate-y-6 starting:opacity-0 lg:starting:translate-x-6 lg:starting:translate-y-0 motion-reduce:transition-none',
      )}
    >
      <div className="flex items-center gap-3 px-5 pt-4 pb-2">
        <h2 id="export-sheet-title" className="font-display flex-1 text-xl font-bold">
          {SHEET.title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={SHEET.close}
          className="focus-visible:outline-cyan hover:bg-paper/10 flex size-11 items-center justify-center rounded-full focus-visible:outline-2"
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className="size-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overscroll-contain px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {state.mode === 'detecting' ? (
          <p className="text-paper-64 py-8 text-center text-sm">{SHEET.preparing}</p>
        ) : state.mode === 'cards' ? (
          <CardsView state={state} controller={controller} onToast={setToast} />
        ) : (
          <VideoView
            state={state}
            controller={controller}
            platform={platform}
            caption={caption}
            shareTitle={UI.meta.userTitle(stats.profile.login, TARGET_YEAR, APP_NAME)}
            onToast={setToast}
          />
        )}
      </div>

      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <div className="pointer-events-none absolute inset-x-0 bottom-6 flex justify-center px-6">
        <Toast message={toast} onDone={clearToast} />
      </div>
    </dialog>
  );
}

/** What screen readers hear: phase / scene changes and the ready state (not every %). */
function liveText(state: ExportState): string {
  const v = state.video;
  if (state.mode === 'cards') {
    if (state.cards.kind === 'loading') return SHEET.pngLoading;
    if (state.cards.kind === 'ready') return SHEET.pngTitle;
    if (state.cards.kind === 'error') return SHEET.pngFailed;
    return '';
  }
  if (v.kind === 'progress') return progressText(v, SHEET);
  if (v.kind === 'ready') return SHEET.ready;
  if (v.kind === 'error') return SHEET.failed;
  return '';
}

// ── Video mode ──────────────────────────────────────────────────────────

function VideoView({
  state,
  controller,
  platform,
  caption,
  shareTitle,
  onToast,
}: {
  state: ExportState;
  controller: ExportController;
  platform: Platform;
  caption: string;
  shareTitle: string;
  onToast(message: string): void;
}) {
  const v = state.video;
  const { ratio, withAudio } = state.settings;
  const busy = v.kind === 'progress';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <fieldset className="min-w-0 flex-1" disabled={busy}>
          <legend className="text-paper-64 mb-2 text-xs font-semibold tracking-wide uppercase">
            {SHEET.ratioLabel}
          </legend>
          <div className="flex gap-2">
            {RATIOS.map((r) => (
              <label
                key={r.value}
                className={cn(
                  'ring-ink-700 flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-2xl px-3 text-center text-sm font-semibold ring-1 select-none',
                  'has-[:focus-visible]:outline-cyan has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2',
                  'has-[:checked]:bg-paper has-[:checked]:text-ink-950 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60',
                )}
              >
                <input
                  type="radio"
                  name="export-ratio"
                  value={r.value}
                  checked={ratio === r.value}
                  onChange={() => controller.setSettings({ ratio: r.value })}
                  className="sr-only"
                />
                {r.label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex items-center gap-3">
          <span
            id="export-music-label"
            className="text-paper-64 text-xs font-semibold tracking-wide uppercase"
          >
            {SHEET.musicLabel}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={withAudio}
            aria-labelledby="export-music-label"
            disabled={busy}
            onClick={() => controller.setSettings({ withAudio: !withAudio })}
            className={cn(
              'focus-visible:outline-cyan relative flex h-11 w-16 items-center rounded-full px-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 motion-reduce:transition-none',
              withAudio ? 'bg-volt' : 'bg-ink-700',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'bg-ink-950 size-8 rounded-full transition-transform motion-reduce:transition-none',
                withAudio && 'translate-x-6',
              )}
            />
          </button>
        </div>
      </div>

      {v.kind === 'progress' ? (
        <ProgressView status={v} onCancel={controller.cancel} />
      ) : v.kind === 'ready' ? (
        <ReadyView
          key={v.result.url}
          result={v.result}
          fileName={v.fileName}
          ratio={ratio}
          musicRequested={withAudio}
          platform={platform}
          caption={caption}
          shareTitle={shareTitle}
          onToast={onToast}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {v.kind === 'error' ? (
            <p role="alert" className="text-ember text-sm font-medium">
              {SHEET.failed}
            </p>
          ) : null}
          <Button size="lg" onClick={controller.generate} className="w-full">
            {v.kind === 'error'
              ? SHEET.tryAgain
              : state.regenerate
                ? SHEET.generateRatio(ratio)
                : SHEET.generate}
          </Button>
        </div>
      )}
    </div>
  );
}

const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;

function ProgressView({
  status,
  onCancel,
}: {
  status: Extract<VideoStatus, { kind: 'progress' }>;
  onCancel(): void;
}) {
  const pct = Math.round(status.progress * 100);
  const text = progressText(status, SHEET);
  return (
    <div className="flex flex-col items-center gap-4 py-2">
      <div
        role="progressbar"
        aria-label={SHEET.progressLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={`${pct}% · ${text}`}
        className="relative size-36"
      >
        <svg viewBox="0 0 120 120" aria-hidden="true" className="size-full -rotate-90">
          <circle
            cx="60"
            cy="60"
            r={RING_R}
            fill="none"
            strokeWidth="8"
            className="stroke-ink-700"
          />
          <circle
            cx="60"
            cy="60"
            r={RING_R}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (1 - status.progress)}
            className="stroke-volt transition-[stroke-dashoffset] duration-150 motion-reduce:transition-none"
          />
        </svg>
        <span className="font-display absolute inset-0 flex items-center justify-center text-3xl font-bold tabular-nums">
          {pct}%
        </span>
      </div>
      <p className="text-paper-64 text-sm font-medium">{text}</p>
      <Button variant="secondary" onClick={onCancel} className="w-full">
        {SHEET.cancel}
      </Button>
    </div>
  );
}

function ReadyView({
  result,
  fileName,
  ratio,
  musicRequested,
  platform,
  caption,
  shareTitle,
  onToast,
}: {
  result: ExportResult;
  fileName: string;
  ratio: Ratio;
  musicRequested: boolean;
  platform: Platform;
  caption: string;
  shareTitle: string;
  onToast(message: string): void;
}) {
  const downloadRef = useRef<HTMLAnchorElement>(null);
  const [highlight, setHighlight] = useState(false);
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const poster = useObjectUrl(posterBlob);
  const mobile = isMobilePlatform(platform);
  const canShare = useMemo(() => canShareFiles([result.file]), [result.file]);

  useEffect(() => {
    let live = true;
    void capturePoster(result.url).then((b) => {
      if (live && b) setPosterBlob(b);
    });
    return () => {
      live = false;
    };
  }, [result.url]);

  // Android Chrome copies the whole file before its sheet appears, which can take a
  // moment: show that the tap landed and ignore repeat taps until the share settles
  // (or a few seconds pass, in case a platform never settles the promise).
  const [sharing, setSharing] = useState(false);
  const shareTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(shareTimer.current), []);
  const endSharing = () => {
    clearTimeout(shareTimer.current);
    setSharing(false);
  };

  // Gesture #2: `navigator.share` runs synchronously inside the click (nothing awaited first).
  const onShare = () => {
    if (sharing) return;
    setSharing(true);
    shareTimer.current = setTimeout(endSharing, SHARE_PENDING_MAX_MS);
    shareNow({ files: [result.file], title: shareTitle, text: caption }, (outcome) => {
      endSharing();
      if (outcome !== 'blocked') return;
      onToast(SHEET.shareBlocked);
      setHighlight(true);
      downloadRef.current?.focus();
    });
  };

  const onCopy = () => {
    void copyText(caption).then((ok) => onToast(ok ? SHEET.captionCopied : SHEET.copyFailed));
  };

  const shareFirst = canShare && mobile && !highlight;
  const downloadLabel = platform === 'ios' ? SHEET.saveToFiles : SHEET.download;

  const share = canShare ? (
    <Button
      key="share"
      size="lg"
      variant={shareFirst ? 'primary' : 'secondary'}
      onClick={onShare}
      aria-busy={sharing || undefined}
      className="w-full"
    >
      {sharing ? SHEET.shareOpening : SHEET.share}
    </Button>
  ) : null;
  const download = (
    <a
      key="download"
      ref={downloadRef}
      href={result.url}
      download={fileName}
      className={cn(
        'focus-visible:outline-cyan inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-6 py-4 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.98] motion-reduce:transition-none',
        shareFirst
          ? 'bg-ink-900/80 text-paper ring-ink-700 hover:bg-ink-700/80 ring-1'
          : 'bg-paper text-ink-950 hover:bg-paper/90',
        highlight && 'ring-volt ring-4',
      )}
    >
      {downloadLabel}
    </a>
  );

  return (
    <div className="flex flex-col gap-4">
      <video
        src={result.url}
        poster={poster ?? undefined}
        playsInline
        controls
        muted
        loop
        preload="metadata"
        aria-label={SHEET.previewLabel}
        className={cn(
          'bg-ink-900 mx-auto w-full rounded-2xl object-contain',
          ratio === '9:16' ? 'aspect-[9/16] max-h-[42dvh] w-auto lg:max-h-[52dvh]' : 'aspect-video',
        )}
      />
      <p className="sr-only">{SHEET.ready}</p>
      {musicRequested && !result.hasAudio ? (
        <p className="text-paper-64 text-center text-xs">{SHEET.noMusic}</p>
      ) : null}
      <div className="flex flex-col gap-2">
        {shareFirst ? [share, download] : [download, share]}
      </div>
      <div className="flex flex-col gap-2">
        <p className="text-paper-64 text-xs font-semibold tracking-wide uppercase">
          {SHEET.captionLabel}
        </p>
        <p className="bg-ink-900 ring-ink-700 rounded-xl p-3 text-sm leading-snug ring-1 select-text">
          {caption}
        </p>
        <Button variant="secondary" onClick={onCopy} className="w-full">
          {SHEET.copyCaption}
        </Button>
      </div>
    </div>
  );
}

// ── PNG mode ───────────────────────────────────────────────────────────

function CardsView({
  state,
  controller,
  onToast,
}: {
  state: ExportState;
  controller: ExportController;
  onToast(message: string): void;
}) {
  const c = state.cards;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-snug font-medium">{SHEET.pngTitle}</p>
      {c.kind === 'ready' ? (
        <CardGrid result={c.result} onToast={onToast} />
      ) : c.kind === 'error' ? (
        <>
          <p role="alert" className="text-ember text-sm font-medium">
            {SHEET.pngFailed}
          </p>
          <Button onClick={controller.generate} className="w-full">
            {SHEET.tryAgain}
          </Button>
        </>
      ) : (
        <p className="text-paper-64 py-6 text-center text-sm">{SHEET.pngLoading}</p>
      )}
    </div>
  );
}

function CardGrid({ result, onToast }: { result: PngCardsResult; onToast(message: string): void }) {
  const files = useMemo(() => result.cards.map((c) => c.file), [result]);
  const canShare = useMemo(() => canShareFiles(files), [files]);
  const n = result.cards.length;
  return (
    <>
      {canShare ? (
        <Button
          size="lg"
          className="w-full"
          onClick={() =>
            shareNow({ files }, (o) => {
              if (o === 'blocked') onToast(SHEET.shareBlocked);
            })
          }
        >
          {SHEET.pngShareAll}
        </Button>
      ) : null}
      <ul className="grid grid-cols-4 gap-2">
        {result.cards.map((card, i) => (
          <li key={card.url} className="flex flex-col gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element -- blob: object URL */}
            <img
              src={card.url}
              alt={SHEET.pngCardAlt(i + 1, n)}
              width={108}
              height={192}
              className="bg-ink-900 aspect-[9/16] w-full rounded-lg object-cover"
            />
            <a
              href={card.url}
              download={card.file.name}
              aria-label={SHEET.pngDownload(i + 1)}
              className="focus-visible:outline-cyan bg-ink-900 ring-ink-700 hover:bg-ink-700 flex min-h-11 items-center justify-center rounded-xl ring-1 focus-visible:outline-2"
            >
              <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19h14" />
              </svg>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
