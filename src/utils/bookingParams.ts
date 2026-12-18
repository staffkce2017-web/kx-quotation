import {
  Quotation,
  QuotationItem,
  RoomCatalogItem,
  PaymentTermType,
  CustomerRecord,
  BookingQuotationRecord,
} from '../types';
import {
  loadRoomCatalog,
  calculateRoomRate,
  parseHoursBetween,
} from './roomCatalog';
import {
  loadCustomers,
  findCustomerByCode,
  upsertCustomerRecord,
} from './customerSync';
import { buildQuotationPdfFileName, resolveQuotationUsageDate } from './pdfExport';
import {
  getQuotationDriveUrl,
  isGoogleDriveUrl,
  appendCacheBuster,
  resolveVersionTimestampMs,
} from './driveQuotationUpload';
import { isNoDiscountItem } from './thaiBahtText';
import {
  buildPrefillSignaturesFromDefaults,
  loadSavedSignatureDefaults,
} from './signatureDefaults';
import {
  UpstreamFoodMeta,
  isFoodOrCateringItem,
  isMaidOvertimeItem,
  inferFoodUnit,
  buildUpstreamFoodDescription,
  deduplicateFoodItems,
  cleanItemDescription,
  normalizeQuotationItemUnit,
  sanitizeQuotationFoodItems,
  computeItemsTotalAmount,
} from './foodDeduplication';

export interface BookingIncomingLineItem {
  id?: string;
  description?: string;
  name?: string;
  title?: string;
  label?: string;
  details?: string;
  formulaNote?: string;
  category?: string;
  type?: string;
  option?: string;
  breakStyle?: string;
  breakCount?: number;
  lunchStyle?: string;
  bringOwnType?: string;
  subOptionLabel?: string;
  quantity?: number;
  qty?: number;
  unit?: string;
  unitPrice?: number;
  price?: number;
  rate?: number;
  originalAmount?: number;
  discountPercent?: number;
  discountAmount?: number;
  amount?: number;
  total?: number;
  usageDate?: string;
  eventDate?: string;
  usageTime?: string;
  eventTime?: string;
  roomName?: string;
  roomId?: string;
  jobTitle?: string;
}

export interface BookingPrefillParams {
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quoteNumber?: string;
  customerName?: string;
  branch?: string;
  contactPerson?: string;
  taxId?: string;
  address?: string;
  email?: string;
  mobile?: string;
  phone?: string;
  roomName?: string;
  roomCode?: string;
  roomLabel?: string;
  floor?: string;
  date?: string; // normalized YYYY-MM-DD when possible
  startTime?: string; // normalized HH:mm
  endTime?: string; // normalized HH:mm
  timeRange?: string;
  attendees?: number;
  notes?: string;
  jobTitle?: string;
  eventTitle?: string;
  purpose?: string;
  customerCode?: string;
  department?: string;
  mode?: 'create' | 'view' | 'edit' | 'print' | 'delete';
  viewQuoteId?: string;
  issueDate?: string;
  preparedBy?: string;
  callbackUrl?: string;
  apiUrl?: string;

  // Pricing, Fees, Discounts & Totals from line-oa-kx
  roomFee?: number;
  roomOriginalFee?: number;
  roomQuantity?: number;
  roomUnit?: string;
  roomUnitPrice?: number;
  roomDescription?: string;

  foodFee?: number;
  foodDescription?: string;
  foodDetails?: string;
  foodQuantity?: number;
  foodUnit?: string;
  foodUnitPrice?: number;
  coffeeBreakFee?: number;
  coffeeBreakDescription?: string;
  coffeeBreakQuantity?: number;
  coffeeBreakUnit?: string;
  coffeeBreakUnitPrice?: number;
  mealFee?: number;
  mealDescription?: string;
  mealQuantity?: number;
  mealUnit?: string;
  mealUnitPrice?: number;
  corkageFee?: number;
  corkageDescription?: string;

  overtimeFee?: number;
  overtimeHours?: number;
  overtimeRate?: number;
  overtimeDescription?: string;
  overtimeTimeRange?: string;

  equipmentFee?: number;
  equipmentDescription?: string;
  otherFee?: number;
  otherDescription?: string;

  discountPercent?: number;
  discountAmount?: number;
  subtotal?: number;
  totalAmount?: number;
  items?: BookingIncomingLineItem[];
  foodItems?: BookingIncomingLineItem[];

  // Authoritative catering metadata from line-oa-kx
  cateringRequested?: boolean;
  cateringOption?: string;
  cateringVenueCategory?: string;
  cateringBringOwnType?: string;
  cateringBreakStyle?: string;
  cateringBreakCount?: number;
  cateringLunchStyle?: string;
  cateringSubOptionLabel?: string;
  cateringPackageId?: string;
  cateringPackageName?: string;
  cateringFormulaNote?: string;
  cateringNote?: string;
}

function cleanParam(val: string | null, maxLength = 500): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

export function sanitizeSafeHttpUrl(raw?: string, allowRelativeApi = false): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (allowRelativeApi && trimmed.startsWith('/api/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return undefined;
}

/**
 * Normalize various date formats into YYYY-MM-DD when possible.
 */
export function normalizeBookingDate(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Already YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const y = parseInt(trimmed.slice(0, 4), 10);
    if (y > 2400) {
      return `${y - 543}${trimmed.slice(4)}`;
    }
    return trimmed;
  }

  // ISO timestamp e.g. 2026-11-30T08:00:00.000Z
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) {
    return isoMatch[1];
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1].padStart(2, '0');
    const month = dmyMatch[2].padStart(2, '0');
    let year = parseInt(dmyMatch[3], 10);
    if (year > 2400) year -= 543;
    return `${year}-${month}-${day}`;
  }

  return trimmed;
}

/**
 * Normalize time strings like "9:00", "09.00", "09:00:00" -> "09:00"
 */
export function normalizeTimeString(raw?: string): string {
  if (!raw) return '';
  const cleaned = raw.trim().replace(/\./g, ':');
  const match = cleaned.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return raw.trim();
  const hh = match[1].padStart(2, '0');
  const mm = match[2];
  return `${hh}:${mm}`;
}

/**
 * Normalize floor strings like "7", "ชั้น 7", "fl 7", "FL.7+8" -> "FL.7" or "FL.7+8"
 */
export function normalizeFloorLabel(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const match = trimmed.match(/(?:fl\.?|floor|ชั้น|f)?\s*(\d+(?:\s*\+\s*\d+)?)/i);
  if (match) {
    const numPart = match[1].replace(/\s+/g, '');
    return `FL.${numPart}`;
  }
  return trimmed.toUpperCase();
}

function parseTimeRangeString(raw?: string): { startTime?: string; endTime?: string } {
  if (!raw) return {};
  const cleaned = raw.trim().replace(/\./g, ':');
  const match = cleaned.match(/(\d{1,2}:\d{2})\s*[-–—toถึง]+\s*(\d{1,2}:\d{2})/i);
  if (match) {
    return {
      startTime: normalizeTimeString(match[1]),
      endTime: normalizeTimeString(match[2]),
    };
  }
  return {};
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function parseNumberValue(val: unknown): number | undefined {
  if (val === null || val === undefined || typeof val === 'boolean') return undefined;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : undefined;
  }
  if (typeof val === 'string') {
    const cleaned = val
      .replace(/[฿,\s]/g, '')
      .replace(/(?:THB|บาท|baht)/gi, '')
      .trim();
    if (!cleaned || !/^-?\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : undefined;
  }
  return undefined;
}

function parseLineItemsArray(rawInput: unknown): BookingIncomingLineItem[] | undefined {
  let arr: unknown = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed.startsWith('[')) return undefined;
    try {
      arr = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  if (!Array.isArray(arr) || arr.length === 0) return undefined;

  const normalized: BookingIncomingLineItem[] = [];
  for (const entry of arr) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, any>;
    const desc =
      cleanObjectString(obj.description, 400) ||
      cleanObjectString(obj.name, 400) ||
      cleanObjectString(obj.title, 400) ||
      cleanObjectString(obj.label, 400);
    const name = cleanObjectString(obj.name, 400);
    const details = cleanObjectString(obj.details, 400);
    const formulaNote = cleanObjectString(obj.formulaNote ?? obj.formula_note, 400);
    const qty = parseNumberValue(obj.quantity ?? obj.qty ?? obj.count ?? obj.hours);
    const unitPrice = parseNumberValue(obj.unitPrice ?? obj.unit_price ?? obj.price ?? obj.rate);
    const originalAmount = parseNumberValue(
      obj.originalAmount ?? obj.original_amount ?? obj.originalPrice ?? obj.original_price ?? obj.grossAmount ?? obj.gross_amount
    );
    const discountPercent = parseNumberValue(
      obj.discountPercent ?? obj.discount_percent ?? obj.discountRate ?? obj.discount_rate
    );
    const discountAmount = parseNumberValue(obj.discountAmount ?? obj.discount_amount);
    const amount = parseNumberValue(obj.amount ?? obj.total ?? obj.netAmount ?? obj.net_amount ?? obj.subtotal);

    if (!desc && unitPrice === undefined && originalAmount === undefined && amount === undefined) continue;

    const rawItemDate = cleanObjectString(obj.usageDate ?? obj.eventDate ?? obj.date, 64);
    const rawItemTime = cleanObjectString(obj.usageTime ?? obj.eventTime ?? obj.time ?? obj.timeRange, 64);
    const breakCount = parseNumberValue(obj.breakCount ?? obj.break_count);

    normalized.push({
      id: cleanObjectString(obj.id, 128),
      description: desc || 'รายการบริการ',
      name,
      details,
      formulaNote,
      category: cleanObjectString(obj.category ?? obj.type ?? obj.itemType, 64)?.toLowerCase(),
      type: cleanObjectString(obj.type, 64)?.toLowerCase(),
      option: cleanObjectString(obj.option, 64),
      breakStyle: cleanObjectString(obj.breakStyle ?? obj.break_style, 64),
      breakCount: breakCount !== undefined && breakCount > 0 ? Math.round(breakCount) : undefined,
      lunchStyle: cleanObjectString(obj.lunchStyle ?? obj.lunch_style, 64),
      bringOwnType: cleanObjectString(obj.bringOwnType ?? obj.bring_own_type, 64),
      subOptionLabel: cleanObjectString(obj.subOptionLabel ?? obj.sub_option_label, 200),
      quantity: qty,
      unit: cleanObjectString(obj.unit, 64),
      unitPrice,
      originalAmount,
      discountPercent,
      discountAmount,
      amount,
      usageDate: rawItemDate ? normalizeBookingDate(rawItemDate) : undefined,
      eventDate: rawItemDate ? normalizeBookingDate(rawItemDate) : undefined,
      usageTime: rawItemTime,
      eventTime: rawItemTime,
      roomName: cleanObjectString(obj.roomName ?? obj.room_name, 200),
      roomId: cleanObjectString(obj.roomId ?? obj.room_id ?? obj.roomCode, 128),
      jobTitle: cleanObjectString(obj.jobTitle ?? obj.job_title ?? obj.eventTitle, 300),
    });
  }

  return normalized.length > 0 ? normalized : undefined;
}

function parseJsonObjectParam(rawInput: unknown): Record<string, any> | undefined {
  if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
    return rawInput as Record<string, any>;
  }
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed.startsWith('{')) return undefined;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, any>;
      }
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseBooleanValue(val: unknown): boolean | undefined {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (s === '1' || s === 'true' || s === 'yes') return true;
    if (s === '0' || s === 'false' || s === 'no') return false;
  }
  return undefined;
}

function decodeUtf8Base64(b64: string): string | null {
  try {
    let normalized = b64.trim().replace(/-/g, '+').replace(/_/g, '/');
    while (normalized.length % 4 !== 0) normalized += '=';
    if (!/^[A-Za-z0-9+/=]+$/.test(normalized)) return null;
    const binary = atob(normalized);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    return decodeURIComponent(escape(binary));
  } catch {
    return null;
  }
}

