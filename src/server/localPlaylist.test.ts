import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveAudioPath, scanPlaylist, getPlaylistRoot, type LocalTrack } from './localPlaylist.ts';
import { sanitizeStationForRole, type Station } from '../shared/queueLogic.ts';

function makeTrack(localPath: string): LocalTrack {
  return {
    id: 'x',
    title: 'T',
    artist: 'A',
    durationSec: 1,
    relPath: 'x.wav',
    localPath,
    coverUrl: null,
    audioUrl: '/api/playlist/x/audio',
    source: 'playlist',
  };
}

test('getPlaylistRoot resolves PLAYLIST_DIR or returns null', () => {
  const prev = process.env.PLAYLIST_DIR;
  try {
    delete process.env.PLAYLIST_DIR;
    assert.equal(getPlaylistRoot(), null);
    process.env.PLAYLIST_DIR = '.';
    assert.equal(getPlaylistRoot(), path.resolve('.'));
  } finally {
    if (prev === undefined) delete process.env.PLAYLIST_DIR;
    else process.env.PLAYLIST_DIR = prev;
  }
});

test('scanPlaylist returns [] when PLAYLIST_DIR unset or empty', async () => {
  const prev = process.env.PLAYLIST_DIR;
  try {
    delete process.env.PLAYLIST_DIR;
    assert.deepEqual(await scanPlaylist(true), []);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-empty-'));
    process.env.PLAYLIST_DIR = tmp;
    assert.deepEqual(await scanPlaylist(true), []);
    fs.rmSync(tmp, { recursive: true, force: true });
  } finally {
    if (prev === undefined) delete process.env.PLAYLIST_DIR;
    else process.env.PLAYLIST_DIR = prev;
  }
});

test('resolveAudioPath blocks escaping the playlist root', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jf-root-'));
  const prev = process.env.PLAYLIST_DIR;
  try {
    process.env.PLAYLIST_DIR = tmp;
    const inside = path.join(tmp, 'song.wav');
    fs.writeFileSync(inside, 'x');
    assert.equal(resolveAudioPath(makeTrack(inside)), inside);
    // path traversal attempt outside root
    assert.equal(resolveAudioPath(makeTrack(path.join(tmp, '..', 'secret.txt'))), null);
    assert.equal(resolveAudioPath(makeTrack('/etc/passwd')), null);
    // non-existent inside root
    assert.equal(resolveAudioPath(makeTrack(path.join(tmp, 'nope.wav'))), null);
  } finally {
    if (prev === undefined) delete process.env.PLAYLIST_DIR;
    else process.env.PLAYLIST_DIR = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('sanitizeStationForRole strips localPath + youtubeUrl for non-admins, keeps coverUrl', () => {
  const station = {
    id: 'jazz-fm',
    nowPlaying: { id: 'n', title: 't', artist: 'a', durationSec: 1, startedAt: 0, requestedBy: 'x', dedication: '', status: 'playing', youtubeUrl: 'u', localPath: 'p', coverUrl: 'c', source: 'playlist' },
    queue: [{ id: 'q', title: 't', artist: 'a', durationSec: 1, requestedBy: 'x', requesterId: 'x', dedication: '', createdAt: 0, upvoters: [], downvoters: [], votes: 0, status: 'pending', youtubeUrl: 'u', localPath: 'p', coverUrl: 'c', source: 'request' }],
    history: [],
    crate: [],
  } as unknown as Station;

  const pub = sanitizeStationForRole(station, false);
  assert.equal(pub.nowPlaying?.localPath, undefined);
  assert.equal(pub.nowPlaying?.youtubeUrl, undefined);
  assert.equal(pub.nowPlaying?.coverUrl, 'c');
  assert.equal(pub.queue[0]?.localPath, undefined);
  assert.equal(pub.queue[0]?.coverUrl, 'c');

  const admin = sanitizeStationForRole(station, true);
  assert.equal(admin.queue[0]?.localPath, 'p');
});
