import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { Quotation, QuotationStatus, CustomerRecord } from '../types';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import {
  getNextQuotationNumber,
  getAvailableReusableQuotationNumbers,
  REUSABLE_QUOTE_NUMBERS_STORAGE_KEY,
  REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT,
} from '../utils/numberGenerator';
import { NumberingSettingsModal } from './NumberingSettingsModal';
import { CustomerSyncModal } from './CustomerSyncModal';
import { ManagePreparedByModal } from './ManagePreparedByModal';
import { loadCustomers } from '../utils/customerSync';
import {
  SignerPreset,
  PREPARED_BY_PRESETS_STORAGE_KEY,
  PREPARED_BY_REMOVED_STORAGE_KEY,
  getQuotationPreparedBy,
  isMatchingPreparedBy,
  loadPreparedByPresets,
  savePreparedByPresets,
  buildPreparedByFilterOptions,
} from '../utils/signerPresets';
import { getVersionedDriveUrl } from '../utils/driveQuotationUpload';
import { scheduleSignatureDefaultsCloudSync } from '../utils/signatureDefaults';
import {
  FileText,
  Search,
  Plus,
  Printer,
  Edit2,
  Copy,
  Trash2,
  Receipt,
  CheckCircle2,
  Clock,
  Send,
  FileCheck,
  XCircle,
  MoreVertical,
  Calendar,
  ExternalLink,
  Sparkles,
  Paperclip,
  Settings,
  Hash,
  Database,
  RotateCcw,
  UserCheck,
  BookmarkCheck,
} from 'lucide-react';

function getStatusBadge(status: QuotationStatus) {
  switch (status) {
    case 'DRAFT':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-medium bg-[#31393b]/8 text-[#31393b] whitespace-nowrap">
          <Clock className="w-3.5 h-3.5" /> ร่าง
        </span>
      );
    case 'SENT':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-medium bg-[#31393b]/10 text-[#000000] border border-[#999ca3]/40 whitespace-nowrap">
          <Send className="w-3.5 h-3.5 text-[#31393b]" /> ส่งแล้ว
        </span>
      );
    case 'CONFIRMED':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-semibold bg-[#e16236]/12 text-[#e16236] border border-[#e16236]/30 whitespace-nowrap">
          <FileCheck className="w-3.5 h-3.5" /> ลงนามแล้ว
        </span>
      );
    case 'PAID':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 whitespace-nowrap">
          <Receipt className="w-3.5 h-3.5" /> ชำระแล้ว
        </span>
      );
    case 'COMPLETED':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-semibold bg-[#31393b] text-[#ffffff] whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5" /> เสร็จสิ้น
        </span>
      );
    case 'CANCELLED':
      return (
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-[13px] font-medium bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">
          <XCircle className="w-3.5 h-3.5" /> ยกเลิก
        </span>
      );
  }
}

interface QuotationCardProps {
  quotation: Quotation;
  onSelectQuotation: (quotation: Quotation) => void;
  onEditQuotation: (quotation: Quotation) => void;
  onDuplicateQuotation: (quotation: Quotation) => void;
  onDeleteQuotation: (id: string) => void;
  onOpenStatusModal: (quotation: Quotation) => void;
  onOpenSlipModal: (quotation: Quotation) => void;
}

