// Procedural high-contrast 16-bit dark-fantasy pixel art sprite renderer.
// Crisp nearest-neighbor pixels with luminous cores and dungeon props.

function buildSprite(rows, palette, scale = 3) {
  const h = rows.length;
  const w = rows[0].length;
  const c = document.createElement("canvas");
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      const col = palette[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

// Dead Cells-inspired dark dungeon warrior:
// Dark smoky head, blazing golden eye, crimson scarf/sash, dark slate tunic, cream warrior pants.
const PAL_PLAYER = {
  K: "#070912", // deep outline
  H: "#151a2e", // smoky dark hood/head
  S: "#2d3859", // slate armor
  L: "#4e628f", // armor highlight
  R: "#dc2626", // crimson scarf
  D: "#881337", // dark crimson shadow
  G: "#fbbf24", // golden eye / buckle
  W: "#fffbeb", // blazing white-gold eye core
  P: "#e5d5b5", // cream warrior pants
  T: "#b89f78", // pants shadow
  B: "#1e293b", // dark boots
  C: "#38bdf8", // cyan accent
};

const PLAYER_IDLE = [
  "......KKKK......",
  ".....KHHHHK.....",
  "....KHHGGHHK....",
  "....KHHWWHHK....",
  "....KHHHHHHK....",
  "...KKRRRRRRKK...",
  "..KDRRRRRRRRDK..",
  "..KDKSSSSSSKDK..",
  "..KKSLSSSSLSKK..",
  "...KKSSSSSSKK...",
  "....KRRRRRRK....",
  "...KPPKRRKPPK...",
  "...KPPKDDKPPK...",
  "..KPPPK..KPPPK..",
  "..KTTPK..KPTTK..",
  "...KTTK..KTTK...",
  "...KBBK..KBBK...",
  "...KBBK..KBBK...",
  "...KKKK..KKKK...",
];

const PLAYER_RUN1 = [
  ".......KKKK.....",
  "......KHHHHK....",
  ".....KHHGGHHK...",
  ".....KHHWWHHK...",
  "..KK.KHHHHHHK...",
  ".KDRKKRRRRRRK...",
  "KDRRRRRRRRRRDK..",
  ".KK.KSSSSSSKK...",
  "....KSLSSSLK....",
  "....KRRRRRRK....",
  "...KPPKRRKPPK...",
  "..KPPPK..KPPPK..",
  ".KTTPK....KPTTK.",
  ".KBBK......KBBK.",
  ".KBBK.......KBBK",
  "..KK........KKKK",
  "................",
  "................",
  "................",
];

const PLAYER_RUN2 = [
  "......KKKK......",
  ".....KHHHHK.....",
  "....KHHGGHHK....",
  "....KHHWWHHK....",
  "...KKHHHHHHK....",
  "..KDRRRRRRRKK...",
  ".KDRRRRRRRRRDK..",
  "..KKKSSSSSSKK...",
  "....KSLSSSLK....",
  "....KRRRRRRK....",
  "....KPPKRPPK....",
  "...KPPPKPPPK....",
  "...KTTKKTTK.....",
  "...KBBKKBBK.....",
  "..KBBK..KBBK....",
  "..KKKK..KKKK....",
  "................",
  "................",
  "................",
];

const PLAYER_JUMP = [
  "......KKKK......",
  ".....KHHHHK.....",
  "....KHHGGHHK....",
  "....KHHWWHHK....",
  "..KKKHHHHHHK....",
  ".KDRRRRRRRRKK...",
  "KDRRRRRRRRRRDK..",
  ".KK.KSSSSSSKK...",
  "....KSLSSSLK....",
  "....KRRRRRRK....",
  "...KPPKRRKPPK...",
  "..KPPPK..KPPPK..",
  "..KTTK....KTTK..",
  "..KBBK....KBBK..",
  "...KK......KK...",
  "................",
  "................",
  "................",
  "................",
];

// Luminous Crimson Undead Warrior (matches reference red glowing skeleton)
const ENEMY_MELEE = [
  "....KKKKKK....",
  "...KRRRRRRK...",
  "..KRRKWWKRRK..",
  "..KRRKWWKRRK..",
  "...KRRRRRRK...",
  "....KDDDDK....",
  "..KKRWWWWKRK..",
  ".KRRKWWWWKRRK.",
  ".KDKRRRRRRKDK.",
  "..KKKWWWWKKK..",
  "...KRKWWKRK...",
  "...KRRKKRRK...",
  "...KDK..KDK...",
  "..KRRK..KRRK..",
  "..KDK....KDK..",
  "..KK......KK..",
];

// Luminous Toxic-Green Spectral Archer (matches reference green glowing skeleton)
const ENEMY_ARCHER = [
  "....KKKKKK....",
  "...KGGGGGGK...",
  "..KGGKWWKGGK..",
  "..KGGKWWKGGK..",
  "...KGGGGGGK...",
  "....KDDDDK....",
  "..KKGWWWWKGK..",
  ".KGGKWWWWKGGK.",
  ".KDKGGGGGGKDK.",
  "..KKKWWWWKKK..",
  "...KGKWWKGK...",
  "...KGGKKGGK...",
  "...KDK..KDK...",
  "..KGGK..KGGK..",
  "..KDK....KDK..",
  "..KK......KK..",
];

// Luminous Violet Wraith / Bat
const ENEMY_FLYING = [
  "KK..........KK",
  "KPK..KKKK..KPK",
  "KPPKKPPPPKKPPK",
  ".KPPPKWWKPPPK.",
  "..KPPKWWKPPK..",
  "...KPPWWPPK...",
  "....KPPPPK....",
  ".....KPKK.....",
  "......KK......",
];

// Heavy Armored Obsidian Sentinel
const ENEMY_TANK = [
  "...KKKKKKKK...",
  "..KSSSSSSSSK..",
  ".KSSKKWWKKSSK.",
  ".KSSKWWWWKSSK.",
  ".KSSSSSSSSSSK.",
  "KKCCCCCCCCCCKK",
  "KCCKSSWWSSKCCK",
  "KCCKSSWWSSKCCK",
  "KCCKSSSSSSKCCK",
  "KCCCCCCCCCCCCK",
  ".KKCCCKKCCCKK.",
  "..KCCK..KCCK..",
  "..KSSK..KSSK..",
  "..KKKK..KKKK..",
];

// Luminous Cultist Mage
const ENEMY_MAGE = [
  ".....KKKK.....",
  "....KPPPPK....",
  "...KPPPPPPK...",
  "..KPPKWWKPPK..",
  "..KPPKWWKPPK..",
  "...KPPPPPPK...",
  "..KKPWWWWPKK..",
  ".KPPKPPPPKPPK.",
  ".KPPKWWWWKPPK.",
  "..KKPPPPPPKK..",
  "...KPPKKPPK...",
  "...KPK..KPK...",
  "...KK....KK...",
];

// Abyssal Boss (20x20 horned dark-fantasy overlord with blazing core)
const BOSS_SPRITE = [
  "..KK............KK..",
  ".KGGK..........KGGK.",
  ".KGGKK..KKKK..KKGGK.",
  "..KGGKKRRRRRRKKGGK..",
  "...KRRRRRRRRRRRRK...",
  "..KRRRKKWWWWKKRRRK..",
  "..KRRRKWWWWWWKRRRK..",
  "..KRRRRRRRRRRRRRRK..",
  ".KKDDDDDGGGGDDDDDKK.",
  "KDDKDRRRWWWWKRRDKDDK",
  "KDDKDRRWWWWWWKRDKDDK",
  "KDDKDRRRWWWWKRRDKDDK",
  "KDDKDRRRRRRRRRRDKDDK",
  ".KKDDDDDDDDDDDDDDKK.",
  "..KDDDKDDDDDDKDDDK..",
  "..KDDDK..KK..KDDDK..",
  "..KRRRK......KRRRK..",
  "..KDDDK......KDDDK..",
  "..KKKK........KKKK..",
  "....................",
];

// Glowing Cyan Rune Chest / Altar (matches reference glowing blue cube)
const CHEST_SPRITE = [
  ".KKKKKKKKKKKK.",
  "KSSSSSSSSSSSSK",
  "KSLLLLLLLLLLSK",
  "KSLKKCCCCKKLSK",
  "KSLKCCWWCCKLSK",
  "KSLKCCWWCCKLSK",
  "KSLKKCCCCKKLSK",
  "KSLLLLLLLLLLSK",
  "KSGGGGGGGGGGSK",
  "KSWWWWWWWWWWK.",
  ".KKKKKKKKKKKK.",
];

// Crisp Pixel Exclamation Mark (!) for Enemy Aggro/Telegraph
const ALERT_SPRITE = [
  ".KKKK.",
  "KYYYYK",
  "KYWWYK",
  "KYWWYK",
  "KYYYYK",
  ".KYYK.",
  ".KYYK.",
  "..KK..",
  ".KYYK.",
  ".KWWK.",
  "..KK..",
];

// Pixel Candle
const CANDLE_SPRITE = [
  "..W..",
  ".YGY.",
  ".YGY.",
  "..K..",
  ".CCC.",
  ".CWC.",
  ".CCC.",
  ".CCC.",
];

export function createSpriteBank() {
  const makeEnemyPal = (main, dark, core, glow = "#ffffff") => ({
    K: "#060812",
    R: main,
    G: main,
    P: main,
    S: main,
    D: dark,
    C: dark,
    W: glow,
    E: core,
  });

  return {
    playerIdle: buildSprite(PLAYER_IDLE, PAL_PLAYER, 3),
    playerRun1: buildSprite(PLAYER_RUN1, PAL_PLAYER, 3),
    playerRun2: buildSprite(PLAYER_RUN2, PAL_PLAYER, 3),
    playerJump: buildSprite(PLAYER_JUMP, PAL_PLAYER, 3),

    melee: buildSprite(ENEMY_MELEE, makeEnemyPal("#ef4444", "#7f1d1d", "#ff2a55", "#ffe4e6"), 3),
    archer: buildSprite(ENEMY_ARCHER, makeEnemyPal("#4ade80", "#14532d", "#a3e635", "#ecfccb"), 3),
    flying: buildSprite(ENEMY_FLYING, makeEnemyPal("#c084fc", "#4c1d95", "#f472b6", "#fae8ff"), 3),
    tank: buildSprite(ENEMY_TANK, makeEnemyPal("#64748b", "#1e293b", "#f97316", "#ffedd5"), 4),
    assassin: buildSprite(ENEMY_ARCHER, makeEnemyPal("#38bdf8", "#0c4a6e", "#22d3ee", "#e0f2fe"), 3),
    mage: buildSprite(ENEMY_MAGE, makeEnemyPal("#ec4899", "#701a75", "#fbbf24", "#fef9c3"), 3),
    elite: buildSprite(ENEMY_TANK, makeEnemyPal("#f59e0b", "#7c2d12", "#fde047", "#fffbeb"), 4),
    boss: buildSprite(BOSS_SPRITE, { K: "#060812", R: "#dc2626", D: "#450a0a", G: "#fbbf24", W: "#fffbeb" }, 5),

    chest: buildSprite(
      CHEST_SPRITE,
      { K: "#090d1a", S: "#475569", L: "#94a3b8", C: "#38bdf8", W: "#e0f2fe", G: "#f59e0b" },
      3
    ),
    alert: buildSprite(ALERT_SPRITE, { K: "#1c0510", Y: "#f59e0b", W: "#fef08a" }, 3),
    candle: buildSprite(CANDLE_SPRITE, { K: "#1e1b2e", C: "#e2e8f0", W: "#ffffff", Y: "#fbbf24", G: "#f97316" }, 3),
  };
}