function tryParseEmbeddedJsonOrBase64(rawVal: string | null): unknown {
  if (!rawVal) return null;
  const trimmed = rawVal.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      // fallback to base64
    }
  }
  if (trimmed.length >= 16) {
    const decoded = decodeUtf8Base64(trimmed);
    if (decoded && (decoded.trim().startsWith('{') || decoded.trim().startsWith('['))) {
      try {
        return JSON.parse(decoded);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function mergeQueryStringIntoParams(sp: URLSearchParams, rawFragment: string): void {
  const trimmed = rawFragment.trim();
  if (!trimmed) return;
  const qIdx = trimmed.indexOf('?');
  const hIdx = trimmed.indexOf('#');
  let queryCandidate = trimmed;
  if (qIdx >= 0) {
    const endIdx = hIdx > qIdx ? hIdx : trimmed.length;
    queryCandidate = trimmed.slice(qIdx + 1, endIdx);
  } else {
    queryCandidate = trimmed.replace(/^[#/?]+/, '');
  }
  if (!queryCandidate || !queryCandidate.includes('=')) return;
  try {
    const extra = new URLSearchParams(queryCandidate);
    extra.forEach((val, key) => {
      if (!sp.has(key) && val) {
        sp.set(key, val);
      }
    });
  } catch {
    // ignore malformed query fragment
  }
}

export function buildSearchParamsWithHash(
  search: string,
  hash?: string,
  pathname?: string
): URLSearchParams {
  const sp = new URLSearchParams(search || '');

  // Unwrap LINE LIFF liff.state if present (e.g. ?liff.state=%3Fmode%3Dview%26bookingId%3Dbk-...)
  const rawLiffState = sp.get('liff.state');
  if (rawLiffState) {
    let decodedLiff = rawLiffState;
    for (let i = 0; i < 2; i++) {
      if (/%[0-9A-Fa-f]{2}/.test(decodedLiff) && !decodedLiff.includes('=')) {
        try {
          decodedLiff = decodeURIComponent(decodedLiff);
        } catch {
          break;
        }
      }
    }
    mergeQueryStringIntoParams(sp, decodedLiff);
    const liffHashIdx = decodedLiff.indexOf('#');
    if (liffHashIdx >= 0) {
      mergeQueryStringIntoParams(sp, decodedLiff.slice(liffHashIdx + 1));
    }
  }

  const rawHash = (hash || '').trim();
  if (rawHash) {
    mergeQueryStringIntoParams(sp, rawHash);
    const hashLiff = sp.get('liff.state');
    if (hashLiff && hashLiff !== rawLiffState) {
      mergeQueryStringIntoParams(sp, hashLiff);
    }
  }

  // Support clean path-based viewer routes e.g. /view/bk-1796033418552 or /booking/bk-1796033418552
  const resolvedPath =
    pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '');
  if (resolvedPath) {
    const pathMatch = resolvedPath.match(/^\/(view|quotation|booking|quote)\/([^/?#]+)\/?$/i);
    if (pathMatch) {
      let segment = pathMatch[2];
      try {
        segment = decodeURIComponent(segment);
      } catch {
        // keep raw segment
      }
      if (segment && !sp.has('mode')) {
        sp.set('mode', 'view');
      }
      if (
        segment &&
        !sp.has('bookingId') &&
        !sp.has('booking_id') &&
        !sp.has('viewQuote') &&
        !sp.has('quoteId')
      ) {
        if (pathMatch[1].toLowerCase() === 'quote' && !/^bk[-_]/i.test(segment)) {
          sp.set('viewQuote', segment);
        } else {
          sp.set('bookingId', segment);
        }
      }
    }
  }

  return sp;
}

function looksLikeFullQuotationObject(obj: unknown): obj is Partial<Quotation> {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  const rec = obj as Record<string, any>;
  return Boolean(
    Array.isArray(rec.items) &&
      rec.items.length > 0 &&
      rec.customer &&
      typeof rec.customer === 'object' &&
      (rec.quoteNumber || rec.quotationNumber || rec.bookingId || rec.bookingCode || rec.confirmationNumber || rec.id || rec.customer?.name)
  );
}

/**
 * Extract a complete Quotation snapshot attached directly inside URL query/hash params
 * (e.g., ?quotation=... or ?snapshot=... or ?data=...), supporting JSON and UTF-8 Base64/Base64URL.
 */
export function extractAttachedQuotationFromLocation(
  search: string,
  hash?: string,
  pathname?: string
): Quotation | null {
  const sp = buildSearchParamsWithHash(search, hash, pathname);
  const payloadKeys = [
    'quotation',
    'quotationData',
    'quotation_data',
    'snapshot',
    'data',
    'payload',
    'booking',
    'bookingData',
    'booking_data',
    'quote',
    'q',
    'encoded',
    'fallback',
    'result',
    'response',
  ];
  for (const key of payloadKeys) {
    const raw = sp.get(key);
    if (!raw) continue;
    const parsed = tryParseEmbeddedJsonOrBase64(raw);
    if (!parsed || typeof parsed !== 'object') continue;
    const candidates = [
      parsed,
      (parsed as any).quotation,
      (parsed as any).quotationData,
      (parsed as any).record?.quotationData,
      (parsed as any).record,
      (parsed as any).data?.quotation,
      (parsed as any).data?.quotationData,
      (parsed as any).data,
      (parsed as any).result,
    ];
    for (const c of candidates) {
      if (looksLikeFullQuotationObject(c)) {
        const qNum = String((c as any).quoteNumber || (c as any).quotationNumber || '').trim();
        const normalized: Quotation = sanitizeQuotationFoodItems({
          ...(c as Quotation),
          id: String((c as any).id || `url-${Date.now()}`),
          quoteNumber: qNum || String((c as any).confirmationNumber || (c as any).bookingCode || (c as any).bookingId || 'DRAFT'),
          bookingId: (c as any).bookingId ? String((c as any).bookingId).trim() : undefined,
          bookingCode: (c as any).bookingCode ? String((c as any).bookingCode).trim() : undefined,
          confirmationNumber: (c as any).confirmationNumber ? String((c as any).confirmationNumber).trim() : undefined,
          issueDate: (c as any).issueDate || new Date().toISOString().split('T')[0],
          jobTitle: (c as any).jobTitle || '',
          customer: {
            name: (c as any).customer?.name || '',
            taxId: (c as any).customer?.taxId || '',
            address: (c as any).customer?.address || '',
            customerCode: (c as any).customer?.customerCode || (c as any).customerCode || '',
            contactPerson: (c as any).customer?.contactPerson || '',
            mobile: (c as any).customer?.mobile || (c as any).customer?.phone || '',
            phone: (c as any).customer?.phone || (c as any).customer?.mobile || '',
            email: (c as any).customer?.email || '',
            department: (c as any).customer?.department,
            discountRate: (c as any).customer?.discountRate ?? 0,
          },
          items: (c as any).items || [],
          totalAmount: Number((c as any).totalAmount) || 0,
          paymentTermType: (c as any).paymentTermType || 'PRIVATE_7_DAYS',
          paymentDueDate: (c as any).paymentDueDate || new Date().toISOString().split('T')[0],
          cancellationNoticeDate: (c as any).cancellationNoticeDate || new Date().toISOString().split('T')[0],
          status: (c as any).status || 'DRAFT',
          statusLogs: Array.isArray((c as any).statusLogs) ? (c as any).statusLogs : [],
          createdAt: (c as any).createdAt || new Date().toISOString(),
          updatedAt: (c as any).updatedAt || new Date().toISOString(),
        });
        return normalized;
      }

      if (
        c &&
        typeof c === 'object' &&
        !Array.isArray(c) &&
        ((c as any).bookingId || (c as any).bookingCode || (c as any).confirmationNumber) &&
        ((c as any).quotationId || (c as any).summary?.items)
      ) {
        const builtFromRec = buildQuotationFromBookingRecord(c as BookingQuotationRecord);
        if (builtFromRec) return builtFromRec;
      }
    }
  }
  return null;
}

/**
 * Parse URL query parameters from window.location.search (and optional window.location.hash).
 */
export function parseBookingParamsFromSearch(
  search: string,
  hash?: string,
  pathname?: string
): BookingPrefillParams {
  const sp = buildSearchParamsWithHash(search, hash, pathname);

  const getFirst = (keys: string[], maxLen = 500): string | undefined => {
    for (const k of keys) {
      const val = cleanParam(sp.get(k), maxLen);
      if (val !== undefined) return val;
    }
    return undefined;
  };

  const getFirstNumber = (keys: string[]): number | undefined => {
    for (const k of keys) {
      const raw = sp.get(k);
      if (raw !== null) {
        const parsed = parseNumberValue(raw);
        if (parsed !== undefined) return parsed;
      }
    }
    return undefined;
  };

  const getFirstNonNumericString = (keys: string[], maxLen = 400): string | undefined => {
    for (const k of keys) {
      const raw = cleanParam(sp.get(k), maxLen);
      if (raw !== undefined && parseNumberValue(raw) === undefined) {
        return raw;
      }
    }
    return undefined;
  };

  const rawMode = getFirst(['mode', 'action', 'view'], 40)?.toLowerCase();
  const rawEventParam = getFirst(['event', 'type'], 64)?.toLowerCase();
  const rawStatusParam = getFirst(['status', 'bookingStatus', 'booking_status', 'bookingState', 'state'], 40)?.toLowerCase();
  const rawCancelFlag = getFirst(
    [
      'cancelCompleted',
      'cancel_completed',
      'deleteQuotation',
      'delete_quotation',
      'bookingCancelled',
      'booking_cancelled',
      'bookingCanceled',
      'booking_canceled',
      'cancelled',
      'canceled',
      'isCancelled',
      'is_cancelled',
      'isCanceled',
      'is_canceled',
      'deleted',
      'isDeleted',
      'is_deleted',
      'bookingDeleted',
      'booking_deleted',
      'notFound',
      'not_found',
      'noBooking',
      'no_booking',
    ],
    16
  )?.toLowerCase();
  const rawExistsFlag = getFirst(['bookingExists', 'booking_exists', 'exists'], 16)?.toLowerCase();
  const CANCEL_OR_DELETE_STATUS_SET = new Set([
    'cancelled',
    'canceled',
    'booking_cancelled',
    'booking_canceled',
    'deleted',
    'booking_deleted',
    'removed',
    'void',
    'not_found',
    'no_booking',
  ]);
  const normMode = rawMode?.replace(/[-.\s]+/g, '_');
  const normEvent = rawEventParam?.replace(/[-.\s]+/g, '_');
  const normStatus = rawStatusParam?.replace(/[-.\s]+/g, '_');
  let mode: BookingPrefillParams['mode'];
  if (
    normMode === 'delete' ||
    normMode === 'delete_quotation' ||
    normMode === 'cancel' ||
    normMode === 'cancel_booking' ||
    normMode === 'booking_cancel' ||
    normMode === 'booking_cancelled' ||
    normMode === 'booking_canceled' ||
    normMode === 'booking_deleted' ||
    normMode === 'quotation_deleted' ||
    normMode === 'remove' ||
    normEvent === 'quotation_deleted' ||
    normEvent === 'kx_quotation_deleted' ||
    normEvent === 'kx_quotation_delete' ||
    normEvent === 'booking_cancelled' ||
    normEvent === 'booking_canceled' ||
    normEvent === 'kx_booking_cancelled' ||
    normEvent === 'kx_booking_canceled' ||
    normEvent === 'booking_deleted' ||
    normEvent === 'kx_booking_deleted' ||
    normEvent === 'booking_removed' ||
    normEvent === 'booking_not_found' ||
    (normStatus && CANCEL_OR_DELETE_STATUS_SET.has(normStatus)) ||
    rawCancelFlag === '1' ||
    rawCancelFlag === 'true' ||
    rawExistsFlag === '0' ||
    rawExistsFlag === 'false' ||
    rawExistsFlag === 'no'
  ) {
    mode = 'delete';
  } else if (
    rawMode === 'view' ||
    rawMode === 'quotation' ||
    rawMode === 'preview' ||
    rawMode === '1' ||
    rawMode === 'true' ||
    rawMode === 'yes'
  ) {
    mode = 'view';
  } else if (rawMode === 'edit') {
    mode = 'edit';
  } else if (rawMode === 'print') {
    mode = 'print';
  } else if (rawMode === 'create' || rawMode === 'new') {
    mode = 'create';
  }

  const rawDate = getFirst(
    ['bookingDate', 'booking_date', 'date', 'eventDate', 'event_date', 'usageDate', 'usage_date', 'startDate', 'start_date'],
    64
  );
  const rawTimeRange = getFirst(['timeRange', 'time_range', 'usageTime', 'usage_time', 'eventTime', 'event_time', 'time'], 64);
  const parsedFromRange = parseTimeRangeString(rawTimeRange);
  const rawStartTime = getFirst(['startTime', 'start_time', 'timeStart', 'fromTime', 'start'], 32);
  const rawEndTime = getFirst(['endTime', 'end_time', 'timeEnd', 'toTime', 'end'], 32);
  const rawAttendees = getFirst(['attendees', 'pax', 'guests', 'guestCount', 'participants', 'people'], 32);

  let attendeesNum: number | undefined;
  if (rawAttendees) {
    const parsedNum = parseInt(rawAttendees.replace(/[^\d]/g, ''), 10);
    if (!isNaN(parsedNum) && parsedNum > 0) {
      attendeesNum = parsedNum;
    }
  }

  const rawCallback = getFirst(['callbackUrl', 'callback_url', 'returnUrl', 'return_url'], 1000);
  const rawApiUrl = getFirst(
    [
      'apiUrl',
      'api_url',
      'bookingApiUrl',
      'booking_api_url',
      'quotationApiUrl',
      'quotation_api_url',
      'lookupUrl',
      'lookup_url',
      'dataUrl',
      'data_url',
      'sourceUrl',
      'source_url',
      'endpoint',
    ],
    1200
  );
  const rawBookingScalar = (() => {
    const b = cleanParam(sp.get('booking'), 128);
    if (!b || b.startsWith('{') || b.startsWith('[') || tryParseEmbeddedJsonOrBase64(b)) return undefined;
    return b;
  })();
  const rawGenericId = cleanParam(sp.get('id'), 128);
  const explicitEventTitle = getFirst(
    [
      'eventTitle',
      'event_title',
      'jobTitle',
      'job_title',
      'eventName',
      'event_name',
      'title',
      'subject',
      'topic',
      'meetingTitle',
      'activityName',
      'bookingTitle',
      'eventSubject',
    ],
    300
  );
  const explicitPurpose = getFirst(['purpose', 'eventPurpose', 'bookingPurpose', 'objective'], 300);

  // Discount parsing (percent vs fixed Baht)
  let discountPercent = getFirstNumber([
    'discountPercent',
    'discount_percent',
    'discountRate',
    'discount_rate',
    'discountPct',
    'discount_pct',
  ]);
  let discountAmount = getFirstNumber([
    'discountAmount',
    'discount_amount',
    'discountBaht',
    'discount_baht',
    'discountValue',
    'discount_value',
    'totalDiscount',
    'total_discount',
  ]);
  const rawDiscount = getFirst(['discount'], 64);
  const rawDiscountType = getFirst(['discountType', 'discount_type'], 32)?.toLowerCase();
  if (rawDiscount !== undefined) {
    if (rawDiscount.includes('%') || rawDiscountType === 'percent' || rawDiscountType === 'percentage' || rawDiscountType === 'pct') {
      const pct = parseNumberValue(rawDiscount.replace(/%/g, ''));
      if (pct !== undefined && discountPercent === undefined) {
        discountPercent = pct;
      }
    } else {
      const amt = parseNumberValue(rawDiscount);
      if (amt !== undefined && discountAmount === undefined) {
        discountAmount = amt;
      }
    }
  }

  // Overtime time range if provided
  const otStart = getFirst(['overtimeStartTime', 'overtime_start_time', 'otStartTime', 'ot_start_time'], 32);
  const otEnd = getFirst(['overtimeEndTime', 'overtime_end_time', 'otEndTime', 'ot_end_time'], 32);
  const otRange = getFirst(['overtimeTime', 'overtime_time', 'overtimeTimeRange', 'otTime', 'ot_time', 'otTimeRange'], 64);
  const overtimeTimeRange =
    otRange ||
    (otStart && otEnd ? `${normalizeTimeString(otStart)} - ${normalizeTimeString(otEnd)}` : undefined);

  // Line items JSON array param (keep foodItems separate so lineItems FOOD rows and foodItems are never double-pushed)
  let parsedItems: BookingIncomingLineItem[] | undefined;
  for (const key of ['items', 'lineItems', 'line_items', 'charges', 'expenses', 'fees', 'breakdown']) {
    const rawArr = sp.get(key);
    if (rawArr) {
      parsedItems = parseLineItemsArray(rawArr);
      if (parsedItems) break;
    }
  }
  const foodItemsArr = (() => {
    for (const key of ['foodItems', 'food_items', 'cateringItems', 'catering_items', 'meals']) {
      const rawArr = sp.get(key);
      if (rawArr) {
        const arr = parseLineItemsArray(rawArr);
        if (arr) return arr.map((it) => ({ ...it, category: it.category || 'food' }));
      }
    }
    return undefined;
  })();

  const cateringObj = parseJsonObjectParam(sp.get('catering'));
  const snackBoxObj = parseJsonObjectParam(sp.get('snackBox') ?? sp.get('snack_box'));
  const lunchBoxObj = parseJsonObjectParam(sp.get('lunchBox') ?? sp.get('lunch_box'));
  const cateringOptionVal = getFirst(['cateringOption', 'catering_option'], 64) || cleanObjectString(cateringObj?.option, 64);
  const cateringRequestedVal =
    parseBooleanValue(sp.get('cateringRequested') ?? sp.get('catering_requested') ?? cateringObj?.requested);

  const isDeleteMode = mode === 'delete';
  const isBookingLikeGenericId = Boolean(
    rawGenericId &&
      !/^(?:quote|url|rec)[-_]/i.test(rawGenericId) &&
      !isStandardQuotationNumberFormat(rawGenericId)
  );
  const directParams: BookingPrefillParams = {
    bookingId:
      getFirst(['bookingId', 'booking_id'], 128) ||
      rawBookingScalar ||
      (rawGenericId && (/^bk[-_]/i.test(rawGenericId) || (isDeleteMode && isBookingLikeGenericId))
        ? rawGenericId
        : undefined),
    bookingCode: getFirst(
      [
        'bookingCode',
        'booking_code',
        'bookingRef',
        'booking_ref',
        'refCode',
        'ref_code',
        'referenceNumber',
        'reference_number',
        'bookingKey',
        'booking_key',
        ...(isDeleteMode ? ['code', 'ref'] : []),
      ],
      128
    ),
    confirmationNumber: getFirst(
      [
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
      ],
      128
    ),
    quoteNumber: getFirst(
      [
        'quoteNumber',
        'quotationNumber',
        'quote_number',
        'quotation_number',
        'quotationNo',
        'quotation_no',
        'quoteNo',
        'quote_no',
        'docNo',
        'doc_no',
        'documentNo',
        'documentNumber',
      ],
      128
    ),
    customerName: getFirst(
      [
        'customerName',
        'customer_name',
        'companyName',
        'company_name',
        'company',
        'clientName',
        'client_name',
        'memberName',
        'member_name',
        'organization',
        'organizationName',
        'orgName',
        'customer',
      ],
      300
    ),
    branch: getFirst(['branch', 'branchName', 'branch_name', 'customerBranch', 'customer_branch'], 128),
    contactPerson: getFirst(
      [
        'contactPerson',
        'contact_person',
        'contactName',
        'contact_name',
        'contact',
        'bookerName',
        'booker_name',
        'booker',
        'coordinator',
        'requesterName',
        'requester_name',
      ],
      200
    ),
    taxId: getFirst(
      ['taxId', 'tax_id', 'taxNo', 'tax_no', 'taxNumber', 'tax_number', 'vatNo', 'vat_no'],
      64
    ),
    address: getFirst(
      [
        'address',
        'customerAddress',
        'customer_address',
        'companyAddress',
        'company_address',
        'billingAddress',
        'billing_address',
      ],
      600
    ),
    email: getFirst(
      ['email', 'customerEmail', 'customer_email', 'contactEmail', 'contact_email', 'emailAddress'],
      200
    ),
    mobile: getFirst(['mobile', 'mobileNumber', 'mobile_number', 'customerMobile', 'contactMobile'], 64),
    phone: getFirst(
      [
        'phone',
        'phoneNumber',
        'phone_number',
        'customerPhone',
        'customer_phone',
        'tel',
        'telephone',
        'contactPhone',
        'contact_phone',
        'mobile',
      ],
      64
    ),
    roomName: getFirst(['roomName', 'room_name', 'bookingRoomName', 'room', 'venue', 'venueName', 'spaceName', 'space_name', 'hallName', 'hall', 'meetingRoom'], 200),
    roomCode: getFirst(['roomCode', 'room_code', 'roomId', 'room_id'], 128),
    roomLabel: getFirst(['roomLabel', 'room_label', 'spaceLabel', 'space_label', 'roomDisplay'], 200),
    floor: getFirst(['floor', 'roomFloor', 'room_floor', 'level', 'fl'], 64),
    date: rawDate ? normalizeBookingDate(rawDate) : undefined,
    startTime: rawStartTime ? normalizeTimeString(rawStartTime) : parsedFromRange.startTime,
    endTime: rawEndTime ? normalizeTimeString(rawEndTime) : parsedFromRange.endTime,
    timeRange: rawTimeRange,
    attendees: attendeesNum,
    notes: getFirst(['notes', 'note', 'remark', 'remarks', 'specialRemarks', 'detail', 'details', 'description'], 1000),
    eventTitle: explicitEventTitle,
    purpose: explicitPurpose,
    jobTitle: explicitEventTitle || explicitPurpose,
    customerCode: getFirst(
      [
        'customerCode',
        'customer_code',
        'clientCode',
        'client_code',
        'memberCode',
        'member_code',
        'custCode',
        'cust_code',
        'kxCode',
        'kx_code',
        'customer_id',
        'customerId',
        'clientId',
        'client_id',
        'memberId',
        'member_id',
      ],
      64
    ),
    department: getFirst(
      ['department', 'dept', 'customerType', 'customer_type', 'organizationType', 'orgType'],
      128
    ),
    mode,
    viewQuoteId:
      getFirst(['viewQuote', 'view_quote', 'quoteId', 'quote_id', 'quotationId', 'quotation_id'], 128) ||
      (mode === 'view' && rawGenericId && !/^bk[-_]/i.test(rawGenericId) ? rawGenericId : undefined),
    issueDate: (() => {
      const d = getFirst(['issueDate', 'issue_date', 'issuedDate', 'issued_date'], 64);
      return d ? normalizeBookingDate(d) : undefined;
    })(),
    preparedBy: getFirst(['preparedBy', 'prepared_by', 'staffName', 'staff_name'], 128),
    callbackUrl: sanitizeSafeHttpUrl(rawCallback),
    apiUrl: sanitizeSafeHttpUrl(rawApiUrl, true),

    // Room pricing
    roomFee: getFirstNumber([
      'baseRoomFee',
      'base_room_fee',
      'roomFee',
      'room_fee',
      'roomPrice',
      'room_price',
      'roomRate',
      'room_rate',
      'roomAmount',
      'room_amount',
      'roomTotal',
      'room_total',
      'roomRentalFee',
      'room_rental_fee',
      'roomCharge',
      'room_charge',
      'rentalFee',
      'rental_fee',
      'venueFee',
      'venue_fee',
    ]),
    roomOriginalFee: getFirstNumber([
      'originalBaseRoomFee',
      'original_base_room_fee',
      'roomOriginalFee',
      'room_original_fee',
      'originalRoomFee',
      'original_room_fee',
      'originalRoomPrice',
      'original_room_price',
      'originalEstimatedPrice',
      'original_estimated_price',
    ]),
    roomQuantity: getFirstNumber(['roomQuantity', 'room_quantity', 'roomQty', 'room_qty']),
    roomUnit: getFirst(['roomUnit', 'room_unit'], 64),
    roomUnitPrice: getFirstNumber(['roomUnitPrice', 'room_unit_price']),
    roomDescription: getFirst(['roomDescription', 'room_description'], 300),

    // Food / Catering / Break / Meal / Corkage
    cateringRequested: cateringRequestedVal,
    cateringOption: cateringOptionVal,
    cateringVenueCategory:
      getFirst(['cateringVenueCategory', 'catering_venue_category'], 64) ||
      cleanObjectString(cateringObj?.venueCategory, 64),
    cateringBringOwnType:
      getFirst(['cateringBringOwnType', 'catering_bring_own_type'], 64) ||
      cleanObjectString(cateringObj?.bringOwnType, 64),
    cateringBreakStyle:
      getFirst(['cateringBreakStyle', 'catering_break_style'], 64) ||
      cleanObjectString(cateringObj?.breakStyle, 64),
    cateringBreakCount:
      getFirstNumber(['cateringBreakCount', 'catering_break_count']) ??
      parseNumberValue(cateringObj?.breakCount),
    cateringLunchStyle:
      getFirst(['cateringLunchStyle', 'catering_lunch_style'], 64) ||
      cleanObjectString(cateringObj?.lunchStyle, 64),
    cateringSubOptionLabel:
      getFirst(['cateringSubOptionLabel', 'catering_sub_option_label'], 200) ||
      cleanObjectString(cateringObj?.subOptionLabel, 200),
    cateringPackageId:
      getFirst(['cateringPackageId', 'catering_package_id'], 128) ||
      cleanObjectString(cateringObj?.packageId, 128),
    cateringPackageName:
      getFirst(['cateringPackageName', 'catering_package_name'], 300) ||
      cleanObjectString(cateringObj?.packageName, 300),
    cateringFormulaNote:
      getFirst(['cateringFormulaNote', 'catering_formula_note'], 300) ||
      cleanObjectString(cateringObj?.formulaNote, 300),
    cateringNote: getFirst(['cateringNote', 'catering_note'], 300),

    foodFee:
      getFirstNumber([
        'cateringFee',
        'catering_fee',
        'foodTotal',
        'food_total',
        'cateringTotal',
        'catering_total',
        'foodFee',
        'food_fee',
        'foodPrice',
        'food_price',
        'foodAmount',
        'food_amount',
        'foodCost',
        'food_cost',
        'cateringPrice',
        'catering_price',
        'cateringAmount',
        'catering_amount',
        'fbFee',
        'fb_fee',
        'fnbFee',
        'fnb_fee',
        'foodBeverageFee',
        'foodAndBeverageFee',
        'refreshmentFee',
        'refreshment_fee',
        'food',
      ]) ?? parseNumberValue(cateringObj?.fee ?? cateringObj?.total),
    foodDescription:
      getFirst(
        [
          'cateringPackageName',
          'catering_package_name',
          'cateringFeeLabel',
          'catering_fee_label',
          'foodDescription',
          'food_description',
          'foodDesc',
          'food_desc',
          'foodName',
          'food_name',
          'foodPackage',
          'food_package',
          'cateringDescription',
          'foodOption',
          'food_option',
          'foodBeverage',
          'food_beverage',
        ],
        400
      ) ||
      cleanObjectString(cateringObj?.packageName ?? cateringObj?.label, 400) ||
      getFirstNonNumericString(['food'], 400),
    foodDetails:
      getFirst(
        [
          'cateringDetails',
          'catering_details',
          'foodDetails',
          'food_details',
          'foodDetail',
          'food_detail',
          'foodMenu',
          'menu',
        ],
        400
      ) || cleanObjectString(cateringObj?.details, 400),
    foodQuantity:
      getFirstNumber([
        'cateringQuantity',
        'catering_quantity',
        'cateringQty',
        'foodQuantity',
        'food_quantity',
        'foodQty',
        'food_qty',
      ]) ?? parseNumberValue(cateringObj?.quantity),
    foodUnit: getFirst(['foodUnit', 'food_unit', 'cateringUnit'], 64),
    foodUnitPrice:
      getFirstNumber([
        'cateringAppliedUnitRate',
        'catering_applied_unit_rate',
        'cateringUnitPrice',
        'foodUnitPrice',
        'food_unit_price',
        'foodPricePerPerson',
        'food_price_per_person',
      ]) ?? parseNumberValue(cateringObj?.unitRate ?? cateringObj?.unitPrice),

    coffeeBreakFee:
      getFirstNumber([
        'coffeeBreakFee',
        'coffee_break_fee',
        'breakFee',
        'break_fee',
        'snackFee',
        'snack_fee',
        'snackBoxFee',
        'snack_box_fee',
        'coffeeBreakAmount',
        'coffee_break_amount',
        'breakAmount',
        'break_amount',
        'coffeeBreakPrice',
        'breakPrice',
      ]) ?? parseNumberValue(snackBoxObj?.amount ?? snackBoxObj?.fee ?? snackBoxObj?.total),
    coffeeBreakDescription:
      getFirst(['coffeeBreakDescription', 'coffee_break_description', 'breakDescription', 'break_description', 'snackDescription'], 300) ||
      cleanObjectString(snackBoxObj?.name ?? snackBoxObj?.description, 300),
    coffeeBreakQuantity:
      getFirstNumber(['coffeeBreakQuantity', 'coffeeBreakQty', 'breakQuantity', 'breakQty', 'snackQuantity', 'snackQty']) ??
      parseNumberValue(snackBoxObj?.quantity ?? snackBoxObj?.qty),
    coffeeBreakUnit: getFirst(['coffeeBreakUnit', 'breakUnit', 'snackUnit'], 64),
    coffeeBreakUnitPrice:
      getFirstNumber(['coffeeBreakUnitPrice', 'breakUnitPrice', 'snackUnitPrice']) ??
      parseNumberValue(snackBoxObj?.unitPrice),

    mealFee:
      getFirstNumber([
        'mealFee',
        'meal_fee',
        'mealBoxFee',
        'meal_box_fee',
        'lunchFee',
        'lunch_fee',
        'dinnerFee',
        'dinner_fee',
        'buffetFee',
        'buffet_fee',
        'mealAmount',
        'meal_amount',
        'lunchAmount',
        'lunch_amount',
      ]) ?? parseNumberValue(lunchBoxObj?.amount ?? lunchBoxObj?.fee ?? lunchBoxObj?.total),
    mealDescription:
      getFirst(['mealDescription', 'meal_description', 'lunchDescription', 'lunch_description', 'mealPackage'], 300) ||
      cleanObjectString(lunchBoxObj?.name ?? lunchBoxObj?.description, 300),
    mealQuantity:
      getFirstNumber(['mealQuantity', 'mealQty', 'mealBoxQty', 'lunchQuantity', 'lunchQty']) ??
      parseNumberValue(lunchBoxObj?.quantity ?? lunchBoxObj?.qty),
    mealUnit: getFirst(['mealUnit', 'lunchUnit'], 64),
    mealUnitPrice:
      getFirstNumber(['mealUnitPrice', 'mealBoxPrice', 'lunchUnitPrice']) ??
      parseNumberValue(lunchBoxObj?.unitPrice),

    corkageFee: getFirstNumber(['corkageFee', 'corkage_fee', 'foodImportFee', 'food_import_fee', 'bringInFee', 'bring_in_fee']),
    corkageDescription: getFirst(['corkageDescription', 'corkage_description', 'foodImportDescription'], 300),

    // Overtime / After-hours service
    overtimeFee: getFirstNumber([
      'overtimeFee',
      'overtime_fee',
      'overtimeAmount',
      'overtime_amount',
      'overtimePrice',
      'overtime_price',
      'overtimeTotal',
      'overtime_total',
      'overtimeCost',
      'overtime_cost',
      'overtimeCharge',
      'overtime_charge',
      'otFee',
      'ot_fee',
      'otAmount',
      'ot_amount',
      'otPrice',
      'ot_price',
      'otTotal',
      'ot_total',
      'otCharge',
      'ot_charge',
      'extraHoursFee',
      'extra_hours_fee',
      'afterHoursFee',
      'after_hours_fee',
      'lateFee',
      'late_fee',
      'extendedHoursFee',
      'serviceOvertimeFee',
      'overtime',
      'ot',
    ]),
    overtimeHours: getFirstNumber(['overtimeHours', 'overtime_hours', 'otHours', 'ot_hours', 'extraHours', 'extra_hours', 'overtimeQty']),
    overtimeRate: getFirstNumber(['overtimeRate', 'overtime_rate', 'otRate', 'ot_rate', 'overtimeUnitPrice', 'otUnitPrice']),
    overtimeDescription:
      getFirst(['overtimeDescription', 'overtime_description', 'otDescription', 'ot_description'], 300) ||
      getFirstNonNumericString(['overtime', 'ot'], 300),
    overtimeTimeRange,

    // Equipment / Other fees
    equipmentFee: getFirstNumber(['equipmentFee', 'equipment_fee', 'equipmentAmount', 'equipment_amount', 'avFee', 'av_fee']),
    equipmentDescription: getFirst(['equipmentDescription', 'equipment_description'], 300),
    otherFee: getFirstNumber(['otherFee', 'other_fee', 'extraFee', 'extra_fee', 'additionalFee', 'additional_fee']),
    otherDescription: getFirst(['otherDescription', 'other_description', 'extraDescription', 'extra_description'], 300),

    discountPercent,
    discountAmount,
    subtotal: getFirstNumber(['subtotal', 'sub_total', 'beforeDiscount', 'before_discount', 'grossTotal', 'gross_total']),
    totalAmount: getFirstNumber([
      'totalAmount',
      'total_amount',
      'grandTotal',
      'grand_total',
      'netTotal',
      'net_total',
      'finalTotal',
      'final_total',
      'totalPrice',
      'total_price',
      'totalFee',
      'total_fee',
      'bookingTotal',
      'booking_total',
      'netAmount',
      'net_amount',
      'total',
    ]),
    items: parsedItems,
    foodItems: foodItemsArr,
  };

  // Merge any attached JSON/Base64 fallback payload in query/hash params (data/payload/booking/quotation/snapshot/q)
  let attachedPrefill: BookingPrefillParams | null = null;
  for (const key of [
    'data',
    'payload',
    'booking',
    'bookingData',
    'booking_data',
    'quotation',
    'quotationData',
    'quotation_data',
    'snapshot',
    'quote',
    'q',
    'encoded',
    'fallback',
    'result',
    'response',
  ]) {
    const rawEmbedded = sp.get(key);
    if (!rawEmbedded) continue;
    const decoded = tryParseEmbeddedJsonOrBase64(rawEmbedded);
    if (decoded && typeof decoded === 'object') {
      const parsedEmbedded = parseBookingPrefillFromObject(decoded);
      if (parsedEmbedded) {
        attachedPrefill = attachedPrefill
          ? mergeBookingPrefillParams(attachedPrefill, parsedEmbedded)
          : parsedEmbedded;
      }
    }
  }

  return attachedPrefill ? mergeBookingPrefillParams(directParams, attachedPrefill) : directParams;
}

export function hasBookingPricingOrItems(params: BookingPrefillParams): boolean {
  return Boolean(
    (params.items && params.items.length > 0) ||
      (params.foodItems && params.foodItems.length > 0) ||
      (params.roomFee !== undefined && params.roomFee > 0) ||
      (params.foodFee !== undefined && params.foodFee > 0) ||
      (params.coffeeBreakFee !== undefined && params.coffeeBreakFee > 0) ||
      (params.mealFee !== undefined && params.mealFee > 0) ||
      (params.corkageFee !== undefined && params.corkageFee > 0) ||
      (params.overtimeFee !== undefined && params.overtimeFee > 0) ||
      (params.overtimeHours !== undefined && params.overtimeHours > 0) ||
      (params.equipmentFee !== undefined && params.equipmentFee > 0) ||
      (params.otherFee !== undefined && params.otherFee > 0) ||
      (params.discountPercent !== undefined && params.discountPercent > 0) ||
      (params.discountAmount !== undefined && params.discountAmount > 0) ||
      (params.totalAmount !== undefined && params.totalAmount > 0)
  );
}

export function hasBookingPrefillParams(params: BookingPrefillParams): boolean {
  return Boolean(
    params.bookingId ||
      params.bookingCode ||
      params.confirmationNumber ||
      params.quoteNumber ||
      params.customerCode ||
      params.customerName ||
      params.contactPerson ||
      params.branch ||
      params.department ||
      params.taxId ||
      params.address ||
      params.email ||
      params.mobile ||
      params.phone ||
      params.roomName ||
      params.roomCode ||
      params.roomLabel ||
      params.floor ||
      params.date ||
      params.startTime ||
      params.endTime ||
      params.timeRange ||
      params.attendees ||
      params.notes ||
      params.jobTitle ||
      params.eventTitle ||
      params.purpose ||
      hasBookingPricingOrItems(params)
  );
}

const BOOKING_PREFILL_LOCAL_KEYS = [
  'kx_quotation_prefill_latest',
  'line_oa_kx_booking_prefill',
  'line_oa_kx_prefill',
  'line_oa_kx_customer_prefill',
  'line_oa_kx_customer',
  'line_oa_kx_selected_booking',
  'kx_booking_prefill',
  'kx_pending_booking_prefill',
  'kx_customer_prefill',
  'kx_selected_customer',
];

function cleanObjectString(val: unknown, maxLength = 500): string | undefined {
  if (val === null || val === undefined) return undefined;
  if (typeof val === 'string') return cleanParam(val, maxLength);
  if (typeof val === 'number' && !isNaN(val)) return String(val).slice(0, maxLength);
  return undefined;
}

function pickFromSources(
  sources: Record<string, any>[],
  keys: string[],
  maxLen = 500
): string | undefined {
  for (const src of sources) {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(src, k)) {
        const cleaned = cleanObjectString(src[k], maxLen);
        if (cleaned !== undefined) return cleaned;
      }
    }
  }
  return undefined;
}

function pickNumberFromSources(
  sources: Record<string, any>[],
  keys: string[]
): number | undefined {
  for (const src of sources) {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(src, k)) {
        const num = parseNumberValue(src[k]);
        if (num !== undefined) return num;
      }
    }
  }
  return undefined;
}

function pickNonNumericStringFromSources(
  sources: Record<string, any>[],
  keys: string[],
  maxLen = 400
): string | undefined {
  for (const src of sources) {
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(src, k)) {
        const val = cleanObjectString(src[k], maxLen);
        if (val !== undefined && parseNumberValue(val) === undefined) return val;
      }
    }
  }
  return undefined;
}

/**
 * Normalize an incoming JSON payload from postMessage, BroadcastChannel, localStorage, or API
 * into BookingPrefillParams. Ignores outbound echo messages sent by kx-quotation itself.
 */
export function parseBookingPrefillFromObject(rawInput: unknown): BookingPrefillParams | null {
  let raw: any = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try {
      raw = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  // Ignore our own outbound confirmation broadcasts
  if (
    raw.source === 'kx-quotation-app' &&
    (raw.type === 'KX_QUOTATION_SAVED' || raw.event === 'QUOTATION_SAVED')
  ) {
    return null;
  }

  const candidateObjects: Record<string, any>[] = [];
  const pushObj = (obj: unknown) => {
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      candidateObjects.push(obj as Record<string, any>);
    }
  };

  pushObj(raw);
  pushObj(raw.data);
  pushObj(raw.payload);
  pushObj(raw.booking);
  pushObj(raw.bookingData);
  pushObj(raw.bookingInfo);
  pushObj(raw.bookingDetail);
  pushObj(raw.record);
  pushObj(raw.quotationData);
  pushObj(raw.quotation);
  pushObj(raw.result);
  pushObj(raw.response);

  const pricingSubObjects: Record<string, any>[] = [];
  const roomSubObjects: Record<string, any>[] = [];
  const foodSubObjects: Record<string, any>[] = [];
  const coffeeBreakSubObjects: Record<string, any>[] = [];
  const mealSubObjects: Record<string, any>[] = [];
  const corkageSubObjects: Record<string, any>[] = [];
  const overtimeSubObjects: Record<string, any>[] = [];
  const equipmentSubObjects: Record<string, any>[] = [];
  const discountSubObjects: Record<string, any>[] = [];
  const customerSubObjects: Record<string, any>[] = [];

  for (const base of [...candidateObjects]) {
    if (base.customer && typeof base.customer === 'object') customerSubObjects.push(base.customer);
    if (base.client && typeof base.client === 'object') customerSubObjects.push(base.client);
    if (base.member && typeof base.member === 'object') customerSubObjects.push(base.member);
    if (base.contact && typeof base.contact === 'object') customerSubObjects.push(base.contact);

    for (const pk of [
      'pricingBreakdown',
      'pricing',
      'priceSummary',
      'summary',
      'charges',
      'costs',
      'fees',
      'breakdown',
      'payment',
      'totals',
    ]) {
      if (base[pk] && typeof base[pk] === 'object' && !Array.isArray(base[pk])) {
        pricingSubObjects.push(base[pk]);
      }
    }
  }

  const feeSearchContainers = [...candidateObjects, ...pricingSubObjects];
  for (const base of feeSearchContainers) {
    for (const rk of ['room', 'roomDetail', 'roomCharge', 'roomRental']) {
      if (base[rk] && typeof base[rk] === 'object' && !Array.isArray(base[rk])) roomSubObjects.push(base[rk]);
    }
    for (const fk of ['food', 'catering', 'fb', 'fnb', 'refreshments', 'foodAndBeverage']) {
      if (base[fk] && typeof base[fk] === 'object' && !Array.isArray(base[fk])) foodSubObjects.push(base[fk]);
    }
    for (const bk of ['coffeeBreak', 'coffee_break', 'break', 'snack', 'snackBox', 'snack_box']) {
      if (base[bk] && typeof base[bk] === 'object' && !Array.isArray(base[bk])) coffeeBreakSubObjects.push(base[bk]);
    }
    for (const mk of ['meal', 'mealBox', 'meal_box', 'lunch', 'dinner']) {
      if (base[mk] && typeof base[mk] === 'object' && !Array.isArray(base[mk])) mealSubObjects.push(base[mk]);
    }
    for (const ck of ['corkage', 'bringIn', 'foodImport']) {
      if (base[ck] && typeof base[ck] === 'object' && !Array.isArray(base[ck])) corkageSubObjects.push(base[ck]);
    }
    for (const ok of ['overtime', 'ot', 'afterHours', 'extraHours']) {
      if (base[ok] && typeof base[ok] === 'object' && !Array.isArray(base[ok])) overtimeSubObjects.push(base[ok]);
    }
    for (const eqk of ['equipment', 'av', 'extraEquipment']) {
      if (base[eqk] && typeof base[eqk] === 'object' && !Array.isArray(base[eqk])) equipmentSubObjects.push(base[eqk]);
    }
    if (base.discount && typeof base.discount === 'object' && !Array.isArray(base.discount)) {
      discountSubObjects.push(base.discount);
    }
  }

  const allSources = [...candidateObjects, ...customerSubObjects];
  const customerFirstSources = [...customerSubObjects, ...candidateObjects];

  const rawMode = pickFromSources(candidateObjects, ['mode', 'action', 'view'], 32)?.toLowerCase();
  let mode: BookingPrefillParams['mode'];
  if (
    rawMode === 'view' ||
    rawMode === 'quotation' ||
    rawMode === 'preview' ||
    rawMode === '1' ||
    rawMode === 'true' ||
    rawMode === 'yes'
  ) mode = 'view';
  else if (rawMode === 'edit') mode = 'edit';
  else if (rawMode === 'print') mode = 'print';
  else if (rawMode === 'create' || rawMode === 'new') mode = 'create';

  const rawDate = pickFromSources(
    candidateObjects,
    ['bookingDate', 'booking_date', 'date', 'eventDate', 'event_date', 'usageDate', 'usage_date', 'startDate', 'start_date'],
    64
  );
  const rawTimeRange = pickFromSources(
    candidateObjects,
    ['timeRange', 'time_range', 'usageTime', 'usage_time', 'eventTime', 'event_time', 'time'],
    64
  );
  const parsedRange = parseTimeRangeString(rawTimeRange);
  const rawStartTime = pickFromSources(candidateObjects, ['startTime', 'start_time', 'timeStart', 'fromTime', 'start'], 32);
  const rawEndTime = pickFromSources(candidateObjects, ['endTime', 'end_time', 'timeEnd', 'toTime', 'end'], 32);

  let attendeesNum: number | undefined;
  const rawAttendees = pickFromSources(
    candidateObjects,
    ['attendees', 'pax', 'guests', 'guestCount', 'participants', 'people'],
    32
  );
  if (rawAttendees) {
    const parsedNum = parseInt(rawAttendees.replace(/[^\d]/g, ''), 10);
    if (!isNaN(parsedNum) && parsedNum > 0) attendeesNum = parsedNum;
  }

  const explicitCustomerCode =
    pickFromSources(
      customerFirstSources,
      [
        'customerCode',
        'customer_code',
        'clientCode',
        'client_code',
        'memberCode',
        'member_code',
        'custCode',
        'cust_code',
        'kxCode',
        'kx_code',
        'customer_id',
        'customerId',
        'clientId',
        'client_id',
        'memberId',
        'member_id',
      ],
      64
    ) || pickFromSources(customerSubObjects, ['code'], 64);

  const explicitCustomerName =
    pickFromSources(
      customerFirstSources,
      [
        'customerName',
        'customer_name',
        'companyName',
        'company_name',
        'company',
        'clientName',
        'client_name',
        'memberName',
        'member_name',
        'organization',
        'organizationName',
        'orgName',
      ],
      300
    ) ||
    pickFromSources(customerSubObjects, ['name'], 300) ||
    (typeof raw.customer === 'string' ? cleanParam(raw.customer, 300) : undefined);

  const explicitEventTitle = pickFromSources(
    candidateObjects,
    [
      'eventTitle',
      'event_title',
      'jobTitle',
      'job_title',
      'eventName',
      'event_name',
      'title',
      'subject',
      'topic',
      'meetingTitle',
      'activityName',
      'bookingTitle',
      'eventSubject',
    ],
    300
  );
  const explicitPurpose = pickFromSources(
    candidateObjects,
    ['purpose', 'eventPurpose', 'bookingPurpose', 'objective'],
    300
  );

  // Discount parsing
  let discountPercent =
    pickNumberFromSources(feeSearchContainers, [
      'discountPercent',
      'discount_percent',
      'discountRate',
      'discount_rate',
      'discountPct',
      'discount_pct',
    ]) ??
    pickNumberFromSources(customerFirstSources, ['discountRate', 'discountPercent']) ??
    pickNumberFromSources(discountSubObjects, ['percent', 'rate', 'pct']);

  let discountAmount =
    pickNumberFromSources(feeSearchContainers, [
      'discountAmount',
      'discount_amount',
      'discountBaht',
      'discount_baht',
      'discountValue',
      'discount_value',
      'totalDiscount',
      'total_discount',
    ]) ?? pickNumberFromSources(discountSubObjects, ['amount', 'value', 'baht']);

  const rawDiscountVal = pickFromSources(feeSearchContainers, ['discount'], 64);
  const rawDiscountType =
    pickFromSources([...feeSearchContainers, ...discountSubObjects], ['discountType', 'discount_type', 'type'], 32)?.toLowerCase();
  if (rawDiscountVal !== undefined) {
    if (rawDiscountVal.includes('%') || rawDiscountType === 'percent' || rawDiscountType === 'percentage' || rawDiscountType === 'pct') {
      const pct = parseNumberValue(rawDiscountVal.replace(/%/g, ''));
      if (pct !== undefined && discountPercent === undefined) discountPercent = pct;
    } else {
      const amt = parseNumberValue(rawDiscountVal);
      if (amt !== undefined && discountAmount === undefined) discountAmount = amt;
    }
  }

  // Overtime time range
  const otStart = pickFromSources([...feeSearchContainers, ...overtimeSubObjects], ['overtimeStartTime', 'overtime_start_time', 'otStartTime', 'startTime'], 32);
  const otEnd = pickFromSources([...feeSearchContainers, ...overtimeSubObjects], ['overtimeEndTime', 'overtime_end_time', 'otEndTime', 'endTime'], 32);
  const otRange =
    pickFromSources(feeSearchContainers, ['overtimeTime', 'overtime_time', 'overtimeTimeRange', 'otTime', 'ot_time', 'otTimeRange'], 64) ||
    pickFromSources(overtimeSubObjects, ['timeRange', 'time'], 64);
  const overtimeTimeRange =
    otRange ||
    (otStart && otEnd ? `${normalizeTimeString(otStart)} - ${normalizeTimeString(otEnd)}` : undefined);

  // Extract explicit line item arrays and foodItems separately (never blindly concatenate both!)
  let parsedItems: BookingIncomingLineItem[] | undefined;
  for (const src of feeSearchContainers) {
    for (const key of ['items', 'lineItems', 'line_items', 'charges', 'expenses', 'fees', 'breakdown']) {
      if (Array.isArray(src[key]) || typeof src[key] === 'string') {
        const arr = parseLineItemsArray(src[key]);
        if (arr && arr.length > 0) {
          parsedItems = arr;
          break;
        }
      }
    }
    if (parsedItems) break;
  }
  let parsedFoodItems: BookingIncomingLineItem[] | undefined;
  for (const src of feeSearchContainers) {
    for (const key of ['foodItems', 'food_items', 'cateringItems', 'catering_items', 'meals']) {
      if (Array.isArray(src[key]) || typeof src[key] === 'string') {
        const arr = parseLineItemsArray(src[key]);
        if (arr && arr.length > 0) {
          parsedFoodItems = arr.map((it) => ({ ...it, category: it.category || 'food' }));
          break;
        }
      }
    }
    if (parsedFoodItems) break;
  }

  const cateringObj = foodSubObjects.find((o) => 'requested' in o || 'option' in o || 'packageName' in o || 'fee' in o) || foodSubObjects[0];
  const cateringOptionVal =
    pickFromSources(feeSearchContainers, ['cateringOption', 'catering_option'], 64) ||
    cleanObjectString(cateringObj?.option, 64);
  const rawCateringRequested =
    candidateObjects.map((o) => o.cateringRequested ?? o.catering_requested).find((v) => v !== undefined) ??
    cateringObj?.requested;
  const cateringRequestedVal = parseBooleanValue(rawCateringRequested);

  const genericIdVal = pickFromSources(candidateObjects, ['id'], 128);
  const parsed: BookingPrefillParams = {
    bookingId:
      pickFromSources(candidateObjects, ['bookingId', 'booking_id'], 128) ||
      (genericIdVal && /^bk[-_]/i.test(genericIdVal) ? genericIdVal : undefined),
    bookingCode: pickFromSources(
      candidateObjects,
      ['bookingCode', 'booking_code', 'bookingRef', 'booking_ref', 'refCode', 'ref_code', 'referenceNumber', 'reference_number'],
      128
    ),
    confirmationNumber: pickFromSources(
      candidateObjects,
      ['confirmationNumber', 'confirmation_number', 'confirmNo', 'confirm_no', 'bookingNo', 'booking_no', 'bookingNumber', 'booking_number'],
      128
    ),
    quoteNumber: pickFromSources(
      candidateObjects,
      ['quoteNumber', 'quotationNumber', 'quote_number', 'quotation_number', 'quotationNo', 'quotation_no', 'quoteNo', 'quote_no', 'docNo', 'doc_no', 'documentNo', 'documentNumber'],
      128
    ),
    customerCode: explicitCustomerCode,
    customerName: explicitCustomerName,
    branch: pickFromSources(
      allSources,
      ['branch', 'branchName', 'branch_name', 'customerBranch', 'customer_branch'],
      128
    ),
    department: pickFromSources(
      allSources,
      ['department', 'dept', 'customerType', 'customer_type', 'organizationType', 'orgType'],
      128
    ),
    contactPerson: pickFromSources(
      allSources,
      [
        'contactPerson',
        'contact_person',
        'contactName',
        'contact_name',
        'bookerName',
        'booker_name',
        'booker',
        'coordinator',
        'requesterName',
        'requester_name',
      ],
      200
    ) || (typeof raw.contact === 'string' ? cleanParam(raw.contact, 200) : undefined),
    taxId: pickFromSources(
      allSources,
      ['taxId', 'tax_id', 'taxNo', 'tax_no', 'taxNumber', 'tax_number', 'vatNo', 'vat_no'],
      64
    ),
    address: pickFromSources(
      allSources,
      ['address', 'customerAddress', 'customer_address', 'companyAddress', 'company_address', 'billingAddress', 'billing_address'],
      600
    ),
    email: pickFromSources(
      allSources,
      ['email', 'customerEmail', 'customer_email', 'contactEmail', 'contact_email', 'emailAddress'],
      200
    ),
    mobile: pickFromSources(
      allSources,
      ['mobile', 'mobileNumber', 'mobile_number', 'customerMobile', 'contactMobile'],
      64
    ),
    phone: pickFromSources(
      allSources,
      ['phone', 'phoneNumber', 'phone_number', 'customerPhone', 'customer_phone', 'tel', 'telephone', 'contactPhone', 'contact_phone', 'mobile'],
      64
    ),
    roomName:
      pickFromSources(
        candidateObjects,
        ['roomName', 'room_name', 'bookingRoomName', 'room', 'venue', 'venueName', 'spaceName', 'space_name', 'hallName', 'hall', 'meetingRoom'],
        200
      ) || pickFromSources(roomSubObjects, ['name', 'roomName', 'title', 'label'], 200),
    roomCode:
      pickFromSources(candidateObjects, ['roomCode', 'room_code', 'bookingRoomCode', 'roomId', 'room_id'], 128) ||
      pickFromSources(roomSubObjects, ['code', 'roomCode', 'id'], 128),
    roomLabel: pickFromSources(candidateObjects, ['roomLabel', 'room_label', 'bookingRoomLabel', 'spaceLabel', 'space_label', 'roomDisplay'], 200),
    floor:
      pickFromSources(candidateObjects, ['floor', 'bookingFloor', 'roomFloor', 'room_floor', 'level', 'fl'], 64) ||
      pickFromSources(roomSubObjects, ['floor', 'level'], 64),
    date: rawDate ? normalizeBookingDate(rawDate) : undefined,
    startTime: rawStartTime ? normalizeTimeString(rawStartTime) : parsedRange.startTime,
    endTime: rawEndTime ? normalizeTimeString(rawEndTime) : parsedRange.endTime,
    timeRange: rawTimeRange,
    attendees: attendeesNum,
    notes: pickFromSources(candidateObjects, ['notes', 'bookingNotes', 'note', 'remark', 'remarks', 'specialRemarks', 'detail', 'details', 'description'], 1000),
    eventTitle: explicitEventTitle,
    purpose: explicitPurpose,
    jobTitle: explicitEventTitle || explicitPurpose,
    mode,
    viewQuoteId: pickFromSources(candidateObjects, ['viewQuote', 'view_quote', 'quoteId', 'quote_id', 'quotationId', 'quotation_id'], 128),
    issueDate: (() => {
      const d = pickFromSources(candidateObjects, ['issueDate', 'issue_date', 'issuedDate', 'issued_date'], 64);
      return d ? normalizeBookingDate(d) : undefined;
    })(),
    preparedBy: pickFromSources(candidateObjects, ['preparedBy', 'prepared_by', 'staffName', 'staff_name'], 128),
    callbackUrl: sanitizeSafeHttpUrl(pickFromSources(candidateObjects, ['callbackUrl', 'callback_url', 'returnUrl', 'return_url'], 1000)),
    apiUrl: sanitizeSafeHttpUrl(
      pickFromSources(
        candidateObjects,
        [
          'apiUrl',
          'api_url',
          'bookingApiUrl',
          'booking_api_url',
          'quotationApiUrl',
          'quotation_api_url',
          'lookupUrl',
          'lookup_url',
          'dataUrl',
          'data_url',
          'sourceUrl',
          'source_url',
        ],
        1200
      ),
      true
    ),

    // Room pricing
    roomFee:
      pickNumberFromSources(feeSearchContainers, [
        'baseRoomFee',
        'base_room_fee',
        'roomFee',
        'room_fee',
        'roomPrice',
        'room_price',
        'roomRate',
        'room_rate',
        'roomAmount',
        'room_amount',
        'roomTotal',
        'room_total',
        'roomRentalFee',
        'room_rental_fee',
        'roomCharge',
        'room_charge',
        'rentalFee',
        'rental_fee',
        'venueFee',
        'venue_fee',
      ]) ?? pickNumberFromSources(roomSubObjects, ['fee', 'price', 'amount', 'total', 'rate']),
    roomOriginalFee:
      pickNumberFromSources(feeSearchContainers, [
        'originalBaseRoomFee',
        'original_base_room_fee',
        'roomOriginalFee',
        'room_original_fee',
        'originalRoomFee',
        'original_room_fee',
        'originalRoomPrice',
        'original_room_price',
        'originalEstimatedPrice',
        'original_estimated_price',
      ]) ?? pickNumberFromSources(roomSubObjects, ['originalAmount', 'originalPrice', 'grossAmount']),
    roomQuantity:
      pickNumberFromSources(feeSearchContainers, ['roomQuantity', 'room_quantity', 'roomQty']) ??
      pickNumberFromSources(roomSubObjects, ['quantity', 'qty']),
    roomUnit:
      pickFromSources(feeSearchContainers, ['roomUnit', 'room_unit'], 64) ||
      pickFromSources(roomSubObjects, ['unit'], 64),
    roomUnitPrice:
      pickNumberFromSources(feeSearchContainers, ['roomUnitPrice', 'room_unit_price']) ??
      pickNumberFromSources(roomSubObjects, ['unitPrice', 'unit_price']),
    roomDescription:
      pickFromSources(feeSearchContainers, ['roomDescription', 'room_description'], 300) ||
      pickFromSources(roomSubObjects, ['description'], 300),

    // Food / Catering
    cateringRequested: cateringRequestedVal,
    cateringOption: cateringOptionVal,
    cateringVenueCategory:
      pickFromSources(feeSearchContainers, ['cateringVenueCategory', 'catering_venue_category'], 64) ||
      pickFromSources(foodSubObjects, ['venueCategory'], 64),
    cateringBringOwnType:
      pickFromSources(feeSearchContainers, ['cateringBringOwnType', 'catering_bring_own_type'], 64) ||
      pickFromSources(foodSubObjects, ['bringOwnType'], 64),
    cateringBreakStyle:
      pickFromSources(feeSearchContainers, ['cateringBreakStyle', 'catering_break_style'], 64) ||
      pickFromSources(foodSubObjects, ['breakStyle'], 64),
    cateringBreakCount:
      pickNumberFromSources(feeSearchContainers, ['cateringBreakCount', 'catering_break_count']) ??
      pickNumberFromSources(foodSubObjects, ['breakCount']),
    cateringLunchStyle:
      pickFromSources(feeSearchContainers, ['cateringLunchStyle', 'catering_lunch_style'], 64) ||
      pickFromSources(foodSubObjects, ['lunchStyle'], 64),
    cateringSubOptionLabel:
      pickFromSources(feeSearchContainers, ['cateringSubOptionLabel', 'catering_sub_option_label'], 200) ||
      pickFromSources(foodSubObjects, ['subOptionLabel'], 200),
    cateringPackageId:
      pickFromSources(feeSearchContainers, ['cateringPackageId', 'catering_package_id'], 128) ||
      pickFromSources(foodSubObjects, ['packageId'], 128),
    cateringPackageName:
      pickFromSources(feeSearchContainers, ['cateringPackageName', 'catering_package_name'], 300) ||
      pickFromSources(foodSubObjects, ['packageName'], 300),
    cateringFormulaNote:
      pickFromSources(feeSearchContainers, ['cateringFormulaNote', 'catering_formula_note'], 300) ||
      pickFromSources(foodSubObjects, ['formulaNote'], 300),
    cateringNote: pickFromSources(feeSearchContainers, ['cateringNote', 'catering_note'], 300),

    foodFee:
      pickNumberFromSources(feeSearchContainers, [
        'cateringFee',
        'catering_fee',
        'foodTotal',
        'food_total',
        'cateringTotal',
        'catering_total',
        'foodFee',
        'food_fee',
        'foodPrice',
        'food_price',
        'foodAmount',
        'food_amount',
        'foodCost',
        'food_cost',
        'cateringPrice',
        'catering_price',
        'cateringAmount',
        'catering_amount',
        'fbFee',
        'fb_fee',
        'fnbFee',
        'fnb_fee',
        'foodBeverageFee',
        'foodAndBeverageFee',
        'refreshmentFee',
        'refreshment_fee',
        'food',
      ]) ?? pickNumberFromSources(foodSubObjects, ['fee', 'price', 'amount', 'total']),
    foodDescription:
      pickFromSources(
        feeSearchContainers,
        [
          'cateringPackageName',
          'catering_package_name',
          'cateringFeeLabel',
          'catering_fee_label',
          'foodDescription',
          'food_description',
          'foodDesc',
          'food_desc',
          'foodName',
          'food_name',
          'foodPackage',
          'food_package',
          'cateringDescription',
          'foodOption',
          'food_option',
          'foodBeverage',
          'food_beverage',
        ],
        400
      ) ||
      pickFromSources(foodSubObjects, ['packageName', 'label', 'description', 'name', 'title', 'package'], 400) ||
      pickNonNumericStringFromSources(feeSearchContainers, ['food'], 400),
    foodDetails:
      pickFromSources(
        feeSearchContainers,
        ['cateringDetails', 'catering_details', 'foodDetails', 'food_details', 'foodDetail', 'food_detail', 'foodMenu', 'menu'],
        400
      ) || pickFromSources(foodSubObjects, ['details', 'menu', 'note'], 400),
    foodQuantity:
      pickNumberFromSources(feeSearchContainers, [
        'cateringQuantity',
        'catering_quantity',
        'cateringQty',
        'foodQuantity',
        'food_quantity',
        'foodQty',
        'food_qty',
      ]) ?? pickNumberFromSources(foodSubObjects, ['quantity', 'qty', 'count', 'pax']),
    foodUnit:
      pickFromSources(feeSearchContainers, ['foodUnit', 'food_unit', 'cateringUnit'], 64) ||
      pickFromSources(foodSubObjects, ['unit'], 64),
    foodUnitPrice:
      pickNumberFromSources(feeSearchContainers, [
        'cateringAppliedUnitRate',
        'catering_applied_unit_rate',
        'cateringUnitPrice',
        'foodUnitPrice',
        'food_unit_price',
        'foodPricePerPerson',
      ]) ?? pickNumberFromSources(foodSubObjects, ['unitRate', 'unitPrice', 'unit_price', 'pricePerPerson']),

    coffeeBreakFee:
      pickNumberFromSources(feeSearchContainers, [
        'coffeeBreakFee',
        'coffee_break_fee',
        'breakFee',
        'break_fee',
        'snackFee',
        'snack_fee',
        'snackBoxFee',
        'snack_box_fee',
        'coffeeBreakAmount',
        'breakAmount',
        'coffeeBreakPrice',
        'breakPrice',
      ]) ?? pickNumberFromSources(coffeeBreakSubObjects, ['fee', 'price', 'amount', 'total']),
    coffeeBreakDescription:
      pickFromSources(feeSearchContainers, ['coffeeBreakDescription', 'coffee_break_description', 'breakDescription', 'snackDescription'], 300) ||
      pickFromSources(coffeeBreakSubObjects, ['description', 'name', 'label'], 300),
    coffeeBreakQuantity:
      pickNumberFromSources(feeSearchContainers, ['coffeeBreakQuantity', 'coffeeBreakQty', 'breakQuantity', 'breakQty', 'snackQuantity', 'snackQty']) ??
      pickNumberFromSources(coffeeBreakSubObjects, ['quantity', 'qty']),
    coffeeBreakUnit:
      pickFromSources(feeSearchContainers, ['coffeeBreakUnit', 'breakUnit', 'snackUnit'], 64) ||
      pickFromSources(coffeeBreakSubObjects, ['unit'], 64),
    coffeeBreakUnitPrice:
      pickNumberFromSources(feeSearchContainers, ['coffeeBreakUnitPrice', 'breakUnitPrice', 'snackUnitPrice']) ??
      pickNumberFromSources(coffeeBreakSubObjects, ['unitPrice', 'pricePerPerson']),

    mealFee:
      pickNumberFromSources(feeSearchContainers, [
        'mealFee',
        'meal_fee',
        'mealBoxFee',
        'meal_box_fee',
        'lunchFee',
        'lunch_fee',
        'dinnerFee',
        'dinner_fee',
        'buffetFee',
        'buffet_fee',
        'mealAmount',
        'lunchAmount',
      ]) ?? pickNumberFromSources(mealSubObjects, ['fee', 'price', 'amount', 'total']),
    mealDescription:
      pickFromSources(feeSearchContainers, ['mealDescription', 'meal_description', 'lunchDescription', 'mealPackage'], 300) ||
      pickFromSources(mealSubObjects, ['description', 'name', 'label', 'package'], 300),
    mealQuantity:
      pickNumberFromSources(feeSearchContainers, ['mealQuantity', 'mealQty', 'mealBoxQty', 'lunchQuantity', 'lunchQty']) ??
      pickNumberFromSources(mealSubObjects, ['quantity', 'qty']),
    mealUnit:
      pickFromSources(feeSearchContainers, ['mealUnit', 'lunchUnit'], 64) ||
      pickFromSources(mealSubObjects, ['unit'], 64),
    mealUnitPrice:
      pickNumberFromSources(feeSearchContainers, ['mealUnitPrice', 'mealBoxPrice', 'lunchUnitPrice']) ??
      pickNumberFromSources(mealSubObjects, ['unitPrice', 'pricePerPerson']),

    corkageFee:
      pickNumberFromSources(feeSearchContainers, ['corkageFee', 'corkage_fee', 'foodImportFee', 'food_import_fee', 'bringInFee']) ??
      pickNumberFromSources(corkageSubObjects, ['fee', 'price', 'amount', 'total']),
    corkageDescription:
      pickFromSources(feeSearchContainers, ['corkageDescription', 'corkage_description', 'foodImportDescription'], 300) ||
      pickFromSources(corkageSubObjects, ['description', 'name'], 300),

    // Overtime / After-hours service
    overtimeFee:
      pickNumberFromSources(feeSearchContainers, [
        'overtimeFee',
        'overtime_fee',
        'overtimeAmount',
        'overtime_amount',
        'overtimePrice',
        'overtime_price',
        'overtimeTotal',
        'overtime_total',
        'overtimeCost',
        'overtime_cost',
        'overtimeCharge',
        'overtime_charge',
        'otFee',
        'ot_fee',
        'otAmount',
        'ot_amount',
        'otPrice',
        'ot_price',
        'otTotal',
        'ot_total',
        'otCharge',
        'ot_charge',
        'extraHoursFee',
        'extra_hours_fee',
        'afterHoursFee',
        'after_hours_fee',
        'lateFee',
        'late_fee',
        'extendedHoursFee',
        'serviceOvertimeFee',
        'overtime',
        'ot',
      ]) ?? pickNumberFromSources(overtimeSubObjects, ['fee', 'price', 'amount', 'total']),
    overtimeHours:
      pickNumberFromSources(feeSearchContainers, ['overtimeHours', 'overtime_hours', 'otHours', 'ot_hours', 'extraHours', 'extra_hours', 'overtimeQty']) ??
      pickNumberFromSources(overtimeSubObjects, ['hours', 'qty', 'quantity']),
    overtimeRate:
      pickNumberFromSources(feeSearchContainers, ['overtimeRate', 'overtime_rate', 'otRate', 'ot_rate', 'overtimeUnitPrice', 'otUnitPrice']) ??
      pickNumberFromSources(overtimeSubObjects, ['rate', 'unitPrice', 'pricePerHour']),
    overtimeDescription:
      pickFromSources(feeSearchContainers, ['overtimeDescription', 'overtime_description', 'otDescription', 'ot_description'], 300) ||
      pickFromSources(overtimeSubObjects, ['description', 'name', 'label'], 300) ||
      pickNonNumericStringFromSources(feeSearchContainers, ['overtime', 'ot'], 300),
    overtimeTimeRange,

    // Equipment / Other fees
    equipmentFee:
      pickNumberFromSources(feeSearchContainers, ['equipmentFee', 'equipment_fee', 'equipmentAmount', 'avFee']) ??
      pickNumberFromSources(equipmentSubObjects, ['fee', 'price', 'amount', 'total']),
    equipmentDescription:
      pickFromSources(feeSearchContainers, ['equipmentDescription', 'equipment_description'], 300) ||
      pickFromSources(equipmentSubObjects, ['description', 'name'], 300),
    otherFee: pickNumberFromSources(feeSearchContainers, ['otherFee', 'other_fee', 'extraFee', 'extra_fee', 'additionalFee']),
    otherDescription: pickFromSources(feeSearchContainers, ['otherDescription', 'other_description', 'extraDescription'], 300),

    discountPercent,
    discountAmount,
    subtotal: pickNumberFromSources(feeSearchContainers, ['subtotal', 'sub_total', 'beforeDiscount', 'before_discount', 'grossTotal', 'gross_total']),
    totalAmount: pickNumberFromSources(feeSearchContainers, [
      'totalAmount',
      'total_amount',
      'grandTotal',
      'grand_total',
      'netTotal',
      'net_total',
      'finalTotal',
      'final_total',
      'totalPrice',
      'total_price',
      'totalFee',
      'total_fee',
      'bookingTotal',
      'booking_total',
      'netAmount',
      'net_amount',
      'total',
    ]),
    items: parsedItems,
    foodItems: parsedFoodItems,
  };

  return hasBookingPrefillParams(parsed) ? parsed : null;
}

/**
 * Merge two BookingPrefillParams objects, giving priority to non-empty fields on `primary`.
 */
export function mergeBookingPrefillParams(
  primary: BookingPrefillParams,
  secondary?: BookingPrefillParams | null
): BookingPrefillParams {
  if (!secondary) return primary;
  return {
    bookingId: primary.bookingId || secondary.bookingId,
    bookingCode: primary.bookingCode || secondary.bookingCode,
    confirmationNumber: primary.confirmationNumber || secondary.confirmationNumber,
    quoteNumber: primary.quoteNumber || secondary.quoteNumber,
    customerCode: primary.customerCode || secondary.customerCode,
    customerName: primary.customerName || secondary.customerName,
    branch: primary.branch || secondary.branch,
    department: primary.department || secondary.department,
    contactPerson: primary.contactPerson || secondary.contactPerson,
    taxId: primary.taxId || secondary.taxId,
    address: primary.address || secondary.address,
    email: primary.email || secondary.email,
    mobile: primary.mobile || secondary.mobile,
    phone: primary.phone || secondary.phone,
    roomName: primary.roomName || secondary.roomName,
    roomCode: primary.roomCode || secondary.roomCode,
    roomLabel: primary.roomLabel || secondary.roomLabel,
    floor: primary.floor || secondary.floor,
    date: primary.date || secondary.date,
    startTime: primary.startTime || secondary.startTime,
    endTime: primary.endTime || secondary.endTime,
    timeRange: primary.timeRange || secondary.timeRange,
    attendees: primary.attendees || secondary.attendees,
    notes: primary.notes || secondary.notes,
    eventTitle: primary.eventTitle || secondary.eventTitle,
    purpose: primary.purpose || secondary.purpose,
    jobTitle: primary.jobTitle || secondary.jobTitle,
    mode: primary.mode || secondary.mode,
    viewQuoteId: primary.viewQuoteId || secondary.viewQuoteId,
    issueDate: primary.issueDate || secondary.issueDate,
    preparedBy: primary.preparedBy || secondary.preparedBy,
    callbackUrl: primary.callbackUrl || secondary.callbackUrl,
    apiUrl: primary.apiUrl || secondary.apiUrl,

    roomFee: primary.roomFee ?? secondary.roomFee,
    roomOriginalFee: primary.roomOriginalFee ?? secondary.roomOriginalFee,
    roomQuantity: primary.roomQuantity ?? secondary.roomQuantity,
    roomUnit: primary.roomUnit || secondary.roomUnit,
    roomUnitPrice: primary.roomUnitPrice ?? secondary.roomUnitPrice,
    roomDescription: primary.roomDescription || secondary.roomDescription,

    foodFee: primary.foodFee ?? secondary.foodFee,
    foodDescription: primary.foodDescription || secondary.foodDescription,
    foodDetails: primary.foodDetails || secondary.foodDetails,
    foodQuantity: primary.foodQuantity ?? secondary.foodQuantity,
    foodUnit: primary.foodUnit || secondary.foodUnit,
    foodUnitPrice: primary.foodUnitPrice ?? secondary.foodUnitPrice,

    coffeeBreakFee: primary.coffeeBreakFee ?? secondary.coffeeBreakFee,
    coffeeBreakDescription: primary.coffeeBreakDescription || secondary.coffeeBreakDescription,
    coffeeBreakQuantity: primary.coffeeBreakQuantity ?? secondary.coffeeBreakQuantity,
    coffeeBreakUnit: primary.coffeeBreakUnit || secondary.coffeeBreakUnit,
    coffeeBreakUnitPrice: primary.coffeeBreakUnitPrice ?? secondary.coffeeBreakUnitPrice,

    mealFee: primary.mealFee ?? secondary.mealFee,
    mealDescription: primary.mealDescription || secondary.mealDescription,
    mealQuantity: primary.mealQuantity ?? secondary.mealQuantity,
    mealUnit: primary.mealUnit || secondary.mealUnit,
    mealUnitPrice: primary.mealUnitPrice ?? secondary.mealUnitPrice,

    corkageFee: primary.corkageFee ?? secondary.corkageFee,
    corkageDescription: primary.corkageDescription || secondary.corkageDescription,

    overtimeFee: primary.overtimeFee ?? secondary.overtimeFee,
    overtimeHours: primary.overtimeHours ?? secondary.overtimeHours,
    overtimeRate: primary.overtimeRate ?? secondary.overtimeRate,
    overtimeDescription: primary.overtimeDescription || secondary.overtimeDescription,
    overtimeTimeRange: primary.overtimeTimeRange || secondary.overtimeTimeRange,

    equipmentFee: primary.equipmentFee ?? secondary.equipmentFee,
    equipmentDescription: primary.equipmentDescription || secondary.equipmentDescription,
    otherFee: primary.otherFee ?? secondary.otherFee,
    otherDescription: primary.otherDescription || secondary.otherDescription,

    discountPercent: primary.discountPercent ?? secondary.discountPercent,
    discountAmount: primary.discountAmount ?? secondary.discountAmount,
    subtotal: primary.subtotal ?? secondary.subtotal,
    totalAmount: primary.totalAmount ?? secondary.totalAmount,
    items: primary.items && primary.items.length > 0 ? primary.items : secondary.items,
    foodItems: primary.foodItems && primary.foodItems.length > 0 ? primary.foodItems : secondary.foodItems,

    cateringRequested: primary.cateringRequested ?? secondary.cateringRequested,
    cateringOption: primary.cateringOption || secondary.cateringOption,
    cateringVenueCategory: primary.cateringVenueCategory || secondary.cateringVenueCategory,
    cateringBringOwnType: primary.cateringBringOwnType || secondary.cateringBringOwnType,
    cateringBreakStyle: primary.cateringBreakStyle || secondary.cateringBreakStyle,
    cateringBreakCount: primary.cateringBreakCount ?? secondary.cateringBreakCount,
    cateringLunchStyle: primary.cateringLunchStyle || secondary.cateringLunchStyle,
    cateringSubOptionLabel: primary.cateringSubOptionLabel || secondary.cateringSubOptionLabel,
    cateringPackageId: primary.cateringPackageId || secondary.cateringPackageId,
    cateringPackageName: primary.cateringPackageName || secondary.cateringPackageName,
    cateringFormulaNote: primary.cateringFormulaNote || secondary.cateringFormulaNote,
    cateringNote: primary.cateringNote || secondary.cateringNote,
  };
}

/**
 * Load pending booking / customer prefill written to localStorage by line-oa-kx before opening KX Quotation.
 */
export function loadPendingBookingPrefillFromLocalStorage(
  bookingIdOrConfirm?: string
): BookingPrefillParams | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const cleanKey = (bookingIdOrConfirm || '').trim();
  const cleanKeySet = new Set(extractNormalizedBookingKeys(cleanKey));
  const keysToTry = [
    ...(cleanKey
      ? [
          `kx_quotation_prefill_${cleanKey}`,
          `line_oa_kx_booking_${cleanKey}`,
          `kx_booking_prefill_${cleanKey}`,
          `booking_prefill_${cleanKey}`,
        ]
      : []),
    ...BOOKING_PREFILL_LOCAL_KEYS,
  ];

  const bookingCancelTombstones = loadPersistedTombstones().filter(
    (t) => t.reason !== 'quotation_deleted'
  );

  let combined: BookingPrefillParams | null = null;
  for (const key of keysToTry) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const rawObj = JSON.parse(raw);
      // Skip stale handoff entries older than 24 hours unless explicitly matching bookingId
      const rawTs = rawObj?.timestamp || rawObj?._savedTimestamp || rawObj?.savedAt || rawObj?.updatedAt || 0;
      const ts = typeof rawTs === 'string' ? Date.parse(rawTs) : Number(rawTs);
      if (!cleanKey && ts && !isNaN(ts) && Date.now() - ts > 24 * 60 * 60 * 1000) {
        continue;
      }
      const parsed = parseBookingPrefillFromObject(rawObj);
      if (!parsed) continue;

      // Skip and clean pending prefill if this booking was already cancelled/deleted
      const isCancelledPrefill =
        hasExplicitCancelledBookingMarker(rawObj) ||
        (bookingCancelTombstones.length > 0 &&
          bookingCancelTombstones.some((t) =>
            isQuotationBlockedByTombstone(
              {
                id: parsed.viewQuoteId,
                quoteNumber: parsed.quoteNumber,
                bookingId: parsed.bookingId,
                bookingCode: parsed.bookingCode,
                confirmationNumber: parsed.confirmationNumber,
              },
              t
            )
          ));
      if (isCancelledPrefill) {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // ignore
        }
        continue;
      }

      // Strictly avoid merging a generic/latest handoff from a different or unspecified booking
      if (cleanKey) {
        const parsedTokens = collectNormalizedBookingKeySet(
          parsed.bookingId,
          parsed.bookingCode,
          parsed.confirmationNumber,
          parsed.quoteNumber
        );
        if (!hasSetOverlap(cleanKeySet, parsedTokens)) {
          continue;
        }
      }

      combined = combined ? mergeBookingPrefillParams(combined, parsed) : parsed;
    } catch {
      // ignore invalid JSON
    }
  }
  return combined;
}

