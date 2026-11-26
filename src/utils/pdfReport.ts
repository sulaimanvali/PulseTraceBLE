import {jsPDF} from 'jspdf';
import type {HRSession} from '../types/telemetry';
import {
  HR_ZONES,
  calculateSevenDayRecoveryTrend,
  formatClockTime,
  formatDuration,
  getHeartRateZone,
  summarizeSessionHRV,
} from './hrv';
import {analyzeAndInterpretHrv} from './hrvInterpretation';

function buildPdfFilename(session: HRSession): string {
  const d = new Date(session.startedAtMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
  const slug = session.deviceName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  return `pulsetrace_${slug || 'sensor'}_${stamp}_hrv-clinical-report.pdf`;
}

function getSavedAge(fallback = 35): number {
  try {
    const raw = localStorage.getItem('pulsetrace_user_age');
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 18 && parsed <= 90 ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function downsampleIndices(length: number, maxPoints: number): number[] {
  if (length <= maxPoints) {
    return Array.from({length}, (_, i) => i);
  }
  const indices: number[] = [];
  for (let i = 0; i < maxPoints; i++) {
    indices.push(Math.round((i * (length - 1)) / (maxPoints - 1)));
  }
  return indices;
}

export function exportClinicalHrvPdfReport(
  session: HRSession,
  allSessions: HRSession[],
  maxHrConfig: number,
  ageYears?: number,
): void {
  const effectiveAge = ageYears ?? getSavedAge(35);
  const maxHr = session.maxHrConfig || maxHrConfig || 190;
  const samples = session.samples;
  const summary = summarizeSessionHRV(samples);
  const interp = analyzeAndInterpretHrv(session, allSessions, maxHr, effectiveAge);
  const recoveryTrend = calculateSevenDayRecoveryTrend(
    allSessions.length > 0 ? allSessions : [session],
    session.startedAtMs > Date.now() ? session.startedAtMs : Date.now(),
  );

  const doc = new jsPDF({orientation: 'portrait', unit: 'mm', format: 'a4'});
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - 18;
  let y = 16;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(12);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin, y);
    y += 2;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageW - margin, y);
    y += 4.5;
  };

  // --- Header Banner ---
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, y, contentW, 24, 2.5, 2.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text('PulseTrace BLE - Heart Rate & HRV Summary Report', margin + 5, y + 8.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  const generatedStr = new Date().toLocaleString();
  doc.text(`Generated: ${generatedStr}`, margin + 5, y + 14.5);
  doc.text(
    `Session: ${session.title}  |  Device: ${session.deviceName} (${session.mode === 'ble' ? 'BLE GATT' : 'Simulator'})`,
    margin + 5,
    y + 19.5,
  );
  y += 30;

  // --- Session & Signal Metadata Grid ---
  const durationMs = samples.length > 0 ? samples[samples.length - 1].elapsedMs : 0;
  const startStr = new Date(session.startedAtMs).toLocaleString();
  const endStr = session.endedAtMs ? new Date(session.endedAtMs).toLocaleString() : 'Active / Latest';
  const contextLabel =
    interp.recordingContext === 'resting'
      ? 'Resting State'
      : interp.recordingContext === 'light-activity'
        ? 'Light Activity'
        : interp.recordingContext === 'exercise'
          ? 'Active Exercise'
          : 'Short Recording';

  const metaRows: [string, string, string, string][] = [
    ['Recording Start', startStr, 'Recording End', endStr],
    [
      'Duration & Samples',
      `${formatDuration(durationMs)} (${samples.length} samples)`,
      'RR Intervals',
      `${summary.totalRrCount} total (${interp.metrics.nativeBleRrPct}% native RR)`,
    ],
    [
      'Recording Context',
      `${contextLabel} (${interp.metrics.durationAdequacy})`,
      'Signal Fidelity',
      `${interp.signalQuality.toUpperCase()} (${interp.metrics.artifactPct}% artifacts screened)`,
    ],
    [
      'Reference Age',
      `${effectiveAge} yrs (Norm: ${interp.ageNorm.lowMs}-${interp.ageNorm.highMs} ms)`,
      'Configured Max HR',
      `${maxHr} bpm`,
    ],
  ];

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentW, metaRows.length * 6.5 + 4, 2, 2, 'FD');

  let metaY = y + 6;
  for (const [k1, v1, k2, v2] of metaRows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`${k1}:`, margin + 4, metaY);
    doc.text(`${k2}:`, margin + contentW / 2 + 2, metaY);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(v1, margin + 35, metaY);
    doc.text(v2, margin + contentW / 2 + 34, metaY);
    metaY += 6.5;
  }
  y += metaRows.length * 6.5 + 9;

  // --- Executive Clinical & Autonomic Interpretation ---
  drawSectionHeading('Clinical & Autonomic Interpretation');

  const statusRgb: [number, number, number] =
    interp.status === 'optimal-vagal'
      ? [5, 150, 105]
      : interp.status === 'sympathetic-strain' || interp.status === 'parasympathetic-saturation'
        ? [217, 119, 6]
        : [8, 145, 178];

  const summaryLines = doc.splitTextToSize(interp.summary, contentW - 8);
  const caveatLines = interp.signalCaveat
    ? doc.splitTextToSize(`Methodological Note: ${interp.signalCaveat}`, contentW - 8)
    : [];
  const boxHeight =
    14 +
    summaryLines.length * 4 +
    (caveatLines.length > 0 ? caveatLines.length * 3.8 + 4 : 0);

  ensureSpace(boxHeight + 4);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(statusRgb[0], statusRgb[1], statusRgb[2]);
  doc.setLineWidth(0.45);
  doc.roundedRect(margin, y, contentW, boxHeight, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(statusRgb[0], statusRgb[1], statusRgb[2]);
  doc.text(interp.statusLabel.toUpperCase(), margin + 4, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(interp.headline, margin + 4, y + 10.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(summaryLines, margin + 4, y + 15);

  if (caveatLines.length > 0) {
    const caveatY = y + 15 + summaryLines.length * 4 + 2;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(146, 64, 14);
    doc.text(caveatLines, margin + 4, caveatY);
  }
  y += boxHeight + 7;

  // --- Core Telemetry & HRV Metrics Table ---
  drawSectionHeading('Heart Rate & HRV Metrics Summary');

  const metricCards: {label: string; value: string; sub: string}[] = [
    {
      label: 'Mean / Min / Max HR',
      value: `${summary.meanBpm !== null ? summary.meanBpm.toFixed(1) : '--'} bpm`,
      sub: `Min ${summary.minBpm ?? '--'} / Max ${summary.maxBpm ?? '--'} bpm`,
    },
    {
      label: 'RMSSD (Raw / Screened)',
      value: `${summary.rmssdMs !== null ? summary.rmssdMs.toFixed(1) : '--'} / ${interp.metrics.filteredRmssdMs !== null ? interp.metrics.filteredRmssdMs.toFixed(1) : '--'} ms`,
      sub: `Age median ${interp.ageNorm.medianMs} ms`,
    },
    {
      label: 'SDNN & pNN50',
      value: `${summary.sdnnMs !== null ? summary.sdnnMs.toFixed(1) : '--'} ms`,
      sub: `pNN50 ${summary.pnn50Pct !== null ? summary.pnn50Pct.toFixed(1) : '--'}%`,
    },
    {
      label: 'Mean RR Interval',
      value: `${summary.meanRrMs !== null ? summary.meanRrMs.toFixed(0) : '--'} ms`,
      sub: `Artifacts ${interp.metrics.artifactCount} (${interp.metrics.artifactPct}%)`,
    },
    {
      label: 'Poincaré SD1 / SD2',
      value: `${interp.metrics.sd1Ms !== null ? interp.metrics.sd1Ms.toFixed(1) : '--'} / ${interp.metrics.sd2Ms !== null ? interp.metrics.sd2Ms.toFixed(1) : '--'} ms`,
      sub: `SD2/SD1 ratio ${interp.metrics.sd2Sd1Ratio !== null ? interp.metrics.sd2Sd1Ratio.toFixed(2) : '--'}`,
    },
    {
      label: 'ln(RMSSD) & Readiness',
      value: `${interp.metrics.lnRmssd !== null ? interp.metrics.lnRmssd.toFixed(2) : '--'}`,
      sub: `Plews Score ${interp.metrics.plewsScore !== null ? interp.metrics.plewsScore.toFixed(0) : '--'}`,
    },
    {
      label: 'Baevsky Stress Index',
      value: `${interp.metrics.baevskyStressIndex !== null ? interp.metrics.baevskyStressIndex : '--'}`,
      sub: `sqrt(SI) ${interp.metrics.kubiosStressSqrt !== null ? interp.metrics.kubiosStressSqrt : '--'} (Norm 50-150)`,
    },
    {
      label: '7-Day SWC Baseline',
      value:
        interp.baseline.swcLowRmssdMs !== null && interp.baseline.swcHighRmssdMs !== null
          ? `${interp.baseline.swcLowRmssdMs}-${interp.baseline.swcHighRmssdMs} ms`
          : 'Single Day',
      sub: `${interp.baseline.activeDays} active day(s)`,
    },
  ];

  const colW = (contentW - 6) / 4;
  const cardH = 17;
  ensureSpace(cardH * 2 + 8);

  metricCards.forEach((card, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const cx = margin + col * (colW + 2);
    const cy = y + row * (cardH + 2.5);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.roundedRect(cx, cy, colW, cardH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(card.label, cx + 2.5, cy + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(card.value, cx + 2.5, cy + 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(card.sub, cx + 2.5, cy + 14.5);
  });

  y += cardH * 2 + 10;

  // --- Vector Telemetry Traces (Heart Rate & RMSSD/SDNN) ---
  if (samples.length >= 2) {
    drawSectionHeading('Telemetry Traces (Heart Rate & HRV Trajectory)');
    const chartW = (contentW - 6) / 2;
    const chartH = 38;
    ensureSpace(chartH + 14);

    const drawVectorLineChart = (
      x0: number,
      y0: number,
      title: string,
      series: {color: [number, number, number]; values: (number | null)[]; label: string}[],
      unit: string,
    ) => {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.3);
      doc.roundedRect(x0, y0, chartW, chartH + 10, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(15, 23, 42);
      doc.text(title, x0 + 3, y0 + 5);

      const allVals: number[] = [];
      for (const s of series) {
        for (const v of s.values) {
          if (v !== null && Number.isFinite(v)) allVals.push(v);
        }
      }
      if (allVals.length < 2) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Insufficient points for plot', x0 + 3, y0 + 22);
        return;
      }

      const rawMin = Math.min(...allVals);
      const rawMax = Math.max(...allVals);
      const minV = Math.floor(Math.max(0, rawMin - (rawMax - rawMin) * 0.1 - 2));
      const maxV = Math.ceil(Math.max(minV + 10, rawMax + (rawMax - rawMin) * 0.1 + 2));

      const px = x0 + 11;
      const py = y0 + 8;
      const pw = chartW - 14;
      const ph = chartH - 5;

      // Gridlines + Y labels
      for (let g = 0; g <= 2; g++) {
        const frac = g / 2;
        const gy = py + ph - frac * ph;
        const val = Math.round(minV + (maxV - minV) * frac);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.2);
        doc.line(px, gy, px + pw, gy);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(String(val), px - 1.5, gy + 1.5, {align: 'right'});
      }

      // Legend on top-right
      let lx = x0 + chartW - 3;
      for (let sIdx = series.length - 1; sIdx >= 0; sIdx--) {
        const s = series[sIdx];
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.setTextColor(s.color[0], s.color[1], s.color[2]);
        doc.text(`${s.label} (${unit})`, lx, y0 + 5, {align: 'right'});
        lx -= 24;
      }

      const sampleIdxList = downsampleIndices(samples.length, 160);
      for (const s of series) {
        doc.setDrawColor(s.color[0], s.color[1], s.color[2]);
        doc.setLineWidth(0.5);
        let prevX: number | null = null;
        let prevY: number | null = null;

        for (let k = 0; k < sampleIdxList.length; k++) {
          const origIdx = sampleIdxList[k];
          const val = s.values[origIdx];
          if (val === null || !Number.isFinite(val)) continue;
          const cx = px + (origIdx / Math.max(1, samples.length - 1)) * pw;
          const cy = py + ph - ((val - minV) / Math.max(1, maxV - minV)) * ph;
          if (prevX !== null && prevY !== null) {
            doc.line(prevX, prevY, cx, cy);
          }
          prevX = cx;
          prevY = cy;
        }
      }

      // X-axis start/end labels
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(100, 116, 139);
      doc.text('00:00', px, py + ph + 4);
      doc.text(formatDuration(durationMs), px + pw, py + ph + 4, {align: 'right'});
    };

    drawVectorLineChart(
      margin,
      y,
      'Heart Rate Trace',
      [{color: [225, 29, 72], values: samples.map((s) => s.bpm), label: 'HR'}],
      'bpm',
    );
    drawVectorLineChart(
      margin + chartW + 6,
      y,
      'Rolling HRV Trajectory',
      [
        {color: [8, 145, 178], values: samples.map((s) => s.rmssdMs), label: 'RMSSD'},
        {color: [217, 119, 6], values: samples.map((s) => s.sdnnMs), label: 'SDNN'},
      ],
      'ms',
    );

    y += chartH + 15;
  }

  // --- Detailed Physiological Domain Breakdown ---
  drawSectionHeading('Physiological Domain Analysis');
  const domains: [string, string][] = [
    ['Parasympathetic (Vagal) Tone', interp.vagalNarrative],
    ['Autonomic Balance & Strain', interp.balanceNarrative],
    ['Clinical / Training Guidance', interp.actionableGuidance],
  ];

  for (const [heading, body] of domains) {
    const lines = doc.splitTextToSize(body, contentW - 6);
    ensureSpace(lines.length * 4 + 8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(heading, margin, y);
    y += 4;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(lines, margin + 2, y);
    y += lines.length * 4 + 3;
  }
  y += 2;

  // --- Heart Rate Zone Distribution ---
  drawSectionHeading('Heart Rate Zone Distribution');
  const zoneCounts = HR_ZONES.map((z) => ({zone: z, count: 0}));
  for (const s of samples) {
    const z = getHeartRateZone(s.bpm, maxHr);
    const entry = zoneCounts.find((c) => c.zone.zone === z.zone);
    if (entry) entry.count += 1;
  }

  ensureSpace(zoneCounts.length * 6.5 + 8);
  for (const {zone, count} of zoneCounts) {
    const pct = samples.length > 0 ? (count / samples.length) * 100 : 0;
    const lowBpm = Math.round((zone.minPct / 100) * maxHr);
    const highBpm = Math.min(maxHr, Math.round((zone.maxPct / 100) * maxHr));

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`Z${zone.zone} ${zone.name}`, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(`${lowBpm}-${highBpm} bpm`, margin + 36, y);

    // Bar
    const barX = margin + 62;
    const barW = contentW - 96;
    doc.setFillColor(241, 245, 249);
    doc.rect(barX, y - 3, barW, 3.2, 'F');
    if (pct > 0) {
      doc.setFillColor(100, 116, 139);
      if (zone.zone === 2) doc.setFillColor(14, 165, 233);
      if (zone.zone === 3) doc.setFillColor(16, 185, 129);
      if (zone.zone === 4) doc.setFillColor(245, 158, 11);
      if (zone.zone === 5) doc.setFillColor(244, 63, 94);
      doc.rect(barX, y - 3, Math.max(1, (barW * pct) / 100), 3.2, 'F');
    }

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(`${pct.toFixed(1)}% (${count})`, pageW - margin, y, {align: 'right'});
    y += 6;
  }
  y += 4;

  // --- 7-Day Recovery Trend Table (if multi-day or active data exists) ---
  if (recoveryTrend.activeDaysCount > 0) {
    drawSectionHeading('7-Day Recovery Trend (Resting HR & Average RMSSD)');
    ensureSpace(recoveryTrend.days.length * 5.5 + 14);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `7-Day Baseline Resting HR: ${recoveryTrend.baselineRestingHrBpm !== null ? `${recoveryTrend.baselineRestingHrBpm.toFixed(1)} bpm` : '--'}   |   7-Day Avg RMSSD: ${recoveryTrend.baselineAvgRmssdMs !== null ? `${recoveryTrend.baselineAvgRmssdMs.toFixed(1)} ms` : '--'}   |   Active Days: ${recoveryTrend.activeDaysCount}/7`,
      margin,
      y,
    );
    y += 5;

    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y - 3.5, contentW, 5.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Day', margin + 2, y);
    doc.text('Resting HR (lowest 10%)', margin + 52, y);
    doc.text('Avg RMSSD', margin + 104, y);
    doc.text('Sessions / Samples', pageW - margin - 2, y, {align: 'right'});
    y += 5.5;

    doc.setFont('helvetica', 'normal');
    for (const day of recoveryTrend.days) {
      doc.setTextColor(15, 23, 42);
      doc.text(day.fullLabel, margin + 2, y);
      doc.text(
        day.restingHrBpm !== null ? `${day.restingHrBpm.toFixed(1)} bpm` : '--',
        margin + 52,
        y,
      );
      doc.text(
        day.avgRmssdMs !== null ? `${day.avgRmssdMs.toFixed(1)} ms` : '--',
        margin + 104,
        y,
      );
      doc.setTextColor(100, 116, 139);
      doc.text(
        `${day.sessionCount} / ${day.sampleCount}`,
        pageW - margin - 2,
        y,
        {align: 'right'},
      );
      y += 5;
    }
    y += 4;
  }

  // --- Triggered Alerts Table (if any) ---
  if (session.alerts && session.alerts.length > 0) {
    drawSectionHeading(`Triggered HR & HRV Alerts (${session.alerts.length})`);
    for (const ev of session.alerts.slice(0, 40)) {
      ensureSpace(6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(ev.severity === 'critical' ? 225 : 180, ev.severity === 'critical' ? 29 : 83, ev.severity === 'critical' ? 72 : 9);
      doc.text(ev.severity === 'critical' ? 'CRITICAL' : 'WARNING', margin, y);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      doc.text(`${ev.title} - ${ev.detail}`, margin + 20, y);

      doc.setTextColor(100, 116, 139);
      doc.text(
        `${formatClockTime(ev.timestampMs)} (${formatDuration(ev.elapsedMs)})`,
        pageW - margin,
        y,
        {align: 'right'},
      );
      y += 5;
    }
  }

  // --- Add Footer & Page Numbers on Every Page ---
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 13, pageW - margin, pageH - 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Methodology: ESC/NASPE Task Force (1996), Shaffer & Ginsberg (2017), Brennan et al. (2001), Baevsky (2008), Plews et al. (2013). For informational & clinical discussion only; not a diagnostic ECG.',
      margin,
      pageH - 9,
    );
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 9, {align: 'right'});
  }

  doc.save(buildPdfFilename(session));
}
