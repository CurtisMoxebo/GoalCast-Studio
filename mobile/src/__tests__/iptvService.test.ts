import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMatchChannelName,
  matchChannelsForGame,
  isTeamNameMatch,
  decodeBase64Utf8,
  buildXtreamStreamUrl,
  type XtreamLiveStream
} from '../services/iptvService';

test('IPTV Parser: parses Live and Next channel formats and maps languages to EN/FR/ES/OTHER', () => {
  const live = parseMatchChannelName(
    'Live | Zamora CF vs. Betis | all | 8K EXCLUSIVE | FR: SOCCER PPV 28'
  );
  assert.ok(live);
  assert.equal(live.status, 'LIVE');
  assert.equal(live.teamA, 'Zamora CF');
  assert.equal(live.teamB, 'Betis');
  assert.equal(live.languageCode, 'FR');
  assert.equal(live.languageGroup, 'FR');

  const next = parseMatchChannelName(
    'Next | Real Zaragoza vs. Barcelona | all | 15-12-2026 | 20:37 (GMT) | 8K EXCLUSIVE | DE: SOCCER PPV 25'
  );
  assert.ok(next);
  assert.equal(next.status, 'NEXT');
  assert.equal(next.teamA, 'Real Zaragoza');
  assert.equal(next.teamB, 'Barcelona');
  assert.equal(next.languageCode, 'DE');
  assert.equal(next.languageGroup, 'OTHER');

  const emojiPrefixed = parseMatchChannelName(
    '🔴 Live | Arsenal vs. Chelsea | all | 8K EXCLUSIVE | UK: TNT SPORTS 1'
  );
  assert.ok(emojiPrefixed);
  assert.equal(emojiPrefixed.status, 'LIVE');
  assert.equal(emojiPrefixed.languageGroup, 'EN');

  const hyphenSep = parseMatchChannelName(
    'Live | Paris Saint-Germain - Lyon | all | 8K EXCLUSIVE | FR: SOCCER PPV 12'
  );
  assert.ok(hyphenSep);
  assert.equal(hyphenSep.teamA, 'Paris Saint-Germain');
  assert.equal(hyphenSep.teamB, 'Lyon');
  assert.equal(hyphenSep.languageGroup, 'FR');

  const nonMatch = parseMatchChannelName('FR: CANAL+ FOOT HD');
  assert.equal(nonMatch, null);
});

test('IPTV Team Matching: handles club aliases and prevents cross-city rival false positives', () => {
  // Valid alias & shorthand matches
  assert.equal(isTeamNameMatch('Paris Saint-Germain', 'PSG'), true);
  assert.equal(isTeamNameMatch('Manchester United', 'Man Utd'), true);
  assert.equal(isTeamNameMatch('Wolverhampton Wanderers', 'Wolves'), true);
  assert.equal(isTeamNameMatch('Tottenham Hotspur', 'Spurs'), true);
  assert.equal(isTeamNameMatch('Real Betis', 'Betis'), true);
  assert.equal(isTeamNameMatch('FC Barcelona', 'Barcelona'), true);

  // Rival / shared-city / shared-qualifier non-matches
  assert.equal(isTeamNameMatch('Manchester United', 'Manchester City'), false);
  assert.equal(isTeamNameMatch('Real Madrid', 'Atlético Madrid'), false);
  assert.equal(isTeamNameMatch('AC Milan', 'Inter Milan'), false);
  assert.equal(isTeamNameMatch('Sheffield United', 'Newcastle United'), false);
});

test('IPTV Matcher: matches game by a single team name, prioritizes 2-team & LIVE matches, and groups by EN/FR/ES/OTHER', () => {
  const streams: XtreamLiveStream[] = [
    {
      stream_id: 1,
      name: 'Live | Zamora CF vs. Betis | all | 8K EXCLUSIVE | FR: SOCCER PPV 28',
      category_id: '10'
    },
    {
      stream_id: 2,
      name: 'Next | Real Zaragoza vs. Barcelona | all | 15-12-2026 | 20:37 (GMT) | 8K EXCLUSIVE | DE: SOCCER PPV 25',
      category_id: '10'
    },
    {
      stream_id: 3,
      name: 'Next | Betis vs. Someone Else | all | 15-12-2026 | 21:00 (GMT) | 8K EXCLUSIVE | UK: PREMIER SPORTS 2',
      category_id: '10'
    },
    {
      stream_id: 4,
      name: 'Live | Zamora CF vs. Real Betis | all | 8K EXCLUSIVE | UK: PREMIER SPORTS 1',
      category_id: '10'
    },
    {
      stream_id: 5,
      name: 'Live | Zamora CF vs. Betis | all | 8K EXCLUSIVE | ES: MOVISTAR LALIGA',
      category_id: '10'
    },
    {
      stream_id: 6,
      name: 'EN: BBC ONE HD',
      category_id: '1'
    }
  ];

  const grouped = matchChannelsForGame(streams, 'Zamora CF', 'Real Betis');
  assert.equal(grouped.FR.length, 1);
  assert.equal(grouped.EN.length, 2);
  // 2-team LIVE match (stream 4) must rank before 1-team NEXT match (stream 3)
  assert.equal(grouped.EN[0].stream.stream_id, 4);
  assert.equal(grouped.EN[0].matchStrength, 2);
  assert.equal(grouped.EN[1].stream.stream_id, 3);
  assert.equal(grouped.EN[1].matchStrength, 1);
  assert.equal(grouped.ES.length, 1);
  assert.equal(grouped.OTHER.length, 0);
});

test('IPTV Base64 UTF-8 EPG Decoder: decodes accented French/Spanish EPG titles cleanly', () => {
  const frenchB64 = Buffer.from('Ligue des Champions — Résumé', 'utf8').toString('base64');
  const spanishB64 = Buffer.from('Fútbol en Vivo: España', 'utf8').toString('base64');
  assert.equal(decodeBase64Utf8(frenchB64), 'Ligue des Champions — Résumé');
  assert.equal(decodeBase64Utf8(spanishB64), 'Fútbol en Vivo: España');
  assert.equal(decodeBase64Utf8('Plain text fallback'), 'Plain text fallback');
});

test('IPTV Stream URL: builds m3u8 and ts URLs cleanly', () => {
  const creds = { serverUrl: 'http://tv.example.com:8080/', username: 'alice', password: 'secret' };
  assert.equal(
    buildXtreamStreamUrl(creds, 12345, 'm3u8'),
    'http://tv.example.com:8080/live/alice/secret/12345.m3u8'
  );
  assert.equal(
    buildXtreamStreamUrl(creds, 12345, 'ts'),
    'http://tv.example.com:8080/live/alice/secret/12345.ts'
  );
});
