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
} from '../utils/bookingParams';

export const QUOTATIONS_COLLECTION = 'quotations';
export const BOOKING_QUOTATIONS_COLLECTION = 'bookingQuotations';
const LOCAL_CACHE_KEY = 'kx_quotations_fallback_cache_v1';

export function loadQuotationsLocalCache(): Quotation[] {
  try {
    const raw = localStorage.getItem(LOCAL_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Failed reading local quotations cache:', e);
  }
  return [...INITIAL_QUOTATIONS];
}

export function saveQuotationsLocalCache(items: Quotation[]): void {
  try {
    localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(items));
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
  return rawId.trim().replace(/[/\\]/g, '_');
}

export function buildBookingQuotationRecord(
  quotation: Quotation
): BookingQuotationRecord | null {
  const effectiveBookingId =
    quotation.bookingId?.trim() || quotation.confirmationNumber?.trim();
  if (!effectiveBookingId) return null;

  const totalAmount = quotation.items.reduce(
    (sum, item) => sum + (Number(item.amount) || 0),
    0
  );
  const links = buildQuotationLinks(
    quotation.id,
    effectiveBookingId,
    quotation.quoteNumber,
    quotation.issueDate
  );
  const nowIso = new Date().toISOString();
  const issuedAt = quotation.issuedAt || quotation.updatedAt || quotation.createdAt || nowIso;
  const compactSnapshot = createCompactQuotationSnapshot({
    ...quotation,
    bookingId: quotation.bookingId?.trim() || effectiveBookingId,
    documentUrl: quotation.documentUrl || links.documentUrl,
    quotationUrl: quotation.quotationUrl || links.quotationUrl,
    fileUrl: quotation.fileUrl || links.fileUrl,
    pdfUrl: quotation.pdfUrl || links.pdfUrl,
    fileName: quotation.fileName || links.fileName,
    viewUrl: quotation.viewUrl || links.viewUrl,
    printUrl: quotation.printUrl || links.printUrl,
    issuedAt,
    totalAmount,
  });

  return {
    bookingId: effectiveBookingId,
    confirmationNumber: quotation.confirmationNumber?.trim() || undefined,
    quotationId: quotation.id,
    quoteNumber: quotation.quoteNumber,
    quotationNumber: quotation.quoteNumber,
    status: quotation.status,
    issueDate: quotation.issueDate,
    issuedAt,
    eventDate: quotation.eventDate || quotation.usageDate || '',
    eventTime: quotation.eventTime || '',
    jobTitle: quotation.jobTitle || '',
    customerName: quotation.customer?.name || '',
    customerTaxId: quotation.customer?.taxId || '',
    customerEmail: quotation.customer?.email || '',
    customerPhone: quotation.customer?.mobile || quotation.customer?.phone || '',
    roomName: quotation.bookingRoomName || quotation.items?.[0]?.roomName || '',
    roomCode: quotation.bookingRoomCode || quotation.items?.[0]?.roomId || undefined,
    roomLabel: quotation.bookingRoomLabel || undefined,
    floor: quotation.bookingFloor || undefined,
    attendees: quotation.attendees,
    totalAmount,
    currency: 'THB',
    preparedBy: quotation.signatures?.preparedBy?.name || '',
    documentUrl: quotation.documentUrl || links.documentUrl,
    quotationUrl: quotation.quotationUrl || links.quotationUrl,
    fileUrl: quotation.fileUrl || links.fileUrl,
    pdfUrl: quotation.pdfUrl || links.pdfUrl,
    fileName: quotation.fileName || links.fileName,
    viewUrl: quotation.viewUrl || links.viewUrl,
    printUrl: quotation.printUrl || links.printUrl,
    apiUrl: links.apiUrl,
    quotationData: compactSnapshot,
    summary: {
      itemCount: quotation.items.length,
      items: quotation.items.map((it) => ({
        description: it.description,
        quantity: it.quantity,
        unit: it.unit,
        unitPrice: it.unitPrice,
        discountPercent: it.discountPercent,
        amount: it.amount,
      })),
      paymentDueDate: quotation.paymentDueDate || '',
      cancellationNoticeDate: quotation.cancellationNoticeDate || '',
      specialRemarks: quotation.specialRemarks || '',
    },
    createdAt: quotation.createdAt || nowIso,
    updatedAt: quotation.updatedAt || nowIso,
  };
}

export async function syncBookingQuotationToServerApi(
  quotation: Quotation,
  record?: BookingQuotationRecord | null
): Promise<void> {
  if (typeof fetch === 'undefined') return;
  try {
    await fetch('/api/booking-quotations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quotation,
        record: record || buildBookingQuotationRecord(quotation),
      }),
    });
  } catch (err) {
    console.warn('Server API sync notice (non-blocking):', err);
  }
}

