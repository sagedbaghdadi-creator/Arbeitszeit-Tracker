// Main application module: wires together auth, Firestore and the UI.
// All DOM rendering and event handling lives here; persistence goes through
// auth.js / firestore.js so this file never touches Firebase APIs directly.

import { watchAuthState, signInWithGoogle, signOutUser } from "./auth.js";
import {
  addSession,
  deleteSession,
  listenToSessions,
  getSettings,
  saveSettings as saveSettingsRemote,
  listenToSettings,
  setOpenSession,
  listenToOpenSession
} from "./firestore.js";

const defaultSettings = { lat: 48.1299390, lng: 11.6231481, radius: 120 };

// --- DOM references --------------------------------------------------------

const el = {
  loginScreen: document.getElementById("loginScreen"),
  loginStatus: document.getElementById("loginStatus"),
  btnGoogleSignIn: document.getElementById("btnGoogleSignIn"),
  app: document.getElementById("app"),
  userChip: document.getElementById("userChip"),
  userPhoto: document.getElementById("userPhoto"),
  userName: document.getElementById("userName"),
  syncBadge: document.getElementById("syncBadge"),
  syncText: document.getElementById("syncText"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  btnStart: document.getElementById("btnStart"),
  btnEnd: document.getElementById("btnEnd"),
  geoStatus: document.getElementById("geoStatus"),
  monthCard: document.getElementById("monthCard"),
  logBody: document.getElementById("logBody"),
  logEmpty: document.getElementById("logEmpty"),
  lat: document.getElementById("lat"),
  lng: document.getElementById("lng"),
  radius: document.getElementById("radius"),
  btnCalibrate: document.getElementById("btnCalibrate"),
  btnSaveSettings: document.getElementById("btnSaveSettings"),
  btnNotifPermission: document.getElementById("btnNotifPermission"),
  btnResetData: document.getElementById("btnResetData"),
  toast: document.getElementById("toast")
};

// --- App state (populated from Firestore real-time listeners) -------------

let currentUser = null;
let sessions = [];
let settings = { ...defaultSettings };
let openSession = null;
let insideGeofence = null;
let geoWatchId = null;
let unsubscribers = [];

// --- Helpers ----------------------------------------------------------------

function pad(n) { return String(n).padStart(2, "0"); }
function fmtTime(d) { return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
function fmtDate(d) { return pad(d.getDate()) + "." + pad(d.getMonth() + 1) + "." + d.getFullYear(); }
function isoDate(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }

function computeCredited(startMs, endMs) {
  const start = new Date(startMs);
  const nineAM = new Date(start);
  nineAM.setHours(9, 0, 0, 0);
  const effectiveStart = start.getTime() < nineAM.getTime() ? nineAM.getTime() : start.getTime();
  let rawMs = endMs - effectiveStart;
  if (rawMs < 0) rawMs = 0;
  const rawHours = rawMs / 3600000;
  const breakHours = Math.floor(rawHours / 8) * 0.5;
  const credited = Math.max(0, rawHours - breakHours);
  return { rawHours, breakHours, credited };
}

function isWeekday(d) {
  const day = d.getDay();
  return day >= 1 && day <= 5;
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.toast.classList.remove("show"), 3000);
}

function notify(title, body) {
  showToast(title + (body ? " — " + body : ""));
  if (window.Notification && Notification.permission === "granted") {
    try { new Notification(title, { body }); } catch (e) { /* ignored: notification not critical */ }
  }
}

// --- Clock in / out (writes go to Firestore, UI updates via listeners) ----

async function clockIn(auto) {
  if (!currentUser || openSession) return;
  const now = new Date();
  const session = { start: now.getTime() };
  try {
    await setOpenSession(currentUser.uid, session);
    notify(auto ? "Automatisch eingestempelt" : "Eingestempelt", "um " + fmtTime(now) + " Uhr");
  } catch (error) {
    console.error("clockIn failed:", error);
    showToast("Fehler beim Einstempeln — wird bei Verbindung automatisch nachgeholt.");
  }
}

async function clockOut(auto) {
  if (!currentUser || !openSession) return;
  const now = new Date();
  const start = openSession.start;
  const { credited, breakHours } = computeCredited(start, now.getTime());
  const entry = {
    date: isoDate(new Date(start)),
    start,
    end: now.getTime(),
    credited,
    breakHours,
    auto: !!auto
  };
  try {
    await addSession(currentUser.uid, entry);
    await setOpenSession(currentUser.uid, null);
    notify(auto ? "Automatisch ausgestempelt" : "Ausgestempelt", credited.toFixed(2) + " Std. erfasst");
  } catch (error) {
    console.error("clockOut failed:", error);
    showToast("Fehler beim Ausstempeln — wird bei Verbindung automatisch nachgeholt.");
  }
}

async function deleteEntry(id) {
  if (!currentUser) return;
  try {
    await deleteSession(currentUser.uid, id);
  } catch (error) {
    console.error("deleteEntry failed:", error);
    showToast("Löschen fehlgeschlagen.");
  }
}

async function saveSettingsFromForm() {
  if (!currentUser) return;
  settings.lat = parseFloat(el.lat.value);
  settings.lng = parseFloat(el.lng.value);
  settings.radius = parseFloat(el.radius.value) || 120;
  try {
    await saveSettingsRemote(currentUser.uid, settings);
    showToast("Einstellungen gespeichert");
  } catch (error) {
    console.error("saveSettings failed:", error);
    showToast("Speichern fehlgeschlagen.");
  }
}

function calibrate() {
  if (!navigator.geolocation) { showToast("Standort nicht verfügbar"); return; }
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      settings.lat = pos.coords.latitude;
      settings.lng = pos.coords.longitude;
      try {
        await saveSettingsRemote(currentUser.uid, settings);
        renderSettingsForm();
        showToast("Standort kalibriert ✓");
      } catch (error) {
        console.error("calibrate save failed:", error);
        showToast("Speichern fehlgeschlagen.");
      }
    },
    (err) => showToast("Fehler: " + err.message),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

function askNotificationPermission() {
  if (!window.Notification) { showToast("Benachrichtigungen werden nicht unterstützt"); return; }
  Notification.requestPermission().then((p) => {
    showToast(p === "granted" ? "Benachrichtigungen erlaubt ✓" : "Nicht erlaubt");
  });
}

async function resetData() {
  if (!currentUser) return;
  if (!confirm("Wirklich alle Einträge löschen?")) return;
  try {
    await Promise.all(sessions.map((s) => deleteSession(currentUser.uid, s.id)));
    await setOpenSession(currentUser.uid, null);
    showToast("Alle Daten gelöscht");
  } catch (error) {
    console.error("resetData failed:", error);
    showToast("Löschen fehlgeschlagen.");
  }
}

// --- Rendering ---------------------------------------------------------------

function renderStatus() {
  el.btnStart.disabled = !!openSession;
  el.btnEnd.disabled = !openSession;
  el.statusDot.classList.toggle("on", !!openSession);
  el.statusText.textContent = openSession
    ? "Eingestempelt seit " + fmtTime(new Date(openSession.start)) + " Uhr"
    : "Nicht eingestempelt";
}

function renderLog() {
  const sorted = [...sessions].sort((a, b) => b.start - a.start);
  el.logBody.innerHTML = "";
  el.logEmpty.style.display = sorted.length ? "none" : "block";
  for (const s of sorted) {
    const tr = document.createElement("tr");
    tr.innerHTML =
      "<td>" + fmtDate(new Date(s.start)) + "</td>" +
      '<td class="mono">' + fmtTime(new Date(s.start)) + (s.auto ? " 📍" : "") + "</td>" +
      '<td class="mono">' + fmtTime(new Date(s.end)) + "</td>" +
      '<td class="mono">' + s.credited.toFixed(2) + "</td>" +
      '<td><span style="color:var(--minus);cursor:pointer;font-size:12px" data-id="' + s.id + '" class="deleteBtn">✕</span></td>';
    el.logBody.appendChild(tr);
  }
  el.logBody.querySelectorAll(".deleteBtn").forEach((btn) => {
    btn.addEventListener("click", () => deleteEntry(btn.dataset.id));
  });
}

function renderMonths() {
  const byMonth = {};
  for (const s of sessions) {
    const key = s.date.slice(0, 7);
    byMonth[key] = byMonth[key] || 0;
    byMonth[key] += s.credited;
  }
  const keys = Object.keys(byMonth).sort().reverse();
  if (!keys.length) {
    el.monthCard.innerHTML = '<div class="empty">Noch keine abgeschlossenen Tage.</div>';
    return;
  }
  const today = new Date();
  const monthNames = ["Januar","Februar","März","April","Mai","Juni","Juli","August","September","Oktober","November","Dezember"];
  el.monthCard.innerHTML = "";
  for (const key of keys) {
    const [y, m] = key.split("-").map(Number);
    const isCurrent = y === today.getFullYear() && m === today.getMonth() + 1;
    const lastDay = new Date(y, m, 0).getDate();
    const upTo = isCurrent ? today.getDate() : lastDay;
    let workdays = 0;
    for (let d = 1; d <= upTo; d++) {
      if (isWeekday(new Date(y, m - 1, d))) workdays++;
    }
    const target = workdays * 8;
    const worked = byMonth[key];
    const diff = worked - target;
    const row = document.createElement("div");
    row.className = "month-row";
    row.innerHTML =
      '<div><div class="month-name">' + monthNames[m - 1] + " " + y + "</div>" +
      '<div class="month-sub">' + worked.toFixed(2) + " / " + target.toFixed(0) + " Std. Soll" + (isCurrent ? " (bis heute)" : "") + "</div></div>" +
      '<div class="diff ' + (diff >= 0 ? "plus" : "minus") + '">' + (diff >= 0 ? "+" : "") + diff.toFixed(2) + " Std.</div>";
    el.monthCard.appendChild(row);
  }
}

function renderSettingsForm() {
  el.lat.value = settings.lat;
  el.lng.value = settings.lng;
  el.radius.value = settings.radius;
}

function renderAll() {
  renderStatus();
  renderLog();
  renderMonths();
  renderSettingsForm();
}

// --- Geofencing (foreground only — see README for the background limitation) -

function startGeofence() {
  if (!navigator.geolocation) {
    el.geoStatus.textContent = "Standorterkennung: nicht verfügbar in diesem Browser.";
    return;
  }
  geoWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      const dist = haversine(pos.coords.latitude, pos.coords.longitude, settings.lat, settings.lng);
      const nowInside = dist <= settings.radius;
      el.geoStatus.textContent = "Standorterkennung aktiv — Entfernung zur Zentrale: " + Math.round(dist) + " m";
      if (insideGeofence === null) {
        insideGeofence = nowInside;
        return;
      }
      if (nowInside && !insideGeofence) {
        insideGeofence = true;
        if (!openSession) clockIn(true);
      } else if (!nowInside && insideGeofence) {
        insideGeofence = false;
        if (openSession) clockOut(true);
      }
    },
    (err) => {
      el.geoStatus.textContent = "Standorterkennung: Fehler (" + err.message + "). Bitte Standortzugriff erlauben.";
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
  );
}

