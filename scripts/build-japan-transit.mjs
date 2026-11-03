#!/usr/bin/env node
/* global process, console, fetch, setTimeout, URL, URLSearchParams, AbortSignal */
// Builds apps/server/src/transit/japan-network.json: the rail networks of greater Tokyo and of Kansai
// (Kyoto, Osaka, Kobe, Nara: subway, train, monorail, tram, light rail) and the Shinkansen lines of
// all Japan, from OpenStreetMap via the Overpass API, for routing public transport where Google's
// Routes API has none.
//
//   node scripts/build-japan-transit.mjs --cache <dir> [--refresh <source,…>] [--download-only] [--endpoint <url>]
//
// --cache keeps each source's Overpass response (<dir>/tokyo.json, kansai.json, shinkansen.json) and
// reuses it on the next run: only missing sources, or those named by --refresh, are downloaded.
// The data is © OpenStreetMap contributors, licensed under the ODbL.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const OUT = new URL('../apps/server/src/transit/japan-network.json', import.meta.url);
const DEFAULT_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const USER_AGENT = 'Itinera trip planner build script (personal trip planner; a few queries per data refresh)';
const ATTRIBUTION = '© OpenStreetMap-Mitwirkende (ODbL)';
const KINDS = ['subway', 'train', 'monorail', 'tram', 'light_rail'];
/**
 * A line code as station numbering shows it: one to three capital letters ("G", "JY", "TX"). Others
 * ("Mb", "2号線") are left out: such a line shows its name instead.
 */
const LINE_REF = /^[A-Z]{1,3}$/;

/** Stops of the same name within this distance are one station. */
const SAME_STATION_METERS = 400;
/** Douglas–Peucker tolerance of the stored track geometry. */
const SIMPLIFY_METERS = 20;
/** A stop further than this from its route's track is not placed on it. */
const MAX_STOP_OFFSET_METERS = 300;

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

// ---------- sources ----------

const bbox = (b) => `${b.south},${b.west},${b.north},${b.east}`;
const grow = (b, d) => ({ south: b.south - d, west: b.west - d, north: b.north + d, east: b.east + d });
/** The area as a grid of tiles, so no single query runs long on a busy server. */
const tiles = (b, rows, cols) =>
  Array.from({ length: rows * cols }, (_, i) => {
    const h = (b.north - b.south) / rows;
    const w = (b.east - b.west) / cols;
    const r = Math.floor(i / cols);
    const c = i % cols;
    return { south: b.south + r * h, west: b.west + c * w, north: b.south + (r + 1) * h, east: b.west + (c + 1) * w };
  });

/**
 * The areas whose whole rail network is taken: routes touching the area, their stops within the
 * clip area (a little larger) kept. Tokyo first, as before: line ids come from the relations.
 */
const AREAS = [
  { id: 'tokyo', area: { south: 35.2, west: 139.0, north: 36.1, east: 140.45 } },
  // Kyoto, Osaka, Kobe, Nara, Kansai Airport (34.43 N, 135.24 E).
  { id: 'kansai', area: { south: 34.35, west: 134.95, north: 35.15, east: 136.05 } },
].map((a) => ({ ...a, clip: grow(a.area, 0.05) }));
const inAnyClip = (p) => AREAS.some(({ clip: c }) => p.lat >= c.south && p.lat <= c.north && p.lng >= c.west && p.lng <= c.east);

/** Shinkansen trains as OpenStreetMap names their route relations ("のぞみ", "はやぶさ列車", "Toki: …"). */
const SHINKANSEN_TRAINS = {
  のぞみ: 'nozomi',
  ひかり: 'hikari',
  こだま: 'kodama',
  みずほ: 'mizuho',
  さくら: 'sakura',
  つばめ: 'tsubame',
  はやぶさ: 'hayabusa',
  はやて: 'hayate',
  やまびこ: 'yamabiko',
  なすの: 'nasuno',
  こまち: 'komachi',
  つばさ: 'tsubasa',
  とき: 'toki',
  たにがわ: 'tanigawa',
  あさま: 'asama',
  かがやき: 'kagayaki',
  はくたか: 'hakutaka',
  つるぎ: 'tsurugi',
};
/**
 * Mini-Shinkansen: beyond Fukushima and Morioka they run on narrow, slow lines the speeds here do not
 * fit; the same tracks to there are the Tōhoku Shinkansen's own trains'. Left out.
 */
const MINI_SHINKANSEN = /こまち|つばさ|komachi|tsubasa/i;
/** Japan without Korea's KTX (Busan lies at 129.0 E, Nagasaki at 129.9 E). */
const JAPAN = { south: 30, west: 129.5, north: 46, east: 146 };

// Modest limits: a busy server queues queries by the time and memory they ask for.
const HEADER = '[out:json][timeout:180][maxsize:268435456];';
const areaRoutes = (a) => `rel(${bbox(a.area)})[type=route][route~"^(${KINDS.join('|')})$"]->.routes;`;
const SHINKANSEN_ROUTES =
  `rel(${bbox(JAPAN)})[type=route][route=train]` +
  `[~"^(name|name:en|service)$"~"新幹線|[Ss]hinkansen|^high_speed$|^(${Object.keys(SHINKANSEN_TRAINS).join('|')})"]->.routes;`;

