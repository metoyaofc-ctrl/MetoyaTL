"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Bookmark, History, User, Clock } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { fetchBookmarks, fetchHistory, formatFirestoreError } from "@/lib/store";
import type { BookmarkItem, HistoryItem } from "@/types";
import { cn, formatRelativeTime, getTypeBadgeClasses } from "@/lib/utils";

function ProfileContent() {
  const { user, openAuthModal, isFirebaseConfigured } = useAuth();
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "history" ? "history" : "bookmarks";

  const [tab, setTab] = useState<"bookmarks" | "history">(initialTab);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (paramTab === "history" || paramTab === "bookmarks") setTab(paramTab);
  }, [searchParams]);

  useEffect(() => {
    if (!user) return;
    setLoading(true);
    setErrorMsg(null);
    Promise.all([fetchBookmarks(user.uid), fetchHistory(user.uid)])
      .then(([bm, hist]) => {
        setBookmarks(bm);
        setHistory(hist);
      })
      .catch((err) => {
        console.error("Gagal memuat profil:", err);
        setErrorMsg(formatFirestoreError(err));
      })
      .finally(() => setLoading(false));
  }, [user]);

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500/15 text-brand-500">
          <User className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">Masuk untuk Melihat Profil</h1>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Bookmark dan riwayat bacaanmu tersimpan rapi di akun Anda.
        </p>
        <button onClick={openAuthModal} className="mt-6 rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500">
          Masuk / Daftar
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-6 sm:flex-row sm:items-center dark:border-surface-border dark:bg-surface-card">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-xl font-bold text-white">
            {user.displayName.charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">{user.displayName}</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
          </div>
        </div>
        <span className="rounded-full border border-slate-200 px-3 py-1 text-[11px] font-medium text-slate-600 dark:border-surface-border dark:text-slate-300">
          {isFirebaseConfigured ? "Tersinkron Firebase" : "Mode Demo (Lokal)"}
        </span>
      </div>

      <div className="mb-6 flex gap-2 border-b border-slate-200 pb-3 dark:border-surface-border">
        <button
          onClick={() => setTab("bookmarks")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition",
            tab === "bookmarks" ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          )}
        >
          <Bookmark className="h-4 w-4" />
          Bookmark ({bookmarks.length})
        </button>
        <button
          onClick={() => setTab("history")}
          className={cn(
            "inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition",
            tab === "history" ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          )}
        >
          <History className="h-4 w-4" />
          History Bacaan ({history.length})
        </button>
      </div>

      {errorMsg && (
        <div className="mb-5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-600 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <p className="py-12 text-center text-sm text-slate-400">Memuat data...</p>
      ) : tab === "bookmarks" ? (
        bookmarks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
            Belum ada judul yang disimpan ke Bookmark.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
            {bookmarks.map((bm) => (
              <Link key={bm.seriesId} href={bm.type === "Novel" ? `/novel/${bm.slug}` : `/series/${bm.slug}`} className="group overflow-hidden rounded-2xl border border-slate-200 bg-white transition hover:border-brand-500/40 dark:border-surface-border dark:bg-surface-card">
                <div className="relative aspect-[5/7] overflow-hidden bg-slate-900">
                  <img src={bm.coverUrl} alt={bm.title} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                  <span className={cn("absolute left-2 top-2 rounded border px-1.5 py-0.5 text-[10px] font-semibold backdrop-blur-md", getTypeBadgeClasses(bm.type))}>
                    {bm.type}
                  </span>
                </div>
                <div className="p-3">
                  <p className="line-clamp-2 text-sm font-bold text-slate-900 dark:text-white">{bm.title}</p>
                </div>
              </Link>
            ))}
          </div>
        )
      ) : history.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-14 text-center text-sm text-slate-500 dark:border-surface-border dark:text-slate-400">
          Riwayat bacaan masih kosong. Mulai baca satu chapter dulu!
        </div>
      ) : (
        <ul className="space-y-3">
          {history.map((item) => (
            <li key={item.seriesId}>
              <Link href={`/read/${item.slug}/${item.chapterNumber}`} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-3 transition hover:border-brand-500/40 dark:border-surface-border dark:bg-surface-card">
                <img src={item.coverUrl} alt={item.title} loading="lazy" className="h-20 w-14 rounded-lg object-cover" />
                <div className="min-w-0 flex-1">
                  <span className={cn("inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold", getTypeBadgeClasses(item.type))}>
                    {item.type}
                  </span>
                  <h3 className="mt-1 truncate text-sm font-bold text-slate-900 dark:text-white">{item.title}</h3>
                  <p className="text-xs text-brand-600 dark:text-brand-400">
                    Terakhir dibaca: Chapter {item.chapterNumber} — {item.chapterTitle}
                  </p>
                </div>
                <div className="hidden shrink-0 items-center gap-1 text-xs text-slate-400 sm:flex">
                  <Clock className="h-3.5 w-3.5" />
                  {formatRelativeTime(item.readAt)}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<p className="py-20 text-center text-sm text-slate-400">Memuat profil...</p>}>
      <ProfileContent />
    </Suspense>
  );
}
