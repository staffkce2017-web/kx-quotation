import React, { useState, useMemo, useEffect, useDeferredValue } from 'react';
import { Quotation, QuotationStatus } from '../types';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import { exportQuotationsToCSV, exportDetailedItemsCSV } from '../utils/csvExport';
import {
  loadPreparedByPresets,
  PREPARED_BY_PRESETS_STORAGE_KEY,
  PREPARED_BY_REMOVED_STORAGE_KEY,
  SignerPreset,
  getQuotationPreparedBy,
  isMatchingPreparedBy,
  findPreparedPreset,
  buildPreparedByFilterOptions,
} from '../utils/signerPresets';
import {
  BarChart3,
  Download,
  Upload,
  Calendar,
  DollarSign,
  CheckCircle,
  Clock,
  TrendingUp,
  FileSpreadsheet,
  Building2,
  PieChart,
  Search,
  Filter,
  CheckCircle2,
  FileDown,
  UserCheck,
  Users,
  XCircle,
  RotateCcw,
} from 'lucide-react';

interface DataAnalyticsViewProps {
  quotations: Quotation[];
  onImportQuotations?: (imported: Quotation[]) => void;
  onSelectQuotation: (quotation: Quotation) => void;
}

export { getQuotationPreparedBy, isMatchingPreparedBy };