// Relations without geometry, then each member way once (ways are shared by many routes): far less
// to send than every route with its own copy of the track.
const SOURCES = [
  ...AREAS.map((a) => ({
    id: a.id,
    queries: [
      `${HEADER}${areaRoutes(a)}.routes out body;rel(br.routes)[type=route_master];out body;`,
      `${HEADER}${areaRoutes(a)}node(r.routes)(${bbox(a.clip)});out body;`,
      ...tiles(a.clip, 2, 2).map((tile) => `${HEADER}${areaRoutes(a)}way(r.routes)(${bbox(tile)});out geom;`),
    ],
  })),
  {
    id: 'shinkansen',
    queries: [
      `${HEADER}${SHINKANSEN_ROUTES}.routes out body;rel(br.routes)[type=route_master];out body;`,
      `${HEADER}${SHINKANSEN_ROUTES}node(r.routes);out body;`,
      ...tiles(JAPAN, 1, 5).map((tile) => `${HEADER}${SHINKANSEN_ROUTES}way(r.routes)(${bbox(tile)});out geom;`),
    ],
  },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const now = () => new Date().toISOString().slice(11, 19);

async function query(endpoint, data, label) {
  let wait = 30_000;
  for (let attempt = 1; ; attempt++) {
    console.log(`${now()} Overpass ${label} (attempt ${attempt}) …`);
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data }),
        signal: AbortSignal.timeout(15 * 60_000),
      });
    } catch (error) {
      response = { ok: false, status: 0, text: async () => String(error) };
    }
    if (response.ok) {
      const text = await response.text();
      // Overpass reports a timeout or memory exhaustion inside a 200 response.
      if (/"remark":\s*"runtime error/.test(text.slice(-2000))) throw new Error(`Overpass runtime error: ${text.slice(-500)}`);
      console.log(`${now()}   ${(text.length / 1024 / 1024).toFixed(1)} MB`);
      return JSON.parse(text);
    }
    const retryable = [0, 429, 502, 503, 504].includes(response.status);
    const body = (await response.text()).slice(0, 300);
    if (!retryable || attempt >= 20) throw new Error(`Overpass failed with ${response.status}: ${body}`);
    console.log(`${now()}   ${response.status}, retrying in ${wait / 1000} s`);
    await sleep(wait);
    wait = Math.min(wait * 2, 300_000);
  }
}

/** A source's queries one after the other, their elements merged into one Overpass response. */
async function download(endpoint, source) {
  const elements = new Map();
  let osm3s = null;
  for (const [i, data] of source.queries.entries()) {
    const result = await query(endpoint, data, `${source.id} ${i + 1}/${source.queries.length}`);
    osm3s ??= result.osm3s;
    for (const element of result.elements) elements.set(`${element.type}${element.id}`, element);
    await sleep(5_000);
  }
  return JSON.stringify({ osm3s, elements: [...elements.values()] });
}

// ---------- geometry helpers ----------

