# Acapella Fella — Architecture Overview

Acapella Fella is a **browser-first 4-track SATB (Soprano, Alto, Tenor, Bass) a cappella video studio**. All recording, overdub synchronization, Web Audio vocal effects, local persistence, and 2x2 grid video rendering happen directly on the client; the Cloudflare Worker serves the built static SPA and a lightweight health check endpoint.

---

## High-Level System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Client (React 19 + TypeScript)"]
    UI["UI Layer: App.tsx, HeaderBar, TrackTile, TransportBar"]
    Media["Capture & Devices (media.ts)"]
    Metro["Web Audio Metronome (metronome.ts)"]
    Timeline["Master Timeline Math (timeline.ts)"]
    FX["Web Audio Vocal FX (effects.ts)"]
    Export["2x2 Canvas + Audio Exporter (exporter.ts)"]
    IDB["IndexedDB Persistence (storage.ts)"]

    UI --> Media
    UI --> Metro
    UI --> Timeline
    UI --> FX
    UI --> Export
    UI --> IDB
    Export --> FX
    Export --> Timeline
  end

  subgraph Edge["Cloudflare Workers (wrangler.json)"]
    Assets["Static Assets (dist/client SPA)"]
    Worker["Worker Fetch Handler (src/worker/index.ts)"]
  end

  Client -- "GET /" --> Assets
  Client -- "GET /api/health" --> Worker
```

---

## Repository Map

| Path                                                                                     | Responsibility                                                                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`index.html`](index.html)                                                               | Browser entry HTML loaded by Bun's bundler (`src/react-app/main.tsx`)                                  |
| [`wrangler.json`](wrangler.json)                                                         | Cloudflare Workers config, static asset directory (`./dist/client`), and SPA routing                   |
| [`bunfig.toml`](bunfig.toml)                                                             | Bun linter (`typeAware`, React hook rules, `button-has-type`) and tab-based formatter config           |
| [`tsconfig.json`](tsconfig.json)                                                         | Root project references separating browser app, worker, and test TypeScript configs                    |
| [`src/worker/index.ts`](src/worker/index.ts)                                             | Native `ExportedHandler<Env>` serving `GET /api/health`                                                |
| [`src/react-app/App.tsx`](src/react-app/App.tsx)                                         | Studio state coordinator: capture lifecycle, transport loops, FX binding, and debounced storage        |
| [`src/react-app/components/HeaderBar.tsx`](src/react-app/components/HeaderBar.tsx)       | Brand bar, Info modal, Audio/Cam popover, Export action, metronome controls, and Overdub toggle        |
| [`src/react-app/components/TrackTile.tsx`](src/react-app/components/TrackTile.tsx)       | Single SATB stage slot: live preview/count-in HUD, playback stage, mix controls, FX & Trim drawers     |
| [`src/react-app/components/TransportBar.tsx`](src/react-app/components/TransportBar.tsx) | Error banner, Play All / Restart / Loop controls, master timeline scrubber, status pill, and Clear All |
| [`src/react-app/components/Icons.tsx`](src/react-app/components/Icons.tsx)               | Inline SVG icons shared across controls                                                                |
| [`src/react-app/lib/types.ts`](src/react-app/lib/types.ts)                               | Core types (`SlotIndex`, `TrackRecord`, `TrackItem`, `StudioSettings`) and SATB slot constants         |
| [`src/react-app/lib/timeline.ts`](src/react-app/lib/timeline.ts)                         | Pure timeline math: BPM/trim/offset clamping, master duration, tap tempo, and time formatting          |
| [`src/react-app/lib/media.ts`](src/react-app/lib/media.ts)                               | `getUserMedia` constraint builder, recorder MIME selection, duration probing, and downloads            |
| [`src/react-app/lib/metronome.ts`](src/react-app/lib/metronome.ts)                       | Lookahead Web Audio click scheduler with count-in callbacks and background-tab lag catch-up            |
| [`src/react-app/lib/effects.ts`](src/react-app/lib/effects.ts)                           | Per-track Web Audio vocal FX graph (EQ, leveler, reverb, echo) and safe source-node caching            |
| [`src/react-app/lib/exporter.ts`](src/react-app/lib/exporter.ts)                         | Client-side 2x2 `1280x720` canvas + Web Audio mixed video renderer (`MediaRecorder`)                   |
| [`src/react-app/lib/storage.ts`](src/react-app/lib/storage.ts)                           | IndexedDB (`acapella-fella-db`) read/write wrappers for `tracks` blobs and `settings`                  |

---

## Key Runtime Flows

### 1. Recording & Overdubbing

Recording happens slot-by-slot (`0..3`) with a 1-bar count-in and optional simultaneous playback of existing tracks:

```mermaid
sequenceDiagram
  actor Singer
  participant App as "App.tsx"
  participant Media as "getUserMedia + MediaRecorder"
  participant Metro as "MetronomeEngine"
  participant Videos as "Existing Track Videos"
  participant IDB as "IndexedDB (storage.ts)"

  Singer->>App: Click Record on slot
  App->>App: Stop active transport, resume playback AudioContext
  App->>Media: Request camera + mic (rawVocalMode disables AEC/NS/AGC)
  App->>Metro: start(countInBars = 1)
  Metro-->>App: onBeat (updates beat LEDs + countdown)
  Metro-->>App: onCountInComplete
  App->>Media: recorder.start(250)
  opt Overdub enabled
    App->>Videos: syncVideosToMaster(elapsed, true, excludeSlot)
  end
  Singer->>App: Click Stop
  App->>Media: recorder.stop()
  Media-->>App: Recorded Blob
  App->>App: resolveBlobDuration() + commit TrackItem + revoke old URL
  App->>IDB: saveTrack(record)
