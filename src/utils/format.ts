import { tr, locale } from '../i18n';
/**
 * Parses a GitHub repository input such as:
 * - "owner/repo"
 * - "https://github.com/owner/repo"
 * - "https://github.com/owner/repo/issues/123"
 * - "github.com/owner/repo.git"
 */
export function parseRepoInput(raw: string): { owner: string; repo: string; fullName: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let cleaned = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^github\.com\//i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0].trim();
  const repo = parts[1].replace(/\.git$/i, '').trim();

  if (!owner || !repo) return null;
  if (!/^[a-zA-Z0-9_.-]+$/.test(owner) || !/^[a-zA-Z0-9_.-]+$/.test(repo)) {
    return null;
  }

  return { owner, repo, fullName: `${owner}/${repo}` };
}

export function parseOrgInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const cleaned = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/^github\.com\//i, '')
    .replace(/^\/+|\/+$/g, '')
    .split('/')[0]
    ?.trim();

  if (!cleaned || !/^[a-zA-Z0-9_.-]+$/.test(cleaned)) return null;
  return cleaned;
}

export function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  return Math.round(value).toLocaleString(locale);
}

export function formatDecimal(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(decimals);
}

export function formatRelativeDate(isoDate: string | null | undefined): string {
  if (!isoDate) return tr('Sin datos');
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return tr('Sin datos');

  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return tr('ahora mismo');
  if (diffMins < 60) return tr('hace {0} min', diffMins);

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return tr('hace {0} h', diffHours);

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return tr('hace {0} d', diffDays);

  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return tr('hace {0} mes{1}', diffMonths, diffMonths === 1 ? '' : locale === 'es-ES' ? 'es' : 's');

  const diffYears = Math.floor(diffMonths / 12);
  return tr('hace {0} año{1}', diffYears, diffYears === 1 ? '' : 's');
}

export function getISODateDaysAgo(days: number): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

export function formatResetCountdown(resetAtMs: number | null): string {
  if (!resetAtMs) return '';
  const diffSec = Math.max(0, Math.ceil((resetAtMs - Date.now()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}
