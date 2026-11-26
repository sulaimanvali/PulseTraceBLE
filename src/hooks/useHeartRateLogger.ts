import {useCallback, useEffect, useRef, useState} from 'react';
import type {
  AlertRuleType,
  AlertSettings,
  BatterySample,
  ConnectionMode,
  HRSession,
  HRSample,
  HRVWindowOption,
  RRSource,
  SimulatorProfile,
  TelemetryAlertEvent,
} from '../types/telemetry';
import {
  evaluateSampleForAlerts,
  loadAlertSettings,
  saveAlertSettings,
  triggerAlertFeedback,
} from '../utils/alerts';
import {calculateHRVFromRR, parseHeartRateMeasurement} from '../utils/hrv';
import {loadSavedMaxHr, saveMaxHr} from '../utils/profile';
import {
  deleteSessionFromStorage,
  getAllSessionsFromStorage,
  saveSessionToStorage,
} from '../utils/storage';

const HEART_RATE_SERVICE = 0x180d;
const HEART_RATE_MEASUREMENT_CHAR = 0x2a37;
const BATTERY_SERVICE = 0x180f;
const BATTERY_LEVEL_CHAR = 0x2a19;

function recomputeRollingHRV(samples: HRSample[], windowSec: HRVWindowOption): HRSample[] {
  const windowMs = windowSec === 'all' ? Infinity : windowSec * 1000;
  let startIdx = 0;

  return samples.map((sample, idx) => {
    while (startIdx < idx && sample.timestampMs - samples[startIdx].timestampMs > windowMs) {
      startIdx++;
    }
    const windowRr: number[] = [];
    for (let j = startIdx; j <= idx; j++) {
      for (const rr of samples[j].rrIntervalsMs) {
        windowRr.push(rr);
      }
    }
    const hrv = calculateHRVFromRR(windowRr);
    return {
      ...sample,
      rmssdMs: hrv.rmssdMs,
      sdnnMs: hrv.sdnnMs,
      pnn50Pct: hrv.pnn50Pct,
    };
  });
}

function getProfileParams(profile: SimulatorProfile) {
  switch (profile) {
    case 'rest':
      return {baseBpm: 58, rsaAmplitudeMs: 36, driftAmplitudeBpm: 2.5, noiseMs: 12};
    case 'tempo':
      return {baseBpm: 152, rsaAmplitudeMs: 11, driftAmplitudeBpm: 3.5, noiseMs: 5};
    case 'threshold':
      return {baseBpm: 174, rsaAmplitudeMs: 5, driftAmplitudeBpm: 2.0, noiseMs: 3};
  }
}

