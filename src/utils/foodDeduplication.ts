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
      d.includes('lunch box') ||
      d.includes('ข้าวกล่อง') ||
      d.includes('เบนโตะ') ||
      d.includes('bento') ||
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

export function isMaidOvertimeItem(
  itemOrDesc:
    | string
    | (Partial<QuotationItem> & {
        category?: string;
        type?: string;
        name?: string;
        title?: string;
        label?: string;
      })
): boolean {
  const text =
    typeof itemOrDesc === 'string'
      ? itemOrDesc
      : [
          itemOrDesc.description,
          itemOrDesc.name,
          itemOrDesc.title,
          itemOrDesc.label,
          itemOrDesc.category,
          itemOrDesc.type,
        ]
          .filter(Boolean)
          .join(' ');
  const lower = (text || '').toLowerCase();
  if (!lower) return false;

  const hasMaidKeyword =
    lower.includes('แม่บ้าน') ||
    lower.includes('housekeep') ||
    /\bmaid\b/i.test(lower);
  if (!hasMaidKeyword) return false;

  const hasOvertimeContext =
    lower.includes('โอที') ||
    lower.includes('ค่าแม่บ้าน') ||
    lower.includes('ล่วงเวลา') ||
    lower.includes('เกินเวลา') ||
    lower.includes('overtime') ||
    /(?:^|[\s(/\-:,])ot(?:$|[\s)/\-:,])/i.test(lower);

  if (hasOvertimeContext) return true;

  if (typeof itemOrDesc !== 'string') {
    const unit = String(itemOrDesc.unit || '').trim().toLowerCase();
    if (/^(?:ชั่วโมง|ชม\.?|hours?|hrs?|hour)$/.test(unit)) {
      return true;
    }
  }
  return false;
}

