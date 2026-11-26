import React, {useMemo, useState} from 'react';
import {Check, CloudUpload, Download, FileText} from 'lucide-react';
import type {HRSession} from '../types/telemetry';
import {
  HR_ZONES,
  buildCsvFilename,
  calculateLongTermHrvProgress,
  calculateSevenDayRecoveryTrend,
  downloadTextFile,
  formatClockTime,
  formatDuration,
  generateRrOnlyCsv,
  generateSessionCsv,
  getHeartRateZone,
  summarizeSessionHRV,
} from '../utils/hrv';
import {loadSavedAge, saveUserAge} from '../utils/profile';
import {exportClinicalHrvPdfReport} from '../utils/pdfReport';
import {ExpandableChartCard} from './ExpandableChartCard';
import {HrvInterpretationCard} from './HrvInterpretationCard';
import {
  HRVMetricsChart,
  HeartRateChart,
  LongTermHrvTrendChart,
  PoincarePlot,
  RecoveryTrendChart,
} from './TelemetryCharts';

interface HrvAnalysisViewProps {
  session: HRSession | null;
  allSessions: HRSession[];
  ageYears?: number;
  onChangeAge?: (age: number) => void;
  maxHrConfig: number;
  onChangeMaxHr?: (maxHr: number) => void;
  isSignedIn?: boolean;
  isCloudSynced?: boolean;
  isSavingCloud?: boolean;
  onSaveToCloud?: (session: HRSession) => void;
}

