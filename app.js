"use strict";

const COLS = 5;
const ROWS = 5;
const TARGET_COUNT = 20;
const STORAGE_KEY = "wordgrid-state-v1";

const COMMON_SET = new Set(COMMON_WORDS);
const BONUS_SET = new Set(BONUS_WORDS);

// Same-root families (LOVED/LOVES/LOVER, HANDS/HANDY). Only one member of a
// family can be a target in a grid; the others still count as bonus words.
const FAMILY_OF = new Map();
WORD_FAMILIES.forEach((f, i) => f.forEach(w => FAMILY_OF.set(w, i)));

// ---------- grid generation ----------

function randInt(n) { return Math.floor(Math.random() * n); }

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Try once: grow columns from random common words, then require
// exactly TARGET_COUNT common words and every tile used by one of them.
function tryGenerate() {
  const cols = Array.from({ length: COLS }, () => []);
  for (let picks = 0; picks < 80; picks++) {
    const w = COMMON_WORDS[randInt(COMMON_WORDS.length)];
    let fits = true;
    for (let i = 0; i < COLS; i++) {
      if (!cols[i].includes(w[i]) && cols[i].length >= ROWS) { fits = false; break; }
    }
    if (!fits) continue;
    for (let i = 0; i < COLS; i++) {
      if (!cols[i].includes(w[i])) cols[i].push(w[i]);
    }
    if (cols.every(c => c.length === ROWS)) break;
  }
  if (!cols.every(c => c.length === ROWS)) return null;

  const sets = cols.map(c => new Set(c));
  const words = [];
  const usedFamilies = new Set();
  for (const w of COMMON_WORDS) {
    let ok = true;
    for (let i = 0; i < COLS; i++) {
      if (!sets[i].has(w[i])) { ok = false; break; }
    }
    if (ok) {
      // COMMON_WORDS runs most-common first, so the commonest family member wins.
      const fam = FAMILY_OF.get(w);
      if (fam !== undefined) {
        if (usedFamilies.has(fam)) continue;
        usedFamilies.add(fam);
      }
      words.push(w);
      if (words.length > TARGET_COUNT) return null;
    }
  }
  if (words.length !== TARGET_COUNT) return null;

  for (let i = 0; i < COLS; i++) {
    const used = new Set(words.map(w => w[i]));
    if (used.size !== ROWS) return null;
  }
  return { columns: cols.map(c => shuffle(c.slice())), targets: words };
}

// Runs in small batches so the page never freezes.
function generateGrid() {
  return new Promise(resolve => {
    function batch() {
      for (let k = 0; k < 300; k++) {
        const g = tryGenerate();
        if (g) { resolve(g); return; }
      }
      setTimeout(batch, 0);
    }
    batch();
  });
}

// ---------- state ----------

let state = null;      // { columns, targets, found, bonusFound }
let selection = new Array(COLS).fill(null);   // row index per column, or null
let selectOrder = [];   // columns in the order their tiles were picked
let busy = false;

function clearSelection() {
  selection.fill(null);
  selectOrder = [];
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
}

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    // A grid saved under a different size starts fresh.
    if (s && Array.isArray(s.columns) && Array.isArray(s.targets) &&
        s.columns.length === COLS && s.columns.every(c => c.length === ROWS)) return s;
  } catch (e) { /* ignore */ }
  return null;
}

function letterAt(c, r) { return state.columns[c][r]; }

// A tile stays while some unfound target word still uses it.
function tileAlive(c, r) {
  const L = letterAt(c, r);
  return state.targets.some(w => w[c] === L && !state.found.includes(w));
}

// ---------- rendering ----------

const boardEl = document.getElementById("board");
const stringEl = document.getElementById("string");
const polyEl = stringEl.querySelector("polyline");
const foundEl = document.getElementById("found");
const totalEl = document.getElementById("total");
const messageEl = document.getElementById("message");
const loadingEl = document.getElementById("loading");
const tiles = [];   // tiles[c][r]

