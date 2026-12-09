/**
 * Utility for processing and cleaning uploaded signature images.
 * Completely removes black, dark, white, or paper backgrounds (including surrounding black boxes)
 * while preserving every stroke of the signature (blue, dark, or white ink).
 */

export interface ProcessSignatureOptions {
  convertToBlue?: boolean;
  convertToBlack?: boolean;
  removeWhiteBg?: boolean;
  autoDetectInvert?: boolean;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error('Failed to load image for processing: ' + err));
    img.src = src;
  });
}

function isSvgDataUrl(dataUrl: string): boolean {
  return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/svg+xml');
}

function analyzeRasterBorderAndInk(data: Uint8ClampedArray, w: number, h: number) {
  let transparentBorderCount = 0;
  let darkBorderCount = 0;
  let lightBorderCount = 0;
  let totalBorderSamples = 0;

  const checkBorderPixel = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    const a = data[idx + 3];
    totalBorderSamples++;

    if (a < 20) {
      transparentBorderCount++;
      return;
    }

    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const maxVal = Math.max(r, g, b);
    const minVal = Math.min(r, g, b);

    if (maxVal <= 45) {
      darkBorderCount++;
    } else if (minVal >= 170) {
      lightBorderCount++;
    } else {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 90) darkBorderCount++;
      else lightBorderCount++;
    }
  };

  const stepX = Math.max(1, Math.floor(w / 50));
  const stepY = Math.max(1, Math.floor(h / 50));

  for (let x = 0; x < w; x += stepX) {
    checkBorderPixel(x, 0);
    checkBorderPixel(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    checkBorderPixel(0, y);
    checkBorderPixel(w - 1, y);
  }

  const isAlreadyTransparent = transparentBorderCount > totalBorderSamples * 0.45;
  const isDarkBg = !isAlreadyTransparent && darkBorderCount >= lightBorderCount;

  return { isAlreadyTransparent, isDarkBg };
}

/**
 * Automatically cleans a signature image:
 * 1. Dark/Black background: detects black background box and turns it transparent,
 *    preserving blue/light/white strokes and optionally converting ink color.
 * 2. White/Light paper background: detects paper background and turns it transparent,
 *    preserving dark/blue strokes and optionally converting ink color.
 * 3. Transparent PNG: preserves existing alpha channel transparency and updates ink color only if requested.
 */
