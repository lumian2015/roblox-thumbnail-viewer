/**
 * Collects live Roblox Explore charts (Top Playing, Top Trending, Up-and-Coming,
 * Fun with Friends, Top Revisited) and computes objective pixel metrics across
 * genres. Saves raw dataset + genre summary JSON + markdown report into
 * data/roblox-thumb-benchmark-2026-12/.
 *
 * External API discipline:
 * - Respects HTTP 429 Retry-After with backoff
 * - Circuit breaker stops on consecutive upstream failures
 * - Never marks failed items as completed
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const OUT_DIR = path.resolve('data/roblox-thumb-benchmark-2026-12');
const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));

let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 8;

async function fetchChecked(url, tries = 4) {
  if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
    throw new Error('Circuit breaker tripped: too many consecutive upstream failures');
  }
  for (let attempt = 1; attempt <= tries; attempt++) {
    const res = await fetch(url, {
      headers: { 'user-agent': 'rblxthumbs-benchmark/1.0' },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 429) {
      const headerRa = Number(res.headers.get('retry-after'));
      const waitSec = Number.isFinite(headerRa) && headerRa > 0 ? Math.min(headerRa, 90) : 15 * attempt;
      console.warn(`429 on ${url.slice(0, 70)} — waiting ${waitSec}s (attempt ${attempt}/${tries})`);
      await SLEEP(waitSec * 1000);
      continue;
    }
    if (!res.ok) {
      consecutiveErrors++;
      if (attempt === tries) throw new Error(`HTTP ${res.status} on ${url}`);
      await SLEEP(1000 * attempt);
      continue;
    }
    consecutiveErrors = 0;
    return res;
  }
  consecutiveErrors++;
  throw new Error(`Failed after ${tries} attempts: ${url}`);
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s, v: max };
}

/**
 * Pure pixel analysis on a 160x90 downscaled RGB buffer (matches mobile Roblox tile scale).
 * Kept algorithmically identical to the browser <canvas> analyzer in /tools/ctr-preview.
 */
function analyzeRgb160x90(rgb, w, h) {
  const n = w * h;
  const lum = new Float32Array(n);
  let sumLum = 0;
  let sumSat = 0;
  let vividCount = 0;
  let warmCount = 0;
  let coolCount = 0;
  let borderLumSum = 0;
  let borderCount = 0;

  const bx = Math.max(2, Math.round(w * 0.04));
  const by = Math.max(2, Math.round(h * 0.04));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const p = idx * 3;
      const r = rgb[p];
      const g = rgb[p + 1];
      const b = rgb[p + 2];
      const yLum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      lum[idx] = yLum;
      sumLum += yLum;

      const { h: hue, s, v } = rgbToHsv(r, g, b);
      sumSat += s;
      if (s >= 0.22 && v >= 0.15) {
        vividCount++;
        if (hue <= 65 || hue >= 315) warmCount++;
        else if (hue >= 150 && hue <= 275) coolCount++;
      }

      if (x < bx || x >= w - bx || y < by || y >= h - by) {
        borderLumSum += yLum;
        borderCount++;
      }
    }
  }

  const meanLum = sumLum / n;
  let sqDiff = 0;
  for (let i = 0; i < n; i++) {
    const d = lum[i] - meanLum;
    sqDiff += d * d;
  }
  const rmsContrast = Math.sqrt(sqDiff / n);

  // Sobel edge energy: overall, central 60% focal zone, and bottom 18% covered strip.
  const cx0 = Math.floor(w * 0.2);
  const cx1 = Math.ceil(w * 0.8);
  const cy0 = Math.floor(h * 0.15);
  const cy1 = Math.ceil(h * 0.78);
  const bottomY = Math.floor(h * 0.82);

  let totalEdge = 0;
  let totalEdgeN = 0;
  let centerEdge = 0;
  let centerEdgeN = 0;
  let outerEdge = 0;
  let outerEdgeN = 0;
  let bottomEdge = 0;
  let bottomEdgeN = 0;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const tl = lum[(y - 1) * w + (x - 1)];
      const tc = lum[(y - 1) * w + x];
      const tr = lum[(y - 1) * w + (x + 1)];
      const ml = lum[y * w + (x - 1)];
      const mr = lum[y * w + (x + 1)];
      const bl = lum[(y + 1) * w + (x - 1)];
      const bc = lum[(y + 1) * w + x];
      const br = lum[(y + 1) * w + (x + 1)];
      const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
      const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
      const mag = Math.min(1, Math.sqrt(gx * gx + gy * gy) / 4);

      totalEdge += mag;
      totalEdgeN++;
      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) {
        centerEdge += mag;
        centerEdgeN++;
      } else {
        outerEdge += mag;
        outerEdgeN++;
      }
      if (y >= bottomY) {
        bottomEdge += mag;
        bottomEdgeN++;
      }
    }
  }

  const avgEdge = totalEdge / totalEdgeN;
  const avgCenterEdge = centerEdge / centerEdgeN;
  const avgOuterEdge = outerEdge / outerEdgeN;
  const avgBottomEdge = bottomEdge / bottomEdgeN;

  const warmPct = vividCount > 0 ? (warmCount / vividCount) * 100 : 0;
  const coolPct = vividCount > 0 ? (coolCount / vividCount) * 100 : 0;
  const temp = warmPct - coolPct > 12 ? 'warm' : coolPct - warmPct > 12 ? 'cool' : 'balanced';

  return {
    brightness: +(meanLum * 100).toFixed(1), // 0-100
    contrast: +(rmsContrast * 100).toFixed(1), // 0-50 typical
    saturation: +((sumSat / n) * 100).toFixed(1), // 0-100
    warmPct: +warmPct.toFixed(1), // % of vivid pixels
    coolPct: +coolPct.toFixed(1), // % of vivid pixels
    temp,
    edgeClarity: +(avgEdge * 100).toFixed(1), // mobile-scale edge detail
    centerFocus: +(avgOuterEdge > 0.001 ? avgCenterEdge / avgOuterEdge : 1).toFixed(2), // >1 means subject focused in center
    bottomBusyRatio: +(avgEdge > 0.001 ? avgBottomEdge / avgEdge : 1).toFixed(2), // <1 means cleaner bottom strip
    borderBrightness: +((borderLumSum / borderCount) * 100).toFixed(1), // dark-mode visibility
  };
}

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
}

