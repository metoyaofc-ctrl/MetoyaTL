"use client";

import React, { useState } from "react";
import { X, Mail, Lock, User, Sparkles } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";

export function AuthModal() {
  const {
    authModalOpen,
    closeAuthModal,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    loginAsDemo,
    isFirebaseConfigured,
  } = useAuth();

  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!authModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (mode === "login") await loginWithEmail(email, password);
      else await registerWithEmail(name, email, password);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Gagal masuk. Periksa email dan kata sandi Anda."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError("");
    setSubmitting(true);
    try {
      await loginWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal login menggunakan Google.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={closeAuthModal}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-surface-border dark:bg-surface-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-start justify-between">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {mode === "login" ? "Masuk ke metoyatl" : "Daftar Akun Baru"}
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Simpan bookmark, riwayat bacaan, dan ikut berdiskusi.
            </p>
          </div>
          <button
            onClick={closeAuthModal}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
            aria-label="Tutup"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!isFirebaseConfigured && (
          <div className="mb-4 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 text-xs text-indigo-700 dark:text-indigo-300">
            <strong>Mode Demo Aktif:</strong> Kunci Firebase belum diatur di{" "}
            <code className="rounded bg-black/10 px-1 py-0.5">.env.local</code>.
            Login akan tersimpan sementara di browser Anda (`localStorage`).
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-600 dark:text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === "register" && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                Nama Tampilan
              </span>
              <div className="relative">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Contoh: Raka"
                  className="w-full rounded-xl border border-slate-300 bg-transparent py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:text-white"
                />
              </div>
            </label>
          )}

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Email
            </span>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
                className="w-full rounded-xl border border-slate-300 bg-transparent py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:text-white"
              />
            </div>
          </label>

          <label className="block">
            <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
              Kata Sandi
            </span>
            <div className="relative">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
                className="w-full rounded-xl border border-slate-300 bg-transparent py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-brand-500 dark:border-surface-border dark:text-white"
              />
            </div>
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-500 disabled:opacity-60"
          >
            {submitting ? "Memproses..." : mode === "login" ? "Masuk" : "Buat Akun"}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
          <div className="h-px flex-1 bg-slate-200 dark:bg-surface-border" />
          atau
          <div className="h-px flex-1 bg-slate-200 dark:bg-surface-border" />
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={handleGoogle}
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 py-2.5 text-sm font-medium text-slate-800 transition hover:bg-slate-50 dark:border-surface-border dark:text-slate-100 dark:hover:bg-slate-800/70"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path fill="#EA4335" d="M12 5.04c1.66 0 3.16.57 4.34 1.69l3.25-3.25C17.62 1.64 15.05.6 12 .6 7.36.6 3.35 3.26 1.4 7.14l3.78 2.94C6.07 7.17 8.79 5.04 12 5.04z" />
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45c-.28 1.48-1.12 2.74-2.38 3.58l3.67 2.85c2.15-1.98 3.75-4.9 3.75-8.46z" />
              <path fill="#FBBC05" d="M5.18 14.92c-.23-.69-.36-1.43-.36-2.19s.13-1.5.36-2.19L1.4 7.6A11.4 11.4 0 0 0 .2 12.73c0 1.84.44 3.58 1.2 5.13l3.78-2.94z" />
              <path fill="#34A853" d="M12 23.4c3.05 0 5.61-1.01 7.48-2.74l-3.67-2.85c-1.01.68-2.31 1.09-3.81 1.09-3.21 0-5.93-2.13-6.82-5.04L1.4 16.8C3.35 20.68 7.36 23.4 12 23.4z" />
            </svg>
            Lanjutkan dengan Google
          </button>

          {!isFirebaseConfigured && (
            <button
              type="button"
              onClick={() => loginAsDemo("Pembaca Demo")}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/10 py-2 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-500/20 dark:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Masuk Instan (Akun Demo)
            </button>
          )}
        </div>

        <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">
          {mode === "login" ? "Belum punya akun?" : "Sudah punya akun?"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "login" ? "register" : "login");
              setError("");
            }}
            className="font-semibold text-brand-600 hover:underline dark:text-brand-400"
          >
            {mode === "login" ? "Daftar sekarang" : "Masuk"}
          </button>
        </p>
      </div>
    </div>
  );
}
