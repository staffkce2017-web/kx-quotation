import React, { useState } from 'react';
import {
  WorkspaceApp,
  Quotation,
} from '../types';
import {
  ExternalLink,
  RefreshCw,
  ArrowLeft,
  FileText,
  Receipt,
  Calendar,
  Users,
  Building2,
  CheckCircle2,
  Clock,
  Layers,
  Sparkles,
  ArrowUpRight,
  ShieldCheck,
  Search,
  Plus,
} from 'lucide-react';
import { APP_ICONS } from './Sidebar';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';

interface AppWorkspaceViewProps {
  app: WorkspaceApp;
  onBackToQuotation: () => void;
  quotations: Quotation[];
  onSelectQuotation?: (q: Quotation) => void;
}

export const AppWorkspaceView: React.FC<AppWorkspaceViewProps> = ({
  app,
  onBackToQuotation,
  quotations,
  onSelectQuotation,
}) => {
  const [iframeKey, setIframeKey] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');

  const AppIcon = APP_ICONS[app.iconName] || Layers;

  // Confirmed / Paid quotations for Invoicing module
  const billableQuotations = quotations.filter(
    (q) => q.status === 'CONFIRMED' || q.status === 'PAID' || q.status === 'COMPLETED'
  );

  // Corporate Customers extracted from quotations for CRM module
  const uniqueCustomers = React.useMemo(() => {
    const map = new Map<string, {
      name: string;
      taxId: string;
      address: string;
      contactPerson?: string;
      phone?: string;
      email?: string;
      quoteCount: number;
      totalSpend: number;
      lastDate: string;
    }>();

    quotations.forEach((q) => {
      const name = q.customer?.name?.trim();
      if (!name) return;
      const existing = map.get(name);
      const total = q.items.reduce((sum, it) => sum + (it.amount || 0), 0);
      if (existing) {
        existing.quoteCount += 1;
        existing.totalSpend += total;
        if (q.issueDate > existing.lastDate) {
          existing.lastDate = q.issueDate;
        }
      } else {
        map.set(name, {
          name,
          taxId: q.customer.taxId || '-',
          address: q.customer.address || '-',
          contactPerson: q.customer.contactPerson,
          phone: q.customer.mobile || q.customer.phone,
          email: q.customer.email,
          quoteCount: 1,
          totalSpend: total,
          lastDate: q.issueDate,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => b.totalSpend - a.totalSpend);
  }, [quotations]);

  return (
    <div className="flex-1 flex flex-col min-w-0 bg-[#f8f9fa] min-h-screen">
      {/* App Workspace Top Bar */}
      <header className="bg-[#ffffff] border-b border-[#999ca3]/35 px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 sticky top-0 z-20">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <button
            onClick={onBackToQuotation}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#999ca3]/50 text-sm font-semibold text-[#31393b] hover:text-[#000000] hover:border-[#31393b] bg-[#ffffff] transition-colors cursor-pointer shrink-0 whitespace-nowrap"
            title="กลับไปที่แอพ Quotation"
          >
            <ArrowLeft className="w-4 h-4" />
            <span className="hidden sm:inline">กลับไปที่ Quotation</span>
          </button>

          <div className="h-5 w-px bg-[#999ca3]/35 hidden sm:block shrink-0" />

          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0 bg-[#31393b]/8 text-[#31393b] border border-[#999ca3]/30">
              <AppIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="font-bold text-[17px] text-[#000000] truncate">
                  {app.name}
                </h1>
                {app.badge && (
                  <span className="text-[13px] font-medium text-[#31393b]/75 shrink-0">
                    · {app.badge}
                  </span>
                )}
              </div>
              {app.subtitle && (
                <p className="text-[13px] text-[#31393b]/75 truncate">{app.subtitle}</p>
              )}
            </div>
          </div>
        </div>

        {/* Right Action Buttons */}
        <div className="flex items-center gap-2 shrink-0">
          {app.type === 'iframe' && app.url && (
            <button
              onClick={() => setIframeKey((prev) => prev + 1)}
              className="p-2.5 rounded-lg border border-[#999ca3]/50 text-[#31393b] hover:text-[#000000] hover:border-[#31393b] bg-[#ffffff] transition-colors cursor-pointer"
              title="รีเฟรชหน้าเว็บ"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          )}

          {app.url && (
            <a
              href={app.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] text-sm font-semibold transition-colors cursor-pointer no-underline whitespace-nowrap"
            >
              <span>เปิดในแท็บใหม่</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
        </div>
      </header>

      {/* Main Content Body */}
      <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
        {/* Case 1: Embedded iFrame App */}
        {app.type === 'iframe' && app.url && (
          <div className="w-full h-[calc(100vh-140px)] min-h-[600px] bg-[#ffffff] rounded-xl border border-[#999ca3]/40 overflow-hidden flex flex-col">
            <iframe
              key={iframeKey}
              src={app.url}
              title={app.name}
              className="w-full h-full flex-1 border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups"
            />
          </div>
        )}

        {/* Case 2: External Link App */}
        {app.type === 'link' && (
          <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/40 p-8 sm:p-12 text-center max-w-xl mx-auto space-y-5">
            <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border border-[#999ca3]/35 bg-[#31393b]/8 text-[#31393b]">
              <AppIcon className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-[#000000]">{app.name}</h2>
              <p className="text-sm text-[#31393b]/75">{app.subtitle || 'แอพพลิเคชันภายนอกระบบ'}</p>
              {app.description && (
                <p className="text-sm text-[#31393b] pt-2 leading-relaxed">{app.description}</p>
              )}
            </div>

            <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-3">
              <a
                href={app.url}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto px-6 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors no-underline"
              >
                <span>เปิดใช้งาน {app.name}</span>
                <ArrowUpRight className="w-4 h-4" />
              </a>
              <button
                onClick={onBackToQuotation}
                className="w-full sm:w-auto px-5 py-2.5 border border-[#999ca3]/50 hover:border-[#31393b] bg-[#ffffff] text-[#31393b] rounded-lg text-sm font-semibold cursor-pointer transition-colors"
              >
                กลับไปที่ Quotation
              </button>
            </div>
          </div>
        )}

        {/* Case 3: Native Built-in Modules */}
        {app.type === 'native' && app.id === 'invoice' && (
          <div className="space-y-6">
            {/* Header banner */}
            <div className="bg-[#ffffff] p-6 rounded-xl border border-[#999ca3]/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="p-2 rounded-lg bg-[#e16236]/12 text-[#e16236]">
                    <Receipt className="w-4 h-4" />
                  </span>
                  <h2 className="text-lg font-bold text-[#000000]">Invoice & Billing Manager</h2>
                  <span className="text-xs text-[#31393b]/75 font-medium">
                    · เชื่อมต่อข้อมูล Quotation
                  </span>
                </div>
                <p className="text-sm text-[#31393b]/80 leading-relaxed">
                  ระบบออกใบแจ้งหนี้ ใบวางบิล และใบเสร็จรับเงินที่ดึงข้อมูลจากใบเสนอราคาที่ลูกค้าอนุมัติแล้ว
                </p>
              </div>

              <button
                onClick={onBackToQuotation}
                className="px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-sm font-semibold transition-colors shrink-0 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileText className="w-4 h-4" />
                <span>ไปที่รายการใบเสนอราคา</span>
              </button>
            </div>

            {/* Invoicing Stat Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
                <p className="text-[15px] text-[#31393b] font-semibold">ใบเสนอราคาที่ยืนยันแล้ว (พร้อมออกบิล)</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#000000] mt-1.5">{billableQuotations.length} รายการ</p>
                <p className="text-[13px] text-emerald-700 mt-1.5 flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4" /> ยืนยันจากลูกค้าเรียบร้อย
                </p>
              </div>

              <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
                <p className="text-[15px] text-[#31393b] font-semibold">ยอดเงินรวมที่พร้อมวางบิล</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#000000] mt-1.5">
                  ฿{formatCurrency(billableQuotations.reduce((sum, q) => sum + q.items.reduce((s, it) => s + it.amount, 0), 0))}
                </p>
                <p className="text-[13px] text-[#31393b]/75 mt-1.5">คำนวณจากยอดสุทธิในใบเสนอราคา</p>
              </div>

              <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
                <p className="text-[15px] text-[#31393b] font-semibold">สลิปการชำระเงินที่แนบแล้ว</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-[#000000] mt-1.5">
                  {quotations.filter((q) => q.paymentSlip).length} รายการ
                </p>
                <p className="text-[13px] text-emerald-700 mt-1.5 flex items-center gap-1.5 font-medium">
                  <ShieldCheck className="w-4 h-4" /> ตรวจสอบสลิปผ่านระบบ
                </p>
              </div>
            </div>

            {/* List of billable quotations */}
            <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/40 overflow-hidden">
              <div className="p-4 sm:p-5 border-b border-[#999ca3]/25 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-[17px] text-[#000000]">รายการใบเสนอราคาที่พร้อมวางบิล / ออกใบแจ้งหนี้</h3>
                  <p className="text-[15px] text-[#31393b]/75 mt-0.5">คลิกที่รายการเพื่อดูเอกสารหรือดำเนินการต่อ</p>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse leading-relaxed">
                  <thead>
                    <tr className="border-b border-[#999ca3]/35 bg-[#f8f9fa] text-[#31393b] font-semibold">
                      <th className="py-3.5 px-4">เลขที่ใบเสนอราคา</th>
                      <th className="py-3.5 px-4">ลูกค้า / หน่วยงาน</th>
                      <th className="py-3.5 px-4">ชื่องาน</th>
                      <th className="py-3.5 px-4">วันที่ออก</th>
                      <th className="py-3.5 px-4 text-right">ยอดสุทธิ</th>
                      <th className="py-3.5 px-4 text-center">การดำเนินการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#999ca3]/20">
                    {billableQuotations.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-[#31393b]/70 text-[15px]">
                          ยังไม่มีใบเสนอราคาในสถานะยืนยันหรือชำระเงินแล้ว
                        </td>
                      </tr>
                    ) : (
                      billableQuotations.map((q) => {
                        const total = q.items.reduce((sum, it) => sum + it.amount, 0);
                        return (
                          <tr key={q.id} className="hover:bg-[#f8f9fa] transition-colors">
                            <td className="py-4 px-4 font-mono font-bold text-[#000000] tabular-nums whitespace-nowrap">{q.quoteNumber}</td>
                            <td className="py-4 px-4 text-[#000000] font-medium">{q.customer.name}</td>
                            <td className="py-4 px-4 text-[#31393b] truncate max-w-xs">{q.jobTitle}</td>
                            <td className="py-4 px-4 text-[#31393b]/80 tabular-nums whitespace-nowrap">{formatThaiDate(q.issueDate)}</td>
                            <td className="py-4 px-4 text-right font-mono font-bold text-[#000000] tabular-nums whitespace-nowrap">
                              ฿{formatCurrency(total)}
                            </td>
                            <td className="py-4 px-4 text-center whitespace-nowrap">
                              <button
                                onClick={() => {
                                  if (onSelectQuotation) {
                                    onSelectQuotation(q);
                                  } else {
                                    onBackToQuotation();
                                  }
                                }}
                                className="px-4 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-sm font-semibold transition-colors cursor-pointer"
                              >
                                ดูเอกสาร
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Case 4: Native Customer CRM Module */}
        {app.type === 'native' && app.id === 'crm' && (
          <div className="space-y-6">
            <div className="bg-[#ffffff] p-6 rounded-xl border border-[#999ca3]/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="p-2 rounded-lg bg-[#e16236]/12 text-[#e16236]">
                    <Users className="w-4 h-4" />
                  </span>
                  <h2 className="text-lg font-bold text-[#000000]">Customer CRM Directory</h2>
                  <span className="text-[13px] text-[#31393b]/75 font-semibold tabular-nums">
                    · {uniqueCustomers.length} องค์กร
                  </span>
                </div>
                <p className="text-[15px] text-[#31393b]/80 leading-relaxed">
                  ฐานข้อมูลลูกค้าองค์กรและประวัติการใช้บริการที่รวบรวมจากใบเสนอราคาทั้งหมด
                </p>
              </div>

              {/* Search Box */}
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#999ca3]" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="ค้นหาชื่อลูกค้า, ผู้ติดต่อ..."
                  className="w-full pl-10 pr-3.5 py-2.5 text-[15px] bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[#000000] placeholder-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15"
                />
              </div>
            </div>

            {/* Customers Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {uniqueCustomers
                .filter((c) =>
                  !searchTerm.trim() ||
                  c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                  (c.contactPerson && c.contactPerson.toLowerCase().includes(searchTerm.toLowerCase()))
                )
                .map((customer) => (
                  <div
                    key={customer.name}
                    className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40 hover:border-[#31393b] transition-colors space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-11 h-11 rounded-xl bg-[#31393b] text-[#ffffff] flex items-center justify-center font-bold text-sm shrink-0">
                        {customer.name.slice(0, 2)}
                      </div>
                      <span className="text-[13px] text-[#31393b] font-semibold tabular-nums">
                        {customer.quoteCount} ใบเสนอราคา
                      </span>
                    </div>

                    <div>
                      <h4 className="font-bold text-base text-[#000000] line-clamp-1">{customer.name}</h4>
                      <p className="text-[13px] text-[#31393b]/75 mt-1 line-clamp-2 leading-relaxed">{customer.address}</p>
                    </div>

                    <div className="pt-3 border-t border-[#999ca3]/25 text-sm space-y-1.5 text-[#31393b] leading-relaxed">
                      {customer.contactPerson && (
                        <p><span className="text-[#31393b]/70">ผู้ติดต่อ:</span> {customer.contactPerson}</p>
                      )}
                      {customer.phone && (
                        <p><span className="text-[#31393b]/70">โทร:</span> {customer.phone}</p>
                      )}
                      <p className="pt-1 font-bold font-mono tabular-nums text-[15px] text-[#000000]">
                        <span className="font-sans text-[13px] text-[#31393b]/70 font-normal">ยอดรวม:</span> ฿{formatCurrency(customer.totalSpend)}
                      </p>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Case 5: Native Venue & Room Booking Module */}
        {app.type === 'native' && app.id === 'booking' && (
          <div className="space-y-6">
            <div className="bg-[#ffffff] p-6 rounded-xl border border-[#999ca3]/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="p-2 rounded-lg bg-[#e16236]/12 text-[#e16236]">
                    <Calendar className="w-4 h-4" />
                  </span>
                  <h2 className="text-lg font-bold text-[#000000]">KX Venue & Room Booking</h2>
                  <span className="text-xs text-[#31393b]/75 font-medium">
                    · อาคารเคเอกซ์
                  </span>
                </div>
                <p className="text-sm text-[#31393b]/80 leading-relaxed">
                  ปฏิทินตรวจสอบห้องสัมมนา ห้องประชุม และพื้นที่จัดงาน พร้อมอ้างอิงใบเสนอราคา
                </p>
              </div>

              <button
                onClick={onBackToQuotation}
                className="px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-sm font-semibold transition-colors shrink-0 cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>สร้างใบเสนอราคาจองห้อง</span>
              </button>
            </div>

            {/* Room Categories */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { name: 'ห้องสัมมนา X11.1 - X11.4', floor: 'ชั้น 11', cap: '40 - 150 ท่าน', tag: 'ยอดนิยม' },
                { name: 'ห้องประชุมขนาดใหญ่ FL.7', floor: 'ชั้น 7', cap: '80 - 200 ท่าน', tag: 'Conference' },
                { name: 'พื้นที่จัดแสดง Exhibition FL.1', floor: 'ชั้น 1', cap: '150 - 300 ท่าน', tag: 'Hall' },
                { name: 'ห้องประชุม Executive FL.17', floor: 'ชั้น 17', cap: '20 - 50 ท่าน', tag: 'VIP' },
              ].map((room) => (
                <div key={room.name} className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#e16236]">
                      {room.tag}
                    </span>
                    <span className="text-xs font-semibold text-[#31393b]/75">{room.floor}</span>
                  </div>
                  <h4 className="font-bold text-sm text-[#000000]">{room.name}</h4>
                  <p className="text-xs text-[#31393b]/75">ความจุ: {room.cap}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Case 6: Custom Added App (General) */}
        {app.type === 'native' && !['invoice', 'crm', 'booking'].includes(app.id) && (
          <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/40 p-8 text-center max-w-xl mx-auto space-y-5">
            <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center border border-[#999ca3]/35 bg-[#31393b]/8 text-[#31393b]">
              <AppIcon className="w-8 h-8" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-[#000000]">{app.name}</h2>
              <p className="text-sm text-[#31393b]/75">{app.subtitle || 'เครื่องมือประจำเวิร์กสเปซ'}</p>
              {app.description && (
                <p className="text-sm text-[#31393b] pt-2 leading-relaxed">{app.description}</p>
              )}
            </div>

            <div className="pt-4 flex items-center justify-center gap-3">
              <button
                onClick={onBackToQuotation}
                className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-sm font-semibold cursor-pointer transition-colors"
              >
                กลับไปที่ Quotation
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