/**
 * Strips undefined values to ensure Firestore compatibility.
 * Firestore throws errors if any property is undefined.
 */
export function sanitizeForFirestore<T>(data: T): T {
  return JSON.parse(JSON.stringify(data));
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
  const colRef = collection(db, QUOTATIONS_COLLECTION);

  const unsubscribe = onSnapshot(
    colRef,
    (snapshot) => {
      // Convert snapshot documents to Quotation array
      const items: Quotation[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Quotation;
        if (data && data.id) {
          items.push(data);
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
      console.warn('Firestore onSnapshot notice:', error?.message || error);
      if (onError) {
        onError(error);
      }
    }
  );

  return unsubscribe;
}

/**
 * Compresses an image data URL to ensure it stays well under Firestore's 1MB document limit.
 */
function compressImageDataUrl(dataUrl?: string, maxWidth = 180, quality = 0.45): Promise<string | undefined> {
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
    compressImageDataUrl(quotation.signatures?.receivedBy?.signatureUrl, 160, 0.4),
    compressImageDataUrl(quotation.signatures?.preparedBy?.signatureUrl, 160, 0.4),
    compressImageDataUrl(quotation.signatures?.approvedBy?.signatureUrl, 160, 0.4),
    compressImageDataUrl(quotation.signatures?.authorizedSignature?.signatureUrl, 160, 0.4),
  ]);

  let additionalSignatures = quotation.signatures?.additionalSignatures;
  if (additionalSignatures && additionalSignatures.length > 0) {
    additionalSignatures = await Promise.all(
      additionalSignatures.map(async (sig) => ({
        ...sig,
        signatureUrl: await compressImageDataUrl(sig.signatureUrl, 160, 0.4),
      }))
    );
  }

  let statusLogs = quotation.statusLogs;
  if (statusLogs && statusLogs.length > 0) {
    statusLogs = await Promise.all(
      statusLogs.map(async (log) => {
        if (!log.attachments || log.attachments.length === 0) return log;
        const compressedAttachments = await Promise.all(
          log.attachments.map(async (att) => ({
            ...att,
            url: att.type === 'file' ? (await compressImageDataUrl(att.url, 200, 0.4)) || att.url : att.url,
          }))
        );
        return { ...log, attachments: compressedAttachments };
      })
    );
  }

  const effectiveBookingKey =
    quotation.bookingId?.trim() || quotation.confirmationNumber?.trim();
  const links = buildQuotationLinks(
    quotation.id,
    effectiveBookingKey,
    quotation.quoteNumber,
    quotation.issueDate
  );
  const totalAmount = quotation.items.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  const nowIso = new Date().toISOString();
  const issuedAt = quotation.issuedAt || nowIso;

  let updatedQuotation: Quotation = {
    ...quotation,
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
    fileUrl: links.fileUrl,
    pdfUrl: links.pdfUrl,
    fileName: links.fileName,
    viewUrl: links.viewUrl,
    printUrl: links.printUrl,
    issuedAt,
    totalAmount,
    updatedAt: nowIso,
  };

  let sanitized = sanitizeForFirestore(updatedQuotation);
  let serialized = JSON.stringify(sanitized);

  // Hard limit guard: Firestore 1MB limit. If still > 900KB, remove paymentSlip image and heavy signature urls
  if (serialized.length > 900 * 1024) {
    if (updatedQuotation.paymentSlip?.imageUrl) {
      updatedQuotation.paymentSlip.imageUrl = undefined;
    }
    if (updatedQuotation.signatures?.authorizedSignature?.signatureUrl) {
      updatedQuotation.signatures.authorizedSignature.signatureUrl = undefined;
    }
    if (updatedQuotation.logoUrl) {
      updatedQuotation.logoUrl = undefined;
    }
    sanitized = sanitizeForFirestore(updatedQuotation);
    serialized = JSON.stringify(sanitized);
  }

  const parsedPayload = JSON.parse(serialized) as Quotation;

  // Always update local fallback cache so changes persist even in local/preset mode
  const cached = loadQuotationsLocalCache();
  const existsInCache = cached.some((q) => q.id === parsedPayload.id);
  const nextCache = existsInCache
    ? cached.map((q) => (q.id === parsedPayload.id ? parsedPayload : q))
    : [parsedPayload, ...cached];
  saveQuotationsLocalCache(nextCache);

  const docPath = `${QUOTATIONS_COLLECTION}/${quotation.id}`;
  if (auth.currentUser) {
    try {
      await setDoc(doc(db, QUOTATIONS_COLLECTION, quotation.id), parsedPayload, { merge: true });
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  // Build booking-linked record & sync to localStorage, Firestore bookingQuotations, and server API
  const bookingRecord = buildBookingQuotationRecord(parsedPayload);
  if (bookingRecord) {
    saveBookingQuotationToLocalStorage(bookingRecord);

    if (auth.currentUser) {
      let sanitizedRecord = sanitizeForFirestore(bookingRecord);
      if (JSON.stringify(sanitizedRecord).length > 850 * 1024) {
        sanitizedRecord = sanitizeForFirestore({
          ...bookingRecord,
          quotationData: undefined,
        });
      }

      const keysToWrite = Array.from(
        new Set(
          [bookingRecord.bookingId, bookingRecord.confirmationNumber]
            .filter((v): v is string => Boolean(v && v.trim()))
            .map((v) => sanitizeDocId(v))
        )
      );

      for (const keyId of keysToWrite) {
        const bookingPath = `${BOOKING_QUOTATIONS_COLLECTION}/${keyId}`;
        try {
          await setDoc(doc(db, BOOKING_QUOTATIONS_COLLECTION, keyId), sanitizedRecord, {
            merge: true,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, bookingPath);
        }
      }
    }
  }

  // Sync to Express Server API (wait quietly so immediate redirects/API reads see fresh data)
  await syncBookingQuotationToServerApi(parsedPayload, bookingRecord);
}

/**
 * Fetch a single quotation by quotation ID from Firestore or server API fallback.
 */
export async function fetchQuotationById(id: string): Promise<Quotation | null> {
  if (!id || !id.trim()) return null;
  const cleanId = id.trim();
  try {
    const snap = await getDoc(doc(db, QUOTATIONS_COLLECTION, sanitizeDocId(cleanId)));
    if (snap.exists()) {
      return snap.data() as Quotation;
    }
  } catch (err) {
    console.warn('Firestore fetchQuotationById notice:', err);
  }

  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(`/api/quotations/${encodeURIComponent(cleanId)}`);
      if (resp.ok) {
        const json = await resp.json();
        if (json?.quotation) return json.quotation as Quotation;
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
  try {
    const bookingSnap = await getDoc(
      doc(db, BOOKING_QUOTATIONS_COLLECTION, sanitizeDocId(key))
    );
    if (bookingSnap.exists()) {
      const record = bookingSnap.data() as BookingQuotationRecord;
      if (record.quotationId) {
        const quote = await fetchQuotationById(record.quotationId);
        if (quote) return { quotation: quote, record };
      }
      return { quotation: null, record };
    }
  } catch (err) {
    console.warn('Firestore bookingQuotations lookup notice:', err);
  }

  // 2. Query quotations collection by bookingId
  try {
    const qByBooking = query(
      collection(db, QUOTATIONS_COLLECTION),
      where('bookingId', '==', key),
      limit(1)
    );
    const snapByBooking = await getDocs(qByBooking);
    if (!snapByBooking.empty) {
      const quote = snapByBooking.docs[0].data() as Quotation;
      return { quotation: quote, record: buildBookingQuotationRecord(quote) };
    }

    // 3. Query quotations collection by confirmationNumber
    const qByConfirm = query(
      collection(db, QUOTATIONS_COLLECTION),
      where('confirmationNumber', '==', key),
      limit(1)
    );
    const snapByConfirm = await getDocs(qByConfirm);
    if (!snapByConfirm.empty) {
      const quote = snapByConfirm.docs[0].data() as Quotation;
      return { quotation: quote, record: buildBookingQuotationRecord(quote) };
    }
  } catch (err) {
    console.warn('Firestore query by bookingId notice:', err);
  }

  // 4. Server API fallback
  if (typeof fetch !== 'undefined') {
    try {
      const resp = await fetch(`/api/booking-quotations/${encodeURIComponent(key)}`);
      if (resp.ok) {
        const json = await resp.json();
        return {
          quotation: (json?.quotation as Quotation) || (json?.quotationData as Quotation) || null,
          record: (json?.record as BookingQuotationRecord) || null,
        };
      }
    } catch {
      // ignore API fallback error
    }
  }

  // 5. localStorage fallback
  const localRec = loadBookingQuotationFromLocalStorage(key);
  if (localRec) {
    return {
      quotation: localRec.quotationData || null,
      record: localRec,
    };
  }

  return { quotation: null, record: null };
}

/**
 * Delete a quotation directly from Firebase Cloud Firestore (and clean up booking link).
 * Automatically removes the document across all devices in real-time via onSnapshot.
 */
export async function deleteQuotationFromFirestore(
  id: string,
  bookingId?: string,
  confirmationNumber?: string
): Promise<void> {
  const cached = loadQuotationsLocalCache();
  saveQuotationsLocalCache(cached.filter((q) => q.id !== id));

  const docPath = `${QUOTATIONS_COLLECTION}/${id}`;
  if (auth.currentUser) {
    try {
      await deleteDoc(doc(db, QUOTATIONS_COLLECTION, id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }

    const keysToClean = Array.from(
      new Set(
        [bookingId, confirmationNumber]
          .filter((v): v is string => Boolean(v && v.trim()))
          .map((v) => sanitizeDocId(v))
      )
    );

    for (const keyId of keysToClean) {
      try {
        const bookingRef = doc(db, BOOKING_QUOTATIONS_COLLECTION, keyId);
        const snap = await getDoc(bookingRef);
        if (snap.exists() && snap.data()?.quotationId === id) {
          await deleteDoc(bookingRef);
        }
      } catch (err) {
        console.warn('Booking link cleanup notice:', err);
      }
    }
  }

  deleteBookingQuotationFromLocalStorage(id, bookingId, confirmationNumber);

  if (typeof fetch !== 'undefined') {
    fetch(`/api/quotations/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
  }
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
  const updatedQuote: Quotation = {
    ...quotation,
    status: newStatus,
    statusLogs: [
      ...quotation.statusLogs,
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
  const updatedQuote: Quotation = {
    ...quotation,
    paymentSlip: slip,
    status: 'PAID',
    statusLogs: [
      ...quotation.statusLogs,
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
  saveQuotationsLocalCache([]);
  if (!auth.currentUser) return;

  const snapshot = await getDocs(collection(db, QUOTATIONS_COLLECTION));
  if (snapshot.empty) return;

  const batch = writeBatch(db);
  snapshot.forEach((d) => {
    batch.delete(d.ref);
  });
  await batch.commit();
}

/**
 * Restores initial demo quotations directly to Firebase Cloud Firestore.
 */
export async function restoreDemoQuotationsToFirestore(): Promise<void> {
  saveQuotationsLocalCache([...INITIAL_QUOTATIONS]);
  if (!auth.currentUser) return;

  const batch = writeBatch(db);
  for (const q of INITIAL_QUOTATIONS) {
    const docRef = doc(db, QUOTATIONS_COLLECTION, q.id);
    batch.set(docRef, sanitizeForFirestore(q));
  }
  await batch.commit();
}

/**
 * Scans browser LocalStorage for any existing quotations saved previously.
 * Allows users to migrate their local browser quotations to Firebase Cloud Firestore.
 */
export function scanLocalStorageQuotations(): Quotation[] {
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

  return found;
}

/**
 * Uploads a list of quotations to Firebase Cloud Firestore in batches.
 * Seamlessly merges/writes each quotation to Firestore.
 */
export async function batchUploadQuotationsToFirestore(items: Quotation[]): Promise<number> {
  if (!items || items.length === 0) return 0;

  // Firestore allows up to 500 writes per batch
  const batchSize = 400;
  let count = 0;

  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const batch = writeBatch(db);
    for (const q of chunk) {
      const docRef = doc(db, QUOTATIONS_COLLECTION, q.id);
      batch.set(
        docRef,
        sanitizeForFirestore({
          ...q,
          updatedAt: q.updatedAt || new Date().toISOString(),
        }),
        { merge: true }
      );
    }
    await batch.commit();
    count += chunk.length;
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

