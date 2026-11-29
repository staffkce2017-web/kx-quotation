import {
  Quotation,
  QuotationItem,
  RoomCatalogItem,
  PaymentTermType,
  CustomerRecord,
} from '../types';
import {
  loadRoomCatalog,
  calculateRoomRate,
  parseHoursBetween,
} from './roomCatalog';
import { loadCustomers } from './customerSync';
import { formatThaiDateSmart } from './thaiBahtText';

export interface BookingPrefillParams {
  bookingId?: string;
  confirmationNumber?: string;
  customerName?: string;
  contactPerson?: string;
  taxId?: string;
  address?: string;
  email?: string;
  phone?: string;
  roomName?: string;
  date?: string; // normalized YYYY-MM-DD when possible
  startTime?: string; // normalized HH:mm
  endTime?: string; // normalized HH:mm
  attendees?: number;
  notes?: string;
  jobTitle?: string;
  customerCode?: string;
  department?: string;
  mode?: 'create' | 'view' | 'edit' | 'print';
  viewQuoteId?: string;
  callbackUrl?: string;
}

function cleanParam(val: string | null, maxLength = 500): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLength);
}

function sanitizeSafeHttpUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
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
 * Parse URL query parameters from window.location.search (or a search string).
 */
export function parseBookingParamsFromSearch(search: string): BookingPrefillParams {
  const sp = new URLSearchParams(search || '');

  const getFirst = (keys: string[], maxLen = 500): string | undefined => {
    for (const k of keys) {
      const val = cleanParam(sp.get(k), maxLen);
      if (val !== undefined) return val;
    }
    return undefined;
  };

  const rawMode = getFirst(['mode', 'action', 'view'], 32)?.toLowerCase();
  let mode: BookingPrefillParams['mode'];
  if (rawMode === 'view' || rawMode === 'quotation' || rawMode === 'preview') {
    mode = 'view';
  } else if (rawMode === 'edit') {
    mode = 'edit';
  } else if (rawMode === 'print') {
    mode = 'print';
  } else if (rawMode === 'create' || rawMode === 'new') {
    mode = 'create';
  }

  const rawDate = getFirst(['date', 'eventDate', 'usageDate', 'bookingDate', 'startDate'], 64);
  const rawStartTime = getFirst(['startTime', 'start_time', 'timeStart', 'fromTime'], 32);
  const rawEndTime = getFirst(['endTime', 'end_time', 'timeEnd', 'toTime'], 32);
  const rawAttendees = getFirst(['attendees', 'pax', 'guests', 'guestCount', 'participants'], 32);

  let attendeesNum: number | undefined;
  if (rawAttendees) {
    const parsedNum = parseInt(rawAttendees.replace(/[^\d]/g, ''), 10);
    if (!isNaN(parsedNum) && parsedNum > 0) {
      attendeesNum = parsedNum;
    }
  }

  const rawCallback = getFirst(['callbackUrl', 'callback_url', 'returnUrl', 'return_url'], 1000);

  return {
    bookingId: getFirst(['bookingId', 'booking_id'], 128),
    confirmationNumber: getFirst(
      ['confirmationNumber', 'confirmation_number', 'confirmNo', 'bookingNo', 'bookingNumber'],
      128
    ),
    customerName: getFirst(['customerName', 'customer_name', 'companyName', 'organization', 'customer'], 300),
    contactPerson: getFirst(['contactPerson', 'contact_person', 'contactName', 'bookerName'], 200),
    taxId: getFirst(['taxId', 'tax_id', 'taxNo'], 64),
    address: getFirst(['address', 'customerAddress'], 600),
    email: getFirst(['email', 'customerEmail'], 200),
    phone: getFirst(['phone', 'mobile', 'tel', 'phoneNumber', 'customerPhone'], 64),
    roomName: getFirst(['roomName', 'room_name', 'room', 'venue'], 200),
    date: rawDate ? normalizeBookingDate(rawDate) : undefined,
    startTime: rawStartTime ? normalizeTimeString(rawStartTime) : undefined,
    endTime: rawEndTime ? normalizeTimeString(rawEndTime) : undefined,
    attendees: attendeesNum,
    notes: getFirst(['notes', 'note', 'remark', 'remarks', 'specialRemarks', 'detail', 'details'], 1000),
    jobTitle: getFirst(['jobTitle', 'job_title', 'eventName', 'event_name', 'title', 'subject'], 300),
    customerCode: getFirst(['customerCode', 'customer_code'], 64),
    department: getFirst(['department'], 128),
    mode,
    viewQuoteId: getFirst(['viewQuote', 'quoteId', 'quotationId'], 128),
    callbackUrl: sanitizeSafeHttpUrl(rawCallback),
  };
}

