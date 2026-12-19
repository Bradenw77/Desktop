// Scores a normalized listing against config/criteria.json. Pure function: easy to test, and also used by the dashboard.

export function compileCriteria(c) {
  const re = (p) => new RegExp(p, 'i');
  return {
    ...c,
    boost: c.keywords.boost.map((k) => ({ ...k, re: re(k.pattern) })),
    guestsYes: re(c.keywords.guestsYes),
    guestsNo: re(c.keywords.guestsNo),
    dogOnly: re(c.keywords.dogOnly),
    expired: re(c.keywords.expired),
    seeking: re(c.keywords.seeking),
    guided: re(c.keywords.guided),
  };
}

/** Hunting season that is current at `now`: Dec 2026 → 2026 (the 2026-27 season). */
export const currentSeason = (now) => (now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1);

/** Season start years mentioned in text: "2025-2026 season", "2026/27", "for 2027". */
export function seasonsMentioned(text) {
  const out = [];
  for (const m of String(text).matchAll(/\b(20\d\d)\s*[-–/]\s*(?:20)?(\d\d)\b/g)) {
    const a = +m[1], b = +m[2];
    if ((b - (a % 100) + 100) % 100 === 1) out.push(a);
  }
  // "the 2021 season", "2021 hunting season"
  for (const m of String(text).matchAll(/(?<![-–/]\s*)\b(20\d\d)\s+(?:deer\s+|hunting\s+|turkey\s+)?season\b/gi)) out.push(+m[1]);
  return out;
}

/** Parse a term string's end date ("6/1/2026 to 5/31/2027", "July 1, 2026 thru June 30, 2027"). */
export function termEnd(term) {
  if (!term) return null;
  const parts = String(term).split(/\s+(?:to|thru|through|-|–)\s+/i);
  const last = parts[parts.length - 1];
  const d = new Date(last);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function scoreListing(l, crit, now = new Date()) {
  const text = `${l.title} ${l.text || ''}`;
  const reasons = [];
  const tags = [];
  let score = 50;

  // State
  const primary = crit.states.primary.includes(l.state);
  const secondary = crit.states.secondary.includes(l.state);
  if (primary) { score += 10; reasons.push(`+10 ${l.state} (primary)`); }
  else if (secondary) { reasons.push(`+0 ${l.state} (secondary)`); }

  // $/person: stated, total÷members, or an estimate from acres at N acres per member.
  let perPerson = l.perPerson;
  let estimated = false;
  if (perPerson == null && l.tract && l.total != null && l.acres) {
    const members = Math.max(1, Math.floor(l.acres / crit.acresPerMemberForEstimate));
    perPerson = Math.round((l.total / members) * 100) / 100;
    estimated = true;
  }
  let budget = 'unknown';
  if (perPerson != null) {
    if (perPerson <= crit.strongPerPerson) {
      // +20 for a strong match, plus up to +10 more the further under the strong line it is.
      const extra = Math.round(Math.min(10, ((crit.strongPerPerson - perPerson) / crit.strongPerPerson) * 10));
      budget = 'strong'; score += 20 + extra; reasons.push(`+${20 + extra} ≤ $${crit.strongPerPerson}/person`);
    }
    else if (perPerson <= crit.maxPerPerson) { budget = 'ok'; score += 15; reasons.push(`+15 ≤ $${crit.maxPerPerson}/person`); }
    else { budget = 'over'; score -= 40; reasons.push(`−40 over $${crit.maxPerPerson}/person`); }
    if (estimated) { score -= 5; reasons.push(`−5 $/person estimated at 1 per ${crit.acresPerMemberForEstimate} ac`); }
  }

  // Density: acres per member when we know both.
  const members = l.members;
  if (l.acres && members) {
    const apm = l.acres / members;
    if (apm >= 100) { score += 8; reasons.push(`+8 ${Math.round(apm)} ac/member`); tags.push(`${Math.round(apm)} ac/member`); }
    else if (apm < 40) { score -= 6; reasons.push(`−6 crowded: ${Math.round(apm)} ac/member`); }
  }

  // Guests
  if (crit.guestsNo.test(text)) { score -= 8; reasons.push('−8 no guests'); tags.push('no guests'); }
  else if (crit.guestsYes.test(text)) { score += 10; reasons.push('+10 guests allowed'); tags.push('guests OK'); }

  // Keywords
  for (const k of crit.boost) {
    if (k.re.test(text)) { score += k.points; reasons.push(`+${k.points} ${k.label}`); tags.push(k.label); }
  }

  // A post that only talks about past seasons is probably stale.
  const seasons = seasonsMentioned(text);
  const staleSeason = !l.term && seasons.length > 0 && Math.max(...seasons) < currentSeason(now);
  if (staleSeason) { score -= 15; reasons.push('−15 mentions only a past season'); tags.push('old season?'); }

  // Filters
  const seeking = crit.seeking.test(l.title);
  const guided = crit.guided.test(text);
  if (guided) { score -= 30; reasons.push('−30 guided / outfitter hunt, not a lease'); tags.push('guided hunt'); }
  if (seeking) { score -= 30; reasons.push('−30 hunter looking for a club (not an offer)'); }
  const dogOnly = crit.dogOnly.test(text);
  if (dogOnly) { score -= 40; reasons.push('−40 dog hunting only'); tags.push('dog hunting'); }
  const end = termEnd(l.term);
  const expired = l.status !== 'available' || crit.expired.test(l.title) || (end != null && end < now);
  if (expired) { score -= 50; reasons.push('−50 expired / leased'); }

  const inStates = primary || secondary;
  const overBudget = budget === 'over';
  const match = inStates && !expired && !dogOnly && !overBudget && !seeking && !guided;
  const alert = match && perPerson != null && perPerson <= crit.maxPerPerson && (!estimated || crit.alertOnEstimated);

  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    perPersonEffective: perPerson,
    perPersonEstimated: estimated,
    budget, tags, reasons, dogOnly, expired, seeking, guided, staleSeason, match, alert,
  };
}
