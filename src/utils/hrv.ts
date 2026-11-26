import type {HRSession, HRSample, HRVSummary, HeartRateZone} from '../types/telemetry';

export interface ParsedHeartRatePacket {
  bpm: number;
  rrIntervalsMs: number[];
  rawRrTicks: number[];
  sensorContact: 'detected' | 'not-detected' | 'unsupported';
  energyExpendedKj?: number;
}

/**
 * Parses a Bluetooth SIG Heart Rate Measurement (0x2A37) GATT DataView packet.
 * Standard spec:
 *  - Byte 0: Flags
 *    - Bit 0: 0 = UINT8 HR, 1 = UINT16 HR
 *    - Bits 1-2: Sensor Contact Status
 *    - Bit 3: Energy Expended Present
 *    - Bit 4: RR-Interval Present (each UINT16 in units of 1/1024 seconds)
 */
export function parseHeartRateMeasurement(dataView: DataView): ParsedHeartRatePacket {
  if (dataView.byteLength < 2) {
    throw new Error('Malformed Heart Rate Measurement packet (< 2 bytes)');
  }

  const flags = dataView.getUint8(0);
  const hr16Bit = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contactDetected = (flags & 0x02) !== 0;
  const energyPresent = (flags & 0x08) !== 0;
  const rrPresent = (flags & 0x10) !== 0;

  let offset = 1;
  let bpm = 0;

  if (hr16Bit) {
    if (offset + 2 <= dataView.byteLength) {
      bpm = dataView.getUint16(offset, true);
      offset += 2;
    }
  } else {
    bpm = dataView.getUint8(offset);
    offset += 1;
  }

  let energyExpendedKj: number | undefined;
  if (energyPresent && offset + 2 <= dataView.byteLength) {
    energyExpendedKj = dataView.getUint16(offset, true);
    offset += 2;
  }

  const rrIntervalsMs: number[] = [];
  const rawRrTicks: number[] = [];
  if (rrPresent) {
    while (offset + 1 < dataView.byteLength) {
      const rawRr = dataView.getUint16(offset, true);
      offset += 2;
      if (rawRr > 0) {
        rawRrTicks.push(rawRr);
        const ms = Number(((rawRr / 1024) * 1000).toFixed(2));
        rrIntervalsMs.push(ms);
      }
    }
  }

  const sensorContact: ParsedHeartRatePacket['sensorContact'] = !contactSupported
    ? 'unsupported'
    : contactDetected
      ? 'detected'
      : 'not-detected';

  return {
    bpm,
    rrIntervalsMs,
    rawRrTicks,
    sensorContact,
    energyExpendedKj,
  };
}

export interface ComputedWindowHRV {
  rmssdMs: number | null;
  sdnnMs: number | null;
  pnn50Pct: number | null;
  meanRrMs: number | null;
}

/**
 * Computes time-domain HRV metrics (RMSSD, SDNN, pNN50, Mean RR) from a sequence
 * of NN/RR intervals in milliseconds.
 */
export function calculateHRVFromRR(rrIntervalsMs: number[]): ComputedWindowHRV {
  const valid = rrIntervalsMs.filter((v) => Number.isFinite(v) && v >= 240 && v <= 2500);
  const n = valid.length;

  if (n === 0) {
    return {rmssdMs: null, sdnnMs: null, pnn50Pct: null, meanRrMs: null};
  }

  const sum = valid.reduce((acc, v) => acc + v, 0);
  const mean = sum / n;

  if (n < 2) {
    return {
      rmssdMs: null,
      sdnnMs: null,
      pnn50Pct: null,
      meanRrMs: Number(mean.toFixed(1)),
    };
  }

  // SDNN (sample standard deviation, N - 1)
  let sqMeanDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const diff = valid[i] - mean;
    sqMeanDiffSum += diff * diff;
  }
  const sdnn = Math.sqrt(sqMeanDiffSum / (n - 1));

  // RMSSD & pNN50 (successive differences)
  let sqSuccDiffSum = 0;
  let nn50Count = 0;
  const diffCount = n - 1;
  for (let i = 0; i < diffCount; i++) {
    const d = valid[i + 1] - valid[i];
    sqSuccDiffSum += d * d;
    if (Math.abs(d) > 50) {
      nn50Count++;
    }
  }
  const rmssd = Math.sqrt(sqSuccDiffSum / diffCount);
  const pnn50 = (nn50Count / diffCount) * 100;

  return {
    rmssdMs: Number(rmssd.toFixed(2)),
    sdnnMs: Number(sdnn.toFixed(2)),
    pnn50Pct: Number(pnn50.toFixed(1)),
    meanRrMs: Number(mean.toFixed(1)),
  };
}