export function hasBookingPrefillParams(params: BookingPrefillParams): boolean {
  return Boolean(
    params.bookingId ||
      params.confirmationNumber ||
      params.customerName ||
      params.taxId ||
      params.address ||
      params.email ||
      params.phone ||
      params.roomName ||
      params.date ||
      params.startTime ||
      params.endTime ||
      params.attendees ||
      params.notes ||
      params.jobTitle
  );
}

/**
 * Normalize room name for resilient matching against KX room catalog.
 */
function normalizeRoomToken(str: string): string {
  return str
    .toLowerCase()
    .replace(/ห้องประชุม|ห้องสัมมนา|ห้องอบรม|ห้องจัดงาน|ห้อง|ชั้น\s*\d+|fl\.?\s*\d+|\(.*?\)/gi, '')
    .replace(/[\s\-_.+]/g, '')
    .trim();
}

/**
 * Find the best matching room from KX room catalog based on roomName string.
 */
export function findMatchingCatalogRoom(
  roomName: string,
  catalog: RoomCatalogItem[]
): RoomCatalogItem | undefined {
  if (!roomName || !roomName.trim()) return undefined;
  const rawLower = roomName.trim().toLowerCase();
  const token = normalizeRoomToken(roomName);
  const rooms = catalog.filter((item) => item.category === 'room');

  // 1. Exact ID or exact name match (case-insensitive)
  const exact = rooms.find(
    (r) =>
      r.id.toLowerCase() === rawLower ||
      r.name.toLowerCase() === rawLower ||
      `${r.name} ${r.floor || ''}`.trim().toLowerCase() === rawLower
  );
  if (exact) return exact;

  // 2. Normalized token exact match (handles "ห้องสัมมนา X11.2 ชั้น 11" -> "x112")
  if (token) {
    const tokenExact = rooms.find((r) => normalizeRoomToken(r.name) === token);
    if (tokenExact) return tokenExact;
  }

  // 3. Floor + name combo (e.g. "HALL FL.8" vs "HALL FL.11")
  const floorMatch = rawLower.match(/(?:fl\.?|ชั้น)\s*(\d+(?:\+\d+)?)/i);
  if (floorMatch) {
    const targetFloor = `fl.${floorMatch[1]}`;
    const floorFiltered = rooms.filter((r) => (r.floor || '').toLowerCase() === targetFloor);
    const inFloor = floorFiltered.find(
      (r) =>
        rawLower.includes(r.name.toLowerCase()) ||
        (token && token.includes(normalizeRoomToken(r.name)))
    );
    if (inFloor) return inFloor;
  }

  // 4. Substring match sorted by longest room name first (so X01AB matches before X01A, X11.2 before X11)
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

  return undefined;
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

    if (params.customerCode) {
      const byCode = customers.find(
        (c) => (c.customerCode || '').toLowerCase() === params.customerCode!.toLowerCase()
      );
      if (byCode) return byCode;
    }

    if (params.taxId) {
      const cleanTax = params.taxId.replace(/[\s-]/g, '');
      const byTax = customers.find((c) => (c.taxId || '').replace(/[\s-]/g, '') === cleanTax);
      if (byTax) return byTax;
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

/**
 * Build a pre-filled Partial<Quotation> object (with id: '' so QuotationEditor treats it as a NEW quotation
 * while preserving saved default signatures, logos, and bank info).
 */
export function buildBookingPrefillQuotation(
  params: BookingPrefillParams
): Partial<Quotation> {
  const today = new Date().toISOString().split('T')[0];
  const eventDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;
  const eventTime =
    params.startTime && params.endTime
      ? `${params.startTime} - ${params.endTime}`
      : params.startTime || params.endTime || '08:30 - 17:00';

  const dbMatch = matchCustomerFromDb(params);

  const resolvedCustomerName = params.customerName || dbMatch?.name || '';
  const resolvedDepartment = params.department || dbMatch?.department || '';
  const resolvedDiscount = dbMatch?.discountRate ?? 0;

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

  // Build line item from roomName / catalog
  const catalog = loadRoomCatalog();
  const matchedRoom = params.roomName ? findMatchingCatalogRoom(params.roomName, catalog) : undefined;

  let hours = 8;
  if (params.startTime && params.endTime) {
    const parsedHours = parseHoursBetween(params.startTime, params.endTime);
    if (parsedHours > 0) {
      hours = parsedHours;
    }
  }

  const items: QuotationItem[] = [];
  const formattedThaiDate = eventDate ? formatThaiDateSmart(eventDate) : '';

  if (matchedRoom) {
    const calc = calculateRoomRate(matchedRoom, hours, eventDate, eventTime);
    const subtotal = calc.quantity * calc.ratePerUnit;
    const discAmount = (subtotal * resolvedDiscount) / 100;
    const finalAmount = Math.max(0, Math.round((subtotal - discAmount) * 100) / 100);

    items.push({
      id: `item-${Date.now()}`,
      description: `${calc.formattedDescription}${formattedThaiDate ? ` วันที่ ${formattedThaiDate}` : ''}`,
      quantity: calc.quantity,
      unit: calc.unit,
      unitPrice: calc.ratePerUnit,
      discountPercent: resolvedDiscount,
      amount: finalAmount,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
      roomName: matchedRoom.name,
      roomId: matchedRoom.id,
      rateType:
        calc.category === 'HALF_DAY'
          ? 'half_day'
          : calc.category === 'FULL_DAY'
          ? 'full_day'
          : 'custom',
    });
  } else if (params.roomName) {
    items.push({
      id: `item-${Date.now()}`,
      description: `ค่าเช่าห้อง ${params.roomName}${formattedThaiDate ? ` วันที่ ${formattedThaiDate}` : ''}`,
      quantity: 1,
      unit: 'วัน',
      unitPrice: 0,
      discountPercent: resolvedDiscount,
      amount: 0,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
      roomName: params.roomName,
    });
  } else {
    items.push({
      id: `item-${Date.now()}`,
      description: `ค่าเช่าห้องประชุม${formattedThaiDate ? ` วันที่ ${formattedThaiDate}` : ''}`,
      quantity: 1,
      unit: 'วัน',
      unitPrice: 0,
      discountPercent: resolvedDiscount,
      amount: 0,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
    });
  }

  // Construct helpful jobTitle
  const defaultJobTitle =
    params.jobTitle ||
    (params.roomName
      ? `จองห้อง ${matchedRoom?.name || params.roomName}${params.confirmationNumber ? ` (${params.confirmationNumber})` : ''}`
      : params.confirmationNumber
      ? `รายการจอง ${params.confirmationNumber}`
      : '');

  // Combine booking metadata into specialRemarks cleanly
  const remarkParts: string[] = [];
  if (params.confirmationNumber) {
    remarkParts.push(`เลขที่ยืนยันการจอง: ${params.confirmationNumber}`);
  }
  if (params.attendees) {
    remarkParts.push(`จำนวนผู้เข้าร่วม: ${params.attendees} ท่าน`);
  }
  if (params.notes) {
    remarkParts.push(params.notes);
  }

  return {
    id: '', // Empty id signals QuotationEditor to treat this as a NEW quotation
    quoteNumber: '', // Empty so QuotationEditor auto-runs next available number
    issueDate: today,
    jobTitle: defaultJobTitle,
    eventDate,
    usageDate: eventDate,
    eventTime,
    customer: {
      name: resolvedCustomerName,
      taxId: params.taxId || dbMatch?.taxId || '',
      address: params.address || dbMatch?.address || '',
      customerCode: params.customerCode || dbMatch?.customerCode || '',
      contactPerson: params.contactPerson || dbMatch?.contactPerson || '',
      mobile: params.phone || dbMatch?.mobile || dbMatch?.phone || '',
      phone: params.phone || dbMatch?.phone || dbMatch?.mobile || '',
      email: params.email || dbMatch?.email || '',
      department: resolvedDepartment || undefined,
      discountRate: resolvedDiscount,
    },
    items,
    paymentTermType,
    paymentDueDate,
    cancellationNoticeDate,
    overtimeNote: 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่',
    specialRemarks: remarkParts.join('\n'),
    status: 'DRAFT',
    statusLogs: [],
    bookingId: params.bookingId,
    confirmationNumber: params.confirmationNumber,
    attendees: params.attendees,
    bookingNotes: params.notes,
    bookingRoomName: params.roomName,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Build standard external links for viewing, printing, and querying a quotation.
 */
export function buildQuotationLinks(
  quotationId: string,
  bookingId?: string,
  origin?: string
) {
  const baseOrigin =
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const basePath =
    typeof window !== 'undefined' ? window.location.pathname : '/';
  const normalizedBase = `${baseOrigin}${basePath === '/' ? '' : basePath}`.replace(/\/+$/, '');

  const viewUrl = `${normalizedBase}/?viewQuote=${encodeURIComponent(quotationId)}`;
  const documentUrl = bookingId
    ? `${normalizedBase}/?mode=view&bookingId=${encodeURIComponent(bookingId)}`
    : viewUrl;
  const printUrl = `${normalizedBase}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiUrl = bookingId
    ? `${normalizedBase}/api/booking-quotations/${encodeURIComponent(bookingId)}`
    : `${normalizedBase}/api/quotations/${encodeURIComponent(quotationId)}`;

  return {
    documentUrl,
    viewUrl,
    printUrl,
    apiUrl,
  };
}
