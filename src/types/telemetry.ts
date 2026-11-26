export type RRSource = 'ble-rr' | 'unavailable' | 'derived-hr' | 'simulated-rr';

export type ConnectionMode = 'idle' | 'ble' | 'simulator';

export type SimulatorProfile = 'rest' | 'tempo' | 'threshold';

export type HRVWindowOption = 30 | 60 | 300 | 'all';

export type AppTab = 'monitor' | 'hrv' | 'log' | 'sessions';

export interface HRSample {
  sampleIndex: number;
  timestampMs: number;
  timestampIso: string;
  elapsedMs: number;
  bpm: number;
  rrIntervalsMs: number[];
  rawRrTicks?: number[];
  primaryRrMs: number | null;
  rmssdMs: number | null;
  sdnnMs: number | null;
  pnn50Pct: number | null;
  rrSource: RRSource;
  sensorContact: 'detected' | 'not-detected' | 'unsupported';
  energyExpendedKj?: number;
}

export interface HRVSummary {
  rmssdMs: number | null;
  sdnnMs: number | null;
  pnn50Pct: number | null;
  meanRrMs: number | null;
  meanBpm: number | null;
  minBpm: number | null;
  maxBpm: number | null;
  totalRrCount: number;
  bleRrCount: number;
}

export interface BatterySample {
  timestampMs: number;
  level: number;
}

export type AlertRuleType =
  | 'hr-zone-high'
  | 'hr-zone-low'
  | 'hrv-rmssd-low'
  | 'hrv-sdnn-low';

export interface TelemetryAlertEvent {
  id: string;
  type: AlertRuleType;
  severity: 'warning' | 'critical';
  title: string;
  detail: string;
  timestampMs: number;
  elapsedMs: number;
  sampleIndex: number;
  value: number;
  threshold: string;
}

export interface AlertSettings {
  hrZoneEnabled: boolean;
  targetMinZone: number;
  targetMaxZone: number;
  hrvEnabled: boolean;
  rmssdMinMs: number;
  sdnnMinMs: number;
  cooldownSec: number;
  soundEnabled: boolean;
  vibrateEnabled: boolean;
}

export interface HRSession {
  id: string;
  title: string;
  deviceName: string;
  deviceId: string;
  mode: 'ble' | 'simulator';
  startedAtMs: number;
  startedAtIso: string;
  endedAtMs: number | null;
  hrvWindowSec: HRVWindowOption;
  maxHrConfig: number;
  samples: HRSample[];
  batteryHistory?: BatterySample[];
  alerts?: TelemetryAlertEvent[];
}

export interface HeartRateZone {
  zone: number;
  name: string;
  minPct: number;
  maxPct: number;
  colorHex: string;
  bgClass: string;
  textClass: string;
}
