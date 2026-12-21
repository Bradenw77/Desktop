// Buildings on a parcel, from FEMA / Oak Ridge National Laboratory "USA Structures" (footprints of every
// building over 450 sq ft, traced from imagery; public US-government data). Counts houses (residential),
// farm buildings (agriculture) and anything else, so the app can flag tracts with a house or farmstead on them.
import { getJSON } from './arcgis.mjs';

const STRUCTURES = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/ArcGIS/rest/services/USA_Structures_View/FeatureServer/0';

export async function buildingsOn(geom) {
  const j = await getJSON(`${STRUCTURES}/query`, {
    geometry: JSON.stringify({ ...geom, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', outFields: 'OCC_CLS,PRIM_OCC,SQFEET', returnGeometry: 'false', resultRecordCount: '2000', f: 'json',
  });
  const out = { n: 0, homes: 0, farm: 0, other: 0, sqft: 0 };
  for (const { attributes: a } of j.features || []) {
    out.n++;
    out.sqft += Math.round(a.SQFEET || 0);
    if (a.OCC_CLS === 'Residential') out.homes++;
    else if (a.OCC_CLS === 'Agriculture') out.farm++;
    else out.other++;
  }
  return out;
}

// One owner's tracts added together.
export function sumBuildings(list) {
  const known = list.filter(Boolean);
  if (!known.length) return null;
  return known.reduce((t, b) => ({ n: t.n + b.n, homes: t.homes + b.homes, farm: t.farm + b.farm, other: t.other + b.other, sqft: t.sqft + b.sqft }), { n: 0, homes: 0, farm: 0, other: 0, sqft: 0 });
}
