# TACTICS_SPEC.md — Slip-Hunt Field Execution Engine

**Status:** v0.1 (research-locked draft, pre-UI) · **Date:** 2026-11-30 · **Engine reference:** `scripts/engine_reference.py` (`ENGINE_VERSION 0.1.0-spec`)

> **Product contract.** This engine never tells a hunter *where* deer are or *where* to go. It takes today's weather and ground conditions and tells the hunter *how* to move: step cadence, gust timing, elevation line by thermal phase, sun-relative heading, glassing rhythm, shot discipline and when to stop slipping and sit. Every output is a deterministic function of (weather, sun, 2-tap field check, hunter profile).

---

## 0. Conventions

| Tag | Meaning |
|---|---|
| `[R1:7]` | Source #7 in `research/web/01_acoustic_moisture.md` (R2 = `02_wind_thermals.md`, R3 = `03_light_terrain_abort.md`) |
| **(S)** | Source-backed: the number or rule appears in the research |
| **(I)** | INFERRED: engineering choice derived from sources or physics. Tunable, listed in §10 |
| `CAL_*` | Calibration constant. Change it in one place (`lib/engine/constants.ts`) and bump `ENGINE_VERSION` |

Rule IDs (`AC-`, `WD-`, `TH-`, `LV-`, `TP-`, `AB-`) are stable and appear in app output (`rule_ids[]`), so every command a hunter sees traces back to this document.

**Research caveat.** The first sweep ran in a sandbox that blocked YouTube and Reddit, so the rules come from web articles, podcast show notes and forum excerpts (mostly search excerpts, see `research/README.md`). Most thresholds still need to be confirmed against the Hunting Public / Southern Outdoorsmen transcripts once `scripts/gather_research.py` is run locally. Nothing here is Ferenbaugh-specific unless it says so.

---

## 1. Inputs

### 1.1 Open-Meteo (free, no key; commercial use needs the paid API plan, see §12.5)

```
GET https://api.open-meteo.com/v1/forecast
  ?latitude={lat}&longitude={lon}
  &hourly=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,snowfall,
          snow_depth,weather_code,cloud_cover,visibility,wind_speed_10m,wind_gusts_10m,
          wind_direction_10m,shortwave_radiation,vapour_pressure_deficit,is_day
  &daily=sunrise,sunset
  &past_days=3&forecast_days=2&timezone=auto
  &temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch
```

`past_days=3` gives the rain history the moisture model needs. Archive API (`archive-api.open-meteo.com`) is only needed for back-testing. Convert `snow_depth` to inches and `visibility` to metres before use. Interpolate hourly → 30-min slots linearly; average wind direction as a vector, never as a scalar.

### 1.2 Sun (suncalc or NOAA formulas)
Per slot: `sun_alt` (°), `sun_az` (° from N, clockwise). Daily: sunrise, sunset, solar noon. **Legal light = sunrise − 30 min** (state-configurable, `CAL_LEGAL_OFFSET`). Timeline runs **legal light − 30 min → sunset** (+30 min where the state allows).

### 1.3 The 2-tap Field Check (at the truck or on the first step)
| Tap | Options | Effect |
|---|---|---|
| **1. Ground** | `DRY_HARDWOOD` · `PINE_NEEDLES` · `WET_MUD_SWAMP` · `FRESH_SNOW` · `CRUSTED_SNOW` | Replaces the modelled substrate for ±2 h |
| **2. Step test** (one normal step on litter, listen) | `SILENT` · `SOFT_RUSTLE` · `LOUD_CRUNCH` | Clamps ground noise for 0–2 h (ground truth beats model) |

Optional live tap in the woods: **Wind checker** `STEADY` / `SWIRLING` / `TOWARD_TARGET` (feeds abort triggers AB-05/06).

### 1.4 Hunter profile (set once, editable per hunt)
`terrain ∈ {HARDWOOD_RIDGE, PINE_FLATS, SWAMP_EDGE, AG_TRANSITION}` · `pressure ∈ {HIGH, LOW}` · `weapon ∈ {BOW, CROSSBOW, RIFLE, MUZZLELOADER}` · `leaf ∈ {LEAF_ON, TRANSITION, LEAF_OFF}` (default by month + latitude, user can override).

---

## 2. Module 1: Acoustic Ground & Moisture Engine

### 2.1 Rules

