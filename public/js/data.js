// Static game content: tuning constants, assets, creditors, skills, perks, headlines.

export const TICK_MS = 400;          // real ms per market tick at 1x speed
export const TICKS_PER_DAY = 60;     // ~24s per in-game day at 1x
export const WEEK_DAYS = 7;
export const HISTORY_LEN = 300;      // ticks of price history kept per asset

// kind: stock | crypto | meme. Only memes can rug. `act` = first act the asset trades in.
export const ASSETS = [
  { sym: 'SLOP', sector: 'industrial',    name: 'SlopCorp Industries',     kind: 'stock',  price: 42.0,     vol: 0.006, drift: 0.00015, act: 1 },
  { sym: 'GRUG', sector: 'tech',    name: 'Grug Brain Holdings',     kind: 'stock',  price: 13.37,    vol: 0.010, drift: 0.0001,  act: 1 },
  { sym: 'BAGS', sector: 'finance',    name: 'BagHolder Bank',          kind: 'stock',  price: 88.0,     vol: 0.007, drift: -0.0001, act: 1 },
  { sym: 'HODL', sector: 'crypto',    name: 'HodlCoin',                kind: 'crypto', price: 310.0,    vol: 0.016, drift: 0.0002,  act: 1 },
  { sym: 'MOONPUP', sector: 'meme', name: 'MoonPup Inu',             kind: 'meme',   price: 0.0042,   vol: 0.030, drift: 0,       act: 1 },
  { sym: 'NVDUH', sector: 'tech',   name: 'NVDuh Chips',             kind: 'stock',  price: 900.0,    vol: 0.012, drift: 0.0003,  act: 2 },
  { sym: 'RUGG', sector: 'meme',    name: 'Rug Protocol',            kind: 'meme',   price: 1.20,     vol: 0.040, drift: 0,       act: 2 },
  { sym: 'CHAD', sector: 'crypto',    name: 'GigaChad Token',          kind: 'crypto', price: 69.0,     vol: 0.022, drift: 0.0002,  act: 3 },
  { sym: 'COPE', sector: 'meme',    name: 'CopeFi',                  kind: 'meme',   price: 0.42,     vol: 0.050, drift: 0,       act: 3 },
  { sym: 'AIAI', sector: 'tech',    name: 'AI-AI Agentic Synergy',   kind: 'stock',  price: 2500.0,   vol: 0.020, drift: 0.0004,  act: 4 },
  { sym: 'YOLO', sector: 'crypto',    name: 'YOLO Perpetual Index',    kind: 'crypto', price: 7.77,     vol: 0.035, drift: 0,       act: 4 },
  { sym: 'VOID', sector: 'meme',    name: 'The Void (Literally)',    kind: 'meme',   price: 0.0000666,vol: 0.070, drift: 0,       act: 5 },
];

// Each act is a new creditor. `loan` is cash they hand you on arrival (act 1 = starting cash).
export const ACTS = [
  { creditor: 'Uncle Sal', title: "Uncle Sal's Pawn & Loan", face: '🤌', debt: 10_000, loan: 1_000, rate: 0.010, due: 0.08,
    threat: 'Sal breaks one of your fingers. "Nothing personal."',
    intro: 'You owe Uncle Sal $10,000 from a "sure thing" at the dog track. He gave you $1,000 more to "win it back". Pay him every week. He is counting your fingers.' },
  { creditor: 'The Twins', title: 'Twin Dragons Microfinance', face: '🐉', debt: 80_000, loan: 12_000, rate: 0.012, due: 0.10,
    threat: 'The Twins repossess your left shoe. And the foot in it, almost.',
    intro: 'Sal is paid! On the way out, two identical men hand you a contract you do not remember signing. You now owe the Twins $80,000. They lent you $12,000 for "operating costs".' },
  { creditor: 'MegaBank', title: 'MegaBank Predatory Lending Div.', face: '🏦', debt: 750_000, loan: 90_000, rate: 0.010, due: 0.08,
    threat: 'MegaBank adds a "vibes fee" and repossesses your credit score.',
    intro: 'You are now "high net worth" (on paper). MegaBank offers you a $750,000 credit line, of which you receive $90,000. The rest is fees.' },
  { creditor: 'The Syndicate', title: 'The Syndicate of Unregistered Securities', face: '🕴️', debt: 8_000_000, loan: 1_000_000, rate: 0.015, due: 0.10,
    threat: 'A man in sunglasses stands very close to you for an uncomfortable amount of time.',
    intro: 'MegaBank sold your debt to a group of men who only communicate via encrypted fax. You owe them $8,000,000.' },
  { creditor: 'The Central Bank', title: 'The Central Bank (Personally)', face: '🏛️', debt: 120_000_000, loan: 15_000_000, rate: 0.008, due: 0.08,
    threat: 'The Central Bank prints a little more money just to spite you.',
    intro: 'You are now systemically important. The Central Bank itself lends to you. You owe $120,000,000. Clear this and you win capitalism.' },
];