const R = 6_371_000;
const toRad = (deg) => (deg * Math.PI) / 180;
function haversine(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Local plane in metres around Tokyo: plenty precise for distances of a few hundred metres.
const KX = (Math.PI / 180) * R * Math.cos(toRad(35.65));
const KY = (Math.PI / 180) * R;
const xy = (p) => [p.lng * KX, p.lat * KY];

/** Projects p onto segment a–b: [distance from p, fraction along the segment]. */
function projectOnSegment(p, a, b) {
  const [px, py] = xy(p);
  const [ax, ay] = xy(a);
  const [bx, by] = xy(b);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return [Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t];
}

function simplify(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let worst = -1;
    let worstDistance = tolerance;
    for (let i = first + 1; i < last; i++) {
      const [distance] = projectOnSegment(points[i], points[first], points[last]);
      if (distance > worstDistance) {
        worst = i;
        worstDistance = distance;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function encodePolyline(points) {
  let out = '';
  let lastLat = 0;
  let lastLng = 0;
  const encode = (delta) => {
    let value = delta < 0 ? ~(delta << 1) : delta << 1;
    while (value >= 0x20) {
      out += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value >>= 5;
    }
    out += String.fromCharCode(value + 63);
  };
  for (const point of points) {
    const lat = Math.round(point.lat * 1e5);
    const lng = Math.round(point.lng * 1e5);
    encode(lat - lastLat);
    encode(lng - lastLng);
    lastLat = lat;
    lastLng = lng;
  }
  return out;
}

const round5 = (value) => Math.round(value * 1e5) / 1e5;

/** Joins the route's way pieces into one line, turning each piece to continue where the last one ended. */
function chain(pieces) {
  const line = [];
  for (const piece of pieces) {
    if (piece.length < 2) continue;
    if (line.length === 0) {
      line.push(...piece);
      continue;
    }
    const end = line[line.length - 1];
    const start = line[0];
    const toFirst = haversine(end, piece[0]);
    const toLast = haversine(end, piece[piece.length - 1]);
    // The first piece may itself point the wrong way: then the second piece joins at its start.
    if (line.length > 0 && pieces.indexOf(piece) === 1) {
      const startToFirst = haversine(start, piece[0]);
      const startToLast = haversine(start, piece[piece.length - 1]);
      if (Math.min(startToFirst, startToLast) < Math.min(toFirst, toLast)) line.reverse();
    }
    const newEnd = line[line.length - 1];
    const forward = haversine(newEnd, piece[0]) <= haversine(newEnd, piece[piece.length - 1]);
    const oriented = forward ? piece : [...piece].reverse();
    const skip = haversine(newEnd, oriented[0]) < 1 ? 1 : 0;
    for (let i = skip; i < oriented.length; i++) line.push(oriented[i]);
  }
  return line;
}

/** Cumulative distance along a line, per point. */
function measures(line) {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + haversine(line[i - 1], line[i]));
  return out;
}

/**
 * Places the stops on the line in their order: each one at its nearest point on the line at or after
 * the previous stop (so a loop's last stop lands at the end, not the start). -1 when too far away.
 */
function placeStops(line, cumulative, stops) {
  const result = [];
  let fromSegment = 0;
  for (const stop of stops) {
    let best = null;
    for (let s = fromSegment; s < line.length - 1; s++) {
      const [distance, t] = projectOnSegment(stop, line[s], line[s + 1]);
      // The earliest candidate wins unless a later one is clearly closer.
      if (best === null || distance < best.distance - 30) best = { distance, segment: s, t };
    }
    if (best === null || best.distance > MAX_STOP_OFFSET_METERS) {
      result.push(-1);
      continue;
    }
    const a = cumulative[best.segment];
    const b = cumulative[best.segment + 1];
    result.push(a + (b - a) * best.t);
    fromSegment = best.segment;
  }
  return result;
}

/** The point of the line nearest to p: its distance along the line, and how far p is from it. */
function nearestOnTrack(line, cumulative, p) {
  let best = { distance: Infinity, along: 0 };
  for (let s = 0; s < line.length - 1; s++) {
    const [distance, t] = projectOnSegment(p, line[s], line[s + 1]);
    if (distance < best.distance) best = { distance, along: cumulative[s] + (cumulative[s + 1] - cumulative[s]) * t };
  }
  return best;
}

/** The part of the line between two distances along it. */
function cut(line, cumulative, from, to) {
  const at = (m) => {
    let i = 0;
    while (i < cumulative.length - 2 && cumulative[i + 1] < m) i++;
    const span = cumulative[i + 1] - cumulative[i];
    const t = span === 0 ? 0 : Math.max(0, Math.min(1, (m - cumulative[i]) / span));
    return {
      i,
      point: { lat: line[i].lat + (line[i + 1].lat - line[i].lat) * t, lng: line[i].lng + (line[i + 1].lng - line[i].lng) * t },
    };
  };
  const start = at(from);
  const end = at(to);
  const out = [start.point];
  for (let i = start.i + 1; i <= end.i; i++) out.push(line[i]);
  out.push(end.point);
  return out;
}

// ---------- names ----------

const PLATFORM_ONLY = /^(?:\d+|[0-9０-９]+(?:・[0-9０-９]+)*\s*番線.*|platform\s*\d+.*|\d+番(?:のりば|乗り場).*)$/i;

function cleanName(name) {
  if (!name) return null;
  let n = name.normalize('NFKC').trim();
  n = n.replace(/\s*[(（][^)）]*[)）]\s*$/, '').trim();
  n = n.replace(/\s*(?:\d+|[0-9]+・[0-9]+)\s*番線.*$/, '').trim();
  n = n.replace(/駅$/, '').trim();
  if (!n || PLATFORM_ONLY.test(n)) return null;
  return n;
}
function cleanNameEn(name) {
  if (!name) return null;
  let n = name.normalize('NFKC').trim();
  n = n.replace(/\s*\([^)]*\)\s*$/, '').trim();
  n = n.replace(/\s+(?:Station|Sta\.)$/i, '').trim();
  n = n.replace(/\s*Platform\s*\d+.*$/i, '').trim();
  if (!n || PLATFORM_ONLY.test(n)) return null;
  return n;
}
const nameKey = (name) => name.replace(/[\s・·.\-ー]/g, '').toLowerCase();

/** The line's own name: the route's name without its direction or terminus ("銀座線 (渋谷→浅草)" → "銀座線"). */
function lineName(name) {
  if (!name) return null;
  let n = name.normalize('NFKC').trim();
  n = n.replace(/\s*[(（][^)）]*[)）]/g, ' ').trim();
  n = n.replace(/\s*[:：].*$/, '').trim();
  n = n.replace(/\s+\S*\s*(?:=>|->|→|⇒|－|–|—)\s*.*$/, '').trim();
  n = n
    .replace(
      /\s*(?:上り|下り|内回り|外回り|Inner Loop|Outer Loop|Northbound|Southbound|Eastbound|Westbound|Inbound|Outbound)$/i,
      '',
    )
    .trim();
  return n || null;
}

/** A line's name without the kind of train it is given for ("…線 普通" → "…線", "… Line Local" → "… Line"). */
function withoutTrainKind(name) {
  if (!name) return null;
  const n = name
    .replace(/(線)\s*(?:普通|各駅停車|準急|区間急行|急行|快速急行|特急|区間快速|快速|直通快速|新快速)$/, '$1')
    .replace(/(Line)\s+(?:Local|Semi-Express|Express|Rapid Express|Limited Express|Rapid|Regional Rapid)$/i, '$1')
    .trim();
  return n || null;
}

// ---------- colours ----------

const NAMED_COLOURS = {
  black: '#000000',
  white: '#ffffff',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  yellow: '#ffff00',
  orange: '#ffa500',
  purple: '#800080',
  brown: '#a52a2a',
  gray: '#808080',
  grey: '#808080',
  pink: '#ffc0cb',
  silver: '#c0c0c0',
  gold: '#ffd700',
  navy: '#000080',
  teal: '#008080',
  lime: '#00ff00',
  maroon: '#800000',
  olive: '#808000',
  aqua: '#00ffff',
  cyan: '#00ffff',
  magenta: '#ff00ff',
  fuchsia: '#ff00ff',
  skyblue: '#87ceeb',
  lightgreen: '#90ee90',
  darkgreen: '#006400',
  darkblue: '#00008b',
};
function normaliseColour(value) {
  if (!value) return null;
  const v = value.trim().toLowerCase().split(';')[0].trim();
  let m = /^#?([0-9a-f]{6})$/.exec(v);
  if (m) return `#${m[1]}`;
  m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  return NAMED_COLOURS[v.replace(/[\s_-]/g, '')] ?? null;
}

// ---------- speed class ----------

/**
 * Named trains with a surcharge and reserved seats (few a day or an hour): a train service rather
 * than a line ("東武日光線" is a line, "JR成田エクスプレス" a train).
 */
