import { initializeApp, getApps, getApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  Firestore,
} from "firebase/firestore";

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCyZAPvhWGDx4T4oH8qd7U45QPUXy0HGbw",
  authDomain: "kxspace-quotation.firebaseapp.com",
  projectId: "kxspace-quotation",
  storageBucket: "kxspace-quotation.firebasestorage.app",
  messagingSenderId: "1002391781262",
  appId: "1:1002391781262:web:ad75b3a9b8eaafa7312edf",
  measurementId: "G-9G67E5QDH9",
} as const;

const stripOuterQuotes = (val: unknown): string => {
  if (typeof val !== "string") return "";
  return val.trim().replace(/^["']+|["']+$/g, "").trim();
};

const isPlaceholderValue = (val: string): boolean => {
  const lower = val.toLowerCase();
  return (
    !lower ||
    lower === "undefined" ||
    lower === "null" ||
    lower === "none" ||
    lower === "kx-quotation-app" ||
    lower.startsWith("kx-quotation-app.") ||
    lower.includes("opportune-retina-9g33w") ||
    lower.includes("ai-studio-kxquotation") ||
    lower.startsWith("your-") ||
    lower.startsWith("your_") ||
    lower.includes("placeholder") ||
    lower.includes("changeme")
  );
};

const isValidFirebaseApiKey = (val: string): boolean =>
  !isPlaceholderValue(val) && /^AIza[0-9A-Za-z_-]{20,}$/.test(val);

const isValidFirebaseProjectId = (val: string): boolean =>
  !isPlaceholderValue(val) && /^[a-z0-9-]{4,64}$/.test(val);

const isValidFirebaseAuthDomain = (val: string): boolean =>
  !isPlaceholderValue(val) && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(val);

const isValidFirebaseStorageBucket = (val: string): boolean =>
  !isPlaceholderValue(val) && /^[a-z0-9._-]+\.[a-z]{2,}$/i.test(val);

const isValidFirebaseSenderId = (val: string): boolean =>
  /^\d{6,20}$/.test(val);

const isValidFirebaseAppId = (val: string): boolean =>
  /^\d+:\d+:(web|android|ios):[0-9a-zA-Z]+$/.test(val);

const isValidMeasurementId = (val: string): boolean =>
  /^G-[A-Z0-9]+$/i.test(val);

const isValidDatabaseId = (val: string): boolean =>
  !isPlaceholderValue(val) && /^[a-z0-9()-]{3,64}$/i.test(val);

const readValidatedEnv = (
  envValue: unknown,
  validator: (v: string) => boolean,
  fallback: string
): string => {
  const cleaned = stripOuterQuotes(envValue);
  return cleaned && validator(cleaned) ? cleaned : fallback;
};

export const firebaseConfig = {
  apiKey: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_API_KEY,
    isValidFirebaseApiKey,
    DEFAULT_FIREBASE_CONFIG.apiKey
  ),
  authDomain: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    isValidFirebaseAuthDomain,
    DEFAULT_FIREBASE_CONFIG.authDomain
  ),
  projectId: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_PROJECT_ID,
    isValidFirebaseProjectId,
    DEFAULT_FIREBASE_CONFIG.projectId
  ),
  storageBucket: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
    isValidFirebaseStorageBucket,
    DEFAULT_FIREBASE_CONFIG.storageBucket
  ),
  messagingSenderId: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
    isValidFirebaseSenderId,
    DEFAULT_FIREBASE_CONFIG.messagingSenderId
  ),
  appId: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_APP_ID,
    isValidFirebaseAppId,
    DEFAULT_FIREBASE_CONFIG.appId
  ),
  measurementId: readValidatedEnv(
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
    isValidMeasurementId,
    DEFAULT_FIREBASE_CONFIG.measurementId
  ),
};

export const firestoreDatabaseId = readValidatedEnv(
  import.meta.env.VITE_FIREBASE_DATABASE_ID,
  isValidDatabaseId,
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
      // Server responded with a rules decision, confirming network/Firestore reachability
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