export function summarizeSessionHRV(samples: HRSample[]): HRVSummary {
  if (samples.length === 0) {
    return {
      rmssdMs: null,
      sdnnMs: null,
      pnn50Pct: null,
      meanRrMs: null,
      meanBpm: null,
      minBpm: null,
      maxBpm: null,
      totalRrCount: 0,
      bleRrCount: 0,
    };
  }

  const allRr: number[] = [];
  let bleRrCount = 0;
  let sumBpm = 0;
  let minBpm = Infinity;
  let maxBpm = -Infinity;

  for (const s of samples) {
    sumBpm += s.bpm;
    if (s.bpm < minBpm) minBpm = s.bpm;
    if (s.bpm > maxBpm) maxBpm = s.bpm;
    for (const rr of s.rrIntervalsMs) {
      allRr.push(rr);
      if (s.rrSource === 'ble-rr') bleRrCount++;
    }
  }

  const hrv = calculateHRVFromRR(allRr);

  return {
    ...hrv,
    meanBpm: Number((sumBpm / samples.length).toFixed(1)),
    minBpm,
    maxBpm,
    totalRrCount: allRr.length,
    bleRrCount,
  };
}

export const HR_ZONES: HeartRateZone[] = [
  {
    zone: 1,
    name: 'Recovery',
    minPct: 0,
    maxPct: 60,
    colorHex: '#64748B',
    bgClass: 'bg-slate-500/15',
    textClass: 'text-slate-500 dark:text-slate-400',
  },
  {
    zone: 2,
    name: 'Aerobic Base',
    minPct: 60,
    maxPct: 70,
    colorHex: '#0EA5E9',
    bgClass: 'bg-sky-500/15',
    textClass: 'text-sky-600 dark:text-sky-400',
  },
  {
    zone: 3,
    name: 'Tempo',
    minPct: 70,
    maxPct: 80,
    colorHex: '#10B981',
    bgClass: 'bg-emerald-500/15',
    textClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    zone: 4,
    name: 'Threshold',
    minPct: 80,
    maxPct: 90,
    colorHex: '#F59E0B',
    bgClass: 'bg-amber-500/15',
    textClass: 'text-amber-600 dark:text-amber-400',
  },
  {
    zone: 5,
    name: 'VO2 Max',
    minPct: 90,
    maxPct: 120,
    colorHex: '#F43F5E',
    bgClass: 'bg-rose-500/15',
    textClass: 'text-rose-600 dark:text-rose-400',
  },
];

export function getHeartRateZone(bpm: number, maxHr: number): HeartRateZone {
  const safeMax = Math.max(120, maxHr);
  const pct = (bpm / safeMax) * 100;
  for (let i = HR_ZONES.length - 1; i >= 0; i--) {
    if (pct >= HR_ZONES[i].minPct) {
      return HR_ZONES[i];
    }
  }
  return HR_ZONES[0];
}