export function isCorkageFoodItem(
  itemOrDesc:
    | string
    | (Partial<QuotationItem> & {
        option?: string;
        bringOwnType?: string;
        name?: string;
        title?: string;
        label?: string;
      })
): boolean {
  if (typeof itemOrDesc === 'string') {
    const d = itemOrDesc.toLowerCase();
    return (
      d.includes('นำเข้า') ||
      d.includes('corkage') ||
      d.includes('bring own') ||
      d.includes('bring-own')
    );
  }
  if (itemOrDesc.option === 'BRING_OWN' || Boolean(itemOrDesc.bringOwnType)) {
    return true;
  }
  const combined = [
    itemOrDesc.description,
    itemOrDesc.name,
    itemOrDesc.title,
    itemOrDesc.label,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return (
    combined.includes('นำเข้า') ||
    combined.includes('corkage') ||
    combined.includes('bring own') ||
    combined.includes('bring-own')
  );
}

export function normalizeQuotationItemUnit(
  item: QuotationItem,
  meta?: Partial<UpstreamFoodMeta>
): QuotationItem {
  if (!item || typeof item !== 'object') return item;
  const currentUnit = (item.unit || '').trim();

  if (isMaidOvertimeItem(item)) {
    if (
      !currentUnit ||
      /^(?:ชั่วโมง|ชม\.?|hours?|hrs?|hour|รายการ|item|items)$/i.test(currentUnit)
    ) {
      return { ...item, unit: 'งาน' };
    }
    return item;
  }

  const itemWithMeta = meta ? { ...meta, ...item } : item;
  if (isFoodOrCateringItem(itemWithMeta) && !isCorkageFoodItem(itemWithMeta)) {
    if (/^(?:กล่อง|box|boxes)$/i.test(currentUnit)) {
      return { ...item, unit: 'ท่าน' };
    }
    if (!currentUnit) {
      const inferred = inferFoodUnit(itemWithMeta, item.description || '');
      const normalizedInferred = /^(?:กล่อง|box|boxes)$/i.test(inferred) ? 'ท่าน' : inferred;
      return normalizedInferred ? { ...item, unit: normalizedInferred } : item;
    }
  }

  return item;
}

export function inferFoodUnit(
  meta: Pick<
    UpstreamFoodMeta,
    'unit' | 'option' | 'breakStyle' | 'lunchStyle' | 'bringOwnType' | 'quantity' | 'qty' | 'amount' | 'total'
  >,
  description: string
): string {
  const descLower = (description || '').toLowerCase();
  const isCorkage =
    meta.option === 'BRING_OWN' ||
    Boolean(meta.bringOwnType) ||
    descLower.includes('นำเข้า') ||
    descLower.includes('corkage') ||
    descLower.includes('bring own') ||
    descLower.includes('bring-own');

  const explicitUnit = (meta.unit || '').trim();
  if (explicitUnit) {
    if (!isCorkage && /^(?:กล่อง|box|boxes)$/i.test(explicitUnit)) {
      return 'ท่าน';
    }
    return explicitUnit;
  }

  const qty = meta.quantity ?? meta.qty ?? 1;

  if (isCorkage) {
    return qty <= 1 ? 'วัน' : 'ชุด';
  }

  if (
    meta.breakStyle === 'SNACK_BOX' ||
    meta.lunchStyle === 'BOXED_LUNCH' ||
    /snack\s*box|อาหารกล่อง|ข้าวกล่อง|meal\s*box|boxed\s*lunch|lunch\s*box/i.test(descLower)
  ) {
    return 'ท่าน';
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

const THAI_SESSION_MAP: Record<string, string> = {
  เช้า: 'morning',
  morning: 'morning',
  บ่าย: 'afternoon',
  afternoon: 'afternoon',
  กลางวัน: 'lunch',
  lunch: 'lunch',
  เย็น: 'evening',
  evening: 'evening',
};

function canonicalizePhrase(text: string): string {
  return (text || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .toLowerCase()
    .replace(/คอฟฟี่เบรก/g, 'คอฟฟี่เบรค')
    .replace(/เบรก/g, 'เบรค')
    .replace(/สแน[็๊]?ค\s*บ[็๊อ]?กซ์/g, 'สแน็คบ็อกซ์')
    .replace(/บุฟเฟต์/g, 'บุฟเฟ่ต์')
    .replace(/\s*\+\s*/g, ' + ')
    .replace(/\s*\/\s*/g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isPhraseBoundaryLeft(haystack: string, idx: number, firstChar: string): boolean {
  if (idx <= 0) return true;
  const prev = haystack[idx - 1];
  if (/[\s([{/·•|,;:+–—\-]/.test(prev)) return true;
  if (/\d/.test(firstChar)) {
    return !/\d/.test(prev);
  }
  if (/[ก-๙]/.test(firstChar)) {
    return !/[ก-๙a-z0-9]/i.test(prev);
  }
  return !/[a-z0-9]/i.test(prev);
}

function isPhraseBoundaryRight(haystack: string, endIdx: number, lastChar: string): boolean {
  if (endIdx >= haystack.length) return true;
  const next = haystack[endIdx];
  if (/[\s)\]}./·•|,;:+–—\-(]/.test(next)) return true;
  if (/\d/.test(lastChar)) {
    return !/\d/.test(next);
  }
  if (/[ก-๙]/.test(lastChar)) {
    return !/[ก-๙a-z0-9]/i.test(next);
  }
  return !/[a-z0-9]/i.test(next);
}

function containsCanonicalPhrase(haystackRaw: string, needleRaw: string): boolean {
  const h = canonicalizePhrase(haystackRaw);
  const n = canonicalizePhrase(needleRaw);
  if (!h || !n) return false;
  if (h === n) return true;

  let start = 0;
  while (start <= h.length - n.length) {
    const idx = h.indexOf(n, start);
    if (idx === -1) return false;
    const end = idx + n.length;
    if (
      isPhraseBoundaryLeft(h, idx, n[0]) &&
      isPhraseBoundaryRight(h, end, n[n.length - 1])
    ) {
      return true;
    }
    start = idx + 1;
  }
  return false;
}

function collapseAdjacentRepeatedTokens(text: string): string {
  const trimmed = (text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';

  const tokens = trimmed.split(' ');
  for (let window = Math.min(6, Math.floor(tokens.length / 2)); window >= 1; window--) {
    let i = 0;
    while (i <= tokens.length - 2 * window) {
      const left = tokens.slice(i, i + window).join(' ');
      const right = tokens.slice(i + window, i + 2 * window).join(' ');
      const cLeft = canonicalizePhrase(left);
      const cRight = canonicalizePhrase(right);

      const isSinglePunctOrNumber =
        window === 1 && (cLeft.length < 2 || !/[ก-๙a-z]/i.test(cLeft));

      if (!isSinglePunctOrNumber && cLeft && cLeft === cRight) {
        tokens.splice(i + window, window);
        continue;
      }
      i++;
    }
  }
  return tokens.join(' ');
}

function normalizeBreakKey(numStr: string, unitRaw: string): string {
  const u = canonicalizePhrase(unitRaw);
  if (/^เบรค$|^เบรก$|^(?:sets?\s+of\s+)?(?:sets?\s+)?breaks?$/i.test(u)) return `${numStr} เบรค`;
  if (/snack\s*box/i.test(u)) return `${numStr} snack box`;
  return `${numStr} ${u}`;
}

function extractBreakKeyEntries(
  text: string
): Array<{ key: string; session?: string }> {
  const entries: Array<{ key: string; session?: string }> = [];
  const regex = /(\d+)\s*(เบรค|เบรก|(?:sets?\s+of\s+|sets?\s+)?breaks?|snack\s*box)(?![ก-๙a-z0-9])/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const key = normalizeBreakKey(match[1], match[2]);
    const before = text.slice(0, match.index).replace(/[(\s·•|,;:+–—\-]+$/g, '');
    const sessionMatch = before.match(/(เช้า|บ่าย|กลางวัน|เย็น|morning|afternoon|lunch|evening)$/i);
    const session = sessionMatch ? THAI_SESSION_MAP[sessionMatch[1].toLowerCase()] : undefined;
    entries.push({ key, session });
  }
  return entries;
}

function stripDuplicateBreakCounts(
  text: string,
  externalBreakKeys: Set<string>
): string {
  if (!text) return '';
  const regex = /(\d+)\s*(เบรค|เบรก|(?:sets?\s+of\s+|sets?\s+)?breaks?|snack\s*box)(?![ก-๙a-z0-9])/gi;
  const seenLocal = new Set<string>();
  const removals: Array<{ start: number; end: number }> = [];

  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const key = normalizeBreakKey(match[1], match[2]);
    const before = text.slice(0, match.index).replace(/[(\s·•|,;:+–—\-]+$/g, '');
    const sessionMatch = before.match(/(เช้า|บ่าย|กลางวัน|เย็น|morning|afternoon|lunch|evening)$/i);
    const session = sessionMatch ? THAI_SESSION_MAP[sessionMatch[1].toLowerCase()] : undefined;

    if (session) {
      const sessionKey = `${key}@${session}`;
      if (seenLocal.has(sessionKey)) {
        removals.push({ start: match.index, end: match.index + match[0].length });
      } else {
        seenLocal.add(sessionKey);
      }
    } else {
      if (externalBreakKeys.has(key) || seenLocal.has(key)) {
        removals.push({ start: match.index, end: match.index + match[0].length });
      } else {
        seenLocal.add(key);
      }
    }
  }

  if (removals.length === 0) return text;
  let out = '';
  let cursor = 0;
  for (const r of removals) {
    out += text.slice(cursor, r.start);
    cursor = r.end;
  }
  out += text.slice(cursor);
  return out;
}

function splitTopLevelByRegex(input: string, sepRegex: RegExp): { parts: string[]; seps: string[] } {
  const parts: string[] = [];
  const seps: string[] = [];
  let depth = 0;
  let lastIndex = 0;
  const flags = sepRegex.flags.includes('g') ? sepRegex.flags : `${sepRegex.flags}g`;
  const re = new RegExp(sepRegex.source, flags);

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;

    if (depth === 0) {
      re.lastIndex = i;
      const m = re.exec(input);
      if (m && m.index === i) {
        parts.push(input.slice(lastIndex, i));
        seps.push(m[0]);
        lastIndex = i + m[0].length;
        i = lastIndex - 1;
      }
    }
  }
  parts.push(input.slice(lastIndex));
  return { parts, seps };
}

function cleanupDanglingPunctuation(text: string): string {
  return (text || '')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/(\s*[·•|;]\s*){2,}/g, ' · ')
    .replace(/^[\s·•|;,+/–—\-]+/, '')
    .replace(/[\s·•|;,+/–—\-]+$/, '')
    .replace(/\(\s*[·•|;,+/–—\-]+\s*/g, '(')
    .replace(/\s*[·•|;,+/–—\-]+\s*\)/g, ')')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function deduplicateTopLevelDelimiters(
  segment: string,
  externalContext: string,
  sepRegex: RegExp,
  defaultJoiner: string,
  dropIfInExternal: boolean
): string {
  const { parts, seps } = splitTopLevelByRegex(segment, sepRegex);
  if (parts.length <= 1) return segment.trim();

  const kept: string[] = [];
  const keptSeps: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const rawPart = parts[i].trim();
    if (!rawPart) continue;
    const partCanon = canonicalizePhrase(rawPart);
    if (!partCanon) continue;

    if (dropIfInExternal && externalContext && containsCanonicalPhrase(externalContext, rawPart)) {
      continue;
    }

    if (kept.some((k) => canonicalizePhrase(k) === partCanon || containsCanonicalPhrase(k, rawPart))) {
      continue;
    }

    const subsumedIdx = kept.findIndex((k) => containsCanonicalPhrase(rawPart, k));
    if (subsumedIdx >= 0) {
      kept[subsumedIdx] = rawPart;
      continue;
    }

    if (kept.length > 0) {
      keptSeps.push(seps[i - 1] || defaultJoiner);
    }
    kept.push(rawPart);
  }

  if (kept.length === 0) return '';
  let rebuilt = kept[0];
  for (let i = 1; i < kept.length; i++) {
    rebuilt += `${keptSeps[i - 1]}${kept[i]}`;
  }
  return rebuilt;
}

interface TopLevelSpan {
  type: 'text' | 'paren';
  value: string;
}

function parseTopLevelSpans(input: string): TopLevelSpan[] {
  const spans: TopLevelSpan[] = [];
  let depth = 0;
  let bufStart = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '(') {
      if (depth === 0) {
        if (i > bufStart) {
          spans.push({ type: 'text', value: input.slice(bufStart, i) });
        }
        bufStart = i + 1;
      }
      depth++;
    } else if (ch === ')') {
      if (depth > 0) {
        depth--;
        if (depth === 0) {
          spans.push({ type: 'paren', value: input.slice(bufStart, i) });
          bufStart = i + 1;
        }
      }
    }
  }

  if (bufStart < input.length) {
    if (depth > 0) {
      // Unclosed paren at end: treat remainder cleanly as paren content
      spans.push({ type: 'paren', value: input.slice(bufStart) });
    } else {
      spans.push({ type: 'text', value: input.slice(bufStart) });
    }
  }

  return spans;
}

const FOOD_BADGE_EMOJI_REGEX = /[\u{1F370}-\u{1F37F}\u{1F950}-\u{1F96F}\u{1F4E6}\u{2615}\u{1FAD6}]/u;

export function isRedundantCalculationOrBadgeClause(rawText: string): boolean {
  const s = (rawText || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
  if (!s) return false;

  // Contains food/catering summary emoji badges (e.g. 🍱, ☕, 🍽️, 📦)
  if (FOOD_BADGE_EMOJI_REGEX.test(s)) {
    return true;
  }

  // Starts with numeric unit price/currency (e.g. "270 บ. × 30 ท่าน", "270 THB", "ราคา 270 บาท/ท่าน")
  if (/^\s*(?:ราคา\s*)?[\d,.]+\s*(?:บ\.?|บาท|thb|baht)(?![ก-๙a-z])/i.test(s)) {
    return true;
  }

  // Contains explicit THB / Baht total equation (e.g. "THB = 8,100 THB", "บาท = 8,100", "= 8,100 THB")
  if (
    /(?:thb|บาท|บ\.?|baht)\s*=/i.test(s) ||
    /=\s*[\d,.]+\s*(?:บ\.?|บาท|thb|baht)\b/i.test(s) ||
    (/[×x*]/.test(s) && /=\s*[\d,.]+/.test(s))
  ) {
    return true;
  }

  // Contains price × qty or qty × price multiplication formulas
  if (
    /[\d,.]+\s*(?:บ\.?|บาท|thb|baht)[^×x*]*[×x*]\s*[\d,.]+/i.test(s) ||
    /[\d,.]+\s*(?:ท่าน|คน|กล่อง|ชุด|เบรค|เบรก|pax|sets?|breaks?)\s*[×x*]\s*[\d,.]+\s*(?:บ\.?|บาท|thb|baht)/i.test(s) ||
    /[\d,.]+\s*[×x*]\s*[\d,.]+\s*(?:ท่าน|คน|กล่อง|ชุด|pax|บ\.?|บาท|thb|baht)/i.test(s)
  ) {
    return true;
  }

  // Starts with summary total label + currency
  if (/^\s*(?:รวม|ยอดรวม|รวมทั้งสิ้น|สุทธิ)\s*[:=]?\s*[\d,.]+\s*(?:บ\.?|บาท|thb|baht)/i.test(s)) {
    return true;
  }

  return false;
}

function isRedundantFoodStyleClause(clause: string, externalContext: string): boolean {
  if (!clause || !externalContext) return false;
  const c = canonicalizePhrase(clause);
  const ext = canonicalizePhrase(externalContext);
  if (!c || !ext) return false;

  // e.g. "(อาหารกล่อง)" when main text already says "อาหารกลางวัน box" / "meal box" / "ข้าวกล่อง"
  if (
    /^(?:อาหารกล่อง|ข้าวกล่อง)$/.test(c) &&
    /(?:อาหารกล่อง|ข้าวกล่อง|meal\s*box|lunch\s*box|boxed\s*lunch|อาหารกลางวัน\s*box|\bbox\b)/i.test(ext)
  ) {
    return true;
  }

  // e.g. "(อาหารว่าง)" when main text already says "set break" / "coffee break" / "อาหารว่าง"
  if (
    /^(?:อาหารว่าง|คอฟฟี่เบรค)$/.test(c) &&
    /(?:อาหารว่าง|คอฟฟี่เบรค|coffee\s*break|set\s*break)/i.test(ext)
  ) {
    return true;
  }

  return false;
}

function cleanParentheticalContent(
  rawInner: string,
  externalContext: string,
  externalBreakKeys: Set<string>
): string {
  const normalizedInner = (rawInner || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim();
  if (!normalizedInner) return '';

  // Drop entire parenthetical immediately if it's a calculation breakdown or emoji summary badge
  if (isRedundantCalculationOrBadgeClause(normalizedInner)) {
    return '';
  }

  // 1. Recursively clean any nested parentheses inside `rawInner`
  let work = normalizedInner;
  if (work.includes('(')) {
    const innerSpans = parseTopLevelSpans(work);
    const innerOuterText = innerSpans
      .filter((s) => s.type === 'text')
      .map((s) => s.value)
      .join(' ');
    let localContext = `${externalContext} ${innerOuterText}`.trim();
    const localBreaks = new Set(externalBreakKeys);
    for (const b of extractBreakKeyEntries(innerOuterText)) {
      if (!b.session) localBreaks.add(b.key);
    }

    let rebuilt = '';
    for (const sp of innerSpans) {
      if (sp.type === 'text') {
        rebuilt += sp.value;
      } else {
        const cleanedNested = cleanParentheticalContent(sp.value, localContext, localBreaks);
        if (cleanedNested) {
          const needsSpaceBefore = rebuilt.length > 0 && !/[\s(\[{/·•|+]$/.test(rebuilt);
          rebuilt += `${needsSpaceBefore ? ' ' : ''}(${cleanedNested})`;
          localContext += ` ${cleanedNested}`;
          for (const b of extractBreakKeyEntries(cleanedNested)) {
            if (!b.session) localBreaks.add(b.key);
          }
        }
      }
    }
    work = rebuilt;
  }

  work = collapseAdjacentRepeatedTokens(work);
  work = stripDuplicateBreakCounts(work, externalBreakKeys);
  work = cleanupDanglingPunctuation(work);
  if (!work) return '';

  // 2. Deduplicate top-level clause delimiters (`·`, `•`, `|`, `;`, `,` non-numeric)
  const clauseSep = /\s*[·•|;]\s*|\s*,\s+(?!\d)|\s*,(?=\s*[^\d\s])/g;
  const { parts: rawClauses, seps: rawSeps } = splitTopLevelByRegex(work, clauseSep);

  const keptClauses: string[] = [];
  const keptSeps: string[] = [];

  for (let i = 0; i < rawClauses.length; i++) {
    let clause = collapseAdjacentRepeatedTokens(rawClauses[i]);
    clause = cleanupDanglingPunctuation(clause);
    if (!clause) continue;

    if (isRedundantCalculationOrBadgeClause(clause)) {
      continue;
    }

    // Deduplicate `/` subparts within a clause (keeping bilingual pairs like `บุฟเฟ่ต์ / Buffet`)
    clause = deduplicateTopLevelDelimiters(clause, '', /\s*\/\s*/g, ' / ', false);
    // Deduplicate `+` subparts within a clause (e.g. `เช้า + เช้า` -> `เช้า`, keeping `เช้า + บ่าย`)
    clause = deduplicateTopLevelDelimiters(clause, '', /\s*\+\s*/g, ' + ', false);
    clause = cleanupDanglingPunctuation(clause);
    if (!clause) continue;

    if (isRedundantCalculationOrBadgeClause(clause)) {
      continue;
    }

    // Check against external context (text outside or in earlier parentheses)
    if (
      externalContext &&
      (containsCanonicalPhrase(externalContext, clause) ||
        isRedundantFoodStyleClause(clause, externalContext))
    ) {
      continue;
    }

    const clauseCanon = canonicalizePhrase(clause);
    if (!clauseCanon) continue;

    // Check against clauses already kept in this parenthetical
    if (
      keptClauses.some(
        (k) => canonicalizePhrase(k) === clauseCanon || containsCanonicalPhrase(k, clause)
      )
    ) {
      continue;
    }

    const subsumedIdx = keptClauses.findIndex((k) => containsCanonicalPhrase(clause, k));
    if (subsumedIdx >= 0) {
      keptClauses[subsumedIdx] = clause;
      continue;
    }

    if (keptClauses.length > 0) {
      keptSeps.push(rawSeps[i - 1] || ' · ');
    }
    keptClauses.push(clause);
  }

  if (keptClauses.length === 0) return '';

  let joined = keptClauses[0];
  for (let i = 1; i < keptClauses.length; i++) {
    const sep = /^\s*,\s*$/.test(keptSeps[i - 1]) ? ', ' : ` ${keptSeps[i - 1].trim()} `;
    joined += `${sep}${keptClauses[i]}`;
  }

  joined = stripDuplicateBreakCounts(joined, externalBreakKeys);
  joined = collapseAdjacentRepeatedTokens(joined);
  joined = cleanupDanglingPunctuation(joined);

  if (
    externalContext &&
    joined &&
    (containsCanonicalPhrase(externalContext, joined) ||
      isRedundantFoodStyleClause(joined, externalContext))
  ) {
    return '';
  }

  return joined;
}

function stripTrailingCalculationSegmentsOutsideParens(text: string): string {
  if (!text) return '';
  const { parts, seps } = splitTopLevelByRegex(text, /\s*[·•|;]\s*/g);
  if (parts.length > 1) {
    const kept: string[] = [];
    const keptSeps: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i].trim();
      if (!p) continue;
      if (isRedundantCalculationOrBadgeClause(p)) continue;
      if (kept.length > 0) keptSeps.push(seps[i - 1] || ' • ');
      kept.push(p);
    }
    if (kept.length > 0) {
      let rebuilt = kept[0];
      for (let i = 1; i < kept.length; i++) {
        rebuilt += `${keptSeps[i - 1]}${kept[i]}`;
      }
      return rebuilt;
    }
    return '';
  }
  return text.replace(
    /\s*[-–—]\s*(?:🍱.*|[\d,.]+\s*(?:บ\.?|บาท|thb|baht)[^]*[×x*=].*)$/iu,
    ''
  );
}

function cleanSingleLineDescription(rawLine: string, priorLinesContext: string): string {
  const line = (rawLine || '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim();
  if (!line) return '';

  const spans = parseTopLevelSpans(line);

  // Clean outer text segments first so we have a clean outer context for parentheses
  const outerBreakKeys = new Set<string>();
  const cleanedSpans: TopLevelSpan[] = [];
  let outerAllText = priorLinesContext ? `${priorLinesContext} ` : '';

  for (const sp of spans) {
    if (sp.type === 'text') {
      const leadingMatch = sp.value.match(/^(\s*[·•|;]\s*|\s+)/);
      const trailingMatch = sp.value.match(/(\s*[·•|;]\s*|\s+)$/);
      const leadingSep = leadingMatch ? leadingMatch[0] : '';
      const trailingSep =
        trailingMatch && leadingSep.length < sp.value.length ? trailingMatch[0] : '';
      const coreRaw = sp.value.slice(
        leadingSep.length,
        sp.value.length - trailingSep.length
      );

      let t = stripTrailingCalculationSegmentsOutsideParens(coreRaw);
      t = collapseAdjacentRepeatedTokens(t);
      t = stripDuplicateBreakCounts(t, outerBreakKeys);
      t = deduplicateTopLevelDelimiters(t, '', /\s*[·•|;]\s*/g, ' • ', false);
      for (const b of extractBreakKeyEntries(t)) {
        if (!b.session) outerBreakKeys.add(b.key);
      }
      outerAllText += ` ${t}`;
      const restored = t
        ? `${leadingSep}${t}${trailingSep}`
        : leadingSep || trailingSep;
      cleanedSpans.push({ type: 'text', value: restored });
    } else {
      cleanedSpans.push(sp);
    }
  }

  let seenContext = outerAllText.trim();
  const seenBreakKeys = new Set(outerBreakKeys);
  let output = '';

  for (const sp of cleanedSpans) {
    if (sp.type === 'text') {
      output += sp.value;
    } else {
      const cleanedInner = cleanParentheticalContent(sp.value, seenContext, seenBreakKeys);
      if (cleanedInner) {
        const needsSpaceBefore = output.length > 0 && !/[\s(\[{/·•|+]$/.test(output);
        output += `${needsSpaceBefore ? ' ' : ''}(${cleanedInner})`;
        seenContext += ` ${cleanedInner}`;
        for (const b of extractBreakKeyEntries(cleanedInner)) {
          if (!b.session) seenBreakKeys.add(b.key);
        }
      }
    }
  }

  // Final tidy-up of spaces & dangling bullets left after dropping empty parens
  output = output
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\)\(/g, ') (')
    .replace(/([)\wก-๙])\(/g, '$1 (')
    .replace(/(\s*[·•]\s*){2,}/g, ' • ')
    .replace(/^\s*[·•|,;]+\s*/, '')
    .replace(/\s*[·•|,;]+\s*$/, '')
    .trim();

  return output;
}

/**
 * Clean redundant/duplicated words, clauses, or repeated break counts inside
 * parentheses and across item/food descriptions for clean quotation, print, and PDF display.
 */
export function cleanItemDescription(rawDesc: string): string {
  if (!rawDesc || typeof rawDesc !== 'string') return '';
  const lines = rawDesc.split(/\r?\n/);
  const cleanedLines: string[] = [];
  let priorContext = '';

  for (const line of lines) {
    const cleaned = cleanSingleLineDescription(line, priorContext);
    if (cleaned) {
      cleanedLines.push(cleaned);
      priorContext += ` ${cleaned}`;
    }
  }

  return cleanedLines.join('\n').trim();
}

function appendUniqueClause(base: string, clause?: string): string {
  const c = (clause || '').trim();
  if (!c) return cleanItemDescription(base);
  if (!base) return cleanItemDescription(c);
  if (containsCanonicalPhrase(base, c)) return cleanItemDescription(base);
  return cleanItemDescription(`${base} (${c})`);
}

/**
 * Format an upstream line-oa-kx food item cleanly without duplicating clauses.
 */
export function buildUpstreamFoodDescription(
  meta: UpstreamFoodMeta,
  fallbackLabel?: string
): string {
  let base = cleanItemDescription(
    (
      meta.name ||
      meta.description ||
      meta.title ||
      meta.label ||
      fallbackLabel ||
      'ค่าบริการอาหารและเครื่องดื่ม'
    ).trim()
  );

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
    const clean = cleanItemDescription((seg || '').trim());
    if (!clean) return;
    if (isRedundantCalculationOrBadgeClause(clean)) return;
    if (isRedundantFoodStyleClause(clean, base)) return;
    if (containsCanonicalPhrase(base, clean)) return;
    if (
      detailSegments.some(
        (s) => canonicalizePhrase(s) === canonicalizePhrase(clean) || containsCanonicalPhrase(s, clean)
      )
    ) {
      return;
    }
    const subsumedIdx = detailSegments.findIndex((s) => containsCanonicalPhrase(clean, s));
    if (subsumedIdx >= 0) {
      detailSegments[subsumedIdx] = clean;
      return;
    }
    detailSegments.push(clean);
  };

  pushSegmentIfNew(subOption);
  if (breakLabel) {
    const baseBreakKeys = new Set(extractBreakKeyEntries(base).map((b) => b.key));
    const candidateKeys = extractBreakKeyEntries(breakLabel).map((b) => b.key);
    const isBreakAlreadyInBase = candidateKeys.some((k) => baseBreakKeys.has(k));
    if (!isBreakAlreadyInBase) {
      pushSegmentIfNew(breakLabel);
    }
  }

  if (meta.details) {
    for (const part of meta.details.split(/\s*[·•]\s*/)) {
      pushSegmentIfNew(part);
    }
  }

  if (detailSegments.length > 0) {
    base = appendUniqueClause(base, detailSegments.join(' · '));
  }

  return cleanItemDescription(base);
}

const GENERIC_FOOD_DESC_SET = new Set([
  'ค่าบริการอาหารและเครื่องดื่ม',
  'ค่าบริการอาหารและเครื่องดื่ม จัดเลี้ยงของสถานที่',
  'ค่าอาหารและเครื่องดื่ม',
  'ค่าอาหารและเครื่องดื่มเพิ่มเติม',
  'ค่าอาหารว่างและเครื่องดื่ม',
  'ค่าอาหารจัดเลี้ยง',
  'ค่าอาหารกลางวัน',
  'ค่าอาหาร',
  'จัดเลี้ยงของสถานที่',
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
  const genericDesc = isGenericFoodDescription(desc);
  if (/snack\s*box|สแน็คบ็อกซ์|สแน็คบอกซ์/.test(d)) styles.add('snack_box');
  if (/coffee\s*break|คอฟฟี่เบรค|แบบเบรค|อาหารว่าง/.test(d)) {
    styles.add('coffee_break');
    if (genericDesc) {
      // Generic "ค่าอาหารว่างและเครื่องดื่ม" may summarize either Coffee Break or Snack Box
      styles.add('snack_box');
    }
  }
  if (/meal\s*box|boxed\s*lunch|อาหารกล่อง|ข้าวกล่อง|แบบกล่อง/.test(d)) styles.add('boxed');
  if (/บุฟเฟ่ต์|บุฟเฟต์|buffet/.test(d)) styles.add('buffet');
  if (/ค็อกเทล|cocktail/.test(d)) styles.add('cocktail');
  if (/นำเข้า|corkage|bring[\s_-]*own/.test(d)) styles.add('bring_own');

  const breakMatch = d.match(/(\d+)\s*(?:เบรค|เบรก|(?:sets?\s+of\s+|sets?\s+)?breaks?|snack\s*box)/i);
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

  return normalizeQuotationItemUnit({
    ...primary,
    unit:
      primary.unit && primary.unit !== 'รายการ'
        ? primary.unit
        : secondary.unit || primary.unit || 'รายการ',
    usageDate: resolvedDate,
    eventDate: resolvedDate,
    usageTime: '',
    eventTime: '',
    discountPercent: primary.discountPercent ?? secondary.discountPercent ?? 0,
  });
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
      const cleanedNonFoodDesc = cleanItemDescription(rawItem.description || '');
      const baseNonFood =
        cleanedNonFoodDesc === (rawItem.description || '')
          ? rawItem
          : { ...rawItem, description: cleanedNonFoodDesc };
      result.push(normalizeQuotationItemUnit(baseNonFood));
      continue;
    }

    const cleanedFoodDesc = cleanItemDescription(
      rawItem.description || 'ค่าบริการอาหารและเครื่องดื่ม'
    );
    const normalizedFood: QuotationItem = normalizeQuotationItemUnit({
      ...rawItem,
      description: cleanedFoodDesc || 'ค่าบริการอาหารและเครื่องดื่ม',
      discountPercent: Number(rawItem.discountPercent) || 0,
      usageTime: '',
      eventTime: '',
    });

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
