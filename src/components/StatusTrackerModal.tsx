import React, { useState, useRef, useEffect } from 'react';
import { Quotation, QuotationStatus, StatusAttachment } from '../types';
import { useAuth } from '../context/AuthContext';
import {
  X,
  CheckCircle2,
  Clock,
  Send,
  FileCheck,
  Receipt,
  XCircle,
  User,
  Calendar,
  MessageSquare,
  Paperclip,
  Link2,
  ExternalLink,
  Download,
  Trash2,
  Eye,
  FileText,
  Image as ImageIcon,
  FileSpreadsheet,
  AlertCircle,
  Loader2,
} from 'lucide-react';

interface StatusTrackerModalProps {
  quotation: Quotation;
  isOpen: boolean;
  onClose: () => void;
  onUpdateStatus: (
    newStatus: QuotationStatus,
    note: string,
    updatedBy: string,
    attachments?: StatusAttachment[]
  ) => Promise<void> | void;
  onAddAttachmentToLog?: (logId: string, attachment: StatusAttachment) => Promise<void> | void;
  onOpenSlipModal: () => void;
}

const STATUS_DEFINITIONS: {
  status: QuotationStatus;
  label: string;
  subtext: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
}[] = [
  {
    status: 'DRAFT',
    label: 'ร่างเอกสาร (Draft)',
    subtext: 'อยู่ระหว่างจัดทำข้อมูลและตรวจทาน',
    icon: Clock,
    color: 'slate',
  },
  {
    status: 'SENT',
    label: 'ส่งใบเสนอราคาแล้ว (Sent)',
    subtext: 'ส่งให้ลูกค้าทางอีเมลหรือช่องทางติดต่อแล้ว',
    icon: Send,
    color: 'blue',
  },
  {
    status: 'CONFIRMED',
    label: 'ลูกค้าลงนามยืนยันแล้ว (Confirmed)',
    subtext: 'ลูกค้าเซ็นรับบริการและยืนยันจองห้อง',
    icon: FileCheck,
    color: 'indigo',
  },
  {
    status: 'PAID',
    label: 'ชำระเงินแล้ว (Paid)',
    subtext: 'ตรวจสอบยอดเงินและสลิปการโอนเรียบร้อย',
    icon: Receipt,
    color: 'emerald',
  },
  {
    status: 'COMPLETED',
    label: 'งานเสร็จสิ้น (Completed)',
    subtext: 'จัดงานสัมมนาเรียบร้อย ปิดจ๊อบ',
    icon: CheckCircle2,
    color: 'teal',
  },
  {
    status: 'CANCELLED',
    label: 'ยกเลิก (Cancelled)',
    subtext: 'ลูกค้ายกเลิกหรือไม่ชำระตามกำหนด',
    icon: XCircle,
    color: 'rose',
  },
];