const SURCHARGED = new RegExp(
  [
    // Tokyo
    '成田エクスプレス|narita express|スカイライナー|skyliner|シ[テティ]+イ?ライナー|cityliner|TJライナー|TJ liner|拝島ライナー',
    '踊り子|odoriko|しおさい|shiosai|ふじさん|mt\\.? ?fuji|はこね|hakone|さがみ|sagami|えのしま|enoshima|日光列車|nikko train',
    'ロマンスカー|romance ?car|りょうもう|ryomo|けごん|kegon|きぬ|kinu|スペーシア|spacia|ひたち|hitachi|ときわ|tokiwa',
    'わかしお|wakashio|さざなみ|sazanami|あずさ|azusa|かいじ|kaiji|ちちぶ|小江戸|koedo|むさし|ラビュー|laview',
    '湘南ライナー|ホームライナー|home liner',
    // Kansai
    'ラピート|rapi:?t|はるか|haruka|サンダーバード|thunderbird|くろしお|kuroshio|こうのとり|kounotori|きのさき|kinosaki',
    'はしだて|hashidate|まいづる|maizuru|はくと|hakuto|はまかぜ|hamakaze|びわこエクスプレス|らくラク|rakuraku|ひだ|hida',
    'しなの|shinano|アーバンライナー|urban ?liner|ひのとり|hinotori|しまかぜ|shimakaze|伊勢志摩ライナー|さくらライナー',
    '青の交響曲|あをによし|近鉄特急|kintetsu limited express|こうや|koya|りんかん|rinkan|サザン|southern',
  ]
    .join('|')
    // Whole names only, and never a line's own name: "Odakyu Enoshima Line", "Hakone Tozan Line" and
    // Nankai's "Koya Line" are local lines, not the limited expresses えのしま, はこね and こうや.
    .replace(/^/, '(?<![a-z])(?:')
    .concat(')(?![a-z])(?!\\s*(?:line|線|tozan|登山))'),
  'i',
);
/** Specials of the commuter lines, as fast as limited expresses but without their surcharge. */
const FAST = /新快速|特別快速|快速特急|快特|special rapid|commuter limited express/i;

const LOCAL = 0;
const RAPID = 1;
const SURCHARGED_CLASS = 2;
const SHINKANSEN_CLASS = 3;
const FAST_CLASS = 4;

/** A Shinkansen train's name ("のぞみ", "はやぶさ列車", "Toki", "Hayabusa Train"), or null. */
function shinkansenTrain(name) {
  const base = (lineName(name) ?? '').replace(/\s*(?:列車|号|train)$/i, '').toLowerCase();
  for (const [ja, en] of Object.entries(SHINKANSEN_TRAINS)) if (base === ja || base === en) return { ja, en };
  // "JR Shinkansen (Hayabusa Train)": the train in the brackets.
  const bracket = /\(([a-z]+) train\)/i.exec(name ?? '');
  return bracket ? shinkansenTrain(bracket[1]) : null;
}

const SHINKANSEN_LINES = {
  東海道: 'Tōkaidō',
  山陽: "San'yō",
  九州: 'Kyūshū',
  西九州: 'Nishi-Kyūshū',
  東北: 'Tōhoku',
  北海道: 'Hokkaidō',
  上越: 'Jōetsu',
  北陸: 'Hokuriku',
};
/** "北海道新幹線" → "Hokkaidō Shinkansen" where the data has no English name. */
function shinkansenLineEn(name) {
  const m = /^(.+)新幹線$/.exec(name ?? '');
  return m && SHINKANSEN_LINES[m[1]] ? `${SHINKANSEN_LINES[m[1]]} Shinkansen` : null;
}

/** The share of a route's track (by length) on ways tagged highspeed=yes; null without track. */
function highSpeedShare(members, ways) {
  let all = 0;
  let fast = 0;
  for (const member of members) {
    const way = member.type === 'way' && !/platform|stop/.test(member.role) ? ways.get(member.ref) : undefined;
    const geometry = (way?.geometry ?? []).filter(Boolean);
    let length = 0;
    for (let i = 1; i < geometry.length; i++) {
      length += haversine({ lat: geometry[i - 1].lat, lng: geometry[i - 1].lon }, { lat: geometry[i].lat, lng: geometry[i].lon });
    }
    all += length;
    if (way?.tags?.highspeed === 'yes') fast += length;
  }
  return all > 0 ? fast / all : null;
}

/**
 * How fast a service runs between its stops: 0 local, 1 rapid/express, 2 surcharged limited express,
 * 3 Shinkansen, 4 the commuter lines' specials (新快速). A Shinkansen is a train route tagged as high
 * speed, on high-speed track, or named as one; names are compared whole ("Hikarigaoka" in a subway
 * route's name is no ひかり, "とき: 新潟 => 東京" is とき).
 */
function speedClass(tags, highSpeed) {
  const names = [tags.name, tags['name:ja'], tags['name:en']].filter(Boolean).map((n) => n.normalize('NFKC').trim());
  const text = `${names.join(' ')} ${tags.service ?? ''}`;
  if (tags.route === 'train') {
    if (tags.service === 'high_speed' || tags.highspeed === 'yes' || highSpeed >= 0.5) return SHINKANSEN_CLASS;
    if (names.some((n) => /新幹線|\bshinkansen\b/i.test(n))) return SHINKANSEN_CLASS;
    // A train name alone, on track without high-speed tags, is a limited express of old (かもめ).
    if ((highSpeed === null || highSpeed >= 0.25) && names.some((n) => shinkansenTrain(n))) return SHINKANSEN_CLASS;
    const trains = names.filter((n) => !/線$|\bline$/i.test(lineName(n) ?? n));
    if (trains.some((n) => SURCHARGED.test(lineName(n) ?? n))) return SURCHARGED_CLASS;
  }
  if (FAST.test(text)) return FAST_CLASS;
  if (/快速|急行|特急|rapid|express/i.test(text) || tags.service === 'long_distance') return RAPID;
  return LOCAL;
}

// ---------- build ----------

