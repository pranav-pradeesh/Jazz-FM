# Jazz FM — Live Request & Queue Studio

Live radio listener music request and queue management web application for **Jazz FM**.

## Features

- **Live FM Streaming**:
  - **Connected to a live stream**: The site plays an external live audio stream (Icecast / MP3). Default stream: `https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3`, configurable via `LIVE_STREAM_URL`.
  - **No "what's next"**: Listeners never see upcoming tracks. No queue preview, no next-track info.
  - **Real audio-reactive visualizer**: A live equalizer driven by the Web Audio API `AnalyserNode` — bar heights follow actual frequency bands and react to the beat. When the stream is live but no samples are readable, it falls back to a repeating animation; when offline it shows a static "Offline" state. Liveness is probed server-side (`GET /api/stream-status`, checks Icecast `/status-json.xsl` with a stream-data fallback) and re-checked periodically; audio playback corroborates it.
  - **No play/pause button; plays automatically on startup.** Audible autoplay is attempted first; if the browser blocks it, the stream falls back to muted autoplay and unmutes on the first user interaction. Live streams auto-reconnect. Mute + volume are available.
  - **Same-origin audio proxy** (`GET /api/stream-proxy`): the server streams the external live source through this origin, so no CORS issues and Web Audio can read samples.
- **Listener Dashboard**:
  - **Request Track**: Listeners submit their name and a YouTube / YouTube Music link. Track length (and song title/artist when left blank) is detected automatically from the link.
- **Hidden Admin Studio Panel**:
  - Protected behind passcode authentication (`ADMIN_PASSCODE` or first-time setup).
  - View sender names and copy/open YouTube Music links for laptop playback.
  - Manage requests (`Approve`, `Set Pending`, `Play Now`, `Remove`, `Play Next Track`, `Stop Playing`, `Clear Queue`).
  - Toggle listener requests (`Open`/`Paused`) and listener voting (`Enable Voting`/`Disable Voting`).
  - View the **Recently Played** log (last 5 tracks played or removed from the queue).

## Where to Open the Admin Panel

The admin sign-in is hidden from public listeners. Open it using any of these methods:

- Visit `/admin` (for example, `http://localhost:3000/admin`)
- Visit `/?admin=1`
- Press `Ctrl + Shift + A` (Windows/Linux) or `Cmd + Shift + A` (macOS)

## Local Development & Production

```bash
npm install
npm run dev
```

Set an admin passcode in `.env` (see `.env.example`):

```env
ADMIN_PASSCODE=your-secure-passcode
# Live FM stream the site plays (Icecast/MP3). Defaults to https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3
LIVE_STREAM_URL=https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3
```

If `ADMIN_PASSCODE` is not set, the first visit to `/admin` creates one. The hashed passcode is persisted to `.data/admin-credentials.json` (gitignored) so it survives restarts.

Run the unit tests:

```bash
npm test
```

Build and run in production mode:

```bash
npm run build
NODE_ENV=production npm start
```

On Windows PowerShell, set the environment variable first:

```powershell
$env:NODE_ENV = 'production'; npm start
```
