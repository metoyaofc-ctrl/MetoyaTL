"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import type { AutoNextSetting } from "@/types";

interface ReaderSettingsValue {
  autoNext: AutoNextSetting;
  setAutoNext: (value: AutoNextSetting) => void;
}

const ReaderSettingsContext = createContext<ReaderSettingsValue | undefined>(undefined);

const STORAGE_KEY = "metoyatl_auto_next";
const VALID: AutoNextSetting[] = ["instant", "3", "5", "off"];

export function ReaderSettingsProvider({ children }: { children: React.ReactNode }) {
  const [autoNext, setAutoNextState] = useState<AutoNextSetting>("3");

  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY) as AutoNextSetting | null;
    if (saved && VALID.includes(saved)) {
      setAutoNextState(saved);
    }
  }, []);

  const setAutoNext = (value: AutoNextSetting) => {
    setAutoNextState(value);
    localStorage.setItem(STORAGE_KEY, value);
  };

  return (
    <ReaderSettingsContext.Provider value={{ autoNext, setAutoNext }}>
      {children}
    </ReaderSettingsContext.Provider>
  );
}

export function useReaderSettings() {
  const ctx = useContext(ReaderSettingsContext);
  if (!ctx) {
    throw new Error("useReaderSettings harus dipakai di dalam ReaderSettingsProvider");
  }
  return ctx;
}