export async function processSignatureDataUrl(
  dataUrl: string,
  options: ProcessSignatureOptions = {}
): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }

  if (isSvgDataUrl(dataUrl)) {
    if (options.convertToBlack) {
      return recolorSvgToBlack(dataUrl);
    }
    if (options.convertToBlue) {
      return recolorSvgToBlue(dataUrl);
    }
    return dataUrl;
  }

  const convertToBlue = options.convertToBlue === true;
  const convertToBlack = options.convertToBlack === true;

  try {
    const img = await loadImage(dataUrl);
    const maxDim = 480;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;

    if (!w || !h) return dataUrl;

    if (w > maxDim || h > maxDim) {
      if (w > h) {
        h = Math.max(1, Math.round((h * maxDim) / w));
        w = maxDim;
      } else {
        w = Math.max(1, Math.round((w * maxDim) / h));
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return dataUrl;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const { isAlreadyTransparent, isDarkBg } = analyzeRasterBorderAndInk(data, w, h);

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const a = data[i + 3];

      if (a < 15) {
        data[i + 3] = 0;
        continue;
      }

      if (isAlreadyTransparent) {
        if (convertToBlack) {
          data[i] = 17;
          data[i + 1] = 24;
          data[i + 2] = 39;
          data[i + 3] = Math.max(185, a);
        } else if (convertToBlue) {
          data[i] = 29;
          data[i + 1] = 78;
          data[i + 2] = 216;
          data[i + 3] = Math.max(185, a);
        }
        continue;
      }

      if (isDarkBg) {
        const maxVal = Math.max(r, g, b);
        if (maxVal <= 38) {
          data[i + 3] = 0;
        } else {
          if (convertToBlack) {
            data[i] = 17;
            data[i + 1] = 24;
            data[i + 2] = 39;
          } else if (convertToBlue) {
            data[i] = 29;
            data[i + 1] = 78;
            data[i + 2] = 216;
          } else if (r > 180 && g > 180 && b > 180) {
            // Light/white ink lifted off a dark background -> dark ink so it remains visible on white paper
            data[i] = 255 - r;
            data[i + 1] = 255 - g;
            data[i + 2] = 255 - b;
          }
          const alphaRatio = Math.min(255, Math.round(((maxVal - 38) / 45) * 255));
          data[i + 3] = Math.max(200, alphaRatio);
        }
        continue;
      }

      // White or light paper background
      const minVal = Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (minVal >= 195 || lum >= 205) {
        data[i + 3] = 0;
      } else {
        if (convertToBlack) {
          data[i] = 17;
          data[i + 1] = 24;
          data[i + 2] = 39;
        } else if (convertToBlue) {
          data[i] = 29;
          data[i + 1] = 78;
          data[i + 2] = 216;
        } else {
          data[i] = Math.round(r * 0.85);
          data[i + 1] = Math.round(g * 0.85);
          data[i + 2] = Math.round(b * 0.85);
        }
        const alphaRatio = Math.min(255, Math.round(((205 - lum) / 35) * 255));
        data[i + 3] = Math.max(190, alphaRatio);
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch (e) {
    console.warn('Error processing signature image, returning original:', e);
    return dataUrl;
  }
}

export async function invertSignatureImage(dataUrl: string): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }

  if (isSvgDataUrl(dataUrl)) {
    try {
      const decoded = decodeURIComponent(dataUrl.replace('data:image/svg+xml;utf8,', ''));
      const isCurrentlyBlue = /(#1d4ed8|#1e40af|blue)/i.test(decoded);
      if (isCurrentlyBlue) {
        return recolorSvgToBlack(dataUrl);
      }
      return recolorSvgToBlue(dataUrl);
    } catch {
      return dataUrl;
    }
  }

  try {
    const img = await loadImage(dataUrl);
    const maxDim = 480;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) return dataUrl;

    if (w > maxDim || h > maxDim) {
      if (w > h) {
        h = Math.max(1, Math.round((h * maxDim) / w));
        w = maxDim;
      } else {
        w = Math.max(1, Math.round((w * maxDim) / h));
        h = maxDim;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return dataUrl;

    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const { isAlreadyTransparent, isDarkBg } = analyzeRasterBorderAndInk(data, w, h);

    if (isDarkBg) {
      // Dark background with white/light ink -> remove dark background and invert strokes to crisp dark ink
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 15) {
          data[i + 3] = 0;
          continue;
        }
        const maxVal = Math.max(r, g, b);
        if (maxVal <= 48) {
          data[i + 3] = 0;
        } else {
          data[i] = Math.max(0, 255 - r);
          data[i + 1] = Math.max(0, 255 - g);
          data[i + 2] = Math.max(0, 255 - b);
          const alphaRatio = Math.min(255, Math.round(((maxVal - 42) / 48) * 255));
          data[i + 3] = Math.max(200, alphaRatio);
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas.toDataURL('image/png');
    }

    if (!isAlreadyTransparent) {
      // White/light paper background -> remove paper background first and toggle dark <-> blue ink
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 15) {
          data[i + 3] = 0;
          continue;
        }
        const minVal = Math.min(r, g, b);
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (minVal >= 195 || lum >= 205) {
          data[i + 3] = 0;
        } else {
          const isBlue = b > r + 35 && b > g + 20;
          if (isBlue) {
            data[i] = 17;
            data[i + 1] = 24;
            data[i + 2] = 39;
          } else {
            data[i] = 29;
            data[i + 1] = 78;
            data[i + 2] = 216;
          }
          const alphaRatio = Math.min(255, Math.round(((205 - lum) / 35) * 255));
          data[i + 3] = Math.max(190, alphaRatio);
        }
      }
      ctx.putImageData(imgData, 0, 0);
      return canvas.toDataURL('image/png');
    }

    // Already transparent PNG: analyze stroke pixels
    let nonTransCount = 0;
    let lumSum = 0;
    let blueDomCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 15) continue;
      nonTransCount++;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      lumSum += 0.299 * r + 0.587 * g + 0.114 * b;
      if (b > r + 35 && b > g + 20) {
        blueDomCount++;
      }
    }

    const avgLum = nonTransCount > 0 ? lumSum / nonTransCount : 0;
    const isLightInk = avgLum > 165;
    const isBlueInk = blueDomCount > nonTransCount * 0.35;

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 15) {
        data[i + 3] = 0;
        continue;
      }
      if (isLightInk) {
        data[i] = Math.max(0, 255 - data[i]);
        data[i + 1] = Math.max(0, 255 - data[i + 1]);
        data[i + 2] = Math.max(0, 255 - data[i + 2]);
      } else if (isBlueInk) {
        data[i] = 17;
        data[i + 1] = 24;
        data[i + 2] = 39;
      } else {
        data[i] = 29;
        data[i + 1] = 78;
        data[i + 2] = 216;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  } catch (e) {
    console.warn('Error inverting signature image:', e);
    return dataUrl;
  }
}

