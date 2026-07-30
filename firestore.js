// Firestore data access module — every read/write for this app goes through
// the functions below. Nothing else in the app talks to Firestore directly.
//
// Data model, all scoped under the signed-in user (see firestore.rules):
//   users/{uid}/sessions/{sessionId}   one document per completed work session
//   users/{uid}/settings/config        { lat, lng, radius }
//   users/{uid}/state/current          { openSession: { start } | null }

import { db } from "./firebase.js";
import {
  collection,
  doc,
  addDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  setDoc,
  getDoc
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";

function sessionsCol(uid) {
  return collection(db, "users", uid, "sessions");
}
function sessionDoc(uid, sessionId) {
  return doc(db, "users", uid, "sessions", sessionId);
}
function settingsDoc(uid) {
  return doc(db, "users", uid, "settings", "config");
}
function stateDoc(uid) {
  return doc(db, "users", uid, "state", "current");
}

// --- Sessions -------------------------------------------------------------

export async function addSession(uid, session) {
  return addDoc(sessionsCol(uid), session);
}

export async function updateSession(uid, sessionId, data) {
  return updateDoc(sessionDoc(uid, sessionId), data);
}

export async function deleteSession(uid, sessionId) {
  return deleteDoc(sessionDoc(uid, sessionId));
}

// Subscribes to real-time updates for all sessions, newest first.
// `callback` receives an array of { id, ...fields }. Returns the unsubscribe function.
export function listenToSessions(uid, callback, onError) {
  const q = query(sessionsCol(uid), orderBy("start", "desc"));
  return onSnapshot(
    q,
    (snapshot) => {
      const sessions = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      callback(sessions);
    },
    (error) => {
      console.error("listenToSessions error:", error);
      if (onError) onError(error);
    }
  );
}

// --- Settings (company location / radius) ---------------------------------

export async function getSettings(uid) {
  const snap = await getDoc(settingsDoc(uid));
  return snap.exists() ? snap.data() : null;
}

export async function saveSettings(uid, settings) {
  return setDoc(settingsDoc(uid), settings, { merge: true });
}

export function listenToSettings(uid, callback, onError) {
  return onSnapshot(
    settingsDoc(uid),
    (snap) => callback(snap.exists() ? snap.data() : null),
    (error) => {
      console.error("listenToSettings error:", error);
      if (onError) onError(error);
    }
  );
}

// --- Open session (currently clocked-in state, synced across devices) ----

export async function setOpenSession(uid, openSession) {
  return setDoc(stateDoc(uid), { openSession: openSession || null }, { merge: true });
}

export function listenToOpenSession(uid, callback, onError) {
  return onSnapshot(
    stateDoc(uid),
    (snap) => callback(snap.exists() ? snap.data().openSession || null : null),
    (error) => {
      console.error("listenToOpenSession error:", error);
      if (onError) onError(error);
    }
  );
}