/**
 * Normalize room name for resilient matching against KX room catalog.
 */
function normalizeRoomToken(str: string): string {
  return str
    .toLowerCase()
    .replace(/ค่าเช่าห้อง|ค่าห้อง|ห้องประชุม|ห้องสัมมนา|ห้องอบรม|ห้องจัดงาน|ห้อง|ชั้น\s*\d+(?:\+\d+)?|fl\.?\s*\d+(?:\+\d+)?|\(.*?\)/gi, '')
    .replace(/[\s\-_.+]/g, '')
    .trim();
}

/**
 * Find the best matching room from KX room catalog based on roomName / roomCode / roomLabel / floor.
 */
export function findMatchingCatalogRoom(
  roomName: string,
  catalog: RoomCatalogItem[],
  floorHint?: string,
  extraCandidates: string[] = []
): RoomCatalogItem | undefined {
  const rooms = catalog.filter((item) => item.category === 'room');
  const candidates = [roomName, ...extraCandidates]
    .map((s) => (s || '').trim())
    .filter(Boolean);

  if (candidates.length === 0) return undefined;

  // Detect floor hint from explicit floorHint or embedded in candidate strings
  let targetFloor = floorHint ? normalizeFloorLabel(floorHint).toLowerCase() : '';
  if (!targetFloor) {
    for (const c of candidates) {
      const m = c.toLowerCase().match(/(?:fl\.?|floor|ชั้น)\s*(\d+(?:\+\d+)?)/i);
      if (m) {
        targetFloor = `fl.${m[1]}`;
        break;
      }
    }
  }

  const floorRooms = targetFloor
    ? rooms.filter((r) => (r.floor || '').toLowerCase() === targetFloor)
    : [];

  for (const candidate of candidates) {
    const rawLower = candidate.toLowerCase();
    const token = normalizeRoomToken(candidate);

    // 1. Exact ID or exact name match (prefer matching floor if provided)
    const checkExact = (list: RoomCatalogItem[]) =>
      list.find(
        (r) =>
          r.id.toLowerCase() === rawLower ||
          r.name.toLowerCase() === rawLower ||
          `${r.name} ${r.floor || ''}`.trim().toLowerCase() === rawLower ||
          `${r.floor || ''} ${r.name}`.trim().toLowerCase() === rawLower
      );

    if (floorRooms.length > 0) {
      const exactInFloor = checkExact(floorRooms);
      if (exactInFloor) return exactInFloor;
    }
    const exactGlobal = checkExact(rooms);
    if (exactGlobal) return exactGlobal;

    // 2. Normalized token exact match (prefer matching floor first)
    if (token) {
      if (floorRooms.length > 0) {
        const tokenInFloor = floorRooms.find((r) => normalizeRoomToken(r.name) === token);
        if (tokenInFloor) return tokenInFloor;
      }
      const tokenExact = rooms.find((r) => normalizeRoomToken(r.name) === token);
      if (tokenExact) return tokenExact;
    }

    // 3. Floor + substring match (e.g. "HALL FL.8" vs "HALL FL.11")
    if (floorRooms.length > 0) {
      const sortedFloorRooms = [...floorRooms].sort((a, b) => b.name.length - a.name.length);
      const inFloor = sortedFloorRooms.find(
        (r) =>
          rawLower.includes(r.name.toLowerCase()) ||
          (token && normalizeRoomToken(r.name).length >= 2 && token.includes(normalizeRoomToken(r.name)))
      );
      if (inFloor) return inFloor;
    }

    // 4. Global substring match sorted by longest room name first (so X01AB matches before X01A, X11.2 before X11)
    const sortedRooms = [...rooms].sort((a, b) => b.name.length - a.name.length);
    for (const r of sortedRooms) {
      const rNameLower = r.name.toLowerCase();
      const rToken = normalizeRoomToken(r.name);
      if (
        rawLower.includes(rNameLower) ||
        (rToken.length >= 3 && token.includes(rToken))
      ) {
        return r;
      }
    }
  }

  return undefined;
}

/**
 * Merge stored booking record / quotation metadata into URL query params so opening with ?bookingId=...
 * or ?confirmationNumber=... automatically supplies job title, room, date, time, and customer info
 * even when not all fields were repeated in the URL query string.
 */
export function mergeBookingRecordIntoPrefill(
  params: BookingPrefillParams,
  record?: BookingQuotationRecord | null,
  existingQuote?: Quotation | null
): BookingPrefillParams {
  if (!record && !existingQuote) return params;

  const q = existingQuote || record?.quotationData;
  const firstRoomItem = q?.items?.find(
    (it) =>
      Boolean(it.roomId || it.roomName) ||
      (it.description || '').includes('ค่าเช่าห้อง') ||
      (it.description || '').includes('ค่าห้อง')
  );

  const storedTime =
    q?.eventTime ||
    record?.eventTime ||
    firstRoomItem?.usageTime ||
    firstRoomItem?.eventTime ||
    '';
  const parsedStoredRange = parseTimeRangeString(storedTime);

  const storedDate =
    q?.eventDate ||
    q?.usageDate ||
    record?.eventDate ||
    firstRoomItem?.usageDate ||
    firstRoomItem?.eventDate ||
    '';

  const storedJobTitle =
    q?.jobTitle ||
    firstRoomItem?.jobTitle ||
    record?.jobTitle ||
    undefined;

  const storedRoomName =
    q?.bookingRoomName ||
    firstRoomItem?.roomName ||
    record?.roomName ||
    firstRoomItem?.description ||
    undefined;

  const storedRawItems =
    q?.items && q.items.length > 0
      ? q.items
      : record?.summary?.items && record.summary.items.length > 0
      ? record.summary.items
      : undefined;

  const cleanedStoredItems = storedRawItems
    ? deduplicateFoodItems(storedRawItems as QuotationItem[])
    : undefined;

  const storedIncomingItems: BookingIncomingLineItem[] | undefined =
    !hasBookingPricingOrItems(params) && cleanedStoredItems
      ? cleanedStoredItems.map((rawIt) => {
          const it = rawIt as Partial<QuotationItem>;
          return {
            id: typeof it.id === 'string' ? it.id : undefined,
            description: rawIt.description,
            quantity: rawIt.quantity,
            unit: rawIt.unit,
            unitPrice: rawIt.unitPrice,
            discountPercent: rawIt.discountPercent,
            amount: rawIt.amount,
            usageDate: typeof it.usageDate === 'string' ? it.usageDate : undefined,
            eventDate: typeof it.eventDate === 'string' ? it.eventDate : undefined,
            usageTime: typeof it.usageTime === 'string' ? it.usageTime : undefined,
            eventTime: typeof it.eventTime === 'string' ? it.eventTime : undefined,
            roomName: typeof it.roomName === 'string' ? it.roomName : undefined,
            roomId: typeof it.roomId === 'string' ? it.roomId : undefined,
            jobTitle: typeof it.jobTitle === 'string' ? it.jobTitle : undefined,
          };
        })
      : undefined;

  return {
    ...params,
    bookingId: params.bookingId || q?.bookingId || record?.bookingId,
    bookingCode: params.bookingCode || q?.bookingCode || record?.bookingCode,
    confirmationNumber:
      params.confirmationNumber || q?.confirmationNumber || record?.confirmationNumber,
    quoteNumber:
      params.quoteNumber ||
      (!existingQuote ? record?.quotationNumber || record?.quoteNumber : undefined),
    customerName: params.customerName || q?.customer?.name || record?.customerName,
    contactPerson: params.contactPerson || q?.customer?.contactPerson,
    taxId: params.taxId || q?.customer?.taxId || record?.customerTaxId,
    address: params.address || q?.customer?.address,
    email: params.email || q?.customer?.email || record?.customerEmail,
    mobile:
      params.mobile ||
      params.phone ||
      q?.customer?.mobile ||
      q?.customer?.phone ||
      record?.customerPhone,
    phone:
      params.phone ||
      params.mobile ||
      q?.customer?.phone ||
      q?.customer?.mobile ||
      record?.customerPhone,
    customerCode:
      params.customerCode || q?.customer?.customerCode || record?.customerCode,
    department: params.department || q?.customer?.department,
    roomName: params.roomName || storedRoomName,
    roomCode:
      params.roomCode ||
      (!(params.roomName || params.roomLabel)
        ? q?.bookingRoomCode || record?.roomCode || firstRoomItem?.roomId
        : undefined),
    roomLabel: params.roomLabel || (!params.roomName ? q?.bookingRoomLabel || record?.roomLabel : undefined),
    floor:
      params.floor ||
      (!(params.roomName || params.roomLabel || params.roomCode)
        ? q?.bookingFloor || record?.floor
        : undefined),
    date: params.date || (storedDate ? normalizeBookingDate(storedDate) : undefined),
    startTime: params.startTime || parsedStoredRange.startTime,
    endTime: params.endTime || parsedStoredRange.endTime,
    attendees: params.attendees || q?.attendees || record?.attendees,
    notes: params.notes || q?.bookingNotes,
    jobTitle: params.jobTitle || storedJobTitle,
    eventTitle: params.eventTitle || storedJobTitle,
    discountPercent: params.discountPercent ?? q?.customer?.discountRate,
    totalAmount: params.totalAmount ?? q?.totalAmount ?? record?.totalAmount,
    items: params.items && params.items.length > 0 ? params.items : storedIncomingItems,
  };
}

