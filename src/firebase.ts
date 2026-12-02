import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  Firestore,
} from "firebase/firestore";

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCyZAPvhWGDx4T4oH8qd7U45QPUXy0HGbw",
  authDomain: "kxspace-quotation.firebaseapp.com",
  projectId: "kxspace-quotation",
  storageBucket: "kxspace-quotation.firebasestorage.app",
  messagingSenderId: "1002391781262",
  appId: "1:1002391781262:web:ad75b3a9b8eaafa7312edf",
  measurementId: "G-9G67E5QDH9",
} as const;

const readEnvValue = (envValue: string | undefined, fallback: string): string => {
  const trimmed = typeof envValue === "string" ? envValue.trim() : "";
  return trimmed || fallback;
};

export const firebaseConfig = {
  apiKey: readEnvValue(import.meta.env.VITE_FIREBASE_API_KEY, DEFAULT_FIREBASE_CONFIG.apiKey),
  authDomain: readEnvValue(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN, DEFAULT_FIREBASE_CONFIG.authDomain),
  projectId: readEnvValue(import.meta.env.VITE_FIREBASE_PROJECT_ID, DEFAULT_FIREBASE_CONFIG.projectId),
  storageBucket: readEnvValue(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET, DEFAULT_FIREBASE_CONFIG.storageBucket),
  messagingSenderId: readEnvValue(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    DEFAULT_FIREBASE_CONFIG.messagingSenderId
  ),
  appId: readEnvValue(import.meta.env.VITE_FIREBASE_APP_ID, DEFAULT_FIREBASE_CONFIG.appId),
  measurementId: readEnvValue(
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
    DEFAULT_FIREBASE_CONFIG.measurementId
  ),
};

export const firestoreDatabaseId = readEnvValue(
  import.meta.env.VITE_FIREBASE_DATABASE_ID,
  "(default)"
);

const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

function createFirestoreInstance(): Firestore {
  const customDbId =
    firestoreDatabaseId && firestoreDatabaseId !== "(default)" ? firestoreDatabaseId : undefined;
  try {
    return customDbId
      ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, customDbId)
      : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
  } catch {
    return customDbId ? getFirestore(app, customDbId) : getFirestore(app);
  }
}

export const db = createFirestoreInstance();

export interface FirestoreConnectionStatus {
  connected: boolean;
  offline: boolean;
  permissionDenied: boolean;
}

export async function verifyFirestoreConnection(): Promise<FirestoreConnectionStatus> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { connected: false, offline: true, permissionDenied: false };
  }

  try {
    await getDocFromServer(doc(db, "test", "connection"));
    return { connected: true, offline: false, permissionDenied: false };
  } catch (error: any) {
    const code = typeof error?.code === "string" ? error.code.toLowerCase() : "";
    const msg = error instanceof Error ? error.message.toLowerCase() : "";
    if (code.includes("permission-denied") || msg.includes("missing or insufficient permissions")) {
      // Server responded with a rules decision, which confirms network/Firestore reachability
      return { connected: true, offline: false, permissionDenied: true };
    }
    if (
      code.includes("unavailable") ||
      msg.includes("client is offline") ||
      msg.includes("client appears offline")
    ) {
      return { connected: false, offline: true, permissionDenied: false };
    }
    return { connected: true, offline: false, permissionDenied: false };
  }
}

// Initial lightweight connection check
void verifyFirestoreConnection().then((status) => {
  if (status.offline) {
    console.warn("Firebase client appears offline.");
  }
});

export default app;