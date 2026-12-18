import React, { useState } from 'react';
import { FileText, BarChart3, Plus, LogOut, ChevronDown, Sparkles, Image as ImageIcon, CloudUpload, Menu } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { KXLogo } from './KXLogo';
import { LogoSettingsModal } from './LogoSettingsModal';

export type CloudStatusMode =
  | 'realtime'
  | 'connecting'
  | 'server'
  | 'auth_required'
  | 'permission_denied'
  | 'offline';

interface NavbarProps {
  currentTab: 'list' | 'analytics' | 'create';
  onSelectTab: (tab: 'list' | 'analytics' | 'create') => void;
  quotationCount: number;
  isCloudConnected?: boolean;
  cloudStatusMode?: CloudStatusMode;
  isSyncing?: boolean;
  onOpenSyncModal?: () => void;
  onTriggerRealtimeSync?: () => Promise<void> | void;
  onToggleSidebar?: () => void;
}

export const Navbar: React.FC<NavbarProps> = React.memo(({
  currentTab,
  onSelectTab,
  quotationCount,
  isCloudConnected = true,
  cloudStatusMode,
  isSyncing = false,
  onOpenSyncModal,
  onTriggerRealtimeSync,
  onToggleSidebar,
}) => {
  const effectiveStatusMode: CloudStatusMode =
    cloudStatusMode || (isCloudConnected ? 'realtime' : 'offline');
  const { userProfile, logout } = useAuth();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [isLogoModalOpen, setIsLogoModalOpen] = useState(false);

  const getRoleLabel = (role?: string) => {
    switch (role) {
      case 'ADMIN':
        return <span className="text-xs font-semibold text-[#e16236]">Admin</span>;
      case 'ACCOUNTING':
        return <span className="text-xs font-semibold text-[#31393b]">การเงิน</span>;
      default:
        return <span className="text-xs font-semibold text-[#31393b]">ฝ่ายขาย</span>;
    }
  };

  return (
    <>
      <header className="bg-[#ffffff] border-b border-[#999ca3]/35 sticky top-0 z-40 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between min-h-[72px] py-2.5 gap-x-4 gap-y-2.5">
            {/* Brand Logo & Title with Change Logo Trigger */}
            <div className="flex items-center gap-3 min-w-0">
              {onToggleSidebar && (
                <button
                  onClick={onToggleSidebar}
                  className="p-2 -ml-1.5 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 rounded-lg transition-colors cursor-pointer shrink-0"
                  title="เปิด/ปิดแถบเมนูด้านข้าง (Toggle Apps Sidebar)"
                >
                  <Menu className="w-5 h-5" />
                </button>
              )}

              <div
                onClick={() => setIsLogoModalOpen(true)}
                className="relative group cursor-pointer min-w-0 transition-transform active:scale-95 px-1.5 py-1 -m-1 rounded-lg hover:bg-[#31393b]/5 flex items-center gap-2.5"
                title="คลิกเพื่อเปลี่ยนหรือดูการตั้งค่ารูปโลโก้ (Change Logo)"
              >
                <div className="shrink-0">
                  <KXLogo size="sm" />
                </div>
                <span className="font-bold text-[#000000] text-base sm:text-[17px] leading-snug tracking-tight truncate">
                  Knowledge Xchange
                </span>
              </div>

              <div className="hidden lg:flex items-center gap-2.5 shrink-0">
                <span className="text-[#999ca3]" aria-hidden="true">·</span>
                <span className="text-sm font-semibold text-[#31393b] whitespace-nowrap">Quotation</span>
                <span className="text-[#999ca3]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    if (effectiveStatusMode === 'realtime' || effectiveStatusMode === 'connecting') {
                      void onTriggerRealtimeSync?.();
                    } else if (effectiveStatusMode === 'server') {
                      void onTriggerRealtimeSync?.();
                      onOpenSyncModal?.();
                    } else {
                      onOpenSyncModal?.();
                    }
                  }}
                  className={`inline-flex items-center gap-2 text-[13px] font-medium px-3 py-1 rounded-lg border transition-colors max-w-[210px] ${
                    effectiveStatusMode === 'realtime'
                      ? 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:border-[#31393b]/50 hover:bg-[#31393b]/5 cursor-pointer'
                      : effectiveStatusMode === 'connecting'
                      ? 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:border-[#31393b]/50 hover:bg-[#31393b]/5 cursor-pointer'
                      : effectiveStatusMode === 'permission_denied'
                      ? 'bg-[#e16236]/10 text-[#000000] border-[#e16236]/40 hover:bg-[#e16236]/15 cursor-pointer'
                      : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/50 hover:border-[#31393b] cursor-pointer'
                  }`}
                  title={
                    effectiveStatusMode === 'realtime'
                      ? 'เชื่อมต่อ Firebase Cloud Firestore แบบ Real-time แล้ว (คลิกเพื่อซิงค์และตรวจสอบรายการจองที่ยกเลิกล่าสุดทันที)'
                      : effectiveStatusMode === 'connecting'
                      ? 'ออนไลน์แล้ว กำลังเชื่อมต่อ Firebase Cloud Firestore... (คลิกเพื่อซิงค์ตรวจสอบรายการยกเลิก)'
                      : effectiveStatusMode === 'server'
                      ? 'ออนไลน์ผ่าน Server API แล้ว (คลิกเพื่อซิงค์รายการล่าสุดหรือเข้าสู่ระบบ Google)'
                      : effectiveStatusMode === 'auth_required'
                      ? 'ออนไลน์แล้ว แต่ยังไม่ได้ล็อกอิน Firebase Auth (คลิกเพื่อเชื่อมต่อ Google สำหรับซิงก์ Cloud Firestore)'
                      : effectiveStatusMode === 'permission_denied'
                      ? 'ออนไลน์แล้ว แต่ติดสิทธิ์ Firestore (permission-denied) — กรุณาตรวจสอบ firestore.rules หรือสิทธิ์บัญชี Google'
                      : 'ไม่มีการเชื่อมต่อเครือข่าย (Browser Offline) — บันทึกข้อมูลในเครื่องไว้ชั่วคราวแล้ว'
                  }
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isSyncing || effectiveStatusMode === 'connecting'
                        ? 'bg-[#e16236] animate-ping'
                        : effectiveStatusMode === 'realtime'
                        ? 'bg-emerald-600'
                        : effectiveStatusMode === 'permission_denied'
                        ? 'bg-[#e16236]'
                        : 'bg-[#999ca3]'
                    }`}
                  ></span>
                  <span className="truncate">
                    {isSyncing
                      ? 'กำลังบันทึก...'
                      : effectiveStatusMode === 'realtime'
                      ? 'ซิงค์เรียลไทม์'
                      : effectiveStatusMode === 'connecting'
                      ? 'กำลังเชื่อมต่อ...'
                      : effectiveStatusMode === 'server'
                      ? 'Server Sync · เชื่อม Auth'
                      : effectiveStatusMode === 'auth_required'
                      ? 'ยังไม่เชื่อม Auth'
                      : effectiveStatusMode === 'permission_denied'
                      ? 'ติดสิทธิ์ Firestore'
                      : 'Offline'}
                  </span>
                </button>
              </div>
            </div>

            {/* Navigation Tabs & User Profile */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 sm:gap-3 max-w-full ml-auto">
              <nav className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => onSelectTab('list')}
                  className={`px-3.5 sm:px-4 py-2 rounded-lg text-sm sm:text-[15px] font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'list'
                      ? 'bg-[#31393b] text-[#ffffff]'
                      : 'text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5'
                  }`}
                >
                  <FileText className="w-4 h-4 shrink-0" />
                  <span>ใบเสนอราคา</span>
                  <span
                    className={`text-[13px] px-2.5 py-0.5 rounded-md font-mono font-bold tabular-nums leading-tight ${
                      currentTab === 'list'
                        ? 'bg-[#ffffff]/20 text-[#ffffff]'
                        : 'bg-[#999ca3]/20 text-[#31393b]'
                    }`}
                  >
                    {quotationCount}
                  </span>
                </button>

                <button
                  onClick={() => onSelectTab('analytics')}
                  className={`px-3.5 sm:px-4 py-2 rounded-lg text-sm sm:text-[15px] font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'analytics'
                      ? 'bg-[#31393b] text-[#ffffff]'
                      : 'text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span>สรุป & ข้อมูล</span>
                </button>

                <button
                  onClick={() => onSelectTab('create')}
                  className={`px-4 sm:px-4.5 py-2 rounded-lg text-sm sm:text-[15px] font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'create'
                      ? 'bg-[#c95128] text-[#ffffff] ring-2 ring-[#e16236]/25'
                      : 'bg-[#e16236] hover:bg-[#c95128] text-[#ffffff]'
                  }`}
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>สร้างใบเสนอราคา</span>
                </button>
              </nav>

              {/* User Profile & Logout */}
              {userProfile && (
                <div className="relative pl-2.5 sm:pl-3 border-l border-[#999ca3]/35 shrink-0">
                  <div
                    onClick={() => setShowUserMenu(!showUserMenu)}
                    className="flex items-center gap-2.5 px-1.5 py-1 rounded-lg hover:bg-[#31393b]/5 transition-colors cursor-pointer select-none"
                  >
                    <div className="w-9 h-9 rounded-full bg-[#31393b] text-[#ffffff] flex items-center justify-center font-bold text-sm shrink-0">
                      {userProfile.displayName ? userProfile.displayName.charAt(0).toUpperCase() : 'U'}
                    </div>
                    <div className="hidden xl:block text-left">
                      <div className="text-sm font-semibold text-[#000000] leading-snug flex items-center gap-1.5 whitespace-nowrap">
                        <span className="max-w-[130px] truncate">{userProfile.displayName}</span>
                        <span className="text-[#999ca3]" aria-hidden="true">·</span>
                        {getRoleLabel(userProfile.role)}
                      </div>
                      <div className="text-xs text-[#31393b]/80 leading-snug truncate max-w-[160px]">
                        {userProfile.email}
                      </div>
                    </div>
                    <ChevronDown className="w-4 h-4 text-[#999ca3] hidden sm:block shrink-0" />
                  </div>

                  {/* Dropdown Menu */}
                  {showUserMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setShowUserMenu(false)}
                      ></div>
                      <div className="absolute right-0 mt-2 w-72 bg-[#ffffff] border border-[#999ca3]/45 rounded-xl shadow-lg z-40 py-2 text-sm">
                        <div className="px-4 py-3 border-b border-[#999ca3]/25 space-y-1">
                          <div className="font-bold text-[15px] text-[#000000]">{userProfile.displayName}</div>
                          <div className="text-[13px] text-[#31393b]/80 truncate">{userProfile.email}</div>
                          <div className="pt-0.5 flex items-center gap-1.5">
                            <span className="text-[13px] text-[#31393b]/75">สิทธิ์:</span>
                            {getRoleLabel(userProfile.role)}
                          </div>
                        </div>

                        {/* Change Logo Option in Menu */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowUserMenu(false);
                            setIsLogoModalOpen(true);
                          }}
                          className="w-full text-left px-4 py-3 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 flex items-center gap-2.5 font-medium cursor-pointer transition-colors"
                        >
                          <ImageIcon className="w-4 h-4 text-[#e16236] shrink-0" />
                          <span>เปลี่ยน / อัปโหลดรูปโลโก้</span>
                        </button>

                        {/* Sync Data to Cloud Option in Menu */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowUserMenu(false);
                            onOpenSyncModal?.();
                          }}
                          className="w-full text-left px-4 py-3 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 flex items-center gap-2.5 font-medium cursor-pointer transition-colors"
                        >
                          <CloudUpload className="w-4 h-4 text-[#e16236] shrink-0" />
                          <span>Sync Data to Cloud (ส่งข้อมูลขึ้นคลาวด์)</span>
                        </button>

                        <div className="my-1 border-t border-[#999ca3]/25"></div>

                        <button
                          type="button"
                          onClick={() => {
                            setShowUserMenu(false);
                            logout();
                          }}
                          className="w-full text-left px-4 py-3 text-[#e16236] hover:bg-[#e16236]/8 flex items-center gap-2.5 font-semibold cursor-pointer transition-colors"
                        >
                          <LogOut className="w-4 h-4 text-[#e16236] shrink-0" />
                          <span>ออกจากระบบ (Logout)</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Logo Settings Modal */}
      <LogoSettingsModal
        isOpen={isLogoModalOpen}
        onClose={() => setIsLogoModalOpen(false)}
      />
    </>
  );
});
