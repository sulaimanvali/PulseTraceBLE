import type {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {OperationType, db, handleFirestoreError} from '../firebase';
import type {
  BatterySample,
  HRSample,
  HRSession,
  HRVWindowOption,
  TelemetryAlertEvent,
} from '../types/telemetry';

// Constraints synchronized with firebase-blueprint.json and firestore.rules
const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const MAX_ID_LEN = 128;
const MAX_TITLE_LEN = 120;
const MAX_DEVICE_NAME_LEN = 100;
const MAX_ISO_LEN = 40;
const MAX_ALERT_TITLE_LEN = 160;
const MAX_SAMPLES_PER_DOC = 1000;
const MAX_CHUNKS = 100;
const MAX_BATTERY_HISTORY = 240;
const MAX_ALERTS = 200;

function sanitizeId(raw: string, fallbackPrefix: string): string {
  const trimmed = (raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const safe = trimmed.length > 0 ? trimmed.slice(0, MAX_ID_LEN) : `${fallbackPrefix}_${Date.now()}`;
  return ID_PATTERN.test(safe) ? safe : `${fallbackPrefix}_${Date.now()}`;
}

function clampString(raw: string | undefined | null, fallback: string, maxLen: number): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeSample(s: HRSample, idx: number): HRSample {
  const bpm = Math.max(20, Math.min(260, Math.round(Number.isFinite(s.bpm) ? s.bpm : 60)));
  const sampleIndex = Math.max(1, Math.round(Number.isFinite(s.sampleIndex) ? s.sampleIndex : idx + 1));
  const timestampMs = Number.isFinite(s.timestampMs) && s.timestampMs > 0 ? s.timestampMs : Date.now();
  const rrIntervalsMs = Array.isArray(s.rrIntervalsMs)
    ? s.rrIntervalsMs.slice(0, 16).filter((v) => Number.isFinite(v) && v > 0)
    : [];
  const rawRrTicks = Array.isArray(s.rawRrTicks)
    ? s.rawRrTicks.slice(0, 16).filter((v) => Number.isFinite(v) && v > 0).map((v) => Math.round(v))
    : [];
  const rrSource: HRSample['rrSource'] =
    s.rrSource === 'ble-rr' ||
    s.rrSource === 'simulated-rr' ||
    s.rrSource === 'derived-hr' ||
    s.rrSource === 'unavailable'
      ? s.rrSource
      : rrIntervalsMs.length > 0
        ? 'ble-rr'
        : 'unavailable';
  const sensorContact: HRSample['sensorContact'] =
    s.sensorContact === 'detected' || s.sensorContact === 'not-detected'
      ? s.sensorContact
      : 'unsupported';
  const primaryRrMs =
    s.primaryRrMs !== null && Number.isFinite(s.primaryRrMs) && s.primaryRrMs > 0
      ? s.primaryRrMs
      : rrIntervalsMs.length > 0
        ? Number((rrIntervalsMs.reduce((a, b) => a + b, 0) / rrIntervalsMs.length).toFixed(2))
        : null;

  const clean: HRSample = {
    sampleIndex,
    timestampMs,
    timestampIso: clampString(s.timestampIso, new Date(timestampMs).toISOString(), MAX_ISO_LEN),
    elapsedMs: Math.max(0, Number.isFinite(s.elapsedMs) ? s.elapsedMs : 0),
    bpm,
    rrIntervalsMs,
    primaryRrMs,
    rmssdMs: s.rmssdMs !== null && Number.isFinite(s.rmssdMs) ? s.rmssdMs : null,
    sdnnMs: s.sdnnMs !== null && Number.isFinite(s.sdnnMs) ? s.sdnnMs : null,
    pnn50Pct: s.pnn50Pct !== null && Number.isFinite(s.pnn50Pct) ? s.pnn50Pct : null,
    rrSource,
    sensorContact,
  };
  if (rawRrTicks.length > 0) {
    clean.rawRrTicks = rawRrTicks;
  }
  if (s.energyExpendedKj !== undefined && Number.isFinite(s.energyExpendedKj)) {
    clean.energyExpendedKj = s.energyExpendedKj;
  }
  return clean;
}

function sanitizeBatteryEntry(b: BatterySample): BatterySample {
  return {
    timestampMs: Number.isFinite(b.timestampMs) ? b.timestampMs : Date.now(),
    level: Math.max(0, Math.min(100, Math.round(Number.isFinite(b.level) ? b.level : 0))),
  };
}

function sanitizeAlertEntry(a: TelemetryAlertEvent): TelemetryAlertEvent {
  return {
    id: sanitizeId(a.id, 'alert'),
    type: a.type ?? 'hr-zone-high',
    severity: a.severity === 'critical' ? 'critical' : 'warning',
    title: clampString(a.title, 'Telemetry Alert', MAX_ALERT_TITLE_LEN),
    detail: clampString(a.detail, '', 240),
    timestampMs: Number.isFinite(a.timestampMs) ? a.timestampMs : Date.now(),
    elapsedMs: Number.isFinite(a.elapsedMs) ? Math.max(0, a.elapsedMs) : 0,
    sampleIndex: Number.isFinite(a.sampleIndex) ? Math.max(0, Math.round(a.sampleIndex)) : 0,
    value: Number.isFinite(a.value) ? a.value : 0,
    threshold: clampString(a.threshold, '', 80),
  };
}

function parseHrvWindow(raw: unknown): HRVWindowOption {
  if (raw === '30' || raw === 30) return 30;
  if (raw === '60' || raw === 60) return 60;
  if (raw === '300' || raw === 300) return 300;
  return 'all';
}

export async function ensureUserProfile(user: User): Promise<void> {
  const uid = sanitizeId(user.uid, 'user');
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  const displayName = clampString(
    user.displayName || user.email?.split('@')[0],
    'PulseTrace User',
    100,
  );

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.displayName !== displayName) {
      await updateDoc(ref, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveSessionToCloud(session: HRSession, uid: string): Promise<void> {
  const safeUid = sanitizeId(uid, 'user');
  const safeSessionId = sanitizeId(session.id, 'sess');
  const sessionPath = `sessions/${safeSessionId}`;
  const sessionRef = doc(db, 'sessions', safeSessionId);

  const sanitizedSamples = session.samples.map((s, idx) => sanitizeSample(s, idx));
  const primarySamples = sanitizedSamples.slice(0, MAX_SAMPLES_PER_DOC);

  const overflowSamples = sanitizedSamples.slice(MAX_SAMPLES_PER_DOC);
  const chunkBatches: HRSample[][] = [];
  for (let i = 0; i < overflowSamples.length && chunkBatches.length < MAX_CHUNKS; i += MAX_SAMPLES_PER_DOC) {
    chunkBatches.push(overflowSamples.slice(i, i + MAX_SAMPLES_PER_DOC));
  }

  const batteryHistory = (session.batteryHistory ?? [])
    .slice(-MAX_BATTERY_HISTORY)
    .map(sanitizeBatteryEntry);
  const alerts = (session.alerts ?? [])
    .slice(-MAX_ALERTS)
    .map(sanitizeAlertEntry);

  const title = clampString(session.title, 'HR Session', MAX_TITLE_LEN);
  const deviceName = clampString(session.deviceName, 'BLE Sensor', MAX_DEVICE_NAME_LEN);
  const deviceId = clampString(session.deviceId, 'ble_sensor', MAX_ID_LEN);
  const startedAtMs = Number.isFinite(session.startedAtMs) && session.startedAtMs > 0
    ? Math.round(session.startedAtMs)
    : Date.now();
  const rawIso = clampString(
    session.startedAtIso,
    new Date(startedAtMs).toISOString(),
    MAX_ISO_LEN,
  );
  const startedAtIso = rawIso.length >= 10 ? rawIso : new Date(startedAtMs).toISOString();
  const endedAtMs =
    session.endedAtMs !== null && Number.isFinite(session.endedAtMs) && session.endedAtMs > 0
      ? Math.round(session.endedAtMs)
      : 0;
  const hrvWindowSec = String(session.hrvWindowSec) as '30' | '60' | '300' | 'all';
  const maxHrConfig = Math.max(
    100,
    Math.min(240, Math.round(Number.isFinite(session.maxHrConfig) ? session.maxHrConfig : 190)),
  );
  const totalSampleCount = Math.min(200000, sanitizedSamples.length);
  const chunkCount = chunkBatches.length;

  try {
    const existingSnap = await getDoc(sessionRef);
    if (existingSnap.exists()) {
      await updateDoc(sessionRef, {
        title,
        endedAtMs,
        hrvWindowSec,
        maxHrConfig,
        totalSampleCount,
        chunkCount,
        samples: primarySamples,
        batteryHistory,
        alerts,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(sessionRef, {
        id: safeSessionId,
        ownerId: safeUid,
        title,
        deviceName,
        deviceId,
        mode: session.mode === 'simulator' ? 'simulator' : 'ble',
        startedAtMs,
        startedAtIso,
        endedAtMs,
        hrvWindowSec,
        maxHrConfig,
        totalSampleCount,
        chunkCount,
        samples: primarySamples,
        batteryHistory,
        alerts,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, sessionPath);
  }

  for (let i = 0; i < chunkBatches.length; i++) {
    const chunkIndex = i + 1;
    const chunkId = `chunk_${chunkIndex}`;
    const chunkPath = `sessions/${safeSessionId}/chunks/${chunkId}`;
    const chunkRef = doc(db, 'sessions', safeSessionId, 'chunks', chunkId);

    try {
      const chunkSnap = await getDoc(chunkRef);
      if (chunkSnap.exists()) {
        await updateDoc(chunkRef, {
          samples: chunkBatches[i],
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(chunkRef, {
          id: chunkId,
          sessionId: safeSessionId,
          ownerId: safeUid,
          chunkIndex,
          samples: chunkBatches[i],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, chunkPath);
    }
  }
}

export async function loadSessionChunks(sessionId: string, uid: string): Promise<HRSample[]> {
  const safeSessionId = sanitizeId(sessionId, 'sess');
  const safeUid = sanitizeId(uid, 'user');
  const path = `sessions/${safeSessionId}/chunks`;

  try {
    const q = query(
      collection(db, 'sessions', safeSessionId, 'chunks'),
      where('ownerId', '==', safeUid),
    );
    const snap = await getDocs(q);
    const chunks = snap.docs
      .map((d) => d.data() as {chunkIndex?: number; samples?: HRSample[]})
      .sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));
    const merged: HRSample[] = [];
    for (const c of chunks) {
      if (Array.isArray(c.samples)) {
        merged.push(...c.samples);
      }
    }
    return merged;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteSessionFromCloud(sessionId: string, uid: string): Promise<void> {
  const safeSessionId = sanitizeId(sessionId, 'sess');
  const safeUid = sanitizeId(uid, 'user');
  const chunksPath = `sessions/${safeSessionId}/chunks`;
  const sessionPath = `sessions/${safeSessionId}`;

  try {
    const q = query(
      collection(db, 'sessions', safeSessionId, 'chunks'),
      where('ownerId', '==', safeUid),
    );
    const chunkSnap = await getDocs(q);
    for (const chunkDoc of chunkSnap.docs) {
      await deleteDoc(chunkDoc.ref);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, chunksPath);
  }

  try {
    await deleteDoc(doc(db, 'sessions', safeSessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, sessionPath);
  }
}

function docToHRSession(data: Record<string, unknown>): HRSession {
  const startedAtMs = typeof data.startedAtMs === 'number' ? data.startedAtMs : Date.now();
  const endedAtMsRaw = typeof data.endedAtMs === 'number' ? data.endedAtMs : 0;

  return {
    id: String(data.id ?? ''),
    title: String(data.title ?? 'Cloud Session'),
    deviceName: String(data.deviceName ?? 'BLE Sensor'),
    deviceId: String(data.deviceId ?? 'ble_sensor'),
    mode: data.mode === 'simulator' ? 'simulator' : 'ble',
    startedAtMs,
    startedAtIso: String(data.startedAtIso ?? new Date(startedAtMs).toISOString()),
    endedAtMs: endedAtMsRaw > 0 ? endedAtMsRaw : null,
    hrvWindowSec: parseHrvWindow(data.hrvWindowSec),
    maxHrConfig: typeof data.maxHrConfig === 'number' ? data.maxHrConfig : 190,
    samples: Array.isArray(data.samples) ? (data.samples as HRSample[]) : [],
    batteryHistory: Array.isArray(data.batteryHistory)
      ? (data.batteryHistory as BatterySample[])
      : [],
    alerts: Array.isArray(data.alerts) ? (data.alerts as TelemetryAlertEvent[]) : [],
  };
}

export interface CloudSessionMeta {
  session: HRSession;
  chunkCount: number;
  totalSampleCount: number;
}

export function subscribeToCloudSessions(
  uid: string,
  onUpdate: (items: CloudSessionMeta[]) => void,
  onError: (err: Error) => void,
): () => void {
  const safeUid = sanitizeId(uid, 'user');
  const q = query(collection(db, 'sessions'), where('ownerId', '==', safeUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: CloudSessionMeta[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        return {
          session: docToHRSession(data),
          chunkCount: typeof data.chunkCount === 'number' ? data.chunkCount : 0,
          totalSampleCount:
            typeof data.totalSampleCount === 'number'
              ? data.totalSampleCount
              : Array.isArray(data.samples)
                ? data.samples.length
                : 0,
        };
      });
      items.sort((a, b) => b.session.startedAtMs - a.session.startedAtMs);
      onUpdate(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'sessions');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}
