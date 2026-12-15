import React, { useState } from 'react';
import {
  X,
  Plus,
  Layers,
  Globe,
  LayoutDashboard,
  ExternalLink,
  Sparkles,
} from 'lucide-react';
import { WorkspaceApp, WorkspaceAppType } from '../types';
import { APP_ICONS } from './Sidebar';

interface AddAppModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveApp: (newApp: WorkspaceApp) => void;
}

const AVAILABLE_ICONS = [
  'FileText',
  'Receipt',
  'Calendar',
  'Users',
  'LayoutDashboard',
  'Globe',
  'Briefcase',
  'ShoppingBag',
  'FolderKanban',
  'Cpu',
  'Database',
  'Layers',
  'Sparkles',
];

const COLOR_OPTIONS = [
  { label: 'สีเหลืองอำพัน', value: 'bg-amber-100 text-amber-900 border-amber-200' },
  { label: 'สีน้ำเงิน', value: 'bg-blue-100 text-blue-900 border-blue-200' },
  { label: 'สีเขียวมรกต', value: 'bg-emerald-100 text-emerald-900 border-emerald-200' },
  { label: 'สีม่วง', value: 'bg-purple-100 text-purple-900 border-purple-200' },
  { label: 'สีส้มพีช', value: 'bg-orange-100 text-orange-900 border-orange-200' },
  { label: 'สีเทากลาง', value: 'bg-neutral-100 text-neutral-800 border-neutral-200' },
];

