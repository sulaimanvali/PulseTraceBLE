import type {HRSession} from '../types/telemetry';
import {calculateHRVFromRR, summarizeSessionHRV} from './hrv';

export type RecordingContext = 'resting' | 'light-activity' | 'exercise' | 'insufficient';
export type SignalQualityGrade = 'high' | 'moderate' | 'limited';
export type AutonomicStatus =
  | 'optimal-vagal'
  | 'balanced'
  | 'sympathetic-strain'
  | 'exercise-withdrawal'
  | 'parasympathetic-saturation'
  | 'insufficient-data';

export interface ScientificHrvMetrics {
  sd1Ms: number | null;
  sd2Ms: number | null;
  sd2Sd1Ratio: number | null;
  lnRmssd: number | null;
  plewsScore: number | null;
  baevskyStressIndex: number | null;
  kubiosStressSqrt: number | null;
  filteredRmssdMs: number | null;
  filteredSdnnMs: number | null;
  artifactCount: number;
  artifactPct: number;
  nativeBleRrPct: number;
  durationSec: number;
  durationAdequacy: 'ultra-short' | 'short-term' | 'standard' | 'insufficient';
}

export interface AgeNormBand {
  label: string;
  lowMs: number;
  medianMs: number;
  highMs: number;
}

export interface LongitudinalBaseline {
  activeDays: number;
  meanLnRmssd: number | null;
  sdLnRmssd: number | null;
  swcLowRmssdMs: number | null;
  swcHighRmssdMs: number | null;
  position: 'above-swc' | 'within-swc' | 'below-swc' | 'insufficient';
}

export interface HrvMedicalInterpretation {
  status: AutonomicStatus;
  statusLabel: string;
  recordingContext: RecordingContext;
  signalQuality: SignalQualityGrade;
  headline: string;
  summary: string;
  vagalNarrative: string;
  balanceNarrative: string;
  actionableGuidance: string;
  signalCaveat: string | null;
  ageNorm: AgeNormBand;
  metrics: ScientificHrvMetrics;
  baseline: LongitudinalBaseline;
}

export function getAgeAdjustedRmssdNorm(ageYears: number): AgeNormBand {
  const age = Math.max(18, Math.min(90, Math.round(ageYears)));
  if (age < 30) return {label: '18–29 yrs', lowMs: 28, medianMs: 43, highMs: 75};
  if (age < 40) return {label: '30–39 yrs', lowMs: 23, medianMs: 35, highMs: 62};
  if (age < 50) return {label: '40–49 yrs', lowMs: 18, medianMs: 29, highMs: 52};
  if (age < 60) return {label: '50–59 yrs', lowMs: 14, medianMs: 24, highMs: 44};
  return {label: '60+ yrs', lowMs: 11, medianMs: 20, highMs: 38};
}

