import React, { useState, useEffect, useRef } from 'react';
import { Quotation } from '../types';
import { QuotationDocument } from './QuotationDocument';
import { AnnexDocument } from './AnnexDocument';
import { ScaledDocumentFrame } from './ScaledDocumentFrame';
import {
  findQuotationAcrossAllSources,
  reconcileDeletedQuotationsOnServerApi,
  deleteQuotationDocOnlyIfAuthenticated,
} from '../services/quotationFirestore';
import {
  BookingPrefillParams,
  QuotationLookupCriteria,
  buildCompactQuotationSearch,
  buildSearchParamsWithHash,
  sanitizeShortQuotationUrl,
  appendQuotationInfoToCallbackUrl,
  pickBestMatchingQuotation,
  extractAttachedQuotationFromLocation,
  scoreQuotationMatch,
  isRealQuotationNumberToken,
  mergeBookingPrefillParams,
  doesBookingPrefillMatchCriteria,
  hasSyncableBookingContent,
  buildFallbackQuotationFromPrefill,
  loadPendingBookingPrefillFromLocalStorage,
  createCompactQuotationSnapshot,
  deleteQuotationRecordsLocallyByCriteria,
  notifyBookingQuotationDeleted,
  recordPersistedTombstones,
} from '../utils/bookingParams';
import {
  addReusableQuotationNumber,
  isValidReusableQuoteNumber,
} from '../utils/numberGenerator';
import { sanitizeQuotationFoodItems, computeItemsTotalAmount } from '../utils/foodDeduplication';
import {
  generateAndDownloadPDF,
  PDFPageSelection,
  buildQuotationPdfBaseName,
  resolveQuotationUsageDate,
} from '../utils/pdfExport';
import {
  getVersionedDriveUrl,
  appendCacheBuster,
  resolveVersionTimestampMs,
} from '../utils/driveQuotationUpload';
import {
  Printer,
  Download,
  Copy,
  Check,
  Edit2,
  ArrowLeft,
  Loader2,
  FileText,
  BookmarkCheck,
  ExternalLink,
  Plus,
  Link2,
} from 'lucide-react';

interface PublicQuotationViewerProps {
  quotations: Quotation[];
  bookingId?: string;
  bookingCode?: string;
  confirmationNumber?: string;
  quotationNumber?: string;
  customerCode?: string;
  quoteId?: string;
  prefillParams?: BookingPrefillParams;
  attachedQuotation?: Quotation | null;
  callbackUrl?: string;
  apiUrl?: string;
  authLoading?: boolean;
  authUid?: string;
  onOpenInApp: (quotation: Quotation) => void;
  onCreateFromBooking?: () => void;
  onBackHome: () => void;
}

