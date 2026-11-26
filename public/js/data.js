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
  { sym: 'YOLO', sector: 'crypto',    name: 'YOLO Perpetual Index',    kind: 'crypto', price: 7.77,     vol: 0.028, drift: 0,       act: 4 },
  { sym: 'VOID', sector: 'meme',    name: 'The Void (Literally)',    kind: 'meme',   price: 0.0000666,vol: 0.048, drift: 0,       act: 5 },
];

// Each act is a new creditor. `loan` is cash they hand you on arrival (act 1 = starting cash).
// `passive` is an act-wide rule that stays active for the entire act (not just the boss week).
export const ACTS = [
  { creditor: 'Uncle Sal', title: "Uncle Sal's Pawn & Loan", face: '🤌', debt: 10_000, loan: 1_250, rate: 0.0086, due: 0.086,
    passive: { name: 'Neighborhood Vig', desc: 'Standard terms. No tricks—just do not miss Sunday.' },
    threat: 'Sal breaks one of your fingers. "Nothing personal."',
    intro: 'You owe Uncle Sal $10,000 from a "sure thing" at the dog track. He gave you $1,250 more to "win it back". Pay him every week. He is counting your fingers.' },
  { creditor: 'The Twins', title: 'Twin Dragons Microfinance', face: '🐉', debt: 120_000, loan: 4_000, rate: 0.016, due: 0.160,
    passive: { name: 'Twin Volatility', desc: 'Markets are 15% more volatile all act. Both Twins like action.', volMul: 1.15 },
    threat: 'The Twins repossess your left shoe. And the foot in it, almost.',
    intro: 'Sal is paid! On the way out, two identical men hand you a contract you do not remember signing. You now owe the Twins $120,000. They lent you $4,000 for "operating costs".' },
  { creditor: 'MegaBank', title: 'MegaBank Predatory Lending Div.', face: '🏦', debt: 750_000, loan: 95_000, rate: 0.0085, due: 0.085,
    passive: { name: 'Idle Cash Fee', desc: 'MegaBank skims a 1% daily "account maintenance fee" from uninvested cash.', cashFee: 0.01 },
    threat: 'MegaBank adds a "vibes fee" and repossesses your credit score.',
    intro: 'You are now "high net worth" (on paper). MegaBank offers you a $750,000 credit line, of which you receive $95,000. The rest is fees.' },
  { creditor: 'The Syndicate', title: 'The Syndicate of Unregistered Securities', face: '🕴️', debt: 7_000_000, loan: 950_000, rate: 0.0085, due: 0.085,
    passive: { name: 'Disinformation Desk', desc: 'Rumors are 15% more likely to be fake all act. Watch your sources.', fakeAdd: 0.15 },
    threat: 'A man in sunglasses stands very close to you for an uncomfortable amount of time.',
    intro: 'MegaBank sold your debt to a group of men who only communicate via encrypted fax. You owe them $7,000,000. They wired $950,000 as a "courtesy".' },
  { creditor: 'The Central Bank', title: 'The Central Bank (Personally)', face: '🏛️', debt: 100_000_000, loan: 15_000_000, rate: 0.009, due: 0.090,
    passive: { name: 'Monetary Whiplash', desc: 'Volatility is +20% and market moods shift twice as fast all act.', volMul: 1.2, moodSpeed: 2 },
    threat: 'The Central Bank prints a little more money just to spite you.',
    intro: 'You are now systemically important. The Central Bank itself lends to you. You owe $100,000,000. Clear this and you win capitalism.' },
];

export const SECTOR_NAMES = { industrial: 'Industrial', tech: 'Tech', finance: 'Finance', crypto: 'Crypto', meme: 'Meme' };

export const LEVERAGE_STEPS = [1, 2, 5, 10, 25];
export const FEE_STEPS = [0.01, 0.007, 0.0045, 0.0025];

