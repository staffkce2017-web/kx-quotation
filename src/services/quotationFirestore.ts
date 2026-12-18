import {
  collection,
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  getDocs,
  query,
  where,
  limit,
  Unsubscribe,
} from 'firebase/firestore';
import { db, auth } from '../firebase';
import {
  Quotation,
  QuotationStatus,
  PaymentSlip,
  StatusAttachment,
  BookingQuotationRecord,
} from '../types';
import { INITIAL_QUOTATIONS } from '../data/initialData';
import {
  buildQuotationLinks,
  createCompactQuotationSnapshot,
  saveBookingQuotationToLocalStorage,
  loadBookingQuotationFromLocalStorage,
  deleteBookingQuotationFromLocalStorage,
  QuotationLookupCriteria,
  QuotationDeleteNotification,
  BookingPrefillParams,
  pickBestMatchingQuotation,
  buildQuotationFromBookingRecord,
  findQuotationInLocalStorage,
  normalizeLookupToken,
  normalizeQuoteNumberToken,
  normalizeBookingKey,
  isStandardQuotationNumberFormat,
  isRealQuotationNumberToken,
  extractNormalizedBookingKeys,
  collectNormalizedBookingKeySet,
  parseBookingPrefillFromObject,
  parseQuotationDeleteNotification,
  mergeBookingPrefillParams,
  doesBookingPrefillMatchCriteria,
  hasSyncableBookingContent,
  sanitizeSafeHttpUrl,
  loadPersistedTombstones,
  recordPersistedTombstones,
  clearPersistedTombstonesForSavedQuotation,
  isQuotationBlockedByTombstone,
  filterQuotationsAgainstTombstones,
  hasExplicitCancelledBookingMarker,
  hasBookingLinkCancelledSignal,
  purgeTombstonedAndCancelledLocalCaches,
  doesBookingCriteriaMatchQuotation,
  doesRecordOrQuotationMatchDeleteCriteria,
  reconcileQuotationsWithLocalBookingStores,
  scoreQuotationMatch,
  deleteQuotationRecordsLocallyByCriteria,
} from '../utils/bookingParams';
import { compactSignatureDataUrl } from '../utils/signatureProcessor';
import {
  deduplicateFoodItems,
  computeItemsTotalAmount,
  sanitizeQuotationFoodItems,
} from '../utils/foodDeduplication';
import { getQuotationDriveUrl } from '../utils/driveQuotationUpload';

export const QUOTATIONS_COLLECTION = 'quotations';
export const BOOKING_QUOTATIONS_COLLECTION = 'bookingQuotations';
export const QUOTATION_TOMBSTONES_COLLECTION = 'quotationTombstones';
const LOCAL_CACHE_KEY = 'kx_quotations_fallback_cache_v1';
const INITIAL_DEMO_CLEARED_KEY = 'kx_initial_demo_cleared_v1';

export function loadQuotationsLocalCache(): Quotation[] {
  const remoteTombstones = [...lastServerDeletedTombstones, ...lastFirestoreDeletedTombstones];
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const sanitized = parsed.map((q: Quotation) => sanitizeQuotationFoodItems(q));
        const { kept, removed } = filterQuotationsAgainstTombstones(sanitized, remoteTombstones);
        if (removed.length > 0) {
          const compactItems = kept.map((q) => createCompactQuotationSnapshot(q));
          localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(compactItems));
        }
        return kept;
      }
    }
    if (localStorage.getItem(INITIAL_DEMO_CLEARED_KEY) === '1') {
      return [];
    }
  } catch (e) {
    console.warn('Failed reading local quotations cache:', e);
  }
  const initialSanitized = INITIAL_QUOTATIONS.map((q) => sanitizeQuotationFoodItems(q));
  return filterQuotationsAgainstTombstones(initialSanitized, remoteTombstones).kept;
}

export function saveQuotationsLocalCache(items: Quotation[]): void {
  try {
    const remoteTombstones = [...lastServerDeletedTombstones, ...lastFirestoreDeletedTombstones];
    const { kept } = filterQuotationsAgainstTombstones(items, remoteTombstones);
    const compactItems = kept.map((q) => createCompactQuotationSnapshot(q));
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(compactItems));
  } catch (e) {
    console.warn('Failed writing local quotations cache:', e);
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function sanitizeDocId(rawId: string): string {
  const cleaned = rawId.trim().replace(/[^a-zA-Z0-9_.\-]/g, '_');
  return cleaned.slice(0, 128) || `doc_${Date.now()}`;
}

export function buildBookingQuotationRecord(
  quotation: Quotation
): BookingQuotationRecord | null {
  const effectiveBookingId =
    quotation.bookingId?.trim() ||
    quotation.bookingCode?.trim() ||
    quotation.confirmationNumber?.trim();
  if (!effectiveBookingId) return null;

  const cleanedItems = deduplicateFoodItems(quotation.items || []);
  const totalAmount = computeItemsTotalAmount(cleanedItems);
  const cleanBookingId = quotation.bookingId?.trim() || undefined;
  const cleanBookingCode = quotation.bookingCode?.trim() || undefined;
  const cleanConfirmNo = quotation.confirmationNumber?.trim() || undefined;
  const links = buildQuotationLinks(
    quotation.id,
    cleanBookingId,
    quotation.quoteNumber,
    quotation.issueDate,
    undefined,
    {
      confirmationNumber: cleanConfirmNo,
      bookingCode: cleanBookingCode,
      eventDate: quotation.eventDate,
      usageDate: quotation.usageDate,
      items: cleanedItems,
    }
  );
  const nowIso = new Date().toISOString();
  const issuedAt = quotation.issuedAt || quotation.updatedAt || quotation.createdAt || nowIso;
  const resolvedDriveUrl = getQuotationDriveUrl(quotation);
  const resolvedFileId = quotation.fileId?.trim() || undefined;
  const resolvedFileUrl = resolvedDriveUrl || links.fileUrl;
  const resolvedPdfUrl = resolvedDriveUrl || links.pdfUrl;
  const resolvedFileName = isRealQuotationNumberToken(quotation.quoteNumber)
    ? links.fileName
    : quotation.fileName?.trim() || links.fileName;
  const resolvedFileUpdatedAt = quotation.fileUpdatedAt?.trim() || undefined;
  const compactSnapshot = createCompactQuotationSnapshot({
    ...quotation,
    items: cleanedItems,
    bookingId: cleanBookingId || effectiveBookingId,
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
  });

  return {
    bookingId: effectiveBookingId,
    bookingCode: cleanBookingCode,
    confirmationNumber: cleanConfirmNo,
    quotationId: quotation.id,
    quoteNumber: quotation.quoteNumber,
    quotationNumber: quotation.quoteNumber,
    status: quotation.status,
    issueDate: quotation.issueDate,
    issuedAt,
    eventDate: quotation.eventDate || quotation.usageDate || '',
    eventTime: quotation.eventTime || '',
    jobTitle: quotation.jobTitle || '',
    customerCode: quotation.customer?.customerCode?.trim() || undefined,
    customerName: quotation.customer?.name || '',
    customerTaxId: quotation.customer?.taxId || '',
    customerEmail: quotation.customer?.email || '',
    customerPhone: quotation.customer?.mobile || quotation.customer?.phone || '',
    roomName: quotation.bookingRoomName || cleanedItems[0]?.roomName || '',
    roomCode: quotation.bookingRoomCode || cleanedItems[0]?.roomId || undefined,
    roomLabel: quotation.bookingRoomLabel || undefined,
    floor: quotation.bookingFloor || undefined,
    attendees: quotation.attendees,
    totalAmount,
    currency: 'THB',
    preparedBy: quotation.signatures?.preparedBy?.name || '',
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
    apiUrl: links.apiUrl,
    quotationData: compactSnapshot,
    summary: {
      itemCount: cleanedItems.length,
      items: cleanedItems.map((it) => ({
        id: it.id,
        description: it.description,
        quantity: it.quantity,
        unit: it.unit,
        unitPrice: it.unitPrice,
        discountPercent: it.discountPercent,
        amount: it.amount,
        usageDate: it.usageDate,
        eventDate: it.eventDate,
        usageTime: it.usageTime,
        eventTime: it.eventTime,
        roomName: it.roomName,
        roomId: it.roomId,
        jobTitle: it.jobTitle,
      })),
      paymentDueDate: quotation.paymentDueDate || '',
      cancellationNoticeDate: quotation.cancellationNoticeDate || '',
      specialRemarks: quotation.specialRemarks || '',
      paymentTermType: quotation.paymentTermType,
      overtimeNote: quotation.overtimeNote,
      customPaymentTermsText: quotation.customPaymentTermsText,
      customPaymentTermsTextEn: quotation.customPaymentTermsTextEn,
      paymentLanguage: quotation.paymentLanguage,
      language: quotation.language,
      customerAddress: quotation.customer?.address || '',
      customerContactPerson: quotation.customer?.contactPerson || '',
      customerDiscountRate: quotation.customer?.discountRate ?? 0,
      bankInfo: quotation.bankInfo
        ? {
            bankName: quotation.bankInfo.bankName,
            branch: quotation.bankInfo.branch,
            accountName: quotation.bankInfo.accountName,
            accountNumber: quotation.bankInfo.accountNumber,
            qrPromptPayCode: quotation.bankInfo.qrPromptPayCode,
            qrType: quotation.bankInfo.qrType,
            qrCustomPayload: quotation.bankInfo.qrCustomPayload,
          }
        : undefined,
    },
    createdAt: quotation.createdAt || nowIso,
    updatedAt: quotation.updatedAt || nowIso,
  };
}

const SERVER_LIST_CACHE_TTL_MS = 30_000;
const SERVER_TOMBSTONES_TTL_MS = 30_000;
const LOOKUP_CACHE_TTL_MS = 15_000;
let serverListCache: { expiresAt: number; items: Quotation[] } | null = null;
let serverListInFlight: Promise<Quotation[]> | null = null;
let serverTombstonesCache: {
  expiresAt: number;
  items: Array<QuotationDeleteNotification & { deletedAt?: number }>;
} | null = null;
let serverTombstonesInFlight: Promise<Array<QuotationDeleteNotification & { deletedAt?: number }>> | null =
  null;
let lastServerDeletedTombstones: Array<QuotationDeleteNotification & { deletedAt?: number }> = [];
let lastFirestoreDeletedTombstones: Array<QuotationDeleteNotification & { deletedAt?: number }> = [];

export function getLastServerDeletedTombstones(): Array<QuotationDeleteNotification & { deletedAt?: number }> {
  return lastServerDeletedTombstones;
}

export function getLastFirestoreDeletedTombstones(): Array<QuotationDeleteNotification & { deletedAt?: number }> {
  return lastFirestoreDeletedTombstones;
}

function getMergedActiveTombstones(): Array<QuotationDeleteNotification & { deletedAt?: number }> {
  return [
    ...loadPersistedTombstones(),
    ...lastServerDeletedTombstones,
    ...lastFirestoreDeletedTombstones,
  ];
}

function buildTombstoneKeyForFirestore(entry: Partial<QuotationDeleteNotification>): string {
  return [
    normalizeLookupToken(entry.quotationId),
    normalizeBookingKey(entry.bookingId),
    normalizeBookingKey(entry.bookingCode),
    normalizeBookingKey(entry.confirmationNumber),
    entry.quotationNumber && isRealQuotationNumberToken(entry.quotationNumber)
      ? isStandardQuotationNumberFormat(entry.quotationNumber)
        ? normalizeQuoteNumberToken(entry.quotationNumber)
        : normalizeBookingKey(entry.quotationNumber)
      : '',
  ].join('|');
}

function buildTombstoneFirestoreDocId(key: string): string {
  return sanitizeDocId(`tomb_${key}`);
}

const FIRESTORE_TOMBSTONE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const recentFirestoreTombstoneWrites = new Map<string, number>();

export async function saveTombstonesToFirestoreIfAuthenticated(
  notifications: Array<QuotationDeleteNotification & { deletedAt?: number }>
): Promise<void> {
  if (!auth.currentUser || !notifications || notifications.length === 0) return;

  const now = Date.now();
  const docsToWrite: Array<{ docId: string; payload: Record<string, any> }> = [];

  for (const n of notifications) {
    if (!n) continue;
    const cleanQuoteNum =
      n.quotationNumber && isRealQuotationNumberToken(n.quotationNumber)
        ? n.quotationNumber.trim().slice(0, 128)
        : undefined;
    const key = buildTombstoneKeyForFirestore({
      quotationId: n.quotationId,
      bookingId: n.bookingId,
      bookingCode: n.bookingCode,
      confirmationNumber: n.confirmationNumber,
      quotationNumber: cleanQuoteNum,
    });
    if (!key || key === '||||') continue;

    const deletedAt =
      typeof n.deletedAt === 'number' && Number.isFinite(n.deletedAt) && n.deletedAt > 0
        ? Math.round(n.deletedAt)
        : now;

    const prevWrite = recentFirestoreTombstoneWrites.get(key);
    if (prevWrite && now - prevWrite < 15_000 && deletedAt <= prevWrite) {
      continue;
    }
    recentFirestoreTombstoneWrites.set(key, now);

    const normalizedKeys = Array.from(
      collectNormalizedBookingKeySet(
        n.quotationId,
        n.bookingId,
        n.bookingCode,
        n.confirmationNumber,
        cleanQuoteNum
      )
    ).slice(0, 30);

    const payload: Record<string, any> = {
      key: key.slice(0, 256),
      reason: n.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
      deletedAt,
      updatedAt: new Date(now).toISOString(),
    };
    if (n.quotationId?.trim()) payload.quotationId = n.quotationId.trim().slice(0, 128);
    if (n.bookingId?.trim()) payload.bookingId = n.bookingId.trim().slice(0, 128);
    if (n.bookingCode?.trim()) payload.bookingCode = n.bookingCode.trim().slice(0, 128);
    if (n.confirmationNumber?.trim()) {
      payload.confirmationNumber = n.confirmationNumber.trim().slice(0, 128);
    }
    if (cleanQuoteNum) payload.quotationNumber = cleanQuoteNum;
    if (n.customerName?.trim()) payload.customerName = n.customerName.trim().slice(0, 500);
    if (n.jobTitle?.trim()) payload.jobTitle = n.jobTitle.trim().slice(0, 500);
    if (normalizedKeys.length > 0) payload.normalizedKeys = normalizedKeys;

    docsToWrite.push({
      docId: buildTombstoneFirestoreDocId(key),
      payload: sanitizeForFirestore(payload),
    });
  }

  if (docsToWrite.length === 0) return;

  try {
    const batchSize = 50;
    for (let i = 0; i < docsToWrite.length; i += batchSize) {
      const chunk = docsToWrite.slice(i, i + batchSize);
      const batch = writeBatch(db);
      for (const item of chunk) {
        batch.set(doc(db, QUOTATION_TOMBSTONES_COLLECTION, item.docId), item.payload, {
          merge: true,
        });
      }
      await batch.commit();
    }
  } catch {
    // Non-blocking fallback (localStorage & server tombstones still enforce deletion)
  }
}

export async function clearMatchingFirestoreTombstonesIfAuthenticated(q: {
  id?: string;
  quoteNumber?: string;
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
}): Promise<void> {
  if (!auth.currentUser) return;
  const qId = normalizeLookupToken(q.id);
  const qBookingTokens = collectNormalizedBookingKeySet(
    q.bookingId,
    q.bookingCode,
    q.confirmationNumber
  );
  const qNum =
    q.quoteNumber && isRealQuotationNumberToken(q.quoteNumber)
      ? normalizeQuoteNumberToken(q.quoteNumber)
      : '';
  if (!qId && qBookingTokens.size === 0 && !qNum) return;

  try {
    const snap = await runWithFirestoreTimeout(
      getDocs(query(collection(db, QUOTATION_TOMBSTONES_COLLECTION), limit(100))),
      2500
    );
    if (!snap || snap.empty) return;

    const batch = writeBatch(db);
    let ops = 0;

    snap.forEach((d) => {
      const data = d.data() as Record<string, any> | undefined;
      if (!data) return;
      const tId = normalizeLookupToken(data.quotationId);
      const tBookingTokens = collectNormalizedBookingKeySet(
        data.bookingId,
        data.bookingCode,
        data.confirmationNumber
      );
      const tNum =
        data.quotationNumber && isRealQuotationNumberToken(data.quotationNumber)
          ? normalizeQuoteNumberToken(data.quotationNumber)
          : '';
      const sameId = Boolean(qId && tId && qId === tId);
      let sameBooking = false;
      for (const tok of qBookingTokens) {
        if (tBookingTokens.has(tok)) {
          sameBooking = true;
          break;
        }
      }
      if (sameId || sameBooking) {
        batch.delete(d.ref);
        ops++;
      } else if (qNum && tNum && qNum === tNum) {
        batch.set(
          d.ref,
          { quotationNumber: null, updatedAt: new Date().toISOString() },
          { merge: true }
        );
        ops++;
      }
    });

    if (ops > 0) {
      await batch.commit();
    }
  } catch {
    // Non-blocking
  }
}

export async function fetchTombstonesFromFirestore(
  forceRefresh = false
): Promise<Array<QuotationDeleteNotification & { deletedAt?: number }>> {
  if (!auth.currentUser) return lastFirestoreDeletedTombstones;
  if (!forceRefresh && lastFirestoreDeletedTombstones.length > 0) {
    return lastFirestoreDeletedTombstones;
  }
  try {
    const snap = await runWithFirestoreTimeout(
      getDocs(query(collection(db, QUOTATION_TOMBSTONES_COLLECTION), limit(100))),
      2500
    );
    if (!snap) return lastFirestoreDeletedTombstones;
    const cutoff = Date.now() - FIRESTORE_TOMBSTONE_MAX_AGE_MS;
    const items: Array<QuotationDeleteNotification & { deletedAt?: number }> = [];
    snap.forEach((d) => {
      const data = d.data() as Record<string, any> | undefined;
      if (!data) return;
      const deletedAt = typeof data.deletedAt === 'number' ? data.deletedAt : 0;
      if (deletedAt > 0 && deletedAt < cutoff) return;
      items.push({
        quotationId: typeof data.quotationId === 'string' ? data.quotationId : undefined,
        bookingId: typeof data.bookingId === 'string' ? data.bookingId : undefined,
        bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
        confirmationNumber:
          typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
        quotationNumber:
          typeof data.quotationNumber === 'string' && isRealQuotationNumberToken(data.quotationNumber)
            ? data.quotationNumber.trim()
            : undefined,
        customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
        jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
        reason: data.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
        deletedAt: deletedAt || Date.now(),
      });
    });
    lastFirestoreDeletedTombstones = items;
    if (items.length > 0) {
      recordPersistedTombstones(items);
      purgeTombstonedAndCancelledLocalCaches(items);
      findSourceCache.clear();
    }
    return items;
  } catch {
    return lastFirestoreDeletedTombstones;
  }
}

export function subscribeToFirestoreTombstones(
  onTombstones: (tombstones: Array<QuotationDeleteNotification & { deletedAt?: number }>) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }
  const qRef = query(collection(db, QUOTATION_TOMBSTONES_COLLECTION), limit(100));
  return onSnapshot(
    qRef,
    (snapshot) => {
      const cutoff = Date.now() - FIRESTORE_TOMBSTONE_MAX_AGE_MS;
      const items: Array<QuotationDeleteNotification & { deletedAt?: number }> = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, any> | undefined;
        if (!data) return;
        const deletedAt = typeof data.deletedAt === 'number' ? data.deletedAt : 0;
        if (deletedAt > 0 && deletedAt < cutoff) return;
        items.push({
          quotationId: typeof data.quotationId === 'string' ? data.quotationId : undefined,
          bookingId: typeof data.bookingId === 'string' ? data.bookingId : undefined,
          bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
          confirmationNumber:
            typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
          quotationNumber:
            typeof data.quotationNumber === 'string' && isRealQuotationNumberToken(data.quotationNumber)
              ? data.quotationNumber.trim()
              : undefined,
          customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
          jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
          reason: data.reason === 'quotation_deleted' ? 'quotation_deleted' : 'booking_cancelled',
          deletedAt: deletedAt || Date.now(),
        });
      });
      lastFirestoreDeletedTombstones = items;
      if (items.length > 0) {
        recordPersistedTombstones(items);
        purgeTombstonedAndCancelledLocalCaches(items);
        findSourceCache.clear();
        onTombstones(items);
      }
    },
    (error) => {
      console.warn('Firestore quotationTombstones listener notice:', error?.message || error);
      if (onError) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  );
}

