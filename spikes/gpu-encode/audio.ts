// Demux the pre-encoded AAC test tone. No AudioEncoder anywhere (plan §2.3 step 4).
import { BufferSource, EncodedPacketSink, Input, MP4, type EncodedPacket } from 'mediabunny';

export interface DemuxedAudio {
  decoderConfig: AudioDecoderConfig;
  packets: EncodedPacket[];
}

export async function demuxAac(buf: ArrayBuffer, maxSeconds: number): Promise<DemuxedAudio> {
  const input = new Input({ source: new BufferSource(buf), formats: [MP4] });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('no audio track in tone file');
    const decoderConfig = await track.getDecoderConfig();
    if (!decoderConfig) throw new Error('audio track has no decoder config');
    const sink = new EncodedPacketSink(track);
    const packets: EncodedPacket[] = [];
    for await (const packet of sink.packets()) {
      if (packet.timestamp < maxSeconds) packets.push(packet);
    }
    return { decoderConfig, packets };
  } finally {
    input.dispose();
  }
}
