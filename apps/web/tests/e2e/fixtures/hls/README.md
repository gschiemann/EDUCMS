# Local HLS fixtures (streaming-widget.spec.ts)

Served by `routeFixtureHls` through `page.route` at `https://hls.fixture.invalid/…`;
never fetched from the network. Replaced the public Mux / Apple test streams on
2026-12-04, after the Mux VOD stalled on the WebKit runner on master and PRs.

- `vod/` — one 640x360 rendition, 12 s, 2 s segments (the "VOD" zone).
- `abr/master.m3u8` — four renditions, 256x144 / 640x360 / 1280x720 / 1920x1080,
  so the half-screen zone's CSS-size cap (1280x720 at 1325x758) has a rung
  above it that must NOT play (the 1080p rendition).

Made with ffmpeg 8.1 (`testsrc2`, 25 fps, H.264 constrained baseline, GOP 50 so
every segment starts on a keyframe):

```bash
enc() { ffmpeg -y -f lavfi -i "testsrc2=size=${2}x${3}:rate=25:duration=12" -c:v libx264 -profile:v baseline -pix_fmt yuv420p -preset veryslow -b:v ${4}k -maxrate ${4}k -bufsize $(( $4 * 2 ))k -g 50 -keyint_min 50 -sc_threshold 0 -an -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_filename "$1/seg%02d.mp2t" "$1/index.m3u8"; }
enc vod 640 360 120
enc abr/144 256 144 40; enc abr/360 640 360 100; enc abr/720 1280 720 180; enc abr/1080 1920 1080 260
```

Segments are `.mp2t`, not `.ts`: `next build` type-checks every `*.ts` under
apps/web and fails on binary video. hls.js sniffs the bytes, not the name.

`abr/master.m3u8` is written by hand (its CODECS match each rendition's level).
