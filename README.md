# Roblox Thumbnail Viewer & 553-Game CTR Benchmark

Open-source CLI thumbnail inspector and empirical dataset built from **553 live Roblox Explore chart games** (collected Dec 2, 2026 across 10 public charts, zero failed downloads).

If you want a browser UI instead of running Node locally, the same 160x90 mobile pixel analyzer plus a dark/light desktop & mobile feed preview and free blind A/B Discord polls are live at **[RblxThumbs Roblox Thumbnail Viewer & Icon Tester](https://rblxthumbs.com/tools/roblox-thumbnail-viewer)** (part of [RblxThumbs](https://rblxthumbs.com/)).

## What is in this repo

1. `scripts/inspect-game.mjs` - Fetch any public Roblox game's active 16:9 thumbnails and 512x512 icon, downscale them to 160x90 (mobile Roblox feed tile size), and print objective visual metrics compared against the Top 553 P25-P75 ranges.
2. `scripts/analyze-explore-charts.mjs` - Reproducible collector that queries Roblox's public Explore sorts (`apis.roblox.com/explore-api/v1/get-sorts`), game metadata (`games.roblox.com/v1/games`), and active thumbnails (`thumbnails.roblox.com/v1/games/multiget/thumbnails`) with 429 rate-limit backoff.
3. `data/summary-2026-12-02.json` - Full quantile distributions (P25, median, P75, mean) across all 553 games, Top 100 CCU vs mid-tier games, and 7 genre buckets.

## Key findings from 553 live Roblox Explore games

- **90.8% of charted games run multiple active thumbnails** (average 3.93 per game). In the Top 100 by concurrent players (median 22,411 CCU), multi-thumbnail usage climbs to **94.0%** (average 4.14), and **96.0%** in Obby & Platformer.
- **"Warm colors always win" does not hold across genres.** Overall palette split is 47.4% warm / 38.0% cool / 14.6% balanced. In Tycoon & Simulation (`n=212`, largest bucket), cool palettes beat warm (**48.1% cool vs 37.7% warm**). In Top Trending (`n=94`), cool also edged out warm (42.6% vs 41.5%).
- **Top 100 CCU games are brighter, more saturated, and separate better on dark edges** than the remaining 453 charted games (median 1,172 CCU): saturation 51.1% vs 46.6%, brightness 48.8% vs 44.9%, and outer border brightness 48.7% vs 43.9%.
- **Horror & Survival (`n=57`) plays by inverted rules:** median brightness is 28.4% (nearly half of Tycoon's 52.0%), warm accent share is the highest of any genre (63.2% from fire, flashlights, and red glow against dark backgrounds), and center subject focus is tightest at 1.5x.
- **Bottom-18% safe zone holds in every genre:** edge density in the bottom 18% strip averages 0.8x to 0.9x of the rest of the frame, keeping focal details clear of Roblox's player-count overlay.

## Genre benchmark table (medians at 160x90)

| Genre (sample) | Median CCU | Brightness | RMS Contrast | Saturation | Warm / Cool | Center Focus | Bottom 18% | 2+ Thumbs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| All Charted (553) | 2,020 | 45.6% | 22.0 | 47.2% | 47.4% / 38.0% | 1.3x | 0.9x | 90.8% |
| Top 100 CCU (100) | 22,411 | 48.8% | 22.3 | 51.1% | 45.0% / 39.0% | 1.3x | 0.9x | 94.0% |
| Tycoon & Sim (212) | 1,974 | 52.0% | 21.7 | 50.5% | 37.7% / 48.1% | 1.3x | 0.8x | 94.8% |
| Action & Fight (96) | 2,327 | 37.0% | 22.4 | 40.2% | 60.4% / 25.0% | 1.3x | 0.9x | 85.4% |
| Horror & Surv (57) | 3,472 | 28.4% | 19.7 | 47.1% | 63.2% / 21.1% | 1.5x | 0.9x | 89.5% |
| Obby & Plat (25) | 3,030 | 48.2% | 20.7 | 51.8% | 48.0% / 40.0% | 1.2x | 0.9x | 96.0% |
| RPG & Adv (55) | 1,329 | 36.8% | 24.9 | 46.5% | 41.8% / 43.6% | 1.1x | 1.0x | 90.9% |
| Roleplay & Social (45) | 371 | 45.5% | 22.2 | 44.2% | 53.3% / 28.9% | 1.2x | 0.9x | 88.9% |

## Quick start (CLI)

Requires Node.js 20+.

```bash
npx roblox-thumbnail-viewer https://www.roblox.com/games/920587237/Adopt-Me
# Or JSON output:
npx roblox-thumbnail-viewer 920587237 --json
```

Or run from a local clone:

```bash
npm install
node scripts/inspect-game.mjs https://www.roblox.com/games/920587237/Adopt-Me
```

To rerun the full live Explore chart benchmark snapshot:

```bash
node scripts/analyze-explore-charts.mjs
```

## Browser tools

- Free browser viewer, genre benchmark, and blind A/B polls: https://rblxthumbs.com/tools/roblox-thumbnail-viewer
- Roblox thumbnail and 512x512 icon maker (Studio Polish mode): https://rblxthumbs.com/

## License

MIT
