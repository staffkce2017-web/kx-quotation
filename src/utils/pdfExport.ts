export type PDFPageSelection = 'quotation' | 'annex' | 'both';

export interface QuotationDateSourceItem {
  usageDate?: string;
  eventDate?: string;
  roomId?: string;
  roomName?: string;
  description?: string;
}

export interface QuotationDateSource {
  eventDate?: string;
  usageDate?: string;
  bookingDate?: string;
  date?: string;
  issueDate?: string;
  items?: QuotationDateSourceItem[];
}

export interface ExportPDFParams {
  quotationElementId?: string;
  annexElementId?: string;
  selection: PDFPageSelection;
  quoteNumber: string;
  customerName?: string;
  issueDate?: string;
  eventDate?: string;
  usageDate?: string;
  bookingDate?: string;
  items?: QuotationDateSourceItem[];
  onProgress?: (status: string) => void;
}

const THAI_MONTH_MAP: Record<string, number> = {
  มกราคม: 1,
  'ม.ค.': 1,
  'ม.ค': 1,
  มค: 1,
  กุมภาพันธ์: 2,
  'ก.พ.': 2,
  'ก.พ': 2,
  กพ: 2,
  มีนาคม: 3,
  'มี.ค.': 3,
  'มี.ค': 3,
  มีค: 3,
  เมษายน: 4,
  'เม.ย.': 4,
  'เม.ย': 4,
  เมย: 4,
  พฤษภาคม: 5,
  'พ.ค.': 5,
  'พ.ค': 5,
  พค: 5,
  มิถุนายน: 6,
  'มิ.ย.': 6,
  'มิ.ย': 6,
  มิย: 6,
  กรกฎาคม: 7,
  'ก.ค.': 7,
  'ก.ค': 7,
  กค: 7,
  สิงหาคม: 8,
  'ส.ค.': 8,
  'ส.ค': 8,
  สค: 8,
  กันยายน: 9,
  'ก.ย.': 9,
  'ก.ย': 9,
  กย: 9,
  ตุลาคม: 10,
  'ต.ค.': 10,
  'ต.ค': 10,
  ตค: 10,
  พฤศจิกายน: 11,
  'พ.ย.': 11,
  'พ.ย': 11,
  พย: 11,
  ธันวาคม: 12,
  'ธ.ค.': 12,
  'ธ.ค': 12,
  ธค: 12,
};

const ENG_MONTH_MAP: Record<string, number> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

function normalizeGregorianYear(rawYear: number, fallbackYear: number): number {
  if (!Number.isFinite(rawYear) || rawYear <= 0) return fallbackYear;
  let y = Math.trunc(rawYear);
  if (y < 100) {
    y = y >= 40 ? 2500 + y : 2000 + y;
  }
  if (y > 2400) {
    y -= 543;
  }
  return y >= 1900 && y <= 2200 ? y : fallbackYear;
}

