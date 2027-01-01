"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookOpen,
  Search,
  Sun,
  Moon,
  User,
  LogOut,
  Bookmark,
  History,
  Menu,
  X,
  Loader2,
} from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useAuth } from "@/contexts/AuthContext";
import { cn, getTypeBadgeClasses, resolveImageSrc } from "@/lib/utils";
import type { Series } from "@/types";

export function Navbar() {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { user, openAuthModal, logout } = useAuth();

  const [query, setQuery] = useState("");
  const [searchType, setSearchType] = useState<"all" | "comic" | "novel">("all");
  const [searchLang, setSearchLang] = useState<"ALL" | "INA" | "ENG">("ALL");
  const [results, setResults] = useState<Series[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const searchRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  // Pencarian debounced 250 ms ke endpoint server ter-cache `/api/search`
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearchError(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSearchError(null);

    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({
          q: trimmed,
          type: searchType,
          lang: searchLang,
        });
        const res = await fetch(`/api/search?${qs.toString()}`);
        const json = (await res.json()) as { items?: Series[]; error?: string };
        if (!res.ok) {
          throw new Error(json.error || "Pencarian gagal dimuat.");
        }
        if (!cancelled) {
          setResults(Array.isArray(json.items) ? json.items : []);
        }
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setSearchError(
            err instanceof Error ? err.message : "Gagal memuat hasil pencarian."
          );
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, searchType, searchLang]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearchOpen(false);
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (pathname?.startsWith("/read/")) return null;

  const navLinks = [
    { href: "/", label: "Home" },
    { href: "/comics", label: "List Komik" },
    { href: "/novels", label: "List Novel" },
  ];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-surface-border dark:bg-surface-dark/85">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2 font-bold tracking-tight">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
              <BookOpen className="h-4 w-4" />
            </span>
            <span className="text-lg text-slate-900 dark:text-white">
              metoya<span className="text-brand-500">tl</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">
            {navLinks.map((link) => {
              const active = link.href === "/" ? pathname === "/" : pathname?.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={cn(
                    "rounded-lg px-3 py-1.5 text-sm font-medium transition",
                    active
                      ? "bg-brand-500/10 text-brand-600 dark:text-brand-400"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-white"
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div ref={searchRef} className="relative hidden max-w-xs flex-1 sm:block md:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="search"
            value={query}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            placeholder="Cari judul, alt title, author..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-brand-500 focus:bg-white dark:border-surface-border dark:bg-surface-card dark:text-white dark:focus:bg-surface-card"
          />
          {searchOpen && query.trim().length > 0 && (
            <div className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-surface-border dark:bg-surface-card">
              {/* Filter Tab Komik/Novel + Bahasa */}
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-100 px-2.5 py-2 dark:border-surface-border">
                <div className="flex gap-1">
                  {(["all", "comic", "novel"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSearchType(t)}
                      className={cn(
                        "rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase transition",
                        searchType === t
                          ? "bg-brand-600 text-white"
                          : "text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      )}
                    >
                      {t === "all" ? "Semua" : t === "comic" ? "Komik" : "Novel"}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1">
                  {(["ALL", "INA", "ENG"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setSearchLang(l)}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition",
                        searchLang === l
                          ? "bg-emerald-600 text-white"
                          : "text-slate-500 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                      )}
                    >
                      {l === "ALL" ? "All" : l}
                    </button>
                  ))}
                </div>
              </div>

              {searching ? (
                <div className="flex items-center justify-center gap-2 p-4 text-xs text-slate-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Mencari...
                </div>
              ) : searchError ? (
                <p className="p-3 text-center text-xs text-rose-500 dark:text-rose-300">
                  {searchError}
                </p>
              ) : results.length === 0 ? (
                <p className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  Tidak ada hasil untuk &ldquo;{query}&rdquo;.
                </p>
              ) : (
                <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto dark:divide-surface-border">
                  {results.slice(0, 8).map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.type === "Novel" ? `/novel/${item.slug}` : `/series/${item.slug}`}
                        onClick={() => {
                          setSearchOpen(false);
                          setQuery("");
                        }}
                        className="flex items-center gap-3 p-2.5 transition hover:bg-slate-50 dark:hover:bg-slate-800/70"
                      >
                        <img
                          src={resolveImageSrc(item.coverUrl)}
                          alt={item.title}
                          className="h-12 w-9 rounded object-cover"
                          loading="lazy"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {item.title}
                          </p>
                          <div className="mt-0.5 flex items-center gap-1.5">
                            <span
                              className={cn(
                                "inline-block rounded border px-1.5 py-0.2 text-[10px] font-medium",
                                getTypeBadgeClasses(item.type)
                              )}
                            >
                              {item.type}
                            </span>
                            {item.language && (
                              <span className="rounded bg-slate-100 px-1 py-0.2 text-[9px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                {item.language}
                              </span>
                            )}
                          </div>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={toggleTheme}
            className="rounded-xl border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-300 dark:hover:bg-slate-800"
            aria-label="Ganti Tema"
            title={theme === "dark" ? "Mode Terang" : "Mode Gelap"}
          >
            {theme === "dark" ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-slate-700" />}
          </button>

          {!user ? (
            <button
              onClick={openAuthModal}
              className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-brand-500"
            >
              <User className="h-4 w-4" />
              <span className="hidden sm:inline">Masuk</span>
            </button>
          ) : (
            <div ref={profileRef} className="relative">
              <button
                onClick={() => setProfileOpen((v) => !v)}
                className="flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm font-medium text-slate-800 transition hover:bg-slate-100 dark:border-surface-border dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-600 text-xs font-bold text-white">
                  {user.displayName.charAt(0).toUpperCase()}
                </span>
                <span className="hidden max-w-[110px] truncate sm:inline">{user.displayName}</span>
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-12 z-50 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-surface-border dark:bg-surface-card">
                  <div className="border-b border-slate-100 px-3.5 py-2.5 dark:border-surface-border">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">{user.displayName}</p>
                    <p className="truncate text-xs text-slate-500 dark:text-slate-400">{user.email}</p>
                  </div>
                  <div className="p-1.5">
                    <Link
                      href="/profile?tab=bookmarks"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <Bookmark className="h-4 w-4 text-brand-500" />
                      Bookmark Saya
                    </Link>
                    <Link
                      href="/profile?tab=history"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <History className="h-4 w-4 text-teal-500" />
                      Riwayat Bacaan
                    </Link>
                    <button
                      onClick={() => {
                        setProfileOpen(false);
                        logout();
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                    >
                      <LogOut className="h-4 w-4" />
                      Keluar
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <button
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="rounded-xl border border-slate-200 p-2 text-slate-600 md:hidden dark:border-surface-border dark:text-slate-300"
            aria-label="Menu"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="space-y-3 border-t border-slate-200 bg-white px-4 py-3 md:hidden dark:border-surface-border dark:bg-surface-dark">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari judul, alt title..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-9 pr-3 text-sm text-slate-900 outline-none dark:border-surface-border dark:bg-surface-card dark:text-white"
            />
          </div>
          {query.trim().length > 0 && (
            <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200 dark:border-surface-border">
              {searching ? (
                <p className="p-3 text-center text-xs text-slate-400">Mencari...</p>
              ) : searchError ? (
                <p className="p-3 text-center text-xs text-rose-500">{searchError}</p>
              ) : results.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-400">Tidak ada hasil.</p>
              ) : (
                results.map((item) => (
                  <Link
                    key={item.id}
                    href={item.type === "Novel" ? `/novel/${item.slug}` : `/series/${item.slug}`}
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setQuery("");
                    }}
                    className="flex items-center justify-between px-3 py-2 text-sm text-slate-800 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <span className="truncate">{item.title}</span>
                    <span className="text-xs text-slate-400">{item.type}</span>
                  </Link>
                ))
              )}
            </div>
          )}
          <nav className="flex flex-col gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
