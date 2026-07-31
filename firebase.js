// Firebase initialization — central place for the app config and SDK instances.
// Every other module imports `app`, `db`, and `auth` from here instead of
// initializing Firebase itself, so there is exactly one Firebase instance.

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-app.js";
import {
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from "https://www.gstatic.com/firebasejs/12.16.0/firebase-firestore.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.16.0/firebase-auth.js";

// REPLACE with your own Firebase project's config.
// Firebase Console -> Project settings -> General -> "Your apps" -> SDK setup and configuration.
// See README.md for the full step-by-step setup.
const firebaseConfig = {
  apiKey: "AIzaSyBkbBph_GxuquFTnYsixnG-AncaElhhtjU",
  authDomain: "arbeitszeit-tracker-b7605.firebaseapp.com",
  projectId: "arbeitszeit-tracker-b7605",
  storageBucket: "arbeitszeit-tracker-b7605.firebasestorage.app",
  messagingSenderId: "547602548851",
  appId: "1:547602548851:web:a1738b2c90c4879eec8206"
};

export const app = initializeApp(firebaseConfig);

// Firestore with offline persistence: writes/reads work while offline and
// sync automatically once the connection comes back, across multiple tabs.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({
    tabManager: persistentMultipleTabManager()
  })
});

export const auth = getAuth(app);
