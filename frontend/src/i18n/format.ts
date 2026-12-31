import { useSettingsStore } from '../stores/useSettingsStore';
import { t } from './translations';

export function formatDateTime(value: string, timeOnly = false): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return t('ui_date_unavailable', useSettingsStore.getState().getEffectiveLanguage(), 'Date unavailable');
  return new Intl.DateTimeFormat(useSettingsStore.getState().getEffectiveLanguage(), timeOnly
    ? { hour: '2-digit', minute: '2-digit' }
    : { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatNumber(value: number, digits = 1, minimumDigits = 0): string {
  return new Intl.NumberFormat(useSettingsStore.getState().getEffectiveLanguage(), {
    maximumFractionDigits: digits, minimumFractionDigits: minimumDigits,
  }).format(value);
}


/** Remaining durations always include hours; round up partial seconds. */
export function formatDownloadDuration(seconds?: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  const rounded = Math.ceil(seconds);
  if (!Number.isSafeInteger(rounded)) return '';
  const language = useSettingsStore.getState().getEffectiveLanguage();
  const values = [Math.floor(rounded / 3600), Math.floor(rounded % 3600 / 60), rounded % 60];
  const units = ['hour', 'minute', 'second'] as const;
  return units.map((unit, index) => new Intl.NumberFormat(language, {
    style: 'unit', unit, unitDisplay: 'narrow', maximumFractionDigits: 0,
  }).format(values[index])).join(' ');
}


/**
 * Compact relative time for recent lists ("8m ago", "Yesterday", "2d ago").
 * Falls back to an absolute date beyond a week or for invalid input.
 */
export function formatRelativeTime(value: string, now: Date = new Date()): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return formatDateTime(value);
  const language = useSettingsStore.getState().getEffectiveLanguage();
  const diffMs = now.getTime() - date.getTime();
  if (diffMs < 0) return formatDateTime(value);
  const minutes = Math.floor(diffMs / 60000);
  const useUnit = (n: number, unit: 'minute' | 'hour' | 'day') =>
    new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'narrow', maximumFractionDigits: 0 }).format(n);
  if (minutes < 1) return useUnit(0, 'minute');
  if (minutes < 60) return useUnit(minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return useUnit(hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days === 1) return new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-1, 'day');
  if (days < 7) return useUnit(days, 'day');
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(date);
}
