import React, { useState, useEffect } from 'react';
import {
  CloudUpload,
  Database,
  CheckCircle2,
  X,
  AlertCircle,
  FileText,
  Upload,
  Check,
  RefreshCw,
  LogIn,
} from 'lucide-react';
import { Quotation } from '../types';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import {
  scanLocalStorageQuotations,
  batchUploadQuotationsToFirestore,
  syncBookingQuotationToServerApi,
} from '../services/quotationFirestore';
import { useAuth } from '../context/AuthContext';
import { firebaseConfig } from '../firebase';

interface SyncToCloudModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingCloudQuoteIds: string[];
}

function formatSyncErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (raw === 'FIREBASE_AUTH_REQUIRED') {
    return 'กรุณาเข้าสู่ระบบด้วย Google Sign-In ก่อนส่งข้อมูลขึ้น Cloud Firestore';
  }
  let innerError = raw;
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.error) innerError = String(parsed.error);
    } catch {
      // keep raw
    }
  }
  const lower = innerError.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied') ||
    lower.includes('permission_denied')
  ) {
    return `บัญชีหรือโปรเจกต์ Firebase (${firebaseConfig.projectId}) ยังไม่มีสิทธิ์เขียนข้อมูลลง Cloud Firestore (Missing or insufficient permissions) กรุณาตรวจสอบว่าเข้าสู่ระบบด้วยบัญชี Google ที่ได้รับสิทธิ์ และเผยแพร่ firestore.rules บน Firebase Console แล้ว`;
  }
  return innerError || 'เกิดข้อผิดพลาดในการส่งข้อมูลขึ้น Cloud Firestore';
}

