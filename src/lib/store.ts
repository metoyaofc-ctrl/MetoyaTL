import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  orderBy,
  query,
  setDoc,
  where,
  addDoc,
} from "firebase/firestore";
import { db, isFirebaseConfigured } from "@/lib/firebase";
import { INITIAL_COMMENTS } from "@/lib/mock-data";
import type { BookmarkItem, CommentItem, HistoryItem } from "@/types";

const BOOKMARKS_KEY = "metoyatl_bookmarks";
const HISTORY_KEY = "metoyatl_history";
const COMMENTS_KEY = "metoyatl_comments";

function safeRead<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function safeWrite<T>(key: string, value: T) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export async function fetchBookmarks(userId: string): Promise<BookmarkItem[]> {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(
      query(collection(db, "users", userId, "bookmarks"), orderBy("addedAt", "desc"))
    );
    return snap.docs.map((d) => d.data() as BookmarkItem);
  }
  const map = safeRead<Record<string, BookmarkItem[]>>(BOOKMARKS_KEY, {});
  return map[userId] ?? [];
}

export async function toggleBookmarkItem(
  userId: string,
  item: BookmarkItem,
  currentlyBookmarked: boolean
): Promise<BookmarkItem[]> {
  if (isFirebaseConfigured && db) {
    const ref = doc(db, "users", userId, "bookmarks", item.seriesId);
    if (currentlyBookmarked) await deleteDoc(ref);
    else await setDoc(ref, item);
    return fetchBookmarks(userId);
  }
  const map = safeRead<Record<string, BookmarkItem[]>>(BOOKMARKS_KEY, {});
  const list = map[userId] ?? [];
  const next = currentlyBookmarked
    ? list.filter((b) => b.seriesId !== item.seriesId)
    : [item, ...list.filter((b) => b.seriesId !== item.seriesId)];
  map[userId] = next;
  safeWrite(BOOKMARKS_KEY, map);
  return next;
}

export async function fetchHistory(userId: string): Promise<HistoryItem[]> {
  if (isFirebaseConfigured && db) {
    const snap = await getDocs(
      query(collection(db, "users", userId, "history"), orderBy("readAt", "desc"))
    );
    return snap.docs.map((d) => d.data() as HistoryItem);
  }
  const map = safeRead<Record<string, HistoryItem[]>>(HISTORY_KEY, {});
  return map[userId] ?? [];
}

export async function recordHistoryItem(userId: string, item: HistoryItem): Promise<void> {
  if (isFirebaseConfigured && db) {
    const ref = doc(db, "users", userId, "history", item.seriesId);
    await setDoc(ref, item, { merge: true });
    return;
  }
  const map = safeRead<Record<string, HistoryItem[]>>(HISTORY_KEY, {});
  const list = map[userId] ?? [];
  const next = [item, ...list.filter((h) => h.seriesId !== item.seriesId)].slice(0, 50);
  map[userId] = next;
  safeWrite(HISTORY_KEY, map);
}

export function formatFirestoreError(err: unknown): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";

  if (code === "permission-denied") {
    return "Akses Firestore ditolak (permission-denied). Pastikan isi file firestore.rules sudah di-copy dan di-Publish di Firebase Console → Firestore Database → Rules.";
  }
  if (code === "not-found") {
    return "Database Firestore belum dibuat. Buka Firebase Console → Build → Firestore Database → Create database.";
  }
  if (code === "failed-precondition") {
    return "Query Firestore membutuhkan konfigurasi index atau database belum siap.";
  }
  if (code === "unavailable") {
    return "Tidak dapat terhubung ke Firestore. Periksa koneksi internet Anda.";
  }
  return err instanceof Error ? err.message : "Terjadi kesalahan saat mengakses database.";
}

export async function fetchComments(
  seriesSlug: string,
  chapterNumber?: number | null
): Promise<CommentItem[]> {
  if (isFirebaseConfigured && db) {
    // Tanpa orderBy di query Firestore agar tidak membutuhkan composite index manual
    const snap = await getDocs(
      query(collection(db, "comments"), where("seriesSlug", "==", seriesSlug))
    );
    const all = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<CommentItem, "id">) }))
      .filter((c) =>
        chapterNumber == null ? c.chapterNumber == null : c.chapterNumber === chapterNumber
      )
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return all;
  }

  const all = safeRead<CommentItem[]>(COMMENTS_KEY, INITIAL_COMMENTS);
  return all
    .filter(
      (c) =>
        c.seriesSlug === seriesSlug &&
        (chapterNumber == null ? c.chapterNumber == null : c.chapterNumber === chapterNumber)
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function postComment(comment: Omit<CommentItem, "id">): Promise<CommentItem> {
  if (isFirebaseConfigured && db) {
    const docRef = await addDoc(collection(db, "comments"), comment);
    return { id: docRef.id, ...comment };
  }
  const all = safeRead<CommentItem[]>(COMMENTS_KEY, INITIAL_COMMENTS);
  const created: CommentItem = { id: `cm-${Date.now()}`, ...comment };
  safeWrite(COMMENTS_KEY, [created, ...all]);
  return created;
}