export const SECTOR_NAMES = { industrial: 'Industrial', tech: 'Tech', finance: 'Finance', crypto: 'Crypto', meme: 'Meme' };

export const LEVERAGE_STEPS = [1, 2, 5, 10, 25];
export const FEE_STEPS = [0.01, 0.006, 0.003, 0];

// Skill tree. `ranks[i]` describes the effect after buying rank i+1; `cost[i]` is the price of that rank.
export const SKILLS = [
  // ---- DEGEN ----
  { id: 'leverage', branch: 'Degen', icon: '🎰', name: 'Leverage',
    ranks: ['Trade at 2x', 'Trade at 5x', 'Trade at 10x', 'Trade at 25x. Your accountant has fled.'], cost: [1, 2, 2, 3] },
  { id: 'short', branch: 'Degen', icon: '🐻', name: 'Short Selling', req: { leverage: 1 },
    ranks: ['Bet against things. Profit from the suffering of others.'], cost: [2] },
  { id: 'fees', branch: 'Degen', icon: '🤝', name: 'Broker Buddy',
    ranks: ['Trade fee 1% → 0.6%', 'Trade fee 0.3%', 'Zero fees. Your broker owes YOU now.'], cost: [1, 1, 2] },
  { id: 'seatbelt', branch: 'Degen', icon: '🪢', name: 'Seatbelt', req: { leverage: 2 },
    ranks: ['Positions bail out at -60% instead of getting liquidated to zero.'], cost: [2] },
  // ---- INTEL ----
  { id: 'insider', branch: 'Intel', icon: '👂', name: 'Insider Whispers',
    ranks: ['Hear rumors ~3s before they hit. Some are fake.', 'Rumors get a reliability label, ~6s early.', 'Rumors show an exact confidence %, ~10s early. Totally legal.'], cost: [2, 2, 3] },
  { id: 'chartist', branch: 'Intel', icon: '🔮', name: 'Chart Astrology',
    ranks: ['Moving average on the chart + momentum arrows on the market list.'], cost: [1] },
  { id: 'rugdar', branch: 'Intel', icon: '📡', name: 'Rug-dar', req: { insider: 1 },
    ranks: ['Always warned ~10s before a memecoin rug pull.'], cost: [2] },
  // ---- HUSTLE ----
  { id: 'shill', branch: 'Hustle', icon: '📣', name: 'Shill Army',
    ranks: ['Once per day, pump any asset (25% chance it backfires).', 'Twice per day, 15% backfire.'], cost: [2, 2] },
  { id: 'charm', branch: 'Hustle', icon: '😏', name: 'Silver Tongue',
    ranks: ['Debt interest -20%', 'Debt interest -40%', 'Debt interest -60%'], cost: [1, 1, 2] },
  { id: 'extension', branch: 'Hustle', icon: '🗓️', name: '"I Get Paid Friday"',
    ranks: ['Once per week, push the deadline back 2 days.'], cost: [2] },
  { id: 'sidehustle', branch: 'Hustle', icon: '🛵', name: 'Side Hustle',
    ranks: ['Earn a little cash every day (delivery app)', 'Earn more (dropshipping)', 'Earn a lot (selling courses about trading)'], cost: [1, 1, 2] },
  { id: 'luck', branch: 'Hustle', icon: '🧦', name: 'Lucky Socks',
    ranks: ['Slightly better casino odds', 'Better casino odds', 'Best odds you can legally get. The house still wins.'], cost: [1, 1, 1] },
];

