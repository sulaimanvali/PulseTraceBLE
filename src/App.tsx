import React, {useEffect, useRef, useState} from 'react';
import {
  Activity,
  AlertCircle,
  Bluetooth,
  Cloud,
  ExternalLink,
  FolderClock,
  HeartPulse,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  Moon,
  Square,
  Sun,
  Table2,
  X,
} from 'lucide-react';
import {ErrorBoundary} from './components/ErrorBoundary';
import {HrvAnalysisView} from './components/HrvAnalysisView';
import {LiveMonitorView} from './components/LiveMonitorView';
import {PWAInstallButton} from './components/PWAInstallButton';
import {SampleLogView} from './components/SampleLogView';
import {SessionsView} from './components/SessionsView';
import {useCloudSync} from './hooks/useCloudSync';
import {useHeartRateLogger} from './hooks/useHeartRateLogger';
import {useWakeLock} from './hooks/useWakeLock';
import type {AppTab, HRSession} from './types/telemetry';
import {loadSavedAge, saveUserAge} from './utils/profile';

const NAV_ITEMS: {id: AppTab; label: string; mobileLabel: string; icon: React.ComponentType<{className?: string}>}[] = [
  {id: 'monitor', label: 'Live Monitor', mobileLabel: 'Monitor', icon: HeartPulse},
  {id: 'hrv', label: 'HRV Analysis', mobileLabel: 'HRV', icon: Activity},
  {id: 'log', label: 'Sample Log', mobileLabel: 'Samples', icon: Table2},
  {id: 'sessions', label: 'Sessions', mobileLabel: 'Sessions', icon: FolderClock},
];

