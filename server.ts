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

async function fetchFirestoreDocument(collectionName: string, docId: string): Promise<any | null> {
  if (!isSafeId(docId)) return null;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/${encodeURIComponent(FIREBASE_DATABASE_ID)}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
    const resp = await fetch(url, { method: 'GET' });
    if (!resp.ok) return null;
    const json = await resp.json();
    return parseFirestoreDoc(json);
  } catch {
    return null;
  }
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

function buildLinksForRecord(
  req: express.Request,
  quotationId: string,
  bookingKey?: string,
  quoteNumber?: string,
  issueDate?: string
) {
  const base = getRequestBaseUrl(req);
  const viewUrl = `${base}/?viewQuote=${encodeURIComponent(quotationId)}`;
  const documentUrl = bookingKey
    ? `${base}/?mode=view&bookingId=${encodeURIComponent(bookingKey)}`
    : viewUrl;
  const quotationUrl = documentUrl;
  const fileUrl = documentUrl;
  const pdfUrl = bookingKey
    ? `${base}/?mode=view&bookingId=${encodeURIComponent(bookingKey)}&format=pdf`
    : `${base}/?print=${encodeURIComponent(quotationId)}&page=both&download=pdf`;
  const printUrl = `${base}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiUrl = bookingKey
    ? `${base}/api/booking-quotations/${encodeURIComponent(bookingKey)}`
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

  // List all saved quotations from runtime store
  app.get('/api/quotations', (_req, res) => {
    setReadOnlyCors(res);
    const store = readStore();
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
    const items = Array.from(map.values()).sort((a: any, b: any) =>
      String(b?.updatedAt || b?.createdAt || '').localeCompare(
        String(a?.updatedAt || a?.createdAt || '')
      )
    );
    return res.json({ success: true, count: items.length, items });
  });

  // List or filter booking-linked quotations
  app.get('/api/booking-quotations', async (req, res) => {
    setReadOnlyCors(res);
    const store = readStore();
    const bookingIdParam = typeof req.query.bookingId === 'string' ? req.query.bookingId.trim() : '';
    const confirmParam = typeof req.query.confirmationNumber === 'string' ? req.query.confirmationNumber.trim() : '';
    const quoteNumberParam = typeof req.query.quoteNumber === 'string' ? req.query.quoteNumber.trim() : '';

    if (bookingIdParam) {
      if (!isSafeId(bookingIdParam)) {
        return res.status(400).json({ success: false, error: 'Invalid bookingId' });
      }
      const mappedBookingId = store.confirmationIndex[bookingIdParam] || bookingIdParam;
      const entry = store.byBookingId[mappedBookingId] || store.byBookingId[bookingIdParam];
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
      const fsRecord = await fetchFirestoreDocument('bookingQuotations', bookingIdParam);
      if (fsRecord) {
        const fsQuote = fsRecord.quotationId ? await fetchFirestoreDocument('quotations', fsRecord.quotationId) : null;
        const quotationData = fsRecord.quotationData || fsQuote || null;
        return res.json({
          success: true,
          found: true,
          ...fsRecord,
          record: { ...fsRecord, quotationData },
          quotationData,
          quotation: fsQuote || quotationData,
        });
      }
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    if (confirmParam) {
      if (!isSafeId(confirmParam)) {
        return res.status(400).json({ success: false, error: 'Invalid confirmationNumber' });
      }
      const mappedBookingId = store.confirmationIndex[confirmParam] || confirmParam;
      if (mappedBookingId && store.byBookingId[mappedBookingId]) {
        const entry = store.byBookingId[mappedBookingId];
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
      const fsRecord = await fetchFirestoreDocument('bookingQuotations', confirmParam);
      if (fsRecord) {
        const fsQuote = fsRecord.quotationId ? await fetchFirestoreDocument('quotations', fsRecord.quotationId) : null;
        const quotationData = fsRecord.quotationData || fsQuote || null;
        return res.json({
          success: true,
          found: true,
          ...fsRecord,
          record: { ...fsRecord, quotationData },
          quotationData,
          quotation: fsQuote || quotationData,
        });
      }
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    let items = Object.values(store.byBookingId).map((e: any) => e.record || e);
    if (quoteNumberParam) {
      items = items.filter(
        (r: any) => r.quoteNumber === quoteNumberParam || r.quotationNumber === quoteNumberParam
      );
    }
    items.sort((a: any, b: any) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    return res.json({ success: true, count: items.length, items });
  });

  // Lookup quotation by bookingId (or confirmationNumber)
  const handleGetByBookingId = async (req: express.Request, res: express.Response) => {
    setReadOnlyCors(res);
    const rawId = req.params.bookingId;
    if (!isSafeId(rawId)) {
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

    // Firestore REST fallback (so reads survive container restarts)
    const fsRecord = await fetchFirestoreDocument('bookingQuotations', rawId);
    if (fsRecord) {
      const fsQuote = fsRecord.quotationId
        ? await fetchFirestoreDocument('quotations', fsRecord.quotationId)
        : null;
      const quotationData = fsRecord.quotationData || fsQuote || null;
      return res.json({
        success: true,
        found: true,
        ...fsRecord,
        record: { ...fsRecord, quotationData },
        quotationData,
        quotation: fsQuote || quotationData,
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

  // Lookup quotation by quotationId (or bookingId fallback)
  app.get('/api/quotations/:id', async (req, res) => {
    setReadOnlyCors(res);
    const rawId = req.params.id;
    if (!isSafeId(rawId)) {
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

    // Firestore REST fallback
    const fsQuote = await fetchFirestoreDocument('quotations', rawId);
    if (fsQuote) {
      return res.json({
        success: true,
        found: true,
        quotation: fsQuote,
        record: null,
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
        effectiveBookingId || undefined,
        resolvedQuoteNumber,
        resolvedIssueDate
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
            documentUrl: quotation.documentUrl || links.documentUrl,
            quotationUrl: quotation.quotationUrl || links.quotationUrl,
            fileUrl: quotation.fileUrl || links.fileUrl,
            pdfUrl: quotation.pdfUrl || links.pdfUrl,
            fileName: links.fileName || quotation.fileName,
            viewUrl: quotation.viewUrl || links.viewUrl,
            printUrl: quotation.printUrl || links.printUrl,
            issuedAt,
            totalAmount,
            updatedAt: nowIso,
          }
        : null;

      if (effectiveBookingId) {
        const quotationData = record?.quotationData || normalizedQuotation || undefined;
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
          documentUrl: record?.documentUrl || links.documentUrl,
          quotationUrl: record?.quotationUrl || links.quotationUrl,
          fileUrl: record?.fileUrl || links.fileUrl,
          pdfUrl: record?.pdfUrl || links.pdfUrl,
          fileName: record?.fileName || links.fileName,
          viewUrl: record?.viewUrl || links.viewUrl,
          printUrl: record?.printUrl || links.printUrl,
          apiUrl: record?.apiUrl || links.apiUrl,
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
