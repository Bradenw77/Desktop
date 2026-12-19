// Lead score (0-100) for one owner's land in one county. Higher = better first letter to send.
import { woodsPct } from './habitat.mjs';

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

  // Size: 200-400 acres is the sweet spot for two hunters.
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

  // Habitat from land cover.
  const c = lead.cover;
  const woods = woodsPct(c);
  if (woods != null) {
    let hp = woods >= 75 ? 15 : woods >= 50 ? 11 : woods >= 25 ? 6 : 0;
    const hard = (c.hardwoods || 0) + (c['mixed woods'] || 0) + (c['wooded swamp'] || 0);
    if (hard >= 30) { hp += 5; reasons.push(`${hard}% hardwoods/bottoms`); }
    const open = (c.crops || 0) + (c['pasture/hay'] || 0) + (c.grass || 0);
    if (woods >= 40 && open >= 10 && open <= 50) { hp += 3; reasons.push('woods with field edges'); }
    if ((c.developed || 0) > 15) { hp -= 8; reasons.push('lots of houses/roads'); }
    if ((c.water || 0) > 30) hp -= 5;
    if (woods < 25) reasons.push(`mostly open (${woods}% woods)`);
    else reasons.push(`${woods}% woods`);
    pts += hp;
  }
  if (lead.streams?.names?.length) { pts += 6; reasons.push(`creek: ${lead.streams.names.slice(0, 2).join(', ')}`); }
  else if (lead.streams?.count) { pts += 3; reasons.push('has a stream'); }

  if (lead.access?.type === 'road') { pts += 3; reasons.push(`road frontage${lead.access.roads.length ? `: ${lead.access.roads[0]}` : ''}`); }
  else if (lead.access?.type === 'track') reasons.push('only a private road or trail reaches it');
  else if (lead.access?.type === 'none') { pts -= 6; reasons.push('no mapped road: may be landlocked'); }
  if (!lead.mail) { pts -= 4; reasons.push('mailing address: look up on county site'); }

  const score = Math.max(0, Math.min(100, Math.round((pts / 92) * 100)));
  return { score, reasons };
}
