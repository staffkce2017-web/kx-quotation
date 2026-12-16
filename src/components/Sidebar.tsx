import React from 'react';
import {
  FileText,
  Receipt,
  Calendar,
  Users,
  LayoutDashboard,
  Globe,
  Briefcase,
  ShoppingBag,
  FolderKanban,
  Cpu,
  Database,
  Plus,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Layers,
  Sparkles,
  X,
  Trash2,
} from 'lucide-react';
import { WorkspaceApp } from '../types';
import { KXLogo } from './KXLogo';

interface SidebarProps {
  apps: WorkspaceApp[];
  activeAppId: string;
  onSelectApp: (appId: string) => void;
  onAddApp: () => void;
  onDeleteCustomApp?: (appId: string) => void;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isMobileOpen: boolean;
  onCloseMobile: () => void;
  quotationCount?: number;
}

export const APP_ICONS: Record<string, React.ElementType> = {
  FileText,
  Receipt,
  Calendar,
  Users,
  LayoutDashboard,
  Globe,
  Briefcase,
  ShoppingBag,
  FolderKanban,
  Cpu,
  Database,
  Layers,
  Sparkles,
};

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  apps,
  activeAppId,
  onSelectApp,
  onAddApp,
  onDeleteCustomApp,
  isCollapsed,
  onToggleCollapse,
  isMobileOpen,
  onCloseMobile,
  quotationCount,
}) => {
  const renderAppIcon = (iconName: string, className = 'w-4 h-4') => {
    const IconComponent = APP_ICONS[iconName] || Layers;
    return <IconComponent className={className} />;
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#ffffff] border-r border-[#999ca3]/35 select-none">
      {/* Top Header / Branding */}
      <div className={`flex items-center justify-between border-b border-[#999ca3]/35 min-h-[72px] py-2.5 transition-all ${
        isCollapsed ? 'px-3 justify-center' : 'px-4'
      }`}>
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="shrink-0 flex items-center justify-center">
            <KXLogo size="sm" />
          </div>
          {!isCollapsed && (
            <div className="flex flex-col min-w-0">
              <span className="font-bold text-[#000000] text-[15px] tracking-tight leading-snug truncate">
                Knowledge Xchange
              </span>
              <span className="text-[13px] text-[#31393b]/80 font-medium leading-snug truncate">
                Multi-App Workspace
              </span>
            </div>
          )}
        </div>

        {/* Desktop Collapse Toggle */}
        <button
          onClick={onToggleCollapse}
          className={`hidden md:flex items-center justify-center w-8 h-8 rounded-lg text-[#999ca3] hover:text-[#000000] hover:bg-[#31393b]/5 transition-colors cursor-pointer shrink-0 ${
            isCollapsed ? 'hidden' : ''
          }`}
          title={isCollapsed ? 'ขยายเมนู (Expand)' : 'ย่อเมนู (Collapse)'}
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        {/* Mobile Close Button */}
        <button
          onClick={onCloseMobile}
          className="md:hidden flex items-center justify-center w-8 h-8 rounded-lg text-[#31393b] hover:bg-[#31393b]/5 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* App List Section */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-2 scrollbar-thin">
        {!isCollapsed && (
          <div className="px-2 pt-1 pb-1.5 flex items-center justify-between">
            <span className="text-[13px] font-semibold text-[#31393b]/80">
              แอพพลิเคชัน
            </span>
            <span className="text-[13px] text-[#31393b]/80 font-mono tabular-nums font-semibold">
              {apps.length}
            </span>
          </div>
        )}

        <div className="space-y-2">
          {apps.map((app) => {
            const isActive = app.id === activeAppId;
            const isQuotation = app.id === 'quotation';

            return (
              <div
                key={app.id}
                className="relative group"
              >
                <button
                  onClick={() => {
                    onSelectApp(app.id);
                    onCloseMobile();
                  }}
                  className={`w-full flex items-center gap-3 rounded-xl transition-colors cursor-pointer text-left ${
                    isCollapsed ? 'p-2.5 justify-center' : 'px-3.5 py-3'
                  } ${
                    isActive
                      ? 'bg-[#31393b] text-[#ffffff] font-semibold'
                      : 'text-[#31393b] hover:bg-[#31393b]/5 hover:text-[#000000]'
                  }`}
                  title={isCollapsed ? `${app.name} - ${app.subtitle || ''}` : undefined}
                >
                  {/* App Icon */}
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                      isActive
                        ? 'bg-[#e16236] text-[#ffffff]'
                        : isQuotation
                        ? 'bg-[#e16236]/12 text-[#e16236]'
                        : 'bg-[#31393b]/8 text-[#31393b]'
                    }`}
                  >
                    {renderAppIcon(app.iconName, 'w-4 h-4')}
                  </div>

                  {/* App Details (when expanded) */}
                  {!isCollapsed && (
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[15px] truncate font-semibold leading-snug">
                          {app.name}
                        </span>
                        {isQuotation && quotationCount !== undefined && quotationCount > 0 && (
                          <span className={`text-[13px] px-2.5 py-0.5 rounded-md font-bold tabular-nums leading-tight shrink-0 ${
                            isActive ? 'bg-[#e16236] text-[#ffffff]' : 'bg-[#31393b]/10 text-[#31393b]'
                          }`}>
                            {quotationCount}
                          </span>
                        )}
                        {!isQuotation && app.badge && (
                          <span className={`text-[13px] font-medium shrink-0 ${
                            isActive ? 'text-[#ffffff]/85' : 'text-[#31393b]/80'
                          }`}>
                            {app.badge}
                          </span>
                        )}
                      </div>
                      {app.subtitle && (
                        <p className={`text-[13px] truncate leading-snug mt-0.5 ${
                          isActive ? 'text-[#ffffff]/85' : 'text-[#31393b]/75'
                        }`}>
                          {app.subtitle}
                        </p>
                      )}
                    </div>
                  )}

                  {/* External link indicator */}
                  {!isCollapsed && app.type === 'link' && (
                    <ExternalLink className={`w-4 h-4 shrink-0 ${isActive ? 'text-[#ffffff]/75' : 'text-[#999ca3]'}`} />
                  )}
                </button>

                {/* Delete button for custom user-created apps */}
                {!app.isBuiltIn && onDeleteCustomApp && !isCollapsed && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`คุณต้องการลบแอพ "${app.name}" ออกจากเมนูหรือไม่?`)) {
                        onDeleteCustomApp(app.id);
                      }
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 p-1.5 rounded-md text-[#999ca3] hover:text-[#e16236] hover:bg-[#31393b]/10 transition-opacity cursor-pointer"
                    title="ลบแอพนี้"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                {/* Collapsed Tooltip */}
                {isCollapsed && (
                  <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-3 py-2 bg-[#31393b] text-[#ffffff] text-sm rounded-lg shadow-lg opacity-0 pointer-events-none group-hover:opacity-100 transition-opacity whitespace-nowrap z-50">
                    <p className="font-semibold">{app.name}</p>
                    {app.subtitle && <p className="text-[13px] text-[#ffffff]/80">{app.subtitle}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add New App Trigger */}
        <div className="pt-2">
          <button
            onClick={onAddApp}
            className={`w-full flex items-center gap-2.5 rounded-xl border border-dashed border-[#999ca3]/55 text-[#31393b] hover:text-[#e16236] hover:border-[#e16236] hover:bg-[#e16236]/5 transition-colors cursor-pointer ${
              isCollapsed ? 'p-2.5 justify-center' : 'px-3.5 py-3 text-[15px] font-semibold'
            }`}
            title="เพิ่มแอพใหม่ (Add App)"
          >
            <div className="w-8 h-8 rounded-lg bg-[#31393b]/6 flex items-center justify-center shrink-0">
              <Plus className="w-4 h-4" />
            </div>
            {!isCollapsed && (
              <span className="truncate">เพิ่มแอพใหม่...</span>
            )}
          </button>
        </div>
      </div>

      {/* Bottom Footer / Collapse Toggle in Collapsed Mode */}
      <div className="p-3.5 border-t border-[#999ca3]/35">
        {isCollapsed ? (
          <button
            onClick={onToggleCollapse}
            className="w-full flex items-center justify-center p-2 rounded-lg text-[#999ca3] hover:text-[#000000] hover:bg-[#31393b]/5 transition-colors cursor-pointer"
            title="ขยายเมนู (Expand Sidebar)"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        ) : (
          <div className="px-2 py-1 text-[13px] text-[#31393b]/80 flex items-center justify-between">
            <span className="font-medium">KX Portal</span>
            <button
              onClick={onToggleCollapse}
              className="text-[#31393b] hover:text-[#e16236] flex items-center gap-1 cursor-pointer font-semibold transition-colors"
            >
              <span>ย่อแถบ</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:block shrink-0 transition-all duration-200 ease-in-out h-screen sticky top-0 z-30 ${
          isCollapsed ? 'w-[72px]' : 'w-72'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay Drawer */}
      {isMobileOpen && (
        <div className="md:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-[#000000]/45 backdrop-blur-xs transition-opacity"
            onClick={onCloseMobile}
          />
          <div className="relative w-72 max-w-[85vw] h-full shadow-2xl z-10 animate-in slide-in-from-left duration-200">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
});
