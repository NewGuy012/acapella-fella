# Acapella Fella — Architecture Overview

Acapella Fella is a **browser-first 4-track SATB (Soprano, Alto, Tenor, Bass) a cappella video studio**. All recording, overdub synchronization, Web Audio vocal effects, local persistence, 2x2 grid video rendering, and offline WAV mixing happen directly on the client; the Cloudflare Worker serves the built static SPA and a lightweight health check endpoint.

---

## High-Level System Architecture

```mermaid
flowchart LR
  subgraph Client["Browser Client (React 19 + TypeScript)"]
    UI["UI Layer: App.tsx, HeaderBar, ProjectsSidebar, ProjectDialogs, InfoModal, TrackTile, TransportBar, overlays"]
    Media["Capture, Calibration & Sync (media.ts)"]
    Metro["Web Audio Metronome (metronome.ts)"]
    Timeline["Master Timeline Math (timeline.ts)"]
    FX["Web Audio Vocal FX (effects.ts)"]
    Export["2x2 Video + WAV Exporter (exporter.ts)"]
    Storage["IDB v3 + OPFS Persistence (storage.ts)"]
    Zip[".acapella.zip Codec (projectZip.ts)"]

    UI --> Media
    UI --> Metro
    UI --> Timeline
    UI --> FX
    UI --> Export
    UI --> Storage
    UI --> Zip
    Export --> FX
    Export --> Media
    Export --> Timeline
    Zip --> Timeline
    Storage --> Timeline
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

| Path                                                                                              | Responsibility                                                                                                                              |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| [`index.html`](../index.html)                                                                     | Browser entry HTML loaded by Bun's bundler (`src/react-app/main.tsx`)                                                                       |
| [`wrangler.json`](../wrangler.json)                                                               | Cloudflare Workers config, static asset directory (`./dist/client`), `/api/*` worker-first routing, and SPA fallback                        |
| [`bunfig.toml`](../bunfig.toml)                                                                   | Bun linter (`typeAware`, React hook rules, `button-has-type`) and tab-based formatter config                                                |
| [`tsconfig.json`](../tsconfig.json)                                                               | Root project references separating browser app, worker, and test TypeScript configs                                                         |
| [`src/worker/index.ts`](../src/worker/index.ts)                                                   | Native `ExportedHandler<Env>` serving `GET /api/health`                                                                                     |
| [`src/react-app/App.tsx`](../src/react-app/App.tsx)                                               | Studio state coordinator: capture lifecycle, transport loops, `AudioBuffer` scheduling, dirty tracking, and project workspace actions       |
| [`src/react-app/components/HeaderBar.tsx`](../src/react-app/components/HeaderBar.tsx)             | Brand lockup, live metronome strip, Overdub toggle, Info guide trigger, and Settings popover                                                |
| [`src/react-app/components/ProjectsSidebar.tsx`](../src/react-app/components/ProjectsSidebar.tsx) | Collapsible left sidebar navigation rail (`56px` collapsed) expanding to the Saved Recordings drawer, New/Save/Save As, `.acapella.zip` I/O |
| [`src/react-app/components/ProjectDialogs.tsx`](../src/react-app/components/ProjectDialogs.tsx)   | Accessible modals for naming saved/copied recordings (`SaveProjectModal`) and prompting on unsaved changes (`UnsavedChangesModal`)          |
| [`src/react-app/components/InfoModal.tsx`](../src/react-app/components/InfoModal.tsx)             | Accessible reference modal explaining metronome, overdub, vocal FX, recordings, and local-only storage                                      |
| [`src/react-app/components/overlays.tsx`](../src/react-app/components/overlays.tsx)               | Shared LIFO Escape stack, outside-click popover dismissal, and drag-safe accessible `ModalDialog`                                           |
| [`src/react-app/components/TrackTile.tsx`](../src/react-app/components/TrackTile.tsx)             | Single SATB stage slot: live preview/count-in HUD, playback stage & scrubber, mix controls, FX, EQ & Trim drawers                           |
| [`src/react-app/components/TransportBar.tsx`](../src/react-app/components/TransportBar.tsx)       | Error banner, Play All (`Preparing...` / Pause) / Restart / Loop controls, master timeline scrubber, status pill, Export menu, Clear All    |
| [`src/react-app/components/Icons.tsx`](../src/react-app/components/Icons.tsx)                     | Inline SVG icons shared across controls                                                                                                     |
| [`src/react-app/lib/types.ts`](../src/react-app/lib/types.ts)                                     | Core types (`SlotIndex`, `TrackRecord`, `TrackItem`, `StudioSettings`, `ProjectRecord`, `ProjectSettings`) and bounds                       |
| [`src/react-app/lib/timeline.ts`](../src/react-app/lib/timeline.ts)                               | Pure timeline math, BPM/zoom/trim/offset clamping, global/project settings sanitizers, track metadata validator, and byte formatting        |
| [`src/react-app/lib/media.ts`](../src/react-app/lib/media.ts)                                     | `getUserMedia` constraints, device listing, MIME selection, acoustic calibration, readiness gating, and drift sync                          |
| [`src/react-app/lib/metronome.ts`](../src/react-app/lib/metronome.ts)                             | Shared-clock lookahead Web Audio click scheduler with count-in pre-roll, phase re-anchoring, and tab-lag catch-up                           |
| [`src/react-app/lib/effects.ts`](../src/react-app/lib/effects.ts)                                 | Per-track Web Audio vocal FX graph (Tone, 3-band EQ, leveler, reverb, echo) and fallback `MediaElementAudioSourceNode` caching              |
| [`src/react-app/lib/exporter.ts`](../src/react-app/lib/exporter.ts)                               | Client-side 2x2 grid video renderer (`MediaRecorder`, configurable aspect/resolution/outlines) and offline stereo WAV mixer                 |
| [`src/react-app/lib/storage.ts`](../src/react-app/lib/storage.ts)                                 | IndexedDB (`acapella-fella-db`, v3) for `settings`/`projects`, OPFS primary media storage, IDB fallback, key validation, and orphan GC      |
| [`src/react-app/lib/projectZip.ts`](../src/react-app/lib/projectZip.ts)                           | Zero-dependency `.acapella.zip` backup codec: STORE export + bounded CRC32-verified STORE/DEFLATE import                                    |

---

## Key Runtime Flows

### 1. Recording & Overdubbing

Recording happens slot-by-slot (`0..3`) with a preparing guard during camera/mic startup, a 1-bar count-in, and optional synchronized playback of existing tracks:

```mermaid
sequenceDiagram
  actor Singer
  participant App as "App.tsx"
  participant Media as "getUserMedia + MediaRecorder"
  participant Metro as "MetronomeEngine"
  participant Audio as "AudioBuffer Overdub + Videos"

  Singer->>App: Click Record on slot
  App->>App: Enter "preparing" phase, stop transport, resume AudioContext
  App->>Media: Request camera + mic (rawVocalMode disables AEC/NS/AGC)
  App->>Metro: start(countInBars = 1, preRollLeadSec = 0.5)
  Metro-->>App: onBeat (updates beat LEDs + countdown)
  opt Metronome Sync On or Overdubbing existing tracks
    Metro-->>App: onPreRoll (~0.5s before downbeat)
    App->>Media: recorder.start(250)
    opt Overdub enabled
      App->>Audio: scheduleTracksAudio(downbeatAudioTime)
    end
  end
  Metro-->>App: onCountInComplete (downbeat)
  opt Overdub enabled
    App->>Audio: syncVideosToMaster(elapsed, true, excludeSlot)
  end
  Singer->>App: Click Stop
  App->>Media: recorder.stop()
  Media-->>App: Recorded Blob
  App->>App: resolveBlobDuration + decodeTrackBlob + compute trimStartSec/syncOffsetMs
  App->>App: Store TrackItem in React state (in-memory)
```

- **Unified clock, pre-roll & latency compensation:** `MetronomeEngine` shares the studio's playback `AudioContext`, schedules `AudioBufferSourceNode` overdubs cleanly onto the downbeat, and (whenever `Metronome Sync` is enabled or `Overdub` is active with existing tracks) pre-rolls `MediaRecorder` for ~0.5s via `trimStartSec` while pre-filling calibrated (`runSyncCalibration`, using video+audio when available) or estimated (`getEstimatedRecordingLatencyMs` combining output, `MediaTrackSettings.latency`, and a conservative floor) latency compensation (`syncOffsetMs`). Changing Microphone or toggling `Headphones / Raw Vocal` resets calibrated latency to `0` (`Auto`).
- **Session cancellation & duration ceiling:** `captureSessionRef` increments on abort/error/unmount so late `getUserMedia`, `MetronomeEngine`, or `resolveBlobDuration` callbacks become no-ops, and live takes auto-stop at the 15-minute (`900s`) track ceiling so every recording stays valid for local saving and offline audio export.

### 2. Web Audio Playback & Vocal FX Pipeline

Each recorded track is decoded into an `AudioBuffer` and routed through a per-track Web Audio FX graph (`createTrackFxChain`) while keeping `<video>` elements muted for frame-synced visuals, so live playback, 2x2 video export, and offline WAV export sound identical:

```mermaid
flowchart LR
  Buf["AudioBufferSourceNode (primary)"] --> Tone["lowFilter -> highFilter (Tone)"]
  Video["HTMLVideoElement (decode fallback via WeakMap)"] -.-> Tone
  Tone --> EQ["eqBass -> eqMid -> eqHigh (3-Band EQ)"]
  EQ --> Comp["DynamicsCompressor + makeupGain (Leveler)"]
  Comp --> Dry["dryGain"]
  Comp --> Verb["ConvolverNode -> reverbDamp -> reverbGain"]
  Comp --> Echo["DelayNode -> echoFilter -> echoGain (+ echoFeedback loop)"]
  Dry --> Out["outputGain (volume / mute)"]
  Verb --> Out
  Echo --> Out
  Out --> Dest["AudioContext.destination (live), MediaStreamAudioDestinationNode (video), or OfflineAudioContext (WAV)"]
```

- **Fallback StrictMode & re-mount safety:** If `decodeAudioData` fails for a track, playback falls back to `syncMediaElementFx`, which caches each `MediaElementAudioSourceNode` in a `WeakMap<HTMLMediaElement, BoundMediaSource>` (preventing `InvalidStateError` on re-mount) and disposes/rebuilds only downstream FX nodes.

### 3. Timeline Synchronization & Export

- **Non-destructive timing:** Each track keeps its raw `Blob` and applies `trimStartSec` (count-in pre-roll trim), `trimEndSec` (clip end), and `syncOffsetMs` (`-1000ms` to `+1000ms`) dynamically via `getTrackVideoTime(masterTimeSec, syncOffsetMs, trimStartSec)`.
- **Play All vs. Solo:** `App.tsx` eagerly decodes audio and warms `<video>` buffers (`isEagerPreparingPlayAll` / `EAGER_PLAYBACK_READY_TIMEOUT_MS`) while keeping **Play All** disabled until ready, gates playback start on `waitForPlaybackReady`, schedules decoded `AudioBufferSourceNode`s through `createTrackFxChain` on the shared `AudioContext` clock (`playbackClockRef`) with fallback to element playback when audio is unavailable/suspended, keeps muted `<video>` elements frame-synced via `syncVideoPlayback` (rate-steering small drift and hard-seeking on Restart / loop wrap), supports per-track scrubbing (`TrackTile` slider), and phase-locks `Play Click` across seeks, restarts, and loop wraps.
- **2x2 Video & Audio WAV Export (`exporter.ts`):**
  - `exportGridVideo` loads each recorded clip into an offscreen `<video>` + decoded `AudioBuffer`, awaits readiness and primes initial frames, fails fast if the tab hides or `AudioContext` stays or becomes suspended, draws the `30fps` 2x2 rounded-tile canvas at the selected aspect ratio, resolution, and track outline style, mixes audio through `createTrackFxChain` into a `MediaStreamAudioDestinationNode`, and captures via `MediaRecorder` with `AbortSignal` cancellation and full `finally` cleanup.
  - `exportGridAudio` decodes audible tracks into an `OfflineAudioContext`, routes each through `createTrackFxChain` honoring `trimStartSec`, `trimEndSec`, and `syncOffsetMs`, enforces the 15-minute track duration ceiling and WAV size limit, and encodes the mixed stereo render into a 16-bit PCM WAV blob.

### 4. Scratchpad, Local Recordings & Portable Backups (`storage.ts`, `projectZip.ts`)

- **Scratchpad + Explicit Save:** New sessions always start on a clean in-memory scratchpad while global hardware/workflow defaults persist under key `"studio"` in IndexedDB (`settings` store). Recorded `TrackItem` object URLs are revoked when tracks are replaced, deleted, cleared, switched, or unmounted, and `beforeunload` warns only when `isDirty` or capture/export is active.
- **IndexedDB v3 + OPFS (`acapella-fella-db`, version 3):** Retires legacy v1 `tracks`, keeps `settings`, and adds `projects` (metadata + 7 per-project `ProjectSettings`) plus `projectBlobs` (fallback-only blob store). Primary media storage writes non-empty track blobs under OPFS `/projects/<projectId>/<blobKey>` with single-segment key validation, skips rewriting unchanged blobs (`persistedBlobKey`) during FX/mix/trim re-saves, rolls back newly written blobs on commit errors, deletes superseded blobs only after IDB commits, and runs serialized startup orphan GC (`cleanupOrphanedProjectBlobs`).
- **Portable `.acapella.zip` Backups (`projectZip.ts`):** Builds zero-dependency STORE-mode `.acapella.zip` archives (`manifest.json` + `tracks/<part>.<ext>`) and strictly validates STORE and DEFLATE imports (comment-safe EOCD scanning, CRC32 verification, path traversal checks, 2 GiB aggregate / per-entry size caps, 15-minute max track duration, and `sanitizeTrackMetadata`) as brand-new local recordings.

---

## Development & Verification

- `bun dev` — Start Bun's native HTML dev server on port `5173`.
- `bun run verify` — Run formatting check, zero-warning lint, multi-project TypeScript check (`tsconfig.app.json`, `tsconfig.worker.json`, `tsconfig.test.json`, `tsconfig.worker.test.json`), `bun test`, and production build into `dist/client`.
- `bun run deploy` — Build client assets and deploy the Worker + assets via Wrangler.