export const HrvAnalysisView: React.FC<HrvAnalysisViewProps> = ({
  session,
  allSessions,
  ageYears: controlledAge,
  onChangeAge,
  maxHrConfig,
  onChangeMaxHr,
  isSignedIn = false,
  isCloudSynced = false,
  isSavingCloud = false,
  onSaveToCloud,
}) => {
  const [internalAge, setInternalAge] = useState<number>(() => loadSavedAge());
  const ageYears = controlledAge ?? internalAge;
  const handleAgeChange = (nextAge: number) => {
    const clamped = saveUserAge(nextAge);
    if (onChangeAge) {
      onChangeAge(clamped);
    } else {
      setInternalAge(clamped);
    }
  };
  const samples = session?.samples ?? [];
  const summary = useMemo(() => summarizeSessionHRV(samples), [samples]);
  const recoveryTrend = useMemo(
    () => calculateSevenDayRecoveryTrend(allSessions),
    [allSessions],
  );
  const longTermProgress = useMemo(
    () => calculateLongTermHrvProgress(allSessions, session?.id),
    [allSessions, session?.id],
  );
  const maxHr = session?.maxHrConfig ?? maxHrConfig;

  const zoneDistribution = useMemo(() => {
    const counts = HR_ZONES.map((z) => ({zone: z, count: 0}));
    for (const s of samples) {
      const z = getHeartRateZone(s.bpm, maxHr);
      const entry = counts.find((c) => c.zone.zone === z.zone);
      if (entry) entry.count += 1;
    }
    const total = Math.max(1, samples.length);
    return counts.map((c) => ({
      ...c,
      pct: samples.length > 0 ? (c.count / total) * 100 : 0,
    }));
  }, [samples, maxHr]);

  if (!session || samples.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800/90 dark:bg-[#111722]">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          No Telemetry Samples Available
        </h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Connect your Garmin BLE sensor or run the simulator on Live Monitor to record samples for HRV analysis.
        </p>
      </div>
    );
  }

  const durationMs = samples[samples.length - 1].elapsedMs;

  return (
    <div className="space-y-6">
      {/* Header & Export Actions */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800/90 dark:bg-[#111722]">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {session.title}
          </h2>
          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {samples.length} samples · {summary.totalRrCount} RR intervals · Duration {formatDuration(durationMs)}
            {summary.bleRrCount > 0 ? ` · ${summary.bleRrCount} native BLE RR` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onSaveToCloud && (
            <button
              type="button"
              onClick={() => onSaveToCloud(session)}
              disabled={isSavingCloud}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                isCloudSynced
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                  : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300'
              }`}
            >
              {isCloudSynced ? (
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {isSavingCloud
                  ? 'Saving...'
                  : isCloudSynced
                    ? 'Saved in Cloud'
                    : isSignedIn
                      ? 'Save to Cloud'
                      : 'Sign in & Save to Cloud'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => exportClinicalHrvPdfReport(session, allSessions, maxHr, ageYears)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export PDF Report</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(buildCsvFilename(session, 'telemetry'), generateSessionCsv(session))
            }
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Full Telemetry CSV</span>
          </button>
          <button
            type="button"
            onClick={() =>
              downloadTextFile(buildCsvFilename(session, 'rr-intervals'), generateRrOnlyCsv(session))
            }
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>RR Intervals CSV</span>
          </button>
        </div>
      </div>

      {/* HRV Summary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Session RMSSD</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-cyan-600 tabular-nums dark:text-cyan-400">
            {summary.rmssdMs !== null ? summary.rmssdMs.toFixed(1) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Session SDNN</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-600 tabular-nums dark:text-amber-400">
            {summary.sdnnMs !== null ? summary.sdnnMs.toFixed(1) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">pNN50</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {summary.pnn50Pct !== null ? summary.pnn50Pct.toFixed(1) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">%</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Mean RR</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {summary.meanRrMs !== null ? summary.meanRrMs.toFixed(0) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Mean HR</div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-rose-600 tabular-nums dark:text-rose-400">
            {summary.meanBpm !== null ? summary.meanBpm.toFixed(1) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">bpm</span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Min / Max HR</div>
          <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums dark:text-slate-100">
            {summary.minBpm ?? '--'} / {summary.maxBpm ?? '--'}
          </div>
        </div>
      </div>

      {/* Clinical & Sports Science HRV Analysis & Interpretation */}
      <HrvInterpretationCard
        session={session}
        allSessions={allSessions}
        maxHr={maxHr}
        ageYears={ageYears}
        onAgeChange={handleAgeChange}
        onMaxHrChange={onChangeMaxHr}
      />

      {/* 7-Day Recovery Trend Card (Resting HR & Average RMSSD) */}
      <ExpandableChartCard
        title="7-Day Recovery Trend"
        subtitle={`Daily resting heart rate (lowest 10% samples) and average RMSSD across ${recoveryTrend.activeDaysCount} active day${recoveryTrend.activeDaysCount === 1 ? '' : 's'}`}
        headerExtra={
          <div className="flex flex-wrap items-center gap-6 font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-slate-400">7d Avg Resting HR</div>
              <div className="text-base font-semibold text-rose-600 dark:text-rose-400">
                {recoveryTrend.baselineRestingHrBpm !== null
                  ? `${recoveryTrend.baselineRestingHrBpm.toFixed(1)} bpm`
                  : '--'}
                {recoveryTrend.restingHrDeltaBpm !== null && (
                  <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                    ({recoveryTrend.restingHrDeltaBpm > 0 ? '+' : ''}
                    {recoveryTrend.restingHrDeltaBpm.toFixed(1)} vs 7d)
                  </span>
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-400">7d Avg RMSSD</div>
              <div className="text-base font-semibold text-cyan-600 dark:text-cyan-400">
                {recoveryTrend.baselineAvgRmssdMs !== null
                  ? `${recoveryTrend.baselineAvgRmssdMs.toFixed(1)} ms`
                  : '--'}
                {recoveryTrend.rmssdDeltaMs !== null && (
                  <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                    ({recoveryTrend.rmssdDeltaMs > 0 ? '+' : ''}
                    {recoveryTrend.rmssdDeltaMs.toFixed(1)} vs 7d)
                  </span>
                )}
              </div>
            </div>
          </div>
        }
      >
        {(isExpanded) => (
          <RecoveryTrendChart
            days={recoveryTrend.days}
            height={220}
            fillContainer={isExpanded}
          />
        )}
      </ExpandableChartCard>

      {/* Long-Term HRV Progress (RMSSD & SDNN across all stored sessions) */}
      {longTermProgress.points.length > 0 && (
        <ExpandableChartCard
          title="Long-Term HRV Progress (RMSSD & SDNN)"
          subtitle={`Session-by-session autonomic fitness trajectory across ${longTermProgress.points.length} stored session${longTermProgress.points.length === 1 ? '' : 's'}`}
          headerExtra={
            <div className="flex flex-wrap items-center gap-6 font-mono tabular-nums">
              <div>
                <div className="text-[11px] text-slate-400">Overall Avg RMSSD</div>
                <div className="text-base font-semibold text-cyan-600 dark:text-cyan-400">
                  {longTermProgress.avgRmssdMs !== null
                    ? `${longTermProgress.avgRmssdMs.toFixed(1)} ms`
                    : '--'}
                  {longTermProgress.rmssdChangeMs !== null && (
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      ({longTermProgress.rmssdChangeMs > 0 ? '+' : ''}
                      {longTermProgress.rmssdChangeMs.toFixed(1)} net)
                    </span>
                  )}
                </div>
              </div>

              <div>
                <div className="text-[11px] text-slate-400">Overall Avg SDNN</div>
                <div className="text-base font-semibold text-amber-600 dark:text-amber-400">
                  {longTermProgress.avgSdnnMs !== null
                    ? `${longTermProgress.avgSdnnMs.toFixed(1)} ms`
                    : '--'}
                  {longTermProgress.sdnnChangeMs !== null && (
                    <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">
                      ({longTermProgress.sdnnChangeMs > 0 ? '+' : ''}
                      {longTermProgress.sdnnChangeMs.toFixed(1)} net)
                    </span>
                  )}
                </div>
              </div>
            </div>
          }
        >
          {(isExpanded) => (
            <LongTermHrvTrendChart
              points={longTermProgress.points}
              height={240}
              fillContainer={isExpanded}
            />
          )}
        </ExpandableChartCard>
      )}

      {/* HRV Charts + Poincare + HR Zones */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ExpandableChartCard
          title="RMSSD, SDNN & pNN50 Trajectory"
          className="lg:col-span-2"
        >
          {(isExpanded) => (
            <HRVMetricsChart
              samples={samples}
              height={260}
              fillContainer={isExpanded}
            />
          )}
        </ExpandableChartCard>

        <ExpandableChartCard title="Poincaré Scatter">
          {(isExpanded) => <PoincarePlot samples={samples} fillContainer={isExpanded} />}
        </ExpandableChartCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <ExpandableChartCard
          title="Full Heart Rate Curve"
          className="lg:col-span-2"
        >
          {(isExpanded) => (
            <HeartRateChart
              samples={samples}
              maxHr={maxHr}
              showZones
              height={220}
              fillContainer={isExpanded}
            />
          )}
        </ExpandableChartCard>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="mb-4 flex items-baseline justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Heart Rate Zones
            </h3>
            <span className="font-mono text-xs text-slate-400 tabular-nums">Max {maxHr} bpm</span>
          </div>
          <div className="space-y-3">
            {zoneDistribution.map(({zone, count, pct}) => (
              <div key={zone.zone}>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Z{zone.zone} · {zone.name}
                  </span>
                  <span className="font-mono text-slate-500 tabular-nums dark:text-slate-400">
                    {pct.toFixed(0)}% ({count})
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full transition-all duration-200"
                    style={{width: `${pct}%`, backgroundColor: zone.colorHex}}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {session.alerts && session.alerts.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#111722]">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Triggered Alerts ({session.alerts.length})
            </h3>
            <span className="font-mono text-xs text-slate-400">Chronological log</span>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {session.alerts.map((ev) => (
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
                  {ev.detail} · {formatClockTime(ev.timestampMs)} ({formatDuration(ev.elapsedMs)})
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
