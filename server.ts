import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '.kx-runtime-data');
const STORE_FILE = path.resolve(DATA_DIR, 'booking-quotations.json');

let appletFirebaseConfig: { projectId?: string; firestoreDatabaseId?: string } = {};
try {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (fs.existsSync(cfgPath)) {
    appletFirebaseConfig = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
  }
} catch {
  // ignore config read error
}
const FIREBASE_PROJECT_ID =
  appletFirebaseConfig.projectId || process.env.VITE_FIREBASE_PROJECT_ID || 'kx-quotation-app';
const FIREBASE_DATABASE_ID = appletFirebaseConfig.firestoreDatabaseId || '(default)';

interface StoredData {
  byBookingId: Record<string, any>;
  byQuotationId: Record<string, any>;
  confirmationIndex: Record<string, string>;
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
      return { byBookingId: {}, byQuotationId: {}, confirmationIndex: {} };
    }
    const raw = fs.readFileSync(STORE_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return {
      byBookingId: parsed?.byBookingId && typeof parsed.byBookingId === 'object' ? parsed.byBookingId : {},
      byQuotationId: parsed?.byQuotationId && typeof parsed.byQuotationId === 'object' ? parsed.byQuotationId : {},
      confirmationIndex: parsed?.confirmationIndex && typeof parsed.confirmationIndex === 'object' ? parsed.confirmationIndex : {},
    };
  } catch (err) {
    console.warn('Warning reading booking-quotations store:', err);
    return { byBookingId: {}, byQuotationId: {}, confirmationIndex: {} };
  }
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
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpFile, resolved);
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

