import { Quotation } from '../types';
import { filterQuotationsAgainstTombstones } from './bookingParams';

export type NumberingFormat = 'KX_SLASH' | 'KX_DASH' | 'YEAR_MONTH_RUNNING' | 'SIMPLE_RUNNING';
export type ResetFrequency = 'monthly' | 'yearly' | 'continuous';

export interface NumberingSettings {
  prefix: string;              // e.g. 'KX'
  digits: number;              // e.g. 3 (001, 002)
  format: NumberingFormat;     // e.g. 'KX_SLASH' (KX/003/09/69)
  resetFrequency: ResetFrequency; // 'monthly' | 'yearly' | 'continuous'
  startSequence: number;       // default 1
}

export const DEFAULT_NUMBERING_SETTINGS: NumberingSettings = {
  prefix: 'KX',
  digits: 3,
  format: 'KX_SLASH',
  resetFrequency: 'monthly',
  startSequence: 1,
};

const STORAGE_SETTINGS_KEY = 'kx_quotation_numbering_settings_v1';

/**
 * โหลดการตั้งค่าการรันเลขที่เอกสารจาก localStorage
 */
export function loadNumberingSettings(): NumberingSettings {
  try {
    const saved = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      return { ...DEFAULT_NUMBERING_SETTINGS, ...parsed };
    }
  } catch (e) {
    console.warn('Failed to load numbering settings:', e);
  }
  return DEFAULT_NUMBERING_SETTINGS;
}

/**
 * บันทึกการตั้งค่าการรันเลขที่เอกสาร
 */
export function saveNumberingSettings(settings: NumberingSettings): void {
  try {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save numbering settings:', e);
  }
}

function extractGregorianYearAndMonth(dateInput: Date | string): {
  gregorianYear: number;
  month: number;
} {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    const ymdMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (ymdMatch) {
      let year = parseInt(ymdMatch[1], 10);
      if (year > 2400) year -= 543;
      const month = Math.min(12, Math.max(1, parseInt(ymdMatch[2], 10)));
      return { gregorianYear: year, month };
    }
  }
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const now = new Date();
  const valid = d instanceof Date && !isNaN(d.getTime()) ? d : now;
  return {
    gregorianYear: valid.getFullYear(),
    month: valid.getMonth() + 1,
  };
}

/**
 * แปลงปี ค.ศ. เป็นปี พ.ศ. (Buddhist Era)
 */
export function getThaiBuddhistYear(dateInput: Date | string): { full: number; short: string } {
  const { gregorianYear } = extractGregorianYearAndMonth(dateInput);
  const buddhistYear = gregorianYear + 543;
  const shortYear = String(buddhistYear).slice(-2);
  return { full: buddhistYear, short: shortYear };
}

/**
 * ดึงเดือนแบบ 2 หลัก (01-12)
 */
export function getTwoDigitMonth(dateInput: Date | string): string {
  const { month } = extractGregorianYearAndMonth(dateInput);
  return String(month).padStart(2, '0');
}

/**
 * สร้าง string เลขที่ใบเสนอราคาจากพารามิเตอร์
 */
export function formatQuotationNumber(
  sequence: number,
  dateInput: Date | string,
  settings: NumberingSettings = DEFAULT_NUMBERING_SETTINGS
): string {
  const { short: shortYear, full: fullYear } = getThaiBuddhistYear(dateInput);
  const month = getTwoDigitMonth(dateInput);
  const seqStr = String(sequence).padStart(settings.digits, '0');
  const prefix = settings.prefix.trim().toUpperCase() || 'KX';

  switch (settings.format) {
    case 'KX_SLASH':
      // รูปแบบมาตรฐาน KX: KX/003/09/69
      return `${prefix}/${seqStr}/${month}/${shortYear}`;
    case 'KX_DASH':
      // รูปแบบขีด: KX-6909-003
      return `${prefix}-${shortYear}${month}-${seqStr}`;
    case 'YEAR_MONTH_RUNNING':
      // รูปแบบปีเต็ม: KX/2569/09/003
      return `${prefix}/${fullYear}/${month}/${seqStr}`;
    case 'SIMPLE_RUNNING':
      // รูปแบบเรียบง่าย: KX-003
      return `${prefix}-${seqStr}`;
    default:
      return `${prefix}/${seqStr}/${month}/${shortYear}`;
  }
}

