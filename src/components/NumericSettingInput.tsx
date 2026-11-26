import React, {useEffect, useState} from 'react';

interface NumericSettingInputProps {
  value: number;
  min: number;
  max: number;
  onChangeValue: (next: number) => void;
  ariaLabel: string;
  className?: string;
}

export const NumericSettingInput: React.FC<NumericSettingInputProps> = ({
  value,
  min,
  max,
  onChangeValue,
  ariaLabel,
  className = '',
}) => {
  const [draft, setDraft] = useState<string>(String(value));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(value));
    }
  }, [value, isFocused]);

  const commitDraft = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setDraft(String(value));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, Math.round(parsed)));
    setDraft(String(clamped));
    if (clamped !== value) {
      onChangeValue(clamped);
    }
  };

  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      value={draft}
      aria-label={ariaLabel}
      onFocus={() => setIsFocused(true)}
      onChange={(e) => {
        const nextRaw = e.target.value;
        setDraft(nextRaw);
        const parsed = Number(nextRaw);
        if (nextRaw.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) {
          onChangeValue(Math.round(parsed));
        }
      }}
      onBlur={() => {
        setIsFocused(false);
        commitDraft(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commitDraft(draft);
          (e.currentTarget as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
};
