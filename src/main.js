import { sdkReady, markHostReady, reportStartupError } from "./sdk-bootstrap.js";
import { t, detectLocale } from "./abyss/i18n.js";
import { WEAPONS, SKILLS, SHOP_UPGRADES, MISSIONS, ACHIEVEMENTS } from "./abyss/data.js";
import { AudioManager } from "./abyss/audio.js";
import { loadSave, writeSave, clearSave } from "./abyss/save.js";
import { AbyssEngine } from "./abyss/engine.js";
import { exportSourceCodeZip } from "./abyss/exporter.js";

const LEADERBOARD_KEY = "high_score";
const WORLD_NAMES = { 1: "Blood Forest", 2: "Ashen Ruins", 3: "Cursed Catacombs", 4: "Infernal Domain", 5: "Abyssal Throne" };

const canvas = document.getElementById("game");
const hud = document.getElementById("hud");
const overlay = document.getElementById("overlay");
const saveBadge = document.getElementById("save-badge");
const touchControls = document.getElementById("touch-controls");

const audio = new AudioManager();
let save = loadSave();
let lang = save.settings.lang || detectLocale();

audio.musicVol = save.settings.musicVol;
audio.sfxVol = save.settings.sfxVol;

let sdk = null;
let challengeState = { best: 0, improved: false, statusText: "" };

function showSaveStatus(st) {
  saveBadge.hidden = false;
  saveBadge.textContent = st === "saving" ? t(lang, "saving") : st === "saved" ? t(lang, "saved") : t(lang, "saveFailed");
  clearTimeout(showSaveStatus._t);
  showSaveStatus._t = setTimeout(() => { saveBadge.hidden = true; }, 1800);
}

function persistSave() {
  writeSave(save, showSaveStatus);
}

const engine = new AbyssEngine(canvas, audio, save, {
  onSave: persistSave,
  onStateChange: () => syncUi(),
  onHudUpdate: () => updateHud(),
  onRewardOpen: (rewards) => renderRewardOverlay(rewards),
  onRunEnd: (victory) => handleRunEnd(victory),
});

engine.lang = lang;
window.__abyss = engine; // debug hook (used by automated tests)

// --- PlayDrop SDK & Host Lifecycle ---
async function initHost() {
  try {
    sdk = await sdkReady;
    if (sdk) {
      const applySafeArea = (sa) => {
        if (!sa) return;
        const r = document.documentElement.style;
        r.setProperty("--safe-top", `${sa.top || 0}px`);
        r.setProperty("--safe-right", `${sa.right || 0}px`);
        r.setProperty("--safe-bottom", `${sa.bottom || 0}px`);
        r.setProperty("--safe-left", `${sa.left || 0}px`);
      };
      applySafeArea(sdk.host?.safeArea);
      sdk.host?.onSafeAreaChange?.(applySafeArea);
      sdk.host?.onPause?.(() => {
        if (engine.state === "playing") {
          engine.state = "paused";
          renderPauseOverlay();
        }
      });
      sdk.host?.onResume?.(() => {
        if (engine.state === "paused") {
          engine.state = "playing";
          overlay.hidden = true;
        }
      });
      sdk.host?.onAudioChange?.((a) => {
        if (typeof a?.muted === "boolean") audio.setMuted(a.muted);
      });
      // Controller support via playdrop.device only
      try {
        sdk.device?.enableControllerInput?.();
        sdk.device?.onButton?.((ev) => {
          if (!ev?.pressed) return;
          if (ev.button === "a") engine.triggerJump();
          if (ev.button === "x") engine.triggerAttack();
          if (ev.button === "b") engine.triggerDash();
          if (ev.button === "y") engine.triggerSkill(0);
          if (ev.button === "lb") engine.triggerSkill(1);
          if (ev.button === "rb") engine.triggerSkill(2);
        });
      } catch {}
    }
    markHostReady();
  } catch (err) {
    reportStartupError(err);
  }
}

