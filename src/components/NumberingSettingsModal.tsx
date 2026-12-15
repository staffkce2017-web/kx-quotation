import React, { useState, useEffect } from 'react';
import {
  NumberingSettings,
  NumberingFormat,
  ResetFrequency,
  loadNumberingSettings,
  saveNumberingSettings,
  getNextQuotationNumber,
  getUpcomingNumbersPreview,
  collectKnownQuotations,
} from '../utils/numberGenerator';
import { Quotation } from '../types';
import { X, Hash, Sparkles, Check, RotateCcw } from 'lucide-react';

interface NumberingSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  quotations: Quotation[];
  onSettingsSaved?: (newSettings: NumberingSettings) => void;
}

export const NumberingSettingsModal: React.FC<NumberingSettingsModalProps> = ({
  isOpen,
  onClose,
  quotations,
  onSettingsSaved,
}) => {
  const [settings, setSettings] = useState<NumberingSettings>(loadNumberingSettings());
  const [savedSuccess, setSavedSuccess] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(loadNumberingSettings());
      setSavedSuccess(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const today = new Date().toISOString().split('T')[0];
  const knownQuotations = collectKnownQuotations(quotations);
  const nextNumber = getNextQuotationNumber(knownQuotations, today, settings);
  const previews = getUpcomingNumbersPreview(5, knownQuotations, today, settings);

  const handleSave = () => {
    saveNumberingSettings(settings);
    setSavedSuccess(true);
    if (onSettingsSaved) {
      onSettingsSaved(settings);
    }
    setTimeout(() => {
      setSavedSuccess(false);
      onClose();
    }, 800);
  };

  const handleResetDefault = () => {
    const defaultSettings: NumberingSettings = {
      prefix: 'KX',
      digits: 3,
      format: 'KX_SLASH',
      resetFrequency: 'monthly',
      startSequence: 1,
    };
    setSettings(defaultSettings);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/60 p-4 backdrop-blur-xs">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl border border-[#999ca3]/40 max-w-lg w-full overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-[#31393b] text-[#ffffff] px-6 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#e16236] text-[#ffffff] flex items-center justify-center font-bold shrink-0">
              <Hash className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg leading-snug">ตั้งค่าการรันเลขที่ใบเสนอราคาอัตโนมัติ</h3>
              <p className="text-xs sm:text-[13px] text-[#ffffff]/75">ระบบ Auto-Running Quotation Number</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-[#ffffff]/70 hover:text-[#ffffff] rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 text-[13px] max-h-[80vh] overflow-y-auto">
          {/* Active Preview Banner */}
          <div className="bg-[#f8f9fa] border border-[#999ca3]/40 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-semibold text-[#31393b] uppercase tracking-wider block">
                  เลขที่ใบเสนอราคาถัดไปที่จะออก (Next Running Number)
                </span>
                <span className="text-2xl font-extrabold font-mono text-[#000000] mt-1 block tabular-nums">
                  {nextNumber}
                </span>
              </div>
              <span className="px-3 py-1 bg-[#e16236] text-[#ffffff] rounded-lg font-bold text-xs flex items-center gap-1.5 shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
                รันอัตโนมัติ
              </span>
            </div>
            <p className="text-xs text-[#31393b] mt-2 leading-relaxed">
              คำนวณจากใบเสนอราคา {quotations.length} รายการที่มีอยู่ในระบบ และวันที่ปัจจุบัน
            </p>
          </div>

          {/* Form Settings */}
          <div className="space-y-4">
            {/* Prefix, Digits & Start Sequence */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                  คำนำหน้า (Prefix)
                </label>
                <input
                  type="text"
                  value={settings.prefix}
                  onChange={(e) => setSettings({ ...settings, prefix: e.target.value.toUpperCase() })}
                  placeholder="KX"
                  className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg font-mono font-bold text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] uppercase"
                />
                <span className="text-xs text-[#999ca3] mt-1 block">
                  เช่น KX, QT, INV
                </span>
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                  จำนวนหลักลำดับเลข
                </label>
                <select
                  value={settings.digits}
                  onChange={(e) => setSettings({ ...settings, digits: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                >
                  <option value={2}>2 หลัก (01, 02...)</option>
                  <option value={3}>3 หลัก (001, 002...) (KX)</option>
                  <option value={4}>4 หลัก (0001, 0002...)</option>
                  <option value={5}>5 หลัก (00001...)</option>
                </select>
                <span className="text-xs text-[#999ca3] mt-1 block">
                  ความยาวเลขลำดับ เช่น 003
                </span>
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                  ลำดับเลขเริ่มต้น (Start)
                </label>
                <input
                  type="number"
                  min={1}
                  max={99999}
                  value={settings.startSequence}
                  onChange={(e) => setSettings({ ...settings, startSequence: Math.max(1, parseInt(e.target.value) || 1) })}
                  className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg font-mono font-bold text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                />
                <span className="text-xs text-[#999ca3] mt-1 block">
                  ค่าเริ่มต้นเมื่อเริ่มรอบใหม่
                </span>
              </div>
            </div>

            {/* Format Pattern */}
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
                รูปแบบโครงสร้างเลขที่เอกสาร (Pattern Format)
              </label>
              <div className="grid grid-cols-1 gap-2">
                {[
                  {
                    value: 'KX_SLASH' as NumberingFormat,
                    label: 'KX / ลำดับ / เดือน / ปี พ.ศ. (มาตรฐานอาคาร KX)',
                    example: `${settings.prefix || 'KX'}/${String(1).padStart(settings.digits, '0')}/09/69`,
                    recommended: true,
                  },
                  {
                    value: 'KX_DASH' as NumberingFormat,
                    label: 'KX-ปีเดือน-ลำดับ (ขีดคั่น)',
                    example: `${settings.prefix || 'KX'}-6909-${String(1).padStart(settings.digits, '0')}`,
                  },
                  {
                    value: 'YEAR_MONTH_RUNNING' as NumberingFormat,
                    label: 'KX / ปี พ.ศ. เต็ม / เดือน / ลำดับ',
                    example: `${settings.prefix || 'KX'}/2569/09/${String(1).padStart(settings.digits, '0')}`,
                  },
                  {
                    value: 'SIMPLE_RUNNING' as NumberingFormat,
                    label: 'KX-ลำดับ (ไม่ระบุเดือนปี)',
                    example: `${settings.prefix || 'KX'}-${String(1).padStart(settings.digits, '0')}`,
                  },
                ].map((item) => (
                  <label
                    key={item.value}
                    className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border cursor-pointer transition-all ${
                      settings.format === item.value
                        ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                        : 'border-[#999ca3]/40 hover:border-[#31393b] bg-[#ffffff]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="radio"
                        name="numbering_format"
                        checked={settings.format === item.value}
                        onChange={() => setSettings({ ...settings, format: item.value })}
                        className="accent-[#e16236]"
                      />
                      <div>
                        <div className="font-semibold text-[13px] text-[#000000] flex flex-wrap items-center gap-1.5">
                          <span>{item.label}</span>
                          {item.recommended && (
                            <span className="text-xs bg-[#e16236] text-[#ffffff] px-2 py-0.5 rounded font-bold">
                              แนะนำ
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono font-bold text-[#31393b] bg-[#f8f9fa] px-2.5 py-1 rounded border border-[#999ca3]/35 text-xs shrink-0">
                      {item.example}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Reset Frequency */}
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
                เงื่อนไขการเริ่มนับ 1 ใหม่ (Sequence Reset Rule)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { value: 'monthly' as ResetFrequency, label: 'รีเซ็ตทุกเดือน', desc: 'ขึ้นเดือนใหม่เริ่ม 001' },
                  { value: 'yearly' as ResetFrequency, label: 'รีเซ็ตทุกปี', desc: 'ขึ้นปีใหม่เริ่ม 001' },
                  { value: 'continuous' as ResetFrequency, label: 'รันต่อเนื่อง', desc: 'รันยาวไม่รีเซ็ต' },
                ].map((freq) => (
                  <button
                    key={freq.value}
                    type="button"
                    onClick={() => setSettings({ ...settings, resetFrequency: freq.value })}
                    className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                      settings.resetFrequency === freq.value
                        ? 'border-[#31393b] bg-[#31393b] text-[#ffffff] shadow-xs'
                        : 'border-[#999ca3]/40 hover:border-[#31393b] bg-[#ffffff] text-[#31393b]'
                    }`}
                  >
                    <div className="font-bold text-[13px]">{freq.label}</div>
                    <div className={`text-xs mt-0.5 ${settings.resetFrequency === freq.value ? 'text-[#ffffff]/75' : 'text-[#999ca3]'}`}>
                      {freq.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Upcoming Previews */}
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
                ตัวอย่างลำดับ 5 เลขที่ถัดไป:
              </label>
              <div className="flex flex-wrap gap-2">
                {previews.map((item, idx) => (
                  <span
                    key={idx}
                    className="font-mono text-xs px-3 py-1 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md text-[#000000] font-semibold tabular-nums"
                  >
                    #{idx + 1}: {item}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="bg-[#f8f9fa] px-6 py-4 border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleResetDefault}
            className="text-[#31393b] hover:text-[#000000] text-[13px] flex items-center gap-1.5 font-medium cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            คืนค่าเริ่มต้น KX
          </button>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-[#ffffff] border border-[#999ca3]/50 hover:bg-[#f8f9fa] text-[#31393b] rounded-lg text-[13px] font-semibold transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              className={`px-5 py-2 rounded-lg text-[13px] font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer ${
                savedSuccess
                  ? 'bg-[#31393b] text-[#ffffff]'
                  : 'bg-[#e16236] hover:bg-[#c95128] text-[#ffffff]'
              }`}
            >
              {savedSuccess ? (
                <>
                  <Check className="w-4 h-4 text-[#e16236]" />
                  บันทึกเรียบร้อย
                </>
              ) : (
                'บันทึกการตั้งค่า'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
