import React, { useState, useEffect, useRef } from 'react';
import { RoomCatalogItem, QuotationItem } from '../types';
import {
  loadRoomCatalog,
  getAvailableFloors,
  calculateRoomRate,
  parseHoursBetween,
  parseTimeRangeStringToHours,
  getDayType,
  UsageCalculationResult,
} from '../utils/roomCatalog';
import {
  findMatchingCatalogRoom,
  normalizeFloorLabel,
  normalizeTimeString,
} from '../utils/bookingParams';
import { formatCurrency, formatThaiDate } from '../utils/thaiBahtText';
import {
  Building2,
  Clock,
  Layers,
  Sparkles,
  Settings,
  Calendar,
  CheckCircle2,
  Zap,
  Tag,
  Plus,
  Trash2,
  CheckSquare,
  Square,
  CalendarDays,
  PlusCircle,
  Copy,
} from 'lucide-react';

interface DynamicRoomCalculatorProps {
  eventDate: string;
  onEventDateChange?: (date: string) => void;
  customerDiscountRate: number;
  onInstantUpdateRoomItem: (item: QuotationItem) => void;
  onAddRoomItem?: (item: QuotationItem) => void;
  onAddMultipleRoomItems?: (items: QuotationItem[]) => void;
  onOpenCatalogAdmin: () => void;
  defaultEventTime?: string;
  onUpdateTimeRange?: (timeStr: string) => void;
  initialRoomId?: string;
  initialRoomName?: string;
  initialFloor?: string;
  initialJobTitle?: string;
  preserveInitialItemsOnMount?: boolean;
  preserveSyncKey?: string;
}

function parseInitialTimeState(rawTime?: string) {
  const cleaned = (rawTime || '').trim().replace(/\./g, ':');
  const match = cleaned.match(/(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})/);
  if (match) {
    const start = normalizeTimeString(match[1]);
    const end = normalizeTimeString(match[2]);
    const parsedHours = parseHoursBetween(start, end) || 4;
    const isStandardSlot =
      (start === '08:00' && end === '12:00') ||
      (start === '08:00' && end === '17:00');
    return {
      startTime: start,
      endTime: end,
      durationHours: parsedHours,
      timeMode: isStandardSlot ? ('hours' as const) : ('timerange' as const),
    };
  }
  return {
    startTime: '08:00',
    endTime: '12:00',
    durationHours: 4,
    timeMode: 'hours' as const,
  };
}

