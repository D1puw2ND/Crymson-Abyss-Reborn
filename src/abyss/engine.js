import {
  BIOMES,
  WEAPONS,
  SKILLS,
  BUFFS,
  DEBUFFS,
  ENEMY_TYPES,
  RARITIES,
  MISSIONS,
  ACHIEVEMENTS,
} from "./data.js";
import { createSpriteBank } from "./sprites.js";
import W1 from "./worlds/world1.js";
import W2 from "./worlds/world2.js";
import W3 from "./worlds/world3.js";
import W4 from "./worlds/world4.js";
import W5 from "./worlds/world5.js";

// ---------------------------------------------------------------------------------------------
// Crimson Abyss: Reborn — EXPLORE MODE (Metroidvania-style)
// 5 big interconnected worlds traced from reference map screenshots. No stages: roam freely,
// hunt monsters, rest at bonfires, find the world doors yourself (no navigation hints).
// ---------------------------------------------------------------------------------------------

export const TS = 32; // tile size in px
const GRAVITY = 1520;
export const WORLDS = [null, W1, W2, W3, W4, W5];
export const FINAL_WORLD = 5;

// Door index = order by vertical position inside the world (top first). Every door has exactly one partner.
export const DOOR_LINKS = {
  "1:0": [2, 0], "2:0": [1, 0],
  "1:1": [3, 0], "3:0": [1, 1],
  "2:1": [4, 0], "4:0": [2, 1],
  "3:1": [5, 0], "5:0": [3, 1],
  "4:1": [5, 1], "5:1": [4, 1],
};

const decodeCache = {};
function decodeWorld(id) {
  if (decodeCache[id]) return decodeCache[id];
  const d = WORLDS[id];
  const g = new Uint8Array(d.w * d.h);
  let p = 0;
  for (let i = 0; i < d.tiles.length; i += 2) {
    g.fill(d.tiles[i], p, p + d.tiles[i + 1]);
    p += d.tiles[i + 1];
  }
  return (decodeCache[id] = { d, g });
}

function packBits(u8) {
  const n = Math.ceil(u8.length / 8);
  let s = "";
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) if (u8[i * 8 + k]) b |= 1 << k;
    s += String.fromCharCode(b);
  }
  return btoa(s);
}
function unpackBits(str, len) {
  const out = new Uint8Array(len);
  try {
    const s = atob(str);
    for (let i = 0; i < s.length; i++) {
      const b = s.charCodeAt(i);
      for (let k = 0; k < 8; k++) if (b & (1 << k)) out[i * 8 + k] = 1;
    }
  } catch {}
  return out;
}
const hash2 = (x, y) => (((x * 73856093) ^ (y * 19349663)) >>> 0);

export class AbyssEngine {
  constructor(canvas, audio, saveData, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.audio = audio;
    this.save = saveData;
    this.cb = callbacks;
    this.sprites = createSpriteBank();

    this.state = "menu"; // menu | playing | paused | reward | dead | victory | cinematic
    this.world = 1;
    this.score = 0;
    this.runTime = 0;
    this.bossHitTaken = false;
    this.hitStop = 0;
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.skyDarken = 0;
    this.bannerText = "";
    this.bannerTimer = 0;
    this.camera = { x: 0, y: 0 };
    this.transition = null; // {t, dur, phase, action}
    this.prompt = null;
    this.cine = null;
    this.lang = "id";

    // Input state
    this.keys = new Set();
    this.touch = { moveX: 0, moveY: 0 };
    this.jumpBuffer = 0;
    this.dropTimer = 0;

    // World (filled by loadWorld)
    this.wd = null;
    this.grid = new Uint8Array(4);
    this.tw = 2;
    this.th = 2;
    this.worldW = 64;
    this.worldH = 64;
    this.hazards = [];
    this.chests = [];
    this.enemies = [];
    this.boss = null;
    this.rests = [];
    this.doors = [];
    this.decor = [];
    this.enemyTotal = 0;
    this.killedInWorld = 0;
    this.lastRest = { world: 1, idx: 0 };
    this.disc = new Uint8Array(4);
    this.mapDirty = true;
    this.mapCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    this.mapImg = null;
    this.discTimer = 0;

    // Object pools
    this.projectiles = [];
    this.particles = [];
    this.slashEffects = [];
    this.meteors = [];
    this.floatingTexts = [];
    this.afterimages = [];
    this.rings = [];
    this.time = 0;
    this.ambientMotes = Array.from({ length: 46 }, (_, i) => ({
      x: (i * 197) % 1280,
      y: (i * 83) % 720,
      size: i % 3 === 0 ? 4 : 3,
      speedY: -8 - (i % 5) * 4,
      speedX: ((i % 7) - 3) * 4,
      phase: i * 0.7,
    }));

    this.resetRunState();
  }

  weaponIconURL(id) {
    const key = id === "butcher_axe" ? "weapon_axe" : id === "twin_daggers" ? "weapon_dualIcon" : id === "rusted_sword" ? "weapon_sword" : null;
    const c = key && this.sprites[key];
    return c ? c.toDataURL() : "";
  }

  getBiome() {
    return BIOMES[this.wd ? this.wd.biome : 0] || BIOMES[0];
  }

  explore() {
    const s = this.save;
    if (!s.explore) s.explore = {};
    const e = s.explore;
    e.chests = e.chests || {};
    e.bosses = e.bosses || {};
    e.maps = e.maps || {};
    e.visited = e.visited || [];
    return e;
  }

  tile(tx, ty) {
    if (tx < 0 || ty < 0 || tx >= this.tw || ty >= this.th) return 1;
    return this.grid[ty * this.tw + tx];
  }

  resetRunState() {
    const p = this.save.permUpgrades;
    const maxHp = 120 + p.permHp * 15;
    this.player = {
      x: 110,
      y: 480,
      w: 26,
      h: 52,
      vx: 0,
      vy: 0,
      facing: 1,
      grounded: false,
      coyote: 0,
      jumpsLeft: 2,
      hp: maxHp,
      maxHp,
      level: 1,
      exp: 0,
      expNext: 60,
      baseAtk: 10 + p.permAtk * 4,
      baseDef: 4 + p.permDef * 3,
      baseCrit: 0.1 + p.permCrit * 0.03,
      baseCritDmg: 1.75,
      baseSpeed: 285,
      skillPower: 1 + p.permSkill * 0.1,
      lifesteal: 0,
      cdr: 0,
      flasks: 2 + p.permFlask,
      maxFlasks: 2 + p.permFlask,
      atkTimer: 0,
      atkVisual: 0,
      combo: 0,
      comboReset: 0,
      dashTimer: 0,
      dashCd: 0,
      invuln: 0,
      castTimer: 0,
      shieldHp: 0,
      shieldTimer: 0,
      animTime: 0,
      skillCds: [0, 0, 0],
      buffs: {},
      debuffs: {},
      runBonuses: { atk: 0, def: 0, crit: 0, skill: 0, maxHp: 0, speed: 0 },
    };
  }

  computeStats() {
    const pl = this.player;
    const wep = WEAPONS[this.save.equippedWeapon] || WEAPONS.rusted_sword;
    const wLv = this.save.weaponLevels[wep.id] || 1;
    const mastery = this.save.weaponMastery[wep.id] || 0;
    const hasRage = !!pl.buffs.blood_rage;
    const hasHaste = !!pl.buffs.demonic_haste;
    const hasSkin = !!pl.buffs.infernal_skin;
    const hasHarvest = !!pl.buffs.blood_harvest;
    const hasArcane = !!pl.buffs.arcane_overload;
    const hasWeak = !!pl.debuffs.weakness;
    const hasSlow = !!pl.debuffs.slow;
    const hasBreak = !!pl.debuffs.armor_break;

    const rawAtk = (pl.baseAtk + pl.runBonuses.atk + wep.damage * (1 + (wLv - 1) * 0.18 + mastery * 0.02)) * (hasRage ? 1.35 : 1) * (hasWeak ? 0.8 : 1);
    const defense = Math.max(0, (pl.baseDef + pl.runBonuses.def) * (hasBreak ? 0.7 : 1));
    const critChance = Math.min(0.85, pl.baseCrit + pl.runBonuses.crit + wep.critBonus + (hasRage ? 0.1 : 0));
    const speed = (pl.baseSpeed + pl.runBonuses.speed) * (hasHaste ? 1.35 : 1) * (hasSlow ? 0.72 : 1);
    const atkSpeed = hasHaste ? 1.25 : 1;
    const skillPow = (pl.skillPower + pl.runBonuses.skill) * (hasArcane ? 1.5 : 1);
    const cdr = Math.min(0.5, pl.cdr + (hasArcane ? 0.2 : 0));
    const dr = Math.min(0.65, defense / (defense + 60) + (hasSkin ? 0.3 : 0));
    const lifesteal = pl.lifesteal + (hasHarvest ? 0.12 : 0);
    const powerRating = Math.round(rawAtk * 4 + pl.maxHp * 0.7 + defense * 5 + critChance * 180 + skillPow * 60 + pl.level * 25);

    return { atk: Math.round(rawAtk), defense: Math.round(defense), critChance, speed, atkSpeed, skillPow, cdr, dr, lifesteal, powerRating, wep };
  }

  // ---------------------------------------------------------------------------------------------
  // Run / world lifecycle
  // ---------------------------------------------------------------------------------------------
  startNewRun() {
    this.score = 0;
    this.runTime = 0;
    this.resetRunState();
    const e = this.explore();
    e.chests = {}; e.bosses = {}; e.maps = {}; e.visited = [];
    this.lastRest = { world: 1, idx: 0 };
    this.loadWorld(1, { type: "rest", index: 0 }, false);
    this.audio.unlock();
    this.audio.startBgm("combat");
    this.saveCheckpoint();
    this.startCinematic();
    this.cb.onStateChange?.();
  }

  continueFromCheckpoint() {
    const cp = this.save.checkpoint;
    if (!cp || !cp.world) return this.startNewRun();
    this.resetRunState();
    this.score = cp.score || 0;
    this.runTime = cp.runTime || 0;
    this.player.level = cp.level || 1;
    this.player.exp = cp.exp || 0;
    this.player.expNext = cp.expNext || 60;
    this.player.maxHp = Math.max(this.player.maxHp, cp.maxHp || this.player.maxHp);
    this.player.hp = this.player.maxHp;
    this.player.flasks = this.player.maxFlasks;
    if (cp.runBonuses) this.player.runBonuses = { ...this.player.runBonuses, ...cp.runBonuses };
    this.lastRest = { world: cp.world, idx: cp.rest || 0 };
    this.loadWorld(cp.world, { type: "rest", index: cp.rest || 0 }, false);
    this.state = "playing";
    this.audio.unlock();
    this.audio.startBgm("combat");
    this.cb.onStateChange?.();
  }

  saveCheckpoint() {
    const e = this.explore();
    e.maps[this.world] = packBits(this.disc);
    this.save.checkpoint = {
      world: this.lastRest.world,
      rest: this.lastRest.idx,
      score: this.score,
      runTime: this.runTime,
      level: this.player.level,
      exp: this.player.exp,
      expNext: this.player.expNext,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      flasks: this.player.flasks,
      runBonuses: { ...this.player.runBonuses },
    };
    this.cb.onSave?.();
  }