function stopGeofence() {
  if (geoWatchId !== null && navigator.geolocation) {
    navigator.geolocation.clearWatch(geoWatchId);
    geoWatchId = null;
  }
  insideGeofence = null;
}

// --- Online/offline sync badge ----------------------------------------------

function updateSyncBadge() {
  const online = navigator.onLine;
  el.syncBadge.classList.toggle("offline", !online);
  el.syncText.textContent = online ? "Synchronisiert" : "Offline — wird nachgeholt";
}
window.addEventListener("online", updateSyncBadge);
window.addEventListener("offline", updateSyncBadge);

// --- Auth-driven lifecycle: attach/detach Firestore listeners --------------

async function onSignedIn(user) {
  currentUser = user;
  el.loginScreen.classList.add("hidden");
  el.app.classList.remove("hidden");
  el.userPhoto.src = user.photoURL || "";
  el.userName.textContent = user.displayName ? user.displayName.split(" ")[0] : "Konto";

  // Seed settings with defaults on first login so the UI has something to show
  // immediately; the listener below will overwrite with the real synced value.
  const existing = await getSettings(user.uid).catch(() => null);
  if (!existing) {
    await saveSettingsRemote(user.uid, defaultSettings).catch((e) => console.error(e));
  }

  unsubscribers.push(
    listenToSessions(user.uid, (list) => {
      sessions = list;
      renderLog();
      renderMonths();
    })
  );
  unsubscribers.push(
    listenToSettings(user.uid, (s) => {
      if (s) {
        settings = { ...defaultSettings, ...s };
        renderSettingsForm();
      }
    })
  );
  unsubscribers.push(
    listenToOpenSession(user.uid, (o) => {
      openSession = o;
      renderStatus();
    })
  );

  updateSyncBadge();
  startGeofence();
}

