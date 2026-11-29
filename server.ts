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
const FIREBASE_PROJECT_ID = process.env.VITE_FIREBASE_PROJECT_ID || 'kx-quotation-app';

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
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE_PROJECT_ID)}/databases/(default)/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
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

function buildLinksForRecord(req: express.Request, quotationId: string, bookingId?: string) {
  const base = getRequestBaseUrl(req);
  const viewUrl = `${base}/?viewQuote=${encodeURIComponent(quotationId)}`;
  const documentUrl = bookingId
    ? `${base}/?mode=view&bookingId=${encodeURIComponent(bookingId)}`
    : viewUrl;
  const printUrl = `${base}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiUrl = bookingId
    ? `${base}/api/booking-quotations/${encodeURIComponent(bookingId)}`
    : `${base}/api/quotations/${encodeURIComponent(quotationId)}`;
  return { documentUrl, viewUrl, printUrl, apiUrl };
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

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', hasGeminiKey: Boolean(process.env.GEMINI_API_KEY) });
  });

  // Read-only CORS preflight for line-oa-kx / external lookup routes
  app.options(['/api/booking-quotations', '/api/booking-quotations/*', '/api/quotations/*'], (_req, res) => {
    setReadOnlyCors(res);
    return res.status(204).end();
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
      const entry = store.byBookingId[bookingIdParam];
      if (entry) {
        return res.json({
          success: true,
          found: true,
          ...entry.record,
          record: entry.record,
          quotation: entry.quotation,
        });
      }
      const fsRecord = await fetchFirestoreDocument('bookingQuotations', bookingIdParam);
      if (fsRecord) {
        const fsQuote = fsRecord.quotationId ? await fetchFirestoreDocument('quotations', fsRecord.quotationId) : null;
        return res.json({
          success: true,
          found: true,
          ...fsRecord,
          record: fsRecord,
          quotation: fsQuote,
        });
      }
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    if (confirmParam) {
      const mappedBookingId = store.confirmationIndex[confirmParam];
      if (mappedBookingId && store.byBookingId[mappedBookingId]) {
        const entry = store.byBookingId[mappedBookingId];
        return res.json({
          success: true,
          found: true,
          ...entry.record,
          record: entry.record,
          quotation: entry.quotation,
        });
      }
      return res.status(404).json({ success: false, found: false, error: 'Not found' });
    }

    let items = Object.values(store.byBookingId).map((e: any) => e.record || e);
    if (quoteNumberParam) {
      items = items.filter((r: any) => r.quoteNumber === quoteNumberParam);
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
    const entry = store.byBookingId[mappedBookingId];
    if (entry) {
      return res.json({
        success: true,
        found: true,
        ...entry.record,
        record: entry.record,
        quotation: entry.quotation,
      });
    }

    // Firestore REST fallback (so reads survive container restarts)
    const fsRecord = await fetchFirestoreDocument('bookingQuotations', rawId);
    if (fsRecord) {
      const fsQuote = fsRecord.quotationId
        ? await fetchFirestoreDocument('quotations', fsRecord.quotationId)
        : null;
      return res.json({
        success: true,
        found: true,
        ...fsRecord,
        record: fsRecord,
        quotation: fsQuote,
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
      const bookingId = record?.bookingId || quotation?.bookingId;

      if (!isSafeId(quotationId)) {
        return res.status(400).json({ success: false, error: 'Invalid or missing quotationId' });
      }
      if (bookingId !== undefined && bookingId !== '' && !isSafeId(bookingId)) {
        return res.status(400).json({ success: false, error: 'Invalid bookingId format' });
      }

      const links = buildLinksForRecord(req, quotationId, bookingId || undefined);
      const totalAmount =
        typeof record?.totalAmount === 'number'
          ? record.totalAmount
          : Array.isArray(quotation?.items)
          ? quotation.items.reduce((sum: number, it: any) => sum + (Number(it?.amount) || 0), 0)
          : 0;

      const nowIso = new Date().toISOString();

      if (bookingId) {
        record = {
          bookingId,
          confirmationNumber: record?.confirmationNumber || quotation?.confirmationNumber,
          quotationId,
          quoteNumber: record?.quoteNumber || quotation?.quoteNumber || '',
          status: record?.status || quotation?.status || 'DRAFT',
          issueDate: record?.issueDate || quotation?.issueDate || nowIso.split('T')[0],
          eventDate: record?.eventDate || quotation?.eventDate || quotation?.usageDate || '',
          eventTime: record?.eventTime || quotation?.eventTime || '',
          jobTitle: record?.jobTitle || quotation?.jobTitle || '',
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
          viewUrl: record?.viewUrl || links.viewUrl,
          printUrl: record?.printUrl || links.printUrl,
          apiUrl: record?.apiUrl || links.apiUrl,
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
      if (quotation) {
        store.byQuotationId[quotationId] = {
          ...quotation,
          documentUrl: quotation.documentUrl || links.documentUrl,
          viewUrl: quotation.viewUrl || links.viewUrl,
          printUrl: quotation.printUrl || links.printUrl,
          totalAmount,
          updatedAt: nowIso,
        };
      }

      if (bookingId && record) {
        store.byBookingId[bookingId] = {
          record,
          quotation: store.byQuotationId[quotationId] || quotation || null,
        };
        if (record.confirmationNumber && isSafeId(record.confirmationNumber)) {
          store.confirmationIndex[record.confirmationNumber] = bookingId;
        }
      }

      writeStore(store);

      return res.json({
        success: true,
        record,
        documentUrl: record?.documentUrl || links.documentUrl,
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
      const existing = store.byBookingId[bookingId];
      if (existing?.record?.confirmationNumber) {
        delete store.confirmationIndex[existing.record.confirmationNumber];
      }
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
      if (existing?.bookingId && store.byBookingId[existing.bookingId]?.record?.quotationId === id) {
        const confirmNo = store.byBookingId[existing.bookingId]?.record?.confirmationNumber;
        if (confirmNo) delete store.confirmationIndex[confirmNo];
        delete store.byBookingId[existing.bookingId];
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
