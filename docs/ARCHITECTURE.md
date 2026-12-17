# Acapella Fella — Architecture Overview

Acapella Fella is a **browser-local, 4-track SATB (Soprano, Alto, Tenor, Bass) a cappella video studio**. Recording, overdub sync, vocal effects, local storage, 2x2 grid video rendering, and stereo WAV mixing all run on the client. Cloudflare Workers serves the static SPA and a `GET /api/health` endpoint.

---

## System Overview

```mermaid
flowchart LR
  subgraph Client["Browser Client (React 19 + TypeScript)"]
    UI["Studio UI (App.tsx, components/)"]
    Media["Capture & Sync (media.ts)"]
    Metro["Metronome (metronome.ts)"]
    Timeline["Timeline Math (timeline.ts)"]
    FX["Vocal FX Graph (effects.ts)"]
    Export["Video & WAV Export (exporter.ts)"]
    Storage["OPFS + IndexedDB (storage.ts)"]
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
    Assets["Static SPA (dist/client)"]
    Worker["Worker Handler (src/worker/index.ts)"]
  end

  Client -- "GET /" --> Assets
  Client -- "GET /api/health" --> Worker
```

---

## Module Map

| Path                                                                    | Responsibility                                                                                |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`index.html`](../index.html), [`wrangler.json`](../wrangler.json)      | Browser entry (`src/react-app/main.tsx`) and Cloudflare Workers SPA + `/api/*` routing        |
| [`src/worker/index.ts`](../src/worker/index.ts)                         | Edge Worker serving `GET /api/health`                                                         |
| [`src/react-app/App.tsx`](../src/react-app/App.tsx)                     | Top-level studio state: recording, transport playback, audio scheduling, and saved recordings |
| [`src/react-app/components/`](../src/react-app/components)              | UI controls (`HeaderBar`, `TrackTile`, `TransportBar`, `ProjectsSidebar`, dialogs, modals)    |
| [`src/react-app/lib/types.ts`](../src/react-app/lib/types.ts)           | Track, project, and studio settings types and limits                                          |
| [`src/react-app/lib/timeline.ts`](../src/react-app/lib/timeline.ts)     | Timeline math, bounds clamping, and settings/metadata validation                              |
| [`src/react-app/lib/media.ts`](../src/react-app/lib/media.ts)           | Camera/mic setup, MIME selection, latency calibration, and video drift sync                   |
| [`src/react-app/lib/metronome.ts`](../src/react-app/lib/metronome.ts)   | Lookahead Web Audio metronome with 1-bar count-in and pre-roll triggers                       |
| [`src/react-app/lib/effects.ts`](../src/react-app/lib/effects.ts)       | Per-track Web Audio FX graph (tone, 3-band EQ, leveler, reverb, echo)                         |
| [`src/react-app/lib/exporter.ts`](../src/react-app/lib/exporter.ts)     | Client-side 2x2 grid video renderer and offline stereo WAV mixer                              |
| [`src/react-app/lib/storage.ts`](../src/react-app/lib/storage.ts)       | OPFS track media + IndexedDB settings/metadata (with IDB blob fallback)                       |
| [`src/react-app/lib/projectZip.ts`](../src/react-app/lib/projectZip.ts) | Portable `.acapella.zip` export and validated import                                          |

---

## Core Runtime Flows

### 1. Recording & Overdubbing

Tracks record one slot (`0–3`) at a time with a camera/mic prep step, a 1-bar count-in, and optional playback of existing layers:

