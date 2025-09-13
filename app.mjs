// ===== YTPRO: Material UI Revamp (app.mjs) =====

// --- Helpers ---
const PRIORITY = ["en","hi-en","te"];               // subs priority
const API = {                                       // backend placeholders
  clip: "https://your-backend.example/clip",        // ?vid=&start=&end=
  subsList: "https://your-backend.example/subs",    // ?vid= -> ["en","hi-en","te"]
};

// find video id robustly
function getVideoId(){
  try {
    const u = new URL(location.href);
    if (u.searchParams.get("v")) return u.searchParams.get("v");
  } catch {}
  // fallback: scrape player data
  const el = document.querySelector("ytd-player, #movie_player");
  if (el?.getVideoData) return el.getVideoData().video_id;
  // last resort: regex
  const m = document.body.innerHTML.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
  return m?.[1] || null;
}

// video/player accessors
function getPlayer(){
  return document.querySelector("#movie_player") || document.querySelector("video");
}

// connection type
function isOnWifi(){
  try {
    const c = navigator.connection || navigator.webkitConnection || navigator.mozConnection;
    return (c?.type === "wifi") || (c?.effectiveType && ["4g","5g","wifi"].includes(c.effectiveType));
  } catch { return false; }
}

// --- Material UI injection ---
async function ensureMaterial(){
  if (document.querySelector('link[data-ytpro="mw"]')) return;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "https://cdn.jsdelivr.net/npm/@material/web@latest/material.css";
  css.setAttribute("data-ytpro","mw");
  document.head.appendChild(css);

  const js = document.createElement("script");
  js.type = "module";
  js.src = "https://cdn.jsdelivr.net/npm/@material/web@latest/all.min.js";
  js.setAttribute("data-ytpro","mw");
  document.head.appendChild(js);

  // tiny wait for custom elements to define
  await new Promise(r=>setTimeout(r,600));
}

// --- Subtitles: pick + optional dual overlay ---
async function pickSubs(videoId){
  try{
    const r = await fetch(`${API.subsList}?vid=${encodeURIComponent(videoId)}`, {cache:"no-store"});
    const list = await r.json();  // e.g. ["en","hi-en","te"]
    for (const lang of PRIORITY) if (list.includes(lang)) return lang;
  }catch(e){ console.warn("[ytpro] subs list fail", e); }
  return null;
}

function applySubToPlayer(langCode){
  try{
    const player = getPlayer();
    if (!player) return;
    // web player API
    if (player.setOption) {
      player.setOption("captions", "track", { languageCode: langCode });
    }
  }catch(e){ console.warn("[ytpro] set subs fail", e); }
}

async function enableDualSubs(primary="en", secondary="te"){
  // minimal overlay renderer: we rely on transcript endpoints client-side in future
  // for now just keep a placeholder overlay
  let overlay = document.querySelector("#ytpro-dualsubs");
  if (!overlay){
    overlay = document.createElement("div");
    overlay.id = "ytpro-dualsubs";
    Object.assign(overlay.style, {
      position:"absolute", left:"0", right:"0", bottom:"12%",
      textAlign:"center", zIndex:"99999", pointerEvents:"none",
      fontSize:"16px", lineHeight:"1.35", textShadow:"0 0 3px #000"
    });
    document.body.appendChild(overlay);
  }
  overlay.innerHTML = `<div style="color:#fff">[Dual subs enabled: ${primary} + ${secondary}]</div>`;
}

// --- Clipper: send range to backend ---
async function sendClip(startSec, endSec){
  const vid = getVideoId();
  if (!vid) return alert("Video ID not found");
  try{
    const u = `${API.clip}?vid=${encodeURIComponent(vid)}&start=${startSec}&end=${endSec}`;
    const r = await fetch(u);
    if (!r.ok) throw new Error(r.status);
    alert("Clip requested. Check downloads.");
  }catch(e){ alert("Clip request failed: "+e); }
}

// --- Adaptive quality ---
function applyAdaptiveQuality(){
  const player = getPlayer();
  if (!player) return;
  const wifi = isOnWifi();
  // best-effort: different web player builds expose different controls
  try{
    if (player.setPlaybackQualityRange) {
      player.setPlaybackQualityRange(wifi ? "hd1080" : "large"); // 1080p / 480p
    } else if (player.setPlaybackQuality) {
      player.setPlaybackQuality(wifi ? "hd1080" : "large");
    }
  }catch(e){ console.warn("[ytpro] quality set fail", e); }
}

