import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  Plus,
  Trash2,
  Edit3,
  Save,
  Upload,
  RotateCcw,
  Check,
  Sparkles,
  Users,
  AlertCircle,
  AlertTriangle,
} from 'lucide-react';
import {
  SignerPreset,
  DEFAULT_PRESET_PREPARED_BY,
  createTextSvgSignature,
  isMatchingPreparedBy,
  markPreparedByNamesRemoved,
  unmarkPreparedByNameRemoved,
  clearRemovedPreparedByNames,
  removeStaffSavedSignatureCache,
} from '../utils/signerPresets';
import {
  processSignatureFile,
} from '../utils/signatureProcessor';

interface ManagePreparedByModalProps {
  isOpen: boolean;
  onClose: () => void;
  presets: SignerPreset[];
  onSavePresets: (newPresets: SignerPreset[]) => boolean | void;
  currentSelectedName?: string;
  onSelectPerson?: (preset: SignerPreset) => void;
}

export const ManagePreparedByModal: React.FC<ManagePreparedByModalProps> = ({
  isOpen,
  onClose,
  presets,
  onSavePresets,
  currentSelectedName = '',
  onSelectPerson,
}) => {
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editSigUrl, setEditSigUrl] = useState('');

  // Delete confirmation state (prevents window.confirm iframe sandbox blocking)
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);

  // Reset confirmation state
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  // New person form state
  const [isAddingNew, setIsAddingNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('เจ้าหน้าที่ฝ่ายขายและการตลาด');
  const [newSigUrl, setNewSigUrl] = useState('');
  const [newSigMode, setNewSigMode] = useState<'auto' | 'upload'>('auto');

  const [statusMsg, setStatusMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const editFileInputRef = useRef<HTMLInputElement>(null);
  const newFileInputRef = useRef<HTMLInputElement>(null);
  const targetUploadIndexRef = useRef<number | null>(null);

  // Reset transient UI state whenever modal opens/closes
  useEffect(() => {
    setEditingIndex(null);
    setPendingDeleteIndex(null);
    setShowResetConfirm(false);
    setIsAddingNew(false);
    setStatusMsg(null);
    setEditName('');
    setEditRole('');
    setEditSigUrl('');
    setNewName('');
    setNewRole('เจ้าหน้าที่ฝ่ายขายและการตลาด');
    setNewSigUrl('');
    setNewSigMode('auto');
    targetUploadIndexRef.current = null;
  }, [isOpen]);

  if (!isOpen) return null;

  const showNotification = (text: string, type: 'success' | 'error' = 'success') => {
    setStatusMsg({ text, type });
    setTimeout(() => setStatusMsg(null), 3500);
  };

  // Start editing a signer
  const handleStartEdit = (index: number) => {
    setPendingDeleteIndex(null);
    setEditingIndex(index);
    setEditName(presets[index].name);
    setEditRole(presets[index].role || '');
    setEditSigUrl(presets[index].signatureUrl);
  };

  // Save edited signer
  const handleSaveEdit = (index: number) => {
    const trimmedName = editName.trim();
    if (!trimmedName) {
      showNotification('กรุณากรอกชื่อผู้จัดทำ', 'error');
      return;
    }

    const isDuplicate = presets.some(
      (p, i) => i !== index && p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (isDuplicate) {
      showNotification(`มีชื่อ "${trimmedName}" อยู่ในรายการแล้ว กรุณาใช้ชื่ออื่น`, 'error');
      return;
    }

    const updated = [...presets];
    const originalPreset = updated[index];
    const oldName = originalPreset.name;
    const isRenamed = oldName.trim().toLowerCase() !== trimmedName.toLowerCase();

    // If renamed and the user didn't replace the signature while still using auto-generated SVG, regenerate SVG for new name
    let finalSig = editSigUrl || createTextSvgSignature(trimmedName);
    if (
      isRenamed &&
      editSigUrl === originalPreset.signatureUrl &&
      originalPreset.signatureUrl?.startsWith('data:image/svg+xml')
    ) {
      finalSig = createTextSvgSignature(trimmedName);
    }

    updated[index] = {
      name: trimmedName,
      role: editRole.trim(),
      signatureUrl: finalSig,
    };

    if (isRenamed) {
      markPreparedByNamesRemoved([oldName]);
      unmarkPreparedByNameRemoved(trimmedName);
      removeStaffSavedSignatureCache(oldName);
    }
    if (isRenamed || finalSig !== originalPreset.signatureUrl) {
      removeStaffSavedSignatureCache(trimmedName);
    }

    const saved = onSavePresets(updated);
    if (saved === false) {
      showNotification('ไม่สามารถบันทึกการแก้ไขลงเครื่องได้ (พื้นที่จัดเก็บอาจเต็ม)', 'error');
      return;
    }

    setEditingIndex(null);

    // If currently selected person was edited, update active selection
    if (
      currentSelectedName &&
      (currentSelectedName === oldName || isMatchingPreparedBy(currentSelectedName, oldName))
    ) {
      onSelectPerson?.(updated[index]);
    }

    showNotification(`อัปเดตข้อมูลของ "${trimmedName}" เรียบร้อยแล้ว`);
  };

  // Cancel edit
  const handleCancelEdit = () => {
    setEditingIndex(null);
  };

  // Request to delete a signer (initiates inline confirmation)
  const handleRequestDelete = (index: number) => {
    if (presets.length <= 1) {
      showNotification('ต้องมีรายชื่อผู้จัดทำอย่างน้อย 1 รายชื่อในระบบ ไม่สามารถลบได้', 'error');
      return;
    }
    setEditingIndex(null);
    setPendingDeleteIndex(index);
  };

  // Cancel delete request
  const handleCancelDelete = () => {
    setPendingDeleteIndex(null);
  };

  // Confirm and perform deletion
  const handleConfirmDelete = (index: number) => {
    if (presets.length <= 1) {
      showNotification('ต้องมีรายชื่อผู้จัดทำอย่างน้อย 1 รายชื่อในระบบ ไม่สามารถลบได้', 'error');
      setPendingDeleteIndex(null);
      return;
    }

    const target = presets[index];
    if (!target) {
      setPendingDeleteIndex(null);
      return;
    }

    const updated = presets.filter((_, i) => i !== index);
    markPreparedByNamesRemoved([target.name]);
    removeStaffSavedSignatureCache(target.name);
    onSavePresets(updated);

    // If deleted person was the active selection, switch to the first remaining person
    if (
      updated.length > 0 &&
      currentSelectedName &&
      (currentSelectedName === target.name || isMatchingPreparedBy(currentSelectedName, target.name))
    ) {
      onSelectPerson?.(updated[0]);
    }

    setPendingDeleteIndex(null);
    showNotification(`ลบ "${target.name}" ออกจากรายชื่อผู้จัดทำเรียบร้อยแล้ว`, 'success');
  };

  // Re-generate auto blue SVG signature for existing item
  const handleRegenerateSignature = (index: number, nameText: string) => {
    const newSvg = createTextSvgSignature(nameText);
    const updated = [...presets];
    updated[index] = {
      ...updated[index],
      signatureUrl: newSvg,
    };
    removeStaffSavedSignatureCache(updated[index].name);
    onSavePresets(updated);
    if (
      currentSelectedName &&
      (currentSelectedName === updated[index].name ||
        isMatchingPreparedBy(currentSelectedName, updated[index].name))
    ) {
      onSelectPerson?.(updated[index]);
    }
    showNotification(`สร้างลายเซ็นหมึกน้ำเงินอัตโนมัติสำหรับ "${nameText}" เรียบร้อยแล้ว`);
  };

  // Handle uploading signature image for an item
  const handleUploadClick = (index: number) => {
    targetUploadIndexRef.current = index;
    fileInputRef.current?.click();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const index = targetUploadIndexRef.current;
    if (!file || index === null || index === undefined || !presets[index]) return;

    try {
      showNotification('กำลังประมวลผลลายเซ็น (ตัดพื้นหลังและแปลงเป็นหมึกน้ำเงิน)...');
      const processed = await processSignatureFile(file);
      const updated = [...presets];
      updated[index] = {
        ...updated[index],
        signatureUrl: processed,
      };
      removeStaffSavedSignatureCache(updated[index].name);
      onSavePresets(updated);
      if (
        currentSelectedName &&
        (currentSelectedName === updated[index].name ||
          isMatchingPreparedBy(currentSelectedName, updated[index].name))
      ) {
        onSelectPerson?.(updated[index]);
      }
      showNotification(`อัปเดตลายเซ็นของ "${updated[index].name}" เรียบร้อยแล้ว`);
    } catch (err) {
      console.warn('Error processing signature file:', err);
      showNotification('เกิดข้อผิดพลาดในการประมวลผลรูปภาพ', 'error');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
      targetUploadIndexRef.current = null;
    }
  };

  // Handle uploading signature image while in Edit Mode (stored in editSigUrl until Save is clicked)
  const handleEditFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      showNotification('กำลังประมวลผลลายเซ็น (ตัดพื้นหลังและแปลงเป็นหมึกน้ำเงิน)...');
      const processed = await processSignatureFile(file);
      setEditSigUrl(processed);
      showNotification('อัปโหลดภาพลายเซ็นสำเร็จ กด "บันทึก" เพื่อยืนยัน');
    } catch (err) {
      console.warn('Error processing signature file:', err);
      showNotification('เกิดข้อผิดพลาดในการประมวลผลรูปภาพ', 'error');
    } finally {
      if (editFileInputRef.current) editFileInputRef.current.value = '';
    }
  };

  // Handle new signer signature upload
  const handleNewFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      showNotification('กำลังประมวลผลลายเซ็น...');
      const processed = await processSignatureFile(file);
      setNewSigUrl(processed);
      setNewSigMode('upload');
      showNotification('อัปโหลดและประมวลผลลายเซ็นสำเร็จ');
    } catch (err) {
      showNotification('ไม่สามารถประมวลผลภาพได้', 'error');
    } finally {
      if (newFileInputRef.current) newFileInputRef.current.value = '';
    }
  };

  // Add new signer
  const handleAddNewSigner = () => {
    const trimmedName = newName.trim();
    if (!trimmedName) {
      showNotification('กรุณากรอกชื่อผู้จัดทำใหม่', 'error');
      return;
    }

    const isDuplicate = presets.some(
      (p) => p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (isDuplicate) {
      showNotification(`มีชื่อ "${trimmedName}" อยู่ในรายการแล้ว`, 'error');
      return;
    }

    const sig =
      newSigMode === 'upload' && newSigUrl
        ? newSigUrl
        : createTextSvgSignature(trimmedName);

    const newSigner: SignerPreset = {
      name: trimmedName,
      role: newRole.trim() || 'เจ้าหน้าที่ฝ่ายขายและการตลาด',
      signatureUrl: sig,
    };

    const updated = [...presets, newSigner];
    unmarkPreparedByNameRemoved(newSigner.name);
    removeStaffSavedSignatureCache(newSigner.name);
    onSavePresets(updated);
    onSelectPerson?.(newSigner);

    setNewName('');
    setNewRole('เจ้าหน้าที่ฝ่ายขายและการตลาด');
    setNewSigUrl('');
    setNewSigMode('auto');
    setIsAddingNew(false);
    showNotification(`เพิ่ม "${newSigner.name}" ลงในรายชื่อเรียบร้อยแล้ว`);
  };

  // Reset to default KX team with in-modal confirmation
  const handleResetToDefault = () => {
    setShowResetConfirm(true);
  };

  const handleConfirmReset = () => {
    clearRemovedPreparedByNames();
    const defaults = DEFAULT_PRESET_PREPARED_BY.map((p) => ({ ...p }));
    defaults.forEach((p) => removeStaffSavedSignatureCache(p.name));
    onSavePresets(defaults);
    onSelectPerson?.(defaults[0]);
    setEditingIndex(null);
    setPendingDeleteIndex(null);
    setShowResetConfirm(false);
    showNotification('รีเซ็ตรายชื่อกลับเป็นค่าเริ่มต้นมาตรฐานเรียบร้อยแล้ว');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs animate-fade-in">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl border border-[#999ca3]/40 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-scale-in">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#999ca3]/25 flex items-center justify-between gap-3 bg-[#31393b] text-[#ffffff]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#e16236] text-[#ffffff] flex items-center justify-center shadow-xs shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-bold text-[#ffffff] leading-snug">
                จัดการรายชื่อผู้จัดทำและลายเซ็น (Prepared By Signers)
              </h3>
              <p className="text-xs sm:text-[13px] text-[#ffffff]/75 leading-relaxed">
                แก้ไขชื่อ, ตำแหน่ง, อัปโหลดลายเซ็นใหม่ หรือลบรายชื่อที่ไม่ต้องการออก
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-[#ffffff]/70 hover:text-[#ffffff] hover:bg-[#ffffff]/10 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status Notification Toast */}
        {statusMsg && (
          <div
            className={`px-5 py-3 text-[13px] font-semibold flex items-center gap-2 transition-all border-b ${
              statusMsg.type === 'success'
                ? 'bg-[#f8f9fa] text-[#000000] border-[#999ca3]/35'
                : 'bg-[#e16236]/10 text-[#000000] border-[#e16236]/40'
            }`}
          >
            {statusMsg.type === 'success' ? (
              <Check className="w-4 h-4 text-[#e16236] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#e16236] shrink-0" />
            )}
            <span>{statusMsg.text}</span>
          </div>
        )}

        {/* Hidden File Input for Signer Signature */}
        <input
          type="file"
          ref={fileInputRef}
          onChange={handleFileUpload}
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
        />

        {/* Hidden File Input for Edit Mode Signer Signature */}
        <input
          type="file"
          ref={editFileInputRef}
          onChange={handleEditFileUpload}
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
        />

        {/* Hidden File Input for New Signer */}
        <input
          type="file"
          ref={newFileInputRef}
          onChange={handleNewFileUpload}
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="hidden"
        />

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Top Action Bar: Add new or reset */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#999ca3]/25">
            <span className="text-sm font-bold text-[#000000] flex items-center gap-1.5">
              <span>รายชื่อทั้งหมด ({presets.length} คน)</span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsAddingNew(!isAddingNew);
                  setShowResetConfirm(false);
                }}
                className={`px-3.5 py-2 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer whitespace-nowrap ${
                  isAddingNew
                    ? 'bg-[#31393b] text-[#ffffff]'
                    : 'bg-[#e16236] hover:bg-[#c95128] text-[#ffffff]'
                }`}
              >
                {isAddingNew ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{isAddingNew ? 'ปิดฟอร์มเพิ่ม' : 'เพิ่มผู้จัดทำใหม่'}</span>
              </button>

              <button
                type="button"
                onClick={handleResetToDefault}
                className="px-3 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] hover:text-[#000000] rounded-lg text-[13px] font-medium border border-[#999ca3]/50 transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                title="รีเซ็ตกลับเป็นรายชื่อเริ่มต้นของอาคาร KX"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#31393b]" />
                <span>รีเซ็ตมาตรฐาน</span>
              </button>
            </div>
          </div>

          {/* Reset Confirmation Prompt Banner */}
          {showResetConfirm && (
            <div className="p-4 bg-[#f8f9fa] border border-[#e16236]/45 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px] text-[#000000] animate-fade-in shadow-2xs">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-[#e16236]/12 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-4 h-4 text-[#e16236]" />
                </div>
                <div>
                  <p className="text-[13px] font-bold text-[#000000]">
                    ต้องการรีเซ็ตรายชื่อผู้จัดทำกลับเป็นค่ามาตรฐานหรือไม่?
                  </p>
                  <p className="text-xs text-[#31393b] mt-0.5 leading-relaxed">
                    ระบบจะกู้คืนรายชื่อเริ่มต้นทั้ง 8 ท่านของอาคาร KX (พจนา, นุ้ค, บุ๊ค, ติ๊ก, มด, วาสนา, ชลธิชา, ณัฐพงษ์)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                <button
                  type="button"
                  onClick={() => setShowResetConfirm(false)}
                  className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] text-[13px] font-medium rounded-lg border border-[#999ca3]/50 shadow-2xs transition-colors cursor-pointer whitespace-nowrap"
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  onClick={handleConfirmReset}
                  className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] text-[13px] font-bold rounded-lg shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>ยืนยันรีเซ็ต</span>
                </button>
              </div>
            </div>
          )}

          {/* Add New Signer Form (Collapsible) */}
          {isAddingNew && (
            <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-xl space-y-3.5 animate-fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-[#000000] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#e16236]" />
                  <span>เพิ่มผู้จัดทำคนใหม่</span>
                </h4>
                <span className="text-xs text-[#31393b] font-medium">ระบบจะสร้างลายเซ็นหมึกน้ำเงินอัตโนมัติ</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
                <div>
                  <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                    ชื่อ-นามสกุล หรือชื่อฝ่ายขาย <span className="text-[#e16236]">*</span>
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="เช่น คุณน้ำ (ฝ่ายขาย)"
                    className="w-full px-3.5 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg text-sm focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                    ตำแหน่งงาน
                  </label>
                  <input
                    type="text"
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    placeholder="เช่น เจ้าหน้าที่ฝ่ายขายและการตลาด"
                    className="w-full px-3.5 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg text-sm focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                  />
                </div>
              </div>

              {/* Signature method for new signer */}
              <div className="pt-2.5 border-t border-[#999ca3]/25 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-[#31393b]">รูปลายเซ็น:</span>
                  <div className="flex items-center gap-1 bg-[#ffffff] p-1 rounded-lg border border-[#999ca3]/40 text-xs">
                    <button
                      type="button"
                      onClick={() => setNewSigMode('auto')}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        newSigMode === 'auto'
                          ? 'bg-[#31393b] text-[#ffffff] font-bold'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      สร้างตามชื่ออัตโนมัติ
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNewSigMode('upload');
                        newFileInputRef.current?.click();
                      }}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        newSigMode === 'upload'
                          ? 'bg-[#31393b] text-[#ffffff] font-bold'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      อัปโหลดภาพ
                    </button>
                  </div>

                  {newSigMode === 'upload' && newSigUrl && (
                    <div className="h-8 px-2.5 bg-[#ffffff] border border-[#999ca3]/40 rounded flex items-center shadow-2xs">
                      <img src={newSigUrl} alt="New Signature" className="h-6 max-w-[68px] object-contain" />
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAddingNew(false)}
                    className="px-3.5 py-2 text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    onClick={handleAddNewSigner}
                    disabled={!newName.trim()}
                    className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-50 text-[#ffffff] rounded-lg text-[13px] font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap"
                  >
                    บันทึกเพิ่มลงรายชื่อ
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* List of Signers */}
          <div className="space-y-3">
            {presets.map((preset, index) => {
              const isSelected = Boolean(
                currentSelectedName &&
                  (currentSelectedName === preset.name ||
                    isMatchingPreparedBy(currentSelectedName, preset.name))
              );
              const isEditing = editingIndex === index;
              const isPendingDelete = pendingDeleteIndex === index;

              return (
                <div
                  key={`${preset.name}-${index}`}
                  className={`p-4 rounded-xl border transition-all ${
                    isPendingDelete
                      ? 'bg-[#e16236]/5 border-[#e16236] ring-1 ring-[#e16236]/40'
                      : isSelected
                      ? 'bg-[#f8f9fa] border-[#e16236] ring-1 ring-[#e16236]/40'
                      : 'bg-[#ffffff] border-[#999ca3]/40 hover:border-[#31393b]'
                  }`}
                >
                  {isPendingDelete ? (
                    // Inline Delete Confirmation Bar
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-in">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#e16236]/12 text-[#e16236] flex items-center justify-center shrink-0">
                          <AlertTriangle className="w-4 h-4 text-[#e16236]" />
                        </div>
                        <div>
                          <p className="text-[13px] font-bold text-[#000000]">
                            ต้องการลบ "{preset.name}" ออกจากรายชื่อผู้จัดทำใช่หรือไม่?
                          </p>
                          <p className="text-xs text-[#31393b] mt-0.5">
                            หากลบ รายชื่อนี้จะไม่ปรากฏในรายการผู้จัดทำอีก
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                        <button
                          type="button"
                          onClick={handleCancelDelete}
                          className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] text-[13px] font-medium rounded-lg border border-[#999ca3]/50 shadow-2xs transition-colors cursor-pointer"
                        >
                          ยกเลิก
                        </button>
                        <button
                          type="button"
                          onClick={() => handleConfirmDelete(index)}
                          className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] text-[13px] font-bold rounded-lg shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>ยืนยันลบ</span>
                        </button>
                      </div>
                    </div>
                  ) : isEditing ? (
                    // Edit Mode Form
                    <div className="space-y-3.5 animate-fade-in">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#000000] flex items-center gap-1.5">
                          <Edit3 className="w-4 h-4 text-[#e16236]" />
                          <span>กำลังแก้ไข: {preset.name}</span>
                        </span>
                        <span className="text-xs text-[#31393b]">กดบันทึกเพื่ออัปเดต</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
                        <div>
                          <label className="block text-xs font-semibold text-[#31393b] mb-1">
                            ชื่อ-นามสกุล:
                          </label>
                          <input
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg text-sm focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#31393b] mb-1">
                            ตำแหน่ง:
                          </label>
                          <input
                            type="text"
                            value={editRole}
                            onChange={(e) => setEditRole(e.target.value)}
                            className="w-full px-3 py-2 bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg text-sm focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-[#999ca3]/25">
                        <div className="flex flex-wrap items-center gap-2">
                          {editSigUrl && (
                            <div className="h-9 px-2.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded flex items-center justify-center">
                              <img src={editSigUrl} alt="Preview" className="h-7 max-w-[75px] object-contain" />
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => editFileInputRef.current?.click()}
                            className="px-3 py-1.5 text-xs bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] rounded-lg border border-[#999ca3]/45 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>อัปโหลดภาพลายเซ็น</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const newSvg = createTextSvgSignature(editName || preset.name);
                              setEditSigUrl(newSvg);
                              showNotification('สร้างลายเซ็นใหม่เรียบร้อย กด "บันทึก" เพื่อยืนยัน');
                            }}
                            className="text-xs text-[#e16236] hover:underline flex items-center gap-1 cursor-pointer font-medium"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                            <span>สร้างลายเซ็นอัตโนมัติตามชื่อใหม่</span>
                          </button>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleCancelEdit}
                            className="px-3.5 py-1.5 text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                          >
                            ยกเลิก
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(index)}
                            className="px-4 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>บันทึก</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    // View Mode Card
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      {/* Name & Role info */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-full font-bold flex items-center justify-center shrink-0 text-sm ${
                          isSelected
                            ? 'bg-[#e16236] text-[#ffffff]'
                            : 'bg-[#31393b] text-[#ffffff]'
                        }`}>
                          {preset.name.charAt(0) || 'K'}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[#000000] text-sm truncate">
                              {preset.name}
                            </span>
                            {isSelected && (
                              <span className="text-xs bg-[#e16236] text-[#ffffff] font-semibold px-2 py-0.5 rounded shrink-0">
                                ✓ กำลังเลือกใช้
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#31393b] truncate mt-0.5">
                            {preset.role || 'เจ้าหน้าที่ฝ่ายขายและการตลาด'}
                          </p>
                        </div>
                      </div>

                      {/* Signature Preview & Actions */}
                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#999ca3]/25">
                        {/* Signature preview box */}
                        <div
                          className="h-10 px-2.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-md flex items-center justify-center shadow-2xs group relative cursor-pointer"
                          title="คลิกเพื่ออัปโหลดเปลี่ยนรูปภาพลายเซ็น"
                          onClick={() => handleUploadClick(index)}
                        >
                          {preset.signatureUrl ? (
                            <img
                              src={preset.signatureUrl}
                              alt={preset.name}
                              className="h-8 max-w-[88px] object-contain"
                            />
                          ) : (
                            <span className="text-xs text-[#999ca3]">ไม่มีลายเซ็น</span>
                          )}
                          <div className="absolute inset-0 bg-[#31393b]/85 rounded-md opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-[#ffffff] text-xs font-medium">
                            เปลี่ยนรูป
                          </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-1">
                          {/* Upload image button */}
                          <button
                            type="button"
                            onClick={() => handleUploadClick(index)}
                            className="p-2 text-[#31393b] hover:text-[#e16236] hover:bg-[#f8f9fa] rounded-lg transition-colors cursor-pointer"
                            title="อัปโหลดไฟล์รูปลายเซ็นใหม่ (ระบบจะตัดพื้นหลังและแปลงเป็นหมึกน้ำเงินอัตโนมัติ)"
                          >
                            <Upload className="w-4 h-4" />
                          </button>

                          {/* Re-generate auto blue SVG signature button */}
                          <button
                            type="button"
                            onClick={() => handleRegenerateSignature(index, preset.name)}
                            className="p-2 text-[#31393b] hover:text-[#e16236] hover:bg-[#f8f9fa] rounded-lg transition-colors cursor-pointer"
                            title="สร้างลายเซ็นเขียนหมึกน้ำเงินอัตโนมัติตามชื่อนี้"
                          >
                            <Sparkles className="w-4 h-4 text-[#e16236]" />
                          </button>

                          {/* Edit Name & Role */}
                          <button
                            type="button"
                            onClick={() => handleStartEdit(index)}
                            className="p-2 text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa] rounded-lg transition-colors cursor-pointer"
                            title="แก้ไขชื่อและตำแหน่ง"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>

                          {/* Delete signer */}
                          <button
                            type="button"
                            onClick={() => handleRequestDelete(index)}
                            disabled={presets.length <= 1}
                            className="p-2 text-[#999ca3] hover:text-[#e16236] hover:bg-[#e16236]/10 disabled:opacity-30 rounded-lg transition-colors cursor-pointer"
                            title={presets.length <= 1 ? 'ต้องมีอย่างน้อย 1 รายชื่อ' : `ลบ "${preset.name}" ออก`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>

                          {/* Select as active button */}
                          {onSelectPerson && !isSelected && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(preset);
                                showNotification(`เลือก "${preset.name}" เป็นผู้จัดทำเอกสารแล้ว`);
                              }}
                              className="ml-1 px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236] text-[#31393b] hover:text-[#ffffff] border border-[#999ca3]/50 hover:border-[#e16236] rounded-lg text-xs font-semibold transition-colors shadow-2xs cursor-pointer whitespace-nowrap"
                            >
                              เลือกใช้
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#999ca3]/30 bg-[#f8f9fa] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#31393b]">
            <span>ข้อมูลจะถูกบันทึกจำไว้ในเครื่องนี้อัตโนมัติ</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-xl text-sm font-semibold shadow-xs transition-colors cursor-pointer"
          >
            เสร็จสิ้น (เรียบร้อย)
          </button>
        </div>
      </div>
    </div>
  );
};