async function handleRunEnd(victory) {
  hud.hidden = true;
  touchControls.hidden = true;
  const score = Math.max(0, Math.round(engine.score));
  challengeState = { best: Math.max(save.bestScore, score), improved: score >= save.bestScore && score > 0, statusText: "" };

  if (sdk?.leaderboards && score > 0) {
    try {
      const res = await sdk.leaderboards.submitScore(LEADERBOARD_KEY, score);
      if (typeof res?.bestScore === "number") challengeState.best = res.bestScore;
      if (typeof res?.improved === "boolean") challengeState.improved = res.improved;
    } catch {}
  }
  renderEndOverlay(victory);
}

async function sendFriendChallenge(btn) {
  if (!sdk?.host?.sendChallenge) return;
  btn.disabled = true;
  btn.textContent = t(lang, "posting");
  try {
    const res = await sdk.host.sendChallenge({
      leaderboard: LEADERBOARD_KEY,
      score: challengeState.best,
      operationKey: String(challengeState.best),
    });
    if (res?.recipients?.length) {
      btn.textContent = t(lang, "sent");
    } else if (res?.sharedLink) {
      btn.textContent = t(lang, "linkShared");
    } else {
      btn.disabled = false;
      btn.textContent = t(lang, "challengeFriends");
    }
  } catch {
    btn.disabled = false;
    btn.textContent = t(lang, "challengeFriends");
  }
}

// --- UI Rendering ---
function syncUi() {
  const playing = engine.state === "playing";
  hud.hidden = !playing;
  const isTouch = window.matchMedia?.("(pointer: coarse)").matches || "ontouchstart" in window;
  touchControls.hidden = !(playing && isTouch);
  if (playing || engine.state === "cinematic") overlay.hidden = true;
}

function renderMainMenu() {
  engine.state = "menu";
  hud.hidden = true;
  touchControls.hidden = true;
  overlay.hidden = false;
  const hasCp = !!(save.checkpoint && save.checkpoint.world);
  overlay.innerHTML = `
    <div class="panel">
      <h1>${t(lang, "title")}</h1>
      <div class="sub">${t(lang, "subtitle")} · ${t(lang, "souls")}: ${save.souls} · ${t(lang, "bestScore")}: ${save.bestScore}</div>
      <div class="btn-row">
        ${hasCp ? `<button class="btn primary" id="m-cont">${t(lang, "continueRun")} (${WORLD_NAMES[save.checkpoint.world] || ""})</button>` : ""}
        <button class="btn ${hasCp ? "" : "primary"}" id="m-new">${hasCp ? t(lang, "newGame") : t(lang, "play")}</button>
        <button class="btn" id="m-armory">${t(lang, "armory")}</button>
        <button class="btn" id="m-shop">${t(lang, "shop")}</button>
        <button class="btn" id="m-char">${t(lang, "character")}</button>
        <button class="btn" id="m-ach">${t(lang, "achievements")}</button>
        <button class="btn" id="m-set">${t(lang, "settings")}</button>
        <button class="btn" id="m-cred">${t(lang, "credits")}</button>
      </div>
      <div class="hint">${t(lang, "controlsHint")}</div>
    </div>`;
  document.getElementById("m-cont")?.addEventListener("click", () => { audio.playUi(); engine.continueFromCheckpoint(); });
  document.getElementById("m-new")?.addEventListener("click", () => { audio.playUi(); engine.startNewRun(); });
  document.getElementById("m-armory")?.addEventListener("click", () => { audio.playUi(); renderArmory(); });
  document.getElementById("m-shop")?.addEventListener("click", () => { audio.playUi(); renderShop(); });
  document.getElementById("m-char")?.addEventListener("click", () => { audio.playUi(); renderCharacter(); });
  document.getElementById("m-ach")?.addEventListener("click", () => { audio.playUi(); renderAchievements(); });
  document.getElementById("m-set")?.addEventListener("click", () => { audio.playUi(); renderSettings(); });
  document.getElementById("m-cred")?.addEventListener("click", () => { audio.playUi(); renderCredits(); });
}