export function useHeartRateLogger(onSessionFinalized?: (session: HRSession) => void) {
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('idle');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState<string | null>(null);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [batteryHistory, setBatteryHistory] = useState<BatterySample[]>([]);

  const [hrvWindowSec, setHrvWindowSecState] = useState<HRVWindowOption>(60);
  const [maxHrConfig, setMaxHrConfig] = useState<number>(() => loadSavedMaxHr());
  const [simulatorProfile, setSimulatorProfile] = useState<SimulatorProfile>('rest');

  const [activeSession, setActiveSession] = useState<HRSession | null>(null);
  const [savedSessions, setSavedSessions] = useState<HRSession[]>([]);
  const [inspectedSessionId, setInspectedSessionId] = useState<string | null>(null);

  const [alertSettings, setAlertSettings] = useState<AlertSettings>(() => loadAlertSettings());
  const [activeAlert, setActiveAlert] = useState<TelemetryAlertEvent | null>(null);

  const bleDeviceRef = useRef<BluetoothDevice | null>(null);
  const hrCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const battCharRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const battTimerRef = useRef<number | null>(null);
  const simTimerRef = useRef<number | null>(null);
  const simTickRef = useRef<number>(0);
  const lastAlertFiredRef = useRef<Partial<Record<AlertRuleType, number>>>({});
  const lastEvaluatedIdxRef = useRef<number>(0);

  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;

  const hrvWindowRef = useRef(hrvWindowSec);
  hrvWindowRef.current = hrvWindowSec;

  const simProfileRef = useRef(simulatorProfile);
  simProfileRef.current = simulatorProfile;

  const onSessionFinalizedRef = useRef(onSessionFinalized);
  onSessionFinalizedRef.current = onSessionFinalized;

  const [isBlePolicyBlockedRuntime, setIsBlePolicyBlockedRuntime] = useState(false);

  const isBleSupported =
    typeof navigator !== 'undefined' &&
    typeof navigator.bluetooth !== 'undefined' &&
    typeof window !== 'undefined' &&
    window.isSecureContext;

  const isBleBlockedByPolicy = (() => {
    if (isBlePolicyBlockedRuntime) return true;
    if (typeof document === 'undefined') return false;
    const doc = document as unknown as {
      permissionsPolicy?: {allowsFeature?: (feature: string) => boolean};
      featurePolicy?: {allowsFeature?: (feature: string) => boolean};
    };
    if (typeof doc.permissionsPolicy?.allowsFeature === 'function') {
      return !doc.permissionsPolicy.allowsFeature('bluetooth');
    }
    if (typeof doc.featurePolicy?.allowsFeature === 'function') {
      return !doc.featurePolicy.allowsFeature('bluetooth');
    }
    return false;
  })();

  // Load saved sessions from IndexedDB on mount
  useEffect(() => {
    getAllSessionsFromStorage()
      .then((sessions) => {
        setSavedSessions(sessions);
      })
      .catch(() => {});
  }, []);

  const persistSession = useCallback(async (session: HRSession) => {
    await saveSessionToStorage(session);
    setSavedSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== session.id);
      return [session, ...filtered].sort((a, b) => b.startedAtMs - a.startedAtMs);
    });
    if (session.endedAtMs !== null) {
      onSessionFinalizedRef.current?.(session);
    }
  }, []);

  const mergeCloudSessions = useCallback((cloudSessions: HRSession[]) => {
    if (cloudSessions.length === 0) return;
    setSavedSessions((prev) => {
      const byId = new Map<string, HRSession>(prev.map((s) => [s.id, s]));
      const toPersist: HRSession[] = [];

      for (const cloudSess of cloudSessions) {
        const local = byId.get(cloudSess.id);
        if (!local || cloudSess.samples.length > local.samples.length) {
          byId.set(cloudSess.id, cloudSess);
          toPersist.push(cloudSess);
        }
      }

      for (const sess of toPersist) {
        saveSessionToStorage(sess).catch(() => {});
      }

      return Array.from(byId.values()).sort((a, b) => b.startedAtMs - a.startedAtMs);
    });
  }, []);

  const appendSample = useCallback(
    (
      bpm: number,
      rrIntervalsMs: number[],
      rrSource: RRSource,
      sensorContact: HRSample['sensorContact'],
      energyExpendedKj?: number,
      rawRrTicks?: number[],
    ) => {
      if (isPausedRef.current || bpm <= 0) return;

      const now = Date.now();

      setActiveSession((prev) => {
        if (!prev) return prev;

        let effectiveRr = rrIntervalsMs.length > 0 ? rrIntervalsMs : [];
        let effectiveSource: RRSource = effectiveRr.length > 0 ? rrSource : 'derived-hr';

        if (effectiveRr.length === 0) {
          // If the sensor is actively broadcasting raw BLE RR, an occasional empty
          // 1 Hz packet (e.g. resting HR < 60 bpm) is just a >1s beat gap—don't
          // inject fake derived beats into the raw RR stream. Otherwise (sensor is
          // not broadcasting RR), derive RR = 60,000 / bpm.
          const recentlyBroadcastBleRr = prev.samples
            .slice(-5)
            .some((s) => s.rrSource === 'ble-rr');
          if (recentlyBroadcastBleRr) {
            effectiveRr = [];
            effectiveSource = 'unavailable';
          } else {
            effectiveRr = [Number((60000 / bpm).toFixed(2))];
            effectiveSource = 'derived-hr';
          }
        }

        const windowSec = hrvWindowRef.current;
        const windowMs = windowSec === 'all' ? Infinity : windowSec * 1000;

        // Collect rolling window RR intervals including current sample
        const windowRr: number[] = [];
        for (let i = prev.samples.length - 1; i >= 0; i--) {
          const s = prev.samples[i];
          if (now - s.timestampMs > windowMs) break;
          for (let k = s.rrIntervalsMs.length - 1; k >= 0; k--) {
            windowRr.unshift(s.rrIntervalsMs[k]);
          }
        }
        for (const r of effectiveRr) {
          windowRr.push(r);
        }

        const hrv = calculateHRVFromRR(windowRr);
        const primaryRrMs =
          effectiveRr.length > 0
            ? Number(
                (effectiveRr.reduce((a, b) => a + b, 0) / effectiveRr.length).toFixed(2),
              )
            : null;

        const nextSample: HRSample = {
          sampleIndex: prev.samples.length + 1,
          timestampMs: now,
          timestampIso: new Date(now).toISOString(),
          elapsedMs: now - prev.startedAtMs,
          bpm,
          rrIntervalsMs: effectiveRr,
          ...(rawRrTicks && rawRrTicks.length > 0 ? {rawRrTicks} : {}),
          primaryRrMs,
          rmssdMs: hrv.rmssdMs,
          sdnnMs: hrv.sdnnMs,
          pnn50Pct: hrv.pnn50Pct,
          rrSource: effectiveSource,
          sensorContact,
          energyExpendedKj,
        };

        const updated: HRSession = {
          ...prev,
          samples: [...prev.samples, nextSample],
        };

        // Checkpoint to IndexedDB every 5 samples
        if (updated.samples.length % 5 === 0) {
          saveSessionToStorage(updated).catch(() => {});
        }

        return updated;
      });
    },
    [],
  );

  const recordBatteryLevel = useCallback((level: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    const entry: BatterySample = {timestampMs: Date.now(), level: clamped};
    setBatteryLevel(clamped);
    setBatteryHistory((prev) => {
      const next = [...prev, entry];
      return next.length > 240 ? next.slice(next.length - 240) : next;
    });
    setActiveSession((prev) => {
      if (!prev) return prev;
      const existing = prev.batteryHistory ?? [];
      const next = [...existing, entry];
      return {
        ...prev,
        batteryHistory: next.length > 240 ? next.slice(next.length - 240) : next,
      };
    });
  }, []);

  const cleanupHardware = useCallback(async () => {
    if (simTimerRef.current !== null) {
      window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
    }

    if (battTimerRef.current !== null) {
      window.clearInterval(battTimerRef.current);
      battTimerRef.current = null;
    }

    if (hrCharRef.current) {
      try {
        await hrCharRef.current.stopNotifications();
      } catch {
        // Ignore if already disconnected
      }
      hrCharRef.current = null;
    }

    if (battCharRef.current) {
      try {
        await battCharRef.current.stopNotifications();
      } catch {
        // Ignore
      }
      battCharRef.current = null;
    }

    if (bleDeviceRef.current?.gatt?.connected) {
      try {
        bleDeviceRef.current.gatt.disconnect();
      } catch {
        // Ignore
      }
    }
    bleDeviceRef.current = null;
  }, []);

  const stopSession = useCallback(async () => {
    await cleanupHardware();
    setConnectionMode('idle');
    setIsPaused(false);
    setDeviceName(null);
    setBatteryLevel(null);
    setBatteryHistory([]);
    setActiveAlert(null);

    setActiveSession((prev) => {
      if (!prev) return null;
      const finalized: HRSession = {
        ...prev,
        endedAtMs: Date.now(),
      };
      if (finalized.samples.length > 0) {
        persistSession(finalized).catch(() => {});
        setInspectedSessionId(finalized.id);
      }
      return null;
    });
  }, [cleanupHardware, persistSession]);

  const startNewSession = useCallback(
    (name: string, id: string, mode: 'ble' | 'simulator', initialBattery?: BatterySample[]) => {
      const now = Date.now();
      lastAlertFiredRef.current = {};
      lastEvaluatedIdxRef.current = 0;
      setActiveAlert(null);

      const session: HRSession = {
        id: `sess_${now}_${Math.random().toString(36).slice(2, 7)}`,
        title: `${name} · ${new Date(now).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}`,
        deviceName: name,
        deviceId: id,
        mode,
        startedAtMs: now,
        startedAtIso: new Date(now).toISOString(),
        endedAtMs: null,
        hrvWindowSec: hrvWindowRef.current,
        maxHrConfig,
        samples: [],
        batteryHistory: initialBattery ?? [],
        alerts: [],
      };
      setActiveSession(session);
      setInspectedSessionId(null);
    },
    [maxHrConfig],
  );

  const connectBleSensor = useCallback(async () => {
    setErrorMessage(null);

    if (!navigator.bluetooth) {
      setErrorMessage(
        'Web Bluetooth is unavailable in this browser. On Android, open this app in Chrome (HTTPS or installed PWA) to pair with your Garmin Forerunner 245.',
      );
      return;
    }

    if (isBleBlockedByPolicy) {
      setIsBlePolicyBlockedRuntime(true);
      setErrorMessage(
        'Web Bluetooth is blocked inside this embedded preview iframe by browser Permissions Policy. Open the app directly in a full Chrome tab (or install as a PWA) to pair your BLE sensor, or use Simulate Garmin FR245 here.',
      );
      return;
    }

    setIsConnecting(true);
    try {
      await cleanupHardware();

      const device = await navigator.bluetooth.requestDevice({
        filters: [{services: [HEART_RATE_SERVICE]}],
        optionalServices: [BATTERY_SERVICE],
      });

      const resolvedName = device.name?.trim() || 'BLE Heart Rate Sensor';
      bleDeviceRef.current = device;

      device.addEventListener('gattserverdisconnected', () => {
        setConnectionMode('idle');
        setDeviceName(null);
        setBatteryLevel(null);
        setActiveSession((prev) => {
          if (!prev) return null;
          const finalized = {...prev, endedAtMs: Date.now()};
          if (finalized.samples.length > 0) {
            persistSession(finalized).catch(() => {});
            setInspectedSessionId(finalized.id);
          }
          return null;
        });
        setErrorMessage('BLE sensor disconnected. Session was saved automatically.');
      });

      const server = await device.gatt?.connect();
      if (!server) {
        throw new Error('Could not open GATT server on selected BLE device.');
      }

      const hrService = await server.getPrimaryService(HEART_RATE_SERVICE);
      const hrCharacteristic = await hrService.getCharacteristic(HEART_RATE_MEASUREMENT_CHAR);
      hrCharRef.current = hrCharacteristic;

      // Read optional Battery Level (0x180F / 0x2A19) and subscribe / poll for trend
      let initialBatt: BatterySample[] = [];
      try {
        const battService = await server.getPrimaryService(BATTERY_SERVICE);
        const battChar = await battService.getCharacteristic(BATTERY_LEVEL_CHAR);
        battCharRef.current = battChar;
        const battVal = await battChar.readValue();
        const lvl = battVal.getUint8(0);
        initialBatt = [{timestampMs: Date.now(), level: lvl}];
        setBatteryLevel(lvl);
        setBatteryHistory(initialBatt);

        try {
          battChar.addEventListener('characteristicvaluechanged', (ev) => {
            const t = ev.target as BluetoothRemoteGATTCharacteristic | null;
            if (t?.value) {
              recordBatteryLevel(t.value.getUint8(0));
            }
          });
          await battChar.startNotifications();
        } catch {
          // Some sensors don't support notify on 0x2A19; periodic poll covers it
        }

        battTimerRef.current = window.setInterval(async () => {
          if (!battCharRef.current || !bleDeviceRef.current?.gatt?.connected) return;
          try {
            const v = await battCharRef.current.readValue();
            recordBatteryLevel(v.getUint8(0));
          } catch {
            // Ignore transient GATT read errors
          }
        }, 30000);
      } catch {
        setBatteryLevel(null);
        setBatteryHistory([]);
      }

      startNewSession(resolvedName, device.id, 'ble', initialBatt);
      setDeviceName(resolvedName);
      setConnectionMode('ble');
      setIsPaused(false);

      hrCharacteristic.addEventListener('characteristicvaluechanged', (event) => {
        const target = event.target as BluetoothRemoteGATTCharacteristic | null;
        if (!target?.value) return;
        try {
          const parsed = parseHeartRateMeasurement(target.value);
          appendSample(
            parsed.bpm,
            parsed.rrIntervalsMs,
            parsed.rrIntervalsMs.length > 0 ? 'ble-rr' : 'unavailable',
            parsed.sensorContact,
            parsed.energyExpendedKj,
            parsed.rawRrTicks,
          );
        } catch {
          // Skip malformed GATT packet
        }
      });

      await hrCharacteristic.startNotifications();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to BLE sensor.';
      const lower = msg.toLowerCase();
      if (lower.includes('permissions policy') || lower.includes('disallowed')) {
        setIsBlePolicyBlockedRuntime(true);
        setErrorMessage(
          'Web Bluetooth is blocked inside this embedded preview iframe by browser Permissions Policy. Open the app directly in a full Chrome tab (or install as a PWA) to pair your BLE sensor, or use Simulate Garmin FR245 here.',
        );
      } else if (!lower.includes('cancelled') && !lower.includes('canceled')) {
        setErrorMessage(msg);
      }
      await cleanupHardware();
      setConnectionMode('idle');
    } finally {
      setIsConnecting(false);
    }
  }, [appendSample, cleanupHardware, isBleBlockedByPolicy, persistSession, startNewSession]);

  const startSimulator = useCallback(
    async (profileOverride?: SimulatorProfile) => {
      setErrorMessage(null);
      await cleanupHardware();
      if (profileOverride) {
        setSimulatorProfile(profileOverride);
        simProfileRef.current = profileOverride;
      }

      const simName = 'Forerunner 245 (Sim)';
      const now = Date.now();
      const seedBattery: BatterySample[] = [
        {timestampMs: now - 180000, level: 88},
        {timestampMs: now - 120000, level: 87},
        {timestampMs: now - 60000, level: 87},
        {timestampMs: now, level: 86},
      ];
      startNewSession(simName, 'sim_fr245_01', 'simulator', seedBattery);
      setDeviceName(simName);
      setBatteryLevel(86);
      setBatteryHistory(seedBattery);
      setConnectionMode('simulator');
      setIsPaused(false);
      simTickRef.current = 0;

      const emitSimSample = () => {
        if (isPausedRef.current) return;
        simTickRef.current += 1;
        const t = simTickRef.current;
        const p = getProfileParams(simProfileRef.current);

        // Emit periodic battery sample every 12 ticks with gradual realistic drain
        if (t % 12 === 0) {
          const simulatedLevel = Math.max(12, 86 - Math.floor(t / 36));
          recordBatteryLevel(simulatedLevel);
        }

        // Slow autonomic drift + respiratory sinus arrhythmia (0.22 Hz breathing cycle)
        const slowDrift = Math.sin(t * 0.045) * p.driftAmplitudeBpm;
        const instantBpm = Math.max(42, Math.min(205, Math.round(p.baseBpm + slowDrift)));
        const baseRr = 60000 / instantBpm;

        // Emit 1 or 2 RR intervals per 1 Hz packet just like Garmin BLE HR broadcast
        const beatCount = baseRr < 560 ? 2 : 1;
        const rrList: number[] = [];
        for (let b = 0; b < beatCount; b++) {
          const phase = t + b * 0.5;
          const rsaOffset = Math.sin(phase * 1.35) * p.rsaAmplitudeMs;
          const jitter = (Math.random() - 0.5) * 2 * p.noiseMs;
          const rr = Number(Math.max(280, Math.min(1800, baseRr + rsaOffset + jitter)).toFixed(2));
          rrList.push(rr);
        }

        const derivedBpm = Math.round(
          60000 / (rrList.reduce((acc, v) => acc + v, 0) / rrList.length),
        );

        appendSample(derivedBpm, rrList, 'simulated-rr', 'detected');
      };

      emitSimSample();
      simTimerRef.current = window.setInterval(emitSimSample, 1000);
    },
    [appendSample, cleanupHardware, startNewSession],
  );

  const setHrvWindowSec = useCallback((nextWindow: HRVWindowOption) => {
    setHrvWindowSecState(nextWindow);
    hrvWindowRef.current = nextWindow;
    setActiveSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        hrvWindowSec: nextWindow,
        samples: recomputeRollingHRV(prev.samples, nextWindow),
      };
    });
  }, []);

  const togglePause = useCallback(() => {
    setIsPaused((prev) => !prev);
  }, []);

  const deleteSavedSession = useCallback(
    async (id: string) => {
      await deleteSessionFromStorage(id);
      setSavedSessions((prev) => prev.filter((s) => s.id !== id));
      if (inspectedSessionId === id) {
        setInspectedSessionId(null);
      }
    },
    [inspectedSessionId],
  );

  const updateActiveMaxHr = useCallback(
    (nextMaxHr: number) => {
      const clamped = saveMaxHr(nextMaxHr);
      setMaxHrConfig(clamped);
      setActiveSession((prev) => (prev ? {...prev, maxHrConfig: clamped} : prev));
      setSavedSessions((prev) => {
        const targetId = inspectedSessionId ?? prev[0]?.id;
        if (!targetId) return prev;
        return prev.map((s) => {
          if (s.id !== targetId) return s;
          const updated = {...s, maxHrConfig: clamped};
          saveSessionToStorage(updated).catch(() => {});
          return updated;
        });
      });
    },
    [inspectedSessionId],
  );

  const updateAlertSettings = useCallback((patch: Partial<AlertSettings>) => {
    setAlertSettings((prev) => {
      const next = {...prev, ...patch};
      saveAlertSettings(next);
      return next;
    });
  }, []);

  const dismissActiveAlert = useCallback(() => {
    setActiveAlert(null);
  }, []);

  const triggerTestAlert = useCallback(() => {
    const now = Date.now();
    triggerAlertFeedback('warning', alertSettings.soundEnabled, alertSettings.vibrateEnabled, false);
    setActiveAlert({
      id: `test_${now}`,
      type: 'hr-zone-high',
      severity: 'warning',
      title: 'Test Alert · Audio & Vibration Active',
      detail: `HR Zone target Z${Math.min(alertSettings.targetMinZone, alertSettings.targetMaxZone)}–Z${Math.max(alertSettings.targetMinZone, alertSettings.targetMaxZone)} · HRV RMSSD < ${alertSettings.rmssdMinMs} ms`,
      timestampMs: now,
      elapsedMs: 0,
      sampleIndex: 0,
      value: 0,
      threshold: 'Test',
    });
  }, [alertSettings]);

  // Evaluate newest sample for HR Zone & HRV alerts
  useEffect(() => {
    if (!activeSession || connectionMode === 'idle' || isPaused) return;
    const len = activeSession.samples.length;
    if (len === 0) return;
    const latest = activeSession.samples[len - 1];
    if (latest.sampleIndex <= lastEvaluatedIdxRef.current) return;
    lastEvaluatedIdxRef.current = latest.sampleIndex;

    const events = evaluateSampleForAlerts(
      latest,
      alertSettings,
      maxHrConfig,
      lastAlertFiredRef.current,
    );
    if (events.length === 0) return;

    for (const ev of events) {
      lastAlertFiredRef.current[ev.type] = ev.timestampMs;
    }

    const primary =
      events.find((e) => e.severity === 'critical') ?? events[0];
    const isHrv = primary.type === 'hrv-rmssd-low' || primary.type === 'hrv-sdnn-low';
    triggerAlertFeedback(
      primary.severity,
      alertSettings.soundEnabled,
      alertSettings.vibrateEnabled,
      isHrv,
    );
    setActiveAlert(primary);

    setActiveSession((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        alerts: [...(prev.alerts ?? []), ...events],
      };
    });
  }, [activeSession, alertSettings, connectionMode, isPaused, maxHrConfig]);

  useEffect(() => {
    return () => {
      cleanupHardware();
    };
  }, [cleanupHardware]);

  const inspectedSession =
    activeSession ??
    savedSessions.find((s) => s.id === inspectedSessionId) ??
    savedSessions[0] ??
    null;

  return {
    isBleSupported,
    isBleBlockedByPolicy,
    connectionMode,
    isConnecting,
    isPaused,
    errorMessage,
    clearError: () => setErrorMessage(null),
    deviceName,
    batteryLevel,
    batteryHistory,
    hrvWindowSec,
    setHrvWindowSec,
    maxHrConfig,
    setMaxHrConfig: updateActiveMaxHr,
    simulatorProfile,
    setSimulatorProfile,
    alertSettings,
    updateAlertSettings,
    activeAlert,
    dismissActiveAlert,
    triggerTestAlert,
    activeSession,
    savedSessions,
    inspectedSession,
    inspectedSessionId,
    setInspectedSessionId,
    connectBleSensor,
    startSimulator,
    stopSession,
    togglePause,
    deleteSavedSession,
    mergeCloudSessions,
  };
}
