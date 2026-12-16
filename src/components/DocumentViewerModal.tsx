import React, { useState, useEffect } from 'react';
import { Quotation } from '../types';
import { QuotationDocument, consolidateDocumentItems } from './QuotationDocument';
import { AnnexDocument } from './AnnexDocument';
import { ScaledDocumentFrame } from './ScaledDocumentFrame';
import { sanitizeQuotationFoodItems, computeItemsTotalAmount } from '../utils/foodDeduplication';
import {
  X,
  Printer,
  Edit2,
  Receipt,
  Download,
  ChevronLeft,
  Paperclip,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  FileCheck2,
  Layers,
  Sparkles,
  QrCode,
  Upload,
  Trash2,
  RotateCcw,
  Check,
  Copy,
  BookmarkCheck,
  ExternalLink,
  Link2,
} from 'lucide-react';
import {
  PDFPageSelection,
  generateAndDownloadPDF,
  buildQuotationPdfBaseName,
  buildQuotationPdfFileName,
  resolveQuotationUsageDate,
} from '../utils/pdfExport';
import { QRCodeCanvas } from './QRCodeCanvas';
import { generatePromptPayPayload } from '../utils/promptpay';
import { formatCurrency } from '../utils/thaiBahtText';
import {
  appendQuotationInfoToCallbackUrl,
  sanitizeShortQuotationUrl,
  isRealQuotationNumberToken,
  createCompactQuotationSnapshot,
} from '../utils/bookingParams';
import {
  uploadQuotationPdfToDrive,
  getQuotationDriveUrl,
  getVersionedDriveUrl,
  appendCacheBuster,
  resolveVersionTimestampMs,
} from '../utils/driveQuotationUpload';