export const PublicQuotationViewer: React.FC<PublicQuotationViewerProps> = ({
  quotations,
  bookingId,
  bookingCode,
  confirmationNumber,
  quotationNumber,
  customerCode,
  quoteId,
  prefillParams,
  attachedQuotation,
  callbackUrl,
  apiUrl,
  authLoading = false,
  authUid,
  onOpenInApp,
  onCreateFromBooking,
  onBackHome,
}) => {
  const [resolvedQuotation, setResolvedQuotation] = useState<Quotation | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [activePage, setActivePage] = useState<'quotation' | 'annex' | 'both'>('both');
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [pdfError, setPdfError] = useState<string>('');
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [resolvedFromPersistentSource, setResolvedFromPersistentSource] = useState<boolean>(false);
  const [isCancelledOrDeletedBooking, setIsCancelledOrDeletedBooking] = useState<boolean>(false);
  const hasTriggeredAutoPdfRef = useRef<boolean>(false);
  const quotationsRef = useRef<Quotation[]>(quotations);
  quotationsRef.current = quotations;

  const urlParamsState = (() => {
    if (typeof window === 'undefined') {
      return { shouldAutoDownloadPdf: false, urlCacheBuster: '', hasLocalSession: false };
    }
    const sp = buildSearchParamsWithHash(
      window.location.search,
      window.location.hash,
      window.location.pathname
    );
    const fmt = (sp.get('format') || '').toLowerCase();
    const dl = (sp.get('download') || '').toLowerCase();
    const act = (sp.get('action') || '').toLowerCase();
    const vParam = (sp.get('v') || '').trim();
    let hasLocalSession = false;
    try {
      hasLocalSession = Boolean(localStorage.getItem('kx_active_user_session'));
    } catch {
      hasLocalSession = false;
    }
    return {
      shouldAutoDownloadPdf:
        fmt === 'pdf' || dl === 'pdf' || dl === '1' || dl === 'true' || act === 'download',
      urlCacheBuster: vParam,
      hasLocalSession,
    };
  })();
  const { shouldAutoDownloadPdf, urlCacheBuster, hasLocalSession } = urlParamsState;

  // Resolve quotation strictly across remote Cloud Firestore & Server API first,
  // then reconcile with live in-memory state; never fabricate from URL prefill params
  // and never return another booking's document.
  useEffect(() => {
    if (authLoading && hasLocalSession) {
      return;
    }
    let cancelled = false;
    hasTriggeredAutoPdfRef.current = false;

    const rawQuoteNum = quotationNumber?.trim() || prefillParams?.quoteNumber?.trim() || undefined;
    const criteria: QuotationLookupCriteria = {
      quoteId: quoteId?.trim() || prefillParams?.viewQuoteId?.trim() || undefined,
      bookingId: bookingId?.trim() || prefillParams?.bookingId?.trim() || undefined,
      bookingCode: bookingCode?.trim() || prefillParams?.bookingCode?.trim() || undefined,
      confirmationNumber:
        confirmationNumber?.trim() || prefillParams?.confirmationNumber?.trim() || undefined,
      quotationNumber:
        rawQuoteNum && isRealQuotationNumberToken(rawQuoteNum) ? rawQuoteNum : undefined,
      customerCode: customerCode?.trim() || prefillParams?.customerCode?.trim() || undefined,
    };

    const hasPrimaryCriteria = Boolean(
      criteria.quoteId ||
        criteria.bookingId ||
        criteria.bookingCode ||
        criteria.confirmationNumber ||
        criteria.quotationNumber
    );

    const effectiveApiUrl = apiUrl?.trim() || prefillParams?.apiUrl?.trim() || undefined;

    const normalizeResolved = (q: Quotation): Quotation => {
      const cleaned = sanitizeQuotationFoodItems(q);
      return {
        ...cleaned,
        totalAmount: computeItemsTotalAmount(cleaned.items || []),
      };
    };

    const resolveSyncedBookingFallback = (
      apiPrefill?: BookingPrefillParams | null
    ): Quotation | null => {
      const urlPrefillValid =
        prefillParams && (!hasPrimaryCriteria || doesBookingPrefillMatchCriteria(prefillParams, criteria))
          ? prefillParams
          : null;
      const apiPrefillValid =
        apiPrefill && (!hasPrimaryCriteria || doesBookingPrefillMatchCriteria(apiPrefill, criteria))
          ? apiPrefill
          : null;

      const localPendingRaw = hasPrimaryCriteria
        ? loadPendingBookingPrefillFromLocalStorage(
            criteria.bookingId ||
              criteria.bookingCode ||
              criteria.confirmationNumber ||
              criteria.quotationNumber
          )
        : null;
      const localPendingValid =
        localPendingRaw && (!hasPrimaryCriteria || doesBookingPrefillMatchCriteria(localPendingRaw, criteria))
          ? localPendingRaw
          : null;

      let combined: BookingPrefillParams | null = apiPrefillValid || urlPrefillValid || localPendingValid || null;
      if (apiPrefillValid && urlPrefillValid) {
        combined = mergeBookingPrefillParams(apiPrefillValid, urlPrefillValid);
      }
      if (combined && localPendingValid) {
        combined = mergeBookingPrefillParams(combined, localPendingValid);
      }

      if (!combined || !hasSyncableBookingContent(combined)) {
        return null;
      }

      const enriched: BookingPrefillParams = {
        ...combined,
        bookingId: combined.bookingId || criteria.bookingId,
        bookingCode: combined.bookingCode || criteria.bookingCode,
        confirmationNumber: combined.confirmationNumber || criteria.confirmationNumber,
        quoteNumber: combined.quoteNumber || criteria.quotationNumber,
        viewQuoteId: combined.viewQuoteId || criteria.quoteId,
      };

      const built = buildFallbackQuotationFromPrefill(enriched);
      if (!built) return null;
      if (hasPrimaryCriteria && scoreQuotationMatch(built, criteria) <= 0) {
        return null;
      }
      return built;
    };

    const criteriaKey = JSON.stringify({
      bookingId: criteria.bookingId || '',
      bookingCode: criteria.bookingCode || '',
      confirmationNumber: criteria.confirmationNumber || '',
      quotationNumber: criteria.quotationNumber || '',
      customerCode: criteria.customerCode || '',
      quoteId: criteria.quoteId || '',
      apiUrl: effectiveApiUrl || '',
      urlCacheBuster,
      authUid: authUid || '',
    });

    const resolveAll = async () => {
      const storageKey = '__kq_viewer_last_criteria__';
      const prevKey =
        typeof window !== 'undefined'
          ? (window as unknown as Record<string, string>)[storageKey]
          : undefined;
      const isSameCriteria = prevKey === criteriaKey;
      if (typeof window !== 'undefined') {
        (window as unknown as Record<string, string>)[storageKey] = criteriaKey;
      }

      if (!isSameCriteria) {
        setIsLoading(true);
        setResolvedQuotation(null);
        setResolvedFromPersistentSource(false);
        setIsCancelledOrDeletedBooking(false);
      }

      try {
        // 1. Query Cloud Firestore, Express Server API, and external apiUrl (with strict match check)
        const remote =
          hasPrimaryCriteria || effectiveApiUrl
            ? await findQuotationAcrossAllSources(criteria, {
                apiUrl: effectiveApiUrl,
                prefillParams,
                forceRefresh: Boolean(urlCacheBuster || authUid),
                authUid,
              })
            : { quotation: null, record: null, syncedPrefill: null, bookingCancelledOrDeleted: null };

        if (remote.bookingCancelledOrDeleted) {
          const notif = remote.bookingCancelledOrDeleted;
          const cleanup = deleteQuotationRecordsLocallyByCriteria(notif, []);
          const freedCandidates = [
            notif.quotationNumber,
            ...cleanup.removedQuotations.map((q) => q.quoteNumber),
            ...cleanup.removedRecords.map((r) => r.quotationNumber || r.quoteNumber),
          ].filter((n): n is string => Boolean(n && isValidReusableQuoteNumber(n)));
          const freedUnique: string[] = [];
          for (const qNo of freedCandidates) {
            if (
              addReusableQuotationNumber({
                quoteNumber: qNo,
                sourceBookingId: notif.bookingId || criteria.bookingId,
                sourceBookingCode: notif.bookingCode || criteria.bookingCode,
                sourceConfirmNo: notif.confirmationNumber || criteria.confirmationNumber,
                customerName: notif.customerName,
                jobTitle: notif.jobTitle,
                reason: 'booking_cancelled',
              })
            ) {
              freedUnique.push(qNo);
            }
          }
          const tombstonePayload = {
            quotationId: notif.quotationId || criteria.quoteId,
            bookingId: notif.bookingId || criteria.bookingId,
            bookingCode: notif.bookingCode || criteria.bookingCode,
            confirmationNumber: notif.confirmationNumber || criteria.confirmationNumber,
            quotationNumber: freedUnique[0] || notif.quotationNumber || criteria.quotationNumber,
            customerName: notif.customerName,
            jobTitle: notif.jobTitle,
            reason: notif.reason || ('booking_cancelled' as const),
            deletedAt: Date.now(),
          };
          recordPersistedTombstones([tombstonePayload]);
          void reconcileDeletedQuotationsOnServerApi([tombstonePayload]);
          if (authUid) {
            const docIdsToClean = new Set<string>(
              [
                notif.quotationId,
                criteria.quoteId,
                ...cleanup.removedQuotations.map((q) => q.id),
                ...cleanup.removedRecords.map((r) => r.quotationId),
              ].filter((id): id is string => Boolean(id && id.trim() && !id.startsWith('url-') && !id.startsWith('rec-')))
            );
            for (const docId of docIdsToClean) {
              void deleteQuotationDocOnlyIfAuthenticated(docId);
            }
          }
          notifyBookingQuotationDeleted({
            quotationId: tombstonePayload.quotationId,
            bookingId: tombstonePayload.bookingId,
            bookingCode: tombstonePayload.bookingCode,
            confirmationNumber: tombstonePayload.confirmationNumber,
            quotationNumber: tombstonePayload.quotationNumber,
            freedQuoteNumbers: freedUnique,
            reason: 'booking_cancelled',
          });
          if (!cancelled) {
            setIsCancelledOrDeletedBooking(true);
            setResolvedFromPersistentSource(false);
            setResolvedQuotation(null);
          }
          return;
        }

        // 2. Also check live authenticated in-memory quotations with strict criteria
        const memMatch = hasPrimaryCriteria
          ? pickBestMatchingQuotation(quotationsRef.current, criteria)
          : null;

        let bestPersistent: Quotation | null = null;
        if (remote.quotation && memMatch) {
          const remoteTime =
            new Date(
              remote.quotation.updatedAt ||
                remote.quotation.issuedAt ||
                remote.quotation.createdAt ||
                0
            ).getTime() || 0;
          const memTime =
            new Date(memMatch.updatedAt || memMatch.issuedAt || memMatch.createdAt || 0).getTime() ||
            0;
          bestPersistent = memTime > remoteTime ? memMatch : remote.quotation;
        } else {
          bestPersistent = remote.quotation || memMatch || null;
        }

        if (bestPersistent) {
          if (!cancelled) {
            setResolvedFromPersistentSource(true);
            setResolvedQuotation(normalizeResolved(bestPersistent));
          }
          return;
        }

        // 3. Fallback: attached quotation JSON/Base64 snapshot in URL ONLY if it strictly matches criteria
        const fromUrlSnapshot =
          attachedQuotation ||
          (typeof window !== 'undefined'
            ? extractAttachedQuotationFromLocation(
                window.location.search,
                window.location.hash,
                window.location.pathname
              )
            : null);

        if (fromUrlSnapshot) {
          const snapshotMatches =
            !hasPrimaryCriteria || scoreQuotationMatch(fromUrlSnapshot, criteria) > 0;
          if (snapshotMatches && !cancelled) {
            setResolvedQuotation(normalizeResolved(fromUrlSnapshot));
            return;
          }
        }

        // 4. Fallback: render from booking-synced data (from apiUrl or URL parameters) ONLY for the matching booking
        const syncedFallback = resolveSyncedBookingFallback(remote.syncedPrefill);
        if (syncedFallback && !cancelled) {
          setResolvedQuotation(normalizeResolved(syncedFallback));
          return;
        }

        if (!cancelled) {
          setResolvedQuotation(null);
        }
      } catch (err) {
        console.warn('Error resolving public quotation view:', err);
        if (!cancelled) {
          const safeAttached =
            attachedQuotation &&
            (!hasPrimaryCriteria || scoreQuotationMatch(attachedQuotation, criteria) > 0)
              ? normalizeResolved(attachedQuotation)
              : null;
          const safeSynced = safeAttached || resolveSyncedBookingFallback(null);
          setResolvedQuotation(safeSynced ? normalizeResolved(safeSynced) : null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    resolveAll();

    return () => {
      cancelled = true;
    };
  }, [
    bookingId,
    bookingCode,
    confirmationNumber,
    quotationNumber,
    customerCode,
    quoteId,
    prefillParams,
    attachedQuotation,
    apiUrl,
    authLoading,
    authUid,
    hasLocalSession,
    urlCacheBuster,
  ]);

  // Reconcile live in-memory quotation updates without re-firing remote API/Firestore lookups
  useEffect(() => {
    const rawQuoteNum = quotationNumber?.trim() || prefillParams?.quoteNumber?.trim() || undefined;
    const criteria: QuotationLookupCriteria = {
      quoteId: quoteId?.trim() || prefillParams?.viewQuoteId?.trim() || undefined,
      bookingId: bookingId?.trim() || prefillParams?.bookingId?.trim() || undefined,
      bookingCode: bookingCode?.trim() || prefillParams?.bookingCode?.trim() || undefined,
      confirmationNumber:
        confirmationNumber?.trim() || prefillParams?.confirmationNumber?.trim() || undefined,
      quotationNumber:
        rawQuoteNum && isRealQuotationNumberToken(rawQuoteNum) ? rawQuoteNum : undefined,
      customerCode: customerCode?.trim() || prefillParams?.customerCode?.trim() || undefined,
    };
    const hasPrimary = Boolean(
      criteria.quoteId ||
        criteria.bookingId ||
        criteria.bookingCode ||
        criteria.confirmationNumber ||
        criteria.quotationNumber
    );
    if (isCancelledOrDeletedBooking || !hasPrimary || quotations.length === 0) return;

    const memMatch = pickBestMatchingQuotation(quotations, criteria);
    if (!memMatch) return;

    setResolvedQuotation((prev) => {
      const memTime = new Date(memMatch.updatedAt || memMatch.issuedAt || memMatch.createdAt || 0).getTime() || 0;
      const prevTime = prev ? new Date(prev.updatedAt || prev.issuedAt || prev.createdAt || 0).getTime() || 0 : -1;
      if (!prev || memTime > prevTime) {
        const cleaned = sanitizeQuotationFoodItems(memMatch);
        return {
          ...cleaned,
          totalAmount: computeItemsTotalAmount(cleaned.items || []),
        };
      }
      return prev;
    });
    setResolvedFromPersistentSource(true);
  }, [quotations, bookingId, bookingCode, confirmationNumber, quotationNumber, customerCode, quoteId, prefillParams, isCancelledOrDeletedBooking]);

  const shortDocumentUrl = resolvedQuotation
    ? sanitizeShortQuotationUrl(resolvedQuotation.documentUrl, {
        id: resolvedQuotation.id,
        bookingId: resolvedQuotation.bookingId || bookingId,
        bookingCode: resolvedQuotation.bookingCode || bookingCode,
        confirmationNumber: resolvedQuotation.confirmationNumber || confirmationNumber,
        quoteNumber: resolvedQuotation.quoteNumber || quotationNumber,
      })
    : '';
  const versionedShortDocumentUrl = resolvedQuotation
    ? appendCacheBuster(
        shortDocumentUrl,
        resolvedQuotation.updatedAt ||
          resolvedQuotation.fileUpdatedAt ||
          resolvedQuotation.issuedAt
      ) || shortDocumentUrl
    : '';
  const drivePdfUrl = resolvedQuotation ? getVersionedDriveUrl(resolvedQuotation) : undefined;

  const resolvedPublicUsageDate = resolvedQuotation
    ? resolveQuotationUsageDate(resolvedQuotation)
    : '';

  useEffect(() => {
    if (!resolvedQuotation || typeof document === 'undefined') return;
    const prevTitle = document.title;
    document.title = buildQuotationPdfBaseName(
      resolvedQuotation.quoteNumber || 'Quotation',
      activePage,
      resolvedPublicUsageDate,
      resolvedQuotation.issueDate
    );
    return () => {
      document.title = prevTitle;
    };
  }, [resolvedQuotation?.quoteNumber, resolvedQuotation?.issueDate, resolvedPublicUsageDate, activePage]);

  // Clean bloated query parameters from browser URL once persistent quotation data is loaded
  useEffect(() => {
    if (!resolvedQuotation || !resolvedFromPersistentSource || typeof window === 'undefined') {
      return;
    }
    const currentSearch = window.location.search || '';
    const hasBloatedParams =
      currentSearch.length > 90 ||
      /(?:^|[?&])(items|lineItems|foodItems|cateringItems|data|payload|quotationData|bookingData|snapshot|customerName|customerAddress|foodDetails|cateringFormulaNote|notes)=/i.test(
        currentSearch
      );
    if (!hasBloatedParams && !window.location.hash) return;

    try {
      const compactSearch = buildCompactQuotationSearch({
        id: resolvedQuotation.id,
        bookingId: resolvedQuotation.bookingId || bookingId,
        bookingCode: resolvedQuotation.bookingCode || bookingCode,
        confirmationNumber: resolvedQuotation.confirmationNumber || confirmationNumber,
        quoteNumber: resolvedQuotation.quoteNumber || quotationNumber,
        formatPdf: shouldAutoDownloadPdf,
      });
      if (compactSearch && compactSearch !== currentSearch) {
        window.history.replaceState({}, '', `${window.location.pathname}${compactSearch}`);
      }
    } catch {
      // ignore history errors
    }
  }, [
    resolvedQuotation,
    resolvedFromPersistentSource,
    bookingId,
    bookingCode,
    confirmationNumber,
    quotationNumber,
    shouldAutoDownloadPdf,
  ]);

  const handleCopyDocumentLink = async () => {
    const linkToCopy =
      versionedShortDocumentUrl ||
      shortDocumentUrl ||
      (typeof window !== 'undefined' ? window.location.href : '');
    if (!linkToCopy) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(linkToCopy);
      } else {
        const ta = document.createElement('textarea');
        ta.value = linkToCopy;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadPDF = async () => {
    if (!resolvedQuotation) return;
    setIsGeneratingPdf(true);
    setPdfError('');
    try {
      const selection: PDFPageSelection = activePage;
      await generateAndDownloadPDF({
        selection,
        quoteNumber: resolvedQuotation.quoteNumber,
        customerName: resolvedQuotation.customer.name,
        issueDate: resolvedQuotation.issueDate,
        eventDate: resolvedQuotation.eventDate,
        usageDate: resolvedQuotation.usageDate,
        items: resolvedQuotation.items,
      });
    } catch (err) {
      console.error('Public PDF generation error:', err);
      setPdfError('ไม่สามารถสร้างไฟล์ PDF ได้โดยตรงบนเบราว์เซอร์นี้ กรุณากดปุ่ม "พิมพ์" แล้วเลือกบันทึกเป็น PDF');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Auto-download / open PDF when opened directly via pdfUrl (?format=pdf)
  useEffect(() => {
    if (!shouldAutoDownloadPdf || isLoading || !resolvedQuotation || hasTriggeredAutoPdfRef.current) {
      return;
    }
    hasTriggeredAutoPdfRef.current = true;
    if (drivePdfUrl) {
      window.location.replace(drivePdfUrl);
      return;
    }
    let cancelled = false;

    const runAutoPdf = async () => {
      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
      } catch {
        // ignore font wait errors
      }
      setTimeout(() => {
        if (!cancelled) {
          handleDownloadPDF();
        }
      }, 350);
    };

    runAutoPdf();

    return () => {
      cancelled = true;
    };
  }, [shouldAutoDownloadPdf, isLoading, resolvedQuotation, drivePdfUrl]);

  const isInIframe = () => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  };

  const getPrintUrl = () => {
    if (!resolvedQuotation) return '#';
    const sp = new URLSearchParams();
    sp.set('print', resolvedQuotation.id);
    sp.set('page', activePage);
    const bId = resolvedQuotation.bookingId || bookingId;
    const bCode = resolvedQuotation.bookingCode || bookingCode;
    const cNo = resolvedQuotation.confirmationNumber || confirmationNumber;
    const qNo = resolvedQuotation.quoteNumber || quotationNumber;
    if (bId) sp.set('bookingId', bId);
    if (bCode) sp.set('bookingCode', bCode);
    if (cNo) sp.set('confirmationNumber', cNo);
    if (qNo && isRealQuotationNumberToken(qNo)) sp.set('quotationNumber', qNo);
    if (apiUrl) sp.set('apiUrl', apiUrl);
    const verTs = resolveVersionTimestampMs(
      resolvedQuotation.updatedAt ||
        resolvedQuotation.fileUpdatedAt ||
        resolvedQuotation.issuedAt
    );
    if (verTs) sp.set('v', verTs);
    return `${window.location.origin}${window.location.pathname}?${sp.toString()}`;
  };

  const handlePrintClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (!resolvedQuotation) return;
    try {
      const compactSnapshot = JSON.stringify(createCompactQuotationSnapshot(resolvedQuotation));
      localStorage.setItem('print_quotation_data', compactSnapshot);
      sessionStorage.setItem('print_quotation_data', compactSnapshot);
    } catch {
      // ignore storage errors
    }
    if (!isInIframe()) {
      e.preventDefault();
      try {
        window.focus();
        window.print();
      } catch {
        // fallback to href target="_blank"
      }
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#ffffff] flex items-center justify-center text-[#000000] p-4">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-3 border-[#e16236] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-[#31393b] font-medium">
            กำลังเปิดเอกสารใบเสนอราคา...
          </p>
          {(bookingId || bookingCode || confirmationNumber || quotationNumber || quoteId) && (
            <p className="text-xs font-mono text-[#e16236] font-semibold">
              {bookingId || bookingCode || confirmationNumber || quotationNumber || quoteId}
            </p>
          )}
        </div>
      </div>
    );
  }

  if (!resolvedQuotation) {
    const requestedTags = [
      bookingId ? `Booking ID: ${bookingId}` : null,
      bookingCode ? `Booking Code: ${bookingCode}` : null,
      confirmationNumber ? `Confirm No: ${confirmationNumber}` : null,
      quotationNumber ? `Quotation No: ${quotationNumber}` : null,
      quoteId ? `Quote ID: ${quoteId}` : null,
    ].filter((v): v is string => Boolean(v));

    return (
      <div className="min-h-screen bg-[#f8f9fa] flex items-center justify-center p-4">
        <div className="bg-[#ffffff] rounded-2xl shadow-sm border border-[#999ca3]/40 max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#e16236]/10 border border-[#e16236]/25 text-[#e16236] flex items-center justify-center mx-auto">
            <FileText className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-[#000000]">
              {isCancelledOrDeletedBooking
                ? 'รายการจองนี้ถูกยกเลิกหรือไม่มีอยู่ในระบบแล้ว'
                : 'ยังไม่พบใบเสนอราคาสำหรับรายการนี้'}
            </h2>
            {requestedTags.length > 0 && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
                {requestedTags.map((tag) => (
                  <span
                    key={tag}
                    className="text-xs font-mono text-[#31393b] bg-[#f8f9fa] border border-[#999ca3]/40 px-2.5 py-1 rounded-md inline-block"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            <p className="text-sm text-[#31393b] pt-1 leading-relaxed">
              {isCancelledOrDeletedBooking
                ? 'ใบเสนอราคาที่เชื่อมโยงกับรายการจองนี้ถูกลบออกจากระบบแล้ว และคืนเลขที่ใบเสนอราคาเป็นเลขที่ว่างเรียบร้อย'
                : 'ยังไม่พบใบเสนอราคาที่ตรงกับรหัสการจองนี้ หรือเอกสารยังไม่ได้ถูกบันทึกเชื่อมโยงเข้าระบบ'}
            </p>
          </div>

          <div className="flex flex-col gap-2.5 pt-2">
            {!isCancelledOrDeletedBooking &&
              onCreateFromBooking &&
              (bookingId || bookingCode || confirmationNumber) && (
                <button
                  type="button"
                  onClick={onCreateFromBooking}
                  className="w-full px-4 py-2.5 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-xl text-sm font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>ออกใบเสนอราคาสำหรับรายการจองนี้</span>
                </button>
              )}
            <button
              type="button"
              onClick={onBackHome}
              className="w-full px-4 py-2.5 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span>เข้าสู่ระบบ KX Quotation</span>
            </button>
            {callbackUrl && (
              <a
                href={callbackUrl}
                className="w-full px-4 py-2.5 border border-[#999ca3]/50 hover:bg-[#f8f9fa] text-[#31393b] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 no-underline transition-colors whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                <span>กลับไปหน้าเดิม</span>
              </a>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#e9ecef] flex flex-col items-center print:bg-[#ffffff] print:m-0 print:p-0">
      {/* Top Sticky Bar (mobile & LINE In-App Browser friendly without overlapping document) */}
      <div className="sticky top-0 left-0 right-0 w-full z-50 bg-[#31393b] text-[#ffffff] border-b border-[#999ca3]/25 px-3 sm:px-6 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3.5 no-print">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 rounded-lg text-sm font-medium transition-colors cursor-pointer shrink-0 whitespace-nowrap"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>หน้าหลัก</span>
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-base sm:text-[17px] text-[#ffffff] tabular-nums">
                {resolvedQuotation.quoteNumber}
              </span>
              {(resolvedQuotation.bookingId ||
                resolvedQuotation.bookingCode ||
                resolvedQuotation.confirmationNumber) && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#e16236]/20 text-[#ffffff] border border-[#e16236]/40 font-mono text-[13px] whitespace-nowrap">
                  <BookmarkCheck className="w-3.5 h-3.5 text-[#e16236] shrink-0" />
                  {resolvedQuotation.confirmationNumber ||
                    resolvedQuotation.bookingCode ||
                    resolvedQuotation.bookingId}
                </span>
              )}
            </div>
            <div className="text-[13px] text-[#ffffff]/80 truncate max-w-xs sm:max-w-md mt-0.5">
              {resolvedQuotation.jobTitle} · {resolvedQuotation.customer.name}
            </div>
          </div>
        </div>

        {/* Page Switcher */}
        <div className="bg-[#000000]/25 border border-[#999ca3]/20 p-1 rounded-lg flex flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            onClick={() => setActivePage('quotation')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'quotation'
                ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs'
                : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            หน้า 1
          </button>
          <button
            type="button"
            onClick={() => setActivePage('annex')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'annex'
                ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs'
                : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            หน้า 2
          </button>
          <button
            type="button"
            onClick={() => setActivePage('both')}
            className={`px-3.5 py-1.5 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activePage === 'both'
                ? 'bg-[#ffffff] text-[#000000] font-semibold shadow-xs'
                : 'text-[#ffffff]/80 hover:text-[#ffffff]'
            }`}
          >
            ทั้ง 2 หน้า
          </button>
        </div>

        {/* Actions */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleCopyDocumentLink}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {copiedLink ? (
              <>
                <Check className="w-4 h-4 text-[#e16236] shrink-0" />
                <span>คัดลอกแล้ว</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 shrink-0" />
                <span className="hidden md:inline">คัดลอกลิงก์</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpenInApp(resolvedQuotation)}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Edit2 className="w-4 h-4 shrink-0" />
            <span>แก้ไขเอกสาร</span>
          </button>

          <a
            href={getPrintUrl()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handlePrintClick}
            className="px-4 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] font-bold rounded-lg text-sm flex items-center gap-1.5 shadow-xs transition-all cursor-pointer no-underline whitespace-nowrap"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span>พิมพ์</span>
          </a>

          {drivePdfUrl && (
            <a
              href={drivePdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
              title="เปิดดูไฟล์ PDF บน Google Drive โดยตรง"
            >
              <FileText className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>เปิด PDF (Drive)</span>
            </a>
          )}

          <button
            type="button"
            onClick={handleDownloadPDF}
            disabled={isGeneratingPdf}
            className="px-3.5 py-2 bg-[#ffffff]/10 hover:bg-[#ffffff]/20 border border-[#999ca3]/25 text-[#ffffff] rounded-lg text-sm font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {isGeneratingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#e16236] shrink-0" />
            ) : (
              <Download className="w-4 h-4 shrink-0" />
            )}
            <span>ดาวน์โหลด PDF</span>
          </button>

          {callbackUrl && (
            <a
              href={appendQuotationInfoToCallbackUrl(callbackUrl, resolvedQuotation)}
              className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#000000] rounded-lg text-sm font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
            >
              <ExternalLink className="w-4 h-4 text-[#e16236] shrink-0" />
              <span>กลับไป LINE OA KX</span>
            </a>
          )}
        </div>
      </div>

      {/* Document Pages */}
      <div className="w-full max-w-4xl pt-4 sm:pt-6 pb-16 px-2 sm:px-4 flex flex-col items-center space-y-5 print:p-0 print:m-0 print:max-w-none print:space-y-0">
        {shortDocumentUrl && resolvedFromPersistentSource && (
          <div className="w-full max-w-[820px] bg-[#ffffff] border border-[#999ca3]/40 text-[#000000] rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3.5 shadow-xs no-print">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
              <Link2 className="w-4 h-4 text-[#e16236] shrink-0 mt-0.5 sm:mt-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold text-[#31393b] mb-0.5">
                  ลิงก์ที่เชื่อมกับใบเสนอราคานี้:
                </div>
                <div className="font-mono text-[13px] sm:text-sm text-[#000000] break-all leading-relaxed select-all">
                  {shortDocumentUrl}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
              <button
                type="button"
                onClick={handleCopyDocumentLink}
                className="px-3.5 py-2 bg-[#ffffff] hover:bg-[#f8f9fa] text-[#31393b] border border-[#999ca3]/50 rounded-lg text-[13px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-4 h-4 text-[#e16236]" />
                    <span>คัดลอกแล้ว</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>คัดลอกลิงก์</span>
                  </>
                )}
              </button>
              <a
                href={versionedShortDocumentUrl || shortDocumentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 bg-[#e16236] hover:bg-[#c95128] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
              >
                <ExternalLink className="w-4 h-4" />
                <span>เปิดดูใบเสนอราคา</span>
              </a>
              {drivePdfUrl && (
                <a
                  href={drivePdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 bg-[#31393b] hover:bg-[#000000] text-[#ffffff] rounded-lg text-[13px] font-bold flex items-center gap-1.5 transition-colors no-underline whitespace-nowrap"
                >
                  <FileText className="w-4 h-4" />
                  <span>เปิด PDF (Google Drive)</span>
                </a>
              )}
            </div>
          </div>
        )}

        {pdfError && (
          <div className="w-full max-w-[820px] bg-[#ffffff] border border-[#e16236]/45 text-[#000000] rounded-xl px-4 py-3 text-sm flex items-center justify-between gap-3 no-print shadow-xs">
            <span>{pdfError}</span>
            <button
              type="button"
              onClick={() => setPdfError('')}
              className="text-[#e16236] hover:underline shrink-0 cursor-pointer font-semibold whitespace-nowrap"
            >
              ปิด
            </button>
          </div>
        )}

        {(activePage === 'quotation' || activePage === 'both') && (
          <ScaledDocumentFrame>
            <QuotationDocument
              key={`${resolvedQuotation.id}-${resolvedQuotation.updatedAt || ''}`}
              quotation={resolvedQuotation}
            />
          </ScaledDocumentFrame>
        )}

        {(activePage === 'annex' || activePage === 'both') && (
          <ScaledDocumentFrame>
            <AnnexDocument
              key={`annex-${resolvedQuotation.id}-${resolvedQuotation.updatedAt || ''}`}
              customerName={
                resolvedQuotation.customer.contactPerson || resolvedQuotation.customer.name
              }
              config={{
                ...resolvedQuotation.annexConfig,
                fontFamily:
                  resolvedQuotation.annexConfig?.fontFamily ||
                  resolvedQuotation.layoutSettings?.headerFontFamily ||
                  'Trirong',
                fontSize: resolvedQuotation.annexConfig?.fontSize || 12,
                logoUrl:
                  resolvedQuotation.annexConfig?.logoUrl || resolvedQuotation.logoUrl,
                companyName: resolvedQuotation.annexConfig?.companyName,
              }}
              language={resolvedQuotation.language}
            />
          </ScaledDocumentFrame>
        )}
      </div>

      {/* Off-Screen Container for PDF Generation */}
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
        <div id="export-page-quotation" className="bg-white">
          <QuotationDocument
            id=""
            key={`export-${resolvedQuotation.id}-${resolvedQuotation.updatedAt || ''}`}
            quotation={resolvedQuotation}
          />
        </div>
        <div id="export-page-annex" className="bg-white">
          <AnnexDocument
            id=""
            key={`export-annex-${resolvedQuotation.id}-${resolvedQuotation.updatedAt || ''}`}
            customerName={
              resolvedQuotation.customer.contactPerson || resolvedQuotation.customer.name
            }
            config={{
              ...resolvedQuotation.annexConfig,
              fontFamily:
                resolvedQuotation.annexConfig?.fontFamily ||
                resolvedQuotation.layoutSettings?.headerFontFamily ||
                'Trirong',
              fontSize: resolvedQuotation.annexConfig?.fontSize || 12,
              logoUrl:
                resolvedQuotation.annexConfig?.logoUrl || resolvedQuotation.logoUrl,
              companyName: resolvedQuotation.annexConfig?.companyName,
            }}
            language={resolvedQuotation.language}
          />
        </div>
      </div>
    </div>
  );
};