export interface ParsedQuotationNumber {
  prefix: string;
  sequence: number;
  month?: string;
  year?: string;
  raw: string;
}

/**
 * แยกส่วนประกอบของเลขที่ใบเสนอราคา
 */
export function parseQuotationNumber(quoteNumber: string): ParsedQuotationNumber | null {
  if (!quoteNumber) return null;
  const clean = quoteNumber.trim();

  // Pattern 1 & 3: Slash formats
  // - KX/001/11/69 or KX/001/11/2569 (PREFIX/SEQ/MM/YY)
  // - KX/2569/11/001 (PREFIX/YYYY/MM/SEQ when segment 2 is 4-digit year >= 2000)
  const slashMatch = clean.match(/^([A-Za-z0-9_-]+)\/(\d+)\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch) {
    const seg2 = slashMatch[2];
    const seg3 = slashMatch[3].padStart(2, '0');
    const seg4 = slashMatch[4];
    const seg2Num = parseInt(seg2, 10);

    if (seg2.length === 4 && seg2Num >= 2000 && seg4.length <= 5) {
      return {
        prefix: slashMatch[1].toUpperCase(),
        year: seg2,
        month: seg3,
        sequence: parseInt(seg4, 10),
        raw: clean,
      };
    }

    return {
      prefix: slashMatch[1].toUpperCase(),
      sequence: seg2Num,
      month: seg3,
      year: seg4,
      raw: clean,
    };
  }

  // Pattern 2: KX-6909-003 or KX-256909-003
  const dashMatch = clean.match(/^([A-Za-z0-9]+)-(\d{2,4})(\d{2})-(\d+)$/);
  if (dashMatch) {
    return {
      prefix: dashMatch[1].toUpperCase(),
      year: dashMatch[2],
      month: dashMatch[3],
      sequence: parseInt(dashMatch[4], 10),
      raw: clean,
    };
  }

  // Pattern 4: Simple running KX-001 or KX/001
  const simpleMatch = clean.match(/^([A-Za-z0-9]+)[\/\-_](\d+)$/);
  if (simpleMatch) {
    return {
      prefix: simpleMatch[1].toUpperCase(),
      sequence: parseInt(simpleMatch[2], 10),
      raw: clean,
    };
  }

  return null;
}

/**
 * รวมรายการใบเสนอราคาทั้งหมดที่รู้จักทั้งจาก state และ localStorage caches
 * เพื่อป้องกันการรันเลขซ้ำหรือข้ามเลขระหว่างแท็บ/ก่อน Firestore โหลดเสร็จ
 */
export function collectKnownQuotations(existingQuotations: Quotation[] = []): Quotation[] {
  const byId = new Map<string, Quotation>();
  const seenNumbers = new Set<string>();

  const addItem = (q: Quotation) => {
    if (!q || typeof q !== 'object') return;
    const qNo = (q.quoteNumber || '').trim();
    if (q.id && byId.has(q.id)) return;
    if (q.id) {
      byId.set(q.id, q);
      if (qNo) seenNumbers.add(qNo.toLowerCase());
      return;
    }
    if (qNo && !seenNumbers.has(qNo.toLowerCase())) {
      seenNumbers.add(qNo.toLowerCase());
      byId.set(`num:${qNo.toLowerCase()}`, q);
    }
  };

  for (const q of existingQuotations) {
    addItem(q);
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const rawCache = window.localStorage.getItem('kx_quotations_fallback_cache_v1');
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        if (Array.isArray(parsed)) {
          for (const q of parsed) {
            if (q && q.id && q.quoteNumber) addItem(q as Quotation);
          }
        }
      }
    } catch {
      // ignore localStorage read errors
    }

    try {
      const rawBookingMap = window.localStorage.getItem('kx_booking_quotations_v1');
      if (rawBookingMap) {
        const parsedMap = JSON.parse(rawBookingMap) as Record<string, any>;
        for (const entry of Object.values(parsedMap)) {
          if (entry?.quotationData?.quoteNumber) {
            addItem({
              ...(entry.quotationData as Quotation),
              bookingId: entry.quotationData.bookingId || entry.bookingId,
              bookingCode: entry.quotationData.bookingCode || entry.bookingCode,
              confirmationNumber:
                entry.quotationData.confirmationNumber || entry.confirmationNumber,
            });
          } else if (entry?.quotationId && (entry?.quoteNumber || entry?.quotationNumber)) {
            addItem({
              id: entry.quotationId,
              quoteNumber: entry.quotationNumber || entry.quoteNumber,
              bookingId: entry.bookingId,
              bookingCode: entry.bookingCode,
              confirmationNumber: entry.confirmationNumber,
              issueDate: entry.issueDate || new Date().toISOString().split('T')[0],
              jobTitle: entry.jobTitle || '',
              customer: {
                name: entry.customerName || '',
                taxId: entry.customerTaxId || '',
                address: '',
              },
              items: [],
              paymentDueDate: '',
              cancellationNoticeDate: '',
              status: entry.status || 'DRAFT',
              statusLogs: [],
              createdAt: entry.createdAt || '',
              updatedAt: entry.updatedAt || '',
            } as Quotation);
          }
        }
      }
    } catch {
      // ignore localStorage read errors
    }
  }

  return filterQuotationsAgainstTombstones(Array.from(byId.values())).kept;
}

