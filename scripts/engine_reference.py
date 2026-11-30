#!/usr/bin/env python3
"""
engine_reference.py — executable reference for TACTICS_SPEC.md §7–§9.

This is NOT the app. It is a dependency-free, deterministic implementation of the
scoring math so the formulas in the spec can be checked against real or synthetic
weather before the TypeScript engine (lib/engine) is written. If this file and the
spec disagree, the spec is wrong or this file is wrong. Fix one, never leave both.

Usage:
    python scripts/engine_reference.py            # runs the built-in sample day
    python scripts/engine_reference.py --json     # prints the full timeline JSON

Constants marked CAL_ are calibration knobs (INFERRED); see spec §10.
"""
from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

ENGINE_VERSION = "0.1.0-spec"

# ----------------------------------------------------------------- constants
SUBSTRATE = {  # base_noise N0 (bone-dry), moisture damping d
    "DRY_HARDWOOD": (90, 0.85),
    "PINE_NEEDLES": (45, 0.70),
    "WET_MUD_SWAMP": (50, 0.00),
    "FRESH_SNOW": (15, 0.00),
    "CRUSTED_SNOW": (100, 0.00),
}
CAL_TAU_BASE_H = 14.0          # litter drying time-constant at RH 70%, no sun, no wind
CAL_RAIN_SOAK_IN = 0.25        # event total that fully wets the litter
CAL_DEW_M = 0.80
CAL_FROSTMELT_M = 0.85
CAL_SUN_DRY_WH = 1.5           # (shortwave/400 W·m⁻² hours) e-folding for dew burn-off
WIND_CURVE = [(0, 0), (4, 10), (8, 45), (12, 75), (15, 90), (20, 100), (25, 85), (30, 60), (40, 30)]
RAIN_NOISE = {"light": 20, "moderate": 35, "heavy": 45}
W_ASI, W_WTMI, W_VCI = 0.45, 0.30, 0.25
GREEN_MIN, YELLOW_MIN = 70, 45

WMO_LIGHT = {51, 53, 55, 56, 57, 61, 66, 71, 73, 77, 80, 85}
WMO_MOD = {63, 75, 81}
WMO_HEAVY = {65, 67, 82, 86}
WMO_THUNDER = {95, 96, 99}


# ----------------------------------------------------------------- helpers
def clamp(x, lo, hi):
    return max(lo, min(hi, x))


