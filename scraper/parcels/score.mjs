// Lead score (0-100) for one owner's land in one county. Higher = better first letter to send.
import { habitatMix } from './habitat.mjs';

export function absenteeBand(distanceMi, outOfState) {
  if (outOfState) return 'out of state';
  if (distanceMi == null) return 'unknown';
  if (distanceMi >= 60) return 'far';
  if (distanceMi >= 15) return 'regional';
  return 'local';
}

export function scoreLead(lead, cfg) {
  const { idealMin, idealMax, min, max } = cfg.leadAcres;
  const reasons = [];
  let pts = 0;
  const a = lead.acres;

  // Size: 100-400 acres is the sweet spot for two hunters (config leadAcres.idealMin/idealMax).
  let size;
  if (a >= idealMin && a <= idealMax) size = 25;
  else if (a >= 150 && a <= max) size = 20;
  else if (a >= 100 && a < 150) size = 15;
  else if (a >= min) size = a < 100 ? 10 : 8;
  else size = 0;
  pts += size;
  reasons.push(`${Math.round(a)} acres${size === 25 ? ' (ideal size)' : a > max ? ' (bigger than you need: lease part of it)' : ''}`);

  // Owner type: businesses and trusts tend to treat a lease as income; individuals are fine too.
  const typePts = { business: 20, trust: 14, individual: 11, estate: 7 }[lead.ownerType] ?? 5;
  let tp = typePts;
  if (lead.tags.includes('developer')) { tp = 12; reasons.push('developer: may lease until it builds'); }
  else if (lead.tags.includes('plantation')) { tp = 8; reasons.push('plantation name: may already be hunted'); }
  else if (lead.tags.includes('farm')) { tp = 16; reasons.push('farm business'); }
  else if (lead.ownerType === 'business') reasons.push('business owner (LLC/company)');
  else if (lead.ownerType === 'trust') reasons.push('held in a trust');
  else if (lead.ownerType === 'estate') reasons.push('estate or heirs: several people may need to agree');
  if (lead.tags.includes('several owners')) tp -= 3;
  pts += tp;

  // Absentee: an owner who lives far away rarely hunts it and may welcome someone watching it.
  const ab = { 'out of state': 15, far: 13, regional: 7, local: 0, unknown: 3 }[lead.absentee];
  pts += ab;
  if (lead.absentee === 'out of state') reasons.push(`owner lives out of state (${lead.mail?.state})`);
  else if (lead.absentee === 'far') reasons.push(`owner lives ${lead.distanceMi} mi away`);
  else if (lead.absentee === 'local') reasons.push('owner lives nearby: may hunt it themselves');

  // Habitat from land cover: a mix of hardwoods/bottoms, ag fields and clear-cuts beats solid planted pine.
  const c = lead.cover;
  const h = habitatMix(c);
  if (h) {
    let hp = Math.min(h.hard, 50) / 5; // up to 10 for hardwoods, mixed woods and wooded swamp
    // Deer bed in cover and feed on edges: a few fields or plots next to woods is best; mostly open ag has little cover.
    if (h.fields >= 5 && h.fields <= 35) { hp += 5; reasons.push(`${h.fields}% ag fields: food next to cover`); }
    else if (h.fields > 35 && h.fields <= 50) { hp += 3; reasons.push(`${h.fields}% ag fields`); }
    else if (h.fields > 50 && h.fields <= 70) { hp -= 3; reasons.push(`mostly ag fields (${h.fields}%): limited cover`); }
    else if (h.fields > 70) { hp -= 8; reasons.push(`almost all ag fields (${h.fields}%): little cover`); }
    if (h.cut >= 10) { hp += 3; reasons.push(`${h.cut}% clear-cut/young growth`); }
    if (h.pines > 50) { hp -= ((h.pines - 50) / 50) * 10; reasons.push(`${h.pines}% planted pine`); }
    if (h.hard >= 20) reasons.push(`${h.hard}% hardwoods/bottoms`);
    if ((c.developed || 0) > 15) { hp -= 8; reasons.push('lots of houses/roads'); }
    if ((c.water || 0) > 30) hp -= 5;
    pts += hp;
  }
  if (lead.streams?.names?.length) { pts += 6; reasons.push(`creek: ${lead.streams.names.slice(0, 2).join(', ')}`); }
  else if (lead.streams?.count) { pts += 3; reasons.push('has a stream'); }

  if (lead.access?.type === 'road') { pts += 3; reasons.push(`road frontage${lead.access.roads.length ? `: ${lead.access.roads[0]}` : ''}`); }
  else if (lead.access?.type === 'track') reasons.push('only a private road or trail reaches it');
  else if (lead.access?.type === 'none') { pts -= 6; reasons.push('no mapped road: may be landlocked'); }
  if (!lead.mail) { pts -= 4; reasons.push('mailing address: look up on county site'); }

  const score = Math.max(0, Math.min(100, Math.round((pts / 87) * 100)));
  return { score, reasons };
}