// --- Notes (IndexedDB, tiny wrapper) ---
const DB = {
  db: null,
  async open(){
    if (this.db) return this.db;
    return new Promise((res,rej)=>{
      const req = indexedDB.open("ytpro_notes",1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("notes")) db.createObjectStore("notes",{keyPath:"id",autoIncrement:true});
        if (!db.objectStoreNames.contains("library")) db.createObjectStore("library",{keyPath:"videoId"});
      };
      req.onsuccess = ()=>{ this.db=req.result; res(this.db); };
      req.onerror = ()=>rej(req.error);
    });
  },
  async addNote(videoId, ts, text){
    const db = await this.open();
    const tx = db.transaction("notes","readwrite");
    tx.objectStore("notes").add({videoId, ts, text, at: Date.now()});
    return tx.complete;
  },
  async listNotes(videoId){
    const db = await this.open();
    const tx = db.transaction("notes","readonly");
    const store = tx.objectStore("notes");
    return new Promise((res)=>{
      const out=[]; const curReq = store.openCursor();
      curReq.onsuccess = e=>{
        const c=e.target.result; if(!c) return res(out);
        if (c.value.videoId===videoId) out.push(c.value);
        c.continue();
      };
    });
  },
  async upsertLibrary(meta){
    const db = await this.open();
    const tx = db.transaction("library","readwrite");
    tx.objectStore("library").put(meta);
    return tx.complete;
  },
  async allLibrary(){
    const db = await this.open();
    const tx = db.transaction("library","readonly");
    const store = tx.objectStore("library");
    return new Promise((res)=>{
      const out=[]; const curReq = store.openCursor();
      curReq.onsuccess = e=>{ const c=e.target.result; if(!c) return res(out); out.push(c.value); c.continue(); };
    });
  }
};