def interp_curve(x, pts):
    if x <= pts[0][0]:
        return pts[0][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


def ang_diff(a, b):
    d = abs(a - b) % 360
    return 360 - d if d > 180 else d


def compass(deg):
    pts = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
           "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
    return pts[int((deg % 360) / 22.5 + 0.5) % 16]


def sun_position(t_utc: datetime, lat: float, lon: float):
    """NOAA solar position. Returns (altitude°, azimuth° from N clockwise)."""
    doy = t_utc.timetuple().tm_yday
    hr = t_utc.hour + t_utc.minute / 60 + t_utc.second / 3600
    g = 2 * math.pi / 365 * (doy - 1 + (hr - 12) / 24)
    eqt = 229.18 * (0.000075 + 0.001868 * math.cos(g) - 0.032077 * math.sin(g)
                    - 0.014615 * math.cos(2 * g) - 0.040849 * math.sin(2 * g))
    decl = (0.006918 - 0.399912 * math.cos(g) + 0.070257 * math.sin(g)
            - 0.006758 * math.cos(2 * g) + 0.000907 * math.sin(2 * g)
            - 0.002697 * math.cos(3 * g) + 0.00148 * math.sin(3 * g))
    tst = hr * 60 + eqt + 4 * lon
    ha = math.radians(tst / 4 - 180)
    la = math.radians(lat)
    cz = math.sin(la) * math.sin(decl) + math.cos(la) * math.cos(decl) * math.cos(ha)
    alt = 90 - math.degrees(math.acos(clamp(cz, -1, 1)))
    az = (math.degrees(math.atan2(math.sin(ha),
                                  math.cos(ha) * math.sin(la) - math.tan(decl) * math.cos(la))) + 180) % 360
    return alt, az


def sun_events(day_local: datetime, tz: timezone, lat, lon):
    """Sunrise/sunset (local) by 1-min scan for altitude −0.833°."""
    t = day_local.replace(hour=0, minute=0)
    rise = sset = None
    prev = sun_position(t.astimezone(timezone.utc), lat, lon)[0]
    for m in range(1, 24 * 60):
        tt = t + timedelta(minutes=m)
        a = sun_position(tt.astimezone(timezone.utc), lat, lon)[0]
        if prev < -0.833 <= a and rise is None:
            rise = tt
        if prev >= -0.833 > a and rise is not None:
            sset = tt
        prev = a
    return rise, sset


# ----------------------------------------------------------------- data model
@dataclass
class Profile:
    terrain: str = "HARDWOOD_RIDGE"      # HARDWOOD_RIDGE | PINE_FLATS | SWAMP_EDGE | AG_TRANSITION
    pressure: str = "HIGH"               # HIGH | LOW
    weapon: str = "RIFLE"                # BOW | CROSSBOW | RIFLE | MUZZLELOADER
    leaf: str = "LEAF_OFF"               # LEAF_ON | TRANSITION | LEAF_OFF


@dataclass
class FieldCheck:
    substrate: str | None = None         # tap 1
    step_test: str | None = None         # tap 2: SILENT | SOFT_RUSTLE | LOUD_CRUNCH
    at: datetime | None = None           # local time of the check (holds 2 h)


@dataclass
class Hourly:
    """Open-Meteo hourly arrays (imperial units), index-aligned to `time` (local, naive tz-aware)."""
    time: list
    temp_f: list
    rh: list
    dew_f: list
    precip_in: list
    cloud: list
    wind_mph: list
    gust_mph: list
    wind_dir: list
    vis_m: list
    code: list
    sw_wm2: list
    snow_depth_in: list = field(default_factory=list)
    snowfall_in: list = field(default_factory=list)


# ----------------------------------------------------------------- engine
class Engine:
    def __init__(self, hourly: Hourly, lat, lon, tz, profile: Profile, check: FieldCheck | None = None):
        self.h, self.lat, self.lon, self.tz, self.p = hourly, lat, lon, tz, profile
        self.check = check or FieldCheck()
        self.n = len(hourly.time)

    # -- hourly access with linear interpolation at fractional index
    def idx(self, t: datetime) -> float:
        return (t - self.h.time[0]).total_seconds() / 3600

    def val(self, arr, t):
        x = self.idx(t)
        i = int(math.floor(x))
        i = clamp(i, 0, self.n - 2)
        f = clamp(x - i, 0, 1)
        return arr[i] * (1 - f) + arr[i + 1] * f

    def hour_i(self, t):
        return int(clamp(round(self.idx(t)), 0, self.n - 1))

    # -- §7.1 Acoustic Stealth Index
    def substrate(self, t):
        if self.check.substrate and self.check.at and abs((t - self.check.at).total_seconds()) <= 7200:
            return self.check.substrate, "field"
        i = self.hour_i(t)
        sd = self.h.snow_depth_in[i] if self.h.snow_depth_in else 0
        if sd >= 2:
            last_snow = max((k for k in range(i + 1) if self.h.snowfall_in and self.h.snowfall_in[k] >= 0.1),
                            default=None)
            if last_snow is not None:
                thawed = any(self.h.temp_f[k] > 34 for k in range(last_snow, i + 1))
                refroze = thawed and self.h.temp_f[i] < 30
                if refroze:
                    return "CRUSTED_SNOW", "model"
                if i - last_snow <= 48 and not thawed:
                    return "FRESH_SNOW", "model"
        return {"HARDWOOD_RIDGE": "DRY_HARDWOOD", "AG_TRANSITION": "DRY_HARDWOOD",
                "PINE_FLATS": "PINE_NEEDLES", "SWAMP_EDGE": "WET_MUD_SWAMP"}[self.p.terrain], "default"

    def moisture(self, t, sunrise):
        h, i = self.h, self.hour_i(t)
        detail = {}
        if h.precip_in[i] >= 0.01 and h.temp_f[i] > 32:
            return 1.0, {"raining": True, "hours_since_rain": 0}
        # last measurable event: rolling 3 h sum ≥ 0.05"
        last = None
        for k in range(i, 1, -1):
            if sum(h.precip_in[k - 2:k + 1]) >= 0.05:
                last = max(j for j in range(k - 2, k + 1) if h.precip_in[j] > 0)  # last wet hour
                break
        m_rain = 0.0
        if last is not None:
            H = i - last
            event = sum(p for p in h.precip_in[max(0, last - 23):last + 1])
            rng = range(last + 1, i + 1) or [i]
            rh_bar = sum(h.rh[k] for k in rng) / len(rng)
            r_bar = clamp(sum(h.sw_wm2[k] for k in rng) / len(rng) / 500, 0, 1)
            s_bar = sum(h.wind_mph[k] for k in rng) / len(rng)
            tau = clamp(CAL_TAU_BASE_H * (rh_bar / 70) ** 2 * (1 - 0.5 * r_bar) * (1 - 0.02 * min(s_bar, 15)), 3, 48)
            m_rain = min(1, event / CAL_RAIN_SOAK_IN) * math.exp(-H / tau)
            detail.update(hours_since_rain=H, rain_event_in=round(event, 2), tau_h=round(tau, 1))
        # dew / frost
        window = range(max(0, i - 10), i + 1)
        spread_now = h.temp_f[i] - h.dew_f[i]
        e_sun = sum(h.sw_wm2[k] / 400 for k in range(self.hour_i(sunrise), i + 1)) if t >= sunrise else 0
        frost_hours = [k for k in window if h.temp_f[k] <= 32 and h.temp_f[k] - h.dew_f[k] <= 4]
        dew = any(h.temp_f[k] > 32 and h.temp_f[k] - h.dew_f[k] <= 2 for k in range(max(0, i - 8), i + 1))
        m_dew = m_fm = 0.0
        frozen = False
        if frost_hours and h.temp_f[i] <= 33:
            frozen = True
        elif frost_hours:
            melt = frost_hours[-1] + 1
            e_melt = sum(h.sw_wm2[k] / 400 for k in range(melt, i + 1))
            m_fm = CAL_FROSTMELT_M * math.exp(-e_melt / CAL_SUN_DRY_WH)
        if dew and not frozen:
            m_dew = CAL_DEW_M if spread_now <= 2 else CAL_DEW_M * math.exp(-e_sun / CAL_SUN_DRY_WH)
        m_rh = clamp((h.rh[i] - 55) / 40, 0, 1) * 0.5
        M = max(m_rain, m_dew, m_fm, m_rh)
        detail.update(m_rain=round(m_rain, 2), m_dew=round(m_dew, 2), m_frostmelt=round(m_fm, 2),
                      m_rh=round(m_rh, 2), frost_frozen=frozen)
        return M, detail

    def asi(self, t, sun_alt, sunrise):
        sub, src = self.substrate(t)
        n0, d = SUBSTRATE[sub]
        i = self.hour_i(t)
        if sub == "CRUSTED_SNOW" and all(self.h.temp_f[k] >= 34 for k in range(max(0, i - 1), i + 1)):
            n0 = 45  # thaw-softened crust
        M, det = self.moisture(t, sunrise)
        noise = n0 * (1 - d * M)
        if det.get("frost_frozen") and sub in ("DRY_HARDWOOD", "PINE_NEEDLES"):
            noise += 15
        S = self.val(self.h.wind_mph, t)
        cloud = self.val(self.h.cloud, t)
        inversion = S < 4 and sun_alt < 10 and cloud < 50
        noise += 10 if inversion else 0
        noise += 3 if self.h.rh[i] >= 85 else 0
        override = None
        if self.check.step_test and self.check.at and 0 <= (t - self.check.at).total_seconds() <= 7200:
            override = self.check.step_test
            noise = {"SILENT": min(noise, 25), "SOFT_RUSTLE": clamp(noise, 30, 60),
                     "LOUD_CRUNCH": max(noise, 80)}[override]
        asi = round(clamp(100 - noise, 0, 100), 1)
        return asi, {"substrate": sub, "substrate_source": src, "litter_moisture": round(M, 2),
                     "inversion": inversion, "step_test_override": override, **det}

    # -- §7.2 Wind & Thermal Masking Index
    def wind(self, t, phase, regime):
        S = self.val(self.h.wind_mph, t)
        G = self.val(self.h.gust_mph, t)
        D = G - S
        code = self.h.code[self.hour_i(t)]
        rain = "heavy" if code in WMO_HEAVY else "moderate" if code in WMO_MOD else \
            "light" if code in WMO_LIGHT else None
        m_amb = min(100, interp_curve(S, WIND_CURVE) + (RAIN_NOISE[rain] if rain else 0))
        gust_mode = D >= 7 and G >= 12 and S <= 18
        b_gust = min(20, 2.5 * (D - 5)) if gust_mode else 0
        i = self.hour_i(t)
        dirs = [self.h.wind_dir[k] for k in range(max(0, i - 2), min(self.n, i + 2))]
        dir_range = max((ang_diff(a, b) for a in dirs for b in dirs), default=0)
        p_swirl = (30 if S < 4 else 15 if S < 6 else 0)
        p_swirl += 20 if dir_range > 90 else 10 if dir_range > 45 else 0
        p_swirl += 20 if phase in ("CROSSOVER_AM", "CROSSOVER_PM") and regime != "SYNOPTIC" else 0
        p_ext = min(40, 2.5 * max(0, S - 25) + 2 * max(0, G - 30))
        wtmi = round(clamp(m_amb + b_gust - p_swirl - p_ext, 0, 100), 1)
        mu = min(0.6, clamp((m_amb - 40) / 120, 0, 0.5) + (0.15 if gust_mode else 0))
        return wtmi, {"sustained_mph": round(S, 1), "gust_mph": round(G, 1), "gust_spread": round(D, 1),
                      "gust_mode": gust_mode, "steps_per_gust": (3 if D >= 12 else 2) if gust_mode else 0,
                      "ambient_mask": round(m_amb, 1), "dir_range_3h": round(dir_range),
                      "swirl_penalty": p_swirl, "mask_mu": round(mu, 2), "rain_class": rain,
                      "wind_from": round(self.val(self.h.wind_dir, t))}

    # -- §7.3 thermal regime and phase
    def thermal_day(self, sunrise, sunset, noon):
        """Return am/pm crossover start times."""
        t = sunrise
        am = None
        while t < noon:
            alt = sun_position(t.astimezone(timezone.utc), self.lat, self.lon)[0]
            dTdt = self.val(self.h.temp_f, t + timedelta(minutes=30)) - self.val(self.h.temp_f, t - timedelta(minutes=30))
            if alt >= 12 and dTdt >= 1.5:
                am = t
                break
            t += timedelta(minutes=15)
        am = am or sunrise + timedelta(minutes=150)
        t, pm = noon, None
        while t < sunset:
            alt = sun_position(t.astimezone(timezone.utc), self.lat, self.lon)[0]
            dTdt = self.val(self.h.temp_f, t + timedelta(minutes=30)) - self.val(self.h.temp_f, t - timedelta(minutes=30))
            if alt <= 15 or dTdt <= -1.5:
                pm = t
                break
            t += timedelta(minutes=15)
        pm = pm or sunset - timedelta(minutes=60)
        if self.val(self.h.cloud, noon + timedelta(hours=2)) >= 80:
            pm -= timedelta(minutes=60)
        return am, pm

    def thermal(self, t, am, pm):
        S = self.val(self.h.wind_mph, t)
        cloud = self.val(self.h.cloud, t)
        code = self.h.code[self.hour_i(t)]
        wet_or_fog = code in WMO_LIGHT | WMO_MOD | WMO_HEAVY or self.val(self.h.vis_m, t) < 1000
        theta = (1 - 0.75 * cloud / 100) * (0.4 if wet_or_fog else 1) * clamp((15 - S) / 10, 0, 1)
        if t < am:
            phase = "DRAINAGE_AM"
        elif t < am + timedelta(minutes=90 if theta < 0.5 else 60):
            phase = "CROSSOVER_AM"
        elif t < pm:
            phase = "UPSLOPE"
        elif t < pm + timedelta(minutes=60):
            phase = "CROSSOVER_PM"
        else:
            phase = "DRAINAGE_PM"
        regime = "SYNOPTIC" if (S > 13 or theta < 0.25) else "THERMAL" if S < 5 else "MIXED"
        return phase, regime, round(theta, 2)

    # -- §7.4 Visual Cover Index
    def vci(self, t, sun_alt, sun_az, wind_from):
        cloud = self.val(self.h.cloud, t)
        S = self.val(self.h.wind_mph, t)
        code = self.h.code[self.hour_i(t)]
        vis = self.val(self.h.vis_m, t)
        v = 35 + 0.30 * cloud
        v += 15 if code in WMO_LIGHT else 10 if code in WMO_MOD else 0
        v += (20 if vis < 200 else 10) if vis < 1000 else 0
        sun_back_heading = (sun_az + 180) % 360
        sun_back_legal = ang_diff(sun_back_heading, wind_from) <= 90
        if cloud < 60 and 0 < sun_alt <= 25:
            v += 15 if sun_back_legal else -10
        elif cloud < 40 and sun_alt > 25:
            v -= 5
        if 6 <= S <= 20:
            v += min(15, 1.5 * (S - 5))
        v += {"LEAF_ON": 10, "TRANSITION": 0, "LEAF_OFF": -10}[self.p.leaf]
        v += {"PINE_FLATS": 10, "HARDWOOD_RIDGE": 0, "SWAMP_EDGE": 5, "AG_TRANSITION": -15}[self.p.terrain]
        v -= 10 if sun_alt < 0 else 0
        return round(clamp(v, 0, 100), 1), {
            "sun_alt": round(sun_alt, 1), "sun_az": round(sun_az), "cloud": round(cloud),
            "visibility_m": round(vis), "sun_at_back_heading": round(sun_back_heading),
            "sun_at_back_wind_legal": sun_back_legal, "low_sun": 0 < sun_alt <= 25 and cloud < 60}

    # -- §7.5 Overall Slip Viability Score
    def slot(self, t, sunrise, sunset, am, pm):
        alt, az = sun_position(t.astimezone(timezone.utc), self.lat, self.lon)
        phase, regime, theta = self.thermal(t, am, pm)
        asi, a_det = self.asi(t, alt, sunrise)
        wtmi, w_det = self.wind(t, phase, regime)
        vci, v_det = self.vci(t, alt, az, w_det["wind_from"])
        asi_m = asi + (100 - asi) * w_det["mask_mu"]
        core = W_ASI * asi_m + W_WTMI * wtmi + W_VCI * vci
        mods = {}
        prime = (sunrise - timedelta(minutes=30) <= t < sunrise + timedelta(minutes=90)) or \
                (sunset - timedelta(minutes=90) <= t <= sunset + timedelta(minutes=30))
        wet_day = v_det["cloud"] >= 80 or w_det["rain_class"] == "light"
        if prime:
            mods["prime_time"] = -4 if wet_day else -10
            if self.p.pressure == "HIGH":
                mods["pressure_prime"] = -5
        midday = t.replace(hour=10, minute=30) <= t <= t.replace(hour=14, minute=30)
        if midday and self.p.pressure == "HIGH":
            mods["pressure_midday_push"] = +5
        mods["weapon"] = {"BOW": -8, "CROSSBOW": -5, "MUZZLELOADER": 0, "RIFLE": +5}[self.p.weapon]
        terrain_mod = {"HARDWOOD_RIDGE": 0, "PINE_FLATS": 3, "SWAMP_EDGE": -5, "AG_TRANSITION": -8}[self.p.terrain]
        if self.p.terrain == "SWAMP_EDGE" and w_det["rain_class"]:
            terrain_mod = 0
        mods["terrain"] = terrain_mod
        svs = clamp(core + sum(mods.values()), 0, 100)

        # gates (§7.6)
        gates = []
        S, G = w_det["sustained_mph"], w_det["gust_mph"]
        code = self.h.code[self.hour_i(t)]
        if code in WMO_THUNDER:
            gates.append(("RED", "G1_LIGHTNING"))
        if S > 25 or G > 40:
            gates.append(("RED", "G2_EXTREME_WIND"))
        if a_det["substrate"] == "CRUSTED_SNOW" and asi < 30 and not w_det["gust_mode"]:
            gates.append(("RED", "G3_CRUST"))
        if S < 4 and asi < 40:
            gates.append(("RED", "G4_CALM_AND_CRUNCHY"))
        if self.p.weapon == "BOW" and asi_m < 35:
            gates.append(("RED", "G5_BOW_TOO_LOUD"))
        if phase in ("CROSSOVER_AM", "CROSSOVER_PM") and regime != "SYNOPTIC":
            gates.append(("YELLOW", "Y1_THERMAL_CROSSOVER"))
        if v_det["visibility_m"] < 200:
            gates.append(("YELLOW", "Y2_DENSE_FOG"))
        if code in WMO_HEAVY:
            gates.append(("YELLOW", "Y3_HEAVY_PRECIP"))
        if 20 < S <= 25 or 30 < G <= 40:
            gates.append(("YELLOW", "Y4_HIGH_WIND"))
        if any(g[0] == "RED" for g in gates):
            svs = min(svs, YELLOW_MIN - 1)
        elif any(g[0] == "YELLOW" for g in gates):
            svs = min(svs, GREEN_MIN - 1)
        svs = round(svs, 1)
        verdict = "GREEN" if svs >= GREEN_MIN else "YELLOW" if svs >= YELLOW_MIN else "RED"

        cadence = self.cadence(asi, w_det)
        legal = t >= sunrise - timedelta(minutes=30)
        if not legal:
            action = "ENTRY_WALK_IN"
        elif verdict == "RED" and prime and asi >= 55:
            action = "QUIET_ENTRY_TO_SIT"          # ground is soft: use it to slip TO the sit, then sit prime time
        elif verdict == "RED":
            action = "GROUND_SIT"
        elif verdict == "YELLOW":
            action = "SLOW_CREEP_EDGE"
        else:
            action = "AGGRESSIVE_SLIP"
        return {
            "t": t.strftime("%H:%M"),
            "legal_light": legal,
            "verdict": verdict,
            "action": action,
            "scores": {"asi": asi, "asi_masked": round(asi_m, 1), "wtmi": wtmi, "vci": vci,
                       "svs_core": round(core, 1), "svs": svs},
            "modifiers": mods,
            "gates": [g[1] for g in gates],
            "thermal": {"phase": phase, "regime": regime, "strength": theta},
            "acoustic": a_det, "wind": w_det, "visual": v_det, "cadence": cadence,
        }

    # -- §8 cadence bands
    @staticmethod
    def cadence(asi, w):
        bands = [  # (min ASI, name, steps, pause_s, yd_per_hr)
            (85, "SOAKED", (5, 8), (20, 40), (200, 250)),
            (70, "SOFT", (3, 5), (30, 60), (100, 130)),
            (50, "MODERATE", (2, 3), (60, 120), (40, 50)),
            (35, "LOUD", (1, 2), (120, 180), (15, 20)),
            (0, "CRITICAL", (0, 0), (0, 0), (0, 10)),
        ]
        k = next(i for i, b in enumerate(bands) if asi >= b[0])
        upgraded = False
        if w["ambient_mask"] >= 70 and k > 0:   # steady white-noise masking: one band faster
            k -= 1
            upgraded = True
        _, name, steps, pause, yph = bands[k]
        mode = "CADENCE"
        if w["gust_mode"]:
            mode = "GUST_SYNC" if name in ("LOUD", "CRITICAL") else "GUST_ASSIST" if name == "MODERATE" else "CADENCE"
        if mode == "GUST_SYNC":
            steps, pause = (w["steps_per_gust"], w["steps_per_gust"]), ("lull", "lull")
        smid = sum(steps) / 2 if isinstance(steps[0], int) else 0
        pmid = sum(pause) / 2 if isinstance(pause[0], int) else None
        spm = round(smid / ((smid * 2.5 + pmid) / 60), 2) if pmid else None
        return {"band": name, "mode": mode, "steps_per_bout": steps, "pause_s": pause,
                "steps_per_min": spm, "yd_per_hr": yph, "wind_upgraded": upgraded,
                "long_halt_min": 5}

    def run(self, day_local: datetime):
        sunrise, sunset = sun_events(day_local, self.tz, self.lat, self.lon)
        noon = sunrise + (sunset - sunrise) / 2
        am, pm = self.thermal_day(sunrise, sunset, noon)
        start = (sunrise - timedelta(minutes=60))    # 30 min before legal light
        start = start.replace(minute=0 if start.minute < 30 else 30, second=0, microsecond=0)
        slots, t = [], start
        while t <= sunset:
            slots.append(self.slot(t, sunrise, sunset, am, pm))
            t += timedelta(minutes=30)
        return {
            "engine_version": ENGINE_VERSION,
            "date": day_local.strftime("%Y-%m-%d"),
            "location": {"lat": self.lat, "lon": self.lon},
            "profile": self.p.__dict__,
            "sun": {"legal_start": (sunrise - timedelta(minutes=30)).strftime("%H:%M"),
                    "sunrise": sunrise.strftime("%H:%M"), "solar_noon": noon.strftime("%H:%M"),
                    "sunset": sunset.strftime("%H:%M")},
            "thermal_crossovers": {"am_start": am.strftime("%H:%M"), "pm_start": pm.strftime("%H:%M")},
            "slots": slots,
            "blocks": blocks(slots),
        }


def blocks(slots):
    """Merge consecutive slots sharing verdict + thermal phase + cadence mode into display blocks."""
    out = []
    for s in slots:
        key = (s["action"], s["thermal"]["phase"], s["cadence"]["mode"], s["cadence"]["band"])
        if out and out[-1]["_key"] == key:
            out[-1]["end"] = s["t"]
            out[-1]["svs_min"] = min(out[-1]["svs_min"], s["scores"]["svs"])
            out[-1]["svs_max"] = max(out[-1]["svs_max"], s["scores"]["svs"])
        else:
            out.append({"_key": key, "start": s["t"], "end": s["t"], "verdict": s["verdict"], "action": s["action"],
                        "phase": s["thermal"]["phase"], "cadence": f'{s["cadence"]["band"]}/{s["cadence"]["mode"]}',
                        "svs_min": s["scores"]["svs"], "svs_max": s["scores"]["svs"], "gates": s["gates"]})
    for b in out:
        b.pop("_key")
    return out


# ----------------------------------------------------------------- sample day
def sample_hourly(tz, day):
    """Synthetic but physically plausible: 0.35" rain the previous afternoon, clear calm dewy
    dawn, front-driven gusty SW→W wind late morning, cooling breezy afternoon."""
    start = (day - timedelta(days=2)).replace(hour=0, minute=0)
    H = Hourly(*[[] for _ in range(12)])
    for k in range(72):
        t = start + timedelta(hours=k)
        hr = k - 48  # hour of hunt day (negative = earlier)
        # temperature
        if hr < -10:
            T = 48 - 4 * math.cos((k % 24 - 15) / 24 * 2 * math.pi)
        elif hr < 8:
            T = 44 - 7 * (hr + 10) / 18           # cooling to ~37 by 08:00
        elif hr < 14:
            T = 37 + 3.2 * (hr - 8)                # warming
        else:
            T = 56 - 2.0 * (hr - 14)
        rain_hours = range(-10, -5)                 # 14:00–18:00 previous day
        P = [0.04, 0.09, 0.11, 0.07, 0.04][hr + 10] if hr in rain_hours else 0.0
        if hr in rain_hours:
            rh, cloud, code = 98, 100, 63
        elif hr < -24:
            rh, cloud, code = 75, 70, 3
        elif hr < 8:
            rh, cloud, code = 97, 15, 0
        else:
            rh = max(55, 97 - 7 * (hr - 7))
            cloud = 20 if hr < 10 else 45 if hr < 13 else 60
            code = 1 if cloud < 50 else 2
        dew = T - (1 if rh >= 97 else (100 - rh) / 5 * 1.0)
        if hr < 7:
            S, G, wd = 2.5, 4, 200 + 25 * math.sin(hr)          # calm, wandering
        elif hr < 10:
            S, G, wd = 4 + 2 * (hr - 7), 7 + 4 * (hr - 7), 215
        elif hr < 15:
            S, G, wd = 12, 23, 230 + 6 * (hr - 10)
        else:
            S, G, wd = 9 - 0.8 * (hr - 15), 15 - 1.5 * (hr - 15), 262
        H.time.append(t)
        H.temp_f.append(round(T, 1)); H.rh.append(rh); H.dew_f.append(round(dew, 1))
        H.precip_in.append(P); H.cloud.append(cloud); H.wind_mph.append(round(S, 1))
        H.gust_mph.append(round(G, 1)); H.wind_dir.append(round(wd % 360)); H.vis_m.append(24000)
        H.code.append(code)
    lat, lon = 38.6, -86.5
    for t, c in zip(H.time, H.cloud):
        alt, _ = sun_position(t.astimezone(timezone.utc), lat, lon)
        H.sw_wm2.append(round(max(0, 800 * math.sin(math.radians(max(alt, 0)))) * (1 - 0.7 * c / 100)))
    H.snow_depth_in = [0] * 72
    H.snowfall_in = [0] * 72
    return H, lat, lon


def main():
    tz = timezone(timedelta(hours=-5))
    day = datetime(2026, 11, 21, tzinfo=tz)
    hourly, lat, lon = sample_hourly(tz, day)
    eng = Engine(hourly, lat, lon, tz, Profile())
    out = eng.run(day)
    if "--json" in sys.argv:
        print(json.dumps(out, indent=2, default=str))
        return
    print(f"sunrise {out['sun']['sunrise']}  sunset {out['sun']['sunset']}  "
          f"crossovers AM {out['thermal_crossovers']['am_start']} PM {out['thermal_crossovers']['pm_start']}")
    print(f"{'time':5} {'verdict':6} {'SVS':>5} {'ASI':>5} {'ASIm':>5} {'WTMI':>5} {'VCI':>5}  phase/regime          cadence            gates")
    for s in out["slots"]:
        sc = s["scores"]
        print(f"{s['t']:5} {s['verdict']:6} {sc['svs']:5} {sc['asi']:5} {sc['asi_masked']:5} {sc['wtmi']:5} {sc['vci']:5}  "
              f"{s['thermal']['phase'] + '/' + s['thermal']['regime']:21} "
              f"{s['cadence']['band'] + '/' + s['cadence']['mode']:18} {s['action']:19} {','.join(s['gates'])}")
    print()
    for b in out["blocks"]:
        print(b)


if __name__ == "__main__":
    main()
