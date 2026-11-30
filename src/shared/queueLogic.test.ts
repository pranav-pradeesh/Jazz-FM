import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceStationQueue,
  applyVote,
  clearStationQueue,
  computeTotalQueueWaitSeconds,
  computeTrackQueueTimings,
  createQueueTrack,
  extractYouTubeVideoId,
  filterQueue,
  formatDuration,
  formatTimeAgo,
  formatWaitTime,
  getRemainingSeconds,
  parseAndNormalizeYouTubeUrl,
  parseDurationTextToSeconds,
  removeTrackToRecentlyPlayed,
  sanitizeStationForRole,
  setQueueTrackStatus,
  sortQueue,
  Station,
  stopNowPlaying,
  validateSongRequest,
} from './queueLogic';
import { createInitialStations } from './seedStations';

function createTestStation(now: number): Station {
  return {
    id: 'jazz-fm',
    name: 'Jazz FM',
    frequency: '',
    city: '',
    showName: 'Live Request Studio',
    djName: 'Jazz FM Studio',
    genre: 'Jazz',
    accentHex: '#F5DF00',
    logoUrl: '/assets/aistudio/image_9d171148.png',
    requestsOpen: true,
    votingEnabled: false,
    autoApproveVotes: 5,
    listenerCount: 1,
    nowPlaying: {
      id: 'np-1',
      title: 'Track Zero',
      artist: 'Artist Zero',
      youtubeUrl: 'https://music.youtube.com/watch?v=TLDflhhdPCg',
      durationSec: 327,
      startedAt: now - 82_000,
      requestedBy: 'Listener Zero',
      dedication: '',
      status: 'playing',
    },
    queue: sortQueue([
      {
        id: 'q-1',
        title: 'Track One',
        artist: 'Artist One',
        youtubeUrl: 'https://music.youtube.com/watch?v=sX_3V9tP6mQ',
        durationSec: 349,
        requestedBy: 'Listener One',
        requesterId: 'user-1',
        dedication: '',
        createdAt: now - 420_000,
        upvoters: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6', 'u7'],
        downvoters: [],
        votes: 7,
        status: 'approved',
      },
      {
        id: 'q-2',
        title: 'Track Two',
        artist: 'Artist Two',
        youtubeUrl: 'https://music.youtube.com/watch?v=4S77oW0sQ7w',
        durationSec: 265,
        requestedBy: 'Listener Two',
        requesterId: 'user-2',
        dedication: '',
        createdAt: now - 310_000,
        upvoters: ['u1', 'u2', 'u3', 'u4', 'u5'],
        downvoters: [],
        votes: 5,
        status: 'approved',
      },
      {
        id: 'q-3',
        title: 'Track Three',
        artist: 'Artist Three',
        youtubeUrl: 'https://music.youtube.com/watch?v=8B1oIXGX0Io',
        durationSec: 332,
        requestedBy: 'Listener Three',
        requesterId: 'user-3',
        dedication: '',
        createdAt: now - 240_000,
        upvoters: ['u1', 'u2', 'u3'],
        downvoters: [],
        votes: 3,
        status: 'pending',
      },
      {
        id: 'q-4',
        title: 'Track Four',
        artist: 'Artist Four',
        youtubeUrl: 'https://music.youtube.com/watch?v=eACC75639_k',
        durationSec: 394,
        requestedBy: 'Listener Four',
        requesterId: 'user-4',
        dedication: '',
        createdAt: now - 150_000,
        upvoters: ['u1', 'u2'],
        downvoters: [],
        votes: 2,
        status: 'pending',
      },
    ]),
    history: [
      {
        id: 'h-1',
        title: 'Prev One',
        artist: 'Prev Artist One',
        youtubeUrl: 'https://music.youtube.com/watch?v=Qp52c87s8dY',
        durationSec: 428,
        requestedBy: 'Prev Listener',
        playedAt: now - 510_000,
      },
      {
        id: 'h-2',
        title: 'Prev Two',
        artist: 'Prev Artist Two',
        youtubeUrl: 'https://music.youtube.com/watch?v=Cv9NSR-2DwM',
        durationSec: 575,
        requestedBy: 'Prev Listener Two',
        playedAt: now - 1_085_000,
      },
    ],
    crate: [],
  };
}

test('createInitialStations configures only Jazz FM cleanly with no placeholder tracks', () => {
  const stations = createInitialStations(1_000_000);
  assert.equal(stations.length, 1);
  assert.equal(stations[0].id, 'jazz-fm');
  assert.equal(stations[0].name, 'Jazz FM');
  assert.equal(stations[0].logoUrl, '/assets/aistudio/image_9d171148.png');
  assert.equal(stations[0].votingEnabled, false);
  assert.equal(stations[0].nowPlaying, null);
  assert.equal(stations[0].queue.length, 0);
  assert.equal(stations[0].history.length, 0);
  assert.equal(stations[0].crate.length, 0);
});

