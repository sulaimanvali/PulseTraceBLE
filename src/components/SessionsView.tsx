import React from 'react';
import {Cloud, CloudUpload, Download, Eye, FileText, LogIn, Trash2} from 'lucide-react';
import type {HRSession} from '../types/telemetry';
import {
  buildCsvFilename,
  downloadTextFile,
  formatDuration,
  generateRrOnlyCsv,
  generateSessionCsv,
  summarizeSessionHRV,
} from '../utils/hrv';
import {exportClinicalHrvPdfReport} from '../utils/pdfReport';

interface SessionsViewProps {
  sessions: HRSession[];
  inspectedSessionId: string | null;
  ageYears?: number;
  onInspectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  isSignedIn: boolean;
  userDisplayName: string | null;
  isSigningIn: boolean;
  isSyncingAll: boolean;
  cloudSessionIds: Set<string>;
  savingSessionIds: Record<string, boolean>;
  onSignIn: () => void;
  onSaveSessionToCloud: (session: HRSession) => void;
  onSyncAllToCloud: () => void;
}

export const SessionsView: React.FC<SessionsViewProps> = ({
  sessions,
  inspectedSessionId,
  ageYears,
  onInspectSession,
  onDeleteSession,
  isSignedIn,
  userDisplayName,
  isSigningIn,
  isSyncingAll,
  cloudSessionIds,
  savingSessionIds,
  onSignIn,
  onSaveSessionToCloud,
  onSyncAllToCloud,
}) => {
  const unsyncedCount = sessions.filter(
    (s) => s.samples.length > 0 && !cloudSessionIds.has(s.id),
  ).length;

  if (sessions.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center dark:border-slate-800/90 dark:bg-[#111722]">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          No Saved Sessions Yet
        </h2>
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
          Sessions are saved locally in IndexedDB and sync to your private cloud account when signed in.
        </p>
        {!isSignedIn && (
          <button
            type="button"
            onClick={onSignIn}
            disabled={isSigningIn}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-rose-500 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>{isSigningIn ? 'Signing in...' : 'Sign in to Load Cloud Sessions'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800/90 dark:bg-[#111722]">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Recorded Sessions ({sessions.length})
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {isSignedIn
              ? `Cloud sync active for ${userDisplayName ?? 'your account'} · ${sessions.length - unsyncedCount} of ${sessions.length} backed up in Firestore`
              : 'Stored offline on this device. Sign in with Google to save sessions to the cloud and access them across devices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isSignedIn ? (
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-rose-500 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isSigningIn ? 'Signing in...' : 'Sign in to Save to Cloud'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSyncAllToCloud}
              disabled={isSyncingAll || unsyncedCount === 0}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-xs font-medium text-cyan-700 transition-colors hover:bg-cyan-500/20 disabled:opacity-50 whitespace-nowrap shrink-0 dark:text-cyan-300"
            >
              <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isSyncingAll
                  ? 'Syncing...'
                  : unsyncedCount > 0
                    ? `Sync All to Cloud (${unsyncedCount})`
                    : 'All Synced to Cloud'}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:divide-slate-800/80 dark:border-slate-800/90 dark:bg-[#111722]">
        {sessions.map((sess) => {
          const summary = summarizeSessionHRV(sess.samples);
          const durationMs =
            sess.samples.length > 0 ? sess.samples[sess.samples.length - 1].elapsedMs : 0;
          const isSelected = sess.id === inspectedSessionId;
          const isSynced = cloudSessionIds.has(sess.id);
          const isSaving = Boolean(savingSessionIds[sess.id]);

          return (
            <div
              key={sess.id}
              className={`flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between ${
                isSelected ? 'bg-slate-50 dark:bg-slate-800/30' : ''
              }`}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {sess.title}
                  </span>
                  <span className="text-xs text-slate-400">·</span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {sess.mode === 'ble' ? 'BLE Sensor' : 'Simulator'}
                  </span>
                  {isSignedIn && (
                    <>
                      <span className="text-xs text-slate-400">·</span>
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium ${
                          isSynced
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isSynced ? 'Saved in Cloud' : 'Local Only'}</span>
                      </span>
                    </>
                  )}
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                  <span>{new Date(sess.startedAtMs).toLocaleDateString()}</span>
                  <span>Duration {formatDuration(durationMs)}</span>
                  <span>{sess.samples.length} samples</span>
                  <span className="text-rose-600 dark:text-rose-400">
                    Avg {summary.meanBpm !== null ? `${summary.meanBpm.toFixed(0)} bpm` : '--'}
                  </span>
                  <span className="text-cyan-600 dark:text-cyan-400">
                    RMSSD {summary.rmssdMs !== null ? `${summary.rmssdMs.toFixed(1)} ms` : '--'}
                  </span>
                  <span className="text-amber-600 dark:text-amber-400">
                    SDNN {summary.sdnnMs !== null ? `${summary.sdnnMs.toFixed(1)} ms` : '--'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isSignedIn && (
                  <button
                    type="button"
                    onClick={() => onSaveSessionToCloud(sess)}
                    disabled={isSaving || sess.samples.length === 0}
                    className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      isSynced
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300'
                        : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300'
                    }`}
                  >
                    <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isSaving ? 'Saving...' : isSynced ? 'Update Cloud' : 'Save to Cloud'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onInspectSession(sess.id)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Inspect</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportClinicalHrvPdfReport(sess, sessions, sess.maxHrConfig, ageYears)}
                  disabled={sess.samples.length === 0}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      buildCsvFilename(sess, 'telemetry'),
                      generateSessionCsv(sess),
                    )
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      buildCsvFilename(sess, 'rr-intervals'),
                      generateRrOnlyCsv(sess),
                    )
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>RR CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(sess.id)}
                  className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:border-rose-500/40 hover:text-rose-600 dark:border-slate-800 dark:text-slate-400 dark:hover:text-rose-400"
                  aria-label={`Delete session ${sess.title}`}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
