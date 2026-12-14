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
  onToggleSidebar?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentTab,
  onSelectTab,
  quotationCount,
  isCloudConnected = true,
  cloudStatusMode,
  isSyncing = false,
  onOpenSyncModal,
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
        return <span className="text-[10.5px] font-semibold text-[#e16236]">Admin</span>;
      case 'ACCOUNTING':
        return <span className="text-[10.5px] font-semibold text-[#31393b]">การเงิน</span>;
      default:
        return <span className="text-[10.5px] font-semibold text-[#31393b]">ฝ่ายขาย</span>;
    }
  };

  return (
    <>
      <header className="bg-[#ffffff] border-b border-[#999ca3]/35 sticky top-0 z-40 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 gap-4">
            {/* Brand Logo & Title with Change Logo Trigger */}
            <div className="flex items-center gap-3 min-w-0">
              {onToggleSidebar && (
                <button
                  onClick={onToggleSidebar}
                  className="p-2 -ml-2 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 rounded-lg transition-colors cursor-pointer"
                  title="เปิด/ปิดแถบเมนูด้านข้าง (Toggle Apps Sidebar)"
                >
                  <Menu className="w-5 h-5" />
                </button>
              )}

              <div
                onClick={() => setIsLogoModalOpen(true)}
                className="relative group cursor-pointer shrink-0 transition-transform active:scale-95 p-1 -m-1 rounded-lg hover:bg-[#31393b]/5 flex items-center gap-2.5"
                title="คลิกเพื่อเปลี่ยนหรือดูการตั้งค่ารูปโลโก้ (Change Logo)"
              >
                <KXLogo size="sm" />
                <span className="font-bold text-[#000000] text-sm leading-tight tracking-tight whitespace-nowrap">
                  Knowledge Xchange
                </span>
              </div>

              <div className="hidden sm:flex items-center gap-2 whitespace-nowrap">
                <span className="text-[#999ca3]" aria-hidden="true">·</span>
                <span className="text-xs font-semibold text-[#31393b]">Quotation</span>
                <span className="text-[#999ca3]" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => {
                    if (effectiveStatusMode !== 'realtime') {
                      onOpenSyncModal?.();
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-colors ${
                    effectiveStatusMode === 'realtime'
                      ? 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 cursor-default'
                      : effectiveStatusMode === 'connecting'
                      ? 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 cursor-default'
                      : effectiveStatusMode === 'permission_denied'
                      ? 'bg-[#e16236]/10 text-[#000000] border-[#e16236]/40 hover:bg-[#e16236]/15 cursor-pointer'
                      : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/50 hover:border-[#31393b] cursor-pointer'
                  }`}
                  title={
                    effectiveStatusMode === 'realtime'
                      ? 'เชื่อมต่อเครือข่ายและซิงค์ Firebase Cloud Firestore แบบ Real-time (onSnapshot) อัตโนมัติแล้ว'
                      : effectiveStatusMode === 'connecting'
                      ? 'ออนไลน์แล้ว กำลังเชื่อมต่อ Firebase Cloud Firestore...'
                      : effectiveStatusMode === 'server'
                      ? 'ออนไลน์ผ่าน Server API แล้ว (ยังไม่ได้ล็อกอิน Firebase Auth — คลิกเพื่อเข้าสู่ระบบ Google สำหรับ Cloud Firestore Real-time)'
                      : effectiveStatusMode === 'auth_required'
                      ? 'ออนไลน์แล้ว แต่ยังไม่ได้ล็อกอิน Firebase Auth (คลิกเพื่อเชื่อมต่อ Google สำหรับซิงก์ Cloud Firestore)'
                      : effectiveStatusMode === 'permission_denied'
                      ? 'ออนไลน์แล้ว แต่ติดสิทธิ์ Firestore (permission-denied) — กรุณาตรวจสอบ firestore.rules หรือสิทธิ์บัญชี Google'
                      : 'ไม่มีการเชื่อมต่อเครือข่าย (Browser Offline) — บันทึกข้อมูลในเครื่องไว้ชั่วคราวแล้ว'
                  }
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      isSyncing || effectiveStatusMode === 'connecting'
                        ? 'bg-[#e16236] animate-ping'
                        : effectiveStatusMode === 'realtime'
                        ? 'bg-emerald-600'
                        : effectiveStatusMode === 'permission_denied'
                        ? 'bg-[#e16236]'
                        : 'bg-[#999ca3]'
                    }`}
                  ></span>
                  <span>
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
            <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
              <nav className="flex items-center gap-1.5">
                <button
                  onClick={() => onSelectTab('list')}
                  className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'list'
                      ? 'bg-[#31393b] text-[#ffffff]'
                      : 'text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span className="hidden sm:inline">ใบเสนอราคา</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded font-mono tabular-nums ${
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
                  className={`px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'analytics'
                      ? 'bg-[#31393b] text-[#ffffff]'
                      : 'text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5'
                  }`}
                >
                  <BarChart3 className="w-4 h-4" />
                  <span className="hidden sm:inline">สรุป & ข้อมูล</span>
                </button>

                <button
                  onClick={() => onSelectTab('create')}
                  className={`px-3.5 sm:px-4 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    currentTab === 'create'
                      ? 'bg-[#c95128] text-[#ffffff] ring-2 ring-[#e16236]/25'
                      : 'bg-[#e16236] hover:bg-[#c95128] text-[#ffffff]'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  <span className="hidden md:inline">สร้างใบเสนอราคา</span>
                  <span className="md:hidden">สร้าง</span>
                </button>
              </nav>

              {/* User Profile & Logout */}
              {userProfile && (
                <div className="relative pl-2.5 sm:pl-3 border-l border-[#999ca3]/35">
                  <div
                    onClick={() => setShowUserMenu(!showUserMenu)}
                    className="flex items-center gap-2 p-1 sm:p-1.5 rounded-lg hover:bg-[#31393b]/5 transition-colors cursor-pointer select-none"
                  >
                    <div className="w-8 h-8 rounded-full bg-[#31393b] text-[#ffffff] flex items-center justify-center font-bold text-xs shrink-0">
                      {userProfile.displayName ? userProfile.displayName.charAt(0).toUpperCase() : 'U'}
                    </div>
                    <div className="hidden lg:block text-left">
                      <div className="text-xs font-semibold text-[#000000] leading-tight flex items-center gap-1.5">
                        <span>{userProfile.displayName}</span>
                        <span className="text-[#999ca3]" aria-hidden="true">·</span>
                        {getRoleLabel(userProfile.role)}
                      </div>
                      <div className="text-[10.5px] text-[#31393b]/75 leading-tight truncate max-w-[140px]">
                        {userProfile.email}
                      </div>
                    </div>
                    <ChevronDown className="w-3.5 h-3.5 text-[#999ca3] hidden sm:block" />
                  </div>

                  {/* Dropdown Menu */}
                  {showUserMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-30"
                        onClick={() => setShowUserMenu(false)}
                      ></div>
                      <div className="absolute right-0 mt-2 w-60 bg-[#ffffff] border border-[#999ca3]/45 rounded-xl shadow-lg z-40 py-2 text-xs">
                        <div className="px-3.5 py-2.5 border-b border-[#999ca3]/25">
                          <div className="font-bold text-[#000000]">{userProfile.displayName}</div>
                          <div className="text-[11px] text-[#31393b]/75 truncate">{userProfile.email}</div>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span className="text-[10.5px] text-[#31393b]/70">สิทธิ์:</span>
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
                          className="w-full text-left px-3.5 py-2 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 flex items-center gap-2 font-medium cursor-pointer transition-colors"
                        >
                          <ImageIcon className="w-4 h-4 text-[#e16236]" />
                          <span>เปลี่ยน / อัปโหลดรูปโลโก้</span>
                        </button>

                        {/* Sync Data to Cloud Option in Menu */}
                        <button
                          type="button"
                          onClick={() => {
                            setShowUserMenu(false);
                            onOpenSyncModal?.();
                          }}
                          className="w-full text-left px-3.5 py-2 text-[#31393b] hover:text-[#000000] hover:bg-[#31393b]/5 flex items-center gap-2 font-medium cursor-pointer transition-colors"
                        >
                          <CloudUpload className="w-4 h-4 text-[#e16236]" />
                          <span>Sync Data to Cloud (ส่งข้อมูลขึ้นคลาวด์)</span>
                        </button>

                        <div className="my-1 border-t border-[#999ca3]/25"></div>

                        <button
                          type="button"
                          onClick={() => {
                            setShowUserMenu(false);
                            logout();
                          }}
                          className="w-full text-left px-3.5 py-2 text-[#e16236] hover:bg-[#e16236]/8 flex items-center gap-2 font-semibold cursor-pointer transition-colors"
                        >
                          <LogOut className="w-4 h-4 text-[#e16236]" />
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
};
