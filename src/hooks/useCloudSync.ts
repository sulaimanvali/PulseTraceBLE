import {useCallback, useEffect, useRef, useState} from 'react';
import {type User, onAuthStateChanged, signInWithPopup, signOut} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {auth, googleProvider} from '../firebase';
import type {HRSession} from '../types/telemetry';
import {
  deleteSessionFromCloud,
  ensureUserProfile,
  loadSessionChunks,
  saveSessionToCloud,
  subscribeToCloudSessions,
} from '../utils/cloudSync';

function extractFirestoreErrorDetail(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as {error?: string; operationType?: string; path?: string};
    if (parsed && typeof parsed.error === 'string' && parsed.error.length > 0) {
      return parsed.path ? `${parsed.error} (${parsed.operationType ?? 'op'} ${parsed.path})` : parsed.error;
    }
  } catch {
    // Not JSON-wrapped
  }
  return raw;
}

function formatCloudErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const detail = extractFirestoreErrorDetail(raw);

  if (detail.includes("Quota exceeded for quota metric 'Free daily read units per project (free tier database)'")) {
    return `Daily Firestore free-tier read quota exceeded. Quota resets tomorrow, or upgrade in Firebase Console: https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
  }
  if (detail.toLowerCase().includes('quota exceeded')) {
    return 'Cloud storage daily quota exceeded. Local IndexedDB saving remains active, and cloud quota resets tomorrow.';
  }
  if (detail.includes('popup-closed-by-user') || detail.includes('cancelled-popup-request')) {
    return '';
  }
  if (detail.includes('popup-blocked')) {
    return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (detail.toLowerCase().includes('offline') || detail.toLowerCase().includes('unavailable')) {
    return 'Unable to reach Cloud Firestore while offline. Your sessions remain safely saved locally.';
  }
  if (detail.toLowerCase().includes('permission') || detail.includes('PERMISSION_DENIED')) {
    return `Cloud sync permission error: ${detail}. Your sessions remain safely saved locally.`;
  }
  return `Cloud sync error: ${detail}. Your sessions remain safely saved locally.`;
}

export function useCloudSync(onMergeCloudSessions: (sessions: HRSession[]) => void) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [savingSessionIds, setSavingSessionIds] = useState<Record<string, boolean>>({});
  const [cloudSessionIds, setCloudSessionIds] = useState<Set<string>>(() => new Set());
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);

  const onMergeRef = useRef(onMergeCloudSessions);
  onMergeRef.current = onMergeCloudSessions;

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCloudSessionIds(new Set());
        setLastSyncedAtMs(null);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;

    let cancelled = false;

    ensureUserProfile(user).catch((err) => {
      if (!cancelled) {
        const msg = formatCloudErrorMessage(err);
        if (msg) setCloudError(msg);
      }
    });

    const unsub = subscribeToCloudSessions(
      user.uid,
      async (items) => {
        if (cancelled) return;
        setCloudSessionIds(new Set(items.map((item) => item.session.id)));

        const hydrated: HRSession[] = [];
        for (const item of items) {
          if (item.chunkCount > 0 && item.session.samples.length < item.totalSampleCount) {
            try {
              const extra = await loadSessionChunks(item.session.id, user.uid);
              hydrated.push({
                ...item.session,
                samples: [...item.session.samples, ...extra],
              });
            } catch {
              hydrated.push(item.session);
            }
          } else {
            hydrated.push(item.session);
          }
        }

        if (!cancelled) {
          onMergeRef.current(hydrated);
          setLastSyncedAtMs(Date.now());
          setCloudError(null);
        }
      },
      (err) => {
        if (!cancelled) {
          const msg = formatCloudErrorMessage(err);
          if (msg) setCloudError(msg);
        }
      },
    );

    return () => {
      cancelled = true;
      unsub();
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setCloudError(null);
    setIsSigningIn(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      return cred.user;
    } catch (err) {
      const msg = formatCloudErrorMessage(err);
      if (msg) setCloudError(msg);
      return null;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setCloudError(null);
    try {
      await signOut(auth);
    } catch (err) {
      const msg = formatCloudErrorMessage(err);
      if (msg) setCloudError(msg);
    }
  }, []);

  const syncSessionToCloud = useCallback(
    async (session: HRSession, userOverride?: User | null): Promise<boolean> => {
      const targetUser = userOverride ?? user;
      if (!targetUser || session.samples.length === 0) return false;

      setCloudError(null);
      setSavingSessionIds((prev) => ({...prev, [session.id]: true}));
      try {
        await saveSessionToCloud(session, targetUser.uid);
        setCloudSessionIds((prev) => {
          const next = new Set(prev);
          next.add(session.id);
          return next;
        });
        setLastSyncedAtMs(Date.now());
        return true;
      } catch (err) {
        const msg = formatCloudErrorMessage(err);
        if (msg) setCloudError(msg);
        return false;
      } finally {
        setSavingSessionIds((prev) => {
          const next = {...prev};
          delete next[session.id];
          return next;
        });
      }
    },
    [user],
  );

  const syncAllLocalToCloud = useCallback(
    async (sessions: HRSession[]) => {
      if (!user) return;
      const toUpload = sessions.filter((s) => s.samples.length > 0);
      if (toUpload.length === 0) return;

      setCloudError(null);
      setIsSyncingAll(true);
      try {
        for (const sess of toUpload) {
          await saveSessionToCloud(sess, user.uid);
        }
        setCloudSessionIds((prev) => {
          const next = new Set(prev);
          for (const sess of toUpload) next.add(sess.id);
          return next;
        });
        setLastSyncedAtMs(Date.now());
      } catch (err) {
        const msg = formatCloudErrorMessage(err);
        if (msg) setCloudError(msg);
      } finally {
        setIsSyncingAll(false);
      }
    },
    [user],
  );

  const deleteCloudSession = useCallback(
    async (sessionId: string) => {
      if (!user || !cloudSessionIds.has(sessionId)) return;
      setCloudError(null);
      try {
        await deleteSessionFromCloud(sessionId, user.uid);
        setCloudSessionIds((prev) => {
          const next = new Set(prev);
          next.delete(sessionId);
          return next;
        });
      } catch (err) {
        const msg = formatCloudErrorMessage(err);
        if (msg) setCloudError(msg);
      }
    },
    [user, cloudSessionIds],
  );

  return {
    user,
    authReady,
    isSigningIn,
    isSyncingAll,
    savingSessionIds,
    cloudSessionIds,
    cloudError,
    clearCloudError: () => setCloudError(null),
    lastSyncedAtMs,
    signInWithGoogle,
    signOutUser,
    syncSessionToCloud,
    syncAllLocalToCloud,
    deleteCloudSession,
  };
}
