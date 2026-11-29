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
import { buildQuotationPdfFileName } from './pdfExport';

export interface BookingPrefillParams {
  bookingId?: string;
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

  return {
    bookingId: getFirst(['bookingId', 'booking_id'], 128),
    confirmationNumber: getFirst(
      ['confirmationNumber', 'confirmation_number', 'confirmNo', 'bookingNo', 'bookingNumber'],
      128
    ),
    quoteNumber: getFirst(
      [
        'quoteNumber',
        'quotationNumber',
        'quote_number',
        'quotation_number',
        'quotationNo',
        'quoteNo',
        'docNo',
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
    roomName: getFirst(['roomName', 'room_name', 'room', 'venue', 'spaceName', 'space_name', 'hallName', 'meetingRoom'], 200),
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
    viewQuoteId: getFirst(['viewQuote', 'quoteId', 'quotationId'], 128),
    callbackUrl: sanitizeSafeHttpUrl(rawCallback),
  };
}

export function hasBookingPrefillParams(params: BookingPrefillParams): boolean {
  return Boolean(
    params.bookingId ||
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
      params.purpose
  );
}

const BOOKING_PREFILL_LOCAL_KEYS = [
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
  pushObj(raw.record);
  pushObj(raw.quotationData);

  const customerSubObjects: Record<string, any>[] = [];
  for (const base of [...candidateObjects]) {
    if (base.customer && typeof base.customer === 'object') customerSubObjects.push(base.customer);
    if (base.client && typeof base.client === 'object') customerSubObjects.push(base.client);
    if (base.member && typeof base.member === 'object') customerSubObjects.push(base.member);
    if (base.contact && typeof base.contact === 'object') customerSubObjects.push(base.contact);
  }

  const allSources = [...candidateObjects, ...customerSubObjects];
  const customerFirstSources = [...customerSubObjects, ...candidateObjects];

  const rawMode = pickFromSources(candidateObjects, ['mode', 'action', 'view'], 32)?.toLowerCase();
  let mode: BookingPrefillParams['mode'];
  if (rawMode === 'view' || rawMode === 'quotation' || rawMode === 'preview') mode = 'view';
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

  const parsed: BookingPrefillParams = {
    bookingId: pickFromSources(candidateObjects, ['bookingId', 'booking_id'], 128),
    confirmationNumber: pickFromSources(
      candidateObjects,
      ['confirmationNumber', 'confirmation_number', 'confirmNo', 'bookingNo', 'bookingNumber'],
      128
    ),
    quoteNumber: pickFromSources(
      candidateObjects,
      ['quoteNumber', 'quotationNumber', 'quote_number', 'quotation_number', 'quotationNo', 'quoteNo', 'docNo', 'documentNo', 'documentNumber'],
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
    roomName: pickFromSources(
      candidateObjects,
      ['roomName', 'room_name', 'bookingRoomName', 'room', 'venue', 'spaceName', 'space_name', 'hallName', 'meetingRoom'],
      200
    ),
    roomCode: pickFromSources(candidateObjects, ['roomCode', 'room_code', 'bookingRoomCode', 'roomId', 'room_id'], 128),
    roomLabel: pickFromSources(candidateObjects, ['roomLabel', 'room_label', 'bookingRoomLabel', 'spaceLabel', 'space_label', 'roomDisplay'], 200),
    floor: pickFromSources(candidateObjects, ['floor', 'bookingFloor', 'roomFloor', 'room_floor', 'level', 'fl'], 64),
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
    viewQuoteId: pickFromSources(candidateObjects, ['viewQuote', 'quoteId', 'quotationId'], 128),
    callbackUrl: sanitizeSafeHttpUrl(pickFromSources(candidateObjects, ['callbackUrl', 'callback_url', 'returnUrl', 'return_url'], 1000)),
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
    callbackUrl: primary.callbackUrl || secondary.callbackUrl,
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
  const keysToTry = [
    ...(cleanKey
      ? [
          `line_oa_kx_booking_${cleanKey}`,
          `kx_booking_prefill_${cleanKey}`,
          `booking_prefill_${cleanKey}`,
        ]
      : []),
    ...BOOKING_PREFILL_LOCAL_KEYS,
  ];

  let combined: BookingPrefillParams | null = null;
  for (const key of keysToTry) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      const rawObj = JSON.parse(raw);
      // Skip stale handoff entries older than 24 hours unless explicitly matching bookingId
      const ts = Number(rawObj?.timestamp || rawObj?._savedTimestamp || rawObj?.updatedAt || 0);
      if (!cleanKey && ts && !isNaN(ts) && Date.now() - ts > 24 * 60 * 60 * 1000) {
        continue;
      }
      const parsed = parseBookingPrefillFromObject(rawObj);
      if (!parsed) continue;

      // Avoid merging a generic handoff from a different bookingId
      if (
        cleanKey &&
        parsed.bookingId &&
        parsed.bookingId !== cleanKey &&
        parsed.confirmationNumber !== cleanKey
      ) {
        continue;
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

  return {
    ...params,
    bookingId: params.bookingId || q?.bookingId || record?.bookingId,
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
    roomCode: params.roomCode || q?.bookingRoomCode || record?.roomCode || firstRoomItem?.roomId,
    roomLabel: params.roomLabel || q?.bookingRoomLabel || record?.roomLabel,
    floor: params.floor || q?.bookingFloor || record?.floor,
    date: params.date || (storedDate ? normalizeBookingDate(storedDate) : undefined),
    startTime: params.startTime || parsedStoredRange.startTime,
    endTime: params.endTime || parsedStoredRange.endTime,
    attendees: params.attendees || q?.attendees || record?.attendees,
    notes: params.notes || q?.bookingNotes,
    jobTitle: params.jobTitle || storedJobTitle,
    eventTitle: params.eventTitle || storedJobTitle,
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

  const rawCustomerName = params.customerName || dbMatch?.name || '';
  const resolvedCustomerName = formatCompanyNameWithBranch(rawCustomerName, params.branch);
  const resolvedCustomerCode = (params.customerCode || dbMatch?.customerCode || '').trim();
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

  // Build line item from roomCode / roomName / roomLabel / floor / catalog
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

  // Construct helpful jobTitle from explicit event/title/subject/purpose -> notes -> room fallback
  const notesTitleFallback = extractConciseTitleFromNotes(params.notes);
  const resolvedJobTitle =
    params.eventTitle ||
    params.jobTitle ||
    params.purpose ||
    notesTitleFallback ||
    (resolvedRoomDisplay
      ? `จองห้อง ${resolvedRoomDisplay}${resolvedFloor && !resolvedRoomDisplay.toUpperCase().includes(resolvedFloor.toUpperCase()) ? ` ${resolvedFloor}` : ''}${params.confirmationNumber ? ` (${params.confirmationNumber})` : ''}`
      : params.confirmationNumber
      ? `รายการจอง ${params.confirmationNumber}`
      : '');

  let hours = 8;
  if (params.startTime && params.endTime) {
    const parsedHours = parseHoursBetween(params.startTime, params.endTime);
    if (parsedHours > 0) {
      hours = parsedHours;
    }
  }

  const items: QuotationItem[] = [];

  if (matchedRoom) {
    const calc = calculateRoomRate(matchedRoom, hours, eventDate, eventTime);
    const subtotal = calc.quantity * calc.ratePerUnit;
    const discAmount = (subtotal * resolvedDiscount) / 100;
    const finalAmount = Math.max(0, Math.round((subtotal - discAmount) * 100) / 100);

    items.push({
      id: `item-${Date.now()}`,
      description: calc.formattedDescription,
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
      jobTitle: resolvedJobTitle || undefined,
      rateType:
        calc.category === 'HALF_DAY'
          ? eventTime.startsWith('13:')
            ? 'half_day_afternoon'
            : 'half_day'
          : calc.category === 'FULL_DAY'
          ? 'full_day'
          : 'custom',
    });
  } else if (resolvedRoomDisplay) {
    const floorSuffix =
      resolvedFloor && !resolvedRoomDisplay.toUpperCase().includes(resolvedFloor.toUpperCase())
        ? ` ${resolvedFloor}`
        : '';
    items.push({
      id: `item-${Date.now()}`,
      description: `ค่าเช่าห้อง ${resolvedRoomDisplay}${floorSuffix}`,
      quantity: 1,
      unit: 'วัน',
      unitPrice: 0,
      discountPercent: resolvedDiscount,
      amount: 0,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
      roomName: resolvedRoomDisplay,
      roomId: params.roomCode,
      jobTitle: resolvedJobTitle || undefined,
      rateType: 'custom',
    });
  } else {
    items.push({
      id: `item-${Date.now()}`,
      description: 'ค่าเช่าห้องประชุม',
      quantity: 1,
      unit: 'วัน',
      unitPrice: 0,
      discountPercent: resolvedDiscount,
      amount: 0,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: eventTime,
      eventTime: eventTime,
      jobTitle: resolvedJobTitle || undefined,
      rateType: 'custom',
    });
  }

  return {
    id: '', // Empty id signals QuotationEditor to treat this as a NEW quotation
    quoteNumber: params.quoteNumber?.trim() || '', // Preserve explicit/real quoteNumber if provided, otherwise auto-run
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
      discountRate: resolvedDiscount,
    },
    items,
    paymentTermType,
    paymentDueDate,
    cancellationNoticeDate,
    overtimeNote: 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่',
    specialRemarks: '',
    status: 'DRAFT',
    statusLogs: [],
    bookingId: params.bookingId,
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
 * Build standard external links for viewing, printing, PDF downloading, and querying a quotation.
 */
export function buildQuotationLinks(
  quotationId: string,
  bookingIdOrConfirm?: string,
  quoteNumber?: string,
  issueDate?: string,
  origin?: string
) {
  const baseOrigin =
    origin ||
    (typeof window !== 'undefined' ? window.location.origin : '');
  const basePath =
    typeof window !== 'undefined' ? window.location.pathname : '/';
  const normalizedBase = `${baseOrigin}${basePath === '/' ? '' : basePath}`.replace(/\/+$/, '');

  const viewUrl = `${normalizedBase}/?viewQuote=${encodeURIComponent(quotationId)}`;
  const documentUrl = bookingIdOrConfirm
    ? `${normalizedBase}/?mode=view&bookingId=${encodeURIComponent(bookingIdOrConfirm)}`
    : viewUrl;
  const quotationUrl = documentUrl;
  const fileUrl = documentUrl;
  const pdfUrl = bookingIdOrConfirm
    ? `${normalizedBase}/?mode=view&bookingId=${encodeURIComponent(bookingIdOrConfirm)}&format=pdf`
    : `${normalizedBase}/?print=${encodeURIComponent(quotationId)}&page=both&download=pdf`;
  const printUrl = `${normalizedBase}/?print=${encodeURIComponent(quotationId)}&page=both`;
  const apiUrl = bookingIdOrConfirm
    ? `${normalizedBase}/api/booking-quotations/${encodeURIComponent(bookingIdOrConfirm)}`
    : `${normalizedBase}/api/quotations/${encodeURIComponent(quotationId)}`;
  const fileName = buildQuotationPdfFileName(quoteNumber || 'Quotation', 'both', issueDate);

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
    if (val.startsWith('data:') && val.length > maxLen) return undefined;
    return val;
  };

  return {
    ...quotation,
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
            signatureUrl: stripIfLarge(quotation.signatures.receivedBy?.signatureUrl),
          },
          preparedBy: {
            ...quotation.signatures.preparedBy,
            signatureUrl: stripIfLarge(quotation.signatures.preparedBy?.signatureUrl),
          },
          approvedBy: {
            ...quotation.signatures.approvedBy,
            signatureUrl: stripIfLarge(quotation.signatures.approvedBy?.signatureUrl),
          },
          authorizedSignature: {
            ...quotation.signatures.authorizedSignature,
            signatureUrl: stripIfLarge(quotation.signatures.authorizedSignature?.signatureUrl),
          },
          additionalSignatures: quotation.signatures.additionalSignatures?.map((s) => ({
            ...s,
            signatureUrl: stripIfLarge(s.signatureUrl),
          })),
        }
      : quotation.signatures,
  };
}

/**
 * Persist a booking-linked quotation record into localStorage under multiple standard keys
 * so both KX Quotation and same-origin LINE OA KX pages can read it immediately.
 */
export function saveBookingQuotationToLocalStorage(record: BookingQuotationRecord): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  const compactRecord: BookingQuotationRecord = {
    ...record,
    quotationData: record.quotationData
      ? createCompactQuotationSnapshot(record.quotationData)
      : undefined,
  };

  const keysToIndex = Array.from(
    new Set(
      [compactRecord.bookingId, compactRecord.confirmationNumber]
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

/**
 * Load a booking-linked quotation record from localStorage by bookingId or confirmationNumber.
 */
export function loadBookingQuotationFromLocalStorage(
  key: string
): BookingQuotationRecord | null {
  if (typeof window === 'undefined' || !window.localStorage || !key.trim()) return null;
  const cleanKey = key.trim();

  try {
    const direct = window.localStorage.getItem(`${KX_BOOKING_QUOTATION_PREFIX}${cleanKey}`);
    if (direct) return JSON.parse(direct) as BookingQuotationRecord;
  } catch {
    // ignore
  }

  try {
    const rawMap = window.localStorage.getItem(KX_BOOKING_QUOTATIONS_MAP_KEY);
    if (rawMap) {
      const map = JSON.parse(rawMap) as Record<string, BookingQuotationRecord>;
      if (map[cleanKey]) return map[cleanKey];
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
  confirmationNumber?: string
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;

  const keys = Array.from(
    new Set([bookingId, confirmationNumber].filter((v): v is string => Boolean(v && v.trim())))
  );

  for (const k of keys) {
    try {
      const raw = window.localStorage.getItem(`${KX_BOOKING_QUOTATION_PREFIX}${k}`);
      if (raw) {
        const parsed = JSON.parse(raw) as BookingQuotationRecord;
        if (parsed.quotationId === quotationId) {
          window.localStorage.removeItem(`${KX_BOOKING_QUOTATION_PREFIX}${k}`);
        }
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
        if (rec?.quotationId === quotationId) {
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

  const payload = {
    type: 'KX_QUOTATION_SAVED',
    event: 'QUOTATION_SAVED',
    source: 'kx-quotation-app',
    bookingId: compactRecord.bookingId,
    confirmationNumber: compactRecord.confirmationNumber,
    quotationId: compactRecord.quotationId,
    quotationNumber: compactRecord.quotationNumber,
    quoteNumber: compactRecord.quoteNumber,
    quotationUrl: compactRecord.quotationUrl,
    fileUrl: compactRecord.fileUrl,
    pdfUrl: compactRecord.pdfUrl,
    documentUrl: compactRecord.documentUrl,
    viewUrl: compactRecord.viewUrl,
    printUrl: compactRecord.printUrl,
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
    const realNumber = (quotation.quoteNumber || '').trim();
    if (realNumber) {
      url.searchParams.set('quotationNumber', realNumber);
      url.searchParams.set('quoteNumber', realNumber);
    }
    if (quotation.id) {
      url.searchParams.set('quotationId', quotation.id);
    }
    if (quotation.bookingId) {
      url.searchParams.set('bookingId', quotation.bookingId);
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
    if (quotation.documentUrl) {
      url.searchParams.set('documentUrl', quotation.documentUrl);
    }
    return url.toString();
  } catch {
    return callbackUrl;
  }
}
