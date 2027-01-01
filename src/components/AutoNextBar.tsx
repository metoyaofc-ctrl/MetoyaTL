"use client";

import React, { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FastForward, X } from "lucide-react";
import { useReaderSettings } from "@/contexts/ReaderSettingsContext";

interface AutoNextBarProps {
  nextUrl: string | null;
  nextChapterNumber?: number;
}

export function AutoNextBar({ nextUrl, nextChapterNumber }: AutoNextBarProps) {
  const router = useRouter();
  const { autoNext } = useReaderSettings();
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [countdown, setCountdown] = useState<number | null>(null);
  const [cancelled, setCancelled] = useState(false);

  useEffect(() => {
    setCountdown(null);
    setCancelled(false);
  }, [nextUrl]);

  useEffect(() => {
    if (!nextUrl || autoNext === "off" || cancelled) return;
    const node = sentinelRef.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting) return;
        if (autoNext === "instant") router.push(nextUrl);
        else setCountdown((prev) => (prev === null ? Number(autoNext) : prev));
      },
      { threshold: 0.6 }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [nextUrl, autoNext, cancelled, router]);

  useEffect(() => {
    if (countdown === null || !nextUrl || cancelled) return;
    if (countdown <= 0) {
      router.push(nextUrl);
      return;
    }
    const timer = setTimeout(() => setCountdown((c) => (c ?? 1) - 1), 1000);
    return () => clearTimeout(timer);
  }, [countdown, nextUrl, cancelled, router]);

  return (
    <div ref={sentinelRef} className="py-2">
      {nextUrl && autoNext !== "off" && countdown !== null && !cancelled && (
        <div className="mx-auto flex max-w-md items-center justify-between gap-3 rounded-xl border border-brand-500/40 bg-brand-500/10 px-4 py-3 text-sm text-brand-700 dark:text-brand-200">
          <div className="flex items-center gap-2">
            <FastForward className="h-4 w-4 text-brand-500" />
            <span>
              Lanjut ke <strong>Chapter {nextChapterNumber}</strong> dalam <strong>{countdown}</strong> detik...
            </span>
          </div>
          <button
            onClick={() => {
              setCancelled(true);
              setCountdown(null);
            }}
            className="flex items-center gap-1 rounded-lg border border-brand-500/30 px-2 py-1 text-xs font-semibold hover:bg-brand-500/20"
          >
            <X className="h-3.5 w-3.5" />
            Batal
          </button>
        </div>
      )}
    </div>
  );
}