export async function fetchServerDeletedTombstones(
  forceRefresh = false
): Promise<Array<QuotationDeleteNotification & { deletedAt?: number }>> {
  if (typeof fetch === 'undefined') return lastServerDeletedTombstones;
  const now = Date.now();
  if (!forceRefresh && serverTombstonesCache && serverTombstonesCache.expiresAt > now) {
    return serverTombstonesCache.items;
  }
  if (serverTombstonesInFlight) {
    return serverTombstonesInFlight;
  }

  serverTombstonesInFlight = (async () => {
    try {
      const resp = await fetch('/api/booking-quotations/tombstones', {
        cache: 'no-cache',
      });
      if (!resp.ok) {
        return lastServerDeletedTombstones;
      }
      const json = await resp.json();
      if (Array.isArray(json?.tombstones)) {
        const list = json.tombstones as Array<QuotationDeleteNotification & { deletedAt?: number }>;
        lastServerDeletedTombstones = list;
        if (list.length > 0) {
          recordPersistedTombstones(list);
          findSourceCache.clear();
        }
        serverTombstonesCache = {
          expiresAt: Date.now() + SERVER_TOMBSTONES_TTL_MS,
          items: list,
        };
        return list;
      }
    } catch {
      // non-blocking
    } finally {
      serverTombstonesInFlight = null;
    }
    return lastServerDeletedTombstones;
  })();

  return serverTombstonesInFlight;
}

let firestoreCancelledScanInFlight: Promise<QuotationDeleteNotification[]> | null = null;

/**
 * Lightweight client-side Firestore scan (zero Vercel Fast Origin Transfer) used on explicit
 * user-triggered "ซิงค์เรียลไทม์" checks to detect any bookingQuotations/quotations doc explicitly marked cancelled.
 */
export async function fetchCancelledBookingMarkersFromFirestore(): Promise<QuotationDeleteNotification[]> {
  if (!auth.currentUser) return [];
  if (firestoreCancelledScanInFlight) return firestoreCancelledScanInFlight;

  firestoreCancelledScanInFlight = (async () => {
    try {
      const [bookingSnap, quotesSnap, firestoreTombstones] = await Promise.all([
        runWithFirestoreTimeout(
          getDocs(query(collection(db, BOOKING_QUOTATIONS_COLLECTION), limit(200))),
          2500
        ),
        runWithFirestoreTimeout(
          getDocs(query(collection(db, QUOTATIONS_COLLECTION), limit(200))),
          2500
        ),
        fetchTombstonesFromFirestore(true),
      ]);
      const found: QuotationDeleteNotification[] = [...firestoreTombstones];
      if (bookingSnap) {
        bookingSnap.forEach((d) => {
          const data = d.data() as Record<string, any> | undefined;
          if (!data) return;
          if (hasBookingLinkCancelledSignal(data)) {
            const parsed = parseQuotationDeleteNotification(data);
            found.push(
              parsed || {
                quotationId: typeof data.quotationId === 'string' ? data.quotationId : undefined,
                bookingId: typeof data.bookingId === 'string' ? data.bookingId : d.id,
                bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
                confirmationNumber:
                  typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
                quotationNumber: isRealQuotationNumberToken(data.quotationNumber || data.quoteNumber)
                  ? String(data.quotationNumber || data.quoteNumber).trim()
                  : undefined,
                customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
                jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
                reason: 'booking_cancelled',
              }
            );
          }
        });
      }
      if (quotesSnap) {
        quotesSnap.forEach((d) => {
          const data = d.data() as Record<string, any> | undefined;
          if (!data) return;
          if (hasExplicitCancelledBookingMarker(data)) {
            const parsed = parseQuotationDeleteNotification(data);
            found.push(
              parsed || {
                quotationId: typeof data.id === 'string' ? data.id : d.id,
                bookingId: typeof data.bookingId === 'string' ? data.bookingId : undefined,
                bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
                confirmationNumber:
                  typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
                quotationNumber: isRealQuotationNumberToken(data.quoteNumber)
                  ? String(data.quoteNumber).trim()
                  : undefined,
                customerName:
                  typeof data.customer?.name === 'string' ? data.customer.name : undefined,
                jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
                reason: 'booking_cancelled',
              }
            );
          }
        });
      }
      return found;
    } catch {
      return [];
    } finally {
      firestoreCancelledScanInFlight = null;
    }
  })();

  return firestoreCancelledScanInFlight;
}

type FindQuotationResult = {
  quotation: Quotation | null;
  record: BookingQuotationRecord | null;
  syncedPrefill: BookingPrefillParams | null;
  bookingCancelledOrDeleted?: QuotationDeleteNotification | null;
};
const findSourceCache = new Map<string, { expiresAt: number; result: FindQuotationResult }>();
const findSourceInFlight = new Map<string, Promise<FindQuotationResult>>();

export function invalidateServerLookupCaches(): void {
  serverListCache = null;
  serverTombstonesCache = null;
  findSourceCache.clear();
}

export async function syncBookingQuotationToServerApi(
  quotation: Quotation,
  record?: BookingQuotationRecord | null
): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  invalidateServerLookupCaches();
  try {
    const resp = await fetch('/api/booking-quotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quotation,
        record: record || buildBookingQuotationRecord(quotation),
      }),
    });
    return resp.ok;
  } catch (err) {
    console.warn('Server API sync notice (non-blocking):', err);
    return false;
  }
}

let lastServerApiReachable: boolean | null = null;

export function getLastServerApiReachable(): boolean | null {
  return lastServerApiReachable;
}

export async function checkServerApiHealth(): Promise<boolean> {
  if (typeof fetch === 'undefined') return false;
  try {
    const resp = await fetch('/api/health');
    lastServerApiReachable = resp.ok;
    return resp.ok;
  } catch {
    lastServerApiReachable = false;
    return false;
  }
}