function medianOf(arr: number[]): number {
  const sorted = [...arr].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function filterEctopicAndArtifacts(rrIntervals: number[]): {
  cleanRr: number[];
  artifactCount: number;
} {
  if (rrIntervals.length < 5) {
    return {cleanRr: rrIntervals, artifactCount: 0};
  }
  const cleanRr: number[] = [];
  let artifactCount = 0;

  for (let i = 0; i < rrIntervals.length; i++) {
    const start = Math.max(0, i - 2);
    const end = Math.min(rrIntervals.length, i + 3);
    const windowSlice = rrIntervals.slice(start, end);
    const localMed = medianOf(windowSlice);
    const relDiff = Math.abs(rrIntervals[i] - localMed) / Math.max(1, localMed);

    if (relDiff > 0.25) {
      artifactCount++;
    } else {
      cleanRr.push(rrIntervals[i]);
    }
  }

  return {cleanRr, artifactCount};
}

function computePoincareAndStress(rrIntervals: number[]) {
  const valid = rrIntervals.filter((v) => Number.isFinite(v) && v >= 240 && v <= 2500);
  const n = valid.length;
  if (n < 3) {
    return {
      sd1Ms: null,
      sd2Ms: null,
      sd2Sd1Ratio: null,
      baevskyStressIndex: null,
      kubiosStressSqrt: null,
    };
  }

  const base = calculateHRVFromRR(valid);
  const sdnn = base.sdnnMs ?? 0;

  // Successive differences for SDSD -> SD1 & SD2 (Brennan et al., 2001)
  const diffs: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    diffs.push(valid[i + 1] - valid[i]);
  }
  const meanDiff = diffs.reduce((acc, d) => acc + d, 0) / diffs.length;
  const sdsdSq =
    diffs.reduce((acc, d) => acc + (d - meanDiff) * (d - meanDiff), 0) /
    Math.max(1, diffs.length - 1);

  const sd1 = Math.sqrt(Math.max(0, 0.5 * sdsdSq));
  const sd2 = Math.sqrt(Math.max(0, 2 * sdnn * sdnn - 0.5 * sdsdSq));
  const sd2Sd1Ratio = sd1 > 0.1 ? sd2 / sd1 : null;

  // Baevsky Stress Index (50 ms histogram binning)
  const binCounts = new Map<number, number>();
  let minRr = Infinity;
  let maxRr = -Infinity;
  for (const rr of valid) {
    if (rr < minRr) minRr = rr;
    if (rr > maxRr) maxRr = rr;
    const bin = Math.floor(rr / 50) * 50;
    binCounts.set(bin, (binCounts.get(bin) ?? 0) + 1);
  }

  let modalBin = 800;
  let maxBinCount = 0;
  for (const [bin, count] of binCounts.entries()) {
    if (count > maxBinCount) {
      maxBinCount = count;
      modalBin = bin;
    }
  }

  const moSec = (modalBin + 25) / 1000;
  const amoPct = (maxBinCount / n) * 100;
  const mxdmnSec = Math.max(0.02, (maxRr - minRr) / 1000);
  const si = amoPct / (2 * moSec * mxdmnSec);

  return {
    sd1Ms: Number(sd1.toFixed(1)),
    sd2Ms: Number(sd2.toFixed(1)),
    sd2Sd1Ratio: sd2Sd1Ratio !== null ? Number(sd2Sd1Ratio.toFixed(2)) : null,
    baevskyStressIndex: Number(si.toFixed(0)),
    kubiosStressSqrt: Number(Math.sqrt(si).toFixed(1)),
  };
}

function computeLongitudinalBaseline(
  allSessions: HRSession[],
  currentSession: HRSession,
  currentRmssdMs: number | null,
): LongitudinalBaseline {
  const sevenDaysAgo = Date.now() - 7 * 86400000;
  const dailyLn = new Map<string, number[]>();

  for (const s of allSessions) {
    if (s.startedAtMs < sevenDaysAgo || s.samples.length < 5) continue;
    const summ = summarizeSessionHRV(s.samples);
    if (summ.rmssdMs === null || summ.rmssdMs <= 0) continue;
    const d = new Date(s.startedAtMs);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const arr = dailyLn.get(key) ?? [];
    arr.push(Math.log(summ.rmssdMs));
    dailyLn.set(key, arr);
  }

  const dayMeans: number[] = [];
  for (const vals of dailyLn.values()) {
    dayMeans.push(vals.reduce((a, b) => a + b, 0) / vals.length);
  }

  if (dayMeans.length < 2) {
    return {
      activeDays: dayMeans.length,
      meanLnRmssd: currentRmssdMs && currentRmssdMs > 0 ? Number(Math.log(currentRmssdMs).toFixed(2)) : null,
      sdLnRmssd: null,
      swcLowRmssdMs: null,
      swcHighRmssdMs: null,
      position: 'insufficient',
    };
  }

  const meanLn = dayMeans.reduce((a, b) => a + b, 0) / dayMeans.length;
  const variance =
    dayMeans.reduce((acc, v) => acc + (v - meanLn) * (v - meanLn), 0) /
    Math.max(1, dayMeans.length - 1);
  const sdLn = Math.max(0.08, Math.sqrt(variance));
  // Smallest Worthwhile Change = 0.5 * SD (Plews et al., 2013)
  const swc = 0.5 * sdLn;
  const swcLowRmssdMs = Number(Math.exp(meanLn - swc).toFixed(1));
  const swcHighRmssdMs = Number(Math.exp(meanLn + swc).toFixed(1));

  let position: LongitudinalBaseline['position'] = 'insufficient';
  const curSummary = summarizeSessionHRV(currentSession.samples);
  const effectiveRmssd = currentRmssdMs ?? curSummary.rmssdMs;
  if (effectiveRmssd && effectiveRmssd > 0) {
    const curLn = Math.log(effectiveRmssd);
    if (curLn > meanLn + swc) position = 'above-swc';
    else if (curLn < meanLn - swc) position = 'below-swc';
    else position = 'within-swc';
  }

  return {
    activeDays: dayMeans.length,
    meanLnRmssd: Number(meanLn.toFixed(2)),
    sdLnRmssd: Number(sdLn.toFixed(2)),
    swcLowRmssdMs,
    swcHighRmssdMs,
    position,
  };
}