export const DataAnalyticsView: React.FC<DataAnalyticsViewProps> = React.memo(({
  quotations,
  onImportQuotations,
  onSelectQuotation,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [preparedByFilter, setPreparedByFilter] = useState<string>('ALL');

  const [preparedByPresets, setPreparedByPresets] = useState<SignerPreset[]>(loadPreparedByPresets);

  useEffect(() => {
    const handlePresetsUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<SignerPreset[]>;
      if (Array.isArray(customEvent.detail)) {
        setPreparedByPresets(customEvent.detail);
      } else {
        setPreparedByPresets(loadPreparedByPresets());
      }
    };
    const handleStorageUpdate = (e: StorageEvent) => {
      if (
        e.key === PREPARED_BY_PRESETS_STORAGE_KEY ||
        e.key === PREPARED_BY_REMOVED_STORAGE_KEY
      ) {
        setPreparedByPresets(loadPreparedByPresets());
      }
    };
    window.addEventListener('kx_prepared_by_presets_updated', handlePresetsUpdate);
    window.addEventListener('storage', handleStorageUpdate);
    return () => {
      window.removeEventListener('kx_prepared_by_presets_updated', handlePresetsUpdate);
      window.removeEventListener('storage', handleStorageUpdate);
    };
  }, []);

  // Dynamic Prepared By Options List
  const preparedByOptions = useMemo(() => {
    return buildPreparedByFilterOptions(quotations, preparedByPresets);
  }, [quotations, preparedByPresets]);

  useEffect(() => {
    if (preparedByFilter !== 'ALL' && !preparedByOptions.includes(preparedByFilter)) {
      setPreparedByFilter('ALL');
    }
  }, [preparedByFilter, preparedByOptions]);

  // Prepared By Summary Breakdown (All quotations grouped by Prepared By)
  const preparedByBreakdown = useMemo(() => {
    const map: Record<
      string,
      {
        name: string;
        totalQuotes: number;
        totalRevenue: number;
        paidRevenue: number;
        confirmedRevenue: number;
        draftRevenue: number;
      }
    > = {};

    quotations.forEach((q) => {
      const rawName = getQuotationPreparedBy(q);
      const matchedPreset =
        rawName && rawName !== 'ไม่ระบุผู้จัดทำ'
          ? findPreparedPreset(rawName, preparedByPresets)
          : undefined;
      const prepName = matchedPreset?.name || rawName;
      const quoteTotal = q.items.reduce((s, i) => s + i.amount, 0);

      if (!map[prepName]) {
        map[prepName] = {
          name: prepName,
          totalQuotes: 0,
          totalRevenue: 0,
          paidRevenue: 0,
          confirmedRevenue: 0,
          draftRevenue: 0,
        };
      }

      map[prepName].totalQuotes += 1;
      map[prepName].totalRevenue += quoteTotal;
      if (q.status === 'PAID') {
        map[prepName].paidRevenue += quoteTotal;
      } else if (q.status === 'CONFIRMED') {
        map[prepName].confirmedRevenue += quoteTotal;
      } else if (q.status === 'DRAFT') {
        map[prepName].draftRevenue += quoteTotal;
      }
    });

    return Object.values(map).sort((a, b) => b.totalRevenue - a.totalRevenue);
  }, [quotations, preparedByPresets]);

  const totalAllRevenue = useMemo(
    () => quotations.reduce((sum, q) => sum + q.items.reduce((s, i) => s + i.amount, 0), 0),
    [quotations]
  );

  const preparedByCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const name of preparedByOptions) {
      let count = 0;
      for (const q of quotations) {
        if (isMatchingPreparedBy(getQuotationPreparedBy(q), name)) count++;
      }
      counts.set(name, count);
    }
    return counts;
  }, [quotations, preparedByOptions]);

  // Filtered quotations for analytics, metrics, charts and export
  const filteredQuotations = useMemo(() => {
    const s = (deferredSearchTerm || '').trim().toLowerCase();
    return quotations.filter((q) => {
      const matchSearch =
        !s ||
        (q.quoteNumber || '').toLowerCase().includes(s) ||
        (q.customer?.name || '').toLowerCase().includes(s) ||
        (q.jobTitle || '').toLowerCase().includes(s) ||
        (q.customer?.contactPerson || '').toLowerCase().includes(s);

      const matchStatus = statusFilter === 'ALL' || q.status === statusFilter;

      const qPrep = getQuotationPreparedBy(q);
      const matchPreparedBy = isMatchingPreparedBy(qPrep, preparedByFilter);

      return matchSearch && matchStatus && matchPreparedBy;
    });
  }, [quotations, deferredSearchTerm, statusFilter, preparedByFilter]);

  // Computed KPI Metrics (Dynamic based on filteredQuotations)
  const metrics = useMemo(() => {
    let totalQuotedValue = 0;
    let paidRevenue = 0;
    let confirmedPendingRevenue = 0;
    let draftValue = 0;
    let paidCount = 0;
    let confirmedCount = 0;

    filteredQuotations.forEach((q) => {
      const quoteTotal = q.items.reduce((s, i) => s + i.amount, 0);
      totalQuotedValue += quoteTotal;

      if (q.status === 'PAID') {
        paidRevenue += quoteTotal;
        paidCount++;
      } else if (q.status === 'CONFIRMED') {
        confirmedPendingRevenue += quoteTotal;
        confirmedCount++;
      } else if (q.status === 'DRAFT') {
        draftValue += quoteTotal;
      }
    });

    const activeCount = filteredQuotations.length;
    const conversionRate = activeCount > 0 ? ((paidCount + confirmedCount) / activeCount) * 100 : 0;

    return {
      totalQuotedValue,
      paidRevenue,
      confirmedPendingRevenue,
      draftValue,
      totalCount: activeCount,
      paidCount,
      confirmedCount,
      conversionRate,
    };
  }, [filteredQuotations]);

  // Room / Resource Breakdown (Dynamic based on filteredQuotations)
  const resourceBreakdown = useMemo(() => {
    const map: Record<string, { count: number; totalRevenue: number }> = {};

    filteredQuotations.forEach((q) => {
      q.items.forEach((item) => {
        // Group by simplified key
        let key = item.description || '';
        if (key.includes('X11.2')) key = 'ห้องประชุม X11.2 (ชั้น 11)';
        else if (key.includes('Auditorium')) key = 'ห้อง Auditorium (ชั้น 7)';
        else if (key.includes('X10.1')) key = 'ห้อง Workshop X10.1 (ชั้น 10)';
        else if (key.includes('Boardroom')) key = 'ห้องประชุม Boardroom X14';
        else if (key.includes('ทีวี')) key = 'จอทีวี 55 นิ้ว';
        else if (key.includes('โปรเจคเตอร์')) key = 'ชุดโปรเจคเตอร์';
        else if (key.includes('เครื่องเสียง')) key = 'ชุดเครื่องเสียง';
        else if (key.includes('จั๊มไฟ')) key = 'ค่าจั๊มไฟ/เบรคเกอร์';

        if (!map[key]) {
          map[key] = { count: 0, totalRevenue: 0 };
        }
        map[key].count += item.quantity;
        map[key].totalRevenue += item.amount;
      });
    });

    return Object.entries(map).sort((a, b) => b[1].totalRevenue - a[1].totalRevenue);
  }, [filteredQuotations]);

  // Top Customers Breakdown (Dynamic based on filteredQuotations)
  const topCustomers = useMemo(() => {
    const map: Record<string, { name: string; quotesCount: number; totalAmount: number; status: string }> = {};

    filteredQuotations.forEach((q) => {
      const name = q.customer.name;
      const total = q.items.reduce((s, i) => s + i.amount, 0);

      if (!map[name]) {
        map[name] = { name, quotesCount: 0, totalAmount: 0, status: q.status };
      }
      map[name].quotesCount += 1;
      map[name].totalAmount += total;
    });

    return Object.values(map).sort((a, b) => b.totalAmount - a.totalAmount);
  }, [filteredQuotations]);

  // Handle JSON Import
  const handleJSONImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const parsed = JSON.parse(event.target?.result as string);
          if (Array.isArray(parsed)) {
            onImportQuotations?.(parsed);
            alert(`นำเข้าข้อมูลใบเสนอราคาสำเร็จ ${parsed.length} รายการ`);
          } else {
            alert('รูปแบบไฟล์ JSON ไม่ถูกต้อง (ต้องเป็น array ของใบเสนอราคา)');
          }
        } catch (err) {
          alert('เกิดข้อผิดพลาดในการอ่านไฟล์ JSON');
        }
      };
      reader.readAsText(file);
    }
  };

  // Handle JSON Export Backup
  const handleJSONBackup = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(quotations, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `kx_quotations_backup_${new Date().toISOString().split('T')[0]}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const hasActiveFilters = preparedByFilter !== 'ALL' || statusFilter !== 'ALL' || searchTerm.trim() !== '';

  const handleResetFilters = () => {
    setPreparedByFilter('ALL');
    setStatusFilter('ALL');
    setSearchTerm('');
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Master Filter Bar */}
      <div className="bg-[#ffffff] p-5 sm:p-6 rounded-xl border border-[#999ca3]/40 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#000000] flex items-center gap-2.5">
              <BarChart3 className="w-6 h-6 text-[#e16236] shrink-0" />
              <span>สรุปข้อมูลและประมวลผล (Analytics & Data Hub)</span>
            </h2>
            <p className="text-[15px] text-[#31393b]/85 mt-1.5 leading-relaxed">
              ภาพรวมมูลค่าใบเสนอราคา สถิติการใช้ห้องประชุม และเครื่องมือส่งออกข้อมูลตามผู้จัดทำ
            </p>
          </div>

          {/* Data Processing & Export Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => exportQuotationsToCSV(filteredQuotations, 'kx_quotations_summary.csv')}
              className="px-4 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              title="ส่งออกสรุปใบเสนอราคาเป็นไฟล์ Excel CSV (รองรับภาษาไทย)"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" />
              <span>ส่งออก CSV สรุปงาน ({filteredQuotations.length})</span>
            </button>

            <button
              onClick={() => exportDetailedItemsCSV(filteredQuotations, 'kx_quotations_items.csv')}
              className="px-4 py-2.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/55 hover:border-[#31393b] rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              title="ส่งออกรายละเอียดรายบรรทัดค่าห้องและอุปกรณ์เสริม"
            >
              <FileDown className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>ส่งออก CSV รายการย่อย</span>
            </button>

            <button
              onClick={handleJSONBackup}
              className="px-4 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 hover:border-[#31393b] hover:bg-[#f8f9fa] text-[#31393b] rounded-lg text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
              title="สำรองข้อมูลทั้งหมดในรูปแบบ JSON"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>สำรอง JSON</span>
            </button>

            <label className="px-4 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 hover:border-[#31393b] hover:bg-[#f8f9fa] text-[#31393b] rounded-lg text-sm font-semibold flex items-center gap-2 cursor-pointer transition-colors whitespace-nowrap">
              <Upload className="w-4 h-4 shrink-0" />
              <span>นำเข้า JSON</span>
              <input
                type="file"
                accept=".json"
                onChange={handleJSONImport}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {/* Global Filter Bar for Summary & Reports */}
        <div className="flex flex-wrap items-center justify-between gap-4 bg-[#f8f9fa] p-4 rounded-xl border border-[#999ca3]/35">
          <div className="flex flex-wrap items-center gap-3.5">
            {/* Prepared By Filter Selector */}
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-[15px] font-semibold text-[#31393b] flex items-center gap-1.5 shrink-0">
                <UserCheck className="w-4 h-4 text-[#e16236]" />
                <span>ผู้จัดทำ:</span>
              </label>
              <select
                value={preparedByFilter}
                onChange={(e) => setPreparedByFilter(e.target.value)}
                className="px-3.5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[15px] font-semibold text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15 cursor-pointer min-w-[210px]"
              >
                <option value="ALL">ผู้จัดทำทั้งหมด ({quotations.length} รายการ)</option>
                {preparedByOptions.map((name) => (
                  <option key={name} value={name}>
                    {name} ({preparedByCounts.get(name) || 0} ใบ)
                  </option>
                ))}
              </select>
            </div>

            {/* Status Filter Selector */}
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="text-[15px] font-semibold text-[#31393b] shrink-0">
                สถานะเอกสาร:
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3.5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[15px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15 font-medium cursor-pointer"
              >
                <option value="ALL">สถานะทั้งหมด</option>
                <option value="DRAFT">ร่าง (Draft)</option>
                <option value="SENT">ส่งแล้ว (Sent)</option>
                <option value="CONFIRMED">ลูกค้าคอนเฟิร์มแล้ว (Confirmed)</option>
                <option value="PAID">ชำระเงินแล้ว (Paid)</option>
                <option value="COMPLETED">เสร็จสิ้น (Completed)</option>
                <option value="CANCELLED">ยกเลิก (Cancelled)</option>
              </select>
            </div>

            {/* Clear Filter Button */}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-3.5 py-2.5 text-sm text-[#e16236] hover:bg-[#e16236]/8 border border-[#e16236]/40 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer font-semibold whitespace-nowrap"
                title="ล้างการเลือกตัวกรองทั้งหมด"
              >
                <RotateCcw className="w-4 h-4" />
                <span>ล้างตัวกรอง</span>
              </button>
            )}
          </div>

          <div className="text-[15px] font-medium text-[#31393b]">
            แสดงสรุปผล <span className="font-bold text-[#000000] font-mono tabular-nums">{filteredQuotations.length}</span> จาก <span className="font-mono tabular-nums">{quotations.length}</span> ใบเสนอราคา
          </div>
        </div>

        {/* Active Filter Indicator Badge */}
        {preparedByFilter !== 'ALL' && (
          <div className="px-4 py-3 bg-[#ffffff] border border-[#e16236]/45 rounded-xl flex flex-wrap items-center justify-between gap-2 text-[15px] text-[#31393b]">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#e16236] shrink-0"></span>
              <span>
                กำลังสรุปผลข้อมูลเฉพาะผู้จัดทำ: <strong className="text-[#000000]">"{preparedByFilter}"</strong> (พบ {filteredQuotations.length} รายการ)
              </span>
            </div>
            <button
              onClick={() => setPreparedByFilter('ALL')}
              className="text-[#e16236] hover:text-[#c95128] font-semibold underline text-sm cursor-pointer"
            >
              แสดงของผู้จัดทำทั้งหมด
            </button>
          </div>
        )}
      </div>

      {/* Prepared By Sales Breakdown Selector Cards */}
      <div className="bg-[#ffffff] p-5 sm:p-6 rounded-xl border border-[#999ca3]/40 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-3">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-[#e16236]" />
            <h3 className="font-bold text-[#000000] text-[17px]">
              สรุปยอดผลงานแยกตามผู้จัดทำ (Sales & Staff Performance)
            </h3>
          </div>
          <span className="text-[13px] text-[#31393b]/75">
            คลิกที่การ์ดเพื่อเลือกดูข้อมูลเฉพาะบุคคล
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {/* All Staff Card */}
          <button
            type="button"
            onClick={() => setPreparedByFilter('ALL')}
            className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
              preparedByFilter === 'ALL'
                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] ring-2 ring-[#e16236]/40'
                : 'bg-[#ffffff] hover:bg-[#f8f9fa] text-[#000000] border-[#999ca3]/40 hover:border-[#31393b]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[15px] font-bold truncate">ผู้จัดทำทั้งหมด</span>
              <span
                className={`text-[13px] px-2.5 py-0.5 rounded-md font-semibold tabular-nums shrink-0 ${
                  preparedByFilter === 'ALL'
                    ? 'bg-[#e16236] text-[#ffffff]'
                    : 'bg-[#31393b]/10 text-[#31393b]'
                }`}
              >
                {quotations.length} ใบ
              </span>
            </div>
            <div className="text-xl font-bold font-mono tabular-nums">
              ฿{formatCurrency(totalAllRevenue)}
            </div>
            <div className={`text-[13px] mt-1.5 ${preparedByFilter === 'ALL' ? 'text-[#ffffff]/80' : 'text-[#31393b]/75'}`}>
              ยอดรวมทั้งศูนย์ KX
            </div>
          </button>

          {/* Individual Staff Cards */}
          {preparedByBreakdown.map((staff) => {
            const isSelected = isMatchingPreparedBy(staff.name, preparedByFilter);

            return (
              <button
                key={staff.name}
                type="button"
                onClick={() => setPreparedByFilter(staff.name)}
                className={`p-4 rounded-xl border text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] ring-2 ring-[#e16236]/40'
                    : 'bg-[#ffffff] hover:bg-[#f8f9fa] text-[#000000] border-[#999ca3]/40 hover:border-[#e16236]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-[15px] font-bold truncate">
                    {staff.name}
                  </span>
                  <span
                    className={`text-[13px] px-2.5 py-0.5 rounded-md font-semibold tabular-nums shrink-0 ${
                      isSelected
                        ? 'bg-[#e16236] text-[#ffffff]'
                        : 'bg-[#31393b]/8 text-[#31393b]'
                    }`}
                  >
                    {staff.totalQuotes} ใบ
                  </span>
                </div>
                <div className="text-lg font-bold font-mono tabular-nums">
                  ฿{formatCurrency(staff.totalRevenue)}
                </div>
                <div
                  className={`text-[13px] mt-1.5 ${
                    isSelected ? 'text-[#ffffff]/80' : 'text-[#31393b]/75'
                  }`}
                >
                  ชำระแล้ว: ฿{formatCurrency(staff.paidRevenue)}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* KPI Metric Cards (Updated dynamically by Prepared By) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Quoted */}
        <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
          <div className="flex justify-between items-start gap-2 mb-2.5">
            <span className="text-[15px] font-semibold text-[#31393b] leading-snug">
              มูลค่าใบเสนอราคารวม {preparedByFilter !== 'ALL' && `(${preparedByFilter})`}
            </span>
            <div className="w-9 h-9 rounded-lg bg-[#31393b]/8 flex items-center justify-center text-[#31393b] shrink-0">
              <DollarSign className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#000000]">
            ฿{formatCurrency(metrics.totalQuotedValue)}
          </div>
          <div className="text-sm text-[#31393b]/75 mt-1.5">
            ทั้งหมด {metrics.totalCount} ฉบับ
          </div>
        </div>

        {/* Card 2: Paid Revenue */}
        <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
          <div className="flex justify-between items-start gap-2 mb-2.5">
            <span className="text-[15px] font-semibold text-[#31393b] leading-snug">
              ยอดชำระเงินแล้ว (Paid)
            </span>
            <div className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
              <CheckCircle className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#000000]">
            ฿{formatCurrency(metrics.paidRevenue)}
          </div>
          <div className="text-sm text-emerald-700 mt-1.5 font-medium">
            {metrics.paidCount} งานที่มีสลิปและโอนเงินครบถ้วน
          </div>
        </div>

        {/* Card 3: Confirmed / Pending Collection */}
        <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
          <div className="flex justify-between items-start gap-2 mb-2.5">
            <span className="text-[15px] font-semibold text-[#31393b] leading-snug">
              รอยืนยันชำระเงิน
            </span>
            <div className="w-9 h-9 rounded-lg bg-[#e16236]/10 border border-[#e16236]/25 flex items-center justify-center text-[#e16236] shrink-0">
              <Clock className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#000000]">
            ฿{formatCurrency(metrics.confirmedPendingRevenue)}
          </div>
          <div className="text-sm text-[#e16236] mt-1.5 font-medium">
            {metrics.confirmedCount} งานที่ลงนามแล้ว รอสลิปโอนเงิน
          </div>
        </div>

        {/* Card 4: Conversion Rate */}
        <div className="bg-[#ffffff] p-5 rounded-xl border border-[#999ca3]/40">
          <div className="flex justify-between items-start gap-2 mb-2.5">
            <span className="text-[15px] font-semibold text-[#31393b] leading-snug">
              อัตราคอนเฟิร์มงาน (Rate)
            </span>
            <div className="w-9 h-9 rounded-lg bg-[#31393b]/8 flex items-center justify-center text-[#31393b] shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#000000]">
            {metrics.conversionRate.toFixed(1)}%
          </div>
          <div className="text-sm text-[#31393b]/75 mt-1.5">
            สัดส่วนงานที่ลูกค้ายืนยันหรือชำระแล้ว
          </div>
        </div>
      </div>

      {/* Analytics Charts & Breakdowns Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. สถิติการใช้งานห้องและอุปกรณ์เสริม */}
        <div className="bg-[#ffffff] p-5 sm:p-6 rounded-xl border border-[#999ca3]/40 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-3">
            <h3 className="font-bold text-[#000000] text-[17px] flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#e16236] shrink-0" />
              <span>สรุปการจองห้องและบริการเสริม (Facility Utilization)</span>
            </h3>
            <span className="text-[13px] text-[#31393b]/75">เรียงตามมูลค่ารวม</span>
          </div>

          <div className="space-y-3.5 max-h-96 overflow-y-auto pr-1">
            {resourceBreakdown.length === 0 ? (
              <div className="text-center py-8 text-[#31393b]/70 text-[15px]">
                ไม่มีข้อมูลการจองห้องสำหรับตัวกรองนี้
              </div>
            ) : (
              resourceBreakdown.map(([resourceName, data], index) => {
                const percent =
                  metrics.totalQuotedValue > 0
                    ? (data.totalRevenue / metrics.totalQuotedValue) * 100
                    : 0;

                return (
                  <div key={resourceName} className="space-y-2">
                    <div className="flex justify-between items-center text-sm gap-3 leading-snug">
                      <span className="font-semibold text-[#000000] truncate">
                        {index + 1}. {resourceName}
                      </span>
                      <span className="font-mono tabular-nums text-[#31393b] shrink-0 font-medium">
                        ฿{formatCurrency(data.totalRevenue)} ({data.count} ครั้ง)
                      </span>
                    </div>
                    <div className="w-full bg-[#f8f9fa] border border-[#999ca3]/25 h-2.5 rounded-full overflow-hidden">
                      <div
                        className={`${index === 0 ? 'bg-[#e16236]' : 'bg-[#31393b]'} h-full rounded-full transition-all`}
                        style={{ width: `${Math.min(100, percent)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* 2. อันดับลูกค้าตามยอดการจอง */}
        <div className="bg-[#ffffff] p-5 sm:p-6 rounded-xl border border-[#999ca3]/40 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-3">
            <h3 className="font-bold text-[#000000] text-[17px] flex items-center gap-2">
              <PieChart className="w-5 h-5 text-[#e16236] shrink-0" />
              <span>ลูกค้ายอดจองสูงสุด (Top Clients)</span>
            </h3>
            <span className="text-[13px] text-[#31393b]/75 tabular-nums font-medium">{topCustomers.length} องค์กร</span>
          </div>

          <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
            {topCustomers.length === 0 ? (
              <div className="text-center py-8 text-[#31393b]/70 text-[15px]">
                ไม่มีข้อมูลลูกค้าสำหรับตัวกรองนี้
              </div>
            ) : (
              topCustomers.map((client, index) => (
                <div
                  key={client.name}
                  className="p-3.5 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/25 flex items-center justify-between hover:border-[#31393b]/40 transition-colors gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className={`w-7 text-center font-bold font-mono text-[15px] shrink-0 ${index < 3 ? 'text-[#e16236]' : 'text-[#31393b]/60'}`}>
                      #{index + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-[#000000] line-clamp-1 leading-snug">
                        {client.name}
                      </div>
                      <div className="text-[13px] text-[#31393b]/75 mt-0.5">
                        {client.quotesCount} ใบเสนอราคา
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[15px] font-bold font-mono tabular-nums text-[#000000]">
                      ฿{formatCurrency(client.totalAmount)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Filterable Data Table for Custom Processing */}
      <div className="bg-[#ffffff] p-5 sm:p-6 rounded-xl border border-[#999ca3]/40 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#999ca3]/25 pb-3.5">
          <div>
            <h3 className="font-bold text-[#000000] text-[17px]">
              ตารางข้อมูลใบเสนอราคาสำหรับตรวจสอบ (Data Records)
            </h3>
            <p className="text-sm text-[#31393b]/75 tabular-nums mt-0.5">
              พบ {filteredQuotations.length} จาก {quotations.length} รายการ
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#999ca3] pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาเลขที่, ลูกค้า, งาน..."
                className="pl-9 pr-3.5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[15px] text-[#000000] placeholder-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-2 focus:ring-[#e16236]/15 w-56 sm:w-64"
              />
            </div>

            {/* Filter by Prepared By inside table header */}
            <select
              value={preparedByFilter}
              onChange={(e) => setPreparedByFilter(e.target.value)}
              className="px-3.5 py-2.5 border border-[#999ca3]/55 rounded-lg text-[15px] font-semibold text-[#31393b] focus:outline-none focus:border-[#e16236] bg-[#ffffff] cursor-pointer"
            >
              <option value="ALL">ผู้จัดทำทั้งหมด</option>
              {preparedByOptions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            {/* Filter by Status */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3.5 py-2.5 border border-[#999ca3]/55 rounded-lg text-[15px] text-[#31393b] focus:outline-none focus:border-[#e16236] bg-[#ffffff] font-medium cursor-pointer"
            >
              <option value="ALL">สถานะทั้งหมด</option>
              <option value="DRAFT">ร่าง (Draft)</option>
              <option value="SENT">ส่งแล้ว (Sent)</option>
              <option value="CONFIRMED">ลูกค้าคอนเฟิร์มแล้ว (Confirmed)</option>
              <option value="PAID">ชำระเงินแล้ว (Paid)</option>
              <option value="COMPLETED">เสร็จสิ้น (Completed)</option>
              <option value="CANCELLED">ยกเลิก (Cancelled)</option>
            </select>
          </div>
        </div>

        {/* Records Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left leading-relaxed">
            <thead>
              <tr className="border-b border-[#999ca3]/35 text-[#31393b] font-semibold bg-[#f8f9fa]">
                <th className="py-3.5 px-4">เลขที่</th>
                <th className="py-3.5 px-4">วันที่ออก</th>
                <th className="py-3.5 px-4">ผู้จัดทำ</th>
                <th className="py-3.5 px-4">ลูกค้า / องค์กร</th>
                <th className="py-3.5 px-4">ชื่องาน</th>
                <th className="py-3.5 px-4 text-right">ยอดรวม (บาท)</th>
                <th className="py-3.5 px-4 text-center">สถานะ</th>
                <th className="py-3.5 px-4 text-center">สลิปการโอน</th>
                <th className="py-3.5 px-4 text-right">การจัดการ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#999ca3]/20">
              {filteredQuotations.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center py-10 text-[#31393b]/70 text-[15px]">
                    ไม่พบใบเสนอราคาที่ตรงกับตัวกรองที่เลือก
                  </td>
                </tr>
              ) : (
                filteredQuotations.map((q) => {
                  const total = q.items.reduce((s, i) => s + i.amount, 0);
                  const qPrep = getQuotationPreparedBy(q);

                  const statusColorMap: Record<string, string> = {
                    DRAFT: 'bg-[#31393b]/8 text-[#31393b]',
                    SENT: 'bg-[#31393b]/10 text-[#000000] border border-[#999ca3]/40',
                    CONFIRMED: 'bg-[#e16236]/12 text-[#e16236] border border-[#e16236]/30',
                    PAID: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
                    COMPLETED: 'bg-[#31393b] text-[#ffffff]',
                    CANCELLED: 'bg-rose-50 text-rose-700 border border-rose-200',
                  };

                  return (
                    <tr key={q.id} className="hover:bg-[#f8f9fa] transition-colors">
                      <td className="py-4 px-4 font-mono font-bold text-[#000000] tabular-nums whitespace-nowrap">
                        {q.quoteNumber}
                      </td>
                      <td className="py-4 px-4 text-[#31393b]/80 tabular-nums whitespace-nowrap">
                        {formatThaiDate(q.issueDate, 'short')}
                      </td>
                      <td className="py-4 px-4 text-[#31393b] font-medium whitespace-nowrap">
                        {qPrep}
                      </td>
                      <td className="py-4 px-4 font-semibold text-[#000000]">
                        {q.customer.name}
                      </td>
                      <td className="py-4 px-4 text-[#31393b]/85 max-w-xs truncate">
                        {q.jobTitle}
                      </td>
                      <td className="py-4 px-4 text-right font-mono font-bold text-[#000000] tabular-nums whitespace-nowrap">
                        {formatCurrency(total)}
                      </td>
                      <td className="py-4 px-4 text-center whitespace-nowrap">
                        <span className={`px-3 py-1 rounded-md text-[13px] font-semibold inline-block ${statusColorMap[q.status] || 'bg-[#31393b]/8 text-[#31393b]'}`}>
                          {q.status}
                        </span>
                      </td>
                      <td className="py-4 px-4 text-center whitespace-nowrap">
                        {q.paymentSlip ? (
                          <span className="text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-md text-[13px] font-medium inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5" /> แนบแล้ว
                          </span>
                        ) : (
                          <span className="text-[#999ca3] text-sm">-</span>
                        )}
                      </td>
                      <td className="py-4 px-4 text-right whitespace-nowrap">
                        <button
                          onClick={() => onSelectQuotation(q)}
                          className="px-4 py-2 text-sm font-semibold text-[#ffffff] bg-[#31393b] hover:bg-[#000000] rounded-lg transition-colors cursor-pointer"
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
  );
});