/**
 * คำนวณหาเลขที่ใบเสนอราคาถัดไปอัตโนมัติ (Next Auto-Running Quotation Number)
 */
export function getNextQuotationNumber(
  existingQuotations: Quotation[],
  targetDate: string = new Date().toISOString().split('T')[0],
  settings: NumberingSettings = loadNumberingSettings()
): string {
  const { short: targetYearShort } = getThaiBuddhistYear(targetDate);
  const targetMonth = getTwoDigitMonth(targetDate);
  const prefix = settings.prefix.trim().toUpperCase() || 'KX';
  const allKnown = collectKnownQuotations(existingQuotations);
  const usedNumbers = new Set(
    allKnown
      .map((q) => (q.quoteNumber || '').trim().toLowerCase())
      .filter(Boolean)
  );

  let highestSeq = 0;

  for (const quote of allKnown) {
    if (!quote.quoteNumber) continue;
    const parsed = parseQuotationNumber(quote.quoteNumber);
    if (!parsed) continue;
    if (parsed.prefix !== prefix) continue;

    // ตรวจสอบเงื่อนไขตาม resetFrequency
    if (settings.resetFrequency === 'monthly') {
      // ต้องตรงทั้งปีและเดือน
      if (parsed.year && parsed.month) {
        const quoteYearShort = parsed.year.slice(-2);
        if (quoteYearShort === targetYearShort && parsed.month === targetMonth) {
          if (parsed.sequence > highestSeq) {
            highestSeq = parsed.sequence;
          }
        }
      } else if (settings.format === 'SIMPLE_RUNNING') {
        if (parsed.sequence > highestSeq) highestSeq = parsed.sequence;
      }
    } else if (settings.resetFrequency === 'yearly') {
      // รีเซ็ตทุกปี: ตรงแค่ปี
      if (parsed.year) {
        const quoteYearShort = parsed.year.slice(-2);
        if (quoteYearShort === targetYearShort) {
          if (parsed.sequence > highestSeq) {
            highestSeq = parsed.sequence;
          }
        }
      } else if (settings.format === 'SIMPLE_RUNNING') {
        if (parsed.sequence > highestSeq) highestSeq = parsed.sequence;
      }
    } else {
      // continuous: รันต่อเนื่อง ไม่สนใจเดือนปี
      if (parsed.sequence > highestSeq) {
        highestSeq = parsed.sequence;
      }
    }
  }

  let nextSeq = highestSeq >= settings.startSequence ? highestSeq + 1 : settings.startSequence;
  let candidate = formatQuotationNumber(nextSeq, targetDate, settings);
  while (usedNumbers.has(candidate.trim().toLowerCase())) {
    nextSeq += 1;
    candidate = formatQuotationNumber(nextSeq, targetDate, settings);
  }
  return candidate;
}

