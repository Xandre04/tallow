// Rough room names for the map, by cell rectangle (inclusive [x0, z0, x1, z1], cells of TILE metres).
// Used by the death screen ("where you died"). Anything not covered is a "Corridor".
import { TILE } from './map.js';

export const REGIONS = [
  { name: 'Changing Room',   rect: [1, 1, 7, 6] },
  { name: 'Vat Hall',        rect: [9, 1, 21, 11] },
  { name: 'Moulding Room',   rect: [23, 1, 31, 11] },
  { name: 'Offices',         rect: [33, 1, 43, 12] },
  { name: 'Wick Room',       rect: [1, 8, 7, 12] },
  { name: 'Upper Corridor',  rect: [1, 13, 43, 14] },
  { name: 'Packing Room',    rect: [1, 16, 7, 19] },
  { name: 'Stock Room',      rect: [9, 16, 15, 25] },
  { name: 'Dye Room',        rect: [17, 16, 23, 19] },
  { name: 'Store Cupboard',  rect: [17, 21, 23, 25] },
  { name: 'Rendering Floor', rect: [25, 16, 33, 25] },
  { name: 'Pump Room',       rect: [35, 16, 43, 19] },
  { name: 'Cold Store',      rect: [35, 21, 43, 25] },
  { name: 'Wash Room',       rect: [1, 21, 7, 25] },
  { name: 'Lower Corridor',  rect: [1, 26, 43, 27] },
  { name: 'Records Room',    rect: [1, 29, 7, 31] },
  { name: 'Foreman\'s Office', rect: [9, 29, 21, 31] },
  { name: 'Canteen',         rect: [23, 29, 35, 31] },
  { name: 'Lift Landing',    rect: [37, 29, 43, 31] },
  { name: 'Service Tunnel',  rect: [2, 32, 16, 36] },
  { name: 'Boiler House',    rect: [17, 32, 34, 41] },
  { name: 'Boiler Annex',    rect: [35, 37, 40, 39] },
];

/** Room name for a cell. */
export function regionAtCell(cx, cz) {
  for (const r of REGIONS) {
    const [x0, z0, x1, z1] = r.rect;
    if (cx >= x0 && cx <= x1 && cz >= z0 && cz <= z1) return r.name;
  }
  return 'Corridor';
}

/** Room name for a world position (metres). */
export const regionAt = (x, z) => regionAtCell(Math.floor(x / TILE), Math.floor(z / TILE));
