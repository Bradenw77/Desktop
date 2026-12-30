# Lease Scout

Finds hunting leases and club openings in **South Carolina, Georgia and Alabama** (primary) and **Tennessee** (secondary), scores them against a **$3,000/person/year** cap, alerts you on new matches, and shows everything on a phone-friendly dashboard.

Everything runs free on **GitHub Actions + GitHub Pages**. The scrapers use Playwright with headless Chromium, because several portals (Rayonier's Salesforce map, the Orbis RLMS sites, GON behind Cloudflare) only render in a real browser. That rules out Cloudflare Workers.

```
.github/workflows/
  scrape.yml      daily 11:17 UTC: scrape → dedupe → commit if new → alert → deploy dashboard
  discover.yml    Mondays: find new lease sources and append them to data/sources.json for review
  pages.yml       redeploy the dashboard when web/ or data/ is pushed to main, and after a landowner or scrape commit
  landowners.yml  3rd of each month: rebuild the encrypted private-landowner leads
config/criteria.json   budget, states, keyword boosts and filters (edit freely)
data/sources.json      every source found in research, with scrapable flag, type and notes
data/listings.json     deduplicated listings (committed only when something changes)
data/watch.json        fingerprints of "watch" pages that have no structured listings
data/counties.json     Census county list used for the Facebook county links
config/parcels.json    county parcel layers + field mapping for the landowner finder
data/leads.enc.json    landowner leads, AES-256-GCM encrypted (owner names never sit in the repo in plain text)
data/mail-overrides.enc.json  optional hand-verified owner + mailing address overrides, same encryption (absent until you add some)
data/leads-meta.json   counts per county, no names
cache/habitat.json     land cover + streams per parcel id (so monthly runs only read new parcels)
scraper/               run.mjs (daily), discover.mjs (weekly), sources/*.mjs (one per strategy),
                       parcels/ (landowner finder)
web/                   static 4-tab dashboard
```

## Setup (about 5 minutes)

1. **Pages:** Settings → Pages → Source: **GitHub Actions**. On a free account, Pages only works on **public** repos; a private repo needs a paid plan (GitHub Pro or higher). The Pages site is public either way. It shows scraped listing data only: no contact details are stored, and your saved/contacted list never leaves your phone.
2. **Secrets** (Settings → Secrets and variables → Actions). All are optional; set the ones you want:
   | Secret | What for |
   |---|---|
   | `DISCORD_WEBHOOK_URL` | Discord alert (Server settings → Integrations → Webhooks → Copy URL) |
   | `RESEND_API_KEY`, `ALERT_EMAIL_TO` | Email alert through [Resend](https://resend.com) (free tier) |
   | `ALERT_EMAIL_FROM` | Optional sender, e.g. `Lease Scout <scout@yourdomain.com>` once your domain is verified in Resend; defaults to `onboarding@resend.dev`, which can only send to your own Resend account email |
   | `BRAVE_API_KEY` | Better weekly discovery through the [Brave Search API](https://brave.com/search/api/) free tier. Without it, discovery uses the Contors directories plus best-effort Bing results, which are thin from Actions runners |
3. **First run:** Actions → *Daily lease scrape* → **Run workflow**. The first run seeds the store and sends **no** alerts, unless you tick *alert_on_seed*. After that you get alerts only for listings that are new **and** at or under $3,000/person.
4. Open `https://<your-user>.github.io/<repo>/` on your phone and use **Add to Home Screen**.

**Schedules run late.** GitHub starts scheduled workflows when it has spare runners, so a run can begin hours after its cron time, or be skipped on a busy day (the 11:17 UTC scrape on 21 Dec 2026 started at 20:17). The daily scrape therefore has a second, backup schedule at 19:41 UTC. That run checks out the repo and stops at once if `data/listings.json` was already committed today. The weekly discovery (Mondays 13:43 UTC) and the monthly landowner run (the 3rd, 09:23 UTC) can drift the same way. Use **Run workflow** whenever you need fresh data now.

## How scoring works (`config/criteria.json`)

- **$/person:** the price the listing states, or the tract price ÷ member cap (e.g. Base Camp's "Max Hunters", "7 members"). Timber tracts that only give a tract price and acres (Rayonier, Orbis, Weyerhaeuser, AFM, Larson & McGowin) get an **estimate at 1 member per 100 acres**, labeled *estimated* everywhere. Change `acresPerMemberForEstimate` to suit, or set `alertOnEstimated: false`.
- **Points:** ≤ $2,500 is a strong match (⭐, +20 to +30); ≤ $3,000 is +15; over the cap is filtered out of New Matches. Primary state +10. Guests allowed +10 ("no guests" −8). Boosts for QDM, still hunt, bow, hardwoods, swamp, creek bottom, and 1 member per 100 (+10). ≥ 100 ac/member +8.
- **Filtered out (still viewable under "Show filtered"):** dog-hunting-only, leased/expired (status, title, or a term end date in the past), "looking for a club" posts, and anything over your max.
- **Flagged:** posts that only mention a past season ("old season?", −15).

## Sources (Phase 1 research, 19 Dec 2026)

Full notes are in `data/sources.json`. In short:

| Scraped daily (structured) | How |
|---|---|
| Weyerhaeuser Recreation | public JSON: leases (sold out until ~May) + clubs seeking members |
| Rayonier / PotlatchDeltic | Salesforce map's `getFullListOfProducts` (≈1,200 GA/AL/SC units; sale event late May) |
| Green Diamond, Legacy Wildlife, Premier (TIR), J.P. Morgan cglease | one Orbis RLMS scraper for all four |
| American Forest Management | public JSON (found by the discovery job's Contors channel) |
| Westervelt Wildlife Services | Available Leases + Clubs Seeking Members |
| Larson & McGowin | lease list (posts in April) |
| Base Camp Leasing | marketplace cards with max hunters, so $/person is real |
| GON Forum (GA + outside GA) | newest threads and first posts |

**Watched for changes** (no structured listings, so the page is fingerprinted and flagged when it changes): AFOA leases, RMS, Steed Timber, Timberland Resource Services, Four Rivers, Alabama State Lands, Alabama Power, Valley Creek, FRC Hunt Solutions.

**Not scraped** (login, waitlist, phone-only, or bot wall): HuntingLocator (removed: posts can't be dated and many are years old), HLRBO, Outdoor Access, Hunting Lease Network, Contors (it re-lists sources this app already reads), Superior Pine, Beasley, FIA, Saunders, Delaney, Scotch Land (bot wall), Auburn/UA/Mobile County bids, AFOA clubs, Outdoors Trader (Cloudflare wall), LeaseHunter, HuntLease, AHLA.

The seed name `wyrecreation.com` now redirects to `recreation.weyerhaeuser.com`. Rayonier's site now also covers PotlatchDeltic land (merged Jan 2026).

## Landowners tab (private land to ask about)

The fourth tab lists **private owners of 50–800 acres** (sized for two hunters; 200–400 ranks highest) in the Orangeburg area and Middle Georgia, so you can write to them about leasing the hunting rights.

* **Where it comes from:** each county's public tax-parcel map (ArcGIS layers the counties publish, or Allendale's ThinkGIS map). Covered now: **Orangeburg, Colleton, Hampton, Dorchester, Lexington, Sumter, Berkeley, Bamberg, Barnwell, Calhoun, Allendale (SC)** and **Macon-Bibb, Houston, Twiggs, Wilkinson, Johnson, Emanuel, Upson, Dooly, Bulloch, Irwin, Brooks, Effingham, Turner, Lowndes, Toombs, Pierce, Atkinson, Cook, Dougherty, Jones, Pulaski, Bleckley, Macon, Tift, Lee, Worth (GA)**. Counties that only offer qPublic lookups or publish parcel shapes without owners (Aiken, Clarendon, Baldwin, Laurens, Putnam, Monroe, Peach, Crawford, Washington, Dodge, Wilcox, Treutlen, Telfair, Montgomery, Wheeler, Colquitt) are linked in the tab for checking by hand: their terms don't allow bulk download.
* **Left out:** government, utilities and railroads, churches and nonprofits, land trusts, hunting clubs, and the big timber companies (they lease through their own programs, which New Matches already watches). Owners with more than 1,500 acres in a county are left out too.
* **Each owner is grouped** across their parcels of 20+ acres in the county. The score adds up: size fit, owner type (LLC/business > trust > individual > estate/heirs), how far they live from the land (out-of-state and 60+ mile owners rank higher), woods and hardwood/bottomland share (USGS NLCD land cover), and named creeks or rivers (USGS NHD).
* **Near a town:** type any SC/GA town or community (Census places, e.g. *Olar*) and pick a radius; cards show the nearest town or the distance from the one you typed.
* **Habitat filters:** *Pines 50% or less* is on by default (NLCD "evergreen forest" = established pine stands, roughly 15 ft and taller; it can't tell 15-year from 40-year pine). *Want* chips require hardwoods/bottoms 20%+, ag fields 10%+ or clear-cuts 10%+ (NLCD shows fresh clear-cuts as grass or shrub). *Best habitat mix* sorts by hardwoods + fields + cutover minus heavy pine. The lead score rewards the same mix and docks tracts that are over half pine.
* **Road access:** each parcel is checked against US Census TIGER roads. *Road* = a public road touches it, *private road/trail only*, or *no road: may be landlocked* (needs an easement). Road frontage adds to the score; no road subtracts. TIGER misses some field roads, so confirm on satellite.
* **Recently sold:** where the county's public parcel map includes a last sale or deed date, each card shows it (and the price when published). Filter chips: any time (default), last 1 / 2 / 3 years. *Hide $0 and nominal transfers* drops deeds of $10 or less, which are often family transfers. Counties whose public layer has no sale date are marked in the tab, so an empty recently-sold list is not read as "no sales." Dates are never invented. Sale dates land in the leads on the next landowner refresh.
* **Not knowable from records:** whether it's already leased. The letter asks, and you can mark it.
* **Property lines:** *Property lines* on each card opens a full-screen map with the owner's parcels outlined in yellow and the neighbors in white, pulled live from the county's public parcel map (`data/parcel-layers.json`, no owner info). The imagery chips switch among **NAIP 2025** (default; USDA aerial, SC flown spring 2025 and GA summer 2025), **Esri** World Imagery (shows that tract's capture date), **SC Winter** (South Carolina's 2023 leaf-off 6-inch survey; hidden on Georgia parcels), and **Sentinel-2** (latest low-cloud 10 m pass, with the capture date). When a county stores one tax parcel as several polygons, every piece is drawn. *Me* shows where you are, so you can tell which side of the line you're on. County tax lines are close, not a survey. Map: Leaflet (BSD-2), vendored in `web/vendor/leaflet`.
* **Outreach:** each card has Google (satellite), County record, **Letter** (lease request, permission request, or phone script, filled in with the parcel, acres and creek name) and **Track** (status + notes). Tapping Letter puts the owner in the **letter queue**; *Print queued letters* prints them all, one per page, ready for window envelopes. Your name/phone (under *Your info*) and all tracking stay on your phone; use Export/Import to back up.
* **Privacy:** the repo and Pages site are public, so the leads are encrypted (AES-256-GCM, key from your passphrase via PBKDF2-SHA256, 310k rounds) and decrypted only in your browser. Plain owner names are never committed.
* **Hand-verified addresses:** some county maps have no mailing address, or still list a previous owner. Look the parcel up on qPublic, then keep the verified owner and address in `data/mail-overrides.enc.json` (encrypted with the same passphrase). The Landowners tab applies those overrides by lead id after unlock, so cards, letters, envelopes and mail export use the verified address, and a monthly refresh cannot wipe them. Lead ids stay the same, so saved places stay attached. If the file is missing, the tab works as before.
* **Monthly refresh:** add the Actions secret **`LEADS_PASSPHRASE`** (the same passphrase you type in the tab). The `landowners.yml` job then re-pulls the county maps on the 3rd of each month. Without the secret it skips, and the leads you have stay as they are. To change the passphrase, set the secret to the new one and run the workflow by hand. After that job (or a scrape) commits, `pages.yml` publishes the new `main` commit.

Run locally: `LEADS_PASSPHRASE=... node scraper/parcels/run.mjs` (add `--plain /tmp/leads.json` to also write a plain copy **outside** the repo, `--only ga-bibb` to test one county).

Encrypt overrides offline (plaintext stays outside the repo):

```bash
# /tmp/mail-overrides.json  — keyed by lead id, for example:
# {"ga-worth:466d152b16": {"owner": "WATTS PHILLIP DALE SR", "mail": "P O BOX 68, WILDWOOD, FL 34785", "acres": 320, "parcel": "00860001", "status": "match", "note": "qPublic", "src": "https://qpublic.schneidercorp.com/..."}}
LEADS_PASSPHRASE='your-landowners-passphrase' node scripts/encrypt-overrides.mjs /tmp/mail-overrides.json
git add data/mail-overrides.enc.json
git commit -m "Add verified mailing-address overrides"
git push
```

`mail` is one line. `C/O` or `%` prefixes and `APT` / `SUITE` parts are kept. `status` is `match`, `owner_changed`, or `owner_renamed`.

## Adding or approving a source

Discovery appends entries with `"review": "pending"` and `"scrapable": false`. To use one, set `"scrapable": true` with `"strategy": "watch"` (change alerts), or write a module in `scraper/sources/` and register it in `scraper/run.mjs`. To silence a bad candidate for good, set `"rejected": true`.

## Local use

```bash
npm ci
npx playwright install chromium        # once
npm test                               # parser + scoring tests
node scraper/run.mjs --only=green-diamond,weyerhaeuser --no-alert
node scraper/discover.mjs --dry --max=5
node scraper/run.mjs --rescore         # re-score stored listings after editing config/criteria.json
npm run serve                          # http://localhost:8080
```

## Saved / Contacted

Saved / Contacted lives in your phone's `localStorage`. **Export** saves a JSON file (on phones it opens the share sheet), and **Import** merges a file back in, keeping the newer copy of each item. Use it to back up your list or move it between devices.

## Good manners

One request at a time, delays between pages, and robots.txt checked for every scraped site. No Facebook scraping: the Sources tab only builds Facebook group-search links for each of the 367 counties. Contact names, phones and emails on club boards are dropped, and the dashboard links back to the source page instead.
