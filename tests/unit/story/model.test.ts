import { describe, expect, it } from 'vitest';
import { audioCommand, renderTime, type AudioSnapshot } from '@/components/story/story-model';
import { detectInAppBrowser, detectPlatform, isMobilePlatform } from '@/lib/ua';

describe('reduced motion', () => {
  const hero = () => 1.5;
  it('holds each scene on its hero frame', () => {
    expect(renderTime(0.2, 'full', true, hero)).toBe(1.5);
    expect(renderTime(4.9, 'full', true, hero)).toBe(1.5);
    expect(renderTime(5.0, 'full', true, hero)).toBe(6.5);
    // Inside the transition window (12.6–13.0) it is still Heatwave's hero frame: a cut.
    expect(renderTime(12.8, 'full', true, hero)).toBe(6.5);
    expect(renderTime(35, 'full', true, hero)).toBe(34.5);
  });
});

describe('audio sync', () => {
  const base: AudioSnapshot = {
    wanted: true,
    storyPlaying: true,
    storyTime: 5,
    audioPaused: false,
    audioTime: 5,
    audioDuration: 28,
  };
  it('never autoplays: nothing happens until the user wants music', () => {
    expect(audioCommand({ ...base, wanted: false, audioPaused: true })).toEqual({ type: 'none' });
  });
});

describe('lib', () => {
  it('detects platforms and in-app browsers', () => {
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
    const android =
      'Mozilla/5.0 (Linux; Android 14; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
    expect(detectPlatform(iphone)).toBe('ios');
    expect(detectPlatform(ipad, 5)).toBe('ios');
    expect(detectPlatform(ipad, 0)).toBe('mac');
    expect(detectPlatform(android)).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('windows');
    expect(detectPlatform('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    expect(detectPlatform('curl/8')).toBe('other');
    expect(isMobilePlatform('ios')).toBe(true);
    expect(isMobilePlatform('mac')).toBe(false);

    expect(detectInAppBrowser(`${iphone} Instagram 300.0.0`)).toBe('instagram');
    expect(detectInAppBrowser(`${iphone} [FBAN/FBIOS;FBAV/450.0]`)).toBe('facebook');
    expect(detectInAppBrowser(`${iphone} LinkedInApp/9.30`)).toBe('linkedin');
    expect(detectInAppBrowser(`${android} TwitterAndroid`)).toBe('twitter');
    expect(detectInAppBrowser(`${android} musical_ly_2023`)).toBe('tiktok');
    expect(detectInAppBrowser(`${iphone} Snapchat/12.0`)).toBe('snapchat');
    expect(detectInAppBrowser(`${iphone} Line/13.0`)).toBe('line');
    expect(detectInAppBrowser(iphone)).toBeNull();
    expect(detectInAppBrowser(android)).toBeNull();
  });
});