  /** entry: {type:"rest"|"door", index} */
  loadWorld(id, entry, shouldSave = true) {
    const { d, g } = decodeWorld(id);
    const e = this.explore();
    this.world = id;
    this.wd = d;
    this.grid = g;
    this.tw = d.w;
    this.th = d.h;
    this.worldW = d.w * TS;
    this.worldH = d.h * TS;
    this.projectiles.length = 0;
    this.slashEffects.length = 0;
    this.meteors.length = 0;
    this.particles.length = 0;
    this.floatingTexts.length = 0;
    this.boss = null;
    this.prompt = null;

    // fog-of-war memory
    const saved = e.maps[id];
    this.disc = saved ? unpackBits(saved, d.w * d.h) : new Uint8Array(d.w * d.h);
    this.rebuildMapImage();

    // static objects
    this.hazards = d.hazards.map(([x, y, w]) => ({ x: x * TS, y: (y + 1) * TS - 14, w: w * TS, h: 14, type: this.getBiome().hazardType, color: this.getBiome().hazardColor }));
    const opened = e.chests[id] || [];
    this.chests = d.chests.map(([x, y], i) => ({ id: i, x: x * TS + 2, y: (y + 1) * TS - 24, w: 36, h: 24, opened: opened.includes(i) }));
    this.rests = d.rests.map(([x, y], i) => ({ id: i, tx: x, ty: y, x: x * TS + TS / 2 - 26, y: (y + 1) * TS - 52, w: 52, h: 52 }));
    this.doors = d.doors.map(([x, y], i) => {
      const link = DOOR_LINKS[`${id}:${i}`];
      return { id: i, tx: x, ty: y, x: x * TS + TS / 2 - 34, y: (y + 1) * TS - 100, w: 68, h: 100, to: link ? link[0] : 1, toDoor: link ? link[1] : 0 };
    });
    this.decor = d.decor.map(([k, x, y]) => ({ kind: k, x: x * TS + TS / 2, y: (y + 1) * TS }));
    this.spawnWorldEnemies();
    if (!e.bosses[id]) this.spawnBoss();

    // player placement
    let node = d.spawn;
    if (entry?.type === "rest") node = d.rests[entry.index] || d.spawn;
    if (entry?.type === "door") node = d.doors[entry.index] || d.spawn;
    const pl = this.player;
    pl.x = node[0] * TS + (TS - pl.w) / 2;
    pl.y = (node[1] + 1) * TS - pl.h - 0.5;
    pl.vx = 0;
    pl.vy = 0;
    this.camera.x = Math.max(0, Math.min(this.worldW - this.canvas.width, pl.x - this.canvas.width * 0.5));
    this.camera.y = Math.max(0, Math.min(this.worldH - this.canvas.height, pl.y - this.canvas.height * 0.55));
    this.revealAround(true);

    if (!e.visited.includes(id)) e.visited.push(id);
    if (e.visited.length >= 3) this.unlockAchievement("survivor");
    this.bannerText = this.wd.name.toUpperCase();
    this.bannerTimer = 2.8;
    this.audio.startBgm("combat");
    if (shouldSave) this.saveCheckpoint();
    this.cb.onHudUpdate?.();
  }

  spawnWorldEnemies() {
    this.enemies.length = 0;
    this.killedInWorld = 0;
    for (const [type, x, y] of this.wd.enemies) {
      const def = ENEMY_TYPES[type];
      if (!def) continue;
      this.spawnEnemy(type, x * TS + (TS - def.w) / 2, (y + 1) * TS - def.h - 0.5);
    }
    this.enemyTotal = this.enemies.length;
  }

  respawnEnemies() {
    this.projectiles.length = 0;
    this.spawnWorldEnemies();
  }

  spawnEnemy(typeKey, x, y) {
    const def = ENEMY_TYPES[typeKey];
    const w = this.world;
    this.enemies.push({
      ...def,
      type: typeKey,
      x,
      y: def.flies ? y - 120 : y,
      vx: 0,
      vy: 0,
      hp: Math.round(def.hp * (1 + (w - 1) * 0.32)),
      maxHp: Math.round(def.hp * (1 + (w - 1) * 0.32)),
      dmg: Math.round(def.dmg * (1 + (w - 1) * 0.22)),
      facing: -1,
      state: "patrol",
      patrolOrigin: x,
      cd: 0.6 + Math.random() * 0.6,
      windup: 0,
      hitFlash: 0,
      kbT: 0,
      losT: Math.random() * 0.2,
      los: false,
      jumpCd: 0,
      grounded: false,
      debuffs: {},
      dead: false,
    });
  }

  spawnBoss() {
    const biome = this.getBiome();
    const b = this.wd.boss;
    const w = this.world;
    const hp = Math.round(900 * (1 + (w - 1) * 0.45));
    this.boss = {
      name: biome.bossName,
      title: biome.bossTitle,
      ax0: b.x0 * TS,
      ax1: (b.x1 + 1) * TS,
      floorY: (b.y + 1) * TS,
      x: ((b.x0 + b.x1) / 2) * TS,
      y: (b.y + 1) * TS - 84,
      w: 84,
      h: 84,
      vx: 0,
      vy: 0,
      hp,
      maxHp: hp,
      dmg: Math.round(18 * (1 + (w - 1) * 0.3)),
      facing: -1,
      phase: 1,
      cd: 1.4,
      windup: 0,
      pattern: 0,
      telegraphText: "",
      hitFlash: 0,
      awake: false,
      debuffs: {},
      dead: false,
    };
  }

