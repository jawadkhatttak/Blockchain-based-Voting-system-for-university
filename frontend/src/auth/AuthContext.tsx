import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { setUnauthorizedHandler } from "../lib/api.ts";
import type { StudentProfile } from "../lib/types.ts";

/**
 * Student and admin sessions are independent. Tokens live in sessionStorage: they survive a page
 * reload but are gone when the tab closes, and they expire server-side after 30/60 minutes.
 * The voting page never uses the student session.
 */
interface StoredSession<T> { token: string; expiresAt: number; user: T }
type StudentSession = StoredSession<StudentProfile>;
type AdminSession = StoredSession<{ username: string }>;

const KEYS = { student: "uv.student", admin: "uv.admin" } as const;

function load<T>(key: string): StoredSession<T> | null {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession<T>;
    return s.expiresAt > Date.now() ? s : (sessionStorage.removeItem(key), null);
  } catch {
    return null;
  }
}

function save(key: string, value: StoredSession<unknown> | null) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch {}
}

interface AuthValue {
  student: StudentSession | null;
  admin: AdminSession | null;
  signInStudent(token: string, expiresIn: number, user: StudentProfile): void;
  signInAdmin(token: string, expiresIn: number, username: string): void;
  signOutStudent(): void;
  signOutAdmin(): void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [student, setStudent] = useState<StudentSession | null>(() => load(KEYS.student));
  const [admin, setAdmin] = useState<AdminSession | null>(() => load(KEYS.admin));

  const signOutStudent = useCallback(() => {
    save(KEYS.student, null);
    setStudent(null);
  }, []);
  const signOutAdmin = useCallback(() => {
    save(KEYS.admin, null);
    setAdmin(null);
  }, []);

  // Drop a session as soon as the server says its token is no longer valid.
  useEffect(() => {
    setUnauthorizedHandler((token) => {
      if (load<unknown>(KEYS.student)?.token === token) signOutStudent();
      if (load<unknown>(KEYS.admin)?.token === token) signOutAdmin();
    });
  }, [signOutStudent, signOutAdmin]);

  // Expire sessions locally too.
  useEffect(() => {
    const timers = [student, admin].map((s, i) =>
      s ? window.setTimeout(i === 0 ? signOutStudent : signOutAdmin, Math.max(0, s.expiresAt - Date.now())) : 0
    );
    return () => timers.forEach((t) => t && clearTimeout(t));
  }, [student, admin, signOutStudent, signOutAdmin]);

  const value = useMemo<AuthValue>(
    () => ({
      student,
      admin,
      signInStudent(token, expiresIn, user) {
        const s = { token, expiresAt: Date.now() + expiresIn * 1000, user };
        save(KEYS.student, s);
        setStudent(s);
      },
      signInAdmin(token, expiresIn, username) {
        const s = { token, expiresAt: Date.now() + expiresIn * 1000, user: { username } };
        save(KEYS.admin, s);
        setAdmin(s);
      },
      signOutStudent,
      signOutAdmin
    }),
    [student, admin, signOutStudent, signOutAdmin]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