/**
 * Calculate default payment due date (-7 days or +30 days for gov) and cancellation notice date (-14 days).
 */
function computeBookingTermDates(eventDate: string, termType: PaymentTermType) {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(eventDate)
    ? new Date(`${eventDate}T00:00:00`)
    : new Date();

  const formatYMD = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const noticeDate = new Date(baseDate);
  noticeDate.setDate(noticeDate.getDate() - 14);

  const payDate = new Date(baseDate);
  if (termType === 'GOVERNMENT_30_DAYS') {
    payDate.setDate(payDate.getDate() + 30);
  } else {
    payDate.setDate(payDate.getDate() - 7);
  }

  return {
    paymentDueDate: formatYMD(payDate),
    cancellationNoticeDate: formatYMD(noticeDate),
  };
}

/**
 * Find a matching customer record in local customer database if available.
 */
function matchCustomerFromDb(params: BookingPrefillParams): CustomerRecord | undefined {
  try {
    const customers = loadCustomers();
    if (!customers || customers.length === 0) return undefined;

    if (params.customerCode?.trim()) {
      const byCode = findCustomerByCode(params.customerCode.trim(), customers);
      if (byCode) return byCode;
    }

    if (params.taxId) {
      const cleanTax = params.taxId.replace(/[\s-]/g, '');
      if (cleanTax.length >= 10) {
        const byTax = customers.find((c) => (c.taxId || '').replace(/[\s-]/g, '') === cleanTax);
        if (byTax) return byTax;
      }
    }

    if (params.customerName) {
      const cleanName = params.customerName.trim().toLowerCase();
      const byName = customers.find((c) => (c.name || '').trim().toLowerCase() === cleanName);
      if (byName) return byName;
    }
  } catch {
    // ignore localStorage errors
  }
  return undefined;
}

function formatCompanyNameWithBranch(name: string, branch?: string): string {
  const cleanName = name.trim();
  const cleanBranch = (branch || '').trim();
  if (!cleanName || !cleanBranch) return cleanName;
  if (cleanName.toLowerCase().includes(cleanBranch.toLowerCase())) return cleanName;
  if (cleanBranch.includes('สาขา') || cleanBranch.includes('สำนักงานใหญ่')) {
    return `${cleanName} (${cleanBranch})`;
  }
  return `${cleanName} (สาขา ${cleanBranch})`;
}

/**
 * Persist incoming booking/customer prefill details (especially customerCode) into KX customer database.
 */
export function syncCustomerFromPrefillParams(params: BookingPrefillParams): CustomerRecord | null {
  const code = (params.customerCode || '').trim();
  const name = formatCompanyNameWithBranch(params.customerName || '', params.branch);
  if (!code && !name) return null;
  try {
    return upsertCustomerRecord({
      customerCode: code,
      name,
      taxId: params.taxId?.trim(),
      address: params.address?.trim(),
      contactPerson: params.contactPerson?.trim(),
      mobile: (params.mobile || params.phone || '').trim(),
      phone: (params.phone || params.mobile || '').trim(),
      email: params.email?.trim(),
      department: params.department?.trim() || undefined,
      source: 'LINE OA KX',
    });
  } catch {
    return null;
  }
}

function extractConciseTitleFromNotes(notes?: string): string {
  if (!notes) return '';
  const firstLine = notes
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || '';
  if (!firstLine) return '';
  return firstLine.length > 150 ? `${firstLine.slice(0, 147)}...` : firstLine;
}

function isOvertimeDescOrCategory(desc: string, category?: string): boolean {
  const c = (category || '').toLowerCase();
  if (c === 'ot' || c.includes('overtime') || c.includes('after_hours') || c.includes('extra_hours')) {
    return true;
  }
  const d = (desc || '').toLowerCase();
  return (
    d.includes('โอที') ||
    d.includes('ล่วงเวลา') ||
    d.includes('เกินเวลา') ||
    d.includes('overtime') ||
    /(?:^|[\s(/\-:,])ot(?:$|[\s)/\-:,])/i.test(d)
  );
}

function isRoomDescOrCategory(desc: string, category?: string): boolean {
  const c = (category || '').toLowerCase();
  if (c === 'room' || c === 'venue' || c === 'space') return true;
  const d = (desc || '').toLowerCase();
  return (
    d.includes('ค่าเช่าห้อง') ||
    d.includes('ค่าห้อง') ||
    d.includes('room rental') ||
    d.includes('ห้องประชุม') ||
    d.includes('ห้องสัมมนา')
  );
}

