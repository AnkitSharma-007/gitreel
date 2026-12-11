# GPU → H.264 spike (throwaway)

De-risking spike for the video pipeline: three.js WebGL2 + a dotLottie layer + a Canvas 2D
text layer, composited by one post-processing shader, encoded with the native `VideoEncoder`
and muxed with mediabunny (MP4, `fastStart: 'in-memory'`) together with pre-encoded AAC
audio (no `AudioEncoder`). The same pipeline runs inside a Web Worker on an
`OffscreenCanvas` or on the main thread.

This is **not** production code. The production modules live under `src/render` and
`src/video`; this folder may be deleted once they exist.

## Run it

```bash
pnpm dev --experimental-https   # HTTPS is needed on phones (secure context for WebCodecs/share)
# open https://<your-lan-ip>:3000/dev/spike
```

The page is dev-only (`notFound()` in production builds). Buttons: **Run in worker**,
**Run on main thread**, **Force 720p Baseline**, **Lose GL context at frame 45**, then
**Download** / **Share** for the finished file, and **Copy JSON** for the measurements.

Automated desktop run (Google Chrome, needed for H.264 WebCodecs):

```bash
pnpm dev --port 3100 &
pnpm exec tsx spikes/gpu-encode/scripts/capture.ts http://localhost:3100 /tmp/gitreel-spike
ffprobe -v error -count_frames -show_streams /tmp/gitreel-spike/worker.mp4
```

## Assets (CC0)

- `assets/spike-badge.json`: hand-written Lottie (512×512, 30 fps, 90 frames).
- `assets/tone-3s.m4a`: AAC-LC, 48 kHz stereo, 128 kbps, exactly 3.0 s, regenerated with:

```bash
ffmpeg -y -f lavfi -i "aevalsrc=exprs=0.4*sin(2*PI*440*t)*(0.35+0.65*exp(-8*mod(t\,0.5)))|0.4*sin(2*PI*660*t)*(0.35+0.65*exp(-8*mod(t\,0.5))):s=48000:d=3" \
  -af "afade=t=in:d=0.05,afade=t=out:st=2.8:d=0.2" -c:a aac -b:a 128k -ac 2 -ar 48000 \
  -movflags +faststart spikes/gpu-encode/assets/tone-3s.m4a
```

The tone pulses on every 0.5 s beat, so A/V sync can be checked by ear against the
on-screen frame counter.
