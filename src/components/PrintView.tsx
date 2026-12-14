import React, { useEffect, useRef, useState } from 'react';
import { Quotation } from '../types';
import { QuotationDocument } from './QuotationDocument';
import { AnnexDocument } from './AnnexDocument';
import { ScaledDocumentFrame } from './ScaledDocumentFrame';
import { Printer, X, Download, Loader2, FileText } from 'lucide-react';
import {
  generateAndDownloadPDF,
  PDFPageSelection,
  buildQuotationPdfBaseName,
  resolveQuotationUsageDate,
} from '../utils/pdfExport';
import { getVersionedDriveUrl } from '../utils/driveQuotationUpload';

interface PrintViewProps {
  quotation: Quotation;
  page?: PDFPageSelection;
  autoDownloadPdf?: boolean;
  onClose?: () => void;
}

export const PrintView: React.FC<PrintViewProps> = ({
  quotation,
  page = 'both',
  autoDownloadPdf = false,
  onClose,
}) => {
  const [isDownloading, setIsDownloading] = useState(false);
  const [pdfError, setPdfError] = useState('');

  const selectedPage: PDFPageSelection = page === 'quotation' || page === 'annex' ? page : 'both';
  const drivePdfUrl = getVersionedDriveUrl(quotation);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevTitle = document.title;
    const usageDate = resolveQuotationUsageDate(quotation);
    document.title = buildQuotationPdfBaseName(
      quotation.quoteNumber || 'Quotation',
      selectedPage,
      usageDate,
      quotation.issueDate
    );
    return () => {
      document.title = prevTitle;
    };
  }, [quotation, selectedPage]);

  const handleDownloadPDF = async () => {
    setIsDownloading(true);
    setPdfError('');
    try {
      await generateAndDownloadPDF({
        quotationElementId: 'export-page-quotation',
        annexElementId: 'export-page-annex',
        selection: selectedPage,
        quoteNumber: quotation.quoteNumber,
        customerName: quotation.customer.name,
        issueDate: quotation.issueDate,
        eventDate: quotation.eventDate,
        usageDate: quotation.usageDate,
        items: quotation.items,
      });
    } catch (err) {
      console.error('Download error in print view:', err);
      setPdfError('ไม่สามารถสร้างไฟล์ PDF โดยตรงบนเบราว์เซอร์นี้ได้ กรุณากดปุ่ม "สั่งพิมพ์"');
    } finally {
      setIsDownloading(false);
    }
  };

  const hasTriggeredAutoActionRef = useRef(false);

  // Automatically trigger PDF download (when download=pdf) or browser print dialog once fonts are loaded
  useEffect(() => {
    if (hasTriggeredAutoActionRef.current) return;
    let isCancelled = false;

    const prepareAction = async () => {
      try {
        if (typeof document !== 'undefined' && 'fonts' in document) {
          await (document as any).fonts.ready;
        }
      } catch (e) {
        console.warn('fonts.ready notice:', e);
      }

      if (!isCancelled) {
        setTimeout(() => {
          if (isCancelled || hasTriggeredAutoActionRef.current) return;
          hasTriggeredAutoActionRef.current = true;
          if (autoDownloadPdf) {
            if (drivePdfUrl) {
              window.location.replace(drivePdfUrl);
              return;
            }
            handleDownloadPDF();
            return;
          }
          try {
            window.focus();
            if (window.print) {
              window.print();
            } else {
              console.error('window.print is not available');
            }
          } catch (err) {
            console.error('Auto-print error:', err);
          }
        }, 350);
      }
    };

    prepareAction();

    return () => {
      isCancelled = true;
    };
  }, [autoDownloadPdf, drivePdfUrl, quotation.id, quotation.updatedAt, selectedPage]);

  const handleManualPrint = () => {
    try {
      window.focus();
      window.print();
    } catch (err) {
      console.error('Manual print error:', err);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-100 flex flex-col items-center print:bg-white print:m-0 print:p-0">
      {/* Sticky Control Bar - Never overlaps document and hidden on print */}
      <div className="sticky top-0 left-0 right-0 w-full z-50 bg-neutral-900/95 backdrop-blur-md text-white px-3 sm:px-4 py-2.5 shadow-md flex flex-wrap items-center justify-between gap-2.5 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <div className="font-mono font-bold text-sm text-amber-300 shrink-0">
            {quotation.quoteNumber}
          </div>
          <div className="text-xs text-neutral-300 truncate max-w-[160px] sm:max-w-xs">
            {quotation.jobTitle || quotation.customer.name}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleManualPrint}
            className="px-3.5 sm:px-4 py-1.5 bg-amber-500 hover:bg-amber-400 text-neutral-950 font-bold rounded-lg text-xs flex items-center gap-1.5 shadow-sm transition-all cursor-pointer active:scale-95"
            title="เปิดหน้าต่างพิมพ์ของเบราว์เซอร์ เพื่อเลือกเครื่องพิมพ์ หรือ Save as PDF"
          >
            <Printer className="w-4 h-4" />
            <span>สั่งพิมพ์ (Print)</span>
          </button>

          {drivePdfUrl && (
            <a
              href={drivePdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors no-underline"
              title="เปิดดูไฟล์ PDF จาก Google Drive โดยตรง"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>เปิด PDF (Drive)</span>
            </a>
          )}

          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={isDownloading}
            className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            title="ดาวน์โหลดเป็นไฟล์ PDF ลงเครื่อง"
          >
            {isDownloading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>โหลด PDF</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onClose) {
                onClose();
              } else if (window.opener) {
                window.close();
              } else {
                window.history.back();
              }
            }}
            className="p-1.5 text-neutral-400 hover:text-white rounded-md transition-colors cursor-pointer"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Printable Document Area */}
      <div className="w-full max-w-4xl pt-4 sm:pt-6 pb-12 px-2 sm:px-4 flex flex-col items-center space-y-6 print:p-0 print:m-0 print:max-w-none print:space-y-0">
        {pdfError && (
          <div className="w-full max-w-[820px] bg-red-50 border border-red-200 text-red-700 rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 no-print">
            <span>{pdfError}</span>
            <button
              type="button"
              onClick={() => setPdfError('')}
              className="underline shrink-0 cursor-pointer"
            >
              ปิด
            </button>
          </div>
        )}

        {(page === 'quotation' || page === 'both') && (
          <ScaledDocumentFrame>
            <div id="printable-quotation" className="bg-white print:m-0 print:p-0">
              <QuotationDocument id="" quotation={quotation} />
            </div>
          </ScaledDocumentFrame>
        )}

        {(page === 'annex' || page === 'both') && (
          <ScaledDocumentFrame>
            <div id="printable-annex" className="bg-white print:m-0 print:p-0">
              <AnnexDocument
                id=""
                customerName={quotation.customer.contactPerson || quotation.customer.name}
                config={{
                  ...quotation.annexConfig,
                  fontFamily: quotation.annexConfig?.fontFamily || quotation.layoutSettings?.headerFontFamily || 'Trirong',
                  fontSize: quotation.annexConfig?.fontSize || 11,
                  logoUrl: quotation.annexConfig?.logoUrl || quotation.logoUrl,
                  companyName: quotation.annexConfig?.companyName,
                }}
                language={quotation.language}
              />
            </div>
          </ScaledDocumentFrame>
        )}
      </div>

      {/* Dedicated Unscaled Off-Screen Container for PDF Export */}
      <div
        style={{
          position: 'fixed',
          left: '-10000px',
          top: 0,
          width: '820px',
          backgroundColor: '#ffffff',
          zIndex: -999,
          pointerEvents: 'none',
        }}
        aria-hidden="true"
        className="no-print"
      >
        <div id="export-page-quotation" className="bg-white">
          <QuotationDocument id="" quotation={quotation} />
        </div>
        <div id="export-page-annex" className="bg-white">
          <AnnexDocument
            id=""
            customerName={quotation.customer.contactPerson || quotation.customer.name}
            config={{
              ...quotation.annexConfig,
              fontFamily: quotation.annexConfig?.fontFamily || quotation.layoutSettings?.headerFontFamily || 'Trirong',
              fontSize: quotation.annexConfig?.fontSize || 11,
              logoUrl: quotation.annexConfig?.logoUrl || quotation.logoUrl,
              companyName: quotation.annexConfig?.companyName,
            }}
            language={quotation.language}
          />
        </div>
      </div>
    </div>
  );
};