export function parseDateStringToDDMMYYYY(
  rawDateStr?: string,
  fallbackDateStr?: string
): string | null {
  if (!rawDateStr || typeof rawDateStr !== 'string') return null;
  const trimmed = rawDateStr.trim();
  if (!trimmed) return null;

  const fallbackYear = (() => {
    if (fallbackDateStr) {
      const m = fallbackDateStr.trim().match(/^(\d{4})-/);
      if (m) {
        const parsedY = parseInt(m[1], 10);
        return parsedY > 2400 ? parsedY - 543 : parsedY;
      }
    }
    return new Date().getFullYear();
  })();

  // 1. ISO YYYY-MM-DD (also matches start of range "2026-12-30 - 2026-12-31" or ISO timestamp)
  const isoMatch = trimmed.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const year = normalizeGregorianYear(parseInt(isoMatch[1], 10), fallbackYear);
    const month = parseInt(isoMatch[2], 10);
    const day = parseInt(isoMatch[3], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
    }
  }

  // 2. Slash or dash DMY: e.g. "30/12/2026", "30/12/2569", "30-12-2026"
  const dmyMatch = trimmed.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    const year = normalizeGregorianYear(parseInt(dmyMatch[3], 10), fallbackYear);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
    }
  }

  // 3. Thai date format: "30 ธันวาคม 2569", "30-31 ธันวาคม 2569", "30 ธ.ค. 2569", "30 - 31 ธ.ค. 69"
  const thaiMatch = trimmed.match(
    /(\d{1,2})(?:\s*(?:-|–|—|ถึง|to|,|และ)\s*\d{1,2})*\s+(มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\.?ค\.?|ก\.?พ\.?|มี\.?ค\.?|เม\.?ย\.?|พ\.?ค\.?|มิ\.?ย\.?|ก\.?ค\.?|ส\.?ค\.?|ก\.?ย\.?|ต\.?ค\.?|พ\.?ย\.?|ธ\.?ค\.?)(?:\s+(\d{2,4}))?/i
  );
  if (thaiMatch) {
    const day = parseInt(thaiMatch[1], 10);
    const monthToken = thaiMatch[2].replace(/\s+/g, '');
    const month = THAI_MONTH_MAP[monthToken] || THAI_MONTH_MAP[monthToken.replace(/\.$/, '')];
    const year = thaiMatch[3]
      ? normalizeGregorianYear(parseInt(thaiMatch[3], 10), fallbackYear)
      : fallbackYear;
    if (month && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
    }
  }

  // 4. English date format: "30 Dec 2026", "30-31 December 2026", "December 30, 2026"
  const engDmyMatch = trimmed.match(
    /(\d{1,2})(?:\s*(?:-|–|—|to|,|and)\s*\d{1,2})*\s+(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)(?:,?\s+(\d{2,4}))?/i
  );
  if (engDmyMatch) {
    const day = parseInt(engDmyMatch[1], 10);
    const month = ENG_MONTH_MAP[engDmyMatch[2].toLowerCase()];
    const year = engDmyMatch[3]
      ? normalizeGregorianYear(parseInt(engDmyMatch[3], 10), fallbackYear)
      : fallbackYear;
    if (month && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
    }
  }

  const engMdyMatch = trimmed.match(
    /(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\s+(\d{1,2})(?:\s*(?:-|–|—|to)\s*\d{1,2})?(?:,?\s+(\d{2,4}))?/i
  );
  if (engMdyMatch) {
    const month = ENG_MONTH_MAP[engMdyMatch[1].toLowerCase()];
    const day = parseInt(engMdyMatch[2], 10);
    const year = engMdyMatch[3]
      ? normalizeGregorianYear(parseInt(engMdyMatch[3], 10), fallbackYear)
      : fallbackYear;
    if (month && day >= 1 && day <= 31) {
      return `${String(day).padStart(2, '0')}${String(month).padStart(2, '0')}${year}`;
    }
  }

  // 5. Generic Date fallback
  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    const year = normalizeGregorianYear(parsed.getFullYear(), fallbackYear);
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    return `${day}${month}${year}`;
  }

  return null;
}

/**
 * Resolves the primary event/usage date string from a quotation or record.
 * Strictly prioritizes eventDate / usageDate / bookingDate / item usage dates before falling back to issueDate.
 */
export function resolveQuotationUsageDate(source?: QuotationDateSource | null): string | undefined {
  if (!source) return undefined;

  const directCandidates = [source.eventDate, source.usageDate, source.bookingDate, source.date];
  for (const cand of directCandidates) {
    if (typeof cand === 'string' && cand.trim() && parseDateStringToDDMMYYYY(cand, source.issueDate)) {
      return cand.trim();
    }
  }

  if (Array.isArray(source.items) && source.items.length > 0) {
    const roomItem = source.items.find(
      (it) =>
        Boolean(it.roomId || it.roomName) ||
        (it.description || '').includes('ค่าเช่าห้อง') ||
        (it.description || '').includes('ค่าห้อง')
    );
    const orderedItems = roomItem
      ? [roomItem, ...source.items.filter((it) => it !== roomItem)]
      : source.items;
    for (const item of orderedItems) {
      const itemDate = item.usageDate || item.eventDate;
      if (typeof itemDate === 'string' && itemDate.trim() && parseDateStringToDDMMYYYY(itemDate, source.issueDate)) {
        return itemDate.trim();
      }
    }
  }

  if (typeof source.issueDate === 'string' && source.issueDate.trim()) {
    return source.issueDate.trim();
  }
  return undefined;
}

/**
 * Extracts the middle running sequence digits (3+ digits padded) from a quotation number.
 * Examples:
 * - "KX/004/12/69"   -> "004"
 * - "KX/4/12/69"     -> "004"
 * - "KX/2569/12/004" -> "004"
 * - "KX-6912-004"    -> "004"
 * - "KX-004"         -> "004"
 */
