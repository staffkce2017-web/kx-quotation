import { Quotation } from '../types';

export const QUOTATION_DRIVE_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbx8_soUZHwgNQc_MrAe9E-PS2ESwLBbUJO64-I7ljlzLuWd6C4iDFd9zcBi7uKwrDII/exec';

export const QUOTATION_DRIVE_FOLDER_ID = '1w66SCEPbcqqKXq2fI9mRx-vwk0J2ZhuG';

export interface UploadQuotationPdfPayload {
  fileName: string;
  mimeType?: 'application/pdf' | string;
  base64Data: string;
  bookingCode?: string;
  quotationNumber: string;
  fileId?: string;
  folderId?: string;
}

export interface DriveQuotationUploadResult {
  success: boolean;
  fileId?: string;
  fileName?: string;
  url?: string;
  error?: string;
}

export function isGoogleDriveUrl(rawUrl?: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      (host === 'drive.google.com' ||
        host.endsWith('.drive.google.com') ||
        host === 'docs.google.com' ||
        host === 'drive.usercontent.google.com')
    );
  } catch {
    return false;
  }
}

export function getQuotationDriveUrl(quotation?: Partial<Quotation> | null): string | undefined {
  if (!quotation) return undefined;
  const candidates = [quotation.driveUrl, quotation.pdfUrl, quotation.fileUrl];
  for (const cand of candidates) {
    if (cand && typeof cand === 'string') {
      const trimmed = cand.trim();
      if (isGoogleDriveUrl(trimmed)) return trimmed;
      if (cand === quotation.driveUrl && /^https?:\/\//i.test(trimmed)) return trimmed;
    }
  }
  return undefined;
}

export type VersionSource =
  | string
  | number
  | Partial<Pick<Quotation, 'fileUpdatedAt' | 'updatedAt' | 'issuedAt'>>
  | null
  | undefined;

export function resolveVersionTimestampMs(versionSource?: VersionSource): string | undefined {
  if (versionSource === null || versionSource === undefined) return undefined;
  if (typeof versionSource === 'number') {
    return Number.isFinite(versionSource) && versionSource > 0
      ? String(Math.trunc(versionSource))
      : undefined;
  }
  if (typeof versionSource === 'object') {
    const picked =
      versionSource.fileUpdatedAt || versionSource.updatedAt || versionSource.issuedAt;
    return resolveVersionTimestampMs(picked);
  }
  const trimmed = String(versionSource).trim();
  if (!trimmed) return undefined;
  if (/^\d{10,16}$/.test(trimmed)) return trimmed;
  const parsedMs = Date.parse(trimmed);
  return Number.isFinite(parsedMs) && parsedMs > 0 ? String(parsedMs) : undefined;
}

/**
 * Append/replace a `?v=<timestamp>` cache-buster when opening or linking a document/PDF
 * without mutating canonical URLs persisted in databases.
 */
export function appendCacheBuster(rawUrl?: string, versionSource?: VersionSource): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  const versionMs = resolveVersionTimestampMs(versionSource);
  if (!versionMs) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return trimmed;
    parsed.searchParams.set('v', versionMs);
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export function getVersionedDriveUrl(
  quotation?: Partial<Quotation> | null,
  fallbackVersion?: VersionSource
): string | undefined {
  const baseUrl = getQuotationDriveUrl(quotation);
  if (!baseUrl) return undefined;
  const ver =
    quotation?.fileUpdatedAt ||
    quotation?.updatedAt ||
    quotation?.issuedAt ||
    fallbackVersion;
  return appendCacheBuster(baseUrl, ver) || baseUrl;
}

function stripBase64DataPrefix(rawBase64: string): string {
  const trimmed = (rawBase64 || '').trim();
  const marker = ';base64,';
  const idx = trimmed.indexOf(marker);
  if (idx >= 0 && trimmed.startsWith('data:')) {
    return trimmed.slice(idx + marker.length);
  }
  return trimmed;
}

function normalizeUploadResponse(raw: any, fallbackFileName: string): DriveQuotationUploadResult {
  if (!raw || typeof raw !== 'object') {
    return { success: false, error: 'Invalid upload response format' };
  }
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  const fileId = typeof raw.fileId === 'string' ? raw.fileId.trim() : '';
  const rawName = typeof raw.fileName === 'string' ? raw.fileName.trim() : '';
  const isCanonicalPattern = (name: string) => /^KX\d{8}-\d+/i.test(name);
  const fileName =
    rawName && (!isCanonicalPattern(fallbackFileName) || isCanonicalPattern(rawName))
      ? rawName
      : fallbackFileName;
  const ok = Boolean(raw.success) && Boolean(url || fileId);
  if (!ok) {
    return {
      success: false,
      fileId: fileId || undefined,
      fileName,
      url: url || undefined,
      error: typeof raw.error === 'string' ? raw.error : 'Google Drive upload did not succeed',
    };
  }
  return {
    success: true,
    fileId: fileId || undefined,
    fileName,
    url: url || (fileId ? `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view` : undefined),
  };
}

let cachedExpressProxyAvailable: boolean | null = null;
const EXPRESS_PROXY_SESSION_KEY = 'kx_upload_proxy_available_v1';

async function isExpressUploadProxyAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return false;
  if (cachedExpressProxyAvailable !== null) return cachedExpressProxyAvailable;

  const host = (window.location.hostname || '').toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') {
    cachedExpressProxyAvailable = true;
    return true;
  }

  try {
    const cached = sessionStorage.getItem(EXPRESS_PROXY_SESSION_KEY);
    if (cached === '1') {
      cachedExpressProxyAvailable = true;
      return true;
    }
    if (cached === '0') {
      cachedExpressProxyAvailable = false;
      return false;
    }
  } catch {
    // ignore storage errors
  }

  // Probe tiny /api/health once so static deployments (Vercel) never upload multi-MB PDFs to a 404/rewrite endpoint
  try {
    const resp = await fetch('/api/health', {
      method: 'GET',
      cache: 'no-store',
      signal:
        typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
          ? AbortSignal.timeout(2500)
          : undefined,
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const ok = resp.ok && ct.includes('application/json');
    cachedExpressProxyAvailable = ok;
    try {
      sessionStorage.setItem(EXPRESS_PROXY_SESSION_KEY, ok ? '1' : '0');
    } catch {
      // ignore
    }
    return ok;
  } catch {
    cachedExpressProxyAvailable = false;
    try {
      sessionStorage.setItem(EXPRESS_PROXY_SESSION_KEY, '0');
    } catch {
      // ignore
    }
    return false;
  }
}

const inFlightDriveUploads = new Map<string, Promise<DriveQuotationUploadResult>>();

/**
 * Sends a Quotation PDF (as raw Base64) to the Google Apps Script Web App URL
 * to store/overwrite in the Quotations Google Drive folder and returns { success, fileId, fileName, url }.
 * Deduplicates concurrent identical in-flight uploads without ever blocking subsequent saves/exports.
 */
export async function uploadQuotationPdfToDrive(
  params: UploadQuotationPdfPayload
): Promise<DriveQuotationUploadResult> {
  const cleanBase64 = stripBase64DataPrefix(params.base64Data);
  if (!cleanBase64) {
    return { success: false, error: 'Missing PDF base64Data' };
  }

  const requestBody = {
    type: 'qt' as const,
    fileName: params.fileName || 'quotation.pdf',
    mimeType: params.mimeType || 'application/pdf',
    base64Data: cleanBase64,
    bookingCode: (params.bookingCode || '').trim(),
    quotationNumber: (params.quotationNumber || '').trim(),
    folderId: (params.folderId || QUOTATION_DRIVE_FOLDER_ID).trim(),
    ...(params.fileId?.trim() ? { fileId: params.fileId.trim() } : {}),
  };

  const lockKey = `${requestBody.fileName}|${requestBody.quotationNumber}|${requestBody.bookingCode}`;
  const existingInFlight = inFlightDriveUploads.get(lockKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const runUpload = (async (): Promise<DriveQuotationUploadResult> => {
    // 1. Only use same-origin Express proxy (/api/upload-quotation-pdf) when verified running,
    // avoiding unnecessary Fast Origin Transfer on static Vercel deployments.
    if (await isExpressUploadProxyAvailable()) {
      try {
        const proxyResp = await fetch('/api/upload-quotation-pdf', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        });
        const contentType = (proxyResp.headers.get('content-type') || '').toLowerCase();
        if (proxyResp.ok && contentType.includes('application/json')) {
          const proxyJson = await proxyResp.json();
          const normalized = normalizeUploadResponse(proxyJson, requestBody.fileName);
          if (normalized.success) {
            return normalized;
          }
        }
      } catch {
        // Fall back to direct browser POST to Google Apps Script
      }
    }

    // 2. Direct browser POST to Google Apps Script Web App URL using CORS-simple text/plain header
    // (Apps Script parses e.postData.contents identically as JSON without triggering preflight rejection).
    try {
      const resp = await fetch(QUOTATION_DRIVE_WEBAPP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(requestBody),
        redirect: 'follow',
        cache: 'no-store',
      });

      const text = await resp.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Try extracting JSON object if Apps Script wrapped output
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {
            parsed = null;
          }
        }
      }

      if (parsed) {
        return normalizeUploadResponse(parsed, requestBody.fileName);
      }

      return {
        success: false,
        error: resp.ok
          ? 'Unexpected non-JSON response from Google Apps Script'
          : `Google Apps Script HTTP ${resp.status}`,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Failed to upload quotation PDF to Google Drive',
      };
    }
  })().finally(() => {
    inFlightDriveUploads.delete(lockKey);
  });

  inFlightDriveUploads.set(lockKey, runUpload);
  return runUpload;
}