function renderArmory() {
  const wepCards = Object.values(WEAPONS).map((w) => {
    const lv = save.weaponLevels[w.id] || 1;
    const eq = save.equippedWeapon === w.id;
    const cost = 35 * lv;
    return `<div class="card">
      <div>${engine.weaponIconURL(w.id) ? `<img src="${engine.weaponIconURL(w.id)}" alt="" style="float:left;height:56px;margin:0 10px 4px 0;image-rendering:pixelated">` : ""}<h3>${w.name[lang]} (Lv ${lv})</h3><p>${w.desc[lang]}</p></div>
      <div class="btn-row" style="margin-top:6px;">
        <button class="btn ${eq ? "primary" : ""}" data-eq-w="${w.id}">${eq ? t(lang, "equipped") : t(lang, "equip")}</button>
        <button class="btn" data-up-w="${w.id}">${t(lang, "upgrade")} (${cost})</button>
      </div>
    </div>`;
  }).join("");

  const skCards = Object.values(SKILLS).map((s) => {
    const lv = save.skillLevels[s.id] || 1;
    const slotIdx = save.equippedSkills.indexOf(s.id);
    const cost = 40 * lv;
    return `<div class="card">
      <div><h3>${s.icon} ${s.name[lang]} (Lv ${lv}/5)</h3><p>${s.desc[lang]}</p></div>
      <div class="btn-row" style="margin-top:6px;">
        <button class="btn ${slotIdx >= 0 ? "primary" : ""}" data-eq-s="${s.id}">${slotIdx >= 0 ? `${t(lang, "slot")} ${slotIdx + 1}` : t(lang, "equip")}</button>
        <button class="btn" data-up-s="${s.id}" ${lv >= 5 ? "disabled" : ""}>${lv >= 5 ? t(lang, "maxed") : `${t(lang, "upgrade")} (${cost})`}</button>
      </div>
    </div>`;
  }).join("");

  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "armory")} · ${t(lang, "souls")}: ${save.souls}</h2>
    <div style="font-size:13px;color:var(--gold);margin-top:6px;">${t(lang, "weaponsTab")}</div>
    <div class="grid">${wepCards}</div>
    <div style="font-size:13px;color:var(--gold);margin-top:14px;">${t(lang, "skillsTab")}</div>
    <div class="grid">${skCards}</div>
    <div class="btn-row"><button class="btn" id="arm-back">${t(lang, "back")}</button></div>
  </div>`;

  overlay.querySelectorAll("[data-eq-w]").forEach((b) => b.addEventListener("click", () => {
    save.equippedWeapon = b.dataset.eqW; persistSave(); renderArmory();
  }));
  overlay.querySelectorAll("[data-up-w]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.upW; const cost = 35 * (save.weaponLevels[id] || 1);
    if (save.souls >= cost) {
      save.souls -= cost; save.weaponLevels[id] = (save.weaponLevels[id] || 1) + 1;
      if (save.weaponLevels[id] >= 3) engine.unlockAchievement("weapon_master");
      persistSave(); renderArmory();
    }
  }));
  overlay.querySelectorAll("[data-eq-s]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.eqS;
    if (!save.equippedSkills.includes(id)) {
      save.equippedSkills.shift();
      save.equippedSkills.push(id);
      persistSave(); renderArmory();
    }
  }));
  overlay.querySelectorAll("[data-up-s]").forEach((b) => b.addEventListener("click", () => {
    const id = b.dataset.upS; const lv = save.skillLevels[id] || 1; const cost = 40 * lv;
    if (lv < 5 && save.souls >= cost) {
      save.souls -= cost; save.skillLevels[id] = lv + 1; persistSave(); renderArmory();
    }
  }));
  document.getElementById("arm-back").addEventListener("click", renderMainMenu);
}

function renderShop() {
  const cards = SHOP_UPGRADES.map((u) => {
    const lv = save.permUpgrades[u.id] || 0;
    const cost = u.baseCost + lv * u.costStep;
    return `<div class="card">
      <div><h3>${u.name[lang]} (${lv}/${u.max})</h3><p>${u.desc}</p></div>
      <button class="btn ${lv < u.max && save.souls >= cost ? "primary" : ""}" data-buy="${u.id}" ${lv >= u.max ? "disabled" : ""}>
        ${lv >= u.max ? t(lang, "maxed") : `${t(lang, "buy")} (${cost} ${t(lang, "souls")})`}
      </button>
    </div>`;
  }).join("");
  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "shop")} · ${t(lang, "souls")}: ${save.souls}</h2>
    <div class="grid">${cards}</div>
    <div class="btn-row"><button class="btn" id="shop-back">${t(lang, "back")}</button></div>
  </div>`;
  overlay.querySelectorAll("[data-buy]").forEach((b) => b.addEventListener("click", () => {
    const u = SHOP_UPGRADES.find((x) => x.id === b.dataset.buy);
    const lv = save.permUpgrades[u.id] || 0;
    const cost = u.baseCost + lv * u.costStep;
    if (lv < u.max && save.souls >= cost) {
      save.souls -= cost; save.permUpgrades[u.id] = lv + 1;
      engine.resetRunState(); persistSave(); renderShop();
    }
  }));
  document.getElementById("shop-back").addEventListener("click", renderMainMenu);
}

