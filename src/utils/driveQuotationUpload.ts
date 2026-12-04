import { Quotation } from '../types';

export const QUOTATION_DRIVE_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbx8_soUZHwgNQc_MrAe9E-PS2ESwLBbUJO64-I7ljlzLuWd6C4iDFd9zcBi7uKwrDII/exec';

export interface UploadQuotationPdfPayload {
  fileName: string;
  mimeType?: 'application/pdf' | string;
  base64Data: string;
  bookingCode?: string;
  quotationNumber: string;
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
  const fileName =
    typeof raw.fileName === 'string' && raw.fileName.trim()
      ? raw.fileName.trim()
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

/**
 * Sends a Quotation PDF (as raw Base64) to the Google Apps Script Web App URL
 * to store in the Quotations Google Drive folder and returns { success, fileId, fileName, url }.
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
  };

  // 1. Prefer same-origin Express proxy (/api/upload-quotation-pdf) when available
  // so Node sends a clean server-to-server application/json POST without CORS restrictions.
  if (typeof fetch !== 'undefined') {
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
      // Server proxy not running (e.g. static Vercel deploy) -> fall back to direct browser POST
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
}