export async function fetchAllQuotationsFromServerApi(forceRefresh = false): Promise<Quotation[]> {
  if (typeof fetch === 'undefined') return [];
  const now = Date.now();
  if (!forceRefresh && serverListCache && serverListCache.expiresAt > now) {
    lastServerApiReachable = true;
    return serverListCache.items;
  }
  if (!forceRefresh && serverListInFlight) {
    return serverListInFlight;
  }

  serverListInFlight = (async () => {
    try {
      const resp = await fetch('/api/quotations', { cache: 'no-cache' });
      if (!resp.ok) {
        lastServerApiReachable = false;
        return [];
      }
      const json = await resp.json();
      lastServerApiReachable = true;
      if (Array.isArray(json?.deletedTombstones)) {
        lastServerDeletedTombstones = json.deletedTombstones;
        if (json.deletedTombstones.length > 0) {
          recordPersistedTombstones(json.deletedTombstones);
          purgeTombstonedAndCancelledLocalCaches(json.deletedTombstones);
        }
      }
      if (Array.isArray(json?.items)) {
        const sanitized = (json.items as Quotation[]).map((q) => sanitizeQuotationFoodItems(q));
        const cleaned = filterQuotationsAgainstTombstones(sanitized, lastServerDeletedTombstones).kept;
        serverListCache = {
          expiresAt: Date.now() + SERVER_LIST_CACHE_TTL_MS,
          items: cleaned,
        };
        return cleaned;
      }
    } catch {
      lastServerApiReachable = false;
    } finally {
      serverListInFlight = null;
    }
    return [];
  })();

  return serverListInFlight;
}

const recentReconcileSignatures = new Map<string, number>();

export async function reconcileDeletedQuotationsOnServerApi(
  criteriaList: QuotationDeleteNotification[]
): Promise<void> {
  if (!criteriaList || criteriaList.length === 0) return;
  recordPersistedTombstones(criteriaList);
  if (typeof fetch === 'undefined') return;
  const now = Date.now();
  const pending: QuotationDeleteNotification[] = [];
  for (const c of criteriaList) {
    const sig = [
      (c.quotationId || '').trim().toLowerCase(),
      (c.bookingId || '').trim().toLowerCase(),
      (c.bookingCode || '').trim().toLowerCase(),
      (c.confirmationNumber || '').trim().toLowerCase(),
      (c.quotationNumber || '').trim().toLowerCase(),
    ].join('|');
    if (!sig || sig === '||||') continue;
    const prevTs = recentReconcileSignatures.get(sig);
    if (prevTs && now - prevTs < 3000) continue;
    recentReconcileSignatures.set(sig, now);
    pending.push(c);
  }
  if (pending.length === 0) return;
  invalidateServerLookupCaches();
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    } catch {
      // ignore token error
    }
    await fetch('/api/booking-quotations/reconcile', {
      method: 'POST',
      headers,
      body: JSON.stringify({ criteriaList: pending }),
    });
  } catch {
    // non-blocking
  }
}

export function mergeQuotationLists(primary: Quotation[], secondary: Quotation[]): Quotation[] {
  const byId = new Map<string, Quotation>();
  for (const q of secondary) {
    if (q?.id) byId.set(q.id, q);
  }
  for (const q of primary) {
    if (!q?.id) continue;
    const prev = byId.get(q.id);
    if (!prev) {
      byId.set(q.id, q);
    } else {
      const prevTime = new Date(prev.updatedAt || prev.createdAt || prev.issueDate || 0).getTime() || 0;
      const nextTime = new Date(q.updatedAt || q.createdAt || q.issueDate || 0).getTime() || 0;
      byId.set(q.id, nextTime >= prevTime ? q : prev);
    }
  }
  const merged = Array.from(byId.values());
  merged.sort((a, b) => {
    const timeA = new Date(a.createdAt || a.issueDate || 0).getTime() || 0;
    const timeB = new Date(b.createdAt || b.issueDate || 0).getTime() || 0;
    return timeB - timeA;
  });
  return merged;
}

/**
 * Strips undefined values to ensure Firestore compatibility.
 * Firestore throws errors if any property is undefined.
 */
export function sanitizeForFirestore<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
}