function renderCharacter() {
  const st = engine.computeStats();
  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "character")} · ${t(lang, "power")}: ${st.powerRating}</h2>
    <div class="grid">
      <div class="card"><h3>${t(lang, "statsMaxHp")}</h3><p>${engine.player.maxHp}</p></div>
      <div class="card"><h3>${t(lang, "statsAttack")}</h3><p>${st.atk}</p></div>
      <div class="card"><h3>${t(lang, "statsDefense")}</h3><p>${st.defense} (${Math.round(st.dr * 100)}% DR)</p></div>
      <div class="card"><h3>${t(lang, "statsCrit")}</h3><p>${Math.round(st.critChance * 100)}%</p></div>
      <div class="card"><h3>${t(lang, "statsSkill")}</h3><p>${Math.round(st.skillPow * 100)}%</p></div>
      <div class="card"><h3>${t(lang, "statsSpeed")}</h3><p>${Math.round(st.speed)}</p></div>
    </div>
    <div class="btn-row"><button class="btn" id="ch-back">${t(lang, "back")}</button></div>
  </div>`;
  document.getElementById("ch-back").addEventListener("click", renderMainMenu);
}

function renderAchievements() {
  const mCards = MISSIONS.map((m) => {
    const done = save.claimedMissions.includes(m.id);
    return `<div class="card"><h3>${m.name[lang]}</h3><p>+${m.rewardSouls} ${t(lang, "souls")} · ${done ? t(lang, "completed") : "..."}</p></div>`;
  }).join("");
  const aCards = ACHIEVEMENTS.map((a) => {
    const done = save.achievements.includes(a.id);
    return `<div class="card" style="border-color:${done ? "var(--gold)" : "var(--border)"}"><h3>${a.name}</h3><p>${a.desc[lang]} · ${done ? t(lang, "unlocked") : t(lang, "locked")}</p></div>`;
  }).join("");
  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "achievements")}</h2>
    <div class="grid">${mCards}</div>
    <h2 style="margin-top:14px;">${t(lang, "achievementsTitle")}</h2>
    <div class="grid">${aCards}</div>
    <div class="btn-row"><button class="btn" id="ach-back">${t(lang, "back")}</button></div>
  </div>`;
  document.getElementById("ach-back").addEventListener("click", renderMainMenu);
}