function buildLineFromFee(opts: {
  idPrefix: string;
  description: string;
  fee: number;
  quantity?: number;
  unit?: string;
  unitPrice?: number;
  defaultUnit: string;
  usageDate: string;
  usageTime?: string;
}): QuotationItem {
  const totalFee = Math.max(0, round2(opts.fee));
  let qty = opts.quantity && opts.quantity > 0 ? opts.quantity : undefined;
  let unitPrice = opts.unitPrice !== undefined && opts.unitPrice >= 0 ? round2(opts.unitPrice) : undefined;
  let unit = (opts.unit || '').trim() || opts.defaultUnit;

  if (qty !== undefined && unitPrice !== undefined && Math.abs(qty * unitPrice - totalFee) <= 1) {
    // Keep exact qty & unitPrice while honoring exact totalFee amount
  } else if (qty !== undefined && totalFee > 0) {
    unitPrice = round2(totalFee / qty);
  } else if (unitPrice !== undefined && unitPrice > 0 && totalFee > 0) {
    const derivedQty = round2(totalFee / unitPrice);
    qty = derivedQty > 0 ? derivedQty : 1;
  } else {
    qty = 1;
    unitPrice = totalFee;
  }

  return normalizeQuotationItemUnit({
    id: `${opts.idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    description: cleanItemDescription(opts.description),
    quantity: qty,
    unit,
    unitPrice,
    discountPercent: 0,
    amount: totalFee,
    usageDate: opts.usageDate,
    eventDate: opts.usageDate,
    usageTime: opts.usageTime || '',
    eventTime: opts.usageTime || '',
  });
}

/**
 * Build a pre-filled Partial<Quotation> object (with id: '' so QuotationEditor treats it as a NEW quotation
 * while preserving saved default signatures, logos, and bank info).
 */
export function buildBookingPrefillQuotation(
  params: BookingPrefillParams
): Partial<Quotation> {
  const today =
    params.issueDate && /^\d{4}-\d{2}-\d{2}$/.test(params.issueDate)
      ? params.issueDate
      : new Date().toISOString().split('T')[0];
  const eventDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;
  const eventTime =
    params.startTime && params.endTime
      ? `${params.startTime} - ${params.endTime}`
      : params.startTime || params.endTime || params.timeRange || '08:30 - 17:00';

  const dbMatch = matchCustomerFromDb(params);

  const rawCustomerName = params.customerName || dbMatch?.name || '';
  const resolvedCustomerName = formatCompanyNameWithBranch(rawCustomerName, params.branch);
  const resolvedCustomerCode = (params.customerCode || dbMatch?.customerCode || '').trim();
  const resolvedDepartment = params.department || dbMatch?.department || '';

  const isGov =
    resolvedDepartment.includes('ราชการ') ||
    resolvedDepartment.includes('มหาวิทยาลัย') ||
    resolvedDepartment.includes('รัฐ') ||
    resolvedCustomerName.includes('มหาวิทยาลัย') ||
    resolvedCustomerName.includes('ราชการ') ||
    resolvedCustomerName.includes('กระทรวง') ||
    resolvedCustomerName.includes('กรม');

  const paymentTermType: PaymentTermType = isGov ? 'GOVERNMENT_30_DAYS' : 'PRIVATE_7_DAYS';
  const { paymentDueDate, cancellationNoticeDate } = computeBookingTermDates(eventDate, paymentTermType);

  // Build line items from incoming booking charges / catalog
  const catalog = loadRoomCatalog();
  const normalizedFloor = normalizeFloorLabel(params.floor);
  const primaryRoomQuery = params.roomCode || params.roomName || params.roomLabel || '';
  const extraQueries = [params.roomName, params.roomLabel, params.roomCode].filter(
    (v): v is string => Boolean(v && v !== primaryRoomQuery)
  );
  const matchedRoom = primaryRoomQuery
    ? findMatchingCatalogRoom(primaryRoomQuery, catalog, normalizedFloor, extraQueries)
    : undefined;

  const resolvedFloor = matchedRoom?.floor || normalizedFloor || '';
  const rawRoomLabel = params.roomLabel || params.roomName || params.roomCode || '';
  const resolvedRoomDisplay = matchedRoom?.name || rawRoomLabel;

  // Construct helpful jobTitle from explicit event/title/subject/purpose -> notes -> room/booking ref fallback
  const notesTitleFallback = extractConciseTitleFromNotes(params.notes);
  const refBadge = params.confirmationNumber || params.bookingCode || params.bookingId || '';
  const resolvedJobTitle =
    params.eventTitle ||
    params.jobTitle ||
    params.purpose ||
    notesTitleFallback ||
    (resolvedRoomDisplay
      ? `จองห้อง ${resolvedRoomDisplay}${resolvedFloor && !resolvedRoomDisplay.toUpperCase().includes(resolvedFloor.toUpperCase()) ? ` ${resolvedFloor}` : ''}${refBadge ? ` (${refBadge})` : ''}`
      : refBadge
      ? `รายการจอง ${refBadge}`
      : '');

  let hours = 8;
  if (params.startTime && params.endTime) {
    const parsedHours = parseHoursBetween(params.startTime, params.endTime);
    if (parsedHours > 0) {
      hours = parsedHours;
    }
  }

  const baseTs = Date.now();
  const items: QuotationItem[] = [];

  // 1. Determine discount rate without overriding explicit full-price booking totals from line-oa-kx
  const explicitPercentDiscount =
    params.discountPercent !== undefined && params.discountPercent >= 0
      ? Math.min(100, round4(params.discountPercent))
      : undefined;
  const explicitFixedDiscount =
    params.discountAmount !== undefined && params.discountAmount > 0
      ? round2(params.discountAmount)
      : 0;

  let resolvedDiscountRate =
    explicitPercentDiscount !== undefined
      ? explicitPercentDiscount
      : params.totalAmount === undefined && params.roomFee === undefined
      ? (dbMatch?.discountRate ?? 0)
      : 0;

  // Helper to construct one authoritative food QuotationItem from line-oa-kx food metadata
  const buildUpstreamFoodQuotationItem = (
    rawFood: BookingIncomingLineItem,
    idx: number,
    fallbackDate: string,
    totalFoodListCount: number
  ): QuotationItem => {
    const meta: UpstreamFoodMeta = {
      ...rawFood,
      subOptionLabel: rawFood.subOptionLabel || (idx === 0 ? params.cateringSubOptionLabel : undefined),
      breakStyle: rawFood.breakStyle || params.cateringBreakStyle,
      breakCount: rawFood.breakCount ?? (idx === 0 ? params.cateringBreakCount : undefined),
      lunchStyle: rawFood.lunchStyle || params.cateringLunchStyle,
      bringOwnType: rawFood.bringOwnType || params.cateringBringOwnType,
      option: rawFood.option || params.cateringOption,
      details: rawFood.details || (totalFoodListCount === 1 ? params.foodDetails : undefined),
      formulaNote: rawFood.formulaNote || (totalFoodListCount === 1 ? params.cateringFormulaNote : undefined),
    };

    const desc = buildUpstreamFoodDescription(
      meta,
      params.cateringPackageName || params.foodDescription || 'ค่าบริการอาหารและเครื่องดื่ม'
    );

    const qtyRaw =
      rawFood.quantity ??
      rawFood.qty ??
      (totalFoodListCount === 1 ? params.foodQuantity ?? params.attendees : params.attendees) ??
      1;
    const qty = qtyRaw > 0 ? qtyRaw : 1;

    let amount =
      rawFood.amount !== undefined
        ? round2(rawFood.amount)
        : rawFood.total !== undefined
        ? round2(rawFood.total)
        : totalFoodListCount === 1 && params.foodFee !== undefined
        ? round2(params.foodFee)
        : undefined;

    let unitPrice =
      rawFood.unitPrice !== undefined
        ? round2(rawFood.unitPrice)
        : rawFood.price !== undefined
        ? round2(rawFood.price)
        : rawFood.rate !== undefined
        ? round2(rawFood.rate)
        : totalFoodListCount === 1 && params.foodUnitPrice !== undefined
        ? round2(params.foodUnitPrice)
        : undefined;

    if (amount === undefined) {
      amount = unitPrice !== undefined ? round2(qty * unitPrice) : 0;
    }
    if (unitPrice === undefined || (unitPrice === 0 && amount > 0)) {
      unitPrice = qty > 0 ? round2(amount / qty) : amount;
    }

    const itemDate = rawFood.usageDate || rawFood.eventDate || fallbackDate;
    const unit = inferFoodUnit(
      { ...meta, unit: rawFood.unit || (totalFoodListCount === 1 ? params.foodUnit : undefined), quantity: qty, amount },
      desc
    );

    return normalizeQuotationItemUnit(
      {
        id: rawFood.id || `food-${baseTs}-${idx}`,
        description: desc,
        quantity: qty,
        unit,
        unitPrice,
        discountPercent: 0,
        amount,
        usageDate: itemDate,
        eventDate: itemDate,
        usageTime: '',
        eventTime: '',
      },
      meta
    );
  };

  // 2. Collect explicit incoming items (preferring authoritative foodItems over duplicate FOOD rows in lineItems)
  const hasIncomingItems = Boolean(params.items && params.items.length > 0);
  const hasIncomingFoodItems = Boolean(params.foodItems && params.foodItems.length > 0);
  const incomingLineFoodRows = (params.items || []).filter((inc) =>
    isFoodOrCateringItem({
      id: inc.id,
      description: inc.description || inc.name || inc.title || inc.label || '',
      category: inc.category || inc.type,
      option: inc.option,
      breakStyle: inc.breakStyle,
      lunchStyle: inc.lunchStyle,
      bringOwnType: inc.bringOwnType,
    })
  );

  if (hasIncomingItems && params.items) {
    params.items.forEach((inc, idx) => {
      const desc =
        cleanItemDescription((inc.description || inc.name || inc.title || inc.label || 'รายการบริการ').trim()) ||
        'รายการบริการ';
      const isFood = isFoodOrCateringItem({
        id: inc.id,
        description: desc,
        category: inc.category || inc.type,
        option: inc.option,
        breakStyle: inc.breakStyle,
        lunchStyle: inc.lunchStyle,
        bringOwnType: inc.bringOwnType,
      });

      // When line-oa-kx also supplied authoritative foodItems, skip redundant FOOD entries inside lineItems
      if (isFood && hasIncomingFoodItems) {
        return;
      }

      if (isFood) {
        items.push(
          buildUpstreamFoodQuotationItem(
            inc,
            idx,
            eventDate,
            Math.max(1, incomingLineFoodRows.length)
          )
        );
        return;
      }

      const isOt = isOvertimeDescOrCategory(desc, inc.category || inc.type);
      const isRoom = !isOt && isRoomDescOrCategory(desc, inc.category || inc.type);
      const noDiscount = isNoDiscountItem(desc) || isOt;

      const qty = inc.quantity && inc.quantity > 0 ? inc.quantity : inc.qty && inc.qty > 0 ? inc.qty : 1;
      let discPct = noDiscount
        ? 0
        : inc.discountPercent !== undefined
        ? Math.max(0, Math.min(100, inc.discountPercent))
        : isRoom
        ? resolvedDiscountRate
        : 0;

      let unitPrice =
        inc.unitPrice !== undefined
          ? inc.unitPrice
          : inc.price !== undefined
          ? inc.price
          : inc.rate !== undefined
          ? inc.rate
          : 0;

      let amount = inc.amount !== undefined ? round2(inc.amount) : inc.total !== undefined ? round2(inc.total) : undefined;
      const explicitOriginalAmount =
        inc.originalAmount !== undefined && inc.originalAmount > 0 ? round2(inc.originalAmount) : undefined;

      // line-oa-kx sends ROOM items with unitPrice = discounted net rate and originalAmount = gross pre-discount rate.
      // Reconstruct gross unitPrice and keep exact net amount so discount% is shown once and never double-discounted.
      if (
        explicitOriginalAmount !== undefined &&
        (explicitOriginalAmount > (amount ?? 0) + 0.01 || discPct > 0 || (inc.discountAmount ?? 0) > 0)
      ) {
        unitPrice = qty > 0 ? round2(explicitOriginalAmount / qty) : explicitOriginalAmount;
        if (amount === undefined) {
          const discAmt =
            inc.discountAmount !== undefined
              ? inc.discountAmount
              : (explicitOriginalAmount * discPct) / 100;
          amount = Math.max(0, round2(explicitOriginalAmount - discAmt));
        }
        if (discPct === 0 && !noDiscount && explicitOriginalAmount > amount + 0.01) {
          const derivedPct = Math.min(
            100,
            round4(((explicitOriginalAmount - amount) / explicitOriginalAmount) * 100)
          );
          const pct2 = round2(derivedPct);
          discPct =
            Math.abs(round2(explicitOriginalAmount * (1 - pct2 / 100)) - amount) <= 0.01
              ? pct2
              : derivedPct;
        }
      } else if (
        amount !== undefined &&
        !noDiscount &&
        discPct > 0 &&
        discPct < 100 &&
        unitPrice > 0 &&
        Math.abs(round2(qty * unitPrice) - amount) <= 0.5 &&
        Math.abs(round2(qty * unitPrice * (1 - discPct / 100)) - amount) > 0.5
      ) {
        // Legacy payload where unitPrice already reflects discounted price equal to amount
        unitPrice = round2(amount / (qty * (1 - discPct / 100)));
      }

      if (amount !== undefined && unitPrice === 0 && qty > 0) {
        unitPrice = discPct > 0 && discPct < 100
          ? round2(amount / (qty * (1 - discPct / 100)))
          : round2(amount / qty);
      }
      if (amount === undefined) {
        const sub = qty * unitPrice;
        const discAmt = inc.discountAmount !== undefined ? inc.discountAmount : (sub * discPct) / 100;
        amount = Math.max(0, round2(sub - discAmt));
        if (inc.discountAmount !== undefined && sub > 0 && !noDiscount && inc.discountPercent === undefined) {
          discPct = Math.min(100, round2((discAmt / sub) * 100));
        }
      }

      if (isRoom && discPct > resolvedDiscountRate) {
        resolvedDiscountRate = discPct;
      }

      const itemDate = inc.usageDate || inc.eventDate || eventDate;
      const itemTime = isOt
        ? inc.usageTime || inc.eventTime || params.overtimeTimeRange || ''
        : inc.usageTime || inc.eventTime || eventTime;

      const itemMatchedRoom =
        isRoom && !inc.roomId
          ? findMatchingCatalogRoom(inc.roomName || desc, catalog, resolvedFloor)
          : undefined;

      const rawIncUnit = (inc.unit || '').trim();
      const isMaidOt = isMaidOvertimeItem({
        description: desc,
        category: inc.category || inc.type,
        unit: rawIncUnit,
      });
      const resolvedUnit = isMaidOt
        ? !rawIncUnit || /^(?:ชั่วโมง|ชม\.?|hours?|hrs?|hour|รายการ|item|items)$/i.test(rawIncUnit)
          ? 'งาน'
          : rawIncUnit
        : rawIncUnit || (isOt ? 'ชั่วโมง' : isRoom ? 'ห้อง' : 'รายการ');

      items.push(
        normalizeQuotationItemUnit({
          id: inc.id || `item-${baseTs}-${idx}`,
          description: desc,
          quantity: qty,
          unit: resolvedUnit,
          unitPrice: round2(unitPrice),
          discountPercent: discPct,
          amount,
          usageDate: itemDate,
          eventDate: itemDate,
          usageTime: itemTime,
          eventTime: itemTime,
          roomName: inc.roomName || itemMatchedRoom?.name || (isRoom ? resolvedRoomDisplay || undefined : undefined),
          roomId: inc.roomId || itemMatchedRoom?.id || (isRoom ? matchedRoom?.id || params.roomCode : undefined),
          jobTitle: inc.jobTitle || (isRoom ? resolvedJobTitle || undefined : undefined),
          rateType: isRoom ? 'custom' : undefined,
        })
      );
    });
  }

  // 3. Build Food / Catering items from authoritative foodItems first, else split fees/cateringFee (never double-adding)
  const extraFoodItems: QuotationItem[] = [];
  const hasFoodInItems = items.some((it) => isFoodOrCateringItem(it));
  const isCateringExplicitlyDisabled =
    params.cateringRequested === false &&
    params.cateringOption === 'NONE' &&
    !params.foodFee &&
    !params.coffeeBreakFee &&
    !params.mealFee &&
    !params.corkageFee;

  if (!hasFoodInItems && !isCateringExplicitlyDisabled) {
    if (hasIncomingFoodItems && params.foodItems) {
      params.foodItems.forEach((foodInc, idx) => {
        const matchedDateFromLineItems =
          incomingLineFoodRows[idx]?.usageDate || incomingLineFoodRows[idx]?.eventDate || eventDate;
        const builtFood = buildUpstreamFoodQuotationItem(
          foodInc,
          idx,
          matchedDateFromLineItems,
          params.foodItems!.length
        );
        if (builtFood.amount > 0 || builtFood.unitPrice > 0 || params.cateringRequested) {
          extraFoodItems.push(builtFood);
        }
      });
    } else {
      const coffeeBreakAmt =
        params.coffeeBreakFee !== undefined
          ? Math.max(0, round2(params.coffeeBreakFee))
          : params.coffeeBreakQuantity && params.coffeeBreakUnitPrice
          ? round2(params.coffeeBreakQuantity * params.coffeeBreakUnitPrice)
          : 0;
      const mealAmt =
        params.mealFee !== undefined
          ? Math.max(0, round2(params.mealFee))
          : params.mealQuantity && params.mealUnitPrice
          ? round2(params.mealQuantity * params.mealUnitPrice)
          : 0;
      const corkageAmt = params.corkageFee !== undefined ? Math.max(0, round2(params.corkageFee)) : 0;
      const generalFoodAmt =
        params.foodFee !== undefined
          ? Math.max(0, round2(params.foodFee))
          : params.foodQuantity && params.foodUnitPrice
          ? round2(params.foodQuantity * params.foodUnitPrice)
          : 0;

      if (coffeeBreakAmt > 0) {
        extraFoodItems.push(
          buildLineFromFee({
            idPrefix: 'food-break',
            description: params.coffeeBreakDescription || 'ค่าอาหารว่างและเครื่องดื่ม (Coffee Break)',
            fee: coffeeBreakAmt,
            quantity: params.coffeeBreakQuantity,
            unit: params.coffeeBreakUnit,
            unitPrice: params.coffeeBreakUnitPrice,
            defaultUnit: params.coffeeBreakQuantity || params.coffeeBreakUnitPrice ? 'ท่าน' : 'รายการ',
            usageDate: eventDate,
          })
        );
      }

      if (mealAmt > 0) {
        extraFoodItems.push(
          buildLineFromFee({
            idPrefix: 'food-meal',
            description: params.mealDescription || 'ค่าอาหารกลางวัน / อาหารกล่อง',
            fee: mealAmt,
            quantity: params.mealQuantity,
            unit: params.mealUnit,
            unitPrice: params.mealUnitPrice,
            defaultUnit: params.mealQuantity || params.mealUnitPrice ? 'ท่าน' : 'รายการ',
            usageDate: eventDate,
          })
        );
      }

      if (corkageAmt > 0) {
        extraFoodItems.push(
          buildLineFromFee({
            idPrefix: 'food-corkage',
            description: params.corkageDescription || 'ค่านำเข้าอาหารและเครื่องดื่ม',
            fee: corkageAmt,
            defaultUnit: 'วัน',
            usageDate: eventDate,
          })
        );
      }

      // Add combined foodFee only if no split coffee/meal/corkage fees were emitted, or if generalFoodAmt covers an additional unsplit balance
      const splitFoodSum = round2(coffeeBreakAmt + mealAmt + corkageAmt);
      if (generalFoodAmt > 0) {
        if (splitFoodSum === 0) {
          const descBuilt = buildUpstreamFoodDescription(
            {
              name: params.cateringPackageName || params.foodDescription,
              subOptionLabel: params.cateringSubOptionLabel,
              breakStyle: params.cateringBreakStyle,
              breakCount: params.cateringBreakCount,
              lunchStyle: params.cateringLunchStyle,
              bringOwnType: params.cateringBringOwnType,
              option: params.cateringOption,
              details: params.foodDetails,
              formulaNote: params.cateringFormulaNote,
            },
            'ค่าบริการอาหารและเครื่องดื่ม'
          );
          const defaultUnit = inferFoodUnit(
            {
              unit: params.foodUnit,
              option: params.cateringOption,
              breakStyle: params.cateringBreakStyle,
              lunchStyle: params.cateringLunchStyle,
              bringOwnType: params.cateringBringOwnType,
              quantity: params.foodQuantity ?? params.attendees,
              amount: generalFoodAmt,
            },
            descBuilt
          );
          extraFoodItems.push(
            buildLineFromFee({
              idPrefix: 'food-item',
              description: descBuilt,
              fee: generalFoodAmt,
              quantity: params.foodQuantity ?? params.attendees,
              unit: params.foodUnit,
              unitPrice: params.foodUnitPrice,
              defaultUnit,
              usageDate: eventDate,
            })
          );
        } else if (generalFoodAmt - splitFoodSum > 1) {
          const remainingFoodAmt = round2(generalFoodAmt - splitFoodSum);
          extraFoodItems.push(
            buildLineFromFee({
              idPrefix: 'food-extra',
              description: params.foodDescription || 'ค่าอาหารและเครื่องดื่มเพิ่มเติม',
              fee: remainingFoodAmt,
              defaultUnit: 'รายการ',
              usageDate: eventDate,
            })
          );
        }
      }
    }
  }

  // 4. Build Overtime (OT) item (when not already included in params.items)
  const extraOtItems: QuotationItem[] = [];
  const hasOtInItems = items.some((it) => isOvertimeDescOrCategory(it.description));
  if (!hasOtInItems) {
    const otFee =
      params.overtimeFee !== undefined
        ? Math.max(0, round2(params.overtimeFee))
        : params.overtimeHours && params.overtimeRate
        ? round2(params.overtimeHours * params.overtimeRate)
        : 0;
    if (otFee > 0) {
      const baseOtDesc = (params.overtimeDescription || 'ค่าบริการล่วงเวลา (OT / ค่าบริการเกินเวลา)').trim();
      const isMaidOt = isMaidOvertimeItem(baseOtDesc);
      extraOtItems.push(
        buildLineFromFee({
          idPrefix: 'ot-item',
          description: baseOtDesc,
          fee: otFee,
          quantity: params.overtimeHours,
          unit: isMaidOt ? 'งาน' : params.overtimeHours ? 'ชั่วโมง' : 'รายการ',
          unitPrice: params.overtimeRate,
          defaultUnit: isMaidOt ? 'งาน' : 'รายการ',
          usageDate: eventDate,
          usageTime: params.overtimeTimeRange || '',
        })
      );
    }
  }

  // 5. Build Equipment / Other items (if explicitly sent and not already in params.items)
  const extraMiscItems: QuotationItem[] = [];
  if (params.equipmentFee !== undefined && params.equipmentFee > 0) {
    const hasEquip = items.some((it) => (it.description || '').includes('อุปกรณ์'));
    if (!hasEquip) {
      extraMiscItems.push(
        buildLineFromFee({
          idPrefix: 'equip-item',
          description: params.equipmentDescription || 'ค่าอุปกรณ์เสริมเพิ่มเติม',
          fee: params.equipmentFee,
          defaultUnit: 'รายการ',
          usageDate: eventDate,
        })
      );
    }
  }
  if (params.otherFee !== undefined && params.otherFee > 0) {
    extraMiscItems.push(
      buildLineFromFee({
        idPrefix: 'other-item',
        description: params.otherDescription || 'ค่าบริการเพิ่มเติม',
        fee: params.otherFee,
        defaultUnit: 'รายการ',
        usageDate: eventDate,
      })
    );
  }

  const nonRoomExtraSum = [...extraFoodItems, ...extraOtItems, ...extraMiscItems].reduce(
    (s, it) => s + it.amount,
    0
  );

  // 6. If no explicit items array was passed, create Room item accurately from booked fees / totalAmount / catalog
  if (!hasIncomingItems) {
    let roomBaseDesc = 'ค่าเช่าห้องประชุม';
    let roomQty = params.roomQuantity && params.roomQuantity > 0 ? params.roomQuantity : 1;
    let roomUnit = (params.roomUnit || '').trim() || 'วัน';
    let catalogGross = 0;
    let roomRateType: QuotationItem['rateType'] = 'custom';
    let resolvedRoomName: string | undefined = resolvedRoomDisplay || undefined;
    let resolvedRoomId: string | undefined = params.roomCode;

    if (matchedRoom) {
      const calc = calculateRoomRate(matchedRoom, hours, eventDate, eventTime);
      roomBaseDesc = params.roomDescription || calc.formattedDescription;
      if (!params.roomQuantity) roomQty = calc.quantity;
      if (!params.roomUnit) roomUnit = calc.unit;
      catalogGross = round2(roomQty * calc.ratePerUnit);
      resolvedRoomName = matchedRoom.name;
      resolvedRoomId = matchedRoom.id;
      roomRateType =
        calc.category === 'HALF_DAY'
          ? eventTime.startsWith('13:')
            ? 'half_day_afternoon'
            : 'half_day'
          : calc.category === 'FULL_DAY'
          ? 'full_day'
          : 'custom';
    } else if (resolvedRoomDisplay) {
      const floorSuffix =
        resolvedFloor && !resolvedRoomDisplay.toUpperCase().includes(resolvedFloor.toUpperCase())
          ? ` ${resolvedFloor}`
          : '';
      roomBaseDesc = params.roomDescription || `ค่าเช่าห้อง ${resolvedRoomDisplay}${floorSuffix}`;
    } else if (params.roomDescription) {
      roomBaseDesc = params.roomDescription;
    } else if (refBadge) {
      roomBaseDesc = `ค่าบริการจองห้องสัมมนาและบริการสถานที่ (${refBadge})`;
    }

    // Resolve exact booked room gross/net pricing
    const explicitRoomTotal =
      params.roomFee !== undefined && params.roomFee > 0
        ? round2(params.roomFee)
        : params.roomUnitPrice !== undefined && params.roomUnitPrice > 0
        ? round2(roomQty * params.roomUnitPrice)
        : params.roomFee === 0 &&
          params.totalAmount !== undefined &&
          Math.abs(params.totalAmount - nonRoomExtraSum) <= 0.5
        ? 0
        : undefined;

    const explicitRoomOriginal =
      params.roomOriginalFee !== undefined && params.roomOriginalFee > 0
        ? round2(params.roomOriginalFee)
        : undefined;

    let roomGross = explicitRoomOriginal ?? (explicitRoomTotal !== undefined ? explicitRoomTotal : catalogGross);
    let roomDiscountPct = resolvedDiscountRate;
    let roomNet = Math.max(0, round2(roomGross * (1 - roomDiscountPct / 100)));

    if (explicitRoomOriginal !== undefined && explicitRoomTotal !== undefined && explicitRoomOriginal >= explicitRoomTotal - 0.01) {
      roomGross = explicitRoomOriginal;
      roomNet = explicitRoomTotal;
      if (explicitPercentDiscount !== undefined && explicitPercentDiscount > 0) {
        roomDiscountPct = explicitPercentDiscount;
      } else if (roomGross > roomNet + 0.01) {
        roomDiscountPct = Math.min(100, round4(((roomGross - roomNet) / roomGross) * 100));
      } else {
        roomDiscountPct = 0;
      }
    } else if (params.totalAmount !== undefined && params.totalAmount >= 0) {
      const targetTotal = round2(params.totalAmount);
      const targetRoomNet = Math.max(0, round2(targetTotal - nonRoomExtraSum));

      if (explicitRoomTotal !== undefined) {
        // Check whether explicitRoomTotal was provided pre-discount (gross) or post-discount (net)
        if (explicitPercentDiscount !== undefined && explicitPercentDiscount > 0) {
          const ifGross = round2(explicitRoomTotal * (1 - explicitPercentDiscount / 100));
          const ifNet = explicitRoomTotal;
          if (Math.abs(ifNet - targetRoomNet) <= 0.5 && Math.abs(ifGross - targetRoomNet) > 0.5) {
            roomNet = targetRoomNet;
            roomGross =
              explicitPercentDiscount < 100
                ? round2(roomNet / (1 - explicitPercentDiscount / 100))
                : explicitRoomTotal;
            roomDiscountPct = explicitPercentDiscount;
          } else {
            roomGross = explicitRoomTotal;
            roomDiscountPct = explicitPercentDiscount;
            roomNet = ifGross;
          }
        } else if (explicitFixedDiscount > 0) {
          const ifGross = Math.max(0, round2(explicitRoomTotal - explicitFixedDiscount));
          if (Math.abs(explicitRoomTotal - targetRoomNet) <= 0.5 && Math.abs(ifGross - targetRoomNet) > 0.5) {
            // explicitRoomTotal was already after fixed discount
            roomNet = targetRoomNet;
            roomGross = round2(roomNet + explicitFixedDiscount);
          } else {
            roomGross = explicitRoomTotal;
            roomNet = Math.max(0, round2(roomGross - explicitFixedDiscount));
          }
          roomDiscountPct =
            roomGross > 0 ? Math.min(100, round4(((roomGross - roomNet) / roomGross) * 100)) : 0;
        } else if (explicitRoomTotal > targetRoomNet + 0.01) {
          // Total is lower than roomFee + extras -> implicit discount from booking
          roomGross = explicitRoomTotal;
          roomNet = targetRoomNet;
          roomDiscountPct =
            roomGross > 0 ? Math.min(100, round4(((roomGross - roomNet) / roomGross) * 100)) : 0;
        } else {
          roomGross = explicitRoomTotal;
          roomNet = explicitRoomTotal;
          roomDiscountPct = 0;
        }
      } else {
        // roomFee wasn't explicitly sent, back-derive from totalAmount - food - OT
        if (explicitPercentDiscount !== undefined && explicitPercentDiscount > 0 && explicitPercentDiscount < 100) {
          roomNet = targetRoomNet;
          roomGross = round2(roomNet / (1 - explicitPercentDiscount / 100));
          roomDiscountPct = explicitPercentDiscount;
        } else if (explicitFixedDiscount > 0) {
          roomNet = targetRoomNet;
          roomGross = round2(roomNet + explicitFixedDiscount);
          roomDiscountPct =
            roomGross > 0 ? Math.min(100, round4((explicitFixedDiscount / roomGross) * 100)) : 0;
        } else if (
          dbMatch?.discountRate &&
          dbMatch.discountRate > 0 &&
          catalogGross > 0 &&
          Math.abs(round2(catalogGross * (1 - dbMatch.discountRate / 100)) - targetRoomNet) <= 1
        ) {
          roomGross = catalogGross;
          roomDiscountPct = dbMatch.discountRate;
          roomNet = targetRoomNet;
        } else {
          roomNet = targetRoomNet;
          roomGross = targetRoomNet;
          roomDiscountPct = 0;
        }
      }
    } else if (explicitFixedDiscount > 0) {
      roomNet = Math.max(0, round2(roomGross - explicitFixedDiscount));
      roomDiscountPct =
        roomGross > 0 ? Math.min(100, round4(((roomGross - roomNet) / roomGross) * 100)) : 0;
    }

    // Keep clean 2-decimal percentage when it yields the exact same roomNet
    if (roomDiscountPct > 0 && roomGross > 0) {
      const pct2 = round2(roomDiscountPct);
      if (Math.abs(round2(roomGross * (1 - pct2 / 100)) - roomNet) <= 0.01) {
        roomDiscountPct = pct2;
      }
    }

    resolvedDiscountRate = roomDiscountPct;

    const unitPrice =
      params.roomUnitPrice !== undefined &&
      params.roomUnitPrice > 0 &&
      Math.abs(params.roomUnitPrice * roomQty - roomGross) <= 0.5
        ? round2(params.roomUnitPrice)
        : roomQty > 0
        ? round2(roomGross / roomQty)
        : roomGross;

    items.push({
      id: `item-${baseTs}-room`,
      description: roomBaseDesc,
      quantity: roomQty,
      unit: roomUnit,
      unitPrice,
      discountPercent: roomDiscountPct,
      amount: roomNet,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
      roomName: resolvedRoomName,
      roomId: resolvedRoomId,
      jobTitle: resolvedJobTitle || undefined,
      rateType: roomRateType,
    });
  }

  // Append Food, OT, Equipment, and Other lines after Room, then deduplicate any overlapping food rows
  const dedupedItems = deduplicateFoodItems([
    ...items,
    ...extraFoodItems,
    ...extraOtItems,
    ...extraMiscItems,
  ]);
  items.length = 0;
  items.push(...dedupedItems);

  // Reconcile if explicit totalAmount is still higher than sum of all line items (e.g. unlisted service fee)
  if (params.totalAmount !== undefined && params.totalAmount > 0) {
    const currentSum = round2(items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0));
    const diff = round2(params.totalAmount - currentSum);
    if (diff > 1) {
      items.push(
        buildLineFromFee({
          idPrefix: 'booking-adj',
          description: 'ค่าบริการเพิ่มเติมตามรายการจอง',
          fee: diff,
          defaultUnit: 'รายการ',
          usageDate: eventDate,
        })
      );
    }
  }

  const computedTotal = round2(items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0));

  return {
    id: '', // Empty id signals QuotationEditor to treat this as a NEW quotation
    quoteNumber: isRealQuotationNumberToken(params.quoteNumber) ? params.quoteNumber!.trim() : '', // Preserve explicit/real quoteNumber if provided, otherwise auto-run
    issueDate: today,
    jobTitle: resolvedJobTitle,
    eventDate,
    usageDate: eventDate,
    eventTime,
    customer: {
      name: resolvedCustomerName,
      taxId: params.taxId || dbMatch?.taxId || '',
      address: params.address || dbMatch?.address || '',
      customerCode: resolvedCustomerCode,
      contactPerson: params.contactPerson || dbMatch?.contactPerson || '',
      mobile: params.mobile || params.phone || dbMatch?.mobile || dbMatch?.phone || '',
      phone: params.phone || params.mobile || dbMatch?.phone || dbMatch?.mobile || '',
      email: params.email || dbMatch?.email || '',
      department: resolvedDepartment || undefined,
      discountRate: round2(resolvedDiscountRate),
    },
    items,
    totalAmount: computedTotal,
    paymentTermType,
    paymentDueDate,
    cancellationNoticeDate,
    overtimeNote: 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่',
    specialRemarks: '',
    signatures: buildPrefillSignaturesFromDefaults({
      preparedByName: params.preparedBy,
      issueDate: today,
    }),
    layoutSettings: (() => {
      const savedSig = loadSavedSignatureDefaults();
      if (savedSig && (savedSig.signatureHeight !== undefined || savedSig.signatureGridCols !== undefined)) {
        return {
          ...(savedSig.signatureHeight !== undefined ? { signatureHeight: savedSig.signatureHeight } : {}),
          ...(savedSig.signatureGridCols !== undefined ? { signatureGridCols: savedSig.signatureGridCols } : {}),
        } as Quotation['layoutSettings'];
      }
      return undefined;
    })(),
    status: 'DRAFT',
    statusLogs: [],
    bookingId: params.bookingId,
    bookingCode: params.bookingCode,
    confirmationNumber: params.confirmationNumber,
    attendees: params.attendees,
    bookingNotes: params.notes,
    bookingRoomName: resolvedRoomDisplay || undefined,
    bookingRoomCode: params.roomCode,
    bookingRoomLabel: params.roomLabel,
    bookingFloor: resolvedFloor || undefined,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Merge updated LINE OA KX booking details (date, time, room, jobTitle, attendees, pricing/items/total)
 * into an existing saved Quotation purely locally in memory — preserving the original quotation ID,
 * quoteNumber, issueDate, signatures, bank info, layout settings, annex, and Drive/document metadata
 * without making any network calls or file uploads until the user clicks Save.
 */
export function mergeLatestBookingIntoExistingQuotation(
  existing: Quotation,
  latestSource: Partial<Quotation>,
  rawPrefillParams?: BookingPrefillParams | null
): Quotation {
  const cleanExisting = sanitizeQuotationFoodItems(existing);
  const hasRaw = Boolean(rawPrefillParams);

  const hasExplicitDate = hasRaw
    ? Boolean(rawPrefillParams?.date && /^\d{4}-\d{2}-\d{2}$/.test(rawPrefillParams.date))
    : Boolean(latestSource.eventDate || latestSource.usageDate);
  const nextEventDate = hasExplicitDate
    ? (latestSource.eventDate || latestSource.usageDate || rawPrefillParams?.date || cleanExisting.eventDate || cleanExisting.usageDate || '')
    : (cleanExisting.eventDate || cleanExisting.usageDate || '');

  const hasExplicitTime = hasRaw
    ? Boolean(rawPrefillParams?.startTime || rawPrefillParams?.endTime || rawPrefillParams?.timeRange)
    : Boolean(latestSource.eventTime);
  const nextEventTime = hasExplicitTime
    ? (latestSource.eventTime || cleanExisting.eventTime || '')
    : (cleanExisting.eventTime || '');

  const hasExplicitRoom = hasRaw
    ? Boolean(rawPrefillParams?.roomName || rawPrefillParams?.roomLabel || rawPrefillParams?.roomCode)
    : Boolean(latestSource.bookingRoomName || latestSource.bookingRoomCode || latestSource.bookingRoomLabel);
  const nextRoomName = hasExplicitRoom
    ? (latestSource.bookingRoomName || rawPrefillParams?.roomName || rawPrefillParams?.roomLabel || cleanExisting.bookingRoomName)
    : cleanExisting.bookingRoomName;
  const nextRoomCode = hasExplicitRoom
    ? (latestSource.bookingRoomCode || rawPrefillParams?.roomCode || undefined)
    : cleanExisting.bookingRoomCode;
  const nextRoomLabel = hasExplicitRoom
    ? (latestSource.bookingRoomLabel || rawPrefillParams?.roomLabel || undefined)
    : cleanExisting.bookingRoomLabel;
  const nextFloor = hasExplicitRoom
    ? (latestSource.bookingFloor || (rawPrefillParams?.floor ? normalizeFloorLabel(rawPrefillParams.floor) : undefined))
    : cleanExisting.bookingFloor;

  const hasExplicitTitle = hasRaw
    ? Boolean(rawPrefillParams?.eventTitle || rawPrefillParams?.jobTitle || rawPrefillParams?.purpose || rawPrefillParams?.notes)
    : Boolean(latestSource.jobTitle);
  const nextJobTitle = hasExplicitTitle
    ? (latestSource.jobTitle || cleanExisting.jobTitle)
    : cleanExisting.jobTitle;

  const hasExplicitAttendees = hasRaw
    ? Boolean(rawPrefillParams?.attendees && rawPrefillParams.attendees > 0)
    : Boolean(latestSource.attendees && latestSource.attendees > 0);
  const nextAttendees = hasExplicitAttendees
    ? (latestSource.attendees ?? rawPrefillParams?.attendees ?? cleanExisting.attendees)
    : cleanExisting.attendees;

  const hasExplicitNotes = hasRaw
    ? rawPrefillParams?.notes !== undefined
    : latestSource.bookingNotes !== undefined;
  const nextBookingNotes = hasExplicitNotes
    ? (latestSource.bookingNotes ?? rawPrefillParams?.notes ?? cleanExisting.bookingNotes)
    : cleanExisting.bookingNotes;

  const hasExplicitPricing = hasRaw
    ? hasBookingPricingOrItems(rawPrefillParams!)
    : Boolean(latestSource.items && latestSource.items.length > 0);

  const hasExplicitDiscount = hasRaw
    ? (rawPrefillParams?.discountPercent !== undefined || rawPrefillParams?.discountAmount !== undefined)
    : (latestSource.customer?.discountRate !== undefined);

  const incomingCust = latestSource.customer;
  const mergedCustomer = {
    ...cleanExisting.customer,
    customerCode: incomingCust?.customerCode?.trim() || cleanExisting.customer?.customerCode || '',
    name: incomingCust?.name?.trim() || cleanExisting.customer?.name || '',
    taxId: incomingCust?.taxId?.trim() || cleanExisting.customer?.taxId || '',
    address: incomingCust?.address?.trim() || cleanExisting.customer?.address || '',
    contactPerson: incomingCust?.contactPerson?.trim() || cleanExisting.customer?.contactPerson || '',
    mobile: incomingCust?.mobile?.trim() || cleanExisting.customer?.mobile || '',
    phone: incomingCust?.phone?.trim() || cleanExisting.customer?.phone || '',
    email: incomingCust?.email?.trim() || cleanExisting.customer?.email || '',
    department: incomingCust?.department || cleanExisting.customer?.department,
    discountRate: hasExplicitDiscount
      ? (incomingCust?.discountRate ?? cleanExisting.customer?.discountRate ?? 0)
      : (cleanExisting.customer?.discountRate ?? 0),
  };

  let mergedItems: QuotationItem[];
  if (hasExplicitPricing && latestSource.items && latestSource.items.length > 0) {
    mergedItems = deduplicateFoodItems(
      latestSource.items.map((item) => {
        const isFood = isFoodOrCateringItem(item);
        const isOt = isOvertimeDescOrCategory(item.description || '');
        const isRoom = !isFood && !isOt && isRoomDescOrCategory(item.description || '');
        const resolvedDate = hasExplicitDate
          ? (item.usageDate || item.eventDate || nextEventDate)
          : (item.usageDate || item.eventDate || nextEventDate);
        const resolvedTime = isFood
          ? ''
          : isRoom && hasExplicitTime
          ? (item.usageTime || item.eventTime || nextEventTime)
          : (item.usageTime || item.eventTime || '');
        return normalizeQuotationItemUnit({
          ...item,
          usageDate: resolvedDate,
          eventDate: resolvedDate,
          usageTime: resolvedTime,
          eventTime: resolvedTime,
          roomName: isRoom ? (nextRoomName || item.roomName) : item.roomName,
          roomId: isRoom ? (nextRoomCode || item.roomId) : item.roomId,
          jobTitle: isRoom ? (nextJobTitle || item.jobTitle) : item.jobTitle,
        });
      })
    );
  } else {
    const prevEventDate = cleanExisting.eventDate || cleanExisting.usageDate || '';
    mergedItems = deduplicateFoodItems(
      (cleanExisting.items || []).map((item) => {
        const isFood = isFoodOrCateringItem(item);
        const isOt = isOvertimeDescOrCategory(item.description || '');
        const isRoom = !isFood && !isOt && (Boolean(item.roomId || item.roomName) || isRoomDescOrCategory(item.description || ''));
        const shouldSyncItemDate = hasExplicitDate && (isRoom || !item.usageDate || item.usageDate === prevEventDate);
        const resolvedDate = shouldSyncItemDate ? nextEventDate : (item.usageDate || item.eventDate || nextEventDate);
        const resolvedTime = isFood
          ? ''
          : isRoom && hasExplicitTime
          ? nextEventTime
          : (item.usageTime || item.eventTime || '');
        return normalizeQuotationItemUnit({
          ...item,
          usageDate: resolvedDate,
          eventDate: resolvedDate,
          usageTime: resolvedTime,
          eventTime: resolvedTime,
          roomName: isRoom && hasExplicitRoom ? (nextRoomName || item.roomName) : item.roomName,
          roomId: isRoom && hasExplicitRoom ? (nextRoomCode || item.roomId) : item.roomId,
          jobTitle: isRoom && hasExplicitTitle ? (nextJobTitle || item.jobTitle) : item.jobTitle,
        });
      })
    );
  }

  const nextPaymentTermType = cleanExisting.paymentTermType || latestSource.paymentTermType || 'PRIVATE_7_DAYS';
  const dateChanged = Boolean(nextEventDate && nextEventDate !== (cleanExisting.eventDate || cleanExisting.usageDate || ''));
  const computedTermDates = nextEventDate ? computeBookingTermDates(nextEventDate, nextPaymentTermType) : null;

  const computedTotal = computeItemsTotalAmount(mergedItems);

  return {
    ...cleanExisting,
    bookingId: latestSource.bookingId || cleanExisting.bookingId,
    bookingCode: latestSource.bookingCode || cleanExisting.bookingCode,
    confirmationNumber: latestSource.confirmationNumber || cleanExisting.confirmationNumber,
    jobTitle: nextJobTitle,
    eventDate: nextEventDate || cleanExisting.eventDate,
    usageDate: nextEventDate || cleanExisting.usageDate,
    eventTime: nextEventTime || cleanExisting.eventTime,
    bookingRoomName: nextRoomName,
    bookingRoomCode: nextRoomCode,
    bookingRoomLabel: nextRoomLabel,
    bookingFloor: nextFloor,
    attendees: nextAttendees,
    bookingNotes: nextBookingNotes,
    customer: mergedCustomer,
    items: mergedItems,
    totalAmount: computedTotal,
    paymentTermType: nextPaymentTermType,
    paymentDueDate:
      dateChanged && computedTermDates
        ? computedTermDates.paymentDueDate
        : (cleanExisting.paymentDueDate || computedTermDates?.paymentDueDate || ''),
    cancellationNoticeDate:
      dateChanged && computedTermDates
        ? computedTermDates.cancellationNoticeDate
        : (cleanExisting.cancellationNoticeDate || computedTermDates?.cancellationNoticeDate || ''),
    updatedAt: new Date().toISOString(),
  };
}

const BLOATED_URL_PARAM_KEYS = new Set([
  'items',
  'lineItems',
  'line_items',
  'foodItems',
  'food_items',
  'cateringItems',
  'catering_items',
  'meals',
  'charges',
  'expenses',
  'fees',
  'breakdown',
  'data',
  'payload',
  'booking',
  'bookingData',
  'booking_data',
  'quotation',
  'quotationData',
  'quotation_data',
  'snapshot',
  'quote',
  'q',
  'encoded',
  'fallback',
  'catering',
  'snackBox',
  'snack_box',
  'lunchBox',
  'lunch_box',
  'customerName',
  'customer_name',
  'companyName',
  'company_name',
  'customerAddress',
  'customer_address',
  'address',
  'companyAddress',
  'company_address',
  'billingAddress',
  'billing_address',
  'foodDetails',
  'food_details',
  'cateringFormulaNote',
  'catering_formula_note',
  'notes',
  'note',
  'remark',
  'remarks',
  'specialRemarks',
  'detail',
  'details',
  'description',
]);

export function isRealQuotationNumberToken(val?: string): boolean {
  const clean = (val || '').trim();
  if (!clean) return false;
  const lower = clean.toLowerCase();
  return !['ใบเสนอราคา', 'draft', '-', 'n/a', 'auto', 'pending', 'none', 'null', 'undefined'].includes(lower);
}

export interface CompactQuotationUrlTarget {
  id?: string;
  quotationId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quoteNumber?: string;
  quotationNumber?: string;
  formatPdf?: boolean;
}

function getNormalizedOriginBase(origin?: string, rawUrl?: string): string {
  if (origin && /^https?:\/\//i.test(origin)) {
    return origin.replace(/\/+$/, '');
  }
  if (rawUrl && /^https?:\/\//i.test(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      const cleanPath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
      return `${parsed.origin}${cleanPath}`;
    } catch {
      // fall through
    }
  }
  const baseOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const basePath = typeof window !== 'undefined' ? window.location.pathname : '/';
  return `${baseOrigin}${basePath === '/' ? '' : basePath}`.replace(/\/+$/, '');
}

/**
 * Build only the minimal query string (?mode=view&bookingId=... / bookingCode=... / confirmationNumber=... / quotationNumber=... or ?viewQuote=...).
 */
export function buildCompactQuotationSearch(target: CompactQuotationUrlTarget): string {
  const sp = new URLSearchParams();
  const bookingId = target.bookingId?.trim();
  const bookingCode = target.bookingCode?.trim();
  const confirmationNumber = target.confirmationNumber?.trim();
  const quoteNum = (target.quoteNumber || target.quotationNumber || '').trim();
  const qId = (target.id || target.quotationId || '').trim();

  if (bookingId || bookingCode || confirmationNumber || isRealQuotationNumberToken(quoteNum)) {
    sp.set('mode', 'view');
    if (bookingId) sp.set('bookingId', bookingId);
    if (bookingCode) sp.set('bookingCode', bookingCode);
    if (confirmationNumber) sp.set('confirmationNumber', confirmationNumber);
    if (isRealQuotationNumberToken(quoteNum)) sp.set('quotationNumber', quoteNum);
  } else if (qId) {
    sp.set('viewQuote', qId);
  } else {
    sp.set('mode', 'view');
  }

  if (target.formatPdf) {
    sp.set('format', 'pdf');
  }

  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

/**
 * Strip oversized raw prefill/data query parameters from any legacy URL and return a short canonical quotation URL.
 */
export function sanitizeShortQuotationUrl(
  rawUrl?: string,
  fallbackTarget?: CompactQuotationUrlTarget,
  origin?: string
): string {
  let parsedBookingId = fallbackTarget?.bookingId?.trim();
  let parsedBookingCode = fallbackTarget?.bookingCode?.trim();
  let parsedConfirmNo = fallbackTarget?.confirmationNumber?.trim();
  let parsedQuoteNum = (fallbackTarget?.quoteNumber || fallbackTarget?.quotationNumber || '').trim();
  let parsedId = (fallbackTarget?.id || fallbackTarget?.quotationId || '').trim();
  let parsedFormatPdf = Boolean(fallbackTarget?.formatPdf);

  if (rawUrl && rawUrl.trim()) {
    try {
      const candidate = /^https?:\/\//i.test(rawUrl.trim())
        ? new URL(rawUrl.trim())
        : new URL(rawUrl.trim(), typeof window !== 'undefined' ? window.location.origin : 'https://localhost');
      if (!parsedBookingId) {
        parsedBookingId = (candidate.searchParams.get('bookingId') || candidate.searchParams.get('booking_id') || '').trim() || undefined;
      }
      if (!parsedBookingCode) {
        parsedBookingCode = (
          candidate.searchParams.get('bookingCode') ||
          candidate.searchParams.get('booking_code') ||
          candidate.searchParams.get('bookingRef') ||
          ''
        ).trim() || undefined;
      }
      if (!parsedConfirmNo) {
        parsedConfirmNo = (
          candidate.searchParams.get('confirmationNumber') ||
          candidate.searchParams.get('confirmation_number') ||
          candidate.searchParams.get('confirmNo') ||
          ''
        ).trim() || undefined;
      }
      if (!isRealQuotationNumberToken(parsedQuoteNum)) {
        const candidateQuoteNum = (
          candidate.searchParams.get('quotationNumber') ||
          candidate.searchParams.get('quoteNumber') ||
          candidate.searchParams.get('quotation_number') ||
          candidate.searchParams.get('quote_number') ||
          ''
        ).trim();
        if (isRealQuotationNumberToken(candidateQuoteNum)) {
          parsedQuoteNum = candidateQuoteNum;
        }
      }
      if (!parsedId) {
        parsedId = (
          candidate.searchParams.get('viewQuote') ||
          candidate.searchParams.get('quoteId') ||
          candidate.searchParams.get('quotationId') ||
          ''
        ).trim();
      }
      if (!parsedFormatPdf) {
        const fmt = (candidate.searchParams.get('format') || '').toLowerCase();
        parsedFormatPdf = fmt === 'pdf';
      }
    } catch {
      // ignore invalid URL syntax
    }
  }

  const normalizedBase = getNormalizedOriginBase(origin, rawUrl);
  const compactSearch = buildCompactQuotationSearch({
    id: parsedId,
    bookingId: parsedBookingId,
    bookingCode: parsedBookingCode,
    confirmationNumber: parsedConfirmNo,
    quoteNumber: parsedQuoteNum,
    formatPdf: parsedFormatPdf,
  });

  return normalizedBase ? `${normalizedBase}/${compactSearch}` : `/${compactSearch}`;
}

/**
 * Build standard external links for viewing, printing, PDF downloading, and querying a quotation
 * using short, minimal lookup parameters rather than embedded raw payloads.
 */
export function buildQuotationLinks(
  quotationId: string,
  bookingIdOrConfirm?: string,
  quoteNumber?: string,
  issueDate?: string,
  origin?: string,
  options?: {
    confirmationNumber?: string;
    bookingCode?: string;
    eventDate?: string;
    usageDate?: string;
    items?: QuotationItem[];
  }
) {
  const normalizedBase = getNormalizedOriginBase(origin);
  const cleanBookingKey = bookingIdOrConfirm?.trim() || undefined;
  const cleanBookingCode = options?.bookingCode?.trim() || undefined;
  const cleanConfirmNo = options?.confirmationNumber?.trim() || undefined;
  const cleanQuoteNum = quoteNumber?.trim() || undefined;

  const compactViewSearch = buildCompactQuotationSearch({
    id: quotationId,
    bookingId: cleanBookingKey,
    bookingCode: cleanBookingCode,
    confirmationNumber: cleanConfirmNo,
    quoteNumber: cleanQuoteNum,
  });

  const documentUrl = normalizedBase
    ? `${normalizedBase}/${compactViewSearch}`
    : `/${compactViewSearch}`;
  const viewUrl = documentUrl;
  const quotationUrl = documentUrl;
  const fileUrl = documentUrl;
  const pdfSearch = buildCompactQuotationSearch({
    id: quotationId,
    bookingId: cleanBookingKey,
    bookingCode: cleanBookingCode,
    confirmationNumber: cleanConfirmNo,
    quoteNumber: cleanQuoteNum,
    formatPdf: true,
  });
  const pdfUrl =
    cleanBookingKey || cleanBookingCode || cleanConfirmNo || isRealQuotationNumberToken(cleanQuoteNum)
      ? `${normalizedBase}/${pdfSearch}`
      : `${normalizedBase}/?print=${encodeURIComponent(quotationId)}&page=both&download=pdf`;
  const printUrl = `${normalizedBase}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const lookupApiKey = cleanBookingKey || cleanBookingCode || cleanConfirmNo;
  const apiUrl = lookupApiKey
    ? `${normalizedBase}/api/booking-quotations/${encodeURIComponent(lookupApiKey)}`
    : `${normalizedBase}/api/quotations/${encodeURIComponent(quotationId)}`;
  const resolvedUsageDate = resolveQuotationUsageDate({
    eventDate: options?.eventDate,
    usageDate: options?.usageDate,
    items: options?.items,
    issueDate,
  });
  const fileName = buildQuotationPdfFileName(
    quoteNumber || 'Quotation',
    'both',
    resolvedUsageDate,
    issueDate
  );

  return {
    documentUrl,
    quotationUrl,
    fileUrl,
    pdfUrl,
    fileName,
    viewUrl,
    printUrl,
    apiUrl,
  };
}

export const KX_BOOKING_QUOTATIONS_MAP_KEY = 'kx_booking_quotations_v1';
export const KX_BOOKING_QUOTATION_PREFIX = 'kx_booking_quotation_';
export const KX_LATEST_BOOKING_QUOTATION_KEY = 'kx_latest_booking_quotation_v1';
export const LINE_OA_KX_QUOTATION_KEY = 'line_oa_kx_quotation_result';

/**
 * Strip oversized base64 data URLs from a quotation snapshot so it fits cleanly
 * inside localStorage and Firestore bookingQuotations summary documents.
 */
export function createCompactQuotationSnapshot(quotation: Quotation): Quotation {
  const stripIfLarge = (val?: string, maxLen = 32 * 1024): string | undefined => {
    if (!val) return val;
    if (val.startsWith('data:')) {
      if (/^data:application\/pdf/i.test(val) || val.length > maxLen) return undefined;
    }
    return val;
  };

  const {
    base64Data: _b1,
    pdfBase64: _b2,
    fileBase64: _b3,
    rawPdf: _b4,
    ...restQuotation
  } = quotation as Quotation & Record<string, unknown>;

  return {
    ...(restQuotation as Quotation),
    logoUrl: stripIfLarge(quotation.logoUrl),
    annexConfig: quotation.annexConfig
      ? { ...quotation.annexConfig, logoUrl: stripIfLarge(quotation.annexConfig.logoUrl) }
      : undefined,
    paymentSlip: quotation.paymentSlip
      ? { ...quotation.paymentSlip, imageUrl: stripIfLarge(quotation.paymentSlip.imageUrl) }
      : undefined,
    bankInfo: quotation.bankInfo
      ? { ...quotation.bankInfo, qrImageUrl: stripIfLarge(quotation.bankInfo.qrImageUrl) }
      : quotation.bankInfo,
    signatures: quotation.signatures
      ? {
          ...quotation.signatures,
          receivedBy: {
            ...quotation.signatures.receivedBy,
            signatureUrl: stripIfLarge(quotation.signatures.receivedBy?.signatureUrl, 96 * 1024),
          },
          preparedBy: {
            ...quotation.signatures.preparedBy,
            signatureUrl: stripIfLarge(quotation.signatures.preparedBy?.signatureUrl, 96 * 1024),
          },
          approvedBy: {
            ...quotation.signatures.approvedBy,
            signatureUrl: stripIfLarge(quotation.signatures.approvedBy?.signatureUrl, 96 * 1024),
          },
          authorizedSignature: {
            ...quotation.signatures.authorizedSignature,
            signatureUrl: stripIfLarge(quotation.signatures.authorizedSignature?.signatureUrl, 96 * 1024),
          },
          additionalSignatures: quotation.signatures.additionalSignatures?.map((s) => ({
            ...s,
            signatureUrl: stripIfLarge(s.signatureUrl, 80 * 1024),
          })),
        }
      : quotation.signatures,
    statusLogs: Array.isArray(quotation.statusLogs)
      ? quotation.statusLogs.map((log) => ({
          ...log,
          attachments: log.attachments?.map((att) => ({
            ...att,
            url: att.type === 'file' ? stripIfLarge(att.url) || '' : att.url,
          })),
        }))
      : quotation.statusLogs,
  };
}

/**
 * Persist a booking-linked quotation record into localStorage under multiple standard keys
 * so both KX Quotation and same-origin LINE OA KX pages can read it immediately.
 */
export function saveBookingQuotationToLocalStorage(record: BookingQuotationRecord): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (
    hasExplicitCancelledBookingMarker(record) ||
    (record.quotationData && hasExplicitCancelledBookingMarker(record.quotationData))
  ) {
    return;
  }

  const compactRecord: BookingQuotationRecord = {
    ...record,
    quotationData: record.quotationData
      ? createCompactQuotationSnapshot(record.quotationData)
      : undefined,
  };

  const keysToIndex = Array.from(
    new Set(
      [compactRecord.bookingId, compactRecord.bookingCode, compactRecord.confirmationNumber]
        .filter((v): v is string => Boolean(v && v.trim()))
        .map((v) => v.trim())
    )
  );

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    const map: Record<string, BookingQuotationRecord> = rawMap ? JSON.parse(rawMap) : {};
    for (const k of keysToIndex) {
      map[k] = compactRecord;
    }
    window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
  } catch (err) {
    console.warn('localStorage map write notice:', err);
  }

  for (const k of keysToIndex) {
    try {
      window.localStorage.setItem(
        `${KX_BOOKING_QUOTATION_PREFIX}${k}`,
        JSON.stringify(compactRecord)
      );
    } catch {
      // ignore quota error
    }
  }

  try {
    const latestPayload = JSON.stringify({
      ...compactRecord,
      _savedTimestamp: Date.now(),
    });
    window.localStorage.setItem(KX_LATEST_BOOKING_QUOTATION_KEY, latestPayload);
    window.localStorage.setItem(LINE_OA_KX_QUOTATION_KEY, latestPayload);
  } catch {
    // ignore quota error
  }
}

