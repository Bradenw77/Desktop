// Keep saved / removed / tracked landowners attached when a lead id changes.
// Old ids hashed the exact owner name + ZIP. New ids still use that hash when the
// representative owner is unchanged, and every lead also lists legacyIds for spellings
// that fuzzy grouping folded in.

export function leadIdMap(leads) {
  const map = new Map();
  for (const l of leads || []) {
    if (l?.id) map.set(l.id, l.id);
    for (const old of l?.legacyIds || []) if (old && !map.has(old)) map.set(old, l.id);
  }
  return map;
}

export function resolveLeadId(id, leadsOrMap) {
  if (!id) return id;
  const map = leadsOrMap instanceof Map ? leadsOrMap : leadIdMap(leadsOrMap);
  if (map.has(id)) return map.get(id);
  const base = String(id).replace(/-\d+$/, '');
  if (base !== id && map.has(base)) return map.get(base);
  return id;
}

// records: { [id]: { id, at?, updatedAt?, ... } }
export function remapKeyedRecords(records, leads, timeKey = 'at') {
  const map = leadIdMap(leads);
  const out = {};
  let changed = false;
  for (const [id, rec] of Object.entries(records || {})) {
    const nid = resolveLeadId(id, map);
    if (nid !== id) changed = true;
    const next = rec && typeof rec === 'object' ? { ...rec, id: nid } : rec;
    const prev = out[nid];
    if (!prev || String(next?.[timeKey] || '') >= String(prev?.[timeKey] || '')) out[nid] = next;
    else changed = true;
  }
  if (!changed && Object.keys(out).length === Object.keys(records || {}).length) return records;
  return out;
}