```

- **Unified clock & pre-roll alignment:** `MetronomeEngine` shares the studio's playback `AudioContext`, schedules `AudioBufferSourceNode` overdubs cleanly onto the downbeat, and (when `Metronome Sync` is enabled) pre-rolls `MediaRecorder` for ~0.5s via `trimStartSec` while pre-filling device latency compensation (`syncOffsetMs`).
- **Session cancellation:** `captureSessionRef` increments on abort/error/unmount so late `getUserMedia`, `MetronomeEngine`, or `resolveBlobDuration` callbacks become no-ops.

### 2. Web Audio Playback & Vocal FX Pipeline

Each recorded `<video>` element is routed through a per-track Web Audio graph so live playback and exported video sound identical:

```mermaid
flowchart LR
  Video["HTMLVideoElement"] -->|"createMediaElementSource (cached in WeakMap)"| EQ["lowFilter -> highFilter (Tone EQ)"]
  EQ --> Comp["DynamicsCompressor + makeupGain (Leveler)"]
  Comp --> Dry["dryGain"]
  Comp --> Verb["ConvolverNode -> reverbDamp -> reverbGain"]
  Comp --> Echo["DelayNode -> echoFilter -> echoGain (+ echoFeedback loop)"]
  Dry --> Out["outputGain (volume / mute)"]
  Verb --> Out
  Echo --> Out
  Out --> Dest["AudioContext.destination (live) or MediaStreamAudioDestinationNode (export)"]
```

- **StrictMode & re-mount safety:** A browser `HTMLMediaElement` throws `InvalidStateError` if passed to `createMediaElementSource` more than once. `syncMediaElementFx` caches the created `MediaElementAudioSourceNode` in a `WeakMap<HTMLMediaElement, BoundMediaSource>` and disposes/rebuilds only the downstream FX nodes when needed.

### 3. Timeline Synchronization & 2x2 Export

- **Non-destructive timing:** Each track keeps its raw `Blob` and applies `trimStartSec` (count-in pre-roll trim), `trimEndSec` (clip end), and `syncOffsetMs` (`-1000ms` to `+1000ms`) dynamically via `getTrackVideoTime(masterTimeSec, syncOffsetMs, trimStartSec)`.
- **Play All vs. Solo:** `App.tsx` plays decoded `AudioBufferSourceNode`s through `createTrackFxChain` on the shared `AudioContext` clock (`playAnchorAudioTimeRef`) while keeping muted `<video>` elements frame-synced (and phase-locking `Play Click` across seeks, restarts, and loop wraps).
- **2x2 Export (`exporter.ts`):** Decodes each recorded blob into an offscreen `<video>` and `AudioBuffer`, draws the 2x2 rounded-tile layout (`1280x720`, `30fps`) on a `<canvas>`, routes every slot through `createTrackFxChain` into a `MediaStreamAudioDestinationNode`, and records the combined stream via `MediaRecorder` with `AbortSignal` cancellation and full cleanup in `finally`.

### 4. Local Storage (`storage.ts`)

- IndexedDB database `acapella-fella-db` has two stores:
  - `tracks` (keyed by slot `id`: `0 | 1 | 2 | 3`, storing video `Blob`, mix levels, trim, sync offset, mirror flag, and `TrackEffects`).
  - `settings` (key `"studio"`, storing `StudioSettings`).
- Interactive track edits (volume, FX, trim, sync) update React state purely and debounce `saveTrack` per slot (`250ms`), flushing pending writes on unmount and cancelling them if a slot is retaken, deleted, or cleared.

---

## Development & Verification

- `bun dev` — Start Bun's native HTML dev server on port `5173`.
- `bun run verify` — Run formatting check, zero-warning lint, multi-project TypeScript check (`tsconfig.app.json`, `tsconfig.worker.json`, `tsconfig.test.json`, `tsconfig.worker.test.json`), `bun test`, and production build into `dist/client`.
- `bun run deploy` — Build client assets and deploy the Worker + assets via Wrangler.
