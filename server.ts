import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.kx-runtime-data');
const STORE_FILE = path.resolve(DATA_DIR, 'booking-quotations.json');

const DEFAULT_FIREBASE_PROJECT_ID = 'kxspace-quotation';
const DEFAULT_FIREBASE_DATABASE_ID = '(default)';
const DEFAULT_FIREBASE_API_KEY = 'AIzaSyCyZAPvhWGDx4T4oH8qd7U45QPUXy0HGbw';

function cleanEnvString(val: unknown): string {
  return typeof val === 'string' ? val.trim().replace(/^["']+|["']+$/g, '').trim() : '';
}

function isPlaceholderFirebaseVal(val: string): boolean {
  const lower = val.toLowerCase();
  return (
    !lower ||
    lower === 'undefined' ||
    lower === 'null' ||
    lower === 'none' ||
    lower === 'kx-quotation-app' ||
    lower.startsWith('kx-quotation-app.') ||
    lower.includes('opportune-retina-9g33w') ||
    lower.includes('ai-studio-kxquotation') ||
    lower.startsWith('your-') ||
    lower.startsWith('your_') ||
    lower.includes('placeholder')
  );
}

function pickValidFirebaseProjectId(...candidates: unknown[]): string {
  for (const c of candidates) {
    const cleaned = cleanEnvString(c);
    if (!isPlaceholderFirebaseVal(cleaned) && /^[a-z0-9-]{4,64}$/.test(cleaned)) {
      return cleaned;
    }
  }
  return DEFAULT_FIREBASE_PROJECT_ID;
}

function pickValidFirebaseDatabaseId(...candidates: unknown[]): string {
  for (const c of candidates) {
    const cleaned = cleanEnvString(c);
    if (!isPlaceholderFirebaseVal(cleaned) && /^[a-z0-9()-]{3,64}$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return DEFAULT_FIREBASE_DATABASE_ID;
}

function pickValidFirebaseApiKey(...candidates: unknown[]): string {
  for (const c of candidates) {
    const cleaned = cleanEnvString(c);
    if (!isPlaceholderFirebaseVal(cleaned) && /^AIza[0-9A-Za-z_-]{20,}$/.test(cleaned)) {
      return cleaned;
    }
  }
  return DEFAULT_FIREBASE_API_KEY;
}

let appletFirebaseConfig: { projectId?: string; firestoreDatabaseId?: string; apiKey?: string } = {};
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    appletFirebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
  }
} catch {
  // ignore config read error
}
const FIREBASE_PROJECT_ID = pickValidFirebaseProjectId(
  process.env.VITE_FIREBASE_PROJECT_ID,
  appletFirebaseConfig.projectId
);
const FIREBASE_DATABASE_ID = pickValidFirebaseDatabaseId(
  process.env.VITE_FIREBASE_DATABASE_ID,
  appletFirebaseConfig.firestoreDatabaseId
);
const FIREBASE_API_KEY = pickValidFirebaseApiKey(
  process.env.VITE_FIREBASE_API_KEY,
  process.env.FIREBASE_API_KEY,
  appletFirebaseConfig.apiKey
);

interface DeletedTombstoneEntry {
  key: string;
  quotationId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  deletedAt: number;
}

interface StoredData {
  byBookingId: Record<string, any>;
  byQuotationId: Record<string, any>;
  confirmationIndex: Record<string, string>;
  deletedTombstones?: Record<string, DeletedTombstoneEntry>;
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_\-./]{1,128}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeId(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.length > 0 &&
    val.length <= 128 &&
    !FORBIDDEN_KEYS.has(val) &&
    SAFE_ID_REGEX.test(val) &&
    !val.includes('..')
  );
}

function sanitizePlainObject<T>(input: T): T {
  if (input === null || typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map((item) => sanitizePlainObject(item)) as unknown as T;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(input as Record<string, any>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = sanitizePlainObject(v);
  }
  return out as T;
}

function readStore(): StoredData {
  try {
    if (!fs.existsSync(STORE_FILE)) {
      return { byBookingId: {}, byQuotationId: {}, confirmationIndex: {}, deletedTombstones: {} };
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      byBookingId: parsed?.byBookingId && typeof parsed.byBookingId === 'object' ? parsed.byBookingId : {},
      byQuotationId: parsed?.byQuotationId && typeof parsed.byQuotationId === 'object' ? parsed.byQuotationId : {},
      confirmationIndex: parsed?.confirmationIndex && typeof parsed.confirmationIndex === 'object' ? parsed.confirmationIndex : {},
      deletedTombstones: parsed?.deletedTombstones && typeof parsed.deletedTombstones === 'object' ? parsed.deletedTombstones : {},
    };
  } catch (err) {
    console.warn('Warning reading booking-quotations store:', err);
    return { byBookingId: {}, byQuotationId: {}, confirmationIndex: {}, deletedTombstones: {} };
  }
}

const LIST_CACHE_TTL_MS = 20_000;
const firestoreListCache = new Map<string, { expiresAt: number; items: any[] }>();
const firestoreListInFlight = new Map<string, Promise<any[]>>();

function invalidateServerReadCaches(): void {
  firestoreListCache.clear();
}

function writeStore(data: StoredData): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const resolved = path.resolve(STORE_FILE);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid store file path');
  }
  const tmpFile = path.resolve(DATA_DIR, `booking-quotations.${Date.now()}.tmp.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(data), 'utf-8');
  fs.renameSync(tmpFile, resolved);
  invalidateServerReadCaches();
}

function stripLargeInlineDataUrl(val: unknown, maxLen = 12 * 1024): any {
  if (typeof val === 'string' && val.startsWith('data:')) {
    if (/^data:application\/pdf/i.test(val) || val.length > maxLen) {
      return undefined;
    }
  }
  return val;
}

function stripTransientBase64Fields(obj: any): any {
  if (!obj || typeof obj !== 'object') return obj;
  const {
    base64Data: _b1,
    pdfBase64: _b2,
    fileBase64: _b3,
    rawPdf: _b4,
    ...rest
  } = obj;
  return rest;
}

function isDriveUrlServer(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      (host === 'drive.google.com' ||
        host.endsWith('.drive.google.com') ||
        host === 'docs.google.com' ||
        host === 'drive.usercontent.google.com')
    );
  } catch {
    return false;
  }
}

function compactQuotationForList(q: any, maxDataUrlLen = 12 * 1024): any {
  if (!q || typeof q !== 'object') return q;
  const cleanedBase = stripTransientBase64Fields(q);
  return {
    ...cleanedBase,
    logoUrl: stripLargeInlineDataUrl(q.logoUrl, maxDataUrlLen),
    annexConfig: q.annexConfig
      ? { ...q.annexConfig, logoUrl: stripLargeInlineDataUrl(q.annexConfig.logoUrl, maxDataUrlLen) }
      : q.annexConfig,
    paymentSlip: q.paymentSlip
      ? { ...q.paymentSlip, imageUrl: stripLargeInlineDataUrl(q.paymentSlip.imageUrl, maxDataUrlLen) }
      : q.paymentSlip,
    bankInfo: q.bankInfo
      ? { ...q.bankInfo, qrImageUrl: stripLargeInlineDataUrl(q.bankInfo.qrImageUrl, maxDataUrlLen) }
      : q.bankInfo,
    signatures: q.signatures
      ? {
          ...q.signatures,
          receivedBy: q.signatures.receivedBy
            ? { ...q.signatures.receivedBy, signatureUrl: stripLargeInlineDataUrl(q.signatures.receivedBy.signatureUrl, maxDataUrlLen) }
            : q.signatures.receivedBy,
          preparedBy: q.signatures.preparedBy
            ? { ...q.signatures.preparedBy, signatureUrl: stripLargeInlineDataUrl(q.signatures.preparedBy.signatureUrl, maxDataUrlLen) }
            : q.signatures.preparedBy,
          approvedBy: q.signatures.approvedBy
            ? { ...q.signatures.approvedBy, signatureUrl: stripLargeInlineDataUrl(q.signatures.approvedBy.signatureUrl, maxDataUrlLen) }
            : q.signatures.approvedBy,
          authorizedSignature: q.signatures.authorizedSignature
            ? { ...q.signatures.authorizedSignature, signatureUrl: stripLargeInlineDataUrl(q.signatures.authorizedSignature.signatureUrl, maxDataUrlLen) }
            : q.signatures.authorizedSignature,
          additionalSignatures: Array.isArray(q.signatures.additionalSignatures)
            ? q.signatures.additionalSignatures.map((sig: any) => ({
                ...sig,
                signatureUrl: stripLargeInlineDataUrl(sig?.signatureUrl, maxDataUrlLen),
              }))
            : q.signatures.additionalSignatures,
        }
      : q.signatures,
    statusLogs: Array.isArray(q.statusLogs)
      ? q.statusLogs.map((log: any) => ({
          ...log,
          attachments: Array.isArray(log?.attachments)
            ? log.attachments.map((att: any) => ({
                ...att,
                url: att?.type === 'file' ? stripLargeInlineDataUrl(att.url, maxDataUrlLen) || '' : att?.url,
              }))
            : log?.attachments,
        }))
      : q.statusLogs,
  };
}

function slimBookingRecordForApi(record: any): any {
  if (!record || typeof record !== 'object') return null;
  const { quotationData: _omitted, ...rest } = record;
  return rest;
}

function sendCachedJson(
  req: express.Request,
  res: express.Response,
  payload: unknown,
  cacheControl = 'no-cache, must-revalidate'
) {
  const jsonStr = JSON.stringify(payload);
  const etag = `W/"${crypto.createHash('sha1').update(jsonStr).digest('base64url')}"`;
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('Vary', 'Accept-Encoding');

  const ifNoneMatch = req.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string' && ifNoneMatch.split(',').some((tag) => tag.trim() === etag)) {
    return res.status(304).end();
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (jsonStr.length >= 1024 && /\bgzip\b/i.test(acceptEncoding)) {
    zlib.gzip(Buffer.from(jsonStr, 'utf-8'), (err, compressed) => {
      if (err || !compressed) {
        return res.send(jsonStr);
      }
      res.setHeader('Content-Encoding', 'gzip');
      return res.send(compressed);
    });
    return;
  }
  return res.send(jsonStr);
}

function fromFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return val;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(fromFirestoreValue)
      : [];
  }
  if ('mapValue' in val) {
    const obj: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      if (!FORBIDDEN_KEYS.has(k)) {
        obj[k] = fromFirestoreValue(v);
      }
    }
    return obj;
  }
  return undefined;
}

function parseFirestoreDoc(docJson: any): any | null {
  if (!docJson || !docJson.fields) return null;
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    if (!FORBIDDEN_KEYS.has(k)) {
      result[k] = fromFirestoreValue(v);
    }
  }
  return result;
}

function isSafeQueryValue(val: unknown): val is string {
  return (
    typeof val === 'string' &&
    val.trim().length > 0 &&
    val.length <= 200 &&
    !FORBIDDEN_KEYS.has(val.trim()) &&
    !val.includes('..') &&
    !/[\x00-\x1f]/.test(val)
  );
}

function sanitizeDocIdServer(rawId: string): string {
  return rawId.trim().replace(/[/\\]/g, '_');
}

function withFirebaseApiKey(url: string): string {
  if (!FIREBASE_API_KEY) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(FIREBASE_API_KEY)}`;
}

function isFirestoreAuthDeniedStatus(status: number): boolean {
  return status === 401 || status === 403;
}

async function fetchFirestoreDocument(
  collectionName: string,
  docId: string,
  onAuthDenied?: () => void
): Promise<any | null> {
  if (!isSafeId(docId)) return null;
  const safeDocId = sanitizeDocIdServer(docId);
  try {
    const url = withFirebaseApiKey(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(safeDocId)}`
    );
    const resp = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(2500) });
    if (isFirestoreAuthDeniedStatus(resp.status)) {
      onAuthDenied?.();
      return null;
    }
    if (!resp.ok) return null;
    const json = await resp.json();
    return parseFirestoreDoc(json);
  } catch {
    return null;
  }
}

async function runFirestoreStructuredQuery(
  collectionId: string,
  fieldPath: string,
  value: string,
  maxLimit = 10,
  onAuthDenied?: () => void
): Promise<any[]> {
  if (!value || !value.trim()) return [];
  try {
    const url = withFirebaseApiKey(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents:runQuery`
    );
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(2500),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId }],
          where: {
            fieldFilter: {
              field: { fieldPath },
              op: 'EQUAL',
              value: { stringValue: value.trim() },
            },
          },
          limit: maxLimit,
        },
      }),
    });
    if (isFirestoreAuthDeniedStatus(resp.status)) {
      onAuthDenied?.();
      return [];
    }
    if (!resp.ok) return [];
    const rows = await resp.json();
    if (!Array.isArray(rows)) return [];
    const out: any[] = [];
    for (const row of rows) {
      const parsed = parseFirestoreDoc(row?.document);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

async function listFirestoreDocuments(collectionId: string, pageSize = 80): Promise<any[]> {
  const cacheKey = `${collectionId}:${pageSize}`;
  const now = Date.now();
  const cached = firestoreListCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.items;
  }
  const inFlight = firestoreListInFlight.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const task = (async () => {
    try {
      const url = withFirebaseApiKey(
        `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionId)}?pageSize=${pageSize}`
      );
      const resp = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(2500) });
      if (!resp.ok) return [];
      const json = await resp.json();
      if (!Array.isArray(json?.documents)) return [];
      const out: any[] = [];
      for (const docJson of json.documents) {
        const parsed = parseFirestoreDoc(docJson);
        if (parsed) out.push(parsed);
      }
      firestoreListCache.set(cacheKey, {
        expiresAt: Date.now() + LIST_CACHE_TTL_MS,
        items: out,
      });
      return out;
    } catch {
      return [];
    } finally {
      firestoreListInFlight.delete(cacheKey);
    }
  })();

  firestoreListInFlight.set(cacheKey, task);
  return task;
}

function extractBearerTokenFromReq(req: express.Request): string {
  const raw = req.headers?.authorization;
  if (typeof raw !== 'string') return '';
  const match = raw.match(/^\s*Bearer\s+([A-Za-z0-9._\-+/=]+)\s*$/i);
  if (!match || !match[1] || match[1].length < 20) return '';
  return match[1];
}

function buildTombstoneKeyServer(info: {
  quotationId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
}): string {
  return [
    normToken(info.quotationId),
    normalizeBookingKeyServer(info.bookingId),
    normalizeBookingKeyServer(info.bookingCode),
    normalizeBookingKeyServer(info.confirmationNumber),
    info.quotationNumber && isStandardQuoteNumServer(info.quotationNumber)
      ? normQuoteNum(info.quotationNumber)
      : normalizeBookingKeyServer(info.quotationNumber),
  ].join('|');
}

function buildTombstoneFirestoreDocIdServer(key: string): string {
  const cleaned = key.trim().replace(/[^a-zA-Z0-9_.\-]/g, '_');
  if (cleaned && cleaned.length <= 120) return `tomb_${cleaned}`.slice(0, 128);
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 24);
  return `tomb_${hash}`;
}