function onSignedOut() {
  currentUser = null;
  sessions = [];
  settings = { ...defaultSettings };
  openSession = null;
  unsubscribers.forEach((u) => u());
  unsubscribers = [];
  stopGeofence();
  el.app.classList.add("hidden");
  el.loginScreen.classList.remove("hidden");
}

// --- Event wiring -------------------------------------------------------------

el.btnGoogleSignIn.addEventListener("click", async () => {
  el.loginStatus.textContent = "Anmeldung läuft…";
  try {
    await signInWithGoogle();
  } catch (error) {
    el.loginStatus.textContent = "Anmeldung fehlgeschlagen: " + error.message;
  }
});

el.userChip.addEventListener("click", async () => {
  if (confirm("Abmelden?")) {
    await signOutUser();
  }
});

el.btnStart.addEventListener("click", () => clockIn(false));
el.btnEnd.addEventListener("click", () => clockOut(false));
el.btnCalibrate.addEventListener("click", calibrate);
el.btnSaveSettings.addEventListener("click", saveSettingsFromForm);
el.btnNotifPermission.addEventListener("click", askNotificationPermission);
el.btnResetData.addEventListener("click", resetData);

// --- Boot ------------------------------------------------------------------

watchAuthState((user) => {
  if (user) onSignedIn(user);
  else onSignedOut();
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch((err) => console.error("SW registration failed:", err));
  });
}

renderAll();