export const AddAppModal: React.FC<AddAppModalProps> = ({
  isOpen,
  onClose,
  onSaveApp,
}) => {
  const [name, setName] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [iconName, setIconName] = useState('LayoutDashboard');
  const [type, setType] = useState<WorkspaceAppType>('native');
  const [url, setUrl] = useState('');
  const [badge, setBadge] = useState('ใหม่');
  const [color, setColor] = useState(COLOR_OPTIONS[1].value);
  const [description, setDescription] = useState('');

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      alert('กรุณากรอกชื่อแอพพลิเคชัน');
      return;
    }

    if ((type === 'iframe' || type === 'link') && url.trim() && !/^https?:\/\//i.test(url.trim())) {
      alert('กรุณากรอก URL ที่ขึ้นต้นด้วย http:// หรือ https://');
      return;
    }

    const newApp: WorkspaceApp = {
      id: `app_${Date.now()}`,
      name: name.trim(),
      subtitle: subtitle.trim() || undefined,
      iconName,
      type,
      url: url.trim() || undefined,
      badge: badge.trim() || undefined,
      color,
      description: description.trim() || undefined,
      isBuiltIn: false,
      createdAt: new Date().toISOString(),
    };

    onSaveApp(newApp);
    onClose();
  };

  const SelectedIcon = APP_ICONS[iconName] || Layers;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#000000]/60 backdrop-blur-xs overflow-y-auto">
      <div className="bg-[#ffffff] rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden border border-[#999ca3]/40 my-8 animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-6 py-4 bg-[#31393b] text-[#ffffff] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#e16236] flex items-center justify-center text-[#ffffff] shrink-0">
              <Plus className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base tracking-tight">เพิ่มแอพพลิเคชันใหม่</h3>
              <p className="text-xs text-[#ffffff]/75">นำแอพหรือเครื่องมืออื่นๆ มารวมใน Workspace แถบด้านซ้าย</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg hover:bg-[#ffffff]/10 flex items-center justify-center text-[#ffffff]/70 hover:text-[#ffffff] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {/* Live Preview Card */}
          <div className="bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35 flex items-center gap-3">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${color}`}>
              <SelectedIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm text-[#000000] truncate">
                  {name.trim() || 'ตัวอย่างชื่อแอพ'}
                </span>
                {badge && (
                  <span className="text-xs px-2 py-0.5 rounded font-medium bg-[#31393b]/10 text-[#31393b] shrink-0">
                    {badge}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#31393b] truncate mt-0.5">
                {subtitle.trim() || 'คำอธิบายสั้นๆ ของแอพ'}
              </p>
            </div>
          </div>

          {/* App Name & Subtitle */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                ชื่อแอพพลิเคชัน <span className="text-[#e16236]">*</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="เช่น ใบแจ้งหนี้, จองห้อง..."
                className="w-full px-3 py-2 text-sm bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-[#e16236] focus:border-[#e16236]"
                required
              />
            </div>
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                ป้ายกำกับ (Badge)
              </label>
              <input
                type="text"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                placeholder="เช่น ใหม่, Beta, พร้อมใช้"
                className="w-full px-3 py-2 text-sm bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-[#e16236] focus:border-[#e16236]"
              />
            </div>
          </div>

          <div>
            <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
              คำอธิบายย่อ (Subtitle)
            </label>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="เช่น ระบบออกใบแจ้งหนี้อัตโนมัติ"
              className="w-full px-3 py-2 text-sm bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-[#e16236] focus:border-[#e16236]"
            />
          </div>

          {/* App Type */}
          <div>
            <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
              ประเภทการทำงานของแอพ
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setType('native')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  type === 'native'
                    ? 'border-[#31393b] bg-[#31393b] text-[#ffffff] shadow-xs'
                    : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff] text-[#31393b]'
                }`}
              >
                <LayoutDashboard className="w-4 h-4 mb-1.5" />
                <p className="text-[13px] font-bold leading-tight">Workspace Tool</p>
                <p className={`text-xs mt-0.5 ${type === 'native' ? 'text-[#ffffff]/75' : 'text-[#999ca3]'}`}>
                  เครื่องมือในระบบ
                </p>
              </button>

              <button
                type="button"
                onClick={() => setType('iframe')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  type === 'iframe'
                    ? 'border-[#31393b] bg-[#31393b] text-[#ffffff] shadow-xs'
                    : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff] text-[#31393b]'
                }`}
              >
                <Globe className="w-4 h-4 mb-1.5" />
                <p className="text-[13px] font-bold leading-tight">Embedded App</p>
                <p className={`text-xs mt-0.5 ${type === 'iframe' ? 'text-[#ffffff]/75' : 'text-[#999ca3]'}`}>
                  ฝังหน้าเว็บ iFrame
                </p>
              </button>

              <button
                type="button"
                onClick={() => setType('link')}
                className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                  type === 'link'
                    ? 'border-[#31393b] bg-[#31393b] text-[#ffffff] shadow-xs'
                    : 'border-[#999ca3]/45 hover:border-[#31393b] bg-[#ffffff] text-[#31393b]'
                }`}
              >
                <ExternalLink className="w-4 h-4 mb-1.5" />
                <p className="text-[13px] font-bold leading-tight">External Tool</p>
                <p className={`text-xs mt-0.5 ${type === 'link' ? 'text-[#ffffff]/75' : 'text-[#999ca3]'}`}>
                  ลิงก์เปิดแท็บใหม่
                </p>
              </button>
            </div>
          </div>

          {/* URL Input (for iframe or external link) */}
          {(type === 'iframe' || type === 'link') && (
            <div>
              <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
                URL เว็บไซต์ / แอพพลิเคชัน <span className="text-[#e16236]">*</span>
              </label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/app"
                className="w-full px-3 py-2 text-sm bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-[#e16236] focus:border-[#e16236]"
                required={type === 'iframe' || type === 'link'}
              />
              <p className="text-xs text-[#31393b] mt-1.5 leading-relaxed">
                {type === 'iframe'
                  ? 'จะเปิดแสดงผลเป็นหน้าจอทำงานอยู่ภายในแถบเมนูนี้โดยตรง'
                  : 'เมื่อคลิกจะเปิดไปยังหน้าต่างใหม่'}
              </p>
            </div>
          )}

          {/* Icon Selection */}
          <div>
            <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
              เลือกไอคอนแอพ
            </label>
            <div className="flex flex-wrap gap-2">
              {AVAILABLE_ICONS.map((icName) => {
                const IconComp = APP_ICONS[icName] || Layers;
                const isSelected = iconName === icName;
                return (
                  <button
                    key={icName}
                    type="button"
                    onClick={() => setIconName(icName)}
                    className={`w-10 h-10 rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#e16236] text-[#ffffff] shadow-xs ring-2 ring-[#e16236]/40 ring-offset-1'
                        : 'bg-[#f8f9fa] border border-[#999ca3]/35 text-[#31393b] hover:border-[#31393b]'
                    }`}
                    title={icName}
                  >
                    <IconComp className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* Color Selection */}
          <div>
            <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
              โทนสีไอคอน
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {COLOR_OPTIONS.map((c) => (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => setColor(c.value)}
                  className={`p-2 rounded-lg border text-center text-xs font-medium cursor-pointer transition-all ${c.value} ${
                    color === c.value ? 'ring-2 ring-[#e16236] ring-offset-1' : 'opacity-75 hover:opacity-100'
                  }`}
                >
                  {c.label.split(' ')[1] || c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[13px] font-semibold text-[#31393b] mb-1.5">
              รายละเอียดเพิ่มเติม (Description)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="ระบุหน้าที่การทำงาน หรือบันทึกการใช้งานของแอพนี้..."
              className="w-full px-3 py-2 text-sm bg-[#ffffff] text-[#000000] border border-[#999ca3]/55 rounded-lg focus:outline-hidden focus:ring-1 focus:ring-[#e16236] focus:border-[#e16236] resize-none leading-relaxed"
            />
          </div>

          {/* Footer Actions */}
          <div className="pt-3.5 border-t border-[#999ca3]/30 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-[13px] font-semibold text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa] rounded-lg transition-colors cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="px-5 py-2 text-[13px] font-bold text-[#ffffff] bg-[#e16236] hover:bg-[#c95128] rounded-lg shadow-xs transition-all cursor-pointer flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>บันทึกและเพิ่มเข้าแถบซ้าย</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