export function extractQuotationMiddleDigits(quoteNumber?: string): string {
  const raw = String(quoteNumber || '').trim();
  if (!raw) return '001';

  const parts = raw.split(/[/\-_\s]+/).filter(Boolean);

  // Format: KX/2569/12/004 (4+ segments where segment 2 is 4-digit year >= 2000)
  if (parts.length >= 4 && /^\d{4}$/.test(parts[1]) && parseInt(parts[1], 10) >= 2000) {
    return parts[3].replace(/\D/g, '').padStart(3, '0') || '001';
  }

  // Format: KX/004/12/69 (segment 2 is the running number)
  if (parts.length >= 4 && /^\d{1,5}$/.test(parts[1])) {
    return parts[1].padStart(3, '0');
  }

  // Format: KX-6912-004 (3 segments where segment 2 is YYMM/YYYY 4-digit block)
  if (parts.length === 3 && /^\d{4}$/.test(parts[1]) && /^\d{1,5}$/.test(parts[2])) {
    return parts[2].padStart(3, '0');
  }

  // General 2+ parts like KX-004 or KX/004/69
  if (parts.length >= 2 && /^\d{1,5}$/.test(parts[1]) && !(parts[1].length === 4 && parseInt(parts[1], 10) >= 2000)) {
    return parts[1].padStart(3, '0');
  }

  const candidate3 = parts.find((part) => /^\d{3}$/.test(part));
  if (candidate3) return candidate3;

  const candidateAny = parts.find(
    (part) => /^\d{1,5}$/.test(part) && !(part.length === 4 && parseInt(part, 10) >= 2000)
  );
  if (candidateAny) return candidateAny.padStart(3, '0');

  const allDigits = raw.replace(/\D/g, '');
  if (allDigits) {
    return allDigits.slice(-3).padStart(3, '0');
  }

  return '001';
}

/**
 * Converts modern color functions (oklch, oklab, lch, lab) in computed & inline styles
 * into standard rgb(...) for complete cross-compatibility.
 */