function toFirestoreValueServer(val: unknown): any {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValueServer(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined && !FORBIDDEN_KEYS.has(k)) {
        fields[k] = toFirestoreValueServer(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function deleteFirestoreDocumentWithBearer(
  collectionName: string,
  rawDocId: string,
  bearerToken: string
): Promise<void> {
  if (!bearerToken || !rawDocId || rawDocId.includes('..')) return;
  const safeDocId = sanitizeDocIdServer(rawDocId);
  if (!safeDocId || safeDocId.length > 180 || FORBIDDEN_KEYS.has(safeDocId)) return;
  try {
    const url = withFirebaseApiKey(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(safeDocId)}`
    );
    await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${bearerToken}` },
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Non-blocking cleanup
  }
}

async function upsertFirestoreTombstoneWithBearer(
  entry: DeletedTombstoneEntry & { reason?: 'booking_cancelled' | 'quotation_deleted' },
  bearerToken: string
): Promise<void> {
  if (!bearerToken || !entry?.key) return;
  const docId = buildTombstoneFirestoreDocIdServer(entry.key);
  const normalizedKeys = Array.from(
    collectBookingKeySetServer(
      entry.quotationId,
      entry.bookingId,
      entry.bookingCode,
      entry.confirmationNumber,
      entry.quotationNumber
    )
  ).slice(0, 30);

  const docData: Record<string, unknown> = {
    key: entry.key.slice(0, 256),
    reason: entry.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
    deletedAt: typeof entry.deletedAt === 'number' && entry.deletedAt > 0 ? Math.round(entry.deletedAt) : Date.now(),
    updatedAt: new Date().toISOString(),
  };
  if (entry.quotationId) docData.quotationId = entry.quotationId.slice(0, 128);
  if (entry.bookingId) docData.bookingId = entry.bookingId.slice(0, 128);
  if (entry.bookingCode) docData.bookingCode = entry.bookingCode.slice(0, 128);
  if (entry.confirmationNumber) docData.confirmationNumber = entry.confirmationNumber.slice(0, 128);
  if (entry.quotationNumber) docData.quotationNumber = entry.quotationNumber.slice(0, 128);
  if (normalizedKeys.length > 0) docData.normalizedKeys = normalizedKeys;

  const fields: Record<string, any> = {};
  for (const [k, v] of Object.entries(docData)) {
    fields[k] = toFirestoreValueServer(v);
  }
  try {
    const url = withFirebaseApiKey(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/quotationTombstones/${encodeURIComponent(docId)}`
    );
    await fetch(url, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fields }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Non-blocking tombstone write
  }
}


interface ServerLookupCriteria {
  quoteId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  customerCode?: string;
  anyBookingKey?: string;
  anyKey?: string;
}

function normToken(v?: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

function normQuoteNum(v?: unknown): string {
  return typeof v === 'string'
    ? v.trim().toLowerCase().replace(/[\s_]+/g, '').replace(/-/g, '/')
    : '';
}

const STANDARD_QUOTE_NUM_SERVER_RE =
  /^(?:[a-z0-9_-]+\/\d+\/\d{1,2}\/\d{2,4}|[a-z0-9]+-\d{4,6}-\d+|[a-z0-9]+-\d+-\d{1,2}-\d{2,4})$/i;
const INTERNAL_QUOTE_ID_SERVER_RE = /^(?:quote|url|rec)[-_].+$/i;
const BOOKING_PREFIX_SERVER_RE =
  /^(?:confirmation|confirm|booking|book|reservation|res|cf|bk|ref|kx)(?:[-_:\/.\s]+|(?=(?:confirmation|confirm|booking|book|reservation|res|cf|bk|ref|kx|\d)))/i;

function isStandardQuoteNumServer(v?: unknown): boolean {
  if (typeof v !== 'string') return false;
  const trimmed = v.trim();
  return Boolean(trimmed && STANDARD_QUOTE_NUM_SERVER_RE.test(trimmed));
}

function normalizeBookingKeyServer(raw?: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();

  if (STANDARD_QUOTE_NUM_SERVER_RE.test(trimmed)) {
    return normQuoteNum(trimmed);
  }
  if (INTERNAL_QUOTE_ID_SERVER_RE.test(trimmed)) {
    return lower;
  }

  let current = lower.replace(/^[\s#]+/, '');
  for (let i = 0; i < 4; i++) {
    const next = current.replace(BOOKING_PREFIX_SERVER_RE, '').replace(/^[-_:\/.\s]+/, '');
    if (!next || next === current) break;
    const alnumCount = next.replace(/[^a-z0-9]/gi, '').length;
    if (alnumCount >= 3 && /\d/.test(next)) {
      current = next;
    } else {
      break;
    }
  }

  return current.replace(/[-_:\/.\s]+/g, '');
}

function extractBookingKeysServer(raw?: unknown): string[] {
  if (typeof raw !== 'string' && typeof raw !== 'number') return [];
  const trimmed = String(raw).trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();

  if (STANDARD_QUOTE_NUM_SERVER_RE.test(trimmed)) {
    const qTok = normQuoteNum(trimmed);
    return Array.from(new Set([lower, qTok].filter(Boolean)));
  }
  if (INTERNAL_QUOTE_ID_SERVER_RE.test(trimmed)) {
    return [lower];
  }

  const keys = new Set<string>();
  keys.add(lower);
  const compactInitial = lower.replace(/[-_:\/.\s]+/g, '');
  if (compactInitial) keys.add(compactInitial);

  let current = lower.replace(/^[\s#]+/, '');
  for (let i = 0; i < 4; i++) {
    const next = current.replace(BOOKING_PREFIX_SERVER_RE, '').replace(/^[-_:\/.\s]+/, '');
    if (!next || next === current) break;
    const alnumCount = next.replace(/[^a-z0-9]/gi, '').length;
    if (alnumCount >= 3 && /\d/.test(next)) {
      keys.add(next);
      const compactNext = next.replace(/[-_:\/.\s]+/g, '');
      if (compactNext) keys.add(compactNext);
      current = next;
    } else {
      break;
    }
  }

  const canonical = normalizeBookingKeyServer(trimmed);
  if (canonical) keys.add(canonical);

  return Array.from(keys);
}

function collectBookingKeySetServer(...values: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const v of values) {
    for (const k of extractBookingKeysServer(v)) {
      out.add(k);
    }
  }
  return out;
}

function hasOverlapServer(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

function scoreEntryMatch(
  quotation: any,
  record: any,
  criteria: ServerLookupCriteria
): number {
  const targetQuoteId = normToken(criteria.quoteId);
  const targetBookingId = normToken(criteria.bookingId);
  const targetBookingCode = normToken(criteria.bookingCode);
  const targetConfirm = normToken(criteria.confirmationNumber);
  const rawTargetQuoteNum = (criteria.quotationNumber || '').trim();
  const targetQuoteNum = isRealQuoteNumberServer(rawTargetQuoteNum)
    ? normQuoteNum(rawTargetQuoteNum)
    : '';
  const targetCustomerCode = normToken(criteria.customerCode);
  const targetAnyBookingKey = normToken(criteria.anyBookingKey);
  const targetAnyKey = normToken(criteria.anyKey);

  const hasPrimaryCriteria = Boolean(
    targetQuoteId ||
      targetBookingId ||
      targetBookingCode ||
      targetConfirm ||
      targetQuoteNum ||
      targetAnyBookingKey ||
      targetAnyKey
  );
  if (!hasPrimaryCriteria) return 0;

  const qId = normToken(
    quotation?.id ||
      record?.quotationId ||
      record?.quotation_id ||
      record?.quoteId ||
      record?.quote_id
  );
  const rawQNum = String(
    quotation?.quoteNumber ||
      quotation?.quotationNumber ||
      record?.quotationNumber ||
      record?.quotation_number ||
      record?.quoteNumber ||
      record?.quote_number ||
      record?.quotationNo ||
      record?.quoteNo ||
      record?.docNo ||
      ''
  ).trim();
  const qNum = isRealQuoteNumberServer(rawQNum) ? normQuoteNum(rawQNum) : '';
  const bId = normToken(
    quotation?.bookingId || quotation?.booking_id || record?.bookingId || record?.booking_id
  );
  const bCode = normToken(
    quotation?.bookingCode ||
      quotation?.booking_code ||
      record?.bookingCode ||
      record?.booking_code ||
      record?.bookingRef ||
      record?.booking_ref
  );
  const cNo = normToken(
    quotation?.confirmationNumber ||
      quotation?.confirmation_number ||
      record?.confirmationNumber ||
      record?.confirmation_number ||
      record?.confirmNo ||
      record?.confirm_no ||
      record?.referenceNumber
  );
  const cCode = normToken(
    quotation?.customer?.customerCode || record?.customerCode || record?.customer_code
  );

  const targetBookingIdSet = new Set(extractBookingKeysServer(criteria.bookingId));
  const targetBookingCodeSet = new Set(extractBookingKeysServer(criteria.bookingCode));
  const targetConfirmSet = new Set(extractBookingKeysServer(criteria.confirmationNumber));
  const targetAnyBookingSet = new Set(extractBookingKeysServer(criteria.anyBookingKey));
  const targetAnyKeySet = new Set(extractBookingKeysServer(criteria.anyKey));

  const itemBookingIdSet = new Set(extractBookingKeysServer(bId));
  const itemBookingCodeSet = new Set(extractBookingKeysServer(bCode));
  const itemConfirmSet = new Set(extractBookingKeysServer(cNo));

  const targetBookingTokens = collectBookingKeySetServer(
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber,
    criteria.anyBookingKey,
    criteria.anyKey,
    rawTargetQuoteNum && !isStandardQuoteNumServer(rawTargetQuoteNum) ? rawTargetQuoteNum : undefined,
    criteria.quoteId &&
      !/^(?:quote|url|rec)[-_]/i.test(criteria.quoteId) &&
      !isStandardQuoteNumServer(criteria.quoteId)
      ? criteria.quoteId
      : undefined
  );
  const itemBookingTokens = collectBookingKeySetServer(
    bId,
    bCode,
    cNo,
    rawQNum && !isStandardQuoteNumServer(rawQNum) ? rawQNum : undefined
  );

  const hasBookingTokenOverlap = hasOverlapServer(targetBookingTokens, itemBookingTokens);
  const hasQuoteNumOverlap = Boolean(targetQuoteNum && qNum && qNum === targetQuoteNum);
  const hasQuoteIdOverlap = Boolean(
    targetQuoteId && ((qId && qId === targetQuoteId) || (qNum && qNum === normQuoteNum(criteria.quoteId)))
  );

  // Strict conflict rejection across explicitly specified primary booking fields
  if (targetQuoteId && qId && !hasQuoteIdOverlap && !hasBookingTokenOverlap) {
    return 0;
  }

  // Only conflict-reject differing booking subfields when there is no overlap on normalized booking tokens
  // (protects distinct bookings when matching purely via reused quotationNumber).
  if (!hasBookingTokenOverlap && !hasQuoteIdOverlap) {
    if (
      targetBookingIdSet.size > 0 &&
      itemBookingIdSet.size > 0 &&
      !hasOverlapServer(targetBookingTokens, itemBookingIdSet) &&
      !hasOverlapServer(targetBookingIdSet, itemBookingTokens)
    ) {
      return 0;
    }

    if (targetBookingCodeSet.size > 0) {
      if (itemBookingCodeSet.size > 0 && !hasOverlapServer(targetBookingTokens, itemBookingCodeSet)) {
        return 0;
      }
      if (
        itemBookingCodeSet.size === 0 &&
        itemConfirmSet.size > 0 &&
        !hasOverlapServer(targetBookingTokens, itemConfirmSet) &&
        (targetConfirmSet.size === 0 || !hasOverlapServer(targetConfirmSet, itemConfirmSet))
      ) {
        return 0;
      }
    }

    if (targetConfirmSet.size > 0) {
      if (itemConfirmSet.size > 0 && !hasOverlapServer(targetBookingTokens, itemConfirmSet)) {
        return 0;
      }
      if (
        itemConfirmSet.size === 0 &&
        itemBookingCodeSet.size > 0 &&
        !hasOverlapServer(targetBookingTokens, itemBookingCodeSet) &&
        (targetBookingCodeSet.size === 0 || !hasOverlapServer(targetBookingCodeSet, itemBookingCodeSet))
      ) {
        return 0;
      }
    }
  }

  let score = 0;
  let hasBookingKeyMatch = hasBookingTokenOverlap;

  if (
    targetQuoteId &&
    ((qId && qId === targetQuoteId) || (qNum && qNum === normQuoteNum(criteria.quoteId)))
  ) {
    score += 100;
    hasBookingKeyMatch = true;
  }
  if (targetBookingId) {
    if (bId && bId === targetBookingId) {
      score += 90;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemBookingIdSet, targetBookingIdSet)) {
      score += 82;
      hasBookingKeyMatch = true;
    } else if (
      hasOverlapServer(itemBookingCodeSet, targetBookingIdSet) ||
      hasOverlapServer(itemConfirmSet, targetBookingIdSet)
    ) {
      score += 65;
      hasBookingKeyMatch = true;
    }
  }
  if (targetBookingCode) {
    if (bCode && bCode === targetBookingCode) {
      score += 88;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemBookingCodeSet, targetBookingCodeSet)) {
      score += 80;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemConfirmSet, targetBookingCodeSet)) {
      score += 78;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemBookingIdSet, targetBookingCodeSet)) {
      score += 72;
      hasBookingKeyMatch = true;
    }
  }
  if (targetConfirm) {
    if (cNo && cNo === targetConfirm) {
      score += 85;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemConfirmSet, targetConfirmSet)) {
      score += 79;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemBookingCodeSet, targetConfirmSet)) {
      score += 76;
      hasBookingKeyMatch = true;
    } else if (hasOverlapServer(itemBookingIdSet, targetConfirmSet)) {
      score += 70;
      hasBookingKeyMatch = true;
    }
  }

  if (targetQuoteNum) {
    if (qNum && qNum === targetQuoteNum) {
      score += 95;
    } else if (hasBookingTokenOverlap) {
      score += 80;
    } else if (!hasBookingKeyMatch) {
      return 0;
    }
  }

  if (targetAnyBookingKey) {
    const normAnyQuote = normQuoteNum(criteria.anyBookingKey);
    if (bId && bId === targetAnyBookingKey) score += 90;
    else if (bCode && bCode === targetAnyBookingKey) score += 88;
    else if (cNo && cNo === targetAnyBookingKey) score += 85;
    else if (hasOverlapServer(targetAnyBookingSet, itemBookingTokens)) score += 78;
    else if (isRealQuoteNumberServer(criteria.anyBookingKey) && qNum && qNum === normAnyQuote) {
      score += 80;
    }
  }

  if (targetAnyKey) {
    const normAnyQuote = normQuoteNum(criteria.anyKey);
    if (qId && qId === targetAnyKey) score += 100;
    else if (bId && bId === targetAnyKey) score += 90;
    else if (bCode && bCode === targetAnyKey) score += 88;
    else if (cNo && cNo === targetAnyKey) score += 85;
    else if (hasOverlapServer(targetAnyKeySet, itemBookingTokens)) score += 78;
    else if (isRealQuoteNumberServer(criteria.anyKey) && qNum && qNum === normAnyQuote) {
      score += 80;
    }
  }

  if (score <= 0) return 0;

  if (targetCustomerCode && cCode && cCode === targetCustomerCode) {
    score += 5;
  }
  return score;
}

const TOMBSTONE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function pruneTombstones(store: StoredData): Record<string, DeletedTombstoneEntry> {
  const raw = store.deletedTombstones || {};
  const cutoff = Date.now() - TOMBSTONE_MAX_AGE_MS;
  const entries = Object.entries(raw)
    .filter(([, entry]) => entry && typeof entry.deletedAt === 'number' && entry.deletedAt >= cutoff)
    .sort((a, b) => b[1].deletedAt - a[1].deletedAt)
    .slice(0, 200);
  const next: Record<string, DeletedTombstoneEntry> = {};
  for (const [k, v] of entries) next[k] = v;
  store.deletedTombstones = next;
  return next;
}

function recordTombstone(
  store: StoredData,
  info: Omit<DeletedTombstoneEntry, 'key' | 'deletedAt'>
): boolean {
  const quoteId = info.quotationId?.trim();
  const bookingId = info.bookingId?.trim();
  const bookingCode = info.bookingCode?.trim();
  const confirmationNumber = info.confirmationNumber?.trim();
  const quotationNumber = info.quotationNumber?.trim();
  if (!quoteId && !bookingId && !bookingCode && !confirmationNumber && !quotationNumber) {
    return false;
  }
  const key = [
    normToken(quoteId),
    normalizeBookingKeyServer(bookingId),
    normalizeBookingKeyServer(bookingCode),
    normalizeBookingKeyServer(confirmationNumber),
    quotationNumber && isStandardQuoteNumServer(quotationNumber)
      ? normQuoteNum(quotationNumber)
      : normalizeBookingKeyServer(quotationNumber),
  ].join('|');
  const map = pruneTombstones(store);
  map[key] = {
    key,
    quotationId: quoteId || undefined,
    bookingId: bookingId || undefined,
    bookingCode: bookingCode || undefined,
    confirmationNumber: confirmationNumber || undefined,
    quotationNumber: quotationNumber || undefined,
    deletedAt: Date.now(),
  };
  return true;
}

function clearMatchingTombstones(
  store: StoredData,
  info: { quotationId?: string; bookingId?: string; bookingCode?: string; confirmationNumber?: string; quotationNumber?: string }
): void {
  const map = store.deletedTombstones;
  if (!map) return;
  const qId = normToken(info.quotationId);
  const bTokens = collectBookingKeySetServer(
    info.bookingId,
    info.bookingCode,
    info.confirmationNumber
  );
  const qNum = info.quotationNumber && isRealQuoteNumberServer(info.quotationNumber) ? normQuoteNum(info.quotationNumber) : '';

  for (const [k, t] of Object.entries(map)) {
    if (!t) {
      delete map[k];
      continue;
    }
    const matchesQId = qId && normToken(t.quotationId) === qId;
    const tBTokens = collectBookingKeySetServer(
      t.bookingId,
      t.bookingCode,
      t.confirmationNumber
    );
    const matchesBooking = hasOverlapServer(bTokens, tBTokens);
    if (matchesQId || matchesBooking) {
      delete map[k];
      continue;
    }
    const tQNum = t.quotationNumber && isRealQuoteNumberServer(t.quotationNumber) ? normQuoteNum(t.quotationNumber) : '';
    if (qNum && tQNum && qNum === tQNum) {
      // A different quotation/booking reused this freed number: strip quotationNumber so it won't block the new quote,
      // while keeping the old booking tombstone intact so the old cancelled booking never returns.
      map[k] = { ...t, quotationNumber: undefined };
    }
  }
}

function findMatchingActiveTombstone(
  store: StoredData,
  info: { quotationId?: string; bookingId?: string; bookingCode?: string; confirmationNumber?: string }
): DeletedTombstoneEntry | null {
  const map = pruneTombstones(store);
  const qId = normToken(info.quotationId);
  const bTokens = collectBookingKeySetServer(
    info.bookingId,
    info.bookingCode,
    info.confirmationNumber
  );
  if (!qId && bTokens.size === 0) return null;

  let latestMatch: DeletedTombstoneEntry | null = null;
  for (const t of Object.values(map)) {
    if (!t) continue;
    const matchesQId = Boolean(qId && normToken(t.quotationId) === qId);
    const tBTokens = collectBookingKeySetServer(
      t.bookingId,
      t.bookingCode,
      t.confirmationNumber
    );
    const matchesBooking = hasOverlapServer(bTokens, tBTokens);
    if (matchesQId || matchesBooking) {
      if (!latestMatch || t.deletedAt > latestMatch.deletedAt) {
        latestMatch = t;
      }
    }
  }
  return latestMatch;
}

function parseTimestampMsServer(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) return val;
  if (typeof val === 'string' && val.trim()) {
    const ms = new Date(val.trim()).getTime();
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

function buildExpandedBookingDocIdsServer(...values: Array<string | undefined | null>): string[] {
  const out = new Set<string>();
  const addCandidate = (v?: string | null) => {
    if (!v || typeof v !== 'string') return;
    const trimmed = v.trim();
    if (!trimmed) return;
    const safe = sanitizeDocIdServer(trimmed);
    if (safe && safe.length <= 180) out.add(safe);
  };
  for (const val of values) {
    if (!val || typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (!trimmed) continue;
    addCandidate(trimmed);
    addCandidate(trimmed.toUpperCase());
    for (const tok of extractBookingKeysServer(trimmed)) {
      addCandidate(tok);
      addCandidate(tok.toUpperCase());
      if (/^\d{3,}$/.test(tok)) {
        addCandidate(`KX-${tok}`);
        addCandidate(`CF-KX-${tok}`);
        addCandidate(`BK-${tok}`);
      } else if (/^kx\d{3,}$/i.test(tok)) {
        const digits = tok.slice(2);
        addCandidate(`KX-${digits}`);
        addCandidate(`CF-KX-${digits}`);
      }
    }
  }
  return Array.from(out);
}

function isTombstonedEntry(
  quotation: any,
  record: any,
  tombstones?: Record<string, DeletedTombstoneEntry>
): boolean {
  if (!tombstones) return false;
  const values = Object.values(tombstones);
  if (values.length === 0) return false;

  const entryCreatedMs =
    new Date(quotation?.createdAt || record?.createdAt || 0).getTime() || 0;

  const entryId = normToken(quotation?.id || record?.quotationId);
  const entryBookingIdSet = new Set(extractBookingKeysServer(quotation?.bookingId || record?.bookingId));
  const entryBookingCodeSet = new Set(extractBookingKeysServer(quotation?.bookingCode || record?.bookingCode));
  const entryConfirmSet = new Set(extractBookingKeysServer(quotation?.confirmationNumber || record?.confirmationNumber));

  const rawEntryQuoteNum = String(
    quotation?.quoteNumber ||
      quotation?.quotationNumber ||
      record?.quotationNumber ||
      record?.quoteNumber ||
      ''
  ).trim();
  const entryQuoteNum = isRealQuoteNumberServer(rawEntryQuoteNum) ? normQuoteNum(rawEntryQuoteNum) : '';

  const entryBookingSet = collectBookingKeySetServer(
    quotation?.bookingId || record?.bookingId,
    quotation?.bookingCode || record?.bookingCode,
    quotation?.confirmationNumber || record?.confirmationNumber,
    rawEntryQuoteNum && !isStandardQuoteNumServer(rawEntryQuoteNum) ? rawEntryQuoteNum : undefined
  );

  for (const t of values) {
    if (!t) continue;
    // Never let updatedAt bumps or clock skew resurrect a deleted/cancelled booking.
    // Only ignore if explicitly newly created strictly after deletion (re-saves also clear tombstones).
    if (entryCreatedMs > t.deletedAt + 10_000) continue;

    const tombId = normToken(t.quotationId);
    const tombBookingIdSet = new Set(extractBookingKeysServer(t.bookingId));
    const tombBookingCodeSet = new Set(extractBookingKeysServer(t.bookingCode));
    const tombConfirmSet = new Set(extractBookingKeysServer(t.confirmationNumber));
    const tombQuoteNum =
      t.quotationNumber && isRealQuoteNumberServer(t.quotationNumber)
        ? normQuoteNum(t.quotationNumber)
        : '';
    const hasQuoteNumOverlap = Boolean(entryQuoteNum && tombQuoteNum && entryQuoteNum === tombQuoteNum);

    const tombBookingSet = collectBookingKeySetServer(
      t.bookingId,
      t.bookingCode,
      t.confirmationNumber,
      t.quotationNumber && !isStandardQuoteNumServer(t.quotationNumber) ? t.quotationNumber : undefined,
      t.quotationId &&
        !/^(?:quote|url|rec)[-_]/i.test(t.quotationId) &&
        !isStandardQuoteNumServer(t.quotationId)
        ? t.quotationId
        : undefined
    );
    const hasBookingOverlap = hasOverlapServer(entryBookingSet, tombBookingSet);

    const hasSameFieldConflict =
      !hasBookingOverlap &&
      Boolean(
        (entryBookingIdSet.size > 0 &&
          tombBookingIdSet.size > 0 &&
          !hasOverlapServer(entryBookingIdSet, tombBookingIdSet)) ||
          (entryBookingCodeSet.size > 0 &&
            tombBookingCodeSet.size > 0 &&
            !hasOverlapServer(entryBookingCodeSet, tombBookingCodeSet)) ||
          (entryConfirmSet.size > 0 &&
            tombConfirmSet.size > 0 &&
            !hasOverlapServer(entryConfirmSet, tombConfirmSet))
      );
    const hasDistinctCrossBooking =
      !hasBookingOverlap &&
      entryBookingSet.size > 0 &&
      tombBookingSet.size > 0 &&
      !hasQuoteNumOverlap;

    if (hasSameFieldConflict || hasDistinctCrossBooking) {
      continue;
    }

    const hasDistinctId = Boolean(
      entryId && tombId && entryId !== tombId && !entryId.startsWith('rec-') && !tombId.startsWith('rec-')
    );
    if (hasDistinctId && !hasBookingOverlap && !hasQuoteNumOverlap) {
      continue;
    }

    const s = scoreEntryMatch(quotation, record, {
      quoteId: t.quotationId,
      bookingId: t.bookingId,
      bookingCode: t.bookingCode,
      confirmationNumber: t.confirmationNumber,
      quotationNumber: t.quotationNumber,
    });
    if (s > 0) return true;
  }
  return false;
}

async function resolveBookingOrQuotationAcrossServerAndFirestore(
  store: StoredData,
  criteria: ServerLookupCriteria
): Promise<{ quotation: any | null; record: any | null } | null> {
  const candidates: Array<{
    quotation: any | null;
    record: any | null;
    score: number;
    time: number;
    isFull: number;
  }> = [];

  const addCandidate = (quotation: any | null, record: any | null, isFull = false) => {
    if (isTombstonedEntry(quotation, record, store.deletedTombstones)) return;
    const score = scoreEntryMatch(quotation, record, criteria);
    if (score <= 0) return;
    const ts =
      new Date(
        quotation?.updatedAt ||
          record?.updatedAt ||
          quotation?.issuedAt ||
          record?.issuedAt ||
          quotation?.createdAt ||
          record?.createdAt ||
          0
      ).getTime() || 0;
    candidates.push({ quotation, record, score, time: ts, isFull: isFull ? 1 : 0 });
  };

  // 1. Check local runtime store
  for (const q of Object.values(store.byQuotationId)) {
    if (!q || typeof q !== 'object') continue;
    const linkedRec = q.bookingId ? store.byBookingId[q.bookingId]?.record || null : null;
    addCandidate(q, linkedRec, true);
  }
  for (const entry of Object.values(store.byBookingId)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry.record || entry;
    const q = entry.quotation || rec?.quotationData || null;
    addCandidate(q, rec, Boolean(entry.quotation));
  }

  // 2. Check Firestore REST (parallel direct & indexed queries)
  const promises: Promise<void>[] = [];
  let firestoreAuthDenied = false;
  const markFirestoreAuthDenied = () => {
    firestoreAuthDenied = true;
  };

  const directQuoteKey = criteria.quoteId || criteria.anyKey;
  if (directQuoteKey && isSafeId(directQuoteKey)) {
    promises.push(
      fetchFirestoreDocument('quotations', directQuoteKey, markFirestoreAuthDenied).then((q) => {
        if (q) addCandidate(q, null, true);
      })
    );
  }

  const bookingKeys = Array.from(
    new Set(
      [
        criteria.bookingId,
        criteria.bookingCode,
        criteria.confirmationNumber,
        criteria.anyBookingKey,
        criteria.anyKey,
      ].filter((v): v is string => Boolean(v && v.trim()))
    )
  );
  for (const bk of bookingKeys) {
    if (isSafeId(bk)) {
      promises.push(
        fetchFirestoreDocument('bookingQuotations', bk, markFirestoreAuthDenied).then(async (rec) => {
          if (!rec) return;
          const fullDoc = rec.quotationId
            ? await fetchFirestoreDocument('quotations', rec.quotationId, markFirestoreAuthDenied)
            : null;
          addCandidate(fullDoc || rec.quotationData || null, rec, Boolean(fullDoc));
        })
      );
    }
    promises.push(
      runFirestoreStructuredQuery('quotations', 'bookingId', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((q) => addCandidate(q, null, true))
      ),
      runFirestoreStructuredQuery('quotations', 'bookingCode', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((q) => addCandidate(q, null, true))
      ),
      runFirestoreStructuredQuery('quotations', 'confirmationNumber', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((q) => addCandidate(q, null, true))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'bookingId', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'bookingCode', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'confirmationNumber', bk, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false))
      )
    );
  }

  const quoteNumKeys = Array.from(
    new Set(
      [criteria.quotationNumber, criteria.anyBookingKey, criteria.anyKey]
        .filter((v): v is string => Boolean(v && isRealQuoteNumberServer(v)))
        .map((v) => v.trim())
    )
  );
  for (const qn of quoteNumKeys) {
    promises.push(
      runFirestoreStructuredQuery('quotations', 'quoteNumber', qn, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((q) => addCandidate(q, null, true))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'quoteNumber', qn, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'quotationNumber', qn, 5, markFirestoreAuthDenied).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false))
      )
    );
  }

  await Promise.all(promises);

  // 3. If still no exact match found and Firestore isn't permission-denied, scan recent Firestore documents
  if (candidates.length === 0 && !firestoreAuthDenied) {
    const [fsQuotes, fsBookings] = await Promise.all([
      listFirestoreDocuments('quotations', 120),
      listFirestoreDocuments('bookingQuotations', 120),
    ]);
    fsQuotes.forEach((q) => addCandidate(q, null, true));
    fsBookings.forEach((rec) => addCandidate(rec?.quotationData || null, rec, false));
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.time !== a.time) return b.time - a.time;
    return b.isFull - a.isFull;
  });

  const best = candidates[0];
  let quotation = best.quotation;
  const record = best.record;
  if ((!quotation || !best.isFull) && record?.quotationId) {
    const fullDoc =
      store.byQuotationId[record.quotationId] ||
      (await fetchFirestoreDocument('quotations', record.quotationId));
    if (fullDoc) {
      const fullScore = scoreEntryMatch(fullDoc, record, criteria);
      if (fullScore > 0) quotation = fullDoc;
    }
  }
  return { quotation: quotation || null, record: record || null };
}

function getRequestBaseUrl(req: express.Request): string {
  const protoHeader = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
  const proto = protoHeader.split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
  if (!host) return '';
  return `${proto}://${host.split(',')[0].trim()}`;
}

const THAI_MONTH_MAP_SERVER: Record<string, number> = {
  มกราคม: 1, 'ม.ค.': 1, 'ม.ค': 1, มค: 1,
  กุมภาพันธ์: 2, 'ก.พ.': 2, 'ก.พ': 2, กพ: 2,
  มีนาคม: 3, 'มี.ค.': 3, 'มี.ค': 3, มีค: 3,
  เมษายน: 4, 'เม.ย.': 4, 'เม.ย': 4, เมย: 4,
  พฤษภาคม: 5, 'พ.ค.': 5, 'พ.ค': 5, พค: 5,
  มิถุนายน: 6, 'มิ.ย.': 6, 'มิ.ย': 6, มิย: 6,
  กรกฎาคม: 7, 'ก.ค.': 7, 'ก.ค': 7, กค: 7,
  สิงหาคม: 8, 'ส.ค.': 8, 'ส.ค': 8, สค: 8,
  กันยายน: 9, 'ก.ย.': 9, 'ก.ย': 9, กย: 9,
  ตุลาคม: 10, 'ต.ค.': 10, 'ต.ค': 10, ตค: 10,
  พฤศจิกายน: 11, 'พ.ย.': 11, 'พ.ย': 11, พย: 11,
  ธันวาคม: 12, 'ธ.ค.': 12, 'ธ.ค': 12, ธค: 12,
};

const ENG_MONTH_MAP_SERVER: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3,
  april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9,
  october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

function normalizeGregorianYearServer(rawYear: number, fallbackYear: number): number {
  if (!Number.isFinite(rawYear) || rawYear <= 0) return fallbackYear;
  let y = Math.trunc(rawYear);
  if (y < 100) y = y >= 40 ? 2500 + y : 2000 + y;
  if (y > 2400) y -= 543;
  return y >= 1900 && y <= 2200 ? y : fallbackYear;
}

function parseDateToDDMMYYYYServer(rawDate?: string, fallbackDate?: string): string | null {
  if (!rawDate || typeof rawDate !== 'string') return null;
  const trimmed = rawDate.trim();
  if (!trimmed) return null;

  const fallbackYear = (() => {
    if (fallbackDate) {
      const m = fallbackDate.trim().match(/^(\d{4})-/);
      if (m) {
        const y = parseInt(m[1], 10);
        return y > 2400 ? y - 543 : y;
      }
    }
    return new Date().getFullYear();
  })();

  const isoMatch = trimmed.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = normalizeGregorianYearServer(parseInt(isoMatch[1], 10), fallbackYear);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(d).padStart(2, '0')}${String(m).padStart(2, '0')}${y}`;
    }
  }

  const dmyMatch = trimmed.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = normalizeGregorianYearServer(parseInt(dmyMatch[3], 10), fallbackYear);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${String(d).padStart(2, '0')}${String(m).padStart(2, '0')}${y}`;
    }
  }

  const thaiMatch = trimmed.match(
    /(\d{1,2})(?:\s*(?:-|–|—|ถึง|to|,|และ)\s*\d{1,2})*\s+(มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)(?:\s+(\d{2,4}))?/i
  );
  if (thaiMatch) {
    const d = parseInt(thaiMatch[1], 10);
    const token = thaiMatch[2].replace(/\s+/g, '');
    const m = THAI_MONTH_MAP_SERVER[token] || THAI_MONTH_MAP_SERVER[token.replace(/\.$/, '')];
    const y = thaiMatch[3] ? normalizeGregorianYearServer(parseInt(thaiMatch[3], 10), fallbackYear) : fallbackYear;
    if (m && d >= 1 && d <= 31) {
      return `${String(d).padStart(2, '0')}${String(m).padStart(2, '0')}${y}`;
    }
  }

  const engDmyMatch = trimmed.match(
    /(\d{1,2})(?:\s*(?:-|–|—|to|,|and)\s*\d{1,2})*\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)(?:,?\s+(\d{2,4}))?/i
  );
  if (engDmyMatch) {
    const d = parseInt(engDmyMatch[1], 10);
    const m = ENG_MONTH_MAP_SERVER[engDmyMatch[2].toLowerCase()];
    const y = engDmyMatch[3] ? normalizeGregorianYearServer(parseInt(engDmyMatch[3], 10), fallbackYear) : fallbackYear;
    if (m && d >= 1 && d <= 31) {
      return `${String(d).padStart(2, '0')}${String(m).padStart(2, '0')}${y}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const y = normalizeGregorianYearServer(parsed.getFullYear(), fallbackYear);
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${d}${m}${y}`;
  }
  return null;
}

function extractMiddleDigitsServer(quoteNumber?: string): string {
  const numStr = String(quoteNumber || '').trim();
  if (!numStr) return '001';
  const parts = numStr.split(/[/\-_\s]+/).filter(Boolean);

  if (parts.length >= 4 && /^\d{4}$/.test(parts[1]) && parseInt(parts[1], 10) >= 2000) {
    return parts[3].replace(/\D/g, '').padStart(3, '0') || '001';
  }
  if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
    return parts[1].padStart(3, '0');
  }
  if (parts.length === 3 && /^\d{4}$/.test(parts[1]) && /^\d{1,5}$/.test(parts[2])) {
    return parts[2].padStart(3, '0');
  }
  if (parts.length >= 2 && /^\d{1,5}$/.test(parts[1]) && !(parts[1].length === 4 && parseInt(parts[1], 10) >= 2000)) {
    return parts[1].padStart(3, '0');
  }
  const cand3 = parts.find((p) => /^\d{3}$/.test(p));
  if (cand3) return cand3;
  const candAny = parts.find((p) => /^\d{1,5}$/.test(p) && !(p.length === 4 && parseInt(p, 10) >= 2000));
  if (candAny) return candAny.padStart(3, '0');
  const digits = numStr.replace(/\D/g, '');
  if (digits) return digits.slice(-3).padStart(3, '0');
  return '001';
}

