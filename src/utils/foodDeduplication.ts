import { Quotation, QuotationItem } from '../types';

export interface UpstreamFoodMeta {
  id?: string;
  description?: string;
  name?: string;
  title?: string;
  label?: string;
  category?: string;
  type?: string;
  option?: string;
  breakStyle?: string;
  breakCount?: number;
  lunchStyle?: string;
  bringOwnType?: string;
  subOptionLabel?: string;
  details?: string;
  formulaNote?: string;
  quantity?: number;
  qty?: number;
  unit?: string;
  unitPrice?: number;
  price?: number;
  rate?: number;
  amount?: number;
  total?: number;
  usageDate?: string;
  eventDate?: string;
}

const THAI_MONTH_MAP: Record<string, string> = {
  มกราคม: '01',
  'ม.ค.': '01',
  กุมภาพันธ์: '02',
  'ก.พ.': '02',
  มีนาคม: '03',
  'มี.ค.': '03',
  เมษายน: '04',
  'เม.ย.': '04',
  พฤษภาคม: '05',
  'พ.ค.': '05',
  มิถุนายน: '06',
  'มิ.ย.': '06',
  กรกฎาคม: '07',
  'ก.ค.': '07',
  สิงหาคม: '08',
  'ส.ค.': '08',
  กันยายน: '09',
  'ก.ย.': '09',
  ตุลาคม: '10',
  'ต.ค.': '10',
  พฤศจิกายน: '11',
  'พ.ย.': '11',
  ธันวาคม: '12',
  'ธ.ค.': '12',
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeComparableDate(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    let y = parseInt(isoMatch[1], 10);
    if (y > 2400) y -= 543;
    return `${y}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  const dmyMatch = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    let y = parseInt(dmyMatch[3], 10);
    if (y > 2400) y -= 543;
    return `${y}-${dmyMatch[2].padStart(2, '0')}-${dmyMatch[1].padStart(2, '0')}`;
  }

  // Thai date format: e.g. "12 ตุลาคม 2569" or "12 ต.ค. 2569"
  const thaiMatch = trimmed.match(/^(\d{1,2})\s+([^\s\d]+)\s+(\d{4})$/);
  if (thaiMatch) {
    const mm = THAI_MONTH_MAP[thaiMatch[2]];
    if (mm) {
      let y = parseInt(thaiMatch[3], 10);
      if (y > 2400) y -= 543;
      return `${y}-${mm}-${thaiMatch[1].padStart(2, '0')}`;
    }
  }

  return trimmed.toLowerCase();
}

export function isRoomOrNonFoodCategory(
  itemOrDesc:
    | string
    | (Partial<QuotationItem> & { category?: string; type?: string; id?: string })
): boolean {
  if (typeof itemOrDesc === 'string') {
    const d = itemOrDesc.toLowerCase();
    return (
      d.includes('ค่าเช่าห้อง') ||
      d.includes('ค่าห้อง') ||
      d.includes('room rental') ||
      d.includes('ค่าโอที') ||
      d.includes('ล่วงเวลา') ||
      d.includes('เกินเวลา') ||
      d.includes('overtime') ||
      d.includes('อุปกรณ์เพิ่มเติม')
    );
  }

  const cat = String(itemOrDesc.category || itemOrDesc.type || '').toLowerCase();
  if (
    cat === 'room' ||
    cat === 'venue' ||
    cat === 'space' ||
    cat === 'overtime' ||
    cat === 'ot' ||
    cat === 'equipment'
  ) {
    return true;
  }

  const id = String(itemOrDesc.id || '').toLowerCase();
  if (id === 'room' || id === 'overtime' || id.startsWith('eq-') || id.startsWith('ot-')) {
    return true;
  }

  const d = String(itemOrDesc.description || '').toLowerCase();
  return (
    d.includes('ค่าเช่าห้อง') ||
    d.includes('ค่าห้อง') ||
    d.includes('room rental') ||
    d.includes('ค่าโอที') ||
    d.includes('ล่วงเวลา') ||
    d.includes('เกินเวลา') ||
    d.includes('overtime') ||
    d.includes('อุปกรณ์เพิ่มเติม')
  );
}

export function isFoodOrCateringItem(
  itemOrDesc:
    | string
    | (Partial<QuotationItem> & {
        category?: string;
        type?: string;
        option?: string;
        breakStyle?: string;
        lunchStyle?: string;
        bringOwnType?: string;
        id?: string;
        name?: string;
        title?: string;
        label?: string;
      })
): boolean {
  if (typeof itemOrDesc === 'string') {
    if (isRoomOrNonFoodCategory(itemOrDesc)) return false;
    const d = itemOrDesc.toLowerCase();
    return (
      d.includes('อาหาร') ||
      d.includes('เบรค') ||
      d.includes('เบรก') ||
      d.includes('เครื่องดื่ม') ||
      d.includes('ของว่าง') ||
      d.includes('snack') ||
      d.includes('coffee break') ||
      d.includes('meal box') ||
      d.includes('boxed lunch') ||
      d.includes('buffet') ||
      d.includes('lunch') ||
      d.includes('dinner') ||
      d.includes('breakfast') ||
      d.includes('บุฟเฟ่ต์') ||
      d.includes('ค็อกเทล') ||
      d.includes('cocktail') ||
      d.includes('catering') ||
      d.includes('corkage') ||
      d.includes('นำเข้า') ||
      d.includes('จัดเลี้ยง') ||
      d.includes('refreshment') ||
      d.includes('food & beverage') ||
      d.includes('food and beverage') ||
      d.includes('f&b')
    );
  }

  const cat = String(itemOrDesc.category || itemOrDesc.type || '').toLowerCase();
  const id = String(itemOrDesc.id || '').toLowerCase();
  const isFoodId =
    id === 'food' ||
    id.startsWith('food-') ||
    id.startsWith('catering') ||
    id.startsWith('snack') ||
    id.startsWith('meal');

  if (
    cat.includes('food') ||
    cat.includes('catering') ||
    cat.includes('break') ||
    cat.includes('meal') ||
    cat.includes('snack') ||
    cat.includes('corkage') ||
    cat.includes('lunch') ||
    cat.includes('dinner') ||
    cat.includes('dining') ||
    isFoodId ||
    Boolean(itemOrDesc.breakStyle || itemOrDesc.lunchStyle || itemOrDesc.bringOwnType) ||
    itemOrDesc.option === 'VENUE_CATERING' ||
    itemOrDesc.option === 'BRING_OWN'
  ) {
    return true;
  }

  if (isRoomOrNonFoodCategory(itemOrDesc)) return false;

  const combinedDesc = [
    itemOrDesc.description,
    itemOrDesc.name,
    itemOrDesc.title,
    itemOrDesc.label,
  ]
    .filter(Boolean)
    .join(' ');

  return isFoodOrCateringItem(combinedDesc);
}

export function inferFoodUnit(
  meta: Pick<
    UpstreamFoodMeta,
    'unit' | 'option' | 'breakStyle' | 'lunchStyle' | 'bringOwnType' | 'quantity' | 'qty' | 'amount' | 'total'
  >,
  description: string
): string {
  const explicitUnit = (meta.unit || '').trim();
  if (explicitUnit) return explicitUnit;

  const descLower = (description || '').toLowerCase();
  const qty = meta.quantity ?? meta.qty ?? 1;

  if (
    meta.option === 'BRING_OWN' ||
    meta.bringOwnType ||
    descLower.includes('นำเข้า') ||
    descLower.includes('corkage') ||
    descLower.includes('bring own') ||
    descLower.includes('bring-own')
  ) {
    return qty <= 1 ? 'วัน' : 'ชุด';
  }

  if (
    meta.breakStyle === 'SNACK_BOX' ||
    meta.lunchStyle === 'BOXED_LUNCH' ||
    /snack\s*box|อาหารกล่อง|ข้าวกล่อง|meal\s*box|boxed\s*lunch/i.test(descLower)
  ) {
    return 'กล่อง';
  }

  if (
    meta.breakStyle === 'BREAK' ||
    meta.lunchStyle === 'BUFFET_LUNCH' ||
    /coffee\s*break|อาหารว่าง|เบรค|เบรก|บุฟเฟ่ต์|buffet|ค็อกเทล|cocktail/i.test(descLower)
  ) {
    return 'ท่าน';
  }

  return qty > 1 ? 'ชุด' : 'รายการ';
}

function appendUniqueClause(base: string, clause?: string): string {
  const c = (clause || '').trim();
  if (!c) return base;
  if (!base) return c;
  const normBase = base.toLowerCase().replace(/\s+/g, ' ');
  const normClause = c.toLowerCase().replace(/\s+/g, ' ');
  if (normBase.includes(normClause)) return base;
  return `${base} (${c})`;
}

/**
 * Format an upstream line-oa-kx food item cleanly without duplicating clauses.
 */
export function buildUpstreamFoodDescription(
  meta: UpstreamFoodMeta,
  fallbackLabel?: string
): string {
  let base = (
    meta.name ||
    meta.description ||
    meta.title ||
    meta.label ||
    fallbackLabel ||
    'ค่าบริการอาหารและเครื่องดื่ม'
  ).trim();

  // If raw formula/details string was passed directly in `details` with " · ", split and include only unseen parts
  const subOption = (meta.subOptionLabel || '').trim();
  const breakCount =
    meta.breakCount !== undefined && Number.isFinite(Number(meta.breakCount)) && Number(meta.breakCount) > 0
      ? Math.round(Number(meta.breakCount))
      : 0;
  const breakLabel = breakCount
    ? `${breakCount} ${meta.breakStyle === 'SNACK_BOX' ? 'Snack Box' : 'เบรค'}`
    : '';

  const detailSegments: string[] = [];
  const pushSegmentIfNew = (seg?: string) => {
    const clean = (seg || '').trim();
    if (!clean) return;
    const normBase = base.toLowerCase().replace(/\s+/g, ' ');
    const normClean = clean.toLowerCase().replace(/\s+/g, ' ');
    if (normBase.includes(normClean)) return;
    if (detailSegments.some((s) => s.toLowerCase().replace(/\s+/g, ' ').includes(normClean))) {
      return;
    }
    detailSegments.push(clean);
  };

  pushSegmentIfNew(subOption);
  pushSegmentIfNew(breakLabel);

  if (meta.details) {
    for (const part of meta.details.split(/\s*·\s*/)) {
      pushSegmentIfNew(part);
    }
  }
  pushSegmentIfNew(meta.formulaNote);

  if (detailSegments.length > 0) {
    base = appendUniqueClause(base, detailSegments.join(' · '));
  }

  return base;
}

const GENERIC_FOOD_DESC_SET = new Set([
  'ค่าบริการอาหารและเครื่องดื่ม',
  'ค่าบริการอาหารและเครื่องดื่ม จัดเลี้ยงของสถานที่',
  'ค่าอาหารและเครื่องดื่ม',
  'ค่าอาหารและเครื่องดื่มเพิ่มเติม',
  'ค่าอาหาร',
  'catering',
  'food & beverage',
  'food & beverage fee',
  'food and beverage',
  'food & catering fee',
]);

function normalizeFoodText(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[•·|(),:[\]{}\-_/+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isGenericFoodDescription(desc: string): boolean {
  const norm = normalizeFoodText(desc);
  if (!norm) return true;
  if (GENERIC_FOOD_DESC_SET.has(norm)) return true;
  // Strip common outer wrappers
  const stripped = norm
    .replace(/จัดเลี้ยงของสถานที่/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return GENERIC_FOOD_DESC_SET.has(stripped);
}

function normalizeFoodCore(desc: string): string {
  let s = normalizeFoodText(desc);
  s = s
    .replace(/ค่าบริการอาหารและเครื่องดื่ม/g, '')
    .replace(/ค่าอาหารและเครื่องดื่ม/g, '')
    .replace(/จัดเลี้ยงของสถานที่/g, '')
    .replace(/ค่าอาหารจัดเลี้ยง/g, '')
    .replace(/ค่าอาหารว่างและเครื่องดื่ม/g, '')
    .replace(/ค่าอาหารว่าง/g, '')
    .replace(/ค่านำเข้าอาหารและเครื่องดื่ม/g, 'นำเข้า')
    .replace(/ค่านำเข้าอาหาร/g, 'นำเข้า')
    .replace(/bring own/g, 'นำเข้า')
    .replace(/corkage/g, 'นำเข้า')
    .replace(/รายการอาหาร/g, '')
    .replace(/\b\d+(?:\.\d+)?\s*(?:บ\.|บาท|thb)\s*[×x*]\s*\d+\s*(?:ท่าน|กล่อง|ชุด|คน|pax)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

interface FoodFacets {
  sessions: Set<string>;
  styles: Set<string>;
  breakCount?: string;
}

function extractFoodFacets(desc: string): FoodFacets {
  const d = (desc || '').toLowerCase();
  const sessions = new Set<string>();
  if (/เช้า|morning|breakfast/.test(d)) sessions.add('morning');
  if (/บ่าย|afternoon/.test(d)) sessions.add('afternoon');
  if (/กลางวัน|lunch/.test(d)) sessions.add('lunch');
  if (/เย็น|dinner|evening/.test(d)) sessions.add('evening');

  const styles = new Set<string>();
  if (/snack\s*box|สแน็คบ็อกซ์|สแน็คบอกซ์/.test(d)) styles.add('snack_box');
  if (/coffee\s*break|คอฟฟี่เบรค|แบบเบรค/.test(d)) styles.add('coffee_break');
  if (/meal\s*box|boxed\s*lunch|อาหารกล่อง|ข้าวกล่อง|แบบกล่อง/.test(d)) styles.add('boxed');
  if (/บุฟเฟ่ต์|บุฟเฟต์|buffet/.test(d)) styles.add('buffet');
  if (/ค็อกเทล|cocktail/.test(d)) styles.add('cocktail');
  if (/นำเข้า|corkage|bring[\s_-]*own/.test(d)) styles.add('bring_own');

  const breakMatch = d.match(/(\d+)\s*(?:เบรค|เบรก|breaks?|snack\s*box)/i);
  const breakCount = breakMatch ? breakMatch[1] : undefined;

  return { sessions, styles, breakCount };
}

function haveConflictingFacets(a: FoodFacets, b: FoodFacets): boolean {
  if (a.breakCount && b.breakCount && a.breakCount !== b.breakCount) {
    return true;
  }

  // If both explicitly declare session(s) and their sets are not equal (e.g. morning vs afternoon, morning vs morning+afternoon)
  if (a.sessions.size > 0 && b.sessions.size > 0) {
    if (a.sessions.size !== b.sessions.size) return true;
    for (const s of a.sessions) {
      if (!b.sessions.has(s)) return true;
    }
  }

  // If both explicitly declare style(s) and they have zero overlap
  if (a.styles.size > 0 && b.styles.size > 0) {
    let hasOverlap = false;
    for (const st of a.styles) {
      if (b.styles.has(st)) {
        hasOverlap = true;
        break;
      }
    }
    if (!hasOverlap) return true;
  }

  return false;
}

function normalizeUpstreamFoodId(id?: string): string {
  const clean = (id || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'food' || /^food-\d+$/.test(clean)) {
    return clean;
  }
  return '';
}

function scoreFoodItemQuality(item: QuotationItem): number {
  let score = 0;
  const desc = (item.description || '').trim();
  if (!isGenericFoodDescription(desc)) score += 100;
  if ((Number(item.quantity) || 0) > 1) score += 20;
  const unit = (item.unit || '').trim();
  if (unit && unit !== 'รายการ') score += 15;
  if (item.usageDate || item.eventDate) score += 10;
  // Slightly prefer more informative descriptions, capped so overly redundant strings don't dominate
  score += Math.min(25, desc.length / 4);
  return score;
}

function pickPreferredFoodItem(a: QuotationItem, b: QuotationItem): QuotationItem {
  const scoreA = scoreFoodItemQuality(a);
  const scoreB = scoreFoodItemQuality(b);
  const primary = scoreB > scoreA ? b : a;
  const secondary = primary === a ? b : a;

  const resolvedDate =
    primary.usageDate || primary.eventDate || secondary.usageDate || secondary.eventDate || '';

  return {
    ...primary,
    unit:
      primary.unit && primary.unit !== 'รายการ'
        ? primary.unit
        : secondary.unit || primary.unit || 'รายการ',
    usageDate: resolvedDate,
    eventDate: resolvedDate,
    usageTime: '',
    eventTime: '',
    discountPercent: 0,
  };
}

function areFoodItemsDuplicates(
  a: QuotationItem,
  b: QuotationItem,
  ignoreDate: boolean
): boolean {
  const dateA = normalizeComparableDate(a.usageDate || a.eventDate);
  const dateB = normalizeComparableDate(b.usageDate || b.eventDate);
  if (!ignoreDate && dateA && dateB && dateA !== dateB) {
    return false;
  }

  const facetsA = extractFoodFacets(a.description || '');
  const facetsB = extractFoodFacets(b.description || '');
  if (haveConflictingFacets(facetsA, facetsB)) {
    return false;
  }

  const amtA = round2(Number(a.amount) || 0);
  const amtB = round2(Number(b.amount) || 0);
  const qtyA = Number(a.quantity) || 1;
  const qtyB = Number(b.quantity) || 1;
  const upA = round2(Number(a.unitPrice) || 0);
  const upB = round2(Number(b.unitPrice) || 0);

  const sameAmount = Math.abs(amtA - amtB) <= 1;
  const sameQtyAndPrice = qtyA === qtyB && Math.abs(upA - upB) <= 0.5;
  if (!sameAmount && !sameQtyAndPrice) {
    return false;
  }

  const normA = normalizeFoodText(a.description || '');
  const normB = normalizeFoodText(b.description || '');
  if (normA && normA === normB) {
    return true;
  }

  const idA = normalizeUpstreamFoodId(a.id);
  const idB = normalizeUpstreamFoodId(b.id);
  if (idA && idB && idA === idB && sameAmount) {
    return true;
  }

  const genericA = isGenericFoodDescription(a.description || '');
  const genericB = isGenericFoodDescription(b.description || '');
  if ((genericA || genericB) && (amtA > 0 || amtB > 0) && sameAmount) {
    if (qtyA === qtyB || qtyA === 1 || qtyB === 1) {
      return true;
    }
  }

  const coreA = normalizeFoodCore(a.description || '');
  const coreB = normalizeFoodCore(b.description || '');
  if (coreA && coreB) {
    if (coreA === coreB) return true;
    if (
      (coreA.length >= 4 && coreB.includes(coreA)) ||
      (coreB.length >= 4 && coreA.includes(coreB))
    ) {
      return true;
    }
  }

  // Also check prefix similarity when line-oa-kx `lineItems` appended " · details" onto the same package name
  const headA = normalizeFoodCore((a.description || '').split(/[·(•]/)[0] || '');
  const headB = normalizeFoodCore((b.description || '').split(/[·(•]/)[0] || '');
  if (headA && headB && headA.length >= 4 && (headA === headB || headA.includes(headB) || headB.includes(headA))) {
    return true;
  }

  return false;
}

/**
 * Deduplicate duplicate food/catering line items while preserving all non-food items,
 * multi-day food items (distinct dates), and distinct food packages/courses.
 */
export function deduplicateFoodItems(
  items: QuotationItem[],
  options: { ignoreDate?: boolean } = {}
): QuotationItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const ignoreDate = Boolean(options.ignoreDate);

  const result: QuotationItem[] = [];
  const foodIndices: number[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;

    if (!isFoodOrCateringItem(rawItem)) {
      result.push(rawItem);
      continue;
    }

    const normalizedFood: QuotationItem = {
      ...rawItem,
      description: (rawItem.description || 'ค่าบริการอาหารและเครื่องดื่ม').trim(),
      discountPercent: 0,
      usageTime: '',
      eventTime: '',
    };

    const dupPos = foodIndices.findIndex((resIdx) =>
      areFoodItemsDuplicates(result[resIdx], normalizedFood, ignoreDate)
    );

    if (dupPos >= 0) {
      const targetIdx = foodIndices[dupPos];
      result[targetIdx] = pickPreferredFoodItem(result[targetIdx], normalizedFood);
    } else {
      foodIndices.push(result.length);
      result.push(normalizedFood);
    }
  }

  // Secondary guard: if there are >= 2 specific food items on a date AND a generic summary row
  // (e.g. "ค่าบริการอาหารและเครื่องดื่ม") whose amount equals the sum of those specific food items on that date,
  // drop the redundant generic summary row.
  const genericSummaryIndicesToRemove = new Set<number>();
  for (const idx of foodIndices) {
    const candidate = result[idx];
    if (!isGenericFoodDescription(candidate.description)) continue;
    const candAmt = round2(Number(candidate.amount) || 0);
    if (candAmt <= 0) continue;
    const candDate = normalizeComparableDate(candidate.usageDate || candidate.eventDate);

    const specificSiblings = foodIndices
      .filter((otherIdx) => otherIdx !== idx && !genericSummaryIndicesToRemove.has(otherIdx))
      .map((otherIdx) => result[otherIdx])
      .filter((other) => {
        if (isGenericFoodDescription(other.description)) return false;
        const otherDate = normalizeComparableDate(other.usageDate || other.eventDate);
        return !candDate || !otherDate || candDate === otherDate;
      });

    if (specificSiblings.length >= 2) {
      const siblingSum = round2(
        specificSiblings.reduce((s, it) => s + (Number(it.amount) || 0), 0)
      );
      if (Math.abs(siblingSum - candAmt) <= 1) {
        genericSummaryIndicesToRemove.add(idx);
      }
    }
  }

  if (genericSummaryIndicesToRemove.size > 0) {
    return result.filter((_, idx) => !genericSummaryIndicesToRemove.has(idx));
  }

  return result;
}

export function computeItemsTotalAmount(items: QuotationItem[]): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  return round2(items.reduce((sum, item) => sum + (Number(item?.amount) || 0), 0));
}

export function sanitizeQuotationFoodItems(quotation: Quotation): Quotation {
  const cleanedItems = deduplicateFoodItems(quotation.items || []);
  const totalAmount = computeItemsTotalAmount(cleanedItems);
  return {
    ...quotation,
    items: cleanedItems,
    totalAmount,
  };
}
