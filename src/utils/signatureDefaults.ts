import { doc, getDoc, setDoc } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { AdditionalSignatureItem, DEFAULT_LAYOUT_SETTINGS, SignatureConfig } from '../types';
import {
  DEFAULT_PRESET_PREPARED_BY,
  PREPARED_BY_PRESETS_STORAGE_KEY,
  PREPARED_BY_REMOVED_STORAGE_KEY,
  PRESET_APPROVED_BY,
  PRESET_AUTHORIZED,
  STAFF_SIGNATURES_STORAGE_KEY,
  SignerPreset,
  loadPreparedByPresets,
  loadRemovedPreparedByNames,
  normalizeSignerBase,
} from './signerPresets';
import { compactSignatureDataUrl } from './signatureProcessor';

export const SIGNATURES_STORAGE_KEY = 'kx_quotation_default_signatures_v1';
export const HEADER_BRANDING_STORAGE_KEY = 'kx_quotation_header_branding_v1';
export const SIGNATURE_DEFAULTS_UPDATED_EVENT = 'kx_signature_defaults_updated';

export type SignatureInputMode = 'handwrite' | 'image' | 'text';

export interface SavedSignerConfig {
  enabled: boolean;
  title: string;
  name: string;
  signatureUrl: string;
  mode: SignatureInputMode;
  date: string;
}

export interface SavedSignatureDefaults {
  receivedBy: SavedSignerConfig;
  preparedBy: SavedSignerConfig;
  approvedBy: SavedSignerConfig;
  authorizedSignature: SavedSignerConfig;
  additionalSignatures: AdditionalSignatureItem[];
  signatureHeight?: number;
  signatureGridCols?: 'auto' | 1 | 2 | 3 | 4;
  updatedAt?: string;
}

function getDefaultPreparedByPreset(): SignerPreset {
  const presets = loadPreparedByPresets();
  return presets[0] || DEFAULT_PRESET_PREPARED_BY[0];
}

export function getBuiltinDefaultSignatureDefaults(): SavedSignatureDefaults {
  const firstPrep = getDefaultPreparedByPreset();
  const firstAppr = PRESET_APPROVED_BY[0];
  const firstAuth = PRESET_AUTHORIZED[0];

  return {
    receivedBy: {
      enabled: true,
      title: 'ผู้รับบริการ/Received By',
      name: '',
      signatureUrl: '',
      mode: 'handwrite',
      date: '',
    },
    preparedBy: {
      enabled: true,
      title: 'ผู้จัดทำ/Prepared By',
      name: firstPrep?.name || 'พจนา (ฝ่ายขาย)',
      signatureUrl: firstPrep?.signatureUrl || '',
      mode: firstPrep?.signatureUrl ? 'image' : 'text',
      date: '',
    },
    approvedBy: {
      enabled: true,
      title: 'ผู้ตรวจสอบ/Approved By',
      name: firstAppr?.name || 'ศิริวรรณ',
      signatureUrl: firstAppr?.signatureUrl || '',
      mode: firstAppr?.signatureUrl ? 'image' : 'text',
      date: '',
    },
    authorizedSignature: {
      enabled: true,
      title: 'ผู้มีอำนาจลงนาม/Authorized Signature',
      name: firstAuth?.name || 'ดร.ภัทร บุณยรัตพันธุ์',
      signatureUrl: firstAuth?.signatureUrl || '',
      mode: firstAuth?.signatureUrl ? 'image' : 'text',
      date: '',
    },
    additionalSignatures: [],
    signatureHeight: DEFAULT_LAYOUT_SETTINGS.signatureHeight || 32,
    signatureGridCols: DEFAULT_LAYOUT_SETTINGS.signatureGridCols || 'auto',
  };
}

function normalizeMode(raw: unknown, fallbackSignatureUrl: string, defaultMode: SignatureInputMode): SignatureInputMode {
  if (raw === 'handwrite' || raw === 'image' || raw === 'text') {
    return raw;
  }
  if (fallbackSignatureUrl) return 'image';
  return defaultMode;
}

