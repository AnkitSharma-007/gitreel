#!/usr/bin/env bash
# Encodes a composed WAV to the delivery format: two-pass ffmpeg loudnorm
# (I = -14 LUFS, TP = -1 dBTP, LRA = 11) -> exact duration -> AAC-LC 128 kbps,
# 48 kHz stereo .m4a with the moov atom first (+faststart).
#
# Usage:
#   scripts/encode-audio.sh                          # release: design/music/preview/music-{35,16}s.wav
#                                                    #       -> public/audio/music-{35,16}s.m4a
#   scripts/encode-audio.sh <in.wav> <out.m4a> <seconds>
#
# Requires ffmpeg (any recent build with the native `aac` encoder). The output is
# bit-exact for the same input and ffmpeg build (no encoder tags or timestamps).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
I=-14
TP=-1
LRA=11

command -v ffmpeg >/dev/null 2>&1 || { echo "encode-audio: ffmpeg not found on PATH" >&2; exit 1; }

# Prints the value of a "key" : "value" line from loudnorm's JSON block.
json_field() {
  sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p" | tail -n 1
}

encode() {
  local in="$1" out="$2" seconds="$3"
  [[ -f "$in" ]] || { echo "encode-audio: missing $in (run: pnpm music:compose)" >&2; exit 1; }
  local samples
  samples=$(awk -v s="$seconds" 'BEGIN { printf "%d", s * 48000 + 0.5 }')
  # Exact length at 48 kHz: pad, then trim, to the sample.
  local fit="aresample=48000,apad=whole_len=${samples},atrim=end_sample=${samples}"

  # Pass 1: measure.
  local stats
  stats=$(ffmpeg -hide_banner -nostdin -nostats -i "$in" \
    -af "${fit},loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:print_format=json" -f null - 2>&1)
  local mi mtp mlra mth off
  mi=$(json_field input_i <<<"$stats")
  mtp=$(json_field input_tp <<<"$stats")
  mlra=$(json_field input_lra <<<"$stats")
  mth=$(json_field input_thresh <<<"$stats")
  off=$(json_field target_offset <<<"$stats")
  [[ -n "$mi" && -n "$mtp" && -n "$mlra" && -n "$mth" && -n "$off" ]] || {
    echo "encode-audio: could not parse loudnorm pass-1 output" >&2
    echo "$stats" >&2
    exit 1
  }

  # Pass 2: normalize (linear when possible) and encode. AAC can overshoot the input's
  # true peak on dense transients, so measure the encoded file and, if it exceeds the
  # target, re-encode with that overshoot (+0.2 dB) trimmed off. At most 3 tries.
  mkdir -p "$(dirname "$out")"
  local norm="loudnorm=I=${I}:TP=${TP}:LRA=${LRA}:measured_I=${mi}:measured_TP=${mtp}:measured_LRA=${mlra}:measured_thresh=${mth}:offset=${off}:linear=true:print_format=json"
  local trim=0 pass2 mode otp try
  for try in 1 2 3; do
    pass2=$(ffmpeg -hide_banner -nostdin -nostats -y -i "$in" \
      -af "${fit},${norm},volume=${trim}dB,${fit}" \
      -map_metadata -1 -fflags +bitexact -flags:a +bitexact \
      -ar 48000 -ac 2 -c:a aac -profile:a aac_low -b:a 128k \
      -movflags +faststart "$out" 2>&1)
    mode=$(json_field normalization_type <<<"$pass2")
    otp=$(true_peak "$out")
    if awk -v p="$otp" -v t="$TP" 'BEGIN { exit !(p <= t) }'; then break; fi
    trim=$(awk -v tr="$trim" -v p="$otp" -v t="$TP" 'BEGIN { printf "%.2f", tr - (p - t) - 0.2 }')
    [[ $try -lt 3 ]] || { echo "encode-audio: $out true peak ${otp} dBTP > ${TP} after 3 tries" >&2; exit 1; }
  done
  local bytes
  bytes=$(wc -c <"$out" | tr -d ' ')
  echo "$out"
  echo "  measured I=${mi} LUFS TP=${mtp} dBTP LRA=${mlra} LU -> ${mode:-?} normalization, trim ${trim} dB, encoded TP ${otp} dBTP, ${bytes} bytes"
}

# True peak (dBTP) of an audio file, from ffmpeg's ebur128 summary.
true_peak() {
  ffmpeg -hide_banner -nostdin -nostats -i "$1" -af ebur128=peak=true:framelog=quiet -f null - 2>&1 |
    sed -n '/True peak:/,$ s/^[[:space:]]*Peak:[[:space:]]*\([-0-9.inf]*\) dBFS.*/\1/p' | tail -n 1
}

if [[ $# -eq 0 ]]; then
  encode "$ROOT/design/music/preview/music-35s.wav" "$ROOT/public/audio/music-35s.m4a" 35
  encode "$ROOT/design/music/preview/music-16s.wav" "$ROOT/public/audio/music-16s.m4a" 16
elif [[ $# -eq 3 ]]; then
  encode "$1" "$2" "$3"
else
  echo "usage: scripts/encode-audio.sh [<in.wav> <out.m4a> <seconds>]" >&2
  exit 2
fi
