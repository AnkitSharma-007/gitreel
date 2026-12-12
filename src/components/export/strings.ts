/**
 * Export-sheet and banner strings: `UI.exportSheet` / `UI.inAppBrowser` (P06) plus the
 * few extra labels the sheet needs. They live here so P15 stays inside its own files.
 */
import { UI } from '@/core/copy';

export const SHEET = {
  ...UI.exportSheet,
  close: 'Close',
  preparing: 'Getting ready…',
  ready: 'Your video is ready',
  shareOpening: 'Opening share sheet…',
  progressLabel: 'Video export progress',
  previewLabel: 'Video preview',
  noMusic: 'Exported without music',
  captionLabel: 'Caption',
  copyFailed: 'Couldn’t copy. Select the caption and copy it instead.',
  pngLoading: 'Rendering your cards…',
  pngFailed: 'Couldn’t render your cards.',
  pngCardAlt: (n: number, total: number) => `Card ${n} of ${total}`,
} as const;

export const BANNER = {
  ...UI.inAppBrowser,
  label: 'Browser tip',
  copyFailed: 'Couldn’t copy. Copy the address bar instead.',
} as const;