interface DocumentViewerModalProps {
  quotation: Quotation | null;
  isOpen: boolean;
  onClose: () => void;
  onEdit: (quotation: Quotation) => void;
  onOpenStatusModal: (quotation: Quotation) => void;
  onOpenSlipModal: (quotation: Quotation) => void;
  onUpdateQuotation?: (quotation: Quotation) => void | Promise<void>;
  callbackUrl?: string;
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  quotation,
  isOpen,
  onClose,
  onEdit,
  onOpenStatusModal,
  onOpenSlipModal,
  onUpdateQuotation,
  callbackUrl,
}) => {
  // Screen Preview Tab
  const [activePage, setActivePage] = useState<'quotation' | 'annex' | 'both'>('quotation');

  // PDF Download Modal / Dialog State
  const [isPdfModalOpen, setIsPdfModalOpen] = useState<boolean>(false);
  const [pdfSelection, setPdfSelection] = useState<PDFPageSelection>('both');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfProgress, setPdfProgress] = useState<string>('');
  const [pdfError, setPdfError] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  // Standard Print State
  const [isPrinting, setIsPrinting] = useState<boolean>(false);

  // Document state that updates when edited or props change
  const [docQuotation, setDocQuotation] = useState<Quotation | null>(() =>
    quotation ? sanitizeQuotationFoodItems(quotation) : null
  );

  useEffect(() => {
    if (quotation) {
      setDocQuotation(sanitizeQuotationFoodItems(quotation));
    }
  }, [quotation]);

  const resolvedDocUsageDate = docQuotation ? resolveQuotationUsageDate(docQuotation) : '';

  useEffect(() => {
    if (!isOpen || !docQuotation || typeof document === 'undefined') return;
    const prevTitle = document.title;
    const pageSel: PDFPageSelection =
      activePage === 'quotation' ? 'quotation' : activePage === 'annex' ? 'annex' : 'both';
    document.title = buildQuotationPdfBaseName(
      docQuotation.quoteNumber || 'Quotation',
      pageSel,
      resolvedDocUsageDate,
      docQuotation.issueDate
    );
    return () => {
      document.title = prevTitle;
    };
  }, [isOpen, docQuotation?.quoteNumber, docQuotation?.issueDate, resolvedDocUsageDate, activePage]);

  // Quick QR Editor Modal State
  const [isQREditModalOpen, setIsQREditModalOpen] = useState(false);
  const [editBankName, setEditBankName] = useState(quotation?.bankInfo?.bankName || 'ธนาคารกรุงไทย');
  const [editBankBranch, setEditBankBranch] = useState(quotation?.bankInfo?.branch || 'สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี');
  const [editBankAccountName, setEditBankAccountName] = useState(quotation?.bankInfo?.accountName || 'มจธ.สำนักเคเอกซ์');
  const [editBankAccountNumber, setEditBankAccountNumber] = useState(quotation?.bankInfo?.accountNumber || '037-7-14212-0');
  const [editQrPromptPayCode, setEditQrPromptPayCode] = useState(quotation?.bankInfo?.qrPromptPayCode || '0994000160097');
  const [editQrImageUrl, setEditQrImageUrl] = useState(quotation?.bankInfo?.qrImageUrl || '');
  const [editQrType, setEditQrType] = useState<'promptpay' | 'image' | 'custom_payload'>(
    quotation?.bankInfo?.qrType || (quotation?.bankInfo?.qrImageUrl ? 'image' : 'promptpay')
  );
  const [editQrCustomPayload, setEditQrCustomPayload] = useState(quotation?.bankInfo?.qrCustomPayload || '');
  const [qrSaveSuccess, setQrSaveSuccess] = useState(false);

  if (!isOpen || !quotation || !docQuotation) return null;

  const shortDocumentUrl = sanitizeShortQuotationUrl(docQuotation.documentUrl, {
    id: docQuotation.id,
    bookingId: docQuotation.bookingId,
    bookingCode: docQuotation.bookingCode,
    confirmationNumber: docQuotation.confirmationNumber,
    quoteNumber: docQuotation.quoteNumber,
  });
  const versionedShortDocumentUrl =
    appendCacheBuster(
      shortDocumentUrl,
      docQuotation.updatedAt || docQuotation.fileUpdatedAt || docQuotation.issuedAt
    ) || shortDocumentUrl;
  const drivePdfUrl = getQuotationDriveUrl(docQuotation);
  const versionedDrivePdfUrl = getVersionedDriveUrl(docQuotation);

  const handleCopyShortLink = async () => {
    try {
      await navigator.clipboard.writeText(versionedShortDocumentUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard failure
    }
  };

  const totalAmount = computeItemsTotalAmount(consolidateDocumentItems(docQuotation.items));

  const openQREditModal = () => {
    setEditBankName(docQuotation.bankInfo?.bankName || 'ธนาคารกรุงไทย');
    setEditBankBranch(docQuotation.bankInfo?.branch || 'สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี');
    setEditBankAccountName(docQuotation.bankInfo?.accountName || 'มจธ.สำนักเคเอกซ์');
    setEditBankAccountNumber(docQuotation.bankInfo?.accountNumber || '037-7-14212-0');
    setEditQrPromptPayCode(docQuotation.bankInfo?.qrPromptPayCode || '0994000160097');
    setEditQrImageUrl(docQuotation.bankInfo?.qrImageUrl || '');
    setEditQrType(docQuotation.bankInfo?.qrType || (docQuotation.bankInfo?.qrImageUrl ? 'image' : 'promptpay'));
    setEditQrCustomPayload(docQuotation.bankInfo?.qrCustomPayload || '');
    setQrSaveSuccess(false);
    setIsQREditModalOpen(true);
  };

  const handleSaveQR = () => {
    const updated: Quotation = {
      ...docQuotation,
      bankInfo: {
        bankName: editBankName,
        branch: editBankBranch,
        accountName: editBankAccountName,
        accountNumber: editBankAccountNumber,
        qrPromptPayCode: editQrPromptPayCode,
        qrImageUrl: editQrImageUrl,
        qrType: editQrType,
        qrCustomPayload: editQrCustomPayload,
      },
      updatedAt: new Date().toISOString(),
    };
    setDocQuotation(updated);
    try {
      const compactSnapshot = JSON.stringify(createCompactQuotationSnapshot(updated));
      localStorage.setItem('print_quotation_data', compactSnapshot);
      sessionStorage.setItem('print_quotation_data', compactSnapshot);
      localStorage.setItem(
        'kx_bank_payment_info_pref_v1',
        JSON.stringify(updated.bankInfo)
      );
    } catch (e) {}
    onUpdateQuotation?.(updated);
    setQrSaveSuccess(true);
    setTimeout(() => {
      setQrSaveSuccess(false);
      setIsQREditModalOpen(false);
    }, 600);
  };

  const handleQuickQRImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        alert('กรุณาเลือกไฟล์ภาพขนาดไม่เกิน 5 MB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setEditQrImageUrl(reader.result as string);
        setEditQrType('image');
      };
      reader.readAsDataURL(file);
    }
  };


  // Handle Direct PDF File Generation, Drive Upload & Download
  const handleDownloadPDF = async () => {
    setIsGeneratingPdf(true);
    setPdfError('');
    setPdfProgress('');
    try {
      const { fileName, base64Data } = await generateAndDownloadPDF({
        selection: pdfSelection,
        quoteNumber: docQuotation.quoteNumber,
        customerName: docQuotation.customer.name,
        issueDate: docQuotation.issueDate,
        eventDate: docQuotation.eventDate,
        usageDate: docQuotation.usageDate,
        items: docQuotation.items,
        onProgress: setPdfProgress,
      });

      const updatedMs = docQuotation.updatedAt ? Date.parse(docQuotation.updatedAt) : 0;
      const fileUpdatedMs = docQuotation.fileUpdatedAt ? Date.parse(docQuotation.fileUpdatedAt) : 0;
      const isDriveStaleOrRenamed =
        !drivePdfUrl ||
        docQuotation.fileName !== fileName ||
        (Number.isFinite(updatedMs) &&
          Number.isFinite(fileUpdatedMs) &&
          updatedMs - fileUpdatedMs > 5000);

      if (base64Data && pdfSelection === 'both' && isDriveStaleOrRenamed) {
        setPdfProgress('กำลังอัปโหลดไฟล์ PDF ไปยัง Google Drive...');
        const uploadRes = await uploadQuotationPdfToDrive({
          fileName,
          mimeType: 'application/pdf',
          base64Data,
          bookingCode:
            docQuotation.bookingCode ||
            docQuotation.confirmationNumber ||
            docQuotation.bookingId ||
            '',
          quotationNumber: docQuotation.quoteNumber,
          fileId: docQuotation.fileId,
        });

        if (uploadRes.success && uploadRes.url) {
          const fileUpdatedIso = new Date().toISOString();
          const updatedWithDrive: Quotation = {
            ...docQuotation,
            fileId: uploadRes.fileId || docQuotation.fileId,
            driveUrl: uploadRes.url,
            fileUrl: uploadRes.url,
            pdfUrl: uploadRes.url,
            fileName,
            fileUpdatedAt: fileUpdatedIso,
            updatedAt: fileUpdatedIso,
          };
          setDocQuotation(updatedWithDrive);
          await onUpdateQuotation?.(updatedWithDrive);
        }
      }

      setIsGeneratingPdf(false);
      setIsPdfModalOpen(false);
    } catch (err) {
      console.error('PDF generation error:', err);
      setPdfError('เกิดข้อผิดพลาดในการสร้างไฟล์ PDF โปรดลองอีกครั้ง');
      setIsGeneratingPdf(false);
    }
  };

  // Handle Print / "Save as PDF"
  const getPrintUrl = (customSelection?: PDFPageSelection) => {
    const targetPage = customSelection || (activePage === 'quotation' ? 'quotation' : activePage === 'annex' ? 'annex' : 'both');
    const sp = new URLSearchParams();
    sp.set('print', docQuotation.id);
    sp.set('page', targetPage);
    if (docQuotation.bookingId) sp.set('bookingId', docQuotation.bookingId);
    if (docQuotation.bookingCode) sp.set('bookingCode', docQuotation.bookingCode);
    if (docQuotation.confirmationNumber) sp.set('confirmationNumber', docQuotation.confirmationNumber);
    if (docQuotation.quoteNumber && isRealQuotationNumberToken(docQuotation.quoteNumber)) {
      sp.set('quotationNumber', docQuotation.quoteNumber);
    }
    const verTs = resolveVersionTimestampMs(
      docQuotation.updatedAt || docQuotation.fileUpdatedAt || docQuotation.issuedAt
    );
    if (verTs) sp.set('v', verTs);
    return `${window.location.origin}${window.location.pathname}?${sp.toString()}`;
  };

  const handlePreparePrint = (_customSelection?: PDFPageSelection) => {
    try {
      const compactSnapshot = JSON.stringify(createCompactQuotationSnapshot(docQuotation));
      localStorage.setItem('print_quotation_data', compactSnapshot);
      sessionStorage.setItem('print_quotation_data', compactSnapshot);
    } catch (e) {
      console.warn('Failed to cache print quotation:', e);
    }
  };


  const isInIframe = () => {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  };

  const handlePrintClick = (e: React.MouseEvent<HTMLAnchorElement>, customSelection?: PDFPageSelection) => {
    handlePreparePrint(customSelection);

    // If running in top-level window (not inside an iframe sandbox), window.print() works directly!
    if (!isInIframe()) {
      e.preventDefault();
      try {
        window.focus();
        window.print();
      } catch (err) {
        console.error('Direct print notice, opening print tab:', err);
        window.open(getPrintUrl(customSelection), '_blank');
      }
    }
    // If running in an iframe (e.g. AI Studio preview), standard anchor link with target="_blank"
    // safely opens a top-level browser tab where window.print() can run without iframe sandbox blocks!
  };

  const getFileNamePreview = () => {
    const usageDate = resolveQuotationUsageDate(docQuotation);
    const previewName = buildQuotationPdfFileName(
      docQuotation.quoteNumber || 'Quotation',
      pdfSelection,
      usageDate,
      docQuotation.issueDate
    );
    if (pdfSelection === 'both') return `${previewName} (2 หน้าครบชุด)`;
    return previewName;
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#e9ecef] flex flex-col items-center p-0 print:p-0 print:m-0 print:static print:bg-[#ffffff] print:overflow-visible">
      {/* Top Sticky Control Bar (Hidden on Print, never overlaps document) */}
      <div className="sticky top-0 left-0 right-0 w-full z-50 bg-[#31393b] text-[#ffffff] border-b border-[#999ca3]/25 px-3 sm:px-6 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3.5 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={onClose}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 rounded-lg text-sm font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span>ย้อนกลับ</span>
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-base sm:text-[17px] text-[#ffffff] tabular-nums">
                {docQuotation.quoteNumber}
              </span>
              {(docQuotation.bookingId || docQuotation.confirmationNumber) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#e16236]/20 text-[#ffffff] border border-[#e16236]/40 font-mono text-[13px] whitespace-nowrap">
                  <BookmarkCheck className="w-3.5 h-3.5 text-[#e16236] shrink-0" />
                  {docQuotation.confirmationNumber || docQuotation.bookingId}
                </span>
              )}
            </div>
            <div className="text-[13px] text-[#ffffff]/80 line-clamp-1 mt-0.5">
              {docQuotation.jobTitle} · {docQuotation.customer.name}
            </div>
          </div>
        </div>

        {/* Page Switcher for On-Screen Preview */}
        <div className="bg-[#000000]/25 border border-[#999ca3]/20 p-1 rounded-lg flex flex-wrap items-center gap-1 text-sm">
          <button
            onClick={() => setActivePage('quotation')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'quotation' ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs' : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            หน้า 1: ใบเสนอราคา
          </button>
          <button
            onClick={() => setActivePage('annex')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'annex' ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs' : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            หน้า 2: ข้อกำหนดและค่าปรับ
          </button>
          <button
            onClick={() => setActivePage('both')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'both' ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs' : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            แสดงทั้ง 2 หน้า
          </button>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {docQuotation.paymentSlip && (
            <button
              onClick={() => onOpenSlipModal(docQuotation)}
              className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Receipt className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>ดูสลิปโอน</span>
            </button>
          )}

          <button
            onClick={() => onOpenStatusModal(docQuotation)}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff]/95 rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <span>สถานะ: <strong className="text-[#ffffff] ml-1">{docQuotation.status}</strong></span>
            {(() => {
              const totalAtt = docQuotation.statusLogs?.reduce((acc, log) => acc + (log.attachments?.length || 0), 0) || 0;
              if (totalAtt > 0) {
                return (
                  <span className="flex items-center gap-1 text-[13px] bg-[#e16236] text-[#ffffff] px-2 py-0.5 rounded font-mono">
                    <Paperclip className="w-3.5 h-3.5 shrink-0" />
                    {totalAtt}
                  </span>
                );
              }
              return null;
            })()}
          </button>

          <button
            onClick={() => {
              onClose();
              onEdit(docQuotation);
            }}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Edit2 className="w-4 h-4 shrink-0" />
            <span>แก้ไข</span>
          </button>

          {/* Quick Edit Payment QR Button */}
          <button
            onClick={openQREditModal}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="แก้ไขตัว QR Code หรือข้อมูลบัญชีธนาคารสำหรับชำระเงิน"
          >
            <QrCode className="w-4 h-4 text-[#e16236] shrink-0" />
            <span>แก้ไข QR ชำระเงิน</span>
          </button>

          {/* Direct Print Button */}
          <a
            href={getPrintUrl()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => handlePrintClick(e)}
            className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-lg text-sm flex items-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95 no-underline whitespace-nowrap"
            title="เปิดหน้าต่างพิมพ์ของเบราว์เซอร์ เพื่อเลือกเครื่องพิมพ์ หรือสั่ง Save as PDF"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>สั่งพิมพ์ (Print)</span>
          </a>

          {/* Copy Shareable Document Link */}
          <button
            type="button"
            onClick={handleCopyShortLink}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="คัดลอกลิงก์เปิดดูใบเสนอราคา (สำหรับ LINE OA KX หรือส่งลูกค้า)"
          >
            {copiedLink ? (
              <>
                <Check className="w-4 h-4 text-[#e16236] shrink-0" />
                <span>คัดลอกลิงก์แล้ว</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" />
                <span className="hidden xl:inline">คัดลอกลิงก์เอกสาร</span>
              </>
            )}
          </button>

          {callbackUrl && (
            <a
              href={appendQuotationInfoToCallbackUrl(callbackUrl, docQuotation)}
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#000000] rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>กลับไป LINE OA KX</span>
            </a>
          )}

          {versionedDrivePdfUrl && (
            <a
              href={versionedDrivePdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
              title="เปิดไฟล์ PDF จาก Google Drive โดยตรง"
            >
              <FileText className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>เปิด PDF (Drive)</span>
            </a>
          )}

          {/* Download PDF Trigger Button */}
          <button
            onClick={() => {
              // Pre-select based on current active view
              setPdfSelection(activePage === 'quotation' ? 'quotation' : activePage === 'annex' ? 'annex' : 'both');
              setPdfError('');
              setIsPdfModalOpen(true);
            }}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            title="ดาวน์โหลดเป็นไฟล์ PDF ลงเครื่องโดยตรง"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>ดาวน์โหลด PDF</span>
          </button>

          <button
            onClick={onClose}
            className="p-2 text-[#ffffff]/75 hover:text-[#ffffff] rounded-md transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* PDF Page Selection Modal / Dialog */}
      {isPdfModalOpen && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs animate-in fade-in duration-150 no-print">
          <div className="bg-[#ffffff] rounded-2xl max-w-md w-full shadow-2xl border border-[#999ca3]/40 overflow-hidden flex flex-col animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-[#999ca3]/25 bg-[#31393b] text-[#ffffff] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2 bg-[#e16236] text-[#ffffff] rounded-lg shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-base sm:text-[17px] text-[#ffffff]">เลือกหน้าที่ต้องการบันทึกเป็น PDF</h3>
                  <p className="text-[13px] text-[#ffffff]/80 mt-0.5">ระบบจะสร้างและดาวน์โหลดไฟล์ .pdf ลงเครื่องทันที</p>
                </div>
              </div>
              <button
                onClick={() => !isGeneratingPdf && setIsPdfModalOpen(false)}
                disabled={isGeneratingPdf}
                className="text-[#ffffff]/75 hover:text-[#ffffff] p-1.5 rounded-md transition-colors cursor-pointer disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4">
              {/* Option Cards */}
              <div className="space-y-3">
                {/* Option 1: Both Pages */}
                <label
                  onClick={() => !isGeneratingPdf && setPdfSelection('both')}
                  className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-all ${
                    pdfSelection === 'both'
                      ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                      : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff]'
                  }`}
                >
                  <input
                    type="radio"
                    name="pdf-page-select"
                    checked={pdfSelection === 'both'}
                    onChange={() => setPdfSelection('both')}
                    className="mt-1 accent-[#e16236] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-[#000000] text-sm flex items-center gap-1.5">
                        <Layers className="w-4 h-4 text-[#31393b] shrink-0" />
                        <span>ดาวน์โหลดครบชุด (รวม 2 หน้าใน 1 ไฟล์)</span>
                      </span>
                      <span className="text-xs bg-[#e16236] text-[#ffffff] font-bold px-2.5 py-0.5 rounded whitespace-nowrap">
                        แนะนำ
                      </span>
                    </div>
                    <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
                      รวมหน้า 1 ใบเสนอราคา และหน้า 2 ข้อกำหนดและค่าปรับ
                    </p>
                  </div>
                </label>

                {/* Option 2: Page 1 Only */}
                <label
                  onClick={() => !isGeneratingPdf && setPdfSelection('quotation')}
                  className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-all ${
                    pdfSelection === 'quotation'
                      ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                      : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff]'
                  }`}
                >
                  <input
                    type="radio"
                    name="pdf-page-select"
                    checked={pdfSelection === 'quotation'}
                    onChange={() => setPdfSelection('quotation')}
                    className="mt-1 accent-[#e16236] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <span className="font-bold text-[#000000] text-sm flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-[#31393b] shrink-0" />
                      <span>ดาวน์โหลดเฉพาะหน้า 1: ใบเสนอราคา (Quotation)</span>
                    </span>
                    <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
                      เอกสารตารางรายการเช่าห้อง อาหาร และยอดเงินรวมพร้อมลายเซ็น
                    </p>
                  </div>
                </label>

                {/* Option 3: Page 2 Only */}
                <label
                  onClick={() => !isGeneratingPdf && setPdfSelection('annex')}
                  className={`flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-all ${
                    pdfSelection === 'annex'
                      ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                      : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff]'
                  }`}
                >
                  <input
                    type="radio"
                    name="pdf-page-select"
                    checked={pdfSelection === 'annex'}
                    onChange={() => setPdfSelection('annex')}
                    className="mt-1 accent-[#e16236] w-4 h-4 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <span className="font-bold text-[#000000] text-sm flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4 text-[#31393b] shrink-0" />
                      <span>ดาวน์โหลดเฉพาะหน้า 2: ข้อกำหนดและค่าปรับ (Annex)</span>
                    </span>
                    <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
                      เอกสารเงื่อนไขการใช้บริการ ค่าอุปกรณ์เสริม และตารางค่าปรับ
                    </p>
                  </div>
                </label>
              </div>

              {/* File Name Info Box */}
              <div className="p-3.5 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 text-sm flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#31393b]">ชื่อไฟล์ที่จะดาวน์โหลด:</span>
                <span className="font-mono font-bold text-[#000000] text-[13px] truncate max-w-[240px]">
                  {getFileNamePreview()}
                </span>
              </div>

              {drivePdfUrl && (
                <div className="p-3.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-xl text-sm flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[#000000] font-medium">
                    มีไฟล์ PDF บน Google Drive แล้ว
                  </div>
                  <a
                    href={drivePdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] font-bold rounded-lg text-[13px] flex items-center gap-1.5 no-underline shrink-0 whitespace-nowrap"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>เปิด PDF (Drive)</span>
                  </a>
                </div>
              )}

              {/* Progress & Error Status */}
              {isGeneratingPdf && (
                <div className="p-3.5 bg-[#e16236]/8 border border-[#e16236]/30 rounded-xl text-[13px] text-[#000000] flex items-center gap-2.5 animate-in fade-in">
                  <Loader2 className="w-4 h-4 animate-spin text-[#e16236] shrink-0" />
                  <span className="font-medium">{pdfProgress || 'กำลังเตรียมข้อมูล PDF...'}</span>
                </div>
              )}

              {pdfError && (
                <div className="p-3.5 bg-[#e16236]/10 border border-[#e16236]/40 rounded-xl text-[13px] text-[#000000] flex items-start gap-2.5 animate-in fade-in leading-relaxed">
                  <AlertCircle className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
                  <span>{pdfError}</span>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setIsPdfModalOpen(false)}
                disabled={isGeneratingPdf}
                className="px-4 py-2 text-[13px] font-semibold text-[#31393b] hover:text-[#000000] rounded-lg cursor-pointer transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                ยกเลิก
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Print button inside modal */}
                <a
                  href={getPrintUrl(pdfSelection)}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    handlePrintClick(e, pdfSelection);
                    setIsPdfModalOpen(false);
                  }}
                  className="px-4 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-semibold transition-all shadow-xs cursor-pointer flex items-center gap-1.5 active:scale-95 no-underline whitespace-nowrap"
                  title="สั่งพิมพ์ผ่านหน้าต่างเบราว์เซอร์ เพื่อเลือกเครื่องพิมพ์"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>สั่งพิมพ์ (Print)</span>
                </a>

                {/* Direct PDF Download Button */}
                <button
                  type="button"
                  onClick={handleDownloadPDF}
                  disabled={isGeneratingPdf}
                  className="px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5 active:scale-95 disabled:opacity-50 whitespace-nowrap"
                >
                  {isGeneratingPdf ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-[#ffffff] shrink-0" />
                      <span>กำลังสร้าง PDF...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4 shrink-0" />
                      <span>ดาวน์โหลด PDF</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick QR & Bank Information Editor Modal */}
      {isQREditModalOpen && (
        <div className="fixed inset-0 z-60 bg-[#000000]/65 backdrop-blur-xs flex items-center justify-center p-3 no-print">
          <div className="bg-[#ffffff] rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-[#999ca3]/40 animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-[#31393b] text-[#ffffff] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#e16236] text-[#ffffff] flex items-center justify-center font-bold shrink-0">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-base text-[#ffffff]">แก้ไขตัว QR การชำระเงิน</h3>
                  <p className="text-xs text-[#ffffff]/80 mt-0.5">
                    ปรับเปลี่ยนรหัส PromptPay, อัปโหลดภาพ QR ธนาคาร หรือเปลี่ยนเลขบัญชี
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsQREditModalOpen(false)}
                className="p-1.5 text-[#ffffff]/75 hover:text-[#ffffff] rounded-md transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto text-[13px]">
              {/* QR Mode Switcher */}
              <div>
                <label className="block text-xs font-semibold text-[#31393b] mb-2">
                  เลือกรูปแบบตัว QR Code:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1.5 bg-[#f8f9fa] border border-[#999ca3]/30 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setEditQrType('promptpay')}
                    className={`py-2 px-2.5 rounded-lg font-medium text-xs text-center transition-all cursor-pointer ${
                      editQrType === 'promptpay'
                        ? 'bg-[#ffffff] text-[#000000] font-bold shadow-xs'
                        : 'text-[#31393b] hover:text-[#000000]'
                    }`}
                  >
                    1. PromptPay อัตโนมัติ
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditQrType('image')}
                    className={`py-2 px-2.5 rounded-lg font-medium text-xs text-center transition-all cursor-pointer ${
                      editQrType === 'image'
                        ? 'bg-[#ffffff] text-[#000000] font-bold shadow-xs'
                        : 'text-[#31393b] hover:text-[#000000]'
                    }`}
                  >
                    2. อัปโหลดภาพ QR
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditQrType('custom_payload')}
                    className={`py-2 px-2.5 rounded-lg font-medium text-xs text-center transition-all cursor-pointer ${
                      editQrType === 'custom_payload'
                        ? 'bg-[#ffffff] text-[#000000] font-bold shadow-xs'
                        : 'text-[#31393b] hover:text-[#000000]'
                    }`}
                  >
                    3. ข้อความ/ลิงก์เอง
                  </button>
                </div>
              </div>

              {/* Mode 1: PromptPay ID */}
              {editQrType === 'promptpay' && (
                <div className="space-y-2 bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35">
                  <label className="block text-xs font-semibold text-[#000000]">
                    เลขพร้อมเพย์ (Tax ID 13 หลัก หรือ เบอร์โทร 10 หลัก):
                  </label>
                  <input
                    type="text"
                    value={editQrPromptPayCode}
                    onChange={(e) => setEditQrPromptPayCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="เช่น 0994000160097 หรือ 0812345678"
                    className="w-full px-3.5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] rounded-lg text-sm font-mono font-bold text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236]"
                  />
                  <div className="text-xs text-[#31393b] flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <span>
                      ยอดเงินในเอกสาร: <b className="text-[#000000] tabular-nums">{formatCurrency(totalAmount)} บาท</b>
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditQrPromptPayCode('0994000160097')}
                      className="text-[#e16236] hover:underline font-semibold cursor-pointer"
                    >
                      ใช้เลขเคเอกซ์ (0994000160097)
                    </button>
                  </div>
                </div>
              )}

              {/* Mode 2: Image Upload */}
              {editQrType === 'image' && (
                <div className="space-y-2.5 bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35">
                  <label className="block text-xs font-semibold text-[#000000]">
                    อัปโหลดรูปภาพ QR Code (ภาพจากแอปธนาคาร):
                  </label>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleQuickQRImageUpload}
                      className="hidden"
                      id="modal-quick-qr-upload"
                    />
                    <label
                      htmlFor="modal-quick-qr-upload"
                      className="px-4 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-semibold cursor-pointer flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-4 h-4 shrink-0" />
                      <span>{editQrImageUrl ? 'เปลี่ยนภาพ QR' : 'เลือกไฟล์ภาพ QR Code'}</span>
                    </label>
                    {editQrImageUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditQrImageUrl('');
                          setEditQrType('promptpay');
                        }}
                        className="px-3 py-2 bg-[#ffffff] hover:bg-[#e16236]/10 text-[#e16236] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 border border-[#e16236]/40 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" />
                        <span>ลบรูปภาพ</span>
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#31393b]">
                    รองรับไฟล์ภาพ PNG, JPG, WebP ขนาดไม่เกิน 5 MB
                  </p>
                </div>
              )}

              {/* Mode 3: Custom payload */}
              {editQrType === 'custom_payload' && (
                <div className="space-y-2 bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35">
                  <label className="block text-xs font-semibold text-[#000000]">
                    ข้อความหรือลิงก์ Payment URL:
                  </label>
                  <textarea
                    rows={2}
                    value={editQrCustomPayload}
                    onChange={(e) => setEditQrCustomPayload(e.target.value)}
                    placeholder="วางลิงก์หน้าชำระเงิน หรือโค้ด QR..."
                    className="w-full px-3.5 py-2 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] rounded-lg text-[13px] font-mono text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236]"
                  />
                </div>
              )}

              {/* Live Preview of QR */}
              <div className="flex items-center gap-4 p-3.5 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35">
                <div className="p-1.5 bg-[#ffffff] border border-[#999ca3]/45 rounded-xs shadow-2xs shrink-0">
                  {editQrType === 'image' && editQrImageUrl ? (
                    <img
                      src={editQrImageUrl}
                      alt="QR Preview"
                      className="w-16 h-16 object-contain"
                    />
                  ) : (
                    <QRCodeCanvas
                      value={
                        editQrType === 'custom_payload' && editQrCustomPayload
                          ? editQrCustomPayload
                          : generatePromptPayPayload(editQrPromptPayCode || '0994000160097', totalAmount)
                      }
                      size={64}
                    />
                  )}
                </div>
                <div className="space-y-1 text-[#31393b] min-w-0 flex-1">
                  <div className="font-bold text-[#000000] text-[13px]">
                    {editBankName} ({editBankBranch})
                  </div>
                  <div className="text-xs text-[#31393b] truncate">
                    ชื่อบัญชี: {editBankAccountName}
                  </div>
                  <div className="font-mono font-bold text-[13px] text-[#000000]">
                    เลขที่บัญชี: {editBankAccountNumber}
                  </div>
                </div>
              </div>

              {/* Bank Account Details Inputs */}
              <div className="space-y-2.5 pt-2.5 border-t border-[#999ca3]/30">
                <span className="font-semibold text-[#000000] text-xs block">
                  แก้ไขข้อความบัญชีธนาคาร (ทางซ้ายของ QR Code):
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-[#31393b] block mb-1">ชื่อธนาคาร:</label>
                    <input
                      type="text"
                      value={editBankName}
                      onChange={(e) => setEditBankName(e.target.value)}
                      className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] focus:outline-none rounded-lg text-[13px] text-[#000000]"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[#31393b] block mb-1">สาขา:</label>
                    <input
                      type="text"
                      value={editBankBranch}
                      onChange={(e) => setEditBankBranch(e.target.value)}
                      className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] focus:outline-none rounded-lg text-[13px] text-[#000000]"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[#31393b] block mb-1">ชื่อบัญชี:</label>
                    <input
                      type="text"
                      value={editBankAccountName}
                      onChange={(e) => setEditBankAccountName(e.target.value)}
                      className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] focus:outline-none rounded-lg text-[13px] text-[#000000]"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-[#31393b] block mb-1">เลขที่บัญชี:</label>
                    <input
                      type="text"
                      value={editBankAccountNumber}
                      onChange={(e) => setEditBankAccountNumber(e.target.value)}
                      className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] focus:outline-none rounded-lg font-mono font-bold text-[13px] text-[#000000]"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3">
              <div>
                {qrSaveSuccess && (
                  <span className="text-[#000000] font-semibold flex items-center gap-1.5 text-[13px] animate-in fade-in">
                    <CheckCircle2 className="w-4 h-4 text-[#e16236] shrink-0" />
                    <span>บันทึกข้อมูล QR สำเร็จ!</span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setIsQREditModalOpen(false)}
                  className="px-4 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] font-medium rounded-lg text-[13px] border border-[#999ca3]/50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleSaveQR}
                  className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-lg text-[13px] shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95 whitespace-nowrap"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  <span>บันทึกข้อมูล QR</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Document Scroll Viewport (On-screen Preview) */}
      <div id="printable-modal-content" className="w-full max-w-4xl pt-4 sm:pt-6 pb-16 px-2 sm:px-3 flex flex-col items-center space-y-5 print:p-0 print:m-0 print:max-w-none print:space-y-0">
        {/* Compact Linked Quotation URL Bar */}
        <div className="w-full max-w-[820px] bg-[#ffffff] border border-[#999ca3]/40 text-[#000000] rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5 shadow-xs no-print">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <Link2 className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-[#31393b] mb-0.5">
                ลิงก์ที่เชื่อมกับใบเสนอราคานี้:
              </div>
              <div className="font-mono text-[13px] sm:text-sm text-[#000000] break-all leading-relaxed select-all">
                {shortDocumentUrl}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={handleCopyShortLink}
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              {copiedLink ? (
                <>
                  <Check className="w-4 h-4 text-[#e16236]" />
                  <span>คัดลอกแล้ว</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>คัดลอกลิงก์</span>
                </>
              )}
            </button>
            <a
              href={versionedShortDocumentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4" />
              <span>เปิดดูใบเสนอราคา</span>
            </a>
            {versionedDrivePdfUrl && (
              <a
                href={versionedDrivePdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
              >
                <FileText className="w-4 h-4" />
                <span>เปิด PDF (Google Drive)</span>
              </a>
            )}
          </div>
        </div>

        {(activePage === 'quotation' || activePage === 'both') && (
          <ScaledDocumentFrame>
            <QuotationDocument
              key={`${docQuotation.id}-${docQuotation.updatedAt || ''}-${docQuotation.fileUpdatedAt || ''}`}
              quotation={docQuotation}
            />
          </ScaledDocumentFrame>
        )}

        {(activePage === 'annex' || activePage === 'both') && (
          <ScaledDocumentFrame>
            <AnnexDocument
              key={`annex-${docQuotation.id}-${docQuotation.updatedAt || ''}-${docQuotation.fileUpdatedAt || ''}`}
              customerName={docQuotation.customer.contactPerson || docQuotation.customer.name}
              config={{
                ...docQuotation.annexConfig,
                fontFamily: docQuotation.annexConfig?.fontFamily || docQuotation.layoutSettings?.headerFontFamily || 'Trirong',
                fontSize: docQuotation.annexConfig?.fontSize || 12,
                logoUrl: docQuotation.annexConfig?.logoUrl || docQuotation.logoUrl,
                companyName: docQuotation.annexConfig?.companyName,
              }}
              language={docQuotation.language}
            />
          </ScaledDocumentFrame>
        )}
      </div>

      {/* Dedicated High-Fidelity Off-Screen Container for Consistent PDF Generation */}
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
          <QuotationDocument
            id=""
            key={`export-${docQuotation.id}-${docQuotation.updatedAt || ''}-${docQuotation.fileUpdatedAt || ''}`}
            quotation={docQuotation}
          />
        </div>
        <div id="export-page-annex" className="bg-white">
          <AnnexDocument
            id=""
            key={`export-annex-${docQuotation.id}-${docQuotation.updatedAt || ''}-${docQuotation.fileUpdatedAt || ''}`}
            customerName={docQuotation.customer.contactPerson || docQuotation.customer.name}
            config={{
              ...docQuotation.annexConfig,
              fontFamily: docQuotation.annexConfig?.fontFamily || docQuotation.layoutSettings?.headerFontFamily || 'Trirong',
              fontSize: docQuotation.annexConfig?.fontSize || 12,
              logoUrl: docQuotation.annexConfig?.logoUrl || docQuotation.logoUrl,
              companyName: docQuotation.annexConfig?.companyName,
            }}
            language={docQuotation.language}
          />
        </div>
      </div>

    </div>
  );
};