function AppWorkspace() {
  const [activeTab, setActiveTab] = useState<AppTab>('monitor');
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return true;
    return document.documentElement.classList.contains('dark');
  });
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [fitWindow, setFitWindow] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('pulsetrace_fit_window');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [ageYears, setAgeYears] = useState<number>(() => loadSavedAge());

  const handleChangeAge = (nextAge: number) => {
    setAgeYears(saveUserAge(nextAge));
  };

  const autoSyncRef = useRef<((session: HRSession) => Promise<boolean>) | null>(null);
  const logger = useHeartRateLogger((finalized) => {
    void autoSyncRef.current?.(finalized);
  });
  const cloudSync = useCloudSync(logger.mergeCloudSessions);
  autoSyncRef.current = cloudSync.syncSessionToCloud;

  const wakeLock = useWakeLock();

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const toggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    if (nextDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    try {
      localStorage.setItem('pulsetrace_theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage failures
    }
  };

  const toggleFitWindow = () => {
    const nextFit = !fitWindow;
    setFitWindow(nextFit);
    try {
      localStorage.setItem('pulsetrace_fit_window', String(nextFit));
    } catch {
      // Ignore storage failures
    }
  };

  const handleConnectBle = async () => {
    await logger.connectBleSensor();
    if (wakeLock.isSupported) {
      wakeLock.requestWakeLock().catch(() => {});
    }
  };

  const handleStartSimulator = async () => {
    await logger.startSimulator();
    if (wakeLock.isSupported) {
      wakeLock.requestWakeLock().catch(() => {});
    }
  };

  const handleStopSession = async () => {
    await logger.stopSession();
    await wakeLock.releaseWakeLock();
  };

  const handleToggleWakeLock = async () => {
    if (wakeLock.isWakeLocked) {
      await wakeLock.releaseWakeLock();
    } else {
      await wakeLock.requestWakeLock();
    }
  };

  const handleInspectSession = (id: string) => {
    logger.setInspectedSessionId(id);
    setActiveTab('hrv');
  };

  const handleSaveToCloud = async (session: HRSession) => {
    let targetUser = cloudSync.user;
    if (!targetUser) {
      targetUser = await cloudSync.signInWithGoogle();
    }
    if (targetUser) {
      await cloudSync.syncSessionToCloud(session, targetUser);
    }
  };

  const handleDeleteSession = async (id: string) => {
    await logger.deleteSavedSession(id);
    await cloudSync.deleteCloudSession(id);
  };

  const isStreaming = logger.connectionMode !== 'idle';
  const accountLabel =
    cloudSync.user?.displayName ||
    cloudSync.user?.email?.split('@')[0] ||
    'Cloud Active';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-[#090D14] dark:text-slate-100">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#090D14]/90">
        <div
          className={`mx-auto flex h-[52px] items-center justify-between gap-8 px-4 sm:h-16 sm:px-6 ${
            fitWindow ? 'w-full lg:px-8' : 'max-w-7xl'
          }`}
        >
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('monitor')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-white"
          >
            PulseTrace
          </button>

          {/* Zone 2: Desktop Single-Line Navigation */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'text-slate-900 dark:text-white'
                      : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      className="absolute right-0 bottom-0 left-0 h-0.5 rounded-full bg-rose-500"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            {!isStreaming ? (
              <button
                type="button"
                onClick={handleConnectBle}
                disabled={logger.isConnecting}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-rose-500 disabled:opacity-60 whitespace-nowrap shrink-0 sm:px-4 sm:text-sm"
              >
                <Bluetooth className="h-4 w-4" aria-hidden="true" />
                <span>{logger.isConnecting ? 'Scanning...' : 'Connect BLE'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopSession}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 sm:px-4 sm:text-sm dark:bg-rose-600 dark:hover:bg-rose-500"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Stop & Save</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main
        className={`mx-auto px-4 pt-4 pb-24 sm:px-6 sm:pt-6 md:pb-12 ${
          fitWindow ? 'w-full lg:px-8' : 'max-w-7xl'
        }`}
      >
        {/* Workspace Utility Strip (PWA Install, Offline Notice, Width & Theme Switch) */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {!isOnline ? (
              <span className="font-medium text-amber-600 dark:text-amber-400">
                Offline mode · Local BLE logging and CSV export active
              </span>
            ) : logger.inspectedSession ? (
              <span className="font-mono tabular-nums">
                Active dataset: {logger.inspectedSession.title} ({logger.inspectedSession.samples.length} samples)
              </span>
            ) : (
              <span>Bluetooth Low Energy Heart Rate & HRV Telemetry</span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cloudSync.user ? (
              <div className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-700 dark:text-emerald-300">
                <Cloud className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="max-w-[140px] truncate font-medium">{accountLabel}</span>
                <button
                  type="button"
                  onClick={() => void cloudSync.signOutUser()}
                  className="ml-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-black/5 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/10 dark:hover:text-white"
                  title="Sign out of cloud sync"
                  aria-label="Sign out of cloud sync"
                >
                  <LogOut className="h-3 w-3" aria-hidden="true" />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void cloudSync.signInWithGoogle()}
                disabled={cloudSync.isSigningIn}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap shrink-0 dark:border-slate-800 dark:bg-[#111722] dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <LogIn className="h-3.5 w-3.5 text-cyan-500" aria-hidden="true" />
                <span>{cloudSync.isSigningIn ? 'Signing in...' : 'Sign in to Cloud'}</span>
              </button>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={toggleFitWindow}
              className="hidden min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 md:inline-flex dark:border-slate-800 dark:bg-[#111722] dark:text-slate-300 dark:hover:bg-slate-800"
              title={fitWindow ? 'Constrain layout to centered width' : 'Expand layout to fit PC window width'}
              aria-label={fitWindow ? 'Switch to centered layout' : 'Fit layout to window'}
            >
              {fitWindow ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Standard Width</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Fit Window</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-800 dark:bg-[#111722] dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {isDark ? (
                <>
                  <Sun className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Error Alert Banner (BLE or Cloud Sync) */}
        {(logger.errorMessage || cloudSync.cloudError) && (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-300"
          >
            <div className="flex flex-wrap items-center gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{logger.errorMessage ?? cloudSync.cloudError}</span>
              {logger.errorMessage && logger.isBleBlockedByPolicy && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-rose-500/40 bg-white/80 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-white whitespace-nowrap shrink-0 dark:bg-rose-950/50 dark:text-rose-200 dark:hover:bg-rose-950"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open in New Tab</span>
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                logger.clearError();
                cloudSync.clearCloudError();
              }}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-rose-500/20"
              aria-label="Dismiss error"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Active View */}
        {activeTab === 'monitor' && (
          <LiveMonitorView
            isBleSupported={logger.isBleSupported}
            isBleBlockedByPolicy={logger.isBleBlockedByPolicy}
            connectionMode={logger.connectionMode}
            isConnecting={logger.isConnecting}
            isPaused={logger.isPaused}
            deviceName={logger.deviceName}
            batteryLevel={logger.batteryLevel}
            batteryHistory={logger.batteryHistory}
            session={logger.inspectedSession}
            hrvWindowSec={logger.hrvWindowSec}
            onChangeHrvWindow={logger.setHrvWindowSec}
            ageYears={ageYears}
            onChangeAge={handleChangeAge}
            maxHrConfig={logger.maxHrConfig}
            onChangeMaxHr={logger.setMaxHrConfig}
            simulatorProfile={logger.simulatorProfile}
            onChangeSimProfile={logger.setSimulatorProfile}
            onConnectBle={handleConnectBle}
            onStartSimulator={handleStartSimulator}
            onTogglePause={logger.togglePause}
            onStopSession={handleStopSession}
            wakeLockSupported={wakeLock.isSupported}
            isWakeLocked={wakeLock.isWakeLocked}
            onToggleWakeLock={handleToggleWakeLock}
            alertSettings={logger.alertSettings}
            onUpdateAlertSettings={logger.updateAlertSettings}
            activeAlert={logger.activeAlert}
            onDismissAlert={logger.dismissActiveAlert}
            onTriggerTestAlert={logger.triggerTestAlert}
          />
        )}

        {activeTab === 'hrv' && (
          <HrvAnalysisView
            session={logger.inspectedSession}
            allSessions={
              logger.activeSession
                ? [
                    logger.activeSession,
                    ...logger.savedSessions.filter((s) => s.id !== logger.activeSession?.id),
                  ]
                : logger.savedSessions
            }
            ageYears={ageYears}
            onChangeAge={handleChangeAge}
            maxHrConfig={logger.maxHrConfig}
            onChangeMaxHr={logger.setMaxHrConfig}
            isSignedIn={Boolean(cloudSync.user)}
            isCloudSynced={
              logger.inspectedSession
                ? cloudSync.cloudSessionIds.has(logger.inspectedSession.id)
                : false
            }
            isSavingCloud={
              logger.inspectedSession
                ? Boolean(cloudSync.savingSessionIds[logger.inspectedSession.id])
                : false
            }
            onSaveToCloud={(sess) => void handleSaveToCloud(sess)}
          />
        )}

        {activeTab === 'log' && <SampleLogView session={logger.inspectedSession} />}

        {activeTab === 'sessions' && (
          <SessionsView
            sessions={logger.savedSessions}
            inspectedSessionId={logger.inspectedSession?.id ?? null}
            ageYears={ageYears}
            onInspectSession={handleInspectSession}
            onDeleteSession={(id) => void handleDeleteSession(id)}
            isSignedIn={Boolean(cloudSync.user)}
            userDisplayName={accountLabel}
            isSigningIn={cloudSync.isSigningIn}
            isSyncingAll={cloudSync.isSyncingAll}
            cloudSessionIds={cloudSync.cloudSessionIds}
            savingSessionIds={cloudSync.savingSessionIds}
            onSignIn={() => void cloudSync.signInWithGoogle()}
            onSaveSessionToCloud={(sess) => void handleSaveToCloud(sess)}
            onSyncAllToCloud={() => void cloudSync.syncAllLocalToCloud(logger.savedSessions)}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Navigation (< md) */}
      <nav
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md md:hidden dark:border-slate-800/90 dark:bg-[#090D14]/95"
        aria-label="Mobile navigation"
      >
        <div className="grid h-[58px] grid-cols-4 items-center">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[44px] flex-col items-center justify-center transition-colors ${
                  active
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="mt-0.5 text-[11px] font-medium tracking-tight">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppWorkspace />
    </ErrorBoundary>
  );
}