```mermaid
sequenceDiagram
  actor Singer
  participant App as "Studio (App.tsx)"
  participant Media as "Camera & Mic"
  participant Metro as "Metronome"
  participant Overdub as "Existing Tracks"

  Singer->>App: Record slot
  App->>App: Enter preparing state & resume AudioContext
  App->>Media: Open camera + mic (Raw Vocal turns off AEC/NS/AGC)
  App->>Metro: Start 1-bar count-in (0.5s pre-roll lead)
  Metro-->>App: Beat ticks (LEDs + countdown)
  opt Metronome Sync or Overdub enabled
    Metro-->>App: Pre-roll (~0.5s before downbeat)
    App->>Media: Start MediaRecorder
    opt Overdub enabled
      App->>Overdub: Schedule track audio at downbeat
    end
  end
  Metro-->>App: Count-in complete (downbeat)
  opt Overdub enabled
    App->>Overdub: Start & sync muted track videos
  end
  Singer->>App: Stop (or auto-stop at 15 min)
  App->>Media: Stop recorder & collect Blob
  App->>App: Decode audio, trim pre-roll & apply sync offset
```

- **Shared clock & pre-roll:** The metronome shares the studio `AudioContext` so overdub audio locks to the downbeat. When **Metronome Sync** or **Overdub** is active, recording starts ~0.5s early (trimmed non-destructively) and applies calibrated or estimated latency compensation.
- **Safety limits:** Aborting or unmounting cancels pending callbacks cleanly, switching mics or **Headphones / Raw Vocal** resets calibrated latency to `Auto` (`0`), and live takes auto-stop at 15 minutes (`900s`).

### 2. Vocal FX & Playback

Every track decodes to an `AudioBuffer` and runs through the same Web Audio FX chain while `<video>` elements stay muted for visuals—keeping live playback, video export, and WAV export identical:

```mermaid
flowchart LR
  Src["Decoded AudioBuffer (or video fallback)"] --> Tone["Tone Filter"]
  Tone --> EQ["3-Band EQ"]
  EQ --> Comp["Leveler"]
  Comp --> Dry["Dry"]
  Comp --> Verb["Reverb"]
  Comp --> Echo["Echo"]
  Dry --> Out["Volume / Mute"]
  Verb --> Out
  Echo --> Out
  Out --> Dest["Live Output / Video Export / Offline WAV"]
```

- **Audio/video alignment:** **Play All** pre-warms buffers before starting, schedules audio on the shared `AudioContext` clock, and gently rate-steers muted `<video>` elements (`media.ts`) to stay frame-synced across seeks, restarts, and loops.
- **Decode fallback:** If audio decoding fails for a clip, playback falls back to the `<video>` element's media source (cached safely across React re-mounts).

### 3. Timeline Edits & Export

- **Non-destructive timing:** Original track blobs never change; start trim, end trim, and sync nudge (`±1000ms`) apply dynamically during playback and export (`timeline.ts`).
- **2x2 video export (`exporter.ts`):** Draws active clips to a `30fps` 2x2 canvas (aspect ratio, resolution, outlines), mixes track audio through the FX chain, and captures via `MediaRecorder`. Supports cancellation and fails fast if the tab hides or audio suspends.
- **Stereo WAV export (`exporter.ts`):** Renders audible tracks through the FX chain in an `OfflineAudioContext` and encodes a 16-bit PCM stereo `.wav` file.

### 4. Local Storage & `.acapella.zip` Backups

- **Scratchpad + explicit save:** New sessions start on an in-memory scratchpad while global studio defaults persist in IndexedDB. Leaving the page warns only when unsaved edits exist or capture/export is running.
- **OPFS + IndexedDB (`storage.ts`):** Project metadata and settings live in IndexedDB (`acapella-fella-db` v3). Track blobs write to OPFS (with an IndexedDB fallback store); re-saves skip unchanged blobs, roll back failed writes, and clean up orphaned blobs on startup.
- **Portable `.acapella.zip` (`projectZip.ts`):** Exports uncompressed archives (`manifest.json` + `tracks/`) and validates CRC32, paths, file sizes, and track durations when importing backups as new local projects.

---

## Development & Verification

- `bun dev` — Start Bun's dev server on port `5173`.
- `bun run verify` — Run formatting check, zero-warning lint, TypeScript checks, `bun test`, and production build (`dist/client`).
- `bun run deploy` — Build client assets and deploy to Cloudflare Workers via Wrangler.