// Skill tree. `ranks[i]` describes the effect after buying rank i+1; `cost[i]` is the price of that rank.
// `minAct` gates the whole skill; `rankAct[i]` gates rank i+1 to a minimum act so power unlocks gradually.
export const SKILLS = [
  // ---- DEGEN ----
  { id: 'leverage', branch: 'Degen', icon: '🎰', name: 'Leverage', tags: ['leverage'], rankAct: [1, 1, 2, 3],
    ranks: ['Trade at 2x', 'Trade at 5x', 'Trade at 10x', 'Trade at 25x. Your accountant has fled.'], cost: [1, 2, 2, 3] },
  { id: 'fees', branch: 'Degen', icon: '🤝', name: 'Broker Buddy', tags: ['fees', 'profit'], rankAct: [1, 2, 3],
    ranks: ['Trade fee 1% → 0.7%', 'Trade fee 0.45%', 'Trade fee 0.25%. Best rate in the alley.'], cost: [1, 1, 2] },
  { id: 'short', branch: 'Degen', icon: '🐻', name: 'Short Selling', tags: ['short'], minAct: 1, req: { leverage: 1 },
    ranks: ['Bet against things. Profit from the suffering of others.'], cost: [1] },
  { id: 'seatbelt', branch: 'Degen', icon: '🪢', name: 'Seatbelt', tags: ['defense', 'leverage'], minAct: 1, req: { leverage: 1 },
    ranks: ['Positions bail out at -60% instead of getting liquidated to zero.'], cost: [1] },
  // ---- INTEL ----
  { id: 'chartist', branch: 'Intel', icon: '🔮', name: 'Chart Astrology', tags: ['intel'],
    ranks: ['Moving average on the chart + momentum arrows on the market list.'], cost: [1] },
  { id: 'insider', branch: 'Intel', icon: '👂', name: 'Insider Whispers', tags: ['intel'], req: { chartist: 1 }, rankAct: [1, 2, 3],
    ranks: [
      'Hear rumors ~6.4s early (+10t over public chatter) + reveal sector spillover targets.',
      '~9.6s early (+18t) + reliability badge & direction (BULL / BEAR / RUG).',
      '~12.8s early (+26t) + exact confidence % & fake/real tilt. Totally legal.',
    ], cost: [2, 2, 3] },
  { id: 'rugdar', branch: 'Intel', icon: '📡', name: 'Rug-dar', tags: ['intel', 'defense'], minAct: 3, req: { insider: 2 },
    ranks: ['Always warned 25+ ticks (~10s) before a memecoin rug pull.'], cost: [2] },
  // ---- HUSTLE ----
  { id: 'sidehustle', branch: 'Hustle', icon: '🛵', name: 'Side Hustle', tags: ['cash'], rankAct: [1, 2, 3],
    ranks: ['Earn a little cash every day (delivery app)', 'Earn more (dropshipping)', 'Earn a steady cushion (selling courses about trading)'], cost: [1, 1, 2] },
  { id: 'charm', branch: 'Hustle', icon: '😏', name: 'Silver Tongue', tags: ['debt'], rankAct: [1, 2, 3],
    ranks: ['Debt interest -12%', 'Debt interest -24%', 'Debt interest -36%'], cost: [1, 1, 2] },
  { id: 'luck', branch: 'Hustle', icon: '🧦', name: 'Lucky Socks', tags: ['casino'], req: { sidehustle: 1 }, rankAct: [1, 2, 3],
    ranks: ['Better casino odds, 1 free House Spin/day, +50% casino XP.', 'Better casino odds, bigger House Spin/day, 2x casino XP.', 'Best legal odds, big daily House Spin, 3x casino XP. The house still wins.'], cost: [1, 1, 1] },
  { id: 'extension', branch: 'Hustle', icon: '🗓️', name: '"I Get Paid Friday"', tags: ['debt'], minAct: 2, req: { charm: 1 },
    ranks: ['Once per week, push the deadline back 2 days.'], cost: [2] },
  { id: 'shill', branch: 'Hustle', icon: '📣', name: 'Shill Army', tags: ['shill'], req: { sidehustle: 1 }, rankAct: [1, 2],
    ranks: ['Once per day, pump any asset (25% chance it backfires).', 'Twice per day, 15% backfire.'], cost: [1, 2] },
];

// Permanent perks bought with Legacy between runs.
export const PERKS = [
  { id: 'trustfund',   icon: '💼', name: 'Trust Fund',         max: 4, cost: r => 4 + r * 4, desc: '+$250 starting cash per rank' },
  { id: 'connections', icon: '📇', name: 'Connections',        max: 2, cost: r => 6 + r * 6, desc: '+1 starting skill point per rank' },
  { id: 'thickskull',  icon: '🪖', name: 'Thick Skull',        max: 1, cost: () => 14,       desc: '+1 strike allowed before game over' },
  { id: 'mentor',      icon: '🧙', name: 'Degenerate Mentor',  max: 3, cost: r => 5 + r * 5, desc: '+15% XP per rank' },
  { id: 'headstart',   icon: '🦾', name: 'Muscle Memory',      max: 1, cost: () => 10,       desc: 'Start every run with Leverage I' },
];

// One-time sellables (persist across acts unless bought back). `value` is a fraction of the current act's debt scale (debt / 10,000 × $1,000).
export const PAWNABLES = [
  {
    id: 'ring', icon: '💍', name: "Grandma's ring", value: 0.5,
    flavor: 'She would have wanted this. Probably.',
    curse: '+10% daily debt interest & -10% casino luck (-25% House Spin)',
  },
  {
    id: 'car', icon: '🚗', name: 'Your car', value: 1.2,
    flavor: 'You can take the bus. You love the bus.',
    curse: 'Halves daily Side Hustle income (×0.5)',
  },
  {
    id: 'kidney', icon: '🫘', name: 'A kidney', value: 3.0,
    flavor: 'You have a spare. Had.',
    curse: '-1 max strike (min 1) until bought back',
  },
  {
    id: 'dignity', icon: '🎭', name: 'Your dignity', value: 0,
    flavor: 'Worth $0. Grants +60 XP & "Shameless".',
    passive: 'Shameless: +1 shill/day & -10% payday loan vig',
  },
];

