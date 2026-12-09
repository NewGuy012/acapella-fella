<div align="center">
  <img src="./public/logo.svg" alt="Acapella Fella logo" width="96" height="96" />
  <h1>Acapella Fella</h1>
  <p>A 4-track browser a cappella video studio with count-in, overdubbing, metronome, end-trimming, sync nudge, and 2x2 export.</p>
  <p>
    <strong>Live App:</strong> <a href="https://acapella-fella.juyoung-m-yoo.workers.dev/">https://acapella-fella.juyoung-m-yoo.workers.dev/</a>
  </p>

  <p>
    <a href="https://acapella-fella.juyoung-m-yoo.workers.dev/"><img src="https://img.shields.io/badge/Live_Demo-Open_App-22d3ee?style=for-the-badge&logo=cloudflareworkers&logoColor=091122" alt="Live Demo" /></a>
    <img src="https://img.shields.io/badge/Bun-1.4+-f9f1e1?style=for-the-badge&logo=bun&logoColor=14151a" alt="Bun" />
    <img src="https://img.shields.io/badge/React-19-20232a?style=for-the-badge&logo=react&logoColor=61dafb" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-Strict-0f172a?style=for-the-badge&logo=typescript&logoColor=3178c6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Cloudflare_Workers-Edge-18181b?style=for-the-badge&logo=cloudflareworkers&logoColor=f38020" alt="Cloudflare Workers" />
    <img src="https://img.shields.io/badge/Web_Audio-Metronome-091122?style=for-the-badge&color=22d3ee" alt="Web Audio API" />
  </p>
</div>

---

## Features

- **2x2 Vocal Grid**: Record up to 4 video/audio parts with distinct stage accents (Lead, Harmony, Bass, Percussion).
- **Count-In & Toggleable Overdub**: 1-bar visual/audio count-in before recording, plus an option to hear existing tracks while recording new layers.
- **Web Audio Metronome**: Configurable BPM (`40–220`), Tap Tempo, `4/4` / `3/4` / `6/8` signatures, visual beat LEDs, and optional click during playback.
- **Trim & Sync**: Non-destructively trim the end of any clip and nudge latency (`-500ms` to `+500ms`) across solo playback, Play All, looping, and export.
- **Solo, Play All & Export**: Play tracks individually or synchronized together with per-track volume/mute, local IndexedDB persistence, individual downloads, and client-side 2x2 grid video export.
- **Headphones / Raw Vocal Mode**: Choose camera & mic devices, mirror preview, and toggle browser echo cancellation/noise suppression off for clean headphone vocals.

## Quick Start

```bash
bun install
bun dev
```

## Bun Toolchain

```bash
bun run fmt       # Format code with Bun
bun run lint      # Lint with Bun (type-aware + React hooks)
bun run check     # Type-check all tsconfig references
bun test          # Run unit tests with bun:test
bun run verify    # Format check + lint + type-check + tests + build
bun run deploy    # Deploy to Cloudflare Workers via Wrangler
```
