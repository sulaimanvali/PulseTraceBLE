import React, {useEffect, useState} from 'react';
import {Maximize2, Minimize2} from 'lucide-react';

interface ExpandableChartCardProps {
  title: string;
  subtitle?: React.ReactNode;
  headerExtra?: React.ReactNode;
  className?: string;
  children: (isExpanded: boolean) => React.ReactNode;
}

export const ExpandableChartCard: React.FC<ExpandableChartCardProps> = ({
  title,
  subtitle,
  headerExtra,
  className = '',
  children,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    if (!isExpanded) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  if (isExpanded) {
    return (
      <>
        <div
          className={`rounded-2xl border border-dashed border-slate-200 bg-slate-50/50 p-5 dark:border-slate-800/70 dark:bg-[#111722]/40 ${className}`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-slate-400 dark:text-slate-500">{title}</h3>
            <span className="font-mono text-xs text-slate-400">Expanded to window</span>
          </div>
        </div>

        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${title} expanded view`}
          className="fixed inset-0 z-50 flex flex-col bg-slate-950/70 p-2 backdrop-blur-xs sm:p-4 lg:p-6"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsExpanded(false);
          }}
        >
          <div className="flex h-full w-full min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl sm:p-6 dark:border-slate-800 dark:bg-[#111722]">
            <div className="mb-4 flex shrink-0 flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {title}
                </h2>
                {subtitle && (
                  <div className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    {subtitle}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {headerExtra}
                <button
                  type="button"
                  onClick={() => setIsExpanded(false)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                  aria-label={`Restore ${title} size`}
                >
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Restore</span>
                </button>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col">{children(true)}</div>
          </div>
        </div>
      </>
    );
  }

  return (
    <div
      className={`min-w-0 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800/90 dark:bg-[#111722] ${className}`}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
          {subtitle && (
            <div className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums dark:text-slate-400">
              {subtitle}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {headerExtra}
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap shrink-0 dark:border-slate-800 dark:bg-[#0B0F17] dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            title={`Expand ${title} to fit window`}
            aria-label={`Expand ${title} to fit window`}
          >
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden md:inline">Expand</span>
          </button>
        </div>
      </div>

      {children(false)}
    </div>
  );
};
