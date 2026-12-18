import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense, lazy } from 'react';
import { X } from 'lucide-react';
import { Quotation, QuotationStatus, PaymentSlip, StatusAttachment, WorkspaceApp } from './types';
import { Navbar } from './components/Navbar';
import { Sidebar } from './components/Sidebar';
import { QuotationList } from './components/QuotationList';
import {
  getNextQuotationNumber,
  addReusableQuotationNumber,
  consumeReusableQuotationNumber,
  isValidReusableQuoteNumber,
  loadReusableQuotationNumbers,
} from './utils/numberGenerator';
import {
  BookingPrefillParams,
  QuotationLookupCriteria,
  QuotationDeleteNotification,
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
  parseQuotationDeleteNotification,
  parseQuotationDeleteNotificationFromLocation,
  parseBatchQuotationDeleteNotifications,
  reconcileQuotationsWithLocalBookingStores,
  doesRecordOrQuotationMatchDeleteCriteria,
  deleteQuotationRecordsLocallyByCriteria,
  notifyBookingQuotationDeleted,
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
  mergeLatestBookingIntoExistingQuotation,
  recordPersistedTombstones,
  clearPersistedTombstonesForSavedQuotation,
  filterQuotationsAgainstTombstones,
  purgeTombstonedAndCancelledLocalCaches,
  KX_DELETED_TOMBSTONES_STORAGE_KEY,
  loadPersistedTombstones,
  doesBookingCriteriaMatchQuotation,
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
const CancelledQuotationCleanupModal = lazy(() => import('./components/CancelledQuotationCleanupModal').then((m) => ({ default: m.CancelledQuotationCleanupModal })));
const PublicQuotationViewer = lazy(() => import('./components/PublicQuotationViewer').then((m) => ({ default: m.PublicQuotationViewer })));
const PrintView = lazy(() => import('./components/PrintView').then((m) => ({ default: m.PrintView })));
import {
  subscribeToQuotations,
  subscribeToBookingQuotationsSignals,
  subscribeToFirestoreTombstones,
  saveQuotationToFirestore,
  deleteQuotationFromFirestore,
  deleteQuotationDocOnlyIfAuthenticated,
  deleteMatchingQuotationsInFirestoreIfAuthenticated,
  saveTombstonesToFirestoreIfAuthenticated,
  clearAllQuotationsFromFirestore,
  restoreDemoQuotationsToFirestore,
  autoSyncLocalStorageToFirestore,
  fetchQuotationById,
  fetchQuotationByBookingId,
  fetchAllQuotationsFromServerApi,
  fetchServerDeletedTombstones,
  fetchCancelledBookingMarkersFromFirestore,
  findQuotationAcrossAllSources,
  getLastServerDeletedTombstones,
  getLastFirestoreDeletedTombstones,
  reconcileDeletedQuotationsOnServerApi,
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

  const initialDeleteNotification = useMemo<QuotationDeleteNotification | null>(() => {
    if (typeof window === 'undefined') return null;
    return parseQuotationDeleteNotificationFromLocation(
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
    if (fromUrl.mode === 'delete') {
      return { mode: 'delete' };
    }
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
  const [latestBookingPrefill, setLatestBookingPrefill] = useState<BookingPrefillParams | null>(() =>
    hasBookingPrefillParams(initialBookingParams) ? initialBookingParams : null
  );
  const [hasDismissedPublicView, setHasDismissedPublicView] = useState<boolean>(false);
  const [isPublicViewActive, setIsPublicViewActive] = useState<boolean>(() =>
    Boolean(
      !initialDeleteNotification &&
        initialBookingParams.mode !== 'delete' &&
        (initialBookingParams.mode === 'view' ||
          initialBookingParams.viewQuoteId ||
          (attachedUrlQuotation &&
            initialBookingParams.mode !== 'create' &&
            initialBookingParams.mode !== 'edit' &&
            initialBookingParams.mode !== 'print'))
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
    !initialDeleteNotification &&
      initialBookingParams.mode !== 'delete' &&
      (isPublicViewActive ||
        (!userProfile &&
          !hasDismissedPublicView &&
          hasExplicitBookingTarget &&
          initialBookingParams.mode !== 'create' &&
          initialBookingParams.mode !== 'edit' &&
          initialBookingParams.mode !== 'print'))
  );
  const [activeCallbackUrl, setActiveCallbackUrl] = useState<string | undefined>(
    initialBookingParams.callbackUrl
  );
  const [remotePrintQuotation, setRemotePrintQuotation] = useState<Quotation | null>(null);
  const [isResolvingRemotePrint, setIsResolvingRemotePrint] = useState<boolean>(false);
  const hasAppliedBookingPrefillRef = useRef<boolean>(false);
  const hasAppliedInitialDeleteRef = useRef<boolean>(false);
  const hasRunInitialCustomerSyncRef = useRef<boolean>(false);
  const serverFallbackItemsRef = useRef<Quotation[]>([]);
  const deletedSessionTombstonesRef = useRef<Map<string, number>>(new Map());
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

  // Modals & Delete/Toast State
  const [viewingQuotation, setViewingQuotation] = useState<Quotation | null>(null);
  const [statusModalQuotation, setStatusModalQuotation] = useState<Quotation | null>(null);
  const [slipModalQuotation, setSlipModalQuotation] = useState<Quotation | null>(null);
  const [deletingQuotation, setDeletingQuotation] = useState<Quotation | null>(null);
  const [isGlobalSyncModalOpen, setIsGlobalSyncModalOpen] = useState<boolean>(false);
  const [isCancelledCleanupModalOpen, setIsCancelledCleanupModalOpen] = useState<boolean>(false);
  const [postDeleteResetTick, setPostDeleteResetTick] = useState<number>(0);
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deletingInFlightIdsRef = useRef<Set<string>>(new Set());
  const recentDeleteSigRef = useRef<Map<string, number>>(new Map());
  const realtimeSyncInFlightRef = useRef<Promise<void> | null>(null);

  const dismissStatusToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setStatusToast(null);
  }, []);

  const showStatusToast = useCallback((msg: string, durationMs = 3000) => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setStatusToast(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setStatusToast(null);
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const viewingQuotationRef = useRef<Quotation | null>(null);
  const statusModalQuotationRef = useRef<Quotation | null>(null);
  const slipModalQuotationRef = useRef<Quotation | null>(null);
  const deletingQuotationRef = useRef<Quotation | null>(null);
  const latestBookingPrefillRef = useRef<BookingPrefillParams | null>(latestBookingPrefill);

  useEffect(() => {
    viewingQuotationRef.current = viewingQuotation;
  }, [viewingQuotation]);

  useEffect(() => {
    statusModalQuotationRef.current = statusModalQuotation;
  }, [statusModalQuotation]);

  useEffect(() => {
    slipModalQuotationRef.current = slipModalQuotation;
  }, [slipModalQuotation]);

  useEffect(() => {
    deletingQuotationRef.current = deletingQuotation;
  }, [deletingQuotation]);

  useEffect(() => {
    latestBookingPrefillRef.current = latestBookingPrefill;
  }, [latestBookingPrefill]);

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

    const toTombstoneNotifications = (
      tombstones: Array<QuotationDeleteNotification & { deletedAt?: number }>
    ): QuotationDeleteNotification[] =>
      tombstones.map((t) => ({
        quotationId: t.quotationId,
        bookingId: t.bookingId,
        bookingCode: t.bookingCode,
        confirmationNumber: t.confirmationNumber,
        quotationNumber: t.quotationNumber,
        customerName: t.customerName,
        jobTitle: t.jobTitle,
        reason: t.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
      }));

    const filterAliveList = (
      rawList: Quotation[],
      extraTombstones: Array<QuotationDeleteNotification & { deletedAt?: number }> = []
    ): { kept: Quotation[]; removed: Quotation[] } => {
      const mergedTombstones = [...extraTombstones, ...getLastFirestoreDeletedTombstones()];
      const { kept: notTombstoned, removed: tombRemoved } = filterQuotationsAgainstTombstones(
        rawList,
        mergedTombstones
      );
      const kept: Quotation[] = [];
      const removed: Quotation[] = [...tombRemoved];
      for (const q of notTombstoned) {
        const deletedAt = q?.id ? deletedSessionTombstonesRef.current.get(q.id) : undefined;
        if (!deletedAt) {
          kept.push(q);
          continue;
        }
        const createdAtMs = q.createdAt ? new Date(q.createdAt).getTime() || 0 : 0;
        if (createdAtMs > deletedAt + 10_000) {
          kept.push(q);
        } else {
          removed.push(q);
        }
      }
      return { kept, removed };
    };

    const releaseFreedFromPurgeResult = (
      purgeRes: ReturnType<typeof purgeTombstonedAndCancelledLocalCaches>,
      activeList: Quotation[]
    ) => {
      if (purgeRes.freedQuoteNumbers.length === 0) return;
      const activeNumberSet = new Set(
        activeList.map((q) => (q.quoteNumber || '').trim().toLowerCase()).filter(Boolean)
      );
      for (const entry of purgeRes.freedQuoteNumbers) {
        if (!isValidReusableQuoteNumber(entry.quoteNumber)) continue;
        if (activeNumberSet.has(entry.quoteNumber.trim().toLowerCase())) continue;
        addReusableQuotationNumber({
          quoteNumber: entry.quoteNumber,
          sourceBookingId: entry.bookingId,
          sourceBookingCode: entry.bookingCode,
          sourceConfirmNo: entry.confirmationNumber,
          customerName: entry.customerName,
          jobTitle: entry.jobTitle,
          reason: entry.reason,
        });
      }
    };

    const hydrateFallbackSources = async () => {
      const initialPurge = purgeTombstonedAndCancelledLocalCaches();
      const localCached = loadQuotationsLocalCache();
      releaseFreedFromPurgeResult(initialPurge, localCached);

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
      const serverTombstones = getLastServerDeletedTombstones();
      if (serverTombstones.length > 0) {
        recordPersistedTombstones(serverTombstones);
      }
      const serverPurge = purgeTombstonedAndCancelledLocalCaches(serverTombstones);
      const { kept: aliveServerItems } = filterAliveList(serverItems, serverTombstones);
      serverFallbackItemsRef.current = aliveServerItems;
      const { kept: merged, removed } = filterAliveList(
        mergeQuotationLists(aliveServerItems, localCached),
        serverTombstones
      );
      releaseFreedFromPurgeResult(serverPurge, merged);
      saveQuotationsLocalCache(merged);
      setQuotations((prev) =>
        prev.length > 0
          ? filterAliveList(mergeQuotationLists(prev, merged), serverTombstones).kept
          : merged
      );

      // Apply any server-side + persisted + local booking store cancellations immediately
      const pendingNotifs: QuotationDeleteNotification[] = [];
      if (serverTombstones.length > 0) {
        pendingNotifs.push(...toTombstoneNotifications(serverTombstones));
      }
      for (const q of removed) {
        pendingNotifs.push({
          quotationId: q.id,
          bookingId: q.bookingId,
          bookingCode: q.bookingCode,
          confirmationNumber: q.confirmationNumber,
          quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : undefined,
          customerName: q.customer?.name,
          jobTitle: q.jobTitle,
          reason: 'booking_cancelled',
        });
      }
      if (pendingNotifs.length > 0) {
        handleBatchQuotationDeleteNotificationsRef.current(pendingNotifs, {
          skipServerReconcile: true,
          silentIfNothingRemoved: true,
        });
      }
      const localStoreDeletes = reconcileQuotationsWithLocalBookingStores(merged);
      if (localStoreDeletes.length > 0) {
        handleBatchQuotationDeleteNotificationsRef.current(localStoreDeletes, {
          silentIfNothingRemoved: true,
        });
      }
    };

    // Wait for sign-in before subscribing when not in public/print mode
    if (!user && !userProfile) {
      if (showPublicBookingViewer || initialBookingParams.mode === 'print') {
        // Public viewer & print mode already query targeted endpoints directly; only hydrate local cache if needed
        const localPurge = purgeTombstonedAndCancelledLocalCaches();
        const localCached = filterAliveList(loadQuotationsLocalCache()).kept;
        releaseFreedFromPurgeResult(localPurge, localCached);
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
    const startupPurge = purgeTombstonedAndCancelledLocalCaches();
    const localCachedNow = filterAliveList(loadQuotationsLocalCache()).kept;
    releaseFreedFromPurgeResult(startupPurge, localCachedNow);
    const startupLocalStoreDeletes = reconcileQuotationsWithLocalBookingStores(localCachedNow);
    if (startupLocalStoreDeletes.length > 0) {
      recordPersistedTombstones(startupLocalStoreDeletes);
      const afterStorePurge = purgeTombstonedAndCancelledLocalCaches(startupLocalStoreDeletes);
      const afterCleanList = filterAliveList(localCachedNow, startupLocalStoreDeletes).kept;
      releaseFreedFromPurgeResult(afterStorePurge, afterCleanList);
      saveQuotationsLocalCache(afterCleanList);
      if (afterCleanList.length > 0) {
        setQuotations((prev) =>
          prev.length > 0
            ? filterAliveList(prev, startupLocalStoreDeletes).kept
            : afterCleanList
        );
      }
    } else if (localCachedNow.length > 0) {
      setQuotations((prev) => (prev.length > 0 ? filterAliveList(prev).kept : localCachedNow));
    }
    setIsSyncing(true);

    const areQuotationListsEquivalent = (a: Quotation[], b: Quotation[]): boolean => {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (
          a[i].id !== b[i].id ||
          a[i].updatedAt !== b[i].updatedAt ||
          a[i].status !== b[i].status ||
          a[i].quoteNumber !== b[i].quoteNumber
        ) {
          return false;
        }
      }
      return true;
    };

    const syncTinyServerTombstones = async () => {
      const tombstones = await fetchServerDeletedTombstones();
      if (isCancelled || tombstones.length === 0) return;
      recordPersistedTombstones(tombstones);
      const purgeRes = purgeTombstonedAndCancelledLocalCaches(tombstones);
      releaseFreedFromPurgeResult(purgeRes, quotationsRef.current);
      handleBatchQuotationDeleteNotificationsRef.current(toTombstoneNotifications(tombstones), {
        skipServerReconcile: true,
        silentIfNothingRemoved: true,
      });
    };

    let lastVisibilityTombstoneCheck = Date.now();
    const onVisibilityTombstoneSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastVisibilityTombstoneCheck < 5_000) return;
      lastVisibilityTombstoneCheck = now;
      void syncTinyServerTombstones();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityTombstoneSync);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onVisibilityTombstoneSync);
    }

    // Both Firebase-signed-in and server/local sessions check lightweight ETag-cached tombstones on startup & focus
    void syncTinyServerTombstones();

    if (!user) {
      hydrateFallbackSources()
        .catch(() => {})
        .finally(() => {
          if (!isCancelled) {
            setIsLoadingQuotations(false);
            setIsCloudConnected(false);
            setIsSyncing(false);
          }
        });
      return () => {
        isCancelled = true;
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', onVisibilityTombstoneSync);
        }
        if (typeof window !== 'undefined') {
          window.removeEventListener('focus', onVisibilityTombstoneSync);
        }
      };
    }

    const unsubscribe = subscribeToQuotations(
      (realtimeQuotes) => {
        if (isCancelled) return;
        const rawMerged =
          serverFallbackItemsRef.current.length > 0
            ? mergeQuotationLists(realtimeQuotes, serverFallbackItemsRef.current)
            : realtimeQuotes;
        const serverTombstones = [
          ...getLastServerDeletedTombstones(),
          ...getLastFirestoreDeletedTombstones(),
        ];
        const { kept: merged, removed } = filterAliveList(rawMerged, serverTombstones);
        if (removed.length > 0) {
          const purgeRes = purgeTombstonedAndCancelledLocalCaches(serverTombstones);
          releaseFreedFromPurgeResult(purgeRes, merged);
        }
        if (!areQuotationListsEquivalent(quotationsRef.current, merged)) {
          setQuotations(merged);
          saveQuotationsLocalCache(merged);
        }
        setIsLoadingQuotations(false);
        setFirestorePermissionDenied(false);
        setIsCloudConnected(true);
        setIsSyncing(false);

        const localStoreDeletes = reconcileQuotationsWithLocalBookingStores(merged);
        const tombstoneNotifs: QuotationDeleteNotification[] = [
          ...toTombstoneNotifications(serverTombstones),
          ...removed.map((q) => ({
            quotationId: q.id,
            bookingId: q.bookingId,
            bookingCode: q.bookingCode,
            confirmationNumber: q.confirmationNumber,
            quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : undefined,
            customerName: q.customer?.name,
            jobTitle: q.jobTitle,
            reason: 'booking_cancelled' as const,
          })),
        ];
        if (removed.length > 0) {
          for (const q of removed) {
            if (!q?.id) continue;
            void deleteQuotationDocOnlyIfAuthenticated(
              q.id,
              q.bookingId,
              q.confirmationNumber,
              q.bookingCode
            );
          }
        }
        if (tombstoneNotifs.length > 0) {
          handleBatchQuotationDeleteNotificationsRef.current(tombstoneNotifs, {
            skipServerReconcile: true,
            silentIfNothingRemoved: true,
          });
        }
        if (localStoreDeletes.length > 0) {
          handleBatchQuotationDeleteNotificationsRef.current(localStoreDeletes, {
            silentIfNothingRemoved: true,
          });
        }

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

    const unsubscribeBookingSignals = subscribeToBookingQuotationsSignals(
      (signals) => {
        if (isCancelled || signals.length === 0) return;
        handleBatchQuotationDeleteNotificationsRef.current(signals, {
          silentIfNothingRemoved: true,
        });
      },
      (error) => {
        console.warn('bookingQuotations real-time listener notice:', error.message);
      }
    );

    const unsubscribeFirestoreTombstones = subscribeToFirestoreTombstones(
      (tombstones) => {
        if (isCancelled || tombstones.length === 0) return;
        const purgeRes = purgeTombstonedAndCancelledLocalCaches(tombstones);
        releaseFreedFromPurgeResult(purgeRes, quotationsRef.current);
        handleBatchQuotationDeleteNotificationsRef.current(
          toTombstoneNotifications(tombstones),
          {
            skipServerReconcile: true,
            silentIfNothingRemoved: true,
          }
        );
      },
      (error) => {
        console.warn('quotationTombstones real-time listener notice:', error.message);
      }
    );

    return () => {
      isCancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityTombstoneSync);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibilityTombstoneSync);
      }
      unsubscribe();
      unsubscribeBookingSignals();
      unsubscribeFirestoreTombstones();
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

  // Unified local-first batch deletion handler when booking cancellation / missing booking / delete signal arrives
  const handleBatchQuotationDeleteNotificationsRef = useRef<
    (
      notifications: QuotationDeleteNotification[],
      options?: {
        skipServerReconcile?: boolean;
        silentIfNothingRemoved?: boolean;
      }
    ) => void
  >(() => {});

  const handleBookingQuotationDeleteNotificationRef = useRef<
    (notification: QuotationDeleteNotification) => void
  >(() => {});

  handleBatchQuotationDeleteNotificationsRef.current = (
    notifications: QuotationDeleteNotification[],
    options?: {
      skipServerReconcile?: boolean;
      silentIfNothingRemoved?: boolean;
    }
  ) => {
    if (!notifications || notifications.length === 0) return;

    const nowTs = Date.now();
    // Prune expired deduplication keys (> 10s)
    for (const [k, ts] of recentDeleteSigRef.current.entries()) {
      if (nowTs - ts > 10000) recentDeleteSigRef.current.delete(k);
    }

    const combinedLocal = mergeQuotationLists(
      quotationsRef.current,
      loadQuotationsLocalCache()
    );

    const activeNotifications: QuotationDeleteNotification[] = [];
    const allMatchedQuotes: Quotation[] = [];
    const allRemovedLocalQuotes: Quotation[] = [];
    const allRemovedLocalRecords: Array<Record<string, any>> = [];
    const allMatchedIdLowerSet = new Set<string>();
    const allMatchedIdSet = new Set<string>();

    for (const notification of notifications) {
      if (!notification) continue;
      const notifSig = [
        (notification.quotationId || '').trim().toLowerCase(),
        (notification.bookingId || '').trim().toLowerCase(),
        (notification.bookingCode || '').trim().toLowerCase(),
        (notification.confirmationNumber || '').trim().toLowerCase(),
        (notification.quotationNumber || '').trim().toLowerCase(),
      ].join('|');
      if (!notifSig || notifSig === '||||') continue;

      const stateMatches = combinedLocal.filter((q) =>
        doesRecordOrQuotationMatchDeleteCriteria(q, notification)
      );
      const preMatchedIds = stateMatches.map((q) => q.id).filter(Boolean);
      const localCleanup = deleteQuotationRecordsLocallyByCriteria(notification, preMatchedIds);

      const removedHereCount =
        stateMatches.length + localCleanup.removedQuotations.length + localCleanup.removedRecords.length;

      const lastProcessedAt = recentDeleteSigRef.current.get(notifSig);
      if (lastProcessedAt && nowTs - lastProcessedAt < 2000 && removedHereCount === 0) {
        continue;
      }
      recentDeleteSigRef.current.set(notifSig, nowTs);
      activeNotifications.push(notification);

      for (const q of stateMatches) {
        allMatchedQuotes.push(q);
        if (q?.id) {
          allMatchedIdSet.add(q.id);
          allMatchedIdLowerSet.add(q.id.trim().toLowerCase());
          deletedSessionTombstonesRef.current.set(q.id, nowTs);
        }
      }
      for (const q of localCleanup.removedQuotations) {
        allRemovedLocalQuotes.push(q);
        if (q?.id) {
          allMatchedIdSet.add(q.id);
          allMatchedIdLowerSet.add(q.id.trim().toLowerCase());
          deletedSessionTombstonesRef.current.set(q.id, nowTs);
        }
      }
      for (const mid of localCleanup.matchedIds) {
        if (mid) {
          allMatchedIdSet.add(mid);
          allMatchedIdLowerSet.add(mid.trim().toLowerCase());
          deletedSessionTombstonesRef.current.set(mid, nowTs);
        }
      }
      for (const rec of localCleanup.removedRecords) {
        allRemovedLocalRecords.push(rec as Record<string, any>);
      }
    }

    if (activeNotifications.length === 0) return;

    // Persist tombstones immediately across localStorage so reloads or delayed Firestore snapshots cannot resurrect
    const tombstonesToPersist: Array<QuotationDeleteNotification & { deletedAt?: number }> = [
      ...activeNotifications,
      ...allMatchedQuotes.map((q) => ({
        quotationId: q.id,
        bookingId: q.bookingId,
        bookingCode: q.bookingCode,
        confirmationNumber: q.confirmationNumber,
        quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : undefined,
        customerName: q.customer?.name,
        jobTitle: q.jobTitle,
        reason: 'booking_cancelled' as const,
        deletedAt: nowTs,
      })),
    ];
    recordPersistedTombstones(tombstonesToPersist);

    const matchesAnyNotification = (candidate: {
      id?: string;
      quoteNumber?: string;
      bookingId?: string;
      bookingCode?: string;
      confirmationNumber?: string;
    }) => {
      if (candidate.id && allMatchedIdLowerSet.has(candidate.id.trim().toLowerCase())) {
        return true;
      }
      return activeNotifications.some((n) =>
        doesRecordOrQuotationMatchDeleteCriteria(candidate, n, allMatchedIdLowerSet)
      );
    };

    const remainingQuotations = quotationsRef.current.filter((q) => !matchesAnyNotification(q));
    const removedStateCount = quotationsRef.current.length - remainingQuotations.length;
    if (removedStateCount > 0) {
      quotationsRef.current = remainingQuotations;
      setQuotations(remainingQuotations);
      saveQuotationsLocalCache(remainingQuotations);
      if (serverFallbackItemsRef.current.length > 0) {
        serverFallbackItemsRef.current = serverFallbackItemsRef.current.filter(
          (q) => !matchesAnyNotification(q)
        );
      }
    }

    // Close open viewer/editor/modals & reset matching prefill if they belong to any deleted quotation
    const curView = viewingQuotationRef.current;
    if (curView && matchesAnyNotification(curView)) {
      setViewingQuotation(null);
    }
    const curStatus = statusModalQuotationRef.current;
    if (curStatus && matchesAnyNotification(curStatus)) {
      setStatusModalQuotation(null);
    }
    const curSlip = slipModalQuotationRef.current;
    if (curSlip && matchesAnyNotification(curSlip)) {
      setSlipModalQuotation(null);
    }
    const curDeleting = deletingQuotationRef.current;
    if (curDeleting && matchesAnyNotification(curDeleting)) {
      setDeletingQuotation(null);
    }
    const curEditing = editingQuotationRef.current;
    if (
      curEditing &&
      matchesAnyNotification({
        id: curEditing.id,
        quoteNumber: curEditing.quoteNumber,
        bookingId: curEditing.bookingId,
        bookingCode: curEditing.bookingCode,
        confirmationNumber: curEditing.confirmationNumber,
      })
    ) {
      setEditingQuotation(null);
      setLatestBookingPrefill(null);
      if (currentTabRef.current === 'create') {
        setCurrentTab('list');
      }
    } else {
      const curPrefill = latestBookingPrefillRef.current;
      if (
        curPrefill &&
        matchesAnyNotification({
          id: curPrefill.viewQuoteId,
          quoteNumber: curPrefill.quoteNumber,
          bookingId: curPrefill.bookingId,
          bookingCode: curPrefill.bookingCode,
          confirmationNumber: curPrefill.confirmationNumber,
        })
      ) {
        setLatestBookingPrefill(null);
      }
    }

    // Collect freed quotation numbers and register them into the local reusable pool immediately
    const remainingActiveSet = new Set(
      remainingQuotations.map((q) => (q.quoteNumber || '').trim().toLowerCase()).filter(Boolean)
    );
    const existingPoolLower = new Set(
      loadReusableQuotationNumbers().map((entry) => entry.quoteNumber.trim().toLowerCase())
    );
    const freedMap = new Map<string, string>();
    const newlyFreedList: string[] = [];
    const primaryFallbackNotif = activeNotifications[0];

    const tryAddFreedNumber = (
      rawNo: string | undefined,
      meta: {
        bookingId?: string;
        bookingCode?: string;
        confirmationNumber?: string;
        customerName?: string;
        jobTitle?: string;
        reason?: 'booking_cancelled' | 'quotation_deleted';
      }
    ) => {
      const cleanNo = (rawNo || '').trim();
      if (!isValidReusableQuoteNumber(cleanNo)) return;
      const lower = cleanNo.toLowerCase();
      if (remainingActiveSet.has(lower)) return;
      const wasAlreadyInPool = existingPoolLower.has(lower);
      const added = addReusableQuotationNumber({
        quoteNumber: cleanNo,
        sourceBookingId: meta.bookingId || primaryFallbackNotif?.bookingId,
        sourceBookingCode: meta.bookingCode || primaryFallbackNotif?.bookingCode,
        sourceConfirmNo: meta.confirmationNumber || primaryFallbackNotif?.confirmationNumber,
        customerName: meta.customerName || primaryFallbackNotif?.customerName,
        jobTitle: meta.jobTitle || primaryFallbackNotif?.jobTitle,
        reason: meta.reason || primaryFallbackNotif?.reason || 'booking_cancelled',
      });
      if (added) {
        freedMap.set(lower, cleanNo);
        if (!wasAlreadyInPool) {
          existingPoolLower.add(lower);
          newlyFreedList.push(cleanNo);
        }
      }
    };

    for (const q of [...allMatchedQuotes, ...allRemovedLocalQuotes]) {
      tryAddFreedNumber(q.quoteNumber, {
        bookingId: q.bookingId,
        bookingCode: q.bookingCode,
        confirmationNumber: q.confirmationNumber,
        customerName: q.customer?.name,
        jobTitle: q.jobTitle,
      });
    }
    for (const rec of allRemovedLocalRecords) {
      tryAddFreedNumber(rec.quotationNumber || rec.quoteNumber, {
        bookingId: rec.bookingId,
        bookingCode: rec.bookingCode,
        confirmationNumber: rec.confirmationNumber,
        customerName: rec.customerName,
        jobTitle: rec.jobTitle,
      });
    }
    for (const n of activeNotifications) {
      if (n.quotationNumber) {
        tryAddFreedNumber(n.quotationNumber, {
          bookingId: n.bookingId,
          bookingCode: n.bookingCode,
          confirmationNumber: n.confirmationNumber,
          customerName: n.customerName,
          jobTitle: n.jobTitle,
          reason: n.reason,
        });
      }
    }

    const freedQuoteNumbers = Array.from(freedMap.values());
    const totalLocalRemoved =
      removedStateCount + allMatchedQuotes.length + allRemovedLocalQuotes.length + allRemovedLocalRecords.length;

    // Quietly clean matching cloud docs across quotations, bookingQuotations & persist cloud tombstones if signed in
    if (user) {
      void saveTombstonesToFirestoreIfAuthenticated(tombstonesToPersist);
      const seenDocIds = new Set<string>();
      for (const q of allMatchedQuotes) {
        if (!q?.id || seenDocIds.has(q.id)) continue;
        seenDocIds.add(q.id);
        void deleteQuotationDocOnlyIfAuthenticated(
          q.id,
          q.bookingId,
          q.confirmationNumber,
          q.bookingCode
        );
      }
      for (const rec of allRemovedLocalRecords) {
        const recQId = rec.quotationId || '';
        if (recQId && seenDocIds.has(recQId)) continue;
        if (recQId) seenDocIds.add(recQId);
        void deleteQuotationDocOnlyIfAuthenticated(
          recQId,
          rec.bookingId,
          rec.confirmationNumber,
          rec.bookingCode
        );
      }
      for (const n of activeNotifications) {
        void deleteMatchingQuotationsInFirestoreIfAuthenticated(n);
      }
    }

    // Persist tombstone on Express server in a single deduplicated POST (prevents deleted quotations from returning)
    if (!options?.skipServerReconcile && (totalLocalRemoved > 0 || !options?.silentIfNothingRemoved)) {
      const reconcileCriteria = activeNotifications.map((n) => ({
        quotationId: n.quotationId,
        bookingId: n.bookingId,
        bookingCode: n.bookingCode,
        confirmationNumber: n.confirmationNumber,
        quotationNumber: n.quotationNumber,
        customerName: n.customerName,
        jobTitle: n.jobTitle,
        reason: n.reason || 'booking_cancelled',
      }));
      void reconcileDeletedQuotationsOnServerApi(reconcileCriteria);
    }

    if (totalLocalRemoved > 0) {
      setPostDeleteResetTick((t) => t + 1);
    }

    if (totalLocalRemoved > 0 || newlyFreedList.length > 0) {
      notifyBookingQuotationDeleted({
        quotationId: allMatchedQuotes[0]?.id || primaryFallbackNotif?.quotationId,
        bookingId: primaryFallbackNotif?.bookingId || allMatchedQuotes[0]?.bookingId,
        bookingCode: primaryFallbackNotif?.bookingCode || allMatchedQuotes[0]?.bookingCode,
        confirmationNumber:
          primaryFallbackNotif?.confirmationNumber || allMatchedQuotes[0]?.confirmationNumber,
        quotationNumber: freedQuoteNumbers[0] || primaryFallbackNotif?.quotationNumber,
        freedQuoteNumbers,
        reason: primaryFallbackNotif?.reason || 'booking_cancelled',
      });
    }

    if (options?.silentIfNothingRemoved && totalLocalRemoved === 0 && newlyFreedList.length === 0) {
      return;
    }

    if (freedQuoteNumbers.length > 0 && (totalLocalRemoved > 0 || newlyFreedList.length > 0)) {
      const displayNumbers = newlyFreedList.length > 0 ? newlyFreedList : freedQuoteNumbers;
      showStatusToast(
        `ลบใบเสนอราคา ${displayNumbers.join(', ')} ตามการยกเลิกแล้ว และบันทึกเป็นเลขที่ว่างพร้อมนำกลับมาใช้ใหม่`
      );
    } else if (totalLocalRemoved > 0) {
      showStatusToast('ลบใบเสนอราคาที่ผูกกับรายการจองที่ยกเลิกเรียบร้อยแล้ว');
    }
  };

  handleBookingQuotationDeleteNotificationRef.current = (
    notification: QuotationDeleteNotification
  ) => {
    handleBatchQuotationDeleteNotificationsRef.current([notification]);
  };

  // Apply URL-based delete notification once on startup (purely local-first, no extra API fetch)
  useEffect(() => {
    if (!initialDeleteNotification || hasAppliedInitialDeleteRef.current) return;
    hasAppliedInitialDeleteRef.current = true;
    handleBookingQuotationDeleteNotificationRef.current(initialDeleteNotification);
    try {
      if (window.location.search || window.location.hash) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      // ignore
    }
  }, [initialDeleteNotification]);

  // Listen for inbound booking / customerCode prefill & batch delete/sync notifications
  // from line-oa-kx via postMessage, BroadcastChannel, and localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleIncomingRawPayload = (rawData: unknown) => {
      const batchDeletes = parseBatchQuotationDeleteNotifications(rawData, quotationsRef.current);
      if (batchDeletes.length > 0) {
        handleBatchQuotationDeleteNotificationsRef.current(batchDeletes);
        return;
      }
      const parsed = parseBookingPrefillFromObject(rawData);
      if (!parsed || parsed.mode === 'view' || parsed.mode === 'print') return;
      if (parsed.mode === 'delete') {
        const asDelete: QuotationDeleteNotification = {
          quotationId: parsed.viewQuoteId,
          bookingId: parsed.bookingId,
          bookingCode: parsed.bookingCode,
          confirmationNumber: parsed.confirmationNumber,
          quotationNumber: isRealQuotationNumberToken(parsed.quoteNumber) ? parsed.quoteNumber : undefined,
          customerName: parsed.customerName,
          jobTitle: parsed.jobTitle || parsed.eventTitle,
          reason: 'booking_cancelled',
        };
        if (
          asDelete.quotationId ||
          asDelete.bookingId ||
          asDelete.bookingCode ||
          asDelete.confirmationNumber ||
          asDelete.quotationNumber
        ) {
          handleBookingQuotationDeleteNotificationRef.current(asDelete);
        }
        return;
      }
      syncCustomerFromPrefillParams(parsed);
      setInboundPrefillQueue((prev) => (prev ? mergeBookingPrefillParams(parsed, prev) : parsed));
    };

    const onWindowMessage = (event: MessageEvent) => {
      const batchDeletes = parseBatchQuotationDeleteNotifications(event.data, quotationsRef.current);
      if (batchDeletes.length > 0) {
        handleIncomingRawPayload(event.data);
        try {
          if (event.source && 'postMessage' in event.source) {
            (event.source as Window).postMessage(
              { type: 'KX_QUOTATION_DELETED', ack: true },
              event.origin && event.origin !== 'null' ? event.origin : '*'
            );
          }
        } catch {
          // ignore cross-window postMessage ack error
        }
        return;
      }
      handleIncomingRawPayload(event.data);
    };

    const onStorageEvent = (event: StorageEvent) => {
      if (!event.key) return;
      const k = event.key.toLowerCase();
      if (
        k === 'kx_bookings' ||
        k === 'kx_bookings_v1' ||
        k === 'line_oa_kx_bookings' ||
        k === 'line_oa_kx_bookings_v1' ||
        k === 'booking_records_v1'
      ) {
        const storeDeletes = reconcileQuotationsWithLocalBookingStores(quotationsRef.current);
        if (storeDeletes.length > 0) {
          handleBatchQuotationDeleteNotificationsRef.current(storeDeletes, {
            silentIfNothingRemoved: true,
          });
        }
        return;
      }
      if (!event.newValue) return;
      if (
        k === KX_DELETED_TOMBSTONES_STORAGE_KEY ||
        k === 'kx_quotations_fallback_cache_v1' ||
        k === 'kx_booking_quotations_v1'
      ) {
        const tombstones = loadPersistedTombstones();
        const purgeRes = purgeTombstonedAndCancelledLocalCaches(tombstones);
        if (tombstones.length > 0) {
          handleBatchQuotationDeleteNotificationsRef.current(
            tombstones.map((t) => ({
              quotationId: t.quotationId,
              bookingId: t.bookingId,
              bookingCode: t.bookingCode,
              confirmationNumber: t.confirmationNumber,
              quotationNumber: t.quotationNumber,
              customerName: t.customerName,
              jobTitle: t.jobTitle,
              reason: t.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
            })),
            {
              skipServerReconcile: true,
              silentIfNothingRemoved: true,
            }
          );
        }
        if (purgeRes.removedQuotations.length > 0 || purgeRes.purgedCount > 0) {
          const { kept } = filterQuotationsAgainstTombstones(quotationsRef.current, tombstones);
          if (kept.length !== quotationsRef.current.length) {
            quotationsRef.current = kept;
            setQuotations(kept);
            saveQuotationsLocalCache(kept);
          }
          const activeNumbers = new Set(
            kept.map((q) => (q.quoteNumber || '').trim().toLowerCase()).filter(Boolean)
          );
          for (const freed of purgeRes.freedQuoteNumbers) {
            if (
              isValidReusableQuoteNumber(freed.quoteNumber) &&
              !activeNumbers.has(freed.quoteNumber.trim().toLowerCase())
            ) {
              addReusableQuotationNumber({
                quoteNumber: freed.quoteNumber,
                sourceBookingId: freed.bookingId,
                sourceBookingCode: freed.bookingCode,
                sourceConfirmNo: freed.confirmationNumber,
                customerName: freed.customerName,
                jobTitle: freed.jobTitle,
                reason: freed.reason,
              });
            }
          }
        }
        return;
      }
      if (
        k.startsWith('kx_booking_quotation') ||
        k === 'kx_latest_booking_quotation_v1' ||
        k.includes('line_oa_kx') ||
        k.includes('kx_quotation_prefill') ||
        k.includes('kx_quotation_delete') ||
        k.includes('kx_booking_cancel') ||
        k.includes('booking_cancel') ||
        k.includes('deleted_booking') ||
        k.includes('cancelled_booking') ||
        k.includes('canceled_booking') ||
        ((k.includes('cancelled') || k.includes('canceled')) &&
          (k.includes('kx') || k.includes('booking') || k.includes('quotation'))) ||
        k.includes('tombstone') ||
        k.includes('booking_prefill') ||
        k.includes('customer_prefill') ||
        k === 'kx_selected_customer'
      ) {
        const trimmedVal = event.newValue.trim();
        if (
          trimmedVal &&
          !trimmedVal.startsWith('{') &&
          !trimmedVal.startsWith('[') &&
          (k.includes('cancel') || k.includes('delete') || k.includes('tombstone'))
        ) {
          handleIncomingRawPayload({
            bookingId: trimmedVal,
            bookingCode: trimmedVal,
            confirmationNumber: trimmedVal,
            bookingCancelled: true,
          });
          return;
        }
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
    window.addEventListener('kx-booking-sync', onCustomPrefillEvent);
    window.addEventListener('kx-quotation-delete', onCustomPrefillEvent);
    window.addEventListener('kx-booking-cancelled', onCustomPrefillEvent);

    const channels: BroadcastChannel[] = [];
    if (typeof BroadcastChannel !== 'undefined') {
      const channelNames = [
        'kx-quotation',
        'kx-quotation-sync',
        'kx_quotation_sync',
        'quotation-sync',
        'line-oa-kx',
        'line-oa-kx-quotation',
        'line-oa-kx-bookings',
        'line-oa-kx-events',
        'kx-bookings',
        'kx_bookings',
        'kx-booking-events',
        'kx-quotation-events',
        'kx_booking_quotations',
        'kx-booking-cancel',
        'kx_booking_cancel',
        'kx-cancelled-bookings',
        'kx-sync',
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
      window.removeEventListener('kx-booking-sync', onCustomPrefillEvent);
      window.removeEventListener('kx-quotation-delete', onCustomPrefillEvent);
      window.removeEventListener('kx-booking-cancelled', onCustomPrefillEvent);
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

    if (hasBookingPrefillParams(incoming)) {
      setLatestBookingPrefill((prev) => {
        if (!prev) return incoming;
        const prevKey = prev.bookingId || prev.bookingCode || prev.confirmationNumber || '';
        const nextKey = incoming.bookingId || incoming.bookingCode || incoming.confirmationNumber || '';
        return prevKey && nextKey && prevKey !== nextKey
          ? incoming
          : mergeBookingPrefillParams(incoming, prev);
      });
    }

    syncCustomerFromPrefillParams(incoming);

    const lookupKey =
      incoming.bookingId || incoming.bookingCode || incoming.confirmationNumber || '';
    const localSourceQuotes =
      quotationsRef.current.length > 0 ? quotationsRef.current : loadQuotationsLocalCache();
    const existing = lookupKey
      ? localSourceQuotes.find((q) =>
          doesBookingCriteriaMatchQuotation(q, {
            bookingId: incoming.bookingId,
            bookingCode: incoming.bookingCode,
            confirmationNumber: incoming.confirmationNumber,
          })
        )
      : undefined;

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

    if (incoming.mode === 'edit' && existing) {
      const mergedEditParams = mergeBookingRecordIntoPrefill(incoming, localRecord, existing);
      const builtLatest = buildBookingPrefillQuotation(mergedEditParams);
      const mergedExisting = mergeLatestBookingIntoExistingQuotation(
        existing,
        builtLatest,
        incoming
      );
      setEditingQuotation(mergedExisting);
      setCurrentTab('create');
      return;
    }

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

    const localSourceQuotes =
      quotations.length > 0 ? quotations : loadQuotationsLocalCache();

    const existing = bookingLookupKey
      ? localSourceQuotes.find((q) =>
          doesBookingCriteriaMatchQuotation(q, {
            bookingId: initialBookingParams.bookingId,
            bookingCode: initialBookingParams.bookingCode,
            confirmationNumber: initialBookingParams.confirmationNumber,
          })
        )
      : undefined;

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

    if (initialBookingParams.mode === 'edit' && existing) {
      syncCustomerFromPrefillParams(initialBookingParams);
      const mergedEditParams = mergeBookingRecordIntoPrefill(
        initialBookingParams,
        localRecord,
        existing
      );
      const builtLatest = buildBookingPrefillQuotation(mergedEditParams);
      const mergedExisting = mergeLatestBookingIntoExistingQuotation(
        existing,
        builtLatest,
        initialBookingParams
      );
      setEditingQuotation(mergedExisting);
      setCurrentTab('create');
      return;
    }

    const locallyMergedParams = mergeBookingRecordIntoPrefill(
      initialBookingParams,
      localRecord,
      existing
    );
    syncCustomerFromPrefillParams(locallyMergedParams);
    const initialPrefilled = buildBookingPrefillQuotation(locallyMergedParams);
    setEditingQuotation(initialPrefilled);
    setCurrentTab('create');

    // Only query remote booking lookup if core booking details are genuinely missing locally
    // (avoiding unnecessary Fast Origin Transfer when URL/localStorage/cache already supplied them)
    const needsRemoteEnrichment =
      Boolean(bookingLookupKey) &&
      !existing &&
      (!user || !isLoadingQuotations) &&
      (initialBookingParams.mode === 'edit' ||
        !locallyMergedParams.eventTitle ||
        !locallyMergedParams.roomName ||
        !locallyMergedParams.customerName ||
        !hasBookingPricingOrItems(locallyMergedParams));

    if (needsRemoteEnrichment) {
      let cancelled = false;
      fetchQuotationByBookingId(bookingLookupKey)
        .then(({ quotation: remoteQuote, record: remoteRecord }) => {
          if (cancelled || (!remoteQuote && !remoteRecord)) return;
          if (initialBookingParams.mode === 'edit' && remoteQuote) {
            const remoteMergedParams = mergeBookingRecordIntoPrefill(
              initialBookingParams,
              remoteRecord,
              remoteQuote
            );
            const builtLatest = buildBookingPrefillQuotation(remoteMergedParams);
            setEditingQuotation(
              mergeLatestBookingIntoExistingQuotation(remoteQuote, builtLatest, initialBookingParams)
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
  }, [userProfile, user, isPublicViewActive, initialBookingParams, isLoadingQuotations, quotations]);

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
          if (!cancelled && remote.bookingCancelledOrDeleted) {
            handleBookingQuotationDeleteNotificationRef.current(remote.bookingCancelledOrDeleted);
            try {
              localStorage.removeItem('print_quotation_data');
              sessionStorage.removeItem('print_quotation_data');
            } catch {}
            setRemotePrintQuotation(null);
            return;
          }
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

    const previousQuoteBeforeSave = quotationsRef.current.find((q) => q.id === enrichedSaved.id);
    const previousQuoteNumber = previousQuoteBeforeSave?.quoteNumber?.trim();

    const wasCreatingOrEditing = currentTab === 'create';
    const bookingRecord = buildBookingQuotationRecord(enrichedSaved);

    clearPersistedTombstonesForSavedQuotation(enrichedSaved);
    invalidateServerLookupCaches();
    resolvedPrintLookupKeyRef.current = '';
    setIsSyncing(true);
    let updatedQuotationsSnapshot: Quotation[] = quotationsRef.current;
    setQuotations((prev) => {
      const exists = prev.some((q) => q.id === enrichedSaved.id);
      const next = exists
        ? prev.map((q) => (q.id === enrichedSaved.id ? enrichedSaved : q))
        : [enrichedSaved, ...prev];
      updatedQuotationsSnapshot = next;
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
      // Mark any reused quotation number as consumed now that it is active,
      // and release previous unused number back to reusable pool if user swapped quoteNumber in edit mode
      consumeReusableQuotationNumber(enrichedSaved.quoteNumber);
      if (
        previousQuoteNumber &&
        previousQuoteNumber.toLowerCase() !== enrichedSaved.quoteNumber.trim().toLowerCase() &&
        !updatedQuotationsSnapshot.some(
          (q) => (q.quoteNumber || '').trim().toLowerCase() === previousQuoteNumber.toLowerCase()
        )
      ) {
        addReusableQuotationNumber({
          quoteNumber: previousQuoteNumber,
          sourceBookingId: previousQuoteBeforeSave?.bookingId,
          sourceBookingCode: previousQuoteBeforeSave?.bookingCode,
          sourceConfirmNo: previousQuoteBeforeSave?.confirmationNumber,
          customerName: previousQuoteBeforeSave?.customer?.name,
          jobTitle: previousQuoteBeforeSave?.jobTitle,
          reason: 'manual',
        });
      }
      setIsSyncing(false);
      setEditingQuotation(null);
      setLatestBookingPrefill(null);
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
  const handleDuplicateQuotation = useCallback(async (source: Quotation) => {
    setIsSyncing(true);
    const today = new Date().toISOString().split('T')[0];
    const newQuoteNumber = getNextQuotationNumber(quotationsRef.current, today);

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

    clearPersistedTombstonesForSavedQuotation(duplicated);

    try {
      await saveQuotationToFirestore(duplicated);
      setIsCloudConnected(Boolean(user));
    } catch (error) {
      console.warn('Failed to save duplicate quotation to Firestore:', error);
      setIsCloudConnected(false);
    } finally {
      consumeReusableQuotationNumber(duplicated.quoteNumber);
      setQuotations((prev) => [duplicated, ...prev]);
      setIsSyncing(false);
      setEditingQuotation(duplicated);
      setCurrentTab('create');
    }
  }, [user, userProfile?.displayName]);

  // Delete Request
  const handleDeleteQuotationRequest = useCallback((id: string) => {
    const target = quotationsRef.current.find((q) => q.id === id);
    if (target) {
      setDeletingQuotation(target);
    }
  }, []);

  const handleSelectQuotation = useCallback((q: Quotation) => {
    setViewingQuotation(q);
  }, []);

  const handleEditQuotation = useCallback((q: Quotation) => {
    setEditingQuotation(sanitizeQuotationFoodItems(q));
    setCurrentTab('create');
  }, []);

  const handleOpenStatusModal = useCallback((q: Quotation) => {
    setStatusModalQuotation(q);
  }, []);

  const handleOpenSlipModal = useCallback((q: Quotation) => {
    setSlipModalQuotation(q);
  }, []);

  const handleCreateNew = useCallback(() => {
    setEditingQuotation(null);
    setCurrentTab('create');
  }, []);

  const handleCreateWithQuoteNumber = useCallback((quoteNum: string) => {
    setEditingQuotation({ quoteNumber: quoteNum });
    setCurrentTab('create');
  }, []);

  // Confirm Delete directly from Firestore (+ booking link cleanup & release quoteNumber for reuse)
  const handleConfirmDeleteQuotation = async (id: string) => {
    if (!id || deletingInFlightIdsRef.current.has(id)) return;
    deletingInFlightIdsRef.current.add(id);

    const targetQuote =
      deletingQuotationRef.current?.id === id
        ? deletingQuotationRef.current
        : quotationsRef.current.find((q) => q.id === id) || null;
    const targetBookingId = targetQuote?.bookingId;
    const targetBookingCode = targetQuote?.bookingCode;
    const targetConfirmNo = targetQuote?.confirmationNumber;
    const targetQuoteNumber = targetQuote?.quoteNumber?.trim();

    // Clear delete confirmation modal & any matching open modals/editor/prefill immediately
    setDeletingQuotation(null);
    if (viewingQuotationRef.current?.id === id) setViewingQuotation(null);
    if (statusModalQuotationRef.current?.id === id) setStatusModalQuotation(null);
    if (slipModalQuotationRef.current?.id === id) setSlipModalQuotation(null);
    if (editingQuotationRef.current?.id === id) {
      setEditingQuotation(null);
      setLatestBookingPrefill(null);
      setCurrentTab('list');
    } else if (
      latestBookingPrefillRef.current &&
      doesRecordOrQuotationMatchDeleteCriteria(
        {
          id: latestBookingPrefillRef.current.viewQuoteId,
          quoteNumber: latestBookingPrefillRef.current.quoteNumber,
          bookingId: latestBookingPrefillRef.current.bookingId,
          bookingCode: latestBookingPrefillRef.current.bookingCode,
          confirmationNumber: latestBookingPrefillRef.current.confirmationNumber,
        },
        {
          quotationId: id,
          bookingId: targetBookingId,
          bookingCode: targetBookingCode,
          confirmationNumber: targetConfirmNo,
          quotationNumber: targetQuoteNumber,
        }
      )
    ) {
      setLatestBookingPrefill(null);
    }

    const nowTs = Date.now();
    deletedSessionTombstonesRef.current.set(id, nowTs);
    recordPersistedTombstones([
      {
        quotationId: id,
        bookingId: targetBookingId,
        bookingCode: targetBookingCode,
        confirmationNumber: targetConfirmNo,
        quotationNumber: targetQuoteNumber,
        customerName: targetQuote?.customer?.name,
        jobTitle: targetQuote?.jobTitle,
        reason: 'quotation_deleted',
        deletedAt: nowTs,
      },
    ]);

    const nextQuotations = quotationsRef.current.filter((q) => q.id !== id);
    quotationsRef.current = nextQuotations;
    setQuotations(nextQuotations);
    saveQuotationsLocalCache(nextQuotations);

    if (serverFallbackItemsRef.current.length > 0) {
      serverFallbackItemsRef.current = serverFallbackItemsRef.current.filter((q) => q.id !== id);
    }

    deleteQuotationRecordsLocallyByCriteria(
      {
        quotationId: id,
        bookingId: targetBookingId,
        bookingCode: targetBookingCode,
        confirmationNumber: targetConfirmNo,
        quotationNumber: targetQuoteNumber,
      },
      [id]
    );

    const isStillUsedElsewhere =
      Boolean(targetQuoteNumber) &&
      nextQuotations.some(
        (q) => (q.quoteNumber || '').trim().toLowerCase() === targetQuoteNumber!.toLowerCase()
      );
    const freedNumberAdded =
      targetQuoteNumber && !isStillUsedElsewhere
        ? addReusableQuotationNumber({
            quoteNumber: targetQuoteNumber,
            sourceBookingId: targetBookingId,
            sourceBookingCode: targetBookingCode,
            sourceConfirmNo: targetConfirmNo,
            customerName: targetQuote?.customer?.name,
            jobTitle: targetQuote?.jobTitle,
            reason: 'quotation_deleted',
          })
        : false;

    if (targetBookingId || targetBookingCode || targetConfirmNo || freedNumberAdded) {
      notifyBookingQuotationDeleted({
        quotationId: id,
        bookingId: targetBookingId,
        bookingCode: targetBookingCode,
        confirmationNumber: targetConfirmNo,
        quotationNumber: targetQuoteNumber,
        freedQuoteNumbers: freedNumberAdded && targetQuoteNumber ? [targetQuoteNumber] : [],
        reason: 'quotation_deleted',
      });
    }

    // Reset search/tab/author filters cleanly so list view stays unobstructed after delete
    setPostDeleteResetTick((t) => t + 1);

    // Trigger single auto-dismissing toast immediately after local delete & number release
    if (freedNumberAdded && targetQuoteNumber) {
      showStatusToast(
        `ลบใบเสนอราคา ${targetQuoteNumber} แล้ว และบันทึกเป็นเลขที่ว่างพร้อมนำกลับมาใช้ใหม่ได้`
      );
    } else if (targetQuoteNumber) {
      showStatusToast(`ลบใบเสนอราคา ${targetQuoteNumber} เรียบร้อยแล้ว`);
    } else {
      showStatusToast('ลบใบเสนอราคาเรียบร้อยแล้ว');
    }

    setIsSyncing(true);
    try {
      await deleteQuotationFromFirestore(
        id,
        targetBookingId,
        targetConfirmNo,
        targetBookingCode,
        targetQuoteNumber
      );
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
      deletingInFlightIdsRef.current.delete(id);
    }
  };

  // Clear all quotations directly from Firestore
  const handleClearAllQuotations = async () => {
    setIsSyncing(true);
    quotationsRef.current = [];
    serverFallbackItemsRef.current = [];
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
  const handleSaveApp = useCallback((newApp: WorkspaceApp) => {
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
  }, []);

  const handleDeleteCustomApp = useCallback((appId: string) => {
    setApps((prev) => {
      const updated = prev.filter((a) => a.id !== appId);
      try {
        localStorage.setItem(APPS_STORAGE_KEY, JSON.stringify(updated));
      } catch (e) {}
      return updated;
    });
    setActiveAppId((prevActive) => {
      if (prevActive !== appId) return prevActive;
      try {
        localStorage.setItem(ACTIVE_APP_STORAGE_KEY, 'quotation');
      } catch (e) {}
      return 'quotation';
    });
  }, []);

  const handleSelectApp = useCallback(
    (id: string) => {
      const targetApp = apps.find((a) => a.id === id);
      if (targetApp && targetApp.type === 'link' && targetApp.url) {
        window.open(targetApp.url, '_blank');
        return;
      }
      setActiveAppId(id);
      try {
        localStorage.setItem(ACTIVE_APP_STORAGE_KEY, id);
      } catch (e) {}
    },
    [apps]
  );

  const handleToggleSidebarCollapse = useCallback(() => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
      } catch (e) {}
      return next;
    });
  }, []);

  const handleOpenAddAppModal = useCallback(() => setIsAddAppModalOpen(true), []);
  const handleCloseMobileSidebar = useCallback(() => setIsMobileSidebarOpen(false), []);
  const handleOpenMobileSidebar = useCallback(() => setIsMobileSidebarOpen(true), []);
  const handleOpenGlobalSyncModal = useCallback(() => setIsGlobalSyncModalOpen(true), []);

  const triggerRealtimeSyncCheck = useCallback(async () => {
    if (realtimeSyncInFlightRef.current) {
      return realtimeSyncInFlightRef.current;
    }
    const work = (async () => {
      setIsSyncing(true);
      const countBefore = quotationsRef.current.length;
      try {
        const persistedTombstones = loadPersistedTombstones();
        const localStoreDeletes = reconcileQuotationsWithLocalBookingStores(quotationsRef.current);

        const [serverTombstones, firestoreCancelled] = await Promise.all([
          fetchServerDeletedTombstones(true),
          user ? fetchCancelledBookingMarkersFromFirestore() : Promise.resolve([]),
        ]);

        const combinedNotifs: QuotationDeleteNotification[] = [
          ...persistedTombstones.map((t) => ({
            quotationId: t.quotationId,
            bookingId: t.bookingId,
            bookingCode: t.bookingCode,
            confirmationNumber: t.confirmationNumber,
            quotationNumber: t.quotationNumber,
            customerName: t.customerName,
            jobTitle: t.jobTitle,
            reason: (t.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled') as
              | 'quotation_deleted'
              | 'booking_cancelled',
          })),
          ...serverTombstones.map((t) => ({
            quotationId: t.quotationId,
            bookingId: t.bookingId,
            bookingCode: t.bookingCode,
            confirmationNumber: t.confirmationNumber,
            quotationNumber: t.quotationNumber,
            customerName: t.customerName,
            jobTitle: t.jobTitle,
            reason: (t.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled') as
              | 'quotation_deleted'
              | 'booking_cancelled',
          })),
          ...localStoreDeletes,
          ...firestoreCancelled,
        ];

        if (combinedNotifs.length > 0) {
          recordPersistedTombstones(combinedNotifs);
          if (user && (firestoreCancelled.length > 0 || localStoreDeletes.length > 0)) {
            void saveTombstonesToFirestoreIfAuthenticated(combinedNotifs);
          }
          handleBatchQuotationDeleteNotificationsRef.current(combinedNotifs, {
            skipServerReconcile: firestoreCancelled.length === 0 && localStoreDeletes.length === 0,
            silentIfNothingRemoved: true,
          });
        }

        const postPurge = purgeTombstonedAndCancelledLocalCaches(combinedNotifs);
        if (postPurge.freedQuoteNumbers.length > 0) {
          const activeNumbers = new Set(
            quotationsRef.current.map((q) => (q.quoteNumber || '').trim().toLowerCase()).filter(Boolean)
          );
          for (const entry of postPurge.freedQuoteNumbers) {
            if (
              isValidReusableQuoteNumber(entry.quoteNumber) &&
              !activeNumbers.has(entry.quoteNumber.trim().toLowerCase())
            ) {
              addReusableQuotationNumber({
                quoteNumber: entry.quoteNumber,
                sourceBookingId: entry.bookingId,
                sourceBookingCode: entry.bookingCode,
                sourceConfirmNo: entry.confirmationNumber,
                customerName: entry.customerName,
                jobTitle: entry.jobTitle,
                reason: entry.reason,
              });
            }
          }
        }

        const removedCount = Math.max(0, countBefore - quotationsRef.current.length);
        if (removedCount === 0 && postPurge.purgedCount === 0) {
          showStatusToast('ซิงค์ข้อมูลล่าสุดเรียบร้อยแล้ว');
        }
      } catch {
        showStatusToast('ไม่สามารถซิงค์ข้อมูลได้ชั่วคราว');
      } finally {
        setIsSyncing(false);
        realtimeSyncInFlightRef.current = null;
      }
    })();

    realtimeSyncInFlightRef.current = work;
    return work;
  }, [user, showStatusToast]);

  const handleNavbarSelectTab = useCallback((tab: 'list' | 'analytics' | 'create') => {
    if (tab === 'create') {
      setEditingQuotation(null);
    }
    setCurrentTab(tab);
  }, []);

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
          const aliveParsed = parsed ? filterQuotationsAgainstTombstones([parsed]).kept[0] : undefined;
          if (
            aliveParsed &&
            ((printId && aliveParsed.id === printId) ||
              (hasPrintCriteria && scoreQuotationMatch(aliveParsed, printCriteria) > 0))
          ) {
            printQuotation = aliveParsed;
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
            quotation={printQuotation}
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
        onAddApp={handleOpenAddAppModal}
        onDeleteCustomApp={handleDeleteCustomApp}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleSidebarCollapse}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={handleCloseMobileSidebar}
        quotationCount={quotations.length}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        {activeAppId === 'quotation' ? (
          <>
            {/* Top Navbar with Real-time Cloud Connection Indicator */}
            <Navbar
              currentTab={currentTab}
              onSelectTab={handleNavbarSelectTab}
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
              onOpenSyncModal={handleOpenGlobalSyncModal}
              onTriggerRealtimeSync={triggerRealtimeSyncCheck}
              onToggleSidebar={handleOpenMobileSidebar}
            />

            {/* Main Content Area */}
            <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
              {currentTab === 'list' && (
                <QuotationList
                  quotations={quotations}
                  isLoading={isLoadingQuotations}
                  postDeleteResetTick={postDeleteResetTick}
                  onSelectQuotation={handleSelectQuotation}
                  onEditQuotation={handleEditQuotation}
                  onDuplicateQuotation={handleDuplicateQuotation}
                  onDeleteQuotation={handleDeleteQuotationRequest}
                  onOpenStatusModal={handleOpenStatusModal}
                  onOpenSlipModal={handleOpenSlipModal}
                  onCreateNew={handleCreateNew}
                  onCreateWithQuoteNumber={handleCreateWithQuoteNumber}
                  onRestoreDemo={handleRestoreDemoQuotations}
                  onClearAll={handleClearAllQuotations}
                  onOpenCancelledCleanup={() => setIsCancelledCleanupModalOpen(true)}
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
                    onSelectQuotation={handleSelectQuotation}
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
                    latestBookingPrefill={latestBookingPrefill}
                    onSave={handleSaveQuotation}
                    onOpenExistingQuotation={(existing) => {
                      setEditingQuotation(existing);
                    }}
                    onCancel={() => {
                      setEditingQuotation(null);
                      setLatestBookingPrefill(null);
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

      {/* Bulk Cleanup of Stuck/Cancelled Booking Quotations Modal */}
      {isCancelledCleanupModalOpen && (
        <Suspense fallback={null}>
          <CancelledQuotationCleanupModal
            isOpen={isCancelledCleanupModalOpen}
            onClose={() => setIsCancelledCleanupModalOpen(false)}
            quotations={quotations}
            onPurgeCompleted={({ deletedNotifications }) => {
              if (deletedNotifications.length > 0) {
                const countBeforePurge = quotationsRef.current.length;
                handleBatchQuotationDeleteNotificationsRef.current(deletedNotifications, {
                  skipServerReconcile: true,
                  silentIfNothingRemoved: false,
                });
                if (quotationsRef.current.length === countBeforePurge) {
                  showStatusToast('ล้างข้อมูลใบเสนอราคาที่ยกเลิกแล้วออกจากระบบและคลาวด์เรียบร้อยแล้ว');
                }
              }
            }}
          />
        </Suspense>
      )}

      {/* Non-blocking Confirmation Toast (auto-dismiss in 3s + manual dismiss) */}
      {statusToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[90] bg-[#31393b] text-[#ffffff] pl-4 pr-3 py-3 rounded-xl shadow-lg border border-[#999ca3]/30 text-sm font-semibold flex items-center gap-2.5 no-print max-w-md"
        >
          <span className="w-2.5 h-2.5 rounded-full bg-[#e16236] shrink-0" />
          <span className="flex-1 leading-snug">{statusToast}</span>
          <button
            type="button"
            onClick={dismissStatusToast}
            aria-label="ปิดการแจ้งเตือน"
            title="ปิดการแจ้งเตือน"
            className="ml-1 p-1 rounded-lg text-[#999ca3] hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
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