export const SHAMELESS_LINES = [
  'You already sold your dignity. Honestly, I respect the efficiency.',
  'No shame, no problem. My kind of borrower.',
  'You walked in here without a shred of pride. Pull up a chair.',
  'Dignity is bad for ROI anyway. Ask about our payday rates.',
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

// =====================================================================
// Creditor voices: one set of lines per act (same order as ACTS).
// Keys: paid (you paid in full by the deadline), collected (they took it from your wallet), strike,
// warn (the day before the deadline, {due} = what you still owe), idle (flavor in the Loan Shark screen).
// =====================================================================
export const VOICES = [
  { // Uncle Sal
    paid: ['You paid on time. I like you. I like you the way I like my fingers: all ten.', 'Good kid. Go eat a sandwich. You look thin.'],
    collected: ['I took it from your wallet myself. You\'re welcome.', 'Saved you the trouble of handing it over. Same result.'],
    strike: ['Sal sends his cousin. The cousin has a bat. The bat is named Kevin.', 'Sal: "Don\'t make me do the voice."'],
    warn: ['Sal: "Tomorrow, kid. I\'m bringing {due} worth of patience. It\'s running out."', 'Text from Sal: "tmrw. {due}. dont forget. or do. i like a challenge"'],
    idle: ['Nice place you got here. Be a shame if it got foreclosed.', 'I believe in you. Financially. Conditionally.', 'Interest is just love with a percentage.', 'My guy says you were at the casino again. Explain.'],
  },
  { // The Twins
    paid: ['LEFT TWIN: "Paid." RIGHT TWIN: "On time." BOTH: "Suspicious."', 'RIGHT TWIN: "We like you." LEFT TWIN: "We like you more than the last guy." RIGHT TWIN: "He is still looking for his shoe."'],
    collected: ['LEFT TWIN: "We helped ourselves." RIGHT TWIN: "To your wallet." LEFT TWIN: "It was open."', 'RIGHT TWIN: "Automatic withdrawal." LEFT TWIN: "You signed." RIGHT TWIN: "Page 41."'],
    strike: ['LEFT TWIN: "We are disappointed." RIGHT TWIN: "We are also taking your left shoe."', 'RIGHT TWIN: "Nothing personal." LEFT TWIN: "It is a little personal."'],
    warn: ['LEFT TWIN: "Tomorrow." RIGHT TWIN: "{due}." BOTH: "Smile."', 'RIGHT TWIN: "A reminder." LEFT TWIN: "A friendly one." RIGHT TWIN: "{due}. Tomorrow."'],
    idle: ['LEFT TWIN: "We are very proud of you." RIGHT TWIN: "Financially."', 'RIGHT TWIN: "We have the same face." LEFT TWIN: "We have the same terms."', 'LEFT TWIN: "Do you want tea?" RIGHT TWIN: "It is not free."'],
  },
  { // MegaBank
    paid: ['RE: Your Payment. Thank you for choosing MegaBank. You have been enrolled in 3 premium services.', 'Congratulations! Your on-time payment qualifies you for a "Valued Customer" email footer.'],
    collected: ['NOTICE: We have "proactively debited" your account. A processing fee has been added to the processing fee.', 'RE: RE: Funds Collected. Your satisfaction is not guaranteed. Our satisfaction is.'],
    strike: ['FINAL NOTICE (3 of 3 of 9): Your account is in "elevated vibes risk". A late fee has been applied.', 'URGENT: We regret to inform you that regret is now a billable service.'],
    warn: ['REMINDER: {due} is due tomorrow. Click here to pay. Click here to learn about paying. Click here.', 'Subject: Action Required (not optional). {due} due tomorrow. Warm regards, Compliance.'],
    idle: ['Your call is important to us. Please hold. The hold fee is $9.99.', 'We value your feedback. We have deleted your feedback.', 'MegaBank: because you have nowhere else to go.'],
  },
  { // The Syndicate
    paid: ['FAX #4471: PAYMENT RECEIVED. THE MEN IN SUNGLASSES ARE PLEASED. NO FURTHER ACTION.', 'FAX #4472: GOOD. YOU MAY KEEP YOUR KNEECAPS FOR ANOTHER WEEK.'],
    collected: ['FAX #4473: WE HAVE RECOVERED {due}. THE FAX MACHINE SIGHS WITH RELIEF.', 'FAX #4474: A MAN WAS IN YOUR APARTMENT. HE TOOK ONLY WHAT WAS OURS.'],
    strike: ['FAX #4475: YOU HAVE FAILED TO PAY. A MAN IS STANDING VERY CLOSE TO YOU NOW. DO NOT TURN AROUND.', 'FAX #4476: WE ARE NOT ANGRY. WE DO NOT HAVE THAT FEATURE. WE HAVE OTHER FEATURES.'],
    warn: ['FAX #4477: TOMORROW. {due}. SUNGLASSES WILL ATTEND.', 'FAX #4478: A REMINDER FROM PEOPLE WHO DO NOT SEND REMINDERS. {due}. TOMORROW.'],
    idle: ['FAX #4400: WE HAVE BEEN WATCHING YOUR TRADES. THEY ARE EMBARRASSING.', 'FAX #4401: THE SYNDICATE DOES NOT HAVE A LOGO. THE SYNDICATE HAS A POINT OF VIEW.', 'FAX #4402: PLEASE STOP REPLYING TO THIS NUMBER.'],
  },
  { // The Central Bank
    paid: ['PRESS RELEASE: The Bank notes with measured satisfaction that you paid. Markets are "reassured".', 'STATEMENT: The Committee has reviewed your payment and found it "adequate, transitory".'],
    collected: ['PRESS RELEASE: The Bank has exercised its right to take your money. This is called "policy".', 'STATEMENT: Funds were collected "in the public interest". The public is us.'],
    strike: ['PRESS RELEASE: You missed a payment. The Bank prints a little more money just to spite you.', 'STATEMENT: The Committee is "monitoring the situation". The situation is you.'],
    warn: ['ADVISORY: {due} falls due tomorrow. The Bank would prefer not to be "forced to act". It would not prefer that.', 'MEMO: Forward guidance on {due}: it is due. Tomorrow. That is the guidance.'],
    idle: ['The Bank is independent. Of everything. Including you.', 'Inflation is "under control". By that we mean we control it.', 'Please direct all complaints to the shredder.'],
  },
];

// =====================================================================
// News personalities. Every rumor has a source, and each source has a track record you can learn.
// `fake` = how often a rumor from them never happens. `types` = event types they report.
// Quote templates: {name} {sym} {sector}. Quotes are shown as the headline.
// =====================================================================
export const SOURCES = {
  chad: {
    icon: '🤳', name: 'Chad Brokerson', bio: 'Crypto influencer. 41k followers, 40.9k bots. Never sells, only "reloads".',
    fake: 0.5, types: ['pump', 'moon'],
    quotes: {
      pump: ['${sym} is about to go PARABOLIC. Not financial advice. Definitely financial advice.', 'Loaded the boat on ${sym}. You are either early or you are exit liquidity. 🚀'],
      moon: ['ONE MILLION by Friday. ${sym}. Screenshot this tweet.', '${sym} is the next 1000x and I will not be taking questions.'],
    },
    fizzle: ['Chad Brokerson deletes his ${sym} tweet. Account now "private".', 'Chad Brokerson was wrong about ${sym}. Chad Brokerson is selling a course about it.'],
  },
  penelope: {
    icon: '🧐', name: 'Dr. Penelope Quant', bio: 'Sell-side analyst. Has a PhD and a spreadsheet. Annoyingly often right.',
    fake: 0.12, types: ['pump', 'dump', 'sectorUp', 'sectorDown'],
    quotes: {
      pump: ['Upgrading {name} to OVERWEIGHT. Price target: "higher".', 'My model, which I built last night, likes ${sym}.'],
      dump: ['Downgrading {name} to SELL. The spreadsheet has turned red.', '{name} fundamentals are, and I say this carefully, a vibe.'],
      sectorUp: ['{sector}: we see upside. Confidence 80%, error bars 100%.'],
      sectorDown: ['{sector} looks stretched. Rubber band analogy attached.'],
    },
    fizzle: ['Dr. Penelope Quant revises the ${sym} note: "Ignore previous note."', 'Dr. Penelope Quant\'s ${sym} call misses. She blames "exogenous vibes".'],
  },
  dave: {
    icon: '🕵️', name: '"Deep Throat" Dave', bio: 'Anonymous insider. His name is Dave and he is on the website.',
    fake: 0.28, types: ['dump', 'rug'],
    quotes: {
      dump: ['My guy at {name} says the books are... interesting. Very interesting.', 'Do not ask how I know. Get out of ${sym}.'],
      rug: ['${sym} devs just moved the liquidity. I said nothing. Goodbye.', 'I know a guy. The guy says ${sym} is toast.'],
    },
    fizzle: ['"Deep Throat" Dave\'s source on ${sym} turns out to be his barber.', 'Dave\'s ${sym} tip fizzles. Dave claims it was "a test".'],
  },
  mike: {
    icon: '🎙️', name: "Big Mike's Money Podcast", bio: 'Three hours a day, zero research. Occasionally lucky.',
    fake: 0.35, types: ['pump', 'dump', 'rug', 'sectorUp', 'sectorDown', 'noise'],
    quotes: {
      pump: ['Big Mike: "I got a feeling about ${sym}. In my gut. Mike\'s gut."', 'Big Mike: "${sym} is a BUY. I own none, but you should."'],
      dump: ['Big Mike: "I\'m hearing {name} is cooked. Just hearing. From a guy."', 'Big Mike: "Sell ${sym}. Or don\'t. Smash that like button."'],
      rug: ['Big Mike: "${sym}? Total rug. I can smell it. I smell it on the show."'],
      sectorUp: ['Big Mike: "{sector} is going to rip. Call it intuition."'],
      sectorDown: ['Big Mike: "{sector} is a house of cards. Sponsored by CardCo."'],
    },
    fizzle: ['Big Mike apologises for the ${sym} call. Then reads an ad for mattresses.', 'Big Mike\'s ${sym} gut feeling "was probably lunch".'],
  },
  dennis: {
    icon: '🐸', name: 'u/DiamondHandsDennis', bio: 'Reddit. All-in on everything since 2021. Has never once been right about timing.',
    fake: 0.55, types: ['pump', 'moon'],
    quotes: {
      pump: ['DD: ${sym} is undervalued. I have a crayon chart. Position: ALL OF IT.', 'Why ${sym} is the play (a thread, 41 parts).'],
      moon: ['${sym} short squeeze incoming. I can feel it in my bones and my margin account.', 'YOLO update: ${sym} to the MOON. Wife\'s boyfriend agrees.'],
    },
    fizzle: ['u/DiamondHandsDennis posts ${sym} loss porn. Gets 40k upvotes.', 'u/DiamondHandsDennis: "${sym} is NOT a rug. I am simply down 94%."'],
  },
  linda: {
    icon: '🏛️', name: 'Linda, Dept. of Reassurance', bio: 'Official spokesperson. Statements are always accurate. Statements are rarely helpful.',
    fake: 0, types: ['marketUp', 'marketDown', 'noise'],
    quotes: {
      marketUp: ['Linda: "The economy is fine. Please stop looking at it."', 'Linda: "Consumer confidence is up. We asked a consumer."'],
      marketDown: ['Linda: "This is a healthy correction. The health is in the correction."', 'Linda: "Nobody panic. We are panicking responsibly."'],
    },
    fizzle: ['Linda: "That was never said."'],
  },
  boss: { icon: '⚠️', name: 'BOSS WEEK', bio: 'A creditor is making their move.', fake: 0, types: [], quotes: {}, fizzle: [] },
};

// =====================================================================
// Run modifiers: one is rolled at the start of every run (the Daily run rolls the same one for everybody).
// Fields: drift, volMul, feeMul, cashMul, xpMul, interestMul, dueMul, weekDays, fakeAdd, typeW,
// startSkills, startSP, strikeAdj, legacyMul, profitTax.
// =====================================================================
export const MODIFIERS = [
  { id: 'bull', icon: '🐂', name: 'Eternal Bull', desc: 'Prices drift up all run. Fees are 35% higher.', drift: 0.0006, feeMul: 1.35 },
  { id: 'bear', icon: '🐻', name: 'Bear Winter', desc: 'Prices drift down all run and you start with Short Selling, but creditors smell blood: interest +30%.', drift: -0.0006, startSkills: { short: 1 }, interestMul: 1.3 },
  { id: 'madness', icon: '🔥', name: 'Margin Madness', desc: 'Start with 2x leverage unlocked, but with 65% of the cash and 30% higher fees.', startSkills: { leverage: 1 }, cashMul: 0.65, feeMul: 1.3 },
  { id: 'meme', icon: '🐕', name: 'Memecoin Summer', desc: 'Rug pulls are 2x and moonshots are 2.5x more common.', typeW: { rug: 2, moon: 2.5 } },
  { id: 'fakenews', icon: '🤥', name: 'Fake News Era', desc: '12% more rumors are fake. You start with Chart Astrology and +1 skill point.', fakeAdd: 0.12, startSkills: { chartist: 1 }, startSP: 1 },
  { id: 'sprint', icon: '⏱️', name: 'Sprint Weeks', desc: 'Weeks are 5 days long. Weekly payments are 12% lower.', weekDays: 5, dueMul: 0.88 },
  { id: 'spoon', icon: '🥄', name: 'Silver Spoon', desc: 'Start with 1.6x the cash. Creditors know: weekly payments are 5% higher, and you earn 15% less XP.', cashMul: 1.6, xpMul: 0.85, dueMul: 1.05 },
  { id: 'tax', icon: '🧾', name: 'Tax Season', desc: 'Volatility is 10% lower, trading fees are 40% lower, and profits are taxed 8%.', volMul: 0.9, feeMul: 0.6, profitTax: 0.08 },
  { id: 'storm', icon: '🌪️', name: 'Volatility Storm', desc: 'Volatility is 35% higher. You earn 50% more XP.', volMul: 1.35, xpMul: 1.5 },
  { id: 'gambler', icon: '🎲', name: 'Legacy Gambler', desc: 'Only 2 strikes (before perks). Legacy earned is 1.5x.', strikeAdj: -1, legacyMul: 1.5 },
];

// =====================================================================
// Trader Archetypes: chosen on the intro screen before Tick 1 (Daily picks one deterministically from the seed).
// =====================================================================
export const ARCHETYPES = [
  {
    id: 'degen',
    icon: '🎰',
    name: 'The Retail Degen',
    tagline: 'High-Leverage Starter',
    startDesc: 'Leverage I (2x) + 1 Second Wind charge',
    perkDesc: '+15% XP from leveraged trades (2x+)',
    flawDesc: '+15% trading fees',
    startSkills: { leverage: 1 },
    startBoons: { secondwind: 1 },
    levXpMul: 1.15,
    feeMul: 1.15,
  },
  {
    id: 'bear',
    icon: '🐻',
    name: 'The Permabear',
    tagline: 'Short-Seller / Crash Profiteer',
    startDesc: 'Short Selling + Crisis Profiteer (×1)',
    perkDesc: 'Shorts cost 25% less in fees',
    flawDesc: 'Long profits taxed 15%',
    startSkills: { short: 1 },
    startBoons: { vulture: 1 },
    shortFeeMul: 0.75,
    longProfitTax: 0.15,
  },
  {
    id: 'whistleblower',
    icon: '🕵️',
    name: 'The Whistleblower',
    tagline: 'Intel & Rumor Specialist',
    startDesc: 'Chart Astrology + Insider Whispers I',
    perkDesc: 'Rumor lead +2s & source reliability unlocked',
    flawDesc: '25% less starting cash',
    startSkills: { chartist: 1, insider: 1 },
    rumorLead: 5,
    sourceIntel: true,
    cashMul: 0.75,
  },
  {
    id: 'influencer',
    icon: '📣',
    name: 'The Finfluencer',
    tagline: 'Market Manipulator / Hustler',
    startDesc: 'Side Hustle I + Shill Army I',
    perkDesc: 'Shill campaigns grant +10 XP & +25% momentum',
    flawDesc: '-1 max strike (min 2)',
    startSkills: { sidehustle: 1, shill: 1 },
    shillXp: 10,
    shillMomMul: 1.25,
    strikeAdj: -1,
  },
  {
    id: 'pitboss',
    icon: '🎲',
    name: 'The Pit Boss',
    tagline: 'Casino + High Roller Gambler',
    startDesc: "Lucky Socks I + Comp'd High Roller (×1)",
    perkDesc: '+50% free House Spin & 2× High Roller charge on casino wins',
    flawDesc: '+10% weekly debt payments',
    startSkills: { luck: 1 },
    startBoons: { highroller: 1 },
    houseSpinMul: 1.5,
    highRollerWinMul: 2,
    dueMul: 1.1,
  },
];

// =====================================================================
// Boss weeks: once per act, when you get close to the end, the creditor makes a scripted move.
// `fx` applies for the week: interestMul, feeMul, volMul, levCap, shortBan.
// `script` entries fire `day` days after the week starts. `target`: stock | crypto | meme | any | prev (same asset as the last one).
// =====================================================================
export const BOSSES = [
  { name: 'The Fix Is In', line: 'Sal: "I got a tip for you, kid. A real one. Would I lie to you? Don\'t answer that."',
    blurb: 'Sal doubles your interest and "gives" you a tip. What goes up on his say-so comes down on his arrest.',
    fx: { interestMul: 2 },
    script: [
      { day: 2, type: 'pump', target: 'stock', hint: 'a stock pumps on Sal\'s tip', text: 'Sal\'s cousin "has a feeling" about {name}. Sal\'s cousin is never wrong. Sal\'s cousin is in prison.' },
      { day: 5, type: 'dump', target: 'prev', hint: 'the same stock collapses', text: 'The fix is exposed. {name} craters as Sal\'s cousin is arrested again.' },
    ] },
  { name: 'Good Cop, Bad Cop', line: 'LEFT TWIN: "We have a surprise." RIGHT TWIN: "It is two surprises." LEFT TWIN: "They disagree."',
    blurb: 'The Twins whipsaw the whole market: up, down, up. Volatility is 30% higher all week.',
    fx: { volMul: 1.3 },
    script: [
      { day: 2, type: 'marketUp', hint: 'the market rallies (good cop)', text: 'GOOD COP: "Everything is wonderful. Buy things."' },
      { day: 4, type: 'marketDown', hint: 'the market dumps (bad cop)', text: 'BAD COP: "Actually, sell everything. Immediately."' },
      { day: 6, type: 'marketUp', hint: 'the market bounces', text: 'Both Twins: "We were never here."' },
    ] },
  { name: 'Fee Hike Quarter', line: 'Subject: Exciting Changes To Your Account (Please Read). We have changed everything.',
    blurb: 'Trading fees are tripled all week, and MegaBank "restructures" two sectors.',
    fx: { feeMul: 3 },
    script: [
      { day: 3, type: 'sectorDown', sector: 'finance', hint: 'Finance stocks fall', text: 'MegaBank "restructures" {sector}. Restructure means "lays off the vibes".' },
      { day: 5, type: 'sectorDown', sector: 'crypto', hint: 'Crypto falls', text: 'MegaBank announces a "crypto handling fee" on all {sector} assets. {sector} reacts poorly.' },
      { day: 6, type: 'marketUp', hint: 'the market bounces', text: 'MegaBank releases a "strong earnings" press release about itself.' },
    ] },
  { name: 'Squeeze Play', line: 'FAX #4499: SHORTING IS NOW A CRIME. HAVE A NICE DAY. ALSO A SQUEEZE.',
    blurb: 'Short selling is banned. Panic on day 1, a crypto squeeze on day 3, a memecoin rug on day 5.',
    fx: { shortBan: true, volMul: 1.2 },
    script: [
      { day: 1, type: 'panic', hint: 'the market panics', text: 'Mood swings to PANIC on a single, very confident fax.' },
      { day: 3, type: 'squeeze', target: 'crypto', hint: 'a crypto asset squeezes up hard', text: '{name} SQUEEZES. Three funds liquidated. One man in sunglasses is smiling.' },
      { day: 5, type: 'rug', target: 'meme', hint: 'a memecoin rugs', text: '💀 {name} liquidity "relocated" by persons unknown. Persons are known.' },
    ] },
  { name: 'Rate Hike', line: 'PRESS RELEASE: The Committee has decided to be "data dependent". The data is you.',
    blurb: 'Interest is 2.5x all week, leverage is capped at 5x, and two rate hikes hit the market.',
    fx: { interestMul: 2.5, levCap: 5 },
    script: [
      { day: 2, type: 'marketDown', hint: 'the market falls (hike #1)', text: 'RATE HIKE #1. The Bank calls it "a pause in the cut". Markets call it a mugging.' },
      { day: 4, type: 'marketDown', hint: 'the market falls again (hike #2)', text: 'RATE HIKE #2. "Transitory", says the Bank. The Bank is the transit.' },
      { day: 6, type: 'marketUp', hint: 'relief rally', text: 'The Bank "pauses". Markets weep with gratitude and buy everything.' },
    ] },
];

// =====================================================================
// Boons: pick 1 of 3 after each payment. They last for the run and stack up to `max`.
// `minAct` gates stronger boons to later acts; `req` requires a skill so boons enhance rather than bypass the tree.
// =====================================================================
export const BOONS = [
  // common
  { id: 'windfall', rarity: 'common', max: 99, tags: ['cash'], icon: '💵', name: 'Found Money', desc: 'Instantly gain cash, about half a week of payments.' },
  { id: 'freeday', rarity: 'common', max: 1, tags: ['fees', 'cash'], icon: '🆓', name: 'Comp Account', desc: 'The first trade you open each day has no fee.' },
  { id: 'xpboost', rarity: 'common', max: 3, tags: ['xp'], icon: '🎓', name: 'Hustle Culture', desc: '+20% XP per stack.' },
  { id: 'tipster', rarity: 'common', max: 2, req: { insider: 1 }, tags: ['intel'], icon: '👂', name: 'Tip Line', desc: 'Insider Whispers show ~3s earlier per stack.' },
  { id: 'gig', rarity: 'common', max: 2, tags: ['cash'], icon: '🛵', name: 'Gig Economy', desc: 'Earn a little extra cash every day (stacks with Side Hustle).' },
  { id: 'factcheck', rarity: 'common', max: 2, tags: ['intel'], icon: '🧐', name: 'Fact Checker', desc: '10% fewer rumors are fake, per stack.' },
  { id: 'botfarm', rarity: 'common', max: 2, req: { shill: 1 }, tags: ['shill'], icon: '🤖', name: 'Bot Farm', desc: '+1 shill per day per stack.' },
  { id: 'taxwriteoff', rarity: 'common', max: 2, tags: ['debt', 'xp'], icon: '🧾', name: 'Loss Harvester', desc: 'Losing trades and casino losses grant bonus XP and shave 5% of the loss off your debt per stack.' },
  // uncommon
  { id: 'trailing', rarity: 'uncommon', max: 1, minAct: 1, tags: ['defense', 'profit'], icon: '🛑', name: 'Trailing Stop Tattoo', desc: 'A position that is up 50%+ closes itself if it falls 25% from its peak.' },
  { id: 'accountant', rarity: 'uncommon', max: 2, tags: ['debt'], icon: '📒', name: 'Creative Accounting', desc: 'Debt interest -15% per stack.' },
  { id: 'lowdue', rarity: 'uncommon', max: 2, tags: ['debt'], icon: '🧾', name: 'Payment Plan', desc: 'Weekly payments are 10% smaller per stack.' },
  { id: 'haircut', rarity: 'uncommon', max: 99, tags: ['debt'], icon: '✂️', name: 'Debt Haircut', desc: 'Instantly wipe 6% of your debt.' },
  { id: 'carry', rarity: 'uncommon', max: 3, minAct: 1, tags: ['profit'], icon: '💸', name: 'Carried Interest', desc: 'Realized profits pay +8% extra per stack.' },
  { id: 'grace', rarity: 'uncommon', max: 1, minAct: 2, tags: ['debt'], icon: '⏳', name: 'Grace Period', desc: 'Every weekly deadline is 1 day later.' },
  { id: 'vulture', rarity: 'uncommon', max: 2, minAct: 1, tags: ['short', 'profit'], icon: '🦅', name: 'Crisis Profiteer', desc: '+20% realized profit per stack on shorts or any trade closed during Panic mood.' },
  { id: 'highroller', rarity: 'uncommon', max: 1, minAct: 1, tags: ['casino', 'profit'], icon: '🎲', name: 'Comp\'d High Roller', desc: 'Casino wagers charge up to +50% bonus profit on your next winning trade.' },
  { id: 'shilllord', rarity: 'uncommon', max: 1, minAct: 1, req: { shill: 1 }, tags: ['shill'], icon: '📢', name: 'Pump & Dumpster', desc: 'Your shill campaigns never backfire and pump 50% harder.' },
  // rare
  { id: 'marginmate', rarity: 'rare', max: 1, minAct: 1, tags: ['leverage'], icon: '🎰', name: 'Margin Mate', desc: 'Unlock one more leverage tier.' },
  { id: 'secondwind', rarity: 'rare', max: 99, tags: ['defense', 'leverage'], icon: '🩹', name: 'Second Wind', desc: 'Your next liquidation returns half the margin instead. One charge per stack.' },
  { id: 'bearpass', rarity: 'rare', max: 1, minAct: 1, exclude: { short: 1 }, tags: ['short'], icon: '🐻', name: 'Bear Pass', desc: 'Unlock short selling without the skill.' },
  { id: 'nepo', rarity: 'rare', max: 99, tags: ['xp'], icon: '🎟️', name: 'Nepo Baby', desc: 'Gain a skill point. Dad made a call.' },
  { id: 'thickskull', rarity: 'rare', max: 1, minAct: 2, tags: ['defense', 'debt'], icon: '🪖', name: 'Thicker Skull', desc: '+1 strike allowed before game over.' },
  { id: 'rugsurfer', rarity: 'rare', max: 1, minAct: 1, tags: ['defense', 'short'], icon: '🏄', name: 'Rug Surfer', desc: 'Survive memecoin rug pulls (longs bail out with 50% margin) and earn +50% bonus profit on shorts that catch a rug.' },
  { id: 'bloodmoney', rarity: 'rare', max: 2, minAct: 1, tags: ['profit', 'debt'], icon: '🩸', name: 'Blood in the Water', desc: '+15% realized profit for every strike you currently carry, per stack.' },
  // cursed (Dark Pool — slot 3 only)
  { id: 'nakedshort', rarity: 'cursed', max: 1, reqShort: true, tags: ['short', 'profit'], icon: '🩳', name: 'Naked Shorting', desc: 'Shorts earn +40% realized profit, but short fees are doubled (×2).' },
  { id: 'ponzi', rarity: 'cursed', max: 1, tags: ['cash', 'debt'], icon: '🔺', name: 'Ponzi License', desc: 'Receive +12% of current cash daily as investor inflows, but daily debt interest increases +40%.' },
  { id: 'wiretap', rarity: 'cursed', max: 1, tags: ['intel', 'debt'], icon: '🎙️', name: 'Illegal Wiretap', desc: 'All rumors show +5s earlier with +20% accuracy and source reliability unlocked, but missing a payment adds +2 strikes.' },
  { id: 'diamondhands', rarity: 'cursed', max: 1, tags: ['profit', 'leverage'], icon: '💎', name: 'Diamond Hands Curse', desc: 'Positions held ≥25 ticks earn +35% realized profit, but losing positions cannot be manually closed for the first 15 ticks.' },
  { id: 'bloodpact', rarity: 'cursed', max: 1, tags: ['leverage', 'defense'], icon: '🩸', name: 'Margin Pact', desc: 'Unlock +2 leverage tiers and survive down to -120% margin, but any liquidation adds 20% of margin as penalty debt.' },
  { id: 'insiderkickback', rarity: 'cursed', max: 1, tags: ['fees', 'profit'], icon: '💼', name: 'Shell Company', desc: 'Trading fees are 0% forever, but all realized profits are taxed 12%.' },
  { id: 'doubleornothing', rarity: 'cursed', max: 1, tags: ['leverage', 'profit'], icon: '🪙', name: 'All-In Mentality', desc: 'Opening with ≥75% of cash grants +30% realized profit, but liquidating wipes 25% of remaining cash too.' },
];
export const RARITY_WEIGHTS = {
  week: { common: 60, uncommon: 30, rare: 10 },
  big: { common: 20, uncommon: 45, rare: 35 }, // after a boss week or a cleared act
  cursedChance: { week: 0.15, big: 0.35 },
};