function buildPdfFileNameServer(
  quoteNumber?: string,
  usageDate?: string,
  fallbackId?: string,
  issueDate?: string
): string {
  const numStr = String(quoteNumber || '').trim();
  const formattedDate =
    parseDateToDDMMYYYYServer(usageDate, issueDate) ||
    parseDateToDDMMYYYYServer(issueDate) ||
    (() => {
      const now = new Date();
      return `${String(now.getDate()).padStart(2, '0')}${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
    })();

  if (!numStr && fallbackId) {
    return `KX${formattedDate}-${fallbackId.replace(/[^a-zA-Z0-9_-]/g, '').slice(-3).padStart(3, '0')}.pdf`;
  }
  const seq = extractMiddleDigitsServer(numStr);
  return `KX${formattedDate}-${seq}.pdf`;
}

function isRealQuoteNumberServer(val?: string): boolean {
  const clean = (val || '').trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  return !['ใบเสนอราคา', 'draft', '-', 'n/a', 'auto', 'pending', 'none', 'null', 'undefined'].includes(lower);
}

function buildLinksForRecord(
  req: express.Request,
  quotationId: string,
  bookingKey?: string,
  quoteNumber?: string,
  issueDate?: string,
  confirmationNumber?: string,
  bookingCode?: string,
  usageDate?: string
) {
  const base = getRequestBaseUrl(req);
  const sp = new URLSearchParams();
  const cleanBookingKey = bookingKey?.trim();
  const cleanBookingCode = bookingCode?.trim();
  const cleanConfirmNo = confirmationNumber?.trim();
  const cleanQuoteNo = quoteNumber?.trim();

  if (cleanBookingKey) {
    sp.set('mode', 'view');
    sp.set('bookingId', cleanBookingKey);
    if (cleanBookingCode) sp.set('bookingCode', cleanBookingCode);
    if (cleanConfirmNo) sp.set('confirmationNumber', cleanConfirmNo);
  } else if (cleanBookingCode) {
    sp.set('mode', 'view');
    sp.set('bookingCode', cleanBookingCode);
    if (cleanConfirmNo) sp.set('confirmationNumber', cleanConfirmNo);
  } else if (cleanConfirmNo) {
    sp.set('mode', 'view');
    sp.set('confirmationNumber', cleanConfirmNo);
  } else if (isRealQuoteNumberServer(cleanQuoteNo)) {
    sp.set('mode', 'view');
    sp.set('quotationNumber', cleanQuoteNo!);
  } else {
    sp.set('viewQuote', quotationId);
  }

  const documentUrl = `${base}/?${sp.toString()}`;
  const viewUrl = documentUrl;
  const quotationUrl = documentUrl;
  const fileUrl = documentUrl;
  const pdfParams = new URLSearchParams(sp);
  pdfParams.set('format', 'pdf');
  const pdfUrl =
    cleanBookingKey || cleanBookingCode || cleanConfirmNo || isRealQuoteNumberServer(cleanQuoteNo)
      ? `${base}/?${pdfParams.toString()}`
      : `${base}/?print=${encodeURIComponent(quotationId)}&page=both&download=pdf`;
  const printUrl = `${base}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiLookupKey = cleanBookingKey || cleanBookingCode || cleanConfirmNo;
  const apiUrl = apiLookupKey
    ? `${base}/api/booking-quotations/${encodeURIComponent(apiLookupKey)}`
    : `${base}/api/quotations/${encodeURIComponent(quotationId)}`;
  const fileName = buildPdfFileNameServer(quoteNumber, usageDate || issueDate, quotationId, issueDate);
  return { documentUrl, quotationUrl, fileUrl, pdfUrl, fileName, viewUrl, printUrl, apiUrl };
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const ver = net.isIP(clean);
  if (ver === 4) return isPrivateOrReservedIpv4(clean);
  if (ver === 6) {
    if (clean === '::' || clean === '::1') return true;
    if (clean.startsWith('::ffff:')) {
      const mapped = clean.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
    }
    if (clean.startsWith('fc') || clean.startsWith('fd')) return true;
    if (clean.startsWith('fe8') || clean.startsWith('fe9') || clean.startsWith('fea') || clean.startsWith('feb')) {
      return true;
    }
    if (clean.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function validateExternalApiUrl(rawUrl: string): Promise<URL | null> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === 'metadata' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return null;
  }

  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host) ? null : parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true, verbatim: true });
    if (!records || records.length === 0) return null;
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return null;
      }
    }
  } catch {
    return null;
  }

  return parsed;
}

