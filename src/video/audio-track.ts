/**
 * Pre-encoded music → AAC packets (plan §2.3, step 4). No `AudioEncoder` anywhere: the
 * baked `music-35s.m4a` / `music-16s.m4a` (P07; fetched on the main thread by
 * `prefetchExportAudio` and transferred) is demuxed with mediabunny and its packets are
 * muxed as they are, which works the same on iOS, Android and desktop.
 *
 * - Keep every packet with `timestamp < duration`, including the negative-timestamp
 *   AAC priming packet (P03: mediabunny writes an edit list that players honour).
 * - Any failure → `null` (the caller exports silent and reports `hasAudio = false`).
 */
import { BufferSource, EncodedPacketSink, Input, MP4, type EncodedPacket } from 'mediabunny';

export interface DemuxedAudio {
  decoderConfig: AudioDecoderConfig;
  packets: EncodedPacket[];
  /** The duration the packets were cut to, seconds. */
  duration: number;
}

/** Demux AAC packets with `timestamp < duration`. Throws on anything unexpected. */
export async function demuxAac(buf: ArrayBuffer, duration: number): Promise<DemuxedAudio> {
  const input = new Input({ source: new BufferSource(buf), formats: [MP4] });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('music file has no audio track');
    const codec = await track.getCodec();
    if (codec !== 'aac') throw new Error(`music codec is ${codec ?? 'unknown'}, not AAC`);
    const decoderConfig = await track.getDecoderConfig();
    if (!decoderConfig) throw new Error('music track has no decoder config');
    const packets: EncodedPacket[] = [];
    for await (const packet of new EncodedPacketSink(track).packets()) {
      if (packet.timestamp < duration) packets.push(packet);
    }
    if (packets.length === 0) throw new Error('music file has no packets');
    return { decoderConfig, packets, duration };
  } finally {
    input.dispose();
  }
}

/** `demuxAac` that never throws: `null` (and a `warn`) on failure. */
export async function loadAudioTrack(
  buf: ArrayBuffer | null,
  duration: number,
  warn: (message: string) => void = () => undefined,
): Promise<DemuxedAudio | null> {
  if (!buf) return null;
  try {
    return await demuxAac(buf, duration);
  } catch (e) {
    warn(
      `music demux failed, exporting without music: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}
