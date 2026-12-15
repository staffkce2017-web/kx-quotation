import React, { useState } from 'react';
import { PaymentSlip, Quotation } from '../types';
import { X, Upload, CheckCircle2, FileText, QrCode } from 'lucide-react';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';

interface PaymentSlipModalProps {
  quotation: Quotation;
  isOpen: boolean;
  onClose: () => void;
  onSaveSlip: (slip: PaymentSlip) => void;
}

export const PaymentSlipModal: React.FC<PaymentSlipModalProps> = ({
  quotation,
  isOpen,
  onClose,
  onSaveSlip,
}) => {
  const existingSlip = quotation.paymentSlip;
  const totalAmount = quotation.items.reduce((sum, item) => sum + item.amount, 0);

  const [bankName, setBankName] = useState(existingSlip?.bankName || 'SCB Easy');
  const [amount, setAmount] = useState<number>(existingSlip?.amount || totalAmount);
  const [refNumber, setRefNumber] = useState(existingSlip?.refNumber || '202609164ICXebWabeOG1jOXB');
  const [senderName, setSenderName] = useState(existingSlip?.senderName || 'นาย นัคนันท์ น. (xxx-xxx391-2)');
  const [receiverAccount, setReceiverAccount] = useState(existingSlip?.receiverAccount || 'มจธ.สำนักเคเอกซ์ (x-2120)');
  const [transferDate, setTransferDate] = useState(existingSlip?.transferDate || '2026-09-16');
  const [transferTime, setTransferTime] = useState(existingSlip?.transferTime || '14:00');
  const [notes, setNotes] = useState(existingSlip?.notes || 'สลิปโอนเงินชำระค่าบริการห้องประชุม ตรวจสอบยอดตรงตามใบเสนอราคา');
  const [previewImage, setPreviewImage] = useState<string | undefined>(existingSlip?.imageUrl);

  if (!isOpen) return null;

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setPreviewImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSave = () => {
    const newSlip: PaymentSlip = {
      id: existingSlip?.id || `slip-${Date.now()}`,
      uploadedAt: new Date().toISOString(),
      amount: Number(amount),
      bankName,
      refNumber,
      senderName,
      receiverAccount,
      transferDate,
      transferTime,
      notes,
      imageUrl: previewImage,
    };
    onSaveSlip(newSlip);
    onClose();
  };

  const isMatchedAmount = Number(amount) === totalAmount;

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-[#000000]/60 p-4 backdrop-blur-xs">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden border border-[#999ca3]/40">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <h3 className="font-bold text-[#ffffff] text-base sm:text-lg leading-snug">
              หลักฐานสลิปการโอนเงิน (Payment Slip)
            </h3>
          </div>
          <button
            onClick={onClose}
            className="text-[#ffffff]/70 hover:text-[#ffffff] p-1.5 rounded-md transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6 max-h-[78vh] overflow-y-auto">
          {/* Visual Slip Card */}
          <div className="flex flex-col items-center">
            <span className="text-[13px] font-semibold text-[#31393b] uppercase tracking-wider mb-2.5 self-start">
              ตัวอย่างสลิปที่แนบ (Slip Preview)
            </span>

            {previewImage ? (
              <div className="relative rounded-xl overflow-hidden border border-[#999ca3]/45 shadow-xs max-h-[380px] w-full bg-[#f8f9fa]">
                <img
                  src={previewImage}
                  alt="Payment Slip"
                  className="w-full h-auto object-contain"
                />
              </div>
            ) : (
              /* Clean Slip Preview Card */
              <div className="w-full max-w-[300px] bg-[#f8f9fa] rounded-xl p-4 border border-[#999ca3]/40 shadow-xs text-center">
                <div className="flex justify-between items-center mb-3">
                  <div className="text-xs text-[#ffffff] font-bold tracking-tight bg-[#31393b] px-2.5 py-0.5 rounded">
                    {bankName}
                  </div>
                  <div className="text-xs text-[#31393b] font-medium">e-Slip</div>
                </div>

                <div className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-[#e16236]/12 text-[#e16236] mb-1.5">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="text-base font-bold text-[#000000]">โอนเงินสำเร็จ</div>
                <div className="text-xs text-[#31393b] mb-3 mt-0.5">
                  {formatThaiDate(transferDate, 'short')} - {transferTime}
                </div>
                <div className="text-xs text-[#999ca3] mb-3 font-mono break-all">
                  รหัสอ้างอิง: {refNumber}
                </div>

                <div className="border-t border-b border-[#999ca3]/30 py-3 text-left text-xs space-y-2">
                  <div>
                    <div className="text-xs text-[#999ca3]">จาก</div>
                    <div className="font-medium text-[#000000] text-[13px]">{senderName}</div>
                  </div>
                  <div>
                    <div className="text-xs text-[#999ca3]">ไปยัง</div>
                    <div className="font-semibold text-[#31393b] text-[13px]">{receiverAccount}</div>
                  </div>
                </div>

                <div className="py-3 flex justify-between items-baseline">
                  <span className="text-xs text-[#31393b]">จำนวนเงิน</span>
                  <span className="text-lg font-bold text-[#000000] font-mono tabular-nums">
                    {formatCurrency(amount)}
                  </span>
                </div>

                <div className="bg-[#ffffff] rounded p-2.5 text-xs text-[#31393b] flex items-center justify-center gap-1.5 border border-dashed border-[#999ca3]/50">
                  <QrCode className="w-4 h-4 text-[#31393b]" />
                  <span>สามารถสแกน QR เพื่อตรวจสอบ</span>
                </div>
              </div>
            )}

            {/* Upload Action */}
            <div className="mt-3 w-full">
              <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 border border-dashed border-[#999ca3]/60 rounded-lg text-[13px] font-medium text-[#31393b] hover:bg-[#f8f9fa] hover:border-[#e16236] cursor-pointer transition-colors">
                <Upload className="w-4 h-4 text-[#e16236]" />
                <span>อัพโหลดรูปภาพสลิปจริง</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {/* Form Fields */}
          <div className="space-y-4 text-sm text-[#31393b]">
            <div>
              <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">
                ธนาคารผู้โอน
              </label>
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] text-sm border border-[#999ca3]/55 rounded-lg focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                placeholder="เช่น SCB Easy, K PLUS, Krungthai NEXT"
              />
            </div>

            <div>
              <div className="flex flex-wrap justify-between items-center gap-1 mb-1.5">
                <label className="text-[13px] font-semibold text-[#000000]">ยอดเงินที่โอน (บาท)</label>
                <span className="text-xs text-[#31393b] tabular-nums">
                  ยอดตามใบเสนอราคา: {formatCurrency(totalAmount)}
                </span>
              </div>
              <input
                type="number"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                className={`w-full px-3 py-2 border rounded-lg font-mono text-base font-semibold focus:outline-none tabular-nums ${
                  isMatchedAmount
                    ? 'border-[#31393b] bg-[#f8f9fa] text-[#000000]'
                    : 'border-[#e16236] bg-[#e16236]/5 text-[#000000]'
                }`}
              />
              {isMatchedAmount ? (
                <p className="text-xs text-[#31393b] mt-1.5 flex items-center gap-1 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#31393b]" /> ยอดเงินตรงกับใบเสนอราคา 100%
                </p>
              ) : (
                <p className="text-xs text-[#e16236] mt-1.5 font-medium">
                  ยอดเงินไม่ตรงกับใบเสนอราคา (ส่วนต่าง: {formatCurrency(Math.abs(amount - totalAmount))})
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">วันที่โอน</label>
                <input
                  type="date"
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] text-sm border border-[#999ca3]/55 rounded-lg focus:border-[#e16236] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">เวลาที่โอน</label>
                <input
                  type="time"
                  value={transferTime}
                  onChange={(e) => setTransferTime(e.target.value)}
                  className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] text-sm border border-[#999ca3]/55 rounded-lg focus:border-[#e16236] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">
                รหัสอ้างอิงธุรกรรม (Ref. No.)
              </label>
              <input
                type="text"
                value={refNumber}
                onChange={(e) => setRefNumber(e.target.value)}
                className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg font-mono text-[13px] focus:border-[#e16236] focus:outline-none"
                placeholder="202609164ICXebWabeOG1jOXB"
              />
            </div>

            <div>
              <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">ชื่อผู้โอน</label>
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] text-sm border border-[#999ca3]/55 rounded-lg focus:border-[#e16236] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[13px] font-semibold mb-1.5 text-[#000000]">บันทึกเพิ่มเติม</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:border-[#e16236] focus:outline-none text-[13px] leading-relaxed"
              />
            </div>
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-6 py-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2 text-[13px] text-[#31393b]">
            <FileText className="w-4 h-4 text-[#e16236]" />
            <span>ใบเสนอราคา: <strong className="text-[#000000]">{quotation.quoteNumber}</strong></span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={onClose}
              className="px-4 py-2 border border-[#999ca3]/50 bg-[#ffffff] text-[#31393b] rounded-lg text-[13px] font-medium hover:bg-[#f8f9fa] transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              onClick={handleSave}
              className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              บันทึกสลิป & ยืนยันชำระเงิน
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