function buildBoard() {
  boardEl.innerHTML = "";
  tiles.length = 0;
  for (let c = 0; c < COLS; c++) tiles.push([]);
  // Grid fills row by row, so create in row-major order.
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const t = document.createElement("div");
      t.className = "tile";
      t.textContent = letterAt(c, r);
      t.addEventListener("click", () => onTap(c, r));
      boardEl.appendChild(t);
      tiles[c][r] = t;
    }
  }
}

// The word spelled if tile (c, r) filled the one open column, else null.
function wordWith(c, r) {
  const open = selection.filter(x => x === null).length;
  if (open !== 1 || selection[c] !== null) return null;
  return selection.map((sr, i) => (i === c ? letterAt(c, r) : letterAt(i, sr))).join("");
}

// Hide a tile that would finish a word already found (target or bonus).
function tileUsed(c, r) {
  const w = wordWith(c, r);
  return w !== null && (state.found.includes(w) || state.bonusFound.includes(w));
}

// Cheat mode: in the leftmost open column, mark tiles that continue
// the current selection toward a remaining (unfound) target word.
let cheatOn = false;
function hintColumn() {
  return selection.indexOf(null);
}
function tileHinted(c, r) {
  if (!cheatOn || c !== hintColumn()) return false;
  const L = letterAt(c, r);
  return state.targets.some(w =>
    !state.found.includes(w) &&
    w[c] === L &&
    selection.every((sr, i) => sr === null || w[i] === letterAt(i, sr))
  );
}

function render() {
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS; r++) {
      const t = tiles[c][r];
      const alive = tileAlive(c, r);
      t.classList.toggle("gone", !alive);
      t.classList.toggle("selected", selection[c] === r);
      t.classList.toggle("covered", selection[c] !== null && selection[c] !== r);
      t.classList.toggle("used", alive && tileUsed(c, r));
      t.classList.toggle("hint", alive && !busy && tileHinted(c, r));
    }
  }
  // Each bonus word adds one to both sides: 0/20 plus a bonus becomes 1/21.
  const b = state.bonusFound.length;
  foundEl.textContent = state.found.length + b;
  totalEl.textContent = TARGET_COUNT + b;
  drawString();
}

function drawString() {
  const wrap = stringEl.getBoundingClientRect();
  const pts = [];
  for (let c = 0; c < COLS; c++) {
    if (selection[c] === null) continue;
    const rect = tiles[c][selection[c]].getBoundingClientRect();
    pts.push(`${rect.left - wrap.left + rect.width / 2},${rect.top - wrap.top + rect.height / 2}`);
  }
  polyEl.setAttribute("points", pts.length > 1 ? pts.join(" ") : "");
}

let messageTimer = null;
function showMessage(text, ms = 1600) {
  messageEl.textContent = text;
  clearTimeout(messageTimer);
  if (ms) messageTimer = setTimeout(() => { messageEl.textContent = ""; }, ms);
}

// ---------- play ----------

function setTile(c, r) {
  selectOrder = selectOrder.filter(x => x !== c);
  if (r === null) {
    selection[c] = null;
  } else {
    selection[c] = r;
    selectOrder.push(c);
  }
  render();
  if (selection.every(x => x !== null)) checkWord();
}

function onTap(c, r) {
  if (busy || !tileAlive(c, r) || tileUsed(c, r)) return;
  setTile(c, selection[c] === r ? null : r);
}

// Typed letter: typing only touches two places and never jumps.
// If the leftmost open column has the letter, pick it. Otherwise, if the most
// recently picked tile is that letter, unselect it. If neither, nothing happens.
function onTypeLetter(L) {
  const c = selection.indexOf(null);
  if (c !== -1) {
    const r = state.columns[c].indexOf(L);
    if (r !== -1 && tileAlive(c, r)) {
      if (!tileUsed(c, r)) setTile(c, r);   // a hidden used tile ignores the keystroke
      return;
    }
  }
  if (selectOrder.length > 0) {
    const last = selectOrder[selectOrder.length - 1];
    if (letterAt(last, selection[last]) === L) setTile(last, null);
  }
}

