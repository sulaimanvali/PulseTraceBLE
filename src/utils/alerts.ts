import type {
  AlertRuleType,
  AlertSettings,
  HRSample,
  TelemetryAlertEvent,
} from '../types/telemetry';
import {getHeartRateZone} from './hrv';

const STORAGE_KEY = 'pulsetrace_alert_settings_v2';

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  hrZoneEnabled: false,
  targetMinZone: 1,
  targetMaxZone: 3,
  hrvEnabled: false,
  rmssdMinMs: 20,
  sdnnMinMs: 25,
  cooldownSec: 15,
  soundEnabled: true,
  vibrateEnabled: true,
};

export function loadAlertSettings(): AlertSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_ALERT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AlertSettings>;
    return {
      hrZoneEnabled:
        typeof parsed.hrZoneEnabled === 'boolean'
          ? parsed.hrZoneEnabled
          : DEFAULT_ALERT_SETTINGS.hrZoneEnabled,
      targetMinZone: clampInt(parsed.targetMinZone, 1, 5, DEFAULT_ALERT_SETTINGS.targetMinZone),
      targetMaxZone: clampInt(parsed.targetMaxZone, 1, 5, DEFAULT_ALERT_SETTINGS.targetMaxZone),
      hrvEnabled:
        typeof parsed.hrvEnabled === 'boolean'
          ? parsed.hrvEnabled
          : DEFAULT_ALERT_SETTINGS.hrvEnabled,
      rmssdMinMs: clampInt(parsed.rmssdMinMs, 0, 200, DEFAULT_ALERT_SETTINGS.rmssdMinMs),
      sdnnMinMs: clampInt(parsed.sdnnMinMs, 0, 250, DEFAULT_ALERT_SETTINGS.sdnnMinMs),
      cooldownSec: clampInt(parsed.cooldownSec, 5, 300, DEFAULT_ALERT_SETTINGS.cooldownSec),
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_ALERT_SETTINGS.soundEnabled,
      vibrateEnabled:
        typeof parsed.vibrateEnabled === 'boolean'
          ? parsed.vibrateEnabled
          : DEFAULT_ALERT_SETTINGS.vibrateEnabled,
    };
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}

export function saveAlertSettings(settings: AlertSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function triggerAlertFeedback(
  severity: 'warning' | 'critical',
  soundEnabled: boolean,
  vibrateEnabled: boolean,
  isHrvAlert = false,
): void {
  if (vibrateEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(severity === 'critical' ? [180, 90, 180] : [140]);
    } catch {
      // Ignore vibration errors
    }
  }

  if (soundEnabled) {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const playTone = (freq: number, startOffset: number, dur: number, gainPeak: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isHrvAlert ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.02);
      };

      if (isHrvAlert) {
        // Gentle descending two-tone chime for HRV threshold alerts
        playTone(620, 0, 0.14, 0.12);
        playTone(460, 0.16, 0.18, 0.12);
      } else if (severity === 'critical') {
        // Crisp double high chime for critical HR Zone overshoot
        playTone(880, 0, 0.11, 0.14);
        playTone(1046, 0.13, 0.15, 0.14);
      } else {
        // Single moderate alert tone for HR Zone warning
        playTone(740, 0, 0.16, 0.12);
      }
    } catch {
      // Ignore Web Audio errors when blocked by autoplay policy
    }
  }
}

export function evaluateSampleForAlerts(
  sample: HRSample,
  settings: AlertSettings,
  maxHrConfig: number,
  lastFiredByType: Partial<Record<AlertRuleType, number>>,
): TelemetryAlertEvent[] {
  const now = sample.timestampMs;
  const cooldownMs = settings.cooldownSec * 1000;
  const events: TelemetryAlertEvent[] = [];

  const canFire = (type: AlertRuleType) => {
    const last = lastFiredByType[type];
    return last === undefined || now - last >= cooldownMs;
  };

  // 1. Heart Rate Zone Alerts
  if (settings.hrZoneEnabled) {
    const minZ = Math.min(settings.targetMinZone, settings.targetMaxZone);
    const maxZ = Math.max(settings.targetMinZone, settings.targetMaxZone);
    const zone = getHeartRateZone(sample.bpm, maxHrConfig);

    if (zone.zone > maxZ && canFire('hr-zone-high')) {
      const severity: TelemetryAlertEvent['severity'] =
        zone.zone >= 5 || zone.zone - maxZ >= 2 ? 'critical' : 'warning';
      events.push({
        id: `alt_${now}_hrh_${sample.sampleIndex}`,
        type: 'hr-zone-high',
        severity,
        title: `Heart Rate Above Target Zone (Z${zone.zone} ${zone.name})`,
        detail: `${sample.bpm} bpm entered Zone ${zone.zone}, exceeding target Z${minZ}–Z${maxZ}.`,
        timestampMs: now,
        elapsedMs: sample.elapsedMs,
        sampleIndex: sample.sampleIndex,
        value: sample.bpm,
        threshold: `Max Z${maxZ}`,
      });
    } else if (zone.zone < minZ && canFire('hr-zone-low')) {
      events.push({
        id: `alt_${now}_hrl_${sample.sampleIndex}`,
        type: 'hr-zone-low',
        severity: 'warning',
        title: `Heart Rate Below Target Zone (Z${zone.zone} ${zone.name})`,
        detail: `${sample.bpm} bpm dropped into Zone ${zone.zone}, below target Z${minZ}–Z${maxZ}.`,
        timestampMs: now,
        elapsedMs: sample.elapsedMs,
        sampleIndex: sample.sampleIndex,
        value: sample.bpm,
        threshold: `Min Z${minZ}`,
      });
    }
  }

  // 2. Heart Rate Variability Alerts (require >= 5 samples for stable rolling HRV window)
  if (settings.hrvEnabled && sample.sampleIndex >= 5) {
    if (
      settings.rmssdMinMs > 0 &&
      sample.rmssdMs !== null &&
      sample.rmssdMs < settings.rmssdMinMs &&
      canFire('hrv-rmssd-low')
    ) {
      const severity: TelemetryAlertEvent['severity'] =
        sample.rmssdMs < settings.rmssdMinMs * 0.65 ? 'critical' : 'warning';
      events.push({
        id: `alt_${now}_rmssd_${sample.sampleIndex}`,
        type: 'hrv-rmssd-low',
        severity,
        title: 'Low RMSSD Variability Alert',
        detail: `Rolling RMSSD dropped to ${sample.rmssdMs.toFixed(1)} ms (threshold < ${settings.rmssdMinMs} ms).`,
        timestampMs: now,
        elapsedMs: sample.elapsedMs,
        sampleIndex: sample.sampleIndex,
        value: sample.rmssdMs,
        threshold: `< ${settings.rmssdMinMs} ms`,
      });
    }

    if (
      settings.sdnnMinMs > 0 &&
      sample.sdnnMs !== null &&
      sample.sdnnMs < settings.sdnnMinMs &&
      canFire('hrv-sdnn-low')
    ) {
      events.push({
        id: `alt_${now}_sdnn_${sample.sampleIndex}`,
        type: 'hrv-sdnn-low',
        severity: 'warning',
        title: 'Low SDNN Variability Alert',
        detail: `Rolling SDNN dropped to ${sample.sdnnMs.toFixed(1)} ms (threshold < ${settings.sdnnMinMs} ms).`,
        timestampMs: now,
        elapsedMs: sample.elapsedMs,
        sampleIndex: sample.sampleIndex,
        value: sample.sdnnMs,
        threshold: `< ${settings.sdnnMinMs} ms`,
      });
    }
  }

  return events;
}
