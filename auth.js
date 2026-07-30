// Authentication module — Google Sign-In / Sign-Out and auth state observation.

import { auth } from "./firebase.js";
import {
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";

const provider = new GoogleAuthProvider();

export async function signInWithGoogle() {
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (error) {
    console.error("Google sign-in failed:", error);
    throw error;
  }
}

export async function signOutUser() {
  try {
    await signOut(auth);
  } catch (error) {
    console.error("Sign-out failed:", error);
    throw error;
  }
}

// Calls `callback(user)` immediately and on every auth state change
// (login, logout, session restored on page reload). Returns the unsubscribe function.
export function watchAuthState(callback) {
  return onAuthStateChanged(auth, callback, (error) => {
    console.error("Auth state observer error:", error);
  });
}
