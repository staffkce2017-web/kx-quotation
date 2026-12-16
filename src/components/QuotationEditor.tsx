import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Quotation,
  QuotationItem,
  CustomerRecord,
  CustomerSyncConfig,
  PaymentTermType,
  RoomCatalogItem,
  QuotationLayoutSettings,
  DEFAULT_LAYOUT_SETTINGS,
  AnnexConfig,
  AnnexEquipmentRow,
  AnnexFineRow,
  AdditionalSignatureItem,
  BankInfo,
} from '../types';
import { PRESET_ROOMS_AND_EQUIPMENT } from '../data/initialData';
import { QuotationDocument } from './QuotationDocument';
import { AnnexDocument, DEFAULT_ANNEX_EQUIPMENT, DEFAULT_ANNEX_FINES, DEFAULT_ANNEX_TERMS_TEXT } from './AnnexDocument';
import { ScaledDocumentFrame } from './ScaledDocumentFrame';
import { KXLogo } from './KXLogo';
import { QRCodeCanvas } from './QRCodeCanvas';
import { generatePromptPayPayload } from '../utils/promptpay';
import { useAuth } from '../context/AuthContext';
import { arabicToThaiBahtText, formatCurrency, formatThaiDate, formatThaiDateSmart, formatThaiDateRange, formatEnglishDate, isNoDiscountItem } from '../utils/thaiBahtText';
import {
  getNextQuotationNumber,
  checkQuoteNumberAvailability,
  loadNumberingSettings,
  NumberingSettings,
  getAvailableReusableQuotationNumbers,
  removeReusableQuotationNumber,
  REUSABLE_QUOTE_NUMBERS_STORAGE_KEY,
  REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT,
} from '../utils/numberGenerator';
import { translateQuotationToEnglish, restoreQuotationToThai, translatePhrase } from '../utils/quotationTranslator';
import { NumberingSettingsModal } from './NumberingSettingsModal';
import { CustomerSyncModal } from './CustomerSyncModal';
import { RoomCatalogModal } from './RoomCatalogModal';
import { DynamicRoomCalculator } from './DynamicRoomCalculator';
import { FoodCateringModal } from './FoodCateringModal';
import {
  SignerPreset,
  createTextSvgSignature,
  DEFAULT_PRESET_PREPARED_BY,
  PREPARED_BY_PRESETS_STORAGE_KEY,
  PREPARED_BY_REMOVED_STORAGE_KEY,
  loadPreparedByPresets,
  savePreparedByPresets,
  PRESET_PREPARED_BY,
  findPreparedPreset,
  isMatchingPreparedBy,
  PRESET_APPROVED_BY,
  PRESET_AUTHORIZED,
} from '../utils/signerPresets';
import { loadRoomCatalog, getDayType, getAvailableFloors } from '../utils/roomCatalog';
import {
  loadCustomers,
  saveCustomers,
  loadSyncConfig,
  saveSyncConfig,
  DEFAULT_CUSTOMER_SHEET_URL,
  findCustomerByCode,
  searchCustomers,
  fetchCustomerDataFromUrl,
  mergeCustomers,
  syncCustomersRealtime,
  normalizeCustomerCode,
  parseCustomerData,
  sanitizeCustomerRecord,
  upsertCustomerRecord,
} from '../utils/customerSync';
import {
  getRememberedItems,
  saveItemToPricingMemory,
  getCustomerPreference,
  saveCustomerQuotationMemory,
  findRememberedPriceForDescription,
  RememberedItem,
  CustomerPricingPreference,
} from '../utils/pricingMemory';
import {
  processSignatureFile,
  processSignatureDataUrl,
  invertSignatureImage,
  convertToBlueInk,
  convertToBlackInk,
  compactSignatureDataUrl,
} from '../utils/signatureProcessor';
import {
  HEADER_BRANDING_STORAGE_KEY,
  SIGNATURES_STORAGE_KEY,
  SIGNATURE_DEFAULTS_UPDATED_EVENT,
  SavedSignatureDefaults,
  loadSavedSignatureDefaults,
  saveSignatureDefaults,
  flushSignatureDefaultsToFirestore,
  loadSignatureDefaultsFromFirestoreOnce,
  scheduleSignatureDefaultsCloudSync,
  getStaffSavedSignature,
  saveStaffSignature,
  getRoleStaffSavedSignature,
  saveRoleStaffSignature,
} from '../utils/signatureDefaults';
import { ManagePreparedByModal } from './ManagePreparedByModal';
import {
  deduplicateFoodItems,
  isFoodOrCateringItem,
  computeItemsTotalAmount,
  normalizeQuotationItemUnit,
} from '../utils/foodDeduplication';
import {
  BookingPrefillParams,
  sanitizeShortQuotationUrl,
  buildBookingPrefillQuotation,
  mergeLatestBookingIntoExistingQuotation,
  hasSyncableBookingContent,
} from '../utils/bookingParams';
import { generateQuotationPdfBase64 } from '../utils/pdfExport';
import {
  uploadQuotationPdfToDrive,
  getQuotationDriveUrl,
  getVersionedDriveUrl,
  appendCacheBuster,
} from '../utils/driveQuotationUpload';
import {
  Plus,
  Trash2,
  Eye,
  Edit3,
  Save,
  Sparkles,
  Copy,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Settings,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Hash,
  Link2,
  Database,
  Users,
  Building,
  Building2,
  Zap,
  Coffee,
  Utensils,
  Mail,
  Phone,
  Search,
  Check,
  Tag,
  Percent,
  Calendar,
  Clock,
  Layers,
  Upload,
  Image as ImageIcon,
  X,
  Sliders,
  SlidersHorizontal,
  Move,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Type,
  Smile,
  Maximize2,
  Minimize2,
  LayoutTemplate,
  EyeOff,
  LayoutGrid,
  CheckSquare,
  Square,
  FileText,
  ChevronsUpDown,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  PenTool,
  UserCheck,
  MapPin,
  Globe,
  QrCode,
  CreditCard,
  BookmarkCheck,
  ExternalLink,
  Loader2,
} from 'lucide-react';

const BANK_INFO_STORAGE_KEY = 'kx_bank_payment_info_pref_v1';

function getSavedBankInfo(): Partial<BankInfo> | null {
  try {
    const raw = localStorage.getItem(BANK_INFO_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return null;
}

export {
  getStaffSavedSignature,
  saveStaffSignature,
  createTextSvgSignature,
  DEFAULT_PRESET_PREPARED_BY,
  PREPARED_BY_PRESETS_STORAGE_KEY,
  loadPreparedByPresets,
  savePreparedByPresets,
  PRESET_PREPARED_BY,
  findPreparedPreset,
  PRESET_APPROVED_BY,
  PRESET_AUTHORIZED,
};
export type { SignerPreset };

export const generateStandardPaymentTerms = (
  type: PaymentTermType = 'PRIVATE_7_DAYS',
  dueDate?: string,
  noticeDate?: string
): string => {
  const formattedDueDate = dueDate ? formatThaiDate(dueDate, 'full') : '';
  const formattedNoticeDate = noticeDate ? formatThaiDate(noticeDate, 'full') : '';

  const line1 =
    type === 'GOVERNMENT_30_DAYS'
      ? `• เครดิตวางบิลชำระเงินภายใน 30 วัน${formattedDueDate ? ` (ครบกำหนดชำระเงินวันที่ ${formattedDueDate})` : ''}`
      : `• กรุณาชำระเงิน 100% ก่อนเริ่มงานอย่างน้อย 7 วัน${formattedDueDate ? ` (กำหนดชำระภายในวันที่ ${formattedDueDate})` : ''}`;

  return [
    line1,
    '• KX เป็นหน่วยงานราชการ ไม่มี Vat ไม่มีหัก ณ ที่จ่าย ลูกค้าสามารถขอเอกสารเพิ่มเติมกับเจ้าหน้าที่ฝ่ายขาย',
    `• ในกรณีของการเปลี่ยนแปลง/ยกเลิกหรือขอยกเว้น กรุณาแจ้งให้เราทราบล่วงหน้าอย่างน้อย 14 วัน${formattedNoticeDate ? ` (ภายในวันที่ ${formattedNoticeDate})` : ''} หากไม่ปฏิบัติตามเงื่อนไข ทางอาคารเคเอกซ์ขอสงวนสิทธิ์ในการจองครั้งถัดไป`,
    '• หากไม่แจ้งให้ทราบทางอาคาร KX ขอสงวนสิทธิ์ที่จะไม่คืนเงินในกรณีใด ๆ ทั้งสิ้น',
    '• สำหรับข้อมูลเพิ่มเติมกรุณาติดต่อ 02-4707907 (คุณมด บัญชี) 02-4707906 (บุ๊ค, นุ้ค, ติ๊ก )',
  ].join('\n');
};

export const generateStandardPaymentTermsEn = (
  type: PaymentTermType = 'PRIVATE_7_DAYS',
  dueDate?: string,
  noticeDate?: string
): string => {
  const formattedDueDate = dueDate ? formatEnglishDate(dueDate, 'full') : '';
  const formattedNoticeDate = noticeDate ? formatEnglishDate(noticeDate, 'full') : '';

  const line1 =
    type === 'GOVERNMENT_30_DAYS'
      ? `• Credit billing terms: payment within 30 days${formattedDueDate ? ` (Due date: ${formattedDueDate})` : ''}`
      : `• Please pay 100% at least 7 days prior to event date${formattedDueDate ? ` (Due date: ${formattedDueDate})` : ''}`;

  return [
    line1,
    '• KX is a government agency; exempt from VAT and Withholding Tax. Clients may request official documentation from sales officers.',
    `• In case of modification/cancellation or exemption, please notify at least 14 days in advance${formattedNoticeDate ? ` (by ${formattedNoticeDate})` : ''}. Failure to comply reserves KX's rights on subsequent bookings.`,
    '• Failure to notify in advance will result in a strictly non-refundable policy under all circumstances.',
    '• For further information, please contact 02-4707907 (Khun Mod, Accounting) or 02-4707906 (Book, Nook, Tik - Sales).',
  ].join('\n');
};



const getSavedHeaderBranding = () => {
  try {
    const saved = localStorage.getItem(HEADER_BRANDING_STORAGE_KEY);
    if (saved) {
      return JSON.parse(saved);
    }
  } catch (e) {
    console.warn('Failed to load header branding from localStorage:', e);
  }
  return null;
};

const getSavedSignatures = () => {
  return loadSavedSignatureDefaults();
};

interface QuotationEditorProps {
  initialQuotation?: Partial<Quotation> | null;
  latestBookingPrefill?: BookingPrefillParams | null;
  quotations: Quotation[];
  onSave: (savedQuotation: Quotation) => void | Promise<void>;
  onCancel: () => void;
  onOpenExistingQuotation?: (quotation: Quotation) => void;
}

export function stripWeekdayLabel(text: string): string {
  if (!text) return '';
  let cleaned = text
    // 1. Remove day notes
    .replace(/\s*•\s*วันธรรมดา\s*จันทร์\s*-\s*ศุกร์/gi, '')
    .replace(/\s*\(วันธรรมดา\s*จันทร์\s*-\s*ศุกร์\)/gi, '')
    .replace(/วันธรรมดา\s*จันทร์\s*-\s*ศุกร์/gi, '')
    .replace(/\s*•\s*วันเสาร์\s*-\s*อาทิตย์/gi, '')
    .replace(/\s*\(วันเสาร์\s*-\s*อาทิตย์\)/gi, '')
    .replace(/วันเสาร์\s*-\s*อาทิตย์/gi, '')
    // 2. Remove half-day / full-day / hourly notes in parenthesis or standalone
    .replace(/\s*\(\s*ครึ่งวัน[^)]*\)/gi, '')
    .replace(/\s*\(\s*เต็มวัน[^)]*\)/gi, '')
    .replace(/\s*\(\s*\d+\s*ชม\.?[^)]*\)/gi, '')
    .replace(/\s*•\s*ครึ่งวัน[^\n)]*/gi, '')
    .replace(/\s*•\s*เต็มวัน[^\n)]*/gi, '')
    // 3. Clean up empty parentheses, dangling bullets or spaces
    .replace(/\(\s*•\s*/g, '(')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*•\s*$/g, '')
    .replace(/\s*\(\s*$/g, '')
    .trim();

  // Ensure matching parentheses
  const openCount = (cleaned.match(/\(/g) || []).length;
  const closeCount = (cleaned.match(/\)/g) || []).length;
  if (openCount > closeCount) {
    cleaned += ')'.repeat(openCount - closeCount);
  }

  return cleaned;
}

export function findMatchingRoom(item: QuotationItem, catalog: RoomCatalogItem[]): RoomCatalogItem | undefined {
  if (item.roomId) {
    const found = catalog.find((r) => r.id === item.roomId);
    if (found) return found;
  }
  if (item.roomName) {
    const found = catalog.find((r) => r.name.toLowerCase() === item.roomName?.toLowerCase());
    if (found) return found;
  }
  const desc = (item.description || '').toLowerCase();
  const rooms = catalog.filter((r) => r.category === 'room').sort((a, b) => b.name.length - a.name.length);
  for (const r of rooms) {
    const cleanName = r.name.toLowerCase().trim();
    if (cleanName && desc.includes(cleanName)) {
      return r;
    }
  }
  for (const r of rooms) {
    const words = r.name.toLowerCase().split(/\s+/);
    for (const w of words) {
      if (w.length >= 3 && desc.includes(w)) {
        return r;
      }
    }
  }
  return undefined;
}

export function detectRateType(item: QuotationItem): 'half_day' | 'half_day_afternoon' | 'full_day' | 'custom' {
  if (item.rateType) return item.rateType;
  const desc = (item.description || '').toLowerCase();
  const time = (item.usageTime || item.eventTime || '').toLowerCase();
  if (desc.includes('ครึ่งวัน') || time.includes('12:00')) {
    return 'half_day';
  }
  if (time.includes('13:00') && time.includes('17:00')) {
    return 'half_day_afternoon';
  }
  if (desc.includes('เต็มวัน') || time.includes('17:00') || time.includes('18:00') || desc.includes('8 ชม')) {
    return 'full_day';
  }
  return 'half_day';
}

export const QuotationEditor: React.FC<QuotationEditorProps> = ({
  initialQuotation,
  latestBookingPrefill = null,
  quotations = [],
  onSave,
  onCancel,
  onOpenExistingQuotation,
}) => {
  const { userProfile } = useAuth();
  const isEditing = Boolean(initialQuotation?.id);

  const defaultDate = new Date().toISOString().split('T')[0];

  const hasPresetQuoteNumber = Boolean(initialQuotation?.quoteNumber?.trim());

  // Auto-run number states
  const [autoRunOnDateChange, setAutoRunOnDateChange] = useState(!isEditing && !hasPresetQuoteNumber);
  const [isNumberSettingsOpen, setIsNumberSettingsOpen] = useState(false);
  const [hasManuallyEditedQuoteNumber, setHasManuallyEditedQuoteNumber] = useState(hasPresetQuoteNumber);
  const [formValidationError, setFormValidationError] = useState<string | null>(null);
  const [pendingDuplicateConfirm, setPendingDuplicateConfirm] = useState<boolean>(false);
  const [copiedLinkedUrl, setCopiedLinkedUrl] = useState<boolean>(false);
  const [isSavingQuotation, setIsSavingQuotation] = useState<boolean>(false);
  const [saveProgressText, setSaveProgressText] = useState<string>('');
  const [pdfCaptureQuotation, setPdfCaptureQuotation] = useState<Quotation | null>(null);

  // Form State
  const [quoteNumber, setQuoteNumber] = useState(() => {
    if (initialQuotation?.quoteNumber?.trim()) return initialQuotation.quoteNumber.trim();
    return getNextQuotationNumber(quotations, defaultDate);
  });
  const [issueDate, setIssueDate] = useState(initialQuotation?.issueDate || defaultDate);
  const [jobTitle, setJobTitle] = useState(initialQuotation?.jobTitle || '');
  const prevJobTitleRef = useRef(initialQuotation?.jobTitle || '');
  const [eventTime, setEventTime] = useState(initialQuotation?.eventTime || '');
  const [bookingRoomNameState, setBookingRoomNameState] = useState(initialQuotation?.bookingRoomName || '');
  const [bookingRoomCodeState, setBookingRoomCodeState] = useState(initialQuotation?.bookingRoomCode || '');
  const [bookingRoomLabelState, setBookingRoomLabelState] = useState(initialQuotation?.bookingRoomLabel || '');
  const [bookingFloorState, setBookingFloorState] = useState(initialQuotation?.bookingFloor || '');
  const [bookingNotesState, setBookingNotesState] = useState(initialQuotation?.bookingNotes || '');
  const [localBookingSyncNotice, setLocalBookingSyncNotice] = useState<string | null>(() => {
    try {
      if (initialQuotation?.id && sessionStorage.getItem('kx_just_merged_booking_quote') === initialQuotation.id) {
        sessionStorage.removeItem('kx_just_merged_booking_quote');
        return `อัปเดตข้อมูลจากการจองล่าสุดลงในใบเสนอราคาเดิม ${initialQuotation.quoteNumber || ''} แบบ Local แล้ว (ยังไม่บันทึกทับ — กด "บันทึกการแก้ไข" เพื่อยืนยันและอัปเดตไฟล์)`;
      }
    } catch {}
    return null;
  });

  // Keep running number updated as Firestore quotations finish loading (only for new quotations without a preset/manual number)
  useEffect(() => {
    if (!isEditing && !hasManuallyEditedQuoteNumber && !hasPresetQuoteNumber) {
      setQuoteNumber(getNextQuotationNumber(quotations, issueDate || defaultDate));
    }
  }, [quotations, isEditing, hasManuallyEditedQuoteNumber, hasPresetQuoteNumber, issueDate, defaultDate]);

  // Customer & Event Form State (Unified formData state for direct two-way binding)
  const [formData, setFormData] = useState({
    customerCode: initialQuotation?.customer?.customerCode || '',
    customerName: initialQuotation?.customer?.name || '',
    taxId: initialQuotation?.customer?.taxId || '',
    address: initialQuotation?.customer?.address || '',
    contactPerson: initialQuotation?.customer?.contactPerson || '',
    mobile: initialQuotation?.customer?.mobile || '',
    phone: initialQuotation?.customer?.phone || '',
    email: initialQuotation?.customer?.email || '',
    eventDate: initialQuotation?.eventDate || initialQuotation?.usageDate || defaultDate || '',
    pax: initialQuotation?.attendees ? String(initialQuotation.attendees) : '',
  });

  // Backward-compatible individual field aliases
  const customerName = formData.customerName;
  const taxId = formData.taxId;
  const address = formData.address;
  const customerCode = formData.customerCode;
  const contactPerson = formData.contactPerson;
  const mobile = formData.mobile;
  const phone = formData.phone;
  const email = formData.email;
  const eventDate = formData.eventDate;

  const setCustomerCode = (val: string) => setFormData((prev) => ({ ...prev, customerCode: val }));
  const setCustomerName = (val: string) => setFormData((prev) => ({ ...prev, customerName: val }));
  const setTaxId = (val: string) => setFormData((prev) => ({ ...prev, taxId: val }));
  const setAddress = (val: string) => setFormData((prev) => ({ ...prev, address: val }));
  const setContactPerson = (val: string) => setFormData((prev) => ({ ...prev, contactPerson: val }));
  const setMobile = (val: string) => setFormData((prev) => ({ ...prev, mobile: val }));
  const setPhone = (val: string) => setFormData((prev) => ({ ...prev, phone: val }));
  const setEmail = (val: string) => setFormData((prev) => ({ ...prev, email: val }));
  const setEventDate = (val: string) => setFormData((prev) => ({ ...prev, eventDate: val }));

  // Customer DB & Link Sync State
  const [customers, setCustomers] = useState<CustomerRecord[]>(loadCustomers);
  const [isCustomerSyncOpen, setIsCustomerSyncOpen] = useState(false);
  const [matchedCustomer, setMatchedCustomer] = useState<CustomerRecord | null>(() => {
    if (initialQuotation?.customer?.customerCode) {
      return findCustomerByCode(initialQuotation.customer.customerCode, loadCustomers()) || null;
    }
    return null;
  });
  const prevInitialCustomerRef = useRef({
    customerCode: initialQuotation?.customer?.customerCode || '',
    customerName: initialQuotation?.customer?.name || '',
    taxId: initialQuotation?.customer?.taxId || '',
    address: initialQuotation?.customer?.address || '',
    contactPerson: initialQuotation?.customer?.contactPerson || '',
    mobile: initialQuotation?.customer?.mobile || '',
    phone: initialQuotation?.customer?.phone || '',
    email: initialQuotation?.customer?.email || '',
    jobTitle: initialQuotation?.jobTitle || '',
    eventDate: initialQuotation?.eventDate || initialQuotation?.usageDate || '',
    eventTime: initialQuotation?.eventTime || '',
    pax: initialQuotation?.attendees ? String(initialQuotation.attendees) : '',
  });

  // Sync incoming initialQuotation updates (e.g. postMessage / BroadcastChannel / remote enrichment)
  useEffect(() => {
    if (!initialQuotation) return;
    const prevInit = prevInitialCustomerRef.current;
    const nextCust = initialQuotation.customer;
    const incomingCode = (nextCust?.customerCode || '').trim();
    const incomingName = (nextCust?.name || '').trim();
    const incomingTax = (nextCust?.taxId || '').trim();
    const incomingAddress = (nextCust?.address || '').trim();
    const incomingContact = (nextCust?.contactPerson || '').trim();
    const incomingMobile = (nextCust?.mobile || '').trim();
    const incomingPhone = (nextCust?.phone || '').trim();
    const incomingEmail = (nextCust?.email || '').trim();
    const incomingEventDate = (initialQuotation.eventDate || initialQuotation.usageDate || '').trim();
    const incomingPax = initialQuotation.attendees ? String(initialQuotation.attendees) : '';

    setFormData((curr) => {
      const pickUpdated = (currentVal: string, prevInitVal: string, nextVal: string) => {
        if (!nextVal) return currentVal;
        if (!currentVal.trim() || currentVal === prevInitVal) return nextVal;
        return currentVal;
      };
      return {
        ...curr,
        customerCode: pickUpdated(curr.customerCode, prevInit.customerCode, incomingCode),
        customerName: pickUpdated(curr.customerName, prevInit.customerName, incomingName),
        taxId: pickUpdated(curr.taxId, prevInit.taxId, incomingTax),
        address: pickUpdated(curr.address, prevInit.address, incomingAddress),
        contactPerson: pickUpdated(curr.contactPerson, prevInit.contactPerson, incomingContact),
        mobile: pickUpdated(curr.mobile, prevInit.mobile, incomingMobile),
        phone: pickUpdated(curr.phone, prevInit.phone, incomingPhone),
        email: pickUpdated(curr.email, prevInit.email, incomingEmail),
        eventDate: pickUpdated(curr.eventDate, prevInit.eventDate, incomingEventDate),
        pax: pickUpdated(curr.pax, prevInit.pax, incomingPax),
      };
    });

    if (initialQuotation.jobTitle && (!jobTitle.trim() || jobTitle === prevInit.jobTitle)) {
      setJobTitle(initialQuotation.jobTitle);
    }
    if (initialQuotation.eventTime && (!eventTime.trim() || eventTime === prevInit.eventTime)) {
      setEventTime(initialQuotation.eventTime);
    }
    if (initialQuotation.bookingRoomName !== undefined) {
      setBookingRoomNameState(initialQuotation.bookingRoomName || '');
    }
    if (initialQuotation.bookingRoomCode !== undefined) {
      setBookingRoomCodeState(initialQuotation.bookingRoomCode || '');
    }
    if (initialQuotation.bookingRoomLabel !== undefined) {
      setBookingRoomLabelState(initialQuotation.bookingRoomLabel || '');
    }
    if (initialQuotation.bookingFloor !== undefined) {
      setBookingFloorState(initialQuotation.bookingFloor || '');
    }
    if (initialQuotation.bookingNotes !== undefined) {
      setBookingNotesState(initialQuotation.bookingNotes || '');
    }

    prevInitialCustomerRef.current = {
      customerCode: incomingCode || prevInit.customerCode,
      customerName: incomingName || prevInit.customerName,
      taxId: incomingTax || prevInit.taxId,
      address: incomingAddress || prevInit.address,
      contactPerson: incomingContact || prevInit.contactPerson,
      mobile: incomingMobile || prevInit.mobile,
      phone: incomingPhone || prevInit.phone,
      email: incomingEmail || prevInit.email,
      jobTitle: initialQuotation.jobTitle || prevInit.jobTitle,
      eventDate: incomingEventDate || prevInit.eventDate,
      eventTime: initialQuotation.eventTime || prevInit.eventTime,
      pax: incomingPax || prevInit.pax,
    };
  }, [initialQuotation]);

  // Keep matchedCustomer updated if customers list refreshes or customerCode matches a DB entry
  useEffect(() => {
    const code = (formData.customerCode || '').trim();
    if (!code) return;
    const found = findCustomerByCode(code, customers);
    if (found) {
      setMatchedCustomer((prev) => (prev?.customerCode === found.customerCode && prev?.updatedAt === found.updatedAt ? prev : found));
    }
  }, [customers, formData.customerCode]);

  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const [isQuickSyncing, setIsQuickSyncing] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showSmartPaste, setShowSmartPaste] = useState(false);
  const [smartPasteText, setSmartPasteText] = useState('');
  const [syncConfig, setSyncConfig] = useState<CustomerSyncConfig>(loadSyncConfig);
  const [sheetUrlInput, setSheetUrlInput] = useState<string>(
    () => loadSyncConfig().sheetUrl || DEFAULT_CUSTOMER_SHEET_URL
  );
  const hasUserEditedSheetUrlRef = useRef<boolean>(false);
  const [showSheetLinkBar, setShowSheetLinkBar] = useState<boolean>(true);

  // Customer discount rate state (sourced from initial quotation, matched customer from Column J, or default 0)
  const initialDiscountRate = initialQuotation?.customer?.discountRate !== undefined
    ? initialQuotation.customer.discountRate
    : (matchedCustomer?.discountRate ?? 0);
  const [customerDiscountRate, setCustomerDiscountRate] = useState<number>(initialDiscountRate);
  const [discountRateInput, setDiscountRateInput] = useState<string>(String(initialDiscountRate));
  const [isDiscountOverridden, setIsDiscountOverridden] = useState<boolean>(false);

  const normalizeIncomingItemsList = (rawList: QuotationItem[], fallbackEventDate?: string, fallbackEventTime?: string): QuotationItem[] =>
    deduplicateFoodItems(
      rawList.map((it) => {
        const desc = stripWeekdayLabel(it.description || '');
        const isFood = isFoodOrCateringItem(it) || isFoodOrCateringItem(desc);
        const isNonRoom = isNoDiscountItem(desc) || isFood;
        const resolvedDate = it.usageDate || it.eventDate || fallbackEventDate || '';
        const hasExplicitTime = it.usageTime !== undefined || it.eventTime !== undefined;
        const resolvedTime = isFood
          ? ''
          : hasExplicitTime
          ? (it.usageTime || it.eventTime || '')
          : (isNonRoom ? '' : (fallbackEventTime || ''));
        const preserveExplicitDiscount = (Number(it.discountPercent) || 0) > 0;
        return normalizeQuotationItemUnit({
          ...it,
          description: desc,
          discountPercent:
            isNonRoom && !preserveExplicitDiscount && !initialQuotation?.id
              ? 0
              : (Number(it.discountPercent) || 0),
          usageDate: resolvedDate,
          eventDate: resolvedDate,
          usageTime: resolvedTime,
          eventTime: resolvedTime,
        });
      })
    );

  // Line items
  const hasUserEditedItemsRef = useRef<boolean>(false);
  const [items, setItems] = useState<QuotationItem[]>(() => {
    const rawItems = initialQuotation?.items || [
      {
        id: 'item-1',
        description: 'ค่าห้อง X11.2 ชั้น 11 วันที่ 26 กันยายน 2569',
        quantity: 1,
        unit: 'ห้อง',
        unitPrice: 7500,
        discountPercent: initialDiscountRate,
        amount: Math.max(0, Math.round((7500 - (7500 * initialDiscountRate) / 100) * 100) / 100),
        usageDate: initialQuotation?.eventDate || '2026-09-26',
        usageTime: initialQuotation?.eventTime || '08:00 - 18:00',
      },
    ];
    return normalizeIncomingItemsList(rawItems, initialQuotation?.eventDate, initialQuotation?.eventTime);
  });

  const prevInitialItemsSigRef = useRef<string>(
    JSON.stringify(initialQuotation?.items || [])
  );

  // Payment terms: Private (7 days before event) vs Government (30 days billing credit)
  const [paymentTermType, setPaymentTermType] = useState<PaymentTermType>(() => {
    if (initialQuotation?.paymentTermType) return initialQuotation.paymentTermType;
    const initDept = matchedCustomer?.department || '';
    const initName = initialQuotation?.customer?.name || '';
    if (
      initDept.includes('ราชการ') ||
      initDept.includes('มหาวิทยาลัย') ||
      initName.includes('มหาวิทยาลัย') ||
      initName.includes('ราชการ')
    ) {
      return 'GOVERNMENT_30_DAYS';
    }
    return 'PRIVATE_7_DAYS';
  });

  const [paymentDueDate, setPaymentDueDate] = useState(initialQuotation?.paymentDueDate || '2026-09-19');
  const [cancellationNoticeDate, setCancellationNoticeDate] = useState(initialQuotation?.cancellationNoticeDate || '2026-09-12');

  // Sync incoming booking items, discount rate, and term dates when initialQuotation updates externally
  useEffect(() => {
    if (!initialQuotation) return;

    const nextSig = JSON.stringify(initialQuotation.items || []);
    if (
      initialQuotation.items &&
      initialQuotation.items.length > 0 &&
      nextSig !== prevInitialItemsSigRef.current &&
      !hasUserEditedItemsRef.current
    ) {
      prevInitialItemsSigRef.current = nextSig;
      setItems(
        normalizeIncomingItemsList(
          initialQuotation.items,
          initialQuotation.eventDate || initialQuotation.usageDate,
          initialQuotation.eventTime
        )
      );
    }

    if (
      initialQuotation.customer?.discountRate !== undefined &&
      !isDiscountOverridden
    ) {
      setCustomerDiscountRate(initialQuotation.customer.discountRate);
      setDiscountRateInput(String(initialQuotation.customer.discountRate));
    }

    if (initialQuotation.paymentTermType) {
      setPaymentTermType(initialQuotation.paymentTermType);
    }
    if (initialQuotation.paymentDueDate) {
      setPaymentDueDate(initialQuotation.paymentDueDate);
    }
    if (initialQuotation.cancellationNoticeDate) {
      setCancellationNoticeDate(initialQuotation.cancellationNoticeDate);
    }
    if (initialQuotation.overtimeNote !== undefined) {
      setOvertimeNote(initialQuotation.overtimeNote);
    }
    if (initialQuotation.specialRemarks !== undefined) {
      setSpecialRemarks(initialQuotation.specialRemarks);
    }
  }, [initialQuotation]);
  const [customPaymentTermsText, setCustomPaymentTermsText] = useState<string>(
    initialQuotation?.translations?.th?.customPaymentTermsText ||
    (initialQuotation?.language !== 'en' ? initialQuotation?.customPaymentTermsText : '') ||
    initialQuotation?.customPaymentTermsText ||
    ''
  );
  const [customPaymentTermsTextEn, setCustomPaymentTermsTextEn] = useState<string>(
    initialQuotation?.customPaymentTermsTextEn ||
    initialQuotation?.translations?.en?.customPaymentTermsText ||
    (initialQuotation?.language === 'en' ? initialQuotation?.customPaymentTermsText : '') ||
    ''
  );
  const [termsActiveTab, setTermsActiveTab] = useState<'th' | 'en'>(
    initialQuotation?.language === 'en' ? 'en' : 'th'
  );
  const [paymentLanguage, setPaymentLanguage] = useState<'auto' | 'th' | 'en'>(
    initialQuotation?.paymentLanguage || 'auto'
  );
  const [overtimeNote, setOvertimeNote] = useState(
    initialQuotation?.overtimeNote || 'กรณีใช้งานเกิน 18.00 จะมีค่าบริการจัดสถานที่'
  );
  const [specialRemarks, setSpecialRemarks] = useState(
    initialQuotation?.specialRemarks || ''
  );
  // เพิ่ม State สำหรับเก็บรูปโลโก้และข้อความหัวกระดาษ + ข้อมูลบริษัท (โหลดค่าจาก localStorage หรือค่าเริ่มต้น)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [logoUrl, setLogoUrl] = useState<string>(() => {
    if (initialQuotation?.logoUrl !== undefined && initialQuotation.logoUrl !== '') {
      return initialQuotation.logoUrl;
    }
    const saved = getSavedHeaderBranding();
    return saved?.logoUrl ?? (initialQuotation?.logoUrl || '');
  });
  const [headerTitle, setHeaderTitle] = useState<string>(() => {
    if (initialQuotation?.headerTitle !== undefined && initialQuotation.headerTitle !== '') {
      return initialQuotation.headerTitle;
    }
    const saved = getSavedHeaderBranding();
    return saved?.headerTitle ?? (initialQuotation?.headerTitle || 'ใบเสนอราคา');
  });
  const [headerSubtitle, setHeaderSubtitle] = useState<string>(() => {
    const raw = (initialQuotation?.headerSubtitle !== undefined && initialQuotation.headerSubtitle !== '')
      ? initialQuotation.headerSubtitle
      : getSavedHeaderBranding()?.headerSubtitle ?? '';
    if (raw === '(ต้นฉบับ)' || raw === 'ต้นฉบับ' || raw === '(ORIGINAL)' || raw === 'ORIGINAL') {
      return '';
    }
    return raw;
  });

  // ข้อมูลบริษัทสำหรับหัวกระดาษ (Company Name, Tax ID, Address, Website, Phone)
  const [companyName, setCompanyName] = useState<string>(() => {
    if (initialQuotation?.companyInfo?.companyName !== undefined) {
      return initialQuotation.companyInfo.companyName;
    }
    const saved = getSavedHeaderBranding();
    return saved?.companyName ?? 'Knowledge Xchange';
  });
  const [companyTaxId, setCompanyTaxId] = useState<string>(() => {
    if (initialQuotation?.companyInfo?.taxId !== undefined) {
      return initialQuotation.companyInfo.taxId;
    }
    const saved = getSavedHeaderBranding();
    return saved?.companyTaxId ?? '099-4-000-16009-7';
  });
  const [companyAddress, setCompanyAddress] = useState<string>(() => {
    if (initialQuotation?.companyInfo?.address !== undefined) {
      return initialQuotation.companyInfo.address;
    }
    const saved = getSavedHeaderBranding();
    return saved?.companyAddress ?? '110/1 อาคารเคเอกซ์ ถนนกรุงธนบุรี\nแขวงบางลำภูล่าง เขตคลองสาน\nกทม. 10600';
  });
  const [companyWebsite, setCompanyWebsite] = useState<string>(() => {
    if (initialQuotation?.companyInfo?.website !== undefined) {
      return initialQuotation.companyInfo.website;
    }
    const saved = getSavedHeaderBranding();
    return saved?.companyWebsite ?? 'www.kxinnovation.com';
  });
  const [companyPhone, setCompanyPhone] = useState<string>(() => {
    if (initialQuotation?.companyInfo?.phone !== undefined) {
      return initialQuotation.companyInfo.phone;
    }
    const saved = getSavedHeaderBranding();
    return saved?.companyPhone ?? '02-470-7906, 02-470-7907';
  });

  // ข้อมูลบัญชีธนาคารและการชำระเงิน (Bank Account & Payment QR)
  const [bankName, setBankName] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.bankName) return initialQuotation.bankInfo.bankName;
    return getSavedBankInfo()?.bankName ?? 'ธนาคารกรุงไทย';
  });
  const [bankBranch, setBankBranch] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.branch) return initialQuotation.bankInfo.branch;
    return getSavedBankInfo()?.branch ?? 'สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี';
  });
  const [bankAccountName, setBankAccountName] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.accountName) return initialQuotation.bankInfo.accountName;
    return getSavedBankInfo()?.accountName ?? 'มจธ.สำนักเคเอกซ์';
  });
  const [bankAccountNumber, setBankAccountNumber] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.accountNumber) return initialQuotation.bankInfo.accountNumber;
    return getSavedBankInfo()?.accountNumber ?? '037-7-14212-0';
  });
  const [bankNameEn, setBankNameEn] = useState<string>(() => {
    if (initialQuotation?.bankInfoEn?.bankName) return initialQuotation.bankInfoEn.bankName;
    return 'Krungthai Bank Public Co., Ltd.';
  });
  const [bankBranchEn, setBankBranchEn] = useState<string>(() => {
    if (initialQuotation?.bankInfoEn?.branch) return initialQuotation.bankInfoEn.branch;
    return 'King Mongkut\'s University of Technology Thonburi Branch';
  });
  const [bankAccountNameEn, setBankAccountNameEn] = useState<string>(() => {
    if (initialQuotation?.bankInfoEn?.accountName) return initialQuotation.bankInfoEn.accountName;
    return 'KMUTT Knowledge Xchange';
  });
  const [bankAccountNumberEn, setBankAccountNumberEn] = useState<string>(() => {
    if (initialQuotation?.bankInfoEn?.accountNumber) return initialQuotation.bankInfoEn.accountNumber;
    return initialQuotation?.bankInfo?.accountNumber || '037-7-14212-0';
  });
  const [bankInfoActiveTab, setBankInfoActiveTab] = useState<'th' | 'en'>('th');
  const [qrPromptPayCode, setQrPromptPayCode] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.qrPromptPayCode) return initialQuotation.bankInfo.qrPromptPayCode;
    return getSavedBankInfo()?.qrPromptPayCode ?? '0994000160097';
  });
  const [qrImageUrl, setQrImageUrl] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.qrImageUrl) return initialQuotation.bankInfo.qrImageUrl;
    return getSavedBankInfo()?.qrImageUrl ?? '';
  });
  const [qrType, setQrType] = useState<'promptpay' | 'image' | 'custom_payload'>(() => {
    if (initialQuotation?.bankInfo?.qrType) return initialQuotation.bankInfo.qrType;
    if (initialQuotation?.bankInfo?.qrImageUrl) return 'image';
    return (getSavedBankInfo()?.qrType as any) || 'promptpay';
  });
  const [qrCustomPayload, setQrCustomPayload] = useState<string>(() => {
    if (initialQuotation?.bankInfo?.qrCustomPayload) return initialQuotation.bankInfo.qrCustomPayload;
    return getSavedBankInfo()?.qrCustomPayload ?? '';
  });
  const qrFileInputRef = useRef<HTMLInputElement>(null);


  // Custom Layout & Spacing Controller State
  const [layoutSettings, setLayoutSettings] = useState<QuotationLayoutSettings>(() => {
    const saved = getSavedHeaderBranding();
    const savedLayout = saved?.layoutSettings || {};
    const savedSig = loadSavedSignatureDefaults();
    return {
      ...DEFAULT_LAYOUT_SETTINGS,
      ...savedLayout,
      ...(savedSig?.signatureHeight !== undefined ? { signatureHeight: savedSig.signatureHeight } : {}),
      ...(savedSig?.signatureGridCols !== undefined ? { signatureGridCols: savedSig.signatureGridCols } : {}),
      ...(initialQuotation?.layoutSettings || {}),
    };
  });
  const [isLayoutSettingsCollapsed, setIsLayoutSettingsCollapsed] = useState<boolean>(false);

  // Customer Pricing Memory & Frequent Items State
  const [rememberedGlobalItems, setRememberedGlobalItems] = useState<RememberedItem[]>(() => getRememberedItems());
  const [customerPricingPref, setCustomerPricingPref] = useState<CustomerPricingPreference | null>(() =>
    getCustomerPreference(formData.customerName || initialQuotation?.customer?.name || '')
  );

  useEffect(() => {
    if (formData.customerName) {
      const pref = getCustomerPreference(formData.customerName);
      setCustomerPricingPref(pref);
    } else {
      setCustomerPricingPref(null);
    }
  }, [formData.customerName]);

  // Collapsible Accordion States for All 7 Sections
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({
    headerBranding: !isEditing,
    metaInfo: false,
    customerInfo: false,
    roomCalculator: false,
    itemsTable: false,
    paymentSignatures: false,
    layoutPrint: !isEditing,
  });

  // Form display density/scale: 'compact' | 'standard' | 'spacious'
  const [formDensity, setFormDensity] = useState<'compact' | 'standard' | 'spacious'>(() => {
    try {
      const saved = localStorage.getItem('kx_form_density_pref');
      if (saved === 'compact' || saved === 'standard' || saved === 'spacious') {
        return saved;
      }
    } catch (e) {
      // fallback
    }
    return 'standard';
  });

  const handleSetFormDensity = (density: 'compact' | 'standard' | 'spacious') => {
    setFormDensity(density);
    try {
      localStorage.setItem('kx_form_density_pref', density);
    } catch (e) {
      // ignore
    }
  };

  const toggleSection = (sectionKey: string) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionKey]: !prev[sectionKey],
    }));
  };

  const collapseAllSections = () => {
    setCollapsedSections({
      headerBranding: true,
      metaInfo: true,
      customerInfo: true,
      roomCalculator: true,
      itemsTable: true,
      paymentSignatures: true,
      layoutPrint: true,
    });
  };

  const expandAllSections = () => {
    setCollapsedSections({
      headerBranding: false,
      metaInfo: false,
      customerInfo: false,
      roomCalculator: false,
      itemsTable: false,
      paymentSignatures: false,
      layoutPrint: false,
    });
  };

  const expandEssentialSections = () => {
    setCollapsedSections({
      headerBranding: true,
      layoutPrint: true,
      metaInfo: false,
      customerInfo: false,
      roomCalculator: false,
      itemsTable: false,
      paymentSignatures: false,
    });
  };

  // ซิงค์บันทึกค่าหัวกระดาษ, ข้อมูลบริษัท และ Layout ลงใน localStorage อัตโนมัติเมื่อมีการเปลี่ยนแปลง
  useEffect(() => {
    try {
      localStorage.setItem(
        HEADER_BRANDING_STORAGE_KEY,
        JSON.stringify({
          logoUrl,
          headerTitle,
          headerSubtitle,
          companyName,
          companyTaxId,
          companyAddress,
          companyWebsite,
          companyPhone,
          layoutSettings: {
            headerFontFamily: layoutSettings.headerFontFamily,
            headerTitleFontSize: layoutSettings.headerTitleFontSize,
            headerSubtitleFontSize: layoutSettings.headerSubtitleFontSize,
            headerCompanyFontSize: layoutSettings.headerCompanyFontSize,
            companyFontFamily: layoutSettings.companyFontFamily,
            companyAlign: layoutSettings.companyAlign,
            companyLineHeight: layoutSettings.companyLineHeight,
            companyOffsetX: layoutSettings.companyOffsetX,
            companyOffsetY: layoutSettings.companyOffsetY,
            companyPaddingTop: layoutSettings.companyPaddingTop,
            companyPaddingBottom: layoutSettings.companyPaddingBottom,
            logoHeight: layoutSettings.logoHeight,
            logoAlign: layoutSettings.logoAlign,
            headerOffsetX: layoutSettings.headerOffsetX,
            headerOffsetY: layoutSettings.headerOffsetY,
            headerPaddingTop: layoutSettings.headerPaddingTop,
            headerPaddingBottom: layoutSettings.headerPaddingBottom,
            headerMarginBottom: layoutSettings.headerMarginBottom,
            showLogo: layoutSettings.showLogo,
            showHeaderCompanyInfo: layoutSettings.showHeaderCompanyInfo,
            signatureHeight: layoutSettings.signatureHeight,
            signatureGridCols: layoutSettings.signatureGridCols,
          },
        })
      );
    } catch (e) {
      console.warn('Failed to save header branding to localStorage:', e);
    }
  }, [
    logoUrl,
    headerTitle,
    headerSubtitle,
    companyName,
    companyTaxId,
    companyAddress,
    companyWebsite,
    companyPhone,
    layoutSettings,
  ]);

  const updateLayout = (updates: Partial<QuotationLayoutSettings>) => {
    setLayoutSettings((prev) => ({ ...prev, ...updates }));
  };

  // Auto-save bank info & payment QR preference to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(
        BANK_INFO_STORAGE_KEY,
        JSON.stringify({
          bankName,
          branch: bankBranch,
          accountName: bankAccountName,
          accountNumber: bankAccountNumber,
          qrPromptPayCode,
          qrImageUrl,
          qrType,
          qrCustomPayload,
        })
      );
    } catch (e) {
      console.warn('Failed to save bank info to localStorage:', e);
    }
  }, [bankName, bankBranch, bankAccountName, bankAccountNumber, qrPromptPayCode, qrImageUrl, qrType, qrCustomPayload]);

  const handleQRImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        alert('กรุณาเลือกไฟล์ภาพขนาดไม่เกิน 5 MB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setQrImageUrl(reader.result as string);
        setQrType('image');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveQRImage = () => {
    setQrImageUrl('');
    if (qrFileInputRef.current) {
      qrFileInputRef.current.value = '';
    }
    if (qrType === 'image') {
      setQrType('promptpay');
    }
  };

  // ฟังก์ชันรองรับการอัปโหลดไฟล์รูปภาพโลโก้

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        alert('กรุณาเลือกไฟล์ภาพขนาดไม่เกิน 5 MB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setLogoUrl(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleRemoveLogo = () => {
    setLogoUrl('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const applyLayoutPreset = (preset: 'fit' | 'default' | 'compact' | 'spacious') => {
    switch (preset) {
      case 'fit':
        setLayoutSettings((prev) => ({
          ...prev,
          paddingTop: 24,
          paddingBottom: 24,
          paddingLeft: 30,
          paddingRight: 30,
          fontSize: 'compact',
          sectionSpacing: 'compact',
          logoHeight: 48,
        }));
        break;
      case 'compact':
        setLayoutSettings((prev) => ({
          ...prev,
          paddingTop: 20,
          paddingBottom: 20,
          paddingLeft: 25,
          paddingRight: 25,
          fontSize: 'compact',
          sectionSpacing: 'compact',
          logoHeight: 44,
        }));
        break;
      case 'spacious':
        setLayoutSettings((prev) => ({
          ...prev,
          paddingTop: 44,
          paddingBottom: 44,
          paddingLeft: 44,
          paddingRight: 44,
          fontSize: 'large',
          sectionSpacing: 'relaxed',
          logoHeight: 64,
        }));
        break;
      case 'default':
      default:
        setLayoutSettings((prev) => ({
          ...DEFAULT_LAYOUT_SETTINGS,
          showLogo: prev.showLogo,
          showPaymentTerms: prev.showPaymentTerms,
          showOvertimeNote: prev.showOvertimeNote,
          showBankInfo: prev.showBankInfo,
          showSignatures: prev.showSignatures,
        }));
        break;
    }
  };

  // Master Real-time Discount Controller & Manual Override
  const handleDiscountChange = (newVal: string, isManual = true) => {
    setDiscountRateInput(newVal);
    if (isManual) {
      setIsDiscountOverridden(true);
      hasUserEditedItemsRef.current = true;
    }

    const trimmed = newVal.trim();
    let numericRate = 0;
    if (trimmed !== '') {
      const parsed = parseFloat(trimmed);
      if (!isNaN(parsed)) {
        numericRate = Math.max(0, Math.min(100, Math.round(parsed * 100) / 100));
      }
    }

    setCustomerDiscountRate(numericRate);

    // Apply new discount to discountable line items in real-time (exclude food, OT, equipment & services)
    setItems((prev) =>
      prev.map((item) => {
        const subtotal = item.quantity * item.unitPrice;
        const effectiveRate = isNoDiscountItem(item.description) ? 0 : numericRate;
        const discAmount = (subtotal * effectiveRate) / 100;
        return {
          ...item,
          discountPercent: effectiveRate,
          amount: Math.max(0, Math.round((subtotal - discAmount) * 100) / 100),
        };
      })
    );
  };

  // Automatic calculation of Payment Due Date and Cancellation Notice Date from Event Date
  const calculateTermsDates = (
    targetEventDate: string,
    termType: PaymentTermType,
    showToast = false
  ) => {
    if (!targetEventDate) return;
    try {
      const parts = targetEventDate.split('-');
      if (parts.length !== 3) return;
      const y = parseInt(parts[0], 10);
      const m = parseInt(parts[1], 10);
      const d = parseInt(parts[2], 10);
      if (!y || !m || !d) return;

      const evt = new Date(y, m - 1, d);

      // 1. Cancellation / Exception notice: at least 14 days before event
      const noticeDate = new Date(evt);
      noticeDate.setDate(noticeDate.getDate() - 14);
      const noticeStr = `${noticeDate.getFullYear()}-${String(noticeDate.getMonth() + 1).padStart(2, '0')}-${String(noticeDate.getDate()).padStart(2, '0')}`;
      setCancellationNoticeDate(noticeStr);

      // 2. Payment due date
      if (termType === 'PRIVATE_7_DAYS') {
        // Private: at least 7 days before event start
        const payDate = new Date(evt);
        payDate.setDate(payDate.getDate() - 7);
        const payStr = `${payDate.getFullYear()}-${String(payDate.getMonth() + 1).padStart(2, '0')}-${String(payDate.getDate()).padStart(2, '0')}`;
        setPaymentDueDate(payStr);
      } else {
        // Government: 30 days credit billing after event
        const payDate = new Date(evt);
        payDate.setDate(payDate.getDate() + 30);
        const payStr = `${payDate.getFullYear()}-${String(payDate.getMonth() + 1).padStart(2, '0')}-${String(payDate.getDate()).padStart(2, '0')}`;
        setPaymentDueDate(payStr);
      }

      if (showToast) {
        setSyncStatusMsg({
          type: 'success',
          text: `คำนวณวันชำระเงิน (${termType === 'PRIVATE_7_DAYS' ? 'ลูกค้าเอกชน ก่อนจัดงาน 7 วัน' : 'ลูกค้าราชการ เครดิต 30 วัน'}) และวันแจ้งยกเว้น (14 วัน) เรียบร้อยแล้ว`,
        });
        setTimeout(() => setSyncStatusMsg(null), 4000);
      }
    } catch (e) {
      console.error('Failed to calculate terms dates:', e);
    }
  };

  const applyCustomerDiscountToAll = (rate: number) => {
    handleDiscountChange(String(rate), false);
    setSyncStatusMsg({
      type: 'success',
      text: `นำส่วนลด ${rate}% ไปใช้กับทุกรายการในใบเสนอราคาเรียบร้อยแล้ว`,
    });
    setTimeout(() => setSyncStatusMsg(null), 3500);
  };

  // Sync listener to receive customer & syncConfig updates across components
  useEffect(() => {
    const handleUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<CustomerRecord[]>;
      if (customEvent.detail) {
        setCustomers(customEvent.detail);
      }
    };
    const handleConfigUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<CustomerSyncConfig>;
      const latest = customEvent.detail || loadSyncConfig();
      setSyncConfig(latest);
      if (!hasUserEditedSheetUrlRef.current && latest.sheetUrl) {
        setSheetUrlInput(latest.sheetUrl);
      }
    };
    window.addEventListener('kx_customers_updated', handleUpdate);
    window.addEventListener('kx_customer_sync_config_updated', handleConfigUpdate);
    return () => {
      window.removeEventListener('kx_customers_updated', handleUpdate);
      window.removeEventListener('kx_customer_sync_config_updated', handleConfigUpdate);
    };
  }, []);

  // Throttled Background Sync with Google Sheets (on Mount if stale, Tab Visibility & 5m visible interval)
  useEffect(() => {
    let isMounted = true;
    let isSyncInFlight = false;
    let lastSyncTimestamp = 0;
    const AUTO_SYNC_COOLDOWN_MS = 60 * 1000;
    const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;

    const performBackgroundSync = async (force = false) => {
      if (isSyncInFlight) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (!force && now - lastSyncTimestamp < AUTO_SYNC_COOLDOWN_MS) return;

      const config = loadSyncConfig();
      if (!config.sheetUrl || config.autoSync === false) return;

      if (!force && config.lastSyncedAt) {
        const prevSyncTime = new Date(config.lastSyncedAt).getTime();
        if (!Number.isNaN(prevSyncTime) && now - prevSyncTime < AUTO_SYNC_COOLDOWN_MS) {
          lastSyncTimestamp = prevSyncTime;
          return;
        }
      }

      isSyncInFlight = true;
      lastSyncTimestamp = now;
      try {
        const res = await syncCustomersRealtime();
        if (isMounted && res.success && res.customers) {
          setCustomers(res.customers);
          setSyncConfig(loadSyncConfig());
        }
      } catch {
        // Silent background sync
      } finally {
        isSyncInFlight = false;
      }
    };

    // 1. Initial sync on editor open (respects recent sync cooldown)
    performBackgroundSync();

    // 2. Sync when tab becomes visible again (throttled by 60s cooldown)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        performBackgroundSync();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleVisibility);

    // 3. Reduced periodic interval (5 minutes, only when tab is visible)
    const timer = setInterval(() => performBackgroundSync(), AUTO_SYNC_INTERVAL_MS);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleVisibility);
      clearInterval(timer);
    };
  }, []);

  // Handler to apply selected/matched customer to all form inputs
  const applyCustomer = (cust: CustomerRecord, showToast = true, overwriteCode = true) => {
    if (!cust) return;
    const cleanCust = sanitizeCustomerRecord(cust);

    const newCode = (overwriteCode && cleanCust.customerCode) ? cleanCust.customerCode : (cust.customerCode || formData.customerCode);
    const newName = cleanCust.name === 'ลูกค้าไม่ระบุชื่อ' ? '' : (cleanCust.name || (cust as any).customerName || '');
    const newTaxId = cleanCust.taxId || (cust as any).taxId || '';
    const newAddress = cleanCust.address || (cust as any).address || '';
    const newContact = cleanCust.contactPerson || (cust as any).contact || (cust as any).contactPerson || '';
    const newMobile = cleanCust.mobile || cleanCust.phone || (cust as any).mobile || (cust as any).phone || '';
    const newPhone = cleanCust.phone || cleanCust.mobile || (cust as any).phone || (cust as any).mobile || '';
    const newEmail = cleanCust.email || (cust as any).email || '';

    const newEventDate = (!isEditing && (cleanCust.eventDate || (cleanCust as any).usageDate))
      ? (cleanCust.eventDate || (cleanCust as any).usageDate)
      : formData.eventDate;

    // Auto-fill all customer fields directly into formData State
    setFormData(prev => ({
      ...prev,
      customerCode: newCode,
      customerName: newName,
      taxId: newTaxId,
      address: newAddress,
      contactPerson: newContact,
      mobile: newMobile,
      phone: newPhone,
      email: newEmail,
      eventDate: newEventDate || prev.eventDate,
    }));

    const targetDate = cleanCust.eventDate || eventDate;
    if (!isEditing) {
      if (cleanCust.jobTitle) setJobTitle(cleanCust.jobTitle);
      if (cleanCust.eventDate) setEventDate(cleanCust.eventDate);
      if (cleanCust.eventTime) setEventTime(cleanCust.eventTime);
    }

    // 1. Auto-pull Column J discount as Default Value
    const sheetDiscount = cleanCust.discountRate !== undefined && cleanCust.discountRate >= 0 ? cleanCust.discountRate : 0;
    setCustomerDiscountRate(sheetDiscount);
    setDiscountRateInput(String(sheetDiscount));
    setIsDiscountOverridden(false);

    // Apply default discount from Column J to discountable line items immediately (exclude food, OT, equipment)
    setItems((prev) =>
      prev.map((item) => {
        const subtotal = item.quantity * item.unitPrice;
        const effectiveRate = isNoDiscountItem(item.description) ? 0 : sheetDiscount;
        const discAmount = (subtotal * effectiveRate) / 100;
        return {
          ...item,
          discountPercent: effectiveRate,
          amount: Math.max(0, Math.round((subtotal - discAmount) * 100) / 100),
        };
      })
    );

    // Apply Payment Terms based on Department (Government 30 days credit vs Private 7 days)
    const custDept = String(cleanCust.department || '');
    const custName = String(cleanCust.name || '');
    const isGov =
      custDept.includes('ราชการ') ||
      custDept.includes('มหาวิทยาลัย') ||
      custDept.includes('รัฐ') ||
      custName.includes('มหาวิทยาลัย') ||
      custName.includes('ราชการ') ||
      custName.includes('กระทรวง') ||
      custName.includes('กรม');
    
    const newTerm: PaymentTermType = isGov ? 'GOVERNMENT_30_DAYS' : 'PRIVATE_7_DAYS';
    setPaymentTermType(newTerm);
    calculateTermsDates(targetDate, newTerm);

    setMatchedCustomer(cleanCust);
    setShowCustomerDropdown(false);
    if (showToast) {
      const detailsList = [
        `รหัส: ${cleanCust.customerCode}`,
        cleanCust.taxId ? `เลขผู้เสียภาษี: ${cleanCust.taxId}` : '',
        newPhone ? `โทร: ${newPhone}` : '',
        cleanCust.email ? `อีเมล: ${cleanCust.email}` : '',
        cleanCust.address ? `ที่อยู่: ${cleanCust.address.length > 25 ? cleanCust.address.slice(0, 25) + '...' : cleanCust.address}` : '',
        `ส่วนลด: ${sheetDiscount}%`,
      ].filter(Boolean).join(' • ');

      setSyncStatusMsg({
        type: 'success',
        text: `ดึงข้อมูลลูกค้าสำเร็จ: ${cleanCust.name} (${detailsList})`,
      });
      setTimeout(() => setSyncStatusMsg(null), 5000);
    }
  };

  // Handler to parse and apply raw customer text / copy-pasted blocks
  const handleApplySmartPaste = () => {
    if (!smartPasteText.trim()) {
      setSyncStatusMsg({
        type: 'error',
        text: 'กรุณาวางข้อความข้อมูลลูกค้าในช่องก่อนกดประมวลผล',
      });
      return;
    }

    try {
      const records = parseCustomerData(smartPasteText, 'วางข้อความเร็ว');
      if (records && records.length > 0) {
        const target = records[0];
        const { merged } = mergeCustomers(customers, records);
        setCustomers(merged);
        applyCustomer(target, true, true);
        setShowSmartPaste(false);
        setSmartPasteText('');
        setSyncStatusMsg({
          type: 'success',
          text: `แยกข้อมูลและกรอกฟอร์มสำเร็จ: ${target.name} (${target.customerCode || 'ลูกค้า'}) • บันทึกลงฐานข้อมูลแล้ว`,
        });
        setTimeout(() => setSyncStatusMsg(null), 5000);
      } else {
        setSyncStatusMsg({
          type: 'error',
          text: 'ไม่สามารถแยกข้อมูลได้ กรุณาตรวจสอบว่ามีชื่อบริษัท, รหัสลูกค้า, หรือที่อยู่',
        });
      }
    } catch (err: any) {
      setSyncStatusMsg({
        type: 'error',
        text: err?.message || 'เกิดข้อผิดพลาดในการประมวลผลข้อความ',
      });
    }
  };

  // Handler when typing in customer code field
  const handleCustomerCodeChange = (val: string) => {
    setCustomerCode(val);
    setShowCustomerDropdown(true);

    if (!val || !val.trim()) {
      setMatchedCustomer(null);
      return;
    }

    // Auto-apply if exact or unambiguous match (by code, numbers, tax ID, or name)
    const found = findCustomerByCode(val, customers);
    if (found) {
      applyCustomer(found, false, false);
    } else {
      setMatchedCustomer(null);
    }
  };

  // Manual trigger when user presses Enter, clicks "ดึงข้อมูล", or exits customer code field (with fresh Google Sheets real-time sync)
  const handleCustomerLookup = async (overrideCode?: string) => {
    const trimmed = (overrideCode || formData.customerCode).trim();
    if (!trimmed) {
      setShowCustomerDropdown(true);
      setSyncStatusMsg({
        type: 'error',
        text: 'กรุณากรอกรหัสลูกค้า (เช่น KX002258), ชื่อบริษัท, หรือเลขผู้เสียภาษี เพื่อดึงข้อมูล',
      });
      return;
    }

    const targetUrl = (sheetUrlInput || syncConfig.sheetUrl || DEFAULT_CUSTOMER_SHEET_URL).trim();

    // 1. Fresh Real-time Google Sheets Sync (No cache) if link is available
    if (targetUrl) {
      setIsQuickSyncing(true);
      try {
        const result = await fetchCustomerDataFromUrl(targetUrl);
        if (result.records && result.records.length > 0) {
          const { merged } = mergeCustomers(customers, result.records);
          setCustomers(merged);

          // Find customer in newly fetched real-time records
          const sheetMatch = findCustomerByCode(trimmed, result.records) || findCustomerByCode(trimmed, merged);
          if (sheetMatch) {
            setFormData(prev => ({
              ...prev,
              customerCode: sheetMatch.customerCode || prev.customerCode,
              customerName: (sheetMatch as any).name || (sheetMatch as any).customerName || '',
              taxId: (sheetMatch as any).taxId || '',
              contactPerson: (sheetMatch as any).contact || (sheetMatch as any).contactPerson || '',
              phone: (sheetMatch as any).phone || (sheetMatch as any).mobile || '',
              mobile: (sheetMatch as any).mobile || (sheetMatch as any).phone || '',
              email: (sheetMatch as any).email || '',
              address: (sheetMatch as any).address || '',
            }));
            applyCustomer(sheetMatch, true, true);
            setIsQuickSyncing(false);
            setShowCustomerDropdown(false);
            return;
          }
        }
      } catch (err: any) {
        console.warn('Real-time Google Sheet sync error, falling back to local database:', err);
      } finally {
        setIsQuickSyncing(false);
      }
    }

    // 2. Check local database / cache
    const found = findCustomerByCode(trimmed, customers);
    if (found) {
      setFormData(prev => ({
        ...prev,
        customerCode: found.customerCode || prev.customerCode,
        customerName: (found as any).name || (found as any).customerName || '',
        taxId: (found as any).taxId || '',
        contactPerson: (found as any).contact || (found as any).contactPerson || '',
        phone: (found as any).phone || (found as any).mobile || '',
        mobile: (found as any).mobile || (found as any).phone || '',
        email: (found as any).email || '',
        address: (found as any).address || '',
      }));
      applyCustomer(found, true, true);
      setShowCustomerDropdown(false);
      return;
    }

    // 3. Search candidates
    setShowCustomerDropdown(true);
    const candidates = searchCustomers(trimmed, customers);
    if (candidates.length > 0) {
      if (candidates.length === 1) {
        const singleFound = candidates[0];
        setFormData(prev => ({
          ...prev,
          customerCode: singleFound.customerCode || prev.customerCode,
          customerName: (singleFound as any).name || (singleFound as any).customerName || '',
          taxId: (singleFound as any).taxId || '',
          contactPerson: (singleFound as any).contact || (singleFound as any).contactPerson || '',
          phone: (singleFound as any).phone || (singleFound as any).mobile || '',
          mobile: (singleFound as any).mobile || (singleFound as any).phone || '',
          email: (singleFound as any).email || '',
          address: (singleFound as any).address || '',
        }));
        applyCustomer(singleFound, true, true);
        setShowCustomerDropdown(false);
        return;
      }
      setSyncStatusMsg({
        type: 'success',
        text: `พบ ${candidates.length} รายการที่ใกล้เคียงกับ "${trimmed}" (คลิกเลือกในรายการแนะนำด้านล่าง)`,
      });
    } else {
      setSyncStatusMsg({
        type: 'error',
        text: `ไม่พบข้อมูลสำหรับ "${trimmed}" ใน Google Sheets หรือฐานข้อมูล (${customers.length} รายการ) ตรวจสอบรหัสหรือกดซิงค์จากชีต`,
      });
    }
  };

  const handleManualLookup = handleCustomerLookup;

  // Quick sync from saved Google Sheets link
  const handleQuickSyncFromLink = async () => {
    const url = (sheetUrlInput || syncConfig.sheetUrl || DEFAULT_CUSTOMER_SHEET_URL).trim();
    if (url) {
      await handleDirectSheetSync(url);
      return;
    }
    // No link saved yet, make sure customer section is opened and open sync modal
    setCollapsedSections(prev => ({ ...prev, customerInfo: false }));
    setIsCustomerSyncOpen(true);
  };

  // Direct sync from typed/pasted Google Sheets link
  const handleDirectSheetSync = async (urlToSync?: string) => {
    const rawCandidate = urlToSync !== undefined ? urlToSync : sheetUrlInput;
    const targetUrl =
      (rawCandidate || '').trim() ||
      (!hasUserEditedSheetUrlRef.current
        ? (syncConfig.sheetUrl || DEFAULT_CUSTOMER_SHEET_URL).trim()
        : '');
    if (!targetUrl) {
      setCollapsedSections(prev => ({ ...prev, customerInfo: false }));
      setIsCustomerSyncOpen(true);
      setSyncStatusMsg({
        type: 'error',
        text: 'กรุณาระบุลิงก์ Google Sheets สำหรับซิงค์ข้อมูล',
      });
      return;
    }

    setIsQuickSyncing(true);
    setSyncStatusMsg(null);

    try {
      const result = await fetchCustomerDataFromUrl(targetUrl);
      if (!result.records || result.records.length === 0) {
        setSyncStatusMsg({
          type: 'error',
          text: 'เชื่อมต่อชีตได้ แต่ไม่พบข้อมูลลูกค้า กรุณาตรวจสอบหัวตาราง (รหัสลูกค้า, ชื่อบริษัท, ที่อยู่)',
        });
        setIsQuickSyncing(false);
        return;
      }

      const { merged, addedCount, updatedCount } = mergeCustomers(customers, result.records);
      setCustomers(merged);

      // Save sync config (preserving autoSync setting)
      const latestConfig = loadSyncConfig();
      const newConfig: CustomerSyncConfig = {
        ...latestConfig,
        sheetUrl: targetUrl,
        lastSyncedAt: new Date().toISOString(),
        autoSync: latestConfig.autoSync !== false,
      };
      saveSyncConfig(newConfig);
      hasUserEditedSheetUrlRef.current = false;
      setSyncConfig(newConfig);
      setSheetUrlInput(targetUrl);

      setSyncStatusMsg({
        type: 'success',
        text: `🎉 ซิงค์ข้อมูลเรียลไทม์สำเร็จ! ดึงลูกค้าได้ ${result.records.length} รายการ (เพิ่มใหม่ ${addedCount} ราย, ปรับปรุง ${updatedCount} ราย รวมทั้งหมด ${merged.length} ราย) พร้อมคำนวณส่วนลดคอลัมน์ J อัตโนมัติทันที`,
      });
      setTimeout(() => setSyncStatusMsg(null), 6000);

      // If customerCode is already typed, re-apply it from fresh records
      if (formData.customerCode) {
        const matched = findCustomerByCode(formData.customerCode, merged);
        if (matched) {
          setFormData(prev => ({
            ...prev,
            customerCode: matched.customerCode || formData.customerCode,
            customerName: (matched as any).name || (matched as any).customerName || '',
            taxId: (matched as any).taxId || '',
            contactPerson: (matched as any).contact || (matched as any).contactPerson || '',
            phone: (matched as any).phone || (matched as any).mobile || '',
            mobile: (matched as any).mobile || (matched as any).phone || '',
            email: (matched as any).email || '',
            address: (matched as any).address || '',
          }));
          applyCustomer(matched, true, true);
        }
      }
    } catch (err: any) {
      setSyncStatusMsg({
        type: 'error',
        text: err?.message || 'เกิดข้อผิดพลาดในการเชื่อมต่อ Google Sheets',
      });
    } finally {
      setIsQuickSyncing(false);
    }
  };

  const handleSync = handleDirectSheetSync;

  // Save current customer info in form directly into customer database
  const handleSaveCurrentCustomerToDb = () => {
    if (!customerName.trim() && !customerCode.trim()) {
      setSyncStatusMsg({
        type: 'error',
        text: 'กรุณาระบุรหัสลูกค้าหรือชื่อบริษัทก่อนบันทึกลงฐานข้อมูล',
      });
      return;
    }

    const cleanCode = normalizeCustomerCode(customerCode) || `CUST-${Date.now()}`;
    const newRecord: CustomerRecord = {
      id: matchedCustomer?.id || `cust-${cleanCode}`,
      customerCode: cleanCode,
      name: customerName.trim() || 'ลูกค้าไม่ระบุชื่อ',
      taxId: taxId.trim(),
      address: address.trim(),
      contactPerson: contactPerson.trim(),
      mobile: mobile.trim(),
      phone: phone.trim(),
      email: email.trim(),
      department: paymentTermType === 'GOVERNMENT_30_DAYS' ? 'ราชการ' : 'เอกชน',
      discountRate: customerDiscountRate,
      source: 'บันทึกจากหน้าใบเสนอราคา',
      updatedAt: new Date().toISOString(),
    };

    const { merged, addedCount, updatedCount } = mergeCustomers(customers, [newRecord]);
    setCustomers(merged);
    setMatchedCustomer(newRecord);
    setSyncStatusMsg({
      type: 'success',
      text: `บันทึกข้อมูลลูกค้า "${newRecord.name} (${newRecord.customerCode})" ลงในฐานข้อมูลเรียบร้อยแล้ว`,
    });
    setTimeout(() => setSyncStatusMsg(null), 4000);
  };

  // Room catalog state & modal
  const [roomCatalog, setRoomCatalog] = useState<RoomCatalogItem[]>(loadRoomCatalog);
  const [isRoomCatalogModalOpen, setIsRoomCatalogModalOpen] = useState(false);
  const [isFoodCateringModalOpen, setIsFoodCateringModalOpen] = useState(false);

  useEffect(() => {
    const handleRoomsUpdate = (e: Event) => {
      const customEvent = e as CustomEvent<RoomCatalogItem[]>;
      if (customEvent.detail) {
        setRoomCatalog(customEvent.detail);
      }
    };
    window.addEventListener('kx_rooms_updated', handleRoomsUpdate);
    return () => window.removeEventListener('kx_rooms_updated', handleRoomsUpdate);
  }, []);

  // Signatures State (Text & Signature Images)
  const preparedBySigInputRef = useRef<HTMLInputElement>(null);
  const approvedBySigInputRef = useRef<HTMLInputElement>(null);
  const authorizedSigInputRef = useRef<HTMLInputElement>(null);

  // Track whether user explicitly touched any signature / signer control in this editor session
  const hasUserEditedSignaturesRef = useRef<boolean>(false);

  // Customer / Received By Signature State
  const [receivedByEnabled, setReceivedByEnabled] = useState<boolean>(() => {
    if (initialQuotation?.signatures?.receivedBy?.enabled !== undefined) {
      return initialQuotation.signatures.receivedBy.enabled !== false;
    }
    return getSavedSignatures()?.receivedBy?.enabled ?? true;
  });
  const [receivedByTitle, setReceivedByTitle] = useState<string>(() => {
    if (initialQuotation?.signatures?.receivedBy?.title) {
      return initialQuotation.signatures.receivedBy.title;
    }
    return getSavedSignatures()?.receivedBy?.title || 'ผู้รับบริการ/Received By';
  });
  const [receivedByName, setReceivedByName] = useState<string>(() => {
    if (initialQuotation?.signatures?.receivedBy?.name !== undefined) {
      return initialQuotation.signatures.receivedBy.name;
    }
    const savedName = getSavedSignatures()?.receivedBy?.name;
    if (!isEditing && savedName !== undefined) {
      return savedName;
    }
    return initialQuotation?.customer?.contactPerson || initialQuotation?.customer?.name || '';
  });
  const [receivedBySignatureUrl, setReceivedBySignatureUrl] = useState<string>(() => {
    if (initialQuotation?.signatures?.receivedBy?.signatureUrl !== undefined) {
      return initialQuotation.signatures.receivedBy.signatureUrl;
    }
    return getSavedSignatures()?.receivedBy?.signatureUrl ?? '';
  });
  const [receivedByMode, setReceivedByMode] = useState<'handwrite' | 'image' | 'text'>(() => {
    if (initialQuotation?.signatures?.receivedBy?.mode) {
      return initialQuotation.signatures.receivedBy.mode;
    }
    const saved = getSavedSignatures();
    if (saved?.receivedBy?.mode && initialQuotation?.signatures?.receivedBy?.signatureUrl === undefined) {
      return saved.receivedBy.mode;
    }
    const sigUrl =
      initialQuotation?.signatures?.receivedBy?.signatureUrl ??
      saved?.receivedBy?.signatureUrl;
    return sigUrl ? 'image' : 'handwrite';
  });
  const [receivedByDate, setReceivedByDate] = useState<string>(() => {
    if (initialQuotation?.signatures?.receivedBy?.date !== undefined) {
      return initialQuotation.signatures.receivedBy.date;
    }
    return getSavedSignatures()?.receivedBy?.date ?? '';
  });

  // Dynamic Prepared By Presets State & Modal
  const [preparedByPresets, setPreparedByPresets] = useState<SignerPreset[]>(loadPreparedByPresets);
  const [isManagePreparedByModalOpen, setIsManagePreparedByModalOpen] = useState(false);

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

  const handleSavePresetsList = (newPresets: SignerPreset[]): boolean => {
    setPreparedByPresets(newPresets);
    const saved = savePreparedByPresets(newPresets);
    scheduleSignatureDefaultsCloudSync();
    return saved;
  };

  // Keep active preparedBy synced with saved defaults or active presets
  const resolveInitialPreparedByPreset = (): SignerPreset | undefined => {
    const saved = getSavedSignatures();
    const candidates = [saved?.preparedBy?.name, userProfile?.displayName].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0
    );
    for (const candidate of candidates) {
      const matched = preparedByPresets.find(
        (p) =>
          p.name.trim().toLowerCase() === candidate.trim().toLowerCase() ||
          isMatchingPreparedBy(p.name, candidate)
      );
      if (matched) return matched;
    }
    return preparedByPresets[0];
  };

  const [preparedByEnabled, setPreparedByEnabled] = useState<boolean>(() => {
    if (initialQuotation?.signatures?.preparedBy?.enabled !== undefined) {
      return initialQuotation.signatures.preparedBy.enabled !== false;
    }
    return getSavedSignatures()?.preparedBy?.enabled ?? true;
  });
  const [preparedByTitle, setPreparedByTitle] = useState<string>(() => {
    if (initialQuotation?.signatures?.preparedBy?.title) {
      return initialQuotation.signatures.preparedBy.title;
    }
    return getSavedSignatures()?.preparedBy?.title || 'ผู้จัดทำ/Prepared By';
  });
  const [preparedByDate, setPreparedByDate] = useState<string>(() => {
    if (initialQuotation?.signatures?.preparedBy?.date !== undefined) {
      return initialQuotation.signatures.preparedBy.date;
    }
    return getSavedSignatures()?.preparedBy?.date ?? '';
  });

  const [preparedBy, setPreparedBy] = useState(() => {
    if (initialQuotation?.signatures?.preparedBy?.name !== undefined) {
      return initialQuotation.signatures.preparedBy.name;
    }
    const saved = getSavedSignatures();
    if (saved?.preparedBy?.name !== undefined) {
      return saved.preparedBy.name;
    }
    const defaultPreset = resolveInitialPreparedByPreset();
    return defaultPreset?.name || 'พจนา (ฝ่ายขาย)';
  });

  const [preparedBySignatureUrl, setPreparedBySignatureUrl] = useState<string>(() => {
    if (initialQuotation?.signatures?.preparedBy?.signatureUrl !== undefined) {
      return initialQuotation.signatures.preparedBy.signatureUrl;
    }
    const saved = getSavedSignatures();
    if (saved?.preparedBy?.signatureUrl !== undefined) {
      return saved.preparedBy.signatureUrl;
    }
    const defaultPreset = resolveInitialPreparedByPreset();
    const targetName = defaultPreset?.name || userProfile?.displayName || 'พจนา (ฝ่ายขาย)';
    const staffSig = getStaffSavedSignature(targetName);
    if (staffSig !== null) {
      return staffSig;
    }
    return defaultPreset?.signatureUrl || '';
  });

  const [preparedByMode, setPreparedByMode] = useState<'handwrite' | 'image' | 'text'>(() => {
    if (initialQuotation?.signatures?.preparedBy?.mode) {
      return initialQuotation.signatures.preparedBy.mode;
    }
    const saved = getSavedSignatures();
    if (saved?.preparedBy?.mode && initialQuotation?.signatures?.preparedBy?.signatureUrl === undefined) {
      return saved.preparedBy.mode;
    }
    const defaultPreset = resolveInitialPreparedByPreset();
    const sigUrl =
      initialQuotation?.signatures?.preparedBy?.signatureUrl ??
      saved?.preparedBy?.signatureUrl ??
      defaultPreset?.signatureUrl;
    return sigUrl ? 'image' : 'text';
  });

  const [approvedByEnabled, setApprovedByEnabled] = useState<boolean>(() => {
    if (initialQuotation?.signatures?.approvedBy?.enabled !== undefined) {
      return initialQuotation.signatures.approvedBy.enabled !== false;
    }
    return getSavedSignatures()?.approvedBy?.enabled ?? true;
  });
  const [approvedByTitle, setApprovedByTitle] = useState<string>(() => {
    if (initialQuotation?.signatures?.approvedBy?.title) {
      return initialQuotation.signatures.approvedBy.title;
    }
    return getSavedSignatures()?.approvedBy?.title || 'ผู้ตรวจสอบ/Approved By';
  });
  const [approvedByDate, setApprovedByDate] = useState<string>(() => {
    if (initialQuotation?.signatures?.approvedBy?.date !== undefined) {
      return initialQuotation.signatures.approvedBy.date;
    }
    return getSavedSignatures()?.approvedBy?.date ?? '';
  });

  const [approvedBy, setApprovedBy] = useState(() => {
    if (initialQuotation?.signatures?.approvedBy?.name !== undefined) {
      return initialQuotation.signatures.approvedBy.name;
    }
    const saved = getSavedSignatures();
    return saved?.approvedBy?.name ?? 'ศิริวรรณ';
  });
  const [approvedBySignatureUrl, setApprovedBySignatureUrl] = useState<string>(() => {
    if (initialQuotation?.signatures?.approvedBy?.signatureUrl !== undefined) {
      return initialQuotation.signatures.approvedBy.signatureUrl;
    }
    const saved = getSavedSignatures();
    if (saved?.approvedBy?.signatureUrl !== undefined) {
      return saved.approvedBy.signatureUrl;
    }
    return PRESET_APPROVED_BY.find((p) => p.name === 'ศิริวรรณ')?.signatureUrl || '';
  });
  const [approvedByMode, setApprovedByMode] = useState<'handwrite' | 'image' | 'text'>(() => {
    if (initialQuotation?.signatures?.approvedBy?.mode) {
      return initialQuotation.signatures.approvedBy.mode;
    }
    const saved = getSavedSignatures();
    if (saved?.approvedBy?.mode && initialQuotation?.signatures?.approvedBy?.signatureUrl === undefined) {
      return saved.approvedBy.mode;
    }
    const sigUrl =
      initialQuotation?.signatures?.approvedBy?.signatureUrl ??
      saved?.approvedBy?.signatureUrl ??
      PRESET_APPROVED_BY[0]?.signatureUrl;
    return sigUrl ? 'image' : 'text';
  });

  const [authorizedEnabled, setAuthorizedEnabled] = useState<boolean>(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.enabled !== undefined) {
      return initialQuotation.signatures.authorizedSignature.enabled !== false;
    }
    return getSavedSignatures()?.authorizedSignature?.enabled ?? true;
  });
  const [authorizedTitle, setAuthorizedTitle] = useState<string>(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.title) {
      return initialQuotation.signatures.authorizedSignature.title;
    }
    return getSavedSignatures()?.authorizedSignature?.title || 'ผู้มีอำนาจลงนาม/Authorized Signature';
  });
  const [authorizedDate, setAuthorizedDate] = useState<string>(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.date !== undefined) {
      return initialQuotation.signatures.authorizedSignature.date;
    }
    return getSavedSignatures()?.authorizedSignature?.date ?? '';
  });

  const [authorizedName, setAuthorizedName] = useState(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.name !== undefined) {
      return initialQuotation.signatures.authorizedSignature.name;
    }
    const saved = getSavedSignatures();
    return saved?.authorizedSignature?.name ?? 'ดร.ภัทร บุณยรัตพันธุ์';
  });
  const [authorizedSignatureUrl, setAuthorizedSignatureUrl] = useState<string>(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.signatureUrl !== undefined) {
      return initialQuotation.signatures.authorizedSignature.signatureUrl;
    }
    const saved = getSavedSignatures();
    if (saved?.authorizedSignature?.signatureUrl !== undefined) {
      return saved.authorizedSignature.signatureUrl;
    }
    return PRESET_AUTHORIZED.find((p) => p.name === 'ดร.ภัทร บุณยรัตพันธุ์')?.signatureUrl || '';
  });
  const [authorizedMode, setAuthorizedMode] = useState<'handwrite' | 'image' | 'text'>(() => {
    if (initialQuotation?.signatures?.authorizedSignature?.mode) {
      return initialQuotation.signatures.authorizedSignature.mode;
    }
    const saved = getSavedSignatures();
    if (saved?.authorizedSignature?.mode && initialQuotation?.signatures?.authorizedSignature?.signatureUrl === undefined) {
      return saved.authorizedSignature.mode;
    }
    const sigUrl =
      initialQuotation?.signatures?.authorizedSignature?.signatureUrl ??
      saved?.authorizedSignature?.signatureUrl ??
      PRESET_AUTHORIZED[0]?.signatureUrl;
    return sigUrl ? 'image' : 'text';
  });

  // Additional Signatures State (เพิ่มช่องสำหรับเขียนลายเซ็นเพิ่มเติม)
  const [additionalSignatures, setAdditionalSignatures] = useState<AdditionalSignatureItem[]>(() => {
    if (initialQuotation?.signatures?.additionalSignatures !== undefined) {
      return initialQuotation.signatures.additionalSignatures;
    }
    return getSavedSignatures()?.additionalSignatures || [];
  });

  const receivedBySigInputRef = useRef<HTMLInputElement>(null);
  const [logoUrlInput, setLogoUrlInput] = useState<string>('');

  // Preset Selection Handlers (preserve user-edited/custom/black ink signatures rather than forcing blue SVG back)
  const handleSelectPreparedByPreset = async (selectedName: string) => {
    if (selectedName === 'custom') {
      return;
    }
    const preset =
      preparedByPresets.find((p) => p.name === selectedName) ||
      findPreparedPreset(selectedName, preparedByPresets);
    if (preset) {
      setPreparedBy(preset.name);
      setPreparedByMode('image');
      const staffSaved = getRoleStaffSavedSignature('preparedBy', preset.name);
      const targetSig = staffSaved !== null ? staffSaved : (preset.signatureUrl || '');
      setPreparedBySignatureUrl(targetSig);
    }
  };

  const handleSelectApprovedByPreset = async (selectedName: string) => {
    if (selectedName === 'custom') {
      return;
    }
    const preset = PRESET_APPROVED_BY.find((p) => p.name === selectedName);
    if (preset) {
      setApprovedBy(preset.name);
      setApprovedByMode('image');
      const staffSaved = getRoleStaffSavedSignature('approvedBy', preset.name);
      const targetSig = staffSaved !== null ? staffSaved : (preset.signatureUrl || '');
      setApprovedBySignatureUrl(targetSig);
    }
  };

  const handleSelectAuthorizedPreset = async (selectedName: string) => {
    if (selectedName === 'custom') {
      return;
    }
    const preset = PRESET_AUTHORIZED.find((p) => p.name === selectedName);
    if (preset) {
      setAuthorizedName(preset.name);
      setAuthorizedMode('image');
      const staffSaved = getRoleStaffSavedSignature('authorizedSignature', preset.name);
      const targetSig = staffSaved !== null ? staffSaved : (preset.signatureUrl || '');
      setAuthorizedSignatureUrl(targetSig);
    }
  };

  const buildCurrentSignatureDefaultsPayload = (): SavedSignatureDefaults => ({
    receivedBy: {
      enabled: receivedByEnabled,
      title: receivedByTitle,
      name: receivedByName,
      signatureUrl: receivedBySignatureUrl,
      mode: receivedByMode,
      date: receivedByDate,
    },
    preparedBy: {
      enabled: preparedByEnabled,
      title: preparedByTitle,
      name: preparedBy,
      signatureUrl: preparedBySignatureUrl,
      mode: preparedByMode,
      date: preparedByDate,
    },
    approvedBy: {
      enabled: approvedByEnabled,
      title: approvedByTitle,
      name: approvedBy,
      signatureUrl: approvedBySignatureUrl,
      mode: approvedByMode,
      date: approvedByDate,
    },
    authorizedSignature: {
      enabled: authorizedEnabled,
      title: authorizedTitle,
      name: authorizedName,
      signatureUrl: authorizedSignatureUrl,
      mode: authorizedMode,
      date: authorizedDate,
    },
    additionalSignatures,
    signatureHeight: layoutSettings.signatureHeight,
    signatureGridCols: layoutSettings.signatureGridCols,
  });

  const buildSignatureStateFingerprint = (cfg: SavedSignatureDefaults): string =>
    JSON.stringify({
      receivedBy: cfg.receivedBy,
      preparedBy: cfg.preparedBy,
      approvedBy: cfg.approvedBy,
      authorizedSignature: cfg.authorizedSignature,
      additionalSignatures: cfg.additionalSignatures,
      signatureHeight: cfg.signatureHeight,
      signatureGridCols: cfg.signatureGridCols,
    });

  const initialSignatureStateKeyRef = useRef<string | null>(null);
  if (initialSignatureStateKeyRef.current === null) {
    initialSignatureStateKeyRef.current = buildSignatureStateFingerprint(
      buildCurrentSignatureDefaultsPayload()
    );
  }

  // Hydrate signature defaults from Firestore once per session if opening directly into editor on a cold load
  useEffect(() => {
    void loadSignatureDefaultsFromFirestoreOnce();

    const applyHydratedCloudDefaults = (cloudDefaults: SavedSignatureDefaults) => {
      if (isEditing || hasUserEditedSignaturesRef.current) return;
      if (initialQuotation?.signatures) return;

      setReceivedByEnabled(cloudDefaults.receivedBy.enabled);
      setReceivedByTitle(cloudDefaults.receivedBy.title);
      setReceivedByName(cloudDefaults.receivedBy.name);
      setReceivedBySignatureUrl(cloudDefaults.receivedBy.signatureUrl);
      setReceivedByMode(cloudDefaults.receivedBy.mode);
      setReceivedByDate(cloudDefaults.receivedBy.date);

      setPreparedByEnabled(cloudDefaults.preparedBy.enabled);
      setPreparedByTitle(cloudDefaults.preparedBy.title);
      setPreparedBy(cloudDefaults.preparedBy.name);
      setPreparedBySignatureUrl(cloudDefaults.preparedBy.signatureUrl);
      setPreparedByMode(cloudDefaults.preparedBy.mode);
      setPreparedByDate(cloudDefaults.preparedBy.date);

      setApprovedByEnabled(cloudDefaults.approvedBy.enabled);
      setApprovedByTitle(cloudDefaults.approvedBy.title);
      setApprovedBy(cloudDefaults.approvedBy.name);
      setApprovedBySignatureUrl(cloudDefaults.approvedBy.signatureUrl);
      setApprovedByMode(cloudDefaults.approvedBy.mode);
      setApprovedByDate(cloudDefaults.approvedBy.date);

      setAuthorizedEnabled(cloudDefaults.authorizedSignature.enabled);
      setAuthorizedTitle(cloudDefaults.authorizedSignature.title);
      setAuthorizedName(cloudDefaults.authorizedSignature.name);
      setAuthorizedSignatureUrl(cloudDefaults.authorizedSignature.signatureUrl);
      setAuthorizedMode(cloudDefaults.authorizedSignature.mode);
      setAuthorizedDate(cloudDefaults.authorizedSignature.date);

      setAdditionalSignatures(cloudDefaults.additionalSignatures || []);
      if (
        cloudDefaults.signatureHeight !== undefined ||
        cloudDefaults.signatureGridCols !== undefined
      ) {
        setLayoutSettings((prev) => ({
          ...prev,
          ...(cloudDefaults.signatureHeight !== undefined
            ? { signatureHeight: cloudDefaults.signatureHeight }
            : {}),
          ...(cloudDefaults.signatureGridCols !== undefined
            ? { signatureGridCols: cloudDefaults.signatureGridCols }
            : {}),
        }));
      }

      initialSignatureStateKeyRef.current = buildSignatureStateFingerprint(cloudDefaults);
    };

    const handleUpdated = (e: Event) => {
      const detail = (e as CustomEvent<SavedSignatureDefaults>).detail;
      if (detail) {
        applyHydratedCloudDefaults(detail);
      }
    };

    window.addEventListener(SIGNATURE_DEFAULTS_UPDATED_EVENT, handleUpdated);
    return () => window.removeEventListener(SIGNATURE_DEFAULTS_UPDATED_EVENT, handleUpdated);
  }, []);

  // Permanently persist signature & signer state on any modification until user edits or clears again
  useEffect(() => {
    const payload = buildCurrentSignatureDefaultsPayload();
    const fingerprint = buildSignatureStateFingerprint(payload);
    if (fingerprint === initialSignatureStateKeyRef.current) {
      return;
    }
    hasUserEditedSignaturesRef.current = true;
    saveSignatureDefaults(payload, { syncCloud: true });
  }, [
    receivedByEnabled,
    receivedByTitle,
    receivedByName,
    receivedBySignatureUrl,
    receivedByMode,
    receivedByDate,
    preparedByEnabled,
    preparedByTitle,
    preparedBy,
    preparedBySignatureUrl,
    preparedByMode,
    preparedByDate,
    approvedByEnabled,
    approvedByTitle,
    approvedBy,
    approvedBySignatureUrl,
    approvedByMode,
    approvedByDate,
    authorizedEnabled,
    authorizedTitle,
    authorizedName,
    authorizedSignatureUrl,
    authorizedMode,
    authorizedDate,
    additionalSignatures,
    layoutSettings.signatureHeight,
    layoutSettings.signatureGridCols,
  ]);

  const handleSignatureUpload = async (
    setter: (url: string) => void,
    e: React.ChangeEvent<HTMLInputElement>,
    onComplete?: () => void
  ) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        alert('กรุณาเลือกไฟล์ภาพลายเซ็นขนาดไม่เกิน 5 MB');
        return;
      }
      try {
        const processed = await processSignatureFile(file);
        setter(processed);
        if (onComplete) onComplete();
      } catch (err) {
        console.warn('Signature processing fallback:', err);
        const reader = new FileReader();
        reader.onloadend = () => {
          setter(reader.result as string);
          if (onComplete) onComplete();
        };
        reader.readAsDataURL(file);
      }
    }
  };

  // View state: 'split' | 'form' | 'preview'
  const [viewMode, setViewMode] = useState<'split' | 'form' | 'preview'>('form');
  const [previewPageTab, setPreviewPageTab] = useState<'quotation' | 'annex' | 'both'>('quotation');
  const [isAnnexSectionOpen, setIsAnnexSectionOpen] = useState<boolean>(false);

  // Language & Translation Mode ('th' | 'en')
  const [docLanguage, setDocLanguage] = useState<'th' | 'en'>(initialQuotation?.language || 'th');
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [translationStatusMsg, setTranslationStatusMsg] = useState<string | null>(null);
  const [thaiBackupStore, setThaiBackupStore] = useState<Partial<Quotation> | undefined>(
    initialQuotation?.translations?.th
  );
  const [englishBackupStore, setEnglishBackupStore] = useState<Partial<Quotation> | undefined>(
    initialQuotation?.translations?.en
  );

  // Annex (Page 2) Terms & Penalties Customization State
  const [annexConfig, setAnnexConfig] = useState<AnnexConfig>(() => {
    return initialQuotation?.annexConfig || {
      title: 'การให้บริการห้องประชุมอาคารเคเอกซ์',
      section1Title: '1. เงื่อนไขการใช้บริการห้องประชุมอาคารเคเอกซ์',
      termsText: DEFAULT_ANNEX_TERMS_TEXT,
      section2Title: '2. ค่าเช่าอุปกรณ์เสริมสำหรับห้องประชุม',
      equipmentList: DEFAULT_ANNEX_EQUIPMENT,
      equipmentNote: 'หมายเหตุ : เนื่องด้วยอุปกรณ์มีจำนวนจำกัด หากลูกค้าต้องการใช้อุปกรณ์เสริมสามารถแจ้งในวันที่ออกใบเสนอราคา',
      section3Title: '3. ค่าปรับ',
      finesList: DEFAULT_ANNEX_FINES,
      fontFamily: 'Sarabun',
      fontSize: 11.5,
      paddingTop: 57,
      paddingBottom: 57,
      paddingLeft: 57,
      paddingRight: 57,
      lineHeight: 'normal',
      showLogo: true,
    };
  });

  const updateAnnex = (fields: Partial<AnnexConfig>) => {
    setAnnexConfig((prev) => ({ ...prev, ...fields }));
  };

  const annexLogoInputRef = useRef<HTMLInputElement>(null);
  const [annexLogoUrlInput, setAnnexLogoUrlInput] = useState<string>('');

  const handleAnnexLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 5 * 1024 * 1024) {
        alert('กรุณาเลือกไฟล์ภาพขนาดไม่เกิน 5 MB');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        updateAnnex({ logoUrl: reader.result as string, showLogo: true });
      };
      reader.readAsDataURL(file);
    }
  };

  const updateItem = (id: string, field: keyof QuotationItem, value: any) => {
    hasUserEditedItemsRef.current = true;
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;

        const updated = { ...item, [field]: value };
        if (field === 'usageDate') updated.eventDate = value;
        if (field === 'eventDate') updated.usageDate = value;
        if (field === 'usageTime') updated.eventTime = value;
        if (field === 'eventTime') updated.usageTime = value;
        if (field === 'description') {
          const stripped = stripWeekdayLabel(value);
          updated.description = stripped;
          // Check if there is a remembered price for this exact description when unit price is 0 or empty
          if ((!item.unitPrice || item.unitPrice === 0) && stripped.trim()) {
            const remembered = findRememberedPriceForDescription(stripped, customerName);
            if (remembered) {
              updated.unitPrice = remembered.price;
              if (remembered.unit) updated.unit = remembered.unit;
              if (remembered.discount !== undefined && item.discountPercent === 0) {
                updated.discountPercent = remembered.discount;
              }
            }
          }
          updated.unit = normalizeQuotationItemUnit(updated).unit;
        }

        // If date changes and item is tied to a catalog room, recalculate weekday/weekend rate
        if ((field === 'usageDate' || field === 'eventDate') && value) {
          const room = findMatchingRoom(item, roomCatalog);
          if (room && item.rateType && item.rateType !== 'custom') {
            const dayInfo = getDayType(value);
            const isFullDay = item.rateType === 'full_day';
            const newPrice = isFullDay
              ? (dayInfo.isWeekend ? (room.fullDayWeekendPrice || Math.round((room.fullDayPrice || room.unitPrice) * 1.2)) : (room.fullDayPrice || room.unitPrice))
              : (dayInfo.isWeekend ? (room.halfDayWeekendPrice || Math.round((room.halfDayPrice || Math.round(room.unitPrice * 0.6)) * 1.2)) : (room.halfDayPrice || Math.round(room.unitPrice * 0.6)));
            updated.unitPrice = newPrice;
            const floorLabel = room.floor ? ` ${room.floor}` : '';
            updated.description = stripWeekdayLabel(`ค่าเช่าห้อง ${room.name}${floorLabel}`);
          }
        }

        const preserveExistingDisc = (Number(updated.discountPercent) || 0) > 0;
        const blockNoDiscount =
          isNoDiscountItem(updated.description) &&
          !preserveExistingDisc &&
          field !== 'discountPercent';

        if (blockNoDiscount) {
          updated.discountPercent = 0;
        }

        // Recalculate amount if quantity, unitPrice, or discount changes
        const qty = field === 'quantity' ? (value === '' ? 0 : Number(value)) : (updated.quantity || 1);
        const price = field === 'unitPrice' ? (value === '' ? 0 : Number(value)) : (updated.unitPrice || 0);
        const disc =
          field === 'discountPercent'
            ? (value === '' ? 0 : Number(value))
            : blockNoDiscount
            ? 0
            : (updated.discountPercent || 0);
        
        const subtotal = (isNaN(qty) ? 0 : qty) * (isNaN(price) ? 0 : price);
        const validDisc = isNaN(disc) ? 0 : Math.max(0, Math.min(100, disc));
        const discountAmount = (subtotal * validDisc) / 100;
        updated.amount = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

        // Save to pricing memory if user edited price or description
        if ((field === 'unitPrice' || field === 'description') && updated.description?.trim()) {
          saveItemToPricingMemory(updated, customerName);
        }

        return updated;
      })
    );
  };

  const handleRateTypeChange = (
    itemId: string,
    newRateType: 'half_day' | 'half_day_afternoon' | 'full_day' | 'custom'
  ) => {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;

        if (newRateType === 'custom') {
          return { ...item, rateType: 'custom' };
        }

        const room = findMatchingRoom(item, roomCatalog);
        const targetDate = item.usageDate || item.eventDate || formData.eventDate || '';
        const dayInfo = getDayType(targetDate);

        let newPrice = item.unitPrice;
        let newTime = item.usageTime || item.eventTime || '';
        let rateLabel = '';

        if (newRateType === 'half_day') {
          rateLabel = 'ครึ่งวัน 4 ชม.';
          newTime = '08:00 - 12:00';
          if (room) {
            newPrice = dayInfo.isWeekend
              ? (room.halfDayWeekendPrice || Math.round((room.halfDayPrice || room.unitPrice * 0.6) * 1.2))
              : (room.halfDayPrice || Math.round(room.unitPrice * 0.6));
          }
        } else if (newRateType === 'half_day_afternoon') {
          rateLabel = 'ครึ่งวัน 4 ชม.';
          newTime = '13:00 - 17:00';
          if (room) {
            newPrice = dayInfo.isWeekend
              ? (room.halfDayWeekendPrice || Math.round((room.halfDayPrice || room.unitPrice * 0.6) * 1.2))
              : (room.halfDayPrice || Math.round(room.unitPrice * 0.6));
          }
        } else if (newRateType === 'full_day') {
          rateLabel = 'เต็มวัน 8 ชม.';
          newTime = '08:00 - 17:00';
          if (room) {
            newPrice = dayInfo.isWeekend
              ? (room.fullDayWeekendPrice || Math.round((room.fullDayPrice || room.unitPrice) * 1.2))
              : (room.fullDayPrice || room.unitPrice);
          }
        }

        // Update description
        let updatedDesc = item.description;
        if (room) {
          const floorLabel = room.floor ? ` ${room.floor}` : '';
          updatedDesc = `ค่าเช่าห้อง ${room.name}${floorLabel}`;
        }
        updatedDesc = stripWeekdayLabel(updatedDesc);

        const qty = item.quantity || 1;
        const disc = item.discountPercent || 0;
        const subtotal = qty * newPrice;
        const discountAmount = (subtotal * disc) / 100;
        const newAmount = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

        return {
          ...item,
          rateType: newRateType,
          unitPrice: newPrice,
          description: updatedDesc,
          usageTime: newTime,
          eventTime: newTime,
          amount: newAmount,
          roomId: room?.id || item.roomId,
          roomName: room?.name || item.roomName,
        };
      })
    );
  };

  const handleSelectRoomForItem = (itemId: string, roomId: string) => {
    if (!roomId) return;
    const room = roomCatalog.find((r) => r.id === roomId);
    if (!room) return;

    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId) return item;

        const currentRate = detectRateType(item);
        const isFullDay = currentRate === 'full_day';
        const targetDate = item.usageDate || item.eventDate || formData.eventDate || '';
        const dayInfo = getDayType(targetDate);

        const newTime = isFullDay
          ? '08:00 - 17:00'
          : currentRate === 'half_day_afternoon'
            ? '13:00 - 17:00'
            : '08:00 - 12:00';

        const newPrice = isFullDay
          ? (dayInfo.isWeekend ? (room.fullDayWeekendPrice || Math.round((room.fullDayPrice || room.unitPrice) * 1.2)) : (room.fullDayPrice || room.unitPrice))
          : (dayInfo.isWeekend ? (room.halfDayWeekendPrice || Math.round((room.halfDayPrice || Math.round(room.unitPrice * 0.6)) * 1.2)) : (room.halfDayPrice || Math.round(room.unitPrice * 0.6)));

        const floorLabel = room.floor ? ` ${room.floor}` : '';
        const newDesc = `ค่าเช่าห้อง ${room.name}${floorLabel}`;

        const qty = item.quantity || 1;
        const disc = item.discountPercent || 0;
        const subtotal = qty * newPrice;
        const discountAmount = (subtotal * disc) / 100;
        const newAmount = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);

        return {
          ...item,
          roomId: room.id,
          roomName: room.name,
          description: stripWeekdayLabel(newDesc),
          unit: 'ห้อง',
          unitPrice: newPrice,
          usageTime: newTime,
          eventTime: newTime,
          amount: newAmount,
          rateType: isFullDay ? 'full_day' : currentRate,
        };
      })
    );
  };

  const handleConsolidateMultiDayItems = () => {
    setItems((prev) => {
      const result: (QuotationItem & { _dates?: string[] })[] = [];

      for (const item of prev) {
        const cleanDesc = stripWeekdayLabel(item.description || '');
        const time = (item.usageTime || item.eventTime || '').trim();
        const unitPrice = Number(item.unitPrice) || 0;
        const discountPercent = Number(item.discountPercent) || 0;
        const unit = (item.unit || '').trim();
        const itemDate = (item.usageDate || item.eventDate || '').trim();

        const existingIndex = result.findIndex(
          (r) =>
            stripWeekdayLabel(r.description || '').trim() === cleanDesc &&
            (r.usageTime || r.eventTime || '').trim() === time &&
            (Number(r.unitPrice) || 0) === unitPrice &&
            (Number(r.discountPercent) || 0) === discountPercent &&
            (r.unit || '').trim() === unit
        );

        if (existingIndex >= 0) {
          const existing = result[existingIndex];
          const dates = existing._dates || (existing.usageDate ? [existing.usageDate] : []);
          if (itemDate) {
            dates.push(itemDate);
          }

          const mergedQty = (Number(existing.quantity) || 1) + (Number(item.quantity) || 1);
          const subtotal = mergedQty * unitPrice;
          const discountAmount = (subtotal * discountPercent) / 100;
          const mergedAmount = Math.max(0, Math.round((subtotal - discountAmount) * 100) / 100);
          const formattedDateRange = formatThaiDateRange(dates);

          result[existingIndex] = {
            ...existing,
            quantity: mergedQty,
            amount: mergedAmount,
            usageDate: formattedDateRange,
            eventDate: formattedDateRange,
            _dates: dates,
          };
        } else {
          const dates = itemDate ? [itemDate] : [];
          const formattedDate = itemDate ? formatThaiDateSmart(itemDate) : '';
          result.push({
            ...item,
            description: cleanDesc || item.description,
            usageDate: formattedDate || itemDate,
            eventDate: formattedDate || itemDate,
            _dates: dates,
          });
        }
      }

      return result.map(({ _dates, ...rest }) => rest);
    });
  };

  const handleMainJobTitleChange = (nextTitle: string) => {
    const previousTitle = prevJobTitleRef.current;
    prevJobTitleRef.current = nextTitle;
    setJobTitle(nextTitle);
    setItems((prev) =>
      prev.map((it) => {
        const isRoomRow = Boolean(
          it.roomId ||
            it.roomName ||
            it.description?.includes('ค่าเช่าห้อง') ||
            it.description?.includes('ค่าห้อง')
        );
        if (!isRoomRow) return it;
        if (!it.jobTitle || it.jobTitle === previousTitle) {
          return { ...it, jobTitle: nextTitle || undefined };
        }
        return it;
      })
    );
  };

  const handleInstantUpdateRoomItem = (autoItem: QuotationItem) => {
    setItems((prev) => {
      // Find existing room item (auto item or first item if it's a room)
      const existingIdx = prev.findIndex(
        (it) => it.id === 'auto-room-item-1' || it.description.startsWith('ค่าเช่าห้อง') || it.description.startsWith('ค่าห้อง')
      );
      const cleanAuto = {
        ...autoItem,
        description: stripWeekdayLabel(autoItem.description),
      };
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = {
          ...cleanAuto,
          id: next[existingIdx].id,
          roomId: cleanAuto.roomId || next[existingIdx].roomId,
          roomName: cleanAuto.roomName || next[existingIdx].roomName,
          jobTitle:
            cleanAuto.jobTitle !== undefined
              ? cleanAuto.jobTitle
              : next[existingIdx].jobTitle || (jobTitle.trim() || undefined),
          usageDate: cleanAuto.usageDate || next[existingIdx].usageDate || formData.eventDate || '',
          eventDate: cleanAuto.eventDate || next[existingIdx].eventDate || formData.eventDate || '',
          usageTime: cleanAuto.usageTime || next[existingIdx].usageTime || eventTime || '',
          eventTime: cleanAuto.eventTime || next[existingIdx].eventTime || eventTime || '',
        };
        return next;
      }
      return [
        {
          ...cleanAuto,
          jobTitle: cleanAuto.jobTitle || (jobTitle.trim() || undefined),
          usageDate: cleanAuto.usageDate || formData.eventDate || '',
          eventDate: cleanAuto.eventDate || formData.eventDate || '',
          usageTime: cleanAuto.usageTime || eventTime || '',
          eventTime: cleanAuto.eventTime || eventTime || '',
        },
        ...prev,
      ];
    });
  };

  const handleAddRoomItem = (newItem: QuotationItem) => {
    const cleanItem = {
      ...newItem,
      description: stripWeekdayLabel(newItem.description),
      usageDate: newItem.usageDate || newItem.eventDate || formData.eventDate || '',
      eventDate: newItem.eventDate || newItem.usageDate || formData.eventDate || '',
      usageTime: newItem.usageTime || newItem.eventTime || eventTime || '',
      eventTime: newItem.eventTime || newItem.usageTime || eventTime || '',
    };
    setItems((prev) => [...prev, cleanItem]);
    setSyncStatusMsg({
      type: 'success',
      text: `เพิ่มรายการห้อง "${cleanItem.description}" ลงในตารางเรียบร้อยแล้ว`,
    });
    setTimeout(() => setSyncStatusMsg(null), 3500);
  };

  const handleAddMultipleRoomItems = (newItems: QuotationItem[]) => {
    if (newItems.length === 0) return;
    const cleanItems = newItems.map((it) => ({
      ...it,
      description: stripWeekdayLabel(it.description),
      usageDate: it.usageDate || it.eventDate || formData.eventDate || '',
      eventDate: it.eventDate || it.usageDate || formData.eventDate || '',
      usageTime: it.usageTime || it.eventTime || eventTime || '',
      eventTime: it.eventTime || it.usageTime || eventTime || '',
    }));
    setItems((prev) => [...prev, ...cleanItems]);
    setSyncStatusMsg({
      type: 'success',
      text: `เพิ่มห้องและวันที่ใช้งาน ${cleanItems.length} รายการลงในตารางเรียบร้อยแล้ว`,
    });
    setTimeout(() => setSyncStatusMsg(null), 4000);
  };

  const addItem = () => {
    hasUserEditedItemsRef.current = true;
    const desc = 'บริการห้องประชุม / อุปกรณ์เสริม';
    const disc = isNoDiscountItem(desc) ? 0 : (customerDiscountRate || 0);
    const unitPrice = 1000;
    const subtotal = unitPrice;
    const discAmount = (subtotal * disc) / 100;
    const newItem: QuotationItem = {
      id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      description: desc,
      quantity: 1,
      unit: 'รายการ',
      unitPrice: unitPrice,
      discountPercent: disc,
      amount: Math.max(0, Math.round((subtotal - discAmount) * 100) / 100),
      usageDate: formData.eventDate || eventDate || '',
      eventDate: formData.eventDate || eventDate || '',
      usageTime: eventTime || '08:00 - 17:00',
      eventTime: eventTime || '08:00 - 17:00',
    };
    setItems((prev) => [...prev, newItem]);
  };

  const addPresetItem = (preset: RoomCatalogItem) => {
    hasUserEditedItemsRef.current = true;
    const desc = stripWeekdayLabel(preset.name);
    const disc = isNoDiscountItem(desc) ? 0 : (customerDiscountRate || 0);
    const subtotal = preset.unitPrice;
    const discAmount = (subtotal * disc) / 100;
    const newItem: QuotationItem = normalizeQuotationItemUnit({
      id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      description: desc,
      quantity: 1,
      unit: preset.unit,
      unitPrice: preset.unitPrice,
      discountPercent: disc,
      amount: Math.max(0, Math.round((subtotal - discAmount) * 100) / 100),
      usageDate: formData.eventDate || eventDate || '',
      eventDate: formData.eventDate || eventDate || '',
      usageTime: isNoDiscountItem(desc) ? '' : (eventTime || '08:00 - 17:00'),
      eventTime: isNoDiscountItem(desc) ? '' : (eventTime || '08:00 - 17:00'),
      roomName: preset.name,
    });
    setItems((prev) => [...prev, newItem]);
  };

  const duplicateItem = (sourceItem: QuotationItem) => {
    hasUserEditedItemsRef.current = true;
    let nextDate = sourceItem.usageDate || sourceItem.eventDate || formData.eventDate || '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      try {
        const d = new Date(nextDate);
        d.setDate(d.getDate() + 1);
        nextDate = d.toISOString().split('T')[0];
      } catch (e) {}
    }

    const newItem: QuotationItem = {
      ...sourceItem,
      id: `item-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      description: stripWeekdayLabel(sourceItem.description),
      usageDate: nextDate,
      eventDate: nextDate,
      usageTime: sourceItem.usageTime || sourceItem.eventTime || eventTime || '',
      eventTime: sourceItem.usageTime || sourceItem.eventTime || eventTime || '',
    };

    setItems((prev) => {
      const idx = prev.findIndex((it) => it.id === sourceItem.id);
      if (idx >= 0) {
        const next = [...prev];
        next.splice(idx + 1, 0, newItem);
        return next;
      }
      return [...prev, newItem];
    });

    setSyncStatusMsg({
      type: 'success',
      text: `คัดลอกรายการเรียบร้อยแล้ว${nextDate ? ` (วันที่ ${nextDate})` : ''}`,
    });
    setTimeout(() => setSyncStatusMsg(null), 3000);
  };

  const removeItem = (id: string) => {
    hasUserEditedItemsRef.current = true;
    if (items.length <= 1) {
      setSyncStatusMsg({
        type: 'error',
        text: 'ใบเสนอราคาต้องมีอย่างน้อย 1 รายการ',
      });
      setTimeout(() => setSyncStatusMsg(null), 3000);
      return;
    }
    setItems(items.filter((item) => item.id !== id));
  };

  const grossSubtotal = items.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
  const totalAmount = items.reduce((sum, item) => sum + item.amount, 0);
  const totalDiscountSavings = Math.max(0, Math.round((grossSubtotal - totalAmount) * 100) / 100);

  // Construct current preview quotation object
  const currentQuotation: Quotation = {
    id: initialQuotation?.id || `quote-${Date.now()}`,
    quoteNumber: quoteNumber.trim(),
    issueDate,
    jobTitle,
    eventDate: formData.eventDate || eventDate || '',
    usageDate: formData.eventDate || eventDate || '',
    eventTime,
    customer: {
      name: formData.customerName,
      taxId: formData.taxId,
      address: formData.address,
      customerCode: formData.customerCode,
      contactPerson: formData.contactPerson,
      mobile: formData.mobile,
      phone: formData.phone,
      email: formData.email,
      department: matchedCustomer?.department,
      discountRate: customerDiscountRate,
    },
    items,
    paymentTermType,
    paymentDueDate,
    cancellationNoticeDate,
    paymentLanguage,
    customPaymentTermsText: customPaymentTermsText || '',
    customPaymentTermsTextEn: customPaymentTermsTextEn || '',
    overtimeNote,
    specialRemarks,
    bankInfo: {
      bankName,
      branch: bankBranch,
      accountName: bankAccountName,
      accountNumber: bankAccountNumber,
      qrPromptPayCode,
      qrImageUrl,
      qrType,
      qrCustomPayload,
    },
    bankInfoEn: {
      bankName: bankNameEn,
      branch: bankBranchEn,
      accountName: bankAccountNameEn,
      accountNumber: bankAccountNumberEn,
    },

    signatures: {
      receivedBy: {
        title: receivedByTitle,
        name: receivedByName,
        signatureUrl: receivedBySignatureUrl,
        date: receivedByDate,
        mode: receivedByMode,
        enabled: receivedByEnabled,
      },
      preparedBy: {
        title: preparedByTitle,
        name: preparedBy,
        signatureUrl: preparedBySignatureUrl,
        date: preparedByDate,
        mode: preparedByMode,
        enabled: preparedByEnabled,
      },
      approvedBy: {
        title: approvedByTitle,
        name: approvedBy,
        signatureUrl: approvedBySignatureUrl,
        date: approvedByDate,
        mode: approvedByMode,
        enabled: approvedByEnabled,
      },
      authorizedSignature: {
        title: authorizedTitle,
        name: authorizedName,
        signatureUrl: authorizedSignatureUrl,
        date: authorizedDate,
        mode: authorizedMode,
        enabled: authorizedEnabled,
      },
      additionalSignatures,
    },
    logoUrl,
    headerTitle,
    headerSubtitle,
    companyInfo: {
      companyName,
      taxId: companyTaxId,
      address: companyAddress,
      website: companyWebsite,
      phone: companyPhone,
    },
    layoutSettings,
    annexConfig: {
      ...annexConfig,
      logoUrl: annexConfig.logoUrl || logoUrl,
      companyName: annexConfig.companyName || '',
    },
    status: initialQuotation?.status || 'DRAFT',
    statusLogs: initialQuotation?.statusLogs || [
      {
        id: `log-${Date.now()}`,
        status: 'DRAFT',
        timestamp: new Date().toISOString(),
        note: 'สร้างใบเสนอราคาใหม่',
        updatedBy: preparedBy,
      },
    ],
    paymentSlip: initialQuotation?.paymentSlip,
    language: docLanguage,
    translations: {
      ...(initialQuotation?.translations || {}),
      th: {
        ...(thaiBackupStore || initialQuotation?.translations?.th || {}),
        customPaymentTermsText: docLanguage === 'th' ? (customPaymentTermsText || '') : (thaiBackupStore?.customPaymentTermsText || initialQuotation?.translations?.th?.customPaymentTermsText || customPaymentTermsText || ''),
      },
      en: {
        ...(englishBackupStore || initialQuotation?.translations?.en || {}),
        customPaymentTermsText: customPaymentTermsTextEn || (docLanguage === 'en' ? customPaymentTermsText : '') || (englishBackupStore?.customPaymentTermsText || initialQuotation?.translations?.en?.customPaymentTermsText || ''),
      },
    },
    bookingId: initialQuotation?.bookingId,
    bookingCode: initialQuotation?.bookingCode,
    confirmationNumber: initialQuotation?.confirmationNumber,
    attendees: formData.pax ? Number(formData.pax) || initialQuotation?.attendees : initialQuotation?.attendees,
    bookingNotes: bookingNotesState || initialQuotation?.bookingNotes,
    bookingRoomName: bookingRoomNameState || initialQuotation?.bookingRoomName,
    bookingRoomCode: bookingRoomCodeState || initialQuotation?.bookingRoomCode,
    bookingRoomLabel: bookingRoomLabelState || initialQuotation?.bookingRoomLabel,
    bookingFloor: bookingFloorState || initialQuotation?.bookingFloor,
    documentUrl: initialQuotation?.documentUrl,
    quotationUrl: initialQuotation?.quotationUrl,
    fileUrl: initialQuotation?.fileUrl,
    pdfUrl: initialQuotation?.pdfUrl,
    driveUrl: initialQuotation?.driveUrl,
    fileId: initialQuotation?.fileId,
    fileName: initialQuotation?.fileName,
    fileUpdatedAt: initialQuotation?.fileUpdatedAt,
    viewUrl: initialQuotation?.viewUrl,
    printUrl: initialQuotation?.printUrl,
    issuedAt: initialQuotation?.issuedAt,
    totalAmount,
    createdAt: initialQuotation?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const getCurrentFormStateSnapshot = (): Partial<Quotation> => ({
    jobTitle,
    customer: { name: customerName, taxId, address, customerCode, contactPerson, mobile, phone, email },
    items: items.map((it) => ({ ...it })),
    customPaymentTermsText,
    customPaymentTermsTextEn,
    paymentLanguage,
    overtimeNote,
    specialRemarks,
    bankInfo: { ...currentQuotation.bankInfo },
    headerTitle,
    headerSubtitle,
    signatures: JSON.parse(JSON.stringify(currentQuotation.signatures)),
    annexConfig: annexConfig ? JSON.parse(JSON.stringify(annexConfig)) : undefined,
  });

  const applyQuotationSnapshot = (snapshot: Partial<Quotation>) => {
    if (snapshot.jobTitle) setJobTitle(snapshot.jobTitle);
    if (snapshot.customer) setFormData(prev => ({...prev, ...snapshot.customer}));
    if (snapshot.items) setItems(deduplicateFoodItems(snapshot.items));
    if (snapshot.customPaymentTermsText !== undefined) setCustomPaymentTermsText(snapshot.customPaymentTermsText);
    if (snapshot.customPaymentTermsTextEn !== undefined) setCustomPaymentTermsTextEn(snapshot.customPaymentTermsTextEn);
    if (snapshot.paymentLanguage) setPaymentLanguage(snapshot.paymentLanguage);
    if (snapshot.overtimeNote !== undefined) setOvertimeNote(snapshot.overtimeNote);
    if (snapshot.specialRemarks !== undefined) setSpecialRemarks(snapshot.specialRemarks);
    if (snapshot.bankInfo) {
      if (snapshot.bankInfo.bankName) setBankName(snapshot.bankInfo.bankName);
      if (snapshot.bankInfo.branch) setBankBranch(snapshot.bankInfo.branch);
      if (snapshot.bankInfo.accountName) setBankAccountName(snapshot.bankInfo.accountName);
      if (snapshot.bankInfo.accountNumber) setBankAccountNumber(snapshot.bankInfo.accountNumber);
    }
    if (snapshot.bankInfoEn) {
      if (snapshot.bankInfoEn.bankName) setBankNameEn(snapshot.bankInfoEn.bankName);
      if (snapshot.bankInfoEn.branch) setBankBranchEn(snapshot.bankInfoEn.branch);
      if (snapshot.bankInfoEn.accountName) setBankAccountNameEn(snapshot.bankInfoEn.accountName);
      if (snapshot.bankInfoEn.accountNumber) setBankAccountNumberEn(snapshot.bankInfoEn.accountNumber);
    }
    if (snapshot.headerTitle) setHeaderTitle(snapshot.headerTitle);
    if (snapshot.headerSubtitle) setHeaderSubtitle(snapshot.headerSubtitle);
    if (snapshot.signatures) {
       if (snapshot.signatures.receivedBy?.title) setReceivedByTitle(snapshot.signatures.receivedBy.title);
       if (snapshot.signatures.preparedBy?.title) setPreparedByTitle(snapshot.signatures.preparedBy.title);
       if (snapshot.signatures.approvedBy?.title) setApprovedByTitle(snapshot.signatures.approvedBy.title);
       if (snapshot.signatures.authorizedSignature?.title) setAuthorizedTitle(snapshot.signatures.authorizedSignature.title);
    }
    if (snapshot.annexConfig) setAnnexConfig(snapshot.annexConfig);
  };

  // Language Switching Handler (Thai <-> English) with AI & lossless fallback
  const handleSwitchLanguage = async (targetLang: 'th' | 'en') => {
    if (targetLang === docLanguage || isTranslating) return;

    // 1. Snapshot current state into proper backup store
    const currentSnapshot = getCurrentFormStateSnapshot();
    if (docLanguage === 'th') {
      setThaiBackupStore(currentSnapshot);
    } else {
      setEnglishBackupStore(currentSnapshot);
    }

    setIsTranslating(true);
    setTranslationStatusMsg(`กำลังสลับเป็นภาษา${targetLang === 'en' ? 'อังกฤษ' : 'ไทย'}...`);

    const safetyTimer = setTimeout(() => {
      setIsTranslating(false);
    }, 6000);

    try {
      // 2. Check if target language already has saved state
      const existingTarget = targetLang === 'en'
        ? (englishBackupStore || initialQuotation?.translations?.en)
        : (thaiBackupStore || initialQuotation?.translations?.th);

      if (existingTarget) {
        applyQuotationSnapshot(existingTarget);
        if (targetLang === 'en' && (!existingTarget.customPaymentTermsTextEn || /[ก-๙]/.test(existingTarget.customPaymentTermsTextEn))) {
          const stdEn = generateStandardPaymentTermsEn(paymentTermType, paymentDueDate, cancellationNoticeDate);
          setCustomPaymentTermsTextEn(stdEn);
        }
        setDocLanguage(targetLang);
        setTermsActiveTab(targetLang);
        setTranslationStatusMsg(null);
      } else {
        // 3. Fallback: AI Translation/Restoration
        if (targetLang === 'en') {
          try {
            const { quotation: translatedQ } = await translateQuotationToEnglish({
              ...currentQuotation,
              language: 'th',
              translations: { th: currentSnapshot },
            });
            applyQuotationSnapshot(translatedQ);
            const cleanEn = (translatedQ.customPaymentTermsText && !/[ก-๙]/.test(translatedQ.customPaymentTermsText))
              ? translatedQ.customPaymentTermsText
              : generateStandardPaymentTermsEn(paymentTermType, paymentDueDate, cancellationNoticeDate);
            setCustomPaymentTermsTextEn(cleanEn);
            setDocLanguage('en');
            setTermsActiveTab('en');
            setTranslationStatusMsg('✓ แปลงเป็นภาษาอังกฤษเรียบร้อยแล้ว');
          } catch (err) {
            setCustomPaymentTermsTextEn(generateStandardPaymentTermsEn(paymentTermType, paymentDueDate, cancellationNoticeDate));
            setDocLanguage('en');
            setTermsActiveTab('en');
            setTranslationStatusMsg('✓ สลับเป็นภาษาอังกฤษเรียบร้อยแล้ว');
          }
        } else {
          const restored = restoreQuotationToThai({
            ...currentQuotation,
            language: 'en',
            translations: { th: thaiBackupStore || initialQuotation?.translations?.th },
          });
          applyQuotationSnapshot(restored);
          setDocLanguage('th');
          setTermsActiveTab('th');
          setTranslationStatusMsg('✓ สลับเป็นภาษาไทยเรียบร้อยแล้ว');
        }
        setTimeout(() => setTranslationStatusMsg(null), 3000);
      }
    } finally {
      clearTimeout(safetyTimer);
      setIsTranslating(false);
    }
  };

  // Reusable / freed quotation numbers from cancelled or deleted quotations (local-first)
  const [reusableNumbersTick, setReusableNumbersTick] = useState(0);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUpdated = () => setReusableNumbersTick((t) => t + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === REUSABLE_QUOTE_NUMBERS_STORAGE_KEY) {
        setReusableNumbersTick((t) => t + 1);
      }
    };
    window.addEventListener(REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT, onUpdated);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(REUSABLE_QUOTE_NUMBERS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const availableReusableNumbers = useMemo(
    () => getAvailableReusableQuotationNumbers(quotations, initialQuotation?.id),
    [quotations, initialQuotation?.id, reusableNumbersTick]
  );

  const selectedReusableEntry = useMemo(
    () =>
      availableReusableNumbers.find(
        (entry) => entry.quoteNumber.trim().toLowerCase() === quoteNumber.trim().toLowerCase()
      ) || null,
    [availableReusableNumbers, quoteNumber]
  );

  const handleSelectReusableNumber = (selectedNum: string) => {
    const cleanNum = selectedNum.trim();
    if (!cleanNum) return;
    const check = checkQuoteNumberAvailability(cleanNum, quotations, initialQuotation?.id);
    if (check.isDuplicate) {
      setReusableNumbersTick((t) => t + 1);
      setFormValidationError(
        `เลขที่ใบเสนอราคา "${cleanNum}" ถูกใช้งานในระบบแล้ว กรุณาเลือกเลขอื่น`
      );
      return;
    }
    setQuoteNumber(cleanNum);
    setHasManuallyEditedQuoteNumber(true);
    setPendingDuplicateConfirm(false);
    setFormValidationError(null);
  };

  // Auto-running handlers
  const handleAutoGenerateNumber = (customDate?: string) => {
    const next = getNextQuotationNumber(quotations, customDate || issueDate);
    setQuoteNumber(next);
    setHasManuallyEditedQuoteNumber(false);
    setPendingDuplicateConfirm(false);
    setFormValidationError(null);
  };

  const handleIssueDateChange = (newDate: string) => {
    setIssueDate(newDate);
    if (autoRunOnDateChange && !isEditing && !hasManuallyEditedQuoteNumber) {
      const next = getNextQuotationNumber(quotations, newDate);
      setQuoteNumber(next);
    }
  };

  const availability = useMemo(
    () => checkQuoteNumberAvailability(quoteNumber, quotations, initialQuotation?.id),
    [quoteNumber, quotations, initialQuotation?.id]
  );

  const existingBookingQuotation = useMemo(
    () =>
      !isEditing &&
      (initialQuotation?.bookingId ||
        initialQuotation?.bookingCode ||
        initialQuotation?.confirmationNumber)
        ? quotations.find(
            (q) =>
              (initialQuotation.bookingId &&
                (q.bookingId === initialQuotation.bookingId ||
                  q.bookingCode === initialQuotation.bookingId ||
                  q.confirmationNumber === initialQuotation.bookingId)) ||
              (initialQuotation.bookingCode &&
                (q.bookingCode === initialQuotation.bookingCode ||
                  q.bookingId === initialQuotation.bookingCode ||
                  q.confirmationNumber === initialQuotation.bookingCode)) ||
              (initialQuotation.confirmationNumber &&
                (q.confirmationNumber === initialQuotation.confirmationNumber ||
                  q.bookingCode === initialQuotation.confirmationNumber ||
                  q.bookingId === initialQuotation.confirmationNumber))
          )
        : undefined,
    [
      isEditing,
      initialQuotation?.bookingId,
      initialQuotation?.bookingCode,
      initialQuotation?.confirmationNumber,
      quotations,
    ]
  );

  const hasSyncableLatestBooking = Boolean(
    latestBookingPrefill && hasSyncableBookingContent(latestBookingPrefill)
  );

  const applyMergedQuotationInPlace = (merged: Quotation, noticeText: string) => {
    const nextEventDate = merged.eventDate || merged.usageDate || formData.eventDate;
    const nextItems = normalizeIncomingItemsList(
      merged.items || [],
      nextEventDate,
      merged.eventTime || eventTime
    );
    hasUserEditedItemsRef.current = true;
    prevInitialItemsSigRef.current = JSON.stringify(nextItems);

    if (merged.jobTitle !== undefined) {
      setJobTitle(merged.jobTitle);
    }
    if (merged.eventTime !== undefined) {
      setEventTime(merged.eventTime);
    }
    setBookingRoomNameState(merged.bookingRoomName || '');
    setBookingRoomCodeState(merged.bookingRoomCode || '');
    setBookingRoomLabelState(merged.bookingRoomLabel || '');
    setBookingFloorState(merged.bookingFloor || '');
    setBookingNotesState(merged.bookingNotes || '');

    setFormData((curr) => ({
      ...curr,
      customerCode: merged.customer?.customerCode ?? curr.customerCode,
      customerName: merged.customer?.name ?? curr.customerName,
      taxId: merged.customer?.taxId ?? curr.taxId,
      address: merged.customer?.address ?? curr.address,
      contactPerson: merged.customer?.contactPerson ?? curr.contactPerson,
      mobile: merged.customer?.mobile ?? curr.mobile,
      phone: merged.customer?.phone ?? curr.phone,
      email: merged.customer?.email ?? curr.email,
      eventDate: nextEventDate || curr.eventDate,
      pax: merged.attendees ? String(merged.attendees) : curr.pax,
    }));

    setItems(nextItems);

    if (merged.customer?.discountRate !== undefined) {
      setCustomerDiscountRate(merged.customer.discountRate);
      setDiscountRateInput(String(merged.customer.discountRate));
      setIsDiscountOverridden(false);
    }

    if (merged.paymentTermType) {
      setPaymentTermType(merged.paymentTermType);
    }
    if (merged.paymentDueDate) {
      setPaymentDueDate(merged.paymentDueDate);
    }
    if (merged.cancellationNoticeDate) {
      setCancellationNoticeDate(merged.cancellationNoticeDate);
    }

    setFormValidationError(null);
    setPendingDuplicateConfirm(false);
    setLocalBookingSyncNotice(noticeText);
  };

  const handleApplyLatestBookingToExisting = (targetExisting?: Quotation) => {
    const baseExisting =
      targetExisting ||
      (isEditing && initialQuotation?.id
        ? ({
            ...currentQuotation,
            id: initialQuotation.id,
          } as Quotation)
        : undefined);

    if (!baseExisting) return;

    const latestSource =
      latestBookingPrefill && hasSyncableBookingContent(latestBookingPrefill)
        ? buildBookingPrefillQuotation(latestBookingPrefill)
        : currentQuotation;

    const merged = mergeLatestBookingIntoExistingQuotation(
      baseExisting,
      latestSource,
      latestBookingPrefill
    );

    const noticeMsg = `อัปเดตข้อมูลจากการจองล่าสุดลงในใบเสนอราคาเดิม ${merged.quoteNumber} แบบ Local แล้ว (ยังไม่บันทึกทับ — กด "บันทึกการแก้ไข" เพื่อยืนยันและอัปเดตไฟล์)`;

    if (!isEditing && onOpenExistingQuotation) {
      try {
        sessionStorage.setItem('kx_just_merged_booking_quote', merged.id);
      } catch {}
      onOpenExistingQuotation(merged);
      return;
    }

    applyMergedQuotationInPlace(merged, noticeMsg);
  };

  const commitSaveQuotation = async () => {
    if (isSavingQuotation) return;
    const cleanQuoteNumber = quoteNumber.trim();
    const cleanedItems = deduplicateFoodItems(currentQuotation.items || []);
    const saveTimestampIso = new Date().toISOString();
    let quotationToSave: Quotation = {
      ...currentQuotation,
      items: cleanedItems,
      totalAmount: computeItemsTotalAmount(cleanedItems),
      quoteNumber: cleanQuoteNumber,
      updatedAt: saveTimestampIso,
    };
    setQuoteNumber(cleanQuoteNumber);
    setFormValidationError(null);
    setPendingDuplicateConfirm(false);
    setIsSavingQuotation(true);
    setSaveProgressText('กำลังสร้างไฟล์เอกสาร PDF...');

    try {
      // Mount temporary off-screen capture container so PDF Base64 renders the latest edited state accurately
      setPdfCaptureQuotation(quotationToSave);
      if (typeof document !== 'undefined' && 'fonts' in document) {
        try {
          await (document as unknown as { fonts?: { ready?: Promise<unknown> } }).fonts?.ready;
        } catch {
          // ignore font wait errors
        }
      }
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            setTimeout(() => resolve(), 150);
          });
        });
      });

      const pdfResult = await generateQuotationPdfBase64({
        quotationElementId: 'editor-export-page-quotation',
        annexElementId: 'editor-export-page-annex',
        selection: 'both',
        quoteNumber: cleanQuoteNumber,
        customerName: quotationToSave.customer?.name || '',
        issueDate: quotationToSave.issueDate,
        eventDate: quotationToSave.eventDate,
        usageDate: quotationToSave.usageDate,
        items: quotationToSave.items,
        onProgress: (msg) => setSaveProgressText(msg),
      });

      // Immediately unmount off-screen capture container after rasterizing
      setPdfCaptureQuotation(null);

      setSaveProgressText('กำลังอัปโหลดไฟล์ PDF ไปยัง Google Drive...');
      const bookingCodeForDrive = (
        quotationToSave.bookingCode ||
        quotationToSave.confirmationNumber ||
        quotationToSave.bookingId ||
        ''
      ).trim();

      const uploadRes = await uploadQuotationPdfToDrive({
        fileName: pdfResult.fileName,
        mimeType: 'application/pdf',
        base64Data: pdfResult.base64Data,
        bookingCode: bookingCodeForDrive,
        quotationNumber: cleanQuoteNumber,
        fileId: quotationToSave.fileId,
      });

      if (uploadRes.success && uploadRes.url) {
        const fileUpdatedIso = new Date().toISOString();
        quotationToSave = {
          ...quotationToSave,
          fileId: uploadRes.fileId || quotationToSave.fileId,
          driveUrl: uploadRes.url,
          fileUrl: uploadRes.url,
          pdfUrl: uploadRes.url,
          fileName: pdfResult.fileName,
          fileUpdatedAt: fileUpdatedIso,
          updatedAt: fileUpdatedIso,
        };
      } else {
        console.warn('Google Drive upload notice (non-blocking):', uploadRes.error);
        quotationToSave = {
          ...quotationToSave,
          fileName: pdfResult.fileName,
        };
      }
    } catch (pdfErr) {
      console.warn('PDF generation / Drive upload notice (non-blocking):', pdfErr);
    } finally {
      setPdfCaptureQuotation(null);
    }

    setSaveProgressText('กำลังบันทึกข้อมูลใบเสนอราคา...');
    // Permanently save latest signature & signer defaults (localStorage + Cloud Firestore)
    try {
      saveRoleStaffSignature('preparedBy', preparedBy, preparedBySignatureUrl);
      saveRoleStaffSignature('approvedBy', approvedBy, approvedBySignatureUrl);
      saveRoleStaffSignature('authorizedSignature', authorizedName, authorizedSignatureUrl);
      saveSignatureDefaults(buildCurrentSignatureDefaultsPayload(), {
        syncCloud: true,
        immediateCloud: true,
      });
      await flushSignatureDefaultsToFirestore();
    } catch (err) {
      console.warn('Signature defaults persist notice:', err);
    }
    // Save to customer preference & item pricing memory
    try {
      saveCustomerQuotationMemory(quotationToSave);
    } catch (err) {
      console.warn('Memory save error:', err);
    }
    // Persist customer code & details into KX customer database
    try {
      if (quotationToSave.customer.customerCode?.trim() || quotationToSave.customer.name?.trim()) {
        upsertCustomerRecord({
          customerCode: quotationToSave.customer.customerCode?.trim(),
          name: quotationToSave.customer.name?.trim(),
          taxId: quotationToSave.customer.taxId?.trim(),
          address: quotationToSave.customer.address?.trim(),
          contactPerson: quotationToSave.customer.contactPerson?.trim(),
          mobile: quotationToSave.customer.mobile?.trim(),
          phone: quotationToSave.customer.phone?.trim(),
          email: quotationToSave.customer.email?.trim(),
          department:
            quotationToSave.customer.department ||
            (paymentTermType === 'GOVERNMENT_30_DAYS' ? 'ราชการ' : 'เอกชน'),
          discountRate: customerDiscountRate,
          source:
            quotationToSave.bookingId || quotationToSave.confirmationNumber
              ? 'LINE OA KX / ใบเสนอราคา'
              : 'บันทึกจากใบเสนอราคา',
        });
      }
    } catch (err) {
      console.warn('Customer DB upsert notice:', err);
    }

    try {
      await onSave(quotationToSave);
    } finally {
      setIsSavingQuotation(false);
      setSaveProgressText('');
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingQuotation) return;
    if (!quoteNumber.trim()) {
      setFormValidationError('กรุณาระบุเลขที่ใบเสนอราคา (หรือกดปุ่ม "รันเลขอัตโนมัติ")');
      setCollapsedSections((prev) => ({ ...prev, metaInfo: false }));
      return;
    }
    if (!customerName.trim()) {
      setFormValidationError('กรุณากรอกชื่อลูกค้าหรือชื่อบริษัทก่อนบันทึกใบเสนอราคา');
      setCollapsedSections((prev) => ({ ...prev, customerInfo: false }));
      return;
    }
    if (availability.isDuplicate && !pendingDuplicateConfirm) {
      setPendingDuplicateConfirm(true);
      setFormValidationError(
        `เลขที่ใบเสนอราคา "${quoteNumber.trim()}" ซ้ำกับเอกสาร "${availability.duplicateWith?.jobTitle || ''}" (${availability.duplicateWith?.customer.name || ''}) แนะนำให้กด "รันเลขอัตโนมัติ" หรือกดยืนยันบันทึกซ้ำ`
      );
      return;
    }
    void commitSaveQuotation();
  };

  return (
    <div className="space-y-4">
      {/* Top action bar */}
      <div className="bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="p-2.5 text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa] rounded-lg transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-[#000000]">
              {isEditing ? `แก้ไขใบเสนอราคา ${quoteNumber}` : 'สร้างใบเสนอราคาใหม่ (KX Quotation)'}
            </h2>
            <p className="text-[13px] text-[#31393b]">
              กรอกข้อมูลรายการ ค่าห้องประชุม และอุปกรณ์เสริมตามมาตรฐานอาคาร KX
            </p>
          </div>
        </div>

        {/* Language & View Toggles & Actions */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Language Switcher: Thai / English */}
          <div className="bg-[#f8f9fa] p-1 rounded-lg flex items-center text-[13px] font-semibold border border-[#999ca3]/35">
            <button
              type="button"
              disabled={isTranslating}
              onClick={() => handleSwitchLanguage('th')}
              className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                docLanguage === 'th'
                  ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40'
                  : 'text-[#31393b] hover:text-[#000000]'
              }`}
              title="สลับเป็นภาษาไทย"
            >
              <span>🇹🇭</span>
              <span>ภาษาไทย</span>
            </button>
            <button
              type="button"
              disabled={isTranslating}
              onClick={() => handleSwitchLanguage('en')}
              className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                docLanguage === 'en'
                  ? 'bg-[#31393b] shadow-xs text-[#ffffff] font-bold'
                  : 'text-[#31393b] hover:text-[#000000]'
              }`}
              title="สลับเป็นภาษาอังกฤษ (ระบบจะแปลข้อมูลทั้งหมดให้อัตโนมัติ)"
            >
              <span>🇺🇸</span>
              <span>EN</span>
              {isTranslating && (
                <span className="w-2.5 h-2.5 border-2 border-current border-t-transparent rounded-full animate-spin ml-0.5" />
              )}
            </button>
          </div>

          {/* View Toggle */}
          <div className="bg-[#f8f9fa] p-1 rounded-lg flex items-center text-[13px] font-medium border border-[#999ca3]/35">
            <button
              type="button"
              onClick={() => setViewMode('form')}
              className={`px-3 py-1.5 rounded-md transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'form' ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40' : 'text-[#31393b] hover:text-[#000000]'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5 inline mr-1.5 text-[#e16236]" />
              แบบฟอร์ม
            </button>
            <button
              type="button"
              onClick={() => setViewMode('preview')}
              className={`px-3 py-1.5 rounded-md transition-all cursor-pointer whitespace-nowrap ${
                viewMode === 'preview' ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40' : 'text-[#31393b] hover:text-[#000000]'
              }`}
            >
              <Eye className="w-3.5 h-3.5 inline mr-1.5 text-[#e16236]" />
              ตัวอย่างเอกสาร
            </button>
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`px-3 py-1.5 rounded-md transition-all hidden md:flex items-center cursor-pointer whitespace-nowrap ${
                viewMode === 'split' ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40' : 'text-[#31393b] hover:text-[#000000]'
              }`}
            >
              สองหน้าจอ
            </button>
          </div>

          <button
            type="button"
            onClick={handleFormSubmit}
            disabled={isSavingQuotation}
            className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-60 text-[#ffffff] rounded-lg text-sm font-bold shadow-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {isSavingQuotation ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{saveProgressText || 'กำลังบันทึก...'}</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>{isEditing ? 'บันทึกการแก้ไข' : 'บันทึกใบเสนอราคา'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Booking Prefill Integration Banner */}
      {(initialQuotation?.bookingId ||
        initialQuotation?.bookingCode ||
        initialQuotation?.confirmationNumber) && (() => {
        const linkSource = existingBookingQuotation || initialQuotation;
        const bookingShortUrl = sanitizeShortQuotationUrl(linkSource?.documentUrl, {
          id: linkSource?.id,
          bookingId: linkSource?.bookingId,
          bookingCode: linkSource?.bookingCode,
          confirmationNumber: linkSource?.confirmationNumber,
          quoteNumber: linkSource?.quoteNumber || (isEditing ? quoteNumber : undefined),
        });
        const versionedBookingShortUrl =
          appendCacheBuster(
            bookingShortUrl,
            linkSource?.updatedAt || linkSource?.fileUpdatedAt || linkSource?.issuedAt
          ) || bookingShortUrl;
        const bookingDriveUrl = getVersionedDriveUrl(linkSource);
        return (
          <div className="bg-[#ffffff] border border-[#999ca3]/40 border-l-4 border-l-[#e16236] text-[#000000] px-4 py-3.5 rounded-xl text-[13px] flex flex-col gap-2.5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-lg bg-[#e16236] text-[#ffffff] flex items-center justify-center shrink-0">
                  <BookmarkCheck className="w-4 h-4" />
                </div>
                <div>
                  <div className="font-bold text-[#000000] flex flex-wrap items-center gap-2">
                    <span>เติมข้อมูลอัตโนมัติจากรายการจอง (LINE OA KX)</span>
                    {initialQuotation.bookingId && (
                      <span className="font-mono text-[13px] bg-[#f8f9fa] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                        Booking ID: {initialQuotation.bookingId}
                      </span>
                    )}
                    {initialQuotation.bookingCode && (
                      <span className="font-mono text-[13px] bg-[#f8f9fa] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                        Booking Code: {initialQuotation.bookingCode}
                      </span>
                    )}
                    {initialQuotation.confirmationNumber && (
                      <span className="font-mono text-[13px] bg-[#f8f9fa] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                        Confirm: {initialQuotation.confirmationNumber}
                      </span>
                    )}
                  </div>
                  <div className="text-[13px] text-[#31393b] flex flex-wrap items-center gap-x-3 gap-y-0.5 mt-0.5">
                    {(bookingRoomNameState || initialQuotation.bookingRoomName) && (
                      <span>ห้อง: <strong className="text-[#000000]">{bookingRoomNameState || initialQuotation.bookingRoomName}</strong></span>
                    )}
                    {(formData.pax || initialQuotation.attendees) && (
                      <span>ผู้เข้าร่วม: <strong className="text-[#000000]">{formData.pax || initialQuotation.attendees} ท่าน</strong></span>
                    )}
                    {(bookingNotesState || initialQuotation.bookingNotes) && (
                      <span>หมายเหตุ: <strong className="text-[#000000]">{bookingNotesState || initialQuotation.bookingNotes}</strong></span>
                    )}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isEditing && hasSyncableLatestBooking && (
                  <button
                    type="button"
                    onClick={() => handleApplyLatestBookingToExisting()}
                    className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-lg text-[13px] flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    title="ดึงวันที่ เวลา ห้อง ชื่องาน จำนวนผู้เข้าร่วม และราคาจากการจองล่าสุดมาอัปเดตลงฟอร์มทันทีแบบ Local"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>อัปเดตข้อมูลจากการจองล่าสุด</span>
                  </button>
                )}
                <span className="text-[13px] font-semibold text-[#e16236] bg-[#e16236]/10 px-2.5 py-1 rounded-lg border border-[#e16236]/30">
                  บันทึกแล้วจะเชื่อมโยงกลับไปที่ LINE OA KX อัตโนมัติ
                </span>
              </div>
            </div>

            {localBookingSyncNotice && (
              <div className="bg-emerald-50 border border-emerald-300 text-emerald-950 px-3 py-2.5 rounded-lg flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="font-medium">{localBookingSyncNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setLocalBookingSyncNotice(null)}
                  className="text-emerald-800 hover:text-emerald-950 p-1 rounded cursor-pointer"
                  aria-label="ปิดการแจ้งเตือน"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {existingBookingQuotation && (
              <div className="bg-[#e16236]/5 border border-[#e16236]/35 text-[#000000] px-3 py-2.5 rounded-lg flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#e16236] shrink-0" />
                  <span>
                    พบใบเสนอราคาที่เคยออกไว้แล้วสำหรับ Booking นี้: <strong className="font-mono">{existingBookingQuotation.quoteNumber}</strong> ({existingBookingQuotation.customer.name})
                  </span>
                </div>
                {onOpenExistingQuotation && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleApplyLatestBookingToExisting(existingBookingQuotation)}
                      className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-md text-[13px] flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>อัปเดตข้อมูลจากการจองล่าสุด</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyLatestBookingToExisting(existingBookingQuotation)}
                      className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] font-bold rounded-md text-[13px] cursor-pointer"
                    >
                      เปิดดู / แก้ไขใบเสนอราคาเดิม
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="bg-[#f8f9fa] border border-[#999ca3]/35 rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
              <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                <Link2 className="w-4 h-4 text-[#31393b] shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0 flex-1">
                  <span className="text-[13px] font-semibold text-[#31393b] mr-1.5">
                    ลิงก์ที่เชื่อมกับใบเสนอราคานี้:
                  </span>
                  <span className="font-mono text-[13px] text-[#000000] break-all select-all">
                    {bookingShortUrl}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(versionedBookingShortUrl);
                      setCopiedLinkedUrl(true);
                      setTimeout(() => setCopiedLinkedUrl(false), 2000);
                    } catch {
                      // ignore clipboard error
                    }
                  }}
                  className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/45 rounded-md text-[13px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  {copiedLinkedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#e16236]" />
                      <span>คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>คัดลอกลิงก์</span>
                    </>
                  )}
                </button>
                <a
                  href={versionedBookingShortUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-md text-[13px] font-bold flex items-center gap-1 no-underline whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>เปิดดูใบเสนอราคา</span>
                </a>
                {bookingDriveUrl && (
                  <a
                    href={bookingDriveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-md text-[13px] font-bold flex items-center gap-1 no-underline whitespace-nowrap"
                    title="เปิดไฟล์ PDF จาก Google Drive โดยตรง"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>เปิด PDF (Google Drive)</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Linked Quotation URL Banner when editing an existing standalone quotation */}
      {isEditing &&
        initialQuotation?.id &&
        !initialQuotation?.bookingId &&
        !initialQuotation?.bookingCode &&
        !initialQuotation?.confirmationNumber && (() => {
          const standaloneShortUrl = sanitizeShortQuotationUrl(initialQuotation.documentUrl, {
            id: initialQuotation.id,
            quoteNumber: quoteNumber || initialQuotation.quoteNumber,
          });
          const versionedStandaloneShortUrl =
            appendCacheBuster(
              standaloneShortUrl,
              initialQuotation.updatedAt ||
                initialQuotation.fileUpdatedAt ||
                initialQuotation.issuedAt
            ) || standaloneShortUrl;
          const standaloneDriveUrl = getVersionedDriveUrl(initialQuotation);
          return (
            <div className="bg-[#ffffff] border border-[#999ca3]/40 text-[#000000] px-4 py-3 rounded-xl text-[13px] flex flex-col sm:flex-row sm:items-center gap-2.5 shadow-2xs">
              <div className="flex items-start sm:items-center gap-2 min-w-0 flex-1">
                <Link2 className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5 sm:mt-0" />
                <div className="min-w-0 flex-1">
                  <span className="text-[13px] font-semibold text-[#31393b] mr-1.5">
                    ลิงก์ที่เชื่อมกับใบเสนอราคานี้:
                  </span>
                  <span className="font-mono text-[13px] text-[#000000] break-all select-all">
                    {standaloneShortUrl}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(versionedStandaloneShortUrl);
                      setCopiedLinkedUrl(true);
                      setTimeout(() => setCopiedLinkedUrl(false), 2000);
                    } catch {
                      // ignore clipboard error
                    }
                  }}
                  className="px-3 py-1.5 bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/45 rounded-md text-[13px] font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  {copiedLinkedUrl ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#e16236]" />
                      <span>คัดลอกแล้ว</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>คัดลอกลิงก์</span>
                    </>
                  )}
                </button>
                <a
                  href={versionedStandaloneShortUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-md text-[13px] font-bold flex items-center gap-1 no-underline whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>เปิดดูใบเสนอราคา</span>
                </a>
                {standaloneDriveUrl && (
                  <a
                    href={standaloneDriveUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-md text-[13px] font-bold flex items-center gap-1 no-underline whitespace-nowrap"
                    title="เปิดไฟล์ PDF จาก Google Drive โดยตรง"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>เปิด PDF (Google Drive)</span>
                  </a>
                )}
              </div>
            </div>
          );
        })()}

      {/* Inline Validation / Duplicate Number Banner */}
      {formValidationError && (
        <div className="bg-[#e16236]/5 border border-[#e16236]/50 text-[#000000] px-4 py-3 rounded-xl text-[13px] flex flex-wrap items-center justify-between gap-2 shadow-2xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-[#e16236] shrink-0" />
            <span className="font-semibold">{formValidationError}</span>
          </div>
          <div className="flex items-center gap-2">
            {pendingDuplicateConfirm && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    handleAutoGenerateNumber();
                    setHasManuallyEditedQuoteNumber(false);
                    setPendingDuplicateConfirm(false);
                    setFormValidationError(null);
                  }}
                  className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] font-bold rounded-md text-[13px] cursor-pointer"
                >
                  รันเลขอัตโนมัติใหม่
                </button>
                <button
                  type="button"
                  onClick={commitSaveQuotation}
                  className="px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-md text-[13px] cursor-pointer"
                >
                  ยืนยันใช้เลขนี้และบันทึก
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setFormValidationError(null);
                setPendingDuplicateConfirm(false);
              }}
              className="p-1 text-[#31393b] hover:text-[#000000] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Translation Status Notification / Feedback Banner */}
      {translationStatusMsg && (
        <div className="bg-[#f8f9fa] border border-[#999ca3]/40 text-[#000000] px-4 py-3 rounded-xl text-[13px] flex items-center justify-between shadow-2xs animate-fade-in">
          <div className="flex items-center gap-2">
            {isTranslating ? (
              <span className="w-4 h-4 border-2 border-[#e16236] border-t-transparent rounded-full animate-spin" />
            ) : (
              <span>✨</span>
            )}
            <span className="font-medium">{translationStatusMsg}</span>
          </div>
          <span className="text-[13px] text-[#e16236] font-mono font-semibold">
            {docLanguage === 'en' ? '🇬🇧 English Mode' : '🇹🇭 โหมดภาษาไทย'}
          </span>
        </div>
      )}

      {/* Editor Content Area */}
      <div className={`grid gap-6 ${viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}>
        {/* Form Column */}
        {(viewMode === 'form' || viewMode === 'split') && (
          <form
            onSubmit={handleFormSubmit}
            className={
              formDensity === 'compact'
                ? 'space-y-4 text-xs'
                : formDensity === 'spacious'
                ? 'space-y-6 text-[15px]'
                : 'space-y-5 text-sm'
            }
          >
            {/* Quick Global Action Toolbar: Expand / Collapse All Sections & Density */}
            <div className="bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-[#31393b] text-[#ffffff] flex items-center justify-center shadow-xs">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-[#000000]">จัดการแบบฟอร์ม (Form Sections)</span>
                      <span className="text-[13px] text-[#31393b] bg-[#f8f9fa] px-2.5 py-0.5 rounded-full font-mono font-semibold border border-[#999ca3]/35">
                        {Object.values(collapsedSections).filter((c) => !c).length}/7 ส่วนเปิดอยู่
                      </span>
                    </div>
                    <p className="text-[13px] text-[#31393b]">ปรับขนาดย่อ/ขยาย และความหนาแน่นของแบบฟอร์มตามต้องการ</p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Density / Size Selector */}
                  <div className="flex items-center gap-1 bg-[#f8f9fa] p-1 rounded-lg border border-[#999ca3]/35 text-[13px]">
                    <span className="text-[13px] font-semibold text-[#31393b] px-1.5 flex items-center gap-1">
                      <Sliders className="w-3.5 h-3.5 text-[#999ca3]" />
                      ขนาดส่วน:
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSetFormDensity('compact')}
                      className={`px-2.5 py-1 rounded text-[13px] font-medium transition-all cursor-pointer ${
                        formDensity === 'compact'
                          ? 'bg-[#ffffff] text-[#000000] shadow-xs font-bold border border-[#999ca3]/40'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                      title="ขนาดกะทัดรัด (ประหยัดพื้นที่หน้าจอ)"
                    >
                      🗜️ กะทัดรัด
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetFormDensity('standard')}
                      className={`px-2.5 py-1 rounded text-[13px] font-medium transition-all cursor-pointer ${
                        formDensity === 'standard'
                          ? 'bg-[#ffffff] text-[#000000] shadow-xs font-bold border border-[#999ca3]/40'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                      title="ขนาดมาตรฐาน"
                    >
                      📄 ปกติ
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetFormDensity('spacious')}
                      className={`px-2.5 py-1 rounded text-[13px] font-medium transition-all cursor-pointer ${
                        formDensity === 'spacious'
                          ? 'bg-[#ffffff] text-[#000000] shadow-xs font-bold border border-[#999ca3]/40'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                      title="ขนาดสบายตา (ตัวหนังสือและช่องกรอกใหญ่ขึ้น)"
                    >
                      📐 สบายตา
                    </button>
                  </div>

                  {/* Expand / Collapse Controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={expandAllSections}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[13px] font-semibold text-[#31393b] bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded-lg transition-colors shadow-2xs active:scale-95 cursor-pointer"
                      title="กางออกและแสดงเนื้อหาทุกส่วนในแบบฟอร์ม"
                    >
                      <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                      <span>กางทั้งหมด</span>
                    </button>
                    <button
                      type="button"
                      onClick={collapseAllSections}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[13px] font-semibold text-[#31393b] bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded-lg transition-colors shadow-2xs active:scale-95 cursor-pointer"
                      title="พับเก็บเนื้อหาทุกส่วนเพื่อให้หน้าจอกระชับ"
                    >
                      <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                      <span>พับทั้งหมด</span>
                    </button>
                    <button
                      type="button"
                      onClick={expandEssentialSections}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[13px] font-semibold text-[#31393b] bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded-lg transition-colors shadow-2xs active:scale-95 cursor-pointer"
                      title="เปิดเฉพาะส่วนข้อมูลงาน ลูกค้า ห้อง และรายการสินค้า"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                      <span>เฉพาะส่วนหลัก</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Jump / Toggle Section Chips */}
              <div className="pt-2.5 border-t border-[#999ca3]/25 flex flex-wrap items-center gap-1.5">
                <span className="text-[13px] font-semibold text-[#31393b] mr-1">ทางลัดส่วน:</span>
                {[
                  { key: 'headerBranding', num: '1', label: 'หัวกระดาษ & บริษัท' },
                  { key: 'layoutPrint', num: '2', label: 'จัดหน้า A4' },
                  { key: 'metaInfo', num: '3', label: 'ข้อมูลเอกสาร' },
                  { key: 'customerInfo', num: '4', label: 'ข้อมูลลูกค้า' },
                  { key: 'roomCalculator', num: '5', label: 'คำนวณห้อง' },
                  { key: 'itemsTable', num: '6', label: 'รายการสินค้า' },
                  { key: 'paymentSignatures', num: '7', label: 'เงื่อนไข & ลายเซ็น' },
                ].map((s) => {
                  const isOpen = !collapsedSections[s.key];
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => toggleSection(s.key)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[13px] font-medium transition-all cursor-pointer ${
                        isOpen
                          ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-semibold'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:bg-[#ffffff] border border-[#999ca3]/35'
                      }`}
                      title={`${isOpen ? 'คลิกเพื่อพับเก็บส่วนนี้' : 'คลิกเพื่อกางออกส่วนนี้'}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${isOpen ? 'bg-[#e16236]' : 'bg-[#999ca3]/60'}`} />
                      <span>{s.num}. {s.label}</span>
                      {isOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-[#999ca3]" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-[#999ca3]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 1. จัดการส่วนหัวกระดาษและข้อมูลบริษัท (Header, Branding & Company Info) */}
            <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
              <div
                onClick={() => toggleSection('headerBranding')}
                className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
                  <h3 className="text-[15px] font-bold text-[#000000]">
                    1. จัดการส่วนหัวกระดาษและข้อมูลบริษัท (Header & Company Controls)
                  </h3>
                  <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/35 px-1.5 py-0.5 rounded font-medium">
                    💾 บันทึกอัตโนมัติ
                  </span>
                  {collapsedSections.headerBranding && (
                    <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                      ย่ออยู่
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  {(logoUrl ||
                    headerTitle !== 'ใบเสนอราคา' ||
                    headerSubtitle !== 'QUOTATION' ||
                    companyName !== 'Knowledge Xchange' ||
                    companyTaxId !== '099-4-000-16009-7' ||
                    companyAddress !== '110/1 อาคารเคเอกซ์ ถนนกรุงธนบุรี\nแขวงบางลำภูล่าง เขตคลองสาน\nกทม. 10600' ||
                    companyWebsite !== 'www.kxinnovation.com' ||
                    companyPhone !== '02-470-7906, 02-470-7907' ||
                    layoutSettings.headerFontFamily !== 'Trirong' ||
                    layoutSettings.headerTitleFontSize !== 16 ||
                    layoutSettings.headerSubtitleFontSize !== 11 ||
                    (layoutSettings.headerCompanyFontSize && layoutSettings.headerCompanyFontSize !== 11) ||
                    layoutSettings.logoHeight !== 56 ||
                    layoutSettings.logoAlign !== 'left' ||
                    layoutSettings.headerOffsetX !== 0 ||
                    layoutSettings.headerOffsetY !== 0 ||
                    layoutSettings.showLogo === false ||
                    layoutSettings.showHeaderCompanyInfo === false) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveLogo();
                        setHeaderTitle('ใบเสนอราคา');
                        setHeaderSubtitle('QUOTATION');
                        setCompanyName('Knowledge Xchange');
                        setCompanyTaxId('099-4-000-16009-7');
                        setCompanyAddress('110/1 อาคารเคเอกซ์ ถนนกรุงธนบุรี\nแขวงบางลำภูล่าง เขตคลองสาน\nกทม. 10600');
                        setCompanyWebsite('www.kxinnovation.com');
                        setCompanyPhone('02-470-7906, 02-470-7907');
                        updateLayout({
                          headerFontFamily: 'Trirong',
                          headerTitleFontSize: 16,
                          headerSubtitleFontSize: 11,
                          headerCompanyFontSize: 11,
                          logoHeight: 56,
                          logoAlign: 'left',
                          headerOffsetX: 0,
                          headerOffsetY: 0,
                          headerPaddingTop: 0,
                          headerPaddingBottom: 0,
                          headerMarginBottom: 12,
                          showLogo: true,
                          showHeaderCompanyInfo: true,
                        });
                      }}
                      className="text-xs text-[#31393b] hover:text-[#e16236] font-medium underline cursor-pointer"
                    >
                      รีเซ็ตค่าเริ่มต้น
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection('headerBranding');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors cursor-pointer"
                    title={collapsedSections.headerBranding ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
                  >
                    {collapsedSections.headerBranding ? (
                      <>
                        <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>กางออก</span>
                      </>
                    ) : (
                      <>
                        <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>พับย่อ</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsed Summary Ribbon */}
              {collapsedSections.headerBranding && (
                <div
                  onClick={() => toggleSection('headerBranding')}
                  className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#000000]">🏢 {companyName || 'Knowledge Xchange'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>หัวเรื่อง: {headerTitle} ({headerSubtitle})</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>{logoUrl ? '🖼️ ใช้โลโก้อัปโหลด' : '🖼️ โลโก้ KX'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>ฟอนต์ {layoutSettings.headerFontFamily || 'Trirong'}</span>
                  </div>
                  <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                    <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายแก้ไข
                  </span>
                </div>
              )}

              {!collapsedSections.headerBranding && (
                <div className="p-5 pt-4 space-y-4">

              {/* Toggle Switches for Header Visibility */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-[#f8f9fa] p-2.5 rounded-lg border border-[#999ca3]/35">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={layoutSettings.showLogo !== false}
                    onChange={(e) => updateLayout({ showLogo: e.target.checked })}
                    className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-[#000000]">🖼️ แสดงโลโก้ & หัวเรื่อง (Show Logo & Title)</span>
                    <p className="text-xs text-[#999ca3]">แสดงภาพโลโก้และข้อความชื่อเอกสารด้านซ้าย/กึ่งกลาง</p>
                  </div>
                </label>

                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={layoutSettings.showHeaderCompanyInfo !== false}
                    onChange={(e) => updateLayout({ showHeaderCompanyInfo: e.target.checked })}
                    className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-[#000000]">🏢 แสดงข้อมูลบริษัท & ที่อยู่ (Show Company Info)</span>
                    <p className="text-xs text-[#999ca3]">แสดงชื่อบริษัท, เลขผู้เสียภาษี, เว็บไซต์, ที่อยู่ และเบอร์โทร</p>
                  </div>
                </label>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
                {/* Left Column: Logo Upload, Logo Size Slider, Alignment & Offsets (5 cols) */}
                <div className="lg:col-span-5 space-y-3.5 bg-[#f8f9fa] p-3.5 rounded-xl border border-[#999ca3]/35">
                  <div className="flex items-center justify-between">
                    <label className="font-semibold text-[#000000] flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-[#e16236]" />
                      <span>รูปภาพโลโก้หัวกระดาษ</span>
                    </label>
                    {logoUrl ? (
                      <span className="text-xs text-[#e16236] bg-[#e16236]/10 px-1.5 py-0.5 rounded border border-[#e16236]/30 font-semibold">
                        ใช้รูปที่อัปโหลด
                      </span>
                    ) : (
                      <span className="text-xs text-[#31393b] bg-[#ffffff] px-1.5 py-0.5 rounded border border-[#999ca3]/35 font-medium">
                        ใช้โลโก้ KX ดั้งเดิม
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="w-24 h-18 rounded-lg border-2 border-dashed border-[#999ca3]/50 bg-[#ffffff] flex items-center justify-center overflow-hidden p-1 shrink-0 relative group shadow-2xs">
                      {logoUrl ? (
                        <>
                          <img
                            src={logoUrl}
                            alt="Logo preview"
                            className="max-h-full max-w-full object-contain"
                          />
                          <button
                            type="button"
                            onClick={handleRemoveLogo}
                            className="absolute -top-1.5 -right-1.5 bg-[#e16236] text-[#ffffff] rounded-full p-0.5 hover:bg-[#c95128] shadow-xs cursor-pointer"
                            title="ลบโลโก้ที่อัปโหลด"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </>
                      ) : (
                        <div className="text-center">
                          <KXLogo size="sm" />
                          <span className="text-xs text-[#999ca3] block font-medium mt-1">โลโก้ KX</span>
                        </div>
                      )}
                    </div>

                    <div className="flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-md text-xs font-semibold transition-colors shadow-2xs">
                          <Upload className="w-3.5 h-3.5" />
                          <span>{logoUrl ? 'เปลี่ยนรูปโลโก้' : 'อัปโหลดรูปโลโก้'}</span>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleLogoUpload}
                            className="hidden"
                          />
                        </label>
                        {logoUrl && (
                          <button
                            type="button"
                            onClick={handleRemoveLogo}
                            className="px-2.5 py-1.5 text-[#31393b] hover:text-[#e16236] bg-[#ffffff] border border-[#999ca3]/40 rounded-md text-xs transition-colors cursor-pointer"
                          >
                            ใช้โลโก้ KX
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[#999ca3] leading-tight">
                        รองรับ PNG, JPG, SVG (แนะนำไฟล์โปร่งใส ขนาดไม่เกิน 5MB)
                      </p>

                      {/* Direct Image URL input */}
                      <div className="pt-1 flex items-center gap-1.5">
                        <input
                          type="url"
                          value={logoUrlInput}
                          onChange={(e) => setLogoUrlInput(e.target.value)}
                          placeholder="หรือวางลิงก์รูปภาพ URL..."
                          className="flex-1 px-2 py-1 text-xs border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] font-mono placeholder:text-[#999ca3] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (logoUrlInput.trim()) {
                              setLogoUrl(logoUrlInput.trim());
                              setLogoUrlInput('');
                            }
                          }}
                          disabled={!logoUrlInput.trim()}
                          className="px-2 py-1 text-xs bg-[#31393b] hover:bg-[#000000] disabled:opacity-50 text-[#ffffff] rounded font-medium transition-colors shrink-0 cursor-pointer"
                        >
                          ดึงรูปภาพ
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Logo Height Slider & Quick Buttons */}
                  <div className="pt-2 border-t border-[#999ca3]/25 space-y-1.5">
                    <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold">
                      <span className="flex items-center gap-1">
                        <Maximize2 className="w-3 h-3 text-[#999ca3]" />
                        <span>ขนาดความสูงโลโก้ (Logo Height):</span>
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateLayout({ logoHeight: Math.max(24, (layoutSettings.logoHeight || 56) - 2) })}
                          className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/45 rounded font-mono text-[#31393b] cursor-pointer"
                          title="ลดขนาด 2px"
                        >
                          -2
                        </button>
                        <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs">
                          {layoutSettings.logoHeight || 56}px
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ logoHeight: Math.min(140, (layoutSettings.logoHeight || 56) + 2) })}
                          className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/45 rounded font-mono text-[#31393b] cursor-pointer"
                          title="เพิ่มขนาด 2px"
                        >
                          +2
                        </button>
                      </div>
                    </div>
                    <input
                      type="range"
                      min="24"
                      max="140"
                      value={layoutSettings.logoHeight || 56}
                      onChange={(e) => updateLayout({ logoHeight: Number(e.target.value) })}
                      className="w-full accent-[#e16236] cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-1">
                      {[36, 48, 56, 64, 80, 100, 120].map((size) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => updateLayout({ logoHeight: size })}
                          className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                            (layoutSettings.logoHeight || 56) === size
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:bg-[#f8f9fa]'
                          }`}
                        >
                          {size}px
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Logo Max Width Slider (ความกว้างสูงสุด) */}
                  <div className="pt-2 border-t border-[#999ca3]/25 space-y-1.5">
                    <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold">
                      <span>ความกว้างสูงสุดของรูป (Logo Max Width):</span>
                      <span className="font-mono font-bold text-[#000000] bg-[#ffffff] border border-[#999ca3]/35 px-1.5 py-0.5 rounded text-xs">
                        {layoutSettings.logoMaxWidth ? `${layoutSettings.logoMaxWidth}px` : 'อัตโนมัติ (Auto)'}
                      </span>
                    </div>
                    <input
                      type="range"
                      min="80"
                      max="380"
                      value={layoutSettings.logoMaxWidth || 200}
                      onChange={(e) => updateLayout({ logoMaxWidth: Number(e.target.value) })}
                      className="w-full accent-[#e16236] cursor-pointer h-1.5"
                    />
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => updateLayout({ logoMaxWidth: undefined })}
                        className={`px-1.5 py-0.5 text-xs rounded border transition-colors cursor-pointer ${
                          !layoutSettings.logoMaxWidth
                            ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                            : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:bg-[#f8f9fa]'
                        }`}
                      >
                        Auto
                      </button>
                      {[120, 160, 200, 260, 320].map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => updateLayout({ logoMaxWidth: w })}
                          className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                            layoutSettings.logoMaxWidth === w
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:bg-[#f8f9fa]'
                          }`}
                        >
                          {w}px
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Header Alignment Controls */}
                  <div className="pt-2 border-t border-[#999ca3]/25 space-y-2">
                    <label className="block text-xs font-semibold text-[#31393b]">
                      การจัดวางตำแหน่งหัวกระดาษ (Header Alignment):
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ffffff] border border-[#999ca3]/35 rounded-md">
                      {[
                        { id: 'left', label: 'ชิดซ้าย', icon: AlignLeft },
                        { id: 'center', label: 'กึ่งกลาง', icon: AlignCenter },
                        { id: 'right', label: 'ชิดขวา', icon: AlignRight },
                      ].map((item) => {
                        const Icon = item.icon;
                        const isSel = (layoutSettings.logoAlign || 'left') === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => updateLayout({ logoAlign: item.id as any })}
                            className={`py-1 text-center rounded flex items-center justify-center gap-1 text-xs font-medium transition-all cursor-pointer ${
                              isSel
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa]'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Header Position D-Pad & Offsets */}
                  <div className="pt-2 border-t border-[#999ca3]/25 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#31393b] flex items-center gap-1 text-xs">
                        <Move className="w-3 h-3 text-[#999ca3]" />
                        <span>ปุ่มเลื่อนตำแหน่ง (Position Controls)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateLayout({
                            headerOffsetX: 0,
                            headerOffsetY: 0,
                          })
                        }
                        className="text-xs text-[#31393b] hover:text-[#e16236] underline flex items-center gap-0.5 cursor-pointer"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>รีเซ็ตตำแหน่ง</span>
                      </button>
                    </div>

                    {/* D-Pad Quick Move Buttons */}
                    <div className="p-2 bg-[#ffffff] rounded-lg border border-[#999ca3]/35 flex flex-col items-center gap-1.5 shadow-2xs">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetY: Math.max(-40, (layoutSettings.headerOffsetY || 0) - 5) })}
                          className="px-2 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] rounded border border-[#999ca3]/40 font-mono text-[#31393b] cursor-pointer"
                          title="เลื่อนขึ้น 5px"
                        >
                          ⬆ -5px
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetY: Math.max(-40, (layoutSettings.headerOffsetY || 0) - 1) })}
                          className="p-1.5 bg-[#31393b] text-[#ffffff] hover:bg-[#000000] rounded shadow-2xs cursor-pointer"
                          title="เลื่อนขึ้น 1px"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs text-[#000000] font-mono w-14 text-center font-bold">
                          Y: {layoutSettings.headerOffsetY || 0}px
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetY: Math.min(60, (layoutSettings.headerOffsetY || 0) + 1) })}
                          className="p-1.5 bg-[#31393b] text-[#ffffff] hover:bg-[#000000] rounded shadow-2xs cursor-pointer"
                          title="เลื่อนลง 1px"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetY: Math.min(60, (layoutSettings.headerOffsetY || 0) + 5) })}
                          className="px-2 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] rounded border border-[#999ca3]/40 font-mono text-[#31393b] cursor-pointer"
                          title="เลื่อนลง 5px"
                        >
                          ⬇ +5px
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetX: Math.max(-60, (layoutSettings.headerOffsetX || 0) - 5) })}
                          className="px-2 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] rounded border border-[#999ca3]/40 font-mono text-[#31393b] cursor-pointer"
                          title="เลื่อนซ้าย 5px"
                        >
                          ⬅ -5px
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetX: Math.max(-60, (layoutSettings.headerOffsetX || 0) - 1) })}
                          className="p-1.5 bg-[#31393b] text-[#ffffff] hover:bg-[#000000] rounded shadow-2xs cursor-pointer"
                          title="เลื่อนซ้าย 1px"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <span className="text-xs text-[#000000] font-mono w-14 text-center font-bold">
                          X: {layoutSettings.headerOffsetX || 0}px
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetX: Math.min(60, (layoutSettings.headerOffsetX || 0) + 1) })}
                          className="p-1.5 bg-[#31393b] text-[#ffffff] hover:bg-[#000000] rounded shadow-2xs cursor-pointer"
                          title="เลื่อนขวา 1px"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerOffsetX: Math.min(60, (layoutSettings.headerOffsetX || 0) + 5) })}
                          className="px-2 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] rounded border border-[#999ca3]/40 font-mono text-[#31393b] cursor-pointer"
                          title="เลื่อนขวา 5px"
                        >
                          ➡ +5px
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-0.5">
                          <span>สไลเดอร์แนวนอน (X)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerOffsetX || 0}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min="-60"
                          max="60"
                          value={layoutSettings.headerOffsetX || 0}
                          onChange={(e) => updateLayout({ headerOffsetX: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer h-1.5"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-0.5">
                          <span>สไลเดอร์แนวตั้ง (Y)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerOffsetY || 0}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min="-40"
                          max="60"
                          value={layoutSettings.headerOffsetY || 0}
                          onChange={(e) => updateLayout({ headerOffsetY: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer h-1.5"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Vertical Spacing & Padding Controls */}
                  <div className="pt-2 border-t border-[#999ca3]/25 space-y-2.5 bg-[#ffffff] p-2.5 rounded-lg border border-[#999ca3]/30">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1 text-xs">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#e16236]" />
                        <span>ระยะเว้นบน-ล่าง (Vertical Spacing)</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateLayout({
                            headerPaddingTop: 0,
                            headerPaddingBottom: 0,
                            headerMarginBottom: 12,
                          })
                        }
                        className="text-xs text-[#31393b] hover:text-[#e16236] underline cursor-pointer"
                      >
                        ค่ามาตรฐาน
                      </button>
                    </div>

                    {/* Top Padding */}
                    <div className="space-y-1">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#31393b] font-medium">ระยะเว้นบน (Top Padding)</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerPaddingTop: Math.max(0, (layoutSettings.headerPaddingTop || 0) - 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            -2
                          </button>
                          <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] border border-[#999ca3]/35 px-1.5 py-0.5 rounded text-xs">
                            {layoutSettings.headerPaddingTop || 0}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerPaddingTop: Math.min(50, (layoutSettings.headerPaddingTop || 0) + 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            +2
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="50"
                        value={layoutSettings.headerPaddingTop || 0}
                        onChange={(e) => updateLayout({ headerPaddingTop: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer h-1.5"
                      />
                      <div className="flex items-center justify-between gap-1">
                        {[0, 4, 8, 12, 16, 24].map((pad) => (
                          <button
                            key={pad}
                            type="button"
                            onClick={() => updateLayout({ headerPaddingTop: pad })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (layoutSettings.headerPaddingTop || 0) === pad
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40 hover:bg-[#ffffff]'
                            }`}
                          >
                            {pad}px
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Bottom Padding */}
                    <div className="space-y-1 pt-1 border-t border-[#999ca3]/25">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#31393b] font-medium">ระยะเว้นในล่าง (Bottom Padding)</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerPaddingBottom: Math.max(0, (layoutSettings.headerPaddingBottom || 0) - 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            -2
                          </button>
                          <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] border border-[#999ca3]/35 px-1.5 py-0.5 rounded text-xs">
                            {layoutSettings.headerPaddingBottom || 0}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerPaddingBottom: Math.min(50, (layoutSettings.headerPaddingBottom || 0) + 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            +2
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="50"
                        value={layoutSettings.headerPaddingBottom || 0}
                        onChange={(e) => updateLayout({ headerPaddingBottom: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer h-1.5"
                      />
                      <div className="flex items-center justify-between gap-1">
                        {[0, 4, 8, 12, 16, 24].map((pad) => (
                          <button
                            key={pad}
                            type="button"
                            onClick={() => updateLayout({ headerPaddingBottom: pad })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (layoutSettings.headerPaddingBottom || 0) === pad
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40 hover:bg-[#ffffff]'
                            }`}
                          >
                            {pad}px
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Bottom Margin (Distance to Quote Meta) */}
                    <div className="space-y-1 pt-1 border-t border-[#999ca3]/25">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-[#31393b] font-medium">ระยะห่างด้านล่าง (Bottom Margin)</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerMarginBottom: Math.max(0, (layoutSettings.headerMarginBottom ?? 12) - 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            -2
                          </button>
                          <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] border border-[#999ca3]/35 px-1.5 py-0.5 rounded text-xs">
                            {layoutSettings.headerMarginBottom ?? 12}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerMarginBottom: Math.min(40, (layoutSettings.headerMarginBottom ?? 12) + 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          >
                            +2
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="40"
                        value={layoutSettings.headerMarginBottom ?? 12}
                        onChange={(e) => updateLayout({ headerMarginBottom: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer h-1.5"
                      />
                      <div className="flex items-center justify-between gap-1">
                        {[0, 6, 12, 16, 20, 24].map((margin) => (
                          <button
                            key={margin}
                            type="button"
                            onClick={() => updateLayout({ headerMarginBottom: margin })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (layoutSettings.headerMarginBottom ?? 12) === margin
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40 hover:bg-[#ffffff]'
                            }`}
                          >
                            {margin}px
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Column: Title, Subtitle, Company Info Form & Font Controls (7 cols) */}
                <div className="lg:col-span-7 space-y-4">
                  {/* Font Family Dropdown & Badges for Header */}
                  <div className="p-3 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1.5 text-xs">
                        <Type className="w-3.5 h-3.5 text-[#e16236]" />
                        <span>เลือกฟอนต์หัวกระดาษ (Header Font Family)</span>
                      </label>
                      <span className="text-xs text-[#31393b] bg-[#ffffff] border border-[#999ca3]/35 px-2 py-0.5 rounded font-mono font-medium">
                        {layoutSettings.headerFontFamily || 'Trirong'}
                      </span>
                    </div>

                    {/* Font Dropdown Select */}
                    <div className="relative">
                      <select
                        value={layoutSettings.headerFontFamily || 'Trirong'}
                        onChange={(e) => updateLayout({ headerFontFamily: e.target.value })}
                        className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-xs font-medium text-[#000000] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none shadow-2xs"
                      >
                        <option value="Trirong">🏛️ Trirong (ฟอนต์ทางการ / คลาสสิก มีหัว)</option>
                        <option value="Sarabun">🇹🇭 Sarabun (ฟอนต์สารบรรณ มาตรฐานเอกสารราชการ/องค์กร)</option>
                        <option value="Prompt">🏢 Prompt (ฟอนต์โมเดิร์น ไร้หัว สไตล์โมเดิร์น)</option>
                        <option value="Kanit">🎨 Kanit (ฟอนต์กว้าง ทันสมัย ดีไซน์ยอดนิยม)</option>
                        <option value="Mitr">✨ Mitr (ฟอนต์โค้งมน นุ่มนวล ดูเป็นมิตร)</option>
                        <option value="Chakra Petch">⚡ Chakra Petch (ฟอนต์เหลี่ยม โมเดิร์น เทคโนโลยี)</option>
                        <option value="Bai Jamjuree">🌿 Bai Jamjuree (ฟอนต์อ่านง่าย ทรงพรีเมียม)</option>
                        <option value="IBM Plex Sans Thai">💼 IBM Plex Sans Thai (ฟอนต์ธุรกิจสากล กึ่งทางการ)</option>
                        <option value="Noto Sans Thai">🌐 Noto Sans Thai (ฟอนต์มาตรฐานสากล Google)</option>
                        <option value="system-ui">💻 System UI (ฟอนต์มาตรฐานระบบ Sans-serif)</option>
                      </select>
                    </div>

                    {/* Quick Font Chips */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-0.5">
                      {[
                        { id: 'Trirong', label: '🏛️ Trirong' },
                        { id: 'Sarabun', label: '🇹🇭 Sarabun' },
                        { id: 'Prompt', label: '🏢 Prompt' },
                        { id: 'Kanit', label: '🎨 Kanit' },
                        { id: 'Mitr', label: '✨ Mitr' },
                        { id: 'Chakra Petch', label: '⚡ Chakra Petch' },
                        { id: 'IBM Plex Sans Thai', label: '💼 IBM Plex' },
                        { id: 'system-ui', label: '💻 System UI' },
                      ].map((f) => {
                        const isSelected = (layoutSettings.headerFontFamily || 'Trirong') === f.id;
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => updateLayout({ headerFontFamily: f.id })}
                            className={`py-1 px-2 text-center rounded-md border text-xs font-medium transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold shadow-2xs'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            <span>{f.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Header Title Field with Emoji picker and Presets */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1">
                        <span>ข้อความหัวเรื่อง (Header Title)</span>
                        <span className="text-[#999ca3] font-normal text-xs">(รองรับอีโมจิ & ข้อความอิสระ)</span>
                      </label>
                      <div className="flex items-center gap-1 text-xs">
                        <span className="text-[#999ca3]">ขนาด:</span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerTitleFontSize: Math.max(12, (layoutSettings.headerTitleFontSize || 16) - 1) })}
                          className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          title="ลดขนาด 1px"
                        >
                          -1
                        </button>
                        <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1 py-0.5 rounded text-xs">
                          {layoutSettings.headerTitleFontSize || 16}px
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerTitleFontSize: Math.min(36, (layoutSettings.headerTitleFontSize || 16) + 1) })}
                          className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          title="เพิ่มขนาด 1px"
                        >
                          +1
                        </button>
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        value={headerTitle}
                        onChange={(e) => setHeaderTitle(e.target.value)}
                        className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium text-xs shadow-2xs"
                        placeholder="ใบเสนอราคา หรือพิมพ์ข้อความ / อีโมจิตามต้องการ..."
                      />
                    </div>

                    {/* Quick Emoji shortcuts for Title */}
                    <div className="flex flex-wrap items-center gap-1 pt-0.5">
                      <span className="text-xs text-[#999ca3] mr-0.5 flex items-center gap-0.5">
                        <Smile className="w-3 h-3 text-[#e16236]" /> อีโมจิ:
                      </span>
                      {['🏢', '📄', '📑', '🏷️', '📌', '📋', '🏛️', '🌟', '✨', '💼', '🎓', '🛎️'].map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setHeaderTitle((prev) => (prev ? `${prev} ${emoji}` : emoji))}
                          className="px-1.5 py-0.5 bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/25 rounded text-xs transition-colors cursor-pointer"
                          title={`แทรกอีโมจิ ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>

                    {/* Title Quick Presets & Font Size Slider */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-xs text-[#999ca3] mr-0.5">พรีเซ็ต:</span>
                        {['ใบเสนอราคา', 'ใบเสนอราคา / QUOTATION', 'ใบแจ้งค่าบริการ', 'ข้อเสนอโครงการ'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setHeaderTitle(preset)}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              headerTitle === preset
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-semibold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 ml-auto">
                        <span className="text-xs text-[#999ca3]">สเกล:</span>
                        {[14, 16, 18, 20, 24, 28].map((size) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => updateLayout({ headerTitleFontSize: size })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (layoutSettings.headerTitleFontSize || 16) === size
                                ? 'bg-[#e16236] text-[#ffffff] border-[#e16236] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            {size}px
                          </button>
                        ))}
                      </div>
                    </div>

                    <input
                      type="range"
                      min="12"
                      max="36"
                      value={layoutSettings.headerTitleFontSize || 16}
                      onChange={(e) => updateLayout({ headerTitleFontSize: Number(e.target.value) })}
                      className="w-full accent-[#e16236] cursor-pointer h-1.5"
                    />
                  </div>

                  {/* Header Subtitle Field with Presets and Font Size Slider */}
                  <div className="space-y-1.5 pt-2 border-t border-[#999ca3]/25">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1">
                        <span>หัวเรื่องย่อย (Header Subtitle)</span>
                        <span className="text-[#999ca3] font-normal text-xs">(รองรับอีโมจิ & ข้อความอิสระ)</span>
                      </label>
                      <div className="flex items-center gap-1 text-xs">
                        <span className="text-[#999ca3]">ขนาด:</span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerSubtitleFontSize: Math.max(9, (layoutSettings.headerSubtitleFontSize || 11) - 1) })}
                          className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          title="ลดขนาด 1px"
                        >
                          -1
                        </button>
                        <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1 py-0.5 rounded text-xs">
                          {layoutSettings.headerSubtitleFontSize || 11}px
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ headerSubtitleFontSize: Math.min(24, (layoutSettings.headerSubtitleFontSize || 11) + 1) })}
                          className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono cursor-pointer"
                          title="เพิ่มขนาด 1px"
                        >
                          +1
                        </button>
                      </div>
                    </div>

                    <div className="relative">
                      <input
                        type="text"
                        value={headerSubtitle}
                        onChange={(e) => setHeaderSubtitle(e.target.value)}
                        className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-mono text-xs shadow-2xs"
                        placeholder="QUOTATION"
                      />
                    </div>

                    {/* Subtitle Quick Presets & Font Size Slider */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-xs text-[#999ca3] mr-0.5">พรีเซ็ต:</span>
                        {['QUOTATION', 'ESTIMATE', 'OFFICIAL QUOTE', 'PROPOSAL'].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setHeaderSubtitle(preset)}
                            className={`text-xs px-2 py-0.5 rounded border font-mono transition-colors cursor-pointer ${
                              headerSubtitle === preset
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-semibold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 ml-auto">
                        <span className="text-xs text-[#999ca3]">สเกล:</span>
                        {[9, 10, 11, 12, 14, 16].map((size) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => updateLayout({ headerSubtitleFontSize: size })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (layoutSettings.headerSubtitleFontSize || 11) === size
                                ? 'bg-[#e16236] text-[#ffffff] border-[#e16236] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            {size}px
                          </button>
                        ))}
                      </div>
                    </div>

                    <input
                      type="range"
                      min="9"
                      max="24"
                      value={layoutSettings.headerSubtitleFontSize || 11}
                      onChange={(e) => updateLayout({ headerSubtitleFontSize: Number(e.target.value) })}
                      className="w-full accent-[#e16236] cursor-pointer h-1.5"
                    />
                  </div>

                  {/* Company Info Customization Section */}
                  <div className="space-y-3.5 pt-3 bg-[#f8f9fa] p-3.5 rounded-xl border border-[#999ca3]/35">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Building className="w-4 h-4 text-[#e16236]" />
                        <span className="font-bold text-[#000000] text-xs">
                          ข้อมูลบริษัท & รายละเอียดผู้ให้บริการ (Company Info & Tax)
                        </span>
                      </div>
                      <span className="text-xs text-[#999ca3] font-medium">
                        🏢 ปรับแต่งฟอนต์, การจัดวาง และตำแหน่งข้อมูลบริษัท
                      </span>
                    </div>

                    {/* 1. Font Family & Size Controls for Company Info */}
                    <div className="p-2.5 bg-[#ffffff] rounded-lg border border-[#999ca3]/35 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Font Family Dropdown */}
                        <div>
                          <label className="block text-xs font-semibold text-[#31393b] mb-1 flex items-center gap-1">
                            <Type className="w-3.5 h-3.5 text-[#999ca3]" />
                            <span>ฟอนต์ข้อมูลบริษัท (Company Font Family):</span>
                          </label>
                          <select
                            value={layoutSettings.companyFontFamily || layoutSettings.headerFontFamily || 'Trirong'}
                            onChange={(e) => updateLayout({ companyFontFamily: e.target.value })}
                            className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-xs text-[#000000] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none font-medium cursor-pointer"
                          >
                            <option value="Trirong">Trirong (ทางการ / มาตรฐาน)</option>
                            <option value="Sarabun">Sarabun (สารบรรณ สะอาดตา)</option>
                            <option value="Prompt">Prompt (โมเดิร์น สวยงาม)</option>
                            <option value="Kanit">Kanit (ทันสมัย มีพลัง)</option>
                            <option value="Mitr">Mitr (อ่านง่าย เป็นมิตร)</option>
                            <option value="Chakra Petch">Chakra Petch (คมชัด ทันสมัย)</option>
                            <option value="Bai Jamjuree">Bai Jamjuree (เหลี่ยม โมเดิร์น)</option>
                            <option value="IBM Plex Sans Thai">IBM Plex Sans Thai (มาตรฐานองค์กร)</option>
                            <option value="Noto Sans Thai">Noto Sans Thai (สากล เรียบหรู)</option>
                            <option value="system-ui">System Default (ฟอนต์ระบบ)</option>
                          </select>
                        </div>

                        {/* Alignment */}
                        <div>
                          <label className="block text-xs font-semibold text-[#31393b] mb-1 flex items-center gap-1">
                            <AlignLeft className="w-3.5 h-3.5 text-[#999ca3]" />
                            <span>การจัดวางข้อความบริษัท (Company Alignment):</span>
                          </label>
                          <div className="grid grid-cols-4 gap-1 p-0.5 bg-[#f8f9fa] rounded-md border border-[#999ca3]/35">
                            {[
                              { id: 'auto', label: 'Auto (ตามโลโก้)' },
                              { id: 'left', label: 'ชิดซ้าย' },
                              { id: 'center', label: 'กึ่งกลาง' },
                              { id: 'right', label: 'ชิดขวา' },
                            ].map((alignOpt) => (
                              <button
                                key={alignOpt.id}
                                type="button"
                                onClick={() => updateLayout({ companyAlign: alignOpt.id as any })}
                                className={`py-1 text-xs rounded font-medium transition-all cursor-pointer ${
                                  (layoutSettings.companyAlign || 'auto') === alignOpt.id
                                    ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                {alignOpt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Font Size Slider & Increment */}
                      <div className="pt-2 border-t border-[#999ca3]/25 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                          <span className="font-semibold text-[#31393b]">
                            ขนาดฟอนต์ข้อมูลบริษัท: <span className="font-mono font-bold text-[#000000]">{layoutSettings.headerCompanyFontSize || 11}px</span>
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateLayout({ headerCompanyFontSize: Math.max(8, (layoutSettings.headerCompanyFontSize || 11) - 1) })}
                              className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono font-bold cursor-pointer"
                              title="ลดขนาด 1px"
                            >
                              -1
                            </button>
                            {[9, 10, 11, 12, 13, 14, 16].map((size) => (
                              <button
                                key={size}
                                type="button"
                                onClick={() => updateLayout({ headerCompanyFontSize: size })}
                                className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                                  (layoutSettings.headerCompanyFontSize || 11) === size
                                    ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                    : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                                }`}
                              >
                                {size}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => updateLayout({ headerCompanyFontSize: Math.min(20, (layoutSettings.headerCompanyFontSize || 11) + 1) })}
                              className="px-1.5 py-0.5 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded font-mono font-bold cursor-pointer"
                              title="เพิ่มขนาด 1px"
                            >
                              +1
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min="8"
                          max="20"
                          value={layoutSettings.headerCompanyFontSize || 11}
                          onChange={(e) => updateLayout({ headerCompanyFontSize: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer h-1.5"
                        />
                      </div>
                    </div>

                    {/* 2. Spacing & Offsets for Company Info */}
                    <div className="p-2.5 bg-[#ffffff] rounded-lg border border-[#999ca3]/35 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Line Height */}
                        <div>
                          <div className="flex justify-between items-center text-xs font-semibold text-[#31393b] mb-1">
                            <span>ระยะห่างบรรทัด (Line Height):</span>
                            <span className="font-mono text-[#000000] font-bold">
                              {layoutSettings.companyLineHeight ? `${layoutSettings.companyLineHeight}` : '1.25 (ปกติ)'}
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1 p-0.5 bg-[#f8f9fa] rounded-md border border-[#999ca3]/35">
                            {[
                              { val: 1.15, label: '1.15' },
                              { val: 1.25, label: '1.25' },
                              { val: 1.45, label: '1.45' },
                              { val: 1.65, label: '1.65' },
                            ].map((lh) => (
                              <button
                                key={lh.val}
                                type="button"
                                onClick={() => updateLayout({ companyLineHeight: lh.val })}
                                className={`py-1 text-xs rounded font-medium cursor-pointer ${
                                  (layoutSettings.companyLineHeight || 1.25) === lh.val
                                    ? 'bg-[#31393b] text-[#ffffff] font-bold'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                {lh.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Top Padding */}
                        <div>
                          <div className="flex justify-between items-center text-xs font-semibold text-[#31393b] mb-1">
                            <span>ระยะเว้นบน (Top Pad):</span>
                            <span className="font-mono text-[#000000] font-bold">{layoutSettings.companyPaddingTop || 0}px</span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="30"
                            value={layoutSettings.companyPaddingTop || 0}
                            onChange={(e) => updateLayout({ companyPaddingTop: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer h-1.5 mt-2"
                          />
                        </div>

                        {/* Bottom Padding */}
                        <div>
                          <div className="flex justify-between items-center text-xs font-semibold text-[#31393b] mb-1">
                            <span>ระยะเว้นล่าง (Bottom Pad):</span>
                            <span className="font-mono text-[#000000] font-bold">{layoutSettings.companyPaddingBottom || 0}px</span>
                          </div>
                          <input
                            type="range"
                            min="0"
                            max="30"
                            value={layoutSettings.companyPaddingBottom || 0}
                            onChange={(e) => updateLayout({ companyPaddingBottom: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer h-1.5 mt-2"
                          />
                        </div>
                      </div>

                      {/* Position Offsets (X / Y) */}
                      <div className="pt-2 border-t border-[#999ca3]/25 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 text-xs font-semibold text-[#31393b]">
                          <Move className="w-3.5 h-3.5 text-[#999ca3]" />
                          <span>ขยับตำแหน่งแนวตั้ง/แนวนอน:</span>
                          <span className="font-mono text-xs text-[#999ca3] ml-1">
                            (X: {layoutSettings.companyOffsetX || 0}px, Y: {layoutSettings.companyOffsetY || 0}px)
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ companyOffsetX: (layoutSettings.companyOffsetX || 0) - 2 })}
                            className="px-2 py-0.5 bg-[#f8f9fa] hover:bg-[#ffffff] rounded text-xs font-medium border border-[#999ca3]/35 cursor-pointer"
                            title="เลื่อนซ้าย 2px"
                          >
                            ⬅️ -2px
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ companyOffsetX: (layoutSettings.companyOffsetX || 0) + 2 })}
                            className="px-2 py-0.5 bg-[#f8f9fa] hover:bg-[#ffffff] rounded text-xs font-medium border border-[#999ca3]/35 cursor-pointer"
                            title="เลื่อนขวา 2px"
                          >
                            ➡️ +2px
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ companyOffsetY: (layoutSettings.companyOffsetY || 0) - 2 })}
                            className="px-2 py-0.5 bg-[#f8f9fa] hover:bg-[#ffffff] rounded text-xs font-medium border border-[#999ca3]/35 cursor-pointer"
                            title="เลื่อนขึ้น 2px"
                          >
                            ⬆️ -2px
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ companyOffsetY: (layoutSettings.companyOffsetY || 0) + 2 })}
                            className="px-2 py-0.5 bg-[#f8f9fa] hover:bg-[#ffffff] rounded text-xs font-medium border border-[#999ca3]/35 cursor-pointer"
                            title="เลื่อนลง 2px"
                          >
                            ⬇️ +2px
                          </button>
                          {(layoutSettings.companyOffsetX || layoutSettings.companyOffsetY) ? (
                            <button
                              type="button"
                              onClick={() => updateLayout({ companyOffsetX: 0, companyOffsetY: 0 })}
                              className="px-2 py-0.5 bg-[#e16236]/10 hover:bg-[#e16236]/20 text-[#e16236] border border-[#e16236]/30 rounded text-xs font-medium cursor-pointer"
                              title="รีเซ็ตตำแหน่งเป็น 0"
                            >
                              <RotateCcw className="w-3 h-3 inline mr-0.5" /> รีเซ็ต
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* 3. Text Inputs for Company Details */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          ชื่อบริษัท / องค์กร (Company Name)
                        </label>
                        <input
                          type="text"
                          value={companyName}
                          onChange={(e) => setCompanyName(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-xs focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          placeholder="Knowledge Xchange"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          เลขประจำตัวผู้เสียภาษี (Tax ID)
                        </label>
                        <input
                          type="text"
                          value={companyTaxId}
                          onChange={(e) => setCompanyTaxId(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-xs font-mono focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          placeholder="099-4-000-16009-7"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1 flex items-center gap-1">
                          <Globe className="w-3 h-3 text-[#999ca3]" />
                          <span>เว็บไซต์ (Website)</span>
                        </label>
                        <input
                          type="text"
                          value={companyWebsite}
                          onChange={(e) => setCompanyWebsite(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-xs font-mono focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          placeholder="www.kxinnovation.com"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-[#999ca3]" />
                          <span>เบอร์โทรศัพท์ (Phone)</span>
                        </label>
                        <input
                          type="text"
                          value={companyPhone}
                          onChange={(e) => setCompanyPhone(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-xs font-mono focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                          placeholder="02-470-7906, 02-470-7907"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#31393b] mb-1 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#999ca3]" />
                        <span>ที่อยู่บริษัท (Address - รองรับการขึ้นบรรทัดใหม่)</span>
                      </label>
                      <textarea
                        rows={3}
                        value={companyAddress}
                        onChange={(e) => setCompanyAddress(e.target.value)}
                        className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-xs focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none font-sans"
                        placeholder="110/1 อาคารเคเอกซ์ ถนนกรุงธนบุรี..."
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

            {/* 2. ตัวควบคุมการจัดหน้ากระดาษ & ระยะห่าง (Custom Layout & Spacing Controller) */}
            <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
              <div
                onClick={() => toggleSection('layoutPrint')}
                className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
              >
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#e16236]" />
                  <h3 className="text-[15px] font-bold text-[#000000]">
                    2. ปรับแต่งจัดหน้ากระดาษ & ระยะห่าง (Layout & Print Settings)
                  </h3>
                  {collapsedSections.layoutPrint && (
                    <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                      ย่ออยู่
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => applyLayoutPreset('fit')}
                    className="text-xs font-semibold bg-[#e16236]/10 hover:bg-[#e16236]/20 text-[#e16236] border border-[#e16236]/30 px-2.5 py-1 rounded transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                    title="ปรับย่อระยะและฟอนต์ให้พอดี 1 หน้ากระดาษ A4"
                  >
                    <Maximize2 className="w-3 h-3 text-[#e16236]" />
                    พอดี 1 หน้า (Fit A4)
                  </button>
                  <button
                    type="button"
                    onClick={() => applyLayoutPreset('default')}
                    className="text-xs text-[#31393b] hover:text-[#e16236] font-medium underline px-1 cursor-pointer"
                  >
                    คืนค่าเริ่มต้น
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSection('layoutPrint')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors cursor-pointer"
                    title={collapsedSections.layoutPrint ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
                  >
                    {collapsedSections.layoutPrint ? (
                      <>
                        <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>กางออก</span>
                      </>
                    ) : (
                      <>
                        <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>พับย่อ</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsed Summary Ribbon */}
              {collapsedSections.layoutPrint && (
                <div
                  onClick={() => toggleSection('layoutPrint')}
                  className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#000000]">📄 ระยะขอบ A4:</span>
                    <span>บน {layoutSettings.paddingTop}px, ล่าง {layoutSettings.paddingBottom}px, ซ้าย {layoutSettings.paddingLeft}px, ขวา {layoutSettings.paddingRight}px</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>ขนาดฟอนต์: {layoutSettings.fontSize === 'compact' ? 'เล็ก' : layoutSettings.fontSize === 'large' ? 'ใหญ่' : 'ปกติ'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>ระยะห่าง: {layoutSettings.sectionSpacing === 'compact' ? 'ชิด' : layoutSettings.sectionSpacing === 'relaxed' ? 'โปร่ง' : 'ปกติ'}</span>
                  </div>
                  <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                    <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายแก้ไข
                  </span>
                </div>
              )}

              {!collapsedSections.layoutPrint && (
                <div className="p-5 pt-4 space-y-4 text-xs">
                  {/* Presets Quick Toolbar */}
                  <div className="flex flex-wrap items-center gap-1.5 p-2 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35">
                    <span className="text-xs font-semibold text-[#31393b] mr-1 flex items-center gap-1">
                      <LayoutTemplate className="w-3.5 h-3.5 text-[#e16236]" /> พรีเซ็ตการจัดหน้า:
                    </span>
                    <button
                      type="button"
                      onClick={() => applyLayoutPreset('fit')}
                      className="px-2.5 py-1 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 rounded text-xs font-medium text-[#000000] transition-colors cursor-pointer"
                    >
                      🎯 พอดี 1 หน้า (Fit 1 Page)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLayoutPreset('compact')}
                      className="px-2.5 py-1 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 rounded text-xs font-medium text-[#000000] transition-colors cursor-pointer"
                    >
                      🗜️ ขอบกระชับ (Compact)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLayoutPreset('default')}
                      className="px-2.5 py-1 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 rounded text-xs font-medium text-[#000000] transition-colors cursor-pointer"
                    >
                      📄 มาตรฐาน (Default A4)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyLayoutPreset('spacious')}
                      className="px-2.5 py-1 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 rounded text-xs font-medium text-[#000000] transition-colors cursor-pointer"
                    >
                      📐 ขยายระยะห่าง (Spacious)
                    </button>
                  </div>

                  {/* 4-Direction Page Margins (Padding) */}
                  <div>
                    <label className="block font-semibold text-[#31393b] mb-2">
                      ระยะขอบกระดาษ A4 (Margins / Padding: px)
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#f8f9fa] p-3 rounded-lg border border-[#999ca3]/35">
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                          <span>บน (Top)</span>
                          <span className="font-mono font-bold text-[#000000]">{layoutSettings.paddingTop}px</span>
                        </div>
                        <input
                          type="range"
                          min="10"
                          max="70"
                          value={layoutSettings.paddingTop}
                          onChange={(e) => updateLayout({ paddingTop: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                          <span>ล่าง (Bottom)</span>
                          <span className="font-mono font-bold text-[#000000]">{layoutSettings.paddingBottom}px</span>
                        </div>
                        <input
                          type="range"
                          min="10"
                          max="70"
                          value={layoutSettings.paddingBottom}
                          onChange={(e) => updateLayout({ paddingBottom: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                          <span>ซ้าย (Left)</span>
                          <span className="font-mono font-bold text-[#000000]">{layoutSettings.paddingLeft}px</span>
                        </div>
                        <input
                          type="range"
                          min="15"
                          max="70"
                          value={layoutSettings.paddingLeft}
                          onChange={(e) => updateLayout({ paddingLeft: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                          <span>ขวา (Right)</span>
                          <span className="font-mono font-bold text-[#000000]">{layoutSettings.paddingRight}px</span>
                        </div>
                        <input
                          type="range"
                          min="15"
                          max="70"
                          value={layoutSettings.paddingRight}
                          onChange={(e) => updateLayout({ paddingRight: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Font Size & Section Spacing Controls */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Font Size */}
                    <div className="space-y-1.5">
                      <label className="block font-semibold text-[#31393b]">
                        ขนาดตัวอักษรภาพรวม (Document Font Size)
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-lg">
                        {(['compact', 'normal', 'large'] as const).map((size) => (
                          <button
                            key={size}
                            type="button"
                            onClick={() => updateLayout({ fontSize: size })}
                            className={`py-1.5 text-center rounded-md font-medium text-xs transition-all cursor-pointer ${
                              layoutSettings.fontSize === size
                                ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            {size === 'compact' && 'เล็ก (11px)'}
                            {size === 'normal' && 'ปกติ (12px)'}
                            {size === 'large' && 'ใหญ่ (13px)'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Section Spacing */}
                    <div className="space-y-1.5">
                      <label className="block font-semibold text-[#31393b]">
                        ระยะห่างระหว่างเซกชัน (Section Spacing)
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-lg">
                        {(['compact', 'normal', 'relaxed'] as const).map((spacing) => (
                          <button
                            key={spacing}
                            type="button"
                            onClick={() => updateLayout({ sectionSpacing: spacing })}
                            className={`py-1.5 text-center rounded-md font-medium text-xs transition-all cursor-pointer ${
                              layoutSettings.sectionSpacing === spacing
                                ? 'bg-[#ffffff] shadow-xs text-[#000000] font-bold border border-[#999ca3]/40'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            {spacing === 'compact' && 'กระชับ (ชิด)'}
                            {spacing === 'normal' && 'ปานกลาง'}
                            {spacing === 'relaxed' && 'โปร่งสบาย'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Minimum Empty Reserve Rows in Table */}
                    <div className="space-y-1.5 md:col-span-2 p-2.5 bg-[#e16236]/5 border border-[#e16236]/30 rounded-lg">
                      <div className="flex items-center justify-between">
                        <label className="font-semibold text-[#000000] text-xs flex items-center gap-1.5">
                          <LayoutGrid className="w-3.5 h-3.5 text-[#e16236]" />
                          <span>จำนวนบรรทัดว่างสำรองในตาราง (Empty Reserve Rows):</span>
                          <span className="font-mono font-bold text-[#e16236] bg-[#ffffff] border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs">
                            {layoutSettings.minEmptyRows !== undefined ? layoutSettings.minEmptyRows : 10} บรรทัด
                          </span>
                        </label>
                        <span className="text-xs text-[#31393b] font-medium">
                          ⭐ ค่ามาตรฐาน: 10 บรรทัด (แสดงสำรองสม่ำเสมอทุกครั้ง)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap pt-1">
                        {[6, 8, 10, 12, 15].map((rows) => (
                          <button
                            key={rows}
                            type="button"
                            onClick={() => updateLayout({ minEmptyRows: rows })}
                            className={`px-2.5 py-1 text-xs rounded-md font-semibold transition-all cursor-pointer ${
                              (layoutSettings.minEmptyRows !== undefined ? layoutSettings.minEmptyRows : 10) === rows
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs'
                                : 'bg-[#ffffff] text-[#31393b] hover:bg-[#f8f9fa] border border-[#999ca3]/40'
                            }`}
                          >
                            {rows} บรรทัด {rows === 10 ? '(มาตรฐาน)' : ''}
                          </button>
                        ))}
                        <div className="flex items-center gap-1.5 ml-auto">
                          <span className="text-xs text-[#999ca3]">ปรับเอง:</span>
                          <input
                            type="range"
                            min="2"
                            max="20"
                            value={layoutSettings.minEmptyRows !== undefined ? layoutSettings.minEmptyRows : 10}
                            onChange={(e) => updateLayout({ minEmptyRows: Number(e.target.value) })}
                            className="w-24 accent-[#e16236] cursor-pointer"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Header Positioning, Offsets & Spacing (ขยับตำแหน่งและระยะห่างหัวกระดาษอย่างอิสระ) */}
                  <div className="bg-[#f8f9fa] p-3.5 rounded-lg border border-[#999ca3]/35 space-y-3">
                    <div className="flex items-center justify-between border-b border-[#999ca3]/25 pb-2">
                      <div className="flex items-center gap-1.5 font-semibold text-[#000000] text-xs">
                        <Move className="w-3.5 h-3.5 text-[#e16236]" />
                        <span>ปรับตำแหน่ง & ระยะห่างหัวกระดาษอิสระ (Header Position & Spacing)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          updateLayout({
                            headerOffsetY: 0,
                            headerOffsetX: 0,
                            headerPaddingTop: 0,
                            headerPaddingBottom: 0,
                            headerMarginBottom: 12,
                          })
                        }
                        className="text-xs text-[#31393b] hover:text-[#e16236] underline font-medium cursor-pointer"
                      >
                        รีเซ็ตตำแหน่งหัวกระดาษ (Reset Offset)
                      </button>
                    </div>

                    {/* X and Y Offset Sliders */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-medium mb-1">
                          <span>ขยับ ขึ้น - ลง (Vertical Y-Offset)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerOffsetY || 0}px
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min="-40"
                            max="60"
                            value={layoutSettings.headerOffsetY || 0}
                            onChange={(e) => updateLayout({ headerOffsetY: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerOffsetY: 0 })}
                            className="text-xs px-1.5 py-0.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 text-[#31393b] rounded font-mono cursor-pointer"
                            title="ตั้งเป็น 0px"
                          >
                            0
                          </button>
                        </div>
                        <div className="flex justify-between text-xs text-[#999ca3] mt-0.5">
                          <span>⬆️ เลื่อนขึ้น (-40)</span>
                          <span>เลื่อนลง (+60) ⬇️</span>
                        </div>
                      </div>

                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-medium mb-1">
                          <span>ขยับ ซ้าย - ขวา (Horizontal X-Offset)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerOffsetX || 0}px
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min="-60"
                            max="60"
                            value={layoutSettings.headerOffsetX || 0}
                            onChange={(e) => updateLayout({ headerOffsetX: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer"
                          />
                          <button
                            type="button"
                            onClick={() => updateLayout({ headerOffsetX: 0 })}
                            className="text-xs px-1.5 py-0.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 text-[#31393b] rounded font-mono cursor-pointer"
                            title="ตั้งเป็น 0px"
                          >
                            0
                          </button>
                        </div>
                        <div className="flex justify-between text-xs text-[#999ca3] mt-0.5">
                          <span>⬅️ เลื่อนซ้าย (-60)</span>
                          <span>เลื่อนขวา (+60) ➡️</span>
                        </div>
                      </div>
                    </div>

                    {/* Header Padding Top, Bottom & Margin Bottom */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 border-t border-[#999ca3]/25">
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-medium mb-1">
                          <span>ระยะห่างด้านบน (Top Pad)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerPaddingTop || 0}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="40"
                          value={layoutSettings.headerPaddingTop || 0}
                          onChange={(e) => updateLayout({ headerPaddingTop: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-medium mb-1">
                          <span>ระยะห่างในหัวกระดาษ (Bottom Pad)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerPaddingBottom || 0}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="40"
                          value={layoutSettings.headerPaddingBottom || 0}
                          onChange={(e) => updateLayout({ headerPaddingBottom: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-medium mb-1">
                          <span>ช่องว่างใต้เส้นคั่น (Bottom Margin)</span>
                          <span className="font-mono font-bold text-[#000000]">
                            {layoutSettings.headerMarginBottom !== undefined ? layoutSettings.headerMarginBottom : 12}px
                          </span>
                        </div>
                        <input
                          type="range"
                          min="0"
                          max="50"
                          value={layoutSettings.headerMarginBottom !== undefined ? layoutSettings.headerMarginBottom : 12}
                          onChange={(e) => updateLayout({ headerMarginBottom: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>
                    </div>

                    {/* Header Font & Font Sizes in Drawer */}
                    <div className="pt-2 border-t border-[#999ca3]/25 space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="font-semibold text-[#31393b] flex items-center gap-1 text-xs">
                          <Type className="w-3 h-3 text-[#999ca3]" />
                          <span>ฟอนต์หัวกระดาษ (Header Font)</span>
                        </label>
                        <span className="font-mono text-xs text-[#999ca3]">
                          {layoutSettings.headerFontFamily || 'Trirong'}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1 p-0.5 bg-[#ffffff] border border-[#999ca3]/35 rounded-md">
                        {[
                          { id: 'Trirong', label: 'Trirong' },
                          { id: 'Sarabun', label: 'Sarabun' },
                          { id: 'Prompt', label: 'Prompt' },
                          { id: 'system-ui', label: 'System' },
                        ].map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => updateLayout({ headerFontFamily: f.id })}
                            className={`py-1 text-center rounded text-xs transition-all cursor-pointer ${
                              (layoutSettings.headerFontFamily || 'Trirong') === f.id
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000] hover:bg-[#f8f9fa]'
                            }`}
                          >
                            {f.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div>
                          <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                            <span>ขนาดหัวเรื่อง (Title)</span>
                            <span className="font-mono font-bold text-[#000000]">
                              {layoutSettings.headerTitleFontSize || 16}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min="12"
                            max="32"
                            value={layoutSettings.headerTitleFontSize || 16}
                            onChange={(e) => updateLayout({ headerTitleFontSize: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer h-1.5"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between items-center text-xs text-[#31393b] mb-1">
                            <span>ขนาดย่อย (Subtitle)</span>
                            <span className="font-mono font-bold text-[#000000]">
                              {layoutSettings.headerSubtitleFontSize || 11}px
                            </span>
                          </div>
                          <input
                            type="range"
                            min="9"
                            max="22"
                            value={layoutSettings.headerSubtitleFontSize || 11}
                            onChange={(e) => updateLayout({ headerSubtitleFontSize: Number(e.target.value) })}
                            className="w-full accent-[#e16236] cursor-pointer h-1.5"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Logo Height & Alignment */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#999ca3]/25">
                      <div>
                        <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold mb-1">
                          <span>ความสูง/ขนาดโลโก้ (Logo Height)</span>
                          <span className="font-mono font-bold text-[#000000]">{layoutSettings.logoHeight || 56}px</span>
                        </div>
                        <input
                          type="range"
                          min="24"
                          max="140"
                          value={layoutSettings.logoHeight || 56}
                          onChange={(e) => updateLayout({ logoHeight: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                      </div>

                      <div>
                        <label className="block font-semibold text-[#31393b] mb-1">
                          การจัดวางทิศทางหัวกระดาษ (Header Alignment)
                        </label>
                        <div className="grid grid-cols-3 gap-1 p-1 bg-[#ffffff] border border-[#999ca3]/35 rounded-md">
                          <button
                            type="button"
                            onClick={() => updateLayout({ logoAlign: 'left' })}
                            className={`py-1 text-center rounded flex items-center justify-center gap-1 font-medium transition-all cursor-pointer ${
                              layoutSettings.logoAlign === 'left'
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            <AlignLeft className="w-3.5 h-3.5" /> ซ้าย
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ logoAlign: 'center' })}
                            className={`py-1 text-center rounded flex items-center justify-center gap-1 font-medium transition-all cursor-pointer ${
                              layoutSettings.logoAlign === 'center'
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            <AlignCenter className="w-3.5 h-3.5" /> กลาง
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ logoAlign: 'right' })}
                            className={`py-1 text-center rounded flex items-center justify-center gap-1 font-medium transition-all cursor-pointer ${
                              layoutSettings.logoAlign === 'right'
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            <AlignRight className="w-3.5 h-3.5" /> ขวา
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Signature Image Height in Layout Settings */}
                    <div className="pt-2 border-t border-[#999ca3]/25">
                      <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold mb-1">
                        <span className="flex items-center gap-1">
                          <PenTool className="w-3 h-3 text-[#e16236]" />
                          <span>ขนาด/ความสูงรูปภาพลายเซ็น (Signature Image Height)</span>
                        </span>
                        <span className="font-mono font-bold text-[#000000]">
                          {layoutSettings.signatureHeight || 32}px
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          min="20"
                          max="64"
                          value={layoutSettings.signatureHeight || 32}
                          onChange={(e) => updateLayout({ signatureHeight: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          {[24, 32, 40, 48].map((size) => (
                            <button
                              key={size}
                              type="button"
                              onClick={() => updateLayout({ signatureHeight: size })}
                              className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                                (layoutSettings.signatureHeight || 32) === size
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:bg-[#f8f9fa]'
                              }`}
                            >
                              {size}px
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Payment Terms Typography & Alignment in Layout Settings */}
                    <div className="pt-2 border-t border-[#999ca3]/25 space-y-2">
                      <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold">
                        <span className="flex items-center gap-1">
                          <FileText className="w-3 h-3 text-[#e16236]" />
                          <span>ฟอนต์เงื่อนไขการชำระเงิน (Payment Terms Font Size)</span>
                        </span>
                        <span className="font-mono font-bold text-[#000000]">
                          {layoutSettings.paymentTermsFontSize || 11}px
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <input
                          type="range"
                          min="10"
                          max="18"
                          value={layoutSettings.paymentTermsFontSize || 11}
                          onChange={(e) => updateLayout({ paymentTermsFontSize: Number(e.target.value) })}
                          className="w-full accent-[#e16236] cursor-pointer"
                        />
                        <div className="flex items-center gap-1 shrink-0">
                          {[10, 11, 12, 14, 16].map((size) => (
                            <button
                              key={size}
                              type="button"
                              onClick={() => updateLayout({ paymentTermsFontSize: size })}
                              className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                                (layoutSettings.paymentTermsFontSize || 11) === size
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:bg-[#f8f9fa]'
                              }`}
                            >
                              {size}px
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                        <div>
                          <label className="block text-[#31393b] font-medium mb-1">การจัดวางข้อความ</label>
                          <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ffffff] border border-[#999ca3]/35 rounded">
                            {(['left', 'center', 'right'] as const).map((align) => (
                              <button
                                key={align}
                                type="button"
                                onClick={() => updateLayout({ paymentTermsAlign: align })}
                                className={`py-0.5 text-center rounded flex items-center justify-center font-medium cursor-pointer ${
                                  (layoutSettings.paymentTermsAlign || 'left') === align
                                    ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                {align === 'left' ? <AlignLeft className="w-3 h-3" /> : align === 'center' ? <AlignCenter className="w-3 h-3" /> : <AlignRight className="w-3 h-3" />}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-[#31393b] font-medium mb-1">ระยะห่างบรรทัด</label>
                          <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#ffffff] border border-[#999ca3]/35 rounded">
                            {(['tight', 'normal', 'relaxed'] as const).map((lh) => (
                              <button
                                key={lh}
                                type="button"
                                onClick={() => updateLayout({ paymentTermsLineHeight: lh })}
                                className={`py-0.5 text-xs text-center rounded font-medium cursor-pointer ${
                                  (layoutSettings.paymentTermsLineHeight || 'normal') === lh
                                    ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                {lh === 'tight' ? 'กระชับ' : lh === 'normal' ? 'ปกติ' : 'โปร่ง'}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Section Visibility Toggles */}
                  <div>
                    <label className="block font-semibold text-[#31393b] mb-2">
                      ซ่อน/แสดงบล็อกในเอกสาร (Toggle Document Blocks Visibility)
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showLogo}
                          onChange={(e) => updateLayout({ showLogo: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          🖼️ โลโก้ & ส่วนหัวแบรนด์
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showPaymentTerms}
                          onChange={(e) => updateLayout({ showPaymentTerms: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          📜 เงื่อนไขการชำระเงิน
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showOvertimeNote}
                          onChange={(e) => updateLayout({ showOvertimeNote: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          ⏱️ หมายเหตุค่าบริการล่วงเวลา
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showBankInfo}
                          onChange={(e) => updateLayout({ showBankInfo: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          🏦 บัญชีธนาคาร & QR Code
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showSignatures}
                          onChange={(e) => updateLayout({ showSignatures: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          ✍️ บล็อกผู้ลงนาม 4 ช่อง
                        </span>
                      </label>

                      <label className="flex items-center gap-2 p-2 rounded-lg border border-[#999ca3]/35 bg-[#ffffff] hover:bg-[#f8f9fa] cursor-pointer transition-colors">
                        <input
                          type="checkbox"
                          checked={layoutSettings.showCustomerInfo !== false}
                          onChange={(e) => updateLayout({ showCustomerInfo: e.target.checked })}
                          className="rounded accent-[#e16236] focus:ring-[#e16236] w-4 h-4"
                        />
                        <span className="font-medium text-[#000000] text-xs">
                          👤 แสดงข้อมูล/ชื่อลูกค้า
                        </span>
                      </label>
                    </div>

                    {/* Payment Box Height Controller (2 cm default) */}
                    <div className="mt-3 pt-3 border-t border-[#999ca3]/25 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#31393b]">ความสูงกล่องชำระเงิน (กำหนด 2 ซม. / QR พอดี):</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => updateLayout({ paymentBoxHeight: Math.max(50, (layoutSettings.paymentBoxHeight || 75.6) - 5) })}
                          className="px-2 py-1 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 text-[#31393b] rounded font-mono cursor-pointer"
                        >
                          -5px
                        </button>
                        <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] border border-[#999ca3]/35 px-2.5 py-0.5 rounded text-xs">
                          {Math.round(layoutSettings.paymentBoxHeight || 75.6)}px (~{((layoutSettings.paymentBoxHeight || 75.6) / 37.795).toFixed(1)} ซม.)
                        </span>
                        <button
                          type="button"
                          onClick={() => updateLayout({ paymentBoxHeight: Math.min(180, (layoutSettings.paymentBoxHeight || 75.6) + 5) })}
                          className="px-2 py-1 text-xs bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 text-[#31393b] rounded font-mono cursor-pointer"
                        >
                          +5px
                        </button>
                        <div className="flex items-center gap-1 pl-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ paymentBoxHeight: 75.6, qrSize: 56, autoFitQr: true })}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 75.6) < 1
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            2 ซม. (มาตรฐาน)
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ paymentBoxHeight: 94.5, qrSize: 72, autoFitQr: true })}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 94.5) < 1
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            2.5 ซม.
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ paymentBoxHeight: 113.4, qrSize: 90, autoFitQr: true })}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 113.4) < 1
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:bg-[#f8f9fa]'
                            }`}
                          >
                            3 ซม.
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Bank Font & QR Size Controls in Layout Settings */}
                    <div className="mt-2.5 pt-2.5 border-t border-[#999ca3]/25 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#31393b]">ฟอนต์และขนาดตัว QR Code ในช่องชำระเงิน:</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={layoutSettings.bankFontFamily || 'Sarabun'}
                          onChange={(e) => updateLayout({ bankFontFamily: e.target.value })}
                          className="px-2 py-1 text-xs border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] focus:border-[#e16236] focus:outline-none"
                        >
                          <option value="Sarabun">Sarabun (สารบรรณ)</option>
                          <option value="Trirong">Trirong (มีหัว)</option>
                          <option value="Prompt">Prompt (โมเดิร์น)</option>
                          <option value="Kanit">Kanit (คณิต)</option>
                          <option value="IBM Plex Sans Thai">IBM Plex</option>
                          <option value="Noto Sans Thai">Noto Sans</option>
                        </select>
                        <div className="flex items-center gap-1 text-xs">
                          <span className="text-[#999ca3] text-xs">ฟอนต์:</span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ bankFontSize: Math.max(8, (layoutSettings.bankFontSize || 10) - 0.5) })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono text-xs cursor-pointer"
                          >
                            -
                          </button>
                          <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] px-1 border border-[#999ca3]/35 rounded text-xs">
                            {layoutSettings.bankFontSize || 10}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ bankFontSize: Math.min(16, (layoutSettings.bankFontSize || 10) + 0.5) })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono text-xs cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                        <div className="flex items-center gap-1 text-xs pl-1 border-l border-[#999ca3]/30">
                          <span className="text-[#999ca3] text-xs">QR:</span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ autoFitQr: !(layoutSettings.autoFitQr !== false) })}
                            className={`px-1.5 py-0.5 rounded text-xs font-semibold border cursor-pointer ${
                              layoutSettings.autoFitQr !== false
                                ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/35'
                                : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40'
                            }`}
                            title="สลับระหว่างพอดีกล่องอัตโนมัติ กับกำหนดขนาดเอง"
                          >
                            {layoutSettings.autoFitQr !== false ? '✨ พอดีช่อง' : 'กำหนดเอง'}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLayout({ qrSize: Math.max(36, (layoutSettings.qrSize || 56) - 4), autoFitQr: false })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono text-xs cursor-pointer"
                          >
                            -
                          </button>
                          <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] px-1 border border-[#999ca3]/35 rounded text-xs">
                            {layoutSettings.autoFitQr !== false ? 'พอดีกล่อง' : `${layoutSettings.qrSize || 56}px`}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ qrSize: Math.min(110, (layoutSettings.qrSize || 56) + 4), autoFitQr: false })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] border border-[#999ca3]/40 rounded font-mono text-xs cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* 3. ข้อมูลเอกสาร (Document Info) */}
            <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
              <div
                onClick={() => toggleSection('metaInfo')}
                className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
              >
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
                  <h3 className="text-[15px] font-bold text-[#000000]">
                    3. ข้อมูลเอกสาร (Document Info)
                  </h3>
                  {quoteNumber && (
                    <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/35 px-2 py-0.5 rounded font-mono font-semibold">
                      {quoteNumber}
                    </span>
                  )}
                  {collapsedSections.metaInfo && (
                    <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                      ย่ออยู่
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection('metaInfo');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors cursor-pointer"
                    title={collapsedSections.metaInfo ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
                  >
                    {collapsedSections.metaInfo ? (
                      <>
                        <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>กางออก</span>
                      </>
                    ) : (
                      <>
                        <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>พับย่อ</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsed Summary Ribbon */}
              {collapsedSections.metaInfo && (
                <div
                  onClick={() => toggleSection('metaInfo')}
                  className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#000000]">📄 {quoteNumber || 'ไม่ได้ระบุเลข'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>ออกเอกสาร: {issueDate || '-'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span className="text-[#31393b] font-medium">ผู้จัดทำ: {preparedBy || '-'}</span>
                  </div>
                  <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                    <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายแก้ไข
                  </span>
                </div>
              )}

              {!collapsedSections.metaInfo && (
                <div className="p-5 pt-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-[13px]">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block font-semibold text-[#31393b]">
                      เลขที่ใบเสนอราคา <span className="text-[#e16236]">*</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAutoGenerateNumber()}
                        className="text-[13px] text-[#e16236] hover:text-[#c95128] font-semibold flex items-center gap-1 bg-[#e16236]/10 hover:bg-[#e16236]/20 px-2 py-0.5 rounded border border-[#e16236]/30 transition-colors cursor-pointer"
                        title="คำนวณและรันเลขที่ถัดไปอัตโนมัติ"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                        รันเลขอัตโนมัติ
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsNumberSettingsOpen(true)}
                        className="text-[13px] text-[#31393b] hover:text-[#000000] p-1 rounded hover:bg-[#f8f9fa] transition-colors cursor-pointer"
                        title="ตั้งค่ารูปแบบและเงื่อนไขการรันเลข"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="relative">
                    <input
                      type="text"
                      value={quoteNumber}
                      onChange={(e) => {
                        setHasManuallyEditedQuoteNumber(true);
                        setPendingDuplicateConfirm(false);
                        setFormValidationError(null);
                        setQuoteNumber(e.target.value);
                      }}
                      className={`w-full px-3 py-2.5 border rounded-md font-mono font-bold text-sm focus:outline-none focus:ring-1 ${
                        availability.isDuplicate
                          ? 'border-[#e16236] bg-[#e16236]/5 text-[#000000] focus:ring-[#e16236]'
                          : 'border-[#999ca3]/55 bg-[#ffffff] text-[#000000] focus:border-[#e16236] focus:ring-[#e16236]'
                      }`}
                      placeholder="KX/003/09/69"
                      required
                    />
                    {quoteNumber && (
                      <div className="absolute right-2.5 top-3">
                        {availability.isDuplicate ? (
                          <AlertTriangle className="w-4 h-4 text-[#e16236]" title="เลขนี้ซ้ำกับเอกสารอื่น" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-[#31393b]" title="เลขที่พร้อมใช้งาน" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* Duplicate warning & Quick action */}
                  {availability.isDuplicate ? (
                    <div className="mt-1.5 text-[13px] text-[#000000] bg-[#e16236]/10 p-2.5 rounded border border-[#e16236]/40 flex flex-col gap-1">
                      <div className="flex items-start gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
                        <span>
                          ซ้ำกับใบเสนอราคา <strong>{availability.duplicateWith?.quoteNumber}</strong> ({availability.duplicateWith?.customer.name})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAutoGenerateNumber()}
                        className="text-left text-[13px] font-bold text-[#e16236] underline hover:text-[#c95128] flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> คลิกตรงนี้เพื่อรันเลขใหม่ถัดไปทันที
                      </button>
                    </div>
                  ) : (
                    <div className="mt-1.5 text-[13px] text-[#31393b] flex items-center justify-between">
                      <span>
                        {selectedReusableEntry
                          ? '✓ ใช้เลขเดิมที่ว่างอยู่ (ตรวจสอบแล้ว ยังไม่ถูกใช้งาน)'
                          : '✓ เลขที่พร้อมใช้งาน'}
                      </span>
                      <span className="font-mono text-[#999ca3]">
                        {selectedReusableEntry ? 'Reused' : 'Auto-running'}
                      </span>
                    </div>
                  )}

                  {/* Reusable Quotation Numbers Selector (Create New & Edit Booking/Quotation) */}
                  {availableReusableNumbers.length > 0 && (
                    <div className="mt-2.5 p-2.5 rounded-lg bg-[#f8f9fa] border border-[#999ca3]/40 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-semibold text-[#31393b] flex items-center gap-1.5">
                          <RotateCcw className="w-3.5 h-3.5 text-[#e16236] shrink-0" />
                          <span>เลขที่เดิมที่ว่างจากงานที่ยกเลิก/ลบ ({availableReusableNumbers.length})</span>
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {isEditing &&
                            initialQuotation?.quoteNumber &&
                            initialQuotation.quoteNumber.trim() !== quoteNumber.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  setQuoteNumber(initialQuotation.quoteNumber || '');
                                  setHasManuallyEditedQuoteNumber(true);
                                  setPendingDuplicateConfirm(false);
                                  setFormValidationError(null);
                                }}
                                className="text-[12px] font-semibold text-[#31393b] hover:underline cursor-pointer"
                              >
                                คืนเลขเดิม ({initialQuotation.quoteNumber})
                              </button>
                            )}
                          {selectedReusableEntry && (
                            <button
                              type="button"
                              onClick={() => handleAutoGenerateNumber()}
                              className="text-[12px] font-semibold text-[#e16236] hover:underline cursor-pointer"
                            >
                              ใช้เลขรันใหม่
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="เลือกใช้เลขที่ใบเสนอราคาเดิมที่เคยถูกยกเลิกหรือลบไปแล้ว"
                          value={selectedReusableEntry ? selectedReusableEntry.quoteNumber : ''}
                          onChange={(e) => {
                            if (e.target.value) {
                              handleSelectReusableNumber(e.target.value);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-[12px] font-mono font-semibold border border-[#999ca3]/50 rounded-md bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236]"
                        >
                          <option value="">-- เลือกนำเลขที่เดิมที่ว่างกลับมาใช้ใหม่ --</option>
                          {availableReusableNumbers.map((entry) => {
                            const refTag = entry.sourceBookingCode || entry.sourceConfirmNo || entry.sourceBookingId || '';
                            const detailParts = [
                              refTag ? `จอง ${refTag}` : '',
                              entry.customerName ? entry.customerName : '',
                            ].filter(Boolean);
                            return (
                              <option key={entry.quoteNumber} value={entry.quoteNumber}>
                                {entry.quoteNumber}
                                {detailParts.length > 0 ? ` — ${detailParts.join(' • ')}` : ''}
                              </option>
                            );
                          })}
                        </select>
                        {selectedReusableEntry && (
                          <button
                            type="button"
                            onClick={() => {
                              removeReusableQuotationNumber(selectedReusableEntry.quoteNumber);
                              if (isEditing && initialQuotation?.quoteNumber) {
                                setQuoteNumber(initialQuotation.quoteNumber);
                              } else {
                                handleAutoGenerateNumber();
                              }
                            }}
                            title="นำเลขนี้ออกจากรายการเลขว่าง (ไม่เก็บไว้ใช้ซ้ำ)"
                            className="p-1.5 rounded-md border border-[#999ca3]/40 bg-[#ffffff] hover:bg-[#e16236]/10 text-[#31393b] hover:text-[#e16236] transition-colors cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    วันที่ออกเอกสาร <span className="text-[#e16236]">*</span>
                  </label>
                  <input
                    type="date"
                    value={issueDate}
                    onChange={(e) => handleIssueDateChange(e.target.value)}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                    required
                  />
                  <label className="mt-1.5 flex items-center gap-1.5 text-[13px] text-[#31393b] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoRunOnDateChange}
                      onChange={(e) => setAutoRunOnDateChange(e.target.checked)}
                      className="rounded accent-[#e16236] focus:ring-[#e16236]"
                    />
                    <span>อัพเดทเลขรันอัตโนมัติเมื่อเปลี่ยนเดือน/ปี</span>
                  </label>
                </div>

                {/* Column 3: ผู้จัดทำเอกสาร (Prepared By / Sales Officer) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block font-semibold text-[#31393b]">
                      ผู้จัดทำ (Prepared By) <span className="text-[#e16236]">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setIsManagePreparedByModalOpen(true)}
                      className="text-[13px] text-[#31393b] hover:text-[#000000] bg-[#f8f9fa] hover:bg-[#ffffff] px-2.5 py-0.5 rounded font-semibold border border-[#999ca3]/40 flex items-center gap-1 transition-colors cursor-pointer"
                      title="แก้ไขชื่อ, ลายเซ็น, ลบชื่อที่ไม่ต้องการ, หรือเพิ่มคนใหม่"
                    >
                      <Settings className="w-3.5 h-3.5 text-[#e16236]" />
                      <span>จัดการรายชื่อ & ลายเซ็น</span>
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <select
                          value={
                            preparedByPresets.some((p) => p.name === preparedBy)
                              ? preparedBy
                              : findPreparedPreset(preparedBy, preparedByPresets)?.name || 'custom'
                          }
                          onChange={(e) => handleSelectPreparedByPreset(e.target.value)}
                          className="w-full px-3 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-[13px] font-semibold text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] cursor-pointer shadow-2xs"
                          title="เลือกผู้จัดทำเพื่อเปลี่ยนลายเซ็นอัตโนมัติ"
                        >
                          {preparedByPresets.map((preset) => (
                            <option key={preset.name} value={preset.name}>
                              👤 {preset.name} {preset.role ? `(${preset.role})` : ''}
                            </option>
                          ))}
                          <option value="custom">➕ พิมพ์กำหนดชื่อเอง...</option>
                        </select>
                      </div>

                      {preparedBySignatureUrl && (
                        <div
                          className="h-[42px] px-2 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-md flex items-center justify-center shrink-0 shadow-2xs cursor-pointer hover:border-[#e16236] group relative"
                          title={`ตัวอย่างลายเซ็นหมึกน้ำเงินของ ${preparedBy} (คลิกเพื่อแก้ไข/จัดการ)`}
                          onClick={() => setIsManagePreparedByModalOpen(true)}
                        >
                          <img
                            src={preparedBySignatureUrl}
                            alt="Signature Preview"
                            className="h-7 max-w-[75px] object-contain"
                          />
                        </div>
                      )}
                    </div>

                    {(!preparedByPresets.some((p) => p.name === preparedBy) && !findPreparedPreset(preparedBy, preparedByPresets)) && (
                      <input
                        type="text"
                        value={preparedBy}
                        onChange={(e) => setPreparedBy(e.target.value)}
                        placeholder="พิมพ์ชื่อ-นามสกุล ผู้จัดทำ..."
                        className="w-full px-3 py-2 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[#000000] text-[13px] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none"
                      />
                    )}
                  </div>
                  <div className="mt-1.5 text-[13px] text-[#31393b] flex items-center justify-between">
                    <span>เปลี่ยนคน ลายเซ็นจะสลับตามทันที</span>
                    <button
                      type="button"
                      onClick={() => setIsManagePreparedByModalOpen(true)}
                      className="text-[#e16236] hover:text-[#c95128] hover:underline font-medium flex items-center gap-0.5 cursor-pointer"
                    >
                      <span>แก้ไข/ลบรายชื่อ</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Job Title / Event Subject, Event Time & Attendees */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 text-[13px] pt-3 border-t border-[#999ca3]/25">
                <div className="sm:col-span-6">
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    ชื่องาน / หัวข้อโครงการ / รายละเอียดงาน (Job Title)
                  </label>
                  <input
                    type="text"
                    value={jobTitle}
                    onChange={(e) => handleMainJobTitleChange(e.target.value)}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium text-sm text-[#000000] bg-[#ffffff]"
                    placeholder="เช่น สัมมนาประจำปี 2569, ประชุมเชิงปฏิบัติการ..."
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    เวลาใช้งานหลัก (Event Time)
                  </label>
                  <input
                    type="text"
                    value={eventTime}
                    onChange={(e) => setEventTime(e.target.value)}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="08:30 - 17:00"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    จำนวนผู้เข้าร่วม (ท่าน)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={formData.pax}
                    onChange={(e) => setFormData((prev) => ({ ...prev, pax: e.target.value }))}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="เช่น 50"
                  />
                </div>
              </div>

              {(initialQuotation?.bookingId ||
                initialQuotation?.bookingCode ||
                initialQuotation?.confirmationNumber) && (
                <div className="flex flex-wrap items-center gap-2 text-[13px] bg-[#f8f9fa] border border-[#999ca3]/35 text-[#000000] px-3.5 py-2.5 rounded-lg">
                  <span className="font-bold text-[#e16236]">🔗 เชื่อมต่อจากระบบจอง:</span>
                  {initialQuotation?.confirmationNumber && (
                    <span className="font-mono bg-[#ffffff] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                      Confirm No: {initialQuotation.confirmationNumber}
                    </span>
                  )}
                  {initialQuotation?.bookingCode && (
                    <span className="font-mono bg-[#ffffff] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                      Booking Code: {initialQuotation.bookingCode}
                    </span>
                  )}
                  {initialQuotation?.bookingId && (
                    <span className="font-mono bg-[#ffffff] px-2 py-0.5 rounded border border-[#999ca3]/35 text-[#31393b]">
                      Booking ID: {initialQuotation.bookingId}
                    </span>
                  )}
                  {initialQuotation?.bookingRoomName && (
                    <span className="bg-[#ffffff] px-2 py-0.5 rounded border border-[#999ca3]/35 font-medium text-[#000000]">
                      ห้องที่จอง: {initialQuotation.bookingRoomName}
                      {initialQuotation?.bookingFloor ? ` (${initialQuotation.bookingFloor})` : ''}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

            {/* 4. ข้อมูลลูกค้าและผู้ติดต่อ (Customer & Contact Info) */}
            <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
              <div
                onClick={() => toggleSection('customerInfo')}
                className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
                  <h3 className="text-[15px] font-bold text-[#000000]">
                    4. ข้อมูลลูกค้าและผู้ติดต่อ (Customer & Contact Info)
                  </h3>
                  {matchedCustomer && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#ffffff] bg-[#31393b] px-2 py-0.5 rounded-md">
                        <Check className="w-3 h-3 text-[#e16236]" />
                        {matchedCustomer.customerCode}
                      </span>
                      {matchedCustomer.department && (
                        <span className="text-xs font-medium text-[#31393b] bg-[#f8f9fa] px-2 py-0.5 rounded-md border border-[#999ca3]/35">
                          {matchedCustomer.department}
                        </span>
                      )}
                      {customerDiscountRate > 0 && (
                        <span className="text-xs font-bold text-[#e16236] bg-[#e16236]/10 px-2 py-0.5 rounded-md border border-[#e16236]/30 flex items-center gap-1">
                          <Tag className="w-3 h-3" />
                          ส่วนลด {customerDiscountRate}%
                        </span>
                      )}
                    </div>
                  )}
                  {collapsedSections.customerInfo && (
                    <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                      ย่ออยู่
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={handleQuickSyncFromLink}
                    disabled={isQuickSyncing}
                    className="px-2.5 py-1.5 bg-[#e16236]/10 hover:bg-[#e16236]/15 text-[#e16236] border border-[#e16236]/30 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                    title="ซิงค์ข้อมูลลูกค้าล่าสุดจากลิงก์ Google Sheets"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[#e16236] ${isQuickSyncing ? 'animate-spin' : ''}`} />
                    <span>{isQuickSyncing ? 'กำลังซิงค์...' : 'ซิงค์จากลิงก์'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowSmartPaste(!showSmartPaste)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors border ${
                      showSmartPaste
                        ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                        : 'bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border-[#999ca3]/40'
                    }`}
                    title="วางข้อความข้อมูลลูกค้าจากไลน์หรืออีเมลเพื่อแยกฟิลด์และกรอกอัตโนมัติ"
                  >
                    <span>📋 วางข้อความแยกฟิลด์</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsCustomerSyncOpen(true)}
                    className="px-2.5 py-1.5 bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    title="จัดการลิงก์ Google Sheets, อัพโหลดไฟล์ หรือดูฐานข้อมูลลูกค้า"
                  >
                    <Database className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>ฐานข้อมูลลูกค้า ({customers.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleSection('customerInfo')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors"
                    title={collapsedSections.customerInfo ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
                  >
                    {collapsedSections.customerInfo ? (
                      <>
                        <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>กางออก</span>
                      </>
                    ) : (
                      <>
                        <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                        <span>พับย่อ</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Collapsed Summary Ribbon */}
              {collapsedSections.customerInfo && (
                <div
                  onClick={() => toggleSection('customerInfo')}
                  className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[#000000]">👤 {customerName || 'ยังไม่ระบุชื่อลูกค้า'}</span>
                    {customerCode && <span className="text-[#999ca3] font-mono">({customerCode})</span>}
                    <span className="text-[#999ca3]">•</span>
                    <span>ผู้ติดต่อ: {contactPerson || '-'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span>โทร: {mobile || phone || '-'}</span>
                    <span className="text-[#999ca3]">•</span>
                    <span className="font-bold text-[#e16236] bg-[#e16236]/10 px-1.5 py-0.5 rounded border border-[#e16236]/30">
                      ส่วนลด {customerDiscountRate}%
                    </span>
                  </div>
                  <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                    <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายแก้ไข
                  </span>
                </div>
              )}

              {!collapsedSections.customerInfo && (
                <div className="p-5 pt-4 space-y-4">

              {/* Sync status toast / banner */}
              {syncStatusMsg && (
                <div
                  className={`p-2.5 rounded-lg text-xs flex items-center gap-2 border ${
                    syncStatusMsg.type === 'success'
                      ? 'bg-[#f8f9fa] text-[#000000] border-[#31393b]/30 border-l-4 border-l-[#31393b]'
                      : 'bg-[#e16236]/10 text-[#000000] border-[#e16236]/40 border-l-4 border-l-[#e16236]'
                  }`}
                >
                  {syncStatusMsg.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#31393b] shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-[#e16236] shrink-0" />
                  )}
                  <span className="font-medium">{syncStatusMsg.text}</span>
                </div>
              )}

              {/* Smart Paste Collapsible Box */}
              {showSmartPaste && (
                <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/40 rounded-xl space-y-2.5 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[#000000] text-[13px] flex items-center gap-1.5">
                      <span>📋 วางข้อความข้อมูลลูกค้า (Smart Auto-Parser)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSmartPaste(false)}
                      className="text-[13px] text-[#31393b] hover:text-[#000000] font-bold"
                    >
                      ✕ ปิด
                    </button>
                  </div>
                  <p className="text-[13px] text-[#31393b]">
                    สามารถก๊อปปี้ข้อความจาก LINE, อีเมล หรือชีตมาวางได้เลย ระบบจะแยก <b>รหัสลูกค้า, ชื่อบริษัท, Tax ID, ที่อยู่, ผู้ติดต่อ, เบอร์โทร, อีเมล, ส่วนลด</b> และกรอกลงฟอร์มให้อัตโนมัติทันที
                  </p>
                  <textarea
                    rows={3}
                    value={smartPasteText}
                    onChange={(e) => setSmartPasteText(e.target.value)}
                    placeholder="วางข้อความข้อมูลลูกค้าที่นี่ เช่น:&#10;รหัสลูกค้า: KX001966&#10;ชื่อบริษัท: บริษัท ทรู คอร์ปอเรชั่น จำกัด (มหาชน)&#10;ผู้ติดต่อ: คุณจิราภรณ์ พัฒนศิลป์ โทร: 089-196-6196"
                    className="w-full p-3 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] text-[#31393b]">
                      รองรับทั้งรูปแบบบรรทัดเดี่ยวและข้อความหลายบรรทัด
                    </span>
                    <button
                      type="button"
                      onClick={handleApplySmartPaste}
                      className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold shadow-xs flex items-center gap-1 transition-colors"
                    >
                      <span>⚡ แยกฟิลด์และกรอกลงฟอร์มทันที</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Google Sheets Direct Link & Sync Bar */}
              <div className="p-3.5 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-md bg-[#e16236]/15 text-[#e16236] flex items-center justify-center font-bold text-xs">
                      🔗
                    </div>
                    <label className="font-bold text-[#000000] text-[13px] flex items-center gap-1.5">
                      <span>ลิงก์ Google Sheets สำหรับซิงค์ข้อมูลลูกค้า (Real-time Sync)</span>
                    </label>
                  </div>
                  {syncConfig.lastSyncedAt && (
                    <span className="text-[13px] text-[#31393b] bg-[#ffffff] border border-[#999ca3]/35 px-2.5 py-0.5 rounded-md font-medium flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#e16236]" />
                      ซิงค์ล่าสุด: {new Date(syncConfig.lastSyncedAt).toLocaleTimeString('th-TH')} ({customers.length} ราย)
                    </span>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <input
                      type="url"
                      value={sheetUrlInput}
                      onChange={(e) => {
                        hasUserEditedSheetUrlRef.current = true;
                        setSheetUrlInput(e.target.value);
                      }}
                      onBlur={() => {
                        const trimmed = sheetUrlInput.trim();
                        if (trimmed && trimmed !== syncConfig.sheetUrl) {
                          const latestCfg = loadSyncConfig();
                          const nextCfg: CustomerSyncConfig = {
                            ...latestCfg,
                            sheetUrl: trimmed,
                          };
                          saveSyncConfig(nextCfg);
                          setSyncConfig(nextCfg);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleDirectSheetSync(sheetUrlInput);
                        }
                      }}
                      placeholder={`วางลิงก์ Google Sheets เช่น ${DEFAULT_CUSTOMER_SHEET_URL}`}
                      className="w-full px-3 py-2.5 pr-7 bg-[#ffffff] border border-[#999ca3]/55 focus:border-[#e16236] rounded-lg text-[13px] font-mono text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236] shadow-2xs"
                    />
                    {sheetUrlInput && (
                      <button
                        type="button"
                        onClick={() => {
                          hasUserEditedSheetUrlRef.current = true;
                          setSheetUrlInput('');
                        }}
                        className="absolute right-2.5 top-2.5 text-[#999ca3] hover:text-[#000000] text-[13px] font-bold"
                        title="ล้างลิงก์"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDirectSheetSync()}
                    disabled={isQuickSyncing}
                    className="px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] active:scale-95 text-[#ffffff] rounded-lg text-[13px] font-bold shrink-0 flex items-center justify-center gap-1.5 shadow-xs transition-all disabled:opacity-50 cursor-pointer"
                    title="กดเพื่อดึงข้อมูลลูกค้าและส่วนลดคอลัมน์ J จาก Google Sheets ทันที"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isQuickSyncing ? 'animate-spin' : ''}`} />
                    <span>{isQuickSyncing ? 'กำลังซิงค์...' : '🔄 ซิงค์ข้อมูลทันที'}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#31393b] pt-0.5">
                  <span>
                    💡 <b>คำแนะนำ:</b> ตั้งค่าสิทธิ์ใน Google Sheets เป็น <i>"ทุกคนที่มีลิงก์มีสิทธิ์ดู" (Anyone with the link can view)</i> เพื่อให้อ่านข้อมูลได้ตลอดเวลา
                  </span>
                  <div className="flex items-center gap-2">
                    {sheetUrlInput.trim() !== DEFAULT_CUSTOMER_SHEET_URL && (
                      <button
                        type="button"
                        onClick={() => {
                          hasUserEditedSheetUrlRef.current = false;
                          setSheetUrlInput(DEFAULT_CUSTOMER_SHEET_URL);
                          const latestCfg = loadSyncConfig();
                          const nextCfg: CustomerSyncConfig = {
                            ...latestCfg,
                            sheetUrl: DEFAULT_CUSTOMER_SHEET_URL,
                          };
                          saveSyncConfig(nextCfg);
                          setSyncConfig(nextCfg);
                        }}
                        className="text-[#e16236] hover:underline font-semibold cursor-pointer"
                      >
                        คืนค่าลิงก์เริ่มต้น
                      </button>
                    )}
                    {sheetUrlInput && (
                      <span className="text-[#31393b] font-semibold">
                        ✓ มีการตั้งค่าลิงก์ชีตแล้ว (ระบบจะ Auto-sync อัตโนมัติ)
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Customer Code, Name & Discount (%) */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 text-[13px]">
                {/* Customer Code (col 5) */}
                <div className="relative sm:col-span-5">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-semibold text-[#31393b] flex items-center gap-1">
                      <Hash className="w-3.5 h-3.5 text-[#999ca3]" />
                      รหัสลูกค้า (Customer Code)
                    </label>
                    <span className="text-[13px] text-[#e16236] font-medium bg-[#e16236]/10 px-2 py-0.5 rounded border border-[#e16236]/25">
                      พิมพ์เพื่อดึงข้อมูลอัตโนมัติ
                    </span>
                  </div>

                  <div className="flex gap-1.5">
                    <div className="relative flex-1">
                      <input
                        type="text"
                        value={formData.customerCode || ''}
                        onChange={(e) => handleCustomerCodeChange(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            setShowCustomerDropdown(false);
                            handleManualLookup();
                          }
                        }}
                        onFocus={() => setShowCustomerDropdown(true)}
                        onBlur={() => {
                          // Allow click on dropdown items before triggering real-time lookup
                          setTimeout(() => {
                            setShowCustomerDropdown(false);
                            if (formData.customerCode.trim()) {
                              if (!matchedCustomer || normalizeCustomerCode(matchedCustomer.customerCode) !== normalizeCustomerCode(formData.customerCode.trim())) {
                                handleManualLookup(formData.customerCode.trim());
                              }
                            }
                          }, 250);
                        }}
                        className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono font-bold text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] bg-[#ffffff]"
                        placeholder="เช่น KX002258 หรือ KX001966"
                      />
                      {formData.customerCode && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormData((prev) => ({
                              ...prev,
                              customerCode: '',
                              customerName: '',
                              taxId: '',
                              address: '',
                              contactPerson: '',
                              mobile: '',
                              phone: '',
                              email: '',
                            }));
                            setMatchedCustomer(null);
                            if (!isDiscountOverridden) {
                              setCustomerDiscountRate(0);
                              setDiscountRateInput('0');
                              setItems((prev) =>
                                prev.map((item) => {
                                  const subtotal = item.quantity * item.unitPrice;
                                  return {
                                    ...item,
                                    discountPercent: 0,
                                    amount: Math.max(0, Math.round(subtotal * 100) / 100),
                                  };
                                })
                              );
                            }
                          }}
                          className="absolute right-2.5 top-3 text-[#999ca3] hover:text-[#000000]"
                          title="ล้างค่า"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleManualLookup()}
                      disabled={isQuickSyncing}
                      className="px-3.5 py-2.5 bg-[#31393b] hover:bg-[#000000] active:scale-95 text-[#ffffff] rounded-md text-[13px] font-semibold shrink-0 flex items-center gap-1.5 transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                      title="กดเพื่อดึงข้อมูลลูกค้าสดใหม่จาก Google Sheets (ไม่ติดแคช) หรือกด Enter"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isQuickSyncing ? 'animate-spin' : ''}`} />
                      <span>{isQuickSyncing ? 'กำลังดึง...' : 'ดึงข้อมูล'}</span>
                    </button>
                  </div>

                  {/* Suggestions dropdown */}
                  {showCustomerDropdown && (
                    <div className="absolute left-0 right-0 top-full mt-1 bg-[#ffffff] border border-[#999ca3]/55 rounded-xl shadow-2xl z-40 max-h-72 overflow-y-auto divide-y divide-[#999ca3]/20">
                      <div className="p-2.5 bg-[#f8f9fa] text-[13px] font-semibold text-[#31393b] flex items-center justify-between sticky top-0 z-10 border-b border-[#999ca3]/30">
                        <span className="flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-[#e16236]" />
                          <span>เลือกจากฐานข้อมูลลูกค้า ({customers.length} รายการ)</span>
                        </span>
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setShowCustomerDropdown(false);
                          }}
                          className="text-[#999ca3] hover:text-[#000000] font-bold px-1.5 py-0.5 rounded hover:bg-[#ffffff]"
                        >
                          ✕ ปิด
                        </button>
                      </div>
                      {searchCustomers(formData.customerCode, customers).map((cust) => (
                        <div
                          key={cust.id || cust.customerCode}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applyCustomer(cust, true, true);
                          }}
                          className="p-3 hover:bg-[#f8f9fa] cursor-pointer transition-colors text-left group"
                        >
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-mono font-bold px-2 py-0.5 bg-[#31393b] text-[#ffffff] rounded text-[13px]">
                              {cust.customerCode}
                            </span>
                            <span className="font-bold text-sm text-[#000000] truncate group-hover:text-[#e16236]">
                              {cust.name}
                            </span>
                            {cust.discountRate !== undefined && cust.discountRate > 0 ? (
                              <span className="ml-auto text-[13px] font-bold text-[#e16236] bg-[#e16236]/10 px-2 py-0.5 rounded border border-[#e16236]/30 shrink-0">
                                คอลัมน์ J: ลด {cust.discountRate}%
                              </span>
                            ) : (
                              <span className="ml-auto text-[13px] text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/25 px-1.5 py-0.5 rounded shrink-0">
                                คอลัมน์ J: 0%
                              </span>
                            )}
                          </div>
                          <div className="text-[13px] text-[#31393b] flex flex-wrap items-center gap-x-3 gap-y-1">
                            {cust.department && <span className="text-[#31393b] font-medium">สังกัด: {cust.department}</span>}
                            {cust.contactPerson && <span>ผู้ติดต่อ: {cust.contactPerson}</span>}
                            {cust.mobile && <span>โทร: {cust.mobile}</span>}
                            {cust.taxId && <span className="font-mono text-[13px] text-[#31393b]">Tax: {cust.taxId}</span>}
                          </div>
                          <div className="mt-1.5 flex justify-end">
                            <span className="text-[13px] font-semibold text-[#e16236] bg-[#ffffff] border border-[#e16236]/40 px-2.5 py-0.5 rounded shadow-2xs group-hover:bg-[#e16236] group-hover:text-[#ffffff] transition-colors">
                              👉 คลิกเพื่อนำข้อมูลลูกค้านี้มาใส่ในฟอร์ม
                            </span>
                          </div>
                        </div>
                      ))}
                      {searchCustomers(formData.customerCode, customers).length === 0 && (
                        <div className="p-4 text-center text-[#31393b] text-[13px]">
                          <p className="font-medium text-[#31393b]">ไม่พบรหัสลูกค้าที่ตรงกับ "{formData.customerCode}"</p>
                          <div className="mt-2 flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setShowCustomerDropdown(false);
                                setIsCustomerSyncOpen(true);
                              }}
                              className="px-3 py-1.5 bg-[#e16236] text-[#ffffff] rounded text-[13px] font-semibold hover:bg-[#c95128] shadow-xs"
                            >
                              + นำเข้า/ซิงค์ Google Sheets
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {matchedCustomer ? (
                    <div className="mt-1.5 p-2.5 bg-[#f8f9fa] border border-[#999ca3]/40 border-l-4 border-l-[#e16236] rounded-lg text-[13px] text-[#000000] flex items-center justify-between shadow-xs">
                      <div className="flex items-center gap-1.5 truncate">
                        <CheckCircle2 className="w-4 h-4 text-[#e16236] shrink-0" />
                        <span className="font-semibold truncate">
                          เชื่อมต่อ: {matchedCustomer.name}
                        </span>
                      </div>
                      <span className="shrink-0 font-bold bg-[#31393b] text-[#ffffff] px-2 py-0.5 rounded text-[13px]">
                        คอลัมน์ J: {matchedCustomer.discountRate ?? 0}%
                      </span>
                    </div>
                  ) : (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px]">
                      <span className="text-[#31393b] font-medium">ลูกค้ายอดนิยม:</span>
                      {customers.slice(0, 5).map((quickCust) => (
                        <button
                          key={quickCust.customerCode || quickCust.id}
                          type="button"
                          onClick={() => applyCustomer(quickCust, true, true)}
                          className="px-2 py-0.5 bg-[#f8f9fa] hover:bg-[#e16236]/10 text-[#31393b] hover:text-[#e16236] border border-[#999ca3]/35 hover:border-[#e16236]/40 rounded font-medium transition-colors"
                          title={`คลิกเพื่อเลือก ${quickCust.name} (${quickCust.customerCode})`}
                        >
                          ⚡ {quickCust.customerCode} ({quickCust.name.replace(/^(บริษัท|บจก\.)\s*/, '').slice(0, 8)}..)
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Customer Name (col 4) */}
                <div className="sm:col-span-4">
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    ชื่อลูกค้า / นิติบุคคล <span className="text-[#e16236]">*</span>
                  </label>
                  <input
                    type="text"
                    value={formData.customerName || ''}
                    onChange={(e) => setFormData({ ...formData, customerName: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium text-sm text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุชื่อลูกค้าหรือชื่อบริษัท"
                    required
                  />
                  {matchedCustomer?.department && (
                    <p className="text-[13px] text-[#31393b] mt-1 truncate">
                      สังกัด: {matchedCustomer.department}
                    </p>
                  )}
                </div>

                {/* Discount (%) Field: Auto-pull from Col J, Editable Manual Override, Real-time Recalc (col 3) */}
                <div className="sm:col-span-3">
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-bold text-[#000000] flex items-center gap-1">
                      <Percent className="w-3.5 h-3.5 text-[#e16236]" />
                      ส่วนลด (%)
                    </label>
                    {isDiscountOverridden ? (
                      <span className="text-[13px] font-semibold text-[#e16236] bg-[#e16236]/10 px-2 py-0.5 rounded border border-[#e16236]/30">
                        แก้ไขเอง
                      </span>
                    ) : matchedCustomer?.discountRate !== undefined ? (
                      <span className="text-[13px] font-semibold text-[#31393b] bg-[#f8f9fa] px-2 py-0.5 rounded border border-[#999ca3]/35">
                        ดึงจาก คอลัมน์ J ({matchedCustomer.discountRate}%)
                      </span>
                    ) : (
                      <span className="text-[13px] text-[#31393b]">
                        เริ่มต้น 0%
                      </span>
                    )}
                  </div>

                  <div className="relative">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="any"
                      value={discountRateInput}
                      onChange={(e) => handleDiscountChange(e.target.value, true)}
                      onFocus={(e) => e.target.select()}
                      className="w-full pl-3 pr-8 py-2.5 border-2 border-[#e16236]/60 focus:border-[#e16236] rounded-md font-mono font-bold text-sm text-[#000000] bg-[#ffffff] focus:outline-none focus:ring-1 focus:ring-[#e16236] text-right cursor-text tabular-nums"
                      placeholder="0"
                      title="คลิกเพื่อพิมพ์แก้ไขเปอร์เซ็นต์ส่วนลดได้อย่างอิสระ"
                    />
                    <span className="absolute right-3 top-2.5 text-[#999ca3] font-bold font-mono pointer-events-none">
                      %
                    </span>
                  </div>

                  <div className="flex items-center justify-between mt-1.5 text-[13px]">
                    <span className="text-[#31393b]">คำนวณราคาสุทธิ Real-time</span>
                    {matchedCustomer && matchedCustomer.discountRate !== undefined && matchedCustomer.discountRate !== customerDiscountRate && (
                      <button
                        type="button"
                        onClick={() => handleDiscountChange(String(matchedCustomer.discountRate || 0), false)}
                        className="text-[#e16236] hover:text-[#c95128] font-semibold underline"
                        title="คืนค่าเป็นค่าตามคอลัมน์ J"
                      >
                        ↺ รีเซ็ต ({matchedCustomer.discountRate}%)
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Tax ID, Contact Person, Mobile */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-[13px]">
                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    เลขประจำตัวผู้เสียภาษี
                  </label>
                  <input
                    type="text"
                    value={formData.taxId || ''}
                    onChange={(e) => setFormData({ ...formData, taxId: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุเลขประจำตัวผู้เสียภาษี 13 หลัก"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    ชื่อผู้ติดต่อ
                  </label>
                  <input
                    type="text"
                    value={formData.contactPerson || ''}
                    onChange={(e) => setFormData({ ...formData, contactPerson: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุชื่อผู้ติดต่อ"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    เบอร์มือถือ
                  </label>
                  <input
                    type="text"
                    value={formData.mobile || ''}
                    onChange={(e) => setFormData({ ...formData, mobile: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุเบอร์มือถือ"
                  />
                </div>
              </div>

              {/* Phone, Email */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[13px]">
                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    เบอร์โทรศัพท์สำนักงาน
                  </label>
                  <input
                    type="text"
                    value={formData.phone || ''}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุเบอร์โทรสำนักงาน"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    อีเมล (Email)
                  </label>
                  <input
                    type="email"
                    value={formData.email || ''}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md font-mono text-sm focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#000000] bg-[#ffffff]"
                    placeholder="ระบุอีเมล"
                  />
                </div>
              </div>

              {/* Address */}
              <div className="text-[13px]">
                <label className="block font-semibold text-[#31393b] mb-1.5">
                  ที่อยู่ลูกค้า
                </label>
                <textarea
                  rows={2}
                  value={formData.address || ''}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-sm text-[#000000] bg-[#ffffff] leading-relaxed"
                  placeholder="ระบุที่อยู่ออกใบกำกับภาษี / ใบเสนอราคา"
                />
              </div>

              {/* Quick Customer Actions Bar */}
              <div className="pt-2.5 border-t border-[#999ca3]/25 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/35 px-2.5 py-1 rounded-md font-medium">
                    <span className="w-2 h-2 rounded-full bg-[#e16236]"></span>
                    ระบบซิงค์ข้อมูลลูกค้า Real-time ทำงานอัตโนมัติ
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSaveCurrentCustomerToDb}
                    className="px-3.5 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg font-semibold text-[13px] flex items-center gap-1.5 transition-colors shadow-xs"
                    title="บันทึกหรืออัพเดทข้อมูลลูกค้าที่กรอกในฟอร์มนี้ไปยังฐานข้อมูลลูกค้า"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>บันทึกข้อมูลลูกค้านี้ลงฐานข้อมูล</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 5. คำนวณค่าห้องอัตโนมัติทันที (Instant Auto-Calculator) */}
        <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
          <div
            onClick={() => toggleSection('roomCalculator')}
            className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
          >
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
              <h3 className="text-[15px] font-bold text-[#000000]">
                5. คำนวณค่าห้องอัตโนมัติทันที (Instant Auto-Calculator)
              </h3>
              <span className="text-xs text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-2 py-0.5 rounded font-medium">
                ⚡ อัจฉริยะ 1-Click
              </span>
              {collapsedSections.roomCalculator && (
                <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                  ย่ออยู่
                </span>
              )}
            </div>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setIsRoomCatalogModalOpen(true)}
                className="px-2.5 py-1 bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                title="จัดการห้องประชุม แคตตาล็อกราคา และเพิ่มห้องใหม่"
              >
                <Layers className="w-3.5 h-3.5 text-[#31393b]" />
                <span>จัดการห้อง/ราคา ({roomCatalog.length})</span>
              </button>

              <button
                type="button"
                onClick={() => toggleSection('roomCalculator')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors"
                title={collapsedSections.roomCalculator ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
              >
                {collapsedSections.roomCalculator ? (
                  <>
                    <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>กางออก</span>
                  </>
                ) : (
                  <>
                    <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>พับย่อ</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Collapsed Summary Ribbon */}
          {collapsedSections.roomCalculator && (
            <div
              onClick={() => toggleSection('roomCalculator')}
              className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#000000]">⚡ คำนวณค่าห้อง:</span>
                <span>{eventDate ? `📅 ${eventDate}` : 'ยังไม่ระบุวันจัดงาน'}</span>
                <span className="text-[#999ca3]">•</span>
                <span>ส่วนลดปัจจุบัน {customerDiscountRate}%</span>
                <span className="text-[#999ca3]">•</span>
                <span>แคตตาล็อก {roomCatalog.length} ห้อง</span>
              </div>
              <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายคำนวณ
              </span>
            </div>
          )}

          {!collapsedSections.roomCalculator && (() => {
            const initialRoomItem = initialQuotation?.items?.find(
              (it) =>
                Boolean(it.roomId || it.roomName) ||
                it.description?.includes('ค่าเช่าห้อง') ||
                it.description?.includes('ค่าห้อง')
            );
            return (
              <div className="p-5 pt-4">
                <DynamicRoomCalculator
                  eventDate={eventDate}
                  onEventDateChange={(newDate) => {
                    setEventDate(newDate);
                    calculateTermsDates(newDate, paymentTermType);
                  }}
                  customerDiscountRate={customerDiscountRate}
                  onInstantUpdateRoomItem={handleInstantUpdateRoomItem}
                  onAddRoomItem={handleAddRoomItem}
                  onAddMultipleRoomItems={handleAddMultipleRoomItems}
                  onOpenCatalogAdmin={() => setIsRoomCatalogModalOpen(true)}
                  defaultEventTime={eventTime || initialRoomItem?.usageTime || initialRoomItem?.eventTime}
                  onUpdateTimeRange={(timeStr) => setEventTime(timeStr)}
                  initialRoomId={initialRoomItem?.roomId || initialQuotation?.bookingRoomCode}
                  initialRoomName={
                    initialRoomItem?.roomName ||
                    initialQuotation?.bookingRoomName ||
                    initialQuotation?.bookingRoomLabel ||
                    initialRoomItem?.description
                  }
                  initialFloor={initialQuotation?.bookingFloor}
                  initialJobTitle={initialRoomItem?.jobTitle || initialQuotation?.jobTitle || ''}
                  preserveInitialItemsOnMount={Boolean(
                    initialQuotation?.items && initialQuotation.items.length > 0
                  )}
                  preserveSyncKey={
                    initialQuotation?.items && initialQuotation.items.length > 0
                      ? `${initialQuotation.bookingId || initialQuotation.id || ''}_${initialQuotation.items
                          .map((i) => `${i.description}:${i.unitPrice}:${i.discountPercent}:${i.amount}`)
                          .join('|')}`
                      : ''
                  }
                />
              </div>
            );
          })()}
        </div>

        {/* 6. ตารางรายการใบเสนอราคา (Quotation Items Table) */}
        <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
          <div
            onClick={() => toggleSection('itemsTable')}
            className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
          >
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
              <h3 className="text-[15px] font-bold text-[#000000]">
                6. ตารางรายการใบเสนอราคา (Items Table)
              </h3>
              <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/35 px-2 py-0.5 rounded font-mono font-semibold">
                {items.length} รายการ
              </span>
              <span className="text-xs font-mono font-bold text-[#ffffff] bg-[#31393b] px-2 py-0.5 rounded tabular-nums">
                ฿{formatCurrency(totalAmount)}
              </span>
              {collapsedSections.itemsTable && (
                <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                  ย่ออยู่
                </span>
              )}
            </div>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={addItem}
                className="px-3 py-1 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors shadow-2xs"
              >
                <Plus className="w-3.5 h-3.5" />
                เพิ่มแถวรายการ
              </button>

              <button
                type="button"
                onClick={() => toggleSection('itemsTable')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors"
                title={collapsedSections.itemsTable ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
              >
                {collapsedSections.itemsTable ? (
                  <>
                    <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>กางออก</span>
                  </>
                ) : (
                  <>
                    <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>พับย่อ</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Collapsed Summary Ribbon */}
          {collapsedSections.itemsTable && (
            <div
              onClick={() => toggleSection('itemsTable')}
              className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#000000]">📦 {items.length} รายการ:</span>
                <span className="truncate max-w-xs">{items.map(i => i.description).slice(0, 2).join(', ')}{items.length > 2 ? '...' : ''}</span>
                <span className="text-[#999ca3]">•</span>
                <span>ส่วนลด {customerDiscountRate}%</span>
                <span className="text-[#999ca3]">•</span>
                <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 px-1.5 py-0.5 rounded border border-[#e16236]/30 tabular-nums">
                  ราคาสุทธิ ฿{formatCurrency(totalAmount)}
                </span>
              </div>
              <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายจัดการรายการ
              </span>
            </div>
          )}

          {!collapsedSections.itemsTable && (
            <div className="p-5 pt-4 space-y-4">

              {/* Interactive Real-time Discount Control Bar */}
              <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/35 border-l-4 border-l-[#e16236] rounded-xl space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-md bg-[#e16236] text-[#ffffff] flex items-center justify-center font-bold text-sm">
                      %
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 font-bold text-[13px] text-[#000000]">
                        <span>ระบบควบคุมส่วนลดใบเสนอราคา (Discount Rate %)</span>
                        {isDiscountOverridden ? (
                          <span className="text-[13px] font-semibold text-[#e16236] bg-[#e16236]/10 px-2 py-0.5 rounded border border-[#e16236]/30">
                            ✎ แก้ไขเอง (Manual Override)
                          </span>
                        ) : matchedCustomer?.discountRate !== undefined ? (
                          <span className="text-[13px] font-semibold text-[#ffffff] bg-[#31393b] px-2 py-0.5 rounded">
                            ✓ ดึงจาก คอลัมน์ J ({matchedCustomer.discountRate}%)
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[13px] text-[#31393b]">
                        ดึงค่าเริ่มต้นอัตโนมัติจากฐานข้อมูลลูกค้า (คอลัมน์ J) และสามารถพิมพ์แก้ไขตัวเลขเพื่อคำนวณราคาสุทธิแบบ Real-time ได้ทันที
                      </p>
                    </div>
                  </div>

                  {/* Manual Editable Discount Input */}
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[13px] font-semibold text-[#31393b]">ระบุส่วนลด:</span>
                    <div className="relative w-24">
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="any"
                        value={discountRateInput}
                        onChange={(e) => handleDiscountChange(e.target.value, true)}
                        className="w-full pl-2.5 pr-6 py-2 bg-[#ffffff] border-2 border-[#e16236]/60 focus:border-[#e16236] rounded-lg text-right font-mono font-bold text-sm text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236] tabular-nums"
                        placeholder="0"
                      />
                      <span className="absolute right-2.5 top-2.5 text-[#999ca3] font-bold text-[13px] pointer-events-none">
                        %
                      </span>
                    </div>
                  </div>
                </div>

                {/* Preset quick buttons */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#999ca3]/25 text-[13px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13px] text-[#31393b] font-medium">ปุ่มลัดส่วนลด:</span>
                    {[0, 5, 10, 15, 20, 25, 30].map((rate) => (
                      <button
                        type="button"
                        key={rate}
                        onClick={() => handleDiscountChange(String(rate), true)}
                        className={`px-2.5 py-1 rounded text-[13px] font-semibold transition-all ${
                          customerDiscountRate === rate
                            ? 'bg-[#31393b] text-[#ffffff] shadow-xs'
                            : 'bg-[#ffffff] border border-[#999ca3]/35 text-[#31393b] hover:border-[#e16236] hover:text-[#e16236]'
                        }`}
                      >
                        {rate === 0 ? 'ไม่มี (0%)' : `${rate}%`}
                      </button>
                    ))}
                    {matchedCustomer?.discountRate !== undefined && customerDiscountRate !== matchedCustomer.discountRate && (
                      <button
                        type="button"
                        onClick={() => handleDiscountChange(String(matchedCustomer.discountRate || 0), false)}
                        className="px-2.5 py-1 rounded text-[13px] font-bold bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] transition-all ml-1 shadow-xs"
                      >
                        ↺ รีเซ็ตตามคอลัมน์ J ({matchedCustomer.discountRate}%)
                      </button>
                    )}
                  </div>

                  <span className="text-[13px] text-[#31393b] font-medium">
                    {customerDiscountRate > 0
                      ? `กำลังใช้ส่วนลด ${customerDiscountRate}% กับรายการทั้งหมด`
                      : 'ยังไม่มีการคิดส่วนลด (0%)'}
                  </span>
                </div>
              </div>

              {/* Quick Presets: Food & Beverage Catering + Room Catalog */}
              <div className="space-y-3">
                {/* 1. Food & Catering Services Builder Section */}
                <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-3 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">🍱</span>
                      <div>
                        <span className="text-[13px] font-bold text-[#000000] flex items-center gap-1.5">
                          <span>ข้อมูลอาหารและเครื่องดื่ม (F&B / Catering):</span>
                        </span>
                        <p className="text-[13px] text-[#31393b]">ค่าอาหารว่าง (เบรค / Snack Box) และอาหารกลาง (กล่อง / บุฟเฟ่ต์ / ค็อกเทล)</p>
                      </div>
                    </div>
                    
                    <button
                      type="button"
                      onClick={() => setIsFoodCateringModalOpen(true)}
                      className="px-3.5 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-1.5 shadow-xs active:scale-95 transition-all cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#ffffff]" />
                      <span>+ จัดการและเลือกเมนูอาหารละเอียด...</span>
                    </button>
                  </div>

                  {/* 1.1 Quick Selection for Coffee Break */}
                  <div className="space-y-1.5">
                    <div className="text-[13px] font-bold text-[#31393b] flex items-center gap-1.5">
                      <Coffee className="w-4 h-4 text-[#e16236]" />
                      <span>1. ค่าอาหารว่าง (Coffee Break & Snack Box):</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: 'เบรคเช้า 1 เบรค', desc: 'ค่าอาหารว่าง (Coffee Break) 1 เบรค (เช้า)', price: 85, unit: 'ท่าน' },
                        { label: 'เบรคบ่าย 1 เบรค', desc: 'ค่าอาหารว่าง (Coffee Break) 1 เบรค (บ่าย)', price: 85, unit: 'ท่าน' },
                        { label: 'เบรค เช้า+บ่าย 2 เบรค', desc: 'ค่าอาหารว่าง (Coffee Break) 2 เบรค (เช้า + บ่าย)', price: 160, unit: 'ท่าน' },
                        { label: 'Snack Box (เช้า 1 เบรค)', desc: 'ค่าอาหารว่าง (Snack Box) 1 เบรค (เช้า)', price: 75, unit: 'ท่าน' },
                        { label: 'Snack Box (บ่าย 1 เบรค)', desc: 'ค่าอาหารว่าง (Snack Box) 1 เบรค (บ่าย)', price: 75, unit: 'ท่าน' },
                        { label: 'Snack Box (เช้า+บ่าย 2 เบรค)', desc: 'ค่าอาหารว่าง (Snack Box) 2 เบรค (เช้า + บ่าย)', price: 140, unit: 'ท่าน' },
                      ].map((item) => (
                        <button
                          type="button"
                          key={item.label}
                          onClick={() => {
                            hasUserEditedItemsRef.current = true;
                            const disc = 0;
                            const defaultQty = Number(formData.pax) || 30;
                            const subtotal = defaultQty * item.price;
                            const newItem: QuotationItem = {
                              id: `food-snack-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              description: item.desc,
                              quantity: defaultQty,
                              unit: item.unit,
                              unitPrice: item.price,
                              discountPercent: disc,
                              amount: Math.round(subtotal * 100) / 100,
                              usageDate: formData.eventDate || '',
                              eventDate: formData.eventDate || '',
                              usageTime: '',
                              eventTime: '',
                            };
                            setItems((prev) => deduplicateFoodItems([...prev, newItem]));
                            setSyncStatusMsg({
                              type: 'success',
                              text: `เพิ่มรายการ "${item.desc}" (${defaultQty} ${item.unit}) เรียบร้อยแล้ว`,
                            });
                            setTimeout(() => setSyncStatusMsg(null), 3000);
                          }}
                          className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236]/10 border border-[#999ca3]/40 hover:border-[#e16236] text-[#000000] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all shadow-2xs active:scale-95 group"
                          title={`คลิกเพื่อเพิ่ม ${item.desc} (฿${item.price}/${item.unit})`}
                        >
                          <span className="text-[#31393b] font-bold group-hover:text-[#e16236]">+ {item.label}</span>
                          <span className="font-mono text-[13px] bg-[#f8f9fa] text-[#000000] border border-[#999ca3]/25 px-1.5 py-0.5 rounded font-bold tabular-nums">
                            ฿{item.price}/{item.unit}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 1.2 Quick Selection for Main Meals */}
                  <div className="space-y-1.5 pt-2 border-t border-[#999ca3]/25">
                    <div className="text-[13px] font-bold text-[#31393b] flex items-center gap-1.5">
                      <Utensils className="w-4 h-4 text-[#e16236]" />
                      <span>2. อาหารกลาง / อาหารมื้อหลัก (Meal Box / Buffet / Cocktail):</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: 'อาหารกล่อง มื้อกลางวัน', desc: 'ค่าอาหารกล่อง (Meal Box) มื้อกลางวัน', price: 120, unit: 'ท่าน' },
                        { label: 'อาหารกล่อง มื้อเช้า', desc: 'ค่าอาหารกล่อง (Meal Box) มื้อเช้า', price: 100, unit: 'ท่าน' },
                        { label: 'บุฟเฟ่ต์ มื้อกลางวัน', desc: 'ค่าอาหารจัดเลี้ยง (บุฟเฟ่ต์ / Buffet) มื้อกลางวัน', price: 280, unit: 'ท่าน' },
                        { label: 'บุฟเฟ่ต์ มื้อเย็น', desc: 'ค่าอาหารจัดเลี้ยง (บุฟเฟ่ต์ / Buffet) มื้อเย็น', price: 320, unit: 'ท่าน' },
                        { label: 'ค็อกเทล มื้อเย็น', desc: 'ค่าอาหารจัดเลี้ยง (ค็อกเทล / Cocktail) มื้อเย็น', price: 350, unit: 'ท่าน' },
                      ].map((item) => (
                        <button
                          type="button"
                          key={item.label}
                          onClick={() => {
                            hasUserEditedItemsRef.current = true;
                            const disc = 0;
                            const defaultQty = Number(formData.pax) || 30;
                            const subtotal = defaultQty * item.price;
                            const newItem: QuotationItem = {
                              id: `food-meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              description: item.desc,
                              quantity: defaultQty,
                              unit: item.unit,
                              unitPrice: item.price,
                              discountPercent: disc,
                              amount: Math.round(subtotal * 100) / 100,
                              usageDate: formData.eventDate || '',
                              eventDate: formData.eventDate || '',
                              usageTime: '',
                              eventTime: '',
                            };
                            setItems((prev) => deduplicateFoodItems([...prev, newItem]));
                            setSyncStatusMsg({
                              type: 'success',
                              text: `เพิ่มรายการ "${item.desc}" (${defaultQty} ${item.unit}) เรียบร้อยแล้ว`,
                            });
                            setTimeout(() => setSyncStatusMsg(null), 3000);
                          }}
                          className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236]/10 border border-[#999ca3]/40 hover:border-[#e16236] text-[#000000] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all shadow-2xs active:scale-95 group"
                          title={`คลิกเพื่อเพิ่ม ${item.desc} (฿${item.price}/${item.unit})`}
                        >
                          <span className="text-[#31393b] font-bold group-hover:text-[#e16236]">+ {item.label}</span>
                          <span className="font-mono text-[13px] bg-[#f8f9fa] text-[#000000] border border-[#999ca3]/25 px-1.5 py-0.5 rounded font-bold tabular-nums">
                            ฿{item.price}/{item.unit}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 2. Food & Beverage Bring-in Fees Section */}
                <div className="p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-bold text-[#000000] flex items-center gap-1.5">
                      <span>🏷️</span>
                      <span>ค่านำเข้าอาหารและเครื่องดื่ม (Food & Beverage Corkage Fees):</span>
                    </span>
                    <span className="text-[13px] text-[#e16236] bg-[#e16236]/10 px-2.5 py-0.5 rounded font-medium border border-[#e16236]/25">
                      ⚡ คลิกเพื่อเพิ่มในตารางทันที
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {[
                      {
                        name: 'นำเข้าอาหารและเครื่องดื่ม (แบบกล่อง) 25 - 29 ท่าน',
                        shortLabel: 'กล่อง 25-29 ท่าน',
                        price: 500,
                        unit: 'วัน',
                      },
                      {
                        name: 'นำเข้าอาหารและเครื่องดื่ม (แบบกล่อง) 30 - 100 ท่าน',
                        shortLabel: 'กล่อง 30-100 ท่าน',
                        price: 1000,
                        unit: 'วัน',
                      },
                      {
                        name: 'นำเข้าอาหารและเครื่องดื่ม (แบบกล่อง) 100 ท่านขึ้นไป',
                        shortLabel: 'กล่อง 100 ท่านขึ้นไป',
                        price: 1500,
                        unit: 'วัน',
                      },
                      {
                        name: 'นำเข้าอาหารและเครื่องดื่ม (บุฟเฟ่ต์) 2,000 บาท/วัน',
                        shortLabel: 'บุฟเฟ่ต์ (2,000 บ./วัน)',
                        price: 2000,
                        unit: 'วัน',
                      },
                      {
                        name: 'นำเข้าอาหารและเครื่องดื่ม (บุฟเฟ่ต์) 3,000 บาท/วัน',
                        shortLabel: 'บุฟเฟ่ต์ (3,000 บ./วัน)',
                        price: 3000,
                        unit: 'วัน',
                      },
                    ].map((corkage) => (
                      <button
                        type="button"
                        key={corkage.name}
                        onClick={() => {
                          hasUserEditedItemsRef.current = true;
                          const disc = 0;
                          const subtotal = corkage.price;
                          const newItem: QuotationItem = {
                            id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                            description: corkage.name,
                            quantity: 1,
                            unit: corkage.unit,
                            unitPrice: corkage.price,
                            discountPercent: disc,
                            amount: subtotal,
                            usageDate: formData.eventDate || '',
                            eventDate: formData.eventDate || '',
                            usageTime: '',
                            eventTime: '',
                          };
                          setItems((prev) => deduplicateFoodItems([...prev, newItem]));
                          setSyncStatusMsg({
                            type: 'success',
                            text: `เพิ่มรายการ "${corkage.name}" ในราคา ฿${formatCurrency(corkage.price)} เรียบร้อยแล้ว`,
                          });
                          setTimeout(() => setSyncStatusMsg(null), 3000);
                        }}
                        className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236]/10 border border-[#999ca3]/40 hover:border-[#e16236] text-[#000000] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all shadow-2xs active:scale-95 group"
                        title={`${corkage.name} (฿${formatCurrency(corkage.price)} / ${corkage.unit})`}
                      >
                        <span className="text-[#31393b] font-bold group-hover:text-[#e16236]">+ {corkage.shortLabel}</span>
                        <span className="font-mono text-[13px] bg-[#f8f9fa] text-[#000000] border border-[#999ca3]/25 px-1.5 py-0.5 rounded font-bold tabular-nums">
                          ฿{formatCurrency(corkage.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 2. Room & Service Catalog Quick Presets */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-[13px] font-semibold text-[#31393b] uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                      เลือกด่วนจากแคตตาล็อกห้องและบริการอาคาร KX:
                    </span>
                    <button
                      type="button"
                      onClick={() => setIsRoomCatalogModalOpen(true)}
                      className="text-[13px] text-[#e16236] hover:text-[#c95128] underline font-semibold"
                    >
                      + เพิ่ม/แก้ไขห้อง ({roomCatalog.length})
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {roomCatalog.map((room) => (
                      <button
                        type="button"
                        key={room.id}
                        onClick={() => addPresetItem(room)}
                        className="px-3 py-1.5 bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/35 hover:border-[#e16236] rounded-md text-[13px] text-[#31393b] hover:text-[#000000] transition-colors flex items-center gap-1.5 group"
                        title={`${room.name} (${room.unitPrice} บาท/${room.unit})`}
                      >
                        <span>+ {room.name}</span>
                        <span className="font-mono text-[#31393b] group-hover:text-[#e16236] tabular-nums">
                          ({formatCurrency(room.unitPrice)} บ.)
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 3. Customer Frequent Memory & History */}
                {customerPricingPref && customerPricingPref.frequentItems && customerPricingPref.frequentItems.length > 0 && (
                  <div className="p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 border-l-4 border-l-[#31393b] rounded-xl space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[13px] font-bold text-[#000000] flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#e16236]" />
                        <span>ประวัติรายการและราคาที่ "{customerName || formData.customerName}" เคยใช้บ่อย (ระบบจดจำอัตโนมัติ):</span>
                      </span>
                      <span className="text-[13px] bg-[#31393b] text-[#ffffff] px-2.5 py-0.5 rounded font-semibold">
                        ความจำ {customerPricingPref.frequentItems.length} รายการ
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {customerPricingPref.frequentItems.map((fi) => (
                        <button
                          type="button"
                          key={fi.id}
                          onClick={() => {
                            hasUserEditedItemsRef.current = true;
                            const isFood = isFoodOrCateringItem(fi.description);
                            const disc =
                              isFood || isNoDiscountItem(fi.description)
                                ? 0
                                : fi.discountPercent !== undefined
                                ? fi.discountPercent
                                : (customerDiscountRate || 0);
                            const subtotal = fi.unitPrice;
                            const discAmt = (subtotal * disc) / 100;
                            const newItem: QuotationItem = normalizeQuotationItemUnit({
                              id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                              description: fi.description,
                              quantity: 1,
                              unit: fi.unit || 'รายการ',
                              unitPrice: fi.unitPrice,
                              discountPercent: disc,
                              amount: Math.max(0, Math.round((subtotal - discAmt) * 100) / 100),
                              usageDate: formData.eventDate || '',
                              eventDate: formData.eventDate || '',
                              usageTime: isFood ? '' : undefined,
                              eventTime: isFood ? '' : undefined,
                            });
                            setItems((prev) => deduplicateFoodItems([...prev, newItem]));
                            setSyncStatusMsg({
                              type: 'success',
                              text: `ดึงรายการ "${fi.description}" จากความจำ (฿${formatCurrency(fi.unitPrice)}) เรียบร้อยแล้ว`,
                            });
                            setTimeout(() => setSyncStatusMsg(null), 3000);
                          }}
                          className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236]/10 border border-[#999ca3]/40 hover:border-[#e16236] text-[#000000] rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-all shadow-2xs active:scale-95 group cursor-pointer"
                          title={`คลิกเพื่อใส่ ${fi.description} ในราคา ฿${formatCurrency(fi.unitPrice)}`}
                        >
                          <span className="text-[#31393b] font-bold group-hover:text-[#e16236]">+ {fi.description}</span>
                          <span className="font-mono text-[13px] bg-[#f8f9fa] text-[#000000] border border-[#999ca3]/25 px-1.5 py-0.5 rounded font-bold tabular-nums">
                            ฿{formatCurrency(fi.unitPrice)}/{fi.unit || 'รายการ'}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Datalist for Autocompleting Remembered Descriptions */}
              <datalist id="kx-pricing-memory-list">
                {rememberedGlobalItems.map((mem) => (
                  <option key={mem.id} value={mem.description}>
                    ฿{formatCurrency(mem.unitPrice)}/{mem.unit}
                  </option>
                ))}
              </datalist>

              {/* Line Items Header with Consolidate Button */}
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-sm font-bold text-[#000000]">
                  รายการในเอกสาร ({items.length} รายการ):
                </span>
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={handleConsolidateMultiDayItems}
                    className="px-3 py-1.5 bg-[#e16236]/10 hover:bg-[#e16236]/20 text-[#e16236] border border-[#e16236]/30 rounded-md text-[13px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                    title="รวมรายการห้องเดียวกันที่ใช้งานหลายวันให้อยู่ในแถวเดียวกัน (เช่น 1-3 ตุลาคม)"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                    <span>⚡ รวมห้องเดียวกันหลายวัน (เช่น 1-3 ต.ค.)</span>
                  </button>
                )}
              </div>

              {/* Line Items Rows */}
              <div className="space-y-3">
                {items.map((item, index) => {
                  const matchedRoom = findMatchingRoom(item, roomCatalog);
                  const isRoomItem = Boolean(
                    matchedRoom ||
                    item.roomId ||
                    item.description?.includes('ค่าเช่าห้อง') ||
                    item.description?.includes('ค่าห้อง')
                  );
                  const currentRateType = detectRateType(item);
                  const itemDayInfo = getDayType(item.usageDate || item.eventDate || formData.eventDate);
                  const availableFloors = getAvailableFloors(roomCatalog);

                  return (
                    <div
                      key={item.id}
                      className="p-4 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-lg space-y-3 text-[13px] relative group"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-[#31393b] w-7">#{index + 1}</span>
                        <input
                          type="text"
                          list="kx-pricing-memory-list"
                          value={item.description}
                          onChange={(e) => updateItem(item.id, 'description', e.target.value)}
                          className="flex-1 px-3 py-2 border border-[#999ca3]/55 rounded bg-[#ffffff] font-medium text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                          placeholder="รายละเอียดรายการ เช่น ค่าห้อง X11.2 ชั้น 11"
                          required
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => duplicateItem(item)}
                            className="px-2.5 py-1.5 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/40 rounded text-[13px] font-semibold flex items-center gap-1 transition-colors shadow-2xs cursor-pointer"
                            title="คัดลอกรายการนี้เป็นแถวใหม่ (สะดวกเมื่อมีงานหลายวันหรือหลายห้อง)"
                          >
                            <Copy className="w-3.5 h-3.5 text-[#31393b]" />
                            <span className="hidden sm:inline">คัดลอก</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="text-[#999ca3] hover:text-[#e16236] p-1.5 transition-colors cursor-pointer"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* ชื่องานเฉพาะรายการ (Item Job Title) */}
                      {(isRoomItem || Boolean(item.jobTitle)) && (
                        <div className="flex items-center gap-2 pl-9">
                          <label className="text-[13px] font-semibold text-[#31393b] shrink-0">
                            ชื่องาน:
                          </label>
                          <input
                            type="text"
                            value={item.jobTitle || ''}
                            onChange={(e) => updateItem(item.id, 'jobTitle', e.target.value)}
                            className="flex-1 px-3 py-1.5 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                            placeholder="ระบุชื่องานสำหรับรายการนี้ (เช่น สัมมนาประจำปี 2569)"
                          />
                        </div>
                      )}

                      {/* ช่องใส่เมนูคำนวณอัตโนมัติ (ครึ่งวัน / เต็มวัน) - แสดงเฉพาะรายการค่าห้องสัมมนา */}
                      {isRoomItem && (
                        <div className="flex flex-wrap items-center justify-between gap-2.5 bg-[#ffffff] border border-[#e16236]/40 rounded-lg p-2.5 text-[13px]">
                          {/* 1. เลือกห้องในระบบ */}
                          <div className="flex items-center gap-1.5 flex-1 min-w-[210px]">
                            <Building2 className="w-4 h-4 text-[#e16236] shrink-0" />
                            <span className="text-[13px] font-bold text-[#000000] shrink-0">ห้องสัมมนา:</span>
                            <select
                              value={matchedRoom?.id || item.roomId || ''}
                              onChange={(e) => handleSelectRoomForItem(item.id, e.target.value)}
                              className="flex-1 bg-[#ffffff] border border-[#999ca3]/55 rounded px-2.5 py-1.5 text-[13px] font-medium text-[#000000] focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] focus:outline-none cursor-pointer"
                            >
                              <option value="">-- เลือกห้องเพื่อดึงราคาและคำนวณอัตโนมัติ --</option>
                              {availableFloors.map((fl) => (
                                <optgroup key={fl} label={`ชั้น ${fl}`}>
                                  {roomCatalog.filter((r) => r.category === 'room' && r.floor === fl).map((r) => (
                                    <option key={r.id} value={r.id}>
                                      {r.name} ({fl}) • ครึ่งวัน ฿{formatCurrency(r.halfDayPrice || 0)} / เต็มวัน ฿{formatCurrency(r.fullDayPrice || r.unitPrice)}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          </div>

                          {/* 2. เมนูคำนวณเรท ครึ่งวัน หรือ เต็มวัน */}
                          <div className="flex items-center gap-2 shrink-0 flex-wrap">
                            <div className="flex items-center gap-1.5">
                              <Zap className="w-4 h-4 text-[#e16236] shrink-0" />
                              <span className="text-[13px] font-bold text-[#000000] shrink-0">เรทคำนวณ:</span>
                              <select
                                value={currentRateType}
                                onChange={(e) => handleRateTypeChange(item.id, e.target.value as any)}
                                className="bg-[#ffffff] border-2 border-[#e16236]/70 font-bold rounded-md px-2.5 py-1.5 text-[13px] text-[#000000] focus:ring-1 focus:ring-[#e16236] cursor-pointer shadow-2xs hover:border-[#e16236]"
                              >
                                <option value="half_day">🕒 ครึ่งวัน (เช้า 08:00 - 12:00)</option>
                                <option value="half_day_afternoon">🕒 ครึ่งวัน (บ่าย 13:00 - 17:00)</option>
                                <option value="full_day">☀️ เต็มวัน (08:00 - 17:00)</option>
                                <option value="custom">✏️ กำหนดเอง (Custom)</option>
                              </select>
                            </div>

                            {/* Day Type Badge */}
                            <span
                              className={`text-[13px] font-bold px-2 py-0.5 rounded border shrink-0 flex items-center gap-1 ${
                                itemDayInfo.isWeekend
                                  ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                                  : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/40'
                              }`}
                              title={itemDayInfo.isWeekend ? 'คำนวณตามเรทวันเสาร์-อาทิตย์' : 'คำนวณตามเรทวันธรรมดา'}
                            >
                              <span>{itemDayInfo.isWeekend ? '🌴' : '🏢'}</span>
                              <span>{itemDayInfo.isWeekend ? 'เสาร์-อาทิตย์' : 'วันธรรมดา'}</span>
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                      <div>
                        <label className="block text-[13px] text-[#31393b] font-semibold mb-1">
                          จำนวน
                        </label>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          value={item.quantity}
                          onChange={(e) => updateItem(item.id, 'quantity', e.target.value)}
                          className="w-full px-2.5 py-2 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] text-sm text-center font-mono focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-[13px] text-[#31393b] font-semibold mb-1">
                          หน่วย
                        </label>
                        <input
                          type="text"
                          value={item.unit}
                          onChange={(e) => updateItem(item.id, 'unit', e.target.value)}
                          className="w-full px-2.5 py-2 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] text-sm text-center focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                          placeholder="ห้อง, เครื่อง/วัน"
                        />
                      </div>

                      <div>
                        <label className="block text-[13px] text-[#31393b] font-semibold mb-1">
                          ราคา/หน่วย (บาท)
                        </label>
                        <input
                          type="number"
                          step="1"
                          value={item.unitPrice}
                          onChange={(e) => updateItem(item.id, 'unitPrice', e.target.value)}
                          className="w-full px-2.5 py-2 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] text-sm text-right font-mono focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="block text-[13px] text-[#31393b] font-semibold mb-1">
                          ส่วนลด (%)
                        </label>
                        {isNoDiscountItem(item.description) && !(Number(item.discountPercent) > 0) ? (
                          <div className="w-full px-2.5 py-2 border border-[#999ca3]/30 rounded bg-[#ffffff] text-center font-mono text-[#999ca3] text-sm font-semibold select-none" title="รายการนี้ไม่มีส่วนลด">
                            - (ไม่มี)
                          </div>
                        ) : (
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="any"
                            value={item.discountPercent ?? 0}
                            onChange={(e) => updateItem(item.id, 'discountPercent', e.target.value)}
                            className="w-full px-2.5 py-2 border border-[#999ca3]/55 rounded bg-[#ffffff] text-sm text-center font-mono focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] text-[#e16236] font-semibold tabular-nums"
                          />
                        )}
                      </div>
                    </div>

                    {/* Usage Date & Time per line item & Amount */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-[#999ca3]/25 text-[13px]">
                      <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[300px]">
                        {/* 1. วันที่ใช้งาน */}
                        <div className="flex items-center gap-1.5">
                          <label className="font-semibold text-[#31393b] flex items-center gap-1 shrink-0">
                            <Calendar className="w-3.5 h-3.5 text-[#e16236]" />
                            <span>วันที่ใช้งาน:</span>
                          </label>
                          <input
                            type="text"
                            value={item.usageDate || item.eventDate || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateItem(item.id, 'usageDate', val);
                              updateItem(item.id, 'eventDate', val);
                            }}
                            placeholder="เช่น 2026-10-15 หรือ 15-16 ต.ค. 2569"
                            className="w-36 sm:w-40 px-2.5 py-1.5 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[13px] font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                          />
                          <div className="relative shrink-0">
                            <input
                              type="date"
                              value={/^\d{4}-\d{2}-\d{2}$/.test(item.usageDate || item.eventDate || '') ? (item.usageDate || item.eventDate) : ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val) {
                                  updateItem(item.id, 'usageDate', val);
                                  updateItem(item.id, 'eventDate', val);
                                }
                              }}
                              className="w-8 h-7 border border-[#999ca3]/55 rounded cursor-pointer bg-[#ffffff] text-[13px] p-0.5"
                              title="เลือกจากปฏิทิน"
                            />
                          </div>
                        </div>

                        {/* 2. เวลาใช้งาน */}
                        <div className="flex items-center gap-1.5">
                          <label className="font-semibold text-[#31393b] flex items-center gap-1 shrink-0">
                            <Clock className="w-3.5 h-3.5 text-[#31393b]" />
                            <span>เวลาใช้งาน:</span>
                          </label>
                          <input
                            type="text"
                            value={item.usageTime || item.eventTime || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateItem(item.id, 'usageTime', val);
                              updateItem(item.id, 'eventTime', val);
                            }}
                            placeholder="เช่น 08:00 - 12:00"
                            className="w-32 sm:w-36 px-2.5 py-1.5 border border-[#999ca3]/55 rounded bg-[#ffffff] text-[13px] font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-mono"
                          />
                          {/* Quick Preset Buttons for Time */}
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleRateTypeChange(item.id, 'half_day')}
                              className="px-2 py-1 rounded bg-[#ffffff] hover:bg-[#e16236]/10 hover:text-[#e16236] text-[#31393b] border border-[#999ca3]/35 text-[13px] font-medium cursor-pointer transition-colors"
                              title="คำนวณเรทครึ่งวันเช้า 08:00 - 12:00"
                            >
                              เช้า
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRateTypeChange(item.id, 'half_day_afternoon')}
                              className="px-2 py-1 rounded bg-[#ffffff] hover:bg-[#e16236]/10 hover:text-[#e16236] text-[#31393b] border border-[#999ca3]/35 text-[13px] font-medium cursor-pointer transition-colors"
                              title="คำนวณเรทครึ่งวันบ่าย 13:00 - 17:00"
                            >
                              บ่าย
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRateTypeChange(item.id, 'full_day')}
                              className="px-2 py-1 rounded bg-[#ffffff] hover:bg-[#e16236]/10 hover:text-[#e16236] text-[#31393b] border border-[#999ca3]/35 text-[13px] font-medium cursor-pointer transition-colors"
                              title="คำนวณเรทเต็มวัน 08:00 - 17:00"
                            >
                              เต็มวัน
                            </button>
                          </div>
                        </div>

                        {/* Quick Helper Buttons: Same as Doc & +1 Day */}
                        <div className="flex items-center gap-1.5">
                          {formData.eventDate && (item.usageDate !== formData.eventDate && item.eventDate !== formData.eventDate) && (
                            <button
                              type="button"
                              onClick={() => {
                                updateItem(item.id, 'usageDate', formData.eventDate);
                                updateItem(item.id, 'eventDate', formData.eventDate);
                                if (eventTime && !item.usageTime) {
                                  updateItem(item.id, 'usageTime', eventTime);
                                  updateItem(item.id, 'eventTime', eventTime);
                                }
                              }}
                              className="px-2 py-1 rounded bg-[#e16236]/10 hover:bg-[#e16236]/20 border border-[#e16236]/30 text-[#e16236] text-[13px] font-medium cursor-pointer"
                              title="ใช้วันและเวลาเดียวกับเอกสาร"
                            >
                              วันเดียวกับเอกสาร
                            </button>
                          )}

                          {/^\d{4}-\d{2}-\d{2}$/.test(item.usageDate || item.eventDate || '') && (
                            <button
                              type="button"
                              onClick={() => {
                                const cur = item.usageDate || item.eventDate || '';
                                try {
                                  const d = new Date(cur);
                                  d.setDate(d.getDate() + 1);
                                  const next = d.toISOString().split('T')[0];
                                  updateItem(item.id, 'usageDate', next);
                                  updateItem(item.id, 'eventDate', next);
                                } catch (e) {}
                              }}
                              className="px-2 py-1 rounded bg-[#ffffff] hover:bg-[#31393b] hover:text-[#ffffff] border border-[#999ca3]/40 text-[#31393b] text-[13px] font-medium cursor-pointer transition-colors"
                              title="เลื่อนไปวันถัดไป (+1 วัน)"
                            >
                              +1 วัน
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[#31393b]">จำนวนเงินสุทธิ:</span>
                        <span className="font-bold text-[#000000] font-mono text-base tabular-nums">
                          {formatCurrency(item.amount)} บาท
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>

              {/* Total Calculation Card with Live Breakdown & Thai Baht Text */}
              <div className="bg-[#31393b] text-[#ffffff] p-4 sm:p-5 rounded-xl space-y-3 border border-[#000000]/10">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ffffff]/15 pb-3">
                  <div className="space-y-1">
                    <div className="text-[13px] text-[#ffffff]/75">ข้อความตัวอักษรภาษาไทย (คำนวณอัตโนมัติ Real-time):</div>
                    <div className="text-sm sm:text-base font-bold text-[#ffffff]">
                      {arabicToThaiBahtText(totalAmount)}
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="text-[13px] text-[#ffffff]/75">ยอดรวมทั้งสิ้นสุทธิ (Net Total)</div>
                    <div className="text-2xl sm:text-3xl font-bold font-mono tracking-tight text-[#ffffff] tabular-nums">
                      {formatCurrency(totalAmount)} <span className="text-sm font-normal text-[#ffffff]/75">บาท</span>
                    </div>
                  </div>
                </div>

                {/* Subtotal and Discount Breakdown */}
                {totalDiscountSavings > 0 && (
                  <div className="flex flex-wrap items-center justify-between text-[13px] text-[#ffffff]/80 pt-1">
                    <div className="flex items-center gap-3">
                      <span>ยอดก่อนหักส่วนลด: <strong className="text-[#ffffff] font-mono tabular-nums">{formatCurrency(grossSubtotal)}</strong> บาท</span>
                      <span className="text-[#999ca3]/60">•</span>
                      <span className="text-[#e16236] font-semibold">
                        ส่วนลดรวม: <strong className="font-mono tabular-nums">-{formatCurrency(totalDiscountSavings)}</strong> บาท
                        {customerDiscountRate > 0 && ` (${customerDiscountRate}%)`}
                      </span>
                    </div>
                    <span className="text-[13px] text-[#ffffff] font-medium">
                      ✓ ยอดสุทธิและตัวอักษรภาษาไทยคำนวณตามส่วนลดล่าสุดทันที
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 7. กำหนดเงื่อนไขการชำระเงินและผู้ลงนามในเอกสาร (Payment Terms & Signatures) */}
        <div className="bg-[#ffffff] rounded-xl border border-[#999ca3]/35 shadow-2xs overflow-hidden">
          <div
            onClick={() => toggleSection('paymentSignatures')}
            className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] hover:bg-[#f8f9fa] transition-colors cursor-pointer border-b border-[#999ca3]/25 select-none"
          >
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-[#e16236]"></span>
              <h3 className="text-[15px] font-bold text-[#000000]">
                7. กำหนดเงื่อนไขการชำระเงินและผู้ลงนามในเอกสาร (Payment Terms & Signatures)
              </h3>
              {collapsedSections.paymentSignatures && (
                <span className="text-xs text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/30 px-1.5 py-0.5 rounded">
                  ย่ออยู่
                </span>
              )}
            </div>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => calculateTermsDates(eventDate, paymentTermType, true)}
                className="px-2.5 py-1 text-xs font-semibold text-[#31393b] bg-[#f8f9fa] hover:bg-[#ffffff] border border-[#999ca3]/40 rounded-lg flex items-center gap-1.5 transition-colors"
                title="คำนวณวันกำหนดชำระและวันแจ้งยกเว้นใหม่อัตโนมัติตามวันจัดงาน"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#e16236]" />
                <span>คำนวณวันอัตโนมัติ</span>
              </button>

              <button
                type="button"
                onClick={() => toggleSection('paymentSignatures')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#f8f9fa] hover:bg-[#ffffff] text-[#31393b] border border-[#999ca3]/40 transition-colors"
                title={collapsedSections.paymentSignatures ? 'คลิกเพื่อกางออก' : 'คลิกเพื่อพับเก็บ'}
              >
                {collapsedSections.paymentSignatures ? (
                  <>
                    <ChevronsDown className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>กางออก</span>
                  </>
                ) : (
                  <>
                    <ChevronsUp className="w-3.5 h-3.5 text-[#31393b]" />
                    <span>พับย่อ</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Collapsed Summary Ribbon */}
          {collapsedSections.paymentSignatures && (
            <div
              onClick={() => toggleSection('paymentSignatures')}
              className="px-5 py-2.5 bg-[#f8f9fa] hover:bg-[#ffffff] cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs text-[#31393b] border-t border-[#999ca3]/25 transition-colors select-none"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#000000]">
                  💳 {paymentTermType === 'PRIVATE_7_DAYS' ? 'ลูกค้าเอกชน (ก่อนเริ่มงาน 7 วัน)' : 'ลูกค้าราชการ (เครดิต 30 วัน)'}
                </span>
                {paymentDueDate && <span>• ครบกำหนด: {paymentDueDate}</span>}
                <span className="text-[#999ca3]">•</span>
                <span>ผู้จัดทำ: {preparedBy || '-'}</span>
                <span className="text-[#999ca3]">•</span>
                <span>ผู้อนุมัติ: {approvedBy || '-'}</span>
                <span className="text-[#999ca3]">•</span>
                <span>ผู้มีอำนาจลงนาม: {authorizedName || '-'}</span>
              </div>
              <span className="text-xs text-[#e16236] font-semibold hover:underline flex items-center gap-1">
                <ChevronsDown className="w-3 h-3" /> คลิกเพื่อขยายแก้ไข
              </span>
            </div>
          )}

          {!collapsedSections.paymentSignatures && (
            <div className="p-5 pt-4 space-y-4">
              {/* Payment Term Type Selector */}
              <div>
                <label className="block text-[13px] font-semibold text-[#31393b] mb-2">
                  ประเภทลูกค้าและเงื่อนไขการชำระเงิน:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div
                    onClick={() => {
                      setPaymentTermType('PRIVATE_7_DAYS');
                      calculateTermsDates(eventDate, 'PRIVATE_7_DAYS', true);
                    }}
                    className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
                      paymentTermType === 'PRIVATE_7_DAYS'
                        ? 'border-[#e16236] bg-[#e16236]/5 shadow-xs'
                        : 'border-[#999ca3]/35 hover:border-[#999ca3] bg-[#ffffff]'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-bold text-[13px] text-[#000000] flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${paymentTermType === 'PRIVATE_7_DAYS' ? 'bg-[#e16236]' : 'bg-[#999ca3]/50'}`} />
                          ชำระเงิน 100% ก่อนเริ่มงานอย่างน้อย 7 วัน
                        </div>
                        <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
                          ชำระเงินเต็มจำนวน 100% ก่อนเริ่มงานอย่างน้อย 7 วัน
                        </p>
                      </div>
                      {paymentTermType === 'PRIVATE_7_DAYS' && (
                        <Check className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
                      )}
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      setPaymentTermType('GOVERNMENT_30_DAYS');
                      calculateTermsDates(eventDate, 'GOVERNMENT_30_DAYS', true);
                    }}
                    className={`p-4 rounded-xl border-2 cursor-pointer transition-all ${
                      paymentTermType === 'GOVERNMENT_30_DAYS'
                        ? 'border-[#e16236] bg-[#e16236]/5 shadow-xs'
                        : 'border-[#999ca3]/35 hover:border-[#999ca3] bg-[#ffffff]'
                    }`}
                  >
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-bold text-[13px] text-[#000000] flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full ${paymentTermType === 'GOVERNMENT_30_DAYS' ? 'bg-[#e16236]' : 'bg-[#999ca3]/50'}`} />
                          เครดิตวางบิลชำระเงินภายใน 30 วัน
                        </div>
                        <p className="text-[13px] text-[#31393b] mt-1 leading-relaxed">
                          เครดิตวางบิลชำระเงินภายใน 30 วัน
                        </p>
                      </div>
                      {paymentTermType === 'GOVERNMENT_30_DAYS' && (
                        <Check className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5" />
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Automatic Calculation Summary Box */}
              <div className="p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-lg text-[13px] space-y-2">
                <div className="flex items-center justify-between text-[13px] text-[#31393b] font-semibold border-b border-[#999ca3]/25 pb-1.5">
                  <span className="flex items-center gap-1.5 text-[#31393b]">
                    <Calendar className="w-4 h-4 text-[#e16236]" />
                    การคำนวณวันที่อัตโนมัติ (อิงจากวันจัดงาน: <span className="font-mono text-[#000000]">{eventDate || 'ไม่ได้ระบุ'}</span>)
                  </span>
                  <span className="text-[#e16236] font-medium">คำนวณอัตโนมัติเรียบร้อย</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
                  <div>
                    <span className="text-[13px] text-[#31393b] block">
                      กำหนดชำระเงิน ({paymentTermType === 'PRIVATE_7_DAYS' ? 'ก่อนเริ่มงาน 7 วัน' : 'เครดิต 30 วัน'}):
                    </span>
                    <span className="font-mono font-bold text-base text-[#000000] tabular-nums">
                      {paymentDueDate || '-'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[13px] text-[#31393b] block">
                      หากต้องการยกเว้นกรุณาแจ้งล่วงหน้า (อย่างน้อย 14 วัน):
                    </span>
                    <span className="font-mono font-bold text-base text-[#000000] tabular-nums">
                      {cancellationNoticeDate || '-'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[13px]">
                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    วันที่กำหนดชำระเงิน (Payment Due Date)
                  </label>
                  <input
                    type="date"
                    value={paymentDueDate}
                    onChange={(e) => setPaymentDueDate(e.target.value)}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                  <span className="text-[13px] text-[#31393b] mt-1 block">
                    {paymentTermType === 'PRIVATE_7_DAYS'
                      ? 'ลูกค้าเอกชน: ก่อนวันจัดงานอย่างน้อย 7 วัน'
                      : 'ลูกค้าราชการ/มหาวิทยาลัย: เครดิต 30 วัน'}
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-[#31393b] mb-1.5">
                    หากยกเว้น/ยกเลิกแจ้งล่วงหน้า (อย่างน้อย 14 วัน)
                  </label>
                  <input
                    type="date"
                    value={cancellationNoticeDate}
                    onChange={(e) => setCancellationNoticeDate(e.target.value)}
                    className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-sm text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                  <span className="text-[13px] text-[#31393b] mt-1 block">
                    คำนวณย้อนหลัง 14 วันก่อนวันจัดงาน {eventDate ? `(${eventDate})` : ''}
                  </span>
                </div>
              </div>

              {/* Payment Terms Editor & Controller */}
              <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-3.5 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-2">
                  <div className="flex items-center gap-1.5 font-bold text-[#000000] text-[13px]">
                    <FileText className="w-4 h-4 text-[#e16236]" />
                    <span>ข้อความเงื่อนไขการชำระเงิน (Payment Terms Text & Format)</span>
                  </div>
                </div>

                {/* Language Selector for Terms */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#ffffff] p-1.5 rounded-lg border border-[#999ca3]/35">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setTermsActiveTab('th')}
                      className={`px-3 py-1.5 rounded-md text-[13px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                        termsActiveTab === 'th'
                          ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      <span>🇹🇭</span>
                      <span>เงื่อนไขภาษาไทย</span>
                      {customPaymentTermsText && <span className="w-1.5 h-1.5 rounded-full bg-[#e16236]"></span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTermsActiveTab('en')}
                      className={`px-3 py-1.5 rounded-md text-[13px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                        termsActiveTab === 'en'
                          ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      <span>🇬🇧</span>
                      <span>เงื่อนไขภาษาอังกฤษ (English)</span>
                      {customPaymentTermsTextEn && <span className="w-1.5 h-1.5 rounded-full bg-[#e16236]"></span>}
                    </button>
                  </div>

                  {/* Quick Action buttons based on active tab */}
                  <div className="flex items-center gap-1.5">
                    {termsActiveTab === 'th' ? (
                      <button
                        type="button"
                        onClick={() => {
                          const standardText = generateStandardPaymentTerms(
                            paymentTermType,
                            paymentDueDate,
                            cancellationNoticeDate
                          );
                          setCustomPaymentTermsText(standardText);
                          setSyncStatusMsg({
                            type: 'success',
                            text: 'โหลดข้อความเงื่อนไขมาตรฐานภาษาไทยเรียบร้อยแล้ว',
                          });
                          setTimeout(() => setSyncStatusMsg(null), 3000);
                        }}
                        className="px-3 py-1.5 text-[13px] font-semibold text-[#e16236] bg-[#e16236]/10 hover:bg-[#e16236]/20 border border-[#e16236]/30 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
                        title="โหลดข้อความเงื่อนไขมาตรฐานภาษาไทย 5 ข้อพร้อมวันที่คำนวณล่าสุด"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>โหลดข้อความมาตรฐาน (TH)</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const standardEn = generateStandardPaymentTermsEn(
                              paymentTermType,
                              paymentDueDate,
                              cancellationNoticeDate
                            );
                            setCustomPaymentTermsTextEn(standardEn);
                            setSyncStatusMsg({
                              type: 'success',
                              text: 'โหลดข้อความเงื่อนไขมาตรฐานภาษาอังกฤษเรียบร้อยแล้ว',
                            });
                            setTimeout(() => setSyncStatusMsg(null), 3000);
                          }}
                          className="px-3 py-1.5 text-[13px] font-semibold text-[#e16236] bg-[#e16236]/10 hover:bg-[#e16236]/20 border border-[#e16236]/30 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
                          title="โหลดข้อความมาตรฐานภาษาอังกฤษ 5 ข้อพร้อมวันที่คำนวณล่าสุด"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>โหลดข้อความมาตรฐาน (EN)</span>
                        </button>
                        {customPaymentTermsText && (
                          <button
                            type="button"
                            onClick={() => {
                              const translated = translatePhrase(customPaymentTermsText);
                              setCustomPaymentTermsTextEn(translated);
                              setSyncStatusMsg({
                                type: 'success',
                                text: 'แปลข้อความเงื่อนไขจากภาษาไทยเรียบร้อยแล้ว',
                              });
                              setTimeout(() => setSyncStatusMsg(null), 3000);
                            }}
                            className="px-3 py-1.5 text-[13px] font-semibold text-[#ffffff] bg-[#31393b] hover:bg-[#000000] rounded-md flex items-center gap-1.5 transition-colors cursor-pointer"
                            title="คัดลอกและแปลข้อความเงื่อนไขจากภาษาไทยเป็นภาษาอังกฤษ"
                          >
                            <Sparkles className="w-3.5 h-3.5 text-[#e16236]" />
                            <span>แปลจากภาษาไทย</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* Textarea for editing payment terms */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-1 mb-1.5 text-[13px]">
                    <label className="font-semibold text-[#31393b]">
                      {termsActiveTab === 'th' ? 'พิมพ์แก้ไข / เพิ่ม / ลบข้อความเงื่อนไขภาษาไทยแต่ละบรรทัดได้อิสระ:' : 'พิมพ์แก้ไขเงื่อนไขภาษาอังกฤษ (English Payment Terms):'}
                    </label>
                    <span className="text-[#31393b]">
                      {termsActiveTab === 'th' ? '(ระบบจะใส่สัญลักษณ์ • นำหน้าให้อัตโนมัติเมื่อขึ้นบรรทัดใหม่)' : '(Use • bullet points for each condition)'}
                    </span>
                  </div>

                  {termsActiveTab === 'th' ? (
                    <>
                      <textarea
                        rows={6}
                        value={
                          customPaymentTermsText !== ''
                            ? customPaymentTermsText
                            : generateStandardPaymentTerms(
                                paymentTermType,
                                paymentDueDate,
                                cancellationNoticeDate
                              )
                        }
                        onChange={(e) => setCustomPaymentTermsText(e.target.value)}
                        className="w-full text-[13px] font-mono border border-[#999ca3]/55 rounded-lg p-3.5 bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] leading-relaxed shadow-2xs"
                        placeholder="พิมพ์เงื่อนไขการชำระเงินภาษาไทยแต่ละบรรทัด..."
                      />
                      {customPaymentTermsText && (
                        <div className="flex items-center justify-between mt-1.5 text-[13px]">
                          <span className="text-[#e16236] font-medium">
                            ✓ กำลังใช้ข้อความภาษาไทยที่กำหนดเอง (Customized)
                          </span>
                          <button
                            type="button"
                            onClick={() => setCustomPaymentTermsText('')}
                            className="text-[#31393b] hover:text-[#e16236] underline cursor-pointer"
                          >
                            ล้างเพื่อกลับไปใช้ค่าอัตโนมัติตั้งต้น
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <textarea
                        rows={6}
                        value={
                          customPaymentTermsTextEn !== ''
                            ? customPaymentTermsTextEn
                            : generateStandardPaymentTermsEn(
                                paymentTermType,
                                paymentDueDate,
                                cancellationNoticeDate
                              )
                        }
                        onChange={(e) => setCustomPaymentTermsTextEn(e.target.value)}
                        className="w-full text-xs font-mono border border-[#999ca3]/55 rounded-lg p-3 bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] leading-relaxed shadow-2xs"
                        placeholder="Type English payment terms lines here..."
                      />
                      <div className="flex items-center justify-between mt-1 text-xs">
                        {customPaymentTermsTextEn ? (
                          <span className="text-[#e16236] font-medium">
                            ✓ บันทึกข้อความเงื่อนไขภาษาอังกฤษเรียบร้อยแล้ว (Custom English Terms Saved)
                          </span>
                        ) : (
                          <span className="text-[#31393b] font-medium">
                            ℹ กำลังใช้ข้อความมาตรฐานภาษาอังกฤษอัตโนมัติ (Default English Terms)
                          </span>
                        )}
                        {customPaymentTermsTextEn && (
                          <button
                            type="button"
                            onClick={() => setCustomPaymentTermsTextEn('')}
                            className="text-[#999ca3] hover:text-[#e16236] underline cursor-pointer"
                          >
                            รีเซ็ตกลับเป็นภาษาอังกฤษมาตรฐาน
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {/* 2. Styling Controller: Font Size, Alignment, Line Spacing */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 bg-[#ffffff] p-2.5 rounded-lg border border-[#999ca3]/35">
                  {/* Font Size Slider */}
                  <div className="space-y-1 sm:col-span-1">
                    <div className="flex justify-between items-center text-xs font-semibold text-[#31393b]">
                      <span className="flex items-center gap-1">
                        <Type className="w-3.5 h-3.5 text-[#999ca3]" />
                        <span>ขนาดฟอนต์:</span>
                      </span>
                      <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs">
                        {layoutSettings.paymentTermsFontSize || 11}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min="10"
                      max="18"
                      value={layoutSettings.paymentTermsFontSize || 11}
                      onChange={(e) => updateLayout({ paymentTermsFontSize: Number(e.target.value) })}
                      className="w-full accent-[#e16236] cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-1">
                      {[10, 11, 12, 14, 16].map((size) => (
                        <button
                          key={size}
                          type="button"
                          onClick={() => updateLayout({ paymentTermsFontSize: size })}
                          className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors ${
                            (layoutSettings.paymentTermsFontSize || 11) === size
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/40 hover:border-[#e16236]'
                          }`}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Alignment Controller */}
                  <div className="space-y-1 sm:col-span-1">
                    <label className="block text-xs font-semibold text-[#31393b]">
                      จัดตำแหน่งข้อความ (Alignment):
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#f8f9fa] border border-[#999ca3]/30 rounded-md">
                      {(
                        [
                          { id: 'left', label: 'ซ้าย', icon: AlignLeft },
                          { id: 'center', label: 'กลาง', icon: AlignCenter },
                          { id: 'right', label: 'ขวา', icon: AlignRight },
                        ] as const
                      ).map((item) => {
                        const Icon = item.icon;
                        const isSel = (layoutSettings.paymentTermsAlign || 'left') === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => updateLayout({ paymentTermsAlign: item.id })}
                            className={`py-1 text-center rounded flex items-center justify-center gap-1 text-xs font-medium transition-all ${
                              isSel
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Line Height / Spacing Controller */}
                  <div className="space-y-1 sm:col-span-1">
                    <label className="block text-xs font-semibold text-[#31393b]">
                      ระยะห่างบรรทัด (Line Height):
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#f8f9fa] border border-[#999ca3]/30 rounded-md">
                      {(
                        [
                          { id: 'tight', label: 'กระชับ' },
                          { id: 'normal', label: 'ปกติ' },
                          { id: 'relaxed', label: 'โปร่ง' },
                        ] as const
                      ).map((item) => {
                        const isSel = (layoutSettings.paymentTermsLineHeight || 'normal') === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => updateLayout({ paymentTermsLineHeight: item.id })}
                            className={`py-1 text-center rounded text-xs font-medium transition-all ${
                              isSel
                                ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="text-xs">
                <label className="block text-xs font-semibold text-[#31393b] mb-1">
                  หมายเหตุค่าบริการล่วงเวลา
                </label>
                <textarea
                  rows={3}
                  value={overtimeNote}
                  onChange={(e) => setOvertimeNote(e.target.value)}
                  className="w-full text-sm border border-[#999ca3]/55 rounded-md p-2 bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  placeholder="พิมพ์หมายเหตุ 3 บรรทัดที่นี่..."
                />
              </div>

              <div className="text-xs">
                <label className="block text-xs font-semibold text-[#31393b] mb-1">
                  หมายเหตุเพิ่มเติม (แสดงท้ายตารางใบเสนอราคา)
                </label>
                <textarea
                  rows={2}
                  value={specialRemarks}
                  onChange={(e) => setSpecialRemarks(e.target.value)}
                  className="w-full text-sm border border-[#999ca3]/55 rounded-md p-2 bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  placeholder="ระบุหมายเหตุเพิ่มเติม เช่น เงื่อนไขเฉพาะงานหรือรายละเอียดจากการจอง..."
                />
              </div>

              {/* Bank Account & Payment QR Code Editor */}
              <div className="p-4 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-[#e16236]/15 text-[#e16236] flex items-center justify-center font-bold">
                      <QrCode className="w-4 h-4 text-[#e16236]" />
                    </div>
                    <div>
                      <div className="font-bold text-[#000000] text-xs flex items-center gap-1.5">
                        <span>ข้อมูลบัญชีธนาคาร & ตัว QR Code สำหรับชำระเงิน</span>
                        <span className="text-xs text-[#e16236] font-semibold bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded">
                          แก้ไขได้อิสระ
                        </span>
                      </div>
                      <p className="text-xs text-[#31393b]">
                        ระบุเลขที่บัญชี หรืออัปโหลดภาพ QR Code ธนาคาร / แก้ไขรหัส PromptPay
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setBankName('ธนาคารกรุงไทย');
                      setBankBranch('สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี');
                      setBankAccountName('มจธ.สำนักเคเอกซ์');
                      setBankAccountNumber('037-7-14212-0');
                      setQrPromptPayCode('0994000160097');
                      setQrImageUrl('');
                      setQrType('promptpay');
                      setQrCustomPayload('');
                      setSyncStatusMsg({
                        type: 'success',
                        text: 'รีเซ็ตข้อมูลธนาคารและ QR เป็นค่าเริ่มต้น มจธ. สำนักเคเอกซ์ เรียบร้อยแล้ว',
                      });
                      setTimeout(() => setSyncStatusMsg(null), 3000);
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-[#31393b] hover:text-[#000000] bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/40 rounded-md flex items-center gap-1 transition-colors cursor-pointer"
                    title="รีเซ็ตเป็นค่าเริ่มต้นบัญชี มจธ. เคเอกซ์"
                  >
                    <RotateCcw className="w-3 h-3 text-[#e16236]" />
                    <span>รีเซ็ตค่าเริ่มต้น</span>
                  </button>
                </div>

                {/* Payment Language Selector (Requirement 1) */}
                <div className="bg-[#ffffff] p-2.5 rounded-lg border border-[#999ca3]/35 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[#31393b]">ภาษาสำหรับส่วนการชำระเงิน (Payment Language):</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPaymentLanguage('auto')}
                      className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                        paymentLanguage === 'auto'
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs font-bold'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:bg-[#ffffff] border border-[#999ca3]/35'
                      }`}
                    >
                      อัตโนมัติตามเอกสาร (Auto)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentLanguage('th')}
                      className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                        paymentLanguage === 'th'
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs font-bold'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:bg-[#ffffff] border border-[#999ca3]/35'
                      }`}
                    >
                      🇹🇭 ภาษาไทย (Thai)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPaymentLanguage('en')}
                      className={`px-2.5 py-1 rounded text-xs font-semibold transition-all cursor-pointer ${
                        paymentLanguage === 'en'
                          ? 'bg-[#e16236] text-[#ffffff] shadow-2xs font-bold'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:bg-[#ffffff] border border-[#999ca3]/35'
                      }`}
                    >
                      🇬🇧 ภาษาอังกฤษ (English)
                    </button>
                  </div>
                </div>

                {/* 1. Bank Account Details Grid with Thai/English Tabs */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-[#000000]">
                      ข้อมูลบัญชีธนาคาร (Bank Account Details):
                    </span>
                    <div className="flex items-center gap-1 bg-[#ffffff] border border-[#999ca3]/35 p-1 rounded-md">
                      <button
                        type="button"
                        onClick={() => setBankInfoActiveTab('th')}
                        className={`px-2 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                          bankInfoActiveTab === 'th'
                            ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                            : 'bg-transparent text-[#31393b] hover:text-[#000000]'
                        }`}
                      >
                        🇹🇭 ภาษาไทย
                      </button>
                      <button
                        type="button"
                        onClick={() => setBankInfoActiveTab('en')}
                        className={`px-2 py-0.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                          bankInfoActiveTab === 'en'
                            ? 'bg-[#31393b] text-[#ffffff] shadow-2xs font-bold'
                            : 'bg-transparent text-[#31393b] hover:text-[#000000]'
                        }`}
                      >
                        🇬🇧 ภาษาอังกฤษ (English)
                      </button>
                    </div>
                  </div>

                  {bankInfoActiveTab === 'th' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          ธนาคาร (Bank) [ไทย]:
                        </label>
                        <input
                          type="text"
                          value={bankName}
                          onChange={(e) => setBankName(e.target.value)}
                          placeholder="เช่น ธนาคารกรุงไทย"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          สาขา (Branch) [ไทย]:
                        </label>
                        <input
                          type="text"
                          value={bankBranch}
                          onChange={(e) => setBankBranch(e.target.value)}
                          placeholder="เช่น สาขา ม.เทคโนโลยีพระจอมเกล้าธนบุรี"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          ชื่อบัญชี (Account Name) [ไทย]:
                        </label>
                        <input
                          type="text"
                          value={bankAccountName}
                          onChange={(e) => setBankAccountName(e.target.value)}
                          placeholder="เช่น มจธ.สำนักเคเอกซ์"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          เลขที่บัญชี (Account No.) [ใช้ร่วมกัน]:
                        </label>
                        <input
                          type="text"
                          value={bankAccountNumber}
                          onChange={(e) => {
                            setBankAccountNumber(e.target.value);
                            setBankAccountNumberEn(e.target.value);
                          }}
                          placeholder="เช่น 037-7-14212-0"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs font-mono font-bold bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          Bank Name [English]:
                        </label>
                        <input
                          type="text"
                          value={bankNameEn}
                          onChange={(e) => setBankNameEn(e.target.value)}
                          placeholder="e.g. Krungthai Bank Public Co., Ltd."
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          Branch [English]:
                        </label>
                        <input
                          type="text"
                          value={bankBranchEn}
                          onChange={(e) => setBankBranchEn(e.target.value)}
                          placeholder="e.g. King Mongkut's University of Technology Thonburi"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          Account Name [English]:
                        </label>
                        <input
                          type="text"
                          value={bankAccountNameEn}
                          onChange={(e) => setBankAccountNameEn(e.target.value)}
                          placeholder="e.g. KMUTT Knowledge Xchange"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#31393b] mb-1">
                          Account No. [Shared]:
                        </label>
                        <input
                          type="text"
                          value={bankAccountNumberEn}
                          onChange={(e) => {
                            setBankAccountNumberEn(e.target.value);
                            setBankAccountNumber(e.target.value);
                          }}
                          placeholder="e.g. 037-7-14212-0"
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-lg text-xs font-mono font-bold bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. QR Code Mode Selection & Settings */}
                <div className="pt-2 border-t border-[#999ca3]/25">
                  <label className="block text-xs font-semibold text-[#000000] mb-1.5">
                    รูปแบบตัว QR Code ชำระเงิน (Payment QR Format):
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 bg-[#ffffff] border border-[#999ca3]/35 rounded-lg mb-3">
                    <button
                      type="button"
                      onClick={() => setQrType('promptpay')}
                      className={`py-1.5 px-2.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        qrType === 'promptpay'
                          ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-xs'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      <Sparkles className={`w-3.5 h-3.5 ${qrType === 'promptpay' ? 'text-[#e16236]' : 'text-[#999ca3]'}`} />
                      <span>1. PromptPay อัตโนมัติ</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrType('image')}
                      className={`py-1.5 px-2.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        qrType === 'image'
                          ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-xs'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      <Upload className={`w-3.5 h-3.5 ${qrType === 'image' ? 'text-[#e16236]' : 'text-[#999ca3]'}`} />
                      <span>2. อัปโหลดภาพ QR ธนาคาร</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrType('custom_payload')}
                      className={`py-1.5 px-2.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                        qrType === 'custom_payload'
                          ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-xs'
                          : 'text-[#31393b] hover:text-[#000000]'
                      }`}
                    >
                      <Link2 className={`w-3.5 h-3.5 ${qrType === 'custom_payload' ? 'text-[#e16236]' : 'text-[#999ca3]'}`} />
                      <span>3. กำหนดข้อความ/ลิงก์เอง</span>
                    </button>
                  </div>

                  {/* Panel Content based on selected QR mode */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center bg-[#ffffff] p-3 rounded-lg border border-[#999ca3]/35 shadow-2xs">
                    {/* Mode 1: PromptPay ID Input */}
                    {qrType === 'promptpay' && (
                      <div className="sm:col-span-8 space-y-1.5">
                        <label className="block text-xs font-semibold text-[#000000]">
                          รหัสพร้อมเพย์ (เลขประจำตัวผู้เสียภาษี 13 หลัก หรือ เบอร์มือถือ 10 หลัก):
                        </label>
                        <input
                          type="text"
                          value={qrPromptPayCode}
                          onChange={(e) => setQrPromptPayCode(e.target.value.replace(/[^0-9]/g, ''))}
                          placeholder="เช่น 0994000160097 หรือ 0812345678"
                          className="w-full px-3 py-2 border border-[#999ca3]/55 focus:border-[#e16236] rounded-lg text-xs font-mono font-bold text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236]"
                        />
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#31393b]">
                          <span>💡 ปัจจุบัน: <b>{qrPromptPayCode.length === 13 ? 'เลขนิติบุคคล/Tax ID 13 หลัก' : qrPromptPayCode.length === 10 ? 'เบอร์โทรศัพท์ 10 หลัก' : 'รหัสทั่วไป'}</b></span>
                          <span className="text-[#999ca3]">•</span>
                          <span className="text-[#e16236] font-medium">ระบบจะคำนวณยอดเงิน {formatCurrency(totalAmount)} บาท และ Gen ตัว QR Code แบบ EMVCo ให้อัตโนมัติ</span>
                        </div>
                      </div>
                    )}

                    {/* Mode 2: Image Upload */}
                    {qrType === 'image' && (
                      <div className="sm:col-span-8 space-y-2">
                        <label className="block text-xs font-semibold text-[#000000]">
                          อัปโหลดไฟล์ภาพ QR Code ที่แคปจากแอปธนาคาร:
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={qrFileInputRef}
                            type="file"
                            accept="image/*"
                            onChange={handleQRImageUpload}
                            className="hidden"
                            id="qr-file-upload-input"
                          />
                          <label
                            htmlFor="qr-file-upload-input"
                            className="px-3.5 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-xs font-semibold cursor-pointer flex items-center gap-1.5 shadow-2xs transition-colors"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{qrImageUrl ? 'เปลี่ยนรูปภาพ QR' : 'เลือกไฟล์ภาพ QR Code'}</span>
                          </label>
                          {qrImageUrl && (
                            <button
                              type="button"
                              onClick={handleRemoveQRImage}
                              className="px-2.5 py-1.5 bg-[#e16236]/10 hover:bg-[#e16236]/20 text-[#e16236] rounded-lg text-xs font-semibold flex items-center gap-1 border border-[#e16236]/30 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>ลบรูปภาพ</span>
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#999ca3]">
                          รองรับไฟล์ PNG, JPG, WebP ขนาดไม่เกิน 5 MB (แนะนำรูปภาพสี่เหลี่ยมจัตุรัสที่มีความคมชัดสูง)
                        </p>
                      </div>
                    )}

                    {/* Mode 3: Custom Text / URL */}
                    {qrType === 'custom_payload' && (
                      <div className="sm:col-span-8 space-y-1.5">
                        <label className="block text-xs font-semibold text-[#000000]">
                          ข้อความหรือลิงก์ Payment URL สำหรับฝังใน QR Code:
                        </label>
                        <textarea
                          rows={2}
                          value={qrCustomPayload}
                          onChange={(e) => setQrCustomPayload(e.target.value)}
                          placeholder="วางลิงก์หน้าชำระเงิน หรือโค้ด QR ตามต้องการ..."
                          className="w-full px-3 py-1.5 border border-[#999ca3]/55 focus:border-[#e16236] rounded-lg text-xs font-mono text-[#000000] focus:outline-none focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    )}

                    {/* Live Preview Column (col 4) */}
                    <div className="sm:col-span-4 flex flex-col items-center justify-center p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35 text-center">
                      <div className="text-xs text-[#31393b] font-semibold mb-1">
                        ตัวอย่าง QR ที่จะแสดงบนเอกสาร
                      </div>
                      <div className="p-1 bg-[#ffffff] border border-[#999ca3]/40 rounded-xs shadow-2xs">
                        {qrType === 'image' && qrImageUrl ? (
                          <img
                            src={qrImageUrl}
                            alt="QR Preview"
                            className="w-16 h-16 object-contain"
                          />
                        ) : (
                          <QRCodeCanvas
                            value={
                              qrType === 'custom_payload' && qrCustomPayload
                                ? qrCustomPayload
                                : generatePromptPayPayload(qrPromptPayCode || '0994000160097', totalAmount)
                            }
                            size={64}
                          />
                        )}
                      </div>
                      <div className="text-xs text-[#31393b] mt-1 font-mono font-medium">
                        {qrType === 'image' ? (qrImageUrl ? 'ภาพ QR ที่อัปโหลด' : 'ยังไม่ได้อัปโหลดภาพ') : qrType === 'promptpay' ? `${qrPromptPayCode || 'KX'}` : 'Custom QR'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 3. Bank Info Font, Granular Block Sizes & Bold/Normal Weights, and QR Code Size */}
                <div className="pt-3 space-y-3 bg-[#ffffff] p-3.5 rounded-lg border border-[#999ca3]/35 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#999ca3]/25">
                    <div>
                      <span className="font-bold text-[#000000] text-xs flex items-center gap-1.5">
                        <span>⚙️ ปรับแต่งฟอนต์ ขนาดตัวอักษรแต่ละก้อน และความหนา (Font, Size & Weight)</span>
                      </span>
                      <p className="text-xs text-[#31393b]">
                        เลือกปรับขนาดของแต่ละก้อนข้อความได้อิสระ หรือกดปรับให้เท่ากันทุกก้อนในคลิกเดียว พร้อมเลือก ตัวหนา / ตัวปกติ
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const base = layoutSettings.bankFontSize || 10.5;
                          updateLayout({
                            bankTitleFontSize: base,
                            bankLabelFontSize: base,
                            bankDetailsFontSize: base,
                            bankAccountNumberFontSize: base,
                          });
                        }}
                        className="px-2.5 py-1 text-xs font-bold text-[#ffffff] bg-[#31393b] hover:bg-[#000000] rounded-md flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                        title="ปรับขนาดตัวหนังสือทุกก้อนให้เท่ากันเป๊ะตามขนาดหลัก"
                      >
                        <span>⚡ ปรับทุกก้อนให้ขนาดเท่ากัน ({layoutSettings.bankFontSize || 10.5}px)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateLayout({
                          bankFontFamily: 'Sarabun',
                          bankFontSize: 10.5,
                          bankTitleFontSize: undefined,
                          bankTitleBold: true,
                          bankLabelFontSize: undefined,
                          bankLabelBold: true,
                          bankDetailsFontSize: undefined,
                          bankDetailsBold: false,
                          bankAccountNumberFontSize: undefined,
                          bankAccountNumberBold: true,
                          qrSize: 62,
                          paymentBoxHeight: 75.6,
                        })}
                        className="px-2 py-1 text-xs text-[#e16236] hover:text-[#c95128] font-medium underline cursor-pointer"
                      >
                        คืนค่าเริ่มต้น
                      </button>
                    </div>
                  </div>

                  {/* Top Bar: Font Family & Base Uniform Size */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35">
                    <div className="sm:col-span-6">
                      <label className="block text-xs font-semibold text-[#31393b] mb-1">
                        แบบอักษร (Font Family):
                      </label>
                      <select
                        value={layoutSettings.bankFontFamily || 'Sarabun'}
                        onChange={(e) => updateLayout({ bankFontFamily: e.target.value })}
                        className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-xs font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] shadow-2xs"
                      >
                        <option value="Sarabun">🇹🇭 Sarabun (ฟอนต์สารบรรณ มาตรฐานทางการ / แนะนำ)</option>
                        <option value="Trirong">🏛️ Trirong (ฟอนต์มีหัว คลาสสิก)</option>
                        <option value="Prompt">🏢 Prompt (ฟอนต์โมเดิร์น ไร้หัว)</option>
                        <option value="Kanit">🎨 Kanit (ฟอนต์กว้าง โมเดิร์น)</option>
                        <option value="Mitr">✨ Mitr (ฟอนต์โค้งมน เป็นมิตร)</option>
                        <option value="Chakra Petch">⚡ Chakra Petch (ฟอนต์เหลี่ยม คมชัด)</option>
                        <option value="Bai Jamjuree">🌿 Bai Jamjuree (ฟอนต์อ่านง่าย ทรงพรีเมียม)</option>
                        <option value="IBM Plex Sans Thai">💼 IBM Plex Sans Thai (ฟอนต์ธุรกิจสากล)</option>
                        <option value="Noto Sans Thai">🌐 Noto Sans Thai (ฟอนต์มาตรฐานสากล)</option>
                        <option value="system-ui">💻 System UI (ฟอนต์ระบบเครื่อง)</option>
                      </select>
                    </div>

                    <div className="sm:col-span-6">
                      <div className="flex justify-between items-center text-xs mb-1">
                        <span className="font-semibold text-[#31393b]">ขนาดตัวอักษรหลัก (Base Font Size):</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ bankFontSize: Math.max(8, (layoutSettings.bankFontSize || 10.5) - 0.5) })}
                            className="px-1.5 py-0.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                          >
                            -0.5
                          </button>
                          <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs tabular-nums">
                            {layoutSettings.bankFontSize || 10.5}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ bankFontSize: Math.min(16, (layoutSettings.bankFontSize || 10.5) + 0.5) })}
                            className="px-1.5 py-0.5 bg-[#ffffff] hover:bg-[#f8f9fa] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                          >
                            +0.5
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="8"
                        max="16"
                        step="0.5"
                        value={layoutSettings.bankFontSize || 10.5}
                        onChange={(e) => updateLayout({ bankFontSize: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer"
                      />
                    </div>
                  </div>

                  {/* 4 Granular Blocks Customizer ("เลือกก้อนได้เอง และเลือกตัวหนาหรือปกติ") */}
                  <div>
                    <label className="block text-xs font-bold text-[#000000] mb-1.5">
                      ปรับขนาดและรูปแบบแยกตามก้อนข้อความ (Granular Blocks & Bold Styles):
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">

                      {/* Block 1: Header "การชำระเงิน" */}
                      <div className="p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35 flex flex-col justify-between space-y-2">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#000000] text-xs">1. หัวข้อ "การชำระเงิน"</span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankTitleBold: !(layoutSettings.bankTitleBold !== false) })}
                              className={`px-2 py-0.5 rounded text-xs font-bold border transition-colors cursor-pointer ${
                                layoutSettings.bankTitleBold !== false
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                              }`}
                            >
                              {layoutSettings.bankTitleBold !== false ? 'ตัวหนา (B)' : 'ปกติ (N)'}
                            </button>
                          </div>
                          <p className="text-xs text-[#999ca3] mt-0.5">ข้อความหัวเรื่องด้านบน</p>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-[#999ca3]/25">
                          <span className="text-xs text-[#31393b] font-medium">ขนาด:</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankTitleFontSize: Math.max(8, (layoutSettings.bankTitleFontSize || layoutSettings.bankFontSize || 10.5) - 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              -
                            </button>
                            <span className="font-mono font-bold text-[#000000] bg-[#ffffff] border border-[#999ca3]/35 px-1 rounded text-xs tabular-nums">
                              {layoutSettings.bankTitleFontSize || layoutSettings.bankFontSize || 10.5}px
                            </span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankTitleFontSize: Math.min(18, (layoutSettings.bankTitleFontSize || layoutSettings.bankFontSize || 10.5) + 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Block 2: Labels ("โดยการโอนเงิน :", "ชื่อบัญชี :", "เลขที่บัญชี :") */}
                      <div className="p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35 flex flex-col justify-between space-y-2">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#000000] text-xs">2. ป้ายกำกับคำนำหน้า</span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankLabelBold: !(layoutSettings.bankLabelBold !== false) })}
                              className={`px-2 py-0.5 rounded text-xs font-bold border transition-colors cursor-pointer ${
                                layoutSettings.bankLabelBold !== false
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                              }`}
                            >
                              {layoutSettings.bankLabelBold !== false ? 'ตัวหนา (B)' : 'ปกติ (N)'}
                            </button>
                          </div>
                          <p className="text-xs text-[#999ca3] mt-0.5">โดยการโอนเงิน, ชื่อบัญชี, เลขที่บัญชี</p>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-[#999ca3]/25">
                          <span className="text-xs text-[#31393b] font-medium">ขนาด:</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankLabelFontSize: Math.max(8, (layoutSettings.bankLabelFontSize || layoutSettings.bankFontSize || 10.5) - 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              -
                            </button>
                            <span className="font-mono font-bold text-[#000000] bg-[#ffffff] border border-[#999ca3]/35 px-1 rounded text-xs tabular-nums">
                              {layoutSettings.bankLabelFontSize || layoutSettings.bankFontSize || 10.5}px
                            </span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankLabelFontSize: Math.min(18, (layoutSettings.bankLabelFontSize || layoutSettings.bankFontSize || 10.5) + 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Block 3: Details (Bank name, branch, account name) */}
                      <div className="p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35 flex flex-col justify-between space-y-2">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#000000] text-xs">3. ข้อมูลธนาคาร & ชื่อบัญชี</span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankDetailsBold: !layoutSettings.bankDetailsBold })}
                              className={`px-2 py-0.5 rounded text-xs font-bold border transition-colors cursor-pointer ${
                                layoutSettings.bankDetailsBold
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                              }`}
                            >
                              {layoutSettings.bankDetailsBold ? 'ตัวหนา (B)' : 'ปกติ (N)'}
                            </button>
                          </div>
                          <p className="text-xs text-[#999ca3] mt-0.5">ชื่อธนาคาร สาขา และชื่อบัญชี</p>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-[#999ca3]/25">
                          <span className="text-xs text-[#31393b] font-medium">ขนาด:</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankDetailsFontSize: Math.max(8, (layoutSettings.bankDetailsFontSize || layoutSettings.bankFontSize || 10.5) - 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              -
                            </button>
                            <span className="font-mono font-bold text-[#000000] bg-[#ffffff] border border-[#999ca3]/35 px-1 rounded text-xs tabular-nums">
                              {layoutSettings.bankDetailsFontSize || layoutSettings.bankFontSize || 10.5}px
                            </span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankDetailsFontSize: Math.min(18, (layoutSettings.bankDetailsFontSize || layoutSettings.bankFontSize || 10.5) + 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Block 4: Account Number ("037-7-14212-0") */}
                      <div className="p-2.5 bg-[#f8f9fa] rounded-lg border border-[#999ca3]/35 flex flex-col justify-between space-y-2">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#000000] text-xs">4. หมายเลขบัญชี</span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankAccountNumberBold: !(layoutSettings.bankAccountNumberBold !== false) })}
                              className={`px-2 py-0.5 rounded text-xs font-bold border transition-colors cursor-pointer ${
                                layoutSettings.bankAccountNumberBold !== false
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                              }`}
                            >
                              {layoutSettings.bankAccountNumberBold !== false ? 'ตัวหนา (B)' : 'ปกติ (N)'}
                            </button>
                          </div>
                          <p className="text-xs text-[#999ca3] mt-0.5">ตัวเลขบัญชีธนาคาร</p>
                        </div>
                        <div className="flex items-center justify-between pt-1 border-t border-[#999ca3]/25">
                          <span className="text-xs text-[#31393b] font-medium">ขนาด:</span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankAccountNumberFontSize: Math.max(8, (layoutSettings.bankAccountNumberFontSize || layoutSettings.bankFontSize || 10.5) - 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              -
                            </button>
                            <span className="font-mono font-bold text-[#000000] bg-[#ffffff] border border-[#999ca3]/35 px-1 rounded text-xs tabular-nums">
                              {layoutSettings.bankAccountNumberFontSize || layoutSettings.bankFontSize || 10.5}px
                            </span>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankAccountNumberFontSize: Math.min(20, (layoutSettings.bankAccountNumberFontSize || layoutSettings.bankFontSize || 10.5) + 0.5) })}
                              className="px-1.5 py-0.5 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={() => updateLayout({ bankAccountNumberFontSize: undefined })}
                              className="text-xs text-[#e16236] hover:underline px-0.5 cursor-pointer font-semibold"
                              title="ให้ขนาดเท่ากับข้อความอื่นพอดี"
                            >
                              เท่ากัน
                            </button>
                          </div>
                        </div>
                      </div>

                    </div>
                  </div>

                  {/* QR Code Size & Payment Box Height */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[#999ca3]/25">
                    <div>
                      <div className="flex justify-between items-center text-xs mb-1">
                        <label className="font-semibold text-[#31393b] flex items-center gap-1.5">
                          <span>ขนาดตัว QR Code สำหรับชำระเงิน:</span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ autoFitQr: !(layoutSettings.autoFitQr !== false) })}
                            className={`text-xs px-1.5 py-0.5 rounded font-semibold cursor-pointer border transition-colors ${
                              layoutSettings.autoFitQr !== false
                                ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                                : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/55'
                            }`}
                            title="สลับระหว่างปรับอัตโนมัติให้พอดีความสูงกล่อง กับ กำหนดขนาดเอง"
                          >
                            {layoutSettings.autoFitQr !== false ? '✨ พอดีความสูงอัตโนมัติ (เปิดอยู่)' : 'กำหนดขนาดเอง'}
                          </button>
                        </label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLayout({ qrSize: Math.max(36, (layoutSettings.qrSize || 56) - 4), autoFitQr: false })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] hover:bg-[#e16236]/10 border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                          >
                            -4
                          </button>
                          <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs tabular-nums">
                            {layoutSettings.autoFitQr !== false ? 'พอดีกล่อง' : `${layoutSettings.qrSize || 56}px`}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateLayout({ qrSize: Math.min(110, (layoutSettings.qrSize || 56) + 4), autoFitQr: false })}
                            className="px-1.5 py-0.5 bg-[#f8f9fa] hover:bg-[#e16236]/10 border border-[#999ca3]/55 text-[#31393b] rounded text-xs font-mono cursor-pointer transition-colors"
                          >
                            +4
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="36"
                        max="110"
                        step="2"
                        value={layoutSettings.qrSize || 56}
                        onChange={(e) => updateLayout({ qrSize: Number(e.target.value), autoFitQr: false })}
                        className="w-full accent-[#e16236] cursor-pointer"
                      />
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => updateLayout({ autoFitQr: true, qrSize: 56 })}
                          className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                            layoutSettings.autoFitQr !== false
                              ? 'bg-[#e16236] text-[#ffffff] border-[#e16236] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                          }`}
                        >
                          ✨ พอดีความสูงกล่องอัตโนมัติ
                        </button>
                        {[
                          { label: 'เล็ก (48px)', val: 48 },
                          { label: '2 ซม. (56px)', val: 56 },
                          { label: '2.5 ซม. (72px)', val: 72 },
                          { label: '3 ซม. (90px)', val: 90 },
                        ].map((item) => (
                          <button
                            key={item.val}
                            type="button"
                            onClick={() => updateLayout({ qrSize: item.val, autoFitQr: false })}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              layoutSettings.autoFitQr === false && (layoutSettings.qrSize || 56) === item.val
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                            }`}
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Payment Box Height Controller */}
                    <div>
                      <div className="flex justify-between items-center text-xs mb-1">
                        <span className="font-semibold text-[#31393b]">ความสูงช่องชำระเงิน (Box Height):</span>
                        <span className="font-mono font-bold text-[#000000] bg-[#f8f9fa] border border-[#999ca3]/35 px-2 py-0.5 rounded text-xs tabular-nums">
                          {Math.round(layoutSettings.paymentBoxHeight || 75.6)}px (~{((layoutSettings.paymentBoxHeight || 75.6) / 37.795).toFixed(1)} ซม.)
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateLayout({ paymentBoxHeight: 75.6, qrSize: 56, autoFitQr: true })}
                          className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                            Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 75.6) < 1
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                          }`}
                        >
                          2 ซม. (มาตรฐาน)
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ paymentBoxHeight: 94.5, qrSize: 72, autoFitQr: true })}
                          className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                            Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 94.5) < 1
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                          }`}
                        >
                          2.5 ซม.
                        </button>
                        <button
                          type="button"
                          onClick={() => updateLayout({ paymentBoxHeight: 113.4, qrSize: 90, autoFitQr: true })}
                          className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                            Math.abs((layoutSettings.paymentBoxHeight || 75.6) - 113.4) < 1
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                              : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                          }`}
                        >
                          3 ซม.
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-[#999ca3]/25">

                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 font-semibold text-[#000000] text-xs">
                    <PenTool className="w-3.5 h-3.5 text-[#e16236]" />
                    <span>ข้อมูลผู้ลงนาม & รูปภาพลายเซ็น (Signatures & Approval Setup)</span>
                  </div>
                  <span className="text-xs text-[#999ca3]">
                    💡 หากอัปโหลดรูปลายเซ็น ระบบจะแสดงภาพลายเซ็นแทนตัวหนังสือชื่อในเอกสาร A4 ทันที
                  </span>
                </div>

                {/* Signature Image Height & Grid Layout Controller Bar */}
                <div className="p-3 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-2.5 text-xs">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#31393b] whitespace-nowrap flex items-center gap-1">
                        📏 ขนาดความสูงช่องลายเซ็น:
                      </span>
                      <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-2 py-0.5 rounded text-xs tabular-nums">
                        {layoutSettings.signatureHeight || 32}px
                      </span>
                    </div>
                    <div className="flex items-center gap-3 flex-1 max-w-md">
                      <input
                        type="range"
                        min="20"
                        max="64"
                        value={layoutSettings.signatureHeight || 32}
                        onChange={(e) => updateLayout({ signatureHeight: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        {[
                          { label: 'เล็ก', val: 24 },
                          { label: 'ปกติ', val: 32 },
                          { label: 'ขยาย', val: 40 },
                          { label: 'ใหญ่', val: 48 },
                        ].map((item) => (
                          <button
                            key={item.val}
                            type="button"
                            onClick={() => updateLayout({ signatureHeight: item.val })}
                            className={`px-2 py-0.5 text-xs rounded border font-medium transition-colors cursor-pointer ${
                              (layoutSettings.signatureHeight || 32) === item.val
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                            }`}
                          >
                            {item.label} ({item.val}px)
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Grid Columns Layout Selector */}
                  <div className="pt-2 border-t border-[#999ca3]/25 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-[#31393b]">
                        📐 การจัดวางคอลัมน์ตารางลายเซ็น (Signature Columns Layout):
                      </span>
                    </div>
                    <div className="flex items-center gap-1">
                      {[
                        { id: 'auto', label: 'อัตโนมัติ (Auto)' },
                        { id: 2, label: '2 คอลัมน์' },
                        { id: 3, label: '3 คอลัมน์' },
                        { id: 4, label: '4 คอลัมน์' },
                      ].map((colOpt) => {
                        const isSelected = (layoutSettings.signatureGridCols || 'auto') === colOpt.id;
                        return (
                          <button
                            key={colOpt.label}
                            type="button"
                            onClick={() => updateLayout({ signatureGridCols: colOpt.id as any })}
                            className={`px-2.5 py-1 text-xs rounded-md font-medium border transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold shadow-2xs'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                            }`}
                          >
                            {colOpt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className={`grid gap-4 text-[13px] ${viewMode === 'split' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4'}`}>
                  {/* Card 1: Received By / Customer Signature (Image 2) */}
                  <div className={`p-3.5 rounded-lg border transition-all flex flex-col justify-between space-y-2.5 ${
                    receivedByEnabled ? 'bg-[#ffffff] border-[#999ca3]/45 shadow-2xs' : 'bg-[#f8f9fa] border-[#999ca3]/30 opacity-60'
                  }`}>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-[#000000] text-[13px]">
                          <input
                            type="checkbox"
                            checked={receivedByEnabled}
                            onChange={(e) => setReceivedByEnabled(e.target.checked)}
                            className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                          />
                          <UserCheck className="w-4 h-4 text-[#e16236]" />
                          <span>1. ผู้รับบริการ (Received By)</span>
                        </label>
                        <span className={`text-[12px] px-2 py-0.5 rounded font-medium border shrink-0 ${
                          receivedByMode === 'handwrite'
                            ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                            : receivedBySignatureUrl
                            ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                            : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/35'
                        }`}>
                          {receivedByMode === 'handwrite' ? '✍️ เซ็นสด' : receivedBySignatureUrl ? '🖼️ มีภาพ' : '📝 พิมพ์ชื่อ'}
                        </span>
                      </div>

                      {/* Custom Title / Role */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ข้อความตำแหน่ง/หัวข้อ:
                        </label>
                        <input
                          type="text"
                          value={receivedByTitle}
                          onChange={(e) => setReceivedByTitle(e.target.value)}
                          placeholder="เช่น ผู้รับบริการ/Received By"
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] font-medium focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Signer Name Input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ชื่อผู้รับบริการ (ในวงเล็บ):
                        </label>
                        <input
                          type="text"
                          value={receivedByName}
                          onChange={(e) => setReceivedByName(e.target.value)}
                          placeholder="เช่น คุณดนยา โอฬาริกเดช หรือเว้นว่าง..."
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[13px] font-semibold text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Mode Switcher */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          รูปแบบการลงนาม:
                        </label>
                        <div className="grid grid-cols-3 gap-1 bg-[#f8f9fa] border border-[#999ca3]/30 p-0.5 rounded-md">
                          <button
                            type="button"
                            onClick={() => setReceivedByMode('handwrite')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              receivedByMode === 'handwrite'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            ✍️ เซ็นสด
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceivedByMode('image')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              receivedByMode === 'image'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            🖼️ ใส่ภาพ
                          </button>
                          <button
                            type="button"
                            onClick={() => setReceivedByMode('text')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              receivedByMode === 'text'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            📝 พิมพ์ชื่อ
                          </button>
                        </div>
                      </div>

                      {/* Signature Image Box if image mode */}
                      <input
                        type="file"
                        ref={receivedBySigInputRef}
                        onChange={(e) => {
                          handleSignatureUpload(setReceivedBySignatureUrl, e);
                          setReceivedByMode('image');
                        }}
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                      />

                      {receivedByMode === 'image' && (
                        <div className="mb-2">
                          {receivedBySignatureUrl ? (
                            <div className="relative bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md p-2 flex flex-col items-center justify-center">
                              <img
                                src={receivedBySignatureUrl}
                                alt="Received Signature"
                                className="h-10 max-w-full object-contain"
                              />
                              <div className="flex flex-wrap items-center gap-1 mt-1.5 w-full">
                                <button
                                  type="button"
                                  onClick={() => receivedBySigInputRef.current?.click()}
                                  className="flex-1 text-[13px] py-1 px-2 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-center cursor-pointer transition-colors"
                                >
                                  เปลี่ยนภาพ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const inverted = await invertSignatureImage(receivedBySignatureUrl);
                                      setReceivedBySignatureUrl(inverted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-[13px] cursor-pointer transition-colors"
                                  title="สลับสี (ขาว/ดำ)"
                                >
                                  🔄 สลับสี
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const cleaned = await processSignatureDataUrl(receivedBySignatureUrl, { removeWhiteBg: true, convertToBlue: false });
                                      const compacted = (await compactSignatureDataUrl(cleaned, 55 * 1024)) || cleaned;
                                      setReceivedBySignatureUrl(compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[13px] cursor-pointer"
                                  title="ลบพื้นหลังขาว/เทาให้โปร่งใส"
                                >
                                  ✨ ตัดพื้นหลัง
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReceivedBySignatureUrl('');
                                    setReceivedByMode('handwrite');
                                  }}
                                  className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded text-[13px] cursor-pointer"
                                  title="ลบภาพและเปลี่ยนเป็นเว้นเขียนสด"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => receivedBySigInputRef.current?.click()}
                              className="w-full py-2 px-2.5 border border-dashed border-[#999ca3]/65 hover:border-[#e16236] rounded-md bg-[#ffffff] text-[#31393b] flex items-center justify-center gap-1.5 text-[13px] cursor-pointer transition-colors"
                            >
                              <Upload className="w-3.5 h-3.5 text-[#e16236]" />
                              <span>อัปโหลดภาพลายเซ็น</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Date input */}
                      <div className="pt-2 border-t border-[#999ca3]/25">
                        <div className="flex items-center justify-between mb-1 text-[13px] text-[#31393b]">
                          <span>วันที่ลงนาม (Date):</span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReceivedByDate(new Date().toISOString().split('T')[0])}
                              className="text-[13px] text-[#e16236] hover:underline font-semibold cursor-pointer"
                            >
                              วันนี้
                            </button>
                            <span className="text-[#999ca3]/50">|</span>
                            <button
                              type="button"
                              onClick={() => setReceivedByDate('')}
                              className="text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                            >
                              เว้นว่าง
                            </button>
                          </div>
                        </div>
                        <input
                          type="date"
                          value={receivedByDate}
                          onChange={(e) => setReceivedByDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card 2: Prepared By */}
                  <div className={`p-3.5 rounded-lg border transition-all flex flex-col justify-between space-y-2.5 ${
                    preparedByEnabled ? 'bg-[#ffffff] border-[#999ca3]/45 shadow-2xs' : 'bg-[#f8f9fa] border-[#999ca3]/30 opacity-60'
                  }`}>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-[#000000] text-[13px]">
                          <input
                            type="checkbox"
                            checked={preparedByEnabled}
                            onChange={(e) => setPreparedByEnabled(e.target.checked)}
                            className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                          />
                          <UserCheck className="w-4 h-4 text-[#31393b]" />
                          <span>2. ผู้จัดทำ (Prepared By)</span>
                        </label>
                        <span className={`text-[12px] px-2 py-0.5 rounded font-medium border shrink-0 ${
                          preparedByMode === 'handwrite'
                            ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                            : preparedBySignatureUrl
                            ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                            : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/35'
                        }`}>
                          {preparedByMode === 'handwrite' ? '✍️ เซ็นสด' : preparedBySignatureUrl ? '🖼️ มีภาพ' : '📝 พิมพ์ชื่อ'}
                        </span>
                      </div>

                      {/* Title input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ข้อความตำแหน่ง/หัวข้อ:
                        </label>
                        <input
                          type="text"
                          value={preparedByTitle}
                          onChange={(e) => setPreparedByTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] font-medium focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Preset Dropdown with Manage Button */}
                      <div className="mb-2">
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[13px] text-[#31393b] font-medium">
                            เลือกจากรายชื่อมาตรฐาน:
                          </label>
                          <button
                            type="button"
                            onClick={() => setIsManagePreparedByModalOpen(true)}
                            className="text-[13px] text-[#e16236] hover:text-[#c95128] hover:underline flex items-center gap-0.5 font-semibold cursor-pointer"
                            title="แก้ไขชื่อ, ลายเซ็น, ลบชื่อที่ไม่ต้องการ, หรือเพิ่มคนใหม่"
                          >
                            <Settings className="w-3 h-3" />
                            <span>จัดการ/ลบรายชื่อ</span>
                          </button>
                        </div>
                        <select
                          value={
                            preparedByPresets.some((p) => p.name === preparedBy)
                              ? preparedBy
                              : findPreparedPreset(preparedBy, preparedByPresets)?.name || 'custom'
                          }
                          onChange={(e) => handleSelectPreparedByPreset(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium cursor-pointer"
                        >
                          {preparedByPresets.map((preset) => (
                            <option key={preset.name} value={preset.name}>
                              {preset.name} {preset.role ? `(${preset.role})` : ''}
                            </option>
                          ))}
                          <option value="custom">➕ พิมพ์กำหนดชื่อเอง...</option>
                        </select>
                      </div>

                      {/* Custom/Editable Name Input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ชื่อที่แสดงในเอกสาร:
                        </label>
                        <input
                          type="text"
                          value={preparedBy}
                          onChange={(e) => setPreparedBy(e.target.value)}
                          placeholder="พิมพ์ชื่อ-นามสกุล..."
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Mode Switcher */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          รูปแบบการลงนาม:
                        </label>
                        <div className="grid grid-cols-3 gap-1 bg-[#f8f9fa] border border-[#999ca3]/30 p-0.5 rounded-md">
                          <button
                            type="button"
                            onClick={() => setPreparedByMode('handwrite')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              preparedByMode === 'handwrite'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            ✍️ เซ็นสด
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreparedByMode('image')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              preparedByMode === 'image'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            🖼️ ใส่ภาพ
                          </button>
                          <button
                            type="button"
                            onClick={() => setPreparedByMode('text')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              preparedByMode === 'text'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            📝 พิมพ์ชื่อ
                          </button>
                        </div>
                      </div>

                      {/* Signature Image Box */}
                      <input
                        type="file"
                        ref={preparedBySigInputRef}
                        onChange={(e) => {
                          handleSignatureUpload(
                            (url) => {
                              setPreparedBySignatureUrl(url);
                              saveStaffSignature(preparedBy, url);
                            },
                            e,
                            () => setPreparedByMode('image')
                          );
                          setPreparedByMode('image');
                        }}
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                      />

                      {preparedByMode === 'image' && (
                        <div className="mb-2">
                          {preparedBySignatureUrl ? (
                            <div className="relative bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md p-2 flex flex-col items-center justify-center">
                              <img
                                src={preparedBySignatureUrl}
                                alt="Prepared Signature"
                                className="h-11 max-w-full object-contain"
                              />
                              <div className="flex flex-wrap items-center gap-1 mt-1.5 w-full">
                                <button
                                  type="button"
                                  onClick={() => preparedBySigInputRef.current?.click()}
                                  className="flex-1 text-[13px] py-1 px-2 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-center font-medium transition-colors cursor-pointer"
                                >
                                  เปลี่ยนภาพ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const blue = await convertToBlueInk(preparedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(blue, 55 * 1024)) || blue;
                                      setPreparedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('preparedBy', preparedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[13px] font-bold cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกน้ำเงิน (Blue Pen Ink)"
                                >
                                  🔵 หมึกน้ำเงิน
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const black = await convertToBlackInk(preparedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(black, 55 * 1024)) || black;
                                      setPreparedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('preparedBy', preparedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#31393b] border border-[#999ca3]/35 text-[#000000] rounded text-[13px] font-medium cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกดำ (Black Ink)"
                                >
                                  ⚫ หมึกดำ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const cleaned = await processSignatureDataUrl(preparedBySignatureUrl, { removeWhiteBg: true, convertToBlue: false });
                                      const compacted = (await compactSignatureDataUrl(cleaned, 55 * 1024)) || cleaned;
                                      setPreparedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('preparedBy', preparedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded text-[13px] font-medium cursor-pointer"
                                  title="ลบพื้นหลังขาว/เทาให้โปร่งใส"
                                >
                                  ✨ ตัดพื้นหลัง
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const inverted = await invertSignatureImage(preparedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(inverted, 55 * 1024)) || inverted;
                                      setPreparedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('preparedBy', preparedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-[13px] font-medium cursor-pointer"
                                  title="สลับสี (กรณีภาพเป็นสีขาวบนพื้นดำ)"
                                >
                                  🔄 สลับสี
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPreparedBySignatureUrl('');
                                    saveRoleStaffSignature('preparedBy', preparedBy, '');
                                  }}
                                  className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded text-[13px] font-medium transition-colors cursor-pointer"
                                  title="ลบรูปลายเซ็นและกลับไปใช้ข้อความชื่อ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => preparedBySigInputRef.current?.click()}
                                className="w-full py-2 px-2.5 border border-dashed border-[#999ca3]/65 hover:border-[#e16236] rounded-md bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] flex items-center justify-center gap-1.5 transition-colors text-[13px] cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5 text-[#e16236]" />
                                <span>อัปโหลดรูปลายเซ็น</span>
                              </button>
                              {findPreparedPreset(preparedBy, preparedByPresets) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const preset = findPreparedPreset(preparedBy, preparedByPresets);
                                    if (preset) {
                                      setPreparedBySignatureUrl(preset.signatureUrl);
                                      saveRoleStaffSignature('preparedBy', preparedBy, preset.signatureUrl);
                                      setPreparedByMode('image');
                                    }
                                  }}
                                  className="w-full py-1 text-[13px] text-[#e16236] hover:text-[#c95128] hover:underline font-medium text-center cursor-pointer"
                                >
                                  ⚡ โหลดรูปลายเซ็น Preset ของ {preparedBy}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Date input */}
                      <div className="pt-2 border-t border-[#999ca3]/25">
                        <div className="flex items-center justify-between mb-1 text-[13px] text-[#31393b]">
                          <span>วันที่ลงนาม (Date):</span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setPreparedByDate(new Date().toISOString().split('T')[0])}
                              className="text-[13px] text-[#e16236] hover:underline font-semibold cursor-pointer"
                            >
                              วันนี้
                            </button>
                            <span className="text-[#999ca3]/50">|</span>
                            <button
                              type="button"
                              onClick={() => setPreparedByDate('')}
                              className="text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                            >
                              เว้นว่าง
                            </button>
                          </div>
                        </div>
                        <input
                          type="date"
                          value={preparedByDate}
                          onChange={(e) => setPreparedByDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card 3: Approved By */}
                  <div className={`p-3.5 rounded-lg border transition-all flex flex-col justify-between space-y-2.5 ${
                    approvedByEnabled ? 'bg-[#ffffff] border-[#999ca3]/45 shadow-2xs' : 'bg-[#f8f9fa] border-[#999ca3]/30 opacity-60'
                  }`}>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-[#000000] text-[13px]">
                          <input
                            type="checkbox"
                            checked={approvedByEnabled}
                            onChange={(e) => setApprovedByEnabled(e.target.checked)}
                            className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                          />
                          <UserCheck className="w-4 h-4 text-[#31393b]" />
                          <span>3. ผู้ตรวจสอบ (Approved By)</span>
                        </label>
                        <span className={`text-[12px] px-2 py-0.5 rounded font-medium border shrink-0 ${
                          approvedByMode === 'handwrite'
                            ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                            : approvedBySignatureUrl
                            ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                            : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/35'
                        }`}>
                          {approvedByMode === 'handwrite' ? '✍️ เซ็นสด' : approvedBySignatureUrl ? '🖼️ มีภาพ' : '📝 พิมพ์ชื่อ'}
                        </span>
                      </div>

                      {/* Title input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ข้อความตำแหน่ง/หัวข้อ:
                        </label>
                        <input
                          type="text"
                          value={approvedByTitle}
                          onChange={(e) => setApprovedByTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] font-medium focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Preset Dropdown */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          เลือกจากรายชื่อมาตรฐาน (Preset):
                        </label>
                        <select
                          value={
                            PRESET_APPROVED_BY.some((p) => p.name === approvedBy)
                              ? approvedBy
                              : 'custom'
                          }
                          onChange={(e) => handleSelectApprovedByPreset(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium cursor-pointer"
                        >
                          {PRESET_APPROVED_BY.map((preset) => (
                            <option key={preset.name} value={preset.name}>
                              {preset.name} {preset.role ? `(${preset.role})` : ''}
                            </option>
                          ))}
                          <option value="custom">➕ พิมพ์กำหนดชื่อเอง...</option>
                        </select>
                      </div>

                      {/* Custom/Editable Name Input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ชื่อที่แสดงในเอกสาร:
                        </label>
                        <input
                          type="text"
                          value={approvedBy}
                          onChange={(e) => setApprovedBy(e.target.value)}
                          placeholder="พิมพ์ชื่อ-นามสกุล..."
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Mode Switcher */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          รูปแบบการลงนาม:
                        </label>
                        <div className="grid grid-cols-3 gap-1 bg-[#f8f9fa] border border-[#999ca3]/30 p-0.5 rounded-md">
                          <button
                            type="button"
                            onClick={() => setApprovedByMode('handwrite')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              approvedByMode === 'handwrite'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            ✍️ เซ็นสด
                          </button>
                          <button
                            type="button"
                            onClick={() => setApprovedByMode('image')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              approvedByMode === 'image'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            🖼️ ใส่ภาพ
                          </button>
                          <button
                            type="button"
                            onClick={() => setApprovedByMode('text')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              approvedByMode === 'text'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            📝 พิมพ์ชื่อ
                          </button>
                        </div>
                      </div>

                      {/* Signature Image Box */}
                      <input
                        type="file"
                        ref={approvedBySigInputRef}
                        onChange={(e) => {
                          handleSignatureUpload(
                            (url) => {
                              setApprovedBySignatureUrl(url);
                              saveRoleStaffSignature('approvedBy', approvedBy, url);
                            },
                            e,
                            () => setApprovedByMode('image')
                          );
                          setApprovedByMode('image');
                        }}
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                      />

                      {approvedByMode === 'image' && (
                        <div className="mb-2">
                          {approvedBySignatureUrl ? (
                            <div className="relative bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md p-2 flex flex-col items-center justify-center">
                              <img
                                src={approvedBySignatureUrl}
                                alt="Approved Signature"
                                className="h-11 max-w-full object-contain"
                              />
                              <div className="flex flex-wrap items-center gap-1 mt-1.5 w-full">
                                <button
                                  type="button"
                                  onClick={() => approvedBySigInputRef.current?.click()}
                                  className="flex-1 text-[13px] py-1 px-2 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-center font-medium transition-colors cursor-pointer"
                                >
                                  เปลี่ยนภาพ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const blue = await convertToBlueInk(approvedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(blue, 55 * 1024)) || blue;
                                      setApprovedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('approvedBy', approvedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[13px] font-bold cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกน้ำเงิน (Blue Pen Ink)"
                                >
                                  🔵 หมึกน้ำเงิน
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const black = await convertToBlackInk(approvedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(black, 55 * 1024)) || black;
                                      setApprovedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('approvedBy', approvedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#31393b] border border-[#999ca3]/35 text-[#000000] rounded text-[13px] font-medium cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกดำ (Black Ink)"
                                >
                                  ⚫ หมึกดำ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const cleaned = await processSignatureDataUrl(approvedBySignatureUrl, { removeWhiteBg: true, convertToBlue: false });
                                      const compacted = (await compactSignatureDataUrl(cleaned, 55 * 1024)) || cleaned;
                                      setApprovedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('approvedBy', approvedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded text-[13px] font-medium cursor-pointer"
                                  title="ลบพื้นหลังขาว/เทาให้โปร่งใส"
                                >
                                  ✨ ตัดพื้นหลัง
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const inverted = await invertSignatureImage(approvedBySignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(inverted, 55 * 1024)) || inverted;
                                      setApprovedBySignatureUrl(compacted);
                                      saveRoleStaffSignature('approvedBy', approvedBy, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-[13px] font-medium cursor-pointer"
                                  title="สลับสี (กรณีภาพเป็นสีขาวบนพื้นดำ)"
                                >
                                  🔄 สลับสี
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setApprovedBySignatureUrl('');
                                    saveRoleStaffSignature('approvedBy', approvedBy, '');
                                  }}
                                  className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded text-[13px] font-medium transition-colors cursor-pointer"
                                  title="ลบรูปลายเซ็นและกลับไปใช้ข้อความชื่อ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => approvedBySigInputRef.current?.click()}
                                className="w-full py-2 px-2.5 border border-dashed border-[#999ca3]/65 hover:border-[#e16236] rounded-md bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] flex items-center justify-center gap-1.5 transition-colors text-[13px] cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5 text-[#e16236]" />
                                <span>อัปโหลดรูปลายเซ็น</span>
                              </button>
                              {PRESET_APPROVED_BY.find((p) => p.name === approvedBy) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const preset = PRESET_APPROVED_BY.find((p) => p.name === approvedBy);
                                    if (preset) {
                                      setApprovedBySignatureUrl(preset.signatureUrl);
                                      saveRoleStaffSignature('approvedBy', approvedBy, preset.signatureUrl);
                                      setApprovedByMode('image');
                                    }
                                  }}
                                  className="w-full py-1 text-[13px] text-[#e16236] hover:text-[#c95128] hover:underline font-medium text-center cursor-pointer"
                                >
                                  ⚡ โหลดรูปลายเซ็น Preset ของ {approvedBy}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Date input */}
                      <div className="pt-2 border-t border-[#999ca3]/25">
                        <div className="flex items-center justify-between mb-1 text-[13px] text-[#31393b]">
                          <span>วันที่ลงนาม (Date):</span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setApprovedByDate(new Date().toISOString().split('T')[0])}
                              className="text-[13px] text-[#e16236] hover:underline font-semibold cursor-pointer"
                            >
                              วันนี้
                            </button>
                            <span className="text-[#999ca3]/50">|</span>
                            <button
                              type="button"
                              onClick={() => setApprovedByDate('')}
                              className="text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                            >
                              เว้นว่าง
                            </button>
                          </div>
                        </div>
                        <input
                          type="date"
                          value={approvedByDate}
                          onChange={(e) => setApprovedByDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Card 4: Authorized Signature */}
                  <div className={`p-3.5 rounded-lg border transition-all flex flex-col justify-between space-y-2.5 ${
                    authorizedEnabled ? 'bg-[#ffffff] border-[#999ca3]/45 shadow-2xs' : 'bg-[#f8f9fa] border-[#999ca3]/30 opacity-60'
                  }`}>
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <label className="flex items-center gap-1.5 cursor-pointer font-semibold text-[#000000] text-[13px]">
                          <input
                            type="checkbox"
                            checked={authorizedEnabled}
                            onChange={(e) => setAuthorizedEnabled(e.target.checked)}
                            className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                          />
                          <UserCheck className="w-4 h-4 text-[#31393b]" />
                          <span>4. ผู้มีอำนาจลงนาม (Authorized)</span>
                        </label>
                        <span className={`text-[12px] px-2 py-0.5 rounded font-medium border shrink-0 ${
                          authorizedMode === 'handwrite'
                            ? 'bg-[#e16236]/10 text-[#e16236] border-[#e16236]/30'
                            : authorizedSignatureUrl
                            ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                            : 'bg-[#f8f9fa] text-[#31393b] border-[#999ca3]/35'
                        }`}>
                          {authorizedMode === 'handwrite' ? '✍️ เซ็นสด' : authorizedSignatureUrl ? '🖼️ มีภาพ' : '📝 พิมพ์ชื่อ'}
                        </span>
                      </div>

                      {/* Title input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ข้อความตำแหน่ง/หัวข้อ:
                        </label>
                        <input
                          type="text"
                          value={authorizedTitle}
                          onChange={(e) => setAuthorizedTitle(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] font-medium focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Preset Dropdown */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          เลือกจากรายชื่อมาตรฐาน (Preset):
                        </label>
                        <select
                          value={
                            PRESET_AUTHORIZED.some((p) => p.name === authorizedName)
                              ? authorizedName
                              : 'custom'
                          }
                          onChange={(e) => handleSelectAuthorizedPreset(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] font-medium cursor-pointer"
                        >
                          {PRESET_AUTHORIZED.map((preset) => (
                            <option key={preset.name} value={preset.name}>
                              {preset.name} {preset.role ? `(${preset.role})` : ''}
                            </option>
                          ))}
                          <option value="custom">➕ พิมพ์กำหนดชื่อเอง...</option>
                        </select>
                      </div>

                      {/* Custom/Editable Name Input */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          ชื่อที่แสดงในเอกสาร:
                        </label>
                        <input
                          type="text"
                          value={authorizedName}
                          onChange={(e) => setAuthorizedName(e.target.value)}
                          placeholder="พิมพ์ชื่อ-นามสกุล..."
                          className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md bg-[#ffffff] text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>

                      {/* Mode Switcher */}
                      <div className="mb-2">
                        <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                          รูปแบบการลงนาม:
                        </label>
                        <div className="grid grid-cols-3 gap-1 bg-[#f8f9fa] border border-[#999ca3]/30 p-0.5 rounded-md">
                          <button
                            type="button"
                            onClick={() => setAuthorizedMode('handwrite')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              authorizedMode === 'handwrite'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            ✍️ เซ็นสด
                          </button>
                          <button
                            type="button"
                            onClick={() => setAuthorizedMode('image')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              authorizedMode === 'image'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            🖼️ ใส่ภาพ
                          </button>
                          <button
                            type="button"
                            onClick={() => setAuthorizedMode('text')}
                            className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                              authorizedMode === 'text'
                                ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                : 'text-[#31393b] hover:text-[#000000]'
                            }`}
                          >
                            📝 พิมพ์ชื่อ
                          </button>
                        </div>
                      </div>

                      {/* Signature Image Box */}
                      <input
                        type="file"
                        ref={authorizedSigInputRef}
                        onChange={(e) => {
                          handleSignatureUpload(
                            (url) => {
                              setAuthorizedSignatureUrl(url);
                              saveRoleStaffSignature('authorizedSignature', authorizedName, url);
                            },
                            e,
                            () => setAuthorizedMode('image')
                          );
                          setAuthorizedMode('image');
                        }}
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        className="hidden"
                      />

                      {authorizedMode === 'image' && (
                        <div className="mb-2">
                          {authorizedSignatureUrl ? (
                            <div className="relative bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md p-2 flex flex-col items-center justify-center">
                              <img
                                src={authorizedSignatureUrl}
                                alt="Authorized Signature"
                                className="h-11 max-w-full object-contain"
                              />
                              <div className="flex flex-wrap items-center gap-1 mt-1.5 w-full">
                                <button
                                  type="button"
                                  onClick={() => authorizedSigInputRef.current?.click()}
                                  className="flex-1 text-[13px] py-1 px-2 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-center font-medium transition-colors cursor-pointer"
                                >
                                  เปลี่ยนภาพ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const blue = await convertToBlueInk(authorizedSignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(blue, 55 * 1024)) || blue;
                                      setAuthorizedSignatureUrl(compacted);
                                      saveRoleStaffSignature('authorizedSignature', authorizedName, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded text-[13px] font-bold cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกน้ำเงิน (Blue Pen Ink)"
                                >
                                  🔵 หมึกน้ำเงิน
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const black = await convertToBlackInk(authorizedSignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(black, 55 * 1024)) || black;
                                      setAuthorizedSignatureUrl(compacted);
                                      saveRoleStaffSignature('authorizedSignature', authorizedName, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#31393b] border border-[#999ca3]/35 text-[#000000] rounded text-[13px] font-medium cursor-pointer"
                                  title="เปลี่ยนเป็นสีหมึกดำ (Black Ink)"
                                >
                                  ⚫ หมึกดำ
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const cleaned = await processSignatureDataUrl(authorizedSignatureUrl, { removeWhiteBg: true, convertToBlue: false });
                                      const compacted = (await compactSignatureDataUrl(cleaned, 55 * 1024)) || cleaned;
                                      setAuthorizedSignatureUrl(compacted);
                                      saveRoleStaffSignature('authorizedSignature', authorizedName, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded text-[13px] font-medium cursor-pointer"
                                  title="ลบพื้นหลังขาว/เทาให้โปร่งใส"
                                >
                                  ✨ ตัดพื้นหลัง
                                </button>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const inverted = await invertSignatureImage(authorizedSignatureUrl);
                                      const compacted = (await compactSignatureDataUrl(inverted, 55 * 1024)) || inverted;
                                      setAuthorizedSignatureUrl(compacted);
                                      saveRoleStaffSignature('authorizedSignature', authorizedName, compacted);
                                    } catch (e) {}
                                  }}
                                  className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-[13px] font-medium cursor-pointer"
                                  title="สลับสี (กรณีภาพเป็นสีขาวบนพื้นดำ)"
                                >
                                  🔄 สลับสี
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAuthorizedSignatureUrl('');
                                    saveRoleStaffSignature('authorizedSignature', authorizedName, '');
                                  }}
                                  className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded text-[13px] font-medium transition-colors cursor-pointer"
                                  title="ลบรูปลายเซ็นและกลับไปใช้ข้อความชื่อ"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => authorizedSigInputRef.current?.click()}
                                className="w-full py-2 px-2.5 border border-dashed border-[#999ca3]/65 hover:border-[#e16236] rounded-md bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] flex items-center justify-center gap-1.5 transition-colors text-[13px] cursor-pointer"
                              >
                                <Upload className="w-3.5 h-3.5 text-[#e16236]" />
                                <span>อัปโหลดรูปลายเซ็น</span>
                              </button>
                              {PRESET_AUTHORIZED.find((p) => p.name === authorizedName) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const preset = PRESET_AUTHORIZED.find((p) => p.name === authorizedName);
                                    if (preset) {
                                      setAuthorizedSignatureUrl(preset.signatureUrl);
                                      saveRoleStaffSignature('authorizedSignature', authorizedName, preset.signatureUrl);
                                      setAuthorizedMode('image');
                                    }
                                  }}
                                  className="w-full py-1 text-[13px] text-[#e16236] hover:text-[#c95128] hover:underline font-medium text-center cursor-pointer"
                                >
                                  ⚡ โหลดรูปลายเซ็น Preset ของ {authorizedName}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Date input */}
                      <div className="pt-2 border-t border-[#999ca3]/25">
                        <div className="flex items-center justify-between mb-1 text-[13px] text-[#31393b]">
                          <span>วันที่ลงนาม (Date):</span>
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setAuthorizedDate(new Date().toISOString().split('T')[0])}
                              className="text-[13px] text-[#e16236] hover:underline font-semibold cursor-pointer"
                            >
                              วันนี้
                            </button>
                            <span className="text-[#999ca3]/50">|</span>
                            <button
                              type="button"
                              onClick={() => setAuthorizedDate('')}
                              className="text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                            >
                              เว้นว่าง
                            </button>
                          </div>
                        </div>
                        <input
                          type="date"
                          value={authorizedDate}
                          onChange={(e) => setAuthorizedDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Additional Signature Blocks (ใส่ช่องสำหรับเขียนลายเซ็นเพิ่มเติม) */}
                <div className="mt-4 p-4 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl space-y-3.5 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-2.5">
                    <div className="flex items-center gap-2">
                      <PenTool className="w-4 h-4 text-[#e16236]" />
                      <span className="font-bold text-[#000000] text-[13px]">
                        ช่องสำหรับเขียนลายเซ็นเพิ่มเติม (Additional Signatures)
                      </span>
                      <span className="text-[13px] text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-2.5 py-0.5 rounded-full font-bold tabular-nums">
                        {additionalSignatures.length} ช่อง
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const newSig: AdditionalSignatureItem = {
                          id: `add-sig-${Date.now()}`,
                          title: 'พยาน / ผู้ประสานงาน',
                          name: '',
                          mode: 'handwrite',
                          enabled: true,
                        };
                        setAdditionalSignatures((prev) => [...prev, newSig]);
                      }}
                      className="px-3.5 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-bold shadow-2xs flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      + เพิ่มช่องสำหรับเขียนลายเซ็นเพิ่มเติม
                    </button>
                  </div>

                  {/* Quick Role Templates Chips */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
                    <span className="text-[13px] font-semibold text-[#31393b] mr-1 flex items-center gap-1">
                      ⚡ เพิ่มด่วน:
                    </span>
                    {[
                      { title: 'พยาน (Witness)', mode: 'handwrite' as const },
                      { title: 'ผู้อนุมัติโครงการ (Project Approver)', mode: 'handwrite' as const },
                      { title: 'ผู้ประสานงาน (Coordinator)', mode: 'handwrite' as const },
                      { title: 'ผู้สั่งซื้อ / ลูกค้า (Customer Buyer)', mode: 'handwrite' as const },
                      { title: 'ผู้รับมอบอำนาจ (Authorized Representative)', mode: 'handwrite' as const },
                    ].map((tpl) => (
                      <button
                        key={tpl.title}
                        type="button"
                        onClick={() => {
                          const newSig: AdditionalSignatureItem = {
                            id: `add-sig-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
                            title: tpl.title,
                            name: '',
                            mode: tpl.mode,
                            enabled: true,
                          };
                          setAdditionalSignatures((prev) => [...prev, newSig]);
                        }}
                        className="px-3 py-1.5 bg-[#ffffff] hover:bg-[#e16236]/10 hover:border-[#e16236] hover:text-[#e16236] text-[#31393b] border border-[#999ca3]/45 rounded-md text-[13px] font-medium transition-colors shadow-2xs cursor-pointer flex items-center gap-1"
                      >
                        <span>+ {tpl.title}</span>
                      </button>
                    ))}
                  </div>

                  {additionalSignatures.length === 0 ? (
                    <div className="p-3.5 bg-[#ffffff] border border-[#999ca3]/35 rounded-lg text-center text-[#31393b] text-[13px] italic">
                      ยังไม่มีช่องลายเซ็นเพิ่มเติม (สามารถกดปุ่ม "+ เพิ่มช่องสำหรับเขียนลายเซ็นเพิ่มเติม" หรือเลือกปุ่มเพิ่มด่วนด้านบน เพื่อเพิ่มช่องเซ็นชื่อ พยาน ผู้อนุมัติโครงการ หรือผู้รับบริการร่วมได้ตามต้องการ)
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {additionalSignatures.map((extraSig, idx) => (
                        <div
                          key={extraSig.id || idx}
                          className={`p-3.5 rounded-lg border shadow-2xs space-y-2.5 relative transition-all ${
                            extraSig.enabled !== false
                              ? 'bg-[#ffffff] border-[#999ca3]/45'
                              : 'bg-[#f8f9fa] border-[#999ca3]/30 opacity-60'
                          }`}
                        >
                          <div className="flex items-center justify-between border-b border-[#999ca3]/25 pb-2">
                            <label className="flex items-center gap-1.5 cursor-pointer text-[13px] font-bold text-[#000000]">
                              <input
                                type="checkbox"
                                checked={extraSig.enabled !== false}
                                onChange={(e) => {
                                  const list = [...additionalSignatures];
                                  list[idx] = { ...list[idx], enabled: e.target.checked };
                                  setAdditionalSignatures(list);
                                }}
                                className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                              />
                              <span>ช่องลายเซ็นเพิ่มเติม #{idx + 1}</span>
                            </label>

                            <div className="flex items-center gap-1">
                              {/* Reorder Buttons */}
                              {idx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = [...additionalSignatures];
                                    const temp = list[idx - 1];
                                    list[idx - 1] = list[idx];
                                    list[idx] = temp;
                                    setAdditionalSignatures(list);
                                  }}
                                  className="text-[#999ca3] hover:text-[#000000] p-1 rounded hover:bg-[#f8f9fa] cursor-pointer"
                                  title="ย้ายขึ้น"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {idx < additionalSignatures.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = [...additionalSignatures];
                                    const temp = list[idx + 1];
                                    list[idx + 1] = list[idx];
                                    list[idx] = temp;
                                    setAdditionalSignatures(list);
                                  }}
                                  className="text-[#999ca3] hover:text-[#000000] p-1 rounded hover:bg-[#f8f9fa] cursor-pointer"
                                  title="ย้ายลง"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setAdditionalSignatures((prev) => prev.filter((_, i) => i !== idx));
                                }}
                                className="text-[#999ca3] hover:text-rose-600 p-1 rounded hover:bg-rose-50 cursor-pointer"
                                title="ลบช่องนี้"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                              หัวข้อ / ตำแหน่ง:
                            </label>
                            <input
                              type="text"
                              value={extraSig.title}
                              onChange={(e) => {
                                const list = [...additionalSignatures];
                                list[idx] = { ...list[idx], title: e.target.value };
                                setAdditionalSignatures(list);
                              }}
                              placeholder="เช่น พยาน หรือ ผู้อนุมัติงบประมาณ"
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                            />
                          </div>

                          <div>
                            <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                              ชื่อ-นามสกุล (ในวงเล็บ):
                            </label>
                            <input
                              type="text"
                              value={extraSig.name || ''}
                              onChange={(e) => {
                                const list = [...additionalSignatures];
                                list[idx] = { ...list[idx], name: e.target.value };
                                setAdditionalSignatures(list);
                              }}
                              placeholder="พิมพ์ชื่อหรือเว้นว่างไว้เขียนสด..."
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                            />
                          </div>

                          {/* Mode Switcher */}
                          <div>
                            <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                              รูปแบบการลงนาม:
                            </label>
                            <div className="grid grid-cols-3 gap-1 bg-[#f8f9fa] p-0.5 rounded-md border border-[#999ca3]/30">
                              <button
                                type="button"
                                onClick={() => {
                                  const list = [...additionalSignatures];
                                  list[idx] = { ...list[idx], mode: 'handwrite' };
                                  setAdditionalSignatures(list);
                                }}
                                className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                                  (extraSig.mode || 'handwrite') === 'handwrite'
                                    ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                ✍️ เซ็นสด
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const list = [...additionalSignatures];
                                  list[idx] = { ...list[idx], mode: 'image' };
                                  setAdditionalSignatures(list);
                                }}
                                className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                                  extraSig.mode === 'image'
                                    ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                🖼️ ใส่ภาพ
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const list = [...additionalSignatures];
                                  list[idx] = { ...list[idx], mode: 'text' };
                                  setAdditionalSignatures(list);
                                }}
                                className={`py-1.5 text-[13px] rounded font-medium transition-all cursor-pointer ${
                                  extraSig.mode === 'text'
                                    ? 'bg-[#31393b] text-[#ffffff] font-bold shadow-2xs'
                                    : 'text-[#31393b] hover:text-[#000000]'
                                }`}
                              >
                                📝 พิมพ์ชื่อ
                              </button>
                            </div>
                          </div>

                          {/* Image upload box if mode is image */}
                          {extraSig.mode === 'image' && (
                            <div>
                              {extraSig.signatureUrl ? (
                                <div className="relative bg-[#f8f9fa] border border-[#999ca3]/35 rounded-md p-2 flex flex-col items-center justify-center">
                                  <img
                                    src={extraSig.signatureUrl}
                                    alt={extraSig.title}
                                    className="h-10 max-w-full object-contain"
                                  />
                                  <div className="flex flex-wrap items-center gap-1 mt-1.5 w-full">
                                    <label className="flex-1 text-[13px] py-1 px-2 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-center cursor-pointer transition-colors">
                                      เปลี่ยนภาพ
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                        className="hidden"
                                        onChange={async (e) => {
                                          const file = e.target.files?.[0];
                                          if (file) {
                                            try {
                                              const cleaned = await processSignatureFile(file);
                                              const list = [...additionalSignatures];
                                              list[idx] = { ...list[idx], signatureUrl: cleaned, mode: 'image' };
                                              setAdditionalSignatures(list);
                                            } catch (err) {
                                              const reader = new FileReader();
                                              reader.onloadend = () => {
                                                const list = [...additionalSignatures];
                                                list[idx] = { ...list[idx], signatureUrl: reader.result as string, mode: 'image' };
                                                setAdditionalSignatures(list);
                                              };
                                              reader.readAsDataURL(file);
                                            }
                                          }
                                        }}
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const inv = await invertSignatureImage(extraSig.signatureUrl || '');
                                          const list = [...additionalSignatures];
                                          list[idx] = { ...list[idx], signatureUrl: inv };
                                          setAdditionalSignatures(list);
                                        } catch (e) {}
                                      }}
                                      className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/35 text-[#31393b] rounded text-[13px] cursor-pointer transition-colors"
                                      title="สลับสี (ขาว/ดำ)"
                                    >
                                      🔄 สลับสี
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const list = [...additionalSignatures];
                                        list[idx] = { ...list[idx], signatureUrl: '', mode: 'handwrite' };
                                        setAdditionalSignatures(list);
                                      }}
                                      className="px-2 py-1 bg-red-50 hover:bg-red-100 text-red-600 rounded text-[13px] cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <label className="w-full py-2 px-2.5 border border-dashed border-[#999ca3]/65 hover:border-[#e16236] rounded-md bg-[#ffffff] text-[#31393b] flex items-center justify-center gap-1.5 text-[13px] cursor-pointer transition-colors">
                                  <Upload className="w-3.5 h-3.5 text-[#e16236]" />
                                  <span>อัปโหลดภาพลายเซ็น</span>
                                  <input
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                    className="hidden"
                                    onChange={async (e) => {
                                      const file = e.target.files?.[0];
                                      if (file) {
                                        try {
                                          const cleaned = await processSignatureFile(file);
                                          const list = [...additionalSignatures];
                                          list[idx] = { ...list[idx], signatureUrl: cleaned, mode: 'image' };
                                          setAdditionalSignatures(list);
                                        } catch (err) {
                                          const reader = new FileReader();
                                          reader.onloadend = () => {
                                            const list = [...additionalSignatures];
                                            list[idx] = { ...list[idx], signatureUrl: reader.result as string, mode: 'image' };
                                            setAdditionalSignatures(list);
                                          };
                                          reader.readAsDataURL(file);
                                        }
                                      }
                                    }}
                                  />
                                </label>
                              )}
                            </div>
                          )}

                          {/* Date input */}
                          <div className="pt-1.5 border-t border-[#999ca3]/25">
                            <div className="flex items-center justify-between mb-1 text-[13px] text-[#31393b]">
                              <span>วันที่ลงนาม:</span>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = [...additionalSignatures];
                                    list[idx] = { ...list[idx], date: new Date().toISOString().split('T')[0] };
                                    setAdditionalSignatures(list);
                                  }}
                                  className="text-[13px] text-[#e16236] hover:underline font-semibold cursor-pointer"
                                >
                                  วันนี้
                                </button>
                                <span className="text-[#999ca3]/50">|</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = [...additionalSignatures];
                                    list[idx] = { ...list[idx], date: '' };
                                    setAdditionalSignatures(list);
                                  }}
                                  className="text-[13px] text-[#31393b] hover:text-[#000000] cursor-pointer"
                                >
                                  เว้นว่าง
                                </button>
                              </div>
                            </div>
                            <input
                              type="date"
                              value={extraSig.date || ''}
                              onChange={(e) => {
                                const list = [...additionalSignatures];
                                list[idx] = { ...list[idx], date: e.target.value };
                                setAdditionalSignatures(list);
                              }}
                              className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] font-mono text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Section 7: ข้อกำหนดและค่าปรับ หน้า 2 (Page 2 Annex Customizer) */}
        <div className="bg-[#ffffff] p-4 rounded-xl border border-[#999ca3]/35 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between">
            <h3 className="text-[15px] font-bold text-[#000000] flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#e16236]" />
              <span>ส่วนที่ 7: ข้อกำหนดและค่าปรับ (หน้า 2 / Annex Document)</span>
              <span className="text-xs bg-[#e16236]/10 text-[#e16236] border border-[#e16236]/30 font-semibold px-2 py-0.5 rounded-full">
                ปรับแต่งฟอนต์ ขนาด และเนื้อหาได้อิสระ
              </span>
            </h3>
            <button
              type="button"
              onClick={() => setIsAnnexSectionOpen(!isAnnexSectionOpen)}
              className="text-xs text-[#31393b] hover:text-[#000000] flex items-center gap-1 font-semibold px-2.5 py-1 bg-[#f8f9fa] hover:bg-[#e16236]/10 border border-[#999ca3]/35 rounded-md transition-colors cursor-pointer"
            >
              <span>{isAnnexSectionOpen ? 'ซ่อนการปรับแต่ง' : '✏️ เปิดแก้ไขข้อกำหนดหน้า 2'}</span>
              {isAnnexSectionOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>

          {isAnnexSectionOpen && (
            <div className="pt-3 border-t border-[#999ca3]/25 space-y-4 text-xs">
              {/* Typography & Page Sizing Toolbar */}
              <div className="p-3 bg-[#f8f9fa] rounded-xl border border-[#999ca3]/35 space-y-3">
                <div className="font-bold text-[#000000] text-[12px] flex items-center justify-between">
                  <span>🎨 รูปแบบฟอนต์และระยะจัดหน้า 2:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAnnexConfig({
                        title: 'การให้บริการห้องประชุมอาคารเคเอกซ์',
                        section1Title: '1. เงื่อนไขการใช้บริการห้องประชุมอาคารเคเอกซ์',
                        termsText: DEFAULT_ANNEX_TERMS_TEXT,
                        section2Title: '2. ค่าเช่าอุปกรณ์เสริมสำหรับห้องประชุม',
                        equipmentList: DEFAULT_ANNEX_EQUIPMENT,
                        equipmentNote: 'หมายเหตุ : เนื่องด้วยอุปกรณ์มีจำนวนจำกัด หากลูกค้าต้องการใช้อุปกรณ์เสริมสามารถแจ้งในวันที่ออกใบเสนอราคา',
                        section3Title: '3. ค่าปรับ',
                        finesList: DEFAULT_ANNEX_FINES,
                        fontFamily: 'Sarabun',
                        fontSize: 11.5,
                        paddingTop: 36,
                        paddingBottom: 36,
                        paddingLeft: 44,
                        paddingRight: 44,
                        lineHeight: 'normal',
                        showLogo: true,
                      });
                    }}
                    className="text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    ↺ รีเซ็ตกลับเป็นค่าเริ่มต้น KX
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {/* Font Family */}
                  <div>
                    <label className="block text-xs font-semibold text-[#31393b] mb-1">
                      แบบฟอนต์ (Font Family):
                    </label>
                    <select
                      value={annexConfig.fontFamily || 'Sarabun'}
                      onChange={(e) => updateAnnex({ fontFamily: e.target.value })}
                      className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-lg text-xs font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] cursor-pointer"
                    >
                      <option value="Sarabun">Sarabun (สารบรรณ - ทางการ)</option>
                      <option value="Trirong">Trirong (ไตรรงค์ - มีหัว)</option>
                      <option value="Prompt">Prompt (พร้อมท์ - โมเดิร์น)</option>
                      <option value="Kanit">Kanit (คณิต - คมชัด)</option>
                      <option value="Mitr">Mitr (มิตร - สบายตา)</option>
                      <option value="Bai Jamjuree">Bai Jamjuree (จามจุรี)</option>
                      <option value="IBM Plex Sans Thai">IBM Plex Sans Thai</option>
                    </select>
                  </div>

                  {/* Font Size */}
                  <div>
                    <label className="block text-xs font-semibold text-[#31393b] mb-1">
                      ขนาดฟอนต์: <span className="font-mono font-bold text-[#e16236] tabular-nums">{annexConfig.fontSize || 11.5}px</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="range"
                        min="9.5"
                        max="15"
                        step="0.5"
                        value={annexConfig.fontSize || 11.5}
                        onChange={(e) => updateAnnex({ fontSize: Number(e.target.value) })}
                        className="flex-1 accent-[#e16236] cursor-pointer"
                      />
                      <div className="flex gap-1">
                        {[10.5, 11.5, 12.5].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => updateAnnex({ fontSize: sz })}
                            className={`px-1.5 py-0.5 rounded text-xs font-bold border transition-colors cursor-pointer ${
                              (annexConfig.fontSize || 11.5) === sz
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                                : 'bg-[#ffffff] border-[#999ca3]/35 text-[#31393b] hover:border-[#e16236]'
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Line Spacing */}
                  <div>
                    <label className="block text-xs font-semibold text-[#31393b] mb-1">
                      ระยะห่างบรรทัด:
                    </label>
                    <div className="flex gap-1">
                      {[
                        { id: 'tight', label: 'ชิด' },
                        { id: 'normal', label: 'ปกติ' },
                        { id: 'relaxed', label: 'โปร่ง' },
                      ].map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => updateAnnex({ lineHeight: item.id as any })}
                          className={`flex-1 py-1 rounded text-xs font-semibold border transition-colors cursor-pointer ${
                            (annexConfig.lineHeight || 'normal') === item.id
                              ? 'bg-[#31393b] text-[#ffffff] border-[#31393b]'
                              : 'bg-[#ffffff] border-[#999ca3]/35 text-[#31393b] hover:border-[#e16236]'
                          }`}
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Show Logo Checkbox */}
                  <div className="flex items-center gap-2 pt-4">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-[#000000] text-xs">
                      <input
                        type="checkbox"
                        checked={annexConfig.showLogo !== false}
                        onChange={(e) => updateAnnex({ showLogo: e.target.checked })}
                        className="rounded accent-[#e16236] focus:ring-0 w-4 h-4 cursor-pointer"
                      />
                      <span>แสดงโลโก้บนหัวเอกสาร</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* 🖼️ แผงควบคุมรูปภาพโลโก้ & ข้อความหัวกระดาษหน้า 2 */}
              <div className="p-4 bg-[#ffffff] border border-[#999ca3]/35 rounded-xl space-y-4 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#999ca3]/25 pb-2.5">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-[#e16236]" />
                    <span className="font-bold text-[#000000] text-xs sm:text-sm">
                      รูปภาพโลโก้ & ข้อความหัวกระดาษหน้า 2 (Header Logo & Custom Texts)
                    </span>
                  </div>
                  <span className="text-xs text-[#999ca3]">
                    💡 ปรับเปลี่ยนรูปภาพ ขนาด ตำแหน่ง และพิมพ์ข้อความหัวกระดาษสำหรับหน้า 2 ได้อย่างอิสระ
                  </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
                  {/* Left Column: Logo Upload, Sizing & Alignment (6 cols) */}
                  <div className="lg:col-span-6 space-y-3 bg-[#f8f9fa] p-3.5 rounded-xl border border-[#999ca3]/35">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1.5 text-xs">
                        <ImageIcon className="w-3.5 h-3.5 text-[#e16236]" />
                        <span>รูปภาพโลโก้หัวกระดาษหน้า 2:</span>
                      </label>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 cursor-pointer text-xs font-medium text-[#31393b]">
                          <input
                            type="checkbox"
                            checked={annexConfig.showLogo !== false}
                            onChange={(e) => updateAnnex({ showLogo: e.target.checked })}
                            className="rounded accent-[#e16236] focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                          />
                          <span>แสดงรูปโลโก้</span>
                        </label>
                      </div>
                    </div>

                    {/* Logo Preview and Upload Controls */}
                    <div className="flex items-center gap-3">
                      <div className="w-24 h-18 rounded-lg border-2 border-dashed border-[#999ca3]/55 bg-[#ffffff] flex items-center justify-center overflow-hidden p-1 shrink-0 relative group shadow-2xs">
                        {(annexConfig.logoUrl || logoUrl) ? (
                          <>
                            <img
                              src={annexConfig.logoUrl || logoUrl}
                              alt="Logo preview"
                              className="max-h-full max-w-full object-contain"
                            />
                            {annexConfig.logoUrl && (
                              <button
                                type="button"
                                onClick={() => updateAnnex({ logoUrl: '' })}
                                className="absolute -top-1.5 -right-1.5 bg-rose-500 text-white rounded-full p-0.5 hover:bg-rose-600 shadow-xs cursor-pointer"
                                title="ลบภาพโลโก้หน้า 2"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </>
                        ) : (
                          <div className="text-center">
                            <KXLogo size="sm" />
                            <span className="text-xs text-[#999ca3] block font-medium mt-1">โลโก้ KX</span>
                          </div>
                        )}
                      </div>

                      <div className="flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-md text-xs font-medium transition-colors shadow-2xs">
                            <Upload className="w-3.5 h-3.5" />
                            <span>{annexConfig.logoUrl ? 'เปลี่ยนรูปโลโก้' : 'อัปโหลดรูปโลโก้'}</span>
                            <input
                              ref={annexLogoInputRef}
                              type="file"
                              accept="image/*"
                              onChange={handleAnnexLogoUpload}
                              className="hidden"
                            />
                          </label>

                          {logoUrl && !annexConfig.logoUrl && (
                            <span className="text-xs text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-2 py-1 rounded font-medium">
                              ⚡ ซิงค์รูปเดียวกับหน้า 1
                            </span>
                          )}

                          {logoUrl && annexConfig.logoUrl && (
                            <button
                              type="button"
                              onClick={() => updateAnnex({ logoUrl: logoUrl })}
                              className="px-2 py-1 bg-[#ffffff] hover:border-[#e16236] text-[#31393b] border border-[#999ca3]/55 rounded text-xs transition-colors cursor-pointer"
                            >
                              ใช้รูปเดียวกับหน้า 1
                            </button>
                          )}

                          {annexConfig.logoUrl && (
                            <button
                              type="button"
                              onClick={() => updateAnnex({ logoUrl: '' })}
                              className="px-2 py-1 text-[#31393b] hover:text-rose-600 hover:bg-rose-50 border border-[#999ca3]/35 rounded text-xs transition-colors cursor-pointer"
                            >
                              ใช้โลโก้ KX
                            </button>
                          )}
                        </div>
                        <p className="text-xs text-[#999ca3] leading-tight">
                          รองรับ PNG, JPG, SVG, WebP (แนะนำไฟล์พื้นหลังโปร่งใส ขนาดไม่เกิน 5MB)
                        </p>

                        {/* Direct URL Input */}
                        <div className="pt-1 flex items-center gap-1.5">
                          <input
                            type="url"
                            value={annexLogoUrlInput}
                            onChange={(e) => setAnnexLogoUrlInput(e.target.value)}
                            placeholder="หรือวางลิงก์รูปภาพ URL..."
                            className="flex-1 px-2 py-1 text-xs border border-[#999ca3]/55 rounded bg-[#ffffff] text-[#000000] font-mono placeholder:text-[#999ca3] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (annexLogoUrlInput.trim()) {
                                updateAnnex({ logoUrl: annexLogoUrlInput.trim(), showLogo: true });
                                setAnnexLogoUrlInput('');
                              }
                            }}
                            disabled={!annexLogoUrlInput.trim()}
                            className="px-2.5 py-1 text-xs bg-[#31393b] hover:bg-[#000000] disabled:opacity-50 text-[#ffffff] rounded font-medium transition-colors shrink-0 cursor-pointer"
                          >
                            ดึงรูปภาพ
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Logo Height Adjustment */}
                    <div className="pt-2 border-t border-[#999ca3]/25 space-y-1.5">
                      <div className="flex justify-between items-center text-xs text-[#31393b] font-semibold">
                        <span className="flex items-center gap-1">
                          <Maximize2 className="w-3 h-3 text-[#e16236]" />
                          <span>ขนาดความสูงโลโก้หน้า 2:</span>
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateAnnex({ logoHeight: Math.max(24, (annexConfig.logoHeight || 56) - 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded font-mono cursor-pointer transition-colors"
                            title="ลดขนาด 2px"
                          >
                            -2
                          </button>
                          <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1.5 py-0.5 rounded text-xs tabular-nums">
                            {annexConfig.logoHeight || 56}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateAnnex({ logoHeight: Math.min(140, (annexConfig.logoHeight || 56) + 2) })}
                            className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded font-mono cursor-pointer transition-colors"
                            title="เพิ่มขนาด 2px"
                          >
                            +2
                          </button>
                        </div>
                      </div>
                      <input
                        type="range"
                        min="24"
                        max="140"
                        value={annexConfig.logoHeight || 56}
                        onChange={(e) => updateAnnex({ logoHeight: Number(e.target.value) })}
                        className="w-full accent-[#e16236] cursor-pointer h-1.5"
                      />
                      <div className="flex items-center justify-between gap-1">
                        {[36, 48, 56, 64, 80, 100, 120].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => updateAnnex({ logoHeight: sz })}
                            className={`px-1.5 py-0.5 text-xs rounded border font-mono transition-colors cursor-pointer ${
                              (annexConfig.logoHeight || 56) === sz
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/55 hover:border-[#e16236]'
                            }`}
                          >
                            {sz}px
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Logo Alignment */}
                    <div className="pt-2 border-t border-[#999ca3]/25 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#31393b]">จัดตำแหน่งโลโก้:</span>
                      <div className="flex gap-1">
                        {(
                          [
                            { id: 'left', label: 'ชิดซ้าย', icon: AlignLeft },
                            { id: 'center', label: 'กึ่งกลาง', icon: AlignCenter },
                            { id: 'right', label: 'ชิดขวา', icon: AlignRight },
                          ] as const
                        ).map((pos) => {
                          const Icon = pos.icon;
                          const isSel = (annexConfig.logoAlign || 'center') === pos.id;
                          return (
                            <button
                              key={pos.id}
                              type="button"
                              onClick={() => updateAnnex({ logoAlign: pos.id })}
                              className={`px-2.5 py-1 text-xs rounded flex items-center gap-1 font-medium transition-colors cursor-pointer border ${
                                isSel
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold shadow-2xs'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                              }`}
                            >
                              <Icon className="w-3 h-3" />
                              <span>{pos.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Header Text, Titles, Subtitle, Company & Font (6 cols) */}
                  <div className="lg:col-span-6 space-y-3 bg-[#f8f9fa] p-3.5 rounded-xl border border-[#999ca3]/35">
                    <div className="flex items-center justify-between">
                      <label className="font-semibold text-[#000000] flex items-center gap-1.5 text-xs">
                        <Type className="w-3.5 h-3.5 text-[#e16236]" />
                        <span>ข้อความและฟอนต์หัวกระดาษหน้า 2:</span>
                      </label>
                    </div>

                    {/* Header Font Family Selector */}
                    <div>
                      <div className="flex justify-between items-center mb-1 text-xs">
                        <span className="font-semibold text-[#31393b]">แบบฟอนต์หัวกระดาษหน้า 2:</span>
                        <span className="font-mono text-xs text-[#31393b] bg-[#ffffff] border border-[#999ca3]/35 px-1.5 py-0.5 rounded">
                          {annexConfig.headerFontFamily || annexConfig.fontFamily || 'Sarabun'}
                        </span>
                      </div>
                      <select
                        value={annexConfig.headerFontFamily || annexConfig.fontFamily || 'Sarabun'}
                        onChange={(e) => updateAnnex({ headerFontFamily: e.target.value })}
                        className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-xs font-medium text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] cursor-pointer shadow-2xs"
                      >
                        <option value="Sarabun">🇹🇭 Sarabun (ฟอนต์สารบรรณ มาตรฐานเอกสารราชการ/องค์กร)</option>
                        <option value="Trirong">🏛️ Trirong (ฟอนต์ไตรรงค์ - ทางการ คลาสสิก)</option>
                        <option value="Prompt">🏢 Prompt (ฟอนต์พร้อมท์ - โมเดิร์น ไร้หัว)</option>
                        <option value="Kanit">🎨 Kanit (ฟอนต์คณิต - คมชัด โมเดิร์นยอดนิยม)</option>
                        <option value="Mitr">✨ Mitr (ฟอนต์มิตร - อ่อนหวาน สบายตา)</option>
                        <option value="Chakra Petch">⚡ Chakra Petch (ฟอนต์จักรเพชร - เทคโนโลยี)</option>
                        <option value="Bai Jamjuree">🌿 Bai Jamjuree (ฟอนต์จามจุรี - พรีเมียม)</option>
                        <option value="IBM Plex Sans Thai">💼 IBM Plex Sans Thai (ฟอนต์ธุรกิจสากล)</option>
                        <option value="Noto Sans Thai">🌐 Noto Sans Thai (ฟอนต์สากล Google)</option>
                      </select>
                    </div>

                    {/* Header Document Title Input */}
                    <div className="space-y-1">
                      <div className="flex justify-between items-center text-xs">
                        <label className="font-semibold text-[#000000] flex items-center gap-1">
                          <span>หัวข้อเอกสารหน้า 2 (Document Title):</span>
                        </label>
                        <div className="flex items-center gap-1 text-xs">
                          <span className="text-[#999ca3]">ขนาด:</span>
                          <button
                            type="button"
                            onClick={() => updateAnnex({ headerTitleFontSize: Math.max(12, (annexConfig.headerTitleFontSize || (annexConfig.fontSize || 11.5) + 3.5) - 1) })}
                            className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded font-mono cursor-pointer transition-colors"
                          >
                            -1
                          </button>
                          <span className="font-mono font-bold text-[#e16236] bg-[#e16236]/10 border border-[#e16236]/30 px-1 py-0.5 rounded text-xs tabular-nums">
                            {annexConfig.headerTitleFontSize || Math.round((annexConfig.fontSize || 11.5) + 3.5)}px
                          </span>
                          <button
                            type="button"
                            onClick={() => updateAnnex({ headerTitleFontSize: Math.min(32, (annexConfig.headerTitleFontSize || (annexConfig.fontSize || 11.5) + 3.5) + 1) })}
                            className="px-1.5 py-0.5 text-xs bg-[#ffffff] hover:border-[#e16236] border border-[#999ca3]/55 text-[#31393b] rounded font-mono cursor-pointer transition-colors"
                          >
                            +1
                          </button>
                        </div>
                      </div>
                      <input
                        type="text"
                        value={annexConfig.title || ''}
                        onChange={(e) => updateAnnex({ title: e.target.value })}
                        placeholder="การให้บริการห้องประชุมอาคารเคเอกซ์"
                        className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md text-xs font-semibold text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] bg-[#ffffff] shadow-2xs"
                      />

                      {/* Quick Presets for Title */}
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        <span className="text-xs text-[#999ca3]">พรีเซ็ต:</span>
                        {[
                          'การให้บริการห้องประชุมอาคารเคเอกซ์',
                          'เงื่อนไขการให้บริการห้องประชุม (ANNEX)',
                          'ข้อกำหนดและเงื่อนไขการใช้บริการอาคาร',
                        ].map((pTitle) => (
                          <button
                            key={pTitle}
                            type="button"
                            onClick={() => updateAnnex({ title: pTitle })}
                            className={`text-xs px-2 py-0.5 rounded border transition-colors cursor-pointer ${
                              (annexConfig.title || '') === pTitle
                                ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-semibold'
                                : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                            }`}
                          >
                            {pTitle.length > 25 ? `${pTitle.substring(0, 25)}...` : pTitle}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Subtitle Input */}
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-[#31393b]">
                        ข้อความหัวเรื่องย่อย (Header Subtitle / กำกับเอกสาร):
                      </label>
                      <input
                        type="text"
                        value={annexConfig.headerSubtitle || ''}
                        onChange={(e) => updateAnnex({ headerSubtitle: e.target.value })}
                        placeholder="เช่น (ANNEX TO QUOTATION) หรือ ระเบียบการใช้อุปกรณ์และสถานที่"
                        className="w-full px-2.5 py-1.5 border border-[#999ca3]/55 rounded-md text-xs text-[#000000] bg-[#ffffff] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236] shadow-2xs"
                      />
                    </div>



                    {/* Header Text Alignment */}
                    <div className="pt-1.5 border-t border-[#999ca3]/25 flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#31393b]">จัดตำแหน่งข้อความหัวกระดาษ:</span>
                      <div className="flex gap-1">
                        {(
                          [
                            { id: 'left', label: 'ชิดซ้าย' },
                            { id: 'center', label: 'กึ่งกลาง' },
                            { id: 'right', label: 'ชิดขวา' },
                          ] as const
                        ).map((align) => {
                          const isSel = (annexConfig.headerAlign || 'center') === align.id;
                          return (
                            <button
                              key={align.id}
                              type="button"
                              onClick={() => updateAnnex({ headerAlign: align.id })}
                              className={`px-2.5 py-1 text-xs rounded font-medium transition-colors cursor-pointer border ${
                                isSel
                                  ? 'bg-[#31393b] text-[#ffffff] border-[#31393b] font-bold shadow-2xs'
                                  : 'bg-[#ffffff] text-[#31393b] border-[#999ca3]/35 hover:border-[#e16236]'
                              }`}
                            >
                              <span>{align.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 1: เงื่อนไขการใช้บริการ */}
              <div className="space-y-2 p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl">
                <div className="flex items-center justify-between">
                  <label className="block text-[13px] font-bold text-[#000000]">
                    หัวข้อข้อที่ 1:
                  </label>
                </div>
                <input
                  type="text"
                  value={annexConfig.section1Title || ''}
                  onChange={(e) => updateAnnex({ section1Title: e.target.value })}
                  className="w-full px-3 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-[13px] font-semibold text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                />
                <label className="block text-[13px] font-semibold text-[#31393b] mt-2">
                  รายละเอียดเงื่อนไข (แก้ไขข้อความ ย่อหน้า หรือลำดับเลขได้อิสระ):
                </label>
                <textarea
                  rows={6}
                  value={annexConfig.termsText || ''}
                  onChange={(e) => updateAnnex({ termsText: e.target.value })}
                  className="w-full px-3 py-2.5 border border-[#999ca3]/55 rounded-lg text-[13px] font-sarabun leading-relaxed bg-[#ffffff] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                />
              </div>

              {/* Section 2: ค่าเช่าอุปกรณ์เสริม */}
              <div className="space-y-2.5 p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={annexConfig.section2Title || ''}
                    onChange={(e) => updateAnnex({ section2Title: e.target.value })}
                    className="px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-[13px] font-bold text-[#000000] w-2/3 focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const newList = [
                        ...(annexConfig.equipmentList || DEFAULT_ANNEX_EQUIPMENT),
                        { id: `eq-${Date.now()}`, name: 'อุปกรณ์เสริมใหม่', price: '500 บาท/ชิ้น/วัน' },
                      ];
                      updateAnnex({ equipmentList: newList });
                    }}
                    className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded text-[13px] font-bold transition-colors cursor-pointer"
                  >
                    + เพิ่มแถวอุปกรณ์
                  </button>
                </div>

                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {(annexConfig.equipmentList || DEFAULT_ANNEX_EQUIPMENT).map((eq, idx) => (
                    <div key={eq.id} className="flex items-center gap-2">
                      <span className="text-[13px] font-bold text-[#31393b] w-5 tabular-nums">{idx + 1}</span>
                      <input
                        type="text"
                        value={eq.name}
                        onChange={(e) => {
                          const list = [...(annexConfig.equipmentList || DEFAULT_ANNEX_EQUIPMENT)];
                          list[idx] = { ...list[idx], name: e.target.value };
                          updateAnnex({ equipmentList: list });
                        }}
                        placeholder="ชื่อรายการอุปกรณ์"
                        className="flex-1 px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                      />
                      <input
                        type="text"
                        value={eq.price}
                        onChange={(e) => {
                          const list = [...(annexConfig.equipmentList || DEFAULT_ANNEX_EQUIPMENT)];
                          list[idx] = { ...list[idx], price: e.target.value };
                          updateAnnex({ equipmentList: list });
                        }}
                        placeholder="ค่าบริการ เช่น 500 บาท/เครื่อง/วัน"
                        className="w-48 px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const list = (annexConfig.equipmentList || DEFAULT_ANNEX_EQUIPMENT).filter((_, i) => i !== idx);
                          updateAnnex({ equipmentList: list });
                        }}
                        className="text-[#999ca3] hover:text-rose-600 p-1 cursor-pointer"
                        title="ลบแถวนี้"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block text-[13px] text-[#31393b] font-medium mb-1">
                    หมายเหตุด้านล่างตารางอุปกรณ์:
                  </label>
                  <input
                    type="text"
                    value={annexConfig.equipmentNote || ''}
                    onChange={(e) => updateAnnex({ equipmentNote: e.target.value })}
                    className="w-full px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                </div>
              </div>

              {/* Section 3: ค่าปรับ */}
              <div className="space-y-2.5 p-3.5 bg-[#f8f9fa] border border-[#999ca3]/35 rounded-xl">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={annexConfig.section3Title || ''}
                    onChange={(e) => updateAnnex({ section3Title: e.target.value })}
                    className="px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded-md text-[13px] font-bold text-[#000000] w-2/3 focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const newList = [
                        ...(annexConfig.finesList || DEFAULT_ANNEX_FINES),
                        { id: `fine-${Date.now()}`, description: 'กรณีเกิดความเสียหายใหม่', fine: 'ชำระตามจริง' },
                      ];
                      updateAnnex({ finesList: newList });
                    }}
                    className="px-3 py-1.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded text-[13px] font-bold transition-colors cursor-pointer"
                  >
                    + เพิ่มแถวค่าปรับ
                  </button>
                </div>

                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {(annexConfig.finesList || DEFAULT_ANNEX_FINES).map((fine, idx) => (
                    <div key={fine.id} className="flex items-start gap-2">
                      <span className="text-[13px] font-bold text-[#31393b] w-5 pt-2 tabular-nums">{idx + 1}</span>
                      <textarea
                        rows={2}
                        value={fine.description}
                        onChange={(e) => {
                          const list = [...(annexConfig.finesList || DEFAULT_ANNEX_FINES)];
                          list[idx] = { ...list[idx], description: e.target.value };
                          updateAnnex({ finesList: list });
                        }}
                        placeholder="รายละเอียดกรณีความเสียหายหรือค่าปรับ"
                        className="flex-1 px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] leading-snug focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                      />
                      <input
                        type="text"
                        value={fine.fine}
                        onChange={(e) => {
                          const list = [...(annexConfig.finesList || DEFAULT_ANNEX_FINES)];
                          list[idx] = { ...list[idx], fine: e.target.value };
                          updateAnnex({ finesList: list });
                        }}
                        placeholder="ค่าปรับ เช่น 3,000 บาท"
                        className="w-40 px-2.5 py-1.5 bg-[#ffffff] border border-[#999ca3]/55 rounded text-[13px] text-[#000000] focus:outline-none focus:border-[#e16236] focus:ring-1 focus:ring-[#e16236]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const list = (annexConfig.finesList || DEFAULT_ANNEX_FINES).filter((_, i) => i !== idx);
                          updateAnnex({ finesList: list });
                        }}
                        className="text-[#999ca3] hover:text-rose-600 p-1 pt-2 cursor-pointer"
                        title="ลบแถวนี้"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

            {/* Bottom Save Button */}
            <div className="flex flex-wrap justify-end gap-3 pb-8">
              <button
                type="button"
                onClick={onCancel}
                className="px-5 py-2.5 bg-[#ffffff] border border-[#999ca3]/55 hover:border-[#31393b] text-[#31393b] rounded-lg text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                ยกเลิก
              </button>
                <button
                  type="button"
                  onClick={handleFormSubmit}
                  disabled={isSavingQuotation}
                  className="px-6 py-2.5 bg-[#e16236] hover:bg-[#c95128] disabled:opacity-60 text-[#ffffff] rounded-lg text-sm font-bold shadow-xs flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
                >
                  {isSavingQuotation ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                      <span>{saveProgressText || 'กำลังบันทึกและอัปโหลด PDF...'}</span>
                    </>
                  ) : (
                    <>
                      <Save className="w-4 h-4 shrink-0" />
                      <span>{isEditing ? 'บันทึกการแก้ไข' : 'บันทึกใบเสนอราคา'}</span>
                    </>
                  )}
                </button>
            </div>
          </form>
        )}

        {/* Live Preview Column */}
        {(viewMode === 'preview' || viewMode === 'split') && (
          <div className="space-y-3 min-w-0">
            {/* Quick Interactive Layout Bar for Live Preview */}
            <div className="bg-[#ffffff] p-3.5 rounded-xl border border-[#999ca3]/35 shadow-2xs flex flex-wrap items-center justify-between gap-2.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-1 bg-[#f8f9fa] border border-[#999ca3]/25 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPreviewPageTab('quotation')}
                  className={`px-3 py-1.5 rounded-md text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    previewPageTab === 'quotation'
                      ? 'bg-[#31393b] text-[#ffffff] shadow-xs'
                      : 'text-[#31393b] hover:text-[#000000]'
                  }`}
                >
                  📄 หน้า 1 (ใบเสนอราคา)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPageTab('annex')}
                  className={`px-3 py-1.5 rounded-md text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    previewPageTab === 'annex'
                      ? 'bg-[#31393b] text-[#ffffff] shadow-xs'
                      : 'text-[#31393b] hover:text-[#000000]'
                  }`}
                >
                  📋 หน้า 2 (ข้อกำหนด & ค่าปรับ)
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPageTab('both')}
                  className={`px-3 py-1.5 rounded-md text-[13px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    previewPageTab === 'both'
                      ? 'bg-[#31393b] text-[#ffffff] shadow-xs'
                      : 'text-[#31393b] hover:text-[#000000]'
                  }`}
                >
                  ทั้ง 2 หน้า
                </button>
              </div>

              {previewPageTab !== 'annex' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[#999ca3]/50 hidden sm:inline">|</span>
                  <button
                    type="button"
                    onClick={() => applyLayoutPreset('fit')}
                    className="px-2.5 py-1.5 bg-[#e16236]/10 hover:bg-[#e16236]/20 text-[#e16236] border border-[#e16236]/30 rounded-md text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    🎯 พอดี 1 หน้า
                  </button>
                  <span className="text-[13px] text-[#31393b] whitespace-nowrap">ฟอนต์:</span>
                  {(['compact', 'normal', 'large'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => updateLayout({ fontSize: s })}
                      className={`px-2.5 py-1 rounded-md text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        layoutSettings.fontSize === s
                          ? 'bg-[#31393b] text-[#ffffff]'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:border-[#e16236] border border-[#999ca3]/25'
                      }`}
                    >
                      {s === 'compact' ? 'เล็ก' : s === 'normal' ? 'ปกติ' : 'ใหญ่'}
                    </button>
                  ))}
                  <span className="text-[#999ca3]/50 hidden sm:inline">|</span>
                  <span className="text-[13px] text-[#31393b] whitespace-nowrap">แถวว่าง:</span>
                  {[8, 10, 12].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => updateLayout({ minEmptyRows: r })}
                      className={`px-2.5 py-1 rounded-md text-[13px] font-semibold transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                        (layoutSettings.minEmptyRows !== undefined ? layoutSettings.minEmptyRows : 10) === r
                          ? 'bg-[#31393b] text-[#ffffff]'
                          : 'bg-[#f8f9fa] text-[#31393b] hover:border-[#e16236] border border-[#999ca3]/25'
                      }`}
                      title={`แสดงแถวว่างสำรองในตาราง ${r} แถว`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-[#999ca3]/50 hidden sm:inline">|</span>
                  <span className="text-[13px] text-[#31393b]">ฟอนต์หน้า 2:</span>
                  <span className="font-bold text-[#000000] text-[13px]">{annexConfig.fontFamily || 'Sarabun'} ({annexConfig.fontSize || 12}px)</span>
                </div>
              )}
            </div>

            <div className="border border-[#999ca3]/35 rounded-xl overflow-hidden shadow-sm bg-[#e9ecef] p-2 sm:p-4 flex flex-col items-center space-y-6">
              {(previewPageTab === 'quotation' || previewPageTab === 'both') && (
                <ScaledDocumentFrame>
                  <QuotationDocument
                    quotation={currentQuotation}
                    logoUrl={logoUrl}
                    headerTitle={headerTitle}
                    headerSubtitle={headerSubtitle}
                    layoutSettings={layoutSettings}
                  />
                </ScaledDocumentFrame>
              )}

              {(previewPageTab === 'annex' || previewPageTab === 'both') && (
                <ScaledDocumentFrame>
                  <AnnexDocument
                    customerName={contactPerson || customerName}
                    config={{
                      ...annexConfig,
                      fontFamily: annexConfig.fontFamily || layoutSettings.headerFontFamily || 'Trirong',
                      fontSize: annexConfig.fontSize || 12,
                      logoUrl: annexConfig.logoUrl || logoUrl,
                      companyName: annexConfig.companyName || '',
                    }}
                    language={docLanguage}
                  />
                </ScaledDocumentFrame>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Numbering Settings Modal */}
      <NumberingSettingsModal
        isOpen={isNumberSettingsOpen}
        onClose={() => setIsNumberSettingsOpen(false)}
        quotations={quotations}
        onSettingsSaved={() => {
          if (!isEditing && !hasManuallyEditedQuoteNumber) {
            handleAutoGenerateNumber();
          }
        }}
        onUseReusableNumber={(num) => handleSelectReusableNumber(num)}
      />

      {/* Customer Sync & Import Modal */}
      <CustomerSyncModal
        isOpen={isCustomerSyncOpen}
        onClose={() => setIsCustomerSyncOpen(false)}
        customers={customers}
        onCustomersUpdated={(updated) => {
          setCustomers(updated);
          if (customerCode) {
            const matched = findCustomerByCode(customerCode, updated);
            if (matched) applyCustomer(matched, false);
          }
        }}
        onSelectCustomer={(cust) => {
          applyCustomer(cust, true);
        }}
      />

      {/* Room & Price Catalog Modal */}
      <RoomCatalogModal
        isOpen={isRoomCatalogModalOpen}
        onClose={() => setIsRoomCatalogModalOpen(false)}
        onSelectItem={(room) => {
          addPresetItem(room);
        }}
      />

      {/* Food & Catering Services Modal */}
      <FoodCateringModal
        isOpen={isFoodCateringModalOpen}
        onClose={() => setIsFoodCateringModalOpen(false)}
        onAddItems={(newItems) => {
          hasUserEditedItemsRef.current = true;
          setItems((prev) => deduplicateFoodItems([...prev, ...newItems]));
          setSyncStatusMsg({
            type: 'success',
            text: `เพิ่มรายการอาหารและเครื่องดื่ม ${newItems.length} รายการเรียบร้อยแล้ว`,
          });
          setTimeout(() => setSyncStatusMsg(null), 3500);
        }}
        eventDate={formData.eventDate}
        defaultGuestCount={Number(formData.pax) || 30}
        discountRate={customerDiscountRate}
      />

      {/* Manage Prepared By Signers Modal */}
      <ManagePreparedByModal
        isOpen={isManagePreparedByModalOpen}
        onClose={() => setIsManagePreparedByModalOpen(false)}
        presets={preparedByPresets}
        onSavePresets={handleSavePresetsList}
        currentSelectedName={preparedBy}
        onSelectPerson={(preset) => {
          setPreparedBy(preset.name);
          setPreparedBySignatureUrl(preset.signatureUrl);
          saveRoleStaffSignature('preparedBy', preset.name, preset.signatureUrl);
          setPreparedByMode('image');
        }}
      />

      {/* Ephemeral Off-Screen Capture Container (mounted only during Save PDF Base64 generation) */}
      {pdfCaptureQuotation && (
        <div
          style={{
            position: 'fixed',
            left: '-10000px',
            top: 0,
            width: '820px',
            backgroundColor: '#ffffff',
            zIndex: -999,
            pointerEvents: 'none',
          }}
          aria-hidden="true"
          className="no-print"
        >
          <div id="editor-export-page-quotation" className="bg-white">
            <QuotationDocument
              id=""
              quotation={pdfCaptureQuotation}
              logoUrl={pdfCaptureQuotation.logoUrl}
              headerTitle={pdfCaptureQuotation.headerTitle}
              headerSubtitle={pdfCaptureQuotation.headerSubtitle}
              layoutSettings={pdfCaptureQuotation.layoutSettings}
            />
          </div>
          <div id="editor-export-page-annex" className="bg-white">
            <AnnexDocument
              id=""
              customerName={
                pdfCaptureQuotation.customer.contactPerson || pdfCaptureQuotation.customer.name
              }
              config={{
                ...pdfCaptureQuotation.annexConfig,
                fontFamily:
                  pdfCaptureQuotation.annexConfig?.fontFamily ||
                  pdfCaptureQuotation.layoutSettings?.headerFontFamily ||
                  'Trirong',
                fontSize: pdfCaptureQuotation.annexConfig?.fontSize || 12,
                logoUrl:
                  pdfCaptureQuotation.annexConfig?.logoUrl || pdfCaptureQuotation.logoUrl,
                companyName: pdfCaptureQuotation.annexConfig?.companyName || '',
              }}
              language={pdfCaptureQuotation.language}
            />
          </div>
        </div>
      )}
    </div>
  );
};
