import React from 'react';
import { Quotation } from '../types';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import { Trash2, AlertTriangle, X, Check } from 'lucide-react';

interface DeleteConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotation: Quotation | null;
  onConfirmDelete: (id: string) => void;
}

export const DeleteConfirmationModal: React.FC<DeleteConfirmationModalProps> = ({
  isOpen,
  onClose,
  quotation,
  onConfirmDelete,
}) => {
  if (!isOpen || !quotation) return null;

  const totalAmount = quotation.items.reduce((sum, item) => sum + item.amount, 0);

  const handleConfirm = () => {
    onConfirmDelete(quotation.id);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs">
      <div className="bg-[#ffffff] rounded-2xl max-w-md w-full shadow-2xl border border-[#999ca3]/40 overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-5 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-[#ffffff] leading-snug">
                ยืนยันการลบใบเสนอราคา
              </h3>
              <p className="text-xs sm:text-[13px] text-[#ffffff]/75 font-medium">
                การดำเนินการนี้ไม่สามารถเรียกคืนได้
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-[#ffffff]/70 hover:text-[#ffffff] p-1.5 rounded-lg hover:bg-[#ffffff]/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          <div className="p-4 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 space-y-2.5 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#31393b]">เลขที่ใบเสนอราคา:</span>
              <span className="font-mono font-bold text-[#000000] text-sm bg-[#ffffff] border border-[#999ca3]/40 px-2.5 py-0.5 rounded tabular-nums">
                {quotation.quoteNumber}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-[#31393b] shrink-0">ลูกค้า/บริษัท:</span>
              <span className="font-semibold text-[#000000] text-right">
                {quotation.customer.name}
              </span>
            </div>
            {quotation.jobTitle && (
              <div className="flex items-start justify-between gap-2">
                <span className="text-[#31393b] shrink-0">ชื่องาน:</span>
                <span className="text-[#31393b] text-right leading-snug">
                  {quotation.jobTitle}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between pt-2.5 border-t border-[#999ca3]/30">
              <span className="text-[#31393b]">ยอดรวมสุทธิ:</span>
              <span className="font-mono font-bold text-[#000000] text-base tabular-nums">
                ฿{formatCurrency(totalAmount)}
              </span>
            </div>
          </div>

          <p className="text-[13px] text-[#31393b] leading-relaxed">
            คุณต้องการลบใบเสนอราคาฉบับนี้ออกจากระบบอย่างถาวรใช่หรือไม่? ข้อมูลทั้งหมดที่เกี่ยวข้องจะถูกลบออกจากระบบ
          </p>
        </div>

        {/* Actions */}
        <div className="p-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-xl text-[13px] font-semibold transition-colors cursor-pointer"
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] active:scale-95 text-[#ffffff] rounded-xl text-[13px] font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>ยืนยันการลบ</span>
          </button>
        </div>
      </div>
    </div>
  );
};
