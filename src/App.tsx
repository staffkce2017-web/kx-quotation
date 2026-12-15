import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import { Quotation, QuotationStatus, PaymentSlip, StatusAttachment, WorkspaceApp } from './types';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { QuotationList } from './components/QuotationList';
import { getNextQuotationNumber } from './utils/numberGenerator';
import {
  BookingPrefillParams,
  QuotationLookupCriteria,
  parseBookingParamsFromSearch,
  buildSearchParamsWithHash,
  extractAttachedQuotationFromLocation,
  hasBookingPrefillParams,
  hasSyncableBookingContent,
  hasBookingPricingOrItems,
  buildBookingPrefillQuotation,
  buildFallbackQuotationFromPrefill,
  mergeBookingRecordIntoPrefill,
  mergeBookingPrefillParams,
  parseBookingPrefillFromObject,
  loadPendingBookingPrefillFromLocalStorage,
  syncCustomerFromPrefillParams,
  loadBookingQuotationFromLocalStorage,
  buildQuotationLinks,
  createCompactQuotationSnapshot,
  saveBookingQuotationToLocalStorage,
  notifyBookingQuotationSaved,
  pickBestMatchingQuotation,
  isRealQuotationNumberToken,
  doesBookingPrefillMatchCriteria,
  scoreQuotationMatch,
} from './utils/bookingParams';
import { loadSyncConfig, syncCustomersRealtime, upsertCustomerRecord } from './utils/customerSync';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginScreen } from './components/LoginScreen';
import { verifyFirestoreConnection } from './firebase';
import { loadSignatureDefaultsFromFirestoreOnce } from './utils/signatureDefaults';

const AddAppModal = lazy(() => import('./components/AddAppModal').then((m) => ({ default: m.AddAppModal })));
const AppWorkspaceView = lazy(() => import('./components/AppWorkspaceView').then((m) => ({ default: m.AppWorkspaceView })));
const QuotationEditor = lazy(() => import('./components/QuotationEditor').then((m) => ({ default: m.QuotationEditor })));
const DataAnalyticsView = lazy(() => import('./components/DataAnalyticsView').then((m) => ({ default: m.DataAnalyticsView })));
const DocumentViewerModal = lazy(() => import('./components/DocumentViewerModal').then((m) => ({ default: m.DocumentViewerModal })));
const StatusTrackerModal = lazy(() => import('./components/StatusTrackerModal').then((m) => ({ default: m.StatusTrackerModal })));
const PaymentSlipModal = lazy(() => import('./components/PaymentSlipModal').then((m) => ({ default: m.PaymentSlipModal })));
const DeleteConfirmationModal = lazy(() => import('./components/DeleteConfirmationModal').then((m) => ({ default: m.DeleteConfirmationModal })));
const SyncToCloudModal = lazy(() => import('./components/SyncToCloudModal').then((m) => ({ default: m.SyncToCloudModal })));
const PublicQuotationViewer = lazy(() => import('./components/PublicQuotationViewer').then((m) => ({ default: m.PublicQuotationViewer })));
const PrintView = lazy(() => import('./components/PrintView').then((m) => ({ default: m.PrintView })));
import {
  subscribeToQuotations,
  saveQuotationToFirestore,
  deleteQuotationFromFirestore,
  clearAllQuotationsFromFirestore,
  restoreDemoQuotationsToFirestore,
  autoSyncLocalStorageToFirestore,
  fetchQuotationById,
  fetchQuotationByBookingId,
  fetchAllQuotationsFromServerApi,
  findQuotationAcrossAllSources,
  mergeQuotationLists,
  buildBookingQuotationRecord,
  loadQuotationsLocalCache,
  saveQuotationsLocalCache,
  invalidateServerLookupCaches,
  getLastServerApiReachable,
  checkServerApiHealth,
  isFirestorePermissionError,
} from './services/quotationFirestore';
import {
  deduplicateFoodItems,
  computeItemsTotalAmount,
  sanitizeQuotationFoodItems,
} from './utils/foodDeduplication';
import { getQuotationDriveUrl } from './utils/driveQuotationUpload';

const DEFAULT_WORKSPACE_APPS: WorkspaceApp[] = [
  {
    id: 'quotation',
    name: 'Quotation',
    subtitle: 'ใบเสนอราคาและเอกสารแนบ',
    iconName: 'FileText',
    color: 'bg-amber-100 text-amber-900 border-amber-200',
    isBuiltIn: true,
    type: 'native',
    badge: 'หลัก',
    description: 'ระบบจัดทำและบริหารจัดการใบเสนอราคาอาคารเคเอกซ์ (KX Quotation System)',
  },
  {
    id: 'invoice',
    name: 'Invoice & Billing',
    subtitle: 'ใบแจ้งหนี้ / ใบเสร็จรับเงิน',
    iconName: 'Receipt',
    color: 'bg-blue-100 text-blue-900 border-blue-200',
    isBuiltIn: true,
    type: 'native',
    badge: 'บิลลิ่ง',
    description: 'ระบบออกใบแจ้งหนี้ ใบวางบิล และใบเสร็จรับเงินอัตโนมัติจากใบเสนอราคาที่ยืนยันแล้ว',
  },
  {
    id: 'booking',
    name: 'Venue & Booking',
    subtitle: 'ระบบจองห้องสัมมนา KX',
    iconName: 'Calendar',
    color: 'bg-emerald-100 text-emerald-900 border-emerald-200',
    isBuiltIn: true,
    type: 'native',
    badge: 'KX Venue',
    description: 'ระบบตรวจสอบปฏิทิน จองห้องสัมมนา และพื้นที่จัดงานอาคารเคเอกซ์',
  },
  {
    id: 'crm',
    name: 'Customer CRM',
    subtitle: 'ข้อมูลและประวัติลูกค้าองค์กร',
    iconName: 'Users',
    color: 'bg-purple-100 text-purple-900 border-purple-200',
    isBuiltIn: true,
    type: 'native',
    badge: 'สมุดรายชื่อ',
    description: 'ศูนย์รวมข้อมูลลูกค้าองค์กร ประวัติการใช้บริการ และอัตราส่วนลดพิเศษ',
  },
];

const APPS_STORAGE_KEY = 'kx_workspace_apps_v2';
const ACTIVE_APP_STORAGE_KEY = 'kx_workspace_active_app_v2';
const SIDEBAR_COLLAPSED_KEY = 'kx_workspace_sidebar_collapsed_v2';

