import React, {useMemo, useState} from 'react';
import {ArrowDownUp, Download} from 'lucide-react';
import type {HRSession} from '../types/telemetry';
import {
  buildCsvFilename,
  downloadTextFile,
  formatClockTime,
  formatDuration,
  generateRrOnlyCsv,
  generateSessionCsv,
} from '../utils/hrv';

interface SampleLogViewProps {
  session: HRSession | null;
}

export const SampleLogView: React.FC<SampleLogViewProps> = ({session}) => {
  const [newestFirst, setNewestFirst] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<'all' | 'ble-rr' | 'unavailable' | 'derived-hr' | 'simulated-rr'>('all');

  const samples = session?.samples ?? [];

  const rows = useMemo(() => {
    const filtered =
      sourceFilter === 'all' ? samples : samples.filter((s) => s.rrSource === sourceFilter);
    return newestFirst ? [...filtered].reverse() : filtered;
  }, [samples, newestFirst, sourceFilter]);

  if (!session || samples.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800/90 dark:bg-[#111722]">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Sample Log Is Empty
        </h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Every BLE heart rate sample and RR interval packet will appear here in chronological precision as soon as logging begins.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800/90 dark:bg-[#111722]">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Every-Sample Telemetry Log
          </h2>
          <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
            {rows.length} of {samples.length} samples · {session.deviceName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 dark:bg-[#0B0F17]">
            {(
              [
                {id: 'all', label: 'All'},
                {id: 'ble-rr', label: 'Raw RR'},
                {id: 'unavailable', label: 'No RR'},
                {id: 'simulated-rr', label: 'Sim'},
                {id: 'derived-hr', label: 'Derived'},
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSourceFilter(opt.id)}
                className={`min-h-[34px] rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sourceFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setNewestFirst((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowDownUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{newestFirst ? 'Newest First' : 'Oldest First'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadTextFile(buildCsvFilename(session, 'telemetry'), generateSessionCsv(session))
            }
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() =>
              downloadTextFile(buildCsvFilename(session, 'rr-intervals'), generateRrOnlyCsv(session))
            }
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>RR CSV</span>
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800/90 dark:bg-[#111722]">
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-[#0D121B] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">Time</th>
                <th className="px-4 py-3 font-medium">Elapsed</th>
                <th className="px-4 py-3 font-medium">HR (bpm)</th>
                <th className="px-4 py-3 font-medium">RR Intervals (ms)</th>
                <th className="px-4 py-3 font-medium">RMSSD (ms)</th>
                <th className="px-4 py-3 font-medium">SDNN (ms)</th>
                <th className="px-4 py-3 font-medium">Source</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {rows.map((s) => (
                <tr
                  key={s.sampleIndex}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/30"
                >
                  <td className="px-4 py-2.5 text-slate-400">{s.sampleIndex}</td>
                  <td className="px-4 py-2.5 text-slate-600 dark:text-slate-300">
                    {formatClockTime(s.timestampMs)}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                    {formatDuration(s.elapsedMs)}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-rose-600 dark:text-rose-400">
                    {s.bpm}
                  </td>
                  <td className="px-4 py-2.5 text-slate-800 dark:text-slate-200">
                    {s.rrIntervalsMs.length > 0 ? (
                      <span>
                        {s.rrIntervalsMs.map((r) => r.toFixed(2)).join(', ')}
                        {s.rawRrTicks && s.rawRrTicks.length > 0 && (
                          <span className="ml-1.5 text-[10px] text-slate-400">
                            [{s.rawRrTicks.join(',')} ticks]
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-slate-400">--</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-cyan-600 dark:text-cyan-400">
                    {s.rmssdMs !== null ? s.rmssdMs.toFixed(2) : '--'}
                  </td>
                  <td className="px-4 py-2.5 text-amber-600 dark:text-amber-400">
                    {s.sdnnMs !== null ? s.sdnnMs.toFixed(2) : '--'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">
                    {s.rrSource === 'ble-rr'
                      ? 'BLE Raw RR'
                      : s.rrSource === 'unavailable'
                        ? 'No RR'
                        : s.rrSource === 'derived-hr'
                          ? 'Derived'
                          : 'Simulated'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
