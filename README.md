<div align="center">
  <img src="./public/logo.svg" alt="Acapella Fella logo" width="88" height="88" />
  <h1>Acapella Fella</h1>
  <p>A 4-track, browser-local SATB a cappella video studio — record, overdub, mix, and export without accounts or server uploads.</p>
  <p>
    <strong>Live App:</strong> <a href="https://acapella-fella.juyoung-m-yoo.workers.dev/">https://acapella-fella.juyoung-m-yoo.workers.dev/</a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Bun-1.4+-f9f1e1?style=for-the-badge&logo=bun&logoColor=14151a" alt="Bun" />
    <img src="https://img.shields.io/badge/React-19-20232a?style=for-the-badge&logo=react&logoColor=61dafb" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-0f172a?style=for-the-badge&logo=typescript&logoColor=3178c6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-18181b?style=for-the-badge&logo=cloudflareworkers&logoColor=f38020" alt="Cloudflare Workers" />
  </p>

  <p>
    <img src="./docs/screenshot.png" alt="Acapella Fella 4-track SATB vocal studio interface" width="840" />
  </p>
</div>

---

> [!IMPORTANT]
> **100% Browser-Local:** Nothing is uploaded to a server. Unsaved takes clear on page refresh. Click **Save** to store recordings locally in your browser, or export a **`.acapella.zip`** backup to keep a copy on disk.

## Features

- **4-Track SATB Grid:** Record Soprano, Alto, Tenor, and Bass in a customizable 2x2 layout (aspect ratio, resolution, track colors, and zoom).
- **Count-In & Overdub:** 1-bar visual/audio count-in before recording, with toggleable overdub to hear existing parts while singing new layers.
- **Metronome & Sync:** Adjustable tempo (`40–220` BPM), Tap Tempo, `4/4` / `3/4` / `6/8` time signatures, **Metronome Sync**, acoustic **Calibrate Sync**, and per-track `±1000ms` nudge.
- **Mix, Trim & Vocal FX:** Non-destructive end-trimming, volume/mute, Reverb, Echo, Tone presets, Leveler, and 3-band EQ (per track or **Add to All**).
- **Playback & Export:** Solo or synchronized **Play All** with looping, single-clip downloads, **2x2 grid video**, and **stereo WAV** export.
- **Recordings & Backups:** Save, rename, duplicate, and switch recordings in the **Recordings** sidebar, or export and import portable `.acapella.zip` archives.
- **Camera & Mic Controls:** Pick camera and mic inputs, mirror preview, and toggle **Headphones / Raw Vocal** for cleaner headphone singing.

## Development

```bash
bun install       # Install dependencies
bun dev           # Start local dev server (http://localhost:5173)
bun run verify    # Format check, lint, type-check, tests, and production build
bun run deploy    # Build and deploy to Cloudflare Workers
```

Other scripts: `bun run fmt`, `bun run lint`, `bun run check`, `bun test`, and `bun run preview` (see [`package.json`](./package.json)).

For architecture details and module maps, see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md).