| ID | Condition | Execution mechanic | Evidence |
|---|---|---|---|
| AC-01 | Raining now (≥ 0.01"/h liquid) or ground soaked | Move freely, cover more ground; the woods are quiet. Raise the pace band (SOAKED/SOFT) | (S) [R1:1,3,25] |
| AC-02 | Hours since last measurable rain (≥ 0.05" in any 3 h) rising | Litter dries exponentially; quiet window shrinks. Re-run step test every 2 h | (I) from fine-fuel timelag [R1:41,42] |
| AC-03 | North/shaded slopes and bottoms after rain | Stay quiet longer than south slopes and open ridges. Slip shaded aspects first as the day dries | (I) [R1:41] |
| AC-04 | Overnight dew (T−Td ≤ 2 °F, T > 32 °F) | **Dew soft window** from first light until the sun has burned it off (~1.5 sun-hours). Use it to *enter quietly* | (S) [R1:3] / (I) timing |
| AC-05 | Overnight frost, T ≤ 33 °F | Leaves are "ultra-brittle": **don't slip**; wait for thaw | (S) [R1:3] |
| AC-06 | Frost just melted (T rises > 33 °F) | **Frost-melt soft window**: wet litter for ~1–2 sun-hours, often 09:00–11:00 | (I) [R1:3] |
| AC-07 | Dry leaves + calm air | "Audio booby trap." Sit, or step-step-pause deer cadence only | (S) [R1:1,2] [R3:C2] |
| AC-08 | Fresh snow ≥ 2" (4–5" ideal), not refrozen | Near-silent; slip freely. Damp snow on wet leaves is ideal | (S) [R1:2,18,22] |
| AC-09 | Crusted / refrozen snow | "Nearly impossible": 1–2 steps at a time, **≤ 50–100 yd for the whole hunt**, or wait for midday softening | (S) [R1:6,23] |
| AC-10 | Temperature falling back below 30 °F after a thaw | Crust re-forms; plan your exit before refreeze | (S) [R1: Game & Fish excerpt] |
| AC-11 | Wet mud / swamp | Moisture doesn't help: suction and splash. Shorten stride, use firm edges, roots, moss | (S) [R1:8] |
| AC-12 | Calm, clear, cold dawn (inversion) | Sound bends back to ground and carries farthest. Quietest cadence of the day; don't trust a ridge to shield noise | (S) [R1:32,34,35,50] |
| AC-13 | High RH (≥ 85 %) | Crisp twig/leaf snaps (4 kHz) carry *farther*; low thumps carry far regardless | (S) [R1:33,37,39] |
| AC-14 | Any substrate | Step-step-pause like a deer; **odd, irregular counts (1 or 3, not 2)**, never a metronome | (S) [R1:1,18,20] |
| AC-15 | Every step | Weight on back foot, probe with lead foot, load slowly (deer load ¼–½ body weight per step). Bad sound → freeze, lift, re-place | (S) [R1:19,7] |
| AC-16 | Time budget | Stand still ≥ **10×** as long as you move | (S) [R1:21] |
| AC-17 | Vantage, edge, crest, shade pocket | **Long halt ≥ 5 min** | (S) [R1:4,5] |
| AC-18 | Dry, calm | You'll hear deer before you see them → weight pauses toward listening. Wet/windy → weight toward glassing | (S) [R1:45,8] |
| AC-19 | Footwear / clothing | Soft soles (no aggressive lugs), fleece/wool, no swishing nylon | (S) [R1:6,46,48] |

### 2.2 Litter moisture model → ground noise
See §7.1 for the exact math. Substrate base noise (`N0`, bone-dry) and moisture damping (`d`):

| Substrate | N0 | d | Notes |
|---|---|---|---|
| DRY_HARDWOOD (oak/maple) | 90 | 0.85 | Soaked oak drops to ≈ 14 |
| PINE_NEEDLES | 45 | 0.70 | Dryness matters more than leaf type [R1 gaps] |
| WET_MUD_SWAMP | 50 | 0 | Moisture irrelevant |
| FRESH_SNOW | 15 | 0 | |
| CRUSTED_SNOW | 100 | 0 | → 45 when T ≥ 34 °F for 2 h (softened) |

### 2.3 Cadence bands (driven by ASI, §7.1)

Assumptions: slip step ≈ 18 in (0.5 yd), ≈ 2.5 s per slow weight-transfer step.

| Band | ASI | Steps / bout | Pause | ≈ steps/min | ≈ yd/hr (incl. 5-min halts) |
|---|---|---|---|---|---|
| **SOAKED** | ≥ 85 | 5–8 | 20–40 s | 8.5 | 200–250 |
| **SOFT** | 70–84 | 3–5 | 30–60 s | 4.4 | 100–130 |
| **MODERATE** | 50–69 | 2–3 | 60–120 s | 1.6 | 40–50 |
| **LOUD** | 35–49 | 1–2 (odd) | 2–3 min | 0.6 | 15–20 |
| **CRITICAL** | < 35 | gust-sync only, else sit | lulls | — | ≤ 10 (crust: 50–100 yd *total*) |

Research pace benchmarks conflict widely, from **100 yd in 3 h** [R1:MeatEater, R2:20] through **~20 min / 100 yd** [R3:5] to **200–400 yd/hr** [R1:7]. The band table is internally consistent with its step/pause math, and its MODERATE/LOUD bands match the classic slow rule. Wind modifiers: steady ambient mask ≥ 70 moves the cadence up **one band** (WD-02). Gust mode overlays GUST_ASSIST/GUST_SYNC (WD-04).

---

## 3. Module 2: Wind Speed, Gust Spread & Swirl Physics

`S` = sustained mph (10 m), `G` = gust mph, `D = G − S` (gust spread).

| ID | Condition | Execution mechanic | Evidence |
|---|---|---|---|
| WD-01 | S ≈ 8–15 mph steady | **White-noise mask.** Go-condition for slipping; moving limbs hide motion. ~15 mph masks most footfalls | (S) [R1:30] [R2:1,2] |
| WD-02 | Ambient mask ≥ 70 (≈ S ≥ 12, or S ≥ 8 + rain) | Cadence moves up one band | (I) |
| WD-03 | S < 4 mph (calm) | Worst stealth case: every sound stands out, scent pools in a "bubble" for hours. With crunchy ground → **RED** (gate G4) | (S) [R1:31] [R2:23] |
| WD-04 | **Gust mode:** D ≥ 7 and G ≥ 12 and S ≤ 18 | Move **2 steps per gust (3 if D ≥ 12)**, only while the canopy roar is up. Be planted in a stable, non-skylined stance *before* it dies. **Lulls are for glassing, never stepping.** LOUD/CRITICAL ground → GUST_SYNC (gust-only movement). MODERATE → GUST_ASSIST (time bouts to gusts when available) | (S) move-on-gusts [R1:30] [R3:A27] · step count (I) [R2:13] |
| WD-05 | Wind just died after a windy spell | Deer resume moving and are most alert → **stop and glass or sit** (AB-01) | (S) [R2:14] [R3:C1] |
| WD-06 | Travel heading | **Wind in face or quartering (≤ 45° off).** Crosswind (45–90°) allowed but drop one cadence band and glass the downwind strip longer. **Never > 90° (wind at back)** | (S) [R2:15,16] [R3:A3] |
| WD-07 | Mature-buck approach | Prefer a quartering/"fringe" wind so your cone runs *parallel* to his line rather than straight into it | (S) [R2:17,18] [R3:B10] |
| WD-08 | Every leg/turn | Re-check with **milkweed** (shows the air 20–30 yd out). Powder is a still frame and visible (busted at ~45 yd). Never trust the app's wind direction over the indicator | (S) [R2:19,21,22] |
| WD-09 | Indicator reverses ≥ 2× in ~2 min or drifts toward target | Stop advancing; hold for a stable read or back out on a crosswind | (I) [R2:27] |
| WD-10 | Wind shifts straight toward the deer | **Back out, don't push** | (S) [R2:20] |
| WD-11 | S 15–19 mph | Deer movement dips (Penn State GPS); slow down and glass more | (S) [R2:4] |
| WD-12 | S > 20 or G > 25 (bow) | Archery shot ceiling: close the distance more or wait for a lull to draw | (S) [R2:7] |
| WD-13 | S > 25 sustained (or G > 40) | Rarely worth slipping; deer bedded tight in lee cover. **RED** (gate G2) | (S) [R1:30] [R2:6] |
| WD-14 | Higher wind speeds | Swirl grows with speed ("like fast water"); check the wind more often | (S) [R2:10] |
| WD-15 | Rain falling | Rain adds ambient noise mask: light +20, moderate +35, heavy +45 (heavy → deer hole up, gate Y3) | (I) [R1:26,28] [R3:B11] |

---

## 4. Module 3: Thermal & Elevation Playbook

### 4.1 Regime (per slot)
```
Θ (thermal strength 0–1) = (1 − 0.75·cloud/100) × (precip or vis<1 km ? 0.4 : 1) × clamp((15 − S)/10, 0, 1)
regime = SYNOPTIC  if S > 13 or Θ < 0.25      → steer by prevailing wind only
         THERMAL   if S < 5                    → steer by slope position
         MIXED     otherwise                   → both; check indicator every leg
```
Evidence: prevailing wind overrides thermals above ~15 mph [R2:40]; Realtree says below 20 mph thermals can still win early/late [R2:41]; met literature says 8–13 mph synoptic wind breaks drainage flow [R2:43]; a field report saw 6–7 mph override [R2:42]. **13 mph is the (I) compromise** (`CAL_SYNOPTIC_MPH`). Fog, rain, low ceilings and heavy overcast weaken thermals [R2:47,48].

### 4.2 Phase clock (computed per day)
```
t_cross_AM = first time after sunrise where sun_alt ≥ 12°  AND  dT/dt ≥ +1.5 °F/h
             (fallback: sunrise + 150 min)
CROSSOVER_AM = [t_cross_AM, t_cross_AM + 60 min]   (+90 min if Θ < 0.5)
t_cross_PM = first time after solar noon where sun_alt ≤ 15°  OR  dT/dt ≤ −1.5 °F/h
             (−60 min if afternoon cloud ≥ 80 %; fallback: sunset − 60 min)
CROSSOVER_PM = [t_cross_PM, t_cross_PM + 60 min]
Phases: DRAINAGE_AM → CROSSOVER_AM → UPSLOPE → CROSSOVER_PM → DRAINAGE_PM
```
Calibration check: a late-November day at 38.6°N gives AM crossover ≈ 09:05, matching the field reports' "~9 a.m., an hour or more after sunrise" [R2:29,30]. Aspect offsets go out as text because the app has no map: **south/east faces ≈ 30–45 min earlier; north faces, shaded draws and big-timber bottoms 60–90 min later in AM and earlier in PM** [R2:30,36,37].

### 4.3 Elevation directives

| ID | Phase / regime | Elevation line & movement | Evidence |
|---|---|---|---|
| TH-01 | DRAINAGE_AM (thermal/mixed) | Air still sliding downhill (≈ 2–5 mph). Keep your scent *below* deer: work **lower-to-mid slope contours / benches beneath** target cover, approach bedding slopes **from the side**, never from directly above. **Stay out of creek bottoms**: cold air and scent pool and run down-draw | (S) [R2:29,33,34,55] |
| TH-02 | CROSSOVER_AM | **Thermal Crossover Warning.** Indicator swirls; on-foot approach is risky. Hold, glass, or move only *along contour away* from deer. Verdict capped at YELLOW (gate Y1) | (S) [R2:26,39] |
| TH-03 | UPSLOPE | Thermals lift scent up and over (3–8 mph upslope). **Climb: slip the upper third / military crest, just below the skyline**, crosswind along the contour. Never walk the crest itself | (S) [R2:28,33,50,51] [R3:A6] |
| TH-04 | UPSLOPE + S ≥ 12 | **Lee side, ¼–⅓ down from the top.** Not right under the crest, where the lee eddy pulls scent down. Deer shift to lee/windbreaks in cold strong wind | (S) [R2:52,53,60] |
| TH-05 | Leeward ridge, early AM | Brief window when wind is steady over the top while thermals still drain → time the lee-side approach to it | (S) [R2:54] |
| TH-06 | CROSSOVER_PM | Stop climbing. Get to your evening position **below** the target line *before* the fall starts. Transition to sit | (S) [R2:59] |
| TH-07 | DRAINAGE_PM | Scent falls and pools in the lowest spot; deer scent-check low ground in the evening. **Never slip a ridge above deer late.** Sit low-slope edges *below* travel; **still not in the creek bottom itself** | (S) [R2:38,59] |
| TH-08 | Any crosswind across a draw | Draw-bottom air usually runs **opposite** to the surface wind → no draw bottoms | (S) [R2:56] |
| TH-09 | Small ridges / drainages | Expect eddies ("like an eddy in a river") even in steady wind; hills high = steadier than bottoms | (S) [R2:57,58] |
| TH-10 | SYNOPTIC | Ignore thermal clock; steer purely by WD-06 heading rules. Bottoms allowed **only** if the wind axis runs *along* the draw and the ground is SOFT or better | (I) [R2:40,45] |
| TH-11 | Relief ≥ 50–100 ft | Thermals matter even here. Don't skip the playbook in "flat" country with low ridges | (S) [R2:49] |
| TH-12 | Shaded draw inside a sunlit slope | May still drain after the open slope flips. Treat each draw separately | (S) [R2:36] |

**Research conflict noted:** one source says "approach morning ridges from below so rising scent passes above deer" [R3:B7]. That only holds *after* the AM crossover. Before it, drainage carries scent downhill, so being below is what keeps you safe. The phase clock resolves this; TH-01/TH-03 encode it.

---

## 5. Module 4: Light, Sun Angle & Canopy Visibility

| ID | Condition | Execution mechanic | Evidence |
|---|---|---|---|
| LV-01 | Sun alt 0–25°, cloud < 60 % | **Sun at your back.** Travel heading ≈ `sun_az + 180°` puts the low sun in the deer's eyes and swallows your outline | (S) [R3:A1,A5] |
| LV-02 | Sun-at-back heading violates WD-06 | **Wind beats sun, every time.** Hug shadow lines instead | (S) [R3:A2] |
| LV-03 | Every stop | Stop in shade / shadow line *beside* a trunk, never in a sunlit gap; kneel into cover or lean on a tree to break silhouette | (S) [R3:A4,A28] |
| LV-04 | Ridges | No skylining: slip just below the crest | (S) [R3:A6] |
| LV-05 | Overcast | Light resembles dawn/dusk all day; deer move more → slipping good all day; prime-time penalty softened | (S) [R3:A23] |
| LV-06 | Mist / drizzle / fog | Deer feel secure; quieter woods → "a day for still-hunting." Dense fog (< 200 m) → slip small openings or post until it lifts | (S) [R3:A24,A25] |
| LV-07 | Wind moving vegetation (S 6–20) | Moving brush masks your motion → move with it | (S) [R3:A27] |
| LV-08 | Deer vision | Motion is the giveaway (≈ 300–310° field, level pupils even head-down). **"Head down = safe" is false.** Freeze whenever a deer *might* be looking; head-bob = it's resolving you | (S) [R3:A17–A19] |
| LV-09 | Low light (sun < 0°) | Deer out-see you → cut movement further | (I) [R3:A20] |
| LV-10 | Clothing | No blue/denim; brightener-free wash or check under 350 BLB UV light | (S) [R3:A21,A22] |
| LV-11 | Glassing method | Binos on specific pockets + naked-eye 360° scans; **look for parts** (ear, leg, tail flick) and **horizontal lines** in vertical woods; far plane first, then work back | (S) [R3:A13–A16] |
| LV-12 | **Leaf-on** glassing interval | Sight planes 20–40 yd: stop every bout (2–5 steps), 20–40 s naked-eye + 2–3 bino pockets | (I) |
| LV-13 | **Leaf-off** glassing interval | Sight planes 80–200 yd: advance landmark to landmark (10–20 yd), 60–120 s far-plane-first bino sweep each stop, 5-min halt at every vantage. You're exposed sooner: stop behind trunks | (S) landmark [R1:8] / (I) intervals [R3:A30] |

---

## 6. Module 5: Terrain, Pressure & Weapon Modifiers

### 6.1 Terrain

| Terrain | Default substrate | SVS mod | VCI mod | Mechanics |
|---|---|---|---|---|
| **HARDWOOD_RIDGE** | DRY_HARDWOOD | 0 | 0 | Long sight lines: faster between glassing stops (I), skid trails/logging roads for quiet footing [R1 roads] [R3:B4]. Trunks cause swirl at deer height, so check wind often [R3:B6] |
| **PINE_FLATS / thickets** | PINE_NEEDLES | +3 | +10 | Snail's pace; deer hide behind small pines; **shots ~10–20 yd** [R3:B1,B2]. Use hearing as much as sight [R3:B3] |
| **SWAMP_EDGE** | WET_MUD_SWAMP | −5 (0 in rain) | +5 | Firm edges/roots; heavy rain + wind → deer hole up on lee/dense edges [R3:B11] |
| **AG_TRANSITION** | DRY_HARDWOOD | −8 | −15 | Open sight lines: slip the *inside* edge of cover, glass out; prefer sitting the transition at prime time (I) |

### 6.2 Pressure

| Pressure | Mechanics | Score effect |
|---|---|---|
| **HIGH (public)** | Deer go nocturnal and bed in cover. Be set **before** other hunters walk in, use non-obvious access, hunt overlooked spots (even near roads). Mid-day slipping benefits from other hunters walking out and pushing deer. Keep impact low: bad mobile hunting clears whole sections | Prime-time −5 extra; 10:30–14:30 +5 [R3:B12–B15] |
| **LOW** | Normal daylight movement; prime-time sits more productive | 0 |

### 6.3 Weapon

| Weapon | SVS mod | Mechanics |
|---|---|---|
| **BOW (compound)** | −8; RED if masked ASI < 35 (G5) | Ground window **15–25 yd** (product spec; research says ~30 yd max on ground [R3:B21], 10–20 in thickets [R3:B2]). **Draw only when the head is behind a trunk or turned away and the deer is about to step clear** [R3:B17]. Practise kneeling/seated draws [R3:B18]. Range landmarks before you draw; on a stalk, range the deer, then your shooting spot, and subtract [R3:B19]. Steady approach → draw early; erratic → wait until in range [R3:B20]. Wind > 20 / gusts > 25 → close in or wait for a lull to draw (WD-12). Shorter axle-to-axle helps [R3:C22] |
| **CROSSBOW** | −5 | Bow ranges, same close-distance mechanics; cloudy/wet/windy days best [R3:B25] |
| **RIFLE** | +5 | Offhand quick shots in timber; stay ready [R3:B22]. Don't get pulled into long-view posting that rarely gives high-odds shots [R3:B23]. In leaf-off hardwood with ≥ 100 yd sight lines, may run one cadence band faster (I) |
| **MUZZLELOADER** | 0 | Rifle mechanics, one-shot discipline; near hot sign, sneak in downwind for a quick-strike ground ambush [R3:B24] |

### 6.4 Shot discipline (all weapons, emphasised for bow)
- Wait for **quartering-away**; aim at the off-side shoulder / opposite front leg. **Pass** on head-on, quartering-to and straight-away [R3:B26].
- **Bedded deer:** vitals are hidden; wait for it to stand or step clear [R3:B27].
- Vitals behind brush/trunk → wait for the step, ideally near leg forward [R3:B28].
- Alert deer at range will jump the string: keep it close, release with the head down or turned [R3:B29].

---

## 7. Module 6: Setup, Gear & "Abort Slip" Triggers

### 7.0 Live abort triggers (in-field; these override the timeline)

| ID | Trigger | Command | Evidence |
|---|---|---|---|
| AB-01 | Wind drops < 4 mph for 2 consecutive checks (~10 min) after a windy spell | **"Wind died. Sit now."** Ground Observation Sit until S ≥ 6 again | (S) [R3:C1] [R2:14] |
| AB-02 | Step test = LOUD_CRUNCH and no gust mode | Switch to Ground Observation Sit; re-test in 60 min | (S) [R3:C2] |
| AB-03 | Entering prime window (sunrise −30 → +90; sunset −90 → end) | Get to a **Pinch-Point Ambush / edge sit** and sit through it | (S) [R3:C4,C5] |
| AB-04 | Thermal crossover begins (thermal/mixed regime) | Hold; contour only or sit 30–60 min until the indicator stabilises | (S) [R2:26] |
| AB-05 | Indicator `SWIRLING` (≥ 2 reversals in ~2 min) | Stop advancing; wait for a stable read or back out crosswind | (I) [R2:27] |
| AB-06 | Indicator `TOWARD_TARGET` / wind shifts to bedding | **Back out now.** If a bedded buck is very close with the wrong wind: "bump and dump" without letting him smell you | (S) [R2:20] [R3:C12] |
| AB-07 | Deer spotted, unalerted, out of range | Stop slipping → stalk/ambush: predict its line, set up ahead on the crosswind side, let it come (bow 15–25 yd) | (S) [R3:B14,B20] |
| AB-08 | Deer alerted (head up, stare, head-bob) | **Full freeze**; don't move until it resumes feeding. A single snort isn't always over [R3:C8]; repeated stomp/blow → leave the area [R3:C9] | (S) [R3:C10] |
| AB-09 | Fresh hot sign, funnel or pinch | Convert to **Pinch-Point Ambush** 30–60+ min | (S) hunt it [R3:C5,C6] / duration (I) [R3:C23] |
| AB-10 | Rain arriving in waves | Deer move in the lulls → post up during lulls, resume slipping when the next band arrives | (S) [R3:C3] |
| AB-11 | Not seeing deer or sign after a long slip | Relocate (mobile), don't grind the same ground | (S) [R3:C7] |

### 7.1 Sit protocols
- **Ground Observation Sit:** trunk wider than your shoulders at your back, kneeling or seated with a cleared draw/shot lane, sun behind you if WD-06 allows. Minimum 30 min (I).
- **Pinch-Point Ambush:** sit the downwind/crosswind side of the funnel. Offset to the shot window (bow 15–25 yd, rifle 50–150 yd). Hold through the prime window.
- **Quiet Entry to Sit:** when prime time forces a sit but ASI ≥ 55 (dew/frost-melt/rain-soft), use the soft ground to slip *to* the sit at SOFT/MODERATE cadence.

### 7.2 Gear & posture rules

| ID | Condition | Command | Evidence |
|---|---|---|---|
| GR-01 | Final approach to a bedded/close deer | **Drop the pack** at the last spot deer can't see you (~200 yd in open country) | (S) [R3:C15] |
| GR-02 | ASI < 70 on the final approach | Wool socks / fleece over-boots, changed ≥ 200 yd out; stuff boots *in* the pack, don't drop them | (S) [R3:C13,C14] |
| GR-03 | Always | Fleece/wool outer layer; nothing that swishes or crinkles (no denim/canvas) | (S) [R3:C16] [R1:46] |
| GR-04 | Always | Kill small noises: silicone ring, paracord zipper pulls | (S) [R3:C17] |
| GR-05 | Always | Bino harness with **open** side pockets: milkweed checker + rangefinder reachable without a zipper | (S) [R3:C19] |
| GR-06 | Rifle/ML | **Ready carry**: off the shoulder, in hand | (S) [R3:C21] |
| GR-07 | Final yards | "Inch-worm" pace, too slow to register | (S) [R3:C18] |
| GR-08 | Rain | Optics dry: flip-up caps, bino cover | (S) [R1:26] |

---

## 8. Scoring Formulas (deterministic)

All indices are computed per 30-min slot and clamped to `[0, 100]`. The reference implementation is `scripts/engine_reference.py`; the app must reproduce it to ±0.1.

### 8.1 Acoustic Stealth Index (ASI): how quiet the ground is

```
# --- rain memory
H        = hours since the last wet hour of the latest window where Σ precip(3 h) ≥ 0.05"
P_event  = Σ precip over the 24 h ending at that hour
τ (h)    = clamp( 14 · (RH̄/70)² · (1 − 0.5·R̄) · (1 − 0.02·min(S̄,15)), 3, 48 )
             RH̄, S̄ = mean RH, wind since the event; R̄ = clamp(mean shortwave / 500 W·m⁻², 0, 1)
M_rain   = min(1, P_event / 0.25) · e^(−H/τ)

# --- dew / frost  (E_sun = Σ hourly shortwave/400 since sunrise, "sun-hours")
dew      = any hour in last 8 h with T−Td ≤ 2 °F and T > 32 °F
frozen   = frost formed (T ≤ 32, T−Td ≤ 4 within 10 h) and T ≤ 33 °F now
M_dew    = dew ∧ ¬frozen ? (T−Td ≤ 2 now ? 0.80 : 0.80·e^(−E_sun/1.5)) : 0
M_fmelt  = frost formed ∧ ¬frozen ? 0.85·e^(−E_since_melt/1.5) : 0
M_rh     = 0.5 · clamp((RH − 55)/40, 0, 1)

M        = raining_now ? 1 : max(M_rain, M_dew, M_fmelt, M_rh)

# --- noise
noise    = N0[substrate] · (1 − d[substrate] · M)
         + 15  if frozen and substrate ∈ {DRY_HARDWOOD, PINE_NEEDLES}       # AC-05 brittle
         + 10  if S < 4 and sun_alt < 10° and cloud < 50                       # AC-12 inversion
         +  3  if RH ≥ 85                                                      # AC-13
step-test override (0–2 h after the tap):
         SILENT → min(noise, 25) · SOFT_RUSTLE → clamp(noise, 30, 60) · LOUD_CRUNCH → max(noise, 80)

ASI = 100 − noise
```

Sanity values: oak in light rain ≈ 84 · dewy oak at dawn ≈ 68 · oak 18 h after 0.35" ≈ 42 · bone-dry oak ≈ 10–17 · dry pine ≈ 55 · fresh snow ≈ 85 · crust = 0.

### 8.2 Wind & Thermal Masking Index (WTMI): does the air hide you and keep your scent safe

```
M_wind(S)  = piecewise-linear through (0,0) (4,10) (8,45) (12,75) (15,90) (20,100) (25,85) (30,60) (40,30)
M_amb      = min(100, M_wind(S) + rain_noise)     rain_noise: light 20 · moderate 35 · heavy 45 (WMO code)
gust_mode  = (G − S ≥ 7) ∧ (G ≥ 12) ∧ (S ≤ 18)
B_gust     = gust_mode ? min(20, 2.5·(G − S − 5)) : 0
P_swirl    = (S < 4 ? 30 : S < 6 ? 15 : 0)
           + (dir_range(t−2h … t+1h) > 90° ? 20 : > 45° ? 10 : 0)
           + (phase ∈ CROSSOVER ∧ regime ≠ SYNOPTIC ? 20 : 0)
P_extreme  = min(40, 2.5·max(0, S − 25) + 2·max(0, G − 30))

WTMI = M_amb + B_gust − P_swirl − P_extreme
```

### 8.3 Visual Cover Index (VCI): how hard you are to see

```
VCI = 35 + 0.30·cloud
    + (light precip/drizzle/snow +15 · moderate +10 · heavy 0)
    + (visibility < 1000 m ? +10 : 0) + (visibility < 200 m ? +10 : 0)
    + low-sun term:  if cloud < 60 and 0 < sun_alt ≤ 25:
                        +15 if angle(sun_az + 180°, wind_from) ≤ 90°   # sun-at-back heading is wind-legal
                        −10 otherwise                                   # forced to side-light / face sun
                     elif cloud < 40 and sun_alt > 25: −5                # hard shadows, shine
    + (6 ≤ S ≤ 20 ? min(15, 1.5·(S − 5)) : 0)                           # moving vegetation
    + leaf {LEAF_ON +10, TRANSITION 0, LEAF_OFF −10}
    + terrain {PINE_FLATS +10, HARDWOOD_RIDGE 0, SWAMP_EDGE +5, AG_TRANSITION −15}
    − (sun_alt < 0 ? 10 : 0)                                             # deer out-see you
```

### 8.4 Overall Slip Viability Score (SVS)

```
μ        = min(0.6, clamp((M_amb − 40)/120, 0, 0.5) + (gust_mode ? 0.15 : 0))   # wind/rain masking of footfalls
ASI_m    = ASI + (100 − ASI)·μ
SVS_core = 0.45·ASI_m + 0.30·WTMI + 0.25·VCI

modifiers (additive):
  prime time (sunrise−30 → sunrise+90, sunset−90 → sunset+30):  −10   (−4 if cloud ≥ 80 or light rain)
  pressure HIGH:  prime −5 extra;  10:30–14:30 +5
  weapon:   BOW −8 · CROSSBOW −5 · MUZZLELOADER 0 · RIFLE +5
  terrain:  HARDWOOD 0 · PINE +3 · SWAMP −5 (0 if raining) · AG −8

SVS = clamp(SVS_core + Σ modifiers, 0, 100), then gates (§8.5)
```

### 8.5 Gates (applied last; they cap the verdict)

| Gate | Condition | Cap |
|---|---|---|
| G1 | Thunderstorm (WMO 95–99) | RED (safety) |
| G2 | S > 25 or G > 40 | RED |
| G3 | CRUSTED_SNOW, ASI < 30, no gust mode | RED |
| G4 | S < 4 and ASI < 40 (calm + crunchy) | RED |
| G5 | BOW and ASI_m < 35 | RED |
| Y1 | Thermal crossover and regime ≠ SYNOPTIC | YELLOW (max 69) |
| Y2 | Visibility < 200 m | YELLOW |
| Y3 | Heavy precip (WMO 65/67/82/86) | YELLOW |
| Y4 | 20 < S ≤ 25 or 30 < G ≤ 40 | YELLOW |
| Live | AB-05/06 field tap | RED for 30 min |

### 8.6 Verdicts

| SVS | Verdict | App action |
|---|---|---|
| ≥ 70 | **GREEN LIGHT: AGGRESSIVE SLIP** | `AGGRESSIVE_SLIP` |
| 45–69 | **YELLOW: SLOW CREEP / EDGE ONLY** | `SLOW_CREEP_EDGE` |
| < 45 | **RED: ABORT SLIP / HANG & SIT** | `GROUND_SIT`, or `QUIET_ENTRY_TO_SIT` when in prime time and ASI ≥ 55; before legal light → `ENTRY_WALK_IN` |

### 8.7 Scenario check (reference engine, noon slot)

| Scenario | ASI | WTMI | VCI | SVS | Verdict |
|---|---|---|---|---|---|
| Light rain, 7 mph, pine, bow, low pressure, leaf-on | 84 | 56 | 100 | 76 | GREEN (SOFT) |
| Light rain, hardwood, rifle | 84 | 56 | 73 | 84 | GREEN (SOFT) |
| Calm, dry oak, rifle | 10 | 0 | 23 | 20 | RED (G4) |
| Same, but step test SILENT | 75 | 0 | 23 | 50 | YELLOW |
| Crusted snow, 5 mph | 0 | 4 | 39 | 21 | RED (G3) |
| Sample day (§9.3), 12 mph G 23, bow | 42 | 90 | 49 | 67 | YELLOW (gust-assist) |
| Sample day, rifle | 42 | 90 | 49 | 80 | GREEN |

---

## 9. Hourly Tactical Timeline Schema

### 9.1 Response shape (`POST /api/plan` → `TacticalPlan`)

```jsonc
{
  "engine_version": "0.1.0-spec",
  "plan_id": "uuid",
  "date": "2026-11-21",
  "location": { "lat": 38.6, "lon": -86.5, "label": "user text only, never mapped" },
  "profile": { "terrain": "HARDWOOD_RIDGE", "pressure": "HIGH", "weapon": "RIFLE", "leaf": "LEAF_OFF" },
  "field_check": { "substrate": "DRY_HARDWOOD|null", "step_test": "SILENT|SOFT_RUSTLE|LOUD_CRUNCH|null", "at": "ISO|null" },
  "sun": { "legal_start": "07:05", "sunrise": "07:35", "solar_noon": "12:32", "sunset": "17:30" },
  "thermal_crossovers": { "am_start": "09:05", "pm_start": "14:32",
                          "aspect_note": "S/E faces ~30–45 min earlier; N faces & shaded draws 60–90 min later" },
  "summary": { "best_window": "10:00–14:30", "verdict_of_day": "GREEN", "headline": "string" },
  "blocks": [ /* TimelineBlock: consecutive slots merged by action + phase + cadence */ ],
  "slots":  [ /* TimelineSlot, every 30 min, legal_start − 30 → sunset */ ]
}
```

```jsonc
// TimelineSlot
{
  "t": "12:00",
  "legal_light": true,
  "verdict": "GREEN|YELLOW|RED",
  "action": "AGGRESSIVE_SLIP|SLOW_CREEP_EDGE|GROUND_SIT|QUIET_ENTRY_TO_SIT|ENTRY_WALK_IN",
  "scores": { "asi": 41.7, "asi_masked": 67.4, "wtmi": 90.0, "vci": 49.0, "svs_core": 69.6, "svs": 79.6 },
  "modifiers": { "pressure_midday_push": 5, "weapon": 5, "terrain": 0 },
  "gates": [],
  "thermal": { "phase": "UPSLOPE", "regime": "SYNOPTIC", "strength": 0.2 },
  "acoustic": { "substrate": "DRY_HARDWOOD", "substrate_source": "default|model|field",
                "litter_moisture": 0.41, "hours_since_rain": 18, "inversion": false, "step_test_override": null },
  "wind": { "sustained_mph": 12, "gust_mph": 23, "gust_spread": 11, "gust_mode": true,
            "steps_per_gust": 2, "wind_from": 242, "dir_range_3h": 18 },
  "visual": { "sun_alt": 31.1, "sun_az": 171, "cloud": 45, "sun_at_back_heading": 351,
              "sun_at_back_wind_legal": false },
  "cadence": { "band": "MODERATE", "mode": "GUST_ASSIST", "steps_per_bout": [2, 3], "pause_s": [60, 120],
               "steps_per_min": 1.56, "yd_per_hr": [40, 50], "long_halt_min": 5 },
  "headings": { "preferred": [197, 287], "crosswind_ok": [152, 332], "forbidden": "wind at back (062 ± 90)" },
  "elevation": "UPPER_THIRD_LEE_SIDE",
  "glassing": { "interval": "landmark 10–20 yd", "dwell_s": [60, 120] },
  "commands": [
    { "rule_id": "WD-04", "text": "Gusts to 23: step on the roar, 2–3 steps, plant before it dies. Glass the lulls." },
    { "rule_id": "TH-04", "text": "Slip the lee side ¼–⅓ below the top. Stay off the crest." },
    { "rule_id": "WD-06", "text": "Travel heading 197°–287° (into/quartering the WSW wind)." },
    { "rule_id": "LV-13", "text": "Leaf-off: landmark to landmark, 60–120 s far-plane bino sweep each stop." }
  ],
  "rule_ids": ["WD-04", "TH-04", "WD-06", "LV-13"]
}
```

`headings` is derived as: preferred = `wind_from ± 45°` (into/quartering); crosswind = `wind_from ± 90°`; the sun-at-back heading is shown only when it falls inside the crosswind range (LV-01/02). These are **travel bearings, not destinations**. The app shows a compass rose, never a map.

### 9.2 Command generation
Each slot's `commands[]` is built by evaluating every rule in §2–§7 whose condition matches the slot (pure predicate functions keyed by rule ID). They are ordered **gates → abort triggers → thermal/elevation → cadence/wind → light → gear**, max 5 shown, the rest behind "more".

### 9.3 Worked example: `python scripts/engine_reference.py`
Sample day: 38.6°N, 0.35" rain the previous afternoon, clear calm dewy dawn, front-driven SW→W wind (12 mph G 23) late morning, cooling breezy afternoon. Profile: hardwood ridge, high pressure, rifle, leaf-off.

| Block | Verdict | Action | Phase | Cadence | SVS | Read-out |
|---|---|---|---|---|---|---|
| 06:30–07:00 | — | ENTRY_WALK_IN | DRAINAGE_AM | MODERATE | 36–41 | Walk in on the dew-soft litter while it's dark. Stay below target slopes and out of the bottom (TH-01) |
| 07:30–08:30 | RED | **QUIET_ENTRY_TO_SIT** | DRAINAGE_AM | MODERATE | 27–44 | **Dew Soft Window**, but calm (2–4 mph), inversion and prime time. Use the quiet ground to reach a pinch/edge sit; sit through prime time (AC-04, AC-12, AB-03) |
| 09:00 | RED | GROUND_SIT | DRAINAGE_AM | MODERATE / GUST_ASSIST | 40 | Dew burnt off; wind building. Keep sitting |
| 09:30 | YELLOW | SLOW_CREEP_EDGE | CROSSOVER_AM | LOUD / GUST_SYNC | 57 | **Thermal Crossover Warning**: contour only, no climbing toward deer (TH-02) |
| 10:00–14:00 | GREEN | **AGGRESSIVE_SLIP** | → UPSLOPE / SYNOPTIC | MODERATE / GUST_ASSIST | 74–80 | **Gust-Burst Ridge Slip**: 12 G 23 mph WSW overrides thermals; lee side ¼–⅓ down, heading 197–287°, steps on gusts (WD-04, TH-04) |
| 14:30 | GREEN | AGGRESSIVE_SLIP | UPSLOPE | LOUD / GUST_SYNC | 71 | Leaves drying (ASI 35); gust-only movement now |
| 15:00–15:30 | RED | GROUND_SIT | CROSSOVER_PM | CRITICAL | 42–45 | PM crossover + drying ground: get **below** the evening line and set up (TH-06) |
| 16:00–17:30 | RED | GROUND_SIT | DRAINAGE_PM | CRITICAL | 22–31 | Evening drainage + prime time: low-slope edge sit, not the creek bottom (TH-07, AB-03) |

---

## 10. Calibration constants (INFERRED, tune after the transcript sweep)

| Constant | Value | Why it's a guess | How to calibrate |
|---|---|---|---|
| `CAL_TAU_BASE_H` | 14 h | No hunting source quantifies litter drying | Log step tests vs model ASI; fit τ |
| `CAL_RAIN_SOAK_IN` | 0.25" | Same | Same |
| `CAL_DEW_M`, `CAL_FROSTMELT_M`, sun-hour e-fold 1.5 | 0.80 / 0.85 / 1.5 | Same | Same |
| Substrate `N0`, `d` | §2.2 | Ordinal from sources; magnitudes invented | Phone-mic dB sampling per substrate (future) |
| Gust mode `D ≥ 7`, steps-per-gust 2/3 | | No source gives a number [R2:13] | Transcripts: Hunting Public "move on gusts" segments |
| `CAL_SYNOPTIC_MPH` | 13 | Sources range 6–20 mph [R2:40–44] | Transcripts + user wind-checker taps |
| Crossover triggers `sun_alt 12° / dT/dt 1.5 °F/h`, `15°` PM | | Matches the "~9 a.m." field reports at 38°N | Validate across latitudes and months |
| Weights `0.45 / 0.30 / 0.25`, verdict cut-offs `70 / 45` | | Product judgment | Post-hunt "was the verdict right?" thumbs |
| Modifier magnitudes (prime −10, bow −8, …) | | Product judgment | Same |
| Bow window 15–25 yd | | Product spec; research says ≤ ~30 / 10–20 in thickets | Keep; display as "plan for" not "max" |
| Sit durations 30–60+ min | | No source gave a number [R3:C23] | Transcripts |

**Feedback loop:** every saved plan stores `engine_version`, inputs and outputs, plus optional post-hunt feedback (`verdict_accuracy`, `deer_seen`, `busted_by: noise|wind|sight`). That dataset tunes the constants above, and each change bumps `ENGINE_VERSION`.

---

## 11. Research conflicts carried into the spec

1. **Pace:** 100 yd/3 h vs 200–400 yd/hr. Resolved by the band table (§2.3): fast pace only on SOAKED ground.
2. **Stop-and-go vs steady walk:** Midwest Outdoors argues "two steps and stop" mostly fools young deer and favours a steady deer-trail walk [R1 gaps]. The spec keeps stop-and-go but enforces irregular counts (AC-14). Flag for transcripts.
3. **Morning "approach from below"** [R3:B7] vs physics. Resolved by the phase clock (§4.3 note).
4. **Wind speed vs deer movement:** B&C says ≤ 10 mph for trophies, Penn State shows a dip at 15–19, and 30+ halts movement. The engine treats 8–20 mph as best for *stealth* and accepts lower deer activity (WD-11).

---

## 12. Monetization & Tech Stack Blueprint

### 12.1 Stack
| Layer | Choice | Notes |
|---|---|---|
| App | **Next.js (App Router) + TypeScript** | RSC for the plan pages; route handlers for API |
| UI | **Tailwind, mobile-first, dark "red-light" theme** | Big tap targets (gloves), red/amber palette preserves night vision, one-hand use |
| Engine | `lib/engine/*`: **pure TS, zero I/O, deterministic** | Port of `engine_reference.py`; golden-file tests against its JSON output |
| Weather | **Open-Meteo** forecast (+ archive for back-tests) | Cache by (lat, lon rounded to 0.1°, hour) |
| Sun | `suncalc` | Client and server |
| Auth / DB | **Supabase** (Auth: email magic link + Apple/Google; Postgres + RLS) | |
| Payments | **Stripe** Checkout + Customer Portal + webhooks | One-time packs and annual subscription |
| Offline | **PWA** (service worker caches today's plan + engine bundle) | No cell service in the woods: field-check re-scoring runs *client-side* on cached hourly data |
| Hosting | Vercel | Cron route warms forecast cache at 03:00 local for saved spots |

### 12.2 Product tiers
| Tier | Price | Gets |
|---|---|---|
| **Free: Truck Check** | $0 | Current-hour verdict, the 3 index gauges, the top 3 commands, the 2-tap field check. 1 location, no timeline |
| **Credit Packs** (GameSearch-AI-style) | **$9 / 10 credits** · **$19 / 25 credits** | **1 credit = 1 Full Hunt Plan**: the sunrise→sunset timeline for one location/day, unlimited live re-scores (field checks, wind taps) for 24 h, offline cache |
| **Season Pass** | **$29.99 / yr** | Unlimited Hunt Plans, multi-day outlook (forecast_days = 7), saved spots, post-hunt log + feedback history |

Rationale: a weekend hunter uses ~10–20 plans a season, so the $19 pack sits right below the Season Pass. That makes the $29.99 pass the obvious upgrade for anyone hunting more than ~3 weekends. Credits never expire; offer pack → pass upgrade credit within 30 days (I).

### 12.3 Data model (Supabase)
```sql
profiles        (id uuid pk = auth.uid, display_name, default_terrain, default_pressure,
                 default_weapon, units, state_code, created_at)
spots           (id, user_id, label, lat, lon, terrain, notes)              -- lat/lon private, never shared
hunt_plans      (id, user_id, spot_id, date, engine_version, profile_json,
                 inputs_hash, plan_json, created_at)                        -- immutable once generated
field_checks    (id, plan_id, user_id, at, substrate, step_test, wind_checker)
plan_feedback   (plan_id pk, verdict_accuracy smallint, deer_seen int, busted_by text, notes)
credit_ledger   (id, user_id, delta int, reason text  -- 'purchase'|'plan'|'refund'|'grant'
                 , stripe_event_id text unique, plan_id, created_at)
subscriptions   (user_id pk, stripe_customer_id, stripe_subscription_id, status, current_period_end)
forecast_cache  (key text pk, fetched_at, payload jsonb)                    -- lat/lon rounded, hour bucket
```
- **RLS:** every user table is `user_id = auth.uid()`.
- **Credit balance** = `SUM(delta)`.
- **Spending** goes through one Postgres function `spend_credit(plan_date, spot_id)`. It runs `SECURITY DEFINER`, row-locks the user's ledger, checks for an active pass first, then the balance, then inserts −1. That makes it atomic, with no double spend. Regenerating the same spot+date within 24 h is free.

### 12.4 Flows
1. **Truck Check (free):** client geolocates → `GET /api/truck-check?lat&lon` → server fetches/caches Open-Meteo → engine runs → current slot only.
2. **Full plan:** `POST /api/plan` → `spend_credit` → engine runs every slot → `hunt_plans` insert → cached by the PWA.
3. **Purchase:** `POST /api/checkout` (price ID) → Stripe Checkout (mode `payment` for packs, `subscription` for the pass) → webhook `checkout.session.completed` / `customer.subscription.*` → ledger insert keyed by `stripe_event_id` (idempotent) / `subscriptions` upsert.
4. **In the field:** taps re-score locally (offline OK) and sync `field_checks` when back in signal.

### 12.5 Risks & compliance
- **Open-Meteo licensing:** the free endpoint is for non-commercial use. A paid app needs an Open-Meteo API subscription (or a self-hosted instance). Budget for this before launch.
- **Safety copy:** the engine never encourages trespass or unsafe weather. G1/G2 are safety gates, and the app shows legal-light and blaze-orange reminders by state (I).
- **Privacy:** spot coordinates stay private, are never shared or sold, and are excluded from analytics.
- **Fair-chase / legality:** no electronic deer-locating features; the app is weather + technique only.

### 12.6 Suggested repo layout (for the build phase)
```
app/(marketing)/page.tsx       app/truck-check/page.tsx     app/plan/[id]/page.tsx
app/api/truck-check/route.ts   app/api/plan/route.ts        app/api/checkout/route.ts
app/api/stripe/webhook/route.ts
lib/engine/{constants,acoustic,wind,thermal,visual,score,gates,cadence,commands,timeline}.ts
lib/weather/openMeteo.ts       lib/sun.ts                   lib/supabase/*
tests/engine/golden/*.json     (generated by scripts/engine_reference.py --json)
```

---

## 13. Next steps
1. Run `python scripts/gather_research.py` locally. Re-run the extraction on `research/youtube/*/clean` and `research/reddit/` to confirm or retune every **(I)** row in §10.
2. Review the hunting logic in §2–§8. Change constants in `engine_reference.py` and re-run to see the timeline shift.
3. Freeze `ENGINE_VERSION 1.0.0`, generate golden fixtures, then start the Next.js build.
