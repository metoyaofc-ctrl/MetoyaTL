"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function Footer() {
  const pathname = usePathname();
  if (pathname?.startsWith("/read/")) return null;

  return (
    <footer className="mt-16 border-t border-slate-200 bg-white/60 py-8 dark:border-surface-border dark:bg-surface-dark/60">
      <div className="mx-auto flex max-w-7xl flex-col items-center justify-between gap-4 px-4 text-center text-xs text-slate-500 sm:flex-row sm:px-6 sm:text-left dark:text-slate-400">
        <div>
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            metoyatl
          </span>{" "}
          — Platform baca Manga, Manhwa, Manhua, &amp; Novel yang ringan dan nyaman di mata.
        </div>
        <div className="flex items-center gap-4">
          <Link href="/" className="hover:text-brand-500">Home</Link>
          <Link href="/comics" className="hover:text-brand-500">List Komik</Link>
          <Link href="/novels" className="hover:text-brand-500">List Novel</Link>
          <Link href="/profile" className="hover:text-brand-500">Profil</Link>
        </div>
      </div>
    </footer>
  );
}
