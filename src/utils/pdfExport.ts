export type PDFPageSelection = 'quotation' | 'annex' | 'both';

export interface ExportPDFParams {
  quotationElementId?: string;
  annexElementId?: string;
  selection: PDFPageSelection;
  quoteNumber: string;
  customerName?: string;
  issueDate?: string;
  onProgress?: (status: string) => void;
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

export function buildQuotationPdfFileName(
  quoteNumber: string,
  selection: PDFPageSelection = 'both',
  dateStr?: string
): string {
  const sanitizeFileName = (str: string) =>
    str.replace(/[/\\?%*:|"<>]/g, '-').trim();

  const safeQuoteNo = sanitizeFileName(quoteNumber || 'Quotation');

  const dateObj = dateStr && /^\d{4}-\d{2}-\d{2}/.test(dateStr)
    ? new Date(`${dateStr.slice(0, 10)}T00:00:00`)
    : new Date();
  const validDate = isNaN(dateObj.getTime()) ? new Date() : dateObj;
  const day = String(validDate.getDate()).padStart(2, '0');
  const month = String(validDate.getMonth() + 1).padStart(2, '0');
  const year = validDate.getFullYear();
  const formattedDate = `${day}${month}${year}`;

  const parts = (quoteNumber || '').trim().split(/[/-]/).filter(Boolean);
  let quoteNumberPart = safeQuoteNo;
  if (parts.length >= 4 && /^\d{4}$/.test(parts[1]) && parseInt(parts[1], 10) >= 2000) {
    quoteNumberPart = parts[3];
  } else if (parts.length >= 4 && /^\d+$/.test(parts[1])) {
    quoteNumberPart = parts[1];
  } else {
    quoteNumberPart =
      parts.find((part) => /^\d{3,5}$/.test(part)) || parts[parts.length - 1] || safeQuoteNo;
  }

  let fileName = `KX${formattedDate}-${quoteNumberPart}.pdf`;
  if (selection === 'quotation') {
    fileName = `KX${formattedDate}-${quoteNumberPart}_ใบเสนอราคา.pdf`;
  } else if (selection === 'annex') {
    fileName = `KX${formattedDate}-${quoteNumberPart}_ข้อกำหนดและค่าปรับ.pdf`;
  }
  return fileName;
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

  const fileName = buildQuotationPdfFileName(quoteNumber, selection, issueDate);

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