const formatFileSize = (bytes?: number) => {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const getFileIcon = (att: StatusAttachment) => {
  if (att.type === 'link') {
    return <Link2 className="w-4 h-4 text-[#e16236]" />;
  }
  const mime = att.mimeType?.toLowerCase() || '';
  const name = att.name.toLowerCase();
  if (mime.startsWith('image/') || name.match(/\.(png|jpg|jpeg|webp|gif|svg)$/)) {
    return <ImageIcon className="w-4 h-4 text-[#31393b]" />;
  }
  if (mime.includes('pdf') || name.endsWith('.pdf')) {
    return <FileText className="w-4 h-4 text-[#e16236]" />;
  }
  if (name.match(/\.(xls|xlsx|csv)$/)) {
    return <FileSpreadsheet className="w-4 h-4 text-[#31393b]" />;
  }
  return <FileCheck className="w-4 h-4 text-[#31393b]" />;
};

export const StatusTrackerModal: React.FC<StatusTrackerModalProps> = ({
  quotation,
  isOpen,
  onClose,
  onUpdateStatus,
  onAddAttachmentToLog,
  onOpenSlipModal,
}) => {
  const { userProfile } = useAuth();
  const [selectedStatus, setSelectedStatus] = useState<QuotationStatus>(quotation.status);
  const [note, setNote] = useState('');
  const [updatedBy, setUpdatedBy] = useState(() => userProfile?.displayName || 'พจนา (ฝ่ายขาย)');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Attachments State for the new status update form
  const [attachments, setAttachments] = useState<StatusAttachment[]>([]);
  const [isAddingLink, setIsAddingLink] = useState(false);
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Quick attach to existing log
  const [activeLogAttachId, setActiveLogAttachId] = useState<string | null>(null);
  const [logLinkName, setLogLinkName] = useState('');
  const [logLinkUrl, setLogLinkUrl] = useState('');
  const [isLogAddingLink, setIsLogAddingLink] = useState(false);
  const logFileInputRef = useRef<HTMLInputElement>(null);

  // Full-size Preview Image Lightbox
  const [previewImage, setPreviewImage] = useState<{ url: string; name: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedStatus(quotation.status);
    setNote('');
    setAttachments([]);
    setIsAddingLink(false);
    setLinkName('');
    setLinkUrl('');
    setSubmitError(null);
    setIsSubmitting(false);
    setUpdatedBy((prev) => prev.trim() || userProfile?.displayName || 'พจนา (ฝ่ายขาย)');
  }, [isOpen, quotation.id, quotation.status, userProfile?.displayName]);

  if (!isOpen) return null;

  const statusLogsList = Array.isArray(quotation.statusLogs) ? quotation.statusLogs : [];
  const currentStatusIndex = STATUS_DEFINITIONS.findIndex((s) => s.status === quotation.status);

  // File Upload Handler for new update form
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    Array.from(files).forEach((file: File) => {
      if (file.size > 15 * 1024 * 1024) {
        alert(`ไฟล์ "${file.name}" มีขนาดเกิน 15 MB กรุณาเลือกไฟล์ที่ขนาดเล็กกว่านี้`);
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        const newAttachment: StatusAttachment = {
          id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: file.name,
          url: reader.result as string,
          type: 'file',
          size: file.size,
          mimeType: file.type,
          uploadedAt: new Date().toISOString(),
        };
        setAttachments((prev) => [...prev, newAttachment]);
      };
      reader.readAsDataURL(file);
    });

    // Reset file input
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  // Add Link Handler for new update form
  const handleAddLink = () => {
    if (!linkUrl.trim()) return;

    let formattedUrl = linkUrl.trim();
    if (!/^https?:\/\//i.test(formattedUrl)) {
      formattedUrl = `https://${formattedUrl}`;
    }

    const newLink: StatusAttachment = {
      id: `link-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      name: linkName.trim() || formattedUrl,
      url: formattedUrl,
      type: 'link',
      uploadedAt: new Date().toISOString(),
    };

    setAttachments((prev) => [...prev, newLink]);
    setLinkName('');
    setLinkUrl('');
    setIsAddingLink(false);
  };

  // Quick File Upload to an existing history log
  const handleLogFileChange = (logId: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !onAddAttachmentToLog) return;

    Array.from(files).forEach((file: File) => {
      if (file.size > 15 * 1024 * 1024) {
        alert(`ไฟล์ "${file.name}" มีขนาดเกิน 15 MB`);
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        const newAttachment: StatusAttachment = {
          id: `att-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          name: file.name,
          url: reader.result as string,
          type: 'file',
          size: file.size,
          mimeType: file.type,
          uploadedAt: new Date().toISOString(),
        };
        onAddAttachmentToLog(logId, newAttachment);
      };
      reader.readAsDataURL(file);
    });

    if (logFileInputRef.current) logFileInputRef.current.value = '';
  };

  // Quick Link addition to an existing history log
  const handleAddLinkToLog = (logId: string) => {
    if (!logLinkUrl.trim() || !onAddAttachmentToLog) return;

    let formattedUrl = logLinkUrl.trim();
    if (!/^https?:\/\//i.test(formattedUrl)) {
      formattedUrl = `https://${formattedUrl}`;
    }

    const newLink: StatusAttachment = {
      id: `link-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      name: logLinkName.trim() || formattedUrl,
      url: formattedUrl,
      type: 'link',
      uploadedAt: new Date().toISOString(),
    };

    onAddAttachmentToLog(logId, newLink);
    setLogLinkName('');
    setLogLinkUrl('');
    setIsLogAddingLink(false);
    setActiveLogAttachId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const resolvedUpdatedBy = updatedBy.trim() || userProfile?.displayName || 'เจ้าหน้าที่ KX';
    const currentAttachments = attachments.length > 0 ? [...attachments] : undefined;
    const shouldPromptSlip = selectedStatus === 'PAID' && !quotation.paymentSlip;

    setSubmitError(null);
    setIsSubmitting(true);

    try {
      await Promise.resolve(
        onUpdateStatus(selectedStatus, note.trim(), resolvedUpdatedBy, currentAttachments)
      );
      setAttachments([]);
      setNote('');
      onClose();
      if (shouldPromptSlip) {
        onOpenSlipModal();
      }
    } catch (err) {
      console.error('Status update submit error:', err);
      setSubmitError('ไม่สามารถบันทึกการเปลี่ยนแปลงสถานะได้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-[#000000]/60 p-4 backdrop-blur-xs">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl max-w-2xl w-full overflow-hidden border border-[#999ca3]/40 flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff] shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-mono font-bold bg-[#e16236] text-[#ffffff] px-2.5 py-0.5 rounded shrink-0">
                {quotation.quoteNumber}
              </span>
              <h3 className="font-bold text-[#ffffff] text-base sm:text-lg leading-snug">
                อัพเดทและติดตามสถานะของงาน
              </h3>
            </div>
            <p className="text-xs sm:text-[13px] text-[#ffffff]/75 mt-1 truncate">
              {quotation.jobTitle} • {quotation.customer.name}
            </p>
          </div>
          <button
            onClick={onClose}
            className="text-[#999ca3] hover:text-[#ffffff] p-2 rounded-lg hover:bg-[#ffffff]/10 transition-colors cursor-pointer shrink-0"
            title="ปิดหน้าต่าง"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Visual Step Progress Bar */}
          <div>
            <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#31393b] mb-3">
              ขั้นตอนสถานะปัจจุบัน (Status Pipeline)
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 relative">
              {STATUS_DEFINITIONS.filter((s) => s.status !== 'CANCELLED').map((step, idx) => {
                const isPassed = currentStatusIndex >= idx && quotation.status !== 'CANCELLED';
                const isCurrent = quotation.status === step.status;
                const IconComponent = step.icon;

                return (
                  <div
                    key={step.status}
                    className={`flex flex-col items-center text-center p-2.5 rounded-lg border transition-all ${
                      isCurrent
                        ? 'border-[#e16236] bg-[#31393b] text-[#ffffff] shadow-xs'
                        : isPassed
                        ? 'border-[#31393b]/30 bg-[#f8f9fa] text-[#000000]'
                        : 'border-[#999ca3]/30 bg-[#ffffff] text-[#999ca3]'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center mb-1.5 text-xs font-bold ${
                        isCurrent
                          ? 'bg-[#e16236] text-[#ffffff]'
                          : isPassed
                          ? 'bg-[#31393b] text-[#ffffff]'
                          : 'bg-[#f8f9fa] text-[#999ca3] border border-[#999ca3]/30'
                      }`}
                    >
                      <IconComponent className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-semibold leading-tight line-clamp-1">
                      {step.label.split(' ')[0]}
                    </span>
                    <span className={`text-xs mt-0.5 leading-none ${isCurrent ? 'text-[#ffffff]/80' : 'text-[#999ca3]'}`}>
                      {step.status}
                    </span>
                  </div>
                );
              })}
            </div>
            {quotation.status === 'CANCELLED' && (
              <div className="mt-2.5 p-3 rounded-lg bg-[#f8f9fa] border border-[#e16236]/50 text-[#000000] text-[13px] flex items-center gap-2">
                <XCircle className="w-4 h-4 shrink-0 text-[#e16236]" />
                <span>งานนี้ถูกทำเครื่องหมายว่ายกเลิก (Cancelled)</span>
              </div>
            )}
          </div>

          {/* Form to Update Status */}
          <form onSubmit={handleSubmit} className="bg-[#f8f9fa] rounded-xl p-4 sm:p-5 border border-[#999ca3]/35 space-y-4">
            <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#31393b] flex flex-wrap items-center gap-1.5">
              <span>เปลี่ยนสถานะใหม่</span>
              <span className="text-[#999ca3] font-normal">| เลือกสถานะและแนบหลักฐาน</span>
            </h4>

            {/* Status Options Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {STATUS_DEFINITIONS.map((def) => {
                const Icon = def.icon;
                const isSelected = selectedStatus === def.status;
                return (
                  <button
                    type="button"
                    key={def.status}
                    onClick={() => setSelectedStatus(def.status)}
                    className={`flex items-start gap-2.5 p-3 rounded-lg text-left border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#e16236] bg-[#e16236]/5 ring-1 ring-[#e16236] shadow-2xs'
                        : 'border-[#999ca3]/35 bg-[#ffffff] hover:border-[#31393b] text-[#31393b]'
                    }`}
                  >
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected ? 'bg-[#e16236] text-[#ffffff]' : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/30'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[13px] font-semibold text-[#000000] leading-snug">{def.label}</div>
                      <div className="text-xs text-[#31393b]/80 leading-snug mt-0.5">
                        {def.subtext}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedStatus === 'PAID' && (
              <div className="p-3.5 bg-[#ffffff] border border-[#e16236]/40 rounded-lg flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#000000]">
                <div className="flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-[#e16236] shrink-0" />
                  <span>
                    {quotation.paymentSlip
                      ? 'มีสลิปหลักฐานแนบอยู่แล้ว'
                      : 'ยังไม่มีสลิปแนบ ต้องการแนบสลิปการโอนเงินด้วยหรือไม่?'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onOpenSlipModal}
                  className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-xs font-semibold transition-colors shrink-0 cursor-pointer whitespace-nowrap"
                >
                  {quotation.paymentSlip ? 'ดูสลิปที่แนบ' : 'แนบสลิปเลย'}
                </button>
              </div>
            )}

            {/* Note & Updated By Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                  ผู้บันทึกการอัพเดท
                </label>
                <input
                  type="text"
                  value={updatedBy}
                  onChange={(e) => setUpdatedBy(e.target.value)}
                  placeholder={userProfile?.displayName || 'เจ้าหน้าที่ KX'}
                  className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-lg bg-[#ffffff] text-[#000000] text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                />
              </div>

              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                  บันทึกเหตุผล / หมายเหตุ
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="เช่น ลูกค้าส่งเอกสารคอนเฟิร์มแล้ว, แจ้งเลื่อนเวลา"
                  className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-lg bg-[#ffffff] text-[#000000] text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                />
              </div>
            </div>

            {/* Attach Files & Links Section */}
            <div className="pt-3 border-t border-[#999ca3]/30 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#000000]">
                  <Paperclip className="w-4 h-4 text-[#e16236]" />
                  <span>แนบไฟล์เอกสารหรือลิ้งค์ที่เกี่ยวข้อง (Attachments & Links)</span>
                  {attachments.length > 0 && (
                    <span className="bg-[#e16236]/10 text-[#e16236] text-xs px-2 py-0.5 rounded-full font-bold tabular-nums">
                      {attachments.length}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {/* File Upload Button */}
                  <input
                    type="file"
                    multiple
                    ref={fileInputRef}
                    onChange={handleFileChange}
                    accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                  >
                    <Paperclip className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>+ แนบไฟล์</span>
                  </button>

                  {/* Add Link Button */}
                  <button
                    type="button"
                    onClick={() => setIsAddingLink(!isAddingLink)}
                    className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5 text-[#e16236]" />
                    <span>+ แนบลิ้งค์</span>
                  </button>
                </div>
              </div>

              {/* Add Link Input Box */}
              {isAddingLink && (
                <div className="p-3 bg-[#ffffff] border border-[#999ca3]/45 rounded-lg space-y-2.5 text-[13px]">
                  <div className="font-semibold text-[#31393b] text-xs flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-[#e16236]" />
                    <span>กรอกข้อมูลลิ้งค์ (Google Drive, Dropbox, ERP, Email ฯลฯ)</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={linkName}
                      onChange={(e) => setLinkName(e.target.value)}
                      placeholder="ชื่อกำกับ (เช่น ใบเสนอราคาเซ็นแล้ว หรือ PO ลูกค้า)..."
                      className="sm:col-span-5 px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236]"
                    />
                    <input
                      type="url"
                      value={linkUrl}
                      onChange={(e) => setLinkUrl(e.target.value)}
                      placeholder="https://drive.google.com/..."
                      className="sm:col-span-4 px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236]"
                    />
                    <div className="sm:col-span-3 flex gap-1.5">
                      <button
                        type="button"
                        onClick={handleAddLink}
                        disabled={!linkUrl.trim()}
                        className="flex-1 px-2.5 py-1.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-50 text-[#ffffff] rounded text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                      >
                        เพิ่ม
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsAddingLink(false)}
                        className="px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/50 text-[#31393b] rounded text-xs cursor-pointer whitespace-nowrap"
                      >
                        ยกเลิก
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* List of Attached Items in current update form */}
              {attachments.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {attachments.map((att, idx) => {
                    const isImg = att.type === 'file' && (att.mimeType?.startsWith('image/') || att.name.match(/\.(png|jpg|jpeg|webp)$/i));
                    return (
                      <div
                        key={att.id || idx}
                        className="flex items-center justify-between p-2.5 bg-[#ffffff] border border-[#999ca3]/35 rounded-lg shadow-2xs text-[13px] gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isImg ? (
                            <img
                              src={att.url}
                              alt={att.name}
                              className="w-8 h-8 rounded object-cover border border-[#999ca3]/30 shrink-0 cursor-pointer"
                              onClick={() => setPreviewImage({ url: att.url, name: att.name })}
                              title="คลิกดูภาพขยาย"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded bg-[#f8f9fa] border border-[#999ca3]/25 flex items-center justify-center shrink-0">
                              {getFileIcon(att)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-medium text-[#000000] truncate text-[13px]" title={att.name}>
                              {att.name}
                            </p>
                            <p className="text-xs text-[#999ca3]">
                              {att.type === 'file' ? formatFileSize(att.size) : 'เว็บลิ้งค์'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {att.type === 'link' ? (
                            <a
                              href={att.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1.5 text-[#e16236] hover:bg-[#e16236]/10 rounded"
                              title="เปิดทดสอบลิ้งค์"
                            >
                              <ExternalLink className="w-4 h-4" />
                            </a>
                          ) : isImg ? (
                            <button
                              type="button"
                              onClick={() => setPreviewImage({ url: att.url, name: att.name })}
                              className="p-1.5 text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa] rounded cursor-pointer"
                              title="ดูพรีวิว"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-1.5 text-[#999ca3] hover:text-[#e16236] hover:bg-[#e16236]/10 rounded cursor-pointer"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-[#999ca3] italic">
                  ยังไม่มีไฟล์หรือลิ้งค์แนบ (สามารถคลิกปุ่ม "+ แนบไฟล์" หรือ "+ แนบลิ้งค์" ด้านบนเพื่อแนบหลักฐาน)
                </div>
              )}
            </div>

            {submitError && (
              <div className="p-3 bg-[#ffffff] border border-[#e16236] rounded-lg text-[13px] text-[#e16236] flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-[#e16236] shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-60 text-[#ffffff] rounded-lg text-sm font-bold shadow-xs flex items-center gap-2 transition-colors cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>กำลังบันทึกสถานะ...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>บันทึกการเปลี่ยนแปลงสถานะ</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Timeline History of Status Logs */}
          <div>
            <h4 className="text-[13px] font-bold uppercase tracking-wider text-[#31393b] mb-3 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-[#e16236]" />
              <span>ประวัติการอัพเดทสถานะ (Status History Log)</span>
              <span className="text-[#999ca3] font-normal">({statusLogsList.length} รายการ)</span>
            </h4>

            {/* Hidden file input for quick log attachment */}
            <input
              type="file"
              multiple
              ref={logFileInputRef}
              onChange={(e) => {
                if (activeLogAttachId) {
                  handleLogFileChange(activeLogAttachId, e);
                }
              }}
              accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.csv,.txt"
              className="hidden"
            />

            <div className="space-y-3.5 relative pl-4 border-l-2 border-[#999ca3]/35 ml-2">
              {statusLogsList.slice().reverse().map((log) => {
                const logDef = STATUS_DEFINITIONS.find((s) => s.status === log.status);
                const hasAttachments = log.attachments && log.attachments.length > 0;
                const isQuickAttaching = activeLogAttachId === log.id;

                return (
                  <div key={log.id} className="relative group">
                    {/* Dot on line */}
                    <div className="absolute -left-[23px] top-1.5 w-3.5 h-3.5 rounded-full bg-[#ffffff] border-2 border-[#31393b] flex items-center justify-center">
                      <div className={`w-1.5 h-1.5 rounded-full ${log.status === 'PAID' || log.status === 'CONFIRMED' ? 'bg-[#e16236]' : 'bg-[#31393b]'}`}></div>
                    </div>

                    <div className="bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs hover:border-[#31393b]/50 transition-colors space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full ${
                            log.status === 'PAID' || log.status === 'COMPLETED' || log.status === 'CONFIRMED'
                              ? 'bg-[#e16236]'
                              : log.status === 'CANCELLED'
                              ? 'bg-[#999ca3]'
                              : 'bg-[#31393b]'
                          }`}></span>
                          <span className="text-[13px] font-bold text-[#000000]">
                            {logDef?.label.split(' ')[0] || log.status}
                          </span>
                          <span className="text-xs text-[#999ca3] font-mono">
                            ({log.status})
                          </span>
                        </div>
                        <div className="text-xs text-[#999ca3] flex items-center gap-1 tabular-nums">
                          <Calendar className="w-3.5 h-3.5" />
                          <span>{new Date(log.timestamp).toLocaleString('th-TH')}</span>
                        </div>
                      </div>

                      {log.note && (
                        <p className="text-[13px] text-[#31393b] bg-[#f8f9fa] p-2.5 rounded-lg border border-[#999ca3]/25 leading-relaxed">
                          {log.note}
                        </p>
                      )}

                      {/* Display Attachments & Links in Log */}
                      {hasAttachments && (
                        <div className="pt-1.5 space-y-2">
                          <div className="text-xs font-semibold text-[#31393b] flex items-center gap-1.5">
                            <Paperclip className="w-3.5 h-3.5 text-[#e16236]" />
                            <span>เอกสารและลิ้งค์แนบ ({log.attachments!.length}):</span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {log.attachments!.map((att) => {
                              const isImg = att.type === 'file' && (att.mimeType?.startsWith('image/') || att.name.match(/\.(png|jpg|jpeg|webp)$/i));
                              return (
                                <div
                                  key={att.id}
                                  className="flex items-center justify-between p-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/30 rounded-lg text-[13px] transition-colors gap-2"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {isImg ? (
                                      <img
                                        src={att.url}
                                        alt={att.name}
                                        className="w-8 h-8 rounded object-cover border border-[#999ca3]/30 shrink-0 cursor-pointer"
                                        onClick={() => setPreviewImage({ url: att.url, name: att.name })}
                                        title="คลิกดูภาพขยาย"
                                      />
                                    ) : (
                                      <div className="w-8 h-8 rounded bg-[#ffffff] border border-[#999ca3]/30 flex items-center justify-center shrink-0">
                                        {getFileIcon(att)}
                                      </div>
                                    )}
                                    <div className="min-w-0">
                                      <p className="font-semibold text-[#000000] text-xs truncate" title={att.name}>
                                        {att.name}
                                      </p>
                                      <p className="text-xs text-[#999ca3]">
                                        {att.type === 'file' ? formatFileSize(att.size) : 'เว็บลิ้งค์'}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0 ml-1">
                                    {att.type === 'link' ? (
                                      <a
                                        href={att.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2 py-1 bg-[#e16236]/10 text-[#e16236] hover:bg-[#e16236] hover:text-[#ffffff] rounded text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                                        title="เปิดลิ้งค์ในแท็บใหม่"
                                      >
                                        <span>เปิด</span>
                                        <ExternalLink className="w-3.5 h-3.5" />
                                      </a>
                                    ) : (
                                      <>
                                        {isImg && (
                                          <button
                                            type="button"
                                            onClick={() => setPreviewImage({ url: att.url, name: att.name })}
                                            className="p-1.5 text-[#31393b] hover:text-[#000000] rounded cursor-pointer"
                                            title="ดูภาพ"
                                          >
                                            <Eye className="w-4 h-4" />
                                          </button>
                                        )}
                                        <a
                                          href={att.url}
                                          download={att.name}
                                          className="px-2 py-1 bg-[#ffffff] hover:bg-[#31393b] text-[#31393b] hover:text-[#ffffff] border border-[#999ca3]/40 rounded text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap"
                                          title="ดาวน์โหลดไฟล์"
                                        >
                                          <Download className="w-3.5 h-3.5" />
                                          <span>ดาวน์โหลด</span>
                                        </a>
                                      </>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Quick Add attachment/link to this history log */}
                      {onAddAttachmentToLog && (
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-1.5 text-[#999ca3]">
                            <User className="w-3.5 h-3.5" />
                            <span>บันทึกโดย: <strong className="text-[#31393b]">{log.updatedBy}</strong></span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveLogAttachId(log.id);
                                logFileInputRef.current?.click();
                              }}
                              className="text-[#31393b] hover:text-[#000000] px-2 py-1 rounded hover:bg-[#f8f9fa] transition-colors flex items-center gap-1 cursor-pointer"
                              title="แนบไฟล์เพิ่มในบันทึกนี้"
                            >
                              <Paperclip className="w-3.5 h-3.5 text-[#999ca3]" />
                              <span>แนบไฟล์เพิ่ม</span>
                            </button>
                            <span className="text-[#999ca3]/50">|</span>
                            <button
                              type="button"
                              onClick={() => {
                                if (activeLogAttachId === log.id && isLogAddingLink) {
                                  setIsLogAddingLink(false);
                                  setActiveLogAttachId(null);
                                } else {
                                  setActiveLogAttachId(log.id);
                                  setIsLogAddingLink(true);
                                }
                              }}
                              className="text-[#e16236] hover:text-[#c95128] px-2 py-1 rounded hover:bg-[#e16236]/10 transition-colors flex items-center gap-1 cursor-pointer"
                              title="แนบลิ้งค์เพิ่มในบันทึกนี้"
                            >
                              <Link2 className="w-3.5 h-3.5" />
                              <span>แนบลิ้งค์เพิ่ม</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Quick Add Link Box for this log */}
                      {isQuickAttaching && isLogAddingLink && (
                        <div className="mt-2 p-3 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-lg space-y-2 text-[13px]">
                          <div className="text-xs font-semibold text-[#31393b] flex items-center gap-1.5">
                            <Link2 className="w-3.5 h-3.5 text-[#e16236]" />
                            <span>เพิ่มลิ้งค์ในบันทึกนี้:</span>
                          </div>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={logLinkName}
                              onChange={(e) => setLogLinkName(e.target.value)}
                              placeholder="ชื่อกำกับ (เช่น ใบเสร็จ / เอกสาร)..."
                              className="px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] flex-1 focus:outline-none focus:border-[#e16236]"
                            />
                            <input
                              type="url"
                              value={logLinkUrl}
                              onChange={(e) => setLogLinkUrl(e.target.value)}
                              placeholder="https://..."
                              className="px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] flex-1 focus:outline-none focus:border-[#e16236]"
                            />
                            <div className="flex gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleAddLinkToLog(log.id)}
                                disabled={!logLinkUrl.trim()}
                                className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-50 text-[#ffffff] rounded text-xs font-medium cursor-pointer whitespace-nowrap"
                              >
                                บันทึกลิ้งค์
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setIsLogAddingLink(false);
                                  setActiveLogAttachId(null);
                                }}
                                className="px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/50 text-[#31393b] rounded text-xs cursor-pointer whitespace-nowrap"
                              >
                                ยกเลิก
                              </button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Lightbox Image Preview Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-[80] bg-[#000000]/80 flex items-center justify-center p-4 backdrop-blur-xs"
          onClick={() => setPreviewImage(null)}
        >
          <div
            className="bg-[#ffffff] rounded-xl overflow-hidden max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl border border-[#999ca3]/40"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-[#31393b] text-[#ffffff] flex items-center justify-between gap-3 shrink-0">
              <span className="font-semibold text-sm truncate max-w-md">
                {previewImage.name}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewImage.url}
                  download={previewImage.name}
                  className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] text-[13px] rounded-lg flex items-center gap-1.5 transition-colors font-semibold"
                >
                  <Download className="w-4 h-4" />
                  <span>ดาวน์โหลด</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewImage(null)}
                  className="p-1.5 text-[#999ca3] hover:text-[#ffffff] rounded transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-4 overflow-auto flex items-center justify-center bg-[#f8f9fa] max-h-[80vh]">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="max-h-full max-w-full object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