function filterExternalPayloadByCriteria(payload: any, criteria: ServerLookupCriteria): any {
  if (!payload || typeof payload !== 'object') return payload;
  const hasPrimary = Boolean(
    criteria.quoteId ||
      criteria.bookingId ||
      criteria.bookingCode ||
      criteria.confirmationNumber ||
      criteria.quotationNumber
  );
  if (!hasPrimary) return payload;

  const looksLikeSingleRecord = Boolean(
    !Array.isArray(payload) &&
      (payload.bookingId ||
        payload.booking_id ||
        payload.bookingCode ||
        payload.booking_code ||
        payload.bookingRef ||
        payload.booking_ref ||
        payload.confirmationNumber ||
        payload.confirmation_number ||
        payload.confirmNo ||
        payload.quoteNumber ||
        payload.quotationNumber ||
        payload.quotation_number ||
        payload.customer ||
        payload.customerName ||
        payload.customer_name ||
        payload.roomName ||
        payload.room_name ||
        payload.totalAmount !== undefined ||
        payload.total_amount !== undefined)
  );

  const listCandidates = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.bookings)
    ? payload.bookings
    : Array.isArray(payload.records)
    ? payload.records
    : Array.isArray(payload.rows)
    ? payload.rows
    : Array.isArray(payload.list)
    ? payload.list
    : Array.isArray(payload.data)
    ? payload.data
    : !looksLikeSingleRecord && Array.isArray(payload.items)
    ? payload.items
    : null;

  if (listCandidates) {
    let bestItem: any = null;
    let bestScore = 0;
    for (const item of listCandidates) {
      if (!item || typeof item !== 'object') continue;
      const q = item.quotation || item.quotationData || (Array.isArray(item.items) && item.customer ? item : null);
      const s = scoreEntryMatch(q, item, criteria);
      if (s > bestScore) {
        bestScore = s;
        bestItem = item;
      }
    }
    return bestItem;
  }

  const singleObj =
    payload.quotation ||
    payload.quotationData ||
    payload.record ||
    payload.booking ||
    payload.bookingData ||
    payload.bookingInfo ||
    payload.bookingDetail ||
    payload.data?.quotation ||
    payload.data?.booking ||
    payload.data?.record ||
    payload.data ||
    payload.result?.quotation ||
    payload.result?.booking ||
    payload.result ||
    payload;

  if (singleObj && typeof singleObj === 'object' && !Array.isArray(singleObj)) {
    const qId = normToken(singleObj.id || singleObj.quotationId || singleObj.quotation_id);
    const bId = normToken(singleObj.bookingId || singleObj.booking_id || payload.bookingId || payload.booking_id);
    const bCode = normToken(
      singleObj.bookingCode ||
        singleObj.booking_code ||
        singleObj.bookingRef ||
        singleObj.booking_ref ||
        payload.bookingCode ||
        payload.booking_code
    );
    const cNo = normToken(
      singleObj.confirmationNumber ||
        singleObj.confirmation_number ||
        singleObj.confirmNo ||
        singleObj.confirm_no ||
        payload.confirmationNumber ||
        payload.confirmation_number
    );
    const qNum = normQuoteNum(
      singleObj.quotationNumber ||
        singleObj.quotation_number ||
        singleObj.quoteNumber ||
        singleObj.quote_number ||
        payload.quotationNumber ||
        payload.quoteNumber
    );
    const hasAnyId = Boolean(qId || bId || bCode || cNo || qNum);
    if (hasAnyId) {
      const score = scoreEntryMatch(
        payload.quotation ||
          payload.quotationData ||
          payload.data?.quotation ||
          payload.result?.quotation ||
          (singleObj.customer ? singleObj : null),
        singleObj,
        criteria
      );
      if (score <= 0) return null;
    }
  }

  return payload;
}

function setReadOnlyCors(res: express.Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, X-Requested-With, X-Webhook-Secret, X-Api-Key'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
}

const QUOTATION_DRIVE_WEBAPP_URL =
  'https://script.google.com/macros/s/AKfycbx8_soUZHwgNQc_MrAe9E-PS2ESwLBbUJO64-I7ljlzLuWd6C4iDFd9zcBi7uKwrDII/exec';
