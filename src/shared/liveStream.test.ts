import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LIVE_STREAM_URL,
  getIcecastStatusUrl,
  getLiveStreamOrigin,
  getStreamMountPath,
  normalizeLiveStreamUrl,
} from './liveStream.ts';

test('DEFAULT_LIVE_STREAM_URL points at the live FM MP3 stream', () => {
  assert.equal(DEFAULT_LIVE_STREAM_URL, 'https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3');
});

test('normalizeLiveStreamUrl falls back to the default and trims', () => {
  assert.equal(normalizeLiveStreamUrl(undefined), DEFAULT_LIVE_STREAM_URL);
  assert.equal(normalizeLiveStreamUrl(null), DEFAULT_LIVE_STREAM_URL);
  assert.equal(normalizeLiveStreamUrl(''), DEFAULT_LIVE_STREAM_URL);
  assert.equal(normalizeLiveStreamUrl('   '), DEFAULT_LIVE_STREAM_URL);
  assert.equal(
    normalizeLiveStreamUrl('  https://example.com/radio.mp3  '),
    'https://example.com/radio.mp3'
  );
});

test('getLiveStreamOrigin extracts scheme + host + port', () => {
  assert.equal(getLiveStreamOrigin('https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3'), 'https://win-hcooss8bl95.tail8a2e11.ts.net');
  assert.equal(getLiveStreamOrigin('http://127.0.0.1:8000/jazzfm.mp3'), 'http://127.0.0.1:8000');
  assert.equal(getLiveStreamOrigin('not a url'), null);
});

test('getIcecastStatusUrl points at the Icecast status endpoint', () => {
  assert.equal(
    getIcecastStatusUrl('https://win-hcooss8bl95.tail8a2e11.ts.net/jazzfm.mp3'),
    'https://win-hcooss8bl95.tail8a2e11.ts.net/status-json.xsl'
  );
  assert.equal(
    getIcecastStatusUrl('http://127.0.0.1:8000/jazzfm.mp3'),
    'http://127.0.0.1:8000/status-json.xsl'
  );
  assert.equal(getIcecastStatusUrl('not a url'), null);
});

test('getStreamMountPath returns the stream mount path', () => {
  assert.equal(getStreamMountPath('https://host.example/jazzfm.mp3'), '/jazzfm.mp3');
  assert.equal(getStreamMountPath('not a url'), '');
});
