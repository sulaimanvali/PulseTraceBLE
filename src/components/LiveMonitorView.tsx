import React, {useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryWarning,
  Bell,
  BellOff,
  Bluetooth,
  Check,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Pause,
  Play,
  Square,
  Unlock,
  Volume2,
  VolumeX,
  Watch,
  X,
} from 'lucide-react';
import type {
  AlertSettings,
  BatterySample,
  ConnectionMode,
  HRSession,
  HRVWindowOption,
  SimulatorProfile,
  TelemetryAlertEvent,
} from '../types/telemetry';
import {
  HR_ZONES,
  buildCsvFilename,
  downloadTextFile,
  formatClockTime,
  formatDuration,
  generateSessionCsv,
  getHeartRateZone,
  summarizeSessionHRV,
} from '../utils/hrv';
import {
  MAX_AGE_YEARS,
  MAX_MAX_HR_BPM,
  MIN_AGE_YEARS,
  MIN_MAX_HR_BPM,
  estimateMaxHrFromAge,
} from '../utils/profile';
import {ExpandableChartCard} from './ExpandableChartCard';
import {NumericSettingInput} from './NumericSettingInput';
import {BatterySparkline, HRVMetricsChart, HeartRateChart} from './TelemetryCharts';

interface LiveMonitorViewProps {
  isBleSupported: boolean;
  isBleBlockedByPolicy?: boolean;
  connectionMode: ConnectionMode;
  isConnecting: boolean;
  isPaused: boolean;
  deviceName: string | null;
  batteryLevel: number | null;
  batteryHistory: BatterySample[];
  session: HRSession | null;
  hrvWindowSec: HRVWindowOption;
  onChangeHrvWindow: (w: HRVWindowOption) => void;
  ageYears: number;
  onChangeAge: (age: number) => void;
  maxHrConfig: number;
  onChangeMaxHr: (v: number) => void;
  simulatorProfile: SimulatorProfile;
  onChangeSimProfile: (p: SimulatorProfile) => void;
  onConnectBle: () => void;
  onStartSimulator: (profile?: SimulatorProfile) => void;
  onTogglePause: () => void;
  onStopSession: () => void;
  wakeLockSupported: boolean;
  isWakeLocked: boolean;
  onToggleWakeLock: () => void;
  alertSettings: AlertSettings;
  onUpdateAlertSettings: (patch: Partial<AlertSettings>) => void;
  activeAlert: TelemetryAlertEvent | null;
  onDismissAlert: () => void;
  onTriggerTestAlert: () => void;
}

const WINDOW_OPTIONS: {value: HRVWindowOption; label: string}[] = [
  {value: 30, label: '30s'},
  {value: 60, label: '60s'},
  {value: 300, label: '5m'},
  {value: 'all', label: 'All'},
];

const SIM_PROFILES: {value: SimulatorProfile; label: string}[] = [
  {value: 'rest', label: 'Rest · ~58 bpm'},
  {value: 'tempo', label: 'Tempo · ~152 bpm'},
  {value: 'threshold', label: 'Threshold · ~174 bpm'},
];

const COOLDOWN_OPTIONS = [10, 15, 30, 60];