const DEFAULT_QUOTATION_DRIVE_FOLDER_ID = '1w66SCEPbcqqKXq2fI9mRx-vwk0J2ZhuG';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '25mb' }));

  // Global cross-domain CORS & preflight handler for all /api/* routes (line-oa-kx & external webhooks)
  app.use('/api', (req, res, next) => {
    setReadOnlyCors(res);
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  // Proxy quotation PDF Base64 upload to Google Apps Script Web App
  app.post('/api/upload-quotation-pdf', async (req, res) => {
    try {
      const body = sanitizePlainObject(req.body || {});
      const rawBase64 = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
      const cleanBase64 = rawBase64.startsWith('data:') && rawBase64.includes(';base64,')
        ? rawBase64.slice(rawBase64.indexOf(';base64,') + ';base64,'.length)
        : rawBase64;
      const fileName = typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 256)
        : 'quotation.pdf';
      const mimeType = typeof body.mimeType === 'string' && body.mimeType.trim()
        ? body.mimeType.trim()
        : 'application/pdf';
      const bookingCode = typeof body.bookingCode === 'string' ? body.bookingCode.trim().slice(0, 128) : '';
      const quotationNumber = typeof body.quotationNumber === 'string' ? body.quotationNumber.trim().slice(0, 128) : '';
      const existingFileId = typeof body.fileId === 'string' ? body.fileId.trim().slice(0, 256) : '';
      const folderId =
        typeof body.folderId === 'string' && body.folderId.trim()
          ? body.folderId.trim().slice(0, 128)
          : DEFAULT_QUOTATION_DRIVE_FOLDER_ID;

      if (!cleanBase64) {
        return res.status(400).json({ success: false, error: 'Missing base64Data' });
      }

      const upstreamResp = await fetch(QUOTATION_DRIVE_WEBAPP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'qt',
          fileName,
          mimeType,
          base64Data: cleanBase64,
          bookingCode,
          quotationNumber,
          folderId,
          ...(existingFileId ? { fileId: existingFileId } : {}),
        }),
        redirect: 'follow',
      });

      const text = await upstreamResp.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        const match = text.match(/\{[\s\S]*\}/);
        if (match) {
          try {
            parsed = JSON.parse(match[0]);
          } catch {
            parsed = null;
          }
        }
      }

      if (!parsed || typeof parsed !== 'object') {
        return res.status(502).json({
          success: false,
          error: 'Invalid response from Google Apps Script Web App',
        });
      }

      const url = typeof parsed.url === 'string' ? parsed.url.trim() : '';
      const fileId = (typeof parsed.fileId === 'string' ? parsed.fileId.trim() : '') || existingFileId;
      const outFileName =
        typeof parsed.fileName === 'string' && parsed.fileName.trim()
          ? parsed.fileName.trim()
          : fileName;

      if (!parsed.success || (!url && !fileId)) {
        return res.status(502).json({
          success: false,
          error: parsed.error || 'Google Drive upload failed',
        });
      }

      return res.json({
        success: true,
        fileId: fileId || undefined,
        fileName: outFileName,
        url: url || `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`,
      });
    } catch (err: any) {
      console.error('Error uploading quotation PDF to Google Apps Script:', err);
      return res.status(500).json({
        success: false,
        error: 'Failed to upload quotation PDF to Google Drive',
      });
    }
  });

  // Health check endpoint
  app.get('/api/health', (req, res) => {
    return sendCachedJson(
      req,
      res,
      { status: 'ok', hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) },
      'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
    );
  });

  // Read-only / webhook CORS preflight fallback for cross-origin callers
  app.options('/api/*', (_req, res) => {
    setReadOnlyCors(res);
    return res.status(204).end();
  });

  // SSRF-safe proxy for external booking/quotation apiUrl passed from LINE OA KX links
  app.get('/api/external-booking-lookup', async (req, res) => {
    setReadOnlyCors(res);
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl || rawUrl.length > 1500) {
      return res.status(400).json({ success: false, found: false, error: 'Missing or invalid url' });
    }

    const quoteIdParam = typeof req.query.quoteId === 'string' ? req.query.quoteId.trim() : '';
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const bookingCodeParam = typeof req.query.bookingCode === 'string' ? req.query.bookingCode.trim() : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam = typeof req.query.quotationNumber === 'string' ? req.query.quotationNumber.trim() : '';

    if (
      (quoteIdParam && !isSafeQueryValue(quoteIdParam)) ||
      (bookingIdParam && !isSafeQueryValue(bookingIdParam)) ||
      (bookingCodeParam && !isSafeQueryValue(bookingCodeParam)) ||
      (confirmParam && !isSafeQueryValue(confirmParam)) ||
      (quoteNumberParam && !isSafeQueryValue(quoteNumberParam))
    ) {
      return res.status(400).json({ success: false, found: false, error: 'Invalid lookup parameter' });
    }

    const criteria: ServerLookupCriteria = {
      quoteId: quoteIdParam || undefined,
      bookingId: bookingIdParam || undefined,
      bookingCode: bookingCodeParam || undefined,
      confirmationNumber: confirmParam || undefined,
      quotationNumber: quoteNumberParam || undefined,
    };

    // If URL points to the same server host (or safe relative /api/... path), resolve directly in-process
    const reqHost = ((req.headers['x-forwarded-host'] as string) || req.get('host') || '').split(',')[0].trim().toLowerCase();
    try {
      const isRelativeApi = rawUrl.startsWith('/api/');
      const parsedCheck = isRelativeApi
        ? new URL(rawUrl, `http://${reqHost || 'localhost'}`)
        : new URL(rawUrl);
      if (isRelativeApi || (reqHost && parsedCheck.host.toLowerCase() === reqHost)) {
        const sp = parsedCheck.searchParams;
        const pathMatch = parsedCheck.pathname.match(
          /^\/api\/(?:booking-quotations|quotations\/by-booking|quotations)\/([^/?#]+)$/
        );
        const pathId = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]).trim() : '';
        const mergedCriteria: ServerLookupCriteria = {
          quoteId: criteria.quoteId || sp.get('quoteId')?.trim() || sp.get('quotationId')?.trim() || undefined,
          bookingId: criteria.bookingId || sp.get('bookingId')?.trim() || undefined,
          bookingCode:
            criteria.bookingCode ||
            sp.get('bookingCode')?.trim() ||
            sp.get('booking_code')?.trim() ||
            sp.get('bookingRef')?.trim() ||
            undefined,
          confirmationNumber: criteria.confirmationNumber || sp.get('confirmationNumber')?.trim() || undefined,
          quotationNumber:
            criteria.quotationNumber ||
            sp.get('quotationNumber')?.trim() ||
            sp.get('quoteNumber')?.trim() ||
            undefined,
        };
        if (
          pathId &&
          !mergedCriteria.quoteId &&
          !mergedCriteria.bookingId &&
          !mergedCriteria.bookingCode &&
          !mergedCriteria.confirmationNumber &&
          !mergedCriteria.quotationNumber
        ) {
          if (parsedCheck.pathname.startsWith('/api/quotations/') && !parsedCheck.pathname.startsWith('/api/quotations/by-booking/')) {
            mergedCriteria.anyKey = pathId;
          } else {
            mergedCriteria.anyBookingKey = pathId;
          }
        }
        const extractedVals = [
          mergedCriteria.quoteId,
          mergedCriteria.bookingId,
          mergedCriteria.bookingCode,
          mergedCriteria.confirmationNumber,
          mergedCriteria.quotationNumber,
          mergedCriteria.anyKey,
          mergedCriteria.anyBookingKey,
        ].filter((v): v is string => Boolean(v));
        if (extractedVals.some((v) => !isSafeQueryValue(v))) {
          return res.status(400).json({ success: false, found: false, error: 'Invalid lookup parameter' });
        }
        const store = readStore();
        const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, mergedCriteria);
        if (!resolved) {
          return res.status(404).json({ success: false, found: false, error: 'Not found' });
        }
        return res.json({
          success: true,
          found: true,
          payload: resolved,
        });
      }
    } catch {
      return res.status(400).json({ success: false, found: false, error: 'Malformed url' });
    }

    const validatedUrl = await validateExternalApiUrl(rawUrl);
    if (!validatedUrl) {
      return res.status(400).json({ success: false, found: false, error: 'Blocked or invalid external API URL' });
    }

    try {
      const upstreamResp = await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!upstreamResp.ok) {
        let extraMeta: Record<string, any> = {};
        if (upstreamResp.status === 404 || upstreamResp.status === 410) {
          try {
            const errText = await upstreamResp.text();
            if (errText && errText.length < 64 * 1024) {
              const errJson = sanitizePlainObject(JSON.parse(errText));
              if (errJson && typeof errJson === 'object' && !Array.isArray(errJson)) {
                extraMeta = {
                  status: errJson.status ?? errJson.bookingStatus,
                  bookingStatus: errJson.bookingStatus ?? errJson.status,
                  cancelled: errJson.cancelled ?? errJson.canceled ?? errJson.bookingCancelled,
                  deleted: errJson.deleted ?? errJson.isDeleted ?? errJson.bookingDeleted,
                  bookingExists: errJson.bookingExists ?? errJson.exists,
                  bookingId: errJson.bookingId ?? criteria.bookingId,
                  bookingCode: errJson.bookingCode ?? criteria.bookingCode,
                  confirmationNumber: errJson.confirmationNumber ?? criteria.confirmationNumber,
                };
              }
            }
          } catch {
            // ignore non-json 404 body
          }
        }
        return res.status(upstreamResp.status === 404 || upstreamResp.status === 410 ? upstreamResp.status : 502).json({
          success: false,
          found: false,
          ...extraMeta,
          error: `Upstream returned HTTP ${upstreamResp.status}`,
        });
      }
      const text = await upstreamResp.text();
      if (text.length > 2 * 1024 * 1024) {
        return res.status(413).json({ success: false, found: false, error: 'Upstream response too large' });
      }
      const parsed = sanitizePlainObject(JSON.parse(text));
      const filtered = filterExternalPayloadByCriteria(parsed, criteria);
      if (!filtered) {
        return res.status(404).json({ success: false, found: false, error: 'No matching booking record returned' });
      }
      return res.json({ success: true, found: true, payload: filtered });
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        found: false,
        error: err?.message || 'External API lookup failed',
      });
    }
  });

  // List or query saved quotations from runtime store + Cloud Firestore REST
  app.get('/api/quotations', async (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();

    const quoteIdParam = typeof req.query.quoteId === 'string' ? req.query.quoteId.trim() : typeof req.query.quotationId === 'string' ? req.query.quotationId.trim() : '';
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const bookingCodeParam =
      typeof req.query.bookingCode === 'string'
        ? req.query.bookingCode.trim()
        : typeof req.query.booking_code === 'string'
        ? req.query.booking_code.trim()
        : typeof req.query.bookingRef === 'string'
        ? req.query.bookingRef.trim()
        : typeof req.query.booking_ref === 'string'
        ? req.query.booking_ref.trim()
        : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam =
      typeof req.query.quotationNumber === 'string'
        ? req.query.quotationNumber.trim()
        : typeof req.query.quoteNumber === 'string'
        ? req.query.quoteNumber.trim()
        : '';
    const customerCodeParam = typeof req.query.customerCode === 'string' ? req.query.customerCode.trim() : '';

    const hasFilters = Boolean(
      quoteIdParam || bookingIdParam || bookingCodeParam || confirmParam || quoteNumberParam || customerCodeParam
    );
    if (hasFilters) {
      if (
        (quoteIdParam && !isSafeQueryValue(quoteIdParam)) ||
        (bookingIdParam && !isSafeQueryValue(bookingIdParam)) ||
        (bookingCodeParam && !isSafeQueryValue(bookingCodeParam)) ||
        (confirmParam && !isSafeQueryValue(confirmParam)) ||
        (quoteNumberParam && !isSafeQueryValue(quoteNumberParam)) ||
        (customerCodeParam && !isSafeQueryValue(customerCodeParam))
      ) {
        return res.status(400).json({ success: false, error: 'Invalid query parameter' });
      }
      const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
        quoteId: quoteIdParam || undefined,
        bookingId: bookingIdParam || undefined,
        bookingCode: bookingCodeParam || undefined,
        confirmationNumber: confirmParam || undefined,
        quotationNumber: quoteNumberParam || undefined,
        customerCode: customerCodeParam || undefined,
      });
      if (!resolved) {
        return sendCachedJson(
          req,
          res,
          { success: true, found: false, count: 0, items: [], quotation: null, record: null },
          'no-store, must-revalidate'
        );
      }
      const slimRecord = slimBookingRecordForApi(resolved.record);
      const items = resolved.quotation ? [resolved.quotation] : [];
      return sendCachedJson(req, res, {
        success: true,
        found: true,
        count: items.length,
        items,
        quotation: resolved.quotation,
        record: slimRecord,
      });
    }

    const map = new Map<string, any>();
    let storeDirty = false;
    for (const [id, q] of Object.entries(store.byQuotationId)) {
      if (q && typeof q === 'object' && !isTombstonedEntry(q, null, store.deletedTombstones)) {
        map.set(id, q);
      } else if (q) {
        delete store.byQuotationId[id];
        storeDirty = true;
      }
    }
    for (const [bKey, entry] of Object.entries(store.byBookingId)) {
      const q = entry?.quotation || entry?.record?.quotationData;
      if (!isTombstonedEntry(q, entry?.record, store.deletedTombstones)) {
        if (q?.id && !map.has(q.id)) {
          map.set(q.id, q);
        }
      } else {
        delete store.byBookingId[bKey];
        storeDirty = true;
      }
    }
    if (storeDirty) {
      writeStore(store);
    }
    // Also merge Cloud Firestore quotations so fresh mobile/cloud environments have full data
    const fsQuotes = await listFirestoreDocuments('quotations', 100);
    for (const fq of fsQuotes) {
      if (fq?.id && !map.has(fq.id) && !isTombstonedEntry(fq, null, store.deletedTombstones)) {
        map.set(fq.id, fq);
      }
    }
    const items = Array.from(map.values())
      .sort((a: any, b: any) =>
        String(b?.updatedAt || b?.createdAt || '').localeCompare(
          String(a?.updatedAt || a?.createdAt || '')
        )
      )
      .map((q: any) => compactQuotationForList(q));
    const deletedTombstones = Object.values(store.deletedTombstones || {});
    return sendCachedJson(
      req,
      res,
      { success: true, count: items.length, items, deletedTombstones },
      'no-cache, must-revalidate'
    );
  });

  // List or filter booking-linked quotations across runtime store and Cloud Firestore
  app.get('/api/booking-quotations', async (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();
    const quoteIdParam = typeof req.query.quoteId === 'string' ? req.query.quoteId.trim() : typeof req.query.quotationId === 'string' ? req.query.quotationId.trim() : '';
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const bookingCodeParam =
      typeof req.query.bookingCode === 'string'
        ? req.query.bookingCode.trim()
        : typeof req.query.booking_code === 'string'
        ? req.query.booking_code.trim()
        : typeof req.query.bookingRef === 'string'
        ? req.query.bookingRef.trim()
        : typeof req.query.booking_ref === 'string'
        ? req.query.booking_ref.trim()
        : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam =
      typeof req.query.quotationNumber === 'string'
        ? req.query.quotationNumber.trim()
        : typeof req.query.quoteNumber === 'string'
        ? req.query.quoteNumber.trim()
        : '';
    const customerCodeParam = typeof req.query.customerCode === 'string' ? req.query.customerCode.trim() : '';

    if (quoteIdParam || bookingIdParam || bookingCodeParam || confirmParam || quoteNumberParam || customerCodeParam) {
      if (
        (quoteIdParam && !isSafeQueryValue(quoteIdParam)) ||
        (bookingIdParam && !isSafeQueryValue(bookingIdParam)) ||
        (bookingCodeParam && !isSafeQueryValue(bookingCodeParam)) ||
        (confirmParam && !isSafeQueryValue(confirmParam)) ||
        (quoteNumberParam && !isSafeQueryValue(quoteNumberParam)) ||
        (customerCodeParam && !isSafeQueryValue(customerCodeParam))
      ) {
        return res.status(400).json({ success: false, found: false, error: 'Invalid lookup parameter' });
      }

      const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
        quoteId: quoteIdParam || undefined,
        bookingId: bookingIdParam || undefined,
        bookingCode: bookingCodeParam || undefined,
        confirmationNumber: confirmParam || undefined,
        quotationNumber: quoteNumberParam || undefined,
        customerCode: customerCodeParam || undefined,
      });

      if (resolved && (resolved.quotation || resolved.record)) {
        const bestQuotation = resolved.quotation || resolved.record?.quotationData || null;
        const slimRecord = slimBookingRecordForApi(resolved.record);
        return sendCachedJson(req, res, {
          success: true,
          found: true,
          ...(slimRecord || {}),
          record: slimRecord,
          quotation: bestQuotation,
        });
      }
      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    let items = Object.values(store.byBookingId)
      .filter((e: any) => !isTombstonedEntry(e?.quotation || e?.record?.quotationData, e?.record || e, store.deletedTombstones))
      .map((e: any) => slimBookingRecordForApi(e.record || e));
    if (items.length === 0) {
      const fsItems = await listFirestoreDocuments('bookingQuotations', 80);
      items = fsItems
        .filter((rec: any) => !isTombstonedEntry(rec?.quotationData || null, rec, store.deletedTombstones))
        .map((rec: any) => slimBookingRecordForApi(rec));
    }
    items.sort((a: any, b: any) => (b?.updatedAt || '').localeCompare(a?.updatedAt || ''));
    return sendCachedJson(
      req,
      res,
      { success: true, count: items.length, items },
      'no-cache, must-revalidate'
    );
  });

  // Lightweight tombstone feed (ETag 304 supported) so signed-in clients sync cancellations with minimal Fast Origin Transfer
  app.get('/api/booking-quotations/tombstones', (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();
    const tombstones = Object.values(pruneTombstones(store));
    return sendCachedJson(
      req,
      res,
      { success: true, count: tombstones.length, tombstones },
      'no-cache, must-revalidate'
    );
  });

  // Lookup quotation by bookingId (or bookingCode / confirmationNumber / quotationNumber) across local store + Cloud Firestore
  const handleGetByBookingId = async (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    const rawId = req.params.bookingId;
    if (!isSafeQueryValue(rawId)) {
      return res.status(400).json({ success: false, found: false, error: 'Invalid bookingId parameter' });
    }

    const store = readStore();
    const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
      anyBookingKey: rawId.trim(),
    });
    if (resolved && (resolved.quotation || resolved.record)) {
      const bestQuotation = resolved.quotation || resolved.record?.quotationData || null;
      const slimRecord = slimBookingRecordForApi(resolved.record);
      return sendCachedJson(req, res, {
        success: true,
        found: true,
        ...(slimRecord || {}),
        record: slimRecord,
        quotation: bestQuotation,
      });
    }

    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.status(404).json({
      success: false,
      found: false,
      bookingId: rawId,
      error: 'Quotation not found for this bookingId',
    });
  };

  app.get('/api/booking-quotations/:bookingId', handleGetByBookingId);
  app.get('/api/quotations/by-booking/:bookingId', handleGetByBookingId);

  // Lookup quotation by quotationId (or bookingId / bookingCode / confirmationNumber / quotationNumber fallback)
  app.get('/api/quotations/:id', async (req, res) => {
    setReadOnlyCors(res);
    const rawId = req.params.id;
    if (!isSafeQueryValue(rawId)) {
      return res.status(400).json({ success: false, found: false, error: 'Invalid quotation id' });
    }

    const store = readStore();
    const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
      anyKey: rawId.trim(),
    });
    if (resolved && resolved.quotation) {
      return sendCachedJson(req, res, {
        success: true,
        found: true,
        quotation: resolved.quotation,
        record: slimBookingRecordForApi(resolved.record),
      });
    }

    res.setHeader('Cache-Control', 'no-store, must-revalidate');
    return res.status(404).json({ success: false, found: false, error: 'Quotation not found' });
  });

  // Save or update booking-linked quotation record (or delete if explicit cancellation signal)
  app.post('/api/booking-quotations', (req, res) => {
    try {
      const body = sanitizePlainObject(req.body || {});
      if (isCancellationPayloadServer(body)) {
        const cancelCriteria = extractCriteriaListFromPayloadServer(body);
        if (cancelCriteria.length > 0) {
          const store = readStore();
          let deletedCount = 0;
          let anyChanged = false;
          const freedSet = new Set<string>();
          const matchedQuoteIds = new Set<string>();
          const matchedBookingDocIds = new Set<string>();
          for (const c of cancelCriteria) {
            const dRes = applyCriteriaDeleteOnStore(store, c);
            deletedCount += dRes.deletedCount;
            if (dRes.deletedCount > 0 || dRes.recordedTombstone) anyChanged = true;
            dRes.freedQuoteNumbers.forEach((n) => freedSet.add(n));
            dRes.matchedQuoteIds.forEach((id) => matchedQuoteIds.add(id));
            dRes.matchedBookingDocIds.forEach((id) => matchedBookingDocIds.add(id));
          }
          if (anyChanged) writeStore(store);
          syncFirestoreDeletesWithBearerAsync(
            req,
            Array.from(matchedQuoteIds),
            Array.from(matchedBookingDocIds),
            cancelCriteria.map((c) => ({
              key: buildTombstoneKeyServer({
                quotationId: c.quoteId || c.anyKey,
                bookingId: c.bookingId || c.anyBookingKey,
                bookingCode: c.bookingCode,
                confirmationNumber: c.confirmationNumber,
                quotationNumber: c.quotationNumber,
              }),
              quotationId: c.quoteId || c.anyKey,
              bookingId: c.bookingId || c.anyBookingKey,
              bookingCode: c.bookingCode,
              confirmationNumber: c.confirmationNumber,
              quotationNumber: c.quotationNumber,
              deletedAt: Date.now(),
            }))
          );
          return res.json({
            success: true,
            deleted: true,
            deletedCount,
            freedQuoteNumbers: Array.from(freedSet),
          });
        }
      }

      const quotation = body.quotation || (body.quoteNumber && body.id ? body : null);
      let record = body.record || null;

      if (!quotation && !record) {
        return res.status(400).json({ success: false, error: 'Missing quotation or record payload' });
      }

      const quotationId = record?.quotationId || quotation?.id;
      const rawBookingId = typeof (record?.bookingId ?? quotation?.bookingId) === 'string'
        ? String(record?.bookingId ?? quotation?.bookingId).trim()
        : '';
      const rawBookingCode = typeof (record?.bookingCode ?? quotation?.bookingCode) === 'string'
        ? String(record?.bookingCode ?? quotation?.bookingCode).trim()
        : '';
      const rawConfirmNo = typeof (record?.confirmationNumber ?? quotation?.confirmationNumber) === 'string'
        ? String(record?.confirmationNumber ?? quotation?.confirmationNumber).trim()
        : '';
      const effectiveBookingId = rawBookingId || rawBookingCode || rawConfirmNo || '';

      if (!isSafeId(quotationId)) {
        return res.status(400).json({ success: false, error: 'Invalid or missing quotationId' });
      }
      if (effectiveBookingId && !isSafeId(effectiveBookingId)) {
        return res.status(400).json({ success: false, error: 'Invalid bookingId format' });
      }
      if (rawBookingCode && !isSafeId(rawBookingCode)) {
        return res.status(400).json({ success: false, error: 'Invalid bookingCode format' });
      }
      if (rawConfirmNo && !isSafeId(rawConfirmNo)) {
        return res.status(400).json({ success: false, error: 'Invalid confirmationNumber format' });
      }

      const resolvedQuoteNumber = String(
        quotation?.quoteNumber || record?.quotationNumber || record?.quoteNumber || ''
      ).trim();
      const resolvedIssueDate =
        record?.issueDate || quotation?.issueDate || new Date().toISOString().split('T')[0];
      const resolvedUsageDate = String(
        quotation?.eventDate ||
          quotation?.usageDate ||
          record?.eventDate ||
          quotation?.items?.[0]?.usageDate ||
          quotation?.items?.[0]?.eventDate ||
          resolvedIssueDate
      ).trim();

      const links = buildLinksForRecord(
        req,
        quotationId,
        rawBookingId || undefined,
        resolvedQuoteNumber,
        resolvedIssueDate,
        rawConfirmNo || undefined,
        rawBookingCode || undefined,
        resolvedUsageDate
      );
      const totalAmount =
        typeof record?.totalAmount === 'number'
          ? record.totalAmount
          : Array.isArray(quotation?.items)
          ? quotation.items.reduce((sum: number, it: any) => sum + (Number(it?.amount) || 0), 0)
          : 0;

      const nowIso = new Date().toISOString();
      const issuedAt = record?.issuedAt || quotation?.issuedAt || quotation?.updatedAt || quotation?.createdAt || nowIso;

      const resolvedFileId =
        (typeof record?.fileId === 'string' && record.fileId.trim()) ||
        (typeof quotation?.fileId === 'string' && quotation.fileId.trim()) ||
        undefined;
      const driveCandidate = [
        record?.driveUrl,
        quotation?.driveUrl,
        isDriveUrlServer(record?.pdfUrl) ? record.pdfUrl : undefined,
        isDriveUrlServer(quotation?.pdfUrl) ? quotation.pdfUrl : undefined,
        isDriveUrlServer(record?.fileUrl) ? record.fileUrl : undefined,
        isDriveUrlServer(quotation?.fileUrl) ? quotation.fileUrl : undefined,
      ].find((u) => typeof u === 'string' && u.trim());
      const resolvedDriveUrl = driveCandidate ? String(driveCandidate).trim() : undefined;
      const resolvedFileUrl = resolvedDriveUrl || links.fileUrl;
      const resolvedPdfUrl = resolvedDriveUrl || links.pdfUrl;
      const resolvedFileName = isRealQuoteNumberServer(resolvedQuoteNumber)
        ? links.fileName
        : (typeof record?.fileName === 'string' && record.fileName.trim()) ||
          (typeof quotation?.fileName === 'string' && quotation.fileName.trim()) ||
          links.fileName;
      const resolvedFileUpdatedAt =
        (typeof record?.fileUpdatedAt === 'string' && record.fileUpdatedAt.trim()) ||
        (typeof quotation?.fileUpdatedAt === 'string' && quotation.fileUpdatedAt.trim()) ||
        undefined;

      const normalizedQuotation = quotation
        ? compactQuotationForList({
            ...quotation,
            quoteNumber: resolvedQuoteNumber || quotation.quoteNumber || '',
            bookingId: rawBookingId || quotation.bookingId || effectiveBookingId || undefined,
            bookingCode: rawBookingCode || quotation.bookingCode || undefined,
            confirmationNumber: rawConfirmNo || quotation.confirmationNumber || undefined,
            documentUrl: links.documentUrl,
            quotationUrl: links.quotationUrl,
            fileUrl: resolvedFileUrl,
            pdfUrl: resolvedPdfUrl,
            driveUrl: resolvedDriveUrl,
            fileId: resolvedFileId,
            fileName: resolvedFileName,
            fileUpdatedAt: resolvedFileUpdatedAt,
            viewUrl: links.viewUrl,
            printUrl: links.printUrl,
            issuedAt,
            totalAmount,
            updatedAt: nowIso,
          }, 48 * 1024)
        : null;

      if (effectiveBookingId) {
        const rawQuotationData = record?.quotationData || normalizedQuotation || undefined;
        const quotationData = rawQuotationData
          ? compactQuotationForList({
              ...rawQuotationData,
              bookingId: rawQuotationData.bookingId || rawBookingId || effectiveBookingId,
              bookingCode: rawQuotationData.bookingCode || rawBookingCode || undefined,
              confirmationNumber: rawQuotationData.confirmationNumber || rawConfirmNo || undefined,
              documentUrl: links.documentUrl,
              quotationUrl: links.quotationUrl,
              fileUrl: resolvedFileUrl,
              pdfUrl: resolvedPdfUrl,
              driveUrl: resolvedDriveUrl,
              fileId: resolvedFileId,
              fileName: resolvedFileName,
              fileUpdatedAt: resolvedFileUpdatedAt,
              viewUrl: links.viewUrl,
              printUrl: links.printUrl,
            }, 48 * 1024)
          : undefined;
        record = {
          bookingId: effectiveBookingId,
          bookingCode: rawBookingCode || undefined,
          confirmationNumber: rawConfirmNo || undefined,
          quotationId,
          quoteNumber: resolvedQuoteNumber,
          quotationNumber: resolvedQuoteNumber,
          status: record?.status || quotation?.status || 'DRAFT',
          issueDate: resolvedIssueDate,
          issuedAt,
          eventDate: record?.eventDate || quotation?.eventDate || quotation?.usageDate || '',
          eventTime: record?.eventTime || quotation?.eventTime || '',
          jobTitle: record?.jobTitle || quotation?.jobTitle || '',
          customerCode: record?.customerCode || quotation?.customer?.customerCode?.trim() || undefined,
          customerName: record?.customerName || quotation?.customer?.name || '',
          customerTaxId: record?.customerTaxId || quotation?.customer?.taxId || '',
          customerEmail: record?.customerEmail || quotation?.customer?.email || '',
          customerPhone: record?.customerPhone || quotation?.customer?.mobile || quotation?.customer?.phone || '',
          roomName: record?.roomName || quotation?.bookingRoomName || quotation?.items?.[0]?.roomName || '',
          attendees: record?.attendees ?? quotation?.attendees,
          totalAmount,
          currency: 'THB',
          preparedBy: record?.preparedBy || quotation?.signatures?.preparedBy?.name || '',
          documentUrl: links.documentUrl,
          quotationUrl: links.quotationUrl,
          fileUrl: resolvedFileUrl,
          pdfUrl: resolvedPdfUrl,
          driveUrl: resolvedDriveUrl,
          fileId: resolvedFileId,
          fileName: resolvedFileName,
          fileUpdatedAt: resolvedFileUpdatedAt,
          viewUrl: links.viewUrl,
          printUrl: links.printUrl,
          apiUrl: links.apiUrl,
          quotationData,
          summary: record?.summary || {
            itemCount: Array.isArray(quotation?.items) ? quotation.items.length : 0,
            items: Array.isArray(quotation?.items)
              ? quotation.items.map((it: any) => ({
                  id: it.id,
                  description: it.description || '',
                  quantity: Number(it.quantity) || 0,
                  unit: it.unit || '',
                  unitPrice: Number(it.unitPrice) || 0,
                  discountPercent: Number(it.discountPercent) || 0,
                  amount: Number(it.amount) || 0,
                  usageDate: it.usageDate,
                  eventDate: it.eventDate,
                  usageTime: it.usageTime,
                  eventTime: it.eventTime,
                  roomName: it.roomName,
                  roomId: it.roomId,
                  jobTitle: it.jobTitle,
                }))
              : [],
            paymentDueDate: quotation?.paymentDueDate || '',
            cancellationNoticeDate: quotation?.cancellationNoticeDate || '',
            specialRemarks: quotation?.specialRemarks || '',
            paymentTermType: quotation?.paymentTermType,
            overtimeNote: quotation?.overtimeNote,
            customPaymentTermsText: quotation?.customPaymentTermsText,
            customPaymentTermsTextEn: quotation?.customPaymentTermsTextEn,
            paymentLanguage: quotation?.paymentLanguage,
            language: quotation?.language,
            customerAddress: quotation?.customer?.address || '',
            customerContactPerson: quotation?.customer?.contactPerson || '',
            customerDiscountRate: quotation?.customer?.discountRate ?? 0,
            bankInfo: quotation?.bankInfo
              ? {
                  bankName: quotation.bankInfo.bankName,
                  branch: quotation.bankInfo.branch,
                  accountName: quotation.bankInfo.accountName,
                  accountNumber: quotation.bankInfo.accountNumber,
                  qrPromptPayCode: quotation.bankInfo.qrPromptPayCode,
                  qrType: quotation.bankInfo.qrType,
                  qrCustomPayload: quotation.bankInfo.qrCustomPayload,
                }
              : undefined,
          },
          createdAt: record?.createdAt || quotation?.createdAt || nowIso,
          updatedAt: nowIso,
        };
      }

      const store = readStore();
      const incomingTimestampMs = Math.max(
        parseTimestampMsServer(quotation?.updatedAt),
        parseTimestampMsServer(record?.updatedAt),
        parseTimestampMsServer(quotation?.createdAt),
        parseTimestampMsServer(record?.createdAt)
      );
      const matchingTombstone = findMatchingActiveTombstone(store, {
        quotationId,
        bookingId: rawBookingId || effectiveBookingId || undefined,
        bookingCode: rawBookingCode || undefined,
        confirmationNumber: rawConfirmNo || undefined,
      });
      if (
        matchingTombstone &&
        incomingTimestampMs > 0 &&
        incomingTimestampMs + 5_000 < matchingTombstone.deletedAt
      ) {
        return res.json({
          success: true,
          skippedStaleSave: true,
          tombstoned: true,
          quotationId,
        });
      }

      clearMatchingTombstones(store, {
        quotationId,
        bookingId: rawBookingId || effectiveBookingId || undefined,
        bookingCode: rawBookingCode || undefined,
        confirmationNumber: rawConfirmNo || undefined,
        quotationNumber: resolvedQuoteNumber || undefined,
      });

      if (normalizedQuotation) {
        store.byQuotationId[quotationId] = normalizedQuotation;
      }

      if (effectiveBookingId && record) {
        store.byBookingId[effectiveBookingId] = {
          record,
          quotation: store.byQuotationId[quotationId] || normalizedQuotation || record.quotationData || null,
        };
        if (rawConfirmNo) {
          store.confirmationIndex[rawConfirmNo] = effectiveBookingId;
        }
        if (rawBookingCode) {
          store.confirmationIndex[rawBookingCode] = effectiveBookingId;
        }
        if (rawBookingId && rawBookingId !== effectiveBookingId) {
          store.confirmationIndex[rawBookingId] = effectiveBookingId;
        }
      }

      writeStore(store);

      return res.json({
        success: true,
        ...(record || { quotationId }),
        record,
        quotationData: record?.quotationData || store.byQuotationId[quotationId] || null,
        documentUrl: record?.documentUrl || links.documentUrl,
        quotationUrl: record?.quotationUrl || links.quotationUrl,
        fileUrl: record?.fileUrl || resolvedFileUrl,
        pdfUrl: record?.pdfUrl || resolvedPdfUrl,
        driveUrl: record?.driveUrl || resolvedDriveUrl,
        fileId: record?.fileId || resolvedFileId,
        fileName: resolvedFileName,
        fileUpdatedAt: record?.fileUpdatedAt || resolvedFileUpdatedAt,
        issuedAt: record?.issuedAt || issuedAt,
        viewUrl: record?.viewUrl || links.viewUrl,
        printUrl: record?.printUrl || links.printUrl,
        apiUrl: record?.apiUrl || links.apiUrl,
      });
    } catch (err: any) {
      console.error('Error saving booking quotation:', err);
      return res.status(500).json({ success: false, error: 'Failed to persist booking quotation' });
    }
  });

  const isCancellationObjectServer = (obj: any, allowDirectStatus = false): boolean => {
    if (!obj || typeof obj !== 'object') return false;
    if (
      obj.deleteQuotation === true ||
      obj.delete_quotation === true ||
      obj.deleteLinkedQuotation === true ||
      obj.bookingCancelled === true ||
      obj.booking_cancelled === true ||
      obj.bookingCanceled === true ||
      obj.booking_canceled === true ||
      obj.bookingDeleted === true ||
      obj.booking_deleted === true ||
      obj.quotationDeleted === true ||
      obj.quotation_deleted === true ||
      obj.deleted === true ||
      obj.isDeleted === true ||
      obj.is_deleted === true ||
      obj.isCancelled === true ||
      obj.is_cancelled === true ||
      obj.isCanceled === true ||
      obj.is_canceled === true ||
      obj.cancelled === true ||
      obj.canceled === true ||
      obj.bookingExists === false ||
      obj.booking_exists === false ||
      obj.exists === false
    ) {
      return true;
    }
    const actionFields = [
      obj.mode,
      obj.action,
      obj.event,
      obj.eventType,
      obj.eventName,
      obj.messageType,
      obj.command,
      obj.op,
      obj.operation,
      obj.kind,
      obj.type,
      obj.reason,
    ];
    for (const raw of actionFields) {
      if (typeof raw !== 'string') continue;
      const lower = raw.trim().toLowerCase().replace(/[-.\s]+/g, '_');
      if (
        lower === 'delete' ||
        lower === 'deleted' ||
        lower === 'cancel' ||
        lower === 'canceled' ||
        lower === 'cancelled' ||
        lower === 'booking_cancelled' ||
        lower === 'booking_canceled' ||
        lower === 'booking_deleted' ||
        lower === 'quotation_deleted' ||
        lower === 'quotation_cancelled' ||
        lower === 'quotation_canceled' ||
        lower === 'booking_cancel' ||
        lower === 'cancel_booking' ||
        lower === 'delete_booking' ||
        lower === 'delete_quotation' ||
        lower === 'remove_quotation' ||
        lower === 'remove_booking' ||
        lower === 'remove'
      ) {
        return true;
      }
    }
    const statusFields = [
      obj.bookingStatus,
      obj.booking_status,
      obj.bookingState,
      obj.booking_state,
      obj.calendarStatus,
      obj.calendar_status,
      ...(allowDirectStatus ? [obj.status] : []),
    ];
    for (const raw of statusFields) {
      if (typeof raw !== 'string') continue;
      const lower = raw.trim().toLowerCase();
      if (
        lower.includes('cancel') ||
        lower.includes('delete') ||
        lower.includes('removed') ||
        lower === 'void' ||
        lower.includes('ยกเลิก')
      ) {
        return true;
      }
    }
    return false;
  };

  const isCancellationPayloadServer = (raw: any): boolean => {
    if (!raw || typeof raw !== 'object') return false;
    const isDirectQuotationSave = Boolean(raw.quotation || raw.record);
    if (isCancellationObjectServer(raw, !isDirectQuotationSave)) return true;
    return [raw.data, raw.payload, raw.booking, raw.record, raw.quotation].some((nested) =>
      isCancellationObjectServer(nested, false)
    );
  };

  const extractCriteriaFromObjectServer = (obj: Record<string, any>): ServerLookupCriteria | null => {
    const pickField = (target: Record<string, any>, keys: string[]): string | undefined => {
      for (const k of keys) {
        const v = target[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
        if (typeof v === 'number' && Number.isFinite(v)) return String(v);
      }
      return undefined;
    };
    const genericObjId = pickField(obj, ['id', 'key', 'target']);
    const isGenericQuoteId = Boolean(
      genericObjId &&
        (/^(?:quote|url|rec)[-_]/i.test(genericObjId) || isStandardQuoteNumServer(genericObjId))
    );
    const quoteId =
      pickField(obj, ['quotationId', 'quotation_id', 'quoteId', 'quote_id']) ||
      (genericObjId && /^quote[-_]/i.test(genericObjId) ? genericObjId : undefined);
    const bookingId =
      pickField(obj, ['bookingId', 'booking_id', 'bookingKey', 'booking_key']) ||
      (genericObjId && !isGenericQuoteId ? genericObjId : undefined);
    const bookingCode = pickField(obj, [
      'bookingCode',
      'booking_code',
      'bookingRef',
      'booking_ref',
      'refCode',
      'ref_code',
      'code',
      'ref',
    ]);
    const confirmationNumber = pickField(obj, [
      'confirmationNumber',
      'confirmation_number',
      'confirmNo',
      'confirm_no',
      'confirmCode',
      'confirm_code',
      'bookingNo',
      'booking_no',
      'bookingNumber',
      'booking_number',
      'referenceNumber',
      'reference_number',
    ]);
    const rawQuotationNumber = pickField(obj, [
      'quotationNumber',
      'quotation_number',
      'quoteNumber',
      'quote_number',
      'quotationNo',
      'quoteNo',
    ]);
    const anyBookingKey =
      pickField(obj, ['key', 'target']) ||
      (rawQuotationNumber && !isStandardQuoteNumServer(rawQuotationNumber) ? rawQuotationNumber : undefined);

    const criteria: ServerLookupCriteria = {
      quoteId,
      bookingId,
      bookingCode,
      confirmationNumber,
      quotationNumber: rawQuotationNumber,
      anyBookingKey,
    };
    if (
      !criteria.quoteId &&
      !criteria.bookingId &&
      !criteria.bookingCode &&
      !criteria.confirmationNumber &&
      !criteria.quotationNumber &&
      !criteria.anyBookingKey
    ) {
      return null;
    }
    return criteria;
  };

  const extractCriteriaListFromPayloadServer = (rawBody: any): ServerLookupCriteria[] => {
    if (!rawBody) return [];
    const list: ServerLookupCriteria[] = [];
    const candidateArrays = [
      rawBody.criteriaList,
      rawBody.tombstones,
      rawBody.events,
      rawBody.cancelledBookings,
      rawBody.canceledBookings,
      rawBody.deletedBookings,
      rawBody.deletedCalendarEvents,
      rawBody.removedCalendarEvents,
      rawBody.deletedBookingIds,
      rawBody.cancelledBookingIds,
      rawBody.canceledBookingIds,
      rawBody.removedBookingIds,
      rawBody.missingBookingIds,
      rawBody.deletedIds,
      rawBody.cancelledIds,
      rawBody.bookings,
      rawBody.items,
      Array.isArray(rawBody.data) ? rawBody.data : null,
      Array.isArray(rawBody) ? rawBody : null,
    ];
    for (const arr of candidateArrays) {
      if (!Array.isArray(arr)) continue;
      for (const c of arr.slice(0, 100)) {
        if (typeof c === 'string' && c.trim()) {
          list.push({ anyKey: c.trim(), anyBookingKey: c.trim() });
          continue;
        }
        if (c && typeof c === 'object') {
          const parsed = extractCriteriaFromObjectServer(c as Record<string, any>);
          if (parsed) list.push(parsed);
        }
      }
    }
    const singleSources = [
      rawBody,
      rawBody.data && !Array.isArray(rawBody.data) ? rawBody.data : null,
      rawBody.payload,
      rawBody.booking,
      rawBody.record,
      rawBody.quotation,
    ];
    for (const src of singleSources) {
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        const parsed = extractCriteriaFromObjectServer(src as Record<string, any>);
        if (parsed) list.push(parsed);
      }
    }
    return list;
  };

  const syncFirestoreDeletesWithBearerAsync = (
    req: express.Request,
    quoteIds: string[],
    bookingDocIds: string[],
    tombstones: Array<DeletedTombstoneEntry & { reason?: 'booking_cancelled' | 'quotation_deleted' }> = []
  ): void => {
    const bearer = extractBearerTokenFromReq(req);
    if (!bearer) return;
    const tasks: Promise<void>[] = [];
    for (const qId of quoteIds.slice(0, 40)) {
      if (qId && !/^(?:url|rec)[-_]/i.test(qId)) {
        tasks.push(deleteFirestoreDocumentWithBearer('quotations', qId, bearer));
      }
    }
    for (const bId of bookingDocIds.slice(0, 60)) {
      if (bId) {
        tasks.push(deleteFirestoreDocumentWithBearer('bookingQuotations', bId, bearer));
      }
    }
    for (const t of tombstones.slice(0, 40)) {
      if (t && t.key && t.key !== '||||') {
        tasks.push(upsertFirestoreTombstoneWithBearer(t, bearer));
      }
    }
    if (tasks.length > 0) {
      void Promise.allSettled(tasks);
    }
  };

  const applyCriteriaDeleteOnStore = (store: StoredData, criteria: ServerLookupCriteria) => {
    const matchedQuoteIds = new Set<string>();
    const matchedBookingDocIds = new Set<string>();
    const freedNumbers = new Set<string>();
    let deletedCount = 0;

    for (const docId of buildExpandedBookingDocIdsServer(
      criteria.bookingId,
      criteria.bookingCode,
      criteria.confirmationNumber,
      criteria.anyBookingKey,
      criteria.anyKey
    )) {
      matchedBookingDocIds.add(docId);
    }
    if (criteria.quoteId && !/^(?:url|rec)[-_]/i.test(criteria.quoteId)) {
      matchedQuoteIds.add(criteria.quoteId.trim());
    }

    for (const [bKey, entry] of Object.entries(store.byBookingId)) {
      if (scoreEntryMatch(entry?.quotation, entry?.record, criteria) > 0) {
        const qId = entry?.record?.quotationId || entry?.quotation?.id;
        const qNum = entry?.quotation?.quoteNumber || entry?.record?.quotationNumber || entry?.record?.quoteNumber;
        if (qId) matchedQuoteIds.add(String(qId).trim());
        for (const docId of buildExpandedBookingDocIdsServer(
          bKey,
          entry?.record?.bookingId,
          entry?.record?.bookingCode,
          entry?.record?.confirmationNumber,
          entry?.quotation?.bookingId,
          entry?.quotation?.bookingCode,
          entry?.quotation?.confirmationNumber
        )) {
          matchedBookingDocIds.add(docId);
        }
        if (qNum && isRealQuoteNumberServer(qNum)) freedNumbers.add(String(qNum).trim());
        recordTombstone(store, {
          quotationId: qId,
          bookingId: entry?.record?.bookingId || entry?.quotation?.bookingId,
          bookingCode: entry?.record?.bookingCode || entry?.quotation?.bookingCode,
          confirmationNumber: entry?.record?.confirmationNumber || entry?.quotation?.confirmationNumber,
          quotationNumber: qNum && isRealQuoteNumberServer(qNum) ? String(qNum).trim() : undefined,
        });
        if (entry?.record?.confirmationNumber) delete store.confirmationIndex[entry.record.confirmationNumber];
        if (entry?.record?.bookingCode) delete store.confirmationIndex[entry.record.bookingCode];
        for (const [ck, mapped] of Object.entries(store.confirmationIndex)) {
          if (mapped === bKey) delete store.confirmationIndex[ck];
        }
        delete store.byBookingId[bKey];
        deletedCount += 1;
      }
    }

    for (const [qId, q] of Object.entries(store.byQuotationId)) {
      if (matchedQuoteIds.has(qId) || scoreEntryMatch(q, null, criteria) > 0) {
        matchedQuoteIds.add(qId);
        for (const docId of buildExpandedBookingDocIdsServer(
          q?.bookingId,
          q?.bookingCode,
          q?.confirmationNumber
        )) {
          matchedBookingDocIds.add(docId);
        }
        const qNum = q?.quoteNumber && isRealQuoteNumberServer(q.quoteNumber) ? String(q.quoteNumber).trim() : undefined;
        if (qNum) freedNumbers.add(qNum);
        recordTombstone(store, {
          quotationId: qId,
          bookingId: q?.bookingId,
          bookingCode: q?.bookingCode,
          confirmationNumber: q?.confirmationNumber,
          quotationNumber: qNum,
        });
        delete store.byQuotationId[qId];
        deletedCount += 1;
      }
    }

    // Also record tombstone for explicit delete criteria so Firestore REST cannot resurrect deleted records
    const recordedCriteriaTombstone = recordTombstone(store, {
      quotationId: criteria.quoteId || criteria.anyKey,
      bookingId: criteria.bookingId || criteria.anyBookingKey,
      bookingCode: criteria.bookingCode,
      confirmationNumber: criteria.confirmationNumber,
      quotationNumber:
        criteria.quotationNumber && isRealQuoteNumberServer(criteria.quotationNumber)
          ? criteria.quotationNumber.trim()
          : undefined,
    });

    return {
      deletedCount,
      recordedTombstone: recordedCriteriaTombstone,
      freedQuoteNumbers: Array.from(freedNumbers),
      matchedQuoteIds: Array.from(matchedQuoteIds),
      matchedBookingDocIds: Array.from(matchedBookingDocIds),
    };
  };

  const deleteStoreEntriesByCriteria = (
    criteria: ServerLookupCriteria,
    reqForBearer?: express.Request
  ) => {
    const store = readStore();
    const res = applyCriteriaDeleteOnStore(store, criteria);
    if (res.deletedCount > 0 || res.recordedTombstone) {
      writeStore(store);
    }
    if (reqForBearer) {
      const tombstonesForBearer: Array<
        DeletedTombstoneEntry & { reason?: 'booking_cancelled' | 'quotation_deleted' }
      > = [];
      const criteriaKey = buildTombstoneKeyServer({
        quotationId: criteria.quoteId || criteria.anyKey,
        bookingId: criteria.bookingId || criteria.anyBookingKey,
        bookingCode: criteria.bookingCode,
        confirmationNumber: criteria.confirmationNumber,
        quotationNumber: criteria.quotationNumber,
      });
      if (criteriaKey && criteriaKey !== '||||') {
        tombstonesForBearer.push({
          key: criteriaKey,
          quotationId: criteria.quoteId || criteria.anyKey,
          bookingId: criteria.bookingId || criteria.anyBookingKey,
          bookingCode: criteria.bookingCode,
          confirmationNumber: criteria.confirmationNumber,
          quotationNumber: criteria.quotationNumber,
          deletedAt: Date.now(),
        });
      }
      syncFirestoreDeletesWithBearerAsync(
        reqForBearer,
        res.matchedQuoteIds,
        res.matchedBookingDocIds,
        tombstonesForBearer
      );
    }
    return {
      deletedCount: res.deletedCount,
      freedQuoteNumbers: res.freedQuoteNumbers,
    };
  };

  const handleCancelOrDeleteWebhook = (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    try {
      const body = req.body && typeof req.body === 'object' ? sanitizePlainObject(req.body) : {};
      const criteriaList = extractCriteriaListFromPayloadServer(body);
      const q = req.query || {};
      const queryCriteria = extractCriteriaFromObjectServer({
        quotationId: typeof q.quotationId === 'string' ? q.quotationId : undefined,
        quoteId: typeof q.quoteId === 'string' ? q.quoteId : undefined,
        bookingId: typeof q.bookingId === 'string' ? q.bookingId : undefined,
        bookingCode: typeof q.bookingCode === 'string' ? q.bookingCode : undefined,
        confirmationNumber: typeof q.confirmationNumber === 'string' ? q.confirmationNumber : undefined,
        quotationNumber: typeof q.quotationNumber === 'string' ? q.quotationNumber : undefined,
      });
      if (queryCriteria) criteriaList.push(queryCriteria);

      const store = readStore();
      let totalDeleted = 0;
      let anyChanged = false;
      const freedSet = new Set<string>();
      const matchedQuoteIds = new Set<string>();
      const matchedBookingDocIds = new Set<string>();

      for (const c of criteriaList) {
        const resDelete = applyCriteriaDeleteOnStore(store, c);
        totalDeleted += resDelete.deletedCount;
        if (resDelete.deletedCount > 0 || resDelete.recordedTombstone) anyChanged = true;
        resDelete.freedQuoteNumbers.forEach((n) => freedSet.add(n));
        resDelete.matchedQuoteIds.forEach((id) => matchedQuoteIds.add(id));
        resDelete.matchedBookingDocIds.forEach((id) => matchedBookingDocIds.add(id));
      }

      if (body.fullSync === true && Array.isArray(body.activeBookingIds)) {
        const activeSet = new Set<string>();
        for (const v of body.activeBookingIds) {
          if (typeof v === 'string' && v.trim().length > 0) {
            for (const tok of extractBookingKeysServer(v)) activeSet.add(tok);
          }
        }
        for (const [, entry] of Object.entries(store.byBookingId)) {
          const rec = entry?.record || entry;
          const qObj = entry?.quotation || rec?.quotationData;
          const entryKeySet = collectBookingKeySetServer(
            rec?.bookingId || qObj?.bookingId,
            rec?.bookingCode || qObj?.bookingCode,
            rec?.confirmationNumber || qObj?.confirmationNumber
          );
          if (entryKeySet.size > 0 && !hasOverlapServer(entryKeySet, activeSet)) {
            const resDelete = applyCriteriaDeleteOnStore(store, {
              quoteId: rec?.quotationId || qObj?.id,
              bookingId: rec?.bookingId || qObj?.bookingId,
              bookingCode: rec?.bookingCode || qObj?.bookingCode,
              confirmationNumber: rec?.confirmationNumber || qObj?.confirmationNumber,
            });
            totalDeleted += resDelete.deletedCount;
            if (resDelete.deletedCount > 0 || resDelete.recordedTombstone) anyChanged = true;
            resDelete.freedQuoteNumbers.forEach((n) => freedSet.add(n));
            resDelete.matchedQuoteIds.forEach((id) => matchedQuoteIds.add(id));
            resDelete.matchedBookingDocIds.forEach((id) => matchedBookingDocIds.add(id));
          }
        }
      }

      if (anyChanged) {
        writeStore(store);
      }

      syncFirestoreDeletesWithBearerAsync(
        req,
        Array.from(matchedQuoteIds),
        Array.from(matchedBookingDocIds),
        criteriaList
          .map((c) => ({
            key: buildTombstoneKeyServer({
              quotationId: c.quoteId || c.anyKey,
              bookingId: c.bookingId || c.anyBookingKey,
              bookingCode: c.bookingCode,
              confirmationNumber: c.confirmationNumber,
              quotationNumber: c.quotationNumber,
            }),
            quotationId: c.quoteId || c.anyKey,
            bookingId: c.bookingId || c.anyBookingKey,
            bookingCode: c.bookingCode,
            confirmationNumber: c.confirmationNumber,
            quotationNumber: c.quotationNumber,
            deletedAt: Date.now(),
          }))
          .filter((t) => Boolean(t.key && t.key !== '||||'))
      );

      return res.json({
        success: true,
        deletedCount: totalDeleted,
        freedQuoteNumbers: Array.from(freedSet),
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to process booking cancellation webhook' });
    }
  };

  // Batch reconcile cancelled or missing bookings / record tombstones in one lightweight call
  app.post('/api/booking-quotations/reconcile', handleCancelOrDeleteWebhook);
  app.post('/api/booking-quotations/tombstones', handleCancelOrDeleteWebhook);

  // Explicit webhook / API endpoints for line-oa-kx booking cancellations & quotation deletions
  app.post(
    [
      '/api/webhook/line-oa-kx',
      '/api/webhooks/line-oa-kx',
      '/api/booking-quotations/cancel',
      '/api/booking-quotations/delete',
      '/api/quotations/delete',
      '/api/quotations/cancel',
      '/api/bookings/cancel',
      '/api/booking-cancelled',
    ],
    handleCancelOrDeleteWebhook
  );

  // Delete booking-quotation link by bookingId / bookingCode / confirmationNumber / quotationNumber (query or body)
  const handleDeleteByQueryOrBody = (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    const body = req.body && typeof req.body === 'object' ? sanitizePlainObject(req.body) : {};
    const pick = (keys: string[]): string | undefined => {
      for (const k of keys) {
        const qv = req.query[k];
        if (typeof qv === 'string' && qv.trim()) return qv.trim();
        const bv = body[k];
        if (typeof bv === 'string' && bv.trim()) return bv.trim();
      }
      return undefined;
    };

    const genericId = pick(['id', 'key', 'target']);
    const isGenericQuoteId = Boolean(
      genericId && (/^(?:quote|url|rec)[-_]/i.test(genericId) || isStandardQuoteNumServer(genericId))
    );
    const quoteId =
      pick(['quotationId', 'quotation_id', 'quoteId', 'quote_id']) ||
      (genericId && /^quote[-_]/i.test(genericId) ? genericId : undefined);
    const bookingId =
      pick(['bookingId', 'booking_id', 'bookingKey', 'booking_key']) ||
      (genericId && !isGenericQuoteId ? genericId : undefined);
    const bookingCode = pick([
      'bookingCode',
      'booking_code',
      'bookingRef',
      'booking_ref',
      'refCode',
      'ref_code',
      'code',
      'ref',
    ]);
    const confirmationNumber = pick([
      'confirmationNumber',
      'confirmation_number',
      'confirmNo',
      'confirm_no',
      'confirmCode',
      'confirm_code',
      'bookingNo',
      'booking_no',
      'bookingNumber',
      'booking_number',
      'referenceNumber',
      'reference_number',
    ]);
    const quotationNumber = pick([
      'quotationNumber',
      'quotation_number',
      'quoteNumber',
      'quote_number',
      'quotationNo',
      'quoteNo',
    ]);

    const vals = [quoteId, bookingId, bookingCode, confirmationNumber, quotationNumber].filter(
      (v): v is string => Boolean(v)
    );
    if (vals.length === 0) {
      return res.status(400).json({ success: false, error: 'Missing booking or quotation identifier' });
    }
    if (vals.some((v) => !isSafeQueryValue(v))) {
      return res.status(400).json({ success: false, error: 'Invalid identifier parameter' });
    }

    try {
      const result = deleteStoreEntriesByCriteria(
        {
          quoteId,
          bookingId,
          bookingCode,
          confirmationNumber,
          quotationNumber,
        },
        req
      );
      return res.json({ success: true, ...result });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to delete booking record' });
    }
  };

  app.delete('/api/booking-quotations', handleDeleteByQueryOrBody);
  app.delete('/api/quotations', handleDeleteByQueryOrBody);

  // Delete booking-quotation link by path bookingId (or bookingCode / confirmationNumber / base digits)
  const handleDeleteByBookingPath = (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    const bookingId = req.params.bookingId;
    if (!isSafeId(bookingId) && !isSafeQueryValue(bookingId)) {
      return res.status(400).json({ success: false, error: 'Invalid bookingId' });
    }
    try {
      const result = deleteStoreEntriesByCriteria({ anyBookingKey: bookingId.trim() }, req);
      return res.json({ success: true, ...result });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to delete booking record' });
    }
  };

  app.delete('/api/booking-quotations/:bookingId', handleDeleteByBookingPath);
  app.delete('/api/quotations/by-booking/:bookingId', handleDeleteByBookingPath);

  app.delete('/api/quotations/:id', (req, res) => {
    setReadOnlyCors(res);
    const id = req.params.id;
    if (!isSafeId(id)) {
      return res.status(400).json({ success: false, error: 'Invalid quotation id' });
    }
    try {
      const store = readStore();
      const existing = store.byQuotationId[id];
      const bookingKey = existing?.bookingId || existing?.bookingCode || existing?.confirmationNumber;
      const result = applyCriteriaDeleteOnStore(store, {
        quoteId: id,
        bookingId: existing?.bookingId || bookingKey,
        bookingCode: existing?.bookingCode,
        confirmationNumber: existing?.confirmationNumber,
        quotationNumber: existing?.quoteNumber,
      });
      if (result.deletedCount > 0 || result.recordedTombstone) {
        writeStore(store);
      }
      const keyStr = buildTombstoneKeyServer({
        quotationId: id,
        bookingId: existing?.bookingId || bookingKey,
        bookingCode: existing?.bookingCode,
        confirmationNumber: existing?.confirmationNumber,
        quotationNumber: existing?.quoteNumber,
      });
      syncFirestoreDeletesWithBearerAsync(
        req,
        result.matchedQuoteIds,
        result.matchedBookingDocIds,
        keyStr && keyStr !== '||||'
          ? [
              {
                key: keyStr,
                quotationId: id,
                bookingId: existing?.bookingId || bookingKey,
                bookingCode: existing?.bookingCode,
                confirmationNumber: existing?.confirmationNumber,
                quotationNumber: existing?.quoteNumber,
                deletedAt: Date.now(),
                reason: 'quotation_deleted',
              },
            ]
          : []
      );
      return res.json({
        success: true,
        deletedCount: result.deletedCount,
        freedQuoteNumbers: result.freedQuoteNumbers,
      });
    } catch {
      return res.status(500).json({ success: false, error: 'Failed to delete quotation' });
    }
  });

  // API Route for Quotation Translation via Gemini
  app.post('/api/translate-quotation', async (req, res) => {
    try {
      const { textPayload, targetLang = 'en' } = req.body;
      if (!textPayload) {
        return res.status(400).json({ error: 'Missing textPayload' });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ error: 'GEMINI_API_KEY not configured' });
      }

      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const prompt = `You are an expert bilingual legal and business translator for King Mongkut's University of Technology Thonburi (KMUTT) Knowledge Xchange (KX Building).
Translate the following Thai quotation fields into fluent, professional business English (or Thai if targetLang is 'th').

Rules:
1. Retain all numbers, IDs, dates, prices, quantities, and structure exactly.
2. Translate venue/room names naturally (e.g. "ห้องสัมมนา X11.2 ชั้น 11" -> "Seminar Room X11.2, 11th Floor").
3. Translate catering & equipment items accurately (e.g. "อาหารว่างและเครื่องดื่ม (Coffee Break)" -> "Coffee Break & Refreshments").
4. Translate customer details (Company name, Address with Road, Sub-district, District, Province, Postal Code, Contact Person).
5. Translate terms, conditions, overtime notes, and cancellation policies clearly.
6. Target language: ${targetLang === 'th' ? 'Thai' : 'English'}.

Input JSON payload:
${JSON.stringify(textPayload, null, 2)}

Respond with ONLY a valid JSON object matching the input structure, with translated strings. Do not include markdown code block syntax.`;

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const responseText = response.text?.trim() || '{}';
      let parsed = {};
      try {
        parsed = JSON.parse(responseText);
      } catch {
        const clean = responseText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
        parsed = JSON.parse(clean);
      }

      return res.json({ success: true, translated: parsed });
    } catch (err: any) {
      console.error('Translation server error:', err);
      return res.status(500).json({ error: err.message || 'Translation failed' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '1y',
        immutable: true,
        etag: true,
      })
    );
    app.use(
      express.static(distDir, {
        maxAge: '1d',
        etag: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
