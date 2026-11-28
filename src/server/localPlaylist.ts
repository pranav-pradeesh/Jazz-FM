import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { parseFile, selectCover, type IPicture } from 'music-metadata';

export interface LocalTrack {
  id: string;
  title: string;
  artist: string;
  album?: string;
  durationSec: number;
  /** Path relative to the playlist root. */
  relPath: string;
  /** Absolute path on the server (admin-only). */
  localPath: string;
  /** Server-relative URL for embedded/sidecar cover art. */
  coverUrl: string | null;
  /** Server-relative URL to stream the audio file. */
  audioUrl: string;
  source: 'playlist';
}

interface CoverCacheEntry {
  mime: string;
  data: Buffer;
}

const AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
  '.wav',
  '.wma',
  '.aiff',
  '.aif',
  '.ape',
]);

const SIDECAR_COVER_NAMES = [
  'cover.jpg',
  'cover.jpeg',
  'cover.png',
  'cover.webp',
  'folder.jpg',
  'folder.jpeg',
  'folder.png',
  'album.jpg',
  'album.png',
  'front.jpg',
  'front.png',
];

const COVER_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const PLAYLIST_CACHE_TTL_MS = 10_000;
const MAX_TRACKS = 2000;

let cache: { at: number; root: string; tracks: LocalTrack[] } | null = null;
const coverCache = new Map<string, CoverCacheEntry>();

export function getPlaylistRoot(): string | null {
  const raw = (process.env.PLAYLIST_DIR ?? '').trim();
  if (!raw) return null;
  return path.resolve(raw);
}

function isAudioFile(file: string): boolean {
  return AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function walk(dir: string, acc: string[], limit: number): void {
  if (acc.length >= limit) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (acc.length >= limit) return;
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, acc, limit);
    } else if (entry.isFile() && isAudioFile(entry.name)) {
      acc.push(full);
    }
  }
}

function stableId(absPath: string, root: string): string {
  const rel = path.relative(root, absPath).split(path.sep).join('/');
  return crypto.createHash('sha1').update(rel).digest('hex').slice(0, 16);
}

function findSidecarCover(audioFile: string): string | null {
  const dir = path.dirname(audioFile);
  for (const name of SIDECAR_COVER_NAMES) {
    const candidate = path.join(dir, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function pickPicture(picture: IPicture[] | undefined): IPicture | undefined {
  if (!picture || picture.length === 0) return undefined;
  return selectCover(picture) ?? picture[0];
}

function artistName(common: { artist?: string; albumArtist?: string[] | string }): string {
  if (common.artist && common.artist.trim()) return common.artist.trim();
  const aa = common.albumArtist;
  if (Array.isArray(aa)) return aa.find((a) => a && a.trim())?.trim() ?? '';
  if (typeof aa === 'string' && aa.trim()) return aa.trim();
  return '';
}

async function readTrack(absPath: string, root: string): Promise<LocalTrack | null> {
  try {
    const metadata = await parseFile(absPath, { duration: true, skipCovers: false });
    const common = metadata.common;
    const rel = path.relative(root, absPath).split(path.sep).join('/');
    const id = stableId(absPath, root);
    const fallbackTitle = path.basename(absPath, path.extname(absPath));

    const pic = pickPicture(common.picture);
    let coverUrl: string | null = null;
    if (pic && pic.data && pic.data.length > 0) {
      const mime = pic.format || 'image/jpeg';
      coverCache.set(id, { mime, data: Buffer.from(pic.data) });
      coverUrl = `/api/playlist/${id}/cover`;
    } else {
      const sidecar = findSidecarCover(absPath);
      if (sidecar) {
        const mime = COVER_MIME[path.extname(sidecar).toLowerCase()] ?? 'image/jpeg';
        coverCache.set(id, { mime, data: fs.readFileSync(sidecar) });
        coverUrl = `/api/playlist/${id}/cover`;
      }
    }

    const durationSec =
      typeof metadata.format.duration === 'number' && Number.isFinite(metadata.format.duration)
        ? Math.max(0, Math.round(metadata.format.duration))
        : 0;

    return {
      id,
      title: (common.title ?? '').trim() || fallbackTitle,
      artist: artistName(common) || 'Unknown artist',
      album: (common.album ?? '').trim() || undefined,
      durationSec,
      relPath: rel,
      localPath: absPath,
      coverUrl,
      audioUrl: `/api/playlist/${id}/audio`,
      source: 'playlist',
    };
  } catch {
    return null;
  }
}

export async function scanPlaylist(force = false): Promise<LocalTrack[]> {
  const root = getPlaylistRoot();
  if (!root) return [];
  if (!force && cache && cache.root === root && Date.now() - cache.at < PLAYLIST_CACHE_TTL_MS) {
    return cache.tracks;
  }

  const files: string[] = [];
  walk(root, files, MAX_TRACKS);
  const tracks: LocalTrack[] = [];
  for (const file of files) {
    const track = await readTrack(file, root);
    if (track) tracks.push(track);
  }
  tracks.sort((a, b) =>
    a.artist.localeCompare(b.artist) || a.album?.localeCompare(b.album ?? '') || a.title.localeCompare(b.title)
  );

  cache = { at: Date.now(), root, tracks };
  return tracks;
}

export function findTrackById(id: string): Promise<LocalTrack | undefined> {
  return scanPlaylist().then((tracks) => tracks.find((t) => t.id === id));
}

export function getCover(id: string): CoverCacheEntry | undefined {
  return coverCache.get(id);
}

export function resolveAudioPath(track: LocalTrack): string | null {
  const root = getPlaylistRoot();
  if (!root) return null;
  // Containment guard: never serve outside the playlist root.
  const resolved = path.resolve(track.localPath);
  const rootResolved = path.resolve(root);
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}
