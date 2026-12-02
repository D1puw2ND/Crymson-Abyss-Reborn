const SAVE_KEY = "crimson_abyss_reborn_save_v1";
const SAVE_VERSION = 1;

export function createDefaultSave() {
  return {
    version: SAVE_VERSION,
    souls: 0,
    bestScore: 0,
    totalKills: 0,
    bossesDefeated: 0,
    totalPlaytime: 0,
    skillsCast: 0,
    critHits: 0,
    usedSkills: [],
    hitlessClears: 0,
    achievements: [],
    claimedMissions: [],
    permUpgrades: { permHp: 0, permAtk: 0, permDef: 0, permCrit: 0, permSkill: 0, permFlask: 0 },
    weaponLevels: { rusted_sword: 1, butcher_axe: 1, dusk_spear: 1, twin_daggers: 1 },
    weaponMastery: { rusted_sword: 0, butcher_axe: 0, dusk_spear: 0, twin_daggers: 0 },
    skillLevels: { throwing_knives: 1, fire_bomb: 1, shockwave: 1, knife_rain: 1, blood_shield: 1, meteor: 1 },
    equippedWeapon: "rusted_sword",
    equippedSkills: ["throwing_knives", "fire_bomb", "meteor"],
    settings: { musicVol: 0.35, sfxVol: 0.6, graphics: "HIGH", lang: "id" },
    checkpoint: null,
    explore: { chests: {}, bosses: {}, maps: {}, visited: [] },
  };
}

export function loadSave() {
  const def = createDefaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || parsed.version !== SAVE_VERSION) return def;
    return {
      ...def,
      ...parsed,
      permUpgrades: { ...def.permUpgrades, ...(parsed.permUpgrades || {}) },
      weaponLevels: { ...def.weaponLevels, ...(parsed.weaponLevels || {}) },
      weaponMastery: { ...def.weaponMastery, ...(parsed.weaponMastery || {}) },
      skillLevels: { ...def.skillLevels, ...(parsed.skillLevels || {}) },
      settings: { ...def.settings, ...(parsed.settings || {}) },
      explore: { ...def.explore, ...(parsed.explore || {}) },
      checkpoint: parsed.checkpoint && parsed.checkpoint.world ? parsed.checkpoint : null,
      equippedSkills: Array.isArray(parsed.equippedSkills) && parsed.equippedSkills.length === 3
        ? parsed.equippedSkills
        : def.equippedSkills,
    };
  } catch {
    return def;
  }
}

export function writeSave(data, onStatus) {
  try {
    onStatus?.("saving");
    const payload = { ...data, version: SAVE_VERSION, savedAt: Date.now() };
    localStorage.setItem(SAVE_KEY, JSON.stringify(payload));
    onStatus?.("saved");
    return true;
  } catch {
    onStatus?.("failed");
    return false;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {}
  return createDefaultSave();
}
