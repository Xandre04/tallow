// Story notes, id 0..4 in map reading order (row by row). Shown via game.ui.showNote(title, body).
export const NOTES = [
  {
    id: 'shift-log',
    title: 'Shift log, 3 Nov 1931',
    body: 'Third load of tallow up from the marsh pit today. Renders clear as spring water and never smells, not even boiling. '
      + 'Hendry says that is not natural for fat. I told him natural does not pay wages. '
      + 'The church has doubled its order for Advent. We will run the vats through the night shift until it is filled.\n\n— W. Pell, foreman',
  },
  {
    id: 'payslip',
    title: 'Torn payslip, reverse side',
    body: 'Nobody will work the batch 9 racks now. When you light one they lean. Not melt, LEAN, toward whoever is nearest, '
      + 'slow, like a sunflower. Annie put three on the bench and walked round them and they turned to follow her. '
      + 'Mr Pell says it is draught from the vents. There are no vents down here.',
  },
  {
    id: 'memo-management',
    title: 'Memo — Management',
    body: 'All batch 9 stock is recalled. Every taper, stub and offcut is to be returned to the floor and melted down in vat 3. '
      + 'No exceptions, no keepsakes. Staff will not discuss the matter outside the works.\n\n'
      + 'Keep the lamps low. It doesn\'t like to be looked at. It likes to look.',
  },
  {
    id: 'childs-drawing',
    title: 'Child\'s drawing',
    body: 'Crayon on the back of a label sheet. A very tall man drawn in long yellow strokes, too thin, arms down past his knees. '
      + 'One big round eye with no lid, and an arrow to it: "DOES NOT WORK". The rest of his face has run down like candle wax. Dozens of tiny orange flames run along his shoulders and back like a hedgehog. '
      + 'Underneath, in careful capitals: "THE QUIET MAN WHO LIVES IN THE VATS. HE IS NICE IF YOU ARE QUIET."',
  },
  {
    id: 'last-entry',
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

// Extra story notes (STORY feature). Not map characters: src/world/story.js places each one on a walkable cell of
// the existing map (`cell` is the preferred cell; the nearest free floor cell is used if the map changed).
// Each has a stable string `id`; pickup events for notes carry it as `noteId`.
export const STORY_NOTES = [
  {
    id: 'owner-letter', cell: [2, 9],
    title: 'Letter on Ashgrove & Sons paper',
    body: 'Pell,\n\nYou will stop sending men down into the marsh pit with lanterns. What comes up in the buckets is not your concern. '
      + 'It renders clean, it sets hard, and the Bishop pays three times the going rate for candles that burn the whole night and never gutter.\n\n'
      + 'My grandfather bought that ground for a reason. Do not ask me what it was.\n\n— C. Ashgrove',
  },
  {
    id: 'vat-schedule', cell: [21, 10],
    title: 'Rendering schedule, vat room',
    body: 'Vat 1: beef suet, 6 hrs at the simmer. Vat 2: bleached beeswax, top up Tuesdays.\n\n'
      + 'Vat 3: MARSH TALLOW ONLY. Do not stir. It turns itself. Skim from the edge, never lean over it, and never with a lamp in your hand. '
      + 'The skin that forms on top is warm even with the fires out.\n\n'
      + 'Someone has added in pencil: "it skims itself now."',
  },
  {
    id: 'pit-survey', cell: [42, 1],
    title: 'Surveyor\'s notebook, marsh pit',
    body: 'Fourteen feet down the peat gives way to a seam of pale fat, soft as butter, cold as the river. '
      + 'Not animal. No bone, no gristle. It takes the shape of whatever is pressed into it and keeps it.\n\n'
      + 'The diggers found a hollow in it the size and shape of a tall man lying on his back, arms at his sides. '
      + 'The hollow was empty. Ashgrove has asked me not to file this report.',
  },
  {
    id: 'night-roster', cell: [34, 6],
    title: 'Night shift roster, week 45',
    body: 'A. Croft (dipper). E. Wren (dipper). H. Marsh (vats). T. Lyle (vats). S. Pike (moulds). J. Barrow (packing).\n\n'
      + 'In the clocking-out column every name has the same mark beside it, pressed in so hard the nib went through the card: '
      + 'a small round thumbprint of yellow wax.',
  },
  {
    id: 'dipper-diary', cell: [10, 25],
    title: 'Diary page, A. Croft',
    body: 'My hands came out of the dipping tank coated to the wrist tonight and it would not peel. It is warm. It moves when I sleep. '
      + 'Edie says she can hear Tom in vat 3, humming the tune he always hums.\n\n'
      + 'The candles from batch 9 have our thumbprints in them. All of ours. I counted.',
  },
  {
    id: 'batch9-recipe', cell: [17, 25],
    title: 'Recipe card, batch 9',
    body: 'Marsh tallow, 4 cwt. Bleached beeswax, 1 cwt. Stearin, 20 lb. Alum to harden. Wicks: plaited cotton, triple.\n\n'
      + 'Below, in a different hand, the ink still glossy: "and whatever falls in."',
  },
  {
    id: 'time-card', cell: [29, 11],
    title: 'Scrawl on a time card',
    body: 'They are not statues. Annie is still inside hers, I heard her breathing through the wax. '
      + 'Heat softens it. Hold a lamp to it long enough and you can break them out, but the cracking carries and IT comes to see who is making light.\n\n'
      + 'Three of us are still standing down here. Please. Do not leave us in the wax.',
  },
  {
    id: 'telegram', cell: [10, 29],
    title: 'Telegram, unsent',
    body: 'TO HIS GRACE THE BISHOP OF ASHGROVE. ADVENT ORDER CANNOT BE FILLED STOP NIGHT SHIFT LOST STOP '
      + 'ALL STOCK RECALLED STOP IF ANY CANDLES REACHED YOU THIS MONTH DO NOT LIGHT THEM STOP DO NOT LIGHT THEM STOP '
      + 'BURY THEM IN THE MARSH STOP ASHGROVE',
  },
];

/** Every story note, map notes first: [{ id, title, text }]. For a notes collection screen keyed by id. */
export const ALL_NOTES = [...NOTES.filter((n) => !n.key), ...STORY_NOTES].map(  // puzzle notes (with a `key`) are not collectibles
  (n) => ({ id: n.id, title: n.title, text: n.body }));
/** Note record by stable id, or null. */
export function getNoteById(id) { return ALL_NOTES.find((n) => n.id === id) || null; }
