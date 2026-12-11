/** WAV (RIFF) encode/decode: 24-bit PCM stereo out; 16/24-bit PCM or 32-bit float in. */
import { clamp, SR, type Stereo } from './core.ts';

/** Encodes a stereo buffer as 48 kHz 24-bit PCM WAV. Samples are clamped to [−1, 1]. */
export function encodeWav24(buf: Stereo, sampleRate = SR): Uint8Array {
  const n = buf.l.length;
  const dataBytes = n * 2 * 3;
  const out = new Uint8Array(44 + dataBytes);
  const v = new DataView(out.buffer);
  const ascii = (off: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out[off + i] = s.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  v.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 6, true);
  v.setUint16(32, 6, true);
  v.setUint16(34, 24, true);
  ascii(36, 'data');
  v.setUint32(40, dataBytes, true);
  let o = 44;
  const max = 8_388_607;
  for (let i = 0; i < n; i++) {
    for (const ch of [buf.l, buf.r]) {
      const s = Math.round(clamp(ch[i] as number, -1, 1) * max);
      out[o++] = s & 0xff;
      out[o++] = (s >> 8) & 0xff;
      out[o++] = (s >> 16) & 0xff;
    }
  }
  return out;
}

export interface DecodedWav {
  sampleRate: number;
  channels: Float32Array[];
}

/** Decodes a PCM (16/24-bit) or IEEE float (32-bit) WAV. */
export function decodeWav(bytes: Uint8Array): DecodedWav {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number): string => String.fromCharCode(...bytes.subarray(off, off + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let off = 12;
  let format = 0;
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  while (off + 8 <= bytes.length) {
    const id = tag(off);
    const size = v.getUint32(off + 4, true);
    const body = off + 8;
    if (id === 'fmt ') {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
      if (format === 0xfffe) format = v.getUint16(body + 24, true);
    } else if (id === 'data') {
      const bps = bits / 8;
      const frames = Math.floor(size / (bps * channels));
      const chans = Array.from({ length: channels }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < channels; c++) {
          const p = body + (i * channels + c) * bps;
          let x: number;
          if (format === 3 && bits === 32) x = v.getFloat32(p, true);
          else if (format === 1 && bits === 16) x = v.getInt16(p, true) / 32768;
          else if (format === 1 && bits === 24) {
            const s =
              (bytes[p] as number) |
              ((bytes[p + 1] as number) << 8) |
              ((bytes[p + 2] as number) << 16);
            x = ((s << 8) >> 8) / 8_388_608;
          } else throw new Error(`unsupported WAV format ${format}/${bits}-bit`);
          (chans[c] as Float32Array)[i] = x;
        }
      }
      return { sampleRate, channels: chans };
    }
    off = body + size + (size & 1);
  }
  throw new Error('WAV has no data chunk');
}
