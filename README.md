<div align="center">
  <img src="./public/logo.svg" alt="Acapella Fella logo" width="96" height="96" />
  <h1>Acapella Fella</h1>
  <p>A 4-track, 100% browser-local a cappella video studio with count-in, overdubbing, metronome sync, end-trimming, latency calibration &amp; nudge, vocal FX, and 2x2 video or audio WAV export—no accounts or server uploads.</p>
  <p>
    <strong>Live App:</strong> <a href="https://acapella-fella.juyoung-m-yoo.workers.dev/">https://acapella-fella.juyoung-m-yoo.workers.dev/</a>
  </p>

  <p>
    <a href="https://acapella-fella.juyoung-m-yoo.workers.dev/"><img src="https://img.shields.io/badge/Live_Demo-Open_App-22d3ee?style=for-the-badge&logo=cloudflareworkers&logoColor=091122" alt="Live Demo" /></a>
    <img src="https://img.shields.io/badge/Bun-1.4+-f9f1e1?style=for-the-badge&logo=bun&logoColor=14151a" alt="Bun" />
    <img src="https://img.shields.io/badge/React-19-20232a?style=for-the-badge&logo=react&logoColor=61dafb" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-0f172a?style=for-the-badge&logo=typescript&logoColor=3178c6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-18181b?style=for-the-badge&logo=cloudflareworkers&logoColor=f38020" alt="Cloudflare Workers" />
    <img src="https://img.shields.io/badge/Web_Audio-Metronome_%26_FX-091122?style=for-the-badge&color=22d3ee" alt="Web Audio API" />
  </p>

  <p>
    <img src="./docs/screenshot.png" alt="Acapella Fella 4-track SATB vocal studio interface" width="840" />
  </p>
</div>

---

> [!IMPORTANT]
> **100% Local-Only Storage:** Everything runs in your browser with no accounts, cloud sync, or server uploads. Unsaved takes reset on page refresh unless you click **Save** (storing multi-track recordings locally in OPFS + IndexedDB) or export a **`.acapella.zip`** backup archive that survives full browser data resets.

## Features

- **Local Recordings & `.acapella.zip` Backups**: Save, load, rename, duplicate, delete, and switch between multi-track SATB recordings (including clips, trims, sync offsets, volumes, mutes, vocal FX, and tempo/layout settings) via the **Recordings** sidebar, plus export/import portable `.acapella.zip` archives.

- **2x2 SATB Vocal Grid & Layout**: Record up to 4 vocal parts (Soprano, Alto, Tenor, Bass) with configurable aspect ratio (`16:9` / `4:3` / `1:1` / `9:16`), resolution (`480p` / `720p` / `1080p`), track colors (`Part Colors` / `Custom Color` / `None`), and a `50%–200%` stage zoom control.
- **Count-In & Toggleable Overdub**: 1-bar visual/audio count-in before recording, plus an option to hear existing tracks while recording new layers.
- **Web Audio Metronome & Sync Lock**: Configurable BPM (`40–220`), Tap Tempo, `4/4` / `3/4` / `6/8` signatures, visual beat LEDs, standalone Test click, optional Play Click during playback, and **Metronome Sync** (tempo lock, shared `AudioContext` clock, pre-roll alignment, and acoustic **Calibrate Sync**).
- **Trim, Sync & Vocal FX**: Non-destructively trim clip ends, nudge latency (`-1000ms` to `+1000ms`), and apply per-track Web Audio effects (Reverb, Echo, Tone EQ, Leveler), 3-band EQ (`High`, `Mid`, `Bass`), and **Add to All** across playback and exports.
- **Solo, Play All & Export**: Play tracks individually or synchronized together with per-track volume/mute, individual downloads, client-side **2x2 grid video export**, and **Audio-Only stereo WAV export**.
- **Headphones / Raw Vocal Mode**: Choose camera & mic devices, mirror preview, and toggle browser echo cancellation/noise suppression off for clean headphone vocals.

## Quick Start

```bash
bun install
bun dev
```

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for a high-level system overview, module map, and data/audio flow diagrams.

## Bun Toolchain

```bash
bun run fmt       # Format code with Bun
bun run lint      # Lint with Bun (type-aware + React hooks)
bun run check     # Type-check all tsconfig references
bun test          # Run unit tests with bun:test
bun run verify    # Format check + lint + type-check + tests + build
bun run deploy    # Deploy to Cloudflare Workers via Wrangler
```