function isLocalBookingRecordBlocked(rec: BookingQuotationRecord | null | undefined): boolean {
  if (!rec) return false;
  if (hasExplicitCancelledBookingMarker(rec) || (rec.quotationData && hasExplicitCancelledBookingMarker(rec.quotationData))) {
    return true;
  }
  const tombstones = loadPersistedTombstones();
  if (tombstones.length === 0) return false;
  return tombstones.some(
    (t) =>
      isQuotationBlockedByTombstone(rec, t) ||
      (rec.quotationData ? isQuotationBlockedByTombstone(rec.quotationData, t) : false)
  );
}

/**
 * Load a booking-linked quotation record from localStorage by bookingId or confirmationNumber.
 */
export function loadBookingQuotationFromLocalStorage(
  key: string
): BookingQuotationRecord | null {
  if (typeof window === 'undefined' || !window.localStorage || !key.trim()) return null;
  const cleanKey = key.trim();
  const targetKeySet = new Set(extractNormalizedBookingKeys(cleanKey));

  try {
    const direct = window.localStorage.getItem(`${KX_BOOKING_QUOTATION_PREFIX}${cleanKey}`);
    if (direct) {
      const parsed = JSON.parse(direct) as BookingQuotationRecord;
      if (isLocalBookingRecordBlocked(parsed)) {
        window.localStorage.removeItem(`${KX_BOOKING_QUOTATION_PREFIX}${cleanKey}`);
      } else {
        return parsed;
      }
    }
  } catch {
    // ignore
  }

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Record<string, BookingQuotationRecord>;
      let mapChanged = false;
      if (map[cleanKey]) {
        if (isLocalBookingRecordBlocked(map[cleanKey])) {
          delete map[cleanKey];
          window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
        } else {
          return map[cleanKey];
        }
      }
      // Fallback: match prefix-normalized booking keys (e.g. KX-8650 <-> CF-KX-8650 <-> 8650)
      for (const [entryKey, rec] of Object.entries(map)) {
        if (!rec) continue;
        if (isLocalBookingRecordBlocked(rec)) {
          delete map[entryKey];
          mapChanged = true;
          continue;
        }
        const recKeySet = collectNormalizedBookingKeySet(
          entryKey,
          rec.bookingId,
          rec.bookingCode,
          rec.confirmationNumber,
          rec.quotationNumber,
          rec.quoteNumber
        );
        if (hasSetOverlap(targetKeySet, recKeySet)) {
          if (mapChanged) {
            window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
          }
          return rec;
        }
      }
      if (mapChanged) {
        window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Remove booking-linked quotation records from localStorage when a quotation is deleted.
 */
export function deleteBookingQuotationFromLocalStorage(
  quotationId: string,
  bookingId?: string,
  confirmationNumber?: string,
  bookingCode?: string
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  const targetKeysSet = collectNormalizedBookingKeySet(bookingId, bookingCode, confirmationNumber);
  const normQId = normalizeLookupToken(quotationId);

  const cleanStorage = (storage: Storage) => {
    try {
      const storageKeys: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(KX_BOOKING_QUOTATION_PREFIX)) storageKeys.push(k);
      }
      for (const fullKey of storageKeys) {
        try {
          const raw = storage.getItem(fullKey);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as BookingQuotationRecord;
          const parsedQId = normalizeLookupToken(parsed?.quotationId || parsed?.quotationData?.id);
          const parsedBookingKeys = collectNormalizedBookingKeySet(
            fullKey.slice(KX_BOOKING_QUOTATION_PREFIX.length),
            parsed?.bookingId,
            parsed?.bookingCode,
            parsed?.confirmationNumber
          );
          if (
            (normQId && parsedQId === normQId) ||
            (targetKeysSet.size > 0 && hasSetOverlap(targetKeysSet, parsedBookingKeys))
          ) {
            storage.removeItem(fullKey);
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  cleanStorage(window.localStorage);
  if (typeof window.sessionStorage !== 'undefined') {
    cleanStorage(window.sessionStorage);
  }

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Record<string, BookingQuotationRecord>;
      let changed = false;
      for (const [k, rec] of Object.entries(map)) {
        const recQId = normalizeLookupToken(rec?.quotationId || rec?.quotationData?.id);
        const recKeys = collectNormalizedBookingKeySet(
          k,
          rec?.bookingId,
          rec?.bookingCode,
          rec?.confirmationNumber
        );
        if (
          (normQId && recQId === normQId) ||
          (targetKeysSet.size > 0 && hasSetOverlap(targetKeysSet, recKeys))
        ) {
          delete map[k];
          changed = true;
        }
      }
      if (changed) {
        window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // ignore
  }
}

export interface QuotationDeleteNotification {
  quotationId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  customerName?: string;
  jobTitle?: string;
  reason?: 'booking_cancelled' | 'quotation_deleted';
}

export const KX_DELETED_TOMBSTONES_STORAGE_KEY = 'kx_deleted_quotation_tombstones_v1';
const TOMBSTONE_MAX_ENTRIES = 250;
const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface PersistedQuotationTombstone extends QuotationDeleteNotification {
  key: string;
  deletedAt: number;
}

let cachedTombstoneRaw: string | null = null;
let cachedTombstones: PersistedQuotationTombstone[] = [];

function buildTombstoneKey(entry: Partial<QuotationDeleteNotification>): string {
  return [
    normalizeLookupToken(entry.quotationId),
    normalizeBookingKey(entry.bookingId),
    normalizeBookingKey(entry.bookingCode),
    normalizeBookingKey(entry.confirmationNumber),
    entry.quotationNumber && isRealQuotationNumberToken(entry.quotationNumber)
      ? isStandardQuotationNumberFormat(entry.quotationNumber)
        ? normalizeQuoteNumberToken(entry.quotationNumber)
        : normalizeBookingKey(entry.quotationNumber)
      : '',
  ].join('|');
}

export function loadPersistedTombstones(): PersistedQuotationTombstone[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(KX_DELETED_TOMBSTONES_STORAGE_KEY);
    if (!raw) {
      cachedTombstoneRaw = null;
      cachedTombstones = [];
      return [];
    }
    if (raw === cachedTombstoneRaw) {
      return cachedTombstones;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedTombstoneRaw = raw;
      cachedTombstones = [];
      return [];
    }
    const cutoff = Date.now() - TOMBSTONE_TTL_MS;
    const valid = parsed
      .filter(
        (item): item is PersistedQuotationTombstone =>
          Boolean(item && typeof item === 'object' && typeof item.deletedAt === 'number' && item.deletedAt >= cutoff)
      )
      .slice(0, TOMBSTONE_MAX_ENTRIES);
    cachedTombstoneRaw = raw;
    cachedTombstones = valid;
    return valid;
  } catch {
    return cachedTombstones;
  }
}

function savePersistedTombstones(entries: PersistedQuotationTombstone[]): PersistedQuotationTombstone[] {
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  const bounded = entries
    .filter((e) => e && typeof e.deletedAt === 'number' && e.deletedAt >= cutoff)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, TOMBSTONE_MAX_ENTRIES);
  if (typeof window === 'undefined' || !window.localStorage) {
    cachedTombstones = bounded;
    return bounded;
  }
  try {
    const serialized = JSON.stringify(bounded);
    window.localStorage.setItem(KX_DELETED_TOMBSTONES_STORAGE_KEY, serialized);
    cachedTombstoneRaw = serialized;
    cachedTombstones = bounded;
  } catch {
    cachedTombstones = bounded;
  }
  return bounded;
}

export function recordPersistedTombstones(
  entries: Array<QuotationDeleteNotification & { deletedAt?: number }>
): PersistedQuotationTombstone[] {
  if (!entries || entries.length === 0) return loadPersistedTombstones();
  const current = loadPersistedTombstones();
  const byKey = new Map<string, PersistedQuotationTombstone>();
  for (const item of current) {
    if (item?.key) byKey.set(item.key, item);
  }
  const now = Date.now();
  let changed = false;
  for (const raw of entries) {
    if (!raw) continue;
    const cleanQuoteNum =
      raw.quotationNumber && isRealQuotationNumberToken(raw.quotationNumber)
        ? raw.quotationNumber.trim()
        : undefined;
    const normalized: Omit<PersistedQuotationTombstone, 'key' | 'deletedAt'> = {
      quotationId: raw.quotationId?.trim() || undefined,
      bookingId: raw.bookingId?.trim() || undefined,
      bookingCode: raw.bookingCode?.trim() || undefined,
      confirmationNumber: raw.confirmationNumber?.trim() || undefined,
      quotationNumber: cleanQuoteNum,
      customerName: raw.customerName?.trim() || undefined,
      jobTitle: raw.jobTitle?.trim() || undefined,
      reason: raw.reason || 'booking_cancelled',
    };
    const key = buildTombstoneKey(normalized);
    if (!key || key === '||||') continue;
    const deletedAt =
      typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt) && raw.deletedAt > 0
        ? raw.deletedAt
        : now;
    const prev = byKey.get(key);
    if (!prev || deletedAt > prev.deletedAt) {
      byKey.set(key, {
        key,
        ...prev,
        ...normalized,
        deletedAt: prev ? Math.max(prev.deletedAt, deletedAt) : deletedAt,
      });
      changed = true;
    }
  }
  if (!changed) return current;
  return savePersistedTombstones(Array.from(byKey.values()));
}

export function clearPersistedTombstonesForSavedQuotation(q: {
  id?: string;
  quoteNumber?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
}): void {
  const current = loadPersistedTombstones();
  if (current.length === 0) return;

  const qId = normalizeLookupToken(q.id);
  const qBookingTokens = collectNormalizedBookingKeySet(
    q.bookingId,
    q.bookingCode,
    q.confirmationNumber
  );
  const qNum =
    q.quoteNumber && isRealQuotationNumberToken(q.quoteNumber)
      ? normalizeQuoteNumberToken(q.quoteNumber)
      : '';

  let changed = false;
  const next: PersistedQuotationTombstone[] = [];
  for (const t of current) {
    const tId = normalizeLookupToken(t.quotationId);
    const tBookingTokens = collectNormalizedBookingKeySet(
      t.bookingId,
      t.bookingCode,
      t.confirmationNumber
    );
    const tNum =
      t.quotationNumber && isRealQuotationNumberToken(t.quotationNumber)
        ? normalizeQuoteNumberToken(t.quotationNumber)
        : '';

    const sameId = Boolean(qId && tId && qId === tId);
    const sameBooking = hasSetOverlap(qBookingTokens, tBookingTokens);
    if (sameId || sameBooking) {
      // Exact same quotation or booking was intentionally recreated/saved -> clear tombstone
      changed = true;
      continue;
    }

    // If a brand-new booking/quotation reused a freed quoteNumber, keep old booking tombstones intact
    // but strip the reused quotationNumber so it cannot accidentally block the new quotation.
    if (qNum && tNum && qNum === tNum) {
      changed = true;
      const updated = { ...t, quotationNumber: undefined };
      const rebuiltKey = buildTombstoneKey(updated);
      if (rebuiltKey && rebuiltKey !== '||||') {
        next.push({ ...updated, key: rebuiltKey });
      }
      continue;
    }

    next.push(t);
  }

  if (changed) {
    savePersistedTombstones(next);
  }
}

export function hasExplicitCancelledBookingMarker(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, any>;
  const candidates: Record<string, any>[] = [obj];
  for (const nestedKey of ['booking', 'bookingData', 'bookingInfo', 'record', 'quotationData']) {
    const nested = obj[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      candidates.push(nested as Record<string, any>);
    }
  }
  const hasFlag = candidates.some(
    (o) =>
      isTruthyFlag(o.deleteQuotation) ||
      isTruthyFlag(o.delete_quotation) ||
      isTruthyFlag(o.deleteLinkedQuotation) ||
      isTruthyFlag(o.cancelCompleted) ||
      isTruthyFlag(o.cancel_completed) ||
      isTruthyFlag(o.bookingCancelled) ||
      isTruthyFlag(o.booking_cancelled) ||
      isTruthyFlag(o.bookingCanceled) ||
      isTruthyFlag(o.booking_canceled) ||
      isTruthyFlag(o.bookingDeleted) ||
      isTruthyFlag(o.booking_deleted) ||
      isTruthyFlag(o.calendarDeleted) ||
      isTruthyFlag(o.calendar_deleted) ||
      isTruthyFlag(o.calendarEventDeleted) ||
      isTruthyFlag(o.calendar_event_deleted) ||
      isTruthyFlag(o.calendarRemoved) ||
      isTruthyFlag(o.calendar_removed) ||
      isTruthyFlag(o.appointmentDeleted) ||
      isTruthyFlag(o.appointment_deleted) ||
      isTruthyFlag(o.deleted) ||
      isTruthyFlag(o.isDeleted) ||
      isTruthyFlag(o.is_deleted) ||
      isTruthyFlag(o.quotationDeleted) ||
      isTruthyFlag(o.quotation_deleted) ||
      isTruthyFlag(o.cancelled) ||
      isTruthyFlag(o.canceled) ||
      isTruthyFlag(o.isCancelled) ||
      isTruthyFlag(o.is_cancelled) ||
      isTruthyFlag(o.isCanceled) ||
      isTruthyFlag(o.is_canceled) ||
      isTruthyFlag(o.noBooking) ||
      isTruthyFlag(o.no_booking) ||
      isFalseyExistsFlag(o.bookingExists) ||
      isFalseyExistsFlag(o.booking_exists) ||
      isFalseyExistsFlag(o.calendarExists) ||
      isFalseyExistsFlag(o.calendar_exists)
  );
  if (hasFlag) return true;

  const bookingStatusKeys = [
    'bookingStatus',
    'booking_status',
    'bookingState',
    'calendarStatus',
    'calendar_status',
    'appointmentStatus',
    'appointment_status',
  ];
  for (const o of candidates) {
    for (const k of bookingStatusKeys) {
      const val = o[k];
      if (
        typeof val === 'string' &&
        CANCELLED_OR_MISSING_STATUS_TOKENS.has(val.trim().toLowerCase().replace(/[-.\s]+/g, '_'))
      ) {
        return true;
      }
    }
  }
  return false;
}

export function hasBookingLinkCancelledSignal(raw: unknown): boolean {
  if (hasExplicitCancelledBookingMarker(raw)) return true;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const obj = raw as Record<string, any>;
  const topStatus = typeof obj.status === 'string' ? obj.status.trim().toUpperCase() : '';
  const nestedStatus =
    typeof obj.quotationData?.status === 'string'
      ? obj.quotationData.status.trim().toUpperCase()
      : '';
  return topStatus === 'CANCELLED' || topStatus === 'CANCELED' || nestedStatus === 'CANCELLED' || nestedStatus === 'CANCELED';
}

export function isQuotationBlockedByTombstone(
  item: {
    id?: string;
    quotationId?: string;
    quoteNumber?: string;
    quotationNumber?: string;
    bookingId?: string;
    bookingCode?: string;
    confirmationNumber?: string;
    updatedAt?: string;
    issuedAt?: string;
    createdAt?: string;
  } | null | undefined,
  tombstone: QuotationDeleteNotification & { deletedAt?: number }
): boolean {
  if (!item || !tombstone) return false;

  const tombDeletedMs =
    typeof tombstone.deletedAt === 'number' && Number.isFinite(tombstone.deletedAt)
      ? tombstone.deletedAt
      : 0;
  // Never let updatedAt/issuedAt bumps or clock skew bypass a tombstone.
  // Only allow an explicitly newly created quotation whose createdAt is clearly after deletion
  // (intentional re-saves also clear tombstones via clearPersistedTombstonesForSavedQuotation).
  const itemCreatedMs = item.createdAt ? new Date(item.createdAt).getTime() || 0 : 0;
  if (tombDeletedMs > 0 && itemCreatedMs > tombDeletedMs + 10_000) {
    return false;
  }

  // Prevent reused freed quoteNumber from blocking a distinct quotation/booking
  const itemId = normalizeLookupToken(item.id || item.quotationId);
  const tombId = normalizeLookupToken(tombstone.quotationId);
  const itemBookingIdSet = new Set(extractNormalizedBookingKeys(item.bookingId));
  const itemBookingCodeSet = new Set(extractNormalizedBookingKeys(item.bookingCode));
  const itemConfirmSet = new Set(extractNormalizedBookingKeys(item.confirmationNumber));
  const tombBookingIdSet = new Set(extractNormalizedBookingKeys(tombstone.bookingId));
  const tombBookingCodeSet = new Set(extractNormalizedBookingKeys(tombstone.bookingCode));
  const tombConfirmSet = new Set(extractNormalizedBookingKeys(tombstone.confirmationNumber));

  const rawItemQuoteNum = (item.quoteNumber || item.quotationNumber || '').trim();
  const itemQuoteNum =
    rawItemQuoteNum && isRealQuotationNumberToken(rawItemQuoteNum)
      ? normalizeQuoteNumberToken(rawItemQuoteNum)
      : '';
  const rawTombQuoteNum = (tombstone.quotationNumber || '').trim();
  const tombQuoteNum =
    rawTombQuoteNum && isRealQuotationNumberToken(rawTombQuoteNum)
      ? normalizeQuoteNumberToken(rawTombQuoteNum)
      : '';
  const hasQuoteNumOverlap = Boolean(itemQuoteNum && tombQuoteNum && itemQuoteNum === tombQuoteNum);

  const itemBookingSet = collectNormalizedBookingKeySet(
    item.bookingId,
    item.bookingCode,
    item.confirmationNumber,
    rawItemQuoteNum && !isStandardQuotationNumberFormat(rawItemQuoteNum) ? rawItemQuoteNum : undefined
  );
  const tombBookingSet = collectNormalizedBookingKeySet(
    tombstone.bookingId,
    tombstone.bookingCode,
    tombstone.confirmationNumber,
    rawTombQuoteNum && !isStandardQuotationNumberFormat(rawTombQuoteNum) ? rawTombQuoteNum : undefined,
    tombstone.quotationId &&
      !/^(?:quote|url|rec)[-_]/i.test(tombstone.quotationId) &&
      !isStandardQuotationNumberFormat(tombstone.quotationId)
      ? tombstone.quotationId
      : undefined
  );
  const hasBookingOverlap = hasSetOverlap(itemBookingSet, tombBookingSet);

  const hasSameFieldBookingConflict =
    !hasBookingOverlap &&
    Boolean(
      (itemBookingIdSet.size > 0 &&
        tombBookingIdSet.size > 0 &&
        !hasSetOverlap(itemBookingIdSet, tombBookingIdSet)) ||
        (itemBookingCodeSet.size > 0 &&
          tombBookingCodeSet.size > 0 &&
          !hasSetOverlap(itemBookingCodeSet, tombBookingCodeSet)) ||
        (itemConfirmSet.size > 0 &&
          tombConfirmSet.size > 0 &&
          !hasSetOverlap(itemConfirmSet, tombConfirmSet))
    );
  const hasCrossFieldDistinctBooking =
    !hasBookingOverlap &&
    itemBookingSet.size > 0 &&
    tombBookingSet.size > 0 &&
    !hasQuoteNumOverlap;

  if (hasSameFieldBookingConflict || hasCrossFieldDistinctBooking) {
    return false;
  }

  const hasDistinctNonSyntheticId = Boolean(
    itemId && tombId && itemId !== tombId && !itemId.startsWith('rec-') && !tombId.startsWith('rec-')
  );
  if (hasDistinctNonSyntheticId && !hasBookingOverlap) {
    if (!hasQuoteNumOverlap || tombstone.reason === 'quotation_deleted') {
      return false;
    }
  }

  return doesRecordOrQuotationMatchDeleteCriteria(item, tombstone);
}

export function filterQuotationsAgainstTombstones(
  items: Quotation[],
  extraTombstones: Array<QuotationDeleteNotification & { deletedAt?: number }> = []
): { kept: Quotation[]; removed: Quotation[] } {
  if (!Array.isArray(items) || items.length === 0) {
    return { kept: [], removed: [] };
  }
  const persisted = loadPersistedTombstones();
  const allTombstones =
    extraTombstones.length > 0 ? [...persisted, ...extraTombstones] : persisted;
  const kept: Quotation[] = [];
  const removed: Quotation[] = [];
  for (const q of items) {
    if (!q) continue;
    const isBlocked =
      hasExplicitCancelledBookingMarker(q) ||
      (allTombstones.length > 0 && allTombstones.some((t) => isQuotationBlockedByTombstone(q, t)));
    if (isBlocked) {
      removed.push(q);
    } else {
      kept.push(q);
    }
  }
  return { kept, removed };
}

const DELETE_EVENT_TOKENS = new Set([
  'kx_quotation_delete',
  'kx_quotation_deleted',
  'kx_quotation_cancel',
  'delete_quotation',
  'delete_linked_quotation',
  'quotation_delete',
  'quotation_deleted',
  'quotation_cancel',
  'quotation_cancelled',
  'quotation_canceled',
  'booking_cancelled',
  'booking_canceled',
  'booking_cancel',
  'kx_booking_cancel',
  'kx_booking_cancelled',
  'kx_booking_canceled',
  'booking_deleted',
  'kx_booking_deleted',
  'booking_removed',
  'booking_not_found',
  'cancel_booking',
  'cancel',
  'cancelled',
  'canceled',
  'delete',
  'deleted',
  'remove',
  'removed',
  'purge',
  'cleanup',
  'delete_booking',
  'remove_booking',
  'booking_cancellation_completed',
  'cancel_completed',
  'sync_booking_deleted',
  'sync_booking_cancelled',
  'sync_booking_canceled',
  'calendar_deleted',
  'calendar_event_deleted',
  'calendar_removed',
  'appointment_deleted',
  'event_deleted',
]);

const CANCELLED_OR_MISSING_STATUS_TOKENS = new Set([
  'cancelled',
  'canceled',
  'booking_cancelled',
  'booking_canceled',
  'deleted',
  'booking_deleted',
  'removed',
  'void',
  'not_found',
  'no_booking',
  'calendar_deleted',
  'appointment_deleted',
]);

function isTruthyFlag(val: unknown): boolean {
  return val === true || val === 1 || val === 'true' || val === '1';
}

function isFalseyExistsFlag(val: unknown): boolean {
  return val === false || val === 0 || val === 'false' || val === '0' || val === 'no';
}

/**
 * Parse inbound booking-cancellation / quotation-deletion / missing-booking notifications from
 * postMessage, BroadcastChannel, CustomEvent, API payloads, or localStorage storage events.
 */
export function parseQuotationDeleteNotification(
  rawData: unknown
): QuotationDeleteNotification | null {
  if (!rawData) return null;
  let rawObj: Record<string, any> | null = null;
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        rawObj = parsed as Record<string, any>;
      }
    } catch {
      return null;
    }
  } else if (typeof rawData === 'object' && !Array.isArray(rawData)) {
    rawObj = rawData as Record<string, any>;
  }
  if (!rawObj) return null;
  // Ignore outbound confirmation events emitted by this app itself to avoid cross-tab/iframe echo loops
  if (rawObj.source === 'kx-quotation-app') return null;

  const candidateObjects: Record<string, any>[] = [rawObj];
  for (const nestedKey of ['data', 'payload', 'record', 'booking', 'bookingData', 'bookingInfo', 'quotation', 'detail', 'result']) {
    const nested = rawObj[nestedKey];
    if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
      candidateObjects.push(nested as Record<string, any>);
    }
  }

  const pickStr = (keys: string[], maxLen = 128): string | undefined => {
    for (const obj of candidateObjects) {
      for (const k of keys) {
        const val = obj[k];
        if (typeof val === 'string' && val.trim()) {
          return val.trim().slice(0, maxLen);
        }
      }
    }
    return undefined;
  };

  const markerTokens = [
    pickStr(['type', 'event', 'eventType', 'eventName', 'messageType', 'action', 'command', 'op', 'operation', 'kind', 'mode'], 64)?.toLowerCase(),
    pickStr(['bookingStatus', 'booking_status', 'bookingState', 'calendarStatus', 'calendar_status', 'appointmentStatus'], 64)?.toLowerCase(),
    pickStr(['status', 'state'], 64)?.toLowerCase(),
  ]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.replace(/[-.\s]+/g, '_'));

  const hasDeleteFlag = candidateObjects.some(
    (o) =>
      isTruthyFlag(o.deleteQuotation) ||
      isTruthyFlag(o.delete_quotation) ||
      isTruthyFlag(o.deleteLinkedQuotation) ||
      isTruthyFlag(o.quotationDeleted) ||
      isTruthyFlag(o.quotation_deleted) ||
      isTruthyFlag(o.cancelCompleted) ||
      isTruthyFlag(o.cancel_completed) ||
      isTruthyFlag(o.bookingCancelled) ||
      isTruthyFlag(o.booking_cancelled) ||
      isTruthyFlag(o.bookingCanceled) ||
      isTruthyFlag(o.booking_canceled) ||
      isTruthyFlag(o.bookingDeleted) ||
      isTruthyFlag(o.booking_deleted) ||
      isTruthyFlag(o.calendarDeleted) ||
      isTruthyFlag(o.calendar_deleted) ||
      isTruthyFlag(o.calendarEventDeleted) ||
      isTruthyFlag(o.calendar_event_deleted) ||
      isTruthyFlag(o.calendarRemoved) ||
      isTruthyFlag(o.calendar_removed) ||
      isTruthyFlag(o.appointmentDeleted) ||
      isTruthyFlag(o.appointment_deleted) ||
      isTruthyFlag(o.cancelled) ||
      isTruthyFlag(o.canceled) ||
      isTruthyFlag(o.isCancelled) ||
      isTruthyFlag(o.is_cancelled) ||
      isTruthyFlag(o.isCanceled) ||
      isTruthyFlag(o.is_canceled) ||
      isTruthyFlag(o.deleted) ||
      isTruthyFlag(o.isDeleted) ||
      isTruthyFlag(o.is_deleted) ||
      isTruthyFlag(o.noBooking) ||
      isTruthyFlag(o.no_booking) ||
      isFalseyExistsFlag(o.bookingExists) ||
      isFalseyExistsFlag(o.booking_exists) ||
      isFalseyExistsFlag(o.calendarExists) ||
      isFalseyExistsFlag(o.calendar_exists) ||
      (isFalseyExistsFlag(o.exists) &&
        Boolean(
          o.bookingId ||
            o.booking_id ||
            o.bookingCode ||
            o.booking_code ||
            o.confirmationNumber ||
            o.confirmNo ||
            o.id ||
            o.code ||
            o.key ||
            o.target
        )) ||
      (isFalseyExistsFlag(o.found) &&
        Boolean(
          o.bookingId ||
            o.booking_id ||
            o.bookingCode ||
            o.booking_code ||
            o.confirmationNumber ||
            o.confirmNo ||
            o.id ||
            o.code ||
            o.key ||
            o.target
        ))
  );

  const hasCancelledOrMissingStatus = markerTokens.some((t) =>
    CANCELLED_OR_MISSING_STATUS_TOKENS.has(t)
  );
  const hasDeleteEvent =
    hasDeleteFlag ||
    hasCancelledOrMissingStatus ||
    markerTokens.some((t) => DELETE_EVENT_TOKENS.has(t));

  if (!hasDeleteEvent) return null;

  const genericId = pickStr(['id'], 128);
  const isQuoteStyleId = Boolean(
    genericId && (/^(?:quote|url|rec)[-_]/i.test(genericId) || isStandardQuotationNumberFormat(genericId))
  );
  const quotationId =
    pickStr(['quotationId', 'quotation_id', 'quoteId', 'quote_id'], 128) ||
    (genericId && /^quote[-_]/i.test(genericId) ? genericId : undefined);
  const bookingId =
    pickStr(['bookingId', 'booking_id'], 128) ||
    (genericId && !isQuoteStyleId ? genericId : undefined);
  const bookingCode = pickStr(
    [
      'bookingCode',
      'booking_code',
      'bookingRef',
      'booking_ref',
      'refCode',
      'ref_code',
      'bookingKey',
      'booking_key',
      'referenceNumber',
      'reference_number',
      'code',
      'ref',
      'key',
      'target',
    ],
    128
  );
  const confirmationNumber = pickStr(
    [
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
    ],
    128
  );
  const rawQuoteNo = pickStr(
    [
      'quotationNumber',
      'quotation_number',
      'quoteNumber',
      'quote_number',
      'quotationNo',
      'quotation_no',
      'quoteNo',
      'quote_no',
    ],
    128
  );
  const quotationNumber =
    rawQuoteNo && isRealQuotationNumberToken(rawQuoteNo) ? rawQuoteNo : undefined;

  if (!quotationId && !bookingId && !bookingCode && !confirmationNumber && !quotationNumber) {
    return null;
  }

  return {
    quotationId,
    bookingId,
    bookingCode,
    confirmationNumber,
    quotationNumber,
    customerName: pickStr(['customerName', 'customer_name', 'companyName'], 200),
    jobTitle: pickStr(['jobTitle', 'job_title', 'eventTitle', 'event_title'], 300),
    reason: markerTokens.some((t) => t.includes('cancel') || t.includes('deleted') || t.includes('removed') || t.includes('void') || t.includes('not_found'))
      ? 'booking_cancelled'
      : 'quotation_deleted',
  };
}

function normalizeDeleteSignature(n: QuotationDeleteNotification): string {
  return [
    normalizeLookupToken(n.quotationId),
    normalizeBookingKey(n.bookingId),
    normalizeBookingKey(n.bookingCode),
    normalizeBookingKey(n.confirmationNumber),
    n.quotationNumber && isRealQuotationNumberToken(n.quotationNumber)
      ? isStandardQuotationNumberFormat(n.quotationNumber)
        ? normalizeQuoteNumberToken(n.quotationNumber)
        : normalizeBookingKey(n.quotationNumber)
      : '',
  ].join('|');
}

function dedupeDeleteNotifications(items: QuotationDeleteNotification[]): QuotationDeleteNotification[] {
  const seen = new Set<string>();
  const out: QuotationDeleteNotification[] = [];
  for (const item of items) {
    const sig = normalizeDeleteSignature(item);
    if (!sig || sig === '||||' || seen.has(sig)) continue;
    seen.add(sig);
    out.push(item);
  }
  return out;
}

function buildActiveKeySetFromBookingEntries(entries: any[]): Set<string> {
  const active = new Set<string>();
  for (const entry of entries) {
    if (!entry) continue;
    if (typeof entry === 'string') {
      for (const tok of extractNormalizedBookingKeys(entry)) active.add(tok);
      continue;
    }
    if (typeof entry !== 'object') continue;
    if (parseQuotationDeleteNotification(entry)) continue;
    const keys = [
      entry.bookingId,
      entry.booking_id,
      entry.bookingCode,
      entry.booking_code,
      entry.bookingRef,
      entry.booking_ref,
      entry.confirmationNumber,
      entry.confirmation_number,
      entry.confirmNo,
      entry.confirm_no,
      entry.bookingNo,
      entry.booking_no,
      entry.code,
      entry.ref,
      entry.id,
    ];
    for (const k of keys) {
      if (typeof k === 'string' && k.trim()) {
        for (const tok of extractNormalizedBookingKeys(k)) active.add(tok);
      }
    }
  }
  return active;
}

/**
 * Reconcile booking-linked quotations against a known authoritative list of active bookings.
 * Returns delete notifications ONLY for quotations whose booking is missing from the full active set.
 */
export function buildOrphanBookingDeleteNotifications(
  activeQuotations: Quotation[],
  activeBookingKeySet: Set<string>
): QuotationDeleteNotification[] {
  if (!Array.isArray(activeQuotations) || activeQuotations.length === 0) return [];
  const out: QuotationDeleteNotification[] = [];
  for (const q of activeQuotations) {
    if (!q) continue;
    const keySet = collectNormalizedBookingKeySet(
      q.bookingId,
      q.bookingCode,
      q.confirmationNumber
    );
    if (keySet.size === 0) continue; // Standalone manual quotations are never auto-removed
    const stillExists = hasSetOverlap(keySet, activeBookingKeySet);
    if (!stillExists) {
      out.push({
        quotationId: q.id,
        bookingId: q.bookingId,
        bookingCode: q.bookingCode,
        confirmationNumber: q.confirmationNumber,
        quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : undefined,
        customerName: q.customer?.name,
        jobTitle: q.jobTitle,
        reason: 'booking_cancelled',
      });
    }
  }
  return dedupeDeleteNotifications(out);
}

/**
 * Parse batch booking-cancellation or authoritative full-booking-sync payloads
 * (zero network calls, O(N) local-first processing).
 */
