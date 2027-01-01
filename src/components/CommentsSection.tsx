"use client";

import React, { useEffect, useState } from "react";
import { MessageSquare, Send, Trash2, Loader2 } from "lucide-react";
import type { DocumentData, QueryDocumentSnapshot } from "firebase/firestore";
import { useAuth } from "@/contexts/AuthContext";
import {
  buildCommentThreadKey,
  deleteThreadComment,
  fetchCommentsPage,
  formatFirestoreError,
  postThreadComment,
} from "@/lib/store";
import { formatRelativeTime } from "@/lib/utils";
import type { CommentItem } from "@/types";

interface CommentsSectionProps {
  seriesSlug: string;
  chapterNumber?: number | null;
  source?: string;
  chapterId?: string;
  title?: string;
}

export function CommentsSection({
  seriesSlug,
  chapterNumber = null,
  source = "site",
  chapterId,
  title = "Komentar",
}: CommentsSectionProps) {
  const { user, openAuthModal } = useAuth();
  const threadKey = buildCommentThreadKey(
    source,
    seriesSlug,
    chapterId ?? (chapterNumber == null ? "info" : `ch-${chapterNumber}`)
  );

  const [comments, setComments] = useState<CommentItem[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    fetchCommentsPage(threadKey, 20)
      .then((res) => {
        if (active) {
          setComments(res.items);
          setLastDoc(res.lastDoc);
          setHasMore(res.hasMore);
        }
      })
      .catch((err) => {
        if (active) setErrorMsg(formatFirestoreError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [threadKey]);

  const handleLoadMore = async () => {
    if (!hasMore || !lastDoc || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchCommentsPage(threadKey, 20, lastDoc);
      setComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...prev, ...res.items.filter((c) => !seen.has(c.id))];
      });
      setLastDoc(res.lastDoc);
      setHasMore(res.hasMore);
    } catch (err) {
      setErrorMsg(formatFirestoreError(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      openAuthModal();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    if (clean.length > 1000) {
      setErrorMsg("Komentar maksimal 1000 karakter.");
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await postThreadComment(threadKey, {
        threadKey,
        seriesSlug,
        chapterNumber,
        uid: user.uid,
        userId: user.uid,
        userName: user.displayName,
        userAvatar: user.photoURL,
        content: clean,
        createdAt: new Date().toISOString(),
      });
      setComments((prev) => [created, ...prev]);
      setText("");
    } catch (err) {
      setErrorMsg(formatFirestoreError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!user) return;
    try {
      await deleteThreadComment(threadKey, commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (err) {
      setErrorMsg(formatFirestoreError(err));
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-surface-border dark:bg-surface-card">
      <div className="mb-4 flex items-center gap-2">
        <MessageSquare className="h-5 w-5 text-brand-500" />
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h2>
        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {comments.length}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mb-6">
        <textarea
          rows={3}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            user
              ? "Tulis pendapatmu (maks. 1000 karakter)..."
              : "Masuk terlebih dahulu untuk menulis komentar..."
          }
          className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:bg-white dark:border-surface-border dark:bg-surface-dark dark:text-white dark:focus:bg-surface-dark"
        />
        <div className="mt-2.5 flex items-center justify-between gap-3">
          {!user ? (
            <button
              type="button"
              onClick={openAuthModal}
              className="text-xs font-semibold text-brand-600 hover:underline dark:text-brand-400"
            >
              Klik untuk Masuk / Daftar
            </button>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Sebagai <strong className="text-slate-700 dark:text-slate-200">{user.displayName}</strong>{" "}
              ({text.length}/1000)
            </span>
          )}

          <button
            type="submit"
            disabled={submitting || (!!user && !text.trim())}
            className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-brand-500 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? "Mengirim..." : "Kirim"}
          </button>
        </div>
      </form>

      {errorMsg && (
        <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <p className="py-4 text-center text-sm text-slate-400">Memuat komentar...</p>
      ) : comments.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
          Belum ada komentar. Jadilah yang pertama berdiskusi!
        </p>
      ) : (
        <>
          <ul className="space-y-4">
            {comments.map((c) => {
              const isOwner = Boolean(user && (c.uid === user.uid || c.userId === user.uid));
              return (
                <li
                  key={c.id}
                  className="flex gap-3 border-b border-slate-100 pb-4 last:border-b-0 last:pb-0 dark:border-surface-border"
                >
                  {c.userAvatar ? (
                    <img
                      src={c.userAvatar}
                      alt={c.userName}
                      className="h-9 w-9 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-600/15 text-sm font-bold text-brand-600 dark:text-brand-300">
                      {c.userName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {c.userName}
                        </span>
                        <span className="text-xs text-slate-400">
                          {formatRelativeTime(c.createdAt)}
                        </span>
                      </div>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleDelete(c.id)}
                          className="rounded-lg p-1 text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-500"
                          title="Hapus komentar"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {c.content}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>

          {hasMore && (
            <div className="mt-5 text-center">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-surface-border dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {loadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {loadingMore ? "Memuat..." : "Muat Lebih Banyak Komentar"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