function AppContent() {
  const { user, userProfile, loading } = useAuth();

  // Multi-App Workspace Navigation State
  const [apps, setApps] = useState<WorkspaceApp[]>(() => {
    try {
      const saved = localStorage.getItem(APPS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const hasQuotation = parsed.some((a: WorkspaceApp) => a.id === 'quotation');
          if (!hasQuotation) {
            return [DEFAULT_WORKSPACE_APPS[0], ...parsed];
          }
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Failed loading workspace apps from storage:', e);
    }
    return DEFAULT_WORKSPACE_APPS;
  });

  const [activeAppId, setActiveAppId] = useState<string>(() => {
    try {
      return localStorage.getItem(ACTIVE_APP_STORAGE_KEY) || 'quotation';
    } catch (e) {
      return 'quotation';
    }
  });

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true';
    } catch (e) {
      return false;
    }
  });

  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [isAddAppModalOpen, setIsAddAppModalOpen] = useState<boolean>(false);

  // 100% Cloud Firestore state - driven purely by onSnapshot
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [isLoadingQuotations, setIsLoadingQuotations] = useState<boolean>(true);
  const [isCloudConnected, setIsCloudConnected] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isBrowserOnline, setIsBrowserOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [serverApiReachable, setServerApiReachable] = useState<boolean>(true);
  const [firestorePermissionDenied, setFirestorePermissionDenied] = useState<boolean>(false);
  const [firestoreReconnectTick, setFirestoreReconnectTick] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);

  // Navigation State
  const [currentTab, setCurrentTab] = useState<'list' | 'analytics' | 'create'>('list');
  const [editingQuotation, setEditingQuotation] = useState<Partial<Quotation> | null>(null);

  // URL Query Parameter + Hash + Attached Snapshot + localStorage Handoff Integration (LINE OA KX)
  const attachedUrlQuotation = useMemo<Quotation | null>(() => {
    if (typeof window === 'undefined') return null;
    return extractAttachedQuotationFromLocation(
      window.location.search,
      window.location.hash,
      window.location.pathname
    );
  }, []);

  const initialBookingParams = useMemo<BookingPrefillParams>(() => {
    if (typeof window === 'undefined') return {};
    const fromUrl = parseBookingParamsFromSearch(
      window.location.search,
      window.location.hash,
      window.location.pathname
    );
    if (fromUrl.mode === 'view' || fromUrl.mode === 'print' || fromUrl.viewQuoteId) {
      return fromUrl;
    }
    const hasUrlPrefill = hasBookingPrefillParams(fromUrl);
    if (hasUrlPrefill || fromUrl.mode) {
      const fromStorage = loadPendingBookingPrefillFromLocalStorage(
        fromUrl.bookingId ||
          fromUrl.bookingCode ||
          fromUrl.confirmationNumber ||
          fromUrl.quoteNumber
      );
      return mergeBookingPrefillParams(fromUrl, fromStorage);
    }
    return {};
  }, []);
  const [inboundPrefillQueue, setInboundPrefillQueue] = useState<BookingPrefillParams | null>(null);
  const [hasDismissedPublicView, setHasDismissedPublicView] = useState<boolean>(false);
  const [isPublicViewActive, setIsPublicViewActive] = useState<boolean>(() =>
    Boolean(
      initialBookingParams.mode === 'view' ||
        initialBookingParams.viewQuoteId ||
        (attachedUrlQuotation &&
          initialBookingParams.mode !== 'create' &&
          initialBookingParams.mode !== 'edit' &&
          initialBookingParams.mode !== 'print')
    )
  );
  const hasExplicitBookingTarget = Boolean(
    initialBookingParams.bookingId ||
      initialBookingParams.bookingCode ||
      initialBookingParams.confirmationNumber ||
      initialBookingParams.quoteNumber ||
      initialBookingParams.viewQuoteId ||
      initialBookingParams.apiUrl ||
      hasSyncableBookingContent(initialBookingParams)
  );
  const showPublicBookingViewer = Boolean(
    isPublicViewActive ||
      (!userProfile &&
        !hasDismissedPublicView &&
        hasExplicitBookingTarget &&
        initialBookingParams.mode !== 'create' &&
        initialBookingParams.mode !== 'edit' &&
        initialBookingParams.mode !== 'print')
  );
  const [activeCallbackUrl, setActiveCallbackUrl] = useState<string | undefined>(
    initialBookingParams.callbackUrl
  );
  const [remotePrintQuotation, setRemotePrintQuotation] = useState<Quotation | null>(null);
  const [isResolvingRemotePrint, setIsResolvingRemotePrint] = useState<boolean>(false);
  const hasAppliedBookingPrefillRef = useRef<boolean>(false);
  const hasRunInitialCustomerSyncRef = useRef<boolean>(false);
  const serverFallbackItemsRef = useRef<Quotation[]>([]);
  const resolvedPrintLookupKeyRef = useRef<string>('');
  const quotationsRef = useRef<Quotation[]>([]);
  const currentTabRef = useRef<'list' | 'analytics' | 'create'>(currentTab);
  const editingQuotationRef = useRef<Partial<Quotation> | null>(editingQuotation);

  useEffect(() => {
    quotationsRef.current = quotations;
  }, [quotations]);

  useEffect(() => {
    currentTabRef.current = currentTab;
  }, [currentTab]);

  useEffect(() => {
    editingQuotationRef.current = editingQuotation;
  }, [editingQuotation]);

  // Modals
  const [viewingQuotation, setViewingQuotation] = useState<Quotation | null>(null);
  const [statusModalQuotation, setStatusModalQuotation] = useState<Quotation | null>(null);
  const [slipModalQuotation, setSlipModalQuotation] = useState<Quotation | null>(null);
  const [deletingQuotation, setDeletingQuotation] = useState<Quotation | null>(null);
  const [isGlobalSyncModalOpen, setIsGlobalSyncModalOpen] = useState<boolean>(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const showStatusToast = (msg: string) => {
    setStatusToast(msg);
    setTimeout(() => {
      setStatusToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const viewingQuotationRef = useRef<Quotation | null>(null);
  const statusModalQuotationRef = useRef<Quotation | null>(null);

  useEffect(() => {
    viewingQuotationRef.current = viewingQuotation;
  }, [viewingQuotation]);

  useEffect(() => {
    statusModalQuotationRef.current = statusModalQuotation;
  }, [statusModalQuotation]);

  // Recover automatically when browser network returns online
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsBrowserOnline(true);
      setFirestoreReconnectTick((t) => t + 1);
    };
    const handleOffline = () => {
      setIsBrowserOnline(false);
      setIsCloudConnected(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Run one initial non-blocking customer sync on startup when authenticated
  useEffect(() => {
    if (!userProfile || showPublicBookingViewer) return;
    if (hasRunInitialCustomerSyncRef.current) return;
    const cfg = loadSyncConfig();
    if (cfg.autoSync === false || !cfg.sheetUrl) return;
    hasRunInitialCustomerSyncRef.current = true;
    syncCustomersRealtime().catch(() => {});
  }, [userProfile, showPublicBookingViewer]);

  // -------------------------------------------------------------
  // Hydrate quotations from localStorage + Express Server API + Cloud Firestore
  // -------------------------------------------------------------
  useEffect(() => {
    if (loading) return;
    let isCancelled = false;

    const hydrateFallbackSources = async () => {
      const localCached = loadQuotationsLocalCache();
      const serverItems = await fetchAllQuotationsFromServerApi();
      if (isCancelled) return;
      const reachable = getLastServerApiReachable();
      if (reachable !== null) {
        setServerApiReachable(reachable);
      } else {
        void checkServerApiHealth().then((ok) => {
          if (!isCancelled) setServerApiReachable(ok);
        });
      }
      serverFallbackItemsRef.current = serverItems;
      const merged = mergeQuotationLists(serverItems, localCached);
      saveQuotationsLocalCache(merged);
      setQuotations((prev) => (prev.length > 0 ? mergeQuotationLists(prev, merged) : merged));
    };

    // Wait for sign-in before subscribing when not in public/print mode
    if (!user && !userProfile) {
      if (showPublicBookingViewer || initialBookingParams.mode === 'print') {
        // Public viewer & print mode already query targeted endpoints directly; only hydrate local cache if needed
        const localCached = loadQuotationsLocalCache();
        if (localCached.length > 0) {
          setQuotations(localCached);
        }
        setIsLoadingQuotations(false);
      } else {
        setIsLoadingQuotations(false);
      }
      setIsCloudConnected(false);
      setFirestorePermissionDenied(false);
      setIsSyncing(false);
      return () => {
        isCancelled = true;
      };
    }

    if (user) {
      setFirestorePermissionDenied(false);
      autoSyncLocalStorageToFirestore().catch(() => {});
      void loadSignatureDefaultsFromFirestoreOnce();
      void verifyFirestoreConnection().then((status) => {
        if (!isCancelled && status.offline) {
          setIsCloudConnected(false);
        }
      });
    } else {
      setFirestorePermissionDenied(false);
    }
    if (userProfile && !user) {
      setQuotations(loadQuotationsLocalCache());
    }
    setIsSyncing(true);
    hydrateFallbackSources().catch(() => {});

    if (!user) {
      setIsLoadingQuotations(false);
      setIsCloudConnected(false);
      setIsSyncing(false);
      return () => {
        isCancelled = true;
      };
    }

    const unsubscribe = subscribeToQuotations(
      (realtimeQuotes) => {
        if (isCancelled) return;
        const merged =
          serverFallbackItemsRef.current.length > 0
            ? mergeQuotationLists(realtimeQuotes, serverFallbackItemsRef.current)
            : realtimeQuotes;
        setQuotations(merged);
        saveQuotationsLocalCache(merged);
        setIsLoadingQuotations(false);
        setFirestorePermissionDenied(false);
        setIsCloudConnected(true);
        setIsSyncing(false);

        const activeView = viewingQuotationRef.current;
        if (activeView) {
          const fresh = merged.find((q) => q.id === activeView.id);
          if (fresh && fresh.updatedAt !== activeView.updatedAt) {
            setViewingQuotation(fresh);
          }
        }
        const activeStatus = statusModalQuotationRef.current;
        if (activeStatus) {
          const fresh = merged.find((q) => q.id === activeStatus.id);
          if (fresh && fresh.updatedAt !== activeStatus.updatedAt) {
            setStatusModalQuotation(fresh);
          }
        }
      },
      (error) => {
        console.warn('Real-time onSnapshot sync notice:', error.message);
        const isPermDenied = isFirestorePermissionError(error);
        if (!isCancelled && isPermDenied) {
          setFirestorePermissionDenied(true);
        }
        hydrateFallbackSources().finally(() => {
          if (!isCancelled) {
            setIsLoadingQuotations(false);
            setIsCloudConnected(false);
            setIsSyncing(false);
          }
        });
      }
    );

    return () => {
      isCancelled = true;
      unsubscribe();
    };
  }, [
    loading,
    user?.uid,
    Boolean(userProfile),
    showPublicBookingViewer,
    initialBookingParams.mode,
    isBrowserOnline,
    firestoreReconnectTick,
  ]);

  // Listen for inbound booking / customerCode prefill from line-oa-kx via postMessage, BroadcastChannel, and localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleIncomingRawPayload = (rawData: unknown) => {
      const parsed = parseBookingPrefillFromObject(rawData);
      if (!parsed || parsed.mode === 'view' || parsed.mode === 'print') return;
      syncCustomerFromPrefillParams(parsed);
      setInboundPrefillQueue((prev) => (prev ? mergeBookingPrefillParams(parsed, prev) : parsed));
    };

    const onWindowMessage = (event: MessageEvent) => {
      handleIncomingRawPayload(event.data);
    };

    const onStorageEvent = (event: StorageEvent) => {
      if (!event.key || !event.newValue) return;
      const k = event.key.toLowerCase();
      if (
        k.includes('line_oa_kx') ||
        k.includes('kx_quotation_prefill') ||
        k.includes('booking_prefill') ||
        k.includes('customer_prefill') ||
        k === 'kx_selected_customer'
      ) {
        handleIncomingRawPayload(event.newValue);
      }
    };

    const onCustomPrefillEvent = (event: Event) => {
      const custom = event as CustomEvent;
      if (custom?.detail) handleIncomingRawPayload(custom.detail);
    };

    window.addEventListener('message', onWindowMessage);
    window.addEventListener('storage', onStorageEvent);
    window.addEventListener('kx-booking-prefill', onCustomPrefillEvent);

    const channels: BroadcastChannel[] = [];
    if (typeof BroadcastChannel !== 'undefined') {
      const channelNames = [
        'kx-quotation',
        'kx-quotation-sync',
        'kx_quotation_sync',
        'quotation-sync',
        'line-oa-kx',
        'line-oa-kx-quotation',
        'kx-quotation-events',
        'kx_booking_quotations',
      ];
      for (const name of channelNames) {
        try {
          const bc = new BroadcastChannel(name);
          bc.onmessage = (msg) => handleIncomingRawPayload(msg.data);
          channels.push(bc);
        } catch {
          // ignore BroadcastChannel failures
        }
      }
    }

    return () => {
      window.removeEventListener('message', onWindowMessage);
      window.removeEventListener('storage', onStorageEvent);
      window.removeEventListener('kx-booking-prefill', onCustomPrefillEvent);
      for (const bc of channels) {
        try {
          bc.close();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Apply real-time inbound prefill messages (postMessage / BroadcastChannel / storage)
  useEffect(() => {
    if (!userProfile || isPublicViewActive || !inboundPrefillQueue) return;

    const incoming = inboundPrefillQueue;
    setInboundPrefillQueue(null);
    hasAppliedBookingPrefillRef.current = true;
    setActiveAppId('quotation');
    if (incoming.callbackUrl) {
      setActiveCallbackUrl(incoming.callbackUrl);
    }

    syncCustomerFromPrefillParams(incoming);

    const lookupKey =
      incoming.bookingId || incoming.bookingCode || incoming.confirmationNumber || '';
    const existing = lookupKey
      ? quotationsRef.current.find(
          (q) =>
            (incoming.bookingId &&
              (q.bookingId === incoming.bookingId ||
                q.bookingCode === incoming.bookingId ||
                q.confirmationNumber === incoming.bookingId)) ||
            (incoming.bookingCode &&
              (q.bookingCode === incoming.bookingCode ||
                q.bookingId === incoming.bookingCode ||
                q.confirmationNumber === incoming.bookingCode)) ||
            (incoming.confirmationNumber &&
              (q.confirmationNumber === incoming.confirmationNumber ||
                q.bookingCode === incoming.confirmationNumber ||
                q.bookingId === incoming.confirmationNumber))
        )
      : undefined;

    if (incoming.mode === 'edit' && existing) {
      const prefilledFromIncoming = buildBookingPrefillQuotation(incoming);
      const cleanExisting = sanitizeQuotationFoodItems(existing);
      setEditingQuotation({
        ...cleanExisting,
        customer: {
          ...cleanExisting.customer,
          customerCode:
            incoming.customerCode?.trim() ||
            cleanExisting.customer?.customerCode ||
            prefilledFromIncoming.customer?.customerCode ||
            '',
          name: cleanExisting.customer?.name || prefilledFromIncoming.customer?.name || '',
          taxId: cleanExisting.customer?.taxId || prefilledFromIncoming.customer?.taxId || '',
          address: cleanExisting.customer?.address || prefilledFromIncoming.customer?.address || '',
          contactPerson:
            cleanExisting.customer?.contactPerson ||
            prefilledFromIncoming.customer?.contactPerson ||
            '',
          mobile: cleanExisting.customer?.mobile || prefilledFromIncoming.customer?.mobile || '',
          phone: cleanExisting.customer?.phone || prefilledFromIncoming.customer?.phone || '',
          email: cleanExisting.customer?.email || prefilledFromIncoming.customer?.email || '',
        },
      });
      setCurrentTab('create');
      return;
    }

    const localRecord =
      (incoming.bookingId
        ? loadBookingQuotationFromLocalStorage(incoming.bookingId)
        : null) ||
      (incoming.bookingCode
        ? loadBookingQuotationFromLocalStorage(incoming.bookingCode)
        : null) ||
      (incoming.confirmationNumber
        ? loadBookingQuotationFromLocalStorage(incoming.confirmationNumber)
        : null);

    const mergedParams = mergeBookingRecordIntoPrefill(incoming, localRecord, existing);
    const built = buildBookingPrefillQuotation(mergedParams);

    const activeDraft = editingQuotationRef.current;
    const isSameOpenDraft =
      currentTabRef.current === 'create' &&
      activeDraft &&
      !activeDraft.id &&
      (!lookupKey ||
        !activeDraft.bookingId ||
        activeDraft.bookingId === incoming.bookingId ||
        (incoming.bookingCode && activeDraft.bookingCode === incoming.bookingCode) ||
        activeDraft.confirmationNumber === incoming.confirmationNumber);

    if (isSameOpenDraft && activeDraft) {
      const shouldReplaceItems =
        hasBookingPricingOrItems(incoming) ||
        !activeDraft.items ||
        activeDraft.items.length === 0 ||
        (activeDraft.items.length === 1 && activeDraft.items[0].unitPrice === 0);

      // Preserve updatedAt so mounted QuotationEditor updates in place via useEffect without wiping user items
      setEditingQuotation({
        ...activeDraft,
        bookingId: activeDraft.bookingId || built.bookingId,
        bookingCode: activeDraft.bookingCode || built.bookingCode,
        confirmationNumber: activeDraft.confirmationNumber || built.confirmationNumber,
        jobTitle: built.jobTitle || activeDraft.jobTitle,
        eventDate: built.eventDate || activeDraft.eventDate,
        usageDate: built.usageDate || activeDraft.usageDate,
        eventTime: built.eventTime || activeDraft.eventTime,
        bookingRoomName: built.bookingRoomName || activeDraft.bookingRoomName,
        bookingRoomCode: built.bookingRoomCode || activeDraft.bookingRoomCode,
        bookingRoomLabel: built.bookingRoomLabel || activeDraft.bookingRoomLabel,
        bookingFloor: built.bookingFloor || activeDraft.bookingFloor,
        items: shouldReplaceItems && built.items && built.items.length > 0 ? built.items : activeDraft.items,
        totalAmount: shouldReplaceItems ? (built.totalAmount ?? activeDraft.totalAmount) : activeDraft.totalAmount,
        paymentTermType: built.paymentTermType || activeDraft.paymentTermType,
        paymentDueDate: built.paymentDueDate || activeDraft.paymentDueDate,
        cancellationNoticeDate: built.cancellationNoticeDate || activeDraft.cancellationNoticeDate,
        customer: {
          ...activeDraft.customer,
          name: built.customer?.name || activeDraft.customer?.name || '',
          taxId: built.customer?.taxId || activeDraft.customer?.taxId || '',
          address: built.customer?.address || activeDraft.customer?.address || '',
          customerCode: built.customer?.customerCode || activeDraft.customer?.customerCode || '',
          contactPerson: built.customer?.contactPerson || activeDraft.customer?.contactPerson || '',
          mobile: built.customer?.mobile || activeDraft.customer?.mobile || '',
          phone: built.customer?.phone || activeDraft.customer?.phone || '',
          email: built.customer?.email || activeDraft.customer?.email || '',
          department: built.customer?.department || activeDraft.customer?.department,
          discountRate: built.customer?.discountRate ?? activeDraft.customer?.discountRate,
        },
        updatedAt: activeDraft.updatedAt,
      });
    } else {
      setEditingQuotation(built);
      setCurrentTab('create');
    }
  }, [userProfile, isPublicViewActive, inboundPrefillQueue]);

  // Apply booking query prefill automatically after authentication
  useEffect(() => {
    if (!userProfile || isPublicViewActive) return;
    if (hasAppliedBookingPrefillRef.current) return;
    if (
      initialBookingParams.mode === 'print' ||
      initialBookingParams.mode === 'view' ||
      initialBookingParams.viewQuoteId
    ) {
      return;
    }
    if (!hasBookingPrefillParams(initialBookingParams)) return;

    // In edit mode, wait until initial Firestore load finishes so we can match existing quote if any
    if (initialBookingParams.mode === 'edit' && isLoadingQuotations) return;

    hasAppliedBookingPrefillRef.current = true;
    setActiveAppId('quotation');

    const bookingLookupKey =
      initialBookingParams.bookingId ||
      initialBookingParams.bookingCode ||
      initialBookingParams.confirmationNumber ||
      '';

    const existing = bookingLookupKey
      ? quotations.find(
          (q) =>
            (initialBookingParams.bookingId &&
              (q.bookingId === initialBookingParams.bookingId ||
                q.bookingCode === initialBookingParams.bookingId ||
                q.confirmationNumber === initialBookingParams.bookingId)) ||
            (initialBookingParams.bookingCode &&
              (q.bookingCode === initialBookingParams.bookingCode ||
                q.bookingId === initialBookingParams.bookingCode ||
                q.confirmationNumber === initialBookingParams.bookingCode)) ||
            (initialBookingParams.confirmationNumber &&
              (q.confirmationNumber === initialBookingParams.confirmationNumber ||
                q.bookingCode === initialBookingParams.confirmationNumber ||
                q.bookingId === initialBookingParams.confirmationNumber))
        )
      : undefined;

    if (initialBookingParams.mode === 'edit' && existing) {
      syncCustomerFromPrefillParams(initialBookingParams);
      const cleanExisting = sanitizeQuotationFoodItems(existing);
      if (
        initialBookingParams.customerCode?.trim() &&
        initialBookingParams.customerCode.trim() !== (cleanExisting.customer?.customerCode || '').trim()
      ) {
        const prefilledCust = buildBookingPrefillQuotation(initialBookingParams).customer;
        setEditingQuotation({
          ...cleanExisting,
          customer: {
            ...cleanExisting.customer,
            customerCode: initialBookingParams.customerCode.trim(),
            name: cleanExisting.customer?.name || prefilledCust?.name || '',
            taxId: cleanExisting.customer?.taxId || prefilledCust?.taxId || '',
            address: cleanExisting.customer?.address || prefilledCust?.address || '',
            contactPerson:
              cleanExisting.customer?.contactPerson || prefilledCust?.contactPerson || '',
            mobile: cleanExisting.customer?.mobile || prefilledCust?.mobile || '',
            phone: cleanExisting.customer?.phone || prefilledCust?.phone || '',
            email: cleanExisting.customer?.email || prefilledCust?.email || '',
          },
        });
      } else {
        setEditingQuotation(cleanExisting);
      }
      setCurrentTab('create');
      return;
    }

    const localRecord =
      (initialBookingParams.bookingId
        ? loadBookingQuotationFromLocalStorage(initialBookingParams.bookingId)
        : null) ||
      (initialBookingParams.bookingCode
        ? loadBookingQuotationFromLocalStorage(initialBookingParams.bookingCode)
        : null) ||
      (initialBookingParams.confirmationNumber
        ? loadBookingQuotationFromLocalStorage(initialBookingParams.confirmationNumber)
        : null);

    const locallyMergedParams = mergeBookingRecordIntoPrefill(
      initialBookingParams,
      localRecord,
      existing
    );
    syncCustomerFromPrefillParams(locallyMergedParams);
    const initialPrefilled = buildBookingPrefillQuotation(locallyMergedParams);
    setEditingQuotation(initialPrefilled);
    setCurrentTab('create');

    // If bookingId/confirmationNumber is supplied and any core booking details are still missing
    // (or edit mode didn't match locally), check remote Firestore / Server API to enrich prefill
    const needsRemoteEnrichment =
      Boolean(bookingLookupKey) &&
      (initialBookingParams.mode === 'edit' ||
        !locallyMergedParams.eventTitle ||
        !locallyMergedParams.roomName ||
        !locallyMergedParams.customerName ||
        !locallyMergedParams.customerCode ||
        !hasBookingPricingOrItems(locallyMergedParams));

    if (needsRemoteEnrichment) {
      let cancelled = false;
      fetchQuotationByBookingId(bookingLookupKey)
        .then(({ quotation: remoteQuote, record: remoteRecord }) => {
          if (cancelled || (!remoteQuote && !remoteRecord)) return;
          if (initialBookingParams.mode === 'edit' && remoteQuote) {
            const cleanRemote = sanitizeQuotationFoodItems(remoteQuote);
            const incomingCode = initialBookingParams.customerCode?.trim();
            setEditingQuotation(
              incomingCode && incomingCode !== (cleanRemote.customer?.customerCode || '').trim()
                ? {
                    ...cleanRemote,
                    customer: {
                      ...cleanRemote.customer,
                      customerCode: incomingCode,
                    },
                  }
                : cleanRemote
            );
            return;
          }
          const remoteMergedParams = mergeBookingRecordIntoPrefill(
            locallyMergedParams,
            remoteRecord,
            remoteQuote
          );
          syncCustomerFromPrefillParams(remoteMergedParams);
          setEditingQuotation(buildBookingPrefillQuotation(remoteMergedParams));
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }
  }, [userProfile, isPublicViewActive, initialBookingParams, isLoadingQuotations, quotations]);

  // Remote fallback fetch when opened directly with ?print=QUOTE_ID or ?mode=print
  useEffect(() => {
    const sp = buildSearchParamsWithHash(
      window.location.search,
      window.location.hash,
      window.location.pathname
    );
    const pid = sp.get('print')?.trim() || '';
    const isPrintMode = Boolean(pid || initialBookingParams.mode === 'print');
    if (!isPrintMode) return;

    const rawQuoteNum =
      sp.get('quotationNumber')?.trim() ||
      sp.get('quoteNumber')?.trim() ||
      initialBookingParams.quoteNumber?.trim() ||
      undefined;
    const criteria: QuotationLookupCriteria = {
      quoteId:
        (pid && !pid.startsWith('url-') ? pid : undefined) ||
        sp.get('quoteId')?.trim() ||
        sp.get('quotationId')?.trim() ||
        initialBookingParams.viewQuoteId?.trim() ||
        undefined,
      bookingId: sp.get('bookingId')?.trim() || initialBookingParams.bookingId?.trim() || undefined,
      bookingCode: sp.get('bookingCode')?.trim() || initialBookingParams.bookingCode?.trim() || undefined,
      confirmationNumber:
        sp.get('confirmationNumber')?.trim() || initialBookingParams.confirmationNumber?.trim() || undefined,
      quotationNumber:
        rawQuoteNum && isRealQuotationNumberToken(rawQuoteNum) ? rawQuoteNum : undefined,
      customerCode: initialBookingParams.customerCode?.trim() || undefined,
    };

    const hasPrimary = Boolean(
      criteria.quoteId ||
        criteria.bookingId ||
        criteria.bookingCode ||
        criteria.confirmationNumber ||
        criteria.quotationNumber
    );

    const inState =
      (pid ? quotations.find((q) => q.id === pid) : undefined) ||
      (hasPrimary ? pickBestMatchingQuotation(quotations, criteria) : null);
    if (inState) {
      setRemotePrintQuotation((prev) => {
        if (!prev) return inState;
        const prevTime = new Date(prev.updatedAt || prev.issuedAt || prev.createdAt || 0).getTime() || 0;
        const stateTime = new Date(inState.updatedAt || inState.issuedAt || inState.createdAt || 0).getTime() || 0;
        return stateTime > prevTime ? inState : prev;
      });
    }

    const shouldResolveRemotely = Boolean(
      hasPrimary || initialBookingParams.apiUrl || (pid && !pid.startsWith('url-'))
    );
    if (!shouldResolveRemotely) {
      setIsResolvingRemotePrint(false);
      return;
    }

    const printLookupKey = JSON.stringify({
      pid,
      criteria,
      apiUrl: initialBookingParams.apiUrl || '',
      v: sp.get('v') || '',
      authUid: user?.uid || '',
    });
    if (resolvedPrintLookupKeyRef.current === printLookupKey) {
      return;
    }
    resolvedPrintLookupKeyRef.current = printLookupKey;

    let cancelled = false;
    setIsResolvingRemotePrint(true);

    const resolvePrint = async () => {
      try {
        if (hasPrimary || initialBookingParams.apiUrl) {
          const remote = await findQuotationAcrossAllSources(criteria, {
            apiUrl: initialBookingParams.apiUrl,
            prefillParams: initialBookingParams,
            forceRefresh: Boolean(sp.get('v')),
            authUid: user?.uid,
          });
          if (!cancelled && remote.quotation) {
            setRemotePrintQuotation((prev) => {
              if (!prev) return remote.quotation!;
              const prevTime = new Date(prev.updatedAt || prev.issuedAt || prev.createdAt || 0).getTime() || 0;
              const remTime = new Date(remote.quotation!.updatedAt || remote.quotation!.issuedAt || remote.quotation!.createdAt || 0).getTime() || 0;
              return remTime >= prevTime ? remote.quotation! : prev;
            });
            return;
          }
          if (!cancelled && remote.syncedPrefill && !inState) {
            const merged = mergeBookingPrefillParams(remote.syncedPrefill, initialBookingParams);
            if (!hasPrimary || doesBookingPrefillMatchCriteria(merged, criteria)) {
              const built = buildFallbackQuotationFromPrefill(merged);
              if (built && (!hasPrimary || scoreQuotationMatch(built, criteria) > 0)) {
                setRemotePrintQuotation(built);
                return;
              }
            }
          }
        }

        if (pid && !pid.startsWith('url-')) {
          const byId = await fetchQuotationById(pid);
          if (!cancelled && byId) {
            setRemotePrintQuotation((prev) => {
              if (!prev) return byId;
              const prevTime = new Date(prev.updatedAt || prev.issuedAt || prev.createdAt || 0).getTime() || 0;
              const byIdTime = new Date(byId.updatedAt || byId.issuedAt || byId.createdAt || 0).getTime() || 0;
              return byIdTime >= prevTime ? byId : prev;
            });
            return;
          }
        }
      } finally {
        if (!cancelled) setIsResolvingRemotePrint(false);
      }
    };

    resolvePrint();

    return () => {
      cancelled = true;
    };
  }, [quotations, initialBookingParams, user?.uid]);

  // -------------------------------------------------------------
  // Handlers: All mutate Cloud Firestore directly (100% cloud-first)
  // onSnapshot immediately broadcasts the change to all connected clients
  // -------------------------------------------------------------

  // Save / Update Quotation directly to localStorage, Server API, & Cloud Firestore
  // and notify line-oa-kx via window.opener, BroadcastChannel, and storage events
  const handleSaveQuotation = async (saved: Quotation) => {
    const cleanBookingId = saved.bookingId?.trim() || undefined;
    const cleanBookingCode = saved.bookingCode?.trim() || undefined;
    const cleanConfirmNo = saved.confirmationNumber?.trim() || undefined;
    const effectiveBookingKey =
      cleanBookingId || cleanBookingCode || cleanConfirmNo || undefined;
    const normalizedQuoteNumber =
      saved.quoteNumber?.trim() || getNextQuotationNumber(quotations, saved.issueDate);
    const cleanedItems = deduplicateFoodItems(saved.items || []);
    const links = buildQuotationLinks(
      saved.id,
      cleanBookingId,
      normalizedQuoteNumber,
      saved.issueDate,
      undefined,
      {
        confirmationNumber: cleanConfirmNo,
        bookingCode: cleanBookingCode,
        eventDate: saved.eventDate,
        usageDate: saved.usageDate,
        items: cleanedItems,
      }
    );
    const totalAmount = computeItemsTotalAmount(cleanedItems);
    const nowIso = new Date().toISOString();
    const issuedAt = saved.issuedAt || saved.createdAt || nowIso;
    const resolvedDriveUrl = getQuotationDriveUrl(saved);
    const resolvedFileId = saved.fileId?.trim() || undefined;
    const resolvedFileUrl = resolvedDriveUrl || links.fileUrl;
    const resolvedPdfUrl = resolvedDriveUrl || links.pdfUrl;
    const resolvedFileName = isRealQuotationNumberToken(normalizedQuoteNumber)
      ? links.fileName
      : saved.fileName?.trim() || links.fileName;
    const resolvedFileUpdatedAt = saved.fileUpdatedAt?.trim() || undefined;

    const enrichedSaved: Quotation = createCompactQuotationSnapshot({
      ...saved,
      items: cleanedItems,
      quoteNumber: normalizedQuoteNumber,
      bookingId: cleanBookingId,
      bookingCode: cleanBookingCode,
      confirmationNumber: cleanConfirmNo,
      documentUrl: links.documentUrl,
      quotationUrl: links.quotationUrl,
      fileUrl: resolvedFileUrl,
      pdfUrl: resolvedPdfUrl,
      driveUrl: resolvedDriveUrl,
      fileId: resolvedFileId,
      fileName: resolvedFileName,
      fileUpdatedAt: resolvedFileUpdatedAt,
      viewUrl: links.viewUrl,
      printUrl: links.printUrl,
      issuedAt,
      totalAmount,
      userId: saved.userId || user?.uid || undefined,
      updatedAt: nowIso,
    });

    const wasCreatingOrEditing = currentTab === 'create';
    const bookingRecord = buildBookingQuotationRecord(enrichedSaved);

    invalidateServerLookupCaches();
    resolvedPrintLookupKeyRef.current = '';
    setIsSyncing(true);
    setQuotations((prev) => {
      const exists = prev.some((q) => q.id === enrichedSaved.id);
      const next = exists
        ? prev.map((q) => (q.id === enrichedSaved.id ? enrichedSaved : q))
        : [enrichedSaved, ...prev];
      saveQuotationsLocalCache(next);
      return next;
    });
    if (serverFallbackItemsRef.current.length > 0) {
      const existsInFallback = serverFallbackItemsRef.current.some((q) => q.id === enrichedSaved.id);
      serverFallbackItemsRef.current = existsInFallback
        ? serverFallbackItemsRef.current.map((q) => (q.id === enrichedSaved.id ? enrichedSaved : q))
        : [enrichedSaved, ...serverFallbackItemsRef.current];
    }

    if (viewingQuotationRef.current?.id === enrichedSaved.id) {
      setViewingQuotation(enrichedSaved);
    }

    // 1. Immediately persist booking-linked quotation payload & customer database record to localStorage
    if (bookingRecord) {
      saveBookingQuotationToLocalStorage(bookingRecord);
    }
    try {
      if (enrichedSaved.customer?.customerCode?.trim()) {
        upsertCustomerRecord({
          customerCode: enrichedSaved.customer.customerCode.trim(),
          name: enrichedSaved.customer.name?.trim(),
          taxId: enrichedSaved.customer.taxId?.trim(),
          address: enrichedSaved.customer.address?.trim(),
          contactPerson: enrichedSaved.customer.contactPerson?.trim(),
          mobile: enrichedSaved.customer.mobile?.trim(),
          phone: enrichedSaved.customer.phone?.trim(),
          email: enrichedSaved.customer.email?.trim(),
          department: enrichedSaved.customer.department,
          discountRate: enrichedSaved.customer.discountRate,
          source: effectiveBookingKey ? 'LINE OA KX / ใบเสนอราคา' : 'บันทึกจากใบเสนอราคา',
        });
      }
    } catch {
      // ignore localStorage errors
    }

    // 2. Persist to Server API & Cloud Firestore
    try {
      await saveQuotationToFirestore(enrichedSaved);
      if (user) {
        setFirestorePermissionDenied(false);
        setIsCloudConnected(true);
      }
    } catch (error) {
      console.warn('Failed to save quotation to Firestore:', error);
      if (isFirestorePermissionError(error)) {
        setFirestorePermissionDenied(true);
      }
      setIsCloudConnected(false);
    } finally {
      setIsSyncing(false);
      setEditingQuotation(null);
      setCurrentTab('list');
      showStatusToast(`บันทึกใบเสนอราคา ${enrichedSaved.quoteNumber} เรียบร้อยแล้ว`);

      // 3. Broadcast full payload back to line-oa-kx across all browser channels
      if (bookingRecord) {
        notifyBookingQuotationSaved(bookingRecord);
      }

      if (wasCreatingOrEditing && effectiveBookingKey) {
        // Clear booking query params from URL so refresh won't re-open prefill
        try {
          if (window.location.search) {
            window.history.replaceState({}, '', window.location.pathname);
          }
        } catch {}

        // Open DocumentViewerModal immediately so user can view/print/PDF/copy link right away
        setViewingQuotation(enrichedSaved);
      }
    }
  };

  // Duplicate Quotation directly to Firestore
  const handleDuplicateQuotation = async (source: Quotation) => {
    setIsSyncing(true);
    const today = new Date().toISOString().split('T')[0];
    const newQuoteNumber = getNextQuotationNumber(quotations, today);

    const duplicated: Quotation = {
      ...source,
      id: `quote-${Date.now()}`,
      quoteNumber: newQuoteNumber,
      issueDate: today,
      jobTitle: `${source.jobTitle} (สำเนา)`,
      status: 'DRAFT',
      statusLogs: [
        {
          id: `log-${Date.now()}`,
          status: 'DRAFT',
          timestamp: new Date().toISOString(),
          note: `สร้างโดยทำสำเนาจากเลขที่ ${source.quoteNumber}`,
          updatedBy: userProfile?.displayName || 'พจนา (ฝ่ายขาย)',
        },
      ],
      paymentSlip: undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    try {
      await saveQuotationToFirestore(duplicated);
      setIsCloudConnected(Boolean(user));
    } catch (error) {
      console.warn('Failed to save duplicate quotation to Firestore:', error);
      setIsCloudConnected(false);
    } finally {
      setQuotations((prev) => [duplicated, ...prev]);
      setIsSyncing(false);
      setEditingQuotation(duplicated);
      setCurrentTab('create');
    }
  };

  // Delete Request
  const handleDeleteQuotationRequest = (id: string) => {
    const target = quotations.find((q) => q.id === id);
    if (target) {
      setDeletingQuotation(target);
    }
  };

  // Confirm Delete directly from Firestore (+ booking link cleanup)
  const handleConfirmDeleteQuotation = async (id: string) => {
    setIsSyncing(true);
    const targetBookingId = deletingQuotation?.bookingId;
    const targetBookingCode = deletingQuotation?.bookingCode;
    const targetConfirmNo = deletingQuotation?.confirmationNumber;
    setQuotations((prev) => prev.filter((q) => q.id !== id));
    try {
      await deleteQuotationFromFirestore(id, targetBookingId, targetConfirmNo, targetBookingCode);
      if (user) {
        setFirestorePermissionDenied(false);
        setIsCloudConnected(true);
      }
    } catch (error) {
      console.warn('Failed to delete quotation from Firestore:', error);
      if (isFirestorePermissionError(error)) {
        setFirestorePermissionDenied(true);
      }
      setIsCloudConnected(false);
    } finally {
      setIsSyncing(false);
      if (viewingQuotation?.id === id) setViewingQuotation(null);
      setDeletingQuotation(null);
    }
  };

  // Clear all quotations directly from Firestore
  const handleClearAllQuotations = async () => {
    setIsSyncing(true);
    setQuotations([]);
    try {
      await clearAllQuotationsFromFirestore();
    } catch (error) {
      console.warn('Failed to clear Firestore collection:', error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Restore demo quotations directly to Firestore
  const handleRestoreDemoQuotations = async () => {
    setIsSyncing(true);
    try {
      await restoreDemoQuotationsToFirestore();
      setQuotations(loadQuotationsLocalCache());
    } catch (error) {
      console.warn('Failed to restore demo quotations to Firestore:', error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Update Status optimistically in state, localStorage, Server API, & Cloud Firestore
  const handleUpdateStatus = async (
    newStatus: QuotationStatus,
    note: string,
    updatedBy: string,
    attachments?: StatusAttachment[]
  ) => {
    const targetQuotation = statusModalQuotationRef.current || statusModalQuotation;
    if (!targetQuotation) return;
    setIsSyncing(true);

    const existingLogs = Array.isArray(targetQuotation.statusLogs)
      ? targetQuotation.statusLogs
      : [];
    const nowIso = new Date().toISOString();
    const optimisticUpdated: Quotation = {
      ...targetQuotation,
      status: newStatus,
      statusLogs: [
        ...existingLogs,
        {
          id: `log-${Date.now()}`,
          status: newStatus,
          timestamp: nowIso,
          note: note || `เปลี่ยนสถานะเป็น ${newStatus}`,
          updatedBy: updatedBy || userProfile?.displayName || 'เจ้าหน้าที่ KX',
          attachments: attachments && attachments.length > 0 ? attachments : undefined,
        },
      ],
      updatedAt: nowIso,
    };

    // 1. Update UI state & localStorage caches immediately so status never feels stuck
    setQuotations((prev) => {
      const next = prev.map((q) => (q.id === optimisticUpdated.id ? optimisticUpdated : q));
      saveQuotationsLocalCache(next);
      return next;
    });
    setStatusModalQuotation(optimisticUpdated);
    if (viewingQuotationRef.current?.id === optimisticUpdated.id) {
      setViewingQuotation(optimisticUpdated);
    }

    const updatedBookingRecord = buildBookingQuotationRecord(optimisticUpdated);
    if (updatedBookingRecord) {
      notifyBookingQuotationSaved(updatedBookingRecord);
    }

    showStatusToast(`บันทึกการเปลี่ยนสถานะเป็น ${newStatus} เรียบร้อยแล้ว`);

    // 2. Persist via Server API & Firestore cleanly
    try {
      await saveQuotationToFirestore(optimisticUpdated);
    } catch (error) {
      console.warn('Status sync notice (local & UI updated):', error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Add attachment to specific history log directly
  const handleAddAttachmentToLog = async (
    logId: string,
    attachment: StatusAttachment
  ) => {
    const targetQuotation = statusModalQuotationRef.current || statusModalQuotation;
    if (!targetQuotation) return;
    setIsSyncing(true);

    const existingLogs = Array.isArray(targetQuotation.statusLogs)
      ? targetQuotation.statusLogs
      : [];
    const updatedQuote: Quotation = {
      ...targetQuotation,
      statusLogs: existingLogs.map((log) => {
        if (log.id !== logId) return log;
        return {
          ...log,
          attachments: [...(log.attachments || []), attachment],
        };
      }),
      updatedAt: new Date().toISOString(),
    };

    setQuotations((prev) => {
      const next = prev.map((q) => (q.id === updatedQuote.id ? updatedQuote : q));
      saveQuotationsLocalCache(next);
      return next;
    });
    setStatusModalQuotation(updatedQuote);
    if (viewingQuotationRef.current?.id === updatedQuote.id) {
      setViewingQuotation(updatedQuote);
    }

    try {
      await saveQuotationToFirestore(updatedQuote);
    } catch (error) {
      console.warn('Failed to save log attachment in Firestore:', error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Save payment slip and mark as PAID
  const handleSaveSlip = async (slip: PaymentSlip) => {
    const targetQuotation = slipModalQuotation;
    if (!targetQuotation) return;
    setIsSyncing(true);

    const existingLogs = Array.isArray(targetQuotation.statusLogs)
      ? targetQuotation.statusLogs
      : [];
    const nowIso = new Date().toISOString();
    const optimisticUpdated: Quotation = {
      ...targetQuotation,
      paymentSlip: slip,
      status: 'PAID',
      statusLogs: [
        ...existingLogs,
        {
          id: `log-${Date.now()}`,
          status: 'PAID',
          timestamp: nowIso,
          note: `แนบสลิปการโอนเงิน ${slip.bankName || ''} ยอด ฿${slip.amount.toLocaleString()} เลขที่อ้างอิง: ${slip.refNumber || '-'}`,
          updatedBy: userProfile?.displayName || 'ฝ่ายบัญชีและการเงิน',
        },
      ],
      updatedAt: nowIso,
    };

    setQuotations((prev) => {
      const next = prev.map((q) => (q.id === optimisticUpdated.id ? optimisticUpdated : q));
      saveQuotationsLocalCache(next);
      return next;
    });
    setSlipModalQuotation(null);
    if (statusModalQuotationRef.current?.id === optimisticUpdated.id) {
      setStatusModalQuotation(optimisticUpdated);
    }
    if (viewingQuotationRef.current?.id === optimisticUpdated.id) {
      setViewingQuotation(optimisticUpdated);
    }

    const updatedBookingRecord = buildBookingQuotationRecord(optimisticUpdated);
    if (updatedBookingRecord) {
      notifyBookingQuotationSaved(updatedBookingRecord);
    }
    showStatusToast('บันทึกสลิปและอัปเดตสถานะ PAID เรียบร้อยแล้ว');

    try {
      await saveQuotationToFirestore(optimisticUpdated);
    } catch (error) {
      console.warn('Failed to save payment slip in Firestore:', error);
    } finally {
      setIsSyncing(false);
    }
  };

  // Multi-App Management Handlers
  const handleSaveApp = (newApp: WorkspaceApp) => {
    setApps((prev) => {
      const updated = [...prev, newApp];
      try {
        localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
    setActiveAppId(newApp.id);
    try {
      localStorage.setItem(ACTIVE_APP_STORAGE_KEY, newApp.id);
    } catch (e) {}
  };

  const handleDeleteCustomApp = (appId: string) => {
    setApps((prev) => {
      const updated = prev.filter((a) => a.id !== appId);
      try {
        localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
    if (activeAppId === appId) {
      setActiveAppId('quotation');
      try {
        localStorage.setItem(ACTIVE_APP_STORAGE_KEY, 'quotation');
      } catch (e) {}
    }
  };

  const handleSelectApp = (id: string) => {
    const targetApp = apps.find((a) => a.id === id);
    if (targetApp && targetApp.type === 'link' && targetApp.url) {
      window.open(targetApp.url, '_blank');
      return;
    }
    setActiveAppId(id);
    try {
      localStorage.setItem(ACTIVE_APP_STORAGE_KEY, id);
    } catch (e) {}
  };

  const handleToggleSidebarCollapse = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch (e) {}
      return next;
    });
  };

  // Dedicated Print Mode: Check if URL query has ?print=QUOTE_ID or ?mode=print
  // Placed BEFORE userProfile check so print window loads instantly without auth delay
  const urlParams = buildSearchParamsWithHash(
    window.location.search,
    window.location.hash,
    window.location.pathname
  );
  const printId = urlParams.get('print')?.trim() || '';
  const isPrintRoute = Boolean(printId || initialBookingParams.mode === 'print');
  const printPage = (urlParams.get('page') as 'quotation' | 'annex' | 'both') || 'both';
  const autoDownloadPdf = (() => {
    const fmt = (urlParams.get('format') || '').toLowerCase();
    const dl = (urlParams.get('download') || '').toLowerCase();
    return fmt === 'pdf' || dl === 'pdf' || dl === '1' || dl === 'true';
  })();

  if (isPrintRoute) {
    const rawPrintQuoteNum =
      urlParams.get('quotationNumber')?.trim() ||
      urlParams.get('quoteNumber')?.trim() ||
      initialBookingParams.quoteNumber?.trim() ||
      undefined;
    const printCriteria: QuotationLookupCriteria = {
      quoteId:
        (printId && !printId.startsWith('url-') ? printId : undefined) ||
        initialBookingParams.viewQuoteId?.trim() ||
        undefined,
      bookingId:
        urlParams.get('bookingId')?.trim() || initialBookingParams.bookingId?.trim() || undefined,
      bookingCode:
        urlParams.get('bookingCode')?.trim() || initialBookingParams.bookingCode?.trim() || undefined,
      confirmationNumber:
        urlParams.get('confirmationNumber')?.trim() ||
        initialBookingParams.confirmationNumber?.trim() ||
        undefined,
      quotationNumber:
        rawPrintQuoteNum && isRealQuotationNumberToken(rawPrintQuoteNum)
          ? rawPrintQuoteNum
          : undefined,
      customerCode: initialBookingParams.customerCode?.trim() || undefined,
    };
    const hasPrintCriteria = Boolean(
      printCriteria.quoteId ||
        printCriteria.bookingId ||
        printCriteria.bookingCode ||
        printCriteria.confirmationNumber ||
        printCriteria.quotationNumber
    );

    const inState =
      (printId ? quotations.find((q) => q.id === printId) : undefined) ||
      (hasPrintCriteria ? pickBestMatchingQuotation(quotations, printCriteria) : null);

    let printQuotation = (() => {
      if (inState && remotePrintQuotation) {
        const stateTime = new Date(inState.updatedAt || inState.issuedAt || inState.createdAt || 0).getTime() || 0;
        const remoteTime = new Date(remotePrintQuotation.updatedAt || remotePrintQuotation.issuedAt || remotePrintQuotation.createdAt || 0).getTime() || 0;
        return remoteTime >= stateTime ? remotePrintQuotation : inState;
      }
      return remotePrintQuotation || inState || undefined;
    })();

    // Check localStorage / sessionStorage matching printId or printCriteria
    if (!printQuotation) {
      try {
        const cached = localStorage.getItem('print_quotation_data') || sessionStorage.getItem('print_quotation_data');
        if (cached) {
          const parsed = JSON.parse(cached) as Quotation;
          if (
            parsed &&
            ((printId && parsed.id === printId) ||
              (hasPrintCriteria && scoreQuotationMatch(parsed, printCriteria) > 0))
          ) {
            printQuotation = parsed;
          }
        }
      } catch (e) {
        console.warn('Failed reading cached quotation for print:', e);
      }
    }

    // Check attached URL snapshot or syncable prefill params if remote/storage had no persisted record
    if (!printQuotation && attachedUrlQuotation) {
      if (!hasPrintCriteria || scoreQuotationMatch(attachedUrlQuotation, printCriteria) > 0) {
        printQuotation = attachedUrlQuotation;
      }
    }
    if (!printQuotation && hasSyncableBookingContent(initialBookingParams)) {
      if (!hasPrintCriteria || doesBookingPrefillMatchCriteria(initialBookingParams, printCriteria)) {
        const fallbackQuote = buildFallbackQuotationFromPrefill(initialBookingParams);
        if (fallbackQuote && (!hasPrintCriteria || scoreQuotationMatch(fallbackQuote, printCriteria) > 0)) {
          printQuotation = fallbackQuote;
        }
      }
    }

    // Wait for remote/server verification before rendering/printing so we don't trigger window.print on stale cache or draft prefill
    if (isResolvingRemotePrint || (!printQuotation && isLoadingQuotations)) {
      return (
        <div className="min-h-screen bg-[#ffffff] flex items-center justify-center text-[#000000]">
          <div className="text-center space-y-3">
            <div className="w-10 h-10 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin mx-auto"></div>
            <p className="text-sm text-[#31393b] font-medium tracking-wide">
              กำลังโหลดเอกสารสำหรับการพิมพ์...
            </p>
          </div>
        </div>
      );
    }

    if (printQuotation) {
      return (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#ffffff] flex items-center justify-center text-[#000000]">
              <div className="w-10 h-10 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin" />
            </div>
          }
        >
          <PrintView
            quotation={sanitizeQuotationFoodItems(printQuotation)}
            page={printPage}
            autoDownloadPdf={autoDownloadPdf}
            onClose={() => {
              if (window.opener) {
                window.close();
              } else {
                window.history.replaceState({}, '', window.location.pathname);
                window.location.reload();
              }
            }}
          />
        </Suspense>
      );
    }

    return (
      <div className="min-h-screen bg-[#f8f9fa] flex flex-col items-center justify-center p-4">
        <div className="bg-[#ffffff] p-6 rounded-xl shadow-sm border border-[#999ca3]/40 text-center max-w-md w-full space-y-4">
          <p className="text-base font-semibold text-[#000000]">ไม่พบเอกสารใบเสนอราคาที่ต้องการพิมพ์</p>
          <button
            onClick={() => {
              window.history.replaceState({}, '', window.location.pathname);
              window.location.reload();
            }}
            className="px-5 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-sm font-semibold cursor-pointer transition-colors"
          >
            กลับสู่หน้าหลัก
          </button>
        </div>
      </div>
    );
  }

  // Dedicated Direct Document View Mode (for "เปิดดูใบเสนอราคา" from LINE OA KX on mobile & desktop)
  // Placed BEFORE userProfile auth guard so linked documents open immediately without login
  if (showPublicBookingViewer) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#ffffff] flex items-center justify-center">
            <div className="w-10 h-10 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin" />
          </div>
        }
      >
        <PublicQuotationViewer
          quotations={quotations}
          bookingId={initialBookingParams.bookingId}
          bookingCode={initialBookingParams.bookingCode}
          confirmationNumber={initialBookingParams.confirmationNumber}
          quotationNumber={initialBookingParams.quoteNumber}
          customerCode={initialBookingParams.customerCode}
          quoteId={initialBookingParams.viewQuoteId}
          prefillParams={initialBookingParams}
          attachedQuotation={attachedUrlQuotation}
          callbackUrl={activeCallbackUrl}
          apiUrl={initialBookingParams.apiUrl}
          authLoading={loading}
          authUid={user?.uid}
          onOpenInApp={(q) => {
            hasAppliedBookingPrefillRef.current = true;
            setHasDismissedPublicView(true);
            setIsPublicViewActive(false);
            setActiveAppId('quotation');
            setEditingQuotation(q);
            setCurrentTab('create');
          }}
          onCreateFromBooking={() => {
            hasAppliedBookingPrefillRef.current = true;
            setHasDismissedPublicView(true);
            setIsPublicViewActive(false);
            setActiveAppId('quotation');
            syncCustomerFromPrefillParams(initialBookingParams);
            const prefilled = buildBookingPrefillQuotation(initialBookingParams);
            setEditingQuotation(prefilled);
            setCurrentTab('create');
          }}
          onBackHome={() => {
            setHasDismissedPublicView(true);
            setIsPublicViewActive(false);
            try {
              window.history.replaceState({}, '', window.location.pathname);
            } catch {}
          }}
        />
      </Suspense>
    );
  }

  // Loading Screen for Auth
  if (loading) {
    return (
      <div className="min-h-screen bg-[#ffffff] flex items-center justify-center text-[#000000]">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin mx-auto"></div>
          <p className="text-sm text-[#31393b] font-medium tracking-wide">
            กำลังตรวจสอบสิทธิ์การใช้งาน Knowledge Xchange...
          </p>
        </div>
      </div>
    );
  }

  // Authentication Guard: Must be logged in to access the system
  if (!userProfile) {
    return <LoginScreen />;
  }

  const currentActiveApp = apps.find((a) => a.id === activeAppId) || apps[0] || DEFAULT_WORKSPACE_APPS[0];

  return (
    <div className="min-h-screen bg-[#f8f9fa] flex text-[#000000] select-text">
      {/* Left Sidebar Menu */}
      <Sidebar
        apps={apps}
        activeAppId={activeAppId}
        onSelectApp={handleSelectApp}
        onAddApp={() => setIsAddAppModalOpen(true)}
        onDeleteCustomApp={handleDeleteCustomApp}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        quotationCount={quotations.length}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {activeAppId === 'quotation' ? (
          <>
            {/* Top Navbar with Real-time Cloud Connection Indicator */}
            <Navbar
              currentTab={currentTab}
              onSelectTab={(tab) => {
                if (tab === 'create') {
                  setEditingQuotation(null);
                }
                setCurrentTab(tab);
              }}
              quotationCount={quotations.length}
              isCloudConnected={isCloudConnected}
              cloudStatusMode={
                !isBrowserOnline
                  ? 'offline'
                  : user
                  ? firestorePermissionDenied
                    ? 'permission_denied'
                    : isCloudConnected
                    ? 'realtime'
                    : isLoadingQuotations
                    ? 'connecting'
                    : serverApiReachable
                    ? 'server'
                    : 'offline'
                  : serverApiReachable
                  ? 'server'
                  : 'auth_required'
              }
              isSyncing={isSyncing}
              onOpenSyncModal={() => setIsGlobalSyncModalOpen(true)}
              onToggleSidebar={() => setIsMobileSidebarOpen(true)}
            />

            {/* Main Content Area */}
            <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
              {currentTab === 'list' && (
                <QuotationList
                  quotations={quotations}
                  isLoading={isLoadingQuotations}
                  onSelectQuotation={(q) => setViewingQuotation(q)}
                  onEditQuotation={(q) => {
                    setEditingQuotation(sanitizeQuotationFoodItems(q));
                    setCurrentTab('create');
                  }}
                  onDuplicateQuotation={handleDuplicateQuotation}
                  onDeleteQuotation={handleDeleteQuotationRequest}
                  onOpenStatusModal={(q) => setStatusModalQuotation(q)}
                  onOpenSlipModal={(q) => setSlipModalQuotation(q)}
                  onCreateNew={() => {
                    setEditingQuotation(null);
                    setCurrentTab('create');
                  }}
                  onRestoreDemo={handleRestoreDemoQuotations}
                  onClearAll={handleClearAllQuotations}
                />
              )}

              {currentTab === 'analytics' && (
                <Suspense
                  fallback={
                    <div className="py-16 flex items-center justify-center">
                      <div className="w-8 h-8 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin" />
                    </div>
                  }
                >
                  <DataAnalyticsView
                    quotations={quotations}
                    onSelectQuotation={(q) => setViewingQuotation(q)}
                  />
                </Suspense>
              )}

              {currentTab === 'create' && (
                <Suspense
                  fallback={
                    <div className="py-16 flex items-center justify-center">
                      <div className="w-8 h-8 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin" />
                    </div>
                  }
                >
                  <QuotationEditor
                    key={
                      editingQuotation
                        ? editingQuotation.id ||
                          `prefill-${editingQuotation.bookingId || editingQuotation.bookingCode || editingQuotation.confirmationNumber || 'draft'}-${editingQuotation.updatedAt || ''}`
                        : 'new-quotation'
                    }
                    quotations={quotations}
                    initialQuotation={editingQuotation}
                    onSave={handleSaveQuotation}
                    onOpenExistingQuotation={(existing) => {
                      setEditingQuotation(existing);
                      setViewingQuotation(existing);
                    }}
                    onCancel={() => {
                      setEditingQuotation(null);
                      setCurrentTab('list');
                    }}
                  />
                </Suspense>
              )}
            </main>
          </>
        ) : (
          <Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center">
                <div className="w-8 h-8 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin" />
              </div>
            }
          >
            <AppWorkspaceView
              app={currentActiveApp}
              onBackToQuotation={() => handleSelectApp('quotation')}
              quotations={quotations}
              onSelectQuotation={(q) => {
                setViewingQuotation(q);
                handleSelectApp('quotation');
              }}
            />
          </Suspense>
        )}
      </div>

      {/* Add App Modal */}
      {isAddAppModalOpen && (
        <Suspense fallback={null}>
          <AddAppModal
            isOpen={isAddAppModalOpen}
            onClose={() => setIsAddAppModalOpen(false)}
            onSaveApp={handleSaveApp}
          />
        </Suspense>
      )}

      {/* Document Viewer Modal (A4 Print / Save PDF / View) */}
      {viewingQuotation && (
        <Suspense fallback={null}>
          <DocumentViewerModal
            quotation={viewingQuotation}
            isOpen={!!viewingQuotation}
            onClose={() => setViewingQuotation(null)}
            onEdit={(q) => {
              setEditingQuotation(q);
              setCurrentTab('create');
            }}
            onUpdateQuotation={handleSaveQuotation}
            onOpenStatusModal={(q) => setStatusModalQuotation(q)}
            onOpenSlipModal={(q) => setSlipModalQuotation(q)}
            callbackUrl={activeCallbackUrl}
          />
        </Suspense>
      )}

      {/* Status Tracker Modal */}
      {statusModalQuotation && (
        <Suspense fallback={null}>
          <StatusTrackerModal
            key={statusModalQuotation.id}
            quotation={statusModalQuotation}
            isOpen={!!statusModalQuotation}
            onClose={() => setStatusModalQuotation(null)}
            onUpdateStatus={handleUpdateStatus}
            onAddAttachmentToLog={handleAddAttachmentToLog}
            onOpenSlipModal={() => {
              setSlipModalQuotation(statusModalQuotation);
            }}
          />
        </Suspense>
      )}

      {/* Payment Slip Modal */}
      {slipModalQuotation && (
        <Suspense fallback={null}>
          <PaymentSlipModal
            key={slipModalQuotation.id}
            quotation={slipModalQuotation}
            isOpen={!!slipModalQuotation}
            onClose={() => setSlipModalQuotation(null)}
            onSaveSlip={handleSaveSlip}
          />
        </Suspense>
      )}

      {/* Delete Confirmation Modal */}
      {deletingQuotation && (
        <Suspense fallback={null}>
          <DeleteConfirmationModal
            quotation={deletingQuotation}
            isOpen={!!deletingQuotation}
            onClose={() => setDeletingQuotation(null)}
            onConfirmDelete={handleConfirmDeleteQuotation}
          />
        </Suspense>
      )}

      {/* Global Sync / Export LocalStorage to Cloud Firestore Modal */}
      {isGlobalSyncModalOpen && (
        <Suspense fallback={null}>
          <SyncToCloudModal
            isOpen={isGlobalSyncModalOpen}
            onClose={() => setIsGlobalSyncModalOpen(false)}
            existingCloudQuoteIds={quotations.map((q) => q.id)}
          />
        </Suspense>
      )}

      {/* Non-blocking Confirmation Toast */}
      {statusToast && (
        <div className="fixed bottom-5 right-5 z-[90] bg-[#31393b] text-[#ffffff] px-5 py-3 rounded-xl shadow-lg border border-[#999ca3]/30 text-sm font-semibold flex items-center gap-2.5 no-print max-w-md">
          <span className="w-2.5 h-2.5 rounded-full bg-[#e16236] shrink-0" />
          <span>{statusToast}</span>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