function normalizeSignerBlock(
  raw: Record<string, unknown> | undefined,
  fallback: SavedSignerConfig
): SavedSignerConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...fallback };
  }
  const hasSigUrl = typeof raw.signatureUrl === 'string';
  const signatureUrl = hasSigUrl ? (raw.signatureUrl as string) : fallback.signatureUrl;
  const name = typeof raw.name === 'string' ? raw.name : fallback.name;
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title : fallback.title;
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled;
  const date = typeof raw.date === 'string' ? raw.date : fallback.date;
  const mode = normalizeMode(raw.mode, signatureUrl, fallback.mode);

  return {
    enabled,
    title,
    name,
    signatureUrl,
    mode,
    date,
  };
}

function normalizeAdditionalSignatures(raw: unknown): AdditionalSignatureItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 30)
    .map((item, idx) => {
      const sigUrl = typeof item.signatureUrl === 'string' ? item.signatureUrl : '';
      const mode = normalizeMode(item.mode, sigUrl, 'handwrite');
      return {
        id: typeof item.id === 'string' && item.id.trim() ? item.id : `add-sig-${idx + 1}`,
        title: typeof item.title === 'string' ? item.title : 'พยาน / ผู้ประสานงาน',
        name: typeof item.name === 'string' ? item.name : '',
        signatureUrl: sigUrl,
        date: typeof item.date === 'string' ? item.date : '',
        mode,
        enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      };
    });
}

export function normalizeSavedSignatureDefaults(raw: unknown): SavedSignatureDefaults | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const builtin = getBuiltinDefaultSignatureDefaults();

  const rawHeight = Number(obj.signatureHeight);
  const signatureHeight =
    Number.isFinite(rawHeight) && rawHeight >= 16 && rawHeight <= 80
      ? rawHeight
      : builtin.signatureHeight;

  const rawCols = obj.signatureGridCols;
  const signatureGridCols: 'auto' | 1 | 2 | 3 | 4 =
    rawCols === 'auto' || rawCols === 1 || rawCols === 2 || rawCols === 3 || rawCols === 4
      ? rawCols
      : builtin.signatureGridCols || 'auto';

  return {
    receivedBy: normalizeSignerBlock(obj.receivedBy as Record<string, unknown> | undefined, builtin.receivedBy),
    preparedBy: normalizeSignerBlock(obj.preparedBy as Record<string, unknown> | undefined, builtin.preparedBy),
    approvedBy: normalizeSignerBlock(obj.approvedBy as Record<string, unknown> | undefined, builtin.approvedBy),
    authorizedSignature: normalizeSignerBlock(
      obj.authorizedSignature as Record<string, unknown> | undefined,
      builtin.authorizedSignature
    ),
    additionalSignatures: normalizeAdditionalSignatures(obj.additionalSignatures),
    signatureHeight,
    signatureGridCols,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
  };
}

export function loadSavedSignatureDefaults(): SavedSignatureDefaults | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = localStorage.getItem(SIGNATURES_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return normalizeSavedSignatureDefaults(parsed);
  } catch (e) {
    console.warn('Failed to load saved signature defaults:', e);
    return null;
  }
}

export function buildPrefillSignaturesFromDefaults(overrides?: {
  preparedByName?: string;
  issueDate?: string;
}): SignatureConfig {
  const builtin = getBuiltinDefaultSignatureDefaults();
  const saved = loadSavedSignatureDefaults();
  const base = saved || builtin;

  const explicitPrepName = overrides?.preparedByName?.trim();
  let preparedBy: SavedSignerConfig = { ...base.preparedBy };

  if (explicitPrepName && explicitPrepName !== base.preparedBy.name) {
    const staffSig = getStaffSavedSignature(explicitPrepName);
    const matchedPreset = loadPreparedByPresets().find(
      (p) =>
        p.name.trim().toLowerCase() === explicitPrepName.toLowerCase() ||
        normalizeSignerBase(p.name) === normalizeSignerBase(explicitPrepName)
    );
    const resolvedSig =
      staffSig !== null ? staffSig : matchedPreset?.signatureUrl || base.preparedBy.signatureUrl || '';
    preparedBy = {
      ...base.preparedBy,
      name: explicitPrepName,
      signatureUrl: resolvedSig,
      mode: resolvedSig ? 'image' : base.preparedBy.mode,
    };
  }

  return {
    receivedBy: { ...base.receivedBy },
    preparedBy,
    approvedBy: { ...base.approvedBy },
    authorizedSignature: { ...base.authorizedSignature },
    additionalSignatures: (base.additionalSignatures || []).map((s) => ({ ...s })),
  };
}

