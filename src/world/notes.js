// Story notes, id 0..4 in map reading order (row by row). Shown via game.ui.showNote(title, body).
export const NOTES = [
  {
    title: 'Shift log, 3 Nov 1931',
    body: 'Third load of tallow up from the marsh pit today. Renders clear as spring water and never smells, not even boiling. '
      + 'Hendry says that is not natural for fat. I told him natural does not pay wages. '
      + 'The church has doubled its order for Advent. We will run the vats through the night shift until it is filled.\n\n— W. Pell, foreman',
  },
  {
    title: 'Torn payslip, reverse side',
    body: 'Nobody will work the batch 9 racks now. When you light one they lean. Not melt, LEAN, toward whoever is nearest, '
      + 'slow, like a sunflower. Annie put three on the bench and walked round them and they turned to follow her. '
      + 'Mr Pell says it is draught from the vents. There are no vents down here.',
  },
  {
    title: 'Memo — Management',
    body: 'All batch 9 stock is recalled. Every taper, stub and offcut is to be returned to the floor and melted down in vat 3. '
      + 'No exceptions, no keepsakes. Staff will not discuss the matter outside the works.\n\n'
      + 'Keep the lamps low. It doesn\'t like to be looked at. It likes to look.',
  },
  {
    title: 'Child\'s drawing',
    body: 'Crayon on the back of a label sheet. A very tall man drawn in long yellow strokes, too thin, arms down past his knees. '
      + 'He has no face, only a smooth oval. Dozens of tiny orange flames run along his shoulders and back like a hedgehog. '
      + 'Underneath, in careful capitals: "THE QUIET MAN WHO LIVES IN THE VATS. HE IS NICE IF YOU ARE QUIET."',
  },
  {
    title: 'Last entry',
    body: 'The night shift went into vat room 3 and did not come out. I have taken the lift fuses and hidden them about the floor '
      + 'so that nobody leaves until it is put back. God forgive me.\n\n'
      + 'If you are reading this: walk soft. Keep your light down. It cannot see, but it knows light. '
      + 'If it hears you, get in a locker and hold your breath.',
  },
  // Puzzle notes (level builder). Not placed on 'N' cells: src/world/level.js finds them by `key` and fills in
  // the per-run values ({CODE}, {ORDER}).
  {
    key: 'cageCode',
    title: 'Maintenance chit',
    body: 'The wire cage in the south store has a new lock. Combination is {CODE}. One of the lift fuses is to stay '
      + 'locked in there, Mr Pell\'s orders. Do not write this down.\n\nYou just did. — R.H.',
  },
  {
    key: 'valveOrder',
    title: 'Scrawl on the tunnel wall',
    body: 'Chalk, gone over again and again in wax:\n\nBOILER VALVES. OPEN IN THIS ORDER: {ORDER}\n\n'
      + 'WRONG ORDER AND THE PIPES HAMMER. IT HEARS THE PIPES.',
  },
];