test('parseAndNormalizeYouTubeUrl, extractYouTubeVideoId, and parseDurationTextToSeconds work across formats', () => {
  assert.equal(
    parseAndNormalizeYouTubeUrl('https://music.youtube.com/watch?v=TLDflhhdPCg&feature=share'),
    'https://music.youtube.com/watch?v=TLDflhhdPCg'
  );
  assert.equal(
    parseAndNormalizeYouTubeUrl('youtu.be/dX3k_QDnzHE?si=abc'),
    'https://music.youtube.com/watch?v=dX3k_QDnzHE'
  );
  assert.equal(
    parseAndNormalizeYouTubeUrl('https://www.youtube.com/watch?v=8B1oIXGX0Io'),
    'https://www.youtube.com/watch?v=8B1oIXGX0Io'
  );
  assert.equal(parseAndNormalizeYouTubeUrl('https://spotify.com/track/123'), null);
  assert.equal(parseAndNormalizeYouTubeUrl('not a link'), null);

  assert.equal(extractYouTubeVideoId('https://music.youtube.com/watch?v=TLDflhhdPCg&list=RD123'), 'TLDflhhdPCg');
  assert.equal(extractYouTubeVideoId('youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('https://spotify.com/track/123'), null);

  assert.equal(parseDurationTextToSeconds('5:39'), 339);
  assert.equal(parseDurationTextToSeconds('1:02:15'), 3735);
  assert.equal(parseDurationTextToSeconds('PT3M34S'), 214);
  assert.equal(parseDurationTextToSeconds('PT1H2M15S'), 3735);
  assert.equal(parseDurationTextToSeconds('LIVE'), null);
});

test('sortQueue orders by descending votes and ascending createdAt tie-breaker', () => {
  const base = createTestStation(1_000_000).queue;
  const tied = [
    { ...base[0], id: 't-late', votes: 5, createdAt: 2000 },
    { ...base[1], id: 't-early', votes: 5, createdAt: 1000 },
    { ...base[2], id: 't-top', votes: 9, createdAt: 3000 },
  ];

  const sorted = sortQueue(tied);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ['t-top', 't-early', 't-late']
  );
});

test('applyVote toggles votes, prevents duplicate votes, and auto-approves at threshold', () => {
  const station = createTestStation(1_000_000);
  const pendingTrackId = station.queue[2].id; // starts at 3 votes, pending

  const step1 = applyVote(station.queue, pendingTrackId, 'listener-a', 'up', 5);
  assert.equal(step1.changed, true);
  assert.equal(step1.userVote, 'up');
  assert.equal(step1.queue.find((t) => t.id === pendingTrackId)?.votes, 4);
  assert.equal(step1.queue.find((t) => t.id === pendingTrackId)?.status, 'pending');

  const step2 = applyVote(step1.queue, pendingTrackId, 'listener-b', 'up', 5);
  assert.equal(step2.queue.find((t) => t.id === pendingTrackId)?.votes, 5);
  assert.equal(step2.queue.find((t) => t.id === pendingTrackId)?.status, 'approved');

  const step3 = applyVote(step2.queue, pendingTrackId, 'listener-a', 'up', 5);
  assert.equal(step3.userVote, 'none');
  assert.equal(step3.queue.find((t) => t.id === pendingTrackId)?.votes, 4);
});

test('validateSongRequest requires a valid YouTube URL; sender name is optional; title optional', () => {
  const invalid = validateSongRequest({
    requestedBy: '',
    youtubeUrl: 'https://example.com',
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.equal(invalid.errors.requestedBy, undefined); // name no longer required
    assert.ok(invalid.errors.youtubeUrl);
    assert.equal(invalid.errors.title, undefined);
  }

  const nameAndLinkOnly = validateSongRequest({
    requestedBy: '  Elena  ',
    youtubeUrl: 'music.youtube.com/watch?v=zqNTltOGh5c',
  });
  assert.equal(nameAndLinkOnly.ok, true);
  if (nameAndLinkOnly.ok) {
    assert.equal(nameAndLinkOnly.value.requestedBy, 'Elena');
    assert.equal(nameAndLinkOnly.value.title, 'Request from Elena');
    assert.equal(nameAndLinkOnly.value.youtubeUrl, 'https://music.youtube.com/watch?v=zqNTltOGh5c');
  }

  // No name at all -> ok, sender recorded as Anonymous, title fallback uses it.
  const noName = validateSongRequest({
    requestedBy: '',
    youtubeUrl: 'music.youtube.com/watch?v=zqNTltOGh5c',
  });
  assert.equal(noName.ok, true);
  if (noName.ok) {
    assert.equal(noName.value.requestedBy, 'Anonymous');
    assert.equal(noName.value.title, 'Request from Anonymous');
  }

  // Overlong name still rejected.
  const tooLong = validateSongRequest({
    requestedBy: 'x'.repeat(41),
    youtubeUrl: 'music.youtube.com/watch?v=zqNTltOGh5c',
  });
  assert.equal(tooLong.ok, false);
});

test('computeTrackQueueTimings calculates exact wait seconds and tracks ahead', () => {
  const now = 2_000_000;
  const station = createTestStation(now);
  const timings = computeTrackQueueTimings(station, now);

  const first = timings[station.queue[0].id];
  assert.equal(first.position, 1);
  assert.equal(first.waitSeconds, 245);
  assert.equal(first.tracksAhead.length, 1);
  assert.equal(first.tracksAhead[0].isNowPlaying, true);

  const second = timings[station.queue[1].id];
  assert.equal(second.position, 2);
  assert.equal(second.waitSeconds, 245 + station.queue[0].durationSec);
  assert.equal(second.tracksAhead.length, 2);
  assert.equal(second.tracksAhead[1].id, station.queue[0].id);

  const totalWait = computeTotalQueueWaitSeconds(station, now);
  assert.equal(totalWait.tracksAheadCount, 1 + station.queue.length);
  assert.equal(
    totalWait.totalSeconds,
    245 + station.queue.reduce((acc, t) => acc + t.durationSec, 0)
  );
});

test('createQueueTrack, setQueueTrackStatus, advanceStationQueue, stopNowPlaying, and clearStationQueue work cleanly', () => {
  const now = 3_000_000;
  const station = createTestStation(now);
  const validation = validateSongRequest({
    title: 'Maiden Voyage',
    artist: 'Herbie Hancock',
    youtubeUrl: 'https://music.youtube.com/watch?v=hwmRQ065n0w',
    requestedBy: 'Sam',
  });
  assert.equal(validation.ok, true);
  if (!validation.ok) return;

  const created = createQueueTrack(validation.value, 'client-sam', now, 'req-1');
  assert.equal(created.status, 'pending');
  assert.equal(created.votes, 1);

  const approvedQueue = setQueueTrackStatus([created], 'req-1', 'approved');
  assert.equal(approvedQueue[0].status, 'approved');

  const topBefore = sortQueue(station.queue)[0];
  const advanced = advanceStationQueue(station, now + 10_000);
  assert.equal(advanced.nowPlaying?.id, topBefore.id);
  assert.equal(advanced.nowPlaying?.status, 'playing');
  assert.equal(advanced.history[0]?.id, station.nowPlaying?.id);

  const stopped = stopNowPlaying(advanced);
  assert.equal(stopped.nowPlaying, null);
  assert.equal(stopped.history[0]?.id, advanced.nowPlaying?.id);

  const cleared = clearStationQueue(stopped);
  assert.equal(cleared.queue.length, 0);
});

test('filterQueue, formatDuration, formatWaitTime, and getRemainingSeconds behave deterministically', () => {
  const now = 5_000_000;
  const station = createTestStation(now);

  assert.equal(filterQueue(station.queue, 'Three', 'all', 'user-1').length, 1);
  assert.equal(filterQueue(station.queue, '', 'approved', 'user-1').every((t) => t.status === 'approved'), true);
  assert.equal(filterQueue(station.queue, '', 'pending', 'user-1').every((t) => t.status === 'pending'), true);

  assert.equal(formatDuration(225), '3:45');
  assert.equal(formatWaitTime(45), '45s');
  assert.equal(formatWaitTime(185), '3m 5s');
  assert.equal(getRemainingSeconds(station.nowPlaying, now), 245);
  assert.equal(formatTimeAgo(now - 15_000, now), 'Just now');
  assert.equal(formatTimeAgo(now - 180_000, now), '3m ago');
});

test('removeTrackToRecentlyPlayed tracks removed queue songs and caps Recently Played at 5', () => {
  const now = 6_000_000;
  let station = createTestStation(now);
  assert.equal(station.history.length, 2);

  for (let i = 0; i < 4; i++) {
    const nextId = station.queue[0].id;
    const expectedTitle = station.queue[0].title;
    station = removeTrackToRecentlyPlayed(station, nextId, now + (i + 1) * 1000);
    assert.equal(station.history[0].title, expectedTitle);
  }

  assert.equal(station.queue.length, 0);
  assert.equal(station.history.length, 5);
  assert.equal(station.history[0].title, 'Track Four');
});

test('sanitizeStationForRole strips youtubeUrl from all sections for non-admins and keeps them for admins', () => {
  const station = createTestStation(1_000_000);

  const publicView = sanitizeStationForRole(station, false);
  assert.equal(publicView.nowPlaying?.youtubeUrl, undefined);
  assert.equal(publicView.queue.every((t) => t.youtubeUrl === undefined), true);
  assert.equal(publicView.history.every((t) => t.youtubeUrl === undefined), true);
  assert.equal(publicView.nowPlaying?.title, station.nowPlaying?.title);

  const adminView = sanitizeStationForRole(station, true);
  assert.equal(adminView.nowPlaying?.youtubeUrl, station.nowPlaying?.youtubeUrl);
  assert.equal(adminView.queue.every((t) => Boolean(t.youtubeUrl)), true);
  assert.equal(adminView.history.every((t) => Boolean(t.youtubeUrl)), true);
});
