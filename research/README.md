# research/

Raw domain research behind `TACTICS_SPEC.md`.

## How this folder was populated (first sweep, 2026-11-30)

The cloud sandbox used for the first sweep blocks outbound traffic to `youtube.com` and
`reddit.com` (proxy 403). `scripts/gather_research.py` was run, confirmed blocked, and
the **fallback rule** was applied: rules were gathered via web research (articles,
podcast show notes, forum threads surfaced by search, deer-vision and
mountain-meteorology sources) and saved as sourced rule extracts:

| File | Covers |
|---|---|
| `web/01_acoustic_moisture.md` | rain / RH / dew / frost / substrate → step cadence & noise |
| `web/02_wind_thermals.md` | sustained vs gust wind, swirl, thermals, elevation lines |
| `web/03_light_terrain_abort.md` | sun / light / canopy, terrain, pressure, weapon, abort triggers, gear |

Every rule line is `CONDITION → MECHANIC [source #]`. Lines marked `(INFERRED)` were
reasoned from sources rather than stated directly. Treat those as hypotheses to
check against the transcripts.

## Bulk sweep (run locally)

```bash
pip install yt-dlp requests beautifulsoup4
python scripts/gather_research.py            # YouTube subs + Reddit threads
```

That writes:

- `youtube/<channel>/raw/*.srt`: English subtitles (manual + auto) for every video whose title
  matches `(?i)(slip|ground|still|stalk|zach|wind|thermals|wet|crunchy|rain)`
- `youtube/<channel>/clean/*.txt`: timestamps stripped, rolling auto-caption duplicates collapsed
- `reddit/<sub>/<id>_<title>.txt`: post + full nested comment tree (r/bowhunting, r/Hunting, r/saddlehunting)
- `manifest.json`

The scoring math built from these rules has an executable reference at
`scripts/engine_reference.py` (see `TACTICS_SPEC.md` §8–§10).

After the sweep, re-run the Phase 2 extraction against `youtube/*/clean` and `reddit/` to
confirm or tune the `(INFERRED)` thresholds in the spec.