// Permanent perks bought with Legacy between runs.
export const PERKS = [
  { id: 'trustfund',   icon: '💼', name: 'Trust Fund',         max: 5, cost: r => 3 + r * 3, desc: '+$400 starting cash per rank' },
  { id: 'connections', icon: '📇', name: 'Connections',        max: 3, cost: r => 5 + r * 5, desc: '+1 starting skill point per rank' },
  { id: 'thickskull',  icon: '🪖', name: 'Thick Skull',        max: 2, cost: r => 10 + r * 10, desc: '+1 strike allowed before game over' },
  { id: 'mentor',      icon: '🧙', name: 'Degenerate Mentor',  max: 3, cost: r => 4 + r * 4, desc: '+20% XP per rank' },
  { id: 'headstart',   icon: '🦾', name: 'Muscle Memory',      max: 1, cost: () => 8, desc: 'Start every run with Leverage I' },
];

// One-time sellables. `value` is a fraction of the current act's debt scale (debt / 10,000 × $1,000).
export const PAWNABLES = [
  { id: 'ring',    icon: '💍', name: "Grandma's ring", value: 0.5, flavor: 'She would have wanted this. Probably.' },
  { id: 'car',     icon: '🚗', name: 'Your car',       value: 1.2, flavor: 'You can take the bus. You love the bus.' },
  { id: 'kidney',  icon: '🫘', name: 'A kidney',       value: 3.0, flavor: 'You have a spare. Had.' },
  { id: 'dignity', icon: '🎭', name: 'Your dignity',   value: 0,   flavor: 'Worth $0. Gives 80 XP for some reason.' },
];

export const HEADLINES = {
  pump: [
    '{name} CEO spotted buying a third yacht. Analysts: "bullish".',
    'Influencer with 41 followers calls ${sym} "generational".',
    '{name} announces they are "exploring blockchain AI synergies".',
    'Leaked memo: {name} has "a really good feeling" about next quarter.',
    'A dog walked across a keyboard and bought 10,000 ${sym}. Others follow.',
    '{name} added to the "Stocks My Uncle Likes" index.',
    'Reddit thread "${sym} to the moon??" reaches 3 upvotes.',
  ],
  dump: [
    '{name} CFO seen googling "how to delete spreadsheet history".',
    '{name} recalls 2 million units of "the product".',
    'Short-seller report: {name} is "mostly vibes".',
    '${sym} whale wallet starts moving funds "just to check something".',
    '{name} CEO tweets "lol" then deletes account.',
    'Regulators "looking into" {name}. They found a lot.',
  ],
  moon: [
    '🚀 Famous billionaire changes profile picture to ${sym} logo.',
    '🚀 {name} accidentally announces 1000:1 stock split, then a 1:1000 merge, nobody understands, price explodes.',
    '🚀 ${sym} becomes official currency of a small, confused island nation.',
  ],
  rug: [
    '💀 {name} devs "taking a short break". Discord deleted. Website now sells shoes.',
    '💀 ${sym} liquidity pool found to contain one (1) sandwich.',
    '💀 {name} founder posts "gm" from an undisclosed tropical location.',
  ],
  sectorUp: [
    '{sector} stocks rally after analysts "did the math, loosely".',
    'Money floods into {sector}. Nobody can say why.',
    '{sector} gets a glowing report from a guy on a podcast.',
  ],
  sectorDown: [
    '{sector} wobbles as a major player "pivots to something else".',
    'Whispers of a {sector} bubble. Everyone checks their portfolio, then pretends not to.',
    '{sector} hit by an audit nobody saw coming. Except the auditors.',
  ],
  fizzle: [
    'The {name} rumor turned out to be nothing. Traders pretend they knew.',
    'Whatever was supposed to happen to ${sym} did not. Markets shrug.',
    'Source behind the {name} story admits he "just heard it somewhere".',
  ],
  marketUp: [
    'Central Bank governor sneezes, markets read it as rate cut.',
    'Economists agree everything is fine, actually.',
    'Retail investors receive stimulus checks, immediately YOLO.',
  ],
  marketDown: [
    'Market-wide panic after someone says "recession" out loud.',
    'Bond yields do a scary thing. Nobody knows what it means.',
    'Massive sell-off triggered by a typo in a press release.',
  ],
  noise: [
    'Local man explains crypto to his cat. Cat unimpressed.',
    'Study finds 94% of traders "just had a hunch".',
    'Financial guru reveals secret: "buy low, sell high". Course costs $2,999.',
    'Analysts predict prices will go up, down, or stay the same.',
    'Breaking: nothing happened. Markets react anyway.',
  ],
};