export function analyzeAndInterpretHrv(
  session: HRSession,
  allSessions: HRSession[],
  maxHr: number,
  ageYears = 35,
): HrvMedicalInterpretation {
  const samples = session.samples;
  const summary = summarizeSessionHRV(samples);
  const ageNorm = getAgeAdjustedRmssdNorm(ageYears);

  const allRr: number[] = [];
  let trueRrCount = 0;
  for (const s of samples) {
    for (const rr of s.rrIntervalsMs) {
      allRr.push(rr);
      if (s.rrSource === 'ble-rr' || s.rrSource === 'simulated-rr') {
        trueRrCount++;
      }
    }
  }

  const durationSec =
    samples.length > 0 ? Math.round(samples[samples.length - 1].elapsedMs / 1000) : 0;
  const durationAdequacy: ScientificHrvMetrics['durationAdequacy'] =
    samples.length < 10 || durationSec < 30
      ? 'insufficient'
      : durationSec < 60
        ? 'ultra-short'
        : durationSec < 300
          ? 'short-term'
          : 'standard';

  const {cleanRr, artifactCount} = filterEctopicAndArtifacts(allRr);
  const artifactPct = allRr.length > 0 ? Number(((artifactCount / allRr.length) * 100).toFixed(1)) : 0;
  const nativeBleRrPct = allRr.length > 0 ? Number(((trueRrCount / allRr.length) * 100).toFixed(0)) : 0;

  const filteredHrv = calculateHRVFromRR(cleanRr);
  const poincareStress = computePoincareAndStress(cleanRr.length >= 3 ? cleanRr : allRr);

  const effectiveRmssd = filteredHrv.rmssdMs ?? summary.rmssdMs;
  const effectiveSdnn = filteredHrv.sdnnMs ?? summary.sdnnMs;
  const lnRmssd =
    effectiveRmssd !== null && effectiveRmssd > 0
      ? Number(Math.log(effectiveRmssd).toFixed(2))
      : null;
  const plewsScore = lnRmssd !== null ? Number((lnRmssd * 20).toFixed(1)) : null;

  const metrics: ScientificHrvMetrics = {
    ...poincareStress,
    lnRmssd,
    plewsScore,
    filteredRmssdMs: filteredHrv.rmssdMs,
    filteredSdnnMs: filteredHrv.sdnnMs,
    artifactCount,
    artifactPct,
    nativeBleRrPct,
    durationSec,
    durationAdequacy,
  };

  const baseline = computeLongitudinalBaseline(allSessions, session, effectiveRmssd);

  const meanBpm = summary.meanBpm ?? 0;
  const hrPctMax = maxHr > 0 ? (meanBpm / maxHr) * 100 : 0;
  const recordingContext: RecordingContext =
    samples.length < 10
      ? 'insufficient'
      : hrPctMax >= 65 || meanBpm >= 115
        ? 'exercise'
        : hrPctMax >= 55 || meanBpm >= 90
          ? 'light-activity'
          : 'resting';

  const signalQuality: SignalQualityGrade =
    nativeBleRrPct < 50 || durationAdequacy === 'insufficient' || artifactPct > 10
      ? 'limited'
      : artifactPct > 3 || durationAdequacy === 'ultra-short'
        ? 'moderate'
        : 'high';

  let signalCaveat: string | null = null;
  if (allRr.length === 0 && samples.length > 0) {
    signalCaveat =
      'The connected BLE sensor only transmitted heart rate (BPM) without raw GATT 0x2A37 RR intervals. Derived 60,000/HR intervals were intentionally not fabricated, so HRV metrics require a chest strap or sensor broadcasting raw RR.';
  } else if (nativeBleRrPct < 50 && samples.length > 0) {
    signalCaveat =
      'Most intervals in this recording were derived from BPM (60,000/HR) rather than raw GATT 0x2A37 RR packets, which smooths out beat-to-beat variability. Ideally use a heart rate chest strap that broadcasts raw RR intervals for better HRV accuracy.';
  } else if (durationAdequacy === 'insufficient') {
    signalCaveat =
      'Recording is under 30 seconds. Peer-reviewed guidelines (Munoz et al., 2015; ESC/NASPE Task Force) require at least 60 seconds for valid ultra-short RMSSD and 5 minutes for standardized SDNN.';
  } else if (durationAdequacy === 'ultra-short') {
    signalCaveat =
      'Ultra-short recording (30–59 s): interpret RMSSD cautiously; aim for ≥ 60 s seated/supine rest for higher test–retest repeatability.';
  } else if (artifactPct > 5) {
    signalCaveat = `${artifactPct}% of RR intervals deviated > 25% from local median (motion/contact noise or ectopic beats). Artifact-filtered metrics are reported above.`;
  }

  if (effectiveRmssd === null || effectiveSdnn === null || recordingContext === 'insufficient') {
    return {
      status: 'insufficient-data',
      statusLabel: 'Insufficient Recording Length',
      recordingContext,
      signalQuality,
      headline: 'Record at least 30–60 seconds of steady beats for clinical HRV interpretation',
      summary:
        'Heart rate variability metrics require an adequate sample of consecutive NN intervals to separate respiratory sinus arrhythmia from noise.',
      vagalNarrative: 'Awaiting ≥ 10 consecutive samples and 30–60 seconds of beat-to-beat data.',
      balanceNarrative: 'Poincaré SD1/SD2 geometry and Baevsky Stress Index stabilize after 60 seconds.',
      actionableGuidance:
        'Keep your Garmin watch or chest strap snug at seated rest for 1–5 minutes to establish an accurate vagal baseline.',
      signalCaveat,
      ageNorm,
      metrics,
      baseline,
    };
  }

  // Case 1: Active Exercise Recording
  if (recordingContext === 'exercise') {
    return {
      status: 'exercise-withdrawal',
      statusLabel: 'Normal Exercise Vagal Withdrawal',
      recordingContext,
      signalQuality,
      headline: 'Physiological parasympathetic withdrawal during cardiovascular exertion',
      summary: `Mean HR of ${meanBpm.toFixed(0)} bpm (${hrPctMax.toFixed(0)}% HRmax) reflects active exercise. Suppression of RMSSD (${effectiveRmssd.toFixed(1)} ms) and elevated Baevsky Stress Index (${metrics.baevskyStressIndex ?? '--'}) are expected autonomic responses to sustain cardiac output, not low recovery.`,
      vagalNarrative: `Exercise suppresses vagal efferent firing (SD1 ${metrics.sd1Ms ?? '--'} ms, pNN50 ${summary.pnn50Pct ?? '--'}%) so sympathetic drive can elevate heart rate and contractility.`,
      balanceNarrative: `SDNN (${effectiveSdnn.toFixed(1)} ms) and SD2/SD1 ratio (${metrics.sd2Sd1Ratio ?? '--'}) primarily reflect heart-rate drift across changing intensity rather than resting autonomic balance.`,
      actionableGuidance:
        'Compare post-exercise HR recovery (drop in the first 60s after stopping) and take a separate 1–5 min morning resting reading to evaluate recovery readiness.',
      signalCaveat,
      ageNorm,
      metrics,
      baseline,
    };
  }

  // Case 2: Resting or Light Recovery Recording
  const si = metrics.baevskyStressIndex ?? 100;
  const ratio = metrics.sd2Sd1Ratio ?? 2.0;

  let status: AutonomicStatus = 'balanced';
  let statusLabel = 'Balanced Autonomic Tone';
  let headline = 'Autonomic regulation within expected physiological range';
  let actionableGuidance =
    'Autonomic recovery appears steady. Proceed with planned aerobic or moderate-to-high intensity training while tracking morning trends.';

  if (
    baseline.position === 'above-swc' &&
    effectiveRmssd > ageNorm.highMs * 1.15 &&
    meanBpm < 55
  ) {
    status = 'parasympathetic-saturation';
    statusLabel = 'Elevated Vagal Tone / Saturation Watch';
    headline = 'Unusually high RMSSD above your 7-day Smallest Worthwhile Change';
    actionableGuidance =
      'Very high RMSSD paired with very low resting HR can indicate strong aerobic adaptation—or parasympathetic saturation during heavy training blocks (Plews et al., 2013). Cross-check with subjective fatigue before peak intensity.';
  } else if (
    effectiveRmssd >= ageNorm.medianMs &&
    si <= 150 &&
    baseline.position !== 'below-swc'
  ) {
    status = 'optimal-vagal';
    statusLabel = 'High Parasympathetic Readiness';
    headline = `Strong vagal modulation (${effectiveRmssd.toFixed(1)} ms RMSSD) with low autonomic stress`;
    actionableGuidance =
      'Parasympathetic nervous system tone is robust and sympathetic strain is low (Baevsky SI ≤ 150). Cardiovascular system is well primed for demanding training.';
  } else if (
    effectiveRmssd < ageNorm.lowMs ||
    si > 220 ||
    baseline.position === 'below-swc'
  ) {
    status = 'sympathetic-strain';
    statusLabel = 'Elevated Sympathetic Strain';
    headline = 'Reduced vagal modulation relative to reference norms or 7-day baseline';
    actionableGuidance =
      'Lower beat-to-beat variability and/or elevated Stress Index suggest incomplete recovery, acute sleep debt, dehydration, or immune/mental load. Favor Zone 1–2 aerobic recovery and sleep prioritization.';
  }

  const normPositionText =
    effectiveRmssd >= ageNorm.highMs
      ? `above the typical ${ageNorm.label} resting range (${ageNorm.lowMs}–${ageNorm.highMs} ms)`
      : effectiveRmssd >= ageNorm.lowMs
        ? `within the typical ${ageNorm.label} resting range (${ageNorm.lowMs}–${ageNorm.highMs} ms, median ${ageNorm.medianMs} ms)`
        : `below the typical ${ageNorm.label} resting range (${ageNorm.lowMs}–${ageNorm.highMs} ms)`;

  const swcText =
    baseline.position !== 'insufficient' && baseline.swcLowRmssdMs !== null && baseline.swcHighRmssdMs !== null
      ? ` Relative to your ${baseline.activeDays}-day baseline (SWC band ${baseline.swcLowRmssdMs}–${baseline.swcHighRmssdMs} ms), this session sits ${
          baseline.position === 'above-swc'
            ? 'above your positive threshold'
            : baseline.position === 'below-swc'
              ? 'below your normal recovery band'
              : 'inside your stable baseline band'
        }.`
      : '';

  const summaryText = `Artifact-screened RMSSD is ${effectiveRmssd.toFixed(1)} ms (ln(RMSSD) ${lnRmssd?.toFixed(2) ?? '--'}), sitting ${normPositionText}.${swcText}`;

  const vagalNarrative = `Beat-to-beat vagal markers show RMSSD ${effectiveRmssd.toFixed(1)} ms, Poincaré SD1 ${metrics.sd1Ms ?? '--'} ms, and pNN50 ${summary.pnn50Pct !== null ? summary.pnn50Pct.toFixed(1) : '--'}%—reflecting rapid respiratory sinus arrhythmia mediated by the vagus nerve.`;

  const siZone =
    si <= 150
      ? 'normal resting autonomic balance (50–150)'
      : si <= 300
        ? 'mild-to-moderate sympathetic activation (150–300)'
        : 'high sympathetic nervous system predominance (> 300)';

  const balanceNarrative = `Total variability SDNN is ${effectiveSdnn.toFixed(1)} ms (SD2 ${metrics.sd2Ms ?? '--'} ms, SD2/SD1 ratio ${ratio.toFixed(2)}). Baevsky Stress Index is ${si} (√SI ${metrics.kubiosStressSqrt ?? '--'}), consistent with ${siZone}.`;

  return {
    status,
    statusLabel,
    recordingContext,
    signalQuality,
    headline,
    summary: summaryText,
    vagalNarrative,
    balanceNarrative,
    actionableGuidance,
    signalCaveat,
    ageNorm,
    metrics,
    baseline,
  };
}
