"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  isSessionExpiringSoon,
  parseDbRole,
  resolveDisplayName,
  type SfAuthProfile,
  type SfRole,
} from "@/lib/auth-helpers";

export type AuthSyncResult = {
  authenticated: boolean;
  role: SfRole | null;
  roleResolved: boolean;
  isActive: boolean;
  displayName: string;
  accessToken: string | null;
  profileError: string | null;
};

type AuthContextValue = {
  initialized: boolean;
  loading: boolean;
  roleResolved: boolean;
  isAuthenticated: boolean;
  session: Session | null;
  user: User | null;
  profile: SfAuthProfile | null;
  role: SfRole | null;
  isActive: boolean;
  displayName: string;
  profileError: string | null;
  getValidAccessToken: () => Promise<string | null>;
  refreshAuth: () => Promise<AuthSyncResult>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

const UNAUTHENTICATED_RESULT: AuthSyncResult = {
  authenticated: false,
  role: null,
  roleResolved: true,
  isActive: false,
  displayName: "",
  accessToken: null,
  profileError: null,
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [roleResolved, setRoleResolved] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<SfAuthProfile | null>(null);
  const [role, setRole] = useState<SfRole | null>(null);
  const [isActive, setIsActive] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [profileError, setProfileError] = useState<string | null>(null);

  const syncSeqRef = useRef(0);
  const lastSyncedUserIdRef = useRef<string | null>(null);
  const inFlightSyncRef = useRef<{
    token: string | null;
    promise: Promise<AuthSyncResult>;
  } | null>(null);

  const clearAuthState = useCallback(() => {
    lastSyncedUserIdRef.current = null;
    setSession(null);
    setUser(null);
    setProfile(null);
    setRole(null);
    setIsActive(false);
    setRoleResolved(true);
    setDisplayName("");
    setProfileError(null);
  }, []);

  const syncSessionWithServer = useCallback(
    async (incomingSession: Session | null): Promise<AuthSyncResult> => {
      const incomingToken = incomingSession?.access_token ?? null;

      if (
        inFlightSyncRef.current &&
        inFlightSyncRef.current.token === incomingToken
      ) {
        return inFlightSyncRef.current.promise;
      }

      const seq = ++syncSeqRef.current;

      const promise = (async (): Promise<AuthSyncResult> => {
        if (!incomingSession?.access_token || !incomingSession.user) {
          if (seq === syncSeqRef.current) {
            clearAuthState();
            setLoading(false);
            setInitialized(true);
          }
          return UNAUTHENTICATED_RESULT;
        }

        // Prevent premature redirects while the authoritative DB role is being fetched.
        if (seq === syncSeqRef.current) {
          setLoading(true);
          if (lastSyncedUserIdRef.current !== incomingSession.user.id) {
            setRoleResolved(false);
            setRole(null);
            setIsActive(false);
            setProfile(null);
            setProfileError(null);
          }
        }

        let activeSession: Session = incomingSession;

        // Refresh proactively when session is expired or close to expiry.
        if (isSessionExpiringSoon(activeSession.expires_at, 60)) {
          try {
            const { data: refreshed, error: refreshError } =
              await supabase.auth.refreshSession();
            if (!refreshError && refreshed.session?.access_token) {
              activeSession = refreshed.session;
            } else if (
              refreshError &&
              /invalid refresh token|refresh token not found|jwt expired/i.test(
                refreshError.message
              )
            ) {
              await supabase.auth.signOut({ scope: "local" }).catch(() => {});
              if (seq === syncSeqRef.current) {
                clearAuthState();
                setLoading(false);
                setInitialized(true);
              }
              return UNAUTHENTICATED_RESULT;
            }
          } catch {
            // Keep current session on transient network failure.
          }
        }

        const authUser = activeSession.user;

        const fetchServerProfile = async (token: string) =>
          fetch("/api/auth/session", {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          });

        try {
          let response = await fetchServerProfile(activeSession.access_token);

          // Retry once after refreshing token if server reported 401.
          if (response.status === 401) {
            const { data: refreshed, error: refreshError } =
              await supabase.auth.refreshSession();
            if (!refreshError && refreshed.session?.access_token) {
              activeSession = refreshed.session;
              response = await fetchServerProfile(activeSession.access_token);
            }
          }

          if (response.status === 401) {
            // Session is genuinely invalid/expired/revoked on server.
            await supabase.auth.signOut({ scope: "local" }).catch(() => {});
            if (seq === syncSeqRef.current) {
              clearAuthState();
              setLoading(false);
              setInitialized(true);
            }
            return UNAUTHENTICATED_RESULT;
          }

          const json = await response.json().catch(() => null);

          if (response.ok && json?.success) {
            const verifiedProfile: SfAuthProfile | null = json.profile || null;
            // Strictly parse DB role — never silently coerce unknown roles to "retail".
            const verifiedRole = parseDbRole(
              verifiedProfile?.role ?? json.role
            );
            const verifiedActive =
              typeof json.isActive === "boolean"
                ? json.isActive
                : verifiedProfile?.is_active === true;
            const verifiedName =
              typeof json.displayName === "string" && json.displayName.trim()
                ? json.displayName.trim()
                : resolveDisplayName({
                    role: verifiedRole,
                    profile: verifiedProfile,
                    userEmail: activeSession.user.email,
                    userMetadataName:
                      activeSession.user.user_metadata?.full_name ||
                      activeSession.user.user_metadata?.name,
                  });
            const unrecognizedError =
              verifiedRole === null
                ? "Your account role could not be recognized. Please contact support."
                : null;

            if (seq === syncSeqRef.current) {
              lastSyncedUserIdRef.current = activeSession.user.id;
              setSession(activeSession);
              setUser(activeSession.user);
              setProfile(verifiedProfile);
              setRole(verifiedRole);
              setIsActive(verifiedActive);
              setRoleResolved(true);
              setDisplayName(verifiedName);
              setProfileError(unrecognizedError);
              setLoading(false);
              setInitialized(true);
            }

            return {
              authenticated: true,
              role: verifiedRole,
              roleResolved: true,
              isActive: verifiedActive,
              displayName: verifiedName,
              accessToken: activeSession.access_token,
              profileError: unrecognizedError,
            };
          }

          // Transient 503 or server profile error: preserve session without assuming retail or elevated privileges.
          const errMessage =
            (typeof json?.error === "string" && json.error.trim()) ||
            "Unable to verify your account profile. Please try again.";
          const fallbackName = resolveDisplayName({
            role: null,
            userEmail: authUser.email,
            userMetadataName:
              authUser.user_metadata?.full_name || authUser.user_metadata?.name,
          });

          if (seq === syncSeqRef.current) {
            lastSyncedUserIdRef.current = authUser.id;
            setSession(activeSession);
            setUser(authUser);
            setProfile(null);
            setRole(null);
            setIsActive(false);
            setRoleResolved(false);
            setDisplayName(fallbackName);
            setProfileError(errMessage);
            setLoading(false);
            setInitialized(true);
          }

          return {
            authenticated: true,
            role: null,
            roleResolved: false,
            isActive: false,
            displayName: fallbackName,
            accessToken: activeSession.access_token,
            profileError: errMessage,
          };
        } catch {
          // Network failure: preserve persisted session without defaulting role to retail.
          const errMessage =
            "Network unavailable while checking account profile.";
          const fallbackName = resolveDisplayName({
            role: null,
            userEmail: authUser.email,
            userMetadataName:
              authUser.user_metadata?.full_name || authUser.user_metadata?.name,
          });

          if (seq === syncSeqRef.current) {
            lastSyncedUserIdRef.current = authUser.id;
            setSession(activeSession);
            setUser(authUser);
            setProfile(null);
            setRole(null);
            setIsActive(false);
            setRoleResolved(false);
            setDisplayName(fallbackName);
            setProfileError(errMessage);
            setLoading(false);
            setInitialized(true);
          }

          return {
            authenticated: true,
            role: null,
            roleResolved: false,
            isActive: false,
            displayName: fallbackName,
            accessToken: activeSession.access_token,
            profileError: errMessage,
          };
        }
      })();

      inFlightSyncRef.current = { token: incomingToken, promise };
      try {
        return await promise;
      } finally {
        if (inFlightSyncRef.current?.promise === promise) {
          inFlightSyncRef.current = null;
        }
      }
    },
    [clearAuthState]
  );

  const refreshAuth = useCallback(async (): Promise<AuthSyncResult> => {
    const { data } = await supabase.auth.getSession();
    return syncSessionWithServer(data.session ?? null);
  }, [syncSessionWithServer]);

  useEffect(() => {
    let active = true;

    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      await syncSessionWithServer(data.session ?? null);
    })();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;

      if (event === "SIGNED_OUT") {
        syncSeqRef.current += 1;
        inFlightSyncRef.current = null;
        clearAuthState();
        setLoading(false);
        setInitialized(true);
        return;
      }

      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "USER_UPDATED"
      ) {
        void syncSessionWithServer(nextSession);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [clearAuthState, syncSessionWithServer]);

  const getValidAccessToken = useCallback(async (): Promise<string | null> => {
    const { data, error } = await supabase.auth.getSession();

    if (error) {
      return null;
    }

    let currentSession = data.session;

    if (
      !currentSession?.access_token ||
      isSessionExpiringSoon(currentSession.expires_at, 60)
    ) {
      const { data: refreshed, error: refreshError } =
        await supabase.auth.refreshSession();
      if (!refreshError && refreshed.session?.access_token) {
        currentSession = refreshed.session;
        setSession(refreshed.session);
        setUser(refreshed.session.user);
      } else if (!currentSession?.access_token) {
        return null;
      }
    }

    return currentSession?.access_token || null;
  }, []);

  const logout = useCallback(async () => {
    const token = session?.access_token || null;
    if (token) {
      void fetch("/api/analytics/event", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          event_type: "logout",
          route:
            typeof window !== "undefined" ? window.location.pathname : "/",
        }),
      }).catch(() => {});
    }

    syncSeqRef.current += 1;
    inFlightSyncRef.current = null;
    await supabase.auth.signOut().catch(() => {});
    clearAuthState();
    setLoading(false);
    setInitialized(true);
  }, [clearAuthState, session?.access_token]);

  const value = useMemo<AuthContextValue>(
    () => ({
      initialized,
      loading,
      roleResolved,
      isAuthenticated: Boolean(session?.access_token && user),
      session,
      user,
      profile,
      role,
      isActive,
      displayName,
      profileError,
      getValidAccessToken,
      refreshAuth,
      logout,
    }),
    [
      initialized,
      loading,
      roleResolved,
      session,
      user,
      profile,
      role,
      isActive,
      displayName,
      profileError,
      getValidAccessToken,
      refreshAuth,
      logout,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return ctx;
}
