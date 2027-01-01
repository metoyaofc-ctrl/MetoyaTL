import admin from "firebase-admin";
import type { Firestore } from "firebase-admin/firestore";

let cachedDb: Firestore | null = null;
let initAttempted = false;

/**
 * Mengembalikan instance Firebase Admin Firestore jika env `FIREBASE_SERVICE_ACCOUNT_JSON`
 * sudah diatur di server/Vercel. Jika belum diset, mengembalikan `null` agar API tetap
 * berjalan normal tanpa gagal (mengembalikan data langsung ke client).
 */
export function getAdminFirestore(): Firestore | null {
  if (initAttempted) return cachedDb;
  initAttempted = true;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;

  try {
    if (!admin.apps.length) {
      const credentialJson = JSON.parse(raw);
      admin.initializeApp({
        credential: admin.credential.cert(credentialJson),
      });
    }
    cachedDb = admin.firestore();
    return cachedDb;
  } catch (err) {
    console.warn("Firebase Admin gagal diinisialisasi:", err);
    return null;
  }
}
