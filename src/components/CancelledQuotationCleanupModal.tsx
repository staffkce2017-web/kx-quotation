import React, { useEffect, useMemo, useState } from 'react';
import { Quotation } from '../types';
import { QuotationDeleteNotification, doesRecordOrQuotationMatchDeleteCriteria } from '../utils/bookingParams';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import {
  StuckCancelledCandidate,
  scanStuckCancelledQuotations,
  purgeCancelledQuotationsDeep,
} from '../services/quotationFirestore';
import {
  Trash2,
  X,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Search,
  Sparkles,
} from 'lucide-react';

interface CancelledQuotationCleanupModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotations: Quotation[];
  onPurgeCompleted: (result: {
    deletedNotifications: QuotationDeleteNotification[];
    deletedQuoteIds: string[];
  }) => void;
}

export const CancelledQuotationCleanupModal: React.FC<CancelledQuotationCleanupModalProps> = ({
  isOpen,
  onClose,
  quotations,
  onPurgeCompleted,
}) => {
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [candidates, setCandidates] = useState<StuckCancelledCandidate[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [searchFilter, setSearchFilter] = useState<string>('');
  const [manualBookingKeys, setManualBookingKeys] = useState<string>('');
  const [showOtherLinked, setShowOtherLinked] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const runScan = async () => {
    setIsScanning(true);
    setErrorMessage(null);
    try {
      const { candidates: found } = await scanStuckCancelledQuotations(quotations);
      setCandidates(found);
      const autoSelected = new Set<string>();
      let hasRecommended = false;
      for (const item of found) {
        if (item.recommendedSelect && item.quotation?.id) {
          autoSelected.add(item.quotation.id);
          hasRecommended = true;
        }
      }
      setSelectedIds(autoSelected);
      if (!hasRecommended && found.some((c) => c.reasonCode === 'booking_linked_other')) {
        setShowOtherLinked(true);
      }
    } catch {
      setErrorMessage('ไม่สามารถสแกนรายการค้างได้ชั่วคราว กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsScanning(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSearchFilter('');
    setManualBookingKeys('');
    setShowOtherLinked(false);
    void runScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const parsedExtraKeys = useMemo(() => {
    return manualBookingKeys
      .split(/[\s,;|\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
  }, [manualBookingKeys]);

  const detectedCancelled = useMemo(
    () => candidates.filter((c) => c.reasonCode !== 'booking_linked_other'),
    [candidates]
  );
  const otherBookingLinked = useMemo(
    () => candidates.filter((c) => c.reasonCode === 'booking_linked_other'),
    [candidates]
  );

  const visibleCandidates = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    const base = showOtherLinked ? candidates : detectedCancelled;
    if (!q) return base;
    return candidates.filter((item) => {
      const quote = item.quotation;
      const haystack = [
        quote.quoteNumber,
        quote.bookingId,
        quote.bookingCode,
        quote.confirmationNumber,
        quote.customer?.name,
        quote.jobTitle,
        item.bookingKeysDisplay,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [candidates, detectedCancelled, showOtherLinked, searchFilter]);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of visibleCandidates) {
        if (item.quotation?.id) next.add(item.quotation.id);
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const totalToPurgeCount = selectedIds.size + (parsedExtraKeys.length > 0 && selectedIds.size === 0 ? parsedExtraKeys.length : 0);

  const handleConfirmPurge = async () => {
    if (isDeleting) return;
    const selectedMap = new Map<string, Quotation>();
    for (const item of candidates) {
      if (item.quotation?.id && selectedIds.has(item.quotation.id)) {
        selectedMap.set(item.quotation.id, item.quotation);
      }
    }
    // Also auto-match any manually typed booking/quotation codes against known quotations
    if (parsedExtraKeys.length > 0) {
      const allKnownQuotes = [...candidates.map((c) => c.quotation), ...quotations];
      for (const rawKey of parsedExtraKeys) {
        for (const q of allKnownQuotes) {
          if (
            q?.id &&
            !selectedMap.has(q.id) &&
            doesRecordOrQuotationMatchDeleteCriteria(q, {
              bookingId: rawKey,
              bookingCode: rawKey,
              confirmationNumber: rawKey,
              quotationNumber: rawKey,
            })
          ) {
            selectedMap.set(q.id, q);
          }
        }
      }
    }

    const selectedList = Array.from(selectedMap.values());
    if (selectedList.length === 0 && parsedExtraKeys.length === 0) return;

    setIsDeleting(true);
    setErrorMessage(null);
    try {
      const res = await purgeCancelledQuotationsDeep(selectedList, parsedExtraKeys);
      onPurgeCompleted(res);
      onClose();
    } catch {
      setErrorMessage('เกิดข้อผิดพลาดระหว่างลบข้อมูล กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsDeleting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs">
      <div className="bg-[#ffffff] rounded-2xl max-w-2xl w-full shadow-2xl border border-[#999ca3]/40 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="p-5 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-[#ffffff] leading-snug">
                ล้างใบเสนอราคาที่การจองถูกยกเลิกแล้ว
              </h3>
              <p className="text-xs sm:text-[13px] text-[#ffffff]/80 font-medium leading-snug mt-0.5">
                ตรวจสอบและยืนยันลบรายการค้างออกจากระบบและคลาวด์ พร้อมคืนเลขรันเข้าคลังเลขที่ว่าง
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="text-[#ffffff]/75 hover:text-[#ffffff] p-1.5 rounded-lg hover:bg-[#ffffff]/10 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
            aria-label="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          {/* Toolbar: Search + Rescan + Show other booking-linked toggle */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#999ca3] pointer-events-none" />
              <input
                type="text"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                placeholder="ค้นหาเลขที่ใบเสนอราคา, รหัสจอง (เช่น KX-2817, CF-KX-2817)..."
                className="w-full pl-9 pr-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-sm text-[#000000] placeholder-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15"
              />
            </div>

            <button
              type="button"
              onClick={runScan}
              disabled={isScanning || isDeleting}
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/55 hover:border-[#31393b] text-[#31393b] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isScanning ? 'animate-spin text-[#e16236]' : ''}`} />
              <span>สแกนใหม่</span>
            </button>
          </div>

          {/* Summary / Selection Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f8f9fa] px-3.5 py-2.5 rounded-xl border border-[#999ca3]/30 text-sm">
            <div className="text-[#31393b] font-medium">
              พบเข้าข่ายยกเลิก/ค้าง{' '}
              <strong className="text-[#e16236] font-bold tabular-nums">
                {detectedCancelled.length}
              </strong>{' '}
              รายการ
              {otherBookingLinked.length > 0 && (
                <span className="text-[#31393b]/75 ml-1.5">
                  (รายการผูกจองอื่น {otherBookingLinked.length})
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {otherBookingLinked.length > 0 && (
                <label className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-semibold text-[#31393b] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showOtherLinked}
                    onChange={(e) => setShowOtherLinked(e.target.checked)}
                    className="w-4 h-4 accent-[#e16236] rounded cursor-pointer"
                  />
                  <span>แสดงรายการจองทั้งหมด</span>
                </label>
              )}
              {visibleCandidates.length > 0 && (
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={handleSelectAllVisible}
                    className="text-[#e16236] hover:text-[#c95128] cursor-pointer"
                  >
                    เลือกทั้งหมด
                  </button>
                  <span className="text-[#999ca3]">|</span>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-[#31393b]/75 hover:text-[#000000] cursor-pointer"
                  >
                    ไม่เลือก
                  </button>
                </div>
              )}
            </div>
          </div>

          {errorMessage && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Candidates List */}
          {isScanning ? (
            <div className="py-10 text-center space-y-2.5 text-[#31393b]">
              <div className="w-8 h-8 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-sm font-medium">
                กำลังตรวจสอบใบเสนอราคาที่ผูกกับการจองใน Firestore และระบบแคช...
              </p>
            </div>
          ) : visibleCandidates.length === 0 ? (
            <div className="py-8 px-4 text-center bg-[#f8f9fa] rounded-xl border border-[#999ca3]/30 space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
              <p className="text-base font-semibold text-[#000000]">
                {searchFilter.trim()
                  ? 'ไม่พบรายการที่ตรงกับคำค้นหา'
                  : 'ไม่พบใบเสนอราคาที่การจองถูกยกเลิกค้างอยู่'}
              </p>
              <p className="text-xs sm:text-sm text-[#31393b]/75">
                {otherBookingLinked.length > 0 && !showOtherLinked
                  ? 'สามารถติ๊ก "แสดงรายการจองทั้งหมด" หรือกรอกรหัสจองด้านล่างเพื่อลบรายการเฉพาะเจาะจงได้'
                  : 'สามารถกรอกรหัสจองด้านล่างเพื่อบังคับล้างรหัสค้างออกจากระบบและคลาวด์ได้'}
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[290px] overflow-y-auto pr-1">
              {visibleCandidates.map((item) => {
                const q = item.quotation;
                const isChecked = selectedIds.has(q.id);
                const total = q.items.reduce((sum, it) => sum + (it.amount || 0), 0);
                const isRecommended = item.recommendedSelect;
                return (
                  <label
                    key={q.id}
                    className={`flex items-start gap-3 p-3.5 rounded-xl border transition-colors cursor-pointer ${
                      isChecked
                        ? 'bg-[#e16236]/5 border-[#e16236]'
                        : 'bg-[#ffffff] border-[#999ca3]/40 hover:border-[#31393b]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleItem(q.id)}
                      className="mt-1 w-4 h-4 accent-[#e16236] rounded cursor-pointer shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-sm sm:text-[15px] text-[#000000] tabular-nums">
                            {q.quoteNumber}
                          </span>
                          {item.bookingKeysDisplay && (
                            <span className="font-mono text-xs px-2 py-0.5 rounded bg-[#31393b]/8 text-[#31393b] font-semibold">
                              {item.bookingKeysDisplay}
                            </span>
                          )}
                          <span
                            className={`text-xs px-2 py-0.5 rounded font-semibold ${
                              isRecommended
                                ? 'bg-[#e16236]/12 text-[#e16236] border border-[#e16236]/30'
                                : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/40'
                            }`}
                          >
                            {item.reasonLabel}
                          </span>
                        </div>
                        <span className="font-mono font-bold text-sm text-[#000000] tabular-nums">
                          ฿{formatCurrency(total)}
                        </span>
                      </div>
                      <div className="text-sm font-medium text-[#000000] truncate">
                        {q.customer?.name || '-'} {q.jobTitle ? `· ${q.jobTitle}` : ''}
                      </div>
                      <div className="text-xs text-[#31393b]/75">
                        วันที่ออก: {formatThaiDate(q.issueDate, 'short')}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          )}

          {/* Optional Direct Booking Code Input */}
          <div className="p-3.5 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 space-y-2">
            <label className="block text-xs sm:text-[13px] font-semibold text-[#31393b]">
              ระบุรหัสจองหรือเลขที่ใบเสนอราคาเพิ่มเติมเพื่อล้างถาวร (คั่นด้วยช่องว่างหรือจุลภาค เช่น{' '}
              <span className="font-mono text-[#000000]">KX-2817, CF-KX-2817</span>)
            </label>
            <input
              type="text"
              value={manualBookingKeys}
              onChange={(e) => setManualBookingKeys(e.target.value)}
              placeholder="ตัวอย่าง: KX-2817 CF-KX-2817"
              className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-sm font-mono text-[#000000] placeholder-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15"
            />
          </div>

          <div className="flex items-start gap-2 text-xs sm:text-[13px] text-[#31393b]/85 leading-relaxed">
            <Sparkles className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
            <span>
              เมื่อยืนยันลบ ระบบจะลบข้อมูลออกจาก Firestore, เซิร์ฟเวอร์ และแคชทุกส่วน พร้อมบันทึกประวัติป้องกันการเด้งกลับมาอีก และคืนเลขที่ใบเสนอราคาเข้าคลังเลขที่ว่าง
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-sm font-semibold text-[#31393b]">
            เลือกแล้ว{' '}
            <span className="text-[#e16236] font-mono font-bold tabular-nums">
              {selectedIds.size}
            </span>{' '}
            ฉบับ
            {parsedExtraKeys.length > 0 && (
              <span className="text-xs text-[#31393b]/75 ml-1.5">
                (+{parsedExtraKeys.length} รหัสเพิ่มเติม)
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="px-4 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-xl text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleConfirmPurge}
              disabled={isDeleting || isScanning || (totalToPurgeCount === 0 && parsedExtraKeys.length === 0)}
              className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-xl text-sm font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isDeleting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>กำลังลบข้อมูล...</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-4 h-4" />
                  <span>ยืนยันลบใบเสนอราคาที่เลือก</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
