// Firebase Authentication (Google sign-in for mess admins only).
//
// The frontend only obtains a Firebase ID token here; the backend
// (POST /api/auth/google/firebase) verifies it and accepts it solely for
// existing users whose role is "admin". Members use email/password.
//
// Configuration comes from VITE_FIREBASE_* env vars (see .env.example).
// When they are missing the app keeps working with email sign-in and the
// Google button reports that it is not set up yet.

import type { FirebaseApp } from "firebase/app";
import type { Auth } from "firebase/auth";

interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  messagingSenderId?: string;
  storageBucket?: string;
}

function readEnv(name: string): string | undefined {
  const fromImportMeta =
    typeof import.meta !== "undefined"
      ? (import.meta.env as Record<string, string | undefined> | undefined)?.[name]
      : undefined;
  const value =
    fromImportMeta || (typeof process !== "undefined" ? process.env?.[name] : undefined);
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function getFirebaseConfig(): FirebaseWebConfig | null {
  const apiKey = readEnv("VITE_FIREBASE_API_KEY");
  const authDomain = readEnv("VITE_FIREBASE_AUTH_DOMAIN");
  const projectId = readEnv("VITE_FIREBASE_PROJECT_ID");
  const appId = readEnv("VITE_FIREBASE_APP_ID");
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  const config: FirebaseWebConfig = { apiKey, authDomain, projectId, appId };
  const messagingSenderId = readEnv("VITE_FIREBASE_MESSAGING_SENDER_ID");
  if (messagingSenderId) config.messagingSenderId = messagingSenderId;
  const storageBucket = readEnv("VITE_FIREBASE_STORAGE_BUCKET");
  if (storageBucket) config.storageBucket = storageBucket;
  return config;
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseConfig() !== null;
}

let appPromise: Promise<{ app: FirebaseApp; auth: Auth }> | null = null;

async function getFirebaseAuth(): Promise<Auth> {
  if (typeof window === "undefined") {
    throw new Error("Google sign-in is only available in the browser.");
  }
  const config = getFirebaseConfig();
  if (!config) {
    throw new Error(
      "Google sign-in is not set up yet. Please sign in with email, or ask the admin to finish Firebase setup.",
    );
  }
  if (!appPromise) {
    appPromise = (async () => {
      const [{ initializeApp, getApps }, { getAuth }] = await Promise.all([
        import("firebase/app"),
        import("firebase/auth"),
      ]);
      const app = getApps()[0] ?? initializeApp(config);
      return { app, auth: getAuth(app) };
    })();
  }
  const { auth } = await appPromise;
  return auth;
}

/**
 * Opens the Google account picker via Firebase and returns a fresh
 * Firebase ID token for the backend to verify. Throws with a
 * user-readable message on cancel/failure/not-configured.
 */
export async function signInWithGoogleForAdmin(): Promise<string> {
  const auth = await getFirebaseAuth();
  const { GoogleAuthProvider, signInWithPopup } = await import("firebase/auth");
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    const credential = await signInWithPopup(auth, provider);
    return await credential.user.getIdToken();
  } catch (err) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code ?? "")
        : "";
    if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
      throw new Error("Google sign-in was cancelled. You can try again or use email.");
    }
    if (code === "auth/popup-blocked") {
      throw new Error(
        "The Google sign-in popup was blocked by the browser. Allow popups for this site and try again, or use email.",
      );
    }
    throw new Error("Google sign-in failed. Please try again or sign in with email.");
  }
}