/**
 * ตรวจสอบว่าเลขที่ใบเสนอราคานี้ซ้ำกับที่มีอยู่แล้วในระบบหรือไม่
 */
export function checkQuoteNumberAvailability(
  quoteNumber: string,
  existingQuotations: Quotation[],
  currentQuoteId?: string
): { isDuplicate: boolean; duplicateWith?: Quotation } {
  const trimmed = quoteNumber.trim().toLowerCase();
  if (!trimmed) return { isDuplicate: false };

  const allKnown = collectKnownQuotations(existingQuotations);
  const found = allKnown.find(
    (q) => (q.quoteNumber || '').trim().toLowerCase() === trimmed && q.id !== currentQuoteId
  );

  return {
    isDuplicate: !!found,
    duplicateWith: found,
  };
}

/**
 * พรีวิวชุดตัวเลขถัดไป N รายการ (เช่น ดูตัวอย่าง 3-5 ลำดับถัดไป)
 */
export function getUpcomingNumbersPreview(
  count: number = 5,
  existingQuotations: Quotation[],
  targetDate: string = new Date().toISOString().split('T')[0],
  settings: NumberingSettings = loadNumberingSettings()
): string[] {
  const first = getNextQuotationNumber(existingQuotations, targetDate, settings);
  const parsed = parseQuotationNumber(first);
  const startSeq = parsed ? parsed.sequence : settings.startSequence;

  const results: string[] = [];
  for (let i = 0; i < count; i++) {
    results.push(formatQuotationNumber(startSeq + i, targetDate, settings));
  }
  return results;
}

// ---------------------------------------------------------------------------
// Local-first Reusable / Freed Quotation Numbers Pool
// ---------------------------------------------------------------------------

export const REUSABLE_QUOTE_NUMBERS_STORAGE_KEY = 'kx_reusable_quotation_numbers_v1';
export const REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT = 'kx_reusable_numbers_updated';

export interface ReusableQuotationNumberEntry {
  quoteNumber: string;
  freedAt: string;
  sourceBookingId?: string;
  sourceBookingCode?: string;
  sourceConfirmNo?: string;
  customerName?: string;
  jobTitle?: string;
  reason?: 'booking_cancelled' | 'quotation_deleted' | 'manual';
}

export function isValidReusableQuoteNumber(quoteNumber?: string | null): boolean {
  if (!quoteNumber) return false;
  const trimmed = quoteNumber.trim();
  if (!trimmed || trimmed.length > 80) return false;
  const lower = trimmed.toLowerCase();
  if (['draft', 'ใบเสนอราคา', 'quotation', '-', 'n/a', 'none', 'null', 'undefined'].includes(lower)) {
    return false;
  }
  if (/^(url-|bk-|cf-|quote-)/i.test(trimmed)) {
    return false;
  }
  return /\d/.test(trimmed);
}

let cachedReusableRaw: string | null = null;
let cachedReusableEntries: ReusableQuotationNumberEntry[] = [];

export function loadReusableQuotationNumbers(): ReusableQuotationNumberEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(REUSABLE_QUOTE_NUMBERS_STORAGE_KEY);
    if (!raw) {
      cachedReusableRaw = null;
      cachedReusableEntries = [];
      return [];
    }
    if (raw === cachedReusableRaw) {
      return cachedReusableEntries;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      cachedReusableRaw = raw;
      cachedReusableEntries = [];
      return [];
    }
    const seen = new Set<string>();
    const results: ReusableQuotationNumberEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const qNo = typeof item.quoteNumber === 'string' ? item.quoteNumber.trim() : '';
      if (!isValidReusableQuoteNumber(qNo)) continue;
      const key = qNo.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({
        quoteNumber: qNo,
        freedAt: typeof item.freedAt === 'string' && item.freedAt ? item.freedAt : new Date().toISOString(),
        sourceBookingId: typeof item.sourceBookingId === 'string' ? item.sourceBookingId : undefined,
        sourceBookingCode: typeof item.sourceBookingCode === 'string' ? item.sourceBookingCode : undefined,
        sourceConfirmNo: typeof item.sourceConfirmNo === 'string' ? item.sourceConfirmNo : undefined,
        customerName: typeof item.customerName === 'string' ? item.customerName : undefined,
        jobTitle: typeof item.jobTitle === 'string' ? item.jobTitle : undefined,
        reason: item.reason,
      });
    }
    cachedReusableRaw = raw;
    cachedReusableEntries = results;
    return results;
  } catch {
    return cachedReusableEntries;
  }
}

