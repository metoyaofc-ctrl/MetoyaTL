"use client";

import React from "react";
import { X, Sun, Moon, FastForward } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useReaderSettings } from "@/contexts/ReaderSettingsContext";
import type { AutoNextSetting } from "@/types";
import { cn } from "@/lib/utils";

interface ReaderSettingsModalProps {
  open: boolean;
  onClose: () => void;
}

const AUTO_NEXT_OPTIONS: Array<{ value: AutoNextSetting; label: string; desc: string }> = [
  { value: "instant", label: "Instan", desc: "Langsung pindah chapter" },
  { value: "3", label: "3 Detik", desc: "Jeda singkat 3 detik" },
  { value: "5", label: "5 Detik", desc: "Jeda santai 5 detik" },
  { value: "off", label: "Matikan Fitur", desc: "Pindah secara manual" },
];

export function ReaderSettingsModal({ open, onClose }: ReaderSettingsModalProps) {
  const { theme, setTheme } = useTheme();
  const { autoNext, setAutoNext } = useReaderSettings();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-surface-border dark:bg-surface-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Pengaturan Baca</h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
            aria-label="Tutup Pengaturan"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Tema Tampilan</p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition",
                theme === "dark"
                  ? "border-brand-500 bg-brand-500/15 text-brand-400"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-surface-border dark:text-slate-300"
              )}
            >
              <Moon className="h-4 w-4" />
              Dark Mode
            </button>
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={cn(
                "flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition",
                theme === "light"
                  ? "border-brand-500 bg-brand-500/10 text-brand-600"
                  : "border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-surface-border dark:text-slate-300"
              )}
            >
              <Sun className="h-4 w-4" />
              Light Mode
            </button>
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center gap-1.5">
            <FastForward className="h-3.5 w-3.5 text-brand-500" />
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Auto-Next Chapter</p>
          </div>
          <p className="mb-2.5 text-xs text-slate-500 dark:text-slate-400">
            Otomatis lanjut ke chapter berikutnya saat mencapai bagian paling bawah halaman. Preferensi tersimpan otomatis di browser Anda.
          </p>
          <div className="grid grid-cols-2 gap-2">
            {AUTO_NEXT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setAutoNext(opt.value)}
                className={cn(
                  "flex flex-col items-start rounded-xl border px-3 py-2.5 text-left transition",
                  autoNext === opt.value
                    ? "border-brand-500 bg-brand-500/15 text-brand-700 dark:text-brand-300"
                    : "border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-surface-border dark:text-slate-300 dark:hover:bg-slate-800/70"
                )}
              >
                <span className="text-xs font-bold">{opt.label}</span>
                <span className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">{opt.desc}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
