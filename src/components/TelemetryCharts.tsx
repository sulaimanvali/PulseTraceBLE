import React, {useEffect, useId, useMemo, useRef, useState} from 'react';
import type {BatterySample, HRSample} from '../types/telemetry';
import {
  type DailyRecoveryPoint,
  HR_ZONES,
  type SessionHrvTrendPoint,
  formatDuration,
} from '../utils/hrv';

function useContainerSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState<{width: number; height: number}>({width: 0, height: 0});

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      const width = Math.round(rect.width);
      const height = Math.round(rect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : {width, height}));
    };

    update();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(update);
      observer.observe(el);
      return () => observer.disconnect();
    }

    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [ref]);

  return size;
}

interface HeartRateChartProps {
  samples: HRSample[];
  maxHr: number;
  showZones?: boolean;
  height?: number;
  fillContainer?: boolean;
}

const PAD_L = 44;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 28;
const DEFAULT_VB_W = 680;

export const HeartRateChart: React.FC<HeartRateChartProps> = ({
  samples,
  maxHr,
  showZones = true,
  height = 240,
  fillContainer = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradId = useId();
  const containerSize = useContainerSize(plotBoxRef);

  const vbW = containerSize.width > 160 ? containerSize.width : DEFAULT_VB_W;
  const vbH = fillContainer && containerSize.height > 160 ? containerSize.height : height;
  const plotW = vbW - PAD_L - PAD_R;
  const plotH = vbH - PAD_T - PAD_B;

  const {minY, maxY, meanBpm, points, polylineStr, areaStr, yTicks, xTicks} = useMemo(() => {
    if (samples.length === 0) {
      return {
        minY: 50,
        maxY: 180,
        meanBpm: null as number | null,
        points: [] as {x: number; y: number; sample: HRSample}[],
        polylineStr: '',
        areaStr: '',
        yTicks: [60, 100, 140, 180],
        xTicks: [] as {x: number; label: string}[],
      };
    }

    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    for (const s of samples) {
      if (s.bpm < lo) lo = s.bpm;
      if (s.bpm > hi) hi = s.bpm;
      sum += s.bpm;
    }
    const mean = sum / samples.length;
    const minBound = Math.max(35, Math.floor((lo - 8) / 10) * 10);
    const maxBound = Math.min(220, Math.ceil((hi + 8) / 10) * 10);
    const spanY = Math.max(20, maxBound - minBound);

    const n = samples.length;
    const pts = samples.map((sample, idx) => {
      const x = n === 1 ? PAD_L + plotW / 2 : PAD_L + (idx / (n - 1)) * plotW;
      const y = PAD_T + plotH - ((sample.bpm - minBound) / spanY) * plotH;
      return {x, y, sample};
    });

    const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area =
      pts.length > 1
        ? `M ${pts[0].x.toFixed(1)},${(PAD_T + plotH).toFixed(1)} L ${pts
            .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
            .join(' L ')} L ${pts[pts.length - 1].x.toFixed(1)},${(PAD_T + plotH).toFixed(1)} Z`
        : '';

    const yTickCount = fillContainer && vbH > 400 ? 6 : 4;
    const ticksY: number[] = [];
    for (let i = 0; i <= yTickCount; i++) {
      ticksY.push(Math.round(minBound + (spanY * i) / yTickCount));
    }

    const ticksX: {x: number; label: string}[] = [];
    const maxXTicks = vbW > 950 ? 9 : 5;
    const xCount = Math.min(maxXTicks, n);
    if (n > 1) {
      for (let i = 0; i < xCount; i++) {
        const idx = Math.round((i * (n - 1)) / Math.max(1, xCount - 1));
        ticksX.push({
          x: pts[idx].x,
          label: formatDuration(samples[idx].elapsedMs),
        });
      }
    } else if (n === 1) {
      ticksX.push({x: pts[0].x, label: formatDuration(samples[0].elapsedMs)});
    }

    return {
      minY: minBound,
      maxY: maxBound,
      meanBpm: mean,
      points: pts,
      polylineStr: line,
      areaStr: area,
      yTicks: ticksY,
      xTicks: ticksX,
    };
  }, [samples, plotW, plotH, vbW, vbH, fillContainer]);

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || points.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * vbW;
    if (points.length === 1) {
      setHoverIdx(0);
      return;
    }
    const clamped = Math.max(PAD_L, Math.min(PAD_L + plotW, relX));
    const idx = Math.round(((clamped - PAD_L) / plotW) * (points.length - 1));
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
  const spanY = Math.max(1, maxY - minY);

  return (
    <div
      className={
        fillContainer
          ? 'relative flex min-h-0 flex-1 flex-col w-full select-none'
          : 'relative w-full select-none'
      }
    >
      {activePoint ? (
        <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs tabular-nums dark:border-slate-800 dark:bg-[#0D121B]">
          <div className="flex items-center gap-3">
            <span className="text-slate-500 dark:text-slate-400">#{activePoint.sample.sampleIndex}</span>
            <span className="font-semibold text-rose-600 dark:text-rose-400">
              {activePoint.sample.bpm} bpm
            </span>
            <span className="text-slate-600 dark:text-slate-300">
              RR{' '}
              {activePoint.sample.primaryRrMs !== null
                ? `${activePoint.sample.primaryRrMs.toFixed(0)} ms`
                : '--'}
            </span>
          </div>
          <span className="text-slate-500 dark:text-slate-400">
            {formatDuration(activePoint.sample.elapsedMs)}
          </span>
        </div>
      ) : (
        <div className="mb-2 flex shrink-0 items-center justify-between px-1 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          <span>
            {samples.length > 0
              ? `Plotting all ${samples.length} sample${samples.length === 1 ? '' : 's'}`
              : 'Waiting for heart rate samples'}
          </span>
          {meanBpm !== null && <span>Mean {meanBpm.toFixed(1)} bpm</span>}
        </div>
      )}

      <div
        ref={plotBoxRef}
        className={fillContainer ? 'relative min-h-0 flex-1 w-full' : 'relative w-full'}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className={
            fillContainer
              ? 'h-full w-full cursor-crosshair touch-none overflow-visible'
              : 'w-full cursor-crosshair touch-none overflow-visible'
          }
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="Real-time heart rate telemetry plot"
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#F43F5E" stopOpacity="0.24" />
              <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.01" />
            </linearGradient>
          </defs>

        {/* Optional HR Zone background bands */}
        {showZones &&
          samples.length > 0 &&
          HR_ZONES.map((z) => {
            const zMinBpm = (z.minPct / 100) * maxHr;
            const zMaxBpm = (z.maxPct / 100) * maxHr;
            const clampedLow = Math.max(minY, zMinBpm);
            const clampedHigh = Math.min(maxY, zMaxBpm);
            if (clampedHigh <= clampedLow) return null;
            const yTop = PAD_T + plotH - ((clampedHigh - minY) / spanY) * plotH;
            const yBot = PAD_T + plotH - ((clampedLow - minY) / spanY) * plotH;
            return (
              <rect
                key={z.zone}
                x={PAD_L}
                y={yTop}
                width={plotW}
                height={Math.max(0, yBot - yTop)}
                fill={z.colorHex}
                fillOpacity={0.055}
              />
            );
          })}

        {/* Horizontal gridlines & Y ticks */}
        {yTicks.map((val) => {
          const y = PAD_T + plotH - ((val - minY) / spanY) * plotH;
          return (
            <g key={val}>
              <line
                x1={PAD_L}
                y1={y}
                x2={PAD_L + plotW}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800/80"
                strokeWidth="1"
              />
              <text
                x={PAD_L - 8}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* Mean reference line */}
        {meanBpm !== null && (
          <line
            x1={PAD_L}
            y1={PAD_T + plotH - ((meanBpm - minY) / spanY) * plotH}
            x2={PAD_L + plotW}
            y2={PAD_T + plotH - ((meanBpm - minY) / spanY) * plotH}
            stroke="#94A3B8"
            strokeOpacity="0.45"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        )}

        {/* X ticks */}
        {xTicks.map((t, i) => (
          <text
            key={`${t.label}-${i}`}
            x={t.x}
            y={vbH - 6}
            textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
            className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
          >
            {t.label}
          </text>
        ))}

        {/* Area & Line */}
        {areaStr && <path d={areaStr} fill={`url(#${gradId})`} />}
        {polylineStr && (
          <polyline
            fill="none"
            stroke="#F43F5E"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={polylineStr}
          />
        )}

        {/* Plot every individual sample point */}
        {points.length <= 240 &&
          points.map((p) => (
            <circle
              key={p.sample.sampleIndex}
              cx={p.x}
              cy={p.y}
              r={points.length > 90 ? 1.6 : 2.3}
              fill="#F43F5E"
              fillOpacity={0.85}
            />
          ))}

        {/* Latest live point marker */}
        {points.length > 0 && !activePoint && (
          <circle
            cx={points[points.length - 1].x}
            cy={points[points.length - 1].y}
            r="4"
            fill="#F43F5E"
            stroke="#FFFFFF"
            strokeWidth="1.5"
          />
        )}

        {/* Hover Crosshair */}
        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              y1={PAD_T}
              x2={activePoint.x}
              y2={PAD_T + plotH}
              stroke="#94A3B8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="5"
              fill="#F43F5E"
              stroke="#FFFFFF"
              strokeWidth="2"
            />
          </g>
        )}
      </svg>
      </div>
    </div>
  );
};

interface HRVMetricsChartProps {
  samples: HRSample[];
  height?: number;
  fillContainer?: boolean;
}

const HRV_PAD_R = 38;

export const HRVMetricsChart: React.FC<HRVMetricsChartProps> = ({
  samples,
  height = 240,
  fillContainer = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showRmssd, setShowRmssd] = useState(true);
  const [showSdnn, setShowSdnn] = useState(true);
  const [showPnn50, setShowPnn50] = useState(true);
  const containerSize = useContainerSize(plotBoxRef);

  const vbW = containerSize.width > 160 ? containerSize.width : DEFAULT_VB_W;
  const vbH = fillContainer && containerSize.height > 160 ? containerSize.height : height;
  const plotW = vbW - PAD_L - HRV_PAD_R;
  const plotH = vbH - PAD_T - PAD_B;

  const {maxY, rmssdPath, sdnnPath, pnn50Path, points, yTicks, pctTicks, xTicks} = useMemo(() => {
    const buildSvgPath = (coords: ({x: number; y: number} | null)[]): string => {
      let d = '';
      let penDown = false;
      for (const pt of coords) {
        if (!pt) {
          penDown = false;
          continue;
        }
        d += `${penDown ? ' L ' : 'M '}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
        penDown = true;
      }
      return d.trim();
    };

    const validSamples = samples.filter(
      (s) => s.rmssdMs !== null || s.sdnnMs !== null || s.pnn50Pct !== null,
    );
    if (validSamples.length === 0) {
      return {
        maxY: 100,
        rmssdPath: '',
        sdnnPath: '',
        pnn50Path: '',
        points: [] as {
          x: number;
          rmssdY: number | null;
          sdnnY: number | null;
          pnn50Y: number | null;
          sample: HRSample;
        }[],
        yTicks: [0, 25, 50, 75, 100],
        pctTicks: [0, 25, 50, 75, 100],
        xTicks: [] as {x: number; label: string}[],
      };
    }

    let hi = 20;
    for (const s of samples) {
      if (showRmssd && s.rmssdMs !== null && s.rmssdMs > hi) hi = s.rmssdMs;
      if (showSdnn && s.sdnnMs !== null && s.sdnnMs > hi) hi = s.sdnnMs;
    }
    const maxBound = Math.max(25, Math.ceil((hi + 8) / 10) * 10);

    const n = samples.length;
    const pts = samples.map((sample, idx) => {
      const x = n === 1 ? PAD_L + plotW / 2 : PAD_L + (idx / (n - 1)) * plotW;
      const rmssdY =
        sample.rmssdMs !== null ? PAD_T + plotH - (sample.rmssdMs / maxBound) * plotH : null;
      const sdnnY =
        sample.sdnnMs !== null ? PAD_T + plotH - (sample.sdnnMs / maxBound) * plotH : null;
      const pnn50Y =
        sample.pnn50Pct !== null
          ? PAD_T + plotH - (Math.max(0, Math.min(100, sample.pnn50Pct)) / 100) * plotH
          : null;
      return {x, rmssdY, sdnnY, pnn50Y, sample};
    });

    const rPath = buildSvgPath(
      pts.map((p) => (p.rmssdY !== null ? {x: p.x, y: p.rmssdY} : null)),
    );
    const sPath = buildSvgPath(
      pts.map((p) => (p.sdnnY !== null ? {x: p.x, y: p.sdnnY} : null)),
    );
    const pPath = buildSvgPath(
      pts.map((p) => (p.pnn50Y !== null ? {x: p.x, y: p.pnn50Y} : null)),
    );

    const fractions = fillContainer && vbH > 400 ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.25, 0.5, 0.75, 1];
    const ticksY = fractions.map((f) => Math.round(maxBound * f));
    const ticksPct = fractions.map((f) => Math.round(100 * f));

    const ticksX: {x: number; label: string}[] = [];
    const maxXTicks = vbW > 950 ? 9 : 5;
    const xCount = Math.min(maxXTicks, n);
    if (n > 1) {
      for (let i = 0; i < xCount; i++) {
        const idx = Math.round((i * (n - 1)) / Math.max(1, xCount - 1));
        ticksX.push({
          x: pts[idx].x,
          label: formatDuration(samples[idx].elapsedMs),
        });
      }
    }

    return {
      maxY: maxBound,
      rmssdPath: rPath,
      sdnnPath: sPath,
      pnn50Path: pPath,
      points: pts,
      yTicks: ticksY,
      pctTicks: ticksPct,
      xTicks: ticksX,
    };
  }, [samples, plotW, plotH, showRmssd, showSdnn, vbW, vbH, fillContainer]);

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || points.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * vbW;
    if (points.length === 1) {
      setHoverIdx(0);
      return;
    }
    const clamped = Math.max(PAD_L, Math.min(PAD_L + plotW, relX));
    const idx = Math.round(((clamped - PAD_L) / plotW) * (points.length - 1));
    setHoverIdx(Math.max(0, Math.min(points.length - 1, idx)));
  };

  const activePoint = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;

  return (
    <div
      className={
        fillContainer
          ? 'relative flex min-h-0 flex-1 flex-col w-full select-none'
          : 'relative w-full select-none'
      }
    >
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRmssd((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showRmssd
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-cyan-500" aria-hidden="true" />
            <span>RMSSD</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSdnn((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showSdnn
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-amber-500" aria-hidden="true" />
            <span>SDNN</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPnn50((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showPnn50
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-emerald-500" aria-hidden="true" />
            <span>pNN50</span>
          </button>
        </div>

        <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {activePoint ? (
            <span className="flex flex-wrap items-center gap-3">
              <span>#{activePoint.sample.sampleIndex}</span>
              <span className="text-cyan-600 dark:text-cyan-400">
                RMSSD {activePoint.sample.rmssdMs !== null ? `${activePoint.sample.rmssdMs.toFixed(1)} ms` : '--'}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                SDNN {activePoint.sample.sdnnMs !== null ? `${activePoint.sample.sdnnMs.toFixed(1)} ms` : '--'}
              </span>
              <span className="text-emerald-600 dark:text-emerald-400">
                pNN50 {activePoint.sample.pnn50Pct !== null ? `${activePoint.sample.pnn50Pct.toFixed(1)}%` : '--'}
              </span>
            </span>
          ) : (
            <span>{samples.length < 2 ? 'Requires >= 2 samples' : 'Rolling window (ms / %)'}</span>
          )}
        </div>
      </div>

      <div
        ref={plotBoxRef}
        className={fillContainer ? 'relative min-h-0 flex-1 w-full' : 'relative w-full'}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className={
            fillContainer
              ? 'h-full w-full cursor-crosshair touch-none overflow-visible'
              : 'w-full cursor-crosshair touch-none overflow-visible'
          }
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="RMSSD, SDNN, and pNN50 heart rate variability time series plot"
        >
          {yTicks.map((val, idx) => {
            const y = PAD_T + plotH - (val / Math.max(1, maxY)) * plotH;
            const pctVal = pctTicks[idx];
            return (
              <g key={val}>
                <line
                  x1={PAD_L}
                  y1={y}
                  x2={PAD_L + plotW}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800/80"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
                >
                  {val}
                </text>
                {showPnn50 && pctVal !== undefined && (
                  <text
                    x={PAD_L + plotW + 6}
                    y={y + 3.5}
                    textAnchor="start"
                    className="fill-emerald-600/75 font-mono text-[10px] tabular-nums dark:fill-emerald-400/75"
                  >
                    {pctVal}%
                  </text>
                )}
              </g>
            );
          })}

          {xTicks.map((t, i) => (
            <text
              key={`${t.label}-${i}`}
              x={t.x}
              y={vbH - 6}
              textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
            >
              {t.label}
            </text>
          ))}

        {showPnn50 && pnn50Path && (
          <path
            fill="none"
            stroke="#10B981"
            strokeWidth="1.8"
            strokeDasharray="2 3"
            strokeLinejoin="round"
            strokeLinecap="round"
            d={pnn50Path}
          />
        )}

        {showSdnn && sdnnPath && (
          <path
            fill="none"
            stroke="#F59E0B"
            strokeWidth="2"
            strokeDasharray="5 3"
            strokeLinejoin="round"
            strokeLinecap="round"
            d={sdnnPath}
          />
        )}

        {showRmssd && rmssdPath && (
          <path
            fill="none"
            stroke="#06B6D4"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
            d={rmssdPath}
          />
        )}

        {activePoint && (
          <g>
            <line
              x1={activePoint.x}
              y1={PAD_T}
              x2={activePoint.x}
              y2={PAD_T + plotH}
              stroke="#94A3B8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            {showPnn50 && activePoint.pnn50Y !== null && (
              <circle
                cx={activePoint.x}
                cy={activePoint.pnn50Y}
                r="4"
                fill="#10B981"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
            )}
            {showSdnn && activePoint.sdnnY !== null && (
              <circle
                cx={activePoint.x}
                cy={activePoint.sdnnY}
                r="4.5"
                fill="#F59E0B"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
            )}
            {showRmssd && activePoint.rmssdY !== null && (
              <circle
                cx={activePoint.x}
                cy={activePoint.rmssdY}
                r="4.5"
                fill="#06B6D4"
                stroke="#FFFFFF"
                strokeWidth="1.5"
              />
            )}
          </g>
        )}
      </svg>
      </div>
    </div>
  );
};

interface PoincarePlotProps {
  samples: HRSample[];
  fillContainer?: boolean;
}

export const PoincarePlot: React.FC<PoincarePlotProps> = ({samples, fillContainer = false}) => {
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const containerSize = useContainerSize(plotBoxRef);

  const {pairs, minAxis, maxAxis, meanRr} = useMemo(() => {
    const allRr: number[] = [];
    for (const s of samples) {
      for (const rr of s.rrIntervalsMs) {
        allRr.push(rr);
      }
    }
    if (allRr.length < 2) {
      return {pairs: [] as {rrN: number; rrN1: number}[], minAxis: 400, maxAxis: 1200, meanRr: null as number | null};
    }

    let lo = Infinity;
    let hi = -Infinity;
    let sum = 0;
    const p: {rrN: number; rrN1: number}[] = [];
    for (let i = 0; i < allRr.length - 1; i++) {
      const a = allRr[i];
      const b = allRr[i + 1];
      p.push({rrN: a, rrN1: b});
      lo = Math.min(lo, a, b);
      hi = Math.max(hi, a, b);
      sum += a;
    }
    sum += allRr[allRr.length - 1];
    const minB = Math.max(250, Math.floor((lo - 40) / 50) * 50);
    const maxB = Math.min(2000, Math.ceil((hi + 40) / 50) * 50);
    return {
      pairs: p,
      minAxis: minB,
      maxAxis: Math.max(minB + 100, maxB),
      meanRr: sum / allRr.length,
    };
  }, [samples]);

  const size = fillContainer
    ? Math.max(280, Math.round(Math.min(containerSize.width || 560, containerSize.height || 560)))
    : Math.max(260, Math.min(360, Math.round(containerSize.width || 280)));
  const isPortraitBox =
    containerSize.width > 0 &&
    containerSize.height > 0 &&
    containerSize.width < containerSize.height;

  const padL = 42;
  const padR = 16;
  const padT = 16;
  const padB = 32;
  const w = size - padL - padR;
  const h = size - padT - padB;
  const span = maxAxis - minAxis;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(minAxis + span * f));

  const toX = (v: number) => padL + ((v - minAxis) / span) * w;
  const toY = (v: number) => padT + h - ((v - minAxis) / span) * h;

  return (
    <div
      className={
        fillContainer ? 'flex min-h-0 flex-1 flex-col w-full select-none' : 'w-full select-none'
      }
    >
      <div className="mb-2 flex shrink-0 items-center justify-between font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
        <span>Poincaré RR(n) vs RR(n+1)</span>
        <span>{pairs.length} pairs</span>
      </div>
      <div
        ref={plotBoxRef}
        className={
          fillContainer
            ? 'relative flex min-h-0 flex-1 w-full items-center justify-center'
            : 'relative w-full'
        }
      >
        <svg
          viewBox={`0 0 ${size} ${size}`}
          className={
            fillContainer
              ? isPortraitBox
                ? 'mx-auto h-auto w-full'
                : 'mx-auto h-full w-auto'
              : 'mx-auto w-full max-w-[360px]'
          }
          role="img"
          aria-label="Poincare RR scatter plot"
        >
          {ticks.map((t) => {
            const x = toX(t);
            const y = toY(t);
            return (
              <g key={t}>
                <line x1={padL} y1={y} x2={padL + w} y2={y} className="stroke-slate-200 dark:stroke-slate-800/80" strokeWidth="1" />
                <line x1={x} y1={padT} x2={x} y2={padT + h} className="stroke-slate-200 dark:stroke-slate-800/80" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 font-mono text-[9px] tabular-nums">
                  {t}
                </text>
                <text x={x} y={padT + h + 14} textAnchor="middle" className="fill-slate-400 font-mono text-[9px] tabular-nums">
                  {t}
                </text>
              </g>
            );
          })}

          {/* Identity line y = x */}
          <line
            x1={toX(minAxis)}
            y1={toY(minAxis)}
            x2={toX(maxAxis)}
            y2={toY(maxAxis)}
            stroke="#64748B"
            strokeOpacity="0.45"
            strokeWidth="1"
            strokeDasharray="4 4"
          />

          {/* Centroid crosshair */}
          {meanRr !== null && (
            <circle
              cx={toX(meanRr)}
              cy={toY(meanRr)}
              r="4"
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.5"
            />
          )}

          {/* Scatter points */}
          {pairs.map((pair, idx) => (
            <circle
              key={idx}
              cx={toX(pair.rrN)}
              cy={toY(pair.rrN1)}
              r={fillContainer ? 3 : 2.4}
              fill="#06B6D4"
              fillOpacity="0.65"
            />
          ))}
        </svg>
      </div>
    </div>
  );
};

interface BatterySparklineProps {
  history: BatterySample[];
  width?: number;
  height?: number;
}

export const BatterySparkline: React.FC<BatterySparklineProps> = ({
  history,
  width = 88,
  height = 24,
}) => {
  const {pointsStr, areaStr, lastX, lastY, strokeColor, latestLevel, delta} = useMemo(() => {
    if (history.length === 0) {
      return {
        pointsStr: '',
        areaStr: '',
        lastX: 0,
        lastY: height / 2,
        strokeColor: '#10B981',
        latestLevel: 0,
        delta: 0,
      };
    }

    const padX = 3;
    const padY = 3;
    const w = width - padX * 2;
    const h = height - padY * 2;

    let minL = Infinity;
    let maxL = -Infinity;
    for (const s of history) {
      if (s.level < minL) minL = s.level;
      if (s.level > maxL) maxL = s.level;
    }

    const minBound = Math.max(0, minL - 3);
    const maxBound = Math.min(100, Math.max(minBound + 8, maxL + 3));
    const span = maxBound - minBound;

    const coords =
      history.length === 1
        ? [
            {x: padX, y: padY + h - ((history[0].level - minBound) / span) * h},
            {x: padX + w, y: padY + h - ((history[0].level - minBound) / span) * h},
          ]
        : history.map((s, idx) => ({
            x: padX + (idx / (history.length - 1)) * w,
            y: padY + h - ((s.level - minBound) / span) * h,
          }));

    const line = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `M ${coords[0].x.toFixed(1)},${(padY + h).toFixed(1)} L ${coords
      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(' L ')} L ${coords[coords.length - 1].x.toFixed(1)},${(padY + h).toFixed(1)} Z`;

    const latest = history[history.length - 1].level;
    const first = history[0].level;
    const color = latest < 15 ? '#F43F5E' : latest <= 30 ? '#F59E0B' : '#10B981';

    return {
      pointsStr: line,
      areaStr: area,
      lastX: coords[coords.length - 1].x,
      lastY: coords[coords.length - 1].y,
      strokeColor: color,
      latestLevel: latest,
      delta: latest - first,
    };
  }, [history, width, height]);

  if (history.length === 0) return null;

  return (
    <div
      className="inline-flex items-center gap-2"
      title={`Sensor battery trend: ${history[0].level}% -> ${latestLevel}% (${history.length} reading${history.length === 1 ? '' : 's'})`}
    >
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="overflow-visible shrink-0"
        role="img"
        aria-label={`Sensor battery trend at ${latestLevel}%`}
      >
        <defs>
          <linearGradient id="battSparkGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {areaStr && <path d={areaStr} fill="url(#battSparkGrad)" />}
        {pointsStr && (
          <polyline
            fill="none"
            stroke={strokeColor}
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={pointsStr}
          />
        )}
        <circle cx={lastX} cy={lastY} r="2.2" fill={strokeColor} />
      </svg>
      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
        {delta === 0 ? 'Stable' : `${delta > 0 ? '+' : ''}${delta}%`}
      </span>
    </div>
  );
};

interface RecoveryTrendChartProps {
  days: DailyRecoveryPoint[];
  height?: number;
  fillContainer?: boolean;
}

export const RecoveryTrendChart: React.FC<RecoveryTrendChartProps> = ({
  days,
  height = 220,
  fillContainer = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showRhr, setShowRhr] = useState(true);
  const [showRmssd, setShowRmssd] = useState(true);
  const containerSize = useContainerSize(plotBoxRef);

  const padL = 42;
  const padR = 42;
  const padT = 16;
  const padB = 28;
  const vbW = containerSize.width > 160 ? containerSize.width : DEFAULT_VB_W;
  const vbH = fillContainer && containerSize.height > 160 ? containerSize.height : height;
  const plotW = vbW - padL - padR;
  const plotH = vbH - padT - padB;
  const tickFracs = fillContainer && vbH > 360 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.5, 1];

  const {
    coords,
    rhrSegments,
    rmssdSegments,
    hrTicks,
    rmssdTicks,
  } = useMemo(() => {
    const validHr = days
      .map((d) => d.restingHrBpm)
      .filter((v): v is number => v !== null);
    const validRmssd = days
      .map((d) => d.avgRmssdMs)
      .filter((v): v is number => v !== null);

    const minHrVal = validHr.length > 0 ? Math.min(...validHr) : 45;
    const maxHrVal = validHr.length > 0 ? Math.max(...validHr) : 80;
    const loHr = Math.max(30, Math.floor((minHrVal - 6) / 5) * 5);
    const hiHr = Math.min(200, Math.max(loHr + 15, Math.ceil((maxHrVal + 6) / 5) * 5));

    const maxR = validRmssd.length > 0 ? Math.max(...validRmssd) : 60;
    const hiR = Math.max(30, Math.ceil((maxR + 10) / 10) * 10);

    const n = Math.max(1, days.length);
    const pts = days.map((day, idx) => {
      const x = n === 1 ? padL + plotW / 2 : padL + (idx / (n - 1)) * plotW;
      const rhrY =
        day.restingHrBpm !== null
          ? padT + plotH - ((day.restingHrBpm - loHr) / Math.max(1, hiHr - loHr)) * plotH
          : null;
      const rmssdY =
        day.avgRmssdMs !== null
          ? padT + plotH - (day.avgRmssdMs / Math.max(1, hiR)) * plotH
          : null;
      return {x, rhrY, rmssdY, day};
    });

    const rhrPts = pts.filter((p) => p.rhrY !== null);
    const rmssdPts = pts.filter((p) => p.rmssdY !== null);

    return {
      coords: pts,
      rhrSegments: rhrPts.map((p) => `${p.x.toFixed(1)},${(p.rhrY as number).toFixed(1)}`).join(' '),
      rmssdSegments: rmssdPts
        .map((p) => `${p.x.toFixed(1)},${(p.rmssdY as number).toFixed(1)}`)
        .join(' '),
      hrTicks: tickFracs.map((f) => Math.round(loHr + (hiHr - loHr) * f)),
      rmssdTicks: tickFracs.map((f) => Math.round(hiR * f)),
    };
  }, [days, plotW, plotH, tickFracs]);

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || coords.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * vbW;
    const clamped = Math.max(padL, Math.min(padL + plotW, relX));
    const idx = Math.round(((clamped - padL) / plotW) * Math.max(1, coords.length - 1));
    setHoverIdx(Math.max(0, Math.min(coords.length - 1, idx)));
  };

  const active = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;

  return (
    <div
      className={
        fillContainer ? 'flex min-h-0 flex-1 flex-col w-full select-none' : 'w-full select-none'
      }
    >
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRhr((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showRhr
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-rose-500" aria-hidden="true" />
            <span>Resting HR (bpm)</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRmssd((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showRmssd
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-cyan-500" aria-hidden="true" />
            <span>Avg RMSSD (ms)</span>
          </button>
        </div>

        <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {active ? (
            <span className="flex flex-wrap items-center gap-3">
              <span>{active.day.fullLabel}</span>
              <span className="text-rose-600 dark:text-rose-400">
                RHR {active.day.restingHrBpm !== null ? `${active.day.restingHrBpm.toFixed(1)} bpm` : '--'}
              </span>
              <span className="text-cyan-600 dark:text-cyan-400">
                RMSSD {active.day.avgRmssdMs !== null ? `${active.day.avgRmssdMs.toFixed(1)} ms` : '--'}
              </span>
              <span>
                {active.day.sessionCount} session{active.day.sessionCount === 1 ? '' : 's'}
              </span>
            </span>
          ) : (
            <span>Hover or tap any day to inspect</span>
          )}
        </div>
      </div>

      <div
        ref={plotBoxRef}
        className={fillContainer ? 'relative min-h-0 flex-1 w-full' : 'relative w-full'}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className={
            fillContainer
              ? 'h-full w-full cursor-crosshair touch-none overflow-visible'
              : 'w-full cursor-crosshair touch-none overflow-visible'
          }
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="7-day resting heart rate and average RMSSD recovery trend"
        >
          {/* Horizontal gridlines + Left (RHR) & Right (RMSSD) Axis Ticks */}
          {tickFracs.map((frac, i) => {
            const y = padT + plotH - frac * plotH;
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={padL + plotW}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800/80"
                  strokeWidth="1"
                />
                {showRhr && (
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-rose-500/80 font-mono text-[10px] tabular-nums"
                  >
                    {hrTicks[i]}
                  </text>
                )}
                {showRmssd && (
                  <text
                    x={padL + plotW + 8}
                    y={y + 3.5}
                    textAnchor="start"
                    className="fill-cyan-500/80 font-mono text-[10px] tabular-nums"
                  >
                    {rmssdTicks[i]}
                  </text>
                )}
              </g>
            );
          })}

          {/* Vertical day guides & X labels */}
          {coords.map((c, idx) => (
            <g key={c.day.dateKey}>
              <line
                x1={c.x}
                y1={padT}
                x2={c.x}
                y2={padT + plotH}
                className="stroke-slate-100 dark:stroke-slate-800/50"
                strokeWidth="1"
              />
              <text
                x={c.x}
                y={vbH - 6}
                textAnchor={idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle'}
                className={`font-mono text-[10px] tabular-nums ${
                  c.day.sessionCount > 0
                    ? 'fill-slate-600 dark:fill-slate-300'
                    : 'fill-slate-400 dark:fill-slate-600'
                }`}
              >
                {c.day.shortLabel}
              </text>
            </g>
          ))}

          {/* Resting HR Trend Line */}
          {showRhr && rhrSegments && (
            <polyline
              fill="none"
              stroke="#F43F5E"
              strokeWidth="2"
              strokeDasharray="5 3"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={rhrSegments}
            />
          )}

          {/* Avg RMSSD Trend Line */}
          {showRmssd && rmssdSegments && (
            <polyline
              fill="none"
              stroke="#06B6D4"
              strokeWidth="2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={rmssdSegments}
            />
          )}

          {/* Data points */}
          {coords.map((c) => (
            <g key={`pts-${c.day.dateKey}`}>
              {showRhr && c.rhrY !== null && (
                <circle
                  cx={c.x}
                  cy={c.rhrY}
                  r="4"
                  fill="#F43F5E"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              )}
              {showRmssd && c.rmssdY !== null && (
                <circle
                  cx={c.x}
                  cy={c.rmssdY}
                  r="4.2"
                  fill="#06B6D4"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              )}
            </g>
          ))}

          {/* Active Crosshair */}
          {active && (
            <line
              x1={active.x}
              y1={padT}
              x2={active.x}
              y2={padT + plotH}
              stroke="#94A3B8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

interface LongTermHrvTrendChartProps {
  points: SessionHrvTrendPoint[];
  height?: number;
  fillContainer?: boolean;
}

function computeLinearTrendCoords(
  series: {x: number; y: number | null}[],
): {x1: number; y1: number; x2: number; y2: number} | null {
  const valid = series.filter((p): p is {x: number; y: number} => p.y !== null);
  if (valid.length < 3) return null;

  const n = valid.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const p of valid) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumXX += p.x * p.x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-6) return null;

  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;
  const x1 = valid[0].x;
  const x2 = valid[n - 1].x;
  return {
    x1,
    y1: slope * x1 + intercept,
    x2,
    y2: slope * x2 + intercept,
  };
}

export const LongTermHrvTrendChart: React.FC<LongTermHrvTrendChartProps> = ({
  points,
  height = 240,
  fillContainer = false,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const plotBoxRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showRmssd, setShowRmssd] = useState(true);
  const [showSdnn, setShowSdnn] = useState(true);
  const [showTrendline, setShowTrendline] = useState(true);
  const containerSize = useContainerSize(plotBoxRef);

  const padL = 44;
  const padR = 20;
  const padT = 16;
  const padB = 28;
  const vbW = containerSize.width > 160 ? containerSize.width : DEFAULT_VB_W;
  const vbH = fillContainer && containerSize.height > 160 ? containerSize.height : height;
  const plotW = vbW - PAD_L - padR;
  const plotH = vbH - padT - padB;

  const {
    maxY,
    coords,
    rmssdPath,
    sdnnPath,
    rmssdTrend,
    sdnnTrend,
    yTicks,
    xTicks,
  } = useMemo(() => {
    const buildSvgPath = (items: ({x: number; y: number} | null)[]): string => {
      let d = '';
      let penDown = false;
      for (const pt of items) {
        if (!pt) {
          penDown = false;
          continue;
        }
        d += `${penDown ? ' L ' : 'M '}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
        penDown = true;
      }
      return d.trim();
    };

    if (points.length === 0) {
      return {
        maxY: 100,
        coords: [] as {
          x: number;
          rmssdY: number | null;
          sdnnY: number | null;
          point: SessionHrvTrendPoint;
        }[],
        rmssdPath: '',
        sdnnPath: '',
        rmssdTrend: null as {x1: number; y1: number; x2: number; y2: number} | null,
        sdnnTrend: null as {x1: number; y1: number; x2: number; y2: number} | null,
        yTicks: [0, 25, 50, 75, 100],
        xTicks: [] as {x: number; label: string}[],
      };
    }

    let hi = 25;
    for (const p of points) {
      if (showRmssd && p.rmssdMs !== null && p.rmssdMs > hi) hi = p.rmssdMs;
      if (showSdnn && p.sdnnMs !== null && p.sdnnMs > hi) hi = p.sdnnMs;
    }
    const maxBound = Math.max(30, Math.ceil((hi + 10) / 10) * 10);

    const n = points.length;
    const mapped = points.map((point, idx) => {
      const x = n === 1 ? padL + plotW / 2 : padL + (idx / (n - 1)) * plotW;
      const rmssdY =
        point.rmssdMs !== null ? padT + plotH - (point.rmssdMs / maxBound) * plotH : null;
      const sdnnY =
        point.sdnnMs !== null ? padT + plotH - (point.sdnnMs / maxBound) * plotH : null;
      return {x, rmssdY, sdnnY, point};
    });

    const rPath = buildSvgPath(mapped.map((m) => (m.rmssdY !== null ? {x: m.x, y: m.rmssdY} : null)));
    const sPath = buildSvgPath(mapped.map((m) => (m.sdnnY !== null ? {x: m.x, y: m.sdnnY} : null)));

    const clampTrendY = (t: {x1: number; y1: number; x2: number; y2: number} | null) => {
      if (!t) return null;
      const minCoordY = padT;
      const maxCoordY = padT + plotH;
      return {
        x1: t.x1,
        y1: Math.max(minCoordY, Math.min(maxCoordY, t.y1)),
        x2: t.x2,
        y2: Math.max(minCoordY, Math.min(maxCoordY, t.y2)),
      };
    };

    const rTrend = clampTrendY(
      computeLinearTrendCoords(mapped.map((m) => ({x: m.x, y: m.rmssdY}))),
    );
    const sTrend = clampTrendY(
      computeLinearTrendCoords(mapped.map((m) => ({x: m.x, y: m.sdnnY}))),
    );

    const fractions = fillContainer && vbH > 380 ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.25, 0.5, 0.75, 1];
    const ticksY = fractions.map((f) => Math.round(maxBound * f));

    const ticksX: {x: number; label: string}[] = [];
    const maxXTicks = vbW > 950 ? 9 : 6;
    const xCount = Math.min(maxXTicks, n);
    if (n === 1) {
      ticksX.push({x: mapped[0].x, label: mapped[0].point.shortDateLabel});
    } else {
      for (let i = 0; i < xCount; i++) {
        const idx = Math.round((i * (n - 1)) / Math.max(1, xCount - 1));
        ticksX.push({
          x: mapped[idx].x,
          label: mapped[idx].point.shortDateLabel,
        });
      }
    }

    return {
      maxY: maxBound,
      coords: mapped,
      rmssdPath: rPath,
      sdnnPath: sPath,
      rmssdTrend: rTrend,
      sdnnTrend: sTrend,
      yTicks: ticksY,
      xTicks: ticksX,
    };
  }, [points, plotW, plotH, vbW, vbH, fillContainer, showRmssd, showSdnn]);

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current || coords.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * vbW;
    if (coords.length === 1) {
      setHoverIdx(0);
      return;
    }
    const clamped = Math.max(padL, Math.min(padL + plotW, relX));
    const idx = Math.round(((clamped - padL) / plotW) * (coords.length - 1));
    setHoverIdx(Math.max(0, Math.min(coords.length - 1, idx)));
  };

  const active = hoverIdx !== null && coords[hoverIdx] ? coords[hoverIdx] : null;

  return (
    <div
      className={
        fillContainer ? 'flex min-h-0 flex-1 flex-col w-full select-none' : 'w-full select-none'
      }
    >
      <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowRmssd((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showRmssd
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-cyan-500" aria-hidden="true" />
            <span>RMSSD (ms)</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSdnn((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showSdnn
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
            }`}
          >
            <span className="h-2 w-2 rounded-xs bg-amber-500" aria-hidden="true" />
            <span>SDNN (ms)</span>
          </button>
          {points.length >= 3 && (
            <button
              type="button"
              onClick={() => setShowTrendline((v) => !v)}
              className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showTrendline
                  ? 'border-slate-400/50 bg-slate-500/10 text-slate-700 dark:text-slate-200'
                  : 'border-slate-200 text-slate-400 dark:border-slate-800 dark:text-slate-500'
              }`}
            >
              <span className="h-0.5 w-3 bg-slate-500 dark:bg-slate-400" aria-hidden="true" />
              <span>Trendline</span>
            </button>
          )}
        </div>

        <div className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          {active ? (
            <span className="flex flex-wrap items-center gap-3">
              <span className="max-w-[180px] truncate font-sans font-medium text-slate-700 dark:text-slate-200">
                {active.point.title}
              </span>
              <span>{active.point.fullDateLabel}</span>
              <span className="text-cyan-600 dark:text-cyan-400">
                RMSSD {active.point.rmssdMs !== null ? `${active.point.rmssdMs.toFixed(1)} ms` : '--'}
              </span>
              <span className="text-amber-600 dark:text-amber-400">
                SDNN {active.point.sdnnMs !== null ? `${active.point.sdnnMs.toFixed(1)} ms` : '--'}
              </span>
              <span>
                {active.point.meanBpm !== null ? `${active.point.meanBpm.toFixed(0)} bpm` : ''}
              </span>
            </span>
          ) : points.length === 1 ? (
            <span>Record more sessions to plot multi-session progression</span>
          ) : (
            <span>Hover or tap any session point to inspect</span>
          )}
        </div>
      </div>

      <div
        ref={plotBoxRef}
        className={fillContainer ? 'relative min-h-0 flex-1 w-full' : 'relative w-full'}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vbW} ${vbH}`}
          className={
            fillContainer
              ? 'h-full w-full cursor-crosshair touch-none overflow-visible'
              : 'w-full cursor-crosshair touch-none overflow-visible'
          }
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="Long-term RMSSD and SDNN trend across stored sessions"
        >
          {/* Horizontal gridlines & ms Y-axis ticks */}
          {yTicks.map((val) => {
            const y = padT + plotH - (val / Math.max(1, maxY)) * plotH;
            return (
              <g key={val}>
                <line
                  x1={padL}
                  y1={y}
                  x2={padL + plotW}
                  y2={y}
                  className="stroke-slate-200 dark:stroke-slate-800/80"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
                >
                  {val}
                </text>
              </g>
            );
          })}

          {/* X-axis session date ticks */}
          {xTicks.map((t, i) => (
            <text
              key={`${t.label}-${i}`}
              x={t.x}
              y={vbH - 6}
              textAnchor={
                xTicks.length === 1
                  ? 'middle'
                  : i === 0
                    ? 'start'
                    : i === xTicks.length - 1
                      ? 'end'
                      : 'middle'
              }
              className="fill-slate-400 font-mono text-[10px] tabular-nums dark:fill-slate-500"
            >
              {t.label}
            </text>
          ))}

          {/* Optional Linear Progression Trendlines */}
          {showTrendline && showSdnn && sdnnTrend && (
            <line
              x1={sdnnTrend.x1}
              y1={sdnnTrend.y1}
              x2={sdnnTrend.x2}
              y2={sdnnTrend.y2}
              stroke="#F59E0B"
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="2 4"
            />
          )}
          {showTrendline && showRmssd && rmssdTrend && (
            <line
              x1={rmssdTrend.x1}
              y1={rmssdTrend.y1}
              x2={rmssdTrend.x2}
              y2={rmssdTrend.y2}
              stroke="#06B6D4"
              strokeOpacity="0.45"
              strokeWidth="1.5"
              strokeDasharray="2 4"
            />
          )}

          {/* SDNN Trajectory */}
          {showSdnn && sdnnPath && (
            <path
              fill="none"
              stroke="#F59E0B"
              strokeWidth="2"
              strokeDasharray="5 3"
              strokeLinejoin="round"
              strokeLinecap="round"
              d={sdnnPath}
            />
          )}

          {/* RMSSD Trajectory */}
          {showRmssd && rmssdPath && (
            <path
              fill="none"
              stroke="#06B6D4"
              strokeWidth="2.4"
              strokeLinejoin="round"
              strokeLinecap="round"
              d={rmssdPath}
            />
          )}

          {/* Session Nodes */}
          {coords.map((c) => (
            <g key={c.point.sessionId}>
              {c.point.isSelected && (
                <line
                  x1={c.x}
                  y1={padT}
                  x2={c.x}
                  y2={padT + plotH}
                  stroke="#06B6D4"
                  strokeOpacity="0.25"
                  strokeWidth="1.5"
                />
              )}
              {showSdnn && c.sdnnY !== null && (
                <circle
                  cx={c.x}
                  cy={c.sdnnY}
                  r={c.point.isSelected ? 4.8 : 3.6}
                  fill="#F59E0B"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              )}
              {showRmssd && c.rmssdY !== null && (
                <circle
                  cx={c.x}
                  cy={c.rmssdY}
                  r={c.point.isSelected ? 5 : 3.8}
                  fill="#06B6D4"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              )}
            </g>
          ))}

          {/* Active Hover Crosshair */}
          {active && (
            <g>
              <line
                x1={active.x}
                y1={padT}
                x2={active.x}
                y2={padT + plotH}
                stroke="#94A3B8"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              {showSdnn && active.sdnnY !== null && (
                <circle
                  cx={active.x}
                  cy={active.sdnnY}
                  r="5.5"
                  fill="#F59E0B"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              )}
              {showRmssd && active.rmssdY !== null && (
                <circle
                  cx={active.x}
                  cy={active.rmssdY}
                  r="5.5"
                  fill="#06B6D4"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              )}
            </g>
          )}
        </svg>
      </div>
    </div>
  );
};