function summarizeGroup(items) {
  const keys = ['brightness', 'contrast', 'saturation', 'warmPct', 'coolPct', 'edgeClarity', 'centerFocus', 'bottomBusyRatio', 'borderBrightness'];
  const stats = {};
  for (const k of keys) {
    const vals = items.map((x) => x.metrics[k]).sort((a, b) => a - b);
    stats[k] = {
      p25: +quantile(vals, 0.25).toFixed(1),
      median: +quantile(vals, 0.5).toFixed(1),
      p75: +quantile(vals, 0.75).toFixed(1),
      mean: +(vals.reduce((s, v) => s + v, 0) / vals.length).toFixed(1),
    };
  }
  const warmShare = +((items.filter((x) => x.metrics.temp === 'warm').length / items.length) * 100).toFixed(1);
  const coolShare = +((items.filter((x) => x.metrics.temp === 'cool').length / items.length) * 100).toFixed(1);
  const balancedShare = +((items.filter((x) => x.metrics.temp === 'balanced').length / items.length) * 100).toFixed(1);
  const multiThumbShare = +((items.filter((x) => x.thumbnailCount >= 2).length / items.length) * 100).toFixed(1);
  const avgThumbs = +(items.reduce((s, x) => s + x.thumbnailCount, 0) / items.length).toFixed(2);
  const medianCcu = Math.round(quantile(items.map((x) => x.playing).sort((a, b) => a - b), 0.5));
  return {
    count: items.length,
    medianCcu,
    warmShare,
    coolShare,
    balancedShare,
    multiThumbShare,
    avgThumbs,
    metrics: stats,
  };
}