// Backspace or Delete: remove the most recently picked letter.
function onBackspace() {
  if (selectOrder.length === 0) return;
  setTile(selectOrder[selectOrder.length - 1], null);
}

document.addEventListener("keydown", e => {
  if (busy || !state || confirmEl.classList.contains("open")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    onBackspace();
  } else if (/^[a-zA-Z]$/.test(e.key)) {
    e.preventDefault();
    onTypeLetter(e.key.toUpperCase());
  }
});

function selectedTiles() {
  return selection.map((r, c) => tiles[c][r]);
}

function finishAttempt(cls, after) {
  busy = true;
  const sel = selectedTiles();
  sel.forEach(t => t.classList.add(cls));
  stringEl.classList.add(cls);
  if (cls === "bad") boardEl.classList.add("shake");
  setTimeout(() => {
    sel.forEach(t => t.classList.remove(cls));
    stringEl.classList.remove(cls);
    boardEl.classList.remove("shake");
    clearSelection();
    if (after) after();
    busy = false;
    render();
  }, cls === "bad" ? 420 : 520);
}

// ---------- auto-fill (Match last four / Match first four) ----------

let matchLast = false;    // CROWN -> DROWN, FROWN, GROWN
let matchFirst = false;   // CROWN -> CROWD

function isTarget(w) { return state.targets.includes(w); }
function isBonusWord(w) { return !isTarget(w) && (BONUS_SET.has(w) || COMMON_SET.has(w)); }
function alreadyFound(w) { return state.found.includes(w) || state.bonusFound.includes(w); }

// Every target or bonus word that can still be spelled with tiles on the board.
function playableWords() {
  const cols = [];
  for (let c = 0; c < COLS; c++) {
    cols.push(state.columns[c].filter((L, r) => tileAlive(c, r)));
  }
  const out = [];
  for (const a of cols[0]) for (const b of cols[1]) for (const c of cols[2])
    for (const d of cols[3]) for (const e of cols[4]) {
      const w = a + b + c + d + e;
      if (isTarget(w) || isBonusWord(w)) out.push(w);
    }
  return out;
}

// Starting from a found word, collect unfound words that share its last four
// letters (Match last four) or first four letters (Match first four).
// New matches set off their own matches in turn.
function autoMatches(word, pool) {
  if (!matchLast && !matchFirst) return [];
  const added = [];
  const queue = [word];
  while (queue.length) {
    const w = queue.shift();
    for (const cand of pool) {
      if (cand === word || alreadyFound(cand) || added.includes(cand)) continue;
      const lastFour = matchLast && cand[0] !== w[0] && cand.slice(1) === w.slice(1);
      const firstFour = matchFirst && cand[4] !== w[4] && cand.slice(0, 4) === w.slice(0, 4);
      if (lastFour || firstFour) { added.push(cand); queue.push(cand); }
    }
  }
  return added;
}

function popBonus() {
  totalEl.classList.remove("pop");
  void totalEl.offsetWidth;
  totalEl.classList.add("pop");
}

// Record a found word plus anything it auto-fills, then report.
function recordFound(word, pool) {
  if (isTarget(word)) state.found.push(word); else state.bonusFound.push(word);
  const extras = autoMatches(word, pool);
  for (const w of extras) {
    if (isTarget(w)) state.found.push(w); else state.bonusFound.push(w);
  }
  save();
  const gotBonus = !isTarget(word) || extras.some(w => !isTarget(w));
  if (gotBonus) popBonus();
  if (state.found.length === TARGET_COUNT) {
    showMessage("All 20 found!", 0);
  } else if (extras.length) {
    showMessage(`${word} + ${extras.join(", ")}`, 2600);
  } else {
    showMessage(isTarget(word) ? word : `${word} - bonus!`);
  }
}

function checkWord() {
  const word = selection.map((r, c) => letterAt(c, r)).join("");
  const pool = playableWords();   // taken before this word changes which tiles remain

  if (isTarget(word) || isBonusWord(word)) {
    if (alreadyFound(word)) {
      showMessage(`${word} - ${isTarget(word) ? "" : "bonus "}already found`);
      finishAttempt("bad");
      return;
    }
    finishAttempt("good", () => recordFound(word, pool));
    return;
  }

  finishAttempt("bad");
}

