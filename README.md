# Jazz FM — Live Request & Queue Studio

Live radio listener music request and queue management web application for **Jazz FM**.

## Features

- **Listener Dashboard**:
  - **Now Playing**: Displays the current track, artist, and remaining time alongside the Jazz FM logo.
  - **Up Next**: Real-time synchronized queue showing upcoming tracks and how many songs are ahead of each track.
  - **Request Track**: Listeners submit their name and a YouTube / YouTube Music link. Track length (and song title/artist when left blank) is detected automatically from the link.
  - **Songs Before Yours**: Shows how many songs are waiting before a listener's track both before and after submitting.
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
