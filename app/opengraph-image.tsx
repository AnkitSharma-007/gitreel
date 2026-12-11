/**
 * `GET /opengraph-image`: the landing share card. Static (rendered at build time), and
 * the image every profile falls back to under the `DISABLE_OG` kill switch.
 */
import { GenericCard, renderCard } from './_og/card';
import { APP_NAME, TARGET_YEAR } from '@/config/app';

export const alt = `${APP_NAME}: your GitHub year as a video`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default function Image() {
  return renderCard(<GenericCard year={TARGET_YEAR} />);
}