// --- Overlay UI (Material) ---
function injectOverlay(){
  if (document.querySelector("#ytpro-fab")) return;

  // FAB
  const fab = document.createElement("md-fab");
  fab.id = "ytpro-fab";
  fab.style.position="fixed"; fab.style.right="16px"; fab.style.bottom="16px"; fab.style.zIndex="99999";
  fab.innerHTML = `<md-icon>settings</md-icon>`;
  fab.addEventListener("click", openPanel);
  document.body.appendChild(fab);

  // Dialog skeleton
  const dlg = document.createElement("md-dialog");
  dlg.id = "ytpro-panel";
  dlg.style.zIndex = "100000";
  dlg.innerHTML = `
    <div slot="headline">YTPro Controls</div>
    <form slot="content" id="ytpro-content">
      <md-tabs id="ytpro-tabs">
        <md-primary-tab>Media</md-primary-tab>
        <md-primary-tab>Subtitles</md-primary-tab>
        <md-primary-tab>Notes</md-primary-tab>
        <md-primary-tab>Theme</md-primary-tab>
      </md-tabs>
      <div id="ytpro-tabpages" style="margin-top:12px">
        <!-- Media -->
        <section data-tab="0">
          <div style="margin:8px 0">Clip range (seconds):</div>
          <div style="display:flex; gap:8px; align-items:center">
            <md-filled-text-field id="clipStart" label="Start" type="number" value="0"></md-filled-text-field>
            <md-filled-text-field id="clipEnd" label="End" type="number" value="60"></md-filled-text-field>
            <md-filled-tonal-button id="btnClip">Download Clip</md-filled-tonal-button>
          </div>
          <div style="margin:12px 0">
            <md-switch id="adaptiveQ"></md-switch>
            <label for="adaptiveQ">&nbsp;Adaptive quality (Wi-Fi→1080p, Mobile→480p)</label>
          </div>
        </section>
        <!-- Subtitles -->
        <section data-tab="1">
          <div>Priority: en → hi-en → te (fixed)</div>
          <div style="margin-top:8px">
            <md-switch id="dualSubs"></md-switch>
            <label for="dualSubs">&nbsp;Enable dual subtitles (en + te)</label>
          </div>
          <md-filled-tonal-button id="applySubs" style="margin-top:10px">Apply Now</md-filled-tonal-button>
        </section>
        <!-- Notes -->
        <section data-tab="2">
          <div style="display:flex; gap:8px; align-items:center">
            <md-filled-text-field id="noteText" label="Note..."></md-filled-text-field>
            <md-filled-button id="addNote">Add @ current time</md-filled-button>
          </div>
          <div id="notesList" style="margin-top:10px; max-height:240px; overflow:auto"></div>
        </section>
        <!-- Theme -->
        <section data-tab="3">
          <md-filled-tonal-button id="focusMode">Focus mode (hide clutter)</md-filled-tonal-button>
          <md-filled-tonal-button id="resetTheme">Reset</md-filled-tonal-button>
        </section>
      </div>
    </form>
    <div slot="actions">
      <md-text-button id="closeDlg">Close</md-text-button>
    </div>
  `;
  document.body.appendChild(dlg);

  // tab switching
  const tabs = dlg.querySelector("#ytpro-tabs");
  const pages = dlg.querySelectorAll("#ytpro-tabpages > section");
  const showTab = (i)=> pages.forEach((s,idx)=> s.style.display = (i===idx)?"block":"none");
  showTab(0);
  tabs.addEventListener("change", ()=> showTab(tabs.activeTabIndex));

  // actions
  dlg.querySelector("#closeDlg").addEventListener("click", ()=>dlg.close());
  dlg.querySelector("#btnClip").addEventListener("click",()=>{
    const s = +dlg.querySelector("#clipStart").value || 0;
    const e = +dlg.querySelector("#clipEnd").value || (s+60);
    sendClip(s,e);
  });
  dlg.querySelector("#adaptiveQ").addEventListener("change", e=>{
    if (e.target.selected) applyAdaptiveQuality();
  });
  dlg.querySelector("#applySubs").addEventListener("click", async ()=>{
    const vid = getVideoId(); if (!vid) return alert("No video");
    const chosen = await pickSubs(vid);
    if (chosen) applySubToPlayer(chosen); else alert("No preferred subs found");
  });
  dlg.querySelector("#dualSubs").addEventListener("change", e=>{
    if (e.target.selected) enableDualSubs("en","te");
    else {
      const o = document.querySelector("#ytpro-dualsubs");
      if (o) o.remove();
    }
  });
  dlg.querySelector("#addNote").addEventListener("click", async ()=>{
    const text = dlg.querySelector("#noteText").value?.trim();
    if (!text) return;
    const p = getPlayer();
    const t = p?.getCurrentTime ? Math.floor(p.getCurrentTime()) : 0;
    const vid = getVideoId(); if (!vid) return;
    await DB.addNote(vid, t, text);
    dlg.querySelector("#noteText").value = "";
    renderNotes(dlg, vid);
  });

  // UI handlers
  function open(){ dlg.show(); const vid=getVideoId(); if (vid) renderNotes(dlg, vid); }
  fab.addEventListener("click", open);

  // expose for external open
  window.__ytproOpen = open;
}

async function renderNotes(dlg, vid){
  const list = await DB.listNotes(vid);
  const wrap = dlg.querySelector("#notesList");
  wrap.innerHTML = list.map(n=>`<div>- [${n.ts}s] ${n.text}</div>`).join("") || "<i>No notes yet</i>";
}

// simple theming
function focusMode(){
  const cssId="ytpro-focus";
  if (document.getElementById(cssId)) return;
  const s = document.createElement("style");
  s.id=cssId;
  s.textContent = `
    #secondary, #comments, ytd-merch-shelf-renderer, #end, #related { display:none !important; }
    body { background:#111 !important; }
  `;
  document.head.appendChild(s);
}
function resetTheme(){
  document.getElementById("ytpro-focus")?.remove();
}

// open panel helper
function openPanel(){ window.__ytproOpen?.(); }

// --- Boot ---
async function boot(){
  await ensureMaterial();
  injectOverlay();
  // first-run adaptive quality if desired
  // applyAdaptiveQuality();
  // store to library (very light)
  const vid = getVideoId();
  if (vid) DB.upsertLibrary({videoId:vid, seenAt:Date.now()});
}
document.addEventListener("yt-navigate-finish", boot, {once:true});
document.readyState !== "loading" ? boot() : document.addEventListener("DOMContentLoaded", boot);