export const SyncToCloudModal: React.FC<SyncToCloudModalProps> = ({
  isOpen,
  onClose,
  existingCloudQuoteIds,
}) => {
  const { user, loginWithGoogle } = useAuth();
  const [localQuotes, setLocalQuotes] = useState<Quotation[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [uploadSuccessCount, setUploadSuccessCount] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [clearLocalAfterSync, setClearLocalAfterSync] = useState<boolean>(true);

  // Scan on open
  useEffect(() => {
    if (isOpen) {
      setUploadSuccessCount(null);
      setErrorMessage('');
      const scanned = scanLocalStorageQuotations();
      setLocalQuotes(scanned);
      // Select all by default
      setSelectedIds(new Set(scanned.map((q) => q.id)));
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === localQuotes.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(localQuotes.map((q) => q.id)));
    }
  };

  const handleConnectGoogle = async () => {
    setIsSigningIn(true);
    setErrorMessage('');
    try {
      await loginWithGoogle();
    } catch (err) {
      setErrorMessage(formatSyncErrorMessage(err));
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleUpload = async () => {
    const toUpload = localQuotes.filter((q) => selectedIds.has(q.id));
    if (toUpload.length === 0) {
      setErrorMessage('กรุณาเลือกอย่างน้อย 1 รายการเพื่อส่งขึ้น Cloud');
      return;
    }

    if (!user) {
      setErrorMessage('กรุณาเชื่อมต่อด้วยบัญชี Google Sign-In ด้านบนก่อนส่งข้อมูลขึ้น Cloud Firestore');
      return;
    }

    setIsUploading(true);
    setErrorMessage('');

    try {
      const count = await batchUploadQuotationsToFirestore(toUpload);
      setUploadSuccessCount(count);

      // Optionally clean up scanned keys from LocalStorage
      if (clearLocalAfterSync) {
        try {
          const keys = [
            'kx_quotations_app_v1',
            'kx_quotations_data_v2',
            'kx_quotations_realtime_cache',
          ];
          keys.forEach((k) => localStorage.removeItem(k));
        } catch {
          // ignore
        }
      }
    } catch (err) {
      // Fallback: still ensure Express Server API holds the selected quotations
      await Promise.all(toUpload.map((q) => syncBookingQuotationToServerApi(q).catch(() => false)));
      setErrorMessage(formatSyncErrorMessage(err));
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const parsed = JSON.parse(content);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter((item) => item && item.id && item.quoteNumber);
          if (valid.length > 0) {
            setLocalQuotes((prev) => {
              const map = new Map<string, Quotation>();
              prev.forEach((q) => map.set(q.id, q));
              valid.forEach((q) => map.set(q.id, q));
              const merged = Array.from(map.values());
              setSelectedIds(new Set(merged.map((m) => m.id)));
              return merged;
            });
            setErrorMessage('');
          } else {
            setErrorMessage('ไฟล์ JSON ไม่มีรูปแบบข้อมูลใบเสนอราคาที่ถูกต้อง');
          }
        } else {
          setErrorMessage('ข้อมูลในไฟล์ JSON ต้องเป็น Array ของใบเสนอราคา');
        }
      } catch {
        setErrorMessage('ไม่สามารถอ่านไฟล์ JSON ได้ กรุณาตรวจสอบรูปแบบไฟล์');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-[#ffffff] rounded-2xl max-w-2xl w-full shadow-2xl border border-[#999ca3]/40 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#999ca3]/25 bg-[#31393b] text-[#ffffff] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
              <CloudUpload className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-lg font-bold text-[#ffffff] leading-snug">
                ส่งข้อมูลขึ้น Cloud Firestore (Sync Data to Cloud)
              </h3>
              <p className="text-[13px] text-[#ffffff]/80 mt-0.5 leading-relaxed">
                นำข้อมูลใบเสนอราคาจาก LocalStorage ส่งขึ้น Cloud Firestore โปรเจกต์{' '}
                <span className="font-mono text-[#ffffff] font-semibold">{firebaseConfig.projectId}</span>
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-[#ffffff]/75 hover:text-[#ffffff] p-2 rounded-lg hover:bg-[#ffffff]/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {/* Success Banner */}
          {uploadSuccessCount !== null ? (
            <div className="p-6 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-xl text-center space-y-3.5 animate-in zoom-in-95 duration-150">
              <div className="w-12 h-12 bg-[#e16236]/12 text-[#e16236] rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-lg font-bold text-[#000000]">
                  ส่งข้อมูลขึ้น Cloud Firestore เรียบร้อยแล้ว!
                </h4>
                <p className="text-[13px] text-[#31393b] mt-1.5 leading-relaxed">
                  จำนวน {uploadSuccessCount} รายการถูกบันทึกลง Cloud เรียบร้อยแล้ว และระบบ onSnapshot ได้กระจายข้อมูลไปยังทุกเครื่องแบบ Real-time ทันที
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold transition-all shadow-xs cursor-pointer inline-flex items-center gap-2 whitespace-nowrap"
              >
                <span>เสร็จสิ้น (ปิดหน้าต่าง)</span>
              </button>
            </div>
          ) : (
            <>
              {/* Firebase Auth Requirement Notice when using Preset / Local Session */}
              {!user && (
                <div className="p-4 bg-[#f8f9fa] border border-[#e16236]/45 rounded-xl flex flex-wrap items-center justify-between gap-3.5">
                  <div className="flex items-start gap-3 text-[13px] text-[#000000] min-w-0 flex-1">
                    <AlertCircle className="w-5 h-5 text-[#e16236] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">ยังไม่ได้ยืนยันตัวตนกับ Google Firebase Auth</p>
                      <p className="text-xs text-[#31393b] mt-1 leading-relaxed">
                        บัญชีเข้าสู่ระบบด่วนจะบันทึกเฉพาะในเครื่องและ Server API เท่านั้น กรุณาเชื่อมต่อด้วย Google เพื่อส่งข้อมูลขึ้น Cloud Firestore
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleConnectGoogle}
                    disabled={isSigningIn}
                    className="px-4 py-2.5 bg-[#31393b] hover:bg-[#000000] disabled:opacity-50 text-[#ffffff] rounded-lg text-[13px] font-semibold flex items-center gap-2 shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    <LogIn className="w-4 h-4 text-[#e16236] shrink-0" />
                    <span>{isSigningIn ? 'กำลังเชื่อมต่อ...' : 'เข้าสู่ระบบด้วย Google'}</span>
                  </button>
                </div>
              )}

              {/* Scan Status Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Database className="w-4 h-4 text-[#31393b] shrink-0" />
                  <span className="text-[13px] font-semibold text-[#000000]">
                    ตรวจพบในเครื่อง (LocalStorage):{' '}
                    <strong className="text-[#e16236] font-mono text-base tabular-nums">{localQuotes.length}</strong> รายการ
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer text-[13px] text-[#31393b] hover:text-[#000000] font-medium px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/50 rounded-lg hover:bg-[#f8f9fa] flex items-center gap-1.5 shadow-2xs whitespace-nowrap">
                    <Upload className="w-4 h-4 text-[#31393b] shrink-0" />
                    <span>นำเข้าไฟล์ JSON</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const rescanned = scanLocalStorageQuotations();
                      setLocalQuotes(rescanned);
                      setSelectedIds(new Set(rescanned.map((q) => q.id)));
                    }}
                    className="p-2 text-[#31393b] hover:text-[#000000] hover:bg-[#999ca3]/15 rounded-lg transition-colors cursor-pointer"
                    title="สแกนซ้ำ"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Error Alert */}
              {errorMessage && (
                <div className="p-3.5 bg-[#e16236]/10 border border-[#e16236]/40 rounded-xl text-[13px] text-[#000000] flex items-start gap-2.5 leading-relaxed">
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#e16236] mt-0.5" />
                  <span>{errorMessage}</span>
                </div>
              )}

              {/* Quotes Preview List */}
              {localQuotes.length === 0 ? (
                <div className="p-10 text-center border-2 border-dashed border-[#999ca3]/40 rounded-xl text-[#999ca3] space-y-2.5">
                  <FileText className="w-10 h-10 mx-auto text-[#999ca3]" />
                  <p className="text-base font-semibold text-[#000000]">ไม่พบข้อมูลเก่าใน LocalStorage ของเบราว์เซอร์นี้</p>
                  <p className="text-[13px] text-[#31393b] max-w-md mx-auto leading-relaxed">
                    ข้อมูลอาจถูกย้ายขึ้น Cloud เรียบร้อยแล้ว หรือสามารถเลือก "นำเข้าไฟล์ JSON" ด้านบนเพื่อนำไฟล์สำรองมาส่งขึ้น Cloud ได้ครับ
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#31393b] px-1">
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      className="font-semibold text-[#000000] hover:underline cursor-pointer flex items-center gap-2 whitespace-nowrap"
                    >
                      <div className={`w-4 h-4 rounded border flex items-center justify-center text-[#ffffff] text-xs ${
                        selectedIds.size === localQuotes.length ? 'bg-[#31393b] border-[#31393b]' : 'border-[#999ca3]'
                      }`}>
                        {selectedIds.size === localQuotes.length && <Check className="w-3 h-3" />}
                      </div>
                      <span>เลือกทั้งหมด ({selectedIds.size}/{localQuotes.length})</span>
                    </button>
                    <span className="text-xs text-[#31393b]/80">
                      * รายการที่มีอยู่บน Cloud แล้วจะถูกอัปเดตทับเป็นข้อมูลล่าสุด
                    </span>
                  </div>

                  <div className="border border-[#999ca3]/40 rounded-xl divide-y divide-[#999ca3]/25 max-h-72 overflow-y-auto bg-[#ffffff]">
                    {localQuotes.map((q) => {
                      const isSelected = selectedIds.has(q.id);
                      const isAlreadyOnCloud = existingCloudQuoteIds.includes(q.id);
                      const totalAmount = q.items?.reduce((s, it) => s + (Number(it.amount) || 0), 0) || 0;

                      return (
                        <div
                          key={q.id}
                          onClick={() => handleToggleSelect(q.id)}
                          className={`p-3.5 flex items-center justify-between gap-3 text-[13px] cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#e16236]/5' : 'hover:bg-[#f8f9fa]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              isSelected ? 'bg-[#e16236] border-[#e16236] text-[#ffffff]' : 'border-[#999ca3] bg-[#ffffff]'
                            }`}>
                              {isSelected && <Check className="w-3 h-3" />}
                            </div>

                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-[#000000] text-[13px] tabular-nums">
                                  {q.quoteNumber}
                                </span>
                                {isAlreadyOnCloud && (
                                  <span className="text-xs px-2 py-0.5 rounded bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/40 font-semibold whitespace-nowrap">
                                    มีบน Cloud แล้ว
                                  </span>
                                )}
                              </div>
                              <div className="text-[#31393b] font-medium truncate max-w-sm mt-0.5">
                                {q.customer?.name || 'ไม่ระบุลูกค้า'}
                                {q.jobTitle ? ` - ${q.jobTitle}` : ''}
                              </div>
                              <div className="text-xs text-[#31393b]/80 mt-0.5">
                                วันที่: {formatThaiDate(q.issueDate, 'short')}
                              </div>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            <span className="font-mono font-bold text-[#000000] text-sm block tabular-nums">
                              ฿{formatCurrency(totalAmount)}
                            </span>
                            <span className="text-xs text-[#31393b] capitalize">
                              {q.status}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Clean LocalStorage Option */}
                  <label className="flex items-center gap-2.5 pt-2 text-[13px] text-[#31393b] cursor-pointer select-none leading-relaxed">
                    <input
                      type="checkbox"
                      checked={clearLocalAfterSync}
                      onChange={(e) => setClearLocalAfterSync(e.target.checked)}
                      className="rounded border-[#999ca3] accent-[#e16236] w-4 h-4 shrink-0"
                    />
                    <span>ล้างข้อมูลใน LocalStorage ของเบราว์เซอร์นี้ทิ้งหลังส่งขึ้น Cloud สำเร็จ (แนะนำเพื่อไม่ให้สับสน)</span>
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        {uploadSuccessCount === null && (
          <div className="px-6 py-4 bg-[#f8f9fa] border-t border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isUploading}
              className="px-4 py-2.5 text-[13px] font-semibold text-[#31393b] hover:text-[#000000] hover:bg-[#999ca3]/15 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              ยกเลิก
            </button>

            <button
              type="button"
              onClick={handleUpload}
              disabled={isUploading || selectedIds.size === 0 || !user}
              className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-50 text-[#ffffff] rounded-lg text-[13px] font-bold transition-all shadow-xs cursor-pointer flex items-center gap-2 whitespace-nowrap"
            >
              {isUploading ? (
                <>
                  <div className="w-4 h-4 border-2 border-[#ffffff] border-t-transparent rounded-full animate-spin shrink-0"></div>
                  <span>กำลังส่งข้อมูลขึ้น Cloud Firestore...</span>
                </>
              ) : (
                <>
                  <CloudUpload className="w-4 h-4 shrink-0" />
                  <span>ส่ง {selectedIds.size} รายการขึ้น Cloud Firestore</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
