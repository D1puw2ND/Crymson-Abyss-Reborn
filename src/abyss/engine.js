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

const GRAVITY = 1520;
const WORLD_H = 720;

export class AbyssEngine {
  constructor(canvas, audio, saveData, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.audio = audio;
    this.save = saveData;
    this.cb = callbacks;
    this.sprites = createSpriteBank();

    this.state = "menu"; // menu | playing | paused | reward | dead | victory
    this.stage = 1;
    this.score = 0;
    this.runTime = 0;
    this.stageHitTaken = false;
    this.hitStop = 0;
    this.shakeTime = 0;
    this.shakeMag = 0;
    this.skyDarken = 0;
    this.bannerText = "";
    this.bannerTimer = 0;
    this.camera = { x: 0, y: 0 };

    // Input state
    this.keys = new Set();
    this.touch = { moveX: 0, moveY: 0 };
    this.jumpBuffer = 0;
    this.dropTimer = 0;

    // World
    this.worldW = 2000;
    this.platforms = [];
    this.hazards = [];
    this.chests = [];
    this.enemies = [];
    this.boss = null;
    this.gate = { x: 1860, y: 510, w: 60, h: 110, open: false };

    // Object pools
    this.projectiles = [];
    this.particles = [];
    this.slashEffects = [];
    this.meteors = [];
    this.floatingTexts = [];
    this.afterimages = [];
    this.rings = [];
    this.time = 0;
    this.ambientMotes = Array.from({ length: 42 }, (_, i) => ({
      x: (i * 197) % 2000,
      y: 40 + ((i * 83) % 580),
      size: i % 3 === 0 ? 4 : 3,
      speedY: -8 - (i % 5) * 4,
      speedX: ((i % 7) - 3) * 4,
      phase: i * 0.7,
    }));

    this.resetRunState();
  }

  getBiome(stage = this.stage) {
    const idx = Math.min(BIOMES.length - 1, Math.floor((stage - 1) / 2) % BIOMES.length);
    return BIOMES[idx];
  }

  isBossStage(stage = this.stage) {
    return stage > 0 && stage % 5 === 0;
  }

