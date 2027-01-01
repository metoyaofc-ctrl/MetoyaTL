"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";
import { auth, googleProvider, isFirebaseConfigured } from "@/lib/firebase";

export interface AppUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  isDemo?: boolean;
}

interface AuthContextValue {
  user: AppUser | null;
  loading: boolean;
  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (name: string, email: string, password: string) => Promise<void>;
  loginAsDemo: (name?: string) => void;
  logout: () => Promise<void>;
  isFirebaseConfigured: boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const DEMO_USER_KEY = "metoyatl_demo_user";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [authModalOpen, setAuthModalOpen] = useState(false);

  useEffect(() => {
    if (isFirebaseConfigured && auth) {
      const unsub = onAuthStateChanged(auth, (fbUser) => {
        if (fbUser) {
          setUser({
            uid: fbUser.uid,
            displayName: fbUser.displayName || fbUser.email || "Pembaca",
            email: fbUser.email || "",
            photoURL: fbUser.photoURL || undefined,
          });
        } else {
          setUser(null);
        }
        setLoading(false);
      });
      return () => unsub();
    }

    try {
      const saved = localStorage.getItem(DEMO_USER_KEY);
      if (saved) setUser(JSON.parse(saved) as AppUser);
    } catch {
      // ignore
    }
    setLoading(false);
  }, []);

  const openAuthModal = () => setAuthModalOpen(true);
  const closeAuthModal = () => setAuthModalOpen(false);

  const loginAsDemo = (name = "Pembaca Demo") => {
    const demoUser: AppUser = {
      uid: "demo-reader-1",
      displayName: name.trim() || "Pembaca Demo",
      email: "demo@metoyatl.local",
      isDemo: true,
    };
    setUser(demoUser);
    localStorage.setItem(DEMO_USER_KEY, JSON.stringify(demoUser));
    setAuthModalOpen(false);
  };

  const loginWithGoogle = async () => {
    if (!isFirebaseConfigured || !auth) {
      loginAsDemo("Akun Google Demo");
      return;
    }
    await signInWithPopup(auth, googleProvider);
    setAuthModalOpen(false);
  };

  const loginWithEmail = async (email: string, password: string) => {
    if (!isFirebaseConfigured || !auth) {
      loginAsDemo(email.split("@")[0]);
      return;
    }
    await signInWithEmailAndPassword(auth, email, password);
    setAuthModalOpen(false);
  };

  const registerWithEmail = async (name: string, email: string, password: string) => {
    if (!isFirebaseConfigured || !auth) {
      loginAsDemo(name);
      return;
    }
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (name.trim()) {
      await updateProfile(cred.user, { displayName: name.trim() });
      setUser({
        uid: cred.user.uid,
        displayName: name.trim(),
        email: cred.user.email || email,
      });
    }
    setAuthModalOpen(false);
  };

  const logout = async () => {
    if (isFirebaseConfigured && auth) {
      await signOut(auth);
      return;
    }
    localStorage.removeItem(DEMO_USER_KEY);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        authModalOpen,
        openAuthModal,
        closeAuthModal,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        loginAsDemo,
        logout,
        isFirebaseConfigured,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth harus dipakai di dalam AuthProvider");
  return ctx;
}