export function parseBatchQuotationDeleteNotifications(
  rawData: unknown,
  activeQuotations: Quotation[] = []
): QuotationDeleteNotification[] {
  if (!rawData) return [];
  let parsed: any = rawData;
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return [];
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!parsed || typeof parsed !== 'object') return [];
  if (!Array.isArray(parsed) && parsed.source === 'kx-quotation-app') return [];

  const collected: QuotationDeleteNotification[] = [];

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      const notif = parseQuotationDeleteNotification(item);
      if (notif) collected.push(notif);
    }
    return dedupeDeleteNotifications(collected);
  }

  const single = parseQuotationDeleteNotification(parsed);
  if (single) collected.push(single);

  const root =
    parsed.payload && typeof parsed.payload === 'object' && !Array.isArray(parsed.payload)
      ? parsed.payload
      : parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
      ? parsed.data
      : parsed;

  const pushEntryOrKey = (item: unknown) => {
    if (!item) return;
    if (typeof item === 'string' && item.trim()) {
      const k = item.trim();
      collected.push({
        bookingId: k,
        bookingCode: k,
        confirmationNumber: k,
        reason: 'booking_cancelled',
      });
      return;
    }
    if (typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, any>;
      const direct = parseQuotationDeleteNotification({ ...obj, bookingCancelled: true });
      if (direct) collected.push(direct);
    }
  };

  for (const key of [
    'cancelledBookings',
    'canceledBookings',
    'deletedBookings',
    'removedBookings',
    'deletedCalendarEvents',
    'removedCalendarEvents',
  ]) {
    if (Array.isArray(root[key])) {
      for (const item of root[key]) pushEntryOrKey(item);
    }
  }
  for (const key of ['deletedBookingIds', 'cancelledBookingIds', 'canceledBookingIds', 'missingBookingIds']) {
    if (Array.isArray(root[key])) {
      for (const item of root[key]) pushEntryOrKey(item);
    }
  }

  const listArray = Array.isArray(root.bookings)
    ? root.bookings
    : Array.isArray(root.records)
    ? root.records
    : Array.isArray(root.list)
    ? root.list
    : Array.isArray(root.items)
    ? root.items
    : null;

  if (listArray) {
    for (const item of listArray) {
      const notif = parseQuotationDeleteNotification(item);
      if (notif) collected.push(notif);
    }
  }

  const hasFullSyncFlag =
    isTruthyFlag(parsed.isFullSync) ||
    isTruthyFlag(parsed.fullSync) ||
    isTruthyFlag(parsed.reconcileMissing) ||
    isTruthyFlag(root.isFullSync) ||
    isTruthyFlag(root.fullSync) ||
    isTruthyFlag(root.reconcileMissing) ||
    parsed.syncMode === 'full' ||
    root.syncMode === 'full' ||
    parsed.type === 'KX_BOOKING_FULL_SYNC' ||
    parsed.event === 'BOOKING_FULL_SYNC';

  const explicitActiveIds = Array.isArray(root.activeBookingIds)
    ? root.activeBookingIds
    : Array.isArray(root.existingBookingIds)
    ? root.existingBookingIds
    : null;

  if ((hasFullSyncFlag && listArray) || explicitActiveIds) {
    const activeEntries = [...(listArray || []), ...(explicitActiveIds || [])];
    const activeSet = buildActiveKeySetFromBookingEntries(activeEntries);
    collected.push(...buildOrphanBookingDeleteNotifications(activeQuotations, activeSet));
  }

  return dedupeDeleteNotifications(collected);
}

/**
 * Purely local-first check against same-origin booking stores in localStorage (if present).
 * Performs zero network calls and never deletes unless an authoritative local booking store
 * explicitly marks a booking cancelled/deleted or carries `_isFullSnapshot: true` without it.
 */
export function reconcileQuotationsWithLocalBookingStores(
  activeQuotations: Quotation[]
): QuotationDeleteNotification[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  if (!activeQuotations || activeQuotations.length === 0) return [];

  const candidateStoreKeys = [
    'kx_bookings',
    'kx_bookings_v1',
    'line_oa_kx_bookings',
    'line_oa_kx_bookings_v1',
    'booking_records_v1',
    'kx_calendar_bookings',
    'kx_calendar_events',
    'kx_calendar_events_v1',
  ];

  const notifications: QuotationDeleteNotification[] = [];
  for (const key of candidateStoreKeys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') continue;
      let list: any[] | null = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.bookings)
        ? parsed.bookings
        : Array.isArray(parsed.events)
        ? parsed.events
        : Array.isArray(parsed.items)
        ? parsed.items
        : Array.isArray(parsed.records)
        ? parsed.records
        : Array.isArray(parsed.data)
        ? parsed.data
        : null;

      if (!list) {
        list = Object.entries(parsed)
          .filter(([, val]) => val && typeof val === 'object' && !Array.isArray(val))
          .map(([mapKey, val]) => {
            const obj = val as Record<string, any>;
            return obj.bookingId || obj.confirmationNumber || obj.bookingCode
              ? obj
              : { ...obj, bookingId: mapKey };
          });
      }
      if (!list || list.length === 0) continue;

      for (const item of list) {
        const notif = parseQuotationDeleteNotification(item);
        if (notif) notifications.push(notif);
      }

      if (
        !Array.isArray(parsed) &&
        (parsed._isFullSnapshot === true || parsed.isFullSync === true || parsed.fullSync === true || parsed.reconcileMissing === true)
      ) {
        const activeSet = buildActiveKeySetFromBookingEntries(list);
        notifications.push(...buildOrphanBookingDeleteNotifications(activeQuotations, activeSet));
      }
    } catch {
      // ignore malformed local keys
    }
  }

  return dedupeDeleteNotifications(notifications);
}

/**
 * Parse a delete/cancellation notification directly from URL query/hash params.
 */
export function parseQuotationDeleteNotificationFromLocation(
  search: string,
  hash?: string,
  pathname?: string
): QuotationDeleteNotification | null {
  const params = parseBookingParamsFromSearch(search, hash, pathname);
  if (params.mode !== 'delete') return null;

  const quotationId = params.viewQuoteId?.trim() || undefined;
  const bookingId = params.bookingId?.trim() || undefined;
  const bookingCode = params.bookingCode?.trim() || undefined;
  const confirmationNumber = params.confirmationNumber?.trim() || undefined;
  const quotationNumber = isRealQuotationNumberToken(params.quoteNumber)
    ? params.quoteNumber!.trim()
    : undefined;

  if (!quotationId && !bookingId && !bookingCode && !confirmationNumber && !quotationNumber) {
    return null;
  }

  return {
    quotationId,
    bookingId,
    bookingCode,
    confirmationNumber,
    quotationNumber,
    customerName: params.customerName?.trim() || undefined,
    jobTitle: params.jobTitle?.trim() || params.eventTitle?.trim() || undefined,
    reason: 'booking_cancelled',
  };
}

export function doesRecordOrQuotationMatchDeleteCriteria(
  item: {
    id?: string;
    quotationId?: string;
    quoteNumber?: string;
    quotationNumber?: string;
    bookingId?: string;
    bookingCode?: string;
    confirmationNumber?: string;
  },
  criteria: QuotationDeleteNotification,
  matchedIds: Set<string> = new Set()
): boolean {
  const itemId = normalizeLookupToken(item.id || item.quotationId);
  if (itemId && matchedIds.has(itemId)) return true;

  const targetQuoteId = normalizeLookupToken(criteria.quotationId);
  const rawTargetQuoteNum = (criteria.quotationNumber || '').trim();
  const targetQuoteNum = isRealQuotationNumberToken(rawTargetQuoteNum)
    ? normalizeQuoteNumberToken(rawTargetQuoteNum)
    : '';

  const targetBookingIdSet = new Set(extractNormalizedBookingKeys(criteria.bookingId));
  const targetBookingCodeSet = new Set(extractNormalizedBookingKeys(criteria.bookingCode));
  const targetConfirmSet = new Set(extractNormalizedBookingKeys(criteria.confirmationNumber));

  if (
    !targetQuoteId &&
    targetBookingIdSet.size === 0 &&
    targetBookingCodeSet.size === 0 &&
    targetConfirmSet.size === 0 &&
    !targetQuoteNum
  ) {
    return false;
  }

  const itemBookingIdSet = new Set(extractNormalizedBookingKeys(item.bookingId));
  const itemBookingCodeSet = new Set(extractNormalizedBookingKeys(item.bookingCode));
  const itemConfirmSet = new Set(extractNormalizedBookingKeys(item.confirmationNumber));
  const rawItemQuoteNum = (item.quoteNumber || item.quotationNumber || '').trim();
  const itemQuoteNum = isRealQuotationNumberToken(rawItemQuoteNum)
    ? normalizeQuoteNumberToken(rawItemQuoteNum)
    : '';

  const targetBookingTokens = collectNormalizedBookingKeySet(
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber,
    rawTargetQuoteNum && !isStandardQuotationNumberFormat(rawTargetQuoteNum) ? rawTargetQuoteNum : undefined,
    criteria.quotationId &&
      !/^(?:quote|url|rec)[-_]/i.test(criteria.quotationId) &&
      !isStandardQuotationNumberFormat(criteria.quotationId)
      ? criteria.quotationId
      : undefined
  );
  const itemBookingTokens = collectNormalizedBookingKeySet(
    item.bookingId,
    item.bookingCode,
    item.confirmationNumber,
    rawItemQuoteNum && !isStandardQuotationNumberFormat(rawItemQuoteNum) ? rawItemQuoteNum : undefined
  );
  const hasBookingTokenOverlap = hasSetOverlap(targetBookingTokens, itemBookingTokens);
  const hasQuoteNumMatch = Boolean(targetQuoteNum && itemQuoteNum && itemQuoteNum === targetQuoteNum);
  const hasQuoteIdMatch = Boolean(
    targetQuoteId &&
      ((itemId && itemId === targetQuoteId) ||
        (itemQuoteNum && itemQuoteNum === normalizeQuoteNumberToken(criteria.quotationId)))
  );

  // Strict conflict guards:
  // 1) Never allow manual deletion of one quotationId to hit a different quotationId unless they share no quoteId conflict
  if (
    targetQuoteId &&
    itemId &&
    !hasQuoteIdMatch &&
    (criteria.reason === 'quotation_deleted' || (!hasBookingTokenOverlap && !hasQuoteNumMatch))
  ) {
    return false;
  }
  // 2) When there is NO overlap on normalized booking tokens and NO quotationId match
  //    (e.g. matching purely via a reused quotationNumber), strictly block differing booking identifiers
  if (!hasBookingTokenOverlap && !hasQuoteIdMatch) {
    if (
      targetBookingCodeSet.size > 0 &&
      itemBookingCodeSet.size > 0 &&
      !hasSetOverlap(targetBookingTokens, itemBookingCodeSet)
    ) {
      return false;
    }
    if (
      targetConfirmSet.size > 0 &&
      itemConfirmSet.size > 0 &&
      !hasSetOverlap(targetBookingTokens, itemConfirmSet)
    ) {
      return false;
    }
    if (
      targetBookingIdSet.size > 0 &&
      itemBookingIdSet.size > 0 &&
      !hasSetOverlap(targetBookingTokens, itemBookingIdSet) &&
      !hasSetOverlap(targetBookingIdSet, itemBookingTokens)
    ) {
      return false;
    }
  }

  if (hasQuoteIdMatch || hasBookingTokenOverlap) return true;
  if (hasQuoteNumMatch) return true;
  return false;
}

export interface LocalDeleteCleanupResult {
  removedQuotations: Quotation[];
  removedRecords: BookingQuotationRecord[];
  matchedIds: string[];
}

export interface FullLocalCachePurgeResult extends LocalDeleteCleanupResult {
  purgedCount: number;
  freedQuoteNumbers: Array<{
    quoteNumber: string;
    bookingId?: string;
    bookingCode?: string;
    confirmationNumber?: string;
    customerName?: string;
    jobTitle?: string;
    reason: 'booking_cancelled' | 'quotation_deleted';
  }>;
}

/**
 * Sweep all localStorage & sessionStorage quotation/booking/prefill caches against
 * active tombstones + explicit cancelled-booking markers in O(N) with zero network requests.
 * Returns purged items and freed quotation numbers so callers can immediately release them.
 */
export function purgeTombstonedAndCancelledLocalCaches(
  extraTombstones: Array<QuotationDeleteNotification & { deletedAt?: number }> = []
): FullLocalCachePurgeResult {
  const removedQuotations: Quotation[] = [];
  const removedRecords: BookingQuotationRecord[] = [];
  const matchedIdSet = new Set<string>();
  const freedByLower = new Map<string, FullLocalCachePurgeResult['freedQuoteNumbers'][number]>();
  let purgedCount = 0;

  if (typeof window === 'undefined' || !window.localStorage) {
    return {
      removedQuotations,
      removedRecords,
      matchedIds: [],
      purgedCount: 0,
      freedQuoteNumbers: [],
    };
  }

  const persistedTombstones = loadPersistedTombstones();
  const allTombstones =
    extraTombstones.length > 0 ? [...persistedTombstones, ...extraTombstones] : persistedTombstones;

  const isBlockedEntry = (entry: any): boolean => {
    if (!entry || typeof entry !== 'object') return false;
    if (hasExplicitCancelledBookingMarker(entry)) return true;
    return allTombstones.some((t) => isQuotationBlockedByTombstone(entry, t));
  };

  const trackRemovedEntry = (entry: any) => {
    if (!entry || typeof entry !== 'object') return;
    purgedCount += 1;
    const rawId = entry.id || entry.quotationId;
    if (typeof rawId === 'string' && rawId.trim()) {
      matchedIdSet.add(normalizeLookupToken(rawId));
    }
    const rawNo = String(entry.quoteNumber || entry.quotationNumber || '').trim();
    if (rawNo && isRealQuotationNumberToken(rawNo)) {
      const lower = rawNo.toLowerCase();
      if (!freedByLower.has(lower)) {
        freedByLower.set(lower, {
          quoteNumber: rawNo,
          bookingId: typeof entry.bookingId === 'string' ? entry.bookingId.trim() || undefined : undefined,
          bookingCode: typeof entry.bookingCode === 'string' ? entry.bookingCode.trim() || undefined : undefined,
          confirmationNumber:
            typeof entry.confirmationNumber === 'string' ? entry.confirmationNumber.trim() || undefined : undefined,
          customerName:
            typeof entry.customerName === 'string'
              ? entry.customerName.trim() || undefined
              : typeof entry.customer?.name === 'string'
              ? entry.customer.name.trim() || undefined
              : undefined,
          jobTitle: typeof entry.jobTitle === 'string' ? entry.jobTitle.trim() || undefined : undefined,
          reason: 'booking_cancelled',
        });
      }
    }
  };

  const listKeys = [
    'kx_quotations_fallback_cache_v1',
    'kx_quotations_app_v1',
    'kx_quotations_data_v2',
    'kx_quotations_realtime_cache',
  ];

  for (const key of listKeys) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) continue;
      const kept: Quotation[] = [];
      let changed = false;
      for (const q of parsed as Quotation[]) {
        if (q && isBlockedEntry(q)) {
          removedQuotations.push(q);
          trackRemovedEntry(q);
          changed = true;
        } else {
          kept.push(q);
        }
      }
      if (changed) {
        window.localStorage.setItem(key, JSON.stringify(kept));
      }
    } catch {
      // ignore
    }
  }

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Record<string, BookingQuotationRecord>;
      let changed = false;
      for (const [k, rec] of Object.entries(map)) {
        if (rec && (isBlockedEntry(rec) || (rec.quotationData && isBlockedEntry(rec.quotationData)))) {
          removedRecords.push(rec);
          trackRemovedEntry(rec);
          if (rec.quotationData) {
            removedQuotations.push(rec.quotationData);
            trackRemovedEntry(rec.quotationData);
          }
          delete map[k];
          changed = true;
        }
      }
      if (changed) {
        window.localStorage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
      }
    }
  } catch {
    // ignore
  }

  const scanStorage = (storage: Storage) => {
    try {
      const keysToScan: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k) keysToScan.push(k);
      }

      for (const key of keysToScan) {
        const lowerKey = key.toLowerCase();
        const isPerBookingQuote = key.startsWith(KX_BOOKING_QUOTATION_PREFIX);
        const isLatestKey =
          key === KX_LATEST_BOOKING_QUOTATION_KEY ||
          key === LINE_OA_KX_QUOTATION_KEY ||
          key === 'print_quotation_data';
        const isPrefillKey =
          lowerKey.startsWith('kx_quotation_prefill_') ||
          lowerKey.startsWith('line_oa_kx_booking_') ||
          lowerKey.startsWith('kx_booking_prefill_') ||
          lowerKey.startsWith('booking_prefill_') ||
          BOOKING_PREFILL_LOCAL_KEYS.includes(key);

        if (!isPerBookingQuote && !isLatestKey && !isPrefillKey) continue;

        try {
          const raw = storage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object') continue;

          if (isPrefillKey) {
            const prefill = parseBookingPrefillFromObject(parsed);
            const prefillTarget = {
              id: prefill?.viewQuoteId,
              quoteNumber: prefill?.quoteNumber,
              bookingId: prefill?.bookingId,
              bookingCode: prefill?.bookingCode,
              confirmationNumber: prefill?.confirmationNumber,
            };
            if (hasExplicitCancelledBookingMarker(parsed) || isBlockedEntry(prefillTarget)) {
              storage.removeItem(key);
              purgedCount += 1;
            }
            continue;
          }

          const targetObj = parsed.record && typeof parsed.record === 'object' ? parsed.record : parsed;
          const nestedData = targetObj.quotationData || parsed.quotationData || parsed.quotation;
          if (isBlockedEntry(targetObj) || (nestedData && isBlockedEntry(nestedData))) {
            if (targetObj.quotationId) {
              removedRecords.push(targetObj as BookingQuotationRecord);
            } else if (Array.isArray(targetObj.items)) {
              removedQuotations.push(targetObj as Quotation);
            }
            trackRemovedEntry(targetObj);
            if (nestedData) trackRemovedEntry(nestedData);
            storage.removeItem(key);
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  };

  scanStorage(window.localStorage);
  if (typeof window.sessionStorage !== 'undefined') {
    scanStorage(window.sessionStorage);
  }

  return {
    removedQuotations,
    removedRecords,
    matchedIds: Array.from(matchedIdSet),
    purgedCount,
    freedQuoteNumbers: Array.from(freedByLower.values()),
  };
}

/**
 * Remove only quotations and booking-linked records strictly matching `criteria` across localStorage and sessionStorage.
 * Leaves all unrelated bookings intact and performs zero network requests.
 */
export function deleteQuotationRecordsLocallyByCriteria(
  criteria: QuotationDeleteNotification,
  extraMatchedIds: string[] = []
): LocalDeleteCleanupResult {
  const removedQuotations: Quotation[] = [];
  const removedRecords: BookingQuotationRecord[] = [];
  const matchedIdSet = new Set<string>(
    extraMatchedIds.map((id) => normalizeLookupToken(id)).filter(Boolean)
  );
  if (criteria.quotationId) {
    matchedIdSet.add(normalizeLookupToken(criteria.quotationId));
  }

  if (typeof window === 'undefined' || !window.localStorage) {
    return { removedQuotations, removedRecords, matchedIds: Array.from(matchedIdSet) };
  }

  const listKeys = [
    'kx_quotations_fallback_cache_v1',
    'kx_quotations_app_v1',
    'kx_quotations_data_v2',
    'kx_quotations_realtime_cache',
  ];

  const storages: Storage[] = [window.localStorage];
  if (typeof window.sessionStorage !== 'undefined') {
    storages.push(window.sessionStorage);
  }

  // First pass: collect matching IDs from quotation lists & booking map across both localStorage & sessionStorage
  for (const storage of storages) {
    for (const key of listKeys) {
      try {
        const raw = storage.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) continue;
        const kept: Quotation[] = [];
        let changed = false;
        for (const q of parsed as Quotation[]) {
          if (q && doesRecordOrQuotationMatchDeleteCriteria(q, criteria, matchedIdSet)) {
            removedQuotations.push(q);
            if (q.id) matchedIdSet.add(normalizeLookupToken(q.id));
            changed = true;
          } else {
            kept.push(q);
          }
        }
        if (changed) {
          storage.setItem(key, JSON.stringify(kept));
        }
      } catch {
        // ignore
      }
    }

    // Clean booking map
    try {
      const rawMap = storage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
      if (rawMap) {
        const map = JSON.parse(rawMap) as Record<string, BookingQuotationRecord>;
        let changed = false;
        for (const [k, rec] of Object.entries(map)) {
          if (!rec) continue;
          const mapKeyProbe =
            !rec.bookingId && !rec.bookingCode && !rec.confirmationNumber
              ? { ...rec, bookingCode: k }
              : rec;
          if (
            doesRecordOrQuotationMatchDeleteCriteria(mapKeyProbe, criteria, matchedIdSet) ||
            (rec.quotationData &&
              doesRecordOrQuotationMatchDeleteCriteria(rec.quotationData, criteria, matchedIdSet))
          ) {
            removedRecords.push(rec);
            if (rec.quotationId) matchedIdSet.add(normalizeLookupToken(rec.quotationId));
            if (rec.quotationData) removedQuotations.push(rec.quotationData);
            delete map[k];
            changed = true;
          }
        }
        if (changed) {
          storage.setItem(KX_BOOKING_QUOTATIONS_MAP_KEY, JSON.stringify(map));
        }
      }
    } catch {
      // ignore
    }

    // Clean per-booking keys, latest pointers, print snapshots, and matching pending prefill keys
    try {
      const keysToScan: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k) keysToScan.push(k);
      }

      for (const key of keysToScan) {
        const lowerKey = key.toLowerCase();
        const isPerBookingQuote = key.startsWith(KX_BOOKING_QUOTATION_PREFIX);
        const isLatestKey =
          key === KX_LATEST_BOOKING_QUOTATION_KEY ||
          key === LINE_OA_KX_QUOTATION_KEY ||
          key === 'print_quotation_data';
        const isPrefillKey =
          lowerKey.startsWith('kx_quotation_prefill_') ||
          lowerKey.startsWith('line_oa_kx_booking_') ||
          lowerKey.startsWith('kx_booking_prefill_') ||
          lowerKey.startsWith('booking_prefill_') ||
          BOOKING_PREFILL_LOCAL_KEYS.includes(key);

        if (!isPerBookingQuote && !isLatestKey && !isPrefillKey) continue;

        try {
          const raw = storage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (!parsed || typeof parsed !== 'object') continue;

          if (isPrefillKey) {
            const prefill = parseBookingPrefillFromObject(parsed);
            const prefillIdTarget = {
              id: prefill?.viewQuoteId,
              quoteNumber: prefill?.quoteNumber,
              bookingId: prefill?.bookingId,
              bookingCode: prefill?.bookingCode,
              confirmationNumber: prefill?.confirmationNumber,
            };
            if (doesRecordOrQuotationMatchDeleteCriteria(prefillIdTarget, criteria, matchedIdSet)) {
              storage.removeItem(key);
            }
            continue;
          }

          const targetObj = parsed.record && typeof parsed.record === 'object' ? parsed.record : parsed;
          const nestedData = targetObj.quotationData || parsed.quotationData || parsed.quotation;
          const keySuffix = isPerBookingQuote ? key.slice(KX_BOOKING_QUOTATION_PREFIX.length) : '';
          const probedTarget =
            keySuffix && !targetObj.bookingId && !targetObj.bookingCode && !targetObj.confirmationNumber
              ? { ...targetObj, bookingCode: keySuffix }
              : targetObj;
          if (
            doesRecordOrQuotationMatchDeleteCriteria(probedTarget, criteria, matchedIdSet) ||
            (nestedData &&
              doesRecordOrQuotationMatchDeleteCriteria(nestedData, criteria, matchedIdSet))
          ) {
            if (targetObj.quotationId) {
              removedRecords.push(targetObj as BookingQuotationRecord);
              matchedIdSet.add(normalizeLookupToken(targetObj.quotationId));
            } else if (Array.isArray(targetObj.items)) {
              removedQuotations.push(targetObj as Quotation);
              if (targetObj.id) matchedIdSet.add(normalizeLookupToken(targetObj.id));
            }
            if (nestedData && Array.isArray(nestedData.items)) {
              removedQuotations.push(nestedData as Quotation);
              if (nestedData.id) matchedIdSet.add(normalizeLookupToken(nestedData.id));
            }
            storage.removeItem(key);
          }
        } catch {
          // ignore invalid JSON
        }
      }
    } catch {
      // ignore
    }

    // Second pass on listKeys if booking map discovered additional quotationIds
    if (matchedIdSet.size > 0) {
      for (const key of listKeys) {
        try {
          const raw = storage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) continue;
          const kept: Quotation[] = [];
          let changed = false;
          for (const q of parsed as Quotation[]) {
            if (q?.id && matchedIdSet.has(normalizeLookupToken(q.id))) {
              removedQuotations.push(q);
              changed = true;
            } else {
              kept.push(q);
            }
          }
          if (changed) {
            storage.setItem(key, JSON.stringify(kept));
          }
        } catch {
          // ignore
        }
      }
    }
  }

  return {
    removedQuotations,
    removedRecords,
    matchedIds: Array.from(matchedIdSet),
  };
}

/**
 * Notify same-origin tabs/windows when a booking-linked quotation is deleted and its number freed.
 */
export function notifyBookingQuotationDeleted(info: {
  quotationId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  freedQuoteNumbers?: string[];
  reason?: 'booking_cancelled' | 'quotation_deleted';
}): void {
  if (typeof window === 'undefined') return;
  const payload = {
    type: 'KX_QUOTATION_DELETED',
    event: 'QUOTATION_DELETED',
    source: 'kx-quotation-app',
    ...info,
    timestamp: Date.now(),
  };

  try {
    window.dispatchEvent(new CustomEvent('kx-quotation-deleted', { detail: payload }));
  } catch {
    // ignore
  }

  if (typeof BroadcastChannel !== 'undefined') {
    const channels = ['kx-quotation-events', 'kx_booking_quotations', 'line-oa-kx-quotation'];
    for (const channelName of channels) {
      try {
        const bc = new BroadcastChannel(channelName);
        bc.postMessage(payload);
        bc.close();
      } catch {
        // ignore
      }
    }
  }

  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, '*');
    }
  } catch {
    // ignore
  }

  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
    }
  } catch {
    // ignore
  }
}

/**
 * Notify origin window (window.opener / window.parent), BroadcastChannel subscribers,
 * and localStorage / StorageEvent listeners immediately after saving a booking quotation.
 */
export function notifyBookingQuotationSaved(record: BookingQuotationRecord): void {
  if (typeof window === 'undefined') return;

  const compactRecord: BookingQuotationRecord = {
    ...record,
    quotationData: record.quotationData
      ? createCompactQuotationSnapshot(record.quotationData)
      : undefined,
  };

  const eventVersion =
    compactRecord.fileUpdatedAt ||
    compactRecord.updatedAt ||
    compactRecord.issuedAt ||
    Date.now();
  const docVersion =
    compactRecord.updatedAt ||
    compactRecord.fileUpdatedAt ||
    compactRecord.issuedAt ||
    Date.now();
  const rawPrimaryFileUrl = compactRecord.driveUrl || compactRecord.fileUrl;
  const versionedPrimaryFileUrl = appendCacheBuster(rawPrimaryFileUrl, eventVersion) || rawPrimaryFileUrl;
  const versionedDriveUrl = compactRecord.driveUrl
    ? appendCacheBuster(compactRecord.driveUrl, eventVersion) || compactRecord.driveUrl
    : undefined;
  const versionedPdfUrl = appendCacheBuster(compactRecord.pdfUrl, eventVersion) || compactRecord.pdfUrl;
  const versionedDocUrl = appendCacheBuster(compactRecord.documentUrl, docVersion) || compactRecord.documentUrl;

  const payload = {
    type: 'KX_QUOTATION_SAVED',
    event: 'QUOTATION_SAVED',
    source: 'kx-quotation-app',
    bookingId: compactRecord.bookingId,
    bookingCode: compactRecord.bookingCode,
    confirmationNumber: compactRecord.confirmationNumber,
    quotationId: compactRecord.quotationId,
    quotationNumber: compactRecord.quotationNumber,
    quoteNumber: compactRecord.quoteNumber,
    quotationUrl: appendCacheBuster(compactRecord.quotationUrl, docVersion) || compactRecord.quotationUrl,
    fileUrl: versionedPrimaryFileUrl,
    pdfUrl: versionedPdfUrl,
    driveUrl: versionedDriveUrl,
    fileId: compactRecord.fileId,
    fileUpdatedAt: compactRecord.fileUpdatedAt,
    updatedAt: compactRecord.updatedAt,
    url: versionedDriveUrl || versionedPrimaryFileUrl,
    documentUrl: versionedDocUrl,
    viewUrl: appendCacheBuster(compactRecord.viewUrl, docVersion) || compactRecord.viewUrl,
    printUrl: appendCacheBuster(compactRecord.printUrl, docVersion) || compactRecord.printUrl,
    apiUrl: compactRecord.apiUrl,
    fileName: compactRecord.fileName,
    issuedAt: compactRecord.issuedAt,
    status: compactRecord.status,
    totalAmount: compactRecord.totalAmount,
    customerCode:
      compactRecord.customerCode || compactRecord.quotationData?.customer?.customerCode,
    customerName: compactRecord.customerName,
    jobTitle: compactRecord.jobTitle,
    quotationData: compactRecord.quotationData,
    record: compactRecord,
    data: compactRecord,
    timestamp: Date.now(),
  };

  // 1. Save to localStorage + dispatch StorageEvent & CustomEvent
  saveBookingQuotationToLocalStorage(compactRecord);

  try {
    const serialized = JSON.stringify(payload);
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: LINE_OA_KX_QUOTATION_KEY,
        newValue: serialized,
        storageArea: window.localStorage,
        url: window.location.href,
      })
    );
  } catch {
    // ignore synthetic StorageEvent unsupported environments
  }

  try {
    window.dispatchEvent(
      new CustomEvent('kx-quotation-saved', { detail: payload })
    );
  } catch {
    // ignore
  }

  // 2. Broadcast across same-origin tabs/windows via BroadcastChannel
  if (typeof BroadcastChannel !== 'undefined') {
    const channels = ['kx-quotation-events', 'kx_booking_quotations', 'line-oa-kx-quotation'];
    for (const channelName of channels) {
      try {
        const bc = new BroadcastChannel(channelName);
        bc.postMessage(payload);
        bc.close();
      } catch {
        // ignore BroadcastChannel errors
      }
    }
  }

  // 3. Notify window.opener (popup flow from line-oa-kx)
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(payload, '*');
    }
  } catch {
    // ignore cross-origin opener errors
  }

  // 4. Notify window.parent (iframe embed flow from line-oa-kx)
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
    }
  } catch {
    // ignore cross-origin parent errors
  }
}

/**
 * Append real quotationNumber, quotationId, bookingId, confirmationNumber, status, and documentUrl
 * onto callbackUrl so returning to LINE OA KX carries the exact quotation number.
 */