  resetRunState() {
    const p = this.save.permUpgrades;
    const maxHp = 120 + p.permHp * 15;
    this.player = {
      x: 110,
      y: 480,
      w: 30,
      h: 42,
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

  startNewRun() {
    this.stage = 1;
    this.score = 0;
    this.runTime = 0;
    this.resetRunState();
    this.loadStage(1, true);
    this.state = "playing";
    this.audio.unlock();
    this.audio.startBgm("combat");
    this.cb.onStateChange?.();
  }

  continueFromCheckpoint() {
    const cp = this.save.checkpoint;
    if (!cp) return this.startNewRun();
    this.resetRunState();
    this.stage = cp.stage || 1;
    this.score = cp.score || 0;
    this.runTime = cp.runTime || 0;
    this.player.level = cp.level || 1;
    this.player.exp = cp.exp || 0;
    this.player.expNext = cp.expNext || 60;
    this.player.maxHp = Math.max(this.player.maxHp, cp.maxHp || this.player.maxHp);
    this.player.hp = Math.max(Math.round(this.player.maxHp * 0.65), cp.hp || this.player.maxHp);
    this.player.flasks = Math.max(1, cp.flasks ?? this.player.maxFlasks);
    if (cp.runBonuses) this.player.runBonuses = { ...this.player.runBonuses, ...cp.runBonuses };
    this.loadStage(this.stage, false);
    this.state = "playing";
    this.audio.unlock();
    this.audio.startBgm(this.isBossStage(this.stage) ? "boss" : "combat");
    this.cb.onStateChange?.();
  }

  saveCheckpoint() {
    this.save.checkpoint = {
      stage: this.stage,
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

  loadStage(stageNum, shouldSave = true) {
    this.stage = stageNum;
    this.stageHitTaken = false;
    this.projectiles.length = 0;
    this.slashEffects.length = 0;
    this.meteors.length = 0;
    this.enemies.length = 0;
    this.chests.length = 0;
    this.boss = null;

    const biome = this.getBiome(stageNum);
    const bossStage = this.isBossStage(stageNum);
    this.worldW = bossStage ? 1280 : 1960 + Math.min(600, stageNum * 70);
    const floorY = 600;

    // Ground + one-way platforms (S to drop through!)
    this.platforms = [{ x: 0, y: floorY, w: this.worldW, h: 140, oneWay: false }];
    this.hazards = [];

    if (bossStage) {
      this.platforms.push(
        { x: 180, y: 470, w: 220, h: 18, oneWay: true },
        { x: 530, y: 390, w: 220, h: 18, oneWay: true },
        { x: 880, y: 470, w: 220, h: 18, oneWay: true }
      );
      this.spawnBoss(biome, stageNum);
      this.bannerText = `${biome.bossName.id} — ${biome.bossTitle.id}`;
      this.bannerTimer = 3.2;
      this.audio.startBgm("boss");
    } else {
      // Procedural platforms, hazards, chests & enemies
      const segs = Math.floor((this.worldW - 420) / 260);
      for (let i = 0; i < segs; i++) {
        const px = 260 + i * 260 + ((i * 53 + stageNum * 29) % 70);
        const py = 465 - ((i + stageNum) % 3) * 62;
        this.platforms.push({ x: px, y: py, w: 170, h: 18, oneWay: true });
        if (i % 2 === 1) {
          this.hazards.push({ x: px + 30, y: floorY - 12, w: 72, h: 12, type: biome.hazardType, color: biome.hazardColor });
        }
      }
      // Treasure chest
      this.chests.push({ x: Math.round(this.worldW * 0.52), y: floorY - 24, w: 36, h: 24, opened: false });

      // Spawn varied enemies (balanced damage, 20-30% gentler early)
      const pool = stageNum === 1
        ? ["melee", "archer", "flying"]
        : stageNum <= 3
          ? ["melee", "archer", "flying", "tank", "assassin"]
          : ["melee", "archer", "flying", "tank", "assassin", "mage", "elite"];
      const count = 4 + Math.min(7, stageNum);
      for (let i = 0; i < count; i++) {
        const typeKey = pool[(i + stageNum) % pool.length];
        const ex = 430 + (i * (this.worldW - 620)) / count;
        this.spawnEnemy(typeKey, ex, floorY - 46, stageNum);
      }
      this.bannerText = `STAGE ${stageNum} · ${biome.name.id}`;
      this.bannerTimer = 2.6;
      this.audio.startBgm("combat");
    }

    this.gate = { x: this.worldW - 110, y: floorY - 108, w: 64, h: 108, open: false };
    this.player.x = 96;
    this.player.y = floorY - this.player.h - 4;
    this.player.vx = 0;
    this.player.vy = 0;
    this.camera.x = 0;

    if (stageNum >= 3) this.unlockAchievement("survivor");
    if (shouldSave) this.saveCheckpoint();
    this.cb.onHudUpdate?.();
  }

  spawnEnemy(typeKey, x, y, stageNum) {
    const def = ENEMY_TYPES[typeKey];
    const scale = 1 + (stageNum - 1) * 0.16;
    this.enemies.push({
      ...def,
      type: typeKey,
      x,
      y: def.flies ? y - 110 : y,
      vx: 0,
      vy: 0,
      hp: Math.round(def.hp * scale),
      maxHp: Math.round(def.hp * scale),
      dmg: Math.round(def.dmg * (1 + (stageNum - 1) * 0.11)),
      facing: -1,
      state: "patrol",
      patrolOrigin: x,
      cd: 0.6 + Math.random() * 0.6,
      windup: 0,
      hitFlash: 0,
      debuffs: {},
      dead: false,
    });
  }

  spawnBoss(biome, stageNum) {
    const scale = 1 + (stageNum / 5 - 1) * 0.45;
    const hp = Math.round(420 * scale);
    this.boss = {
      name: biome.bossName,
      title: biome.bossTitle,
      x: 920,
      y: 516,
      w: 84,
      h: 84,
      vx: 0,
      vy: 0,
      hp,
      maxHp: hp,
      dmg: Math.round(18 * (1 + (stageNum - 1) * 0.08)),
      facing: -1,
      phase: 1,
      cd: 1.4,
      windup: 0,
      pattern: 0,
      telegraphText: "",
      hitFlash: 0,
      debuffs: {},
      dead: false,
    };
  }

  // --- Controls ---
  triggerJump() {
    this.jumpBuffer = 0.14;
  }

  triggerDrop() {
    this.dropTimer = 0.22;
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
          y: -60 - i * 80,
          tx,
          ty: 590,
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
      this.stageHitTaken = true;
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
    if (e !== this.boss) e.vx = kbX * (e.type === "tank" ? 0.35 : 0.75);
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
    const scoreGain = isBoss ? 600 + this.stage * 100 : e.score;
    const soulGain = isBoss ? 120 + this.stage * 15 : e.souls;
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
    this.gainExp(expGain);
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

  update(dt) {
    if (this.state !== "playing") return;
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

    // Check gate unlock
    const aliveEnemies = this.enemies.filter((e) => !e.dead).length + (this.boss && !this.boss.dead ? 1 : 0);
    if (aliveEnemies === 0 && !this.gate.open) {
      this.gate.open = true;
      this.audio.playLevelUp();
      if (!this.stageHitTaken) {
        this.save.hitlessClears++;
        this.unlockAchievement("untouchable");
        this.checkMissions();
      }
    }

    // Enter open gate
    if (this.gate.open && this.rectsOverlap(this.player.x, this.player.y, this.player.w, this.player.h, this.gate.x, this.gate.y, this.gate.w, this.gate.h)) {
      this.score += 150 + this.stage * 35;
      if (this.stage >= 10) {
        this.unlockAchievement("abyss_conqueror");
        this.save.bestScore = Math.max(this.save.bestScore, this.score);
        this.cb.onSave?.();
        this.state = "victory";
        this.cb.onRunEnd?.(true);
        return;
      }
      this.state = "reward";
      this.cb.onRewardOpen?.(this.generateRewards());
      return;
    }

    // Camera smooth follow
    const targetCamX = Math.max(0, Math.min(this.worldW - this.canvas.width, this.player.x - this.canvas.width * 0.38));
    this.camera.x += (targetCamX - this.camera.x) * Math.min(1, dt * 9);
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

    // Buffs & Debuffs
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

    // Horizontal input (WASD by code + Arrow keys + Touch joystick)
    let move = this.touch.moveX;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) move -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) move += 1;
    move = Math.max(-1, Math.min(1, move));
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown") || this.touch.moveY > 0.6) this.dropTimer = 0.16;

    if (pl.dashTimer > 0) {
      pl.dashTimer -= dt;
      this.spawnParticles(pl.x + pl.w / 2, pl.y + pl.h / 2, "#dc2626", 1);
    } else {
      if (Math.abs(move) > 0.1) {
        pl.facing = move > 0 ? 1 : -1;
        pl.vx = move * st.speed;
      } else {
        pl.vx *= Math.pow(0.001, dt);
      }
      pl.vy += GRAVITY * dt;
    }

    // Coyote time & Double Jump
    if (pl.grounded) {
      pl.coyote = 0.11;
      pl.jumpsLeft = 2;
    } else {
      pl.coyote -= dt;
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

    const prevBottom = pl.y + pl.h;
    pl.x = Math.max(10, Math.min(this.worldW - pl.w - 10, pl.x + pl.vx * dt));
    pl.y += pl.vy * dt;
    pl.grounded = false;

    for (const p of this.platforms) {
      if (pl.x + pl.w > p.x && pl.x < p.x + p.w) {
        if (p.oneWay && this.dropTimer > 0) continue;
        if (pl.vy >= 0 && prevBottom <= p.y + 10 && pl.y + pl.h >= p.y) {
          pl.y = p.y - pl.h;
          pl.vy = 0;
          pl.grounded = true;
        }
      }
    }

    // Hazards
    for (const h of this.hazards) {
      if (this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, h.x, h.y, h.w, h.h)) {
        this.damagePlayer(8, h.type);
      }
    }

    // Chests
    for (const ch of this.chests) {
      if (!ch.opened && this.rectsOverlap(pl.x, pl.y, pl.w, pl.h, ch.x, ch.y, ch.w, ch.h)) {
        ch.opened = true;
        this.save.souls += 35;
        this.score += 100;
        this.applyBuff("demonic_haste");
        this.audio.playLevelUp();
        this.spawnParticles(ch.x + 18, ch.y, "#fbbf24", 14);
      }
    }
  }

  updateEnemies(dt) {
    const pl = this.player;
    for (const e of this.enemies) {
      if (e.dead) continue;
      if (e.hitFlash > 0) e.hitFlash -= dt;
      if (e.cd > 0) e.cd -= dt;

      // Debuff DoTs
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
      if (stunned || e.dead) continue;

      const dx = pl.x + pl.w / 2 - (e.x + e.w / 2);
      const dy = pl.y + pl.h / 2 - (e.y + e.h / 2);
      const dist = Math.hypot(dx, dy);
      e.facing = dx >= 0 ? 1 : -1;

      if (e.windup > 0) {
        e.windup -= dt;
        e.vx *= 0.85;
        if (e.windup <= 0) {
          if (e.type === "archer" || e.type === "mage") {
            const ang = Math.atan2(dy, dx);
            this.projectiles.push({
              fromPlayer: false, x: e.x + e.w / 2, y: e.y + e.h / 2,
              vx: Math.cos(ang) * 320, vy: Math.sin(ang) * 320,
              r: 6, dmg: e.dmg, color: e.type === "mage" ? "#f472b6" : "#a3e635", life: 2.2, gravity: 0,
            });
          } else if (dist <= e.range + 22) {
            this.damagePlayer(e.dmg, e.type === "elite" ? "bleed" : null);
          }
          e.cd = e.cooldown;
        }
      } else if (dist < e.aggro) {
        if (dist <= e.range && e.cd <= 0) {
          e.windup = e.type === "tank" ? 0.5 : 0.32;
        } else if (e.flies) {
          e.vx = (dx / (dist || 1)) * e.speed;
          e.vy = (dy / (dist || 1)) * e.speed;
        } else {
          const keepDist = (e.type === "archer" || e.type === "mage") && dist < 170 ? -1 : 1;
          e.vx = e.facing * e.speed * keepDist;
        }
      } else {
        // Patrol
        if (Math.abs(e.x - e.patrolOrigin) > 90) e.facing = e.x > e.patrolOrigin ? -1 : 1;
        e.vx = e.facing * e.speed * 0.4;
      }

      if (!e.flies) e.vy += GRAVITY * dt;
      e.x = Math.max(20, Math.min(this.worldW - e.w - 20, e.x + e.vx * dt));
      e.y += e.vy * dt;
      if (!e.flies && e.y + e.h >= 600) {
        e.y = 600 - e.h;
        e.vy = 0;
      }
    }
  }

  updateBoss(dt) {
    const b = this.boss;
    if (!b || b.dead) return;
    if (b.hitFlash > 0) b.hitFlash -= dt;
    if (b.cd > 0) b.cd -= dt;

    if (b.phase === 1 && b.hp <= b.maxHp * 0.5) {
      b.phase = 2;
      this.bannerText = "FASE 2: AMARAH ABYSS!";
      this.bannerTimer = 2.4;
      this.addShake(0.35, 10);
      this.audio.playExplosion();
    }

    const pl = this.player;
    const dx = pl.x - b.x;
    b.facing = dx >= 0 ? 1 : -1;

    if (b.windup > 0) {
      b.windup -= dt;
      if (b.windup <= 0) {
        if (b.pattern === 0) {
          // Charge cleave
          b.vx = b.facing * (b.phase === 2 ? 520 : 380);
          if (Math.abs(dx) < 130 && Math.abs(pl.y - b.y) < 90) this.damagePlayer(b.dmg, "bleed");
        } else if (b.pattern === 1) {
          // Radial orb volley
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
          // Ground slam shockwave
          this.addShake(0.25, 8);
          this.spawnParticles(b.x + b.w / 2, 595, "#fbbf24", 18);
          if (Math.abs(dx) < 200 && pl.grounded) this.damagePlayer(Math.round(b.dmg * 1.1), "stun");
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

    b.x = Math.max(40, Math.min(this.worldW - b.w - 40, b.x + b.vx * dt));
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

      let hit = p.life <= 0 || p.y >= 600;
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
        this.afterimages.push({
          x: pl.x,
          y: pl.y,
          w: pl.w,
          h: pl.h,
          facing: pl.facing,
          t: 0.22,
          maxT: 0.22,
        });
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
      if (m.y < 10) m.y = 640;
      if (m.x < 0) m.x = this.worldW;
      if (m.x > this.worldW) m.x = 0;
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

  render() {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const biome = this.getBiome(this.stage);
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
    ctx.translate(-Math.round(this.camera.x) + sx, sy);

    // 4. Floating Ambient Dust Motes / Light Spores
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const m of this.ambientMotes) {
      const pulse = 0.25 + 0.35 * Math.sin(t * 2.4 + m.phase);
      ctx.fillStyle = biome.moonColor || "#38bdf8";
      ctx.globalAlpha = pulse;
      ctx.fillRect(Math.round(m.x), Math.round(m.y), m.size, m.size);
    }
    ctx.restore();

    // 5. Crisp Pixel Stone Brick Platforms + Hanging Chains + Moss + Candles
    const brickCol = biome.tileBrick || "#182138";
    const mossCol = biome.mossColor || "#235c5c";
    const mossLight = biome.mossLight || "#37857e";
    for (let pi = 0; pi < this.platforms.length; pi++) {
      const p = this.platforms[pi];
      const px = Math.round(p.x);
      const py = Math.round(p.y);
      const pw = Math.round(p.w);
      const ph = Math.round(p.h);

      // Hanging pixel iron chain on elevated platforms
      if (p.oneWay && pi % 2 === 1) {
        const chainX = px + 28;
        for (let cy = py + ph; cy < 620; cy += 14) {
          ctx.fillStyle = "#1e293b";
          ctx.fillRect(chainX - 2, cy, 10, 12);
          ctx.fillStyle = "#64748b";
          ctx.fillRect(chainX, cy + 2, 6, 8);
          ctx.fillStyle = biome.skyBottom;
          ctx.fillRect(chainX + 2, cy + 4, 2, 4);
        }
      }

      // Main dark obsidian stone body
      ctx.fillStyle = biome.tileBody;
      ctx.fillRect(px, py, pw, ph);

      // Crisp pixel stone bricks inside body
      ctx.fillStyle = brickCol;
      for (let by = py + 10; by < py + ph - 4; by += 14) {
        const shift = ((by - py) / 14) % 2 === 0 ? 0 : 14;
        for (let bx = px + 4 + shift; bx < px + pw - 16; bx += 28) {
          ctx.fillRect(bx, by, 22, 10);
        }
      }

      // Highlighted stone cap tiles on top edge
      ctx.fillStyle = biome.tileTop;
      ctx.fillRect(px, py, pw, 8);
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      for (let tx = px + 4; tx < px + pw - 12; tx += 24) {
        ctx.fillRect(tx, py, 18, 3);
      }

      // Dark pixel outline on top/sides
      ctx.fillStyle = "#05070e";
      ctx.fillRect(px, py, pw, 2);
      ctx.fillRect(px, py + 8, pw, 2);

      // Hanging teal/emerald pixel moss clusters on edges
      if (pw >= 120) {
        for (let mx = px + 18; mx < px + pw - 36; mx += 96) {
          ctx.fillStyle = mossCol;
          ctx.fillRect(mx, py + 6, 18, 8);
          ctx.fillRect(mx + 4, py + 14, 10, 6);
          ctx.fillStyle = mossLight;
          ctx.fillRect(mx + 2, py + 6, 12, 4);
        }
      }

      // Flickering pixel candles with warm golden light halo + emerald wall torch + teal ground mist!
      if (pw >= 140) {
        const candleX = px + Math.floor(pw * 0.22);
        const candleY = py - 24;
        const flicker = 0.85 + 0.15 * Math.sin(t * 14 + pi * 2.1);
        this.drawGlow(ctx, candleX + 7, candleY + 6, 52 * flicker, "#f59e0b", 0.38);
        ctx.drawImage(this.sprites.candle, candleX, candleY, 15, 24);

        // Emerald-teal gothic wall torch on right side of wider platforms
        if (pw >= 240) {
          const torchX = px + Math.floor(pw * 0.78);
          const torchY = py - 34;
          const tFlicker = 0.86 + 0.14 * Math.sin(t * 11 + pi * 1.7);
          this.drawGlow(ctx, torchX + 4, torchY + 6, 74 * tFlicker, "#2dd4bf", 0.34);
          ctx.fillStyle = "#1e293b";
          ctx.fillRect(torchX + 2, torchY + 12, 5, 22);
          ctx.fillStyle = "#10b981";
          ctx.fillRect(torchX, torchY + 2, 9, 11);
          ctx.fillStyle = "#a7f3d0";
          ctx.fillRect(torchX + 2, torchY + 4, 5, 6);
        }

        // Volumetric drifting teal mist hovering along platform surface
        const mistX = px + pw * 0.5 + Math.sin(t * 0.7 + pi) * 18;
        this.drawGlow(ctx, mistX, py - 4, Math.min(130, pw * 0.45), "#14b8a6", 0.14);
      }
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

    // 7. Ornate Glowing Exit Gate
    const g = this.gate;
    if (g.open) {
      const pulse = 0.85 + 0.15 * Math.sin(t * 6);
      this.drawGlow(ctx, g.x + g.w / 2, g.y + g.h / 2, 95 * pulse, "#38bdf8", 0.55);
    }
    ctx.fillStyle = "#090d1a";
    ctx.fillRect(g.x - 4, g.y - 6, g.w + 8, g.h + 6);
    ctx.fillStyle = "#334155";
    ctx.fillRect(g.x, g.y, g.w, g.h);
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(g.x + 8, g.y + 8, g.w - 16, g.h - 8);
    if (g.open) {
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(g.x + 10, g.y + 10, g.w - 20, g.h - 10);
      ctx.fillStyle = "#7dd3fc";
      ctx.fillRect(g.x + 18, g.y + 16, g.w - 36, g.h - 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(g.x + 24, g.y + 22, g.w - 48, g.h - 22);
    }
    ctx.strokeStyle = g.open ? "#38bdf8" : "#475569";
    ctx.lineWidth = 3;
    ctx.strokeRect(g.x, g.y, g.w, g.h);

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
      if (e.dead) continue;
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
      ctx.drawImage(this.sprites.playerRun1, -Math.round(ai.w / 2) - 4, -2, ai.w + 8, ai.h + 2);
      ctx.restore();
    }

    // 12. Player + Blazing Eye Glow + Luminous Weapon Held in Hand!
    const pl = this.player;
    const moving = Math.abs(pl.vx) > 25;
    const inAir = !pl.onGround;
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
    ctx.drawImage(pSpr, -Math.round(pl.w / 2) - 5, -2, pl.w + 10, pl.h + 2);

    // Draw glowing held weapon (matches glowing cyan blade in reference!)
    const wId = this.save?.equippedWeapon || "rusted_sword";
    const wColor =
      wId === "butcher_axe"
        ? "#fb923c"
        : wId === "dusk_spear"
        ? "#c084fc"
        : wId === "twin_daggers"
        ? "#f43f5e"
        : "#38bdf8";
    const wx = 12;
    const wy = 22;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = wColor;
    ctx.fillRect(wx - 2, wy - 20, 7, 22);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(wx, wy - 18, 3, 18);
    ctx.restore();
    ctx.restore();

    // Weapon ambient bloom
    this.drawGlow(ctx, pcx + pl.facing * 16, Math.round(pl.y + 14), 32, wColor, 0.45);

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
    if (this.bannerTimer > 0) {
      ctx.save();
      const bAlpha = Math.min(1, this.bannerTimer);
      ctx.globalAlpha = bAlpha;
      // Subtle cinematic top & bottom letterbox bars during stage/boss intro
      const barH = Math.round(28 * bAlpha);
      ctx.fillStyle = "rgba(4, 2, 10, 0.88)";
      ctx.fillRect(0, 0, W, barH);
      ctx.fillRect(0, H - barH, W, barH);
      ctx.fillStyle = "rgba(8, 12, 28, 0.82)";
      ctx.fillRect(0, H * 0.22 - 28, W, 56);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(0, H * 0.22 - 28, W, 2);
      ctx.fillRect(0, H * 0.22 + 26, W, 2);
      ctx.fillStyle = "#fef08a";
      ctx.font = "bold 24px monospace";
      ctx.textAlign = "center";
      ctx.fillText(this.bannerText, W / 2, H * 0.22 + 8);
      ctx.restore();
    }
  }
}
