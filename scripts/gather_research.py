#!/usr/bin/env python3
"""
gather_research.py — bulk domain-research sweep for the slip-hunting tactics engine.

What it does
------------
1. YouTube (yt-dlp): lists every video on the configured channels, keeps titles that
   match KEYWORD_RE, and pulls English subtitles only (manual + auto-generated),
   converted to SRT. No video is downloaded.
2. Cleans every .srt into a plain .txt: strips indices/timestamps/HTML tags and
   collapses the rolling-duplicate lines that YouTube auto-captions produce.
3. Reddit (public .json endpoints): searches each subreddit for each query, then
   pulls every thread's full nested comment tree and flattens it to .txt.
4. Writes research/manifest.json describing everything gathered.

Usage
-----
    pip install yt-dlp requests beautifulsoup4
    python scripts/gather_research.py                 # everything
    python scripts/gather_research.py --skip-youtube  # reddit only
    python scripts/gather_research.py --skip-reddit --max-videos 50
    python scripts/gather_research.py --clean-only    # re-clean existing .srt files

Output layout
-------------
    research/youtube/<channel>/raw/*.srt
    research/youtube/<channel>/clean/*.txt
    research/reddit/<subreddit>/<post_id>.txt
    research/manifest.json

Notes
-----
* Run from a residential connection. Cloud sandboxes / datacenter IPs are often
  blocked by YouTube and Reddit (that is why the repo's first sweep used web research).
* If YouTube rate-limits you, add --cookies-from-browser chrome via --ytdlp-extra.
* Reddit asks for a descriptive User-Agent; set REDDIT_UA env var to your own.
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESEARCH = ROOT / "research"

CHANNELS = {
    "southern_outdoorsmen": "https://www.youtube.com/@thesouthernoutdoorsmen/videos",
    "hunting_public": "https://www.youtube.com/@TheHuntingPublic/videos",
}
KEYWORD_RE = re.compile(r"(?i)(slip|ground|still|stalk|zach|wind|thermals|wet|crunchy|rain)")

SUBREDDITS = ["bowhunting", "Hunting", "saddlehunting"]
REDDIT_QUERIES = [
    "slip hunt",
    "slip hunting",
    "still hunting",
    "still hunt tips",
    "ground hunting wind",
    "crunchy leaves",
    "stalking deer leaves",
    "thermals ground hunting",
    "hunting in the rain",
    "spot and stalk whitetail",
]
REDDIT_UA = os.environ.get(
    "REDDIT_UA", "python:slip-tactics-research:v1.0 (personal research script)"
)


# --------------------------------------------------------------------------- utils
def log(msg: str) -> None:
    print(f"[gather] {msg}", flush=True)


def safe_name(s: str, maxlen: int = 120) -> str:
    s = re.sub(r"[^\w\-. ]+", "", s).strip().replace(" ", "_")
    return s[:maxlen] or "untitled"


# ------------------------------------------------------------------ SRT cleaning
TS_RE = re.compile(r"^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}.*$")
TAG_RE = re.compile(r"<[^>]+>")
BRACKET_RE = re.compile(r"\[(music|applause|laughter|inaudible|__)\]", re.I)


def clean_srt_text(raw: str) -> str:
    """SRT -> deduplicated prose.

    Auto-captions repeat each line 2-3 times as the caption window rolls, and often
    a cue is the previous cue plus a few new words. We drop exact repeats and, when
    a new line starts with the tail of the previous output, keep only the new part.
    """
    lines: list[str] = []
    for line in raw.splitlines():
        line = line.strip()
        if not line or line.isdigit() or TS_RE.match(line):
            continue
        line = html.unescape(TAG_RE.sub("", line))
        line = BRACKET_RE.sub("", line)
        line = re.sub(r"\s+", " ", line).strip()
        if line:
            lines.append(line)

    out: list[str] = []
    for line in lines:
        if out and line == out[-1]:
            continue
        if out and line.startswith(out[-1]):
            line = line[len(out[-1]):].strip()
            if not line:
                continue
        # overlap: previous line's suffix == this line's prefix
        if out:
            prev = out[-1]
            for k in range(min(len(prev), len(line)), 10, -1):
                if prev.endswith(line[:k]):
                    line = line[k:].strip()
                    break
            if not line:
                continue
        out.append(line)

    text = " ".join(out)
    # wrap into ~sentence-ish paragraphs for readability
    text = re.sub(r"([.?!])\s+", r"\1\n", text)
    return text.strip() + "\n"


def clean_all_srt() -> int:
    n = 0
    for srt in RESEARCH.glob("youtube/*/raw/*.srt"):
        dest_dir = srt.parent.parent / "clean"
        dest_dir.mkdir(parents=True, exist_ok=True)
        dest = dest_dir / (srt.name.split(".en")[0] + ".txt")
        dest.write_text(clean_srt_text(srt.read_text(encoding="utf-8", errors="ignore")),
                        encoding="utf-8")
        n += 1
    log(f"cleaned {n} subtitle files")
    return n


# --------------------------------------------------------------------- YouTube
def youtube_sweep(max_videos: int | None, extra: list[str]) -> list[dict]:
    if not shutil.which("yt-dlp"):
        log("yt-dlp not found; installing via pip")
        subprocess.run([sys.executable, "-m", "pip", "install", "-U", "yt-dlp"], check=False)
    results = []
    for slug, url in CHANNELS.items():
        raw_dir = RESEARCH / "youtube" / slug / "raw"
        raw_dir.mkdir(parents=True, exist_ok=True)
        log(f"listing {url}")
        listing = subprocess.run(
            ["yt-dlp", "--flat-playlist", "--print", "%(id)s\t%(title)s", url, *extra],
            capture_output=True, text=True,
        )
        if listing.returncode != 0:
            log(f"  listing failed: {listing.stderr.strip()[:300]}")
            continue
        vids = []
        for row in listing.stdout.splitlines():
            if "\t" not in row:
                continue
            vid, title = row.split("\t", 1)
            if KEYWORD_RE.search(title):
                vids.append((vid, title))
        if max_videos:
            vids = vids[:max_videos]
        log(f"  {len(vids)} matching videos")
        for i, (vid, title) in enumerate(vids, 1):
            log(f"  [{i}/{len(vids)}] {title}")
            cmd = [
                "yt-dlp", "--skip-download", "--write-subs", "--write-auto-sub",
                "--sub-langs", "en", "--convert-subs", "srt",
                "--sleep-requests", "1", "--sleep-subtitles", "2",
                "-o", str(raw_dir / f"{safe_name(title)}__{vid}.%(ext)s"),
                f"https://www.youtube.com/watch?v={vid}", *extra,
            ]
            r = subprocess.run(cmd, capture_output=True, text=True)
            results.append({"channel": slug, "id": vid, "title": title,
                            "ok": r.returncode == 0})
    return results


# ---------------------------------------------------------------------- Reddit
def reddit_get(session, url: str, params: dict | None = None, tries: int = 4):
    for attempt in range(tries):
        r = session.get(url, params=params, timeout=30)
        if r.status_code == 429:
            wait = 10 * (attempt + 1)
            log(f"  429 rate-limited; sleeping {wait}s")
            time.sleep(wait)
            continue
        r.raise_for_status()
        return r.json()
    raise RuntimeError(f"gave up on {url}")


def flatten_comments(children: list, depth: int = 0) -> list[str]:
    out = []
    for c in children:
        if c.get("kind") != "t1":
            continue
        d = c["data"]
        body = (d.get("body") or "").strip()
        if body and body not in ("[deleted]", "[removed]"):
            indent = "  " * depth
            out.append(f"{indent}- (score {d.get('score', 0)}) {body.replace(chr(10), ' ')}")
        replies = d.get("replies")
        if isinstance(replies, dict):
            out.extend(flatten_comments(replies["data"]["children"], depth + 1))
    return out


def reddit_sweep(limit_per_query: int, min_comments: int) -> list[dict]:
    import requests

    s = requests.Session()
    s.headers["User-Agent"] = REDDIT_UA
    seen: set[str] = set()
    results = []
    for sub in SUBREDDITS:
        out_dir = RESEARCH / "reddit" / sub
        out_dir.mkdir(parents=True, exist_ok=True)
        for q in REDDIT_QUERIES:
            log(f"r/{sub}: '{q}'")
            try:
                data = reddit_get(s, f"https://www.reddit.com/r/{sub}/search.json",
                                  {"q": q, "restrict_sr": 1, "sort": "top", "t": "all",
                                   "limit": limit_per_query})
            except Exception as e:  # noqa: BLE001
                log(f"  search failed: {e}")
                continue
            for post in data.get("data", {}).get("children", []):
                p = post["data"]
                if p["id"] in seen or p.get("num_comments", 0) < min_comments:
                    continue
                seen.add(p["id"])
                time.sleep(1.5)
                try:
                    thread = reddit_get(s, f"https://www.reddit.com{p['permalink']}.json",
                                        {"limit": 500, "depth": 10})
                except Exception as e:  # noqa: BLE001
                    log(f"  thread failed: {e}")
                    continue
                comments = flatten_comments(thread[1]["data"]["children"])
                body = [
                    f"TITLE: {p['title']}",
                    f"URL: https://www.reddit.com{p['permalink']}",
                    f"SCORE: {p.get('score')}  COMMENTS: {p.get('num_comments')}",
                    "",
                    (p.get("selftext") or "").strip(),
                    "",
                    "COMMENTS:",
                    *comments,
                ]
                (out_dir / f"{p['id']}_{safe_name(p['title'], 80)}.txt").write_text(
                    "\n".join(body), encoding="utf-8")
                results.append({"sub": sub, "id": p["id"], "title": p["title"],
                                "query": q, "comments": len(comments)})
            time.sleep(2)
    return results


# ------------------------------------------------------------------------ main
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skip-youtube", action="store_true")
    ap.add_argument("--skip-reddit", action="store_true")
    ap.add_argument("--clean-only", action="store_true")
    ap.add_argument("--max-videos", type=int, default=None,
                    help="cap matching videos per channel")
    ap.add_argument("--reddit-limit", type=int, default=25,
                    help="posts per search query")
    ap.add_argument("--min-comments", type=int, default=5)
    ap.add_argument("--ytdlp-extra", nargs=argparse.REMAINDER, default=[],
                    help="extra args passed to every yt-dlp call (put last)")
    args = ap.parse_args()

    RESEARCH.mkdir(exist_ok=True)
    manifest_path = RESEARCH / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}

    if args.clean_only:
        clean_all_srt()
        return
    if not args.skip_youtube:
        manifest["youtube"] = youtube_sweep(args.max_videos, args.ytdlp_extra)
        clean_all_srt()
    if not args.skip_reddit:
        manifest["reddit"] = reddit_sweep(args.reddit_limit, args.min_comments)

    manifest["generated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    log(f"manifest written to {manifest_path}")


if __name__ == "__main__":
    main()