export function appendQuotationInfoToCallbackUrl(
  callbackUrl: string,
  quotation: Quotation
): string {
  try {
    const url = new URL(callbackUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return callbackUrl;

    // Strip any bloated raw payload params previously attached to callbackUrl
    for (const bloatedKey of Array.from(url.searchParams.keys())) {
      if (BLOATED_URL_PARAM_KEYS.has(bloatedKey)) {
        url.searchParams.delete(bloatedKey);
      }
    }

    const realNumber = (quotation.quoteNumber || '').trim();
    if (realNumber) {
      url.searchParams.set('quotationNumber', realNumber);
    }
    if (quotation.id) {
      url.searchParams.set('quotationId', quotation.id);
    }
    if (quotation.bookingId) {
      url.searchParams.set('bookingId', quotation.bookingId);
    }
    if (quotation.bookingCode) {
      url.searchParams.set('bookingCode', quotation.bookingCode);
    }
    if (quotation.confirmationNumber) {
      url.searchParams.set('confirmationNumber', quotation.confirmationNumber);
    }
    if (quotation.status) {
      url.searchParams.set('status', quotation.status);
    }
    if (quotation.customer?.customerCode?.trim()) {
      url.searchParams.set('customerCode', quotation.customer.customerCode.trim());
    }
    const docVer = quotation.updatedAt || quotation.fileUpdatedAt || quotation.issuedAt;
    const fileVer = quotation.fileUpdatedAt || quotation.updatedAt || quotation.issuedAt;
    const shortDocUrl = sanitizeShortQuotationUrl(quotation.documentUrl, quotation);
    if (shortDocUrl) {
      url.searchParams.set('documentUrl', appendCacheBuster(shortDocUrl, docVer) || shortDocUrl);
    }
    const driveUrl = getQuotationDriveUrl(quotation);
    if (driveUrl) {
      url.searchParams.set('fileUrl', appendCacheBuster(driveUrl, fileVer) || driveUrl);
    }
    if (quotation.fileId?.trim()) {
      url.searchParams.set('fileId', quotation.fileId.trim());
    }
    const resolvedUsageDate = resolveQuotationUsageDate(quotation);
    const canonicalFileName = isRealQuotationNumberToken(quotation.quoteNumber)
      ? buildQuotationPdfFileName(quotation.quoteNumber, 'both', resolvedUsageDate, quotation.issueDate)
      : quotation.fileName?.trim();
    if (canonicalFileName) {
      url.searchParams.set('fileName', canonicalFileName);
    }
    if (fileVer) {
      const ts = resolveVersionTimestampMs(fileVer);
      if (ts) url.searchParams.set('v', ts);
    }
    return url.toString();
  } catch {
    return callbackUrl;
  }
}

export interface QuotationLookupCriteria {
  quoteId?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  customerCode?: string;
}

export function normalizeLookupToken(val?: string): string {
  return (val || '').trim().toLowerCase();
}

export function normalizeQuoteNumberToken(val?: string): string {
  return (val || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '')
    .replace(/-/g, '/');
}

const STANDARD_QUOTE_NUMBER_RE =
  /^(?:[a-z0-9_-]+\/\d+\/\d{1,2}\/\d{2,4}|[a-z0-9]+-\d{4,6}-\d+|[a-z0-9]+-\d+-\d{1,2}-\d{2,4})$/i;
const INTERNAL_QUOTE_ID_RE = /^(?:quote|url|rec)[-_].+$/i;
const BOOKING_KEY_PREFIX_RE =
  /^(?:confirmation|confirm|booking|book|reservation|res|cf|bk|ref|kx)(?:[-_:\/.\s]+|(?=(?:confirmation|confirm|booking|book|reservation|res|cf|bk|ref|kx|\d)))/i;

export function isStandardQuotationNumberFormat(val?: string): boolean {
  const clean = (val || '').trim();
  if (!clean) return false;
  return STANDARD_QUOTE_NUMBER_RE.test(clean);
}

/**
 * Normalize a booking/quotation reference key by stripping common prefixes (CF-, BK-, KX-, REF-, RES-)
 * so "KX-8650", "CF-KX-8650", and "8650" map to the same canonical key ("8650"),
 * while standard multi-part quotation numbers like "KX/002/12/69" stay preserved as "kx/002/12/69".
 */
export function normalizeBookingKey(raw?: unknown): string {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();

  if (STANDARD_QUOTE_NUMBER_RE.test(trimmed)) {
    return normalizeQuoteNumberToken(trimmed);
  }
  if (INTERNAL_QUOTE_ID_RE.test(trimmed)) {
    return lower;
  }

  let current = lower.replace(/^[\s#]+/, '');
  for (let i = 0; i < 4; i++) {
    const next = current.replace(BOOKING_KEY_PREFIX_RE, '').replace(/^[-_:\/.\s]+/, '');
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

export function extractNormalizedBookingKeys(raw?: unknown): string[] {
  if (typeof raw !== 'string' && typeof raw !== 'number') return [];
  const trimmed = String(raw).trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();

  if (STANDARD_QUOTE_NUMBER_RE.test(trimmed)) {
    const qTok = normalizeQuoteNumberToken(trimmed);
    return Array.from(new Set([lower, qTok].filter(Boolean)));
  }
  if (INTERNAL_QUOTE_ID_RE.test(trimmed)) {
    return [lower];
  }

  const keys = new Set<string>();
  keys.add(lower);
  const compactInitial = lower.replace(/[-_:\/.\s]+/g, '');
  if (compactInitial) keys.add(compactInitial);

  let current = lower.replace(/^[\s#]+/, '');
  for (let i = 0; i < 4; i++) {
    const next = current.replace(BOOKING_KEY_PREFIX_RE, '').replace(/^[-_:\/.\s]+/, '');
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

  const canonical = normalizeBookingKey(trimmed);
  if (canonical) keys.add(canonical);

  return Array.from(keys);
}

export function collectNormalizedBookingKeySet(...values: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const v of values) {
    for (const k of extractNormalizedBookingKeys(v)) {
      out.add(k);
    }
  }
  return out;
}

function hasSetOverlap(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const item of a) {
    if (b.has(item)) return true;
  }
  return false;
}

export function doesBookingCriteriaMatchQuotation(
  q: {
    bookingId?: string;
    bookingCode?: string;
    confirmationNumber?: string;
    quoteNumber?: string;
  },
  criteria: {
    bookingId?: string;
    bookingCode?: string;
    confirmationNumber?: string;
    quotationNumber?: string;
  }
): boolean {
  const qSet = collectNormalizedBookingKeySet(
    q.bookingId,
    q.bookingCode,
    q.confirmationNumber,
    q.quoteNumber && !isStandardQuotationNumberFormat(q.quoteNumber) ? q.quoteNumber : undefined
  );
  const cSet = collectNormalizedBookingKeySet(
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber,
    criteria.quotationNumber && !isStandardQuotationNumberFormat(criteria.quotationNumber)
      ? criteria.quotationNumber
      : undefined
  );
  return hasSetOverlap(qSet, cSet);
}

/**
 * Strictly score how well a Quotation matches the requested lookup criteria.
 * - Requires at least one primary booking/quotation identifier (`quoteId`, `bookingId`, `bookingCode`, `confirmationNumber`, or real `quotationNumber`).
 * - Never matches solely by `customerCode`.
 * - Rejects immediately (returns 0) if any specified identifier conflicts with the candidate's stored identifier.
 */
export function scoreQuotationMatch(
  q: Partial<Quotation> | null | undefined,
  criteria: QuotationLookupCriteria
): number {
  if (!q) return 0;

  const targetQuoteId = normalizeLookupToken(criteria.quoteId);
  const targetBookingId = normalizeLookupToken(criteria.bookingId);
  const targetBookingCode = normalizeLookupToken(criteria.bookingCode);
  const targetConfirm = normalizeLookupToken(criteria.confirmationNumber);
  const rawTargetQuoteNum = (criteria.quotationNumber || '').trim();
  const targetQuoteNum = isRealQuotationNumberToken(rawTargetQuoteNum)
    ? normalizeQuoteNumberToken(rawTargetQuoteNum)
    : '';
  const targetCustomerCode = normalizeLookupToken(criteria.customerCode);

  const hasPrimaryCriteria = Boolean(
    targetQuoteId || targetBookingId || targetBookingCode || targetConfirm || targetQuoteNum
  );
  if (!hasPrimaryCriteria) return 0;

  const qId = normalizeLookupToken(q.id);
  const rawQNum = (q.quoteNumber || '').trim();
  const qNum = isRealQuotationNumberToken(rawQNum) ? normalizeQuoteNumberToken(rawQNum) : '';
  const qBookingId = normalizeLookupToken(q.bookingId);
  const qBookingCode = normalizeLookupToken(q.bookingCode);
  const qConfirm = normalizeLookupToken(q.confirmationNumber);
  const qCustomerCode = normalizeLookupToken(q.customer?.customerCode);

  const targetBookingIdSet = new Set(extractNormalizedBookingKeys(criteria.bookingId));
  const targetBookingCodeSet = new Set(extractNormalizedBookingKeys(criteria.bookingCode));
  const targetConfirmSet = new Set(extractNormalizedBookingKeys(criteria.confirmationNumber));
  const qBookingIdSet = new Set(extractNormalizedBookingKeys(q.bookingId));
  const qBookingCodeSet = new Set(extractNormalizedBookingKeys(q.bookingCode));
  const qConfirmSet = new Set(extractNormalizedBookingKeys(q.confirmationNumber));

  const targetAllBookingSet = collectNormalizedBookingKeySet(
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber
  );
  const qAllBookingSet = collectNormalizedBookingKeySet(
    q.bookingId,
    q.bookingCode,
    q.confirmationNumber
  );
  const hasAnyNormalizedBookingOverlap = hasSetOverlap(targetAllBookingSet, qAllBookingSet);

  // 1. Strict Conflict Rejection across every specified primary identifier
  if (targetQuoteId) {
    const matchesIdOrNum =
      (qId && qId === targetQuoteId) ||
      (qNum && qNum === normalizeQuoteNumberToken(criteria.quoteId));
    if (qId && !matchesIdOrNum) return 0;
  }

  if (targetBookingIdSet.size > 0) {
    if (
      qBookingIdSet.size > 0 &&
      !hasSetOverlap(qBookingIdSet, targetBookingIdSet) &&
      !hasAnyNormalizedBookingOverlap
    ) {
      return 0;
    }
  }

  if (targetBookingCodeSet.size > 0) {
    if (
      qBookingCodeSet.size > 0 &&
      !hasSetOverlap(qBookingCodeSet, targetBookingCodeSet) &&
      !hasAnyNormalizedBookingOverlap
    ) {
      return 0;
    }
    if (
      qBookingCodeSet.size === 0 &&
      qConfirmSet.size > 0 &&
      !hasSetOverlap(qConfirmSet, targetBookingCodeSet) &&
      (targetConfirmSet.size === 0 || !hasSetOverlap(qConfirmSet, targetConfirmSet))
    ) {
      return 0;
    }
  }

  if (targetConfirmSet.size > 0) {
    if (
      qConfirmSet.size > 0 &&
      !hasSetOverlap(qConfirmSet, targetConfirmSet) &&
      !hasAnyNormalizedBookingOverlap
    ) {
      return 0;
    }
    if (
      qConfirmSet.size === 0 &&
      qBookingCodeSet.size > 0 &&
      !hasSetOverlap(qBookingCodeSet, targetConfirmSet) &&
      (targetBookingCodeSet.size === 0 || !hasSetOverlap(qBookingCodeSet, targetBookingCodeSet))
    ) {
      return 0;
    }
  }

  const hasStrongNonQuoteNumMatch = Boolean(
    (targetQuoteId && qId && qId === targetQuoteId) ||
      hasAnyNormalizedBookingOverlap
  );

  if (targetQuoteNum && !hasStrongNonQuoteNumMatch) {
    if (!qNum || qNum !== targetQuoteNum) return 0;
  }

  // 2. Positive score ONLY from matching primary identifiers
  let primaryScore = 0;

  if (
    targetQuoteId &&
    ((qId && qId === targetQuoteId) ||
      (qNum && qNum === normalizeQuoteNumberToken(criteria.quoteId)))
  ) {
    primaryScore += 100;
  }
  if (targetQuoteNum && qNum && qNum === targetQuoteNum) {
    primaryScore += 95;
  }
  if (targetBookingId) {
    if (qBookingId && qBookingId === targetBookingId) {
      primaryScore += 90;
    } else if (hasSetOverlap(qBookingIdSet, targetBookingIdSet)) {
      primaryScore += 82;
    } else if (
      hasSetOverlap(qBookingCodeSet, targetBookingIdSet) ||
      hasSetOverlap(qConfirmSet, targetBookingIdSet)
    ) {
      primaryScore += 65;
    }
  }
  if (targetBookingCode) {
    if (qBookingCode && qBookingCode === targetBookingCode) {
      primaryScore += 88;
    } else if (hasSetOverlap(qBookingCodeSet, targetBookingCodeSet)) {
      primaryScore += 80;
    } else if (hasSetOverlap(qConfirmSet, targetBookingCodeSet)) {
      primaryScore += 78;
    } else if (hasSetOverlap(qBookingIdSet, targetBookingCodeSet)) {
      primaryScore += 72;
    }
  }
  if (targetConfirm) {
    if (qConfirm && qConfirm === targetConfirm) {
      primaryScore += 85;
    } else if (hasSetOverlap(qConfirmSet, targetConfirmSet)) {
      primaryScore += 79;
    } else if (hasSetOverlap(qBookingCodeSet, targetConfirmSet)) {
      primaryScore += 76;
    } else if (hasSetOverlap(qBookingIdSet, targetConfirmSet)) {
      primaryScore += 70;
    }
  }

  if (primaryScore <= 0) return 0;

  if (targetCustomerCode && qCustomerCode && qCustomerCode === targetCustomerCode) {
    primaryScore += 5;
  }

  return primaryScore;
}

export function pickBestMatchingQuotation(
  candidates: Quotation[],
  criteria: QuotationLookupCriteria
): Quotation | null {
  if (!candidates || candidates.length === 0) return null;
  let best: Quotation | null = null;
  let bestScore = 0;
  let bestTime = -1;

  for (const cand of candidates) {
    if (!cand) continue;
    const s = scoreQuotationMatch(cand, criteria);
    if (s <= 0) continue;
    const t =
      new Date(cand.updatedAt || cand.issuedAt || cand.createdAt || cand.issueDate || 0).getTime() || 0;
    if (s > bestScore || (s === bestScore && t > bestTime)) {
      best = cand;
      bestScore = s;
      bestTime = t;
    }
  }

  return best ? sanitizeQuotationFoodItems(best) : null;
}

export function buildQuotationFromBookingRecord(
  record: BookingQuotationRecord,
  _fallbackParams?: BookingPrefillParams
): Quotation | null {
  if (!record) return null;
  if (record.quotationData && Array.isArray(record.quotationData.items) && record.quotationData.items.length > 0) {
    const resolvedBookingId = record.quotationData.bookingId || record.bookingId;
    const resolvedBookingCode = record.quotationData.bookingCode || record.bookingCode;
    const resolvedConfirmNo = record.quotationData.confirmationNumber || record.confirmationNumber;
    const resolvedQuoteNo = record.quotationData.quoteNumber || record.quoteNumber || record.quotationNumber || '';
    const shortUrl = sanitizeShortQuotationUrl(record.quotationData.documentUrl || record.documentUrl, {
      id: record.quotationData.id || record.quotationId,
      bookingId: resolvedBookingId,
      bookingCode: resolvedBookingCode,
      confirmationNumber: resolvedConfirmNo,
      quoteNumber: resolvedQuoteNo,
    });
    const resolvedDriveUrl =
      getQuotationDriveUrl(record.quotationData) ||
      getQuotationDriveUrl(record) ||
      undefined;
    const resolvedFileId =
      record.quotationData.fileId?.trim() || record.fileId?.trim() || undefined;
    const resolvedUsageDate =
      resolveQuotationUsageDate(record.quotationData) ||
      record.eventDate ||
      record.quotationData.issueDate ||
      record.issueDate;
    const canonicalFileName = isRealQuotationNumberToken(resolvedQuoteNo)
      ? buildQuotationPdfFileName(
          resolvedQuoteNo,
          'both',
          resolvedUsageDate,
          record.quotationData.issueDate || record.issueDate
        )
      : record.quotationData.fileName || record.fileName;
    return sanitizeQuotationFoodItems({
      ...record.quotationData,
      bookingId: resolvedBookingId,
      bookingCode: resolvedBookingCode,
      confirmationNumber: resolvedConfirmNo,
      quoteNumber: resolvedQuoteNo,
      documentUrl: shortUrl,
      quotationUrl: shortUrl,
      fileUrl: resolvedDriveUrl || shortUrl,
      pdfUrl: resolvedDriveUrl || record.quotationData.pdfUrl || record.pdfUrl || shortUrl,
      driveUrl: resolvedDriveUrl,
      fileId: resolvedFileId,
      fileName: canonicalFileName,
      fileUpdatedAt: record.quotationData.fileUpdatedAt || record.fileUpdatedAt,
      viewUrl: shortUrl,
    });
  }

  const nowIso = new Date().toISOString();
  const issueDate = record.issueDate || nowIso.split('T')[0];
  const eventDate = record.eventDate || issueDate;
  const eventTime = record.eventTime || '';
  const quoteNumber = (record.quotationNumber || record.quoteNumber || '').trim();
  if (!quoteNumber) return null;

  const resolvedId = record.quotationId || `rec-${record.bookingId || Date.now()}`;
  const resolvedBookingId = record.bookingId;
  const resolvedBookingCode = record.bookingCode;
  const resolvedConfirmNo = record.confirmationNumber;
  const shortLinks = buildQuotationLinks(
    resolvedId,
    resolvedBookingId,
    quoteNumber,
    issueDate,
    undefined,
    {
      confirmationNumber: resolvedConfirmNo,
      bookingCode: resolvedBookingCode,
      eventDate,
      usageDate: eventDate,
      items: record.summary?.items as QuotationItem[] | undefined,
    }
  );

  const summaryItems = Array.isArray(record.summary?.items) ? record.summary.items : [];
  const reconstructedItems: QuotationItem[] = summaryItems.map((it, idx) =>
    normalizeQuotationItemUnit({
      id: it.id || `${resolvedId}-item-${idx}`,
      description: it.description || 'รายการบริการ',
      quantity: Number(it.quantity) || 1,
      unit: it.unit || 'รายการ',
      unitPrice: Number(it.unitPrice) || 0,
      discountPercent: Number(it.discountPercent) || 0,
      amount: Number(it.amount) || 0,
      usageDate: it.usageDate || it.eventDate || eventDate,
      eventDate: it.eventDate || it.usageDate || eventDate,
      usageTime: it.usageTime ?? it.eventTime ?? eventTime,
      eventTime: it.eventTime ?? it.usageTime ?? eventTime,
      roomName: it.roomName || record.roomName,
      roomId: it.roomId || record.roomCode,
      jobTitle: it.jobTitle || record.jobTitle,
    })
  );
  if (reconstructedItems.length === 0) {
    if (record.customerName || record.roomName || record.jobTitle || (record.totalAmount && record.totalAmount > 0)) {
      return buildFallbackQuotationFromPrefill({
        bookingId: resolvedBookingId,
        bookingCode: resolvedBookingCode,
        confirmationNumber: resolvedConfirmNo,
        quoteNumber,
        viewQuoteId: resolvedId,
        customerCode: record.customerCode,
        customerName: record.customerName,
        taxId: record.customerTaxId,
        email: record.customerEmail,
        phone: record.customerPhone,
        mobile: record.customerPhone,
        roomName: record.roomName,
        roomCode: record.roomCode,
        roomLabel: record.roomLabel,
        floor: record.floor,
        date: eventDate,
        timeRange: eventTime,
        attendees: record.attendees,
        jobTitle: record.jobTitle,
        totalAmount: record.totalAmount,
      });
    }
    return null;
  }

  const computedTotal = computeItemsTotalAmountForRecord(reconstructedItems);
  const resolvedTermType: PaymentTermType = record.summary?.paymentTermType || 'PRIVATE_7_DAYS';
  const { paymentDueDate: defaultPayDue, cancellationNoticeDate: defaultCancelNotice } =
    computeBookingTermDates(eventDate, resolvedTermType);

  return sanitizeQuotationFoodItems({
    id: resolvedId,
    quoteNumber,
    issueDate,
    issuedAt: record.issuedAt,
    jobTitle: record.jobTitle || '',
    eventDate,
    usageDate: eventDate,
    eventTime,
    customer: {
      name: record.customerName || '',
      taxId: record.customerTaxId || '',
      address: record.summary?.customerAddress || '',
      customerCode: record.customerCode || '',
      contactPerson: record.summary?.customerContactPerson || '',
      mobile: record.customerPhone || '',
      phone: record.customerPhone || '',
      email: record.customerEmail || '',
      discountRate: record.summary?.customerDiscountRate ?? 0,
    },
    items: reconstructedItems,
    totalAmount: record.totalAmount ?? computedTotal,
    paymentTermType: resolvedTermType,
    paymentDueDate: record.summary?.paymentDueDate || defaultPayDue,
    cancellationNoticeDate: record.summary?.cancellationNoticeDate || defaultCancelNotice,
    paymentLanguage: record.summary?.paymentLanguage,
    language: record.summary?.language,
    customPaymentTermsText: record.summary?.customPaymentTermsText,
    customPaymentTermsTextEn: record.summary?.customPaymentTermsTextEn,
    overtimeNote:
      record.summary?.overtimeNote !== undefined
        ? record.summary.overtimeNote
        : 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่',
    specialRemarks: record.summary?.specialRemarks || '',
    bankInfo: record.summary?.bankInfo || {
      bankName: 'ธนาคารกรุงไทย',
      branch: 'สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี',
      accountName: 'มจธ.สำนักเคเอกซ์',
      accountNumber: '037-7-14212-0',
      qrPromptPayCode: '0994000160097',
    },
    signatures: buildPrefillSignaturesFromDefaults({
      preparedByName: record.preparedBy,
      issueDate,
    }),
    status: record.status || 'DRAFT',
    statusLogs: [],
    bookingId: resolvedBookingId,
    bookingCode: resolvedBookingCode,
    confirmationNumber: resolvedConfirmNo,
    attendees: record.attendees,
    bookingRoomName: record.roomName,
    bookingRoomCode: record.roomCode,
    bookingRoomLabel: record.roomLabel,
    bookingFloor: record.floor,
    documentUrl: shortLinks.documentUrl,
    quotationUrl: shortLinks.quotationUrl,
    fileUrl: getQuotationDriveUrl(record) || (isGoogleDriveUrl(record.fileUrl) ? record.fileUrl : shortLinks.fileUrl),
    pdfUrl: getQuotationDriveUrl(record) || (isGoogleDriveUrl(record.pdfUrl) ? record.pdfUrl : shortLinks.pdfUrl),
    driveUrl: getQuotationDriveUrl(record),
    fileId: record.fileId?.trim() || undefined,
    fileName: isRealQuotationNumberToken(quoteNumber)
      ? shortLinks.fileName
      : record.fileName || shortLinks.fileName,
    fileUpdatedAt: record.fileUpdatedAt,
    viewUrl: shortLinks.viewUrl,
    printUrl: shortLinks.printUrl,
    createdAt: record.createdAt || nowIso,
    updatedAt: record.updatedAt || nowIso,
  });
}

function computeItemsTotalAmountForRecord(items: QuotationItem[]): number {
  return Math.round(items.reduce((sum, it) => sum + (Number(it.amount) || 0), 0) * 100) / 100;
}

export function hasSyncableBookingContent(params?: BookingPrefillParams | null): boolean {
  if (!params) return false;
  return Boolean(
    hasBookingPricingOrItems(params) ||
      params.customerName?.trim() ||
      params.contactPerson?.trim() ||
      params.customerCode?.trim() ||
      params.taxId?.trim() ||
      params.address?.trim() ||
      params.email?.trim() ||
      params.mobile?.trim() ||
      params.phone?.trim() ||
      params.branch?.trim() ||
      params.department?.trim() ||
      params.roomName?.trim() ||
      params.roomCode?.trim() ||
      params.roomLabel?.trim() ||
      params.floor?.trim() ||
      params.date?.trim() ||
      params.startTime?.trim() ||
      params.endTime?.trim() ||
      params.timeRange?.trim() ||
      (params.attendees !== undefined && params.attendees > 0) ||
      params.jobTitle?.trim() ||
      params.eventTitle?.trim() ||
      params.purpose?.trim() ||
      params.notes?.trim() ||
      params.cateringRequested ||
      isRealQuotationNumberToken(params.quoteNumber) ||
      params.bookingCode?.trim() ||
      params.confirmationNumber?.trim()
  );
}

export function doesBookingPrefillMatchCriteria(
  params: BookingPrefillParams | null | undefined,
  criteria: QuotationLookupCriteria
): boolean {
  if (!params) return false;

  const targetQuoteId = normalizeLookupToken(criteria.quoteId);
  const targetBookingIdSet = new Set(extractNormalizedBookingKeys(criteria.bookingId));
  const targetBookingCodeSet = new Set(extractNormalizedBookingKeys(criteria.bookingCode));
  const targetConfirmSet = new Set(extractNormalizedBookingKeys(criteria.confirmationNumber));
  const rawTargetQuoteNum = (criteria.quotationNumber || '').trim();
  const targetQuoteNum = isRealQuotationNumberToken(rawTargetQuoteNum)
    ? normalizeQuoteNumberToken(rawTargetQuoteNum)
    : '';

  const hasPrimaryCriteria = Boolean(
    targetQuoteId ||
      targetBookingIdSet.size > 0 ||
      targetBookingCodeSet.size > 0 ||
      targetConfirmSet.size > 0 ||
      targetQuoteNum
  );
  if (!hasPrimaryCriteria) return true;

  const pQuoteId = normalizeLookupToken(params.viewQuoteId);
  const pBookingIdSet = new Set(extractNormalizedBookingKeys(params.bookingId));
  const pBookingCodeSet = new Set(extractNormalizedBookingKeys(params.bookingCode));
  const pConfirmSet = new Set(extractNormalizedBookingKeys(params.confirmationNumber));
  const rawPQuoteNum = (params.quoteNumber || '').trim();
  const pQuoteNum = isRealQuotationNumberToken(rawPQuoteNum)
    ? normalizeQuoteNumberToken(rawPQuoteNum)
    : '';

  const targetAllBookingSet = collectNormalizedBookingKeySet(
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber
  );
  const pAllBookingSet = collectNormalizedBookingKeySet(
    params.bookingId,
    params.bookingCode,
    params.confirmationNumber
  );
  const hasAnyNormalizedBookingOverlap = hasSetOverlap(targetAllBookingSet, pAllBookingSet);

  // Reject immediately on explicit conflict across primary booking fields
  if (
    targetBookingIdSet.size > 0 &&
    pBookingIdSet.size > 0 &&
    !hasSetOverlap(targetBookingIdSet, pBookingIdSet) &&
    !hasAnyNormalizedBookingOverlap
  ) {
    return false;
  }
  if (
    targetBookingCodeSet.size > 0 &&
    pBookingCodeSet.size > 0 &&
    !hasSetOverlap(targetBookingCodeSet, pBookingCodeSet) &&
    !hasAnyNormalizedBookingOverlap
  ) {
    return false;
  }
  if (
    targetConfirmSet.size > 0 &&
    pConfirmSet.size > 0 &&
    !hasSetOverlap(targetConfirmSet, pConfirmSet) &&
    !hasAnyNormalizedBookingOverlap
  ) {
    return false;
  }
  if (targetQuoteId && pQuoteId && pQuoteId !== targetQuoteId && !hasAnyNormalizedBookingOverlap) {
    return false;
  }

  const hasBookingKeyMatch = Boolean(
    hasAnyNormalizedBookingOverlap || (targetQuoteId && pQuoteId === targetQuoteId)
  );

  if (targetQuoteNum && pQuoteNum && pQuoteNum !== targetQuoteNum && !hasBookingKeyMatch) {
    return false;
  }

  return Boolean(hasBookingKeyMatch || (targetQuoteNum && pQuoteNum === targetQuoteNum));
}

export function buildFallbackQuotationFromPrefill(
  params?: BookingPrefillParams | null
): Quotation | null {
  if (!params || !hasBookingPrefillParams(params) || !hasSyncableBookingContent(params)) {
    return null;
  }

  const built = buildBookingPrefillQuotation(params);
  const nowIso = new Date().toISOString();
  const resolvedId =
    params.viewQuoteId?.trim() ||
    `url-${(params.bookingId || params.bookingCode || params.confirmationNumber || Date.now()).toString().trim()}`;
  const displayQuoteNum = (
    (isRealQuotationNumberToken(params.quoteNumber) ? params.quoteNumber : '') ||
    built.quoteNumber ||
    params.confirmationNumber ||
    params.bookingCode ||
    params.bookingId ||
    params.customerCode ||
    'ใบเสนอราคา'
  ).trim();
  const issueDate = built.issueDate || nowIso.split('T')[0];
  const shortLinks = buildQuotationLinks(
    resolvedId,
    built.bookingId,
    displayQuoteNum,
    issueDate,
    undefined,
    {
      confirmationNumber: built.confirmationNumber,
      bookingCode: built.bookingCode,
      eventDate: built.eventDate,
      usageDate: built.usageDate,
      items: built.items as QuotationItem[] | undefined,
    }
  );
  const customerRefFallback =
    params.customerCode?.trim()
      ? `ลูกค้า (รหัส ${params.customerCode.trim()})`
      : params.bookingCode || params.confirmationNumber || params.bookingId
      ? `ผู้จองตามรหัส ${params.bookingCode || params.confirmationNumber || params.bookingId}`
      : '-';

  return sanitizeQuotationFoodItems({
    id: resolvedId,
    quoteNumber: displayQuoteNum,
    issueDate,
    jobTitle: built.jobTitle || '',
    eventDate: built.eventDate,
    usageDate: built.usageDate,
    eventTime: built.eventTime,
    customer: {
      name: built.customer?.name || params.customerName || customerRefFallback,
      taxId: built.customer?.taxId || '',
      address: built.customer?.address || '',
      customerCode: built.customer?.customerCode || params.customerCode || '',
      contactPerson: built.customer?.contactPerson || '',
      mobile: built.customer?.mobile || '',
      phone: built.customer?.phone || '',
      email: built.customer?.email || '',
      department: built.customer?.department,
      discountRate: built.customer?.discountRate ?? 0,
    },
    items: (built.items || []) as QuotationItem[],
    totalAmount: built.totalAmount ?? params.totalAmount ?? 0,
    paymentTermType: built.paymentTermType || 'PRIVATE_7_DAYS',
    paymentDueDate: built.paymentDueDate || nowIso.split('T')[0],
    cancellationNoticeDate: built.cancellationNoticeDate || nowIso.split('T')[0],
    overtimeNote: built.overtimeNote || 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่',
    specialRemarks: built.specialRemarks || params.notes || '',
    bankInfo: {
      bankName: 'ธนาคารกรุงเทพ',
      branch: 'สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี',
      accountName: 'มจธ.สำนักเคเอกซ์',
      accountNumber: '037-7-14212-0',
      qrPromptPayCode: '0994000160097',
    },
    signatures: buildPrefillSignaturesFromDefaults({
      preparedByName: params.preparedBy,
      issueDate,
    }),
    status: 'DRAFT',
    statusLogs: [],
    bookingId: built.bookingId,
    bookingCode: built.bookingCode,
    confirmationNumber: built.confirmationNumber,
    attendees: built.attendees,
    bookingNotes: built.bookingNotes,
    bookingRoomName: built.bookingRoomName,
    bookingRoomCode: built.bookingRoomCode,
    bookingRoomLabel: built.bookingRoomLabel,
    bookingFloor: built.bookingFloor,
    documentUrl: shortLinks.documentUrl,
    quotationUrl: shortLinks.quotationUrl,
    fileUrl: shortLinks.fileUrl,
    pdfUrl: shortLinks.pdfUrl,
    fileName: shortLinks.fileName,
    viewUrl: shortLinks.viewUrl,
    printUrl: shortLinks.printUrl,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

/**
 * Scan localStorage stores for a strictly matching Quotation by quoteId, bookingId, bookingCode, confirmationNumber, or quotationNumber.
 * Never reads global "latest" cache keys without strict identifier matching.
 */
export function findQuotationInLocalStorage(
  criteria: QuotationLookupCriteria
): Quotation | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;

  const candidates: Quotation[] = [];
  const pushQuote = (q: unknown) => {
    if (q && typeof q === 'object' && Array.isArray((q as any).items)) {
      candidates.push(q as Quotation);
    }
  };
  const pushRecord = (rec: unknown) => {
    if (!rec || typeof rec !== 'object') return;
    const r = rec as BookingQuotationRecord;
    const built = buildQuotationFromBookingRecord(r);
    if (built) candidates.push(built);
  };

  try {
    const rawCache = window.localStorage.getItem('kx_quotations_fallback_cache_v1');
    if (rawCache) {
      const parsed = JSON.parse(rawCache);
      if (Array.isArray(parsed)) parsed.forEach(pushQuote);
    }
  } catch {
    // ignore
  }

  for (const key of [
    criteria.bookingId,
    criteria.bookingCode,
    criteria.confirmationNumber,
    criteria.quotationNumber,
  ]) {
    if (key && key.trim()) {
      const rec = loadBookingQuotationFromLocalStorage(key.trim());
      if (rec) pushRecord(rec);
    }
  }

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap);
      if (map && typeof map === 'object') {
        Object.values(map).forEach(pushRecord);
      }
    }
  } catch {
    // ignore
  }

  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (
        k.startsWith(KX_BOOKING_QUOTATION_PREFIX) ||
        k === 'kx_quotations_app_v1' ||
        k === 'kx_quotations_data_v2' ||
        k === 'kx_quotations_realtime_cache'
      ) {
        const raw = window.localStorage.getItem(k);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) parsed.forEach(pushQuote);
        else {
          pushQuote(parsed);
          pushRecord(parsed);
        }
      }
    }
  } catch {
    // ignore
  }

  const { kept } = filterQuotationsAgainstTombstones(candidates);
  return pickBestMatchingQuotation(kept, criteria);
}