function build(raws) {
  // The sources' elements together (the first copy of each), and which sources had each route.
  const routes = [];
  const routeSources = new Map();
  const nodes = new Map();
  const ways = new Map();
  const masters = new Map();
  const timestamps = {};
  for (const { source, data } of raws) {
    timestamps[source] = data.osm3s?.timestamp_osm_base ?? null;
    for (const element of data.elements) {
      if (element.type === 'relation' && element.tags?.type === 'route') {
        if (!routeSources.has(element.id)) {
          routeSources.set(element.id, []);
          routes.push(element);
        }
        routeSources.get(element.id).push(source);
      } else if (element.type === 'relation' && element.tags?.type === 'route_master') {
        if (!masters.has(element.id)) masters.set(element.id, element);
      } else if (element.type === 'node') {
        if (!nodes.has(element.id)) nodes.set(element.id, element);
      } else if (element.type === 'way') {
        if (!ways.has(element.id)) ways.set(element.id, element);
      }
    }
  }
  const masterOf = new Map();
  for (const master of masters.values()) {
    for (const member of master.members ?? []) {
      if (member.type === 'relation' && !masterOf.has(member.ref)) masterOf.set(member.ref, master);
    }
  }
  console.log(`${routes.length} route relations, ${masters.size} route masters, OSM ${JSON.stringify(timestamps)}`);

  // Stops of every route, in order; null marks a stop outside the clip areas (a Shinkansen keeps
  // all its stops, wherever they lie).
  const services = [];
  let shinkansenRoutes = 0;
  for (const route of routes) {
    const tags = route.tags ?? {};
    if (!KINDS.includes(tags.route)) continue;
    if (/[가-힯]/.test(`${tags.name ?? ''}${tags.operator ?? ''}`)) continue; // Korea's KTX
    const members = route.members ?? [];
    const speed = speedClass(tags, highSpeedShare(members, ways));
    const sources = routeSources.get(route.id);
    if (speed === SHINKANSEN_CLASS) {
      if (MINI_SHINKANSEN.test(`${tags.name ?? ''} ${tags['name:en'] ?? ''}`)) continue;
      shinkansenRoutes++;
    } else if (!sources.some((source) => AREAS.some((a) => a.id === source))) {
      continue; // found by the Shinkansen query, but no Shinkansen
    }
    const region = speed === SHINKANSEN_CLASS ? 'shinkansen' : sources.find((source) => source !== 'shinkansen');
    const inClip = speed === SHINKANSEN_CLASS ? () => true : inAnyClip;
    const stopMembers = members.filter((m) => m.type === 'node' && /^stop(?:_entry_only|_exit_only)?$/.test(m.role));
    const platformMembers = members.filter((m) => /^platform(?:_entry_only|_exit_only)?$/.test(m.role));
    // Some routes list their stations without a role (北大阪急行): nodes tagged as a stop or station.
    const untagged = members.filter((m) => {
      const t = m.type === 'node' && m.role === '' ? nodes.get(m.ref)?.tags : undefined;
      return t && (/^(stop|station|halt)$/.test(t.railway ?? '') || /^(stop_position|station)$/.test(t.public_transport ?? ''));
    });
    const chosen = stopMembers.length >= 2 ? stopMembers : platformMembers.length >= 2 ? platformMembers : untagged;
    const stops = [];
    for (const member of chosen) {
      let point = null;
      let memberTags = {};
      if (member.type === 'node') {
        const node = nodes.get(member.ref);
        if (node) point = { lat: node.lat, lng: node.lon };
        memberTags = node?.tags ?? {};
      } else if (member.type === 'way') {
        // A platform drawn as an area or line: its middle.
        const geometry = (ways.get(member.ref)?.geometry ?? []).filter(Boolean);
        if (geometry.length > 0) {
          point = {
            lat: geometry.reduce((sum, g) => sum + g.lat, 0) / geometry.length,
            lng: geometry.reduce((sum, g) => sum + g.lon, 0) / geometry.length,
          };
        }
        memberTags = ways.get(member.ref)?.tags ?? {};
      }
      if (!point || !inClip(point)) {
        stops.push(null);
        continue;
      }
      stops.push({
        ...point,
        name: cleanName(memberTags.name ?? memberTags['name:ja']),
        nameEn: cleanNameEn(memberTags['name:en'] ?? memberTags['name:ja-Latn'] ?? memberTags['name:ja_rm']),
      });
    }
    const pieces = [];
    for (const member of members) {
      const geometry = member.type === 'way' ? ways.get(member.ref)?.geometry : undefined;
      if (!geometry || /platform|stop/.test(member.role)) continue;
      let piece = [];
      for (const g of geometry) {
        if (!g) {
          if (piece.length >= 2) pieces.push(piece);
          piece = [];
          continue;
        }
        piece.push({ lat: g.lat, lng: g.lon });
      }
      if (piece.length >= 2) pieces.push(piece);
    }
    services.push({ route, tags, stops, pieces, speed, region });
  }
  console.log(`${shinkansenRoutes} Shinkansen routes`);

  // Unnamed stops take the name of the nearest named stop close by.
  const named = services.flatMap((s) => s.stops.filter((p) => p?.name));
  const grid = new Map();
  const cell = (p) => `${Math.floor(p.lat / 0.005)}:${Math.floor(p.lng / 0.006)}`;
  const neighbours = (p) => {
    const cy = Math.floor(p.lat / 0.005);
    const cx = Math.floor(p.lng / 0.006);
    const out = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(grid.get(`${cy + dy}:${cx + dx}`) ?? []));
    return out;
  };
  for (const p of named) {
    const key = cell(p);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(p);
  }
  for (const service of services) {
    for (const stop of service.stops) {
      if (!stop || stop.name) continue;
      let best = null;
      for (const candidate of neighbours(stop)) {
        const d = haversine(stop, candidate);
        if (d <= 200 && (!best || d < best.d)) best = { d, candidate };
      }
      if (best) {
        stop.name = best.candidate.name;
        stop.nameEn = stop.nameEn ?? best.candidate.nameEn;
      }
    }
  }

  // Stations: stops of the same name close together (union–find over the grid).
  const points = services.flatMap((s) => s.stops.filter((p) => p?.name));
  points.forEach((p, i) => (p.index = i));
  grid.clear();
  for (const p of points) {
    const key = cell(p);
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(p);
  }
  const parent = points.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  for (const p of points) {
    for (const q of neighbours(p)) {
      if (q.index === undefined || q.index <= p.index) continue;
      if (nameKey(p.name) === nameKey(q.name) && haversine(p, q) <= SAME_STATION_METERS) parent[find(p.index)] = find(q.index);
    }
  }
  const clusters = new Map();
  for (const p of points) {
    const root = find(p.index);
    if (!clusters.has(root)) clusters.set(root, []);
    clusters.get(root).push(p);
  }
  const mostCommon = (values) => {
    const counts = new Map();
    for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
    let best = null;
    for (const [v, c] of counts) if (!best || c > best[1]) best = [v, c];
    return best ? best[0] : null;
  };
  const stations = [];
  const stationOfCluster = new Map();
  for (const [root, members] of clusters) {
    stationOfCluster.set(root, stations.length);
    stations.push({
      name: mostCommon(members.map((m) => m.name)),
      nameEn: mostCommon(members.map((m) => m.nameEn)),
      lat: members.reduce((sum, m) => sum + m.lat, 0) / members.length,
      lng: members.reduce((sum, m) => sum + m.lng, 0) / members.length,
    });
  }
  const stationOf = (stop) => (stop?.name ? stationOfCluster.get(find(stop.index)) : undefined);

  // Lines: the route master where there is one, else operator and ref (or the line's name).
  const lines = new Map();
  for (const service of services) {
    const { tags, route } = service;
    const master = masterOf.get(route.id);
    const mtags = master?.tags ?? {};
    // The local name; route masters are sometimes named in English only ("Tokyo Metro Fukutoshin Line").
    // Outside Tokyo also without the kind of train ("近畿日本鉄道奈良線 普通", "… 急行": one line); Tokyo's
    // lines keep the names their ids were grouped by.
    const plain = (n) => (service.region === 'tokyo' ? lineName(n) : withoutTrainKind(lineName(n)));
    const names = [plain(mtags['name:ja']), plain(mtags.name), plain(tags['name:ja']), plain(tags.name)].filter(Boolean);
    const name = names.find((n) => /[^ -~]/.test(n)) ?? names[0] ?? tags.ref ?? null;
    if (!name) continue;
    const ascii = names.find((n) => !/[^ -~]/.test(n)) ?? null;
    const operator = mtags.operator ?? tags.operator ?? null;
    const key = master
      ? `rm${master.id}`
      : `${service.region}|${tags.route}|${operator ?? ''}|${tags.ref ?? lineName(tags.name)}`;
    // A Shinkansen by its train ("のぞみ (東京 => 博多)", "はやぶさ列車" → 新幹線のぞみ, Shinkansen Hayabusa).
    const train =
      service.speed === SHINKANSEN_CLASS
        ? [mtags.name, mtags['name:en'], tags.name, tags['name:ja'], tags['name:en']].map(shinkansenTrain).find(Boolean)
        : null;
    if (!lines.has(key)) {
      lines.set(key, {
        id: master ? `rm${master.id}` : `r${route.id}`,
        name: train ? `新幹線${train.ja}` : name,
        nameEn: train
          ? `Shinkansen ${train.en[0].toUpperCase()}${train.en.slice(1)}`
          : (plain(mtags['name:en']) ?? plain(tags['name:en']) ?? (ascii !== name ? ascii : null) ?? shinkansenLineEn(name)),
        region: service.region,
        operator,
        colour: normaliseColour(mtags.colour ?? tags.colour),
        kind: KINDS.includes(mtags.route_master) ? mtags.route_master : tags.route,
        refs: [],
        services: [],
      });
    }
    const line = lines.get(key);
    // The line's code on station signs ("G", "JY"): the route master's first, then its services'.
    for (const ref of [mtags.ref, tags.ref]) if (LINE_REF.test(ref ?? '')) line.refs.push(ref);
    line.nameEn ??= plain(tags['name:en']);
    line.colour ??= normaliseColour(tags.colour);
    line.services.push(service);
  }
  // Groups of the same name and kind are one line (route masters for each direction, a service
  // without its master), and so are those of the same English name and colour (a through service
  // tagged "東京地下鉄の直通運転 - 田園都市線" here and "東京メトロ半蔵門線 - 東急田園都市線直通運転" there).
  const byName = new Map();
  const keyOf = new Map();
  for (const line of lines.values()) {
    const keys = [`${line.region}|${line.kind}|${line.name}`];
    if (line.nameEn && line.colour) keys.push(`${line.region}|${line.nameEn}|${line.colour}`);
    const key = keys.map((k) => keyOf.get(k)).find(Boolean) ?? keys[0];
    for (const k of keys) keyOf.set(k, key);
    const same = byName.get(key);
    if (!same) {
      byName.set(key, line);
      continue;
    }
    same.services.push(...line.services);
    same.refs.push(...line.refs);
    same.nameEn ??= line.nameEn;
    same.operator ??= line.operator;
    same.colour ??= line.colour;
  }
  lines.clear();
  for (const [key, line] of byName) lines.set(key, line);

  // Services: runs of consecutive stops inside the area, with the track between them.
  const outLines = [];
  const outServices = [];
  const geometries = [];
  const geometryIndex = new Map();
  let withTrack = 0;
  let hops = 0;
  let reordered = 0;
  let inserted = 0;
  const dedupe = (items) => items.filter((s, i) => i === 0 || items[i - 1].station !== s.station);
  /** Hops that follow the track: both ends placed, in order, no wild detour. */
  const goodHops = (items, at) => {
    let good = 0;
    for (let k = 0; k + 1 < items.length; k++) {
      const a = at[k];
      const b = at[k + 1];
      if (a >= 0 && b >= a && b - a <= 3 * haversine(items[k].stop, items[k + 1].stop) + 500) good++;
    }
    return good;
  };
  let jumps = 0;
  const splitAtJumps = (r) => {
    const lengths = r.slice(1).map((s, k) => haversine(r[k].stop, s.stop));
    const median = [...lengths].sort((a, b) => a - b)[Math.floor(lengths.length / 2)] ?? 0;
    const parts = [[r[0]]];
    lengths.forEach((length, k) => {
      if (length > 8000 && length > 5 * median) {
        parts.push([]);
        jumps++;
      }
      parts[parts.length - 1].push(r[k + 1]);
    });
    return parts.filter((part) => part.length >= 2);
  };
  /** The line's stations on the track between two stops that follow it, put in where they lie. */
  const withMissingStops = (r, track, cumulative, lineStations) => {
    const at = placeStops(
      track,
      cumulative,
      r.map((s) => s.stop),
    );
    const present = new Set(r.map((s) => s.station));
    const candidates = [...lineStations]
      .filter((station) => !present.has(station))
      .map((station) => {
        const stop = { lat: stations[station].lat, lng: stations[station].lng };
        return { stop, station, ...nearestOnTrack(track, cumulative, stop) };
      })
      .filter((c) => c.distance <= 200);
    const out = [r[0]];
    for (let k = 0; k + 1 < r.length; k++) {
      const a = at[k];
      const b = at[k + 1];
      if (a >= 0 && b > a && b - a <= 3 * haversine(r[k].stop, r[k + 1].stop) + 500) {
        const between = candidates.filter((c) => c.along > a && c.along < b && !present.has(c.station));
        for (const c of between.sort((x, y) => x.along - y.along)) {
          out.push({ stop: c.stop, station: c.station });
          present.add(c.station);
          inserted++;
        }
      }
      out.push(r[k + 1]);
    }
    return dedupe(out);
  };
  for (const line of lines.values()) {
    const kept = [];
    const lineStations = new Set();
    for (const service of line.services) {
      for (const stop of service.stops) {
        const station = stationOf(stop);
        if (station !== undefined) lineStations.add(station);
      }
    }
    for (const service of line.services) {
      const track = simplify(chain(service.pieces), SIMPLIFY_METERS);
      const cumulative = track.length >= 2 ? measures(track) : null;
      const { speed } = service;
      // Split into runs at stops outside the area or without a station.
      let runs = [];
      let run = [];
      for (const stop of service.stops) {
        const station = stationOf(stop);
        if (station === undefined) {
          if (run.length >= 2) runs.push(run);
          run = [];
          continue;
        }
        if (run.length > 0 && run[run.length - 1].station === station) continue;
        run.push({ stop, station });
      }
      if (run.length >= 2) runs.push(run);
      if (cumulative && runs.length > 0) {
        // Stops listed out of order in OpenStreetMap (a ride from 飯田橋 to 千葉 and back): ordered
        // along the track instead, where that makes more of the hops follow it.
        const all = runs.flat();
        const asListed = goodHops(
          all,
          placeStops(
            track,
            cumulative,
            all.map((s) => s.stop),
          ),
        );
        if (asListed < all.length - 1) {
          const sorted = dedupe(
            all
              .map((s) => ({ ...s, ...nearestOnTrack(track, cumulative, s.stop) }))
              .filter((s) => s.distance <= MAX_STOP_OFFSET_METERS)
              .sort((a, b) => a.along - b.along),
          );
          if (
            sorted.length >= 2 &&
            goodHops(
              sorted,
              placeStops(
                track,
                cumulative,
                sorted.map((s) => s.stop),
              ),
            ) > asListed
          ) {
            runs = [sorted];
            reordered++;
          }
        }
        // A local train stops at every station of its line on its way: those the relation misses
        // are put in where they lie along the track.
        if (speed === 0) runs = runs.map((r) => withMissingStops(r, track, cumulative, lineStations));
      }
      // A local train does not run 20 km without stopping: such a hop is a stop listed in the wrong
      // place or a gap in the data, and the service is split there instead of riding a shortcut.
      if (speed === 0) runs = runs.flatMap(splitAtJumps);
      for (let r of runs) {
        let at = cumulative
          ? placeStops(
              track,
              cumulative,
              r.map((s) => s.stop),
            )
          : r.map(() => -1);
        if (cumulative) {
          // A station listed twice (たにがわ: … 大宮, 東京, 上毛高原) where the second time has no place
          // on the track: left out, rather than ridden straight across the country.
          const keep = r.map((s, k) => at[k] >= 0 || r.filter((o) => o.station === s.station).length === 1);
          r = r.filter((_, k) => keep[k]);
          at = at.filter((_, k) => keep[k]);
          if (r.length < 2) continue;
        }
        let geometry = -1;
        const placed = at.filter((m) => m >= 0);
        if (placed.length >= 2) {
          const from = Math.min(...placed);
          const to = Math.max(...placed);
          const piece = cut(track, cumulative, from, to).map((p) => ({ lat: round5(p.lat), lng: round5(p.lng) }));
          at = at.map((m) => (m >= 0 ? Math.round(m - from) : -1));
          const encoded = encodePolyline(piece);
          if (!geometryIndex.has(encoded)) {
            geometryIndex.set(encoded, geometries.length);
            geometries.push(encoded);
          }
          geometry = geometryIndex.get(encoded);
          withTrack++;
        } else {
          at = at.map(() => -1);
        }
        hops += r.length - 1;
        kept.push({
          relation: service.route.id,
          speed: service.speed,
          stations: r.map((s) => s.station),
          at,
          geometry,
          placed: at.filter((m) => m >= 0).length,
        });
      }
    }
    if (kept.length === 0) continue;
    // A local service whose relation skips stations another local service of the line stops at
    // between the same two stations (ways and stops missing in OpenStreetMap): those stops put in,
    // without a place on the track.
    for (const service of kept) {
      if (service.speed !== 0) continue;
      const stationsOut = [service.stations[0]];
      const atOut = [service.at[0]];
      for (let k = 0; k + 1 < service.stations.length; k++) {
        const a = service.stations[k];
        const b = service.stations[k + 1];
        let fill = [];
        for (const other of kept) {
          if (other === service || other.speed !== 0) continue;
          const i = other.stations.indexOf(a);
          const j = other.stations.indexOf(b);
          if (i < 0 || j < 0 || Math.abs(i - j) <= 1) continue;
          const between = i < j ? other.stations.slice(i + 1, j) : other.stations.slice(j + 1, i).reverse();
          if (between.length > fill.length && !between.some((s) => service.stations.includes(s))) fill = between;
        }
        for (const station of fill) {
          stationsOut.push(station);
          atOut.push(-1);
          inserted++;
        }
        stationsOut.push(b);
        atOut.push(service.at[k + 1]);
      }
      service.stations = stationsOut;
      service.at = atOut;
    }
    // The opposite direction, or a short working of a longer service, adds nothing to route over.
    kept.sort((a, b) => b.stations.length - a.stations.length || b.placed - a.placed);
    const unique = [];
    for (const service of kept) {
      const seq = service.stations.join(',');
      const rev = [...service.stations].reverse().join(',');
      const covered = unique.some((u) => {
        if (u.speed !== service.speed) return false;
        const useq = `,${u.stations.join(',')},`;
        return useq.includes(`,${seq},`) || useq.includes(`,${rev},`);
      });
      if (!covered) unique.push(service);
    }
    const lineIndex = outLines.length;
    outLines.push([line.id, line.name, line.nameEn ?? '', line.operator ?? '', line.colour ?? '', line.kind, line.refs[0] ?? '']);
    for (const s of unique) outServices.push([lineIndex, s.relation, s.speed, s.stations, s.at, s.geometry]);
  }

  // Only geometries still referenced, renumbered.
  const used = new Map();
  const outGeometries = [];
  for (const s of outServices) {
    if (s[5] < 0) continue;
    if (!used.has(s[5])) {
      used.set(s[5], outGeometries.length);
      outGeometries.push(geometries[s[5]]);
    }
    s[5] = used.get(s[5]);
  }
  // Only stations some service stops at, renumbered.
  const usedStations = new Map();
  const outStations = [];
  for (const s of outServices) {
    s[3] = s[3].map((i) => {
      if (!usedStations.has(i)) {
        usedStations.set(i, outStations.length);
        const st = stations[i];
        outStations.push([st.name, st.nameEn ?? '', round5(st.lat), round5(st.lng)]);
      }
      return usedStations.get(i);
    });
  }

  console.log(
    `${outLines.length} lines, ${outServices.length} services (${withTrack} runs with track), ${outStations.length} stations, ${hops} hops; ` +
      `${reordered} services put in track order, ${inserted} missing stops added, ${jumps} split at a jump`,
  );
  for (const [i, line] of outLines.entries()) {
    const count = outServices.filter((s) => s[0] === i).length;
    if (count === 0) console.log(`line without services: ${line[1]}`);
  }
  const osmTimes = Object.values(timestamps).filter(Boolean).sort();
  return {
    v: 2,
    network: 'japan',
    // The oldest of the sources' data.
    osm: osmTimes[0] ?? null,
    attribution: ATTRIBUTION,
    source: 'OpenStreetMap via Overpass API; built by scripts/build-japan-transit.mjs',
    // The areas with their whole network (south, west, north, east); Shinkansen stations elsewhere.
    areas: AREAS.map((a) => ({
      id: a.id,
      bbox: [a.area.south, a.area.west, a.area.north, a.area.east],
      osm: timestamps[a.id] ?? null,
    })),
    stations: outStations,
    lines: outLines,
    services: outServices,
    geometries: outGeometries,
  };
}

