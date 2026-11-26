import React, {useMemo, useState} from 'react';
import {Activity, AlertCircle, CheckCircle2, HeartPulse, Info, ShieldAlert} from 'lucide-react';
import type {HRSession} from '../types/telemetry';
import {analyzeAndInterpretHrv} from '../utils/hrvInterpretation';
import {
  MAX_AGE_YEARS,
  MAX_MAX_HR_BPM,
  MIN_AGE_YEARS,
  MIN_MAX_HR_BPM,
  estimateMaxHrFromAge,
  loadSavedAge,
  saveUserAge,
} from '../utils/profile';
import {NumericSettingInput} from './NumericSettingInput';

interface HrvInterpretationCardProps {
  session: HRSession;
  allSessions: HRSession[];
  maxHr: number;
  ageYears?: number;
  onAgeChange?: (age: number) => void;
  onMaxHrChange?: (maxHr: number) => void;
}

export const HrvInterpretationCard: React.FC<HrvInterpretationCardProps> = ({
  session,
  allSessions,
  maxHr,
  ageYears: controlledAge,
  onAgeChange,
  onMaxHrChange,
}) => {
  const [internalAge, setInternalAge] = useState<number>(() => loadSavedAge());
  const ageYears = controlledAge ?? internalAge;

  const handleAgeChange = (val: number) => {
    const clamped = saveUserAge(val);
    if (onAgeChange) {
      onAgeChange(clamped);
    } else {
      setInternalAge(clamped);
    }
  };

  const interp = useMemo(
    () => analyzeAndInterpretHrv(session, allSessions, maxHr, ageYears),
    [session, allSessions, maxHr, ageYears],
  );

  const toneStyle = (() => {
    switch (interp.status) {
      case 'optimal-vagal':
        return {
          box: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100',
          accent: 'text-emerald-600 dark:text-emerald-400',
          Icon: CheckCircle2,
        };
      case 'sympathetic-strain':
      case 'parasympathetic-saturation':
        return {
          box: 'border-amber-500/35 bg-amber-500/10 text-amber-950 dark:text-amber-100',
          accent: 'text-amber-600 dark:text-amber-400',
          Icon: AlertCircle,
        };
      case 'exercise-withdrawal':
      case 'balanced':
        return {
          box: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-950 dark:text-cyan-100',
          accent: 'text-cyan-600 dark:text-cyan-400',
          Icon: Activity,
        };
      default:
        return {
          box: 'border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-100',
          accent: 'text-slate-500 dark:text-slate-400',
          Icon: Info,
        };
    }
  })();

  const StatusIcon = toneStyle.Icon;

  const contextLabel =
    interp.recordingContext === 'resting'
      ? 'Resting State'
      : interp.recordingContext === 'light-activity'
        ? 'Light Activity'
        : interp.recordingContext === 'exercise'
          ? 'Active Exercise'
          : 'Short Sample';

  const durationLabel =
    interp.metrics.durationAdequacy === 'standard'
      ? `Standard (${Math.floor(interp.metrics.durationSec / 60)}m ${interp.metrics.durationSec % 60}s)`
      : interp.metrics.durationAdequacy === 'short-term'
        ? `Short-Term (${interp.metrics.durationSec}s)`
        : interp.metrics.durationAdequacy === 'ultra-short'
          ? `Ultra-Short (${interp.metrics.durationSec}s)`
          : `${interp.metrics.durationSec}s`;

  const qualityLabel =
    interp.signalQuality === 'high'
      ? 'High Signal Fidelity'
      : interp.signalQuality === 'moderate'
        ? 'Moderate Signal Fidelity'
        : 'Limited Signal Fidelity';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/90 dark:bg-[#111722]">
      {/* Header */}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <HeartPulse className="h-4 w-4 text-rose-500" aria-hidden="true" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Clinical & Sports Science HRV Interpretation
            </h3>
          </div>
          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {contextLabel} · {durationLabel} · {qualityLabel} ({interp.metrics.nativeBleRrPct}% true RR)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          <label className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Age</span>
            <NumericSettingInput
              value={ageYears}
              min={MIN_AGE_YEARS}
              max={MAX_AGE_YEARS}
              onChangeValue={handleAgeChange}
              ariaLabel="User age in years for clinical HRV norms"
              className="min-h-[36px] w-14 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100"
            />
            <span className="font-mono text-[11px] text-slate-400">yrs</span>
          </label>

          {onMaxHrChange && (
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <label className="flex items-center gap-2">
                <span>Max HR</span>
                <NumericSettingInput
                  value={maxHr}
                  min={MIN_MAX_HR_BPM}
                  max={MAX_MAX_HR_BPM}
                  onChangeValue={onMaxHrChange}
                  ariaLabel="Maximum heart rate in BPM"
                  className="min-h-[36px] w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 tabular-nums focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-100"
                />
                <span className="font-mono text-[11px] text-slate-400">bpm</span>
              </label>
              <button
                type="button"
                onClick={() => onMaxHrChange(estimateMaxHrFromAge(ageYears))}
                title={`Estimate Max HR from age ${ageYears} (208 − 0.7 × age = ${estimateMaxHrFromAge(ageYears)} bpm)`}
                className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-[#0B0F17] dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Est.
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Primary Synthesis Banner */}
      <div className={`rounded-xl border p-4 ${toneStyle.box}`}>
        <div className="flex items-start gap-3">
          <StatusIcon className={`mt-0.5 h-5 w-5 shrink-0 ${toneStyle.accent}`} aria-hidden="true" />
          <div className="min-w-0">
            <div className={`text-xs font-semibold uppercase tracking-wider ${toneStyle.accent}`}>
              {interp.statusLabel}
            </div>
            <div className="mt-1 text-sm font-semibold">{interp.headline}</div>
            <p className="mt-1 text-xs leading-relaxed opacity-90">{interp.summary}</p>
          </div>
        </div>
      </div>

      {/* Signal / Methodological Caveat */}
      {interp.signalCaveat && (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-300">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
          <span>{interp.signalCaveat}</span>
        </div>
      )}

      {/* Advanced Scientific Metrics Strip */}
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B0F17]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Poincaré SD1 / SD2</div>
          <div className="mt-1 font-mono text-lg font-semibold text-cyan-600 tabular-nums dark:text-cyan-400">
            {interp.metrics.sd1Ms !== null ? interp.metrics.sd1Ms.toFixed(1) : '--'}
            <span className="mx-1 text-slate-400">/</span>
            <span className="text-amber-600 dark:text-amber-400">
              {interp.metrics.sd2Ms !== null ? interp.metrics.sd2Ms.toFixed(1) : '--'}
            </span>
            <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            SD2/SD1 ratio {interp.metrics.sd2Sd1Ratio !== null ? interp.metrics.sd2Sd1Ratio.toFixed(2) : '--'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B0F17]">
          <div className="text-xs text-slate-500 dark:text-slate-400">ln(RMSSD) & Readiness</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {interp.metrics.lnRmssd !== null ? interp.metrics.lnRmssd.toFixed(2) : '--'}
            <span className="ml-2 text-xs font-normal text-emerald-600 dark:text-emerald-400">
              {interp.metrics.plewsScore !== null ? `Score ${interp.metrics.plewsScore.toFixed(0)}` : ''}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            Norm ({interp.ageNorm.label}): {interp.ageNorm.lowMs}–{interp.ageNorm.highMs} ms
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B0F17]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Baevsky Stress Index</div>
          <div className="mt-1 font-mono text-lg font-semibold text-rose-600 tabular-nums dark:text-rose-400">
            {interp.metrics.baevskyStressIndex !== null ? interp.metrics.baevskyStressIndex : '--'}
            <span className="ml-2 text-xs font-normal text-slate-400">
              {interp.metrics.kubiosStressSqrt !== null ? `√SI ${interp.metrics.kubiosStressSqrt}` : ''}
            </span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            Resting norm 50–150 · Strain &gt; 220
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 dark:border-slate-800 dark:bg-[#0B0F17]">
          <div className="text-xs text-slate-500 dark:text-slate-400">Artifact-Screened RMSSD</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {interp.metrics.filteredRmssdMs !== null ? interp.metrics.filteredRmssdMs.toFixed(1) : '--'}
            <span className="ml-1 text-xs font-normal text-slate-400">ms</span>
          </div>
          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            {interp.metrics.artifactCount} outlier{interp.metrics.artifactCount === 1 ? '' : 's'} ({interp.metrics.artifactPct}%)
          </div>
        </div>
      </div>

      {/* Detailed Domain Breakdown */}
      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800/80">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
            Parasympathetic (Vagal) Tone
          </h4>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {interp.vagalNarrative}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800/80">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-400">
            Autonomic Balance & Strain
          </h4>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {interp.balanceNarrative}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-4 dark:border-slate-800/80">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
            Physiological Interpretation
          </h4>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
            {interp.actionableGuidance}
          </p>
        </div>
      </div>

      {/* Scientific References & Non-Diagnostic Notice */}
      <p className="mt-4 border-t border-slate-100 pt-3 text-[11px] leading-relaxed text-slate-400 dark:border-slate-800/80 dark:text-slate-500">
        Methodology: ESC/NASPE Task Force (1996), Shaffer &amp; Ginsberg (2017), Brennan et al. Poincaré SD1/SD2 (2001), Baevsky Stress Index (2008), and Plews et al. 7-day ln(RMSSD) SWC baseline (2013). For fitness and educational telemetry only—not a medical diagnosis or arrhythmia screening tool.
      </p>
    </section>
  );
};
