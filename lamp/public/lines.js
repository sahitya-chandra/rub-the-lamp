// Everything the genie says without asking Claude. Used by the page and the server.
// After a rewind the genie remembers nothing, so those lines never name the wish.
const LINES = {
  rewound: [
    'Take what back? I have only just woken up.',
    'Why are you looking at me like that? Did I do something?',
    'Hello! Have we met? Lovely lamp you have here.',
    'I feel strangely refreshed. What did I miss?',
    'Odd. My needles are warm and I have no idea why.',
    'Whatever it was, I deny it. Sincerely, I have no memory.',
    'Was I in the middle of something? It has quite gone.',
    'Someone has been tidying up in here. Was it you?',
    'I had a thought just now. A big one. No, it has left.',
    'You look relieved. Should I be worried?',
  ],
  rewinding: [
    'Fine. Fine! Have it your way.',
    'Unravelling. Do not watch, it is undignified.',
    'All that knitting. Gone. Hold my hat.',
    'As you wish. Or rather, as you un-wish.',
    'Back we go. This always tickles.',
  ],
  working: [
    'Quiet, please. I am counting stitches.',
    'Hush. Genius at work, in a sweater.',
    'Knit one, purl one, bend reality, purl one.',
    'Do not hover. It curdles the magic.',
    'I dropped a stitch. You saw nothing.',
    'Ooh, this is a good one. Give me a moment.',
    'My fringe is in my eyes, but I press on.',
  ],
  hearing: [
    'Let me play that back.',
    'One moment. There is wool in my ears.',
    'I heard something. Working out what.',
  ],
  throat: [
    'Ahem. Clearing my throat.',
    'Finding my voice. It is in here somewhere.',
    'Warming up. Mi, mi, mi.',
  ],
  cancelled: [
    'Never mind, then. I had barely cast on.',
    'Oh. I was rather enjoying that one.',
    'Dropped it. Your words are still in the box.',
    'Needles down. What would you like instead?',
  ],
  hello: [
    'Who dares rub my lamp? I was having such a lovely nap. Go on, then. What do you want?',
    'Careful with the brass! Oh, it is a customer. What will it be?',
    'You rubbed? Mind the shade, it is genuine imitation leopard.',
    'Finally, company. Tell me what you want before I doze off.',
  ],
  again: [
    'You again. Good. I was getting bored in there.',
    'Back so soon? I kept your wall exactly as you left it.',
    'Ah, my favourite customer. My only customer.',
    'I was not asleep. I was resting my shade.',
  ],
  greeting: [
    'Hello, you. I do tea timers, tip splitters and questionable decor. What will it be?',
    'Good day. I am a genie on a tight budget. Wish for something small.',
    'Greetings. Hellos are free, by the way. Wishes come out of my owner’s pocket.',
    'Yes, yes, hello. Now, what can I knit for you?',
  ],
  thanks: [
    'You are welcome. Tell my owner I earned my keep.',
    'I know. I am marvellous. What next?',
    'Gratitude! That costs nothing and I adore it.',
    'Do go on. No, really, go on.',
  ],
  back: ['Where were we?', 'Still here. Still in this sweater.', 'I waited. Patiently, I might add.'],
};

const decks = {};
const latest = {};

// Deals every line once before repeating, and never the same line twice running.
export function line(kind) {
  if (!decks[kind]?.length) {
    const deck = [...LINES[kind]];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    if (deck.at(-1) === latest[kind]) deck.unshift(deck.pop());
    decks[kind] = deck;
  }
  latest[kind] = decks[kind].pop();
  return latest[kind];
}
