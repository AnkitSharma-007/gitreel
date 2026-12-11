/**
 * Tier handshake worker (plan §2.2.1): reports OffscreenCanvas / WebGL2 /
 * VideoEncoder / `self.fonts` support inside a worker, then gets terminated.
 * The export worker (P12) answers the same handshake.
 */
import { answerTierProbe } from '@/render/tier';

self.addEventListener('message', (e: MessageEvent) => {
  answerTierProbe(e.data, (msg) => self.postMessage(msg));
});
