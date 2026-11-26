const AGE_STORAGE_KEY = 'pulsetrace_user_age';
const MAX_HR_STORAGE_KEY = 'pulsetrace_max_hr';

export const MIN_AGE_YEARS = 13;
export const MAX_AGE_YEARS = 100;
export const DEFAULT_AGE_YEARS = 35;

export const MIN_MAX_HR_BPM = 100;
export const MAX_MAX_HR_BPM = 240;
export const DEFAULT_MAX_HR_BPM = 190;

export function clampAgeYears(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_AGE_YEARS;
  return Math.max(MIN_AGE_YEARS, Math.min(MAX_AGE_YEARS, Math.round(val)));
}

export function clampMaxHrBpm(val: number): number {
  if (!Number.isFinite(val)) return DEFAULT_MAX_HR_BPM;
  return Math.max(MIN_MAX_HR_BPM, Math.min(MAX_MAX_HR_BPM, Math.round(val)));
}

export function loadSavedAge(): number {
  try {
    const raw = localStorage.getItem(AGE_STORAGE_KEY);
    if (!raw) return DEFAULT_AGE_YEARS;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampAgeYears(parsed) : DEFAULT_AGE_YEARS;
  } catch {
    return DEFAULT_AGE_YEARS;
  }
}

export function saveUserAge(ageYears: number): number {
  const clamped = clampAgeYears(ageYears);
  try {
    localStorage.setItem(AGE_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}

export function loadSavedMaxHr(): number {
  try {
    const raw = localStorage.getItem(MAX_HR_STORAGE_KEY);
    if (!raw) return DEFAULT_MAX_HR_BPM;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampMaxHrBpm(parsed) : DEFAULT_MAX_HR_BPM;
  } catch {
    return DEFAULT_MAX_HR_BPM;
  }
}

export function saveMaxHr(maxHrBpm: number): number {
  const clamped = clampMaxHrBpm(maxHrBpm);
  try {
    localStorage.setItem(MAX_HR_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}

/**
 * Tanaka et al. (2001) regression equation: 208 - 0.7 * age
 */
export function estimateMaxHrFromAge(ageYears: number): number {
  const safeAge = clampAgeYears(ageYears);
  return clampMaxHrBpm(Math.round(208 - 0.7 * safeAge));
}
