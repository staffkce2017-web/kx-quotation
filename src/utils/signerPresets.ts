export interface SignerPreset {
  name: string;
  role?: string;
  signatureUrl: string;
}

const createSvgSignature = (pathD: string, underlineD?: string) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 70" width="220" height="70">
    <path d="${pathD}" fill="none" stroke="#1d4ed8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
    ${underlineD ? `<path d="${underlineD}" fill="none" stroke="#1d4ed8" stroke-width="1.8" stroke-linecap="round" />` : ''}
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

export const createTextSvgSignature = (nameText: string, pathD?: string, underlineD?: string) => {
  const cleanName = nameText.replace(/\s*\(.*\)$/, '').trim();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 70" width="220" height="70">
    <style>
      .sig-text { font-family: 'Kalam', 'Caveat', 'Itim', 'Mitr', 'Sarabun', -apple-system, sans-serif; font-size: 32px; font-weight: 700; fill: #1d4ed8; font-style: italic; letter-spacing: 1px; }
      .sig-path { fill: none; stroke: #1d4ed8; stroke-linecap: round; stroke-linejoin: round; }
    </style>
    ${pathD ? `<path d="${pathD}" class="sig-path" stroke-width="2.2" opacity="0.9" />` : ''}
    <text x="110" y="44" text-anchor="middle" class="sig-text">${cleanName}</text>
    <path d="${underlineD || 'M 35 54 Q 110 59 185 50'}" class="sig-path" stroke-width="2" />
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

export const DEFAULT_PRESET_PREPARED_BY: SignerPreset[] = [
  {
    name: 'พจนา (ฝ่ายขาย)',
    role: 'เจ้าหน้าที่ฝ่ายขายและการตลาด',
    signatureUrl: createTextSvgSignature(
      'พจนา',
      'M 25 42 Q 35 15 48 35 T 62 40 Q 75 10 88 38 Q 95 50 110 32 T 135 25 Q 155 18 175 35',
      'M 35 54 Q 100 58 175 48'
    ),
  },
  {
    name: 'คุณนุ้ค (ฝ่ายขาย)',
    role: 'เจ้าหน้าที่ฝ่ายขายและการตลาด',
    signatureUrl: createTextSvgSignature(
      'นุ้ค',
      'M 20 40 C 30 14 44 16 56 36 C 68 50 78 18 96 22 C 114 26 126 40 146 25',
      'M 28 53 Q 102 57 176 47'
    ),
  },
  {
    name: 'คุณบุ๊ค (ฝ่ายขาย)',
    role: 'เจ้าหน้าที่ฝ่ายขายและการตลาด',
    signatureUrl: createTextSvgSignature(
      'บุ๊ค',
      'M 22 38 Q 36 15 50 36 T 76 32 Q 92 10 110 40 T 142 26',
      'M 30 52 Q 105 56 178 46'
    ),
  },
  {
    name: 'คุณติ๊ก (ฝ่ายขาย)',
    role: 'เจ้าหน้าที่ฝ่ายขายและการตลาด',
    signatureUrl: createTextSvgSignature(
      'ติ๊ก',
      'M 24 36 C 36 12 48 16 60 36 T 85 30 Q 100 12 120 40 T 152 24',
      'M 32 53 Q 106 57 180 47'
    ),
  },
  {
    name: 'คุณมด (บัญชี/การเงิน)',
    role: 'เจ้าหน้าที่การเงินและบัญชี',
    signatureUrl: createTextSvgSignature(
      'มด',
      'M 20 42 C 30 16 42 18 54 36 T 80 32 Q 96 14 115 38 T 148 26',
      'M 26 54 Q 100 58 174 48'
    ),
  },
  {
    name: 'วาสนา',
    role: 'เจ้าหน้าที่บริการลูกค้าและการตลาด',
    signatureUrl: createTextSvgSignature(
      'วาสนา',
      'M 22 45 C 28 20 40 18 45 35 C 50 48 60 22 75 25 C 90 28 95 48 115 32 C 130 18 150 25 170 30',
      'M 30 53 Q 100 56 175 48'
    ),
  },
  {
    name: 'ชลธิชา',
    role: 'เจ้าหน้าที่บริหารงานทั่วไป',
    signatureUrl: createTextSvgSignature(
      'ชลธิชา',
      'M 20 38 Q 32 15 45 38 T 70 36 Q 85 12 100 42 Q 115 15 130 35 T 165 30',
      'M 32 52 Q 100 56 168 47'
    ),
  },
  {
    name: 'ณัฐพงษ์',
    role: 'เจ้าหน้าที่สนับสนุนกิจกรรม',
    signatureUrl: createTextSvgSignature(
      'ณัฐพงษ์',
      'M 25 38 C 35 12 45 15 55 35 T 80 32 Q 95 10 115 38 T 145 28 Q 165 20 180 32',
      'M 30 52 Q 105 56 175 46'
    ),
  },
];

export const PREPARED_BY_PRESETS_STORAGE_KEY = 'kx_prepared_by_presets_v1';

export const loadPreparedByPresets = (): SignerPreset[] => {
  try {
    const raw = localStorage.getItem(PREPARED_BY_PRESETS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
      }
    }
  } catch (e) {}
  return DEFAULT_PRESET_PREPARED_BY;
};

export const savePreparedByPresets = (presets: SignerPreset[]) => {
  try {
    localStorage.setItem(PREPARED_BY_PRESETS_STORAGE_KEY, JSON.stringify(presets));
    window.dispatchEvent(new CustomEvent('kx_prepared_by_presets_updated', { detail: presets }));
  } catch (e) {}
};

export const PRESET_PREPARED_BY: SignerPreset[] = DEFAULT_PRESET_PREPARED_BY;

export const findPreparedPreset = (name: string, list?: SignerPreset[]): SignerPreset | undefined => {
  const targetList = list && list.length > 0 ? list : loadPreparedByPresets();
  if (!name) return targetList[0];
  const clean = name.trim().toLowerCase();
  const base = clean.replace(/\s*\(.*\)$/, '').replace(/คุณ/g, '').trim();
  return (
    targetList.find((p) => p.name === name) ||
    targetList.find((p) => p.name.toLowerCase() === clean) ||
    targetList.find((p) => {
      const pBase = p.name.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/คุณ/g, '').trim();
      return pBase === base || base.includes(pBase) || pBase.includes(base);
    })
  );
};

export const PRESET_APPROVED_BY: SignerPreset[] = [
  {
    name: 'ศิริวรรณ',
    role: 'ผู้จัดการส่วนบริการและบริหารพื้นที่',
    signatureUrl: createSvgSignature(
      'M 22 36 C 30 12 42 16 50 32 C 58 48 65 18 80 22 C 98 26 102 46 120 30 C 135 16 152 28 175 22',
      'M 28 46 Q 100 52 180 40'
    ),
  },
  {
    name: 'นันทวัน',
    role: 'หัวหน้าฝ่ายบริการลูกค้าสัมพันธ์',
    signatureUrl: createSvgSignature(
      'M 25 40 Q 38 18 52 35 T 78 32 Q 95 10 112 40 T 145 28 Q 160 22 178 35',
      'M 35 48 Q 105 48 170 42'
    ),
  },
  {
    name: 'สุภัทรา',
    role: 'ผู้ช่วยผู้อำนวยการฝ่ายปฏิบัติการ',
    signatureUrl: createSvgSignature(
      'M 20 42 C 30 15 45 20 58 35 T 85 30 Q 100 12 118 42 T 150 25 Q 168 18 182 32',
      'M 32 50 Q 105 54 178 44'
    ),
  },
];

export const PRESET_AUTHORIZED: SignerPreset[] = [
  {
    name: 'ดร.ภัทร บุณยรัตพันธุ์',
    role: 'ผู้ช่วยผู้อำนวยการอาคารเคเอ็กซ์',
    signatureUrl: createSvgSignature(
      'M 18 40 C 25 12 38 15 45 38 C 52 55 60 15 78 20 C 95 24 105 45 125 22 C 145 5 155 35 182 25 M 70 12 L 82 28',
      'M 15 50 Q 95 54 185 40'
    ),
  },
  {
    name: 'รศ.ดร.สุวิทย์ แซ่เตีย',
    role: 'อธิการบดี มหาวิทยาลัยเทคโนโลยีพระจอมเกล้าธนบุรี',
    signatureUrl: createSvgSignature(
      'M 20 35 C 32 10 48 15 58 38 C 65 52 75 18 95 22 C 115 26 125 42 145 25 C 160 12 170 28 185 20',
      'M 25 48 Q 110 52 180 38'
    ),
  },
  {
    name: 'ดร.วรรณภพ กล่อมเกลี้ยง',
    role: 'ผู้อำนวยการฝ่ายพัฒนาธุรกิจนวัตกรรม',
    signatureUrl: createSvgSignature(
      'M 22 42 C 30 16 44 18 56 36 T 82 32 Q 98 12 118 40 T 152 28 Q 170 18 185 30',
      'M 28 48 Q 102 52 178 42'
    ),
  },
];

export const getQuotationPreparedBy = (q: { signatures?: { preparedBy?: { name?: string } } }): string => {
  const name = q.signatures?.preparedBy?.name;
  if (name && name.trim()) {
    return name.trim();
  }
  return 'ไม่ระบุผู้จัดทำ';
};

export const isMatchingPreparedBy = (qPreparedBy: string, filterName: string): boolean => {
  if (!filterName || filterName === 'ALL') return true;
  if (!qPreparedBy) return false;

  const cleanQ = qPreparedBy.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/คุณ/g, '').trim();
  const cleanFilter = filterName.toLowerCase().replace(/\s*\(.*\)$/, '').replace(/คุณ/g, '').trim();

  return (
    qPreparedBy === filterName ||
    cleanQ === cleanFilter ||
    cleanQ.includes(cleanFilter) ||
    cleanFilter.includes(cleanQ)
  );
};