export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatClockTime(tsMs: number): string {
  const d = new Date(tsMs);
  return d.toLocaleTimeString([], {hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit'});
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateSessionCsv(session: HRSession): string {
  const header = [
    'sample_index',
    'timestamp_iso',
    'elapsed_sec',
    'heart_rate_bpm',
    'rr_intervals_ms',
    'primary_rr_ms',
    'rmssd_ms',
    'sdnn_ms',
    'pnn50_pct',
    'rr_source',
    'sensor_contact',
    'energy_expended_kj',
    'raw_rr_ticks_1024hz',
  ].join(',');

  const rows = session.samples.map((s) =>
    [
      s.sampleIndex,
      escapeCsvCell(s.timestampIso),
      (s.elapsedMs / 1000).toFixed(3),
      s.bpm,
      escapeCsvCell(s.rrIntervalsMs.join(';')),
      s.primaryRrMs !== null ? s.primaryRrMs.toFixed(2) : '',
      s.rmssdMs !== null ? s.rmssdMs.toFixed(2) : '',
      s.sdnnMs !== null ? s.sdnnMs.toFixed(2) : '',
      s.pnn50Pct !== null ? s.pnn50Pct.toFixed(1) : '',
      s.rrSource,
      s.sensorContact,
      s.energyExpendedKj ?? '',
      escapeCsvCell((s.rawRrTicks ?? []).join(';')),
    ].join(','),
  );

  return [header, ...rows].join('\n');
}

export function generateRrOnlyCsv(session: HRSession): string {
  const lines = ['rr_interval_ms'];
  for (const s of session.samples) {
    for (const rr of s.rrIntervalsMs) {
      lines.push(rr.toFixed(2));
    }
  }
  return lines.join('\n');
}

export function downloadTextFile(filename: string, content: string, mimeType = 'text/csv;charset=utf-8;'): void {
  const blob = new Blob([content], {type: mimeType});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildCsvFilename(session: HRSession, suffix = 'telemetry'): string {
  const d = new Date(session.startedAtMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const slug = session.deviceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  return `pulsetrace_${slug || 'sensor'}_${stamp}_${suffix}.csv`;
}

export interface DailyRecoveryPoint {
  dateKey: string;
  shortLabel: string;
  fullLabel: string;
  restingHrBpm: number | null;
  avgRmssdMs: number | null;
  sessionCount: number;
  sampleCount: number;
}

export interface SevenDayRecoverySummary {
  days: DailyRecoveryPoint[];
  activeDaysCount: number;
  baselineRestingHrBpm: number | null;
  baselineAvgRmssdMs: number | null;
  latestRestingHrBpm: number | null;
  latestAvgRmssdMs: number | null;
  restingHrDeltaBpm: number | null;
  rmssdDeltaMs: number | null;
}

function getLocalDateKey(tsMs: number): string {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function calculateSevenDayRecoveryTrend(
  sessions: HRSession[],
  referenceNowMs = Date.now(),
): SevenDayRecoverySummary {
  const dayMap = new Map<string, HRSession[]>();
  for (const s of sessions) {
    if (!s.samples || s.samples.length === 0) continue;
    const key = getLocalDateKey(s.startedAtMs);
    const list = dayMap.get(key) ?? [];
    list.push(s);
    dayMap.set(key, list);
  }

  const refDate = new Date(referenceNowMs);
  refDate.setHours(12, 0, 0, 0);

  const days: DailyRecoveryPoint[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(refDate.getTime() - offset * 86400000);
    const key = getLocalDateKey(d.getTime());
    const daySessions = dayMap.get(key) ?? [];

    const bpms: number[] = [];
    const rmssds: number[] = [];
    let sampleCount = 0;

    for (const sess of daySessions) {
      sampleCount += sess.samples.length;
      for (const sample of sess.samples) {
        if (sample.bpm > 0) bpms.push(sample.bpm);
        if (sample.rmssdMs !== null && Number.isFinite(sample.rmssdMs)) {
          rmssds.push(sample.rmssdMs);
        }
      }
      if (rmssds.length === 0 && sess.samples.length >= 2) {
        const fallback = summarizeSessionHRV(sess.samples).rmssdMs;
        if (fallback !== null) rmssds.push(fallback);
      }
    }

    let restingHrBpm: number | null = null;
    if (bpms.length > 0) {
      bpms.sort((a, b) => a - b);
      const lowSliceCount = Math.max(1, Math.ceil(bpms.length * 0.1));
      const lowSum = bpms.slice(0, lowSliceCount).reduce((acc, v) => acc + v, 0);
      restingHrBpm = Number((lowSum / lowSliceCount).toFixed(1));
    }

    let avgRmssdMs: number | null = null;
    if (rmssds.length > 0) {
      const rmssdSum = rmssds.reduce((acc, v) => acc + v, 0);
      avgRmssdMs = Number((rmssdSum / rmssds.length).toFixed(1));
    }

    const weekday = d.toLocaleDateString(undefined, {weekday: 'short'});
    const monthDay = d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});

    days.push({
      dateKey: key,
      shortLabel: offset === 0 ? 'Today' : weekday,
      fullLabel: offset === 0 ? `Today (${monthDay})` : `${weekday}, ${monthDay}`,
      restingHrBpm,
      avgRmssdMs,
      sessionCount: daySessions.length,
      sampleCount,
    });
  }

  const daysWithHr = days.filter((d) => d.restingHrBpm !== null);
  const daysWithRmssd = days.filter((d) => d.avgRmssdMs !== null);
  const activeDaysCount = days.filter((d) => d.sessionCount > 0).length;

  const baselineRestingHrBpm =
    daysWithHr.length > 0
      ? Number(
          (
            daysWithHr.reduce((acc, d) => acc + (d.restingHrBpm as number), 0) /
            daysWithHr.length
          ).toFixed(1),
        )
      : null;

  const baselineAvgRmssdMs =
    daysWithRmssd.length > 0
      ? Number(
          (
            daysWithRmssd.reduce((acc, d) => acc + (d.avgRmssdMs as number), 0) /
            daysWithRmssd.length
          ).toFixed(1),
        )
      : null;

  const latestRestingHrBpm =
    daysWithHr.length > 0 ? daysWithHr[daysWithHr.length - 1].restingHrBpm : null;
  const latestAvgRmssdMs =
    daysWithRmssd.length > 0 ? daysWithRmssd[daysWithRmssd.length - 1].avgRmssdMs : null;

  const restingHrDeltaBpm =
    latestRestingHrBpm !== null && baselineRestingHrBpm !== null && daysWithHr.length > 1
      ? Number((latestRestingHrBpm - baselineRestingHrBpm).toFixed(1))
      : null;

  const rmssdDeltaMs =
    latestAvgRmssdMs !== null && baselineAvgRmssdMs !== null && daysWithRmssd.length > 1
      ? Number((latestAvgRmssdMs - baselineAvgRmssdMs).toFixed(1))
      : null;

  return {
    days,
    activeDaysCount,
    baselineRestingHrBpm,
    baselineAvgRmssdMs,
    latestRestingHrBpm,
    latestAvgRmssdMs,
    restingHrDeltaBpm,
    rmssdDeltaMs,
  };
}

export interface SessionHrvTrendPoint {
  sessionId: string;
  title: string;
  deviceName: string;
  startedAtMs: number;
  shortDateLabel: string;
  fullDateLabel: string;
  rmssdMs: number | null;
  sdnnMs: number | null;
  meanBpm: number | null;
  sampleCount: number;
  durationMs: number;
  isSelected: boolean;
}

export interface LongTermHrvProgressSummary {
  points: SessionHrvTrendPoint[];
  avgRmssdMs: number | null;
  avgSdnnMs: number | null;
  latestRmssdMs: number | null;
  latestSdnnMs: number | null;
  rmssdChangeMs: number | null;
  sdnnChangeMs: number | null;
}

export function calculateLongTermHrvProgress(
  sessions: HRSession[],
  selectedSessionId?: string | null,
): LongTermHrvProgressSummary {
  const uniqueMap = new Map<string, HRSession>();
  for (const s of sessions) {
    if (!s.samples || s.samples.length === 0) continue;
    if (!uniqueMap.has(s.id)) {
      uniqueMap.set(s.id, s);
    }
  }

  const ordered = Array.from(uniqueMap.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);
  const points: SessionHrvTrendPoint[] = [];

  for (const sess of ordered) {
    const summary = summarizeSessionHRV(sess.samples);
    if (summary.rmssdMs === null && summary.sdnnMs === null) continue;

    const d = new Date(sess.startedAtMs);
    const shortDateLabel = d.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
    const datePart = d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const timePart = d.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const lastSample = sess.samples[sess.samples.length - 1];
    points.push({
      sessionId: sess.id,
      title: sess.title,
      deviceName: sess.deviceName,
      startedAtMs: sess.startedAtMs,
      shortDateLabel,
      fullDateLabel: `${datePart} · ${timePart}`,
      rmssdMs: summary.rmssdMs !== null ? Number(summary.rmssdMs.toFixed(1)) : null,
      sdnnMs: summary.sdnnMs !== null ? Number(summary.sdnnMs.toFixed(1)) : null,
      meanBpm: summary.meanBpm,
      sampleCount: sess.samples.length,
      durationMs: lastSample ? lastSample.elapsedMs : 0,
      isSelected: Boolean(selectedSessionId && sess.id === selectedSessionId),
    });
  }

  const rmssdValues = points.map((p) => p.rmssdMs).filter((v): v is number => v !== null);
  const sdnnValues = points.map((p) => p.sdnnMs).filter((v): v is number => v !== null);

  const avgRmssdMs =
    rmssdValues.length > 0
      ? Number((rmssdValues.reduce((acc, v) => acc + v, 0) / rmssdValues.length).toFixed(1))
      : null;
  const avgSdnnMs =
    sdnnValues.length > 0
      ? Number((sdnnValues.reduce((acc, v) => acc + v, 0) / sdnnValues.length).toFixed(1))
      : null;

  const latestRmssdMs = rmssdValues.length > 0 ? rmssdValues[rmssdValues.length - 1] : null;
  const latestSdnnMs = sdnnValues.length > 0 ? sdnnValues[sdnnValues.length - 1] : null;

  const rmssdChangeMs =
    rmssdValues.length >= 2
      ? Number((rmssdValues[rmssdValues.length - 1] - rmssdValues[0]).toFixed(1))
      : null;
  const sdnnChangeMs =
    sdnnValues.length >= 2
      ? Number((sdnnValues[sdnnValues.length - 1] - sdnnValues[0]).toFixed(1))
      : null;

  return {
    points,
    avgRmssdMs,
    avgSdnnMs,
    latestRmssdMs,
    latestSdnnMs,
    rmssdChangeMs,
    sdnnChangeMs,
  };
}