export const LiveMonitorView: React.FC<LiveMonitorViewProps> = ({
  isBleSupported,
  isBleBlockedByPolicy = false,
  connectionMode,
  isConnecting,
  isPaused,
  deviceName,
  batteryLevel,
  batteryHistory,
  session,
  hrvWindowSec,
  onChangeHrvWindow,
  ageYears,
  onChangeAge,
  maxHrConfig,
  onChangeMaxHr,
  simulatorProfile,
  onChangeSimProfile,
  onConnectBle,
  onStartSimulator,
  onTogglePause,
  onStopSession,
  wakeLockSupported,
  isWakeLocked,
  onToggleWakeLock,
  alertSettings,
  onUpdateAlertSettings,
  activeAlert,
  onDismissAlert,
  onTriggerTestAlert,
}) => {
  const [showAlertConfig, setShowAlertConfig] = useState(false);
  const [lowBatteryDismissed, setLowBatteryDismissed] = useState(false);
  const [copiedAppUrl, setCopiedAppUrl] = useState(false);

  const samples = session?.samples ?? [];
  const sessionAlerts = session?.alerts ?? [];
  const effectiveBatteryHistory =
    batteryHistory.length > 0 ? batteryHistory : (session?.batteryHistory ?? []);
  const effectiveBatteryLevel =
    batteryLevel ??
    (effectiveBatteryHistory.length > 0
      ? effectiveBatteryHistory[effectiveBatteryHistory.length - 1].level
      : null);
  const latest = samples.length > 0 ? samples[samples.length - 1] : null;
  const summary = summarizeSessionHRV(samples);
  const zone = latest ? getHeartRateZone(latest.bpm, maxHrConfig) : null;
  const elapsedMs = latest ? latest.elapsedMs : 0;

  const isStreaming = connectionMode !== 'idle';
  const isLowBattery =
    isStreaming && effectiveBatteryLevel !== null && effectiveBatteryLevel < 15;

  useEffect(() => {
    if (!isLowBattery) {
      setLowBatteryDismissed(false);
    }
  }, [isLowBattery, session?.id]);

  const minZone = Math.min(alertSettings.targetMinZone, alertSettings.targetMaxZone);
  const maxZone = Math.max(alertSettings.targetMinZone, alertSettings.targetMaxZone);
  const isOutOfTargetZone =
    alertSettings.hrZoneEnabled &&
    zone !== null &&
    (zone.zone < minZone || zone.zone > maxZone);
  const isRmssdLow =
    alertSettings.hrvEnabled &&
    alertSettings.rmssdMinMs > 0 &&
    latest?.rmssdMs !== null &&
    latest?.rmssdMs !== undefined &&
    latest.rmssdMs < alertSettings.rmssdMinMs;
  const isSdnnLow =
    alertSettings.hrvEnabled &&
    alertSettings.sdnnMinMs > 0 &&
    latest?.sdnnMs !== null &&
    latest?.sdnnMs !== undefined &&
    latest.sdnnMs < alertSettings.sdnnMinMs;

  const minZoneObj = HR_ZONES.find((z) => z.zone === minZone) ?? HR_ZONES[0];
  const maxZoneObj = HR_ZONES.find((z) => z.zone === maxZone) ?? HR_ZONES[2];
  const targetLowBpm = Math.round((minZoneObj.minPct / 100) * maxHrConfig);
  const targetHighBpm = Math.min(maxHrConfig, Math.round((maxZoneObj.maxPct / 100) * maxHrConfig));

  const alertsActiveCount =
    (alertSettings.hrZoneEnabled ? 1 : 0) + (alertSettings.hrvEnabled ? 1 : 0);

  const handleExportCsv = () => {
    if (!session || session.samples.length === 0) return;
    const csv = generateSessionCsv(session);
    downloadTextFile(buildCsvFilename(session, 'telemetry'), csv);
  };

  return (
    <div className="space-y-6">
      {/* Low Sensor Battery Warning Banner (< 15%) */}
      {isLowBattery && !lowBatteryDismissed && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-start gap-3">
            <BatteryWarning
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
            <div>
              <div className="text-sm font-semibold">
                Low Sensor Battery ·{' '}
                <span className="font-mono tabular-nums">{effectiveBatteryLevel}%</span>
              </div>
              <div className="mt-0.5 text-xs opacity-90">
                {deviceName ?? 'Connected BLE sensor'} battery dropped below 15%. Charge soon to prevent telemetry interruption.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLowBatteryDismissed(true)}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Dismiss low battery warning"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Active Alert Notification Banner */}
      {activeAlert && (
        <div
          role="status"
          aria-live="polite"
          className={`flex items-start justify-between gap-3 rounded-2xl border p-4 ${
            activeAlert.severity === 'critical'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`mt-0.5 h-5 w-5 shrink-0 ${
                activeAlert.severity === 'critical'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
              aria-hidden="true"
            />
            <div>
              <div className="text-sm font-semibold">{activeAlert.title}</div>
              <div className="mt-0.5 text-xs opacity-90">
                {activeAlert.detail}{' '}
                <span className="font-mono tabular-nums">
                  · {formatClockTime(activeAlert.timestampMs)}
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onDismissAlert}
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Dismiss alert"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Primary Telemetry Readout & Session Strip */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/90 dark:bg-[#111722]">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          {/* Focal Anchor: Live Heart Rate */}
          <div className="flex items-start justify-between gap-4 sm:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                {isStreaming && !isPaused && (
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                    <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                    <span>Live</span>
                  </span>
                )}
                {isStreaming && isPaused && (
                  <span className="font-medium text-amber-600 dark:text-amber-400">Paused</span>
                )}
                {!isStreaming && session && (
                  <span className="font-medium text-slate-600 dark:text-slate-300">Saved Session</span>
                )}
                {!isStreaming && !session && <span>Standby</span>}
                <span aria-hidden="true">·</span>
                <span className="truncate max-w-[200px]">
                  {deviceName ?? session?.deviceName ?? 'No sensor connected'}
                </span>
                {effectiveBatteryLevel !== null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`inline-flex items-center gap-1.5 font-mono tabular-nums ${
                        isLowBattery
                          ? 'font-semibold text-rose-600 dark:text-rose-400'
                          : ''
                      }`}
                    >
                      {isLowBattery && (
                        <BatteryWarning className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        Battery {effectiveBatteryLevel}%{isLowBattery ? ' (Low)' : ''}
                      </span>
                      {effectiveBatteryHistory.length > 0 && (
                        <BatterySparkline history={effectiveBatteryHistory} />
                      )}
                    </span>
                  </>
                )}
              </div>

              <div className="mt-2 flex items-baseline gap-3">
                <span className="font-mono text-5xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-6xl dark:text-white">
                  {latest ? latest.bpm : '--'}
                </span>
                <div className="flex flex-col">
                  <span className="font-mono text-xs uppercase tracking-wider text-slate-400">
                    BPM
                  </span>
                  {zone ? (
                    <span className={`text-xs font-medium ${zone.textClass}`}>
                      Z{zone.zone} {zone.name}
                      {isOutOfTargetZone && (
                        <span className="ml-1.5 text-rose-600 dark:text-rose-400">
                          · Outside Z{minZone}–Z{maxZone}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">Zone --</span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 4-Metric Telemetry Strip */}
          <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4 sm:gap-6 lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0 dark:border-slate-800/80">
            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">RR Interval</div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums sm:text-2xl dark:text-slate-100">
                {latest && latest.primaryRrMs !== null ? latest.primaryRrMs.toFixed(0) : '--'}
                <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-400">
                {latest?.rrSource === 'ble-rr'
                  ? 'BLE Raw RR'
                  : latest?.rrSource === 'unavailable'
                    ? 'No RR in packet'
                    : latest?.rrSource === 'derived-hr'
                      ? 'Derived 60s/HR'
                      : latest?.rrSource === 'simulated-rr'
                        ? 'Simulated RR'
                        : 'Awaiting packet'}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">RMSSD</div>
              <div className="mt-1 font-mono text-xl font-semibold text-cyan-600 tabular-nums sm:text-2xl dark:text-cyan-400">
                {latest?.rmssdMs !== null && latest?.rmssdMs !== undefined
                  ? latest.rmssdMs.toFixed(1)
                  : '--'}
                <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                {isRmssdLow ? (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    Alert &lt; {alertSettings.rmssdMinMs} ms
                  </span>
                ) : (
                  <span>Window {hrvWindowSec === 'all' ? 'All' : `${hrvWindowSec}s`}</span>
                )}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">SDNN</div>
              <div className="mt-1 font-mono text-xl font-semibold text-amber-600 tabular-nums sm:text-2xl dark:text-amber-400">
                {latest?.sdnnMs !== null && latest?.sdnnMs !== undefined
                  ? latest.sdnnMs.toFixed(1)
                  : '--'}
                <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                {isSdnnLow ? (
                  <span className="font-medium text-amber-600 dark:text-amber-400">
                    Alert &lt; {alertSettings.sdnnMinMs} ms
                  </span>
                ) : (
                  <span>
                    pNN50{' '}
                    {latest?.pnn50Pct !== null && latest?.pnn50Pct !== undefined
                      ? `${latest.pnn50Pct.toFixed(1)}%`
                      : '--'}
                  </span>
                )}
              </div>
            </div>

            <div>
              <div className="text-xs text-slate-500 dark:text-slate-400">Samples Logged</div>
              <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums sm:text-2xl dark:text-slate-100">
                {samples.length}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                Elapsed {formatDuration(elapsedMs)}
              </div>
            </div>
          </div>
        </div>

        {/* Action & Calibration Bar */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            {!isStreaming ? (
              <>
                <button
                  type="button"
                  onClick={onConnectBle}
                  disabled={isConnecting}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-rose-500 disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <Bluetooth className="h-4 w-4" aria-hidden="true" />
                  <span>{isConnecting ? 'Scanning BLE...' : 'Connect BLE Sensor'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onStartSimulator()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Activity className="h-4 w-4 text-cyan-500" aria-hidden="true" />
                  <span>Simulate Garmin FR245</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onTogglePause}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  {isPaused ? (
                    <>
                      <Play className="h-4 w-4 text-emerald-500" aria-hidden="true" />
                      <span>Resume Logging</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4 text-amber-500" aria-hidden="true" />
                      <span>Pause</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onStopSession}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-rose-600 dark:hover:bg-rose-500"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  <span>Stop & Save</span>
                </button>
              </>
            )}

            {session && samples.length > 0 && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export CSV</span>
              </button>
            )}
          </div>

          {/* Rolling HRV Window & Calibration Controls */}
          <div className="flex flex-wrap items-center gap-3">
            {connectionMode === 'simulator' && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#0B0F17]">
                {SIM_PROFILES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => onChangeSimProfile(p.value)}
                    className={`min-h-[34px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      simulatorProfile === p.value
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {p.label.split(' · ')[0]}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 dark:text-slate-400">HRV Window</span>
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#0B0F17]">
                {WINDOW_OPTIONS.map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    onClick={() => onChangeHrvWindow(opt.value)}
                    className={`min-h-[34px] rounded-md px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      hrvWindowSec === opt.value
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <span>Age</span>
              <NumericSettingInput
                value={ageYears}
                min={MIN_AGE_YEARS}
                max={MAX_AGE_YEARS}
                onChangeValue={onChangeAge}
                ariaLabel="User age in years"
                className="min-h-[36px] w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100"
              />
            </label>

            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <label className="flex items-center gap-1.5">
                <span>Max HR</span>
                <NumericSettingInput
                  value={maxHrConfig}
                  min={MIN_MAX_HR_BPM}
                  max={MAX_MAX_HR_BPM}
                  onChangeValue={onChangeMaxHr}
                  ariaLabel="Maximum heart rate in BPM"
                  className="min-h-[36px] w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100"
                />
              </label>
              <button
                type="button"
                onClick={() => onChangeMaxHr(estimateMaxHrFromAge(ageYears))}
                title={`Estimate Max HR from age ${ageYears} (Tanaka: 208 − 0.7 × age = ${estimateMaxHrFromAge(ageYears)} bpm)`}
                className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Est.
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowAlertConfig((v) => !v)}
              aria-expanded={showAlertConfig}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showAlertConfig || alertsActiveCount > 0
                  ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
              }`}
            >
              {alertsActiveCount > 0 ? (
                <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                Alerts {alertsActiveCount > 0 ? `(${alertsActiveCount} active)` : 'Off'}
              </span>
            </button>

            {wakeLockSupported && isStreaming && (
              <button
                type="button"
                onClick={onToggleWakeLock}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isWakeLocked
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
                title="Keep screen awake while logging on Android"
              >
                {isWakeLocked ? (
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{isWakeLocked ? 'Screen Awake' : 'Keep Awake'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Live BLE Derived-RR Accuracy Notice */}
        {connectionMode === 'ble' && latest?.rrSource === 'derived-hr' && (
          <p className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200">
            This sensor is broadcasting BPM only (RR intervals are derived from 60,000/HR). For better HRV accuracy, ideally use a heart rate chest strap that broadcasts raw BLE RR intervals.
          </p>
        )}

        {/* Collapsible HR Zone & HRV Alert Threshold Configuration */}
        {showAlertConfig && (
          <div className="mt-5 border-t border-slate-100 pt-5 dark:border-slate-800/80">
            <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
              {/* HR Zone Alert Config */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#0B0F17]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Heart Rate Zone Alerts
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateAlertSettings({hrZoneEnabled: !alertSettings.hrZoneEnabled})
                    }
                    className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      alertSettings.hrZoneEnabled
                        ? 'bg-rose-600 text-white'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {alertSettings.hrZoneEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block text-xs text-slate-500 dark:text-slate-400">
                    <span>Min Zone</span>
                    <select
                      value={alertSettings.targetMinZone}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateAlertSettings({
                          targetMinZone: v,
                          targetMaxZone: Math.max(v, alertSettings.targetMaxZone),
                        });
                      }}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-[#111722] dark:text-slate-100"
                    >
                      {HR_ZONES.map((z) => (
                        <option key={z.zone} value={z.zone}>
                          Z{z.zone} · {z.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs text-slate-500 dark:text-slate-400">
                    <span>Max Zone</span>
                    <select
                      value={alertSettings.targetMaxZone}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        onUpdateAlertSettings({
                          targetMaxZone: v,
                          targetMinZone: Math.min(v, alertSettings.targetMinZone),
                        });
                      }}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-[#111722] dark:text-slate-100"
                    >
                      {HR_ZONES.map((z) => (
                        <option key={z.zone} value={z.zone}>
                          Z{z.zone} · {z.name}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  Target range: {targetLowBpm}–{targetHighBpm} bpm (Z{minZone}–Z{maxZone})
                </p>
              </div>

              {/* HRV Alert Config */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#0B0F17]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    HRV Variability Alerts
                  </span>
                  <button
                    type="button"
                    onClick={() => onUpdateAlertSettings({hrvEnabled: !alertSettings.hrvEnabled})}
                    className={`min-h-[30px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      alertSettings.hrvEnabled
                        ? 'bg-cyan-600 text-white'
                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {alertSettings.hrvEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="block text-xs text-slate-500 dark:text-slate-400">
                    <span>RMSSD Floor (ms)</span>
                    <input
                      type="number"
                      min={0}
                      max={200}
                      value={alertSettings.rmssdMinMs}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(200, Number(e.target.value) || 0));
                        onUpdateAlertSettings({rmssdMinMs: v});
                      }}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-[#111722] dark:text-slate-100"
                    />
                  </label>

                  <label className="block text-xs text-slate-500 dark:text-slate-400">
                    <span>SDNN Floor (ms)</span>
                    <input
                      type="number"
                      min={0}
                      max={250}
                      value={alertSettings.sdnnMinMs}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(250, Number(e.target.value) || 0));
                        onUpdateAlertSettings({sdnnMinMs: v});
                      }}
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums dark:border-slate-700 dark:bg-[#111722] dark:text-slate-100"
                    />
                  </label>
                </div>
                <p className="mt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                  Fires after ≥ 5 samples when below floor (0 = off)
                </p>
              </div>

              {/* Feedback & Cooldown Config */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-[#0B0F17]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Audio, Vibration & Cooldown
                  </span>
                  <button
                    type="button"
                    onClick={onTriggerTestAlert}
                    className="min-h-[30px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-[#111722] dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Test Alert
                  </button>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateAlertSettings({soundEnabled: !alertSettings.soundEnabled})
                    }
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      alertSettings.soundEnabled
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-[#111722] dark:text-slate-400'
                    }`}
                  >
                    {alertSettings.soundEnabled ? (
                      <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Audio Chime</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      onUpdateAlertSettings({vibrateEnabled: !alertSettings.vibrateEnabled})
                    }
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      alertSettings.vibrateEnabled
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-[#111722] dark:text-slate-400'
                    }`}
                  >
                    <span>Vibrate {alertSettings.vibrateEnabled ? 'On' : 'Off'}</span>
                  </button>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400">Cooldown</span>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                    {COOLDOWN_OPTIONS.map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => onUpdateAlertSettings({cooldownSec: sec})}
                        className={`min-h-[28px] rounded-md px-2 py-0.5 font-mono text-[11px] font-medium transition-colors ${
                          alertSettings.cooldownSec === sec
                            ? 'bg-white text-slate-900 shadow-xs dark:bg-[#111722] dark:text-white'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Dual Real-Time Telemetry Plots */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ExpandableChartCard
          title="Heart Rate Trace"
          subtitle={
            summary.minBpm !== null && summary.maxBpm !== null
              ? `Min ${summary.minBpm} · Avg ${summary.meanBpm?.toFixed(0)} · Max ${summary.maxBpm} bpm`
              : 'Every sample plotted'
          }
        >
          {(isExpanded) => (
            <HeartRateChart
              samples={samples}
              maxHr={maxHrConfig}
              showZones
              height={235}
              fillContainer={isExpanded}
            />
          )}
        </ExpandableChartCard>

        <ExpandableChartCard
          title="HRV Metrics (RMSSD, SDNN & pNN50)"
          subtitle={
            summary.rmssdMs !== null && summary.sdnnMs !== null
              ? `Session RMSSD ${summary.rmssdMs.toFixed(1)} · SDNN ${summary.sdnnMs.toFixed(1)} ms${summary.pnn50Pct !== null ? ` · pNN50 ${summary.pnn50Pct.toFixed(1)}%` : ''}`
              : 'Time-domain variability'
          }
        >
          {(isExpanded) => (
            <HRVMetricsChart
              samples={samples}
              height={235}
              fillContainer={isExpanded}
            />
          )}
        </ExpandableChartCard>
      </section>

      {/* Session Alert Event History */}
      {sessionAlerts.length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Alert Events ({sessionAlerts.length})
            </h2>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              HR Zone & HRV triggers
            </span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {[...sessionAlerts].reverse().slice(0, 8).map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col gap-1 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`font-medium ${
                      ev.severity === 'critical'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {ev.severity === 'critical' ? 'Critical' : 'Warning'}
                  </span>
                  <span className="text-slate-400" aria-hidden="true">·</span>
                  <span className="font-medium text-slate-800 dark:text-slate-200">{ev.title}</span>
                </div>
                <div className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                  {ev.detail} · #{ev.sampleIndex} ({formatDuration(ev.elapsedMs)})
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Garmin Forerunner 245 BLE Broadcast Setup Guide (shown when idle & no active stream) */}
      {!isStreaming && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Watch className="h-4 w-4 text-rose-500" aria-hidden="true" />
                <h3>Garmin Forerunner 245 BLE Pairing Guide</h3>
              </div>
              <ol className="mt-3 space-y-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                <li>
                  1. On your Forerunner 245, hold <strong>UP</strong> to open Settings, then go to{' '}
                  <strong>Sensors & Accessories &rarr; Wrist Heart Rate &rarr; Broadcast Heart Rate</strong>.
                </li>
                <li>
                  2. Ensure Bluetooth is enabled on your Android phone and open this app in{' '}
                  <strong>Google Chrome</strong> (or install it as an Android app).
                </li>
                <li>
                  3. Tap <strong>Connect BLE Sensor</strong> above and select your watch from the Bluetooth prompt. Every GATT Heart Rate packet (<span className="font-mono text-xs">0x2A37</span>) and RR interval is logged automatically.
                </li>
              </ol>
              <p className="mt-3 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-cyan-900 dark:text-cyan-100">
                <strong>For better HRV accuracy:</strong> Ideally pair a heart rate chest strap (such as a Garmin HRM-Pro/Dual or Polar H10) that broadcasts raw beat-to-beat RR intervals over BLE. Watch wrist sensors often omit raw RR intervals and rely on 60,000/HR estimates, which smooths out short-term variability.
              </p>
              {isBleBlockedByPolicy ? (
                <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <p>
                    Web Bluetooth is blocked inside this embedded preview iframe by browser Permissions Policy. Open the app directly in Chrome (outside the preview pane) to connect your Garmin BLE sensor, or test here with <strong>Simulate Garmin FR245</strong>.
                  </p>
                  {typeof window !== 'undefined' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 font-medium text-white hover:bg-amber-500 whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Open App in New Tab</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(window.location.href).then(() => {
                            setCopiedAppUrl(true);
                            setTimeout(() => setCopiedAppUrl(false), 2000);
                          }).catch(() => {});
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-500/40 bg-white/70 px-3 py-1.5 font-medium text-amber-900 hover:bg-white whitespace-nowrap shrink-0 dark:bg-slate-900/60 dark:text-amber-100 dark:hover:bg-slate-900"
                      >
                        {copiedAppUrl ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>{copiedAppUrl ? 'Copied URL' : 'Copy App URL'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                !isBleSupported && (
                  <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                    Web Bluetooth is not active in this browser context. On Android Chrome over HTTPS it connects directly to BLE hardware; here you can test the full pipeline with Simulate Garmin FR245.
                  </p>
                )
              )}
            </div>

            <div className="shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 md:w-72 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-300">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                GATT Telemetry Support
              </div>
              <dl className="mt-2.5 space-y-1.5 font-mono tabular-nums">
                <div className="flex justify-between">
                  <dt className="text-slate-400">Service</dt>
                  <dd>0x180D (Heart Rate)</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-400">Characteristic</dt>
                  <dd>0x2A37 (HR + RR)</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-400">HRV Metrics</dt>
                  <dd>RMSSD, SDNN, pNN50</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-400">Storage</dt>
                  <dd>Offline IndexedDB</dd>
                </div>
              </dl>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