function sanitizeModernColorsInClone(clonedElement: HTMLElement) {
  try {
    const tempEl = document.createElement('div');
    document.body.appendChild(tempEl);

    const elements = [clonedElement, ...Array.from(clonedElement.getElementsByTagName('*'))] as HTMLElement[];
    const colorProps = [
      'color',
      'backgroundColor',
      'borderColor',
      'borderTopColor',
      'borderBottomColor',
      'borderLeftColor',
      'borderRightColor',
      'outlineColor',
      'textDecorationColor',
      'fill',
      'stroke',
    ];

    for (const el of elements) {
      if (!el.style) continue;
      try {
        const computed = window.getComputedStyle(el);
        for (const prop of colorProps) {
          const val = (el.style as any)[prop] || computed[prop as any];
          if (
            typeof val === 'string' &&
            (val.includes('oklch') || val.includes('oklab') || val.includes('lch') || val.includes('lab'))
          ) {
            try {
              tempEl.style.color = val;
              const converted = window.getComputedStyle(tempEl).color;
              if (converted && !converted.includes('oklch') && !converted.includes('oklab')) {
                (el.style as any)[prop] = converted;
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    }

    if (tempEl.parentNode) {
      tempEl.parentNode.removeChild(tempEl);
    }
  } catch (e) {
    console.warn('Color sanitization notice:', e);
  }
}

/**
 * Builds the canonical filename WITHOUT extension: e.g. "KX30122026-004"
 */
export function buildQuotationPdfBaseName(
  quoteNumber: string,
  selection: PDFPageSelection = 'both',
  usageDateStr?: string,
  fallbackIssueDateStr?: string
): string {
  const formattedDate =
    parseDateStringToDDMMYYYY(usageDateStr, fallbackIssueDateStr) ||
    parseDateStringToDDMMYYYY(fallbackIssueDateStr) ||
    (() => {
      const now = new Date();
      return `${String(now.getDate()).padStart(2, '0')}${String(now.getMonth() + 1).padStart(2, '0')}${now.getFullYear()}`;
    })();

  const quoteNumberPart = extractQuotationMiddleDigits(quoteNumber);
  const base = `KX${formattedDate}-${quoteNumberPart}`;
  if (selection === 'quotation') {
    return `${base}_ใบเสนอราคา`;
  }
  if (selection === 'annex') {
    return `${base}_ข้อกำหนดและค่าปรับ`;
  }
  return base;
}

/**
 * Builds the canonical PDF filename WITH `.pdf` extension: e.g. "KX30122026-004.pdf"
 */
export function buildQuotationPdfFileName(
  quoteNumber: string,
  selection: PDFPageSelection = 'both',
  usageDateStr?: string,
  fallbackIssueDateStr?: string
): string {
  return `${buildQuotationPdfBaseName(quoteNumber, selection, usageDateStr, fallbackIssueDateStr)}.pdf`;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode.apply(null, Array.from(chunk)));
  }
  return btoa(parts.join(''));
}

/**
 * Generates an A4 jsPDF document instance for the quotation and/or annex pages.
 */
async function generatePDFDocument({
  quotationElementId = 'export-page-quotation',
  annexElementId = 'export-page-annex',
  selection,
  quoteNumber,
  customerName: _customerName,
  issueDate,
  eventDate,
  usageDate,
  bookingDate,
  items,
  onProgress,
}: ExportPDFParams) {
  // 1. Wait for web fonts to be completely ready
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await (document as any).fonts.ready;
    } catch (e) {
      console.warn('fonts.ready notice:', e);
    }
  }

  // Small delay to ensure layout re-calculations finish
  await new Promise((r) => setTimeout(r, 160));

  const [{ default: jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas-pro'),
  ]);

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const a4WidthMm = 210;
  const a4HeightMm = 297;

  const resolvedUsageDate = resolveQuotationUsageDate({
    eventDate,
    usageDate,
    bookingDate,
    items,
    issueDate,
  });
  const baseName = buildQuotationPdfBaseName(quoteNumber, selection, resolvedUsageDate, issueDate);
  const fileName = `${baseName}.pdf`;
  try {
    pdf.setProperties({ title: baseName });
  } catch {
    // ignore property setter errors
  }

  const isMobileOrLine =
    typeof navigator !== 'undefined' &&
    /Android|iPhone|iPad|iPod|Line|Mobile/i.test(navigator.userAgent);

  const waitForElementImages = async (el: HTMLElement): Promise<void> => {
    const imgs = Array.from(el.querySelectorAll('img'));
    await Promise.all(
      imgs.map(
        (img) =>
          new Promise<void>((resolve) => {
            if (img.complete) {
              resolve();
              return;
            }
            const timer = setTimeout(resolve, 2500);
            img.addEventListener(
              'load',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true }
            );
            img.addEventListener(
              'error',
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true }
            );
          })
      )
    );
  };

  const captureElementAtScale = async (
    el: HTMLElement,
    scale: number
  ): Promise<{ imgData: string; width: number; height: number }> => {
    await waitForElementImages(el);
    const targetHeight = Math.max(1060, el.scrollHeight || el.offsetHeight || 1060);
    const canvas = await html2canvas(el, {
      scale,
      width: 820,
      height: targetHeight,
      windowWidth: 820,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#ffffff',
      imageTimeout: 20000,
      onclone: (_clonedDoc, clonedElement) => {
        if (clonedElement.parentElement) {
          clonedElement.parentElement.style.position = 'static';
          clonedElement.parentElement.style.left = '0';
          clonedElement.parentElement.style.top = '0';
          clonedElement.parentElement.style.transform = 'none';
        }

        clonedElement.style.position = 'static';
        clonedElement.style.left = '0';
        clonedElement.style.top = '0';
        clonedElement.style.margin = '0';
        clonedElement.style.transform = 'none';
        (clonedElement.style as any).webkitFontSmoothing = 'antialiased';
        clonedElement.style.textRendering = 'optimizeLegibility';
        (clonedElement.style as any).imageRendering = '-webkit-optimize-contrast';

        const allElements = clonedElement.getElementsByTagName('*');
        for (let i = 0; i < allElements.length; i++) {
          const item = allElements[i] as HTMLElement;
          if (item && item.style) {
            (item.style as any).webkitFontSmoothing = 'antialiased';
            item.style.textRendering = 'optimizeLegibility';
          }
        }

        sanitizeModernColorsInClone(clonedElement);
      },
    });

    const width = canvas.width;
    const height = canvas.height;
    let imgData = '';
    try {
      imgData = canvas.toDataURL('image/png');
    } finally {
      canvas.width = 1;
      canvas.height = 1;
    }

    return { imgData, width, height };
  };

  const captureElement = async (
    el: HTMLElement
  ): Promise<{ imgData: string; width: number; height: number }> => {
    // Keep total pixel dimensions safely below iOS Safari / LINE WKWebView ~16.7M pixel limit
    const candidateScales = isMobileOrLine ? [2.2, 1.75, 1.35] : [3, 2, 1.5];
    let lastError: unknown = null;

    for (const scale of candidateScales) {
      try {
        const result = await captureElementAtScale(el, scale);
        if (
          result.imgData &&
          result.imgData.startsWith('data:image/png') &&
          result.imgData.length > 200 &&
          result.width > 0 &&
          result.height > 0
        ) {
          return result;
        }
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('ไม่สามารถเรนเดอร์หน้าเอกสารเป็น PDF ได้บนเบราว์เซอร์นี้');
  };

  const addCapturedPageToPdf = (captured: { imgData: string; width: number; height: number }) => {
    const naturalHeightMm = (captured.height * a4WidthMm) / Math.max(1, captured.width);
    if (naturalHeightMm <= a4HeightMm) {
      pdf.addImage(captured.imgData, 'PNG', 0, 0, a4WidthMm, naturalHeightMm, undefined, 'FAST');
    } else {
      const fittedWidthMm = (captured.width * a4HeightMm) / Math.max(1, captured.height);
      const offsetX = Math.max(0, (a4WidthMm - fittedWidthMm) / 2);
      pdf.addImage(captured.imgData, 'PNG', offsetX, 0, fittedWidthMm, a4HeightMm, undefined, 'FAST');
    }
  };

  let isFirstPage = true;

  // Process Page 1: Quotation
  if (selection === 'quotation' || selection === 'both') {
    onProgress?.('กำลังประมวลผลหน้า 1 (ใบเสนอราคา)...');
    const quoteEl = document.getElementById(quotationElementId);
    if (!quoteEl) {
      throw new Error('ไม่พบข้อมูลหน้าใบเสนอราคาสำหรับการสร้าง PDF');
    }

    const captured = await captureElement(quoteEl);
    addCapturedPageToPdf(captured);
    isFirstPage = false;
  }

  // Process Page 2: Annex
  if (selection === 'annex' || selection === 'both') {
    onProgress?.('กำลังประมวลผลหน้า 2 (ข้อกำหนดและค่าปรับ)...');
    const annexEl = document.getElementById(annexElementId);
    if (!annexEl) {
      throw new Error('ไม่พบข้อมูลหน้าข้อกำหนดและค่าปรับสำหรับการสร้าง PDF');
    }

    const captured = await captureElement(annexEl);
    if (!isFirstPage) {
      pdf.addPage('a4', 'portrait');
    }
    addCapturedPageToPdf(captured);
  }

  return { pdf, fileName };
}

function extractPdfBase64(pdf: { output: (type: any) => any }): string {
  try {
    const buffer = pdf.output('arraybuffer') as ArrayBuffer;
    if (buffer && buffer.byteLength > 0) {
      return arrayBufferToBase64(buffer);
    }
  } catch {
    // fallback to datauristring
  }
  const dataUri = String(pdf.output('datauristring') || '');
  const commaIdx = dataUri.indexOf(',');
  return commaIdx >= 0 ? dataUri.slice(commaIdx + 1) : dataUri;
}

/**
 * Generates an in-memory PDF and returns raw Base64 data (without data URI prefix)
 * for direct upload without persisting large binary data locally.
 */
export async function generateQuotationPdfBase64(
  params: ExportPDFParams
): Promise<{ fileName: string; mimeType: 'application/pdf'; base64Data: string }> {
  const { pdf, fileName } = await generatePDFDocument(params);
  params.onProgress?.('กำลังแปลงไฟล์เอกสาร PDF เป็น Base64...');
  const base64Data = extractPdfBase64(pdf);
  return {
    fileName,
    mimeType: 'application/pdf',
    base64Data,
  };
}

/**
 * Exports quotation and/or annex pages directly to a real downloadable PDF file,
 * and returns the generated fileName and transient Base64 string for optional upload.
 */
export async function generateAndDownloadPDF(
  params: ExportPDFParams
): Promise<{ fileName: string; base64Data: string }> {
  const { pdf, fileName } = await generatePDFDocument(params);
  const base64Data = extractPdfBase64(pdf);

  params.onProgress?.('กำลังดาวน์โหลดไฟล์ PDF เข้าสู่เครื่อง...');
  try {
    pdf.save(fileName);
  } catch {
    const blob = pdf.output('blob');
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = fileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
  }

  return { fileName, base64Data };
}