  // ---------------------------------------------------------------------------------------------
  // Interactions: rest at bonfire, travel through doors
  // ---------------------------------------------------------------------------------------------
  nearbyInteract() {
    const pl = this.player;
    for (const r of this.rests) {
      if (this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, r.x - 14, r.y - 10, r.w + 28, r.h + 20)) return { kind: "rest", obj: r };
    }
    for (const d of this.doors) {
      if (this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, d.x - 10, d.y - 10, d.w + 20, d.h + 20)) return { kind: "door", obj: d };
    }
    return null;
  }

  interact() {
    if (this.state !== "playing" || this.transition) return;
    const n = this.nearbyInteract();
    if (!n) return;
    const pl = this.player;
    if (n.kind === "rest") {
      pl.hp = pl.maxHp;
      pl.flasks = pl.maxFlasks;
      pl.debuffs = {};
      this.lastRest = { world: this.world, idx: n.obj.id };
      this.respawnEnemies();
      this.audio.playLevelUp();
      this.spawnParticles(n.obj.x + 26, n.obj.y + 20, "#f472b6", 22);
      this.floatingTexts.push({ x: pl.x - 14, y: pl.y - 22, text: "API UNGGUN — ISTIRAHAT", color: "#f472b6", t: 1.6 });
      this.saveCheckpoint();
    } else {
      const d = n.obj;
      this.audio.playDash();
      this.transition = {
        t: 0, dur: 0.45, phase: "out",
        action: () => {
          this.loadWorld(d.to, { type: "door", index: d.toDoor }, true);
        },
      };
    }
  }

  respawnAtRest() {
    const r = this.lastRest;
    const pl = this.player;
    pl.hp = pl.maxHp;
    pl.flasks = pl.maxFlasks;
    pl.debuffs = {};
    pl.invuln = 1.5;
    this.state = "playing";
    this.transition = {
      t: 0, dur: 0.4, phase: "out",
      action: () => { this.loadWorld(r.world, { type: "rest", index: r.idx }, false); },
    };
    this.cb.onStateChange?.();
  }

  resumeAfterReward() {
    this.state = "playing";
    this.saveCheckpoint();
    this.cb.onStateChange?.();
  }

  // ---------------------------------------------------------------------------------------------
  // Fog of war / map
  // ---------------------------------------------------------------------------------------------
  rebuildMapImage() {
    if (!this.mapCanvas) return;
    this.mapCanvas.width = this.tw;
    this.mapCanvas.height = this.th;
    const mc = this.mapCanvas.getContext("2d");
    this.mapImg = mc.createImageData(this.tw, this.th);
    for (let y = 0; y < this.th; y++) {
      for (let x = 0; x < this.tw; x++) {
        if (this.disc[y * this.tw + x]) this.paintMapTile(x, y);
      }
    }
    this.mapDirty = true;
  }

  paintMapTile(x, y) {
    if (!this.mapImg) return;
    const d = this.mapImg.data;
    const set = (tx, ty, r, g, b) => {
      if (tx < 0 || ty < 0 || tx >= this.tw || ty >= this.th) return;
      const i = (ty * this.tw + tx) * 4;
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
    };
    const v = this.grid[y * this.tw + x];
    if (v === 2) set(x, y, 140, 160, 245);
    else set(x, y, 40, 64, 160);
    for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + ox, ny = y + oy;
      if (this.tile(nx, ny) === 1 && nx >= 0 && ny >= 0 && nx < this.tw && ny < this.th) set(nx, ny, 238, 226, 238);
    }
  }

  revealAround(force = false) {
    const pl = this.player;
    const px = Math.floor((pl.x + pl.w / 2) / TS);
    const py = Math.floor((pl.y + pl.h / 2) / TS);
    const R = 15;
    const N = R * 2 + 1;
    const seen = new Uint8Array(N * N);
    const qx = [px], qy = [py];
    seen[R * N + R] = 1;
    let changed = false;
    for (let h = 0; h < qx.length; h++) {
      const x = qx[h], y = qy[h];
      const gi = y * this.tw + x;
      if (!this.disc[gi]) {
        this.disc[gi] = 1;
        this.paintMapTile(x, y);
        changed = true;
      }
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + ox, ny = y + oy;
        if (Math.abs(nx - px) > R || Math.abs(ny - py) > R) continue;
        if (this.tile(nx, ny) === 1) continue;
        const si = (ny - py + R) * N + (nx - px + R);
        if (seen[si]) continue;
        seen[si] = 1;
        qx.push(nx); qy.push(ny);
      }
    }
    if (changed || force) this.mapDirty = true;
  }

  flushMapImage() {
    if (!this.mapDirty || !this.mapImg) return;
    this.mapCanvas.getContext("2d").putImageData(this.mapImg, 0, 0);
    this.mapDirty = false;
  }

  isDiscovered(tx, ty) {
    return tx >= 0 && ty >= 0 && tx < this.tw && ty < this.th && this.disc[ty * this.tw + tx] === 1;
  }

  /** draw the whole explored map (like the reference screenshots) on any canvas. No path hints. */
  drawMapTo(canvas) {
    if (!this.mapCanvas) return;
    this.flushMapImage();
    const ctx = canvas.getContext("2d");
    const cw = canvas.width, ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    const sc = Math.min(cw / this.tw, ch / this.th);
    const ox = (cw - this.tw * sc) / 2, oy = (ch - this.th * sc) / 2;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.mapCanvas, ox, oy, this.tw * sc, this.th * sc);
    this.drawMapMarkers(ctx, ox, oy, sc);
  }

  drawMapMarkers(ctx, ox, oy, sc) {
    const m = Math.max(4, sc * 5);
    for (const r of this.rests) if (this.isDiscovered(r.tx, r.ty)) { ctx.fillStyle = "#c026a3"; ctx.fillRect(ox + r.tx * sc - m, oy + r.ty * sc - m * 0.5, m * 2, m); }
    for (const d of this.doors) if (this.isDiscovered(d.tx, d.ty)) { ctx.fillStyle = "#f59e0b"; ctx.fillRect(ox + d.tx * sc - m, oy + d.ty * sc - m * 0.5, m * 2, m); }
    for (const c of this.chests) if (!c.opened && this.isDiscovered(Math.floor(c.x / TS), Math.floor(c.y / TS))) { ctx.fillStyle = "#38bdf8"; ctx.fillRect(ox + (c.x / TS) * sc - m * 0.4, oy + (c.y / TS) * sc - m * 0.4, m * 0.8, m * 0.8); }
    const pl = this.player;
    if (Math.floor(performance.now() / 350) % 2 === 0) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(ox + ((pl.x + pl.w / 2) / TS) * sc, oy + ((pl.y + pl.h / 2) / TS) * sc, Math.max(3, sc * 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawMiniTo(canvas) {
    if (!this.mapCanvas) return;
    this.flushMapImage();
    const ctx = canvas.getContext("2d");
    const cw = canvas.width, ch = canvas.height;
    ctx.clearRect(0, 0, cw, ch);
    const sc = 3;
    const pl = this.player;
    const cx = (pl.x + pl.w / 2) / TS, cy = (pl.y + pl.h / 2) / TS;
    const ox = cw / 2 - cx * sc, oy = ch / 2 - cy * sc;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.mapCanvas, ox, oy, this.tw * sc, this.th * sc);
    this.drawMapMarkers(ctx, ox, oy, sc);
  }

  // ---------------------------------------------------------------------------------------------
  // Cinematic map fly-over (skippable)
  // ---------------------------------------------------------------------------------------------
  startCinematic() {
    const pts = (this.wd.cine || []).map(([x, y]) => ({ x: x * TS + TS / 2, y: y * TS - 40 }));
    if (pts.length < 2) { this.state = "playing"; return; }
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    this.cine = { pts, seg: 0, segT: 0, speed: Math.max(900, Math.min(2600, len / 9)), phase: "pan", back: 0, from: null };
    this.state = "cinematic";
    this.bannerText = this.wd.name.toUpperCase();
    this.bannerTimer = 3;
  }

  skipCinematic() {
    if (this.state !== "cinematic") return;
    this.cine = null;
    this.state = "playing";
    const pl = this.player;
    this.camera.x = Math.max(0, Math.min(this.worldW - this.canvas.width, pl.x - this.canvas.width * 0.5));
    this.camera.y = Math.max(0, Math.min(this.worldH - this.canvas.height, pl.y - this.canvas.height * 0.55));
    this.bannerText = this.wd.name.toUpperCase();
    this.bannerTimer = 2.4;
    this.cb.onStateChange?.();
  }

  updateCinematic(dt) {
    const c = this.cine;
    if (!c) { this.state = "playing"; return; }
    if (this.bannerTimer > 0) this.bannerTimer -= dt;
    const W = this.canvas.width, H = this.canvas.height;
    const clampCam = (x, y) => ({
      x: Math.max(0, Math.min(this.worldW - W, x - W / 2)),
      y: Math.max(0, Math.min(this.worldH - H, y - H / 2)),
    });
    if (c.phase === "pan") {
      let move = c.speed * dt;
      while (move > 0 && c.seg < c.pts.length - 1) {
        const a = c.pts[c.seg], b = c.pts[c.seg + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const left = segLen - c.segT;
        if (move >= left) { move -= left; c.seg++; c.segT = 0; } else { c.segT += move; move = 0; }
      }
      let pos;
      if (c.seg >= c.pts.length - 1) {
        c.phase = "back"; c.back = 0; pos = c.pts[c.pts.length - 1]; c.from = { ...pos };
      } else {
        const a = c.pts[c.seg], b = c.pts[c.seg + 1];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const f = c.segT / segLen;
        pos = { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      }
      const cc = clampCam(pos.x, pos.y);
      this.camera.x += (cc.x - this.camera.x) * Math.min(1, dt * 10);
      this.camera.y += (cc.y - this.camera.y) * Math.min(1, dt * 10);
    } else {
      c.back += dt / 1.1;
      const pl = this.player;
      const e = c.back < 1 ? c.back * c.back * (3 - 2 * c.back) : 1;
      const tx = pl.x + pl.w / 2, ty = pl.y + pl.h * 0.45 - H * 0.05;
      const cc = clampCam(c.from.x + (tx - c.from.x) * e, c.from.y + (ty - c.from.y) * e);
      this.camera.x = cc.x; this.camera.y = cc.y;
      if (c.back >= 1) this.skipCinematic();
    }
  }

  // --- Controls ---
  triggerJump() {
    this.jumpBuffer = 0.14;
  }

  triggerDrop() {
    // Dropping through a platform now needs S + Jump together (see updatePlayer). Kept as a no-op for compatibility.
  }

  triggerAttack() {
    if (this.state !== "playing") return;
    const pl = this.player;
    if (pl.atkTimer > 0 || pl.debuffs.stun) return;
    const st = this.computeStats();
    const wep = st.wep;
    pl.combo = (pl.combo % wep.comboMax) + 1;
    pl.comboReset = 0.9;
    pl.atkTimer = wep.cooldown / st.atkSpeed;
    pl.atkVisual = 0.18;
    pl.vx += pl.facing * 75;
    this.audio.playSlash(wep.id === "butcher_axe");

    const hx = pl.facing > 0 ? pl.x + pl.w - 6 : pl.x - wep.range + 6;
    const hy = pl.y + pl.h * 0.5 - wep.arcHeight * 0.5;
    const comboMult = 1 + (pl.combo - 1) * 0.14;

    this.slashEffects.push({
      x: pl.facing > 0 ? pl.x + pl.w : pl.x,
      y: pl.y + pl.h * 0.45,
      dir: pl.facing,
      range: wep.range,
      h: wep.arcHeight,
      color: wep.trailColor,
      t: 0.18,
      maxT: 0.18,
      weapon: wep.id,
    });

    const targets = this.boss && !this.boss.dead ? [...this.enemies, this.boss] : this.enemies;
    for (const e of targets) {
      if (e.dead) continue;
      if (this.rectsOverlap(hx, hy, wep.range, wep.arcHeight, e.x, e.y, e.w, e.h)) {
        const isCrit = Math.random() < st.critChance;
        const dmg = Math.round(st.atk * comboMult * (isCrit ? pl.baseCritDmg : 1));
        this.damageEnemy(e, dmg, isCrit, pl.facing * wep.knockback, wep.debuff);
        if (st.lifesteal > 0) this.healPlayer(Math.max(1, Math.round(dmg * st.lifesteal)), false);
      }
    }
  }

  triggerDash() {
    if (this.state !== "playing") return;
    const pl = this.player;
    if (pl.dashCd > 0 || pl.debuffs.stun) return;
    pl.dashTimer = 0.16;
    pl.dashCd = 0.72;
    pl.invuln = Math.max(pl.invuln, 0.24);
    pl.vy = 0;
    pl.vx = pl.facing * 680;
    this.audio.playDash();
    this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h / 2, "#38bdf8", 10);
    this.rings.push({ x: pl.x + pl.w / 2, y: pl.y + pl.h / 2, r: 8, maxR: 44, t: 0.22, maxT: 0.22, color: "#38bdf8" });
  }

  triggerFlask() {
    if (this.state !== "playing") return;
    const pl = this.player;
    if (pl.flasks <= 0 || pl.hp >= pl.maxHp) return;
    pl.flasks--;
    const heal = Math.round(pl.maxHp * 0.45);
    this.healPlayer(heal, true);
    this.audio.playLevelUp();
    this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h / 2, "#22c55e", 14);
  }

  triggerSkill(slotIdx) {
    if (this.state !== "playing") return;
    const pl = this.player;
    if (pl.debuffs.stun || pl.skillCds[slotIdx] > 0) return;
    const skillId = this.save.equippedSkills[slotIdx];
    const def = SKILLS[skillId];
    if (!def) return;

    const lv = this.save.skillLevels[skillId] || 1;
    const st = this.computeStats();
    pl.skillCds[slotIdx] = def.cooldown * (1 - st.cdr);
    pl.castTimer = 0.22;

    this.save.skillsCast = (this.save.skillsCast || 0) + 1;
    if (!this.save.usedSkills.includes(skillId)) this.save.usedSkills.push(skillId);
    if (this.save.skillsCast >= 15) this.unlockAchievement("skill_master");

    const dmg = Math.round(def.baseDamage * (1 + (lv - 1) * 0.25) * st.skillPow);
    const cx = pl.x + pl.w / 2;
    const cy = pl.y + pl.h / 2;

    if (skillId === "throwing_knives") {
      this.audio.playSkill(false);
      const count = 3 + Math.min(2, lv - 1);
      for (let i = 0; i < count; i++) {
        const ang = (i - (count - 1) / 2) * 0.14;
        this.projectiles.push({
          fromPlayer: true, x: cx, y: cy, vx: Math.cos(ang) * 560 * pl.facing, vy: Math.sin(ang) * 560,
          r: 6, dmg, color: "#e2e8f0", life: 1.2, gravity: 0, critBonus: 0.2,
        });
      }
    } else if (skillId === "fire_bomb") {
      this.audio.playSkill(false);
      this.projectiles.push({
        fromPlayer: true, x: cx, y: cy - 6, vx: 360 * pl.facing, vy: -340,
        r: 10, dmg, color: "#f97316", life: 2.0, gravity: 920, explodeRadius: 95 + lv * 16, debuff: "burn",
      });
    } else if (skillId === "shockwave") {
      this.audio.playExplosion();
      this.addShake(0.28, 9);
      const rad = 175 + lv * 22;
      this.spawnParticles(cx, cy + 12, "#a855f7", 24);
      const targets = this.boss && !this.boss.dead ? [...this.enemies, this.boss] : this.enemies;
      for (const e of targets) {
        if (e.dead) continue;
        const dx = e.x + e.w / 2 - cx;
        const dy = e.y + e.h / 2 - cy;
        if (Math.hypot(dx, dy) <= rad) {
          this.damageEnemy(e, dmg, false, Math.sign(dx || 1) * 420, { type: "stun", chance: 0.45, duration: 1.2 });
        }
      }
    } else if (skillId === "knife_rain") {
      this.audio.playSkill(false);
      for (let i = 0; i < 7; i++) {
        const ang = -0.55 + (i / 6) * 1.1;
        this.projectiles.push({
          fromPlayer: true, x: cx, y: cy - 18, vx: Math.cos(ang) * 520 * pl.facing, vy: Math.sin(ang) * 520,
          r: 5, dmg, color: "#38bdf8", life: 1.3, gravity: 0,
        });
      }
    } else if (skillId === "blood_shield") {
      this.audio.playLevelUp();
      pl.shieldHp = 45 + lv * 20;
      pl.shieldTimer = 6 + lv;
      this.healPlayer(18 + lv * 8, true);
      this.spawnParticles(cx, cy, "#ef4444", 18);
    } else if (skillId === "meteor") {
      this.audio.playSkill(true);
      this.skyDarken = 0.65;
      const count = lv >= 4 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const tx = Math.max(80, Math.min(this.worldW - 80, cx + pl.facing * (150 + i * 110)));
        this.meteors.push({
          x: tx - pl.facing * 140,
          y: pl.y - 520 - i * 80,
          tx,
          ty: this.groundY(tx, pl.y),
          vx: pl.facing * 260,
          vy: 740,
          radius: 115 + lv * 18,
          dmg,
          burn: lv >= 3,
        });
      }
    }
  }

  applyBuff(buffId) {
    const def = BUFFS[buffId];
    if (!def) return;
    this.player.buffs[buffId] = def.duration;
    this.floatingTexts.push({ x: this.player.x, y: this.player.y - 16, text: def.name.id, color: def.color, t: 1.2 });
  }

  healPlayer(amount, showText = true) {
    const pl = this.player;
    const mult = pl.debuffs.curse ? 0.5 : 1;
    const actual = Math.round(amount * mult);
    pl.hp = Math.min(pl.maxHp, pl.hp + actual);
    if (showText) this.floatingTexts.push({ x: pl.x + 12, y: pl.y - 8, text: `+${actual}`, color: "#4ade80", t: 0.9 });
  }

  damagePlayer(rawDmg, debuffType = null) {
    const pl = this.player;
    if (pl.invuln > 0 || this.state !== "playing") return;
    const st = this.computeStats();
    let dmg = Math.max(2, Math.round(rawDmg * (1 - st.dr)));
    if (pl.shieldHp > 0) {
      const absorbed = Math.min(pl.shieldHp, dmg);
      pl.shieldHp -= absorbed;
      dmg -= absorbed;
      this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h / 2, "#ef4444", 10);
    }
    if (dmg > 0) {
      pl.hp -= dmg;
      if (this.boss && this.boss.awake && !this.boss.dead) this.bossHitTaken = true;
      this.floatingTexts.push({ x: pl.x + 10, y: pl.y - 8, text: `-${dmg}`, color: "#ef4444", t: 0.9 });
      this.audio.playHurt();
      this.addShake(0.18, 6);
    }
    pl.invuln = 0.72; // Generous i-frames to prevent unfair multi-hits
    if (debuffType && DEBUFFS[debuffType] && Math.random() < 0.6) {
      pl.debuffs[debuffType] = { t: 4, tick: 0.8 };
    }
    if (pl.hp <= 0) {
      if (pl.buffs.immortal_will) {
        delete pl.buffs.immortal_will;
        pl.hp = Math.round(pl.maxHp * 0.25);
        pl.invuln = 1.6;
        this.floatingTexts.push({ x: pl.x, y: pl.y - 20, text: "IMMORTAL WILL!", color: "#fbbf24", t: 1.5 });
        return;
      }
      pl.hp = 0;
      this.state = "dead";
      this.audio.playDeath();
      this.save.bestScore = Math.max(this.save.bestScore, this.score);
      this.save.totalPlaytime += Math.round(this.runTime);
      this.cb.onSave?.();
      this.cb.onRunEnd?.(false);
    }
  }

  damageEnemy(e, dmg, isCrit, kbX, debuff) {
    e.hp -= dmg;
    e.hitFlash = 0.14;
    if (e === this.boss) e.awake = true;
    if (e !== this.boss) { e.vx = kbX * (e.type === "tank" ? 0.35 : 0.75); e.kbT = 0.18; }
    this.hitStop = isCrit ? 0.045 : 0.022;
    if (isCrit) {
      this.save.critHits = (this.save.critHits || 0) + 1;
      this.addShake(0.12, 5);
    }
    this.audio.playHit(isCrit);
    this.spawnParticles(e.x + e.w / 2, e.y + e.h / 2, isCrit ? "#fbbf24" : "#dc2626", isCrit ? 10 : 6);
    this.floatingTexts.push({
      x: e.x + e.w / 2,
      y: e.y - 6,
      text: isCrit ? `${dmg}!` : `${dmg}`,
      color: isCrit ? "#fbbf24" : "#f8fafc",
      t: 0.85,
    });
    if (debuff && Math.random() < debuff.chance) {
      e.debuffs[debuff.type] = { t: debuff.duration, tick: 0.7 };
    }
    if (e.hp <= 0 && !e.dead) {
      e.dead = true;
      this.onEnemyKilled(e);
    }
  }

  onEnemyKilled(e) {
    this.audio.playDeath();
    this.spawnParticles(e.x + e.w / 2, e.y + e.h / 2, "#ef4444", 16);
    const isBoss = e === this.boss;
    const scoreGain = isBoss ? 600 + this.world * 150 : e.score;
    const soulGain = isBoss ? 120 + this.world * 30 : e.souls;
    const expGain = isBoss ? 140 : e.exp;
    this.score += scoreGain;
    this.save.souls += soulGain;
    this.save.totalKills++;
    this.save.weaponMastery[this.save.equippedWeapon] = (this.save.weaponMastery[this.save.equippedWeapon] || 0) + 1;
    this.unlockAchievement("first_blood");
    if (isBoss) {
      this.save.bossesDefeated++;
      this.unlockAchievement("boss_slayer");
      this.applyBuff("blood_rage");
    }
    if (!isBoss) this.killedInWorld++;
    this.gainExp(expGain);
    if (isBoss) this.onBossDefeated();
    this.checkMissions();
  }

  gainExp(amount) {
    const pl = this.player;
    pl.exp += amount;
    while (pl.exp >= pl.expNext) {
      pl.exp -= pl.expNext;
      pl.level++;
      pl.expNext = Math.round(pl.expNext * 1.35);
      pl.maxHp += 12;
      pl.hp = Math.min(pl.maxHp, pl.hp + 25);
      pl.baseAtk += 2;
      pl.baseDef += 1;
      this.audio.playLevelUp();
      this.floatingTexts.push({ x: pl.x, y: pl.y - 24, text: `LEVEL UP! LV ${pl.level}`, color: "#fbbf24", t: 1.4 });
    }
  }

  unlockAchievement(id) {
    if (!this.save.achievements.includes(id)) {
      this.save.achievements.push(id);
    }
  }

  checkMissions() {
    for (const m of MISSIONS) {
      if (this.save.claimedMissions.includes(m.id)) continue;
      let val = 0;
      if (m.id === "kill_20") val = this.save.totalKills;
      if (m.id === "defeat_boss") val = this.save.bossesDefeated;
      if (m.id === "crit_10") val = this.save.critHits;
      if (m.id === "use_skills") val = this.save.usedSkills.length;
      if (m.id === "no_hit_stage") val = this.save.hitlessClears;
      if (val >= m.target) {
        this.save.claimedMissions.push(m.id);
        this.save.souls += m.rewardSouls;
        this.floatingTexts.push({ x: this.player.x, y: this.player.y - 32, text: `+${m.rewardSouls} SOULS!`, color: "#fbbf24", t: 1.4 });
      }
    }
  }

  generateRewards() {
    const pickRarity = () => {
      const total = RARITIES.reduce((s, r) => s + r.weight, 0);
      let roll = Math.random() * total;
      for (const r of RARITIES) {
        roll -= r.weight;
        if (roll <= 0) return r;
      }
      return RARITIES[0];
    };
    const templates = [
      (r) => ({ title: `Blood Surge (+${Math.round(5 * r.mult)} ATK)`, desc: "Boost Attack Power for this run", rarity: r, apply: () => { this.player.runBonuses.atk += Math.round(5 * r.mult); } }),
      (r) => ({ title: `Abyssal Heart (+${Math.round(25 * r.mult)} Max HP & Heal)`, desc: "Increase Max HP and heal", rarity: r, apply: () => { const add = Math.round(25 * r.mult); this.player.maxHp += add; this.healPlayer(add + 20, false); } }),
      (r) => ({ title: `Iron Bastion (+${Math.round(4 * r.mult)} DEF)`, desc: "Increase Physical Defense", rarity: r, apply: () => { this.player.runBonuses.def += Math.round(4 * r.mult); } }),
      (r) => ({ title: `Arcane Echo (+${Math.round(15 * r.mult)}% Skill Power)`, desc: "Amplify all Skill damage", rarity: r, apply: () => { this.player.runBonuses.skill += 0.15 * r.mult; } }),
      (r) => ({ title: `Soul Cache (+${Math.round(40 * r.mult)} Souls)`, desc: "Permanent currency for Shop", rarity: r, apply: () => { this.save.souls += Math.round(40 * r.mult); } }),
      (r) => ({ title: `Immortal Will`, desc: "Prevents death once (25% HP)", rarity: r, apply: () => { this.applyBuff("immortal_will"); } }),
      (r) => ({ title: `Blood Harvest`, desc: "12% Lifesteal buff", rarity: r, apply: () => { this.applyBuff("blood_harvest"); } }),
    ];
    const out = [];
    const used = new Set();
    while (out.length < 3) {
      const idx = Math.floor(Math.random() * templates.length);
      if (used.has(idx)) continue;
      used.add(idx);
      out.push(templates[idx](pickRarity()));
    }
    return out;
  }

  addShake(dur, mag) {
    if (this.save.settings.graphics === "LOW") return;
    this.shakeTime = Math.max(this.shakeTime, dur);
    this.shakeMag = Math.max(this.shakeMag, mag);
  }

  spawnParticles(x, y, color, count) {
    const mult = this.save.settings.graphics === "LOW" ? 0.35 : this.save.settings.graphics === "MEDIUM" ? 0.65 : 1;
    const n = Math.max(2, Math.round(count * mult));
    for (let i = 0; i < n; i++) {
      if (this.particles.length > 160) this.particles.shift();
      this.particles.push({
        x, y,
        vx: (Math.random() - 0.5) * 280,
        vy: (Math.random() - 0.7) * 260,
        size: 3 + Math.random() * 4,
        color,
        life: 0.25 + Math.random() * 0.35,
      });
    }
  }

  rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  // ---------------------------------------------------------------------------------------------
  // Tile physics
  // ---------------------------------------------------------------------------------------------
  groundY(x, fromY) {
    const tx = Math.floor(x / TS);
    let ty = Math.max(0, Math.floor(fromY / TS));
    for (let i = 0; i < 80 && ty < this.th; i++, ty++) {
      const v = this.tile(tx, ty);
      if (v === 1 || v === 2) return ty * TS;
    }
    return fromY + 500;
  }

  /** row of the one-way platform the body stands on, or -1 (solid ground under any foot tile => no drop) */
  platformRowUnder(b) {
    const ty = Math.floor((b.y + b.h + 1) / TS);
    const x0 = Math.floor(b.x / TS), x1 = Math.floor((b.x + b.w - 0.01) / TS);
    let plat = false;
    for (let tx = x0; tx <= x1; tx++) {
      const v = this.tile(tx, ty);
      if (v === 1) return -1;
      if (v === 2) plat = true;
    }
    return plat ? ty : -1;
  }

  hasLOS(ax, ay, bx, by) {
    const dist = Math.hypot(bx - ax, by - ay);
    const n = Math.ceil(dist / 14);
    for (let i = 1; i < n; i++) {
      const f = i / n;
      if (this.tile(Math.floor((ax + (bx - ax) * f) / TS), Math.floor((ay + (by - ay) * f) / TS)) === 1) return false;
    }
    return true;
  }

  pushX(b) {
    const right = b.vx > 0;
    const y0 = Math.floor(b.y / TS), y1 = Math.floor((b.y + b.h - 0.01) / TS);
    const tx = right ? Math.floor((b.x + b.w - 0.01) / TS) : Math.floor(b.x / TS);
    for (let ty = y0; ty <= y1; ty++) {
      if (this.tile(tx, ty) === 1) {
        b.x = right ? tx * TS - b.w : (tx + 1) * TS;
        return right ? 1 : -1;
      }
    }
    return 0;
  }

  pushY(b, prevBottom, dropRow) {
    const x0 = Math.floor(b.x / TS), x1 = Math.floor((b.x + b.w - 0.01) / TS);
    if (b.vy >= 0) {
      const ty = Math.floor((b.y + b.h - 0.001) / TS);
      for (let tx = x0; tx <= x1; tx++) {
        const v = this.tile(tx, ty);
        if (v === 1 || (v === 2 && ty !== dropRow && prevBottom <= ty * TS + 1)) {
          if (b.y + b.h > ty * TS) { b.y = ty * TS - b.h; return 1; }
        }
      }
    } else {
      const ty = Math.floor(b.y / TS);
      for (let tx = x0; tx <= x1; tx++) {
        if (this.tile(tx, ty) === 1) { b.y = (ty + 1) * TS; return -1; }
      }
    }
    return 0;
  }

  /** axis-separated, sub-stepped movement against the tile grid (solid + one-way platforms) */
  moveBody(b, dt, dropRow = false) {
    const sp = Math.max(Math.abs(b.vx), Math.abs(b.vy)) * dt;
    const n = Math.max(1, Math.ceil(sp / 10));
    const s = dt / n;
    let hitX = 0, hitY = 0, ground = false;
    for (let i = 0; i < n; i++) {
      b.x += b.vx * s;
      if (b.vx !== 0) { const r = this.pushX(b); if (r) { hitX = r; b.vx = 0; } }
      const prevBottom = b.y + b.h;
      b.y += b.vy * s;
      const r = this.pushY(b, prevBottom, dropRow);
      if (r === 1) { ground = true; b.vy = 0; hitY = 1; } else if (r === -1) { b.vy = 0; hitY = -1; }
    }
    return { hitX, hitY, ground };
  }

  // ---------------------------------------------------------------------------------------------
  // Main update
  // ---------------------------------------------------------------------------------------------
  update(dt) {
    if (this.state === "cinematic") {
      this.time += dt;
      this.updateCinematic(dt);
      return;
    }
    if (this.state !== "playing") return;
    if (this.transition) { this.updateTransition(dt); return; }
    if (this.hitStop > 0) {
      this.hitStop -= dt;
      return;
    }
    this.runTime += dt;
    if (this.bannerTimer > 0) this.bannerTimer -= dt;
    if (this.shakeTime > 0) this.shakeTime -= dt;
    if (this.skyDarken > 0) this.skyDarken = Math.max(0, this.skyDarken - dt * 0.7);

    this.updatePlayer(dt);
    this.updateEnemies(dt);
    this.updateBoss(dt);
    this.updateProjectiles(dt);
    this.updateMeteors(dt);
    this.updateEffects(dt);

    this.discTimer -= dt;
    if (this.discTimer <= 0) { this.discTimer = 0.12; this.revealAround(); }
    const near = this.nearbyInteract();
    this.prompt = near;

    // Camera smooth follow (both axes)
    const pl = this.player;
    const W = this.canvas.width, H = this.canvas.height;
    const tx = Math.max(0, Math.min(this.worldW - W, pl.x + pl.w / 2 - W / 2 + pl.facing * 50));
    const ty = Math.max(0, Math.min(this.worldH - H, pl.y + pl.h / 2 - H * 0.56));
    this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 8);
    this.camera.y += (ty - this.camera.y) * Math.min(1, dt * 6);
  }

  updateTransition(dt) {
    const tr = this.transition;
    this.time += dt;
    tr.t += dt;
    if (tr.phase === "out" && tr.t >= tr.dur) {
      tr.action();
      tr.phase = "in";
      tr.t = 0;
    } else if (tr.phase === "in" && tr.t >= tr.dur) {
      this.transition = null;
    }
    if (this.bannerTimer > 0) this.bannerTimer -= dt;
  }

  onBossDefeated() {
    const e = this.explore();
    e.bosses[this.world] = true;
    if (!this.bossHitTaken) {
      this.save.hitlessClears++;
      this.unlockAchievement("untouchable");
      this.checkMissions();
    }
    this.audio.startBgm("combat");
    if (this.world === FINAL_WORLD) {
      this.unlockAchievement("abyss_conqueror");
      this.save.bestScore = Math.max(this.save.bestScore, this.score);
      this.cb.onSave?.();
      this.state = "victory";
      this.cb.onRunEnd?.(true);
    } else {
      this.state = "reward";
      this.cb.onRewardOpen?.(this.generateRewards());
    }
  }

  updatePlayer(dt) {
    const pl = this.player;
    const st = this.computeStats();

    pl.animTime += dt;
    if (pl.atkTimer > 0) pl.atkTimer -= dt;
    if (pl.atkVisual > 0) pl.atkVisual -= dt;
    if (pl.comboReset > 0) { pl.comboReset -= dt; if (pl.comboReset <= 0) pl.combo = 0; }
    if (pl.dashCd > 0) pl.dashCd -= dt;
    if (pl.invuln > 0) pl.invuln -= dt;
    if (pl.castTimer > 0) pl.castTimer -= dt;
    if (pl.shieldTimer > 0) { pl.shieldTimer -= dt; if (pl.shieldTimer <= 0) pl.shieldHp = 0; }
    if (this.jumpBuffer > 0) this.jumpBuffer -= dt;
    if (this.dropTimer > 0) this.dropTimer -= dt;
    for (let i = 0; i < 3; i++) if (pl.skillCds[i] > 0) pl.skillCds[i] = Math.max(0, pl.skillCds[i] - dt);

    for (const k of Object.keys(pl.buffs)) {
      pl.buffs[k] -= dt;
      if (pl.buffs[k] <= 0) delete pl.buffs[k];
    }
    for (const k of Object.keys(pl.debuffs)) {
      const d = pl.debuffs[k];
      d.t -= dt;
      d.tick -= dt;
      if (d.tick <= 0 && DEBUFFS[k]?.dps) {
        d.tick = 1.0;
        pl.hp = Math.max(1, pl.hp - DEBUFFS[k].dps);
      }
      if (d.t <= 0) delete pl.debuffs[k];
    }

    let move = this.touch.moveX;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) move -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) move += 1;
    move = Math.max(-1, Math.min(1, move));
    const downHeld = this.keys.has("KeyS") || this.keys.has("ArrowDown") || this.touch.moveY > 0.6;

    if (pl.dashTimer > 0) {
      pl.dashTimer -= dt;
      this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h / 2, "#dc2626", 1);
    } else {
      if (Math.abs(move) > 0.1) {
        pl.facing = move > 0 ? 1 : -1;
        pl.vx = move * st.speed;
      } else {
        pl.vx *= Math.pow(pl.grounded ? 1e-7 : 1e-5, dt);
      }
      pl.vy += GRAVITY * dt;
      if (pl.vy > 1100) pl.vy = 1100;
    }

    if (pl.grounded) {
      pl.coyote = 0.11;
      pl.jumpsLeft = 2;
    } else {
      pl.coyote -= dt;
    }

    // S + Jump while standing on a one-way platform: fall through ONLY that platform (lands on the next one below)
    if (this.jumpBuffer > 0 && downHeld && pl.grounded) {
      const row = this.platformRowUnder(pl);
      if (row >= 0) {
        this.jumpBuffer = 0;
        pl.dropRow = row;
        pl.dropT = 0.7;
        pl.grounded = false;
        pl.coyote = 0;
        pl.vy = Math.max(pl.vy, 80);
        this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h, "#94a3b8", 4);
      }
    }

    if (this.jumpBuffer > 0 && (pl.coyote > 0 || pl.jumpsLeft > 0)) {
      this.jumpBuffer = 0;
      const isDouble = pl.coyote <= 0;
      pl.vy = isDouble ? -540 : -600;
      pl.grounded = false;
      pl.coyote = 0;
      pl.jumpsLeft = Math.max(0, pl.jumpsLeft - 1);
      this.audio.playJump();
      this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h, isDouble ? "#fbbf24" : "#94a3b8", 6);
    }

    if (pl.dropRow === undefined) pl.dropRow = -1;
    if (pl.dropRow >= 0) {
      pl.dropT -= dt;
      // once the body is fully below that platform (or time ran out) normal landing rules apply again
      if (pl.y + pl.h > (pl.dropRow + 1) * TS + 2 || pl.dropT <= 0) pl.dropRow = -1;
    }
    const r = this.moveBody(pl, dt, pl.dropRow >= 0 ? pl.dropRow : false);
    pl.grounded = r.ground;

    for (const h of this.hazards) {
      if (this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, h.x, h.y, h.w, h.h)) {
        this.damagePlayer(8, h.type);
      }
    }

    for (const ch of this.chests) {
      if (!ch.opened && this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, ch.x, ch.y, ch.w, ch.h)) {
        ch.opened = true;
        const e = this.explore();
        (e.chests[this.world] = e.chests[this.world] || []).push(ch.id);
        this.save.souls += 35;
        this.score += 100;
        this.applyBuff("demonic_haste");
        this.audio.playLevelUp();
        this.spawnParticles(ch.x + 18, ch.y, "#fbbf24", 14);
        this.state = "reward";
        this.cb.onRewardOpen?.(this.generateRewards());
        break;
      }
    }
  }

  ledgeAhead(e) {
    const ax = e.vx > 0 ? e.x + e.w + 6 : e.x - 6;
    const tx = Math.floor(ax / TS);
    const fy = Math.floor((e.y + e.h + 4) / TS);
    for (let i = 0; i < 3; i++) {
      const v = this.tile(tx, fy + i);
      if (v === 1 || v === 2) return false;
    }
    return true;
  }

  updateEnemies(dt) {
    const pl = this.player;
    const pcx = pl.x + pl.w / 2, pcy = pl.y + pl.h / 2;
    for (const e of this.enemies) {
      if (e.dead) continue;
      let ecx = e.x + e.w / 2, ecy = e.y + e.h / 2;
      if (Math.abs(ecx - pcx) > 1300 || Math.abs(ecy - pcy) > 900) continue; // far away: dormant
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.cd > 0) e.cd -= dt;
      if (e.kbT > 0) e.kbT -= dt;
      if (e.jumpCd > 0) e.jumpCd -= dt;

      let stunned = false;
      for (const k of Object.keys(e.debuffs)) {
        const d = e.debuffs[k];
        d.t -= dt;
        d.tick -= dt;
        if (k === "stun") stunned = true;
        if (d.tick <= 0 && DEBUFFS[k]?.dps) {
          d.tick = 0.8;
          this.damageEnemy(e, DEBUFFS[k].dps, false, 0, null);
        }
        if (d.t <= 0) delete e.debuffs[k];
      }
      if (e.dead) continue;

      const dx = pcx - ecx;
      const dy = pcy - ecy;
      const dist = Math.hypot(dx, dy);
      e.losT -= dt;
      if (e.losT <= 0) {
        e.losT = 0.15;
        e.los = dist < e.aggro * 1.35 && this.hasLOS(ecx, ecy, pcx, pcy);
      }
      const aggro = !stunned && e.los && dist < (e.state === "chase" ? e.aggro * 1.3 : e.aggro);
      e.state = aggro ? "chase" : "patrol";

      if (stunned) {
        e.vx *= 0.85;
      } else if (e.windup > 0) {
        e.windup -= dt;
        e.vx *= 0.85;
        if (e.windup <= 0) {
          if (e.type === "archer" || e.type === "mage") {
            const ang = Math.atan2(dy, dx);
            this.projectiles.push({
              fromPlayer: false, x: ecx, y: ecy,
              vx: Math.cos(ang) * 320, vy: Math.sin(ang) * 320,
              r: 6, dmg: e.dmg, color: e.type === "mage" ? "#f472b6" : "#a3e635", life: 2.2, gravity: 0,
            });
          } else if (dist <= e.range + 22) {
            this.damagePlayer(e.dmg, e.type === "elite" ? "bleed" : null);
          }
          e.cd = e.cooldown;
        }
      } else if (aggro) {
        e.facing = dx >= 0 ? 1 : -1;
        if (dist <= e.range && e.cd <= 0) {
          e.windup = e.type === "tank" ? 0.5 : 0.32;
        } else if (e.flies) {
          e.vx = (dx / (dist || 1)) * e.speed;
          e.vy = (dy / (dist || 1)) * e.speed;
        } else if (e.kbT <= 0) {
          const keep = (e.type === "archer" || e.type === "mage") && dist < 170 ? -1 : 1;
          const near = (e.type === "archer" || e.type === "mage") && dist < e.range * 0.85 && dist > 170;
          e.vx = near ? 0 : e.facing * e.speed * keep;
        }
      } else {
        if (e.flies) {
          if (e.kbT <= 0) { e.vx = e.facing * e.speed * 0.3; e.vy = Math.sin(this.time * 1.6 + e.patrolOrigin) * 22; }
        } else if (e.kbT <= 0) {
          if (Math.abs(e.x - e.patrolOrigin) > 90) e.facing = e.x > e.patrolOrigin ? -1 : 1;
          e.vx = e.facing * e.speed * 0.4;
        }
      }

      if (!e.flies) {
        if (e.grounded && e.vx !== 0 && e.kbT <= 0 && this.ledgeAhead(e)) {
          if (aggro) e.vx = 0;
          else { e.facing = -e.facing; e.patrolOrigin = e.x; e.vx = 0; }
        }
        e.vy += GRAVITY * dt;
        if (e.vy > 1000) e.vy = 1000;
      }
      const r = this.moveBody(e, dt, false);
      e.grounded = r.ground;
      if (r.hitX) {
        if (e.flies) e.facing = -r.hitX;
        else if (aggro && e.grounded && e.jumpCd <= 0) { e.vy = -470; e.jumpCd = 0.8; }
        else if (!aggro) { e.facing = -r.hitX; e.patrolOrigin = e.x; }
      }
      if (e.flies && r.hitY) e.vy = -r.hitY * 30;
      if (!aggro && !e.flies && !e.kbT) e.vx *= 1;
    }
  }

  updateBoss(dt) {
    const b = this.boss;
    if (!b || b.dead) return;
    const pl = this.player;
    const pcx = pl.x + pl.w / 2;
    const inArena = pcx > b.ax0 - 380 && pcx < b.ax1 + 380 && Math.abs(pl.y + pl.h - b.floorY) < 420;
    if (!b.awake) {
      if (inArena && this.hasLOS(b.x + b.w / 2, b.y + b.h / 2, pcx, pl.y + pl.h / 2)) {
        b.awake = true;
        this.bossHitTaken = false;
        this.bannerText = `${b.name.id} — ${b.title.id}`;
        this.bannerTimer = 3.2;
        this.audio.startBgm("boss");
      }
      return;
    }
    if (Math.abs(pcx - (b.ax0 + b.ax1) / 2) > (b.ax1 - b.ax0) / 2 + 1100 || Math.abs(pl.y - b.floorY) > 900) {
      b.awake = false; b.hp = b.maxHp; b.phase = 1; b.windup = 0; b.telegraphText = "";
      this.audio.startBgm("combat");
      return;
    }
    if (b.hitFlash > 0) b.hitFlash -= dt;
    if (b.cd > 0) b.cd -= dt;

    if (b.phase === 1 && b.hp <= b.maxHp * 0.5) {
      b.phase = 2;
      this.bannerText = "FASE 2: AMARAH ABYSS!";
      this.bannerTimer = 2.4;
      this.addShake(0.35, 10);
      this.audio.playExplosion();
    }

    const dx = pcx - (b.x + b.w / 2);
    b.facing = dx >= 0 ? 1 : -1;
    const sameLevel = Math.abs(pl.y + pl.h - b.floorY) < 110;

    if (b.windup > 0) {
      b.windup -= dt;
      if (b.windup <= 0) {
        if (b.pattern === 0) {
          b.vx = b.facing * (b.phase === 2 ? 520 : 380);
          if (Math.abs(dx) < 130 && sameLevel) this.damagePlayer(b.dmg, "bleed");
        } else if (b.pattern === 1) {
          const count = b.phase === 2 ? 7 : 5;
          for (let i = 0; i < count; i++) {
            const ang = -Math.PI + (i / (count - 1)) * Math.PI;
            this.projectiles.push({
              fromPlayer: false, x: b.x + b.w / 2, y: b.y + 30,
              vx: Math.cos(ang) * 290, vy: Math.sin(ang) * 290,
              r: 8, dmg: Math.round(b.dmg * 0.8), color: "#f43f5e", life: 2.8, gravity: 0,
            });
          }
        } else {
          this.addShake(0.25, 8);
          this.spawnParticles(b.x + b.w / 2, b.floorY - 5, "#fbbf24", 18);
          if (Math.abs(dx) < 200 && pl.grounded && sameLevel) this.damagePlayer(Math.round(b.dmg * 1.1), "stun");
        }
        b.telegraphText = "";
        b.cd = b.phase === 2 ? 1.2 : 1.75;
        b.pattern = (b.pattern + 1) % 3;
      }
    } else if (b.cd <= 0) {
      b.windup = b.phase === 2 ? 0.55 : 0.72;
      b.telegraphText = b.pattern === 0 ? "CLEAVE!" : b.pattern === 1 ? "ABYSS VOLLEY!" : "SHOCK SLAM!";
    } else {
      b.vx += (b.facing * (b.phase === 2 ? 140 : 95) - b.vx) * Math.min(1, dt * 4);
    }

    b.x = Math.max(b.ax0, Math.min(b.ax1 - b.w, b.x + b.vx * dt));
    b.y = b.floorY - b.h;
    b.vx *= Math.pow(0.15, dt);
  }

  updateProjectiles(dt) {
    const pl = this.player;
    const targets = this.boss && !this.boss.dead ? [...this.enemies, this.boss] : this.enemies;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.vy += (p.gravity || 0) * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      let hit = p.life <= 0 || this.tile(Math.floor(p.x / TS), Math.floor(p.y / TS)) === 1;
      if (p.fromPlayer) {
        for (const e of targets) {
          if (e.dead) continue;
          if (this.rectsOverlap(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2, e.x, e.y, e.w, e.h)) {
            hit = true;
            if (!p.explodeRadius) {
              const isCrit = Math.random() < (this.computeStats().critChance + (p.critBonus || 0));
              this.damageEnemy(e, isCrit ? Math.round(p.dmg * 1.6) : p.dmg, isCrit, Math.sign(p.vx) * 140, null);
            }
            break;
          }
        }
        if (hit && p.explodeRadius) {
          this.audio.playExplosion();
          this.addShake(0.2, 7);
          this.spawnParticles(p.x, p.y, "#f97316", 20);
          for (const e of targets) {
            if (e.dead) continue;
            if (Math.hypot(e.x + e.w / 2 - p.x, e.y + e.h / 2 - p.y) <= p.explodeRadius) {
              this.damageEnemy(e, p.dmg, false, 0, { type: "burn", chance: 1, duration: 4 });
            }
          }
        }
      } else if (this.rectsOverlap(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2, pl.x, pl.y, pl.w, pl.h)) {
        hit = true;
        this.damagePlayer(p.dmg);
      }

      if (hit) this.projectiles.splice(i, 1);
    }
  }

  updateMeteors(dt) {
    const targets = this.boss && !this.boss.dead ? [...this.enemies, this.boss] : this.enemies;
    for (let i = this.meteors.length - 1; i >= 0; i--) {
      const m = this.meteors[i];
      m.x += m.vx * dt;
      m.y += m.vy * dt;
      this.spawnParticles(m.x, m.y, "#f97316", 2);
      if (m.y >= m.ty) {
        this.audio.playExplosion();
        this.addShake(0.38, 13);
        this.spawnParticles(m.x, m.ty, "#fbbf24", 28);
        for (const e of targets) {
          if (e.dead) continue;
          if (Math.hypot(e.x + e.w / 2 - m.x, e.y + e.h / 2 - m.ty) <= m.radius) {
            this.damageEnemy(e, m.dmg, true, Math.sign(e.x - m.x) * 350, m.burn ? { type: "burn", chance: 1, duration: 5 } : null);
          }
        }
        this.meteors.splice(i, 1);
      }
    }
  }

  updateEffects(dt) {
    this.time += dt;
    const pl = this.player;
    if (pl && pl.dashTimer > 0) {
      if (this.afterimages.length < 14 && Math.floor(this.time * 60) % 2 === 0) {
        this.afterimages.push({ x: pl.x, y: pl.y, w: pl.w, h: pl.h, facing: pl.facing, t: 0.22, maxT: 0.22 });
      }
    }
    for (let i = this.afterimages.length - 1; i >= 0; i--) {
      this.afterimages[i].t -= dt;
      if (this.afterimages[i].t <= 0) this.afterimages.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t -= dt;
      r.r = r.maxR * (1 - r.t / r.maxT);
      if (r.t <= 0) this.rings.splice(i, 1);
    }
    for (const m of this.ambientMotes) {
      m.y += m.speedY * dt;
      m.x += Math.sin(this.time * 1.2 + m.phase) * 12 * dt + m.speedX * dt;
      if (m.y < -10) m.y = 730;
      if (m.x < 0) m.x += 1280;
      if (m.x > 1280) m.x -= 1280;
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 420 * dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.slashEffects.length - 1; i >= 0; i--) {
      this.slashEffects[i].t -= dt;
      if (this.slashEffects[i].t <= 0) this.slashEffects.splice(i, 1);
    }
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.t -= dt;
      f.y -= 36 * dt;
      if (f.t <= 0) this.floatingTexts.splice(i, 1);
    }
  }

  drawGlow(ctx, x, y, radius, color, alpha = 0.65) {
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(x, y, 2, x, y, radius);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.28, color);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** draws the equipped weapon in the hand. Origin = player's top-centre, +x = facing direction. */
  drawHeldWeapon(ctx, pl, wId) {
    const easeOut = (p) => 1 - Math.pow(1 - p, 3);
    const swing = pl.atkVisual > 0 ? 1 - pl.atkVisual / 0.18 : -1; // 0..1 while attacking, else -1
    const odd = pl.combo % 2 === 1;
    const lerp = (a, b, p) => a + (b - a) * p;
    const draw = (key, x, y, ang, pivot) => {
      const spr = this.sprites["weapon_" + key];
      if (!spr) return;
      ctx.save();
      ctx.translate(Math.round(x), Math.round(y));
      ctx.rotate(ang);
      ctx.drawImage(spr, -pivot[0] * 2, -pivot[1] * 2);
      ctx.restore();
    };
    const hx = 11, hy = pl.h - 26; // hand position relative to the body
    if (wId === "rusted_sword") {
      const ang = swing < 0 ? -0.2 + Math.sin(pl.animTime * 3) * 0.03 : odd ? lerp(-1.15, 1.3, easeOut(swing)) : lerp(1.3, -0.95, easeOut(swing));
      draw("sword", hx + (swing >= 0 ? 6 * Math.sin(swing * Math.PI) : 0), hy, ang, [5.4, 14.7]);
    } else if (wId === "butcher_axe") {
      const ang = swing < 0 ? -0.4 + Math.sin(pl.animTime * 2.4) * 0.03 : odd ? lerp(-1.35, 1.55, easeOut(swing)) : lerp(-0.9, 1.7, easeOut(swing));
      draw("axe", hx + 1 + (swing >= 0 ? 6 * Math.sin(swing * Math.PI) : 0), hy + 2, ang, [8.0, 18.5]);
    } else if (wId === "twin_daggers") {
      const mainAng = swing >= 0 && odd ? lerp(-1.0, 1.25, easeOut(swing)) : -0.12;
      const offAng = swing >= 0 && !odd ? lerp(-1.0, 1.25, easeOut(swing)) : -0.5;
      draw("dual", hx - 7, hy + 3, offAng, [4.8, 16.5]); // off-hand (behind)
      draw("dual", hx + 1, hy, mainAng, [4.8, 16.5]);    // main hand
    } else {
      // spear (no reference art): simple glowing shaft
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = "#c084fc";
      ctx.fillRect(hx - 2, hy - 20, 7, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(hx, hy - 18, 3, 18);
      ctx.restore();
    }
  }

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const biome = this.getBiome();
    const t = this.time || 0;

    ctx.save();
    ctx.imageSmoothingEnabled = false;

    // 1. Deep Atmospheric Gothic Dungeon Sky / Sunset Horizon + Giant Luminous Moon
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, biome.skyTop);
    grad.addColorStop(0.52, biome.skyBottom);
    grad.addColorStop(0.82, "rgba(190, 38, 72, 0.32)");
    grad.addColorStop(1, biome.bgFar);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Giant glowing pale-gold moon behind the ramparts (cinematic Dead Cells horizon)
    const moonX = Math.round(W * 0.22 - (this.camera.x * 0.04) % (W * 0.5));
    const moonY = Math.round(H * 0.28);
    this.drawGlow(ctx, moonX, moonY, 210, "#fb7185", 0.24);
    this.drawGlow(ctx, moonX, moonY, 128, "#fef08a", 0.36);
    ctx.save();
    ctx.fillStyle = "#fef9c3";
    ctx.beginPath();
    ctx.arc(moonX, moonY, 56, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(moonX - 10, moonY + 6, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle background dungeon stone brick masonry
    ctx.fillStyle = "rgba(255,255,255,0.03)";
    const brickOff = Math.floor((this.camera.x * 0.12) % 48);
    for (let y = 0; y < H; y += 24) {
      const rowShift = (y / 24) % 2 === 0 ? 0 : 24;
      ctx.fillRect(0, y, W, 2);
      for (let x = -48 - brickOff + rowShift; x < W + 48; x += 48) {
        ctx.fillRect(Math.floor(x), y, 2, 24);
      }
    }

    // 2. Volumetric Diagonal Light Beams (Dead Cells prison atmosphere)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = biome.beamColor || "rgba(96, 165, 250, 0.08)";
    for (let i = -1; i < 6; i++) {
      const bx = i * 310 - ((this.camera.x * 0.15) % 310);
      ctx.beginPath();
      ctx.moveTo(bx, 0);
      ctx.lineTo(bx + 110, 0);
      ctx.lineTo(bx + 290, H);
      ctx.lineTo(bx + 140, H);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 3. Parallax Gothic Prison Arches, Iron Bars & Hanging Cages
    ctx.fillStyle = biome.bgFar;
    for (let i = -1; i < 10; i++) {
      const ax = Math.floor(i * 220 - ((this.camera.x * 0.22) % 220));
      // Tall gothic stone pillars
      ctx.fillRect(ax, 0, 34, H);
      // Pointed arch top
      ctx.fillRect(ax + 34, 0, 186, 68);
      ctx.fillRect(ax + 34, 68, 28, 26);
      ctx.fillRect(ax + 192, 68, 28, 26);
      // Prison bars inside arch
      ctx.fillStyle = "rgba(8, 12, 28, 0.45)";
      for (let b = 52; b < 200; b += 18) {
        ctx.fillRect(ax + b, 78, 4, H - 140);
      }
      ctx.fillStyle = biome.bgFar;
    }

    // Mid-ground diagonal support beams & hanging iron cages
    ctx.fillStyle = biome.bgMid;
    for (let i = -1; i < 9; i++) {
      const cx = Math.floor(i * 260 - ((this.camera.x * 0.38) % 260));
      // Hanging chain + prison cage
      const cageY = 170 + (i % 3) * 42;
      ctx.fillRect(cx + 98, 0, 4, cageY);
      ctx.fillRect(cx + 80, cageY, 40, 6);
      ctx.fillRect(cx + 80, cageY + 46, 40, 6);
      for (let bar = 0; bar <= 36; bar += 9) {
        ctx.fillRect(cx + 80 + bar, cageY, 4, 48);
      }
    }

    // Camera + Screen Shake
    const sx = this.shakeTime > 0 ? Math.round((Math.random() - 0.5) * this.shakeMag * 2) : 0;
    const sy = this.shakeTime > 0 ? Math.round((Math.random() - 0.5) * this.shakeMag * 2) : 0;
    const camX = Math.round(this.camera.x), camY = Math.round(this.camera.y);
    const cx0 = camX - 100, cx1 = camX + W + 100, cy0 = camY - 100, cy1 = camY + H + 100;
    ctx.translate(-camX + sx, -camY + sy);

    // 4. Floating ambient motes (anchored to the screen with parallax)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const m of this.ambientMotes) {
      const pulse = 0.25 + 0.35 * Math.sin(t * 2.4 + m.phase);
      ctx.fillStyle = biome.moonColor || "#38bdf8";
      ctx.globalAlpha = pulse;
      const mx = camX + ((((m.x - camX * 0.35) % 1280) + 1280) % 1280);
      const my = camY + ((((m.y - camY * 0.35) % 720) + 720) % 720);
      ctx.fillRect(Math.round(mx), Math.round(my), m.size, m.size);
    }
    ctx.restore();

    // 5. Tiles (solid rock with exposed edges + one-way ledges)
    const brickCol = biome.tileBrick || "#182138";
    const mossCol = biome.mossColor || "#235c5c";
    const mossLight = biome.mossLight || "#37857e";
    const tx0 = Math.max(0, Math.floor(camX / TS)), tx1 = Math.min(this.tw - 1, Math.floor((camX + W) / TS));
    const ty0 = Math.max(0, Math.floor(camY / TS)), ty1 = Math.min(this.th - 1, Math.floor((camY + H) / TS));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const v = this.grid[ty * this.tw + tx];
        if (v === 0) continue;
        const px = tx * TS, py = ty * TS;
        const hh = hash2(tx, ty);
        if (v === 2) {
          ctx.fillStyle = "#05070e";
          ctx.fillRect(px, py, TS, 12);
          ctx.fillStyle = biome.tileBody;
          ctx.fillRect(px, py + 2, TS, 8);
          ctx.fillStyle = biome.tileTop;
          ctx.fillRect(px, py, TS, 5);
          ctx.fillStyle = "rgba(255,255,255,0.18)";
          ctx.fillRect(px + 3, py, TS - 8, 2);
          if (this.tile(tx - 1, ty) !== 2) { ctx.fillStyle = "#1e293b"; ctx.fillRect(px + 2, py + 10, 4, 10); }
          if (this.tile(tx + 1, ty) !== 2) { ctx.fillStyle = "#1e293b"; ctx.fillRect(px + TS - 6, py + 10, 4, 10); }
          continue;
        }
        const up = this.tile(tx, ty - 1) !== 1, dn = this.tile(tx, ty + 1) !== 1;
        const lf = this.tile(tx - 1, ty) !== 1, rt = this.tile(tx + 1, ty) !== 1;
        ctx.fillStyle = biome.tileBody;
        ctx.fillRect(px, py, TS, TS);
        if (!(up || dn || lf || rt)) {
          if ((hh & 7) < 2) { ctx.fillStyle = brickCol; ctx.fillRect(px + 4, py + 5, 20, 9); ctx.fillRect(px + 12, py + 18, 16, 8); }
          continue;
        }
        ctx.fillStyle = brickCol;
        const sh = hh & 1 ? 0 : 6;
        ctx.fillRect(px + 3 + sh, py + 4, 20, 10);
        ctx.fillRect(px + 3, py + 18, 18 + sh, 10);
        if (up) {
          ctx.fillStyle = biome.tileTop;
          ctx.fillRect(px, py, TS, 7);
          ctx.fillStyle = "rgba(255,255,255,0.16)";
          ctx.fillRect(px + 3, py, TS - 9, 3);
          ctx.fillStyle = "#05070e";
          ctx.fillRect(px, py, TS, 2);
          if (hh % 5 === 0) {
            ctx.fillStyle = mossCol; ctx.fillRect(px + 4, py + 6, 18, 7);
            ctx.fillStyle = mossLight; ctx.fillRect(px + 6, py + 6, 11, 3);
          }
        }
        if (dn) {
          ctx.fillStyle = "#05070e";
          ctx.fillRect(px, py + TS - 4, TS, 4);
          if (hh % 4 === 0) { ctx.fillRect(px + 10, py + TS - 4, 8, 9); ctx.fillRect(px + 12, py + TS + 4, 4, 5); }
          if (hh % 9 === 0) { ctx.fillStyle = mossCol; ctx.fillRect(px + 14, py + TS - 2, 6, 12); }
        }
        if (lf) { ctx.fillStyle = "#05070e"; ctx.fillRect(px, py, 3, TS); }
        if (rt) { ctx.fillStyle = "#05070e"; ctx.fillRect(px + TS - 3, py, 3, TS); }
      }
    }

    // 5b. Decor: candles + emerald torches
    for (let i = 0; i < this.decor.length; i++) {
      const d = this.decor[i];
      if (d.x < cx0 || d.x > cx1 || d.y < cy0 || d.y > cy1) continue;
      if (d.kind === "candle") {
        const fl = 0.85 + 0.15 * Math.sin(t * 14 + i * 2.1);
        this.drawGlow(ctx, d.x, d.y - 18, 52 * fl, "#f59e0b", 0.38);
        ctx.drawImage(this.sprites.candle, Math.round(d.x - 7), Math.round(d.y - 24), 15, 24);
      } else {
        const fl = 0.86 + 0.14 * Math.sin(t * 11 + i * 1.7);
        this.drawGlow(ctx, d.x, d.y - 34, 74 * fl, "#2dd4bf", 0.34);
        ctx.fillStyle = "#1e293b"; ctx.fillRect(d.x - 2, d.y - 24, 5, 24);
        ctx.fillStyle = "#10b981"; ctx.fillRect(d.x - 5, d.y - 36, 11, 12);
        ctx.fillStyle = "#a7f3d0"; ctx.fillRect(d.x - 3, d.y - 34, 7, 7);
      }
    }

    // 5c. Bonfires (rest points)
    for (const r of this.rests) {
      if (r.x < cx0 || r.x > cx1 || r.y < cy0 || r.y > cy1) continue;
      const cx = r.x + r.w / 2, by = r.y + r.h;
      const pulse = 0.85 + 0.15 * Math.sin(t * 6 + r.id);
      this.drawGlow(ctx, cx, by - 22, 110 * pulse, "#f472b6", 0.5);
      ctx.fillStyle = "#2a1810"; ctx.fillRect(cx - 24, by - 8, 48, 8);
      ctx.fillStyle = "#5a3a22"; ctx.fillRect(cx - 18, by - 15, 36, 7);
      const fcols = ["#be185d", "#ec4899", "#f9a8d4", "#ffffff"];
      for (let i = 0; i < 4; i++) {
        const h = 30 - i * 6 + Math.sin(t * 9 + i * 2 + r.id) * 6;
        ctx.fillStyle = fcols[i];
        ctx.fillRect(cx - 12 + i * 2, by - 15 - h, 24 - i * 4, h);
      }
    }

    // 5d. World doors (always open, no markers pointing towards them)
    for (const d of this.doors) {
      if (d.x < cx0 || d.x > cx1 || d.y < cy0 || d.y > cy1) continue;
      const acc = BIOMES[WORLDS[d.to].biome].accent;
      const pulse = 0.85 + 0.15 * Math.sin(t * 4 + d.id);
      this.drawGlow(ctx, d.x + d.w / 2, d.y + d.h / 2, 120 * pulse, acc, 0.5);
      ctx.fillStyle = "#05070e"; ctx.fillRect(d.x - 6, d.y - 8, d.w + 12, d.h + 8);
      ctx.fillStyle = "#334155"; ctx.fillRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = "#0b1020"; ctx.fillRect(d.x + 8, d.y + 10, d.w - 16, d.h - 10);
      const g = ctx.createLinearGradient(0, d.y, 0, d.y + d.h);
      g.addColorStop(0, "#ffffff"); g.addColorStop(0.35, acc); g.addColorStop(1, "#0b1020");
      ctx.fillStyle = g; ctx.globalAlpha = 0.85;
      ctx.fillRect(d.x + 12, d.y + 14, d.w - 24, d.h - 14);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = acc; ctx.lineWidth = 3; ctx.strokeRect(d.x, d.y, d.w, d.h);
      ctx.fillStyle = "#94a3b8"; ctx.fillRect(d.x - 8, d.y + d.h - 6, d.w + 16, 6);
    }

    // 6. Glowing Pixel Hazards
    for (const h of this.hazards) {
      this.drawGlow(ctx, h.x + h.w / 2, h.y + h.h / 2, h.w * 0.65, h.color, 0.25);
      for (let x = h.x; x < h.x + h.w; x += 12) {
        ctx.fillStyle = "#060812";
        ctx.fillRect(x, h.y + h.h - 4, 12, 4);
        ctx.fillStyle = h.color;
        ctx.fillRect(x + 2, h.y + 4, 8, h.h - 4);
        ctx.fillRect(x + 4, h.y, 4, 6);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x + 5, h.y + 1, 2, 4);
      }
    }

    // 8. Radiant Glowing Rune Chests (matching reference glowing cyan cube)
    for (let ci = 0; ci < this.chests.length; ci++) {
      const ch = this.chests[ci];
      if (!ch.opened) {
        const pulse = 0.9 + 0.15 * Math.sin(t * 5 + ci);
        this.drawGlow(ctx, ch.x + ch.w / 2, ch.y + ch.h / 2, 68 * pulse, "#38bdf8", 0.62);
      }
      ctx.globalAlpha = ch.opened ? 0.35 : 1;
      ctx.drawImage(this.sprites.chest, Math.round(ch.x), Math.round(ch.y), ch.w, ch.h);
      ctx.globalAlpha = 1;
    }

    // 9. Luminous Enemies + Iconic Pixel (!) Aggro/Telegraph Ring
    const enemyGlowColor = {
      melee: "#ef4444",
      archer: "#4ade80",
      flying: "#c084fc",
      tank: "#f97316",
      assassin: "#38bdf8",
      mage: "#ec4899",
      elite: "#fbbf24",
    };
    for (const e of this.enemies) {
      if (e.dead || e.x < cx0 || e.x > cx1 || e.y < cy0 || e.y > cy1) continue;
      const spr = this.sprites[e.type] || this.sprites.melee;
      const glowCol = enemyGlowColor[e.type] || "#ef4444";
      const ecx = Math.round(e.x + e.w / 2);
      const ecy = Math.round(e.y + e.h * 0.45);

      // Luminous inner core & aura glow (matches glowing red/green undead in reference)
      this.drawGlow(ctx, ecx, ecy, e.w * 1.15, glowCol, 0.48);

      ctx.save();
      ctx.translate(ecx, Math.round(e.y));
      ctx.scale(e.facing, 1);
      if (e.hitFlash > 0) ctx.filter = "brightness(3)";
      ctx.drawImage(spr, -Math.round(e.w / 2) - 2, -2, e.w + 4, e.h + 2);
      ctx.restore();

      // Glowing violet/white energy orbs on armored/special enemies (reference sprite effect)
      if (e.type === "tank" || e.type === "elite" || e.type === "mage" || e.type === "assassin") {
        const orbPulse = 0.8 + 0.2 * Math.sin(t * 8 + e.x * 0.05);
        this.drawGlow(ctx, ecx - 6, ecy - 2, 16 * orbPulse, "#e879f9", 0.55);
        this.drawGlow(ctx, ecx + 6, ecy + 4, 14 * orbPulse, "#c084fc", 0.5);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(ecx - 7, ecy - 3, 3, 3);
        ctx.fillRect(ecx + 5, ecy + 3, 3, 3);
      }

      // Iconic pixel (!) with radiating pink/crimson shockwave ring when winding up!
      if (e.windup > 0) {
        const ax = ecx;
        const ay = Math.round(e.y - 26);
        this.drawGlow(ctx, ax, ay, 34, "#f43f5e", 0.65);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = "#fb7185";
        ctx.lineWidth = 2;
        const ringR = 16 + Math.sin(t * 28) * 4;
        ctx.beginPath();
        ctx.arc(ax, ay + 6, ringR, 0, Math.PI * 2);
        ctx.stroke();
        // Radiating flare spikes
        for (let a = 0; a < 6; a++) {
          const ang = (a / 6) * Math.PI * 2 + t * 3;
          ctx.beginPath();
          ctx.moveTo(ax + Math.cos(ang) * (ringR - 2), ay + 6 + Math.sin(ang) * (ringR - 2));
          ctx.lineTo(ax + Math.cos(ang) * (ringR + 9), ay + 6 + Math.sin(ang) * (ringR + 9));
          ctx.stroke();
        }
        ctx.restore();
        ctx.drawImage(this.sprites.alert, ax - 9, ay - 12, 18, 30);
      }

      // Crisp Enemy HP bar
      ctx.fillStyle = "#060812";
      ctx.fillRect(Math.round(e.x) - 1, Math.round(e.y) - 10, e.w + 2, 6);
      ctx.fillStyle = glowCol;
      ctx.fillRect(Math.round(e.x), Math.round(e.y) - 9, Math.round(e.w * Math.max(0, e.hp / e.maxHp)), 4);
    }

    // 10. Boss with Blazing Aura
    if (this.boss && !this.boss.dead) {
      const b = this.boss;
      const bcx = Math.round(b.x + b.w / 2);
      const bcy = Math.round(b.y + b.h / 2);
      const bossGlow = b.phase === 2 ? "#fbbf24" : "#dc2626";
      this.drawGlow(ctx, bcx, bcy, b.w * 1.15, bossGlow, 0.58);

      ctx.save();
      ctx.translate(bcx, Math.round(b.y));
      ctx.scale(b.facing, 1);
      if (b.hitFlash > 0) ctx.filter = "brightness(3)";
      ctx.drawImage(this.sprites.boss, -Math.round(b.w / 2), 0, b.w, b.h);
      ctx.restore();

      if (b.telegraphText) {
        this.drawGlow(ctx, bcx, b.y - 20, 42, "#fbbf24", 0.5);
        ctx.fillStyle = "#fef08a";
        ctx.font = "bold 15px monospace";
        ctx.textAlign = "center";
        ctx.fillText(b.telegraphText, bcx, b.y - 16);
        ctx.textAlign = "left";
      }
    }

    // 11. Player Dash Afterimages (glowing cyan pixel silhouettes)
    for (const ai of this.afterimages) {
      const ratio = ai.t / ai.maxT;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = ratio * 0.45;
      ctx.translate(Math.round(ai.x + ai.w / 2), Math.round(ai.y));
      ctx.scale(ai.facing, 1);
      ctx.drawImage(this.sprites.playerRun1, -21, ai.h - 50, 42, 51);
      ctx.restore();
    }

    // 12. Player + Blazing Eye Glow + Luminous Weapon Held in Hand!
    const pl = this.player;
    const moving = Math.abs(pl.vx) > 25;
    const inAir = !pl.grounded;
    const pSpr = inAir
      ? this.sprites.playerJump
      : !moving
      ? this.sprites.playerIdle
      : Math.floor(pl.animTime * 11) % 2 === 0
      ? this.sprites.playerRun1
      : this.sprites.playerRun2;
    const pcx = Math.round(pl.x + pl.w / 2);
    const pcy = Math.round(pl.y + pl.h / 2);

    // Subtle warm golden glow on player's fiery eye/head
    this.drawGlow(ctx, pcx + pl.facing * 2, Math.round(pl.y + 10), 26, "#fbbf24", 0.45);

    ctx.save();
    ctx.translate(pcx, Math.round(pl.y));
    ctx.scale(pl.facing, 1);
    if (pl.invuln > 0 && Math.floor(pl.invuln * 18) % 2 === 0) ctx.globalAlpha = 0.5;
    ctx.drawImage(pSpr, -21, pl.h - 50, 42, 51);

    // Held weapon (pixel art derived from the reference images; mirrors with facing so it never points backwards)
    const wId = this.save?.equippedWeapon || "rusted_sword";
    const wColor =
      wId === "butcher_axe" ? "#fb923c" : wId === "dusk_spear" ? "#c084fc" : wId === "twin_daggers" ? "#e2e8f0" : "#f87171";
    this.drawHeldWeapon(ctx, pl, wId);
    ctx.restore();

    // Weapon ambient bloom
    this.drawGlow(ctx, pcx + pl.facing * 16, Math.round(pl.y + 18), 30, wColor, 0.3);

    // Blood Shield glowing aura
    if (pl.shieldHp > 0) {
      this.drawGlow(ctx, pcx, pcy, 48, "#ef4444", 0.35);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "#f87171";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pcx, pcy, 34 + Math.sin(t * 10) * 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 13. Expanding Glowing Shockwave / Dash / Impact Rings
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const r of this.rings) {
      ctx.globalAlpha = Math.max(0, r.t / r.maxT);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // 14. Multi-Layered Luminous Slash Trails (golden-amber cone + outer colored bloom + white-hot core)
    for (const s of this.slashEffects) {
      const alpha = s.t / s.maxT;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const baseW = s.weapon === "butcher_axe" ? 18 : s.weapon === "dusk_spear" ? 10 : 13;
      // Golden cinematic slash flash cone
      this.drawGlow(ctx, s.x + s.dir * (s.range * 0.45), s.y, s.range * 0.9, "#fde047", alpha * 0.45);
      // Outer bloom pass
      ctx.globalAlpha = alpha * 0.68;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = baseW * 2.1;
      ctx.lineCap = "round";
      ctx.beginPath();
      if (s.weapon === "dusk_spear") {
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(s.x + s.dir * s.range, s.y);
      } else {
        ctx.arc(s.x, s.y, s.range * 0.76, s.dir > 0 ? -1.05 : Math.PI - 1.05, s.dir > 0 ? 1.05 : Math.PI + 1.05);
      }
      ctx.stroke();

      // Golden inner sweep
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = "#fef08a";
      ctx.lineWidth = Math.max(5, baseW * 0.85);
      ctx.stroke();

      // Bright white-hot inner core
      ctx.globalAlpha = alpha * 0.98;
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(3, baseW * 0.38);
      ctx.stroke();
      ctx.restore();
    }

    // 15. Glowing Projectiles
    for (const p of this.projectiles) {
      this.drawGlow(ctx, p.x, p.y, p.r * 3.4, p.color, 0.65);
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - p.r), Math.round(p.y - p.r), Math.round(p.r * 2), Math.round(p.r * 2));
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.round(p.x - p.r * 0.45), Math.round(p.y - p.r * 0.45), Math.max(2, Math.round(p.r * 0.9)), Math.max(2, Math.round(p.r * 0.9)));
    }

    // 16. Blazing Meteors + Glowing Target Reticle
    for (const m of this.meteors) {
      this.drawGlow(ctx, m.x, m.y, 72, "#f97316", 0.75);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(m.tx, m.ty, m.radius * 0.5, 14, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = "#fbbf24";
      ctx.beginPath();
      ctx.arc(m.x, m.y, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(m.x, m.y, 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // 17. Glowing Pixel Particles
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of this.particles) {
      ctx.fillStyle = p.color;
      ctx.globalAlpha = Math.min(1, Math.max(0, p.life * 2.2));
      const ps = Math.max(3, Math.round(p.size));
      ctx.fillRect(Math.round(p.x), Math.round(p.y), ps, ps);
    }
    ctx.restore();

    // 18. Crisp Outlined Floating Damage Numbers
    ctx.font = "bold 16px monospace";
    for (const f of this.floatingTexts) {
      ctx.fillStyle = "#060812";
      ctx.fillText(f.text, Math.round(f.x) + 2, Math.round(f.y) + 2);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, Math.round(f.x), Math.round(f.y));
    }

    ctx.restore();

    // Meteor sky darken overlay
    if (this.skyDarken > 0) {
      ctx.fillStyle = `rgba(10, 4, 18, ${this.skyDarken * 0.55})`;
      ctx.fillRect(0, 0, W, H);
    }

    // Cinematic radial vignette (deepens dark-fantasy lighting contrast)
    const vig = ctx.createRadialGradient(W * 0.5, H * 0.48, Math.min(W, H) * 0.34, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
    vig.addColorStop(0, "rgba(0, 0, 0, 0)");
    vig.addColorStop(1, "rgba(4, 2, 10, 0.46)");
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    // Stage / Boss Banner + Cinematic Letterbox Bars
    const cin = this.state === "cinematic";
    if (cin || this.bannerTimer > 0) {
      ctx.save();
      const bAlpha = cin ? 1 : Math.min(1, this.bannerTimer);
      ctx.globalAlpha = bAlpha;
      const barH = cin ? 74 : Math.round(28 * bAlpha);
      ctx.fillStyle = "rgba(4, 2, 10, 0.92)";
      ctx.fillRect(0, 0, W, barH);
      ctx.fillRect(0, H - barH, W, barH);
      if (this.bannerTimer > 0) {
        ctx.globalAlpha = Math.min(1, this.bannerTimer);
        ctx.fillStyle = "rgba(8, 12, 28, 0.82)";
        ctx.fillRect(0, H * 0.22 - 28, W, 56);
        ctx.fillStyle = "#38bdf8";
        ctx.fillRect(0, H * 0.22 - 28, W, 2);
        ctx.fillRect(0, H * 0.22 + 26, W, 2);
        ctx.fillStyle = "#fef08a";
        ctx.font = "bold 24px monospace";
        ctx.textAlign = "center";
        ctx.fillText(this.bannerText, W / 2, H * 0.22 + 8);
      }
      if (cin) {
        ctx.globalAlpha = 0.75 + 0.25 * Math.sin(t * 4);
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "14px monospace";
        ctx.textAlign = "center";
        ctx.fillText(this.lang === "en" ? "Press any key / tap to skip" : "Tekan tombol apa saja / ketuk untuk melewati", W / 2, H - 28);
      }
      ctx.restore();
    }

    // Interaction prompt (screen space)
    if (this.prompt && this.state === "playing" && !this.transition) {
      const o = this.prompt.obj;
      const en = this.lang === "en";
      const text = this.prompt.kind === "rest" ? (en ? "[E] Rest at bonfire" : "[E] Istirahat di api unggun") : (en ? "[E] Enter the door" : "[E] Masuki pintu");
      const px = o.x + o.w / 2 - this.camera.x, py = o.y - this.camera.y - 16;
      ctx.save();
      ctx.font = "bold 15px monospace";
      const tw = ctx.measureText(text).width + 22;
      ctx.fillStyle = "rgba(8, 6, 14, 0.88)";
      ctx.fillRect(Math.round(px - tw / 2), Math.round(py - 22), Math.round(tw), 28);
      ctx.strokeStyle = this.prompt.kind === "rest" ? "#f472b6" : "#fbbf24";
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(px - tw / 2), Math.round(py - 22), Math.round(tw), 28);
      ctx.fillStyle = "#fef9c3";
      ctx.textAlign = "center";
      ctx.fillText(text, Math.round(px), Math.round(py - 3));
      ctx.restore();
    }

    // Door travel fade
    if (this.transition) {
      const tr = this.transition;
      const a = tr.phase === "out" ? tr.t / tr.dur : 1 - tr.t / tr.dur;
      ctx.fillStyle = `rgba(2, 1, 6, ${Math.max(0, Math.min(1, a))})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
}
