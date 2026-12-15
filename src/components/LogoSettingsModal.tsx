import React, { useState, useRef } from 'react';
import {
  X,
  Upload,
  RotateCcw,
  Check,
  Image as ImageIcon,
  Sparkles,
  AlertCircle,
  Loader2,
  Trash2,
} from 'lucide-react';
import { useAppLogo, KXLogoStyle, compressImageFile } from '../utils/logoManager';
import { KXMark, KXLogo } from './KXLogo';

interface LogoSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const LogoSettingsModal: React.FC<LogoSettingsModalProps> = ({ isOpen, onClose }) => {
  const { logoUrl, logoStyle, updateLogo } = useAppLogo();
  const [selectedStyle, setSelectedStyle] = useState<KXLogoStyle>(logoStyle);
  const [customImage, setCustomImage] = useState<string | null>(logoUrl);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const [fileName, setFileName] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const processFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setErrorMessage('กรุณาเลือกไฟล์ที่เป็นรูปภาพ (PNG, JPG, SVG, WebP)');
      return;
    }

    setErrorMessage('');
    setIsProcessing(true);
    setFileName(file.name);

    try {
      // Compress and scale using canvas to prevent LocalStorage quota errors
      const compressedDataUrl = await compressImageFile(file, 800, 260);
      setCustomImage(compressedDataUrl);
      setSelectedStyle('custom_image');
    } catch (err: any) {
      console.error('Failed to process image:', err);
      setErrorMessage('เกิดข้อผิดพลาดในการอ่านไฟล์รูปภาพ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await processFile(file);
    }
    // Reset file input value so selecting the same file triggers again
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await processFile(file);
    }
  };

  const handleSave = () => {
    if (selectedStyle === 'custom_image') {
      if (customImage) {
        updateLogo(customImage, 'custom_image');
      } else {
        setErrorMessage('กรุณาเลือกไฟล์รูปภาพก่อนบันทึก หรือเลือกรูปแบบโลโก้ทางการ');
        return;
      }
    } else {
      updateLogo(null, selectedStyle);
    }
    onClose();
  };

  const handleResetToDefault = () => {
    setCustomImage(null);
    setFileName('');
    setSelectedStyle('orange_modern');
    updateLogo(null, 'orange_modern');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#000000]/60 p-4 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-[#999ca3]/40 animate-in zoom-in-95 duration-150 flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 bg-[#e16236] text-[#ffffff] rounded-lg shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-[#ffffff] text-base sm:text-lg leading-snug">
                ตั้งค่าและเปลี่ยนรูปโลโก้ (Brand Logo)
              </h3>
              <p className="text-xs sm:text-[13px] text-[#ffffff]/75">
                เลือกรูปแบบโลโก้ KX หรืออัปโหลดไฟล์ภาพขององค์กร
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

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {/* Live Preview Card */}
          <div className="bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35 text-center">
            <span className="text-xs font-bold uppercase tracking-wider text-[#31393b] block mb-2.5">
              ตัวอย่างการแสดงผลจริง (Preview)
            </span>
            <div className="flex items-center justify-center p-4 bg-[#ffffff] rounded-lg shadow-2xs border border-[#999ca3]/35 min-h-[84px]">
              {selectedStyle === 'custom_image' && customImage ? (
                <div className="flex items-center justify-center py-1">
                  <img
                    src={customImage}
                    alt="Custom Uploaded Logo"
                    className="max-h-14 max-w-[260px] object-contain"
                  />
                </div>
              ) : (
                <KXLogo size="md" textColor="dark" />
              )}
            </div>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div className="p-3.5 bg-[#e16236]/10 border border-[#e16236]/40 rounded-xl text-[13px] text-[#000000] flex items-start gap-2 animate-in fade-in">
              <AlertCircle className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Options */}
          <div className="space-y-3">
            <span className="text-[13px] font-bold text-[#31393b] block">
              เลือกรูปแบบโลโก้:
            </span>

            {/* Option 1: Official KX (<X) */}
            <label
              onClick={() => {
                setSelectedStyle('orange_modern');
                setErrorMessage('');
              }}
              className={`flex items-center justify-between gap-3 p-4 rounded-xl border cursor-pointer transition-all ${
                selectedStyle === 'orange_modern'
                  ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                  : 'border-[#999ca3]/40 hover:border-[#31393b] bg-[#ffffff]'
              }`}
            >
              <div className="flex items-center gap-3">
                <KXMark size="sm" />
                <div>
                  <div className="text-sm font-bold text-[#000000]">
                    โลโก้ทางการ Knowledge Xchange (&lt;X)
                  </div>
                  <div className="text-xs text-[#31393b] mt-0.5 leading-relaxed">
                    สัญลักษณ์ &lt;X และ KX · Innovation Ecosystem ตามมาตรฐานองค์กร
                  </div>
                </div>
              </div>
              {selectedStyle === 'orange_modern' && (
                <div className="w-6 h-6 rounded-full bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5" />
                </div>
              )}
            </label>

            {/* Option 2: Monochrome Minimalist */}
            <label
              onClick={() => {
                setSelectedStyle('monochrome_dark');
                setErrorMessage('');
              }}
              className={`flex items-center justify-between gap-3 p-4 rounded-xl border cursor-pointer transition-all ${
                selectedStyle === 'monochrome_dark'
                  ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                  : 'border-[#999ca3]/40 hover:border-[#31393b] bg-[#ffffff]'
              }`}
            >
              <div className="flex items-center gap-3">
                <KXMark size="sm" textColor="dark" />
                <div>
                  <div className="text-sm font-bold text-[#000000]">
                    โลโก้ KX มินิมอล (Monochrome)
                  </div>
                  <div className="text-xs text-[#31393b] mt-0.5 leading-relaxed">
                    โทนสีขาว-ดำ สุภาพ เรียบหรู
                  </div>
                </div>
              </div>
              {selectedStyle === 'monochrome_dark' && (
                <div className="w-6 h-6 rounded-full bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
                  <Check className="w-3.5 h-3.5" />
                </div>
              )}
            </label>

            {/* Option 3: Custom Upload */}
            <div
              className={`p-4 rounded-xl border transition-all ${
                selectedStyle === 'custom_image'
                  ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236]'
                  : 'border-[#999ca3]/40 hover:border-[#31393b] bg-[#ffffff]'
              }`}
            >
              <div
                className="flex items-center justify-between gap-3 cursor-pointer"
                onClick={() => {
                  setSelectedStyle('custom_image');
                  setErrorMessage('');
                }}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-[#f8f9fa] border border-[#999ca3]/40 text-[#31393b] flex items-center justify-center shrink-0">
                    <ImageIcon className="w-5 h-5 text-[#e16236]" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#000000]">
                      อัปโหลดรูปภาพโลโก้ของคุณเอง (Upload Custom Logo)
                    </div>
                    <div className="text-xs text-[#31393b] mt-0.5 leading-relaxed">
                      รองรับไฟล์ PNG โปร่งใส, JPG, SVG, WebP
                    </div>
                  </div>
                </div>
                {selectedStyle === 'custom_image' && (
                  <div className="w-6 h-6 rounded-full bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
                    <Check className="w-3.5 h-3.5" />
                  </div>
                )}
              </div>

              {/* Upload Drag & Drop Area */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleDrop}
                className={`mt-3.5 p-4 border-2 border-dashed rounded-xl transition-colors text-center ${
                  isDragOver
                    ? 'border-[#e16236] bg-[#e16236]/8'
                    : 'border-[#999ca3]/50 bg-[#ffffff] hover:border-[#31393b]'
                }`}
              >
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileChange}
                  onClick={(e) => ((e.target as HTMLInputElement).value = '')}
                  accept="image/png,image/jpeg,image/jpg,image/webp,image/svg+xml"
                  className="hidden"
                />

                {isProcessing ? (
                  <div className="py-2.5 flex items-center justify-center gap-2 text-[13px] text-[#31393b]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#e16236]" />
                    <span>กำลังประมวลผลและปรับขนาดรูปภาพ...</span>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2.5">
                    <div className="flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-4 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-2 cursor-pointer shadow-xs transition-colors whitespace-nowrap"
                      >
                        <Upload className="w-4 h-4 text-[#e16236] shrink-0" />
                        <span>เลือกไฟล์รูปภาพจากเครื่อง...</span>
                      </button>

                      {customImage && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomImage(null);
                            setFileName('');
                            setSelectedStyle('orange_modern');
                          }}
                          className="px-3.5 py-2.5 text-[13px] text-[#e16236] hover:bg-[#e16236]/10 rounded-lg font-semibold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" />
                          <span>ลบรูปที่อัปโหลด</span>
                        </button>
                      )}
                    </div>

                    <p className="text-xs text-[#31393b]/80">
                      {fileName ? (
                        <span className="text-[#000000] font-semibold">ไฟล์ที่เลือก: {fileName}</span>
                      ) : (
                        'หรือลากไฟล์ภาพมาวางที่นี่ (Drag & Drop)'
                      )}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={handleResetToDefault}
            className="text-[13px] font-medium text-[#31393b] hover:text-[#000000] flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-4 h-4 shrink-0" />
            <span>คืนค่าเริ่มต้น</span>
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 text-[13px] font-semibold text-[#31393b] hover:text-[#000000] hover:bg-[#999ca3]/15 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              ยกเลิก
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isProcessing}
              className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-50 text-[#ffffff] rounded-lg text-[13px] font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span>บันทึกการเปลี่ยนแปลง</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
