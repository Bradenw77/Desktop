// Road access from US Census TIGER roads: does a mapped road touch the parcel (within 25 m)?
//   road  = public road frontage (MTFCC S1100 primary, S1200 secondary, S1400 local street/county road)
//   track = only a private road, driveway or 4WD trail (S1500, S1640, S1740)
//   none  = no mapped road touches it: may be landlocked (would need an easement or a neighbor's road)
import { getJSON } from './arcgis.mjs';

const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';
const PUBLIC = new Set(['S1100', 'S1200', 'S1400']);
const TRACK = new Set(['S1500', 'S1640', 'S1740']);

async function roadsNear(layer, geom) {
  const j = await getJSON(`${TIGER}/${layer}/query`, {
    geometry: JSON.stringify({ ...geom, spatialReference: { wkid: 4326 } }), geometryType: 'esriGeometryPolygon', inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects', distance: '25', units: 'esriSRUnit_Meter',
    outFields: 'NAME,MTFCC', returnGeometry: 'false', f: 'json',
  });
  return (j.features || []).map((f) => ({ name: f.attributes.NAME, mtfcc: f.attributes.MTFCC }));
}

export async function roadAccess(geom) {
  let roads = await roadsNear(8, geom); // local roads, private roads, trails
  if (!roads.some((r) => PUBLIC.has(r.mtfcc))) {
    for (const layer of [6, 2]) roads = roads.concat(await roadsNear(layer, geom).catch(() => [])); // state/US highways
  }
  const pub = roads.filter((r) => PUBLIC.has(r.mtfcc) || /^S1[12]/.test(r.mtfcc || ''));
  const names = [...new Set(pub.map((r) => r.name).filter(Boolean))].slice(0, 3);
  if (pub.length) return { access: 'road', roads: names };
  if (roads.some((r) => TRACK.has(r.mtfcc))) return { access: 'track', roads: [] };
  return { access: 'none', roads: [] };
}