export const DynamicRoomCalculator: React.FC<DynamicRoomCalculatorProps> = ({
  eventDate,
  onEventDateChange,
  customerDiscountRate,
  onInstantUpdateRoomItem,
  onAddRoomItem,
  onAddMultipleRoomItems,
  onOpenCatalogAdmin,
  defaultEventTime = '08:00-12:00',
  onUpdateTimeRange,
  initialRoomId,
  initialRoomName,
  initialFloor,
  initialJobTitle,
  preserveInitialItemsOnMount = false,
  preserveSyncKey = '',
}) => {
  const [catalog, setCatalog] = useState<RoomCatalogItem[]>(loadRoomCatalog);
  const [mode, setMode] = useState<'single' | 'multi'>('single');

  const initialMatchRef = useRef<{
    floor: string;
    roomId: string;
    time: ReturnType<typeof parseInitialTimeState>;
  } | null>(null);
  if (!initialMatchRef.current) {
    const initCatalog = catalog;
    const normalizedFloor = normalizeFloorLabel(initialFloor);
    const primaryQuery = initialRoomId || initialRoomName || '';
    const extraQueries = [initialRoomName, initialRoomId].filter(
      (v): v is string => Boolean(v && v !== primaryQuery)
    );
    const matchedRoom = primaryQuery
      ? findMatchingCatalogRoom(primaryQuery, initCatalog, normalizedFloor, extraQueries)
      : undefined;
    const availFloors = getAvailableFloors(initCatalog);
    const candidateFloor = matchedRoom?.floor || normalizedFloor || 'FL.11';
    const resolvedFloor = availFloors.includes(candidateFloor)
      ? candidateFloor
      : availFloors.includes('FL.11')
      ? 'FL.11'
      : availFloors[0] || 'FL.11';

    initialMatchRef.current = {
      floor: resolvedFloor,
      roomId: matchedRoom?.id || '',
      time: parseInitialTimeState(defaultEventTime),
    };
  }

  // Single Room mode state
  const [selectedFloor, setSelectedFloor] = useState<string>(initialMatchRef.current.floor);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(initialMatchRef.current.roomId);
  const [roomJobTitle, setRoomJobTitle] = useState<string>(initialJobTitle || '');

  // Duration state (seeded from defaultEventTime if provided, else 4 hours = half day)
  const [durationHours, setDurationHours] = useState<number>(initialMatchRef.current.time.durationHours);
  const [timeMode, setTimeMode] = useState<'hours' | 'timerange'>(initialMatchRef.current.time.timeMode);
  const [startTime, setStartTime] = useState<string>(initialMatchRef.current.time.startTime);
  const [endTime, setEndTime] = useState<string>(initialMatchRef.current.time.endTime);

  // Real-time auto-sync enabled by default, but never clobber preloaded/booking items on initial mount or external prefill updates
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const lastSyncHash = useRef<string>('');
  const skipInitialAutoSyncRef = useRef<boolean>(Boolean(preserveInitialItemsOnMount));
  const lastPreserveSyncKeyRef = useRef<string>(preserveSyncKey);

  useEffect(() => {
    if (preserveSyncKey !== lastPreserveSyncKeyRef.current) {
      lastPreserveSyncKeyRef.current = preserveSyncKey;
      skipInitialAutoSyncRef.current = true;
    }
  }, [preserveSyncKey]);

  // Multi-day & Multi-room mode state
  const [multiDates, setMultiDates] = useState<string[]>([
    eventDate || new Date().toISOString().split('T')[0]
  ]);
  const [multiDateTimes, setMultiDateTimes] = useState<Record<string, string>>({});
  const [multiDateHours, setMultiDateHours] = useState<Record<string, number>>({});
  const [multiSelectedRoomIds, setMultiSelectedRoomIds] = useState<string[]>([]);
  const [multiFloor, setMultiFloor] = useState<string>('FL.11');
  const [newDateInput, setNewDateInput] = useState<string>('');
  const [addedSuccessToast, setAddedSuccessToast] = useState<string | null>(null);

  // Sync catalog updates from localStorage event
  useEffect(() => {
    const handleRoomsUpdated = (e: Event) => {
      const customEvent = e as CustomEvent<RoomCatalogItem[]>;
      if (customEvent.detail) {
        setCatalog(customEvent.detail);
      } else {
        setCatalog(loadRoomCatalog());
      }
    };
    window.addEventListener('kx_rooms_updated', handleRoomsUpdated);
    return () => window.removeEventListener('kx_rooms_updated', handleRoomsUpdated);
  }, []);

  const floors = getAvailableFloors(catalog);
  const roomItems = catalog.filter((c) => c.category === 'room');

  // Ensure selectedFloor exists in available floors
  useEffect(() => {
    if (floors.length > 0 && !floors.includes(selectedFloor) && selectedFloor !== 'all') {
      setSelectedFloor(floors.includes('FL.11') ? 'FL.11' : floors[0]);
    }
    if (floors.length > 0 && !floors.includes(multiFloor) && multiFloor !== 'all') {
      setMultiFloor(floors.includes('FL.11') ? 'FL.11' : floors[0]);
    }
  }, [floors, selectedFloor, multiFloor]);

  // Keep multiDates in sync if eventDate changes initially and multiDates only has 1 default
  useEffect(() => {
    if (eventDate && multiDates.length === 1 && !multiDates.includes(eventDate)) {
      setMultiDates([eventDate]);
    }
  }, [eventDate]);

  // Filter rooms by selected floor
  const roomsForSelectedFloor = selectedFloor === 'all'
    ? roomItems
    : roomItems.filter((r) => r.floor === selectedFloor);

  const roomsForMultiFloor = multiFloor === 'all'
    ? roomItems
    : roomItems.filter((r) => r.floor === multiFloor);

  // Auto-select first room in floor if current selection not in floor
  useEffect(() => {
    if (roomsForSelectedFloor.length > 0) {
      const exists = roomsForSelectedFloor.some((r) => r.id === selectedRoomId);
      if (!exists) {
        setSelectedRoomId(roomsForSelectedFloor[0].id);
      }
    } else if (selectedRoomId) {
      setSelectedRoomId('');
    }
  }, [selectedFloor, catalog]);

  // Day type calculation for single mode
  const dayInfo = getDayType(eventDate);

  // Handle time range change
  const handleTimeChange = (start: string, end: string) => {
    setStartTime(start);
    setEndTime(end);
    const parsed = parseHoursBetween(start, end);
    if (parsed > 0) {
      setDurationHours(parsed);
      if (onUpdateTimeRange) {
        onUpdateTimeRange(`${start}-${end}`);
      }
    }
  };

  const handleQuickHours = (hrs: number) => {
    setDurationHours(hrs);
    setTimeMode('hours');
    // Estimate end time based on start
    const [sH, sM] = startTime.split(':').map(Number);
    if (!isNaN(sH)) {
      const endH = Math.min(23, sH + Math.floor(hrs));
      const endM = sM || 0;
      const formattedEnd = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;
      setEndTime(formattedEnd);
      if (onUpdateTimeRange) {
        onUpdateTimeRange(`${startTime}-${formattedEnd}`);
      }
    }
  };

  const selectedRoom = roomItems.find((r) => r.id === selectedRoomId) || roomsForSelectedFloor[0];

  // Calculate rate result according to Day Type + Duration Category + Room rates
  const timeStr = timeMode === 'timerange' ? `${startTime}-${endTime}` : undefined;
  const effectiveTimeStr = timeMode === 'timerange'
    ? `${startTime} - ${endTime}`
    : durationHours === 4
      ? (startTime === '13:00' ? '13:00 - 17:00' : '08:00 - 12:00')
      : durationHours === 8
        ? '08:00 - 17:00'
        : `${startTime} - ${endTime}`;

  const calculation: UsageCalculationResult | null = selectedRoom
    ? calculateRoomRate(selectedRoom, durationHours, eventDate, timeStr)
    : null;

  // Compute final amounts
  const unitPrice = calculation ? calculation.ratePerUnit : 0;
  const quantity = calculation ? calculation.quantity : 1;
  const grossAmount = unitPrice * quantity;
  const discountRate = customerDiscountRate || 0;
  const netAmount = Math.max(0, Math.round(grossAmount * (1 - discountRate / 100) * 100) / 100);

  // Instant Real-time Auto-Sync into Quotation Table (Single Room Mode)
  useEffect(() => {
    if (mode !== 'single' || !autoSyncEnabled || !calculation || !selectedRoom) return;

    // Prevent infinite loop by checking hash
    const syncHash = `${selectedRoom.id}_${eventDate}_${durationHours}_${effectiveTimeStr}_${calculation.category}_${unitPrice}_${discountRate}_${roomJobTitle.trim()}`;
    if (skipInitialAutoSyncRef.current) {
      skipInitialAutoSyncRef.current = false;
      lastSyncHash.current = syncHash;
      return;
    }
    if (lastSyncHash.current === syncHash) return;
    lastSyncHash.current = syncHash;

    const autoItem: QuotationItem = {
      id: 'auto-room-item-1',
      description: calculation.formattedDescription,
      quantity: calculation.quantity,
      unit: calculation.unit,
      unitPrice: calculation.ratePerUnit,
      discountPercent: discountRate,
      amount: netAmount,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: effectiveTimeStr,
      eventTime: effectiveTimeStr,
      roomName: selectedRoom.name,
      roomId: selectedRoom.id,
      jobTitle: roomJobTitle.trim() || undefined,
    };

    onInstantUpdateRoomItem(autoItem);
  }, [
    mode,
    autoSyncEnabled,
    selectedRoom?.id,
    eventDate,
    durationHours,
    effectiveTimeStr,
    unitPrice,
    discountRate,
    calculation?.formattedDescription,
    roomJobTitle,
  ]);

  // Handler to add the single room as a brand-new item
  const handleAddSingleRoomAsNewItem = () => {
    if (!calculation || !selectedRoom) return;
    const newItem: QuotationItem = {
      id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      description: calculation.formattedDescription,
      quantity: calculation.quantity,
      unit: calculation.unit,
      unitPrice: calculation.ratePerUnit,
      discountPercent: discountRate,
      amount: netAmount,
      usageDate: eventDate,
      eventDate: eventDate,
      usageTime: effectiveTimeStr,
      eventTime: effectiveTimeStr,
      roomName: selectedRoom.name,
      roomId: selectedRoom.id,
      jobTitle: roomJobTitle.trim() || undefined,
    };

    if (onAddRoomItem) {
      onAddRoomItem(newItem);
    } else {
      onInstantUpdateRoomItem(newItem);
    }

    setAddedSuccessToast(`เพิ่มห้อง "${selectedRoom.name}" วันที่ ${eventDate} (เวลา ${effectiveTimeStr}) ลงในตารางแล้ว`);
    setTimeout(() => setAddedSuccessToast(null), 3500);
  };

  // Multi-date management
  const addNextDay = () => {
    const lastDate = multiDates[multiDates.length - 1] || eventDate || new Date().toISOString().split('T')[0];
    try {
      const d = new Date(lastDate);
      d.setDate(d.getDate() + 1);
      const nextDateStr = d.toISOString().split('T')[0];
      if (!multiDates.includes(nextDateStr)) {
        setMultiDates([...multiDates, nextDateStr]);
      }
    } catch (e) {
      setMultiDates([...multiDates, lastDate]);
    }
  };

  const addCustomDate = (dStr: string) => {
    if (!dStr) return;
    if (!multiDates.includes(dStr)) {
      setMultiDates([...multiDates, dStr].sort());
    }
    setNewDateInput('');
  };

  const removeDate = (dateToRemove: string) => {
    if (multiDates.length <= 1) return;
    setMultiDates(multiDates.filter((d) => d !== dateToRemove));
  };

  const addConsecutiveDays = (count: number) => {
    const startDate = multiDates[0] || eventDate || new Date().toISOString().split('T')[0];
    const newDates: string[] = [];
    const base = new Date(startDate);
    for (let i = 0; i < count; i++) {
      const cur = new Date(base);
      cur.setDate(base.getDate() + i);
      newDates.push(cur.toISOString().split('T')[0]);
    }
    setMultiDates(newDates);
  };

  // Multi-room toggle
  const toggleRoomSelection = (roomId: string) => {
    setMultiSelectedRoomIds((prev) =>
      prev.includes(roomId) ? prev.filter((id) => id !== roomId) : [...prev, roomId]
    );
  };

  const selectAllRoomsInFloor = () => {
    const floorRoomIds = roomsForMultiFloor.map((r) => r.id);
    setMultiSelectedRoomIds((prev) => {
      const union = new Set([...prev, ...floorRoomIds]);
      return Array.from(union);
    });
  };

  const clearSelectedRooms = () => {
    setMultiSelectedRoomIds([]);
  };

  // Generate multi-room and multi-day preview items
  const generatedMultiItems: QuotationItem[] = [];
  let multiGrossTotal = 0;
  let multiNetTotal = 0;

  for (const date of multiDates) {
    const rawTime = multiDateTimes[date] || (durationHours === 4 ? '08:00 - 12:00' : durationHours === 8 ? '08:00 - 17:00' : effectiveTimeStr);
    const parsedH = parseTimeRangeStringToHours(rawTime);
    const dayHours = multiDateHours[date] || (parsedH > 0 ? parsedH : durationHours);
    const dayTime = rawTime;

    for (const rId of multiSelectedRoomIds) {
      const r = roomItems.find((item) => item.id === rId);
      if (!r) continue;
      const calc = calculateRoomRate(r, dayHours, date, dayTime);
      const itemGross = calc.totalRate;
      const itemNet = Math.max(0, Math.round(itemGross * (1 - discountRate / 100) * 100) / 100);

      multiGrossTotal += itemGross;
      multiNetTotal += itemNet;

      generatedMultiItems.push({
        id: `item-${r.id}-${date}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        description: calc.formattedDescription,
        quantity: calc.quantity,
        unit: calc.unit,
        unitPrice: calc.ratePerUnit,
        discountPercent: discountRate,
        amount: itemNet,
        usageDate: date,
        eventDate: date,
        usageTime: dayTime,
        eventTime: dayTime,
        roomName: r.name,
        jobTitle: roomJobTitle.trim() || undefined,
      });
    }
  }

  // Handle batch add multi items
  const handleAddAllMultiItems = () => {
    if (generatedMultiItems.length === 0) return;
    if (onAddMultipleRoomItems) {
      onAddMultipleRoomItems(generatedMultiItems);
    } else if (onAddRoomItem) {
      generatedMultiItems.forEach((it) => onAddRoomItem(it));
    }
    setAddedSuccessToast(
      `เพิ่มห้องและวันที่ใช้งานทั้งหมด ${generatedMultiItems.length} รายการลงในตารางเรียบร้อยแล้ว`
    );
    setTimeout(() => setAddedSuccessToast(null), 4000);
  };

  return (
    <div className="bg-[#f8f9fa] border border-[#999ca3]/40 rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
      {/* Top Banner: Title & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#999ca3]/30 pb-3.5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0 shadow-xs">
            <Zap className="w-5 h-5 text-[#ffffff]" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-base font-extrabold text-[#000000] tracking-tight">
                ระบบคำนวณและเลือกห้องใช้งาน (Room & Event Date Calculator)
              </h4>
              <span className="text-xs font-bold bg-[#31393b] text-[#ffffff] px-2.5 py-0.5 rounded-full shadow-2xs flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                Real-time
              </span>
            </div>
            <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
              เลือก <strong className="text-[#000000]">วันจัดงาน + ห้อง + ชั่วโมง</strong> รองรับทั้งการคำนวณห้องเดี่ยว และการเลือกใช้งาน <strong className="text-[#000000]">หลายวันหลายห้อง</strong> พร้อมกัน
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Mode Switcher Buttons */}
          <div className="flex flex-wrap items-center p-1 bg-[#ffffff] rounded-xl border border-[#999ca3]/40 text-[13px] sm:text-sm font-bold gap-1">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`px-3.5 py-2 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                mode === 'single'
                  ? 'bg-[#31393b] text-[#ffffff] shadow-xs'
                  : 'text-[#31393b] hover:text-[#000000]'
              }`}
            >
              <Building2 className="w-4 h-4" />
              <span>ห้องเดียว (Single)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('multi');
                if (multiSelectedRoomIds.length === 0 && selectedRoom) {
                  setMultiSelectedRoomIds([selectedRoom.id]);
                }
              }}
              className={`px-3.5 py-2 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                mode === 'multi'
                  ? 'bg-[#e16236] text-[#ffffff] shadow-xs'
                  : 'text-[#31393b] hover:text-[#000000]'
              }`}
            >
              <CalendarDays className="w-4 h-4" />
              <span>หลายวันหลายห้อง (Multi-Room & Days)</span>
              {multiSelectedRoomIds.length > 0 && (
                <span className={`w-5 h-5 rounded-full text-xs flex items-center justify-center font-bold tabular-nums ${
                  mode === 'multi' ? 'bg-[#ffffff] text-[#e16236]' : 'bg-[#e16236] text-[#ffffff]'
                }`}>
                  {multiSelectedRoomIds.length}
                </span>
              )}
            </button>
          </div>

          {/* Admin Catalog Button */}
          <button
            type="button"
            onClick={onOpenCatalogAdmin}
            className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-lg text-[13px] sm:text-sm font-semibold flex items-center gap-1.5 transition-colors shadow-2xs cursor-pointer whitespace-nowrap"
            title="จัดการรายชื่อห้อง ชั้น และอัตราค่าเช่าวันธรรมดา / วันเสาร์-อาทิตย์"
          >
            <Settings className="w-4 h-4 text-[#31393b]" />
            <span className="hidden sm:inline">จัดการฐานข้อมูลห้อง</span>
          </button>
        </div>
      </div>

      {/* Success Toast */}
      {addedSuccessToast && (
        <div className="p-3.5 bg-[#ffffff] border border-[#e16236] rounded-xl text-sm text-[#000000] flex items-center justify-between gap-2 animate-in fade-in duration-200">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-[#e16236] shrink-0" />
            <span>{addedSuccessToast}</span>
          </div>
          <button
            type="button"
            onClick={() => setAddedSuccessToast(null)}
            className="text-[#999ca3] hover:text-[#000000] font-bold px-1.5 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODE 1: SINGLE ROOM MODE                                     */}
      {/* ============================================================ */}
      {mode === 'single' && (
        <div className="space-y-4">
          {/* Inputs Bar: Event Date (Day Detection), Floor, Duration */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-4 items-start bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs">
            {/* 1. วันที่ใช้งาน (Event Date) with Day Type Detection */}
            <div className="lg:col-span-4 space-y-1.5">
              <label className="block text-sm font-bold text-[#31393b] flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#e16236]" />
                <span>1. วันที่ใช้งาน (Event Date)</span>
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => onEventDateChange && onEventDateChange(e.target.value)}
                className="w-full px-3 py-2 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg font-mono text-sm font-bold text-[#000000] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
              />
              {/* Day Type Badge */}
              <div className="flex items-center gap-1.5 mt-1">
                <span
                  className={`text-xs font-bold px-2.5 py-0.5 rounded-md border flex items-center gap-1 ${
                    dayInfo.isWeekend
                      ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/40'
                      : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40'
                  }`}
                >
                  <span>{dayInfo.label}</span>
                  <span className="font-normal opacity-80">({dayInfo.dayName})</span>
                </span>
              </div>
            </div>

            {/* 2. ชั้น (Floor) Quick Switch */}
            <div className="lg:col-span-4 space-y-1.5">
              <label className="block text-sm font-bold text-[#31393b] flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-[#e16236]" />
                <span>2. ชั้น (Floor)</span>
              </label>
              <div className="flex flex-wrap gap-1.5">
                {floors.map((floor) => {
                  const count = roomItems.filter((r) => r.floor === floor).length;
                  return (
                    <button
                      type="button"
                      key={floor}
                      onClick={() => setSelectedFloor(floor)}
                      className={`px-2.5 py-1.5 rounded-md text-[13px] font-bold transition-all cursor-pointer ${
                        selectedFloor === floor
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs'
                          : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35 hover:border-[#31393b]'
                      }`}
                    >
                      {floor} <span className="text-xs font-normal opacity-85 tabular-nums">({count})</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. จำนวนชั่วโมงใช้งาน (Hours) */}
            <div className="lg:col-span-4 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="text-sm font-bold text-[#31393b] flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#e16236]" />
                  <span>3. จำนวนชั่วโมง (Hours)</span>
                </label>
                <div className="flex items-center bg-[#f8f9fa] border border-[#999ca3]/30 p-0.5 rounded-md text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => setTimeMode('hours')}
                    className={`px-2 py-1 rounded cursor-pointer ${timeMode === 'hours' ? 'bg-[#31393b] font-bold text-[#ffffff] shadow-2xs' : 'text-[#31393b]'}`}
                  >
                    ระบุ ชม.
                  </button>
                  <button
                    type="button"
                    onClick={() => setTimeMode('timerange')}
                    className={`px-2 py-1 rounded cursor-pointer ${timeMode === 'timerange' ? 'bg-[#31393b] font-bold text-[#ffffff] shadow-2xs' : 'text-[#31393b]'}`}
                  >
                    เวลาเริ่ม-เลิก
                  </button>
                </div>
              </div>

              {timeMode === 'hours' ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {[4, 8].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => handleQuickHours(h)}
                      className={`px-2.5 py-1.5 rounded-lg text-[13px] font-bold transition-all cursor-pointer ${
                        durationHours === h
                          ? 'bg-[#31393b] text-[#ffffff] shadow-2xs'
                          : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35 hover:border-[#31393b]'
                      }`}
                    >
                      {h} ชม. {h === 4 ? '(ครึ่งวัน)' : '(เต็มวัน)'}
                    </button>
                  ))}

                  <div className="flex items-center gap-1.5 ml-auto">
                    <input
                      type="number"
                      min="1"
                      max="24"
                      step="0.5"
                      value={durationHours}
                      onChange={(e) => setDurationHours(Math.max(1, Number(e.target.value) || 1))}
                      className="w-16 px-2 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-center font-bold text-sm text-[#000000] tabular-nums focus:outline-none focus:border-[#e16236]"
                    />
                    <span className="text-[13px] text-[#31393b]">ชม.</span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => handleTimeChange(e.target.value, endTime)}
                    className="px-2 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded font-mono text-sm text-[#000000] focus:outline-none focus:border-[#e16236]"
                  />
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => handleTimeChange(startTime, e.target.value)}
                    className="px-2 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded font-mono text-sm text-[#000000] focus:outline-none focus:border-[#e16236]"
                  />
                </div>
              )}
            </div>

            {/* 3.1 ชื่องานสำหรับห้องนี้ (Job Title per Room) */}
            <div className="lg:col-span-12 pt-3 border-t border-[#999ca3]/25 flex flex-wrap items-center gap-2.5">
              <label className="text-sm font-bold text-[#31393b] flex items-center gap-1.5 shrink-0">
                <Tag className="w-4 h-4 text-[#e16236]" />
                <span>ชื่องานสำหรับห้องนี้ (Job Title):</span>
              </label>
              <input
                type="text"
                value={roomJobTitle}
                onChange={(e) => setRoomJobTitle(e.target.value)}
                placeholder="ระบุชื่องานสำหรับห้องนี้ (เช่น สัมมนา AI for Business, อบรมบุคลากร...)"
                className="flex-1 min-w-[240px] px-3 py-2 border border-[#999ca3]/55 rounded-lg text-sm font-medium text-[#000000] bg-[#ffffff] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
              />
              {roomJobTitle && (
                <button
                  type="button"
                  onClick={() => setRoomJobTitle('')}
                  className="text-[#999ca3] hover:text-[#000000] text-xs px-2 py-1 rounded cursor-pointer font-semibold"
                  title="ล้างข้อความชื่องาน"
                >
                  ✕ ล้าง
                </button>
              )}
            </div>
          </div>

          {/* Room Selection Cards for the selected Floor */}
          <div>
            <label className="block text-sm font-bold text-[#31393b] mb-2 flex items-center justify-between flex-wrap gap-1.5">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-[#e16236]" />
                <span>4. เลือกห้อง (Room) ใน {selectedFloor}</span>
              </span>
              <span className="text-[13px] text-[#31393b] font-normal">
                อัตราค่าเช่าจะสลับระหว่าง <span className="font-semibold text-[#000000]">วันธรรมดา</span> และ <span className="font-semibold text-[#e16236]">วันเสาร์-อาทิตย์</span> อัตโนมัติ
              </span>
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-64 overflow-y-auto pr-1">
              {roomsForSelectedFloor.map((room) => {
                const isSelected = selectedRoom?.id === room.id;
                const fullPrice = dayInfo.isWeekend
                  ? room.fullDayWeekendPrice || Math.round((room.fullDayPrice || room.unitPrice) * 1.2)
                  : room.fullDayPrice || room.unitPrice;
                const halfPrice = dayInfo.isWeekend
                  ? room.halfDayWeekendPrice || Math.round((room.halfDayPrice || Math.round(room.unitPrice * 0.6)) * 1.2)
                  : room.halfDayPrice || Math.round(room.unitPrice * 0.6);
                const hourPrice = dayInfo.isWeekend
                  ? room.hourlyWeekendPrice || Math.round((room.hourlyPrice || Math.round((room.fullDayPrice || room.unitPrice) / 8)) * 1.2)
                  : room.hourlyPrice || Math.round((room.fullDayPrice || room.unitPrice) / 8);

                return (
                  <div
                    key={room.id}
                    onClick={() => setSelectedRoomId(room.id)}
                    className={`p-3.5 rounded-xl border text-left cursor-pointer transition-all ${
                      isSelected
                        ? 'bg-[#e16236]/5 border-[#e16236] ring-1 ring-[#e16236] shadow-xs'
                        : 'bg-[#ffffff] border-[#999ca3]/40 hover:border-[#31393b]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5 mb-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-sm text-[#000000] line-clamp-1">
                          {room.name}
                        </span>
                        {room.sizeSqM && (
                          <span className="text-xs text-[#31393b] font-medium px-1.5 py-0.5 rounded bg-[#f8f9fa] border border-[#999ca3]/30">
                            {room.sizeSqM} ตร.ม.
                          </span>
                        )}
                        {room.hasNaturalLight !== undefined && (
                          <span
                            className="text-xs font-medium px-1.5 py-0.5 rounded border bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/30"
                            title={room.hasNaturalLight ? 'มีแสงธรรมชาติ (Natural Light)' : 'ไม่มีแสงธรรมชาติ'}
                          >
                            {room.hasNaturalLight ? 'แสงธรรมชาติ' : 'แสงประดิษฐ์'}
                          </span>
                        )}
                      </div>
                      {isSelected && (
                        <span className="text-xs font-bold bg-[#e16236] text-[#ffffff] px-2 py-0.5 rounded shrink-0">
                          เลือกอยู่
                        </span>
                      )}
                    </div>

                    {room.capacity && (
                      <p className="text-[13px] text-[#31393b] mb-2 line-clamp-1">
                        ความจุ: {room.capacity}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums font-medium">
                      <span className="px-2 py-0.5 rounded bg-[#f8f9fa] text-[#000000] border border-[#999ca3]/35">
                        เต็มวัน: ฿{formatCurrency(fullPrice)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35">
                        ครึ่งวัน: ฿{formatCurrency(halfPrice)}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35">
                        ราย ชม.: {hourPrice > 0 ? `฿${formatCurrency(hourPrice)}` : 'N/A'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Live Calculation Result Summary Card with Action Buttons */}
          {calculation && (
            <div className="p-4 sm:p-5 rounded-xl border border-[#31393b]/30 bg-[#ffffff] space-y-3.5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-base text-[#000000] flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-[#e16236]" />
                    <span>สรุปผลการคำนวณ: {calculation.categoryName}</span>
                  </span>
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/40">
                    {dayInfo.label} ({eventDate})
                  </span>
                </div>

                <div className="flex items-center gap-2 font-mono tabular-nums text-[#000000]">
                  <span className="text-sm text-[#999ca3] font-sans">อัตรา:</span>
                  <span className="font-extrabold text-lg text-[#e16236]">
                    ฿{formatCurrency(unitPrice)} <span className="text-sm font-normal font-sans text-[#31393b]">/{calculation.unit}</span>
                  </span>
                </div>
              </div>

              <div className="text-sm text-[#31393b] bg-[#f8f9fa] p-3.5 rounded-lg border border-[#999ca3]/30 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="font-bold text-[#000000] text-[15px]">
                    {calculation.formattedDescription}
                  </div>
                  <div className="text-[13px] text-[#31393b] leading-relaxed">
                    {calculation.ruleExplanation} • วันที่ใช้งาน: <strong className="text-[#000000]">{eventDate}</strong>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-xs text-[#999ca3]">ราคารวม ({calculation.quantity} {calculation.unit})</div>
                  <div className="text-lg font-extrabold font-mono tabular-nums text-[#000000]">
                    ฿{formatCurrency(grossAmount)}
                  </div>
                  {discountRate > 0 && (
                    <div className="text-[13px] font-bold text-[#e16236] tabular-nums">
                      ส่วนลด {discountRate}%: -฿{formatCurrency(grossAmount - netAmount)} (สุทธิ ฿{formatCurrency(netAmount)})
                    </div>
                  )}
                </div>
              </div>

              {/* Action Buttons for Single Mode */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[#999ca3]/25">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="flex items-center gap-2 px-3 py-1.5 bg-[#f8f9fa] border border-[#999ca3]/45 rounded-lg text-[13px] font-semibold text-[#31393b] cursor-pointer shadow-2xs select-none hover:border-[#31393b]">
                    <input
                      type="checkbox"
                      checked={autoSyncEnabled}
                      onChange={(e) => setAutoSyncEnabled(e.target.checked)}
                      className="rounded accent-[#e16236] w-4 h-4"
                    />
                    <span>ซิงค์อัปเดตห้องหลักอัตโนมัติ</span>
                  </label>
                  {autoSyncEnabled && (
                    <span className="text-[13px] text-[#31393b] font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-4 h-4 text-[#e16236]" /> เชื่อมต่อกับตารางแล้ว
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleAddSingleRoomAsNewItem}
                  className="px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] active:scale-95 text-[#ffffff] rounded-lg text-sm font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                  title="คลิกเพื่อเพิ่มห้องนี้เป็นรายการใหม่ในตารางใบเสนอราคา โดยไม่เขียนทับรายการเดิม"
                >
                  <PlusCircle className="w-4 h-4 text-[#ffffff]" />
                  <span>เพิ่มห้องนี้เป็นรายการใหม่ในตาราง</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ============================================================ */}
      {/* MODE 2: MULTI-ROOM & MULTI-DAY BATCH MODE                    */}
      {/* ============================================================ */}
      {mode === 'multi' && (
        <div className="space-y-4">
          <div className="bg-[#ffffff] p-4 rounded-xl border border-[#e16236]/40 text-sm text-[#000000] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <CalendarDays className="w-5 h-5 text-[#e16236] shrink-0" />
              <div>
                <strong className="block font-bold text-[#000000] text-sm">โหมดเลือกใช้งานหลายวันและหลายห้องพร้อมกัน</strong>
                <span className="text-[13px] text-[#31393b] leading-relaxed">
                  เลือกวันจัดงานหลายวัน และเลือกห้องประชุมที่ต้องการ ระบบจะคำนวณประเภทวัน (วันธรรมดา / เสาร์-อาทิตย์) และสร้างรายการเข้าตารางให้อัตโนมัติ
                </span>
              </div>
            </div>
            <div className="text-right tabular-nums">
              <span className="font-bold text-[#000000]">
                เลือกแล้ว: {multiDates.length} วัน × {multiSelectedRoomIds.length} ห้อง
              </span>
              <span className="block text-[13px] text-[#e16236] font-semibold font-mono">
                = รวม {generatedMultiItems.length} รายการ
              </span>
            </div>
          </div>

          {/* ชื่องานสำหรับห้องและวันที่จัดงาน (Job Title per Room/Event) */}
          <div className="bg-[#ffffff] p-3.5 rounded-xl border border-[#999ca3]/35 shadow-2xs flex flex-wrap items-center gap-2.5 text-sm">
            <label className="font-bold text-[#31393b] flex items-center gap-1.5 shrink-0">
              <Tag className="w-4 h-4 text-[#e16236]" />
              <span>ชื่องานสำหรับห้องที่เลือก (Job Title):</span>
            </label>
            <input
              type="text"
              value={roomJobTitle}
              onChange={(e) => setRoomJobTitle(e.target.value)}
              placeholder="ระบุชื่องานสำหรับห้องเหล่านี้ (เช่น สัมมนาผู้บริหาร, อบรมวิชาการ...)"
              className="flex-1 min-w-[240px] px-3 py-2 border border-[#999ca3]/55 rounded-lg text-sm font-medium text-[#000000] bg-[#ffffff] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
            />
            {roomJobTitle && (
              <button
                type="button"
                onClick={() => setRoomJobTitle('')}
                className="text-[#999ca3] hover:text-[#000000] text-xs px-2 py-1 rounded cursor-pointer font-semibold"
                title="ล้างข้อความชื่องาน"
              >
                ✕ ล้าง
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left Column (5 cols): 1. เลือกวันที่ใช้งานหลายวัน (Multi Dates) */}
            <div className="lg:col-span-5 bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs space-y-3">
              <div className="flex items-center justify-between border-b border-[#999ca3]/25 pb-2.5">
                <label className="text-sm font-bold text-[#000000] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[#e16236]" />
                  <span>1. วันที่ใช้งาน ({multiDates.length} วัน)</span>
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={addNextDay}
                    className="px-2.5 py-1 rounded bg-[#f8f9fa] hover:bg-[#e16236] hover:text-[#ffffff] border border-[#999ca3]/45 hover:border-[#e16236] text-[#31393b] text-xs font-bold transition-colors cursor-pointer"
                    title="เพิ่มวันถัดไปทันที"
                  >
                    + วันถัดไป
                  </button>
                </div>
              </div>

              {/* Quick consecutive days buttons */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#31393b]">
                <span>เลือกช่วงวันด่วน:</span>
                {[2, 3, 4, 5].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => addConsecutiveDays(cnt)}
                    className="px-2 py-1 rounded bg-[#f8f9fa] hover:bg-[#31393b] hover:text-[#ffffff] border border-[#999ca3]/35 text-[#31393b] font-medium transition-colors cursor-pointer"
                  >
                    {cnt} วันติดกัน
                  </button>
                ))}
              </div>

              {/* Dates list */}
              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {multiDates.map((dateStr, idx) => {
                  const dType = getDayType(dateStr);
                  const currentTime = multiDateTimes[dateStr] || (durationHours === 4 ? '08:00 - 12:00' : durationHours === 8 ? '08:00 - 17:00' : '08:00 - 17:00');
                  const isPresetTime = ['08:00 - 12:00', '13:00 - 17:00', '08:00 - 17:00'].includes(currentTime);

                  return (
                    <div
                      key={dateStr}
                      className="p-3 rounded-lg border border-[#999ca3]/35 bg-[#f8f9fa] text-sm text-[#000000] space-y-2 shadow-2xs hover:border-[#e16236]/55 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-bold text-[#999ca3] w-6 text-xs tabular-nums">#{idx + 1}</span>
                          <span className="font-mono font-bold text-[#000000] text-sm tabular-nums">{dateStr}</span>
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded border shrink-0 ${
                              dType.isWeekend
                                ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/40'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40'
                            }`}
                          >
                            {dType.isWeekend ? 'เสาร์-อาทิตย์' : 'วันธรรมดา'} ({dType.dayName})
                          </span>
                        </div>

                        {multiDates.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDate(dateStr)}
                            className="text-[#999ca3] hover:text-[#e16236] p-1 cursor-pointer shrink-0"
                            title="ลบวันนี้ออก"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Time selector for this specific day */}
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] p-2 rounded-md border border-[#999ca3]/30">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#31393b] shrink-0">
                          <Clock className="w-3.5 h-3.5 text-[#e16236]" />
                          <span>เวลาใช้งาน:</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-[190px]">
                          <select
                            value={isPresetTime ? currentTime : 'custom'}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === 'custom') {
                                setMultiDateTimes((prev) => ({ ...prev, [dateStr]: '12:00 - 18:00' }));
                                setMultiDateHours((prev) => ({ ...prev, [dateStr]: 6 }));
                              } else {
                                setMultiDateTimes((prev) => ({ ...prev, [dateStr]: val }));
                                if (val === '08:00 - 12:00' || val === '13:00 - 17:00') {
                                  setMultiDateHours((prev) => ({ ...prev, [dateStr]: 4 }));
                                } else if (val === '08:00 - 17:00') {
                                  setMultiDateHours((prev) => ({ ...prev, [dateStr]: 8 }));
                                }
                              }
                            }}
                            className="flex-1 bg-[#f8f9fa] border border-[#999ca3]/50 rounded px-2 py-1 text-xs font-medium text-[#000000] cursor-pointer focus:border-[#e16236] focus:outline-none"
                          >
                            <option value="08:00 - 12:00">ครึ่งวันเช้า (08:00 - 12:00 / 4 ชม.)</option>
                            <option value="13:00 - 17:00">ครึ่งวันบ่าย (13:00 - 17:00 / 4 ชม.)</option>
                            <option value="08:00 - 17:00">เต็มวัน (08:00 - 17:00 / 8 ชม.)</option>
                            <option value="custom">พิมพ์เวลาเอง (เช่น 12.00 - 18.00)</option>
                          </select>

                          {/* Custom Time Input if chosen */}
                          {!isPresetTime && (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={currentTime}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setMultiDateTimes((prev) => ({ ...prev, [dateStr]: val }));
                                  const parsedH = parseTimeRangeStringToHours(val);
                                  if (parsedH > 0) {
                                    setMultiDateHours((prev) => ({ ...prev, [dateStr]: parsedH }));
                                  }
                                }}
                                placeholder="เช่น 12.00 - 18.00"
                                className="w-32 px-2 py-1 border border-[#e16236]/55 bg-[#ffffff] rounded text-xs font-mono font-bold text-[#000000] focus:outline-none"
                              />
                              <span className="text-xs font-bold bg-[#e16236]/10 text-[#e16236] px-1.5 py-0.5 rounded whitespace-nowrap tabular-nums">
                                {multiDateHours[dateStr] || parseTimeRangeStringToHours(currentTime) || 4} ชม.
                              </span>
                            </div>
                          )}

                          {/* Apply to all days button */}
                          {multiDates.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const newMap: Record<string, string> = {};
                                const newHrsMap: Record<string, number> = {};
                                const parsedH = parseTimeRangeStringToHours(currentTime);
                                const hrs = multiDateHours[dateStr] || (parsedH > 0 ? parsedH : (currentTime.includes('08:00 - 17:00') ? 8 : 4));
                                multiDates.forEach((d) => {
                                  newMap[d] = currentTime;
                                  newHrsMap[d] = hrs;
                                });
                                setMultiDateTimes(newMap);
                                setMultiDateHours(newHrsMap);
                              }}
                              className="px-2 py-1 text-xs bg-[#f8f9fa] hover:bg-[#31393b] text-[#31393b] hover:text-[#ffffff] rounded border border-[#999ca3]/40 font-medium whitespace-nowrap transition-colors cursor-pointer"
                              title="นำเวลาของวันนี้ไปตั้งให้ทุกวันในรายการทันที"
                            >
                              ใช้กับทุกวัน
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Add custom date */}
              <div className="flex items-center gap-2 pt-2 border-t border-[#999ca3]/25">
                <input
                  type="date"
                  value={newDateInput}
                  onChange={(e) => setNewDateInput(e.target.value)}
                  className="flex-1 px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-sm font-mono text-[#000000] focus:outline-none focus:border-[#e16236]"
                  placeholder="เลือกวันที่เพื่อเพิ่ม"
                />
                <button
                  type="button"
                  onClick={() => addCustomDate(newDateInput)}
                  disabled={!newDateInput}
                  className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] disabled:opacity-40 text-[#ffffff] rounded text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap"
                >
                  + เพิ่มวันที่
                </button>
              </div>

              {/* Duration selector for all days */}
              <div className="pt-2 border-t border-[#999ca3]/25 space-y-2">
                <label className="text-sm font-bold text-[#31393b] flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-[#e16236]" />
                  <span>ระยะเวลาใช้งานต่อวัน</span>
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[4, 8].map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => handleQuickHours(h)}
                      className={`flex-1 py-1.5 px-2.5 rounded text-xs sm:text-sm font-bold transition-all cursor-pointer whitespace-nowrap ${
                        durationHours === h
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs'
                          : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35 hover:border-[#31393b]'
                      }`}
                    >
                      {h} ชม. {h === 4 ? '(ครึ่งวัน)' : '(เต็มวัน)'}
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min="1"
                      max="24"
                      value={durationHours}
                      onChange={(e) => setDurationHours(Math.max(1, Number(e.target.value) || 1))}
                      className="w-14 px-2 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-center text-sm font-bold text-[#000000] tabular-nums focus:outline-none focus:border-[#e16236]"
                    />
                    <span className="text-xs text-[#31393b]">ชม.</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column (7 cols): 2. เลือกห้องที่ต้องการใช้งาน (Multi Room Selection) */}
            <div className="lg:col-span-7 bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-2.5">
                <label className="text-sm font-bold text-[#000000] flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-[#e16236]" />
                  <span>2. เลือกห้องประชุม (เลือกแล้ว {multiSelectedRoomIds.length} ห้อง)</span>
                </label>
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={selectAllRoomsInFloor}
                    className="px-2.5 py-1 rounded bg-[#f8f9fa] hover:bg-[#31393b] hover:text-[#ffffff] border border-[#999ca3]/35 text-[#31393b] font-semibold transition-colors cursor-pointer"
                  >
                    เลือกทุกห้องใน {multiFloor}
                  </button>
                  {multiSelectedRoomIds.length > 0 && (
                    <button
                      type="button"
                      onClick={clearSelectedRooms}
                      className="px-2.5 py-1 rounded text-[#999ca3] hover:text-[#e16236] font-medium cursor-pointer"
                    >
                      ล้างการเลือก
                    </button>
                  )}
                </div>
              </div>

              {/* Floor Switcher */}
              <div className="flex flex-wrap gap-1.5">
                {floors.map((floor) => {
                  const count = roomItems.filter((r) => r.floor === floor).length;
                  const selectedInFloor = roomItems.filter(
                    (r) => r.floor === floor && multiSelectedRoomIds.includes(r.id)
                  ).length;
                  return (
                    <button
                      type="button"
                      key={floor}
                      onClick={() => setMultiFloor(floor)}
                      className={`px-2.5 py-1.5 rounded-md text-[13px] font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                        multiFloor === floor
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs'
                          : 'bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/35 hover:border-[#31393b]'
                      }`}
                    >
                      <span>{floor}</span>
                      {selectedInFloor > 0 ? (
                        <span className={`w-5 h-5 rounded-full text-xs flex items-center justify-center font-bold tabular-nums ${
                          multiFloor === floor ? 'bg-[#ffffff] text-[#e16236]' : 'bg-[#e16236] text-[#ffffff]'
                        }`}>
                          {selectedInFloor}
                        </span>
                      ) : (
                        <span className="text-xs font-normal opacity-80 tabular-nums">({count})</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Room Checkbox Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-64 overflow-y-auto pr-1">
                {roomsForMultiFloor.map((room) => {
                  const isChecked = multiSelectedRoomIds.includes(room.id);
                  return (
                    <div
                      key={room.id}
                      onClick={() => toggleRoomSelection(room.id)}
                      className={`p-3 rounded-lg border text-left cursor-pointer transition-all flex items-start gap-2.5 ${
                        isChecked
                          ? 'bg-[#e16236]/5 border-[#e16236] shadow-2xs'
                          : 'bg-[#ffffff] border-[#999ca3]/35 hover:border-[#31393b]'
                      }`}
                    >
                      <div className="pt-0.5 shrink-0">
                        {isChecked ? (
                          <CheckSquare className="w-4 h-4 text-[#e16236]" />
                        ) : (
                          <Square className="w-4 h-4 text-[#999ca3]" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="font-bold text-[13px] text-[#000000] truncate">
                            {room.name}
                          </span>
                          <span className="font-mono text-xs font-bold text-[#31393b] shrink-0 tabular-nums">
                            ฿{formatCurrency(room.unitPrice)}
                          </span>
                        </div>
                        {room.capacity && (
                          <div className="text-xs text-[#31393b] truncate mt-0.5">
                            {room.capacity}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs text-[#999ca3]">
                          <span>{room.floor}</span>
                          {room.sizeSqM && <span>• {room.sizeSqM} ตร.ม.</span>}
                          {room.hasNaturalLight && <span className="text-[#31393b]">• แสงธรรมชาติ</span>}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Step 4: Summary of Items to be Created & Batch Add Button */}
          {generatedMultiItems.length > 0 && (
            <div className="p-4 sm:p-5 bg-[#ffffff] border-2 border-[#e16236] rounded-xl space-y-3.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h5 className="font-extrabold text-[#000000] text-base flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#e16236]" />
                    <span>
                      พร้อมสร้าง {generatedMultiItems.length} รายการ (จาก {multiDates.length} วัน × {multiSelectedRoomIds.length} ห้อง)
                    </span>
                  </h5>
                  <p className="text-[13px] text-[#31393b] mt-0.5 leading-relaxed">
                    แต่ละรายการจะมีข้อมูล <strong className="text-[#000000]">ชื่อห้อง, วันที่ใช้งาน, และราคา (ตามวันธรรมดา/วันหยุด)</strong> กำกับไว้อย่างแม่นยำ
                  </p>
                </div>

                <div className="text-right">
                  <div className="text-xs text-[#999ca3]">ราคาสุทธิรวมทั้งหมด:</div>
                  <div className="text-xl font-extrabold font-mono text-[#000000] tabular-nums">
                    ฿{formatCurrency(multiNetTotal)} <span className="text-sm font-normal font-sans text-[#31393b]">บาท</span>
                  </div>
                  {discountRate > 0 && (
                    <div className="text-[13px] font-bold text-[#e16236] tabular-nums">
                      ใช้ส่วนลด {discountRate}% (ประหยัด ฿{formatCurrency(multiGrossTotal - multiNetTotal)})
                    </div>
                  )}
                </div>
              </div>

              {/* Preview items sample list */}
              <div className="bg-[#f8f9fa] p-3 rounded-lg border border-[#999ca3]/35 max-h-40 overflow-y-auto divide-y divide-[#999ca3]/20 text-[13px]">
                {generatedMultiItems.map((item, idx) => (
                  <div key={item.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-bold text-[#999ca3] text-xs tabular-nums">#{idx + 1}</span>
                      <span className="font-medium text-[#000000] truncate">{item.description}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono shrink-0 tabular-nums">
                      <span className="text-xs text-[#31393b]">
                        {item.quantity} {item.unit}
                      </span>
                      <span className="font-bold text-[#000000]">
                        ฿{formatCurrency(item.amount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Big Batch Add Button */}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleAddAllMultiItems}
                  className="w-full sm:w-auto px-6 py-2.5 bg-[#e16236] hover:bg-[#c95128] active:scale-95 text-[#ffffff] rounded-xl text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer"
                >
                  <PlusCircle className="w-4 h-4 text-[#ffffff]" />
                  <span>เพิ่มทั้ง {generatedMultiItems.length} รายการลงในตารางใบเสนอราคา</span>
                </button>
              </div>
            </div>
          )}

          {generatedMultiItems.length === 0 && (
            <div className="p-6 bg-[#ffffff] border border-[#999ca3]/35 rounded-xl text-center text-sm text-[#31393b]">
              <p className="font-semibold text-[#000000]">กรุณาเลือกอย่างน้อย 1 ห้อง และ 1 วันที่ใช้งาน เพื่อสร้างรายการ</p>
              <p className="text-[13px] text-[#999ca3] mt-1">
                ติ๊กเลือกห้องจากรายการด้านขวา และเพิ่มวันที่จัดงานจากรายการด้านซ้าย
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