const QuotationCard = React.memo<QuotationCardProps>(
  ({
    quotation,
    onSelectQuotation,
    onEditQuotation,
    onDuplicateQuotation,
    onDeleteQuotation,
    onOpenStatusModal,
    onOpenSlipModal,
  }) => {
    const total = quotation.items.reduce((sum, item) => sum + item.amount, 0);
    const prepName = getQuotationPreparedBy(quotation);
    const drivePdfUrl = getVersionedDriveUrl(quotation);
    const totalAtt =
      quotation.statusLogs?.reduce((acc, log) => acc + (log.attachments?.length || 0), 0) || 0;

    return (
      <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/40 hover:border-[#31393b]/70 transition-colors p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 [content-visibility:auto] [contain-intrinsic-size:auto_136px]">
        {/* Info Column */}
        <div className="flex items-start gap-4 flex-1 min-w-0">
          <div className="w-12 h-12 rounded-lg bg-[#31393b]/6 border border-[#999ca3]/30 flex items-center justify-center shrink-0 text-[#31393b] font-mono text-[15px] font-bold">
            KX
          </div>

          <div className="space-y-2.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono font-bold text-[#000000] text-lg tabular-nums">
                {quotation.quoteNumber}
              </span>
              {getStatusBadge(quotation.status)}

              {(quotation.bookingId || quotation.confirmationNumber) && (
                <span
                  className="text-[13px] font-mono font-medium text-[#31393b] inline-flex items-center gap-1.5"
                  title={`เชื่อมโยงกับรายการจอง Booking ID: ${quotation.bookingId || '-'}`}
                >
                  <span className="text-[#999ca3]" aria-hidden="true">·</span>
                  <BookmarkCheck className="w-4 h-4 text-[#e16236] shrink-0" />
                  <span>{quotation.confirmationNumber || quotation.bookingId}</span>
                </span>
              )}

              {quotation.paymentSlip && (
                <button
                  onClick={() => onOpenSlipModal(quotation)}
                  className="text-[13px] text-emerald-800 bg-emerald-50 px-3 py-1 rounded-md border border-emerald-200 hover:bg-emerald-100 flex items-center gap-1.5 transition-colors cursor-pointer font-medium whitespace-nowrap"
                  title="ดูหลักฐานสลิปโอนเงิน"
                >
                  <Receipt className="w-3.5 h-3.5" />
                  มีสลิปแนบ
                </button>
              )}

              {totalAtt > 0 && (
                <button
                  onClick={() => onOpenStatusModal(quotation)}
                  className="text-[13px] text-[#31393b] bg-[#f8f9fa] px-3 py-1 rounded-md border border-[#999ca3]/40 hover:border-[#31393b] flex items-center gap-1.5 transition-colors cursor-pointer font-medium whitespace-nowrap"
                  title={`มีไฟล์หรือลิ้งค์แนบในประวัติสถานะ ${totalAtt} รายการ`}
                >
                  <Paperclip className="w-3.5 h-3.5 text-[#e16236]" />
                  <span>{totalAtt} แนบ</span>
                </button>
              )}
            </div>

            <div className="text-base sm:text-[17px] font-bold text-[#000000] leading-relaxed line-clamp-2">
              {quotation.jobTitle}
            </div>

            <div className="text-sm text-[#31393b]/85 flex flex-wrap items-center gap-x-3 gap-y-1.5 leading-relaxed">
              <span>
                ลูกค้า: <strong className="text-[#000000] font-semibold">{quotation.customer.name}</strong>
              </span>
              <span className="text-[#999ca3]" aria-hidden="true">·</span>
              <span>
                ผู้จัดทำ: <strong className="text-[#31393b] font-semibold">{prepName}</strong>
              </span>
              {quotation.customer.contactPerson && (
                <>
                  <span className="text-[#999ca3]" aria-hidden="true">·</span>
                  <span>ผู้ติดต่อ: {quotation.customer.contactPerson}</span>
                </>
              )}
              <span className="text-[#999ca3]" aria-hidden="true">·</span>
              <span>วันที่ออก: {formatThaiDate(quotation.issueDate, 'short')}</span>
              {(quotation.eventDate || quotation.usageDate) && (
                <>
                  <span className="text-[#999ca3]" aria-hidden="true">·</span>
                  <span className="text-[#31393b] font-medium">
                    วันที่ใช้งาน:{' '}
                    {/^\d{4}-\d{2}-\d{2}$/.test(quotation.eventDate || quotation.usageDate || '')
                      ? formatThaiDate(quotation.eventDate || quotation.usageDate || '', 'short')
                      : quotation.eventDate || quotation.usageDate}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Amount & Actions Column */}
        <div className="flex flex-wrap items-center justify-between lg:justify-end gap-4 shrink-0 pt-3.5 lg:pt-0 border-t lg:border-t-0 border-[#999ca3]/25">
          <div className="text-left lg:text-right">
            <div className="text-[13px] text-[#31393b]/75 mb-0.5 font-medium">ยอดรวมสุทธิ</div>
            <div className="text-xl font-bold font-mono tabular-nums text-[#000000]">
              ฿{formatCurrency(total)}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => onOpenStatusModal(quotation)}
              className="px-4 py-2.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 hover:border-[#31393b] rounded-lg text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
              title="อัปเดตสถานะและแนบสลิป/ประวัติงาน"
            >
              อัปเดตสถานะ
            </button>

            {drivePdfUrl && (
              <a
                href={drivePdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2.5 bg-[#ffffff] hover:bg-[#e16236]/8 text-[#31393b] hover:text-[#e16236] border border-[#999ca3]/50 hover:border-[#e16236] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
                title="เปิดไฟล์ PDF จาก Google Drive โดยตรง"
              >
                <ExternalLink className="w-4 h-4" />
                <span>PDF (Drive)</span>
              </a>
            )}

            <button
              onClick={() => onSelectQuotation(quotation)}
              className="px-4.5 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              ดูเอกสาร
            </button>

            <button
              onClick={() => onEditQuotation(quotation)}
              className="p-2.5 text-[#31393b] hover:text-[#e16236] hover:bg-[#e16236]/8 rounded-lg transition-colors cursor-pointer"
              title="แก้ไขใบเสนอราคา"
            >
              <Edit2 className="w-4 h-4" />
            </button>

            <button
              onClick={() => onDuplicateQuotation(quotation)}
              className="p-2.5 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/8 rounded-lg transition-colors cursor-pointer"
              title="คัดลอกสร้างใบใหม่"
            >
              <Copy className="w-4 h-4" />
            </button>

            <button
              onClick={() => onDeleteQuotation(quotation.id)}
              className="p-2.5 text-[#999ca3] hover:text-[#e16236] hover:bg-[#e16236]/8 rounded-lg transition-colors cursor-pointer"
              title="ลบใบเสนอราคา"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }
);

interface QuotationListProps {
  quotations: Quotation[];
  isLoading?: boolean;
  onSelectQuotation: (quotation: Quotation) => void;
  onEditQuotation: (quotation: Quotation) => void;
  onCreateNew: () => void;
  onCreateWithQuoteNumber?: (quoteNumber: string) => void;
  onDuplicateQuotation: (quotation: Quotation) => void;
  onDeleteQuotation: (id: string) => void;
  onOpenStatusModal: (quotation: Quotation) => void;
  onOpenSlipModal: (quotation: Quotation) => void;
  onRestoreDemo?: () => void;
  onClearAll?: () => void;
  onOpenCancelledCleanup?: () => void;
  postDeleteResetTick?: number;
}

export const QuotationList: React.FC<QuotationListProps> = ({
  quotations,
  isLoading = false,
  onSelectQuotation,
  onEditQuotation,
  onCreateNew,
  onCreateWithQuoteNumber,
  onDuplicateQuotation,
  onDeleteQuotation,
  onOpenStatusModal,
  onOpenSlipModal,
  onRestoreDemo,
  onClearAll,
  onOpenCancelledCleanup,
  postDeleteResetTick = 0,
}) => {
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [preparedByFilter, setPreparedByFilter] = useState<string>('ALL');
  const [isNumberSettingsOpen, setIsNumberSettingsOpen] = useState<boolean>(false);
  const [isCustomerSyncOpen, setIsCustomerSyncOpen] = useState<boolean>(false);
  const [isManagePreparedByOpen, setIsManagePreparedByOpen] = useState<boolean>(false);
  const [customers, setCustomers] = useState<CustomerRecord[]>(loadCustomers);
  const [preparedByPresets, setPreparedByPresets] = useState<SignerPreset[]>(loadPreparedByPresets);

  // Sync listener to keep Prepared By dropdown synced across edits/additions/deletions & tabs
  useEffect(() => {
    const handlePresetsUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<SignerPreset[]>;
      if (Array.isArray(customEvent.detail)) {
        setPreparedByPresets(customEvent.detail);
      } else {
        setPreparedByPresets(loadPreparedByPresets());
      }
    };
    const handleStorageUpdate = (e: StorageEvent) => {
      if (
        e.key === PREPARED_BY_PRESETS_STORAGE_KEY ||
        e.key === PREPARED_BY_REMOVED_STORAGE_KEY
      ) {
        setPreparedByPresets(loadPreparedByPresets());
      }
    };
    window.addEventListener('kx_prepared_by_presets_updated', handlePresetsUpdate);
    window.addEventListener('storage', handleStorageUpdate);
    return () => {
      window.removeEventListener('kx_prepared_by_presets_updated', handlePresetsUpdate);
      window.removeEventListener('storage', handleStorageUpdate);
    };
  }, []);

  // Dynamic Prepared By Options (reactive to presets & non-removed historical authors)
  const preparedByOptions = useMemo(() => {
    return buildPreparedByFilterOptions(quotations, preparedByPresets);
  }, [quotations, preparedByPresets]);

  // Reset filter to 'ALL' if the currently selected author was deleted/renamed
  useEffect(() => {
    if (preparedByFilter !== 'ALL' && !preparedByOptions.includes(preparedByFilter)) {
      setPreparedByFilter('ALL');
    }
  }, [preparedByFilter, preparedByOptions]);

  // Clear lingering search/status/author filters right after a quotation deletion finishes
  useEffect(() => {
    if (postDeleteResetTick <= 0) return;
    setSearchQuery('');
    setActiveTab('ALL');
    setPreparedByFilter('ALL');
  }, [postDeleteResetTick]);

  const [reusableTick, setReusableTick] = useState(0);
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Sync listener to track freed/reusable quotation numbers count without re-reading storage per render
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUpdated = () => setReusableTick((t) => t + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === REUSABLE_QUOTE_NUMBERS_STORAGE_KEY) {
        setReusableTick((t) => t + 1);
      }
    };
    window.addEventListener(REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT, onUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Sync listener to update customer count
  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<CustomerRecord[]>;
      if (customEvent.detail) {
        setCustomers(customEvent.detail);
      }
    };
    window.addEventListener('kx_customers_updated', handleUpdate);
    return () => window.removeEventListener('kx_customers_updated', handleUpdate);
  }, []);

  const nextQuoteNumber = useMemo(
    () => getNextQuotationNumber(quotations),
    [quotations, reusableTick]
  );

  const reusableCount = useMemo(
    () => getAvailableReusableQuotationNumbers(quotations).length,
    [quotations, reusableTick]
  );

  const statusTabConfig = useMemo(() => {
    let draft = 0;
    let sent = 0;
    let confirmed = 0;
    let paid = 0;
    let completed = 0;
    for (const q of quotations) {
      if (q.status === 'DRAFT') draft++;
      else if (q.status === 'SENT') sent++;
      else if (q.status === 'CONFIRMED') confirmed++;
      else if (q.status === 'PAID') paid++;
      else if (q.status === 'COMPLETED') completed++;
    }
    return [
      { key: 'ALL', label: 'ทั้งหมด', count: quotations.length },
      { key: 'DRAFT', label: 'ร่าง', count: draft },
      { key: 'SENT', label: 'ส่งแล้ว', count: sent },
      { key: 'CONFIRMED', label: 'ลงนามแล้ว', count: confirmed },
      { key: 'PAID', label: 'ชำระเงินแล้ว', count: paid },
      { key: 'COMPLETED', label: 'เสร็จสิ้น', count: completed },
    ];
  }, [quotations]);

  const searchableQuotations = useMemo(
    () =>
      quotations.map((q) => ({
        q,
        prep: getQuotationPreparedBy(q),
        haystack: [
          q.quoteNumber,
          q.customer?.name,
          q.jobTitle,
          q.customer?.contactPerson,
          q.bookingId,
          q.bookingCode,
          q.confirmationNumber,
        ]
          .filter(Boolean)
          .join('\n')
          .toLowerCase(),
      })),
    [quotations]
  );

  const filteredQuotations = useMemo(() => {
    const qSearch = (deferredSearchQuery || '').trim().toLowerCase();
    const out: Quotation[] = [];
    for (const entry of searchableQuotations) {
      if (activeTab !== 'ALL' && entry.q.status !== activeTab) continue;
      if (qSearch && !entry.haystack.includes(qSearch)) continue;
      if (preparedByFilter !== 'ALL' && !isMatchingPreparedBy(entry.prep, preparedByFilter)) {
        continue;
      }
      out.push(entry.q);
    }
    return out;
  }, [searchableQuotations, activeTab, deferredSearchQuery, preparedByFilter]);

  return (
    <div className="space-y-5">
      {/* Top Search & Actions Bar */}
      <div className="bg-[#ffffff] p-4 sm:p-5 rounded-xl border border-[#999ca3]/40 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        {/* Search & Prepared By Filter */}
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[240px] max-w-md">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#999ca3] pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาเลขที่ใบเสนอราคา, ลูกค้า, ชื่องาน..."
              className="w-full pl-10 pr-4 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[15px] text-[#000000] placeholder-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15 transition-colors leading-normal"
            />
          </div>

          {/* Prepared By Dropdown + Manage Button */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={preparedByFilter}
              onChange={(e) => setPreparedByFilter(e.target.value)}
              className="px-3.5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[15px] font-semibold text-[#31393b] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15 cursor-pointer min-w-[180px]"
            >
              <option value="ALL">ผู้จัดทำทั้งหมด</option>
              {preparedByOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setIsManagePreparedByOpen(true)}
              className="px-3.5 py-2.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] hover:text-[#000000] border border-[#999ca3]/55 hover:border-[#31393b] rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="เพิ่ม แก้ไข หรือลบรายชื่อผู้จัดทำ"
            >
              <Settings className="w-4 h-4 text-[#31393b] shrink-0" />
              <span>จัดการ</span>
            </button>
          </div>
        </div>

        {/* Right Actions: Next Running Number Badge, Customer DB, & Create Button */}
        <div className="flex flex-wrap items-center justify-start xl:justify-end gap-3 shrink-0">
          {/* Customer Database & Sync Button */}
          <button
            type="button"
            onClick={() => setIsCustomerSyncOpen(true)}
            className="flex items-center gap-2 px-3.5 py-2.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/55 hover:border-[#31393b] rounded-lg text-sm font-semibold text-[#31393b] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="จัดการฐานข้อมูลลูกค้า และซิงค์ข้อมูลจากลิงก์ Google Sheets"
          >
            <Database className="w-4 h-4 text-[#31393b] shrink-0" />
            <span>ฐานข้อมูลลูกค้า</span>
            <span className="text-[13px] font-mono tabular-nums px-2.5 py-0.5 bg-[#31393b]/8 text-[#31393b] rounded-md font-bold leading-tight">
              {customers.length}
            </span>
          </button>

          {/* Quick badge showing the next sequential quotation number & reusable pool */}
          <button
            type="button"
            onClick={() => setIsNumberSettingsOpen(true)}
            className="group flex items-center gap-2.5 px-4 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/55 hover:border-[#e16236] rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="คลิกเพื่อดูและตั้งค่าระบบรันเลขที่ใบเสนอราคาอัตโนมัติ รวมถึงคลังเลขที่ว่าง"
          >
            <Sparkles className="w-4 h-4 text-[#e16236] shrink-0" />
            <div className="text-left leading-snug">
              <span className="text-[13px] text-[#31393b]/85 block font-semibold leading-tight">เลขรันถัดไป</span>
              <span className="font-mono font-bold text-[15px] text-[#000000] leading-tight tabular-nums">{nextQuoteNumber}</span>
            </div>
            {reusableCount > 0 && (
              <span className="text-[11px] font-bold px-2 py-0.5 bg-[#e16236]/12 text-[#e16236] border border-[#e16236]/30 rounded-md tabular-nums">
                ว่าง {reusableCount}
              </span>
            )}
            <Settings className="w-4 h-4 text-[#999ca3] group-hover:text-[#31393b] ml-0.5 shrink-0" />
          </button>

          {/* Create Button */}
          <button
            onClick={onCreateNew}
            className="px-4.5 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[15px] font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>สร้างใบเสนอราคาใหม่</span>
          </button>
        </div>
      </div>

      {/* Filter Tabs & Prepared By Filter Badge */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-sm sm:text-[15px]">
          {statusTabConfig.map((tab) => {
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`px-4 py-2.5 rounded-lg font-semibold whitespace-nowrap transition-colors flex items-center gap-2.5 cursor-pointer shrink-0 ${
                  isActive
                    ? 'bg-[#31393b] text-[#ffffff]'
                    : 'bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/40 hover:border-[#31393b]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[13px] px-2.5 py-0.5 rounded-md font-mono font-bold tabular-nums leading-tight ${
                    isActive ? 'bg-[#e16236] text-[#ffffff]' : 'bg-[#31393b]/8 text-[#31393b]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {preparedByFilter !== 'ALL' && (
            <div className="flex items-center gap-2 text-sm bg-[#ffffff] text-[#31393b] px-4 py-2 rounded-lg border border-[#e16236]/45">
              <span>แสดงเฉพาะผู้จัดทำ: <strong className="text-[#000000]">{preparedByFilter}</strong></span>
              <button
                onClick={() => setPreparedByFilter('ALL')}
                className="text-[#e16236] hover:text-[#c95128] font-bold ml-1 cursor-pointer text-base leading-none"
                title="ยกเลิกการกรองผู้จัดทำ"
              >
                ×
              </button>
            </div>
          )}

          {onOpenCancelledCleanup && (
            <button
              type="button"
              onClick={onOpenCancelledCleanup}
              className="px-3.5 py-2.5 bg-[#ffffff] hover:bg-[#e16236]/8 text-[#31393b] hover:text-[#e16236] border border-[#999ca3]/55 hover:border-[#e16236] rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="ตรวจสอบและล้างใบเสนอราคาที่การจองถูกยกเลิกแล้วออกจากระบบทั้งหมด"
            >
              <Trash2 className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>ล้างใบเสนอราคาที่การจองถูกยกเลิกแล้ว</span>
            </button>
          )}
        </div>
      </div>

      {/* Quotation Cards Grid / List */}
      <div className="grid grid-cols-1 gap-4">
        {isLoading ? (
          <div className="bg-[#ffffff] p-12 text-center rounded-xl border border-[#999ca3]/40 text-[#31393b] space-y-3">
            <div className="w-8 h-8 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin mx-auto"></div>
            <p className="text-[15px] text-[#31393b] font-medium">กำลังซิงค์ข้อมูลใบเสนอราคาจาก Firebase Cloud Firestore...</p>
          </div>
        ) : filteredQuotations.length === 0 ? (
          <div className="bg-[#ffffff] p-12 text-center rounded-xl border border-[#999ca3]/40 text-[#31393b] space-y-3">
            <div className="w-14 h-14 bg-[#f8f9fa] border border-[#999ca3]/30 rounded-full flex items-center justify-center mx-auto text-[#999ca3]">
              <FileText className="w-7 h-7" />
            </div>
            <div>
              <p className="text-lg font-semibold text-[#000000]">ไม่พบใบเสนอราคาที่ตรงกับเงื่อนไข</p>
              <p className="text-[15px] text-[#31393b]/75 mt-1">ลองเปลี่ยนคำค้นหาหรือตัวกรองสถานะ/ผู้จัดทำ</p>
            </div>
            {preparedByFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setPreparedByFilter('ALL')}
                className="px-4 py-2.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/50 text-[#31393b] rounded-lg text-[15px] font-semibold transition-colors cursor-pointer"
              >
                แสดงผู้จัดทำทั้งหมด
              </button>
            )}
          </div>
        ) : (
          filteredQuotations.map((quotation) => (
            <QuotationCard
              key={quotation.id}
              quotation={quotation}
              onSelectQuotation={onSelectQuotation}
              onEditQuotation={onEditQuotation}
              onDuplicateQuotation={onDuplicateQuotation}
              onDeleteQuotation={onDeleteQuotation}
              onOpenStatusModal={onOpenStatusModal}
              onOpenSlipModal={onOpenSlipModal}
            />
          ))
        )}
      </div>

      {/* Modals */}
      <NumberingSettingsModal
        isOpen={isNumberSettingsOpen}
        onClose={() => setIsNumberSettingsOpen(false)}
        quotations={quotations}
        onSettingsSaved={() => setReusableTick((t) => t + 1)}
        onUseReusableNumber={
          onCreateWithQuoteNumber
            ? (quoteNum) => {
                setIsNumberSettingsOpen(false);
                onCreateWithQuoteNumber(quoteNum);
              }
            : undefined
        }
      />

      <CustomerSyncModal
        isOpen={isCustomerSyncOpen}
        onClose={() => setIsCustomerSyncOpen(false)}
        customers={customers}
        onCustomersUpdated={setCustomers}
      />

      <ManagePreparedByModal
        isOpen={isManagePreparedByOpen}
        onClose={() => setIsManagePreparedByOpen(false)}
        presets={preparedByPresets}
        onSavePresets={(newPresets) => {
          setPreparedByPresets(newPresets);
          const ok = savePreparedByPresets(newPresets);
          scheduleSignatureDefaultsCloudSync();
          return ok;
        }}
        currentSelectedName={preparedByFilter !== 'ALL' ? preparedByFilter : undefined}
        onSelectPerson={(preset) => setPreparedByFilter(preset.name)}
      />
    </div>
  );
};