async function newGrid() {
  loadingEl.style.display = "flex";
  boardEl.style.visibility = "hidden";
  const g = await generateGrid();
  state = { columns: g.columns, targets: g.targets, found: [], bonusFound: [] };
  clearSelection();
  save();
  buildBoard();
  boardEl.style.visibility = "visible";
  loadingEl.style.display = "none";
  showMessage("");
  render();
}

// ---------- new-grid confirmation ----------

const confirmEl = document.getElementById("confirm");
document.getElementById("newGrid").addEventListener("click", () => {
  if (busy) return;
  if (state && state.found.length === TARGET_COUNT) { newGrid(); return; }
  confirmEl.classList.add("open");
});
document.getElementById("cancelNew").addEventListener("click", () => confirmEl.classList.remove("open"));
document.getElementById("okNew").addEventListener("click", () => {
  confirmEl.classList.remove("open");
  newGrid();
});

window.addEventListener("resize", drawString);

// ---------- start ----------

// ---------- shuffle ----------
// Reorder the tiles within each column. Same letters, same found/gone state;
// a picked tile stays picked in its new spot.

function shuffleGrid() {
  if (busy || !state) return;
  const before = JSON.stringify(state.columns);
  for (let tries = 0; tries < 20 && JSON.stringify(state.columns) === before; tries++) {
    for (let c = 0; c < COLS; c++) {
      const picked = selection[c] === null ? null : letterAt(c, selection[c]);
      state.columns[c] = shuffle(state.columns[c].slice());
      if (picked !== null) selection[c] = state.columns[c].indexOf(picked);
    }
  }
  save();
  buildBoard();
  render();
}
document.getElementById("shuffle").addEventListener("click", shuffleGrid);

// ---------- SERIF look ----------

const SERIF_KEY = "wordgrid-serif";
const serifBtn = document.getElementById("serif");
function applySerif(on) {
  document.body.classList.toggle("serif", on);
  serifBtn.setAttribute("aria-pressed", on ? "true" : "false");
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", on ? "#ffffff" : "#1f2430");
  if (state && tiles.length) drawString();
}
let serifOn = false;
try { serifOn = localStorage.getItem(SERIF_KEY) === "on"; } catch (e) { /* ignore */ }
applySerif(serifOn);
serifBtn.addEventListener("click", () => {
  serifOn = !serifOn;
  try { localStorage.setItem(SERIF_KEY, serifOn ? "on" : "off"); } catch (e) { /* ignore */ }
  applySerif(serifOn);
});

// ---------- auto-fill switches ----------

function hookSwitch(id, key, set) {
  const el = document.getElementById(id);
  let on = false;
  try { on = localStorage.getItem(key) === "on"; } catch (e) { /* ignore */ }
  el.checked = on;
  set(on);
  el.addEventListener("change", () => {
    set(el.checked);
    try { localStorage.setItem(key, el.checked ? "on" : "off"); } catch (e) { /* ignore */ }
  });
}
hookSwitch("matchLast", "wordgrid-match-last", v => { matchLast = v; });
hookSwitch("matchFirst", "wordgrid-match-first", v => { matchFirst = v; });

// ---------- cheat mode switch ----------

const CHEAT_KEY = "wordgrid-cheat";
const cheatEl = document.getElementById("cheat");
try { cheatOn = localStorage.getItem(CHEAT_KEY) === "on"; } catch (e) { /* ignore */ }
cheatEl.checked = cheatOn;
cheatEl.addEventListener("change", () => {
  cheatOn = cheatEl.checked;
  try { localStorage.setItem(CHEAT_KEY, cheatOn ? "on" : "off"); } catch (e) { /* ignore */ }
  if (state && tiles.length) render();
});

(function start() {
  const saved = load();
  if (saved) {
    state = saved;
    buildBoard();
    loadingEl.style.display = "none";
    render();
    if (state.found.length === TARGET_COUNT) showMessage("All 20 found!", 0);
  } else {
    newGrid();
  }
})();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
