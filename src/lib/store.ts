import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  startAfter,
  addDoc,
  type QueryDocumentSnapshot,
  type DocumentData,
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

/**
 * Bangun threadKey unik per chapter/judul: `{source}_{seriesId}_{chapterId}`
 */
export function buildCommentThreadKey(
  source: string | undefined,
  seriesId: string,
  chapterId?: string | number | null
): string {
  const clean = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "");
  const src = clean(source || "site");
  const sid = clean(seriesId || "series");
  const cid = chapterId == null ? "info" : clean(String(chapterId));
  return `${src}_${sid}_${cid}`;
}

// =========================
// BOOKMARKS
// =========================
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

// =========================
// HISTORY
// =========================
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
    return "Akses Firestore ditolak (permission-denied). Pastikan isi file firestore.rules terbaru sudah di-copy dan di-Publish di Firebase Console → Firestore Database → Rules.";
  }
  if (code === "resource-exhausted") {
    return "Kuota baca/tulis Firestore harian sementara habis. Coba lagi nanti.";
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

// =========================
// COMMENTS (`comments/{threadKey}/items`) — sekali baca, tanpa onSnapshot
// =========================
export interface CommentsPageResult {
  items: CommentItem[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function fetchCommentsPage(
  threadKey: string,
  pageSize = 20,
  cursorDoc?: QueryDocumentSnapshot<DocumentData> | null
): Promise<CommentsPageResult> {
  if (isFirebaseConfigured && db) {
    let q = query(
      collection(db, "comments", threadKey, "items"),
      orderBy("createdAt", "desc"),
      limit(pageSize + 1)
    );
    if (cursorDoc) {
      q = query(
        collection(db, "comments", threadKey, "items"),
        orderBy("createdAt", "desc"),
        startAfter(cursorDoc),
        limit(pageSize + 1)
      );
    }

    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    const items = docs.map((d) => {
      const data = d.data() as Omit<CommentItem, "id">;
      return {
        id: d.id,
        ...data,
        uid: data.uid || data.userId,
        userId: data.userId || data.uid || "",
      };
    });

    return {
      items,
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  }

  const all = safeRead<CommentItem[]>(COMMENTS_KEY, INITIAL_COMMENTS);
  const filtered = all
    .filter((c) => c.threadKey === threadKey)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    items: filtered.slice(0, pageSize),
    lastDoc: null,
    hasMore: false,
  };
}

export async function postThreadComment(
  threadKey: string,
  comment: Omit<CommentItem, "id">
): Promise<CommentItem> {
  const payload = {
    ...comment,
    threadKey,
    uid: comment.uid || comment.userId,
    userId: comment.userId || comment.uid || "",
  };

  if (isFirebaseConfigured && db) {
    const docRef = await addDoc(collection(db, "comments", threadKey, "items"), payload);
    return { id: docRef.id, ...payload };
  }

  const all = safeRead<CommentItem[]>(COMMENTS_KEY, INITIAL_COMMENTS);
  const created: CommentItem = { id: `cm-${Date.now()}`, ...payload };
  safeWrite(COMMENTS_KEY, [created, ...all]);
  return created;
}

export async function deleteThreadComment(
  threadKey: string,
  commentId: string
): Promise<void> {
  if (isFirebaseConfigured && db) {
    await deleteDoc(doc(db, "comments", threadKey, "items", commentId));
    return;
  }
  const all = safeRead<CommentItem[]>(COMMENTS_KEY, INITIAL_COMMENTS);
  safeWrite(
    COMMENTS_KEY,
    all.filter((c) => c.id !== commentId)
  );
}
