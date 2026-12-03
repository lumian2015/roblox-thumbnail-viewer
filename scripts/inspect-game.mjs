#!/usr/bin/env node
/**
 * CLI Roblox Thumbnail Viewer & Benchmark Inspector
 * Usage: npx roblox-thumbnail-viewer <roblox-game-url-or-place-id> [--json]
 * Example: npx roblox-thumbnail-viewer https://www.roblox.com/games/920587237/Adopt-Me
 */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

function parsePlaceId(input) {
  const raw = String(input || '').trim();
  if (/^\d{3,20}$/.test(raw)) return raw;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/(^|\.)roblox\.com$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?games\/(\d{3,20})(?:\/|$)/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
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

function analyzeRgb(rgb, w, h) {
  const n = w * h;
  const lum = new Float32Array(n);
  let sumLum = 0;
  let sumSat = 0;
  let vivid = 0;
  let warm = 0;
  let cool = 0;
  let borderLum = 0;
  let borderN = 0;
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
        vivid++;
        if (hue <= 65 || hue >= 315) warm++;
        else if (hue >= 150 && hue <= 275) cool++;
      }
      if (x < bx || x >= w - bx || y < by || y >= h - by) {
        borderLum += yLum;
        borderN++;
      }
    }
  }

  const meanLum = sumLum / n;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const d = lum[i] - meanLum;
    sq += d * d;
  }
  const cx0 = Math.floor(w * 0.2);
  const cx1 = Math.ceil(w * 0.8);
  const cy0 = Math.floor(h * 0.15);
  const cy1 = Math.ceil(h * 0.78);
  const bottomY = Math.floor(h * 0.82);

  let totalE = 0, totalN = 0, centerE = 0, centerN = 0, outerE = 0, outerN = 0, bottomE = 0, bottomN = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx = -lum[(y - 1) * w + (x - 1)] + lum[(y - 1) * w + (x + 1)] - 2 * lum[y * w + (x - 1)] + 2 * lum[y * w + (x + 1)] - lum[(y + 1) * w + (x - 1)] + lum[(y + 1) * w + (x + 1)];
      const gy = -lum[(y - 1) * w + (x - 1)] - 2 * lum[(y - 1) * w + x] - lum[(y - 1) * w + (x + 1)] + lum[(y + 1) * w + (x - 1)] + 2 * lum[(y + 1) * w + x] + lum[(y + 1) * w + (x + 1)];
      const mag = Math.min(1, Math.sqrt(gx * gx + gy * gy) / 4);
      totalE += mag; totalN++;
      if (x >= cx0 && x < cx1 && y >= cy0 && y < cy1) { centerE += mag; centerN++; }
      else { outerE += mag; outerN++; }
      if (y >= bottomY) { bottomE += mag; bottomN++; }
    }
  }

  const avgE = totalE / totalN;
  const avgCE = centerE / centerN;
  const avgOE = outerE / outerN;
  const avgBE = bottomE / bottomN;
  const warmPct = vivid > 0 ? (warm / vivid) * 100 : 0;
  const coolPct = vivid > 0 ? (cool / vivid) * 100 : 0;
  const temp = warmPct - coolPct > 12 ? 'warm' : coolPct - warmPct > 12 ? 'cool' : 'balanced';

  return {
    brightness: +(meanLum * 100).toFixed(1),
    contrast: +(Math.sqrt(sq / n) * 100).toFixed(1),
    saturation: +((sumSat / n) * 100).toFixed(1),
    temp,
    warmPct: +warmPct.toFixed(1),
    coolPct: +coolPct.toFixed(1),
    centerFocus: +(avgOE > 0.001 ? Math.min(5, avgCE / avgOE) : avgCE > 0.001 ? 5 : 1).toFixed(2),
    bottomBusyRatio: +(avgE > 0.001 ? avgBE / avgE : 1).toFixed(2),
    borderBrightness: +((borderLum / borderN) * 100).toFixed(1),
  };
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
  return res.json();
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const help = args.includes('--help') || args.includes('-h');
  const target = args.find((a) => !a.startsWith('-'));
  const placeId = parsePlaceId(target);
  if (help || !placeId) {
    console.error('Usage: roblox-thumbnail-viewer <roblox-game-url-or-place-id> [--json]');
    console.error('Example: roblox-thumbnail-viewer https://www.roblox.com/games/920587237/Adopt-Me');
    process.exit(help ? 0 : 1);
  }

  const uni = await getJson(`https://apis.roblox.com/universes/v1/places/${placeId}/universe`);
  if (!uni?.universeId) throw new Error('Game not found');
  const uId = uni.universeId;

  const [gameData, thumbData, iconData] = await Promise.all([
    getJson(`https://games.roblox.com/v1/games?universeIds=${uId}`),
    getJson(`https://thumbnails.roblox.com/v1/games/multiget/thumbnails?universeIds=${uId}&size=768x432&format=Png&countPerUniverse=5`),
    getJson(`https://thumbnails.roblox.com/v1/games/icons?universeIds=${uId}&size=512x512&format=Png&isCircular=false`),
  ]);

  const g = gameData.data?.[0];
  const thumbs = (thumbData.data?.[0]?.thumbnails || []).filter((t) => t.state === 'Completed' && t.imageUrl);
  const iconUrl = iconData.data?.[0]?.imageUrl || null;

  const summaryPath = fileURLToPath(new URL('../data/summary-2026-12-02.json', import.meta.url));
  const summary = JSON.parse(await fs.readFile(summaryPath, 'utf8'));
  const overall = summary.overall.metrics;

  const results = [];
  for (let i = 0; i < thumbs.length; i++) {
    const res = await fetch(thumbs[i].imageUrl, { signal: AbortSignal.timeout(12000) });
    const buf = Buffer.from(await res.arrayBuffer());
    const { data, info } = await sharp(buf).resize(160, 90, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const m = analyzeRgb(data, info.width, info.height);
    results.push({ index: i + 1, imageUrl: thumbs[i].imageUrl, metrics: m });
  }

  if (asJson) {
    console.log(JSON.stringify({
      name: g?.name ?? null,
      placeId,
      universeId: uId,
      genre: [g?.genre_l1, g?.genre_l2].filter(Boolean).join(' / ') || null,
      playing: g?.playing ?? 0,
      activeThumbnails: thumbs.length,
      iconUrl,
      thumbnails: results,
    }, null, 2));
    return;
  }

  console.log(`\nGame: ${g?.name} (placeId=${placeId}, universeId=${uId})`);
  console.log(`Genre: ${g?.genre_l1 || 'N/A'}${g?.genre_l2 ? ' / ' + g.genre_l2 : ''} | Playing: ${g?.playing ?? 0}`);
  console.log(`Active thumbnails: ${thumbs.length} (Top 553 avg: ${summary.overall.avgThumbs})`);
  if (iconUrl) console.log(`Icon (512x512): ${iconUrl}`);

  for (const r of results) {
    const m = r.metrics;
    console.log(`\nThumbnail #${r.index}: ${r.imageUrl}`);
    console.log(`  Brightness:    ${m.brightness}%  (Top 553 P25-P75: ${overall.brightness.p25}-${overall.brightness.p75}%)`);
    console.log(`  RMS Contrast:  ${m.contrast}    (Top 553 P25-P75: ${overall.contrast.p25}-${overall.contrast.p75})`);
    console.log(`  Saturation:    ${m.saturation}%  (Top 553 P25-P75: ${overall.saturation.p25}-${overall.saturation.p75}%)`);
    console.log(`  Palette:       ${m.temp} (${m.warmPct}% warm / ${m.coolPct}% cool)`);
    console.log(`  Center Focus:  ${m.centerFocus}x   (Top 553 P25-P75: ${overall.centerFocus.p25}-${overall.centerFocus.p75}x)`);
    console.log(`  Bottom 18%:    ${m.bottomBusyRatio}x   (Top 553 P25-P75: ${overall.bottomBusyRatio.p25}-${overall.bottomBusyRatio.p75}x)`);
    console.log(`  Border Bright: ${m.borderBrightness}%  (Top 553 P25-P75: ${overall.borderBrightness.p25}-${overall.borderBrightness.p75}%)`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