export function recolorSvgToBlue(svgDataUrl: string): string {
  try {
    let decoded = decodeURIComponent(svgDataUrl.replace('data:image/svg+xml;utf8,', ''));
    decoded = decoded
      .replace(/stroke="#111827"/gi, 'stroke="#1d4ed8"')
      .replace(/stroke="#000000"/gi, 'stroke="#1d4ed8"')
      .replace(/stroke="#000"/gi, 'stroke="#1d4ed8"')
      .replace(/stroke="black"/gi, 'stroke="#1d4ed8"')
      .replace(/stroke:\s*#111827/gi, 'stroke: #1d4ed8')
      .replace(/stroke:\s*#000000/gi, 'stroke: #1d4ed8')
      .replace(/stroke:\s*#000\b/gi, 'stroke: #1d4ed8')
      .replace(/fill="#111827"/gi, 'fill="#1d4ed8"')
      .replace(/fill:\s*#111827/gi, 'fill: #1d4ed8')
      .replace(/fill:\s*#000000/gi, 'fill: #1d4ed8')
      .replace(/fill:\s*#000\b/gi, 'fill: #1d4ed8');
    return `data:image/svg+xml;utf8,${encodeURIComponent(decoded)}`;
  } catch (e) {
    return svgDataUrl;
  }
}

export function recolorSvgToBlack(svgDataUrl: string): string {
  try {
    let decoded = decodeURIComponent(svgDataUrl.replace('data:image/svg+xml;utf8,', ''));
    decoded = decoded
      .replace(/stroke="#1d4ed8"/gi, 'stroke="#111827"')
      .replace(/stroke="#1e40af"/gi, 'stroke="#111827"')
      .replace(/stroke:\s*#1d4ed8/gi, 'stroke: #111827')
      .replace(/stroke:\s*#1e40af/gi, 'stroke: #111827')
      .replace(/fill="#1d4ed8"/gi, 'fill="#111827"')
      .replace(/fill="#1e40af"/gi, 'fill="#111827"')
      .replace(/fill:\s*#1d4ed8/gi, 'fill: #111827')
      .replace(/fill:\s*#1e40af/gi, 'fill: #111827');
    return `data:image/svg+xml;utf8,${encodeURIComponent(decoded)}`;
  } catch (e) {
    return svgDataUrl;
  }
}

export async function convertToBlueInk(dataUrl: string): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  if (isSvgDataUrl(dataUrl)) {
    return recolorSvgToBlue(dataUrl);
  }
  return processSignatureDataUrl(dataUrl, { convertToBlue: true });
}

export async function convertToBlackInk(dataUrl: string): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  if (isSvgDataUrl(dataUrl)) {
    return recolorSvgToBlack(dataUrl);
  }
  return processSignatureDataUrl(dataUrl, { convertToBlack: true });
}

export async function compactSignatureDataUrl(
  dataUrl?: string,
  maxBytes = 60 * 1024
): Promise<string | undefined> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    return dataUrl;
  }
  if (dataUrl.length <= maxBytes) {
    return dataUrl;
  }
  if (isSvgDataUrl(dataUrl)) {
    return dataUrl;
  }

  try {
    const img = await loadImage(dataUrl);
    const origW = img.naturalWidth || img.width;
    const origH = img.naturalHeight || img.height;
    if (!origW || !origH) return dataUrl;

    for (const targetWidth of [360, 280, 210, 160, 120]) {
      const ratio = origW > targetWidth ? targetWidth / origW : 1;
      const w = Math.max(1, Math.round(origW * ratio));
      const h = Math.max(1, Math.round(origH * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const png = canvas.toDataURL('image/png');
      if (png.length <= maxBytes || targetWidth === 120) {
        return png;
      }
    }
    return dataUrl;
  } catch {
    return dataUrl;
  }
}

export async function processSignatureFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const rawData = reader.result as string;
        const cleaned = await processSignatureDataUrl(rawData, { convertToBlue: true });
        const compacted = await compactSignatureDataUrl(cleaned, 55 * 1024);
        resolve(compacted || cleaned);
      } catch (err) {
        resolve(reader.result as string);
      }
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}