function mapGenreBucket(g) {
  const l1 = (g.genre_l1 || '').trim();
  const l2 = (g.genre_l2 || '').trim();
  const name = (g.name || '').toLowerCase();
  if (/horror|scary|backrooms|doors|mimic|fnaf|haunted|nightmare/i.test(name) || /horror/i.test(l2)) return 'Horror & Survival';
  if (l1 === 'Survival') return 'Horror & Survival';
  if (l1 === 'Obby & Platformer' || /\bobby\b|tower|parkour/i.test(name)) return 'Obby & Platformer';
  if (l2 === 'Tycoon' || /\btycoon\b/i.test(name)) return 'Tycoon & Simulation';
  if (l1 === 'Simulation') return 'Tycoon & Simulation';
  if (l1 === 'Action' || l1 === 'Shooter') return 'Action & Battlegrounds';
  if (l1 === 'RPG' || l1 === 'Adventure') return 'RPG & Adventure';
  if (l1 === 'Roleplay & Avatar Sim' || l1 === 'Social') return 'Roleplay & Social';
  return 'Other';
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const sid = crypto.randomUUID();
  console.log('1. Fetching Roblox Explore charts...');
  const sortsRes = await fetchChecked(`https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${sid}&device=computer&country=US`);
  const sortsData = await sortsRes.json();

  const gameMap = new Map();
  const sortCounts = {};
  for (const sort of sortsData.sorts ?? []) {
    if (!Array.isArray(sort.games) || !sort.games.length) continue;
    sortCounts[sort.sortId] = sort.games.length;
    for (const g of sort.games) {
      if (!g.universeId) continue;
      const existing = gameMap.get(g.universeId);
      if (existing) {
        if (!existing.sorts.includes(sort.sortId)) existing.sorts.push(sort.sortId);
      } else {
        gameMap.set(g.universeId, {
          universeId: g.universeId,
          placeId: g.rootPlaceId,
          name: g.name,
          playerCount: g.playerCount ?? 0,
          upVotes: g.totalUpVotes ?? 0,
          downVotes: g.totalDownVotes ?? 0,
          sorts: [sort.sortId],
        });
      }
    }
  }

  // Paginate one more sorts page if available (to capture Top Rated / additional charts)
  if (sortsData.nextSortsPageToken) {
    await SLEEP(400);
    const p2Res = await fetchChecked(
      `https://apis.roblox.com/explore-api/v1/get-sorts?sessionId=${sid}&device=computer&country=US&sortsPageToken=${encodeURIComponent(sortsData.nextSortsPageToken)}`
    );
    const p2Data = await p2Res.json();
    for (const sort of p2Data.sorts ?? []) {
      if (!Array.isArray(sort.games) || !sort.games.length) continue;
      sortCounts[sort.sortId] = sort.games.length;
      for (const g of sort.games) {
        if (!g.universeId) continue;
        const existing = gameMap.get(g.universeId);
        if (existing) {
          if (!existing.sorts.includes(sort.sortId)) existing.sorts.push(sort.sortId);
        } else {
          gameMap.set(g.universeId, {
            universeId: g.universeId,
            placeId: g.rootPlaceId,
            name: g.name,
            playerCount: g.playerCount ?? 0,
            upVotes: g.totalUpVotes ?? 0,
            downVotes: g.totalDownVotes ?? 0,
            sorts: [sort.sortId],
          });
        }
      }
    }
  }

  const universeIds = [...gameMap.keys()];
  console.log(`Collected ${universeIds.length} unique games across sorts:`, sortCounts);

  // 2. Fetch full metadata in batches of 50 (Roblox max) with polite 2.2s pacing
  console.log('2. Fetching game metadata (genre_l1, genre_l2, playing, visits)...');
  for (let i = 0; i < universeIds.length; i += 50) {
    const batch = universeIds.slice(i, i + 50);
    const r = await fetchChecked(`https://games.roblox.com/v1/games?universeIds=${batch.join(',')}`);
    const d = await r.json();
    for (const g of d.data ?? []) {
      const rec = gameMap.get(g.id);
      if (!rec) continue;
      rec.genre_l1 = g.genre_l1 || '';
      rec.genre_l2 = g.genre_l2 || '';
      rec.playing = g.playing ?? rec.playerCount ?? 0;
      rec.visits = g.visits ?? 0;
      rec.favoritedCount = g.favoritedCount ?? 0;
      rec.created = g.created || '';
      rec.updated = g.updated || '';
      rec.bucket = mapGenreBucket(rec);
    }
    console.log(`  metadata ${Math.min(i + 50, universeIds.length)}/${universeIds.length}`);
    await SLEEP(2200);
  }

  // 3. Fetch thumbnails in batches of 50 (countPerUniverse=5 to also measure Personalization adoption!)
  console.log('3. Fetching game thumbnails (up to 5 per game)...');
  for (let i = 0; i < universeIds.length; i += 50) {
    const batch = universeIds.slice(i, i + 50);
    const r = await fetchChecked(
      `https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${batch.join(',')}&size=768x432&format=Png&countPerUniverse=5`
    );
    const d = await r.json();
    for (const item of d.data ?? []) {
      const rec = gameMap.get(item.universeId);
      if (!rec) continue;
      const thumbs = (item.thumbnails ?? []).filter((t) => t.state === 'Completed' && t.imageUrl);
      rec.thumbnailCount = thumbs.length;
      rec.thumbnailUrl = thumbs[0]?.imageUrl ?? null;
    }
    console.log(`  thumbs ${Math.min(i + 50, universeIds.length)}/${universeIds.length}`);
    await SLEEP(1800);
  }

  const withThumb = [...gameMap.values()].filter((g) => g.thumbnailUrl && g.bucket);
  console.log(`4. Downloading & analyzing ${withThumb.length} thumbnails (concurrency=6)...`);

  const analyzed = [];
  let failed = 0;
  let idx = 0;

  async function worker() {
    while (idx < withThumb.length) {
      const i = idx++;
      const g = withThumb[i];
      try {
        const res = await fetchChecked(g.thumbnailUrl, 2);
        const buf = Buffer.from(await res.arrayBuffer());
        const { data, info } = await sharp(buf).resize(160, 90, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const metrics = analyzeRgb160x90(data, info.width, info.height);
        analyzed.push({
          universeId: g.universeId,
          placeId: g.placeId,
          name: g.name,
          sorts: g.sorts,
          genre_l1: g.genre_l1,
          genre_l2: g.genre_l2,
          bucket: g.bucket,
          playing: g.playing,
          visits: g.visits,
          upVoteRatio: g.upVotes + g.downVotes > 0 ? +((g.upVotes / (g.upVotes + g.downVotes)) * 100).toFixed(1) : null,
          thumbnailCount: g.thumbnailCount,
          thumbnailUrl: g.thumbnailUrl,
          metrics,
        });
      } catch (e) {
        failed++;
        if (failed <= 5) console.warn(`Failed ${g.universeId}: ${e.message}`);
      }
      if (analyzed.length % 100 === 0 && analyzed.length > 0) {
        console.log(`  analyzed ${analyzed.length}/${withThumb.length} (failed=${failed})`);
      }
    }
  }

  await Promise.all(Array.from({ length: 6 }, () => worker()));
  console.log(`Done! Analyzed ${analyzed.length} thumbnails, failed ${failed}.`);

  // 5. Build aggregate statistics: Overall, by Chart, by Genre Bucket, and Top-100 CCU vs Rising (<5k CCU)
  const overall = summarizeGroup(analyzed);
  const byBucket = {};
  for (const b of [...new Set(analyzed.map((x) => x.bucket))].sort()) {
    const items = analyzed.filter((x) => x.bucket === b);
    if (items.length >= 10) byBucket[b] = summarizeGroup(items);
  }
  const bySort = {};
  for (const sId of Object.keys(sortCounts)) {
    const items = analyzed.filter((x) => x.sorts.includes(sId));
    if (items.length >= 15) bySort[sId] = summarizeGroup(items);
  }

  const byCcuSorted = [...analyzed].sort((a, b) => b.playing - a.playing);
  const top100Ccu = summarizeGroup(byCcuSorted.slice(0, 100));
  const midTier = summarizeGroup(byCcuSorted.slice(100));

  const summary = {
    generatedAt: new Date().toISOString(),
    sampleSize: analyzed.length,
    failedDownloads: failed,
    sortCounts,
    overall,
    top100Ccu,
    midTier,
    bySort,
    byBucket,
  };

  await fs.writeFile(path.join(OUT_DIR, 'raw-games.json'), JSON.stringify(analyzed, null, 2));
  await fs.writeFile(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2));

  // Print concise table
  console.log('\n=== OVERALL ===');
  console.log(JSON.stringify(overall, null, 2));
  console.log('\n=== BY GENRE BUCKET ===');
  for (const [k, v] of Object.entries(byBucket)) {
    console.log(
      `${k.padEnd(24)} n=${String(v.count).padStart(3)} | CCU med=${String(v.medianCcu).padStart(6)} | Bright=${v.metrics.brightness.median}% | Contr=${v.metrics.contrast.median} | Sat=${v.metrics.saturation.median}% | Warm=${v.warmShare}% Cool=${v.coolShare}% | CenterFocus=${v.metrics.centerFocus.median}x | BottomBusy=${v.metrics.bottomBusyRatio.median}x | MultiThumb=${v.multiThumbShare}%`
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