export function saveReusableQuotationNumbers(entries: ReusableQuotationNumberEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const serialized = JSON.stringify(entries);
    window.localStorage.setItem(REUSABLE_QUOTE_NUMBERS_STORAGE_KEY, serialized);
    cachedReusableRaw = serialized;
    cachedReusableEntries = entries;
    try {
      window.dispatchEvent(new CustomEvent(REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT, { detail: entries }));
    } catch {
      // ignore
    }
  } catch (e) {
    console.warn('Failed to save reusable quotation numbers:', e);
  }
}

/**
 * บันทึกเลขที่ใบเสนอราคาที่ถูกยกเลิก/ลบ ลงในรายการเลขที่ว่าง (Local-first)
 */
export function addReusableQuotationNumber(
  entry: Omit<ReusableQuotationNumberEntry, 'freedAt'> & { freedAt?: string }
): boolean {
  const cleanNumber = (entry.quoteNumber || '').trim();
  if (!isValidReusableQuoteNumber(cleanNumber)) return false;

  const existing = loadReusableQuotationNumbers();
  const key = cleanNumber.toLowerCase();
  const prev = existing.find((item) => item.quoteNumber.trim().toLowerCase() === key);
  const nextEntry: ReusableQuotationNumberEntry = {
    quoteNumber: cleanNumber,
    freedAt: entry.freedAt || new Date().toISOString(),
    sourceBookingId: entry.sourceBookingId?.trim() || prev?.sourceBookingId,
    sourceBookingCode: entry.sourceBookingCode?.trim() || prev?.sourceBookingCode,
    sourceConfirmNo: entry.sourceConfirmNo?.trim() || prev?.sourceConfirmNo,
    customerName: entry.customerName?.trim() || prev?.customerName,
    jobTitle: entry.jobTitle?.trim() || prev?.jobTitle,
    reason: entry.reason || prev?.reason || 'quotation_deleted',
  };

  const filtered = existing.filter((item) => item.quoteNumber.trim().toLowerCase() !== key);
  saveReusableQuotationNumbers([nextEntry, ...filtered].slice(0, 100));
  return true;
}

/**
 * ลบเลขที่ใบเสนอราคาออกจากรายการเลขที่ว่าง เมื่อถูกนำกลับมาใช้แล้วหรือลบออกด้วยตนเอง
 */
export function consumeReusableQuotationNumber(quoteNumber?: string | null): void {
  if (!quoteNumber) return;
  const key = quoteNumber.trim().toLowerCase();
  if (!key) return;
  const existing = loadReusableQuotationNumbers();
  const next = existing.filter((item) => item.quoteNumber.trim().toLowerCase() !== key);
  if (next.length !== existing.length) {
    saveReusableQuotationNumbers(next);
  }
}

export const removeReusableQuotationNumber = consumeReusableQuotationNumber;

/**
 * คืนรายการเลขที่ว่างที่พร้อมให้นำกลับมาใช้ใหม่ โดยกรองเลขที่ยังถูกใช้งานอยู่ในปัจจุบันออกทั้งหมด
 */
export function getAvailableReusableQuotationNumbers(
  activeQuotations: Quotation[] = [],
  currentQuoteId?: string
): ReusableQuotationNumberEntry[] {
  const pool = loadReusableQuotationNumbers();
  if (pool.length === 0) return [];

  const allKnownActive = collectKnownQuotations(activeQuotations);
  const activeUsedSet = new Set(
    allKnownActive
      .filter((q) => !currentQuoteId || q.id !== currentQuoteId)
      .map((q) => (q.quoteNumber || '').trim().toLowerCase())
      .filter(Boolean)
  );

  return pool.filter((entry) => {
    const key = entry.quoteNumber.trim().toLowerCase();
    return Boolean(key) && !activeUsedSet.has(key);
  });
}