function renderSettings() {
  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "settings")}</h2>
    <div class="grid">
      <div class="card"><h3>${t(lang, "musicVol")}</h3><input type="range" id="s-mvol" min="0" max="1" step="0.05" value="${save.settings.musicVol}"></div>
      <div class="card"><h3>${t(lang, "sfxVol")}</h3><input type="range" id="s-svol" min="0" max="1" step="0.05" value="${save.settings.sfxVol}"></div>
      <div class="card"><h3>${t(lang, "graphics")}</h3><button class="btn" id="s-gfx">${save.settings.graphics}</button></div>
      <div class="card"><h3>${t(lang, "language")}</h3><button class="btn" id="s-lang">${lang === "id" ? "Indonesia" : "English"}</button></div>
    </div>
    <div class="card" style="margin-top:12px;border-color:var(--gold);">
      <h3>${t(lang, "exportSourceTitle")}</h3>
      <p>${t(lang, "exportSourceDesc")}</p>
      <div class="btn-row" style="margin-top:8px;justify-content:flex-start;">
        <button class="btn primary" id="s-export-src">${t(lang, "exportSourceBtn")}</button>
      </div>
      <div id="s-export-status" style="font-size:12px;color:#38bdf8;margin-top:6px;min-height:16px;"></div>
    </div>
    <div class="btn-row">
      <button class="btn" id="s-reset" style="border-color:#ef4444;color:#f87171">${t(lang, "resetProgress")}</button>
      <button class="btn primary" id="s-back">${t(lang, "back")}</button>
    </div>
  </div>`;
  document.getElementById("s-mvol").addEventListener("input", (e) => { save.settings.musicVol = +e.target.value; audio.musicVol = save.settings.musicVol; persistSave(); });
  document.getElementById("s-svol").addEventListener("input", (e) => { save.settings.sfxVol = +e.target.value; audio.sfxVol = save.settings.sfxVol; persistSave(); });
  document.getElementById("s-gfx").addEventListener("click", () => {
    const order = ["LOW", "MEDIUM", "HIGH"];
    save.settings.graphics = order[(order.indexOf(save.settings.graphics) + 1) % 3];
    persistSave(); renderSettings();
  });
  document.getElementById("s-lang").addEventListener("click", () => {
    lang = lang === "id" ? "en" : "id";
    engine.lang = lang;
    save.settings.lang = lang;
    try { localStorage.setItem("crimson_abyss_lang", lang); } catch {}
    persistSave(); renderSettings();
  });
  document.getElementById("s-export-src").addEventListener("click", async () => {
    const btn = document.getElementById("s-export-src");
    const stEl = document.getElementById("s-export-status");
    btn.disabled = true;
    stEl.style.color = "#fbbf24";
    stEl.textContent = t(lang, "exportingSource");
    try {
      const res = await exportSourceCodeZip(lang);
      if (res.ok) {
        stEl.style.color = "#4ade80";
        stEl.textContent = t(lang, "exportSourceSuccess")
          .replace("{file}", res.filename)
          .replace("{count}", String(res.fileCount))
          .replace("{kb}", String(Math.max(1, Math.round(res.bytes / 1024))));
      } else {
        stEl.style.color = "#f87171";
        stEl.textContent = res.reason;
      }
    } catch (err) {
      stEl.style.color = "#f87171";
      stEl.textContent = err?.message || "Export failed.";
    } finally {
      btn.disabled = false;
    }
  });
  document.getElementById("s-reset").addEventListener("click", () => {
    overlay.innerHTML = `<div class="panel"><h2>${t(lang, "resetProgress")}</h2><p class="sub">${t(lang, "resetConfirm")}</p>
      <div class="btn-row"><button class="btn primary" id="r-yes">${t(lang, "yes")}</button><button class="btn" id="r-no">${t(lang, "no")}</button></div></div>`;
    document.getElementById("r-yes").addEventListener("click", () => { save = clearSave(); engine.save = save; engine.resetRunState(); renderMainMenu(); });
    document.getElementById("r-no").addEventListener("click", renderSettings);
  });
  document.getElementById("s-back").addEventListener("click", renderMainMenu);
}

function renderCredits() {
  overlay.innerHTML = `<div class="panel"><h2>${t(lang, "credits")}</h2><p class="sub">${t(lang, "creditsBody")}</p>
    <div class="btn-row"><button class="btn primary" id="cr-back">${t(lang, "back")}</button></div></div>`;
  document.getElementById("cr-back").addEventListener("click", renderMainMenu);
}

function renderPauseOverlay() {
  overlay.hidden = false;
  overlay.innerHTML = `<div class="panel"><h2>${t(lang, "paused")}</h2>
    <div class="btn-row">
      <button class="btn primary" id="p-res">${t(lang, "resume")}</button>
      <button class="btn" id="p-map">${t(lang, "openMap")}</button>
      <button class="btn" id="p-menu">${t(lang, "mainMenu")}</button>
    </div></div>`;
  document.getElementById("p-res").addEventListener("click", () => { engine.state = "playing"; overlay.hidden = true; });
  document.getElementById("p-map").addEventListener("click", () => renderMapOverlay("pause"));
  document.getElementById("p-menu").addEventListener("click", renderMainMenu);
}

let mapTimer = null;
function closeMapOverlay(back) {
  clearInterval(mapTimer); mapTimer = null;
  if (back === "pause") renderPauseOverlay();
  else { engine.state = "playing"; overlay.hidden = true; syncUi(); }
}
function renderMapOverlay(back = "play") {
  if (back === "play") { if (engine.state !== "playing") return; engine.state = "paused"; }
  overlay.hidden = false;
  overlay.innerHTML = `<div class="panel" style="width:min(1020px,96vw)">
    <h2>${t(lang, "mapTitle")} · ${engine.wd.name}</h2>
    <canvas id="map-cv" width="1000" height="540" style="width:100%;background:rgba(8,12,32,0.92);border:2px solid var(--border);border-radius:6px;image-rendering:pixelated"></canvas>
    <div class="hint">${t(lang, "mapHint")}</div>
    <div class="btn-row"><button class="btn primary" id="map-close">${t(lang, "back")}</button></div>
  </div>`;
  const cv = document.getElementById("map-cv");
  const draw = () => engine.drawMapTo(cv);
  draw();
  clearInterval(mapTimer);
  mapTimer = setInterval(draw, 300);
  document.getElementById("map-close").addEventListener("click", () => closeMapOverlay(back));
}

function renderRewardOverlay(rewards) {
  overlay.hidden = false;
  const cards = rewards.map((r, i) => `
    <div class="card" style="border-color:${r.rarity.color}">
      <div>
        <div style="font-size:11px;color:${r.rarity.color};font-weight:700;">${r.rarity.label.toUpperCase()}</div>
        <h3>${r.title}</h3>
        <p>${r.desc}</p>
      </div>
      <button class="btn primary" data-rew="${i}">${t(lang, "equip")}</button>
    </div>`).join("");
  overlay.innerHTML = `<div class="panel">
    <h2>${t(lang, "stageClear")} · ${t(lang, "chooseReward")}</h2>
    <div class="grid">${cards}</div>
  </div>`;
  overlay.querySelectorAll("[data-rew]").forEach((b) => b.addEventListener("click", () => {
    rewards[+b.dataset.rew].apply();
    engine.resumeAfterReward();
    overlay.hidden = true;
    syncUi();
  }));
}

function renderEndOverlay(victory) {
  overlay.hidden = false;
  const canChallenge = !sdk?.host || (typeof sdk.host.canSendChallenge === "function" ? sdk.host.canSendChallenge() : !!sdk.host.sendChallenge);
  overlay.innerHTML = `<div class="panel">
    <h1>${victory ? t(lang, "victoryTitle") : t(lang, "deathTitle")}</h1>
    <div class="grid">
      <div class="card"><h3>${t(lang, "score")}</h3><p>${engine.score}</p></div>
      <div class="card"><h3>${t(lang, "bestScore")}</h3><p>${challengeState.best}</p></div>
      <div class="card"><h3>${t(lang, "stage")}</h3><p>${engine.wd ? engine.wd.name : ""}</p></div>
      <div class="card"><h3>${t(lang, "totalKills")}</h3><p>${save.totalKills}</p></div>
    </div>
    <div class="btn-row">
      ${victory ? `<button class="btn primary" id="e-keep">${t(lang, "keepExploring")}</button>` : `<button class="btn primary" id="e-respawn">${t(lang, "respawnRest")}</button>`}
      <button class="btn" id="e-new">${t(lang, "newRun")}</button>
      ${canChallenge && challengeState.best > 0 ? `<button class="btn primary" id="e-chal">${t(lang, "challengeFriends")}</button>` : ""}
      <button class="btn" id="e-menu">${t(lang, "mainMenu")}</button>
    </div>
  </div>`;
  document.getElementById("e-respawn")?.addEventListener("click", () => { audio.playUi(); overlay.hidden = true; engine.respawnAtRest(); });
  document.getElementById("e-keep")?.addEventListener("click", () => { audio.playUi(); overlay.hidden = true; engine.state = "playing"; syncUi(); });
  document.getElementById("e-new")?.addEventListener("click", () => { overlay.hidden = true; engine.startNewRun(); });
  document.getElementById("e-menu")?.addEventListener("click", renderMainMenu);
  const cBtn = document.getElementById("e-chal");
  if (cBtn) cBtn.addEventListener("click", () => sendFriendChallenge(cBtn));
}

let miniTick = 0;
function updateHud() {
  if (engine.state !== "playing") return;
  const pl = engine.player;
  const st = engine.computeStats();
  document.getElementById("hud-hp-txt").textContent = `HP ${Math.ceil(pl.hp)}/${pl.maxHp}`;
  document.getElementById("hud-lvl-txt").textContent = `${t(lang, "level")} ${pl.level}`;
  document.getElementById("hud-hp-bar").style.width = `${Math.max(0, (pl.hp / pl.maxHp) * 100)}%`;
  document.getElementById("hud-exp-bar").style.width = `${Math.min(100, (pl.exp / pl.expNext) * 100)}%`;
  document.getElementById("hud-stage").textContent = engine.wd ? engine.wd.name.toUpperCase() : "";
  document.getElementById("hud-score").textContent = `${t(lang, "score")} ${engine.score}`;
  document.getElementById("hud-souls").textContent = `${t(lang, "souls")} ${save.souls}`;
  document.getElementById("hud-pwr").textContent = `${t(lang, "power")} ${st.powerRating}`;
  const slain = engine.killedInWorld, total = engine.enemyTotal;
  document.getElementById("hud-foes").textContent = slain >= total && total > 0 ? t(lang, "gateOpen") : `${t(lang, "enemiesLeft")} ${slain}/${total}`;
  if (engine.state === "playing" && (miniTick++ % 6 === 0)) engine.drawMiniTo(document.getElementById("minimap"));
  document.getElementById("hud-flask").textContent = `${pl.flasks}`;

  const buffNames = Object.keys(pl.buffs).map((k) => k.replace("_", " ").toUpperCase());
  document.getElementById("hud-buffs").textContent = buffNames.join(" · ");

  for (let i = 0; i < 3; i++) {
    const sk = SKILLS[save.equippedSkills[i]];
    document.getElementById(`sk-icon-${i}`).textContent = sk?.icon || "✦";
    const cdEl = document.getElementById(`sk-cd-${i}`);
    if (pl.skillCds[i] > 0.05) {
      cdEl.hidden = false;
      cdEl.textContent = pl.skillCds[i].toFixed(1);
    } else {
      cdEl.hidden = true;
    }
  }

  const bossBar = document.getElementById("boss-bar");
  if (engine.boss && !engine.boss.dead && engine.boss.awake) {
    bossBar.hidden = false;
    document.getElementById("boss-name").textContent = `${engine.boss.name[lang]} — ${engine.boss.title[lang]}`;
    document.getElementById("boss-hp-fill").style.width = `${Math.max(0, (engine.boss.hp / engine.boss.maxHp) * 100)}%`;
  } else {
    bossBar.hidden = true;
  }
}

// --- Input Wiring (PC + Mobile Touch + PlayDrop Controller) ---
window.addEventListener("keydown", (e) => {
  audio.unlock();
  if (engine.state === "cinematic") { e.preventDefault(); engine.skipCinematic(); return; }
  if (e.code === "Tab") e.preventDefault();
  engine.keys.add(e.code);
  const k = e.key.toLowerCase();
  if (e.code === "KeyW" || e.code === "Space" || e.code === "ArrowUp") {
    e.preventDefault();
    engine.triggerJump();
  } else if (e.code === "KeyS" || e.code === "ArrowDown") {
    // S alone does nothing now: hold S + press Jump/Space to drop through a platform
  } else if (k === "j") {
    engine.triggerAttack();
  } else if (k === "k") {
    engine.triggerDash();
  } else if (k === "1") {
    engine.triggerSkill(0);
  } else if (k === "2") {
    engine.triggerSkill(1);
  } else if (k === "3") {
    engine.triggerSkill(2);
  } else if (k === "q") {
    engine.triggerFlask();
  } else if (k === "e") {
    engine.interact();
  } else if (k === "m" || e.code === "Tab") {
    if (engine.state === "playing") renderMapOverlay("play");
    else if (mapTimer) closeMapOverlay("play");
  } else if (k === "n") {
    audio.toggleMute();
  } else if (k === "p" || e.code === "Escape") {
    if (engine.state === "playing") { engine.state = "paused"; renderPauseOverlay(); }
    else if (engine.state === "paused") { if (mapTimer) closeMapOverlay("play"); else { engine.state = "playing"; overlay.hidden = true; } }
  }
});
window.addEventListener("keyup", (e) => engine.keys.delete(e.code));

canvas.addEventListener("pointerdown", () => { if (engine.state === "cinematic") engine.skipCinematic(); });
canvas.addEventListener("mousedown", (e) => {
  audio.unlock();
  if (e.button === 0) engine.triggerAttack();
  if (e.button === 2) engine.triggerDash();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

document.getElementById("btn-hud-pause").addEventListener("click", () => {
  if (engine.state === "playing") { engine.state = "paused"; renderPauseOverlay(); }
});
for (let i = 0; i < 3; i++) document.getElementById(`slot-${i}`).addEventListener("click", () => engine.triggerSkill(i));
document.getElementById("slot-flask").addEventListener("click", () => engine.triggerFlask());

// Touch Virtual Joystick & Buttons
const joyBase = document.getElementById("joy-base");
const joyKnob = document.getElementById("joy-knob");
let joyId = null;
const updateJoy = (cx, cy) => {
  const rect = joyBase.getBoundingClientRect();
  const dx = cx - (rect.left + rect.width / 2);
  const dy = cy - (rect.top + rect.height / 2);
  const maxR = 36;
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(maxR, dist);
  const ang = Math.atan2(dy, dx);
  const nx = Math.cos(ang) * clamped;
  const ny = Math.sin(ang) * clamped;
  joyKnob.style.transform = `translate(${nx}px, ${ny}px)`;
  engine.touch.moveX = nx / maxR;
  engine.touch.moveY = ny / maxR;
};
joyBase.addEventListener("pointerdown", (e) => { audio.unlock(); joyId = e.pointerId; joyBase.setPointerCapture(e.pointerId); updateJoy(e.clientX, e.clientY); });
joyBase.addEventListener("pointermove", (e) => { if (e.pointerId === joyId) updateJoy(e.clientX, e.clientY); });
const resetJoy = (e) => { if (e.pointerId === joyId) { joyId = null; joyKnob.style.transform = ""; engine.touch.moveX = 0; engine.touch.moveY = 0; } };
joyBase.addEventListener("pointerup", resetJoy);
joyBase.addEventListener("pointercancel", resetJoy);

const bindTouch = (id, fn) => document.getElementById(id).addEventListener("pointerdown", (e) => { e.preventDefault(); audio.unlock(); fn(); });
bindTouch("t-atk", () => { if (engine.state === "cinematic") engine.skipCinematic(); else engine.triggerAttack(); });
bindTouch("t-act", () => engine.interact());
bindTouch("t-map", () => renderMapOverlay("play"));
bindTouch("t-dash", () => engine.triggerDash());
bindTouch("t-jump", () => engine.triggerJump());
bindTouch("t-flask", () => engine.triggerFlask());
bindTouch("t-sk1", () => engine.triggerSkill(0));
bindTouch("t-sk2", () => engine.triggerSkill(1));
bindTouch("t-sk3", () => engine.triggerSkill(2));

// Main Loop
let lastTs = performance.now();
function loop(ts) {
  const dt = Math.min(0.05, (ts - lastTs) / 1000);
  lastTs = ts;
  if (sdk?.device?.gamepad && engine.state === "playing") {
    const pad = sdk.device.gamepad(0);
    if (pad?.axes) engine.touch.moveX = Math.abs(pad.axes[0] || 0) > 0.2 ? pad.axes[0] : 0;
  }
  engine.update(dt);
  engine.render();
  updateHud();
  requestAnimationFrame(loop);
}

renderMainMenu();
initHost();
requestAnimationFrame(loop);