async function fetchFirestoreDocument(collectionName: string, docId: string): Promise<any | null> {
  if (!isSafeId(docId)) return null;
  const safeDocId = sanitizeDocIdServer(docId);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(safeDocId)}`;
    const resp = await fetch(url, { method: 'GET' });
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
  maxLimit = 10
): Promise<any[]> {
  if (!value || !value.trim()) return [];
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents:runQuery`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionId)}?pageSize=${pageSize}`;
    const resp = await fetch(url, { method: 'GET' });
    if (!resp.ok) return [];
    const json = await resp.json();
    if (!Array.isArray(json?.documents)) return [];
    const out: any[] = [];
    for (const docJson of json.documents) {
      const parsed = parseFirestoreDoc(docJson);
      if (parsed) out.push(parsed);
    }
    return out;
  } catch {
    return [];
  }
}

interface ServerLookupCriteria {
  quoteId?: string;
  bookingId?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  customerCode?: string;
}

function normToken(v?: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}

function normQuoteNum(v?: unknown): string {
  return typeof v === 'string'
    ? v.trim().toLowerCase().replace(/[\s_]+/g, '').replace(/-/g, '/')
    : '';
}

function scoreEntryMatch(
  quotation: any,
  record: any,
  criteria: ServerLookupCriteria
): number {
  let score = 0;
  const targetQuoteId = normToken(criteria.quoteId);
  const targetBookingId = normToken(criteria.bookingId);
  const targetConfirm = normToken(criteria.confirmationNumber);
  const targetQuoteNum = normQuoteNum(criteria.quotationNumber);
  const targetCustomerCode = normToken(criteria.customerCode);

  const qId = normToken(quotation?.id || record?.quotationId);
  const qNum = normQuoteNum(quotation?.quoteNumber || record?.quotationNumber || record?.quoteNumber);
  const bId = normToken(quotation?.bookingId || record?.bookingId);
  const cNo = normToken(quotation?.confirmationNumber || record?.confirmationNumber);
  const cCode = normToken(quotation?.customer?.customerCode || record?.customerCode);

  if (targetQuoteId && (qId === targetQuoteId || qNum === normQuoteNum(criteria.quoteId))) score += 100;
  if (targetQuoteNum && qNum && qNum === targetQuoteNum) score += 95;
  if (targetBookingId && bId && bId === targetBookingId) score += 90;
  else if (targetBookingId && cNo && cNo === targetBookingId) score += 80;
  if (targetConfirm && cNo && cNo === targetConfirm) score += 85;
  else if (targetConfirm && bId && bId === targetConfirm) score += 75;
  if (targetCustomerCode && cCode && cCode === targetCustomerCode) score += 40;
  return score;
}

async function resolveBookingOrQuotationAcrossServerAndFirestore(
  store: StoredData,
  criteria: ServerLookupCriteria
): Promise<{ quotation: any | null; record: any | null } | null> {
  const candidates: Array<{ quotation: any | null; record: any | null; score: number; time: number }> = [];
  const addCandidate = (quotation: any | null, record: any | null) => {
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
    candidates.push({ quotation, record, score, time: ts });
  };

  // 1. Check local runtime store
  for (const q of Object.values(store.byQuotationId)) {
    if (!q || typeof q !== 'object') continue;
    const linkedRec = q.bookingId ? store.byBookingId[q.bookingId]?.record || null : null;
    addCandidate(q, linkedRec);
  }
  for (const entry of Object.values(store.byBookingId)) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry.record || entry;
    const q = entry.quotation || rec?.quotationData || null;
    addCandidate(q, rec);
  }

  // 2. Check Firestore REST (parallel direct & indexed queries)
  const promises: Promise<void>[] = [];

  if (criteria.quoteId && isSafeId(criteria.quoteId)) {
    promises.push(
      fetchFirestoreDocument('quotations', criteria.quoteId).then((q) => {
        if (q) addCandidate(q, null);
      })
    );
  }

  const bookingKeys = Array.from(
    new Set([criteria.bookingId, criteria.confirmationNumber].filter((v): v is string => Boolean(v && v.trim())))
  );
  for (const bk of bookingKeys) {
    if (isSafeId(bk)) {
      promises.push(
        fetchFirestoreDocument('bookingQuotations', bk).then(async (rec) => {
          if (!rec) return;
          const q = rec.quotationData || (rec.quotationId ? await fetchFirestoreDocument('quotations', rec.quotationId) : null);
          addCandidate(q, rec);
        })
      );
    }
    promises.push(
      runFirestoreStructuredQuery('quotations', 'bookingId', bk, 5).then((list) =>
        list.forEach((q) => addCandidate(q, null))
      ),
      runFirestoreStructuredQuery('quotations', 'confirmationNumber', bk, 5).then((list) =>
        list.forEach((q) => addCandidate(q, null))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'bookingId', bk, 5).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'confirmationNumber', bk, 5).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec))
      )
    );
  }

  if (criteria.quotationNumber) {
    const qn = criteria.quotationNumber.trim();
    promises.push(
      runFirestoreStructuredQuery('quotations', 'quoteNumber', qn, 5).then((list) =>
        list.forEach((q) => addCandidate(q, null))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'quoteNumber', qn, 5).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'quotationNumber', qn, 5).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec))
      )
    );
  }

  if (criteria.customerCode) {
    const cc = criteria.customerCode.trim();
    promises.push(
      runFirestoreStructuredQuery('quotations', 'customer.customerCode', cc, 10).then((list) =>
        list.forEach((q) => addCandidate(q, null))
      ),
      runFirestoreStructuredQuery('bookingQuotations', 'customerCode', cc, 10).then((list) =>
        list.forEach((rec) => addCandidate(rec?.quotationData || null, rec))
      )
    );
  }

  await Promise.all(promises);

  // 3. If still no exact match found, scan recent Firestore documents for case-insensitive / slash-dash normalized matching
  if (candidates.length === 0) {
    const [fsQuotes, fsBookings] = await Promise.all([
      listFirestoreDocuments('quotations', 100),
      listFirestoreDocuments('bookingQuotations', 100),
    ]);
    fsQuotes.forEach((q) => addCandidate(q, null));
    fsBookings.forEach((rec) => addCandidate(rec?.quotationData || null, rec));
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.time - a.time;
  });

  const best = candidates[0];
  let quotation = best.quotation;
  const record = best.record;
  if (!quotation && record?.quotationId) {
    quotation = store.byQuotationId[record.quotationId] || (await fetchFirestoreDocument('quotations', record.quotationId));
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

function buildPdfFileNameServer(quoteNumber?: string, issueDate?: string, fallbackId?: string): string {
  const numStr = String(quoteNumber || '').trim();
  const parts = numStr.split(/[/-]/).filter(Boolean);
  let seq = '001';
  if (parts.length >= 4 && /^\d{4}$/.test(parts[1]) && parseInt(parts[1], 10) >= 2000) {
    seq = parts[3].padStart(3, '0');
  } else if (parts.length >= 4 && /^\d+$/.test(parts[1])) {
    seq = parts[1].padStart(3, '0');
  } else {
    const candidate = parts.find((p) => /^\d{3,5}$/.test(p));
    if (candidate) {
      seq = candidate.padStart(3, '0');
    } else {
      const digits = numStr.replace(/\D/g, '');
      if (digits) seq = digits.slice(-3).padStart(3, '0');
    }
  }

  let dd: string;
  let mm: string;
  let yyyy: number;
  const ymd = issueDate?.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) {
    yyyy = parseInt(ymd[1], 10);
    if (yyyy > 2400) yyyy -= 543;
    mm = ymd[2];
    dd = ymd[3];
  } else {
    const d = issueDate ? new Date(issueDate) : new Date();
    const validDate = isNaN(d.getTime()) ? new Date() : d;
    dd = String(validDate.getDate()).padStart(2, '0');
    mm = String(validDate.getMonth() + 1).padStart(2, '0');
    yyyy = validDate.getFullYear();
  }

  if (!numStr && fallbackId) {
    return `${fallbackId.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
  }
  return `KX${dd}${mm}${yyyy}-${seq}.pdf`;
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
  confirmationNumber?: string
) {
  const base = getRequestBaseUrl(req);
  const sp = new URLSearchParams();
  const cleanBookingKey = bookingKey?.trim();
  const cleanConfirmNo = confirmationNumber?.trim();
  const cleanQuoteNo = quoteNumber?.trim();

  if (cleanBookingKey) {
    sp.set('mode', 'view');
    sp.set('bookingId', cleanBookingKey);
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
    cleanBookingKey || cleanConfirmNo || isRealQuoteNumberServer(cleanQuoteNo)
      ? `${base}/?${pdfParams.toString()}`
      : `${base}/?print=${encodeURIComponent(quotationId)}&page=both&download=pdf`;
  const printUrl = `${base}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiLookupKey = cleanBookingKey || cleanConfirmNo;
  const apiUrl = apiLookupKey
    ? `${base}/api/booking-quotations/${encodeURIComponent(apiLookupKey)}`
    : `${base}/api/quotations/${encodeURIComponent(quotationId)}`;
  const fileName = buildPdfFileNameServer(quoteNumber, issueDate, quotationId);
  return { documentUrl, quotationUrl, fileUrl, pdfUrl, fileName, viewUrl, printUrl, apiUrl };
}

function setReadOnlyCors(res: express.Response) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '10mb' }));

  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Read-only CORS preflight for line-oa-kx / external lookup routes
  app.options(['/api/booking-quotations', '/api/booking-quotations/*', '/api/quotations', '/api/quotations/*'], (_req, res) => {
    setReadOnlyCors(res);
    return res.status(204).end();
  });

  // List or query saved quotations from runtime store + Cloud Firestore REST
  app.get('/api/quotations', async (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();

    const quoteIdParam = typeof req.query.quoteId === 'string' ? req.query.quoteId.trim() : typeof req.query.quotationId === 'string' ? req.query.quotationId.trim() : '';
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam =
      typeof req.query.quotationNumber === 'string'
        ? req.query.quotationNumber.trim()
        : typeof req.query.quoteNumber === 'string'
        ? req.query.quoteNumber.trim()
        : '';
    const customerCodeParam = typeof req.query.customerCode === 'string' ? req.query.customerCode.trim() : '';

    const hasFilters = Boolean(quoteIdParam || bookingIdParam || confirmParam || quoteNumberParam || customerCodeParam);
    if (hasFilters) {
      if (
        (quoteIdParam && !isSafeQueryValue(quoteIdParam)) ||
        (bookingIdParam && !isSafeQueryValue(bookingIdParam)) ||
        (confirmParam && !isSafeQueryValue(confirmParam)) ||
        (quoteNumberParam && !isSafeQueryValue(quoteNumberParam)) ||
        (customerCodeParam && !isSafeQueryValue(customerCodeParam))
      ) {
        return res.status(400).json({ success: false, error: 'Invalid query parameter' });
      }
      const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
        quoteId: quoteIdParam || undefined,
        bookingId: bookingIdParam || undefined,
        confirmationNumber: confirmParam || undefined,
        quotationNumber: quoteNumberParam || undefined,
        customerCode: customerCodeParam || undefined,
      });
      if (!resolved) {
        return res.json({ success: true, found: false, count: 0, items: [], quotation: null, record: null });
      }
      const items = resolved.quotation ? [resolved.quotation] : [];
      return res.json({
        success: true,
        found: true,
        count: items.length,
        items,
        quotation: resolved.quotation,
        record: resolved.record,
      });
    }

    const map = new Map<string, any>();
    for (const [id, q] of Object.entries(store.byQuotationId)) {
      if (q && typeof q === 'object') {
        map.set(id, q);
      }
    }
    for (const entry of Object.values(store.byBookingId)) {
      const q = entry?.quotation || entry?.record?.quotationData;
      if (q?.id && !map.has(q.id)) {
        map.set(q.id, q);
      }
    }
    // Also merge Cloud Firestore quotations so fresh mobile/cloud environments have full data
    const fsQuotes = await listFirestoreDocuments('quotations', 100);
    for (const fq of fsQuotes) {
      if (fq?.id && !map.has(fq.id)) {
        map.set(fq.id, fq);
      }
    }
    const items = Array.from(map.values()).sort((a: any, b: any) =>
      String(b?.updatedAt || b?.createdAt || '').localeCompare(
        String(a?.updatedAt || a?.createdAt || '')
      )
    );
    return res.json({ success: true, count: items.length, items });
  });

  // List or filter booking-linked quotations across runtime store and Cloud Firestore
  app.get('/api/booking-quotations', async (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();
    const quoteIdParam = typeof req.query.quoteId === 'string' ? req.query.quoteId.trim() : typeof req.query.quotationId === 'string' ? req.query.quotationId.trim() : '';
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam =
      typeof req.query.quotationNumber === 'string'
        ? req.query.quotationNumber.trim()
        : typeof req.query.quoteNumber === 'string'
        ? req.query.quoteNumber.trim()
        : '';
    const customerCodeParam = typeof req.query.customerCode === 'string' ? req.query.customerCode.trim() : '';

    if (quoteIdParam || bookingIdParam || confirmParam || quoteNumberParam || customerCodeParam) {
      if (
        (quoteIdParam && !isSafeQueryValue(quoteIdParam)) ||
        (bookingIdParam && !isSafeQueryValue(bookingIdParam)) ||
        (confirmParam && !isSafeQueryValue(confirmParam)) ||
        (quoteNumberParam && !isSafeQueryValue(quoteNumberParam)) ||
        (customerCodeParam && !isSafeQueryValue(customerCodeParam))
      ) {
        return res.status(400).json({ success: false, found: false, error: 'Invalid lookup parameter' });
      }

      const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
        quoteId: quoteIdParam || undefined,
        bookingId: bookingIdParam || undefined,
        confirmationNumber: confirmParam || undefined,
        quotationNumber: quoteNumberParam || undefined,
        customerCode: customerCodeParam || undefined,
      });

      if (resolved && (resolved.quotation || resolved.record)) {
        const quotationData = resolved.record?.quotationData || resolved.quotation || null;
        return res.json({
          success: true,
          found: true,
          ...(resolved.record || {}),
          record: resolved.record ? { ...resolved.record, quotationData } : null,
          quotationData,
          quotation: resolved.quotation || quotationData,
        });
      }
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    let items = Object.values(store.byBookingId).map((e: any) => e.record || e);
    if (items.length === 0) {
      items = await listFirestoreDocuments('bookingQuotations', 80);
    }
    items.sort((a: any, b: any) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return res.json({ success: true, count: items.length, items });
  });

  // Lookup quotation by bookingId (or confirmationNumber / quoteNumber / customerCode)
  const handleGetByBookingId = async (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    const rawId = req.params.bookingId;
    if (!isSafeQueryValue(rawId)) {
      return res.status(400).json({ success: false, found: false, error: 'Invalid bookingId parameter' });
    }

    const store = readStore();
    const mappedBookingId = store.confirmationIndex[rawId] || rawId;
    const entry = store.byBookingId[mappedBookingId] || store.byBookingId[rawId];
    if (entry) {
      const quotationData = entry.record?.quotationData || entry.quotation || null;
      return res.json({
        success: true,
        found: true,
        ...entry.record,
        record: entry.record,
        quotationData,
        quotation: entry.quotation || quotationData,
      });
    }

    const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
      bookingId: rawId,
      confirmationNumber: rawId,
      quotationNumber: rawId,
    });
    if (resolved && (resolved.quotation || resolved.record)) {
      const quotationData = resolved.record?.quotationData || resolved.quotation || null;
      return res.json({
        success: true,
        found: true,
        ...(resolved.record || {}),
        record: resolved.record ? { ...resolved.record, quotationData } : null,
        quotationData,
        quotation: resolved.quotation || quotationData,
      });
    }

    return res.status(404).json({
      success: false,
      found: false,
      bookingId: rawId,
      error: 'Quotation not found for this bookingId',
    });
  };

  app.get('/api/booking-quotations/:bookingId', handleGetByBookingId);
  app.get('/api/quotations/by-booking/:bookingId', handleGetByBookingId);

  // Lookup quotation by quotationId (or bookingId / confirmationNumber / quotationNumber fallback)
  app.get('/api/quotations/:id', async (req, res) => {
    setReadOnlyCors(res);
    const rawId = req.params.id;
    if (!isSafeQueryValue(rawId)) {
      return res.status(400).json({ success: false, found: false, error: 'Invalid quotation id' });
    }

    const store = readStore();
    const quote = store.byQuotationId[rawId];
    if (quote) {
      const linkedRecord = quote.bookingId ? store.byBookingId[quote.bookingId]?.record : undefined;
      return res.json({
        success: true,
        found: true,
        quotation: quote,
        record: linkedRecord || null,
      });
    }

    const bookingEntry = store.byBookingId[rawId];
    if (bookingEntry) {
      return res.json({
        success: true,
        found: true,
        quotation: bookingEntry.quotation,
        record: bookingEntry.record,
      });
    }

    const resolved = await resolveBookingOrQuotationAcrossServerAndFirestore(store, {
      quoteId: rawId,
      bookingId: rawId,
      confirmationNumber: rawId,
      quotationNumber: rawId,
    });
    if (resolved && resolved.quotation) {
      return res.json({
        success: true,
        found: true,
        quotation: resolved.quotation,
        record: resolved.record || null,
      });
    }

    return res.status(404).json({ success: false, found: false, error: 'Quotation not found' });
  });

  // Save or update booking-linked quotation record
  app.post('/api/booking-quotations', (req, res) => {
    try {
      const body = sanitizePlainObject(req.body || {});
      const quotation = body.quotation || (body.quoteNumber && body.id ? body : null);
      let record = body.record || null;

      if (!quotation && !record) {
        return res.status(400).json({ success: false, error: 'Missing quotation or record payload' });
      }

      const quotationId = record?.quotationId || quotation?.id;
      const rawBookingId = typeof (record?.bookingId ?? quotation?.bookingId) === 'string'
        ? String(record?.bookingId ?? quotation?.bookingId).trim()
        : '';
      const rawConfirmNo = typeof (record?.confirmationNumber ?? quotation?.confirmationNumber) === 'string'
        ? String(record?.confirmationNumber ?? quotation?.confirmationNumber).trim()
        : '';
      const effectiveBookingId = rawBookingId || rawConfirmNo || '';

      if (!isSafeId(quotationId)) {
        return res.status(400).json({ success: false, error: 'Invalid or missing quotationId' });
      }
      if (effectiveBookingId && !isSafeId(effectiveBookingId)) {
        return res.status(400).json({ success: false, error: 'Invalid bookingId format' });
      }
      if (rawConfirmNo && !isSafeId(rawConfirmNo)) {
        return res.status(400).json({ success: false, error: 'Invalid confirmationNumber format' });
      }

      const resolvedQuoteNumber = String(
        quotation?.quoteNumber || record?.quotationNumber || record?.quoteNumber || ''
      ).trim();
      const resolvedIssueDate =
        record?.issueDate || quotation?.issueDate || new Date().toISOString().split('T')[0];

      const links = buildLinksForRecord(
        req,
        quotationId,
        rawBookingId || undefined,
        resolvedQuoteNumber,
        resolvedIssueDate,
        rawConfirmNo || undefined
      );
      const totalAmount =
        typeof record?.totalAmount === 'number'
          ? record.totalAmount
          : Array.isArray(quotation?.items)
          ? quotation.items.reduce((sum: number, it: any) => sum + (Number(it?.amount) || 0), 0)
          : 0;

      const nowIso = new Date().toISOString();
      const issuedAt = record?.issuedAt || quotation?.issuedAt || quotation?.updatedAt || quotation?.createdAt || nowIso;

      const normalizedQuotation = quotation
        ? {
            ...quotation,
            quoteNumber: resolvedQuoteNumber || quotation.quoteNumber || '',
            bookingId: rawBookingId || quotation.bookingId || effectiveBookingId || undefined,
            confirmationNumber: rawConfirmNo || quotation.confirmationNumber || undefined,
            documentUrl: links.documentUrl,
            quotationUrl: links.quotationUrl,
            fileUrl: links.fileUrl,
            pdfUrl: links.pdfUrl,
            fileName: links.fileName || quotation.fileName,
            viewUrl: links.viewUrl,
            printUrl: links.printUrl,
            issuedAt,
            totalAmount,
            updatedAt: nowIso,
          }
        : null;

      if (effectiveBookingId) {
        const rawQuotationData = record?.quotationData || normalizedQuotation || undefined;
        const quotationData = rawQuotationData
          ? {
              ...rawQuotationData,
              documentUrl: links.documentUrl,
              quotationUrl: links.quotationUrl,
              fileUrl: links.fileUrl,
              pdfUrl: links.pdfUrl,
              viewUrl: links.viewUrl,
              printUrl: links.printUrl,
            }
          : undefined;
        record = {
          bookingId: effectiveBookingId,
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
          fileUrl: links.fileUrl,
          pdfUrl: links.pdfUrl,
          fileName: record?.fileName || links.fileName,
          viewUrl: links.viewUrl,
          printUrl: links.printUrl,
          apiUrl: links.apiUrl,
          quotationData,
          summary: record?.summary || {
            itemCount: Array.isArray(quotation?.items) ? quotation.items.length : 0,
            items: Array.isArray(quotation?.items)
              ? quotation.items.map((it: any) => ({
                  description: it.description || '',
                  quantity: Number(it.quantity) || 0,
                  unit: it.unit || '',
                  unitPrice: Number(it.unitPrice) || 0,
                  discountPercent: Number(it.discountPercent) || 0,
                  amount: Number(it.amount) || 0,
                }))
              : [],
            paymentDueDate: quotation?.paymentDueDate || '',
            cancellationNoticeDate: quotation?.cancellationNoticeDate || '',
            specialRemarks: quotation?.specialRemarks || '',
          },
          createdAt: record?.createdAt || quotation?.createdAt || nowIso,
          updatedAt: nowIso,
        };
      }

      const store = readStore();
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
        fileUrl: record?.fileUrl || links.fileUrl,
        pdfUrl: record?.pdfUrl || links.pdfUrl,
        fileName: record?.fileName || links.fileName,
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

  // Delete booking-quotation link
  app.delete('/api/booking-quotations/:bookingId', (req, res) => {
    const bookingId = req.params.bookingId;
    if (!isSafeId(bookingId)) {
      return res.status(400).json({ success: false, error: 'Invalid bookingId' });
    }
    try {
      const store = readStore();
      const targetKey = store.confirmationIndex[bookingId] || bookingId;
      const existing = store.byBookingId[targetKey];
      if (existing?.record?.confirmationNumber) {
        delete store.confirmationIndex[existing.record.confirmationNumber];
      }
      for (const [ck, mapped] of Object.entries(store.confirmationIndex)) {
        if (mapped === targetKey || ck === bookingId) {
          delete store.confirmationIndex[ck];
        }
      }
      delete store.byBookingId[targetKey];
      delete store.byBookingId[bookingId];
      writeStore(store);
      return res.json({ success: true });
    } catch (err) {
      return res.status(500).json({ success: false, error: 'Failed to delete booking record' });
    }
  });

  app.delete('/api/quotations/:id', (req, res) => {
    const id = req.params.id;
    if (!isSafeId(id)) {
      return res.status(400).json({ success: false, error: 'Invalid quotation id' });
    }
    try {
      const store = readStore();
      const existing = store.byQuotationId[id];
      const bookingKey = existing?.bookingId || existing?.confirmationNumber;
      if (bookingKey && store.byBookingId[bookingKey]?.record?.quotationId === id) {
        const confirmNo = store.byBookingId[bookingKey]?.record?.confirmationNumber;
        if (confirmNo) delete store.confirmationIndex[confirmNo];
        delete store.byBookingId[bookingKey];
      }
      for (const [bKey, entry] of Object.entries(store.byBookingId)) {
        if (entry?.record?.quotationId === id || entry?.quotation?.id === id) {
          delete store.byBookingId[bKey];
          for (const [ck, mapped] of Object.entries(store.confirmationIndex)) {
            if (mapped === bKey) delete store.confirmationIndex[ck];
          }
        }
      }
      delete store.byQuotationId[id];
      writeStore(store);
      return res.json({ success: true });
    } catch (err) {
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
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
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