function loadStaffSignaturesMap(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = localStorage.getItem(STAFF_SIGNATURES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {}
  return {};
}

export function getStaffSavedSignature(staffName: string): string | null {
  if (!staffName || !staffName.trim()) return null;
  const map = loadStaffSignaturesMap();
  const cleanFull = staffName.trim();
  const cleanKey = cleanFull.replace(/\s*\(.*\)$/, '').trim();
  if (Object.prototype.hasOwnProperty.call(map, cleanFull) && typeof map[cleanFull] === 'string') {
    return map[cleanFull];
  }
  if (cleanKey && Object.prototype.hasOwnProperty.call(map, cleanKey) && typeof map[cleanKey] === 'string') {
    return map[cleanKey];
  }
  const targetBase = normalizeSignerBase(cleanFull);
  if (targetBase) {
    for (const [key, value] of Object.entries(map)) {
      if (key.startsWith('role:')) continue;
      if (typeof value === 'string' && normalizeSignerBase(key) === targetBase) {
        return value;
      }
    }
  }
  return null;
}

export function saveStaffSignature(staffName: string, signatureUrl: string): void {
  if (typeof window === 'undefined' || !window.localStorage || !staffName.trim()) return;
  try {
    const map = loadStaffSignaturesMap();
    const cleanFull = staffName.trim();
    const cleanKey = cleanFull.replace(/\s*\(.*\)$/, '').trim();
    map[cleanFull] = signatureUrl;
    if (cleanKey) {
      map[cleanKey] = signatureUrl;
    }
    localStorage.setItem(STAFF_SIGNATURES_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn('Failed to save staff signature cache:', e);
  }
}

export function getRoleStaffSavedSignature(
  role: 'preparedBy' | 'approvedBy' | 'authorizedSignature',
  staffName: string
): string | null {
  if (!staffName || !staffName.trim()) return null;
  if (role === 'preparedBy') {
    return getStaffSavedSignature(staffName);
  }
  const map = loadStaffSignaturesMap();
  const cleanFull = staffName.trim();
  const scopedKey = `role:${role}:${cleanFull}`;
  if (Object.prototype.hasOwnProperty.call(map, scopedKey) && typeof map[scopedKey] === 'string') {
    return map[scopedKey];
  }
  const targetBase = normalizeSignerBase(cleanFull);
  if (targetBase) {
    const prefix = `role:${role}:`;
    for (const [key, value] of Object.entries(map)) {
      if (!key.startsWith(prefix)) continue;
      const candidateName = key.slice(prefix.length);
      if (typeof value === 'string' && normalizeSignerBase(candidateName) === targetBase) {
        return value;
      }
    }
  }
  return null;
}

export function saveRoleStaffSignature(
  role: 'preparedBy' | 'approvedBy' | 'authorizedSignature',
  staffName: string,
  signatureUrl: string
): void {
  if (typeof window === 'undefined' || !window.localStorage || !staffName.trim()) return;
  if (role === 'preparedBy') {
    saveStaffSignature(staffName, signatureUrl);
    return;
  }
  try {
    const map = loadStaffSignaturesMap();
    const cleanFull = staffName.trim();
    map[`role:${role}:${cleanFull}`] = signatureUrl;
    localStorage.setItem(STAFF_SIGNATURES_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {
    console.warn('Failed to save role staff signature cache:', e);
  }
}

function syncLayoutSignaturePropsToHeaderStorage(
  signatureHeight?: number,
  signatureGridCols?: 'auto' | 1 | 2 | 3 | 4
) {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = localStorage.getItem(HEADER_BRANDING_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    const currentLayout = parsed.layoutSettings && typeof parsed.layoutSettings === 'object' ? parsed.layoutSettings : {};
    const nextLayout = {
      ...currentLayout,
      ...(signatureHeight !== undefined ? { signatureHeight } : {}),
      ...(signatureGridCols !== undefined ? { signatureGridCols } : {}),
    };
    localStorage.setItem(
      HEADER_BRANDING_STORAGE_KEY,
      JSON.stringify({
        ...parsed,
        layoutSettings: nextLayout,
      })
    );
  } catch {}
}

function computeSignatureContentFingerprint(
  defaults: SavedSignatureDefaults,
  presets: SignerPreset[],
  removedNames: string[],
  staffMap: Record<string, string>
): string {
  const payload = {
    receivedBy: defaults.receivedBy,
    preparedBy: defaults.preparedBy,
    approvedBy: defaults.approvedBy,
    authorizedSignature: defaults.authorizedSignature,
    additionalSignatures: defaults.additionalSignatures,
    signatureHeight: defaults.signatureHeight,
    signatureGridCols: defaults.signatureGridCols,
    preparedByPresets: presets,
    removedPreparedByNames: removedNames,
    staffSignatures: staffMap,
  };
  const str = JSON.stringify(payload);
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${str.length}:${hash >>> 0}`;
}

let cloudSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastSyncedCloudFingerprint = '';
let loadedCloudForUid: string | null = null;
let activeCloudLoadPromise: Promise<SavedSignatureDefaults | null> | null = null;

async function compactDefaultsForCloud(defaults: SavedSignatureDefaults): Promise<SavedSignatureDefaults> {
  const [recSig, prepSig, apprSig, authSig] = await Promise.all([
    compactSignatureDataUrl(defaults.receivedBy.signatureUrl, 50 * 1024),
    compactSignatureDataUrl(defaults.preparedBy.signatureUrl, 50 * 1024),
    compactSignatureDataUrl(defaults.approvedBy.signatureUrl, 50 * 1024),
    compactSignatureDataUrl(defaults.authorizedSignature.signatureUrl, 50 * 1024),
  ]);

  const compactedAdditional = await Promise.all(
    (defaults.additionalSignatures || []).map(async (item) => ({
      ...item,
      signatureUrl: (await compactSignatureDataUrl(item.signatureUrl, 40 * 1024)) || '',
    }))
  );

  return {
    ...defaults,
    receivedBy: { ...defaults.receivedBy, signatureUrl: recSig || '' },
    preparedBy: { ...defaults.preparedBy, signatureUrl: prepSig || '' },
    approvedBy: { ...defaults.approvedBy, signatureUrl: apprSig || '' },
    authorizedSignature: { ...defaults.authorizedSignature, signatureUrl: authSig || '' },
    additionalSignatures: compactedAdditional,
  };
}

async function compactPresetsForCloud(presets: SignerPreset[]): Promise<SignerPreset[]> {
  return Promise.all(
    presets.slice(0, 50).map(async (preset) => ({
      name: preset.name,
      role: preset.role || '',
      signatureUrl: (await compactSignatureDataUrl(preset.signatureUrl, 36 * 1024)) || '',
    }))
  );
}

async function compactStaffMapForCloud(staffMap: Record<string, string>): Promise<Record<string, string>> {
  const entries = Object.entries(staffMap).slice(0, 80);
  const compactedEntries = await Promise.all(
    entries.map(async ([key, val]) => {
      if (typeof val !== 'string') return [key, ''] as const;
      const compacted = (await compactSignatureDataUrl(val, 32 * 1024)) || '';
      return [key, compacted] as const;
    })
  );
  return Object.fromEntries(compactedEntries);
}

export async function flushSignatureDefaultsToFirestore(): Promise<void> {
  if (cloudSyncDebounceTimer) {
    clearTimeout(cloudSyncDebounceTimer);
    cloudSyncDebounceTimer = null;
  }

  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;

  const saved = loadSavedSignatureDefaults() || getBuiltinDefaultSignatureDefaults();
  const presets = loadPreparedByPresets();
  const removedNames = loadRemovedPreparedByNames();
  const staffMap = loadStaffSignaturesMap();

  const fingerprint = computeSignatureContentFingerprint(saved, presets, removedNames, staffMap);
  if (fingerprint === lastSyncedCloudFingerprint) {
    return;
  }

  try {
    const [compactedDefaults, compactedPresets, compactedStaff] = await Promise.all([
      compactDefaultsForCloud(saved),
      compactPresetsForCloud(presets),
      compactStaffMapForCloud(staffMap),
    ]);

    const nowIso = saved.updatedAt || new Date().toISOString();
    const payload = {
      receivedBy: compactedDefaults.receivedBy,
      preparedBy: compactedDefaults.preparedBy,
      approvedBy: compactedDefaults.approvedBy,
      authorizedSignature: compactedDefaults.authorizedSignature,
      additionalSignatures: compactedDefaults.additionalSignatures,
      signatureHeight: compactedDefaults.signatureHeight ?? 32,
      signatureGridCols: compactedDefaults.signatureGridCols ?? 'auto',
      preparedByPresets: compactedPresets,
      removedPreparedByNames: removedNames.slice(0, 100),
      staffSignatures: compactedStaff,
      updatedAt: nowIso,
    };

    // Guard total JSON byte size safely well under Firestore 1MB limit
    const approxBytes = JSON.stringify(payload).length;
    if (approxBytes > 750 * 1024) {
      delete (payload as Record<string, unknown>).staffSignatures;
    }

    await setDoc(doc(db, 'settings', 'signatures'), payload, { merge: true });
    lastSyncedCloudFingerprint = fingerprint;
  } catch (err) {
    console.warn('Firestore signature defaults sync notice:', err);
  }
}

export function scheduleSignatureDefaultsCloudSync(): void {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.emailVerified) return;
  if (cloudSyncDebounceTimer) {
    clearTimeout(cloudSyncDebounceTimer);
  }
  cloudSyncDebounceTimer = setTimeout(() => {
    cloudSyncDebounceTimer = null;
    void flushSignatureDefaultsToFirestore();
  }, 1200);
}

export function saveSignatureDefaults(
  defaults: SavedSignatureDefaults,
  options?: { syncCloud?: boolean; immediateCloud?: boolean }
): SavedSignatureDefaults | null {
  const normalized = normalizeSavedSignatureDefaults({
    ...defaults,
    updatedAt: new Date().toISOString(),
  });
  if (!normalized) return null;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorage.setItem(SIGNATURES_STORAGE_KEY, JSON.stringify(normalized));
      syncLayoutSignaturePropsToHeaderStorage(normalized.signatureHeight, normalized.signatureGridCols);
    } catch (e) {
      console.warn('Failed to persist signature defaults to localStorage:', e);
    }

    try {
      window.dispatchEvent(
        new CustomEvent(SIGNATURE_DEFAULTS_UPDATED_EVENT, { detail: normalized })
      );
    } catch {}
  }

  if (options?.syncCloud !== false) {
    if (options?.immediateCloud) {
      void flushSignatureDefaultsToFirestore();
    } else {
      scheduleSignatureDefaultsCloudSync();
    }
  }

  return normalized;
}

/**
 * Loads saved signature defaults from Cloud Firestore ONCE per signed-in session.
 * Never polls, never calls Express/Vercel /api/* routes, and preserves newer local edits.
 */
export async function loadSignatureDefaultsFromFirestoreOnce(): Promise<SavedSignatureDefaults | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return loadSavedSignatureDefaults();
  }

  if (loadedCloudForUid === currentUser.uid) {
    return loadSavedSignatureDefaults();
  }
  if (activeCloudLoadPromise) {
    return activeCloudLoadPromise;
  }

  activeCloudLoadPromise = (async () => {
    try {
      const snap = await getDoc(doc(db, 'settings', 'signatures'));
      loadedCloudForUid = currentUser.uid;

      const localSaved = loadSavedSignatureDefaults();
      if (!snap.exists()) {
        if (localSaved && currentUser.emailVerified) {
          void flushSignatureDefaultsToFirestore();
        }
        return localSaved;
      }

      const cloudRaw = snap.data() as Record<string, unknown>;
      const cloudNormalized = normalizeSavedSignatureDefaults(cloudRaw);
      if (!cloudNormalized) {
        return localSaved;
      }

      const cloudUpdatedMs = cloudNormalized.updatedAt
        ? Date.parse(cloudNormalized.updatedAt) || 0
        : 0;
      const localUpdatedMs = localSaved?.updatedAt
        ? Date.parse(localSaved.updatedAt) || 0
        : 0;

      const shouldApplyCloud = !localSaved || cloudUpdatedMs >= localUpdatedMs;

      if (shouldApplyCloud && typeof window !== 'undefined' && window.localStorage) {
        try {
          localStorage.setItem(SIGNATURES_STORAGE_KEY, JSON.stringify(cloudNormalized));
          syncLayoutSignaturePropsToHeaderStorage(
            cloudNormalized.signatureHeight,
            cloudNormalized.signatureGridCols
          );
        } catch {}

        // Hydrate presets & staff cache if present in cloud settings
        if (Array.isArray(cloudRaw.preparedByPresets) && cloudRaw.preparedByPresets.length > 0) {
          try {
            localStorage.setItem(
              PREPARED_BY_PRESETS_STORAGE_KEY,
              JSON.stringify(cloudRaw.preparedByPresets)
            );
            window.dispatchEvent(
              new CustomEvent('kx_prepared_by_presets_updated', {
                detail: cloudRaw.preparedByPresets,
              })
            );
          } catch {}
        }

        if (Array.isArray(cloudRaw.removedPreparedByNames)) {
          try {
            if (cloudRaw.removedPreparedByNames.length === 0) {
              localStorage.removeItem(PREPARED_BY_REMOVED_STORAGE_KEY);
            } else {
              localStorage.setItem(
                PREPARED_BY_REMOVED_STORAGE_KEY,
                JSON.stringify(cloudRaw.removedPreparedByNames)
              );
            }
          } catch {}
        }

        if (cloudRaw.staffSignatures && typeof cloudRaw.staffSignatures === 'object') {
          try {
            const existingMap = loadStaffSignaturesMap();
            const mergedStaffMap = {
              ...(cloudRaw.staffSignatures as Record<string, string>),
              ...(localUpdatedMs > cloudUpdatedMs ? existingMap : {}),
            };
            localStorage.setItem(STAFF_SIGNATURES_STORAGE_KEY, JSON.stringify(mergedStaffMap));
          } catch {}
        }

        const appliedPresets = loadPreparedByPresets();
        const appliedRemoved = loadRemovedPreparedByNames();
        const appliedStaff = loadStaffSignaturesMap();
        lastSyncedCloudFingerprint = computeSignatureContentFingerprint(
          cloudNormalized,
          appliedPresets,
          appliedRemoved,
          appliedStaff
        );

        try {
          window.dispatchEvent(
            new CustomEvent(SIGNATURE_DEFAULTS_UPDATED_EVENT, { detail: cloudNormalized })
          );
        } catch {}

        return cloudNormalized;
      }

      // Local is newer -> sync local up to Firestore once
      if (localSaved && localUpdatedMs > cloudUpdatedMs && currentUser.emailVerified) {
        void flushSignatureDefaultsToFirestore();
      }
      return localSaved;
    } catch (err) {
      console.warn('Firestore signature defaults single-load notice:', err);
      return loadSavedSignatureDefaults();
    } finally {
      activeCloudLoadPromise = null;
    }
  })();

  return activeCloudLoadPromise;
}
