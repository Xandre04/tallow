// Level layout for "Ashgrove Chandlery, sub-level". One character = one 3x3 m cell.
// Legend:
//   #  wall (blocks movement + sight)       .  floor
//   P  player start                          E  exit: freight lift (needs all fuses)
//   F  fuse (objective item, 5 total)        B  flashlight battery
//   N  note (story)                          L  locker (hiding spot, blocks movement + sight)
//   C  crate / wax vat (blocks movement, not sight)
//   *  floor with a ceiling lamp             M  monster spawn
//   w  patrol waypoint (floor)
// Boiler room (rows 32+, added by the level update; every older cell kept its coordinates):
//   O  boiler / furnace (blocks movement)    V  steam valve on the wall behind this floor cell (puzzle)
//   G  rolling shutter (blocks until the valve puzzle is solved)
//   S  wax press save point (blocks movement)
// F and B mark the default spots only: src/world/layout.js moves fuses and batteries between candidate cells each run.
export const MAP_ROWS = [
  '#############################################',
  '#.......#.............#.........#...........#',
  '#..N....#..*.......*..#....*....#...........#',
  '#...P...#..w..........#.........#.....F.....#',
  '#...*...#...CC...CC...#....w....#.....w.....#',
  '#.......#...CC...CC...#.........####.########',
  '#L......#.............#L........#...........#',
  '###.#####.....B.......###.#######...*.....L.#',
  '#.......#......F......#.........#...N.......#',
  '#.......#...CC...CC...#....B....####.########',
  '#...*...#...CC...CC...#....*....#...........#',
  '#...w...#..*.......*..#.........#.....*.....#',
  '#L......####.#######.##.......L.#.....w.....#',
  '#...........w..........................*...##',
  '#.....*...........*.......w...*............S#',
  '####.#######.##########.####.##########.#####',
  '#.......#.......#.......#.........#.........#',
  '#...F...#...*...#...*...#...C.C...#....*....#',
  '#.......#...w...#.......#....*....#....w....#',
  '#...*...#.......#.....L.#...C.C...#.L.....B.#',
  '#...N...#...L...##.######.........###.#######',
  '##.######.......#.......#....w....#.........#',
  '#.......#.......#...F...#....M....#....*....#',
  '#...*...#####.###.......#.........#....N....#',
  '#L..w...#.......#...*...#.........#.........#',
  '#.......#...*...#...w...####.######.........#',
  '#...........................................#',
  '#....B....*.........*.....w...*.......*.....#',
  '####.###########.############.#####.###.#####',
  '#.......#.............#.............#.......#',
  '#...*...#....*....w...#.............#...E...#',
  '#...N...#.......L.....#......*......#...*...#',
  '############.#################.##############',
  '############.#################.##############',
  '############.####L.V..V..V..V......##########',
  '##S....*........#......*...........##########',
  '##L..B....w.......w.............w..##########',
  '#################...OO....OO.......#.F...####',
  '#################...OO....OO.......G..*..####',
  '#################..................#.....####',
  '#################.*.....w......*...##########',
  '#################.................L##########',
  '#############################################',
];
export const TILE = 3;          // metres per cell
export const WALL_HEIGHT = 3.2; // metres

// Floor surfaces (look + footstep sound). Inclusive cell rectangles [x0, z0, x1, z1]; anything else is 'tile'.
// A cell inside a wax puddle sounds 'wet' (decided by the world at runtime).
export const FLOOR_ZONES = [
  { type: 'concrete', rect: [1, 13, 43, 14] },   // upper cross corridor
  { type: 'concrete', rect: [1, 26, 43, 27] },   // lower cross corridor
  { type: 'metal',    rect: [35, 16, 43, 19] },  // pump room
  { type: 'metal',    rect: [37, 29, 43, 31] },  // freight lift landing
  { type: 'wood',     rect: [1, 16, 7, 19] },    // packing room
  { type: 'wood',     rect: [9, 16, 15, 25] },   // stock room
  { type: 'concrete', rect: [2, 33, 16, 36] },   // service tunnel
  { type: 'metal',    rect: [17, 34, 34, 41] },  // boiler room (grating)
  { type: 'metal',    rect: [35, 37, 40, 39] },  // boiler annex behind the shutter
];
