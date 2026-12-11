import { describe, expect, it } from 'vitest';
import { bannerState, bannerVisible, dismissBanner } from '@/components/ui/InAppBrowserBanner';

const UA = {
  instagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 357.0.0.25.101 (iPhone15,2; iOS 18_1; en_US; en; scale=3.00; 1179x2556)',
  linkedin:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.30.1',
  facebook:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.40.108;]',
  safari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  chrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

describe('in-app browser banner', () => {
  it('shows for Instagram, LinkedIn and Facebook, hides for Safari and Chrome', () => {
    for (const ua of [UA.instagram, UA.linkedin, UA.facebook]) {
      expect(bannerVisible(bannerState(ua))).toBe(true);
    }
    for (const ua of [UA.safari, UA.chrome]) {
      expect(bannerVisible(bannerState(ua))).toBe(false);
    }
  });

  it('dismissing hides it', () => {
    const shown = bannerState(UA.instagram);
    expect(bannerVisible(dismissBanner(shown))).toBe(false);
    expect(bannerVisible(bannerState(UA.instagram, 0, true))).toBe(false);
  });
});