export function isFirestorePermissionError(err: unknown): boolean {
  const code = (err as any)?.code ? String((err as any).code).toLowerCase() : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    msg.includes('permission-denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

/**
 * Real-time listener for Quotations collection directly from Firebase Cloud Firestore.
 * Listens for live updates (Add / Modify / Delete) using onSnapshot.
 * 100% cloud-driven without reading or writing to LocalStorage.
 */
export function subscribeToQuotations(
  onUpdate: (quotations: Quotation[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }

  const colRef = collection(db, QUOTATIONS_COLLECTION);

  const unsubscribe = onSnapshot(
    colRef,
    (snapshot) => {
      // Convert snapshot documents to Quotation array
      const items: Quotation[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Quotation;
        if (data && data.id) {
          items.push(sanitizeQuotationFoodItems(data));
        }
      });

      // Sort by creation or issue date (latest first)
      items.sort((a, b) => {
        const timeA = new Date(a.createdAt || a.issueDate).getTime() || 0;
        const timeB = new Date(b.createdAt || b.issueDate).getTime() || 0;
        return timeB - timeA;
      });

      // Dispatch real-time items directly to state
      onUpdate(items);
    },
    (error) => {
      if (isFirestorePermissionError(error)) {
        try {
          handleFirestoreError(error, OperationType.LIST, QUOTATIONS_COLLECTION);
        } catch (structuredErr) {
          if (onError) {
            onError(structuredErr instanceof Error ? structuredErr : new Error(String(structuredErr)));
          }
        }
        return;
      }
      console.warn('Firestore onSnapshot notice:', error?.message || error);
      if (onError) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  );

  return unsubscribe;
}

/**
 * Real-time listener on `bookingQuotations` collection so external cancellation markers
 * or document deletions from line-oa-kx trigger immediate quotation removal & number release.
 */
export function subscribeToBookingQuotationsSignals(
  onSignals: (notifications: QuotationDeleteNotification[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!auth.currentUser) {
    return () => {};
  }

  let hasInitialSnapshot = false;
  const colRef = collection(db, BOOKING_QUOTATIONS_COLLECTION);

  return onSnapshot(
    colRef,
    (snapshot) => {
      const signals: QuotationDeleteNotification[] = [];
      snapshot.docChanges().forEach((change) => {
        const docId = change.doc.id;
        const data = change.doc.data() as Record<string, any> | undefined;
        if (!data) return;

        if (change.type === 'added' || change.type === 'modified') {
          if (hasBookingLinkCancelledSignal(data)) {
            const parsed = parseQuotationDeleteNotification(data);
            signals.push(
              parsed || {
                quotationId: typeof data.quotationId === 'string' ? data.quotationId : undefined,
                bookingId: typeof data.bookingId === 'string' ? data.bookingId : docId,
                bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
                confirmationNumber:
                  typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
                quotationNumber: isRealQuotationNumberToken(data.quotationNumber || data.quoteNumber)
                  ? String(data.quotationNumber || data.quoteNumber).trim()
                  : undefined,
                customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
                jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
                reason: 'booking_cancelled',
              }
            );
          }
        } else if (change.type === 'removed' && hasInitialSnapshot) {
          if (cleanedBookingDocIds.has(docId)) {
            return;
          }
          const qId = typeof data.quotationId === 'string' ? data.quotationId.trim() : undefined;
          const bId = typeof data.bookingId === 'string' ? data.bookingId.trim() : docId;
          const bCode = typeof data.bookingCode === 'string' ? data.bookingCode.trim() : undefined;
          const cNo =
            typeof data.confirmationNumber === 'string' ? data.confirmationNumber.trim() : undefined;
          const qNo = isRealQuotationNumberToken(data.quotationNumber || data.quoteNumber)
            ? String(data.quotationNumber || data.quoteNumber).trim()
            : undefined;
          if (qId || bId || bCode || cNo || qNo) {
            signals.push({
              quotationId: qId,
              bookingId: bId,
              bookingCode: bCode,
              confirmationNumber: cNo,
              quotationNumber: qNo,
              customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
              jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
              reason: 'booking_cancelled',
            });
          }
        }
      });

      hasInitialSnapshot = true;
      if (signals.length > 0) {
        onSignals(signals);
      }
    },
    (error) => {
      console.warn('Firestore bookingQuotations listener notice:', error?.message || error);
      if (onError) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  );
}

/**
 * Compresses an image data URL to ensure it stays well under Firestore's 1MB document limit.
 */
function compressImageDataUrl(
  dataUrl?: string,
  maxWidth = 180,
  quality = 0.45,
  preserveTransparency = false
): Promise<string | undefined> {
  if (preserveTransparency && dataUrl?.startsWith('data:image')) {
    return compactSignatureDataUrl(dataUrl, 55 * 1024);
  }
  return new Promise((resolve) => {
    if (!dataUrl || !dataUrl.startsWith('data:image')) {
      resolve(dataUrl);
      return;
    }
    // If already small (< 40KB), keep as is
    if (dataUrl.length < 40 * 1024) {
      resolve(dataUrl);
      return;
    }

    const img = new Image();
    img.onload = () => {
      try {
        let width = img.width;
        let height = img.height;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }

        ctx.drawImage(img, 0, 0, width, height);
        let compressed = canvas.toDataURL('image/jpeg', quality);

        // If still too large (> 100KB), compress further
        if (compressed.length > 100 * 1024) {
          canvas.width = Math.round(width * 0.7);
          canvas.height = Math.round(height * 0.7);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          compressed = canvas.toDataURL('image/jpeg', 0.3);
        }

        resolve(compressed);
      } catch (e) {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = dataUrl;
  });
}

/**
 * Save or update a quotation directly in Firebase Cloud Firestore.
 * Automatically compresses all image URLs (logos, slips, QR codes, signatures, attachments)
 * to prevent 1MB Firestore document limit errors.
 */
export async function saveQuotationToFirestore(quotation: Quotation): Promise<void> {
  invalidateServerLookupCaches();
  const [
    logoUrl,
    annexLogoUrl,
    slipUrl,
    qrImageUrl,
    recSigUrl,
    prepSigUrl,
    apprSigUrl,
    authSigUrl,
  ] = await Promise.all([
    compressImageDataUrl(quotation.logoUrl, 220, 0.5),
    compressImageDataUrl(quotation.annexConfig?.logoUrl, 220, 0.5),
    compressImageDataUrl(quotation.paymentSlip?.imageUrl, 250, 0.5),
    compressImageDataUrl(quotation.bankInfo?.qrImageUrl, 180, 0.4),
    compressImageDataUrl(quotation.signatures?.receivedBy?.signatureUrl, 240, 0.85, true),
    compressImageDataUrl(quotation.signatures?.preparedBy?.signatureUrl, 240, 0.85, true),
    compressImageDataUrl(quotation.signatures?.approvedBy?.signatureUrl, 240, 0.85, true),
    compressImageDataUrl(quotation.signatures?.authorizedSignature?.signatureUrl, 240, 0.85, true),
  ]);

  let additionalSignatures = quotation.signatures?.additionalSignatures;
  if (additionalSignatures && additionalSignatures.length > 0) {
    additionalSignatures = await Promise.all(
      additionalSignatures.map(async (sig) => ({
        ...sig,
        signatureUrl: await compressImageDataUrl(sig.signatureUrl, 240, 0.85, true),
      }))
    );
  }

  let statusLogs = quotation.statusLogs;
  if (statusLogs && statusLogs.length > 0) {
    statusLogs = await Promise.all(
      statusLogs.map(async (log) => {
        if (!log.attachments || log.attachments.length === 0) return log;
        const compressedAttachments = await Promise.all(
          log.attachments.map(async (att) => {
            if (att.type === 'file' && att.url?.startsWith('data:')) {
              if (/^data:application\/pdf/i.test(att.url)) {
                return { ...att, url: '' };
              }
              return { ...att, url: (await compressImageDataUrl(att.url, 200, 0.4)) || '' };
            }
            return att;
          })
        );
        return { ...log, attachments: compressedAttachments };
      })
    );
  }

  const normalizedQuoteNumber = (quotation.quoteNumber || '').trim();
  const cleanBookingId = quotation.bookingId?.trim() || undefined;
  const cleanBookingCode = quotation.bookingCode?.trim() || undefined;
  const cleanConfirmNo = quotation.confirmationNumber?.trim() || undefined;
  const cleanedItems = deduplicateFoodItems(quotation.items || []);
  const links = buildQuotationLinks(
    quotation.id,
    cleanBookingId,
    normalizedQuoteNumber,
    quotation.issueDate,
    undefined,
    {
      confirmationNumber: cleanConfirmNo,
      bookingCode: cleanBookingCode,
      eventDate: quotation.eventDate,
      usageDate: quotation.usageDate,
      items: cleanedItems,
    }
  );
  const totalAmount = computeItemsTotalAmount(cleanedItems);
  const nowIso = new Date().toISOString();
  const issuedAt = quotation.issuedAt || nowIso;
  const resolvedDriveUrl = getQuotationDriveUrl(quotation);
  const resolvedFileId = quotation.fileId?.trim() || undefined;
  const resolvedFileUrl = resolvedDriveUrl || links.fileUrl;
  const resolvedPdfUrl = resolvedDriveUrl || links.pdfUrl;
  const resolvedFileName = isRealQuotationNumberToken(normalizedQuoteNumber)
    ? links.fileName
    : quotation.fileName?.trim() || links.fileName;
  const resolvedFileUpdatedAt = quotation.fileUpdatedAt?.trim() || undefined;

  const updatedQuotation: Quotation = createCompactQuotationSnapshot({
    ...quotation,
    items: cleanedItems,
    quoteNumber: normalizedQuoteNumber,
    bookingId: cleanBookingId,
    bookingCode: cleanBookingCode,
    confirmationNumber: cleanConfirmNo,
    logoUrl,
    annexConfig: quotation.annexConfig ? { ...quotation.annexConfig, logoUrl: annexLogoUrl } : undefined,
    paymentSlip: quotation.paymentSlip ? { ...quotation.paymentSlip, imageUrl: slipUrl } : undefined,
    bankInfo: quotation.bankInfo ? { ...quotation.bankInfo, qrImageUrl } : quotation.bankInfo,
    signatures: quotation.signatures ? {
      ...quotation.signatures,
      receivedBy: { ...quotation.signatures.receivedBy, signatureUrl: recSigUrl },
      preparedBy: { ...quotation.signatures.preparedBy, signatureUrl: prepSigUrl },
      approvedBy: { ...quotation.signatures.approvedBy, signatureUrl: apprSigUrl },
      authorizedSignature: { ...quotation.signatures.authorizedSignature, signatureUrl: authSigUrl },
      additionalSignatures,
    } : quotation.signatures,
    statusLogs,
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
    updatedAt: nowIso,
  });

  const fullSanitized = sanitizeForFirestore(updatedQuotation);
  const parsedPayload = JSON.parse(JSON.stringify(fullSanitized)) as Quotation;

  // 0. Clear matching old tombstones when intentionally creating/saving an active quotation
  clearPersistedTombstonesForSavedQuotation(parsedPayload);
  void clearMatchingFirestoreTombstonesIfAuthenticated(parsedPayload);

  // 1. Always update local fallback cache so changes persist immediately across tabs/reloads
  const cached = loadQuotationsLocalCache();
  const existsInCache = cached.some((q) => q.id === parsedPayload.id);
  const nextCache = existsInCache
    ? cached.map((q) => (q.id === parsedPayload.id ? parsedPayload : q))
    : [parsedPayload, ...cached];
  saveQuotationsLocalCache(nextCache);

  // 2. Build booking-linked record & persist to localStorage
  const bookingRecord = buildBookingQuotationRecord(parsedPayload);
  if (bookingRecord) {
    saveBookingQuotationToLocalStorage(bookingRecord);
  }

  // 3. Always sync to Express Server API first/unconditionally (does not depend on Firestore rules)
  await syncBookingQuotationToServerApi(parsedPayload, bookingRecord);

  // 4. Skip Firestore SDK writes when no Firebase Auth session is active (local/preset mode uses Server API + localStorage)
  if (!auth.currentUser) {
    return;
  }

  // 5. Prepare Firestore-safe payload under 1MB limit and write when signed in
  let firestorePayload = JSON.parse(JSON.stringify(fullSanitized)) as Quotation;
  if (
    !firestorePayload.userId ||
    firestorePayload.userId.startsWith('user-') ||
    firestorePayload.userId.startsWith('usr-')
  ) {
    firestorePayload.userId = auth.currentUser.uid;
  }
  if (JSON.stringify(firestorePayload).length > 880 * 1024) {
    if (firestorePayload.paymentSlip?.imageUrl) {
      firestorePayload.paymentSlip.imageUrl = undefined;
    }
    if (firestorePayload.signatures?.authorizedSignature?.signatureUrl) {
      firestorePayload.signatures.authorizedSignature.signatureUrl = undefined;
    }
    if (firestorePayload.logoUrl) {
      firestorePayload.logoUrl = undefined;
    }
    if (firestorePayload.statusLogs) {
      firestorePayload.statusLogs = firestorePayload.statusLogs.map((log) => ({
        ...log,
        attachments: log.attachments?.map((att) =>
          att.type === 'file' && att.url && att.url.length > 64 * 1024
            ? { ...att, url: '' }
            : att
        ),
      }));
    }
    firestorePayload = sanitizeForFirestore(firestorePayload);
  }

  const safeQuotationDocId = sanitizeDocId(quotation.id);
  cleanedCloudDocIds.delete(safeQuotationDocId);
  try {
    await setDoc(doc(db, QUOTATIONS_COLLECTION, safeQuotationDocId), firestorePayload, {
      merge: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${QUOTATIONS_COLLECTION}/${safeQuotationDocId}`);
  }

  if (bookingRecord) {
    let sanitizedRecord = sanitizeForFirestore(bookingRecord);
    if (JSON.stringify(sanitizedRecord).length > 850 * 1024) {
      sanitizedRecord = sanitizeForFirestore({
        ...bookingRecord,
        quotationData: undefined,
      });
    }

    const keysToWrite = Array.from(
      new Set(
        [bookingRecord.bookingId, bookingRecord.bookingCode, bookingRecord.confirmationNumber]
          .filter((v): v is string => Boolean(v && v.trim()))
          .map((v) => sanitizeDocId(v))
      )
    );

    for (const keyId of keysToWrite) {
      cleanedBookingDocIds.delete(keyId);
      try {
        await setDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, keyId), sanitizedRecord, {
          merge: true,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `${BOOKING_QUOTATIONS_COLLECTION}/${keyId}`);
      }
    }
  }
}

async function runWithFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 2500
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch((err) => {
        console.warn('Firestore read notice:', err instanceof Error ? err.message : err);
        return null;
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isEntryTombstoned(
  quotation: Quotation | null | undefined,
  record?: BookingQuotationRecord | null
): boolean {
  if (hasExplicitCancelledBookingMarker(quotation) || hasBookingLinkCancelledSignal(record)) {
    return true;
  }
  const tombstones = getMergedActiveTombstones();
  if (tombstones.length === 0) return false;
  if (quotation && tombstones.some((t) => isQuotationBlockedByTombstone(quotation, t))) return true;
  if (record && tombstones.some((t) => isQuotationBlockedByTombstone(record, t))) return true;
  return false;
}

/**
 * Fetch a single quotation by quotation ID from Firestore or server API fallback.
 */
export async function fetchQuotationById(id: string): Promise<Quotation | null> {
  if (!id || !id.trim()) return null;
  const cleanId = id.trim();
  const snap = await runWithFirestoreTimeout(
    getDoc(doc(db, QUOTATIONS_COLLECTION, sanitizeDocId(cleanId)))
  );
  if (snap && snap.exists()) {
    const q = sanitizeQuotationFoodItems(snap.data() as Quotation);
    return isEntryTombstoned(q) ? null : q;
  }

  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(`/api/quotations/${encodeURIComponent(cleanId)}`, {
        cache: 'no-cache',
      });
      if (resp.ok) {
        const json = await resp.json();
        if (json?.quotation) {
          const q = sanitizeQuotationFoodItems(json.quotation as Quotation);
          return isEntryTombstoned(q) ? null : q;
        }
      }
    } catch {
      // ignore API fallback error
    }
  }
  return null;
}

/**
 * Fetch a quotation & booking record by bookingId (or confirmationNumber) from Firestore or server API fallback.
 */
export async function fetchQuotationByBookingId(
  bookingIdOrConfirmNo: string
): Promise<{ quotation: Quotation | null; record: BookingQuotationRecord | null }> {
  const key = bookingIdOrConfirmNo.trim();
  if (!key) return { quotation: null, record: null };

  // 1. Check bookingQuotations/{bookingId}
  const bookingSnap = await runWithFirestoreTimeout(
    getDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, sanitizeDocId(key)))
  );
  if (bookingSnap && bookingSnap.exists()) {
    const record = bookingSnap.data() as BookingQuotationRecord;
    if (record.quotationId) {
      const quote = await fetchQuotationById(record.quotationId);
      if (quote && !isEntryTombstoned(quote, record)) return { quotation: quote, record };
    }
    const reconstructed = buildQuotationFromBookingRecord(record);
    if (!isEntryTombstoned(reconstructed, record)) {
      return { quotation: reconstructed, record };
    }
  }

  // 2. Query quotations collection by bookingId, bookingCode & confirmationNumber
  const [snapByBooking, snapByCode, snapByConfirm] = await Promise.all([
    runWithFirestoreTimeout(
      getDocs(query(collection(db, QUOTATIONS_COLLECTION), where('bookingId', '==', key), limit(1)))
    ),
    runWithFirestoreTimeout(
      getDocs(query(collection(db, QUOTATIONS_COLLECTION), where('bookingCode', '==', key), limit(1)))
    ),
    runWithFirestoreTimeout(
      getDocs(query(collection(db, QUOTATIONS_COLLECTION), where('confirmationNumber', '==', key), limit(1)))
    ),
  ]);

  const matchedSnap = [snapByBooking, snapByCode, snapByConfirm].find((s) => s && !s.empty);
  if (matchedSnap && !matchedSnap.empty) {
    const quote = sanitizeQuotationFoodItems(matchedSnap.docs[0].data() as Quotation);
    const rec = buildBookingQuotationRecord(quote);
    if (!isEntryTombstoned(quote, rec)) {
      return { quotation: quote, record: rec };
    }
  }

  // 4. Server API fallback
  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(`/api/booking-quotations/${encodeURIComponent(key)}`, {
        cache: 'no-cache',
      });
      if (resp.ok) {
        const json = await resp.json();
        const rawQuote = (json?.quotation as Quotation) || (json?.quotationData as Quotation) || null;
        const rec = (json?.record as BookingQuotationRecord) || null;
        const resolvedQuote = rawQuote
          ? sanitizeQuotationFoodItems(rawQuote)
          : rec
          ? buildQuotationFromBookingRecord(rec)
          : null;
        if (!isEntryTombstoned(resolvedQuote, rec)) {
          return {
            quotation: resolvedQuote,
            record: rec,
          };
        }
      }
    } catch {
      // ignore API fallback error
    }
  }

  // 5. localStorage fallback
  const localRec = loadBookingQuotationFromLocalStorage(key);
  if (localRec) {
    const built = buildQuotationFromBookingRecord(localRec);
    if (!isEntryTombstoned(built, localRec)) {
      return {
        quotation: built,
        record: localRec,
      };
    }
  }

  return { quotation: null, record: null };
}

export interface FindQuotationOptions {
  apiUrl?: string;
  prefillParams?: BookingPrefillParams;
  forceRefresh?: boolean;
  authUid?: string;
}

/**
 * Search and match a quotation strictly across remote sources on mobile & desktop:
 * 1) Cloud Firestore (`quotations` & `bookingQuotations` by bookingId, bookingCode, confirmationNumber, quoteNumber, quoteId)
 * 2) Express Server API (`/api/booking-quotations`, `/api/quotations`)
 * 3) External `apiUrl` passed via LINE OA KX / booking link (with CORS proxy fallback)
 * 4) localStorage ONLY as offline fallback when remote sources have no match
 * Never matches by `customerCode` alone and never lets unrelated documents overwrite another booking.
 */
export async function findQuotationAcrossAllSources(
  criteria: QuotationLookupCriteria,
  optionsOrFallback?: FindQuotationOptions | BookingPrefillParams
): Promise<FindQuotationResult> {
  const explicitOptions: FindQuotationOptions =
    optionsOrFallback &&
    ('apiUrl' in optionsOrFallback ||
      'prefillParams' in optionsOrFallback ||
      'forceRefresh' in optionsOrFallback ||
      'authUid' in optionsOrFallback) &&
    !('bookingId' in optionsOrFallback) &&
    !('customerName' in optionsOrFallback)
      ? (optionsOrFallback as FindQuotationOptions)
      : { prefillParams: optionsOrFallback as BookingPrefillParams | undefined };

  const rawApiUrl =
    explicitOptions.apiUrl || explicitOptions.prefillParams?.apiUrl || undefined;
  const resolvedApiUrl = sanitizeSafeHttpUrl(rawApiUrl, true);
  const forceRefresh = Boolean(explicitOptions.forceRefresh);
  const currentAuthUid = explicitOptions.authUid ?? auth.currentUser?.uid ?? '';

  const cleanQuoteId = criteria.quoteId?.trim() || undefined;
  const cleanBookingId = criteria.bookingId?.trim() || undefined;
  const cleanBookingCode = criteria.bookingCode?.trim() || undefined;
  const cleanConfirm = criteria.confirmationNumber?.trim() || undefined;
  const cleanQuoteNum =
    criteria.quotationNumber?.trim() && isRealQuotationNumberToken(criteria.quotationNumber.trim())
      ? criteria.quotationNumber.trim()
      : undefined;

  const hasPrimaryKey = Boolean(
    cleanQuoteId || cleanBookingId || cleanBookingCode || cleanConfirm || cleanQuoteNum
  );
  if (!hasPrimaryKey && !resolvedApiUrl) {
    return { quotation: null, record: null, syncedPrefill: null };
  }

  const lookupCacheKey = JSON.stringify([
    cleanQuoteId || '',
    cleanBookingId || '',
    cleanBookingCode || '',
    cleanConfirm || '',
    cleanQuoteNum || '',
    criteria.customerCode?.trim() || '',
    resolvedApiUrl || '',
    currentAuthUid,
  ]);
  if (!forceRefresh) {
    const cachedLookup = findSourceCache.get(lookupCacheKey);
    if (cachedLookup && cachedLookup.expiresAt > Date.now()) {
      return cachedLookup.result;
    }
    // Local-first tombstone short-circuit: never waste network transfer if booking/quote is already cancelled locally
    const localTombstones = getMergedActiveTombstones();
    if (localTombstones.length > 0 && hasPrimaryKey) {
      const targetShape = {
        id: cleanQuoteId,
        quotationId: cleanQuoteId,
        quoteNumber: cleanQuoteNum,
        quotationNumber: cleanQuoteNum,
        bookingId: cleanBookingId,
        bookingCode: cleanBookingCode,
        confirmationNumber: cleanConfirm,
      };
      const matchedTombstone = localTombstones.find((t) =>
        isQuotationBlockedByTombstone(targetShape, t)
      );
      if (matchedTombstone) {
        const cancelResult: FindQuotationResult = {
          quotation: null,
          record: null,
          syncedPrefill: null,
          bookingCancelledOrDeleted: matchedTombstone,
        };
        findSourceCache.set(lookupCacheKey, {
          expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS,
          result: cancelResult,
        });
        return cancelResult;
      }
    }
    const existingInFlight = findSourceInFlight.get(lookupCacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }
  }

  const runLookup = async (): Promise<FindQuotationResult> => {
  const fullRemoteQuotes: Quotation[] = [];
  const recordRemoteQuotes: Quotation[] = [];
  const externalRemoteQuotes: Quotation[] = [];
  const externalRecordQuotes: Quotation[] = [];
  const recordCandidates: BookingQuotationRecord[] = [];
  let matchedApiBookingPrefill: BookingPrefillParams | null = null;
  let bookingCancelledOrDeleted: QuotationDeleteNotification | null = null;

  const normalizedCriteria: QuotationLookupCriteria = {
    quoteId: cleanQuoteId,
    bookingId: cleanBookingId,
    bookingCode: cleanBookingCode,
    confirmationNumber: cleanConfirm,
    quotationNumber: cleanQuoteNum,
    customerCode: criteria.customerCode?.trim() || undefined,
  };

  const pushFullRemoteQuote = (q?: Quotation | null, isExternal = false) => {
    if (!q || typeof q !== 'object') return;
    const cleaned = sanitizeQuotationFoodItems(q);
    if (isExternal) externalRemoteQuotes.push(cleaned);
    else fullRemoteQuotes.push(cleaned);
  };

  const pushRemoteRecord = (rec?: BookingQuotationRecord | null, isExternal = false) => {
    if (!rec || typeof rec !== 'object') return;
    recordCandidates.push(rec);
    const built = buildQuotationFromBookingRecord(rec);
    if (built) {
      if (isExternal) externalRecordQuotes.push(built);
      else recordRemoteQuotes.push(built);
    }
  };

  const mergeApiBookingPrefill = (candidate: BookingPrefillParams | null, sourceUrl: string) => {
    if (!candidate) return;
    let verified: BookingPrefillParams | null = null;
    if (!hasPrimaryKey || doesBookingPrefillMatchCriteria(candidate, normalizedCriteria)) {
      verified = candidate;
    } else {
      const candidateHasAnyId = Boolean(
        candidate.bookingId ||
          candidate.bookingCode ||
          candidate.confirmationNumber ||
          (candidate.quoteNumber && isRealQuotationNumberToken(candidate.quoteNumber)) ||
          candidate.viewQuoteId
      );
      const urlContainsKey = [cleanBookingId, cleanBookingCode, cleanConfirm]
        .filter((k): k is string => Boolean(k))
        .some((k) => sourceUrl.toLowerCase().includes(k.toLowerCase()));
      if (!candidateHasAnyId && urlContainsKey) {
        verified = {
          ...candidate,
          bookingId: cleanBookingId,
          bookingCode: cleanBookingCode,
          confirmationNumber: cleanConfirm,
        };
      }
    }
    if (verified && hasSyncableBookingContent(verified)) {
      matchedApiBookingPrefill = matchedApiBookingPrefill
        ? mergeBookingPrefillParams(matchedApiBookingPrefill, verified)
        : verified;
    }
  };

  const consumeApiPayload = (rawPayload: unknown, sourceUrl: string) => {
    if (!rawPayload || typeof rawPayload !== 'object') return;
    const rawCancelSignal = parseQuotationDeleteNotification(rawPayload);
    if (rawCancelSignal) {
      bookingCancelledOrDeleted = rawCancelSignal;
      return;
    }
    const root =
      (rawPayload as any).payload && typeof (rawPayload as any).payload === 'object'
        ? (rawPayload as any).payload
        : rawPayload;
    if (!root || typeof root !== 'object') return;
    const rootCancelSignal = parseQuotationDeleteNotification(root);
    if (rootCancelSignal) {
      bookingCancelledOrDeleted = rootCancelSignal;
      return;
    }
    if ((root as any).found === false || (root as any).success === false || (root as any).ok === false) {
      return;
    }

    const r = root as any;
    const looksLikeSingleRecord = Boolean(
      !Array.isArray(root) &&
        (r.bookingId ||
          r.booking_id ||
          r.bookingCode ||
          r.booking_code ||
          r.bookingRef ||
          r.booking_ref ||
          r.confirmationNumber ||
          r.confirmation_number ||
          r.confirmNo ||
          r.quoteNumber ||
          r.quotationNumber ||
          r.quotation_number ||
          r.customer ||
          r.customerName ||
          r.customer_name ||
          r.roomName ||
          r.room_name ||
          r.totalAmount !== undefined ||
          r.total_amount !== undefined ||
          r.id)
    );

    const arraySources = Array.isArray(root)
      ? root
      : Array.isArray(r.bookings)
      ? r.bookings
      : Array.isArray(r.records)
      ? r.records
      : Array.isArray(r.rows)
      ? r.rows
      : Array.isArray(r.list)
      ? r.list
      : Array.isArray(r.data)
      ? r.data
      : !looksLikeSingleRecord && Array.isArray(r.items)
      ? r.items
      : null;

    const isExternalSourceUrl = (() => {
      if (sourceUrl.startsWith('/api/')) return false;
      if (typeof window !== 'undefined') {
        try {
          return new URL(sourceUrl, window.location.origin).origin !== window.location.origin;
        } catch {
          return true;
        }
      }
      return true;
    })();

    const inspectEntry = (entry: any) => {
      if (!entry || typeof entry !== 'object') return;
      if (Array.isArray(entry.items) && entry.items.length > 0 && entry.customer && typeof entry.customer === 'object') {
        pushFullRemoteQuote(entry as Quotation, isExternalSourceUrl);
      }
      if (entry.quotation && typeof entry.quotation === 'object') {
        pushFullRemoteQuote(entry.quotation as Quotation, isExternalSourceUrl);
      }
      if (entry.quotationData && typeof entry.quotationData === 'object') {
        pushFullRemoteQuote(entry.quotationData as Quotation, isExternalSourceUrl);
      }
      if (entry.record && typeof entry.record === 'object') {
        pushRemoteRecord(entry.record as BookingQuotationRecord, isExternalSourceUrl);
        if (entry.record.quotationData) {
          pushFullRemoteQuote(entry.record.quotationData as Quotation, isExternalSourceUrl);
        }
      }
      if (
        (entry.bookingId || entry.bookingCode || entry.confirmationNumber) &&
        (entry.quotationId || entry.summary?.items || entry.quotationData)
      ) {
        pushRemoteRecord(entry as BookingQuotationRecord, isExternalSourceUrl);
      }
      const parsedPrefill = parseBookingPrefillFromObject(entry);
      if (parsedPrefill) {
        mergeApiBookingPrefill(parsedPrefill, sourceUrl);
      }
    };

    if (arraySources) {
      arraySources.forEach(inspectEntry);
    } else {
      inspectEntry(root);
      const nestedCandidates = [
        r.booking,
        r.bookingData,
        r.bookingInfo,
        r.bookingDetail,
        r.quotation,
        r.quotationData,
        r.record,
        r.data,
        r.data?.booking,
        r.data?.bookingInfo,
        r.data?.quotation,
        r.data?.record,
        r.result,
        r.result?.booking,
        r.result?.quotation,
        r.response,
        r.response?.booking,
        r.response?.quotation,
      ];
      for (const nested of nestedCandidates) {
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          inspectEntry(nested);
        }
      }
    }
  };

  // Run Cloud Firestore SDK lookups, Express Server API lookups, and external apiUrl lookups in parallel
  const tasks: Promise<void>[] = [];
  let firestorePermissionDenied = false;

  const trackFirestoreError = (err: unknown) => {
    const code = (err as any)?.code ? String((err as any).code).toLowerCase() : '';
    const msg = (err as any)?.message ? String((err as any).message).toLowerCase() : '';
    if (
      code.includes('permission-denied') ||
      msg.includes('permission-denied') ||
      msg.includes('missing or insufficient permissions')
    ) {
      firestorePermissionDenied = true;
    }
  };

  const withFirestoreTimeout = async <T,>(
    promise: Promise<T>,
    timeoutMs: number,
    fallback: T
  ): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise.catch((err) => {
          trackFirestoreError(err);
          return fallback;
        }),
        new Promise<T>((resolve) => {
          timer = setTimeout(() => resolve(fallback), timeoutMs);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  // 1. Cloud Firestore direct doc & field queries (strictly time-bounded so permission/network delays never block mobile)
  if (cleanQuoteId) {
    tasks.push(
      withFirestoreTimeout(
        getDoc(doc(db, QUOTATIONS_COLLECTION, sanitizeDocId(cleanQuoteId))).then((snap) => {
          if (snap.exists()) pushFullRemoteQuote(snap.data() as Quotation);
        }),
        2500,
        undefined
      )
    );
  }

  const bookingKeys = Array.from(
    new Set([cleanBookingId, cleanBookingCode, cleanConfirm].filter((v): v is string => Boolean(v)))
  );

  for (const bk of bookingKeys) {
    tasks.push(
      withFirestoreTimeout(
        getDoc(doc(db, QUOTATIONS_COLLECTION, sanitizeDocId(bk))).then((snap) => {
          if (snap.exists()) pushFullRemoteQuote(snap.data() as Quotation);
        }),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, sanitizeDocId(bk))).then(async (snap) => {
          if (!snap.exists()) return;
          const rec = snap.data() as BookingQuotationRecord;
          pushRemoteRecord(rec);
          if (rec.quotationId) {
            const q = await fetchQuotationById(rec.quotationId);
            if (q) pushFullRemoteQuote(q);
          }
        }),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(query(collection(db, QUOTATIONS_COLLECTION), where('bookingId', '==', bk), limit(5))).then(
          (snap) => snap.forEach((d) => pushFullRemoteQuote(d.data() as Quotation))
        ),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(query(collection(db, QUOTATIONS_COLLECTION), where('bookingCode', '==', bk), limit(5))).then(
          (snap) => snap.forEach((d) => pushFullRemoteQuote(d.data() as Quotation))
        ),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(collection(db, QUOTATIONS_COLLECTION), where('confirmationNumber', '==', bk), limit(5))
        ).then((snap) => snap.forEach((d) => pushFullRemoteQuote(d.data() as Quotation))),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(collection(db, BOOKING_QUOTATIONS_COLLECTION), where('bookingId', '==', bk), limit(5))
        ).then((snap) => snap.forEach((d) => pushRemoteRecord(d.data() as BookingQuotationRecord))),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(collection(db, BOOKING_QUOTATIONS_COLLECTION), where('bookingCode', '==', bk), limit(5))
        ).then((snap) => snap.forEach((d) => pushRemoteRecord(d.data() as BookingQuotationRecord))),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(
            collection(db, BOOKING_QUOTATIONS_COLLECTION),
            where('confirmationNumber', '==', bk),
            limit(5)
          )
        ).then((snap) => snap.forEach((d) => pushRemoteRecord(d.data() as BookingQuotationRecord))),
        2500,
        undefined
      )
    );
  }

  if (cleanQuoteNum) {
    tasks.push(
      withFirestoreTimeout(
        getDocs(
          query(collection(db, QUOTATIONS_COLLECTION), where('quoteNumber', '==', cleanQuoteNum), limit(5))
        ).then((snap) => snap.forEach((d) => pushFullRemoteQuote(d.data() as Quotation))),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(
            collection(db, BOOKING_QUOTATIONS_COLLECTION),
            where('quoteNumber', '==', cleanQuoteNum),
            limit(5)
          )
        ).then((snap) => snap.forEach((d) => pushRemoteRecord(d.data() as BookingQuotationRecord))),
        2500,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(
          query(
            collection(db, BOOKING_QUOTATIONS_COLLECTION),
            where('quotationNumber', '==', cleanQuoteNum),
            limit(5)
          )
        ).then((snap) => snap.forEach((d) => pushRemoteRecord(d.data() as BookingQuotationRecord))),
        2500,
        undefined
      )
    );
  }

  // 2. Express Server API multi-parameter queries + external apiUrl lookup
  if (typeof fetch !== 'undefined') {
    const qs = new URLSearchParams();
    if (cleanQuoteId) qs.set('quoteId', cleanQuoteId);
    if (cleanBookingId) qs.set('bookingId', cleanBookingId);
    if (cleanBookingCode) qs.set('bookingCode', cleanBookingCode);
    if (cleanConfirm) qs.set('confirmationNumber', cleanConfirm);
    if (cleanQuoteNum) qs.set('quotationNumber', cleanQuoteNum);
    if (normalizedCriteria.customerCode) qs.set('customerCode', normalizedCriteria.customerCode);
    const qsStr = qs.toString();

    // Single unified Origin API call (server resolves across bookingQuotations & quotations)
    if (qsStr) {
      tasks.push(
        fetch(`/api/booking-quotations?${qsStr}`, { cache: 'no-cache' })
          .then(async (resp) => {
            if (!resp.ok) return;
            const json = await resp.json();
            if (json?.quotation) pushFullRemoteQuote(json.quotation as Quotation);
            if (json?.quotationData) {
              pushRemoteRecord({ ...(json.record || {}), quotationData: json.quotationData } as BookingQuotationRecord);
            }
            if (json?.record) pushRemoteRecord(json.record as BookingQuotationRecord);
          })
          .catch(() => {})
      );
    } else if (bookingKeys[0]) {
      tasks.push(
        fetch(`/api/booking-quotations/${encodeURIComponent(bookingKeys[0])}`, { cache: 'no-cache' })
          .then(async (resp) => {
            if (!resp.ok) return;
            const json = await resp.json();
            if (json?.quotation) pushFullRemoteQuote(json.quotation as Quotation);
            if (json?.quotationData) {
              pushRemoteRecord({ ...(json.record || {}), quotationData: json.quotationData } as BookingQuotationRecord);
            }
            if (json?.record) pushRemoteRecord(json.record as BookingQuotationRecord);
          })
          .catch(() => {})
      );
    }

    if (resolvedApiUrl) {
      tasks.push(
        (async () => {
          const tryFetchJson = async (targetUrl: string): Promise<boolean> => {
            let isSameOrigin = targetUrl.startsWith('/api/');
            if (!isSameOrigin && typeof window !== 'undefined') {
              try {
                isSameOrigin = new URL(targetUrl, window.location.origin).origin === window.location.origin;
              } catch {
                // ignore
              }
            }

            try {
              const directResp = await fetch(targetUrl, {
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(6000) : undefined,
              });
              if (directResp.ok) {
                const data = await directResp.json();
                consumeApiPayload(data, targetUrl);
                return true;
              }
              if (directResp.status === 404 || directResp.status === 410) {
                try {
                  const errData = await directResp.json();
                  const enrichedErr =
                    errData && typeof errData === 'object'
                      ? {
                          ...errData,
                          bookingId: errData.bookingId || cleanBookingId,
                          bookingCode: errData.bookingCode || cleanBookingCode,
                          confirmationNumber: errData.confirmationNumber || cleanConfirm,
                          ...(directResp.status === 410 ? { bookingDeleted: true } : {}),
                        }
                      : directResp.status === 410
                      ? { bookingDeleted: true, bookingId: cleanBookingId, bookingCode: cleanBookingCode, confirmationNumber: cleanConfirm }
                      : null;
                  const cancelNotif = enrichedErr ? parseQuotationDeleteNotification(enrichedErr) : null;
                  if (cancelNotif) {
                    bookingCancelledOrDeleted = cancelNotif;
                    return true;
                  }
                } catch {
                  if (directResp.status === 410 && hasPrimaryKey) {
                    bookingCancelledOrDeleted = {
                      quotationId: cleanQuoteId,
                      bookingId: cleanBookingId,
                      bookingCode: cleanBookingCode,
                      confirmationNumber: cleanConfirm,
                      quotationNumber: cleanQuoteNum,
                      reason: 'booking_cancelled',
                    };
                    return true;
                  }
                }
              }
            } catch {
              // CORS or network issue in LINE In-App Browser -> fall through to server proxy
            }

            if (!isSameOrigin) {
              try {
                const proxyQs = new URLSearchParams(qsStr);
                proxyQs.set('url', targetUrl);
                const proxyResp = await fetch(`/api/external-booking-lookup?${proxyQs.toString()}`);
                if (proxyResp.ok) {
                  const proxyJson = await proxyResp.json();
                  consumeApiPayload(proxyJson, targetUrl);
                  return true;
                }
                if (proxyResp.status === 404 || proxyResp.status === 410) {
                  try {
                    const proxyErrJson = await proxyResp.json();
                    const enrichedErr =
                      proxyErrJson && typeof proxyErrJson === 'object'
                        ? {
                            ...proxyErrJson,
                            bookingId: proxyErrJson.bookingId || cleanBookingId,
                            bookingCode: proxyErrJson.bookingCode || cleanBookingCode,
                            confirmationNumber: proxyErrJson.confirmationNumber || cleanConfirm,
                            ...(proxyResp.status === 410 ? { bookingDeleted: true } : {}),
                          }
                        : proxyResp.status === 410
                        ? { bookingDeleted: true, bookingId: cleanBookingId, bookingCode: cleanBookingCode, confirmationNumber: cleanConfirm }
                        : null;
                    const cancelNotif = enrichedErr ? parseQuotationDeleteNotification(enrichedErr) : null;
                    if (cancelNotif) {
                      bookingCancelledOrDeleted = cancelNotif;
                      return true;
                    }
                  } catch {
                    if (proxyResp.status === 410 && hasPrimaryKey) {
                      bookingCancelledOrDeleted = {
                        quotationId: cleanQuoteId,
                        bookingId: cleanBookingId,
                        bookingCode: cleanBookingCode,
                        confirmationNumber: cleanConfirm,
                        quotationNumber: cleanQuoteNum,
                        reason: 'booking_cancelled',
                      };
                      return true;
                    }
                  }
                }
              } catch {
                // ignore proxy error
              }
            }
            return false;
          };

          await tryFetchJson(resolvedApiUrl);

          // If apiUrl didn't yet carry bookingId and first call produced nothing, try appending query params
          const hasMatchFromFirst =
            (hasPrimaryKey
              ? Boolean(
                  pickBestMatchingQuotation(fullRemoteQuotes, normalizedCriteria) ||
                    pickBestMatchingQuotation(recordRemoteQuotes, normalizedCriteria)
                )
              : fullRemoteQuotes.length > 0 || recordRemoteQuotes.length > 0) ||
            Boolean(matchedApiBookingPrefill);

          if (!hasMatchFromFirst && qsStr) {
            const primaryKeyPresent = [cleanBookingId, cleanBookingCode, cleanConfirm]
              .filter((k): k is string => Boolean(k))
              .some((k) => resolvedApiUrl.toLowerCase().includes(k.toLowerCase()));
            if (!primaryKeyPresent) {
              const sep = resolvedApiUrl.includes('?') ? '&' : '?';
              await tryFetchJson(`${resolvedApiUrl}${sep}${qsStr}`);
            }
          }
        })()
      );
    }
  }

  await Promise.all(tasks);

  const activeTombstones = getMergedActiveTombstones();
  let blockedRemoteMatch: QuotationDeleteNotification | null = null;
  const filterBlocked = (list: Quotation[]) =>
    list.filter((q) => {
      if (hasExplicitCancelledBookingMarker(q)) {
        if (!blockedRemoteMatch) {
          blockedRemoteMatch = {
            quotationId: q.id,
            bookingId: q.bookingId || cleanBookingId,
            bookingCode: q.bookingCode || cleanBookingCode,
            confirmationNumber: q.confirmationNumber || cleanConfirm,
            quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : cleanQuoteNum,
            reason: 'booking_cancelled',
          };
        }
        return false;
      }
      if (activeTombstones.length > 0) {
        const matchedTomb = activeTombstones.find((t) => isQuotationBlockedByTombstone(q, t));
        if (matchedTomb) {
          if (!blockedRemoteMatch) blockedRemoteMatch = matchedTomb;
          return false;
        }
      }
      return true;
    });

  const pickFromBuckets = (fullList: Quotation[], recList: Quotation[]): Quotation | null => {
    const aliveFull = filterBlocked(fullList);
    const aliveRec = filterBlocked(recList);
    const bestFull = hasPrimaryKey
      ? pickBestMatchingQuotation(aliveFull, normalizedCriteria)
      : aliveFull[0] || null;
    const bestRec = hasPrimaryKey
      ? pickBestMatchingQuotation(aliveRec, normalizedCriteria)
      : aliveRec[0] || null;
    if (bestFull && bestRec) {
      const fullTime =
        new Date(bestFull.updatedAt || bestFull.issuedAt || bestFull.createdAt || 0).getTime() || 0;
      const recTime =
        new Date(bestRec.updatedAt || bestRec.issuedAt || bestRec.createdAt || 0).getTime() || 0;
      // Prefer full authoritative Quotation over compact record whenever full is at least as new (or within 2s of same save)
      return fullTime >= recTime - 2000 ? bestFull : bestRec;
    }
    return bestFull || bestRec || null;
  };

  const pickBestRemote = () => {
    return (
      pickFromBuckets(fullRemoteQuotes, recordRemoteQuotes) ||
      pickFromBuckets(externalRemoteQuotes, externalRecordQuotes)
    );
  };

  let bestRemote = pickBestRemote();
  if (!bestRemote && blockedRemoteMatch && !bookingCancelledOrDeleted) {
    bookingCancelledOrDeleted = blockedRemoteMatch;
  }

  // 3. Case-insensitive / slash-dash normalized fallback scan in Cloud Firestore if exact queries missed
  // Skip immediately when Firestore already returned permission-denied so external viewers aren't delayed
  if (!bestRemote && hasPrimaryKey && !firestorePermissionDenied) {
    const matchedRecordIdsToHydrate: string[] = [];
    const scanPromises: Promise<void>[] = [
      withFirestoreTimeout(
        getDocs(query(collection(db, QUOTATIONS_COLLECTION), limit(100))).then((snap) => {
          snap.forEach((d) => {
            const q = d.data() as Quotation;
            if (q) pushFullRemoteQuote(q);
          });
        }),
        2000,
        undefined
      ),
      withFirestoreTimeout(
        getDocs(query(collection(db, BOOKING_QUOTATIONS_COLLECTION), limit(100))).then((snap) => {
          snap.forEach((d) => {
            const rec = d.data() as BookingQuotationRecord;
            if (!rec) return;
            if (doesBookingCriteriaMatchQuotation(rec, normalizedCriteria)) {
              pushRemoteRecord(rec);
              if (rec.quotationId) matchedRecordIdsToHydrate.push(rec.quotationId);
            }
          });
        }),
        2000,
        undefined
      ),
    ];
    await Promise.all(scanPromises);

    if (matchedRecordIdsToHydrate.length > 0) {
      await Promise.all(
        matchedRecordIdsToHydrate.slice(0, 3).map(async (qId) => {
          const fullQ = await withFirestoreTimeout(fetchQuotationById(qId), 2000, null);
          if (fullQ) pushFullRemoteQuote(fullQ);
        })
      );
    }

    bestRemote = pickBestRemote();
  }

  if (!bestRemote && !bookingCancelledOrDeleted && hasPrimaryKey && activeTombstones.length > 0) {
    const matchedTombstone = activeTombstones.find((t) =>
      doesRecordOrQuotationMatchDeleteCriteria(
        {
          id: normalizedCriteria.quoteId,
          quoteNumber: normalizedCriteria.quotationNumber,
          bookingId: normalizedCriteria.bookingId,
          bookingCode: normalizedCriteria.bookingCode,
          confirmationNumber: normalizedCriteria.confirmationNumber,
        },
        t
      )
    );
    if (matchedTombstone) {
      bookingCancelledOrDeleted = matchedTombstone;
    }
  }

  if (bookingCancelledOrDeleted) {
    const cancelResult: FindQuotationResult = {
      quotation: null,
      record: null,
      syncedPrefill: null,
      bookingCancelledOrDeleted,
    };
    findSourceCache.set(lookupCacheKey, {
      expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS,
      result: cancelResult,
    });
    return cancelResult;
  }

  // 4. Only check localStorage as offline fallback when remote sources returned nothing
  const bestQuote = bestRemote || (hasPrimaryKey ? findQuotationInLocalStorage(normalizedCriteria) : null);

  const matchedRecord =
    recordCandidates.find((r) => bestQuote && r.quotationId === bestQuote.id) ||
    recordCandidates[0] ||
    (bestQuote ? buildBookingQuotationRecord(bestQuote) : null);

  const finalResult: FindQuotationResult = {
    quotation: bestQuote,
    record: matchedRecord,
    syncedPrefill: matchedApiBookingPrefill,
    bookingCancelledOrDeleted: null,
  };
  findSourceCache.set(lookupCacheKey, {
    expiresAt: Date.now() + LOOKUP_CACHE_TTL_MS,
    result: finalResult,
  });
  return finalResult;
  };

  const lookupPromise = runLookup().finally(() => {
    findSourceInFlight.delete(lookupCacheKey);
  });
  findSourceInFlight.set(lookupCacheKey, lookupPromise);
  return lookupPromise;
}

/**
 * Delete a quotation directly from Firebase Cloud Firestore (and clean up booking link).
 * Automatically removes the document across all devices in real-time via onSnapshot.
 */
export async function deleteQuotationFromFirestore(
  id: string,
  bookingId?: string,
  confirmationNumber?: string,
  bookingCode?: string,
  quotationNumber?: string
): Promise<void> {
  invalidateServerLookupCaches();
  recordPersistedTombstones([
    {
      quotationId: id,
      bookingId,
      bookingCode,
      confirmationNumber,
      quotationNumber,
      reason: 'quotation_deleted',
    },
  ]);
  const cached = loadQuotationsLocalCache();
  saveQuotationsLocalCache(cached.filter((q) => q.id !== id));
  deleteBookingQuotationFromLocalStorage(id, bookingId, confirmationNumber, bookingCode);

  if (typeof fetch !== 'undefined') {
    const qs = new URLSearchParams();
    if (id) qs.set('quotationId', id);
    if (bookingId) qs.set('bookingId', bookingId);
    if (bookingCode) qs.set('bookingCode', bookingCode);
    if (confirmationNumber) qs.set('confirmationNumber', confirmationNumber);
    if (quotationNumber) qs.set('quotationNumber', quotationNumber);
    const headers: Record<string, string> = {};
    if (auth.currentUser) {
      try {
        const idToken = await auth.currentUser.getIdToken();
        if (idToken) headers.Authorization = `Bearer ${idToken}`;
      } catch {
        // ignore token error
      }
    }
    fetch(`/api/booking-quotations?${qs.toString()}`, { method: 'DELETE', headers }).catch(() => {});
  }

  if (!auth.currentUser) {
    return;
  }

  const workDelete = (async () => {
    await saveTombstonesToFirestoreIfAuthenticated([
      {
        quotationId: id,
        bookingId,
        bookingCode,
        confirmationNumber,
        quotationNumber,
        reason: 'quotation_deleted',
        deletedAt: Date.now(),
      },
    ]);

    const safeId = sanitizeDocId(id);
    cleanedCloudDocIds.add(safeId);
    try {
      await deleteDoc(doc(db, QUOTATIONS_COLLECTION, safeId));
    } catch (error) {
      cleanedCloudDocIds.delete(safeId);
      handleFirestoreError(error, OperationType.DELETE, `${QUOTATIONS_COLLECTION}/${safeId}`);
    }

    const expandedBookingKeys = expandBookingDocKeysForCleanup(
      bookingId,
      bookingCode,
      confirmationNumber
    );
    for (const keyId of expandedBookingKeys) {
      try {
        const bookingRef = doc(db, BOOKING_QUOTATIONS_COLLECTION, keyId);
        const snap = await getDoc(bookingRef);
        if (snap.exists()) {
          const data = snap.data() as Record<string, any> | undefined;
          const docQId = typeof data?.quotationId === 'string' ? data.quotationId.trim().toLowerCase() : '';
          if (!docQId || docQId === id.trim().toLowerCase()) {
            cleanedBookingDocIds.add(keyId);
            await deleteDoc(bookingRef);
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `${BOOKING_QUOTATIONS_COLLECTION}/${keyId}`);
      }
    }
  })();
  await workDelete;
}

const cleanedCloudDocIds = new Set<string>();
const cleanedBookingDocIds = new Set<string>();
const cleaningCloudDocInFlight = new Map<string, Promise<void>>();
const cleanupCriteriaInFlight = new Map<string, Promise<void>>();
const cleanedCriteriaRecent = new Map<string, number>();

function expandBookingDocKeysForCleanup(
  bookingId?: string,
  bookingCode?: string,
  confirmationNumber?: string
): string[] {
  const rawKeys = [bookingId, bookingCode, confirmationNumber]
    .filter((v): v is string => Boolean(v && v.trim()))
    .flatMap((v) => {
      const trimmed = v.trim();
      const out = [trimmed, trimmed.toUpperCase()];
      for (const tok of extractNormalizedBookingKeys(trimmed)) {
        out.push(tok);
        out.push(tok.toUpperCase());
        if (/^\d{3,}$/.test(tok)) {
          out.push(`KX-${tok}`, `CF-KX-${tok}`, `BK-${tok}`);
        } else if (/^kx\d{3,}$/i.test(tok)) {
          const digits = tok.slice(2);
          out.push(`KX-${digits}`, `CF-KX-${digits}`);
        }
      }
      return out;
    });
  return Array.from(new Set(rawKeys.map((v) => sanitizeDocId(v)))).slice(0, 24);
}

/**
 * Lightweight Firestore document cleanup when a signed-in session receives a local-first
 * booking-cancellation deletion signal (no extra reads, no server API GETs or reloads).
 * Deduplicated per quotation ID so repeated snapshots never send redundant DELETE calls.
 */
export async function deleteQuotationDocOnlyIfAuthenticated(
  id: string,
  bookingId?: string,
  confirmationNumber?: string,
  bookingCode?: string
): Promise<void> {
  if (!auth.currentUser) {
    return;
  }
  const hasRealId = Boolean(id && !id.startsWith('url-') && !id.startsWith('rec-'));
  const keysToClean = expandBookingDocKeysForCleanup(bookingId, bookingCode, confirmationNumber);
  if (!hasRealId && keysToClean.length === 0) {
    return;
  }

  const safeId = hasRealId ? sanitizeDocId(id) : `booking:${keysToClean.join(',')}`;
  if (hasRealId && cleanedCloudDocIds.has(safeId) && keysToClean.every((k) => cleanedBookingDocIds.has(k))) {
    return;
  }
  const existingPromise = cleaningCloudDocInFlight.get(safeId);
  if (existingPromise) {
    return existingPromise;
  }

  const work = (async () => {
    if (hasRealId && !cleanedCloudDocIds.has(safeId)) {
      cleanedCloudDocIds.add(safeId);
      try {
        await deleteDoc(doc(db, QUOTATIONS_COLLECTION, safeId));
      } catch {
        cleanedCloudDocIds.delete(safeId);
      }
    }
    for (const keyId of keysToClean) {
      if (cleanedBookingDocIds.has(keyId)) continue;
      cleanedBookingDocIds.add(keyId);
      try {
        await deleteDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, keyId));
      } catch {
        cleanedBookingDocIds.delete(keyId);
      }
    }
  })().finally(() => {
    cleaningCloudDocInFlight.delete(safeId);
  });

  cleaningCloudDocInFlight.set(safeId, work);
  return work;
}

/**
 * Resolves and deletes any matching quotation/booking docs directly from Cloud Firestore
 * when a cancellation signal arrives without already knowing the Firestore doc IDs locally.
 * Deduplicated per criteria signature to prevent redundant queries/writes.
 */
export async function deleteMatchingQuotationsInFirestoreIfAuthenticated(
  criteria: QuotationDeleteNotification
): Promise<void> {
  if (!auth.currentUser) return;

  const sig = [
    (criteria.quotationId || '').trim().toLowerCase(),
    (criteria.bookingId || '').trim().toLowerCase(),
    (criteria.bookingCode || '').trim().toLowerCase(),
    (criteria.confirmationNumber || '').trim().toLowerCase(),
    (criteria.quotationNumber || '').trim().toLowerCase(),
  ].join('|');
  if (!sig || sig === '||||') return;

  const now = Date.now();
  const prevTs = cleanedCriteriaRecent.get(sig);
  if (prevTs && now - prevTs < 15_000) return;

  const existing = cleanupCriteriaInFlight.get(sig);
  if (existing) return existing;

  const work = (async () => {
    cleanedCriteriaRecent.set(sig, now);
    await deleteQuotationDocOnlyIfAuthenticated(
      criteria.quotationId || '',
      criteria.bookingId,
      criteria.confirmationNumber,
      criteria.bookingCode
    );

    try {
      const [quotesSnap, bookingSnap] = await Promise.all([
        runWithFirestoreTimeout(getDocs(query(collection(db, QUOTATIONS_COLLECTION), limit(100))), 2500),
        runWithFirestoreTimeout(
          getDocs(query(collection(db, BOOKING_QUOTATIONS_COLLECTION), limit(100))),
          2500
        ),
      ]);

      const deletePromises: Promise<void>[] = [];
      if (quotesSnap) {
        quotesSnap.forEach((d) => {
          const data = d.data() as Record<string, any> | undefined;
          if (!data) return;
          if (doesRecordOrQuotationMatchDeleteCriteria({ ...data, id: data.id || d.id }, criteria)) {
            cleanedCloudDocIds.add(d.id);
            deletePromises.push(
              deleteDoc(doc(db, QUOTATIONS_COLLECTION, d.id)).catch(() => {
                cleanedCloudDocIds.delete(d.id);
              })
            );
          }
        });
      }
      if (bookingSnap) {
        bookingSnap.forEach((d) => {
          const data = d.data() as Record<string, any> | undefined;
          if (!data) return;
          const probed =
            !data.bookingId && !data.bookingCode && !data.confirmationNumber
              ? { ...data, bookingId: d.id }
              : data;
          if (doesRecordOrQuotationMatchDeleteCriteria(probed, criteria)) {
            cleanedBookingDocIds.add(d.id);
            deletePromises.push(
              deleteDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, d.id)).catch(() => {
                cleanedBookingDocIds.delete(d.id);
              })
            );
            if (typeof data.quotationId === 'string' && data.quotationId.trim()) {
              const qDocId = sanitizeDocId(data.quotationId);
              if (!cleanedCloudDocIds.has(qDocId)) {
                cleanedCloudDocIds.add(qDocId);
                deletePromises.push(
                  deleteDoc(doc(db, QUOTATIONS_COLLECTION, qDocId)).catch(() => {
                    cleanedCloudDocIds.delete(qDocId);
                  })
                );
              }
            }
          }
        });
      }
      if (deletePromises.length > 0) {
        await Promise.all(deletePromises);
      }
    } catch {
      // non-blocking cleanup
    }
  })().finally(() => {
    cleanupCriteriaInFlight.delete(sig);
  });

  cleanupCriteriaInFlight.set(sig, work);
  return work;
}

/**
 * Update quotation status and history logs directly in Firebase Cloud Firestore.
 */
export async function updateQuotationStatusInFirestore(
  quotation: Quotation,
  newStatus: QuotationStatus,
  note: string,
  updatedBy: string,
  attachments?: StatusAttachment[]
): Promise<Quotation> {
  const existingLogs = Array.isArray(quotation.statusLogs) ? quotation.statusLogs : [];
  const updatedQuote: Quotation = {
    ...quotation,
    status: newStatus,
    statusLogs: [
      ...existingLogs,
      {
        id: `log-${Date.now()}`,
        status: newStatus,
        timestamp: new Date().toISOString(),
        note: note || `เปลี่ยนสถานะเป็น ${newStatus}`,
        updatedBy: updatedBy || 'เจ้าหน้าที่ KX',
        attachments: attachments && attachments.length > 0 ? attachments : undefined,
      },
    ],
    updatedAt: new Date().toISOString(),
  };

  await saveQuotationToFirestore(updatedQuote);
  return updatedQuote;
}

/**
 * Save payment slip directly in Firebase Cloud Firestore and mark as PAID.
 */
export async function savePaymentSlipInFirestore(
  quotation: Quotation,
  slip: PaymentSlip,
  updatedBy: string
): Promise<Quotation> {
  const existingLogs = Array.isArray(quotation.statusLogs) ? quotation.statusLogs : [];
  const updatedQuote: Quotation = {
    ...quotation,
    paymentSlip: slip,
    status: 'PAID',
    statusLogs: [
      ...existingLogs,
      {
        id: `log-${Date.now()}`,
        status: 'PAID',
        timestamp: new Date().toISOString(),
        note: `แนบสลิปการโอนเงิน ${slip.bankName || ''} ยอด ฿${slip.amount.toLocaleString()} เลขที่อ้างอิง: ${slip.refNumber || '-'}`,
        updatedBy: updatedBy || 'ฝ่ายบัญชีและการเงิน',
      },
    ],
    updatedAt: new Date().toISOString(),
  };

  await saveQuotationToFirestore(updatedQuote);
  return updatedQuote;
}

/**
 * Clears all quotation documents directly from Firebase Cloud Firestore.
 */
export async function clearAllQuotationsFromFirestore(): Promise<void> {
  try {
    localStorage.setItem(INITIAL_DEMO_CLEARED_KEY, '1');
  } catch {
    // ignore
  }
  saveQuotationsLocalCache([]);
  if (!auth.currentUser) return;

  try {
    const snapshot = await getDocs(collection(db, QUOTATIONS_COLLECTION));
    if (snapshot.empty) return;

    const batch = writeBatch(db);
    snapshot.forEach((d) => {
      batch.delete(d.ref);
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, QUOTATIONS_COLLECTION);
  }
}

/**
 * Restores initial demo quotations directly to Firebase Cloud Firestore.
 */
export async function restoreDemoQuotationsToFirestore(): Promise<void> {
  try {
    localStorage.removeItem(INITIAL_DEMO_CLEARED_KEY);
  } catch {
    // ignore
  }
  saveQuotationsLocalCache([...INITIAL_QUOTATIONS]);
  if (!auth.currentUser) return;

  try {
    const batch = writeBatch(db);
    for (const q of INITIAL_QUOTATIONS) {
      const safeId = sanitizeDocId(q.id);
      const docRef = doc(db, QUOTATIONS_COLLECTION, safeId);
      batch.set(
        docRef,
        sanitizeForFirestore({
          ...q,
          id: safeId,
          userId: auth.currentUser.uid,
        })
      );
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, QUOTATIONS_COLLECTION);
  }
}

/**
 * Scans browser LocalStorage for any existing quotations saved previously.
 * Allows users to migrate their local browser quotations to Firebase Cloud Firestore.
 */
export function scanLocalStorageQuotations(): Quotation[] {
  const remoteTombstones = [...lastServerDeletedTombstones, ...lastFirestoreDeletedTombstones];
  purgeTombstonedAndCancelledLocalCaches(remoteTombstones);
  const found: Quotation[] = [];
  const candidateKeys: string[] = [
    'kx_quotations_app_v1',
    'kx_quotations_data_v2',
    'kx_quotations_realtime_cache',
  ];

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (
        k &&
        !candidateKeys.includes(k) &&
        (k.toLowerCase().includes('quote') || k.toLowerCase().includes('kx_'))
      ) {
        candidateKeys.push(k);
      }
    }
  } catch (e) {}

  candidateKeys.forEach((key) => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          parsed.forEach((item) => {
            if (
              item &&
              item.id &&
              item.quoteNumber &&
              !found.some((f) => f.id === item.id)
            ) {
              found.push(item);
            }
          });
        }
      }
    } catch (e) {}
  });

  return filterQuotationsAgainstTombstones(found, remoteTombstones).kept;
}

/**
 * Uploads a list of quotations to Firebase Cloud Firestore in batches.
 * Seamlessly merges/writes each quotation to Firestore.
 */
export async function batchUploadQuotationsToFirestore(items: Quotation[]): Promise<number> {
  if (!items || items.length === 0) return 0;
  if (!auth.currentUser) {
    throw new Error('FIREBASE_AUTH_REQUIRED');
  }

  invalidateServerLookupCaches();
  const uid = auth.currentUser.uid;

  // Prepare sanitized, size-safe quotation payloads and also sync to Express Server API
  const preparedItems: Quotation[] = await Promise.all(
    items.map(async (raw) => {
      const cleanedItems = deduplicateFoodItems(raw.items || []);
      const totalAmount = computeItemsTotalAmount(cleanedItems);
      const [logoUrl, slipUrl, qrImageUrl] = await Promise.all([
        compressImageDataUrl(raw.logoUrl, 220, 0.5),
        compressImageDataUrl(raw.paymentSlip?.imageUrl, 250, 0.5),
        compressImageDataUrl(raw.bankInfo?.qrImageUrl, 180, 0.4),
      ]);

      const safeId = sanitizeDocId(raw.id);
      const existingOwner =
        raw.userId && !raw.userId.startsWith('user-') && !raw.userId.startsWith('usr-')
          ? raw.userId
          : uid;

      let candidate = sanitizeForFirestore<Quotation>({
        ...raw,
        id: safeId,
        quoteNumber: (raw.quoteNumber || safeId).trim(),
        status: raw.status || 'DRAFT',
        items: cleanedItems,
        totalAmount,
        logoUrl,
        paymentSlip: raw.paymentSlip ? { ...raw.paymentSlip, imageUrl: slipUrl } : undefined,
        bankInfo: raw.bankInfo ? { ...raw.bankInfo, qrImageUrl } : raw.bankInfo,
        userId: existingOwner,
        updatedAt: raw.updatedAt || new Date().toISOString(),
      });

      if (JSON.stringify(candidate).length > 880 * 1024) {
        if (candidate.paymentSlip?.imageUrl) candidate.paymentSlip.imageUrl = undefined;
        if (candidate.logoUrl) candidate.logoUrl = undefined;
        candidate = sanitizeForFirestore(candidate);
      }

      // Persist to Express Server API in parallel (non-blocking)
      syncBookingQuotationToServerApi(candidate).catch(() => {});
      return candidate;
    })
  );

  // Firestore allows up to 500 writes per batch; keep chunks compact to respect 10MB batch payload cap
  const batchSize = 50;
  let count = 0;

  for (let i = 0; i < preparedItems.length; i += batchSize) {
    const chunk = preparedItems.slice(i, i + batchSize);
    const batch = writeBatch(db);
    for (const q of chunk) {
      const docRef = doc(db, QUOTATIONS_COLLECTION, q.id);
      batch.set(docRef, q, { merge: true });
    }
    try {
      await batch.commit();
      count += chunk.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, QUOTATIONS_COLLECTION);
    }
  }

  return count;
}

/**
 * Automatically and silently syncs any remaining local quotations to Firestore in background.
 * Ensures hands-free 100% real-time cloud data without requiring users to click any button.
 */
export async function autoSyncLocalStorageToFirestore(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    const localItems = scanLocalStorageQuotations();
    if (localItems.length > 0) {
      await batchUploadQuotationsToFirestore(localItems);
      const candidateKeys = [
        'kx_quotations_app_v1',
        'kx_quotations_data_v2',
        'kx_quotations_realtime_cache',
      ];
      candidateKeys.forEach((key) => {
        try {
          localStorage.removeItem(key);
        } catch (e) {}
      });
    }
  } catch (err) {
    console.warn('Silent auto-sync notice:', err);
  }
}

export type StuckCancelledReasonCode =
  | 'tombstone'
  | 'booking_cancelled_signal'
  | 'quotation_status_cancelled'
  | 'orphaned_booking_link'
  | 'booking_linked_other';

export interface StuckCancelledCandidate {
  quotation: Quotation;
  reasonCode: StuckCancelledReasonCode;
  reasonLabel: string;
  recommendedSelect: boolean;
  bookingKeysDisplay: string;
}

/**
 * Scans Firestore (quotations, bookingQuotations, quotationTombstones), Express API tombstones,
 * local booking stores, and localStorage caches WITHOUT deleting anything, returning classified
 * candidates so the user can review and confirm before bulk cleanup.
 */
export async function scanStuckCancelledQuotations(
  currentQuotations: Quotation[]
): Promise<{
  candidates: StuckCancelledCandidate[];
  tombstoneMatchesCount: number;
}> {
  const [serverTombstones, firestoreTombstones, fsQuotesSnap, fsBookingsSnap] = await Promise.all([
    fetchServerDeletedTombstones(true).catch(() => lastServerDeletedTombstones),
    auth.currentUser
      ? fetchTombstonesFromFirestore(true).catch(() => lastFirestoreDeletedTombstones)
      : Promise.resolve([]),
    auth.currentUser
      ? runWithFirestoreTimeout(
          getDocs(query(collection(db, QUOTATIONS_COLLECTION), limit(200))),
          3000
        )
      : Promise.resolve(null),
    auth.currentUser
      ? runWithFirestoreTimeout(
          getDocs(query(collection(db, BOOKING_QUOTATIONS_COLLECTION), limit(200))),
          3000
        )
      : Promise.resolve(null),
  ]);

  const allTombstones = [
    ...loadPersistedTombstones(),
    ...serverTombstones,
    ...firestoreTombstones,
  ];

  // Collect all unique quotations across current state, Firestore, and local fallback cache
  const quotesById = new Map<string, Quotation>();
  for (const q of loadQuotationsLocalCache()) {
    if (q?.id) quotesById.set(q.id, q);
  }
  for (const q of currentQuotations) {
    if (q?.id) quotesById.set(q.id, q);
  }
  if (fsQuotesSnap) {
    fsQuotesSnap.forEach((d) => {
      const data = d.data() as Quotation | undefined;
      if (data?.id && !quotesById.has(data.id)) {
        quotesById.set(data.id, sanitizeQuotationFoodItems(data));
      }
    });
  }

  // Inspect bookingQuotations docs for cancelled status or orphaned/partial alias links
  const bookingDocs: Array<{ docId: string; data: Record<string, any> }> = [];
  const cancelledBookingSignals: QuotationDeleteNotification[] = [];
  const presentBookingDocIdLower = new Set<string>();
  if (fsBookingsSnap) {
    fsBookingsSnap.forEach((d) => {
      const data = d.data() as Record<string, any> | undefined;
      if (!data) return;
      bookingDocs.push({ docId: d.id, data });
      presentBookingDocIdLower.add(d.id.trim().toLowerCase());
      if (hasBookingLinkCancelledSignal(data)) {
        const parsed = parseQuotationDeleteNotification(data);
        cancelledBookingSignals.push(
          parsed || {
            quotationId: typeof data.quotationId === 'string' ? data.quotationId : undefined,
            bookingId: typeof data.bookingId === 'string' ? data.bookingId : d.id,
            bookingCode: typeof data.bookingCode === 'string' ? data.bookingCode : undefined,
            confirmationNumber:
              typeof data.confirmationNumber === 'string' ? data.confirmationNumber : undefined,
            quotationNumber: isRealQuotationNumberToken(data.quotationNumber || data.quoteNumber)
              ? String(data.quotationNumber || data.quoteNumber).trim()
              : undefined,
            customerName: typeof data.customerName === 'string' ? data.customerName : undefined,
            jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
            reason: 'booking_cancelled',
          }
        );
      }
    });
  }

  const allQuotes = Array.from(quotesById.values());
  const localStoreDeletes = reconcileQuotationsWithLocalBookingStores(allQuotes);

  const candidates: StuckCancelledCandidate[] = [];
  let tombstoneMatchesCount = 0;

  for (const q of allQuotes) {
    const qBookingKeys = [q.bookingId, q.bookingCode, q.confirmationNumber]
      .filter((v): v is string => Boolean(v && v.trim()))
      .map((v) => v.trim());
    const bookingKeysDisplay = Array.from(new Set(qBookingKeys)).join(' · ');
    const hasBookingLink = qBookingKeys.length > 0;

    const matchedTombstone = allTombstones.find((t) =>
      doesRecordOrQuotationMatchDeleteCriteria(q, t)
    );
    const matchedCancelledSignal =
      hasExplicitCancelledBookingMarker(q) ||
      cancelledBookingSignals.some((s) => doesRecordOrQuotationMatchDeleteCriteria(q, s)) ||
      localStoreDeletes.some((s) => doesRecordOrQuotationMatchDeleteCriteria(q, s));

    let isOrphanedOrPartialBooking = false;
    if (hasBookingLink && fsBookingsSnap !== null && bookingDocs.length > 0) {
      const expectedSanitizedKeys = Array.from(
        new Set(qBookingKeys.map((k) => sanitizeDocId(k).toLowerCase()))
      );
      const allExpectedPresent =
        expectedSanitizedKeys.length > 0 &&
        expectedSanitizedKeys.every((k) => presentBookingDocIdLower.has(k));
      const anyBookingDocLinkedToQuote = bookingDocs.some(
        ({ docId, data }) =>
          (typeof data.quotationId === 'string' &&
            data.quotationId.trim().toLowerCase() === q.id.trim().toLowerCase()) ||
          scoreQuotationMatch(q, {
            bookingId: data.bookingId || docId,
            bookingCode: data.bookingCode,
            confirmationNumber: data.confirmationNumber,
            quotationNumber: data.quotationNumber || data.quoteNumber,
          }) > 0
      );
      if (!anyBookingDocLinkedToQuote || (expectedSanitizedKeys.length > 1 && !allExpectedPresent)) {
        isOrphanedOrPartialBooking = true;
      }
    }

    if (matchedTombstone) {
      tombstoneMatchesCount++;
      candidates.push({
        quotation: q,
        reasonCode: 'tombstone',
        reasonLabel: 'พบคำสั่งยกเลิก/ลบในระบบ (Tombstone)',
        recommendedSelect: true,
        bookingKeysDisplay,
      });
    } else if (matchedCancelledSignal) {
      tombstoneMatchesCount++;
      candidates.push({
        quotation: q,
        reasonCode: 'booking_cancelled_signal',
        reasonLabel: 'การจองถูกยกเลิกแล้ว',
        recommendedSelect: true,
        bookingKeysDisplay,
      });
    } else if (q.status === 'CANCELLED') {
      candidates.push({
        quotation: q,
        reasonCode: 'quotation_status_cancelled',
        reasonLabel: 'สถานะใบเสนอราคาเป็น "ยกเลิก"',
        recommendedSelect: true,
        bookingKeysDisplay,
      });
    } else if (isOrphanedOrPartialBooking) {
      candidates.push({
        quotation: q,
        reasonCode: 'orphaned_booking_link',
        reasonLabel: 'ข้อมูลเชื่อมต่อฝั่งระบบจองถูกลบ/ไม่ครบ',
        recommendedSelect: true,
        bookingKeysDisplay,
      });
    } else if (hasBookingLink) {
      candidates.push({
        quotation: q,
        reasonCode: 'booking_linked_other',
        reasonLabel: 'เชื่อมกับรายการจอง (เลือกเพิ่มเติมได้)',
        recommendedSelect: false,
        bookingKeysDisplay,
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.recommendedSelect !== b.recommendedSelect) {
      return a.recommendedSelect ? -1 : 1;
    }
    const ta = new Date(a.quotation.updatedAt || a.quotation.createdAt || 0).getTime() || 0;
    const tb = new Date(b.quotation.updatedAt || b.quotation.createdAt || 0).getTime() || 0;
    return tb - ta;
  });

  return { candidates, tombstoneMatchesCount };
}

/**
 * Confirmed deep purge across Cloud Firestore (quotations, bookingQuotations, quotationTombstones),
 * Express Server API (/api/booking-quotations/reconcile + DELETE), and browser storage caches.
 */
export async function purgeCancelledQuotationsDeep(
  selectedQuotations: Quotation[],
  extraKeysRaw: string[] = []
): Promise<{
  deletedNotifications: QuotationDeleteNotification[];
  deletedQuoteIds: string[];
}> {
  const now = Date.now();
  const notifications: Array<QuotationDeleteNotification & { deletedAt?: number }> = [];
  const deletedQuoteIds: string[] = [];

  for (const q of selectedQuotations) {
    if (!q?.id) continue;
    deletedQuoteIds.push(q.id);
    notifications.push({
      quotationId: q.id,
      bookingId: q.bookingId,
      bookingCode: q.bookingCode,
      confirmationNumber: q.confirmationNumber,
      quotationNumber: isRealQuotationNumberToken(q.quoteNumber) ? q.quoteNumber : undefined,
      customerName: q.customer?.name,
      jobTitle: q.jobTitle,
      reason: 'booking_cancelled',
      deletedAt: now,
    });
  }

  for (const rawKey of extraKeysRaw) {
    const clean = rawKey.trim();
    if (!clean) continue;
    notifications.push({
      bookingId: clean,
      bookingCode: clean,
      confirmationNumber: clean,
      quotationNumber: isRealQuotationNumberToken(clean) ? clean : undefined,
      reason: 'booking_cancelled',
      deletedAt: now,
    });
  }

  if (notifications.length === 0) {
    return { deletedNotifications: [], deletedQuoteIds: [] };
  }

  // 1. Persist local & Firestore tombstones first so listeners/caches cannot resurrect
  recordPersistedTombstones(notifications);
  await saveTombstonesToFirestoreIfAuthenticated(notifications);

  // 2. Purge all matching localStorage/sessionStorage entries
  for (const n of notifications) {
    deleteQuotationRecordsLocallyByCriteria(n, deletedQuoteIds);
  }
  purgeTombstonedAndCancelledLocalCaches(notifications);

  // 3. Purge Cloud Firestore documents across quotations & all bookingQuotations aliases
  if (auth.currentUser) {
    await Promise.all(
      notifications.map(async (n) => {
        await deleteMatchingQuotationsInFirestoreIfAuthenticated(n);
        if (n.quotationId) {
          await deleteQuotationDocOnlyIfAuthenticated(
            n.quotationId,
            n.bookingId,
            n.confirmationNumber,
            n.bookingCode
          );
        }
      })
    );
  }

  // 4. Reconcile on Express Server API (also deletes runtime store & syncs tombstones)
  await reconcileDeletedQuotationsOnServerApi(notifications);

  return {
    deletedNotifications: notifications,
    deletedQuoteIds,
  };
}