const cacheDir = option('--cache');
if (!cacheDir) throw new Error('--cache <dir> is required: the Overpass responses are kept there');
mkdirSync(cacheDir, { recursive: true });
const refresh = new Set((option('--refresh') ?? '').split(',').filter(Boolean));
const raws = [];
for (const source of SOURCES) {
  const path = join(cacheDir, `${source.id}.json`);
  if (existsSync(path) && !refresh.has(source.id)) console.log(`Reading ${source.id} from ${path}`);
  else writeFileSync(path, await download(option('--endpoint') ?? DEFAULT_ENDPOINT, source));
  raws.push({ source: source.id, data: JSON.parse(readFileSync(path, 'utf8')) });
}
if (args.includes('--download-only')) process.exit(0);

const previous = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
const network = build(raws);
const json = JSON.stringify(network);
writeFileSync(OUT, json + '\n');
console.log(`Wrote ${OUT.pathname} (${(json.length / 1024 / 1024).toFixed(2)} MB)`);
// Users keep chosen lines by id: name those the new data no longer has.
if (previous) {
  const ids = new Set(network.lines.map((line) => line[0]));
  const gone = previous.lines.filter((line) => !ids.has(line[0])).map((line) => `${line[0]} ${line[1]}`);
  if (gone.length > 0) console.log(`Line ids gone since the last build: ${gone.join(', ')}`);
}
