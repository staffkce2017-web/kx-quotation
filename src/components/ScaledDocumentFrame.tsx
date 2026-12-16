import React, { useEffect, useRef, useState } from 'react';

interface ScaledDocumentFrameProps {
  children: React.ReactNode;
  baseWidth?: number;
  className?: string;
}

/**
 * Scales fixed-width A4 documents (default 820px) proportionally to fit
 * mobile / LINE In-App Browser viewports without horizontal clipping,
 * while automatically resetting to full unscaled layout on desktop and print.
 */
export const ScaledDocumentFrame: React.FC<ScaledDocumentFrameProps> = ({
  children,
  baseWidth = 820,
  className = '',
}) => {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState<number>(() => {
    if (typeof window === 'undefined') return 1;
    const avail = Math.max(280, window.innerWidth - 20);
    return avail < baseWidth ? Math.max(0.32, avail / baseWidth) : 1;
  });
  const [innerHeight, setInnerHeight] = useState<number>(0);

  useEffect(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    let rafId: number | null = null;
    let isPrinting =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('print').matches
        : false;

    const measureNow = () => {
      rafId = null;
      if (isPrinting) return;
      const outerWidth =
        outer.clientWidth || (typeof window !== 'undefined' ? window.innerWidth - 20 : baseWidth);
      const nextScale =
        outerWidth > 0 && outerWidth < baseWidth ? Math.max(0.32, outerWidth / baseWidth) : 1;

      setScale((prev) => (Math.abs(prev - nextScale) >= 0.002 ? nextScale : prev));

      const measuredHeight = inner.offsetHeight || inner.scrollHeight || 0;
      if (measuredHeight > 0) {
        setInnerHeight((prev) => (Math.abs(prev - measuredHeight) >= 1 ? measuredHeight : prev));
      }
    };

    const scheduleMeasure = () => {
      if (isPrinting || rafId !== null) return;
      if (typeof requestAnimationFrame !== 'undefined') {
        rafId = requestAnimationFrame(measureNow);
      } else {
        measureNow();
      }
    };

    measureNow();

    const handleBeforePrint = () => {
      isPrinting = true;
      if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const handleAfterPrint = () => {
      isPrinting = false;
      scheduleMeasure();
    };

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => scheduleMeasure());
      ro.observe(outer);
      ro.observe(inner);
    }
    window.addEventListener('resize', scheduleMeasure);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(rafId);
      }
      if (ro) ro.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [baseWidth]);

  const isScaled = scale < 0.995;
  const scaledWidth = Math.round(baseWidth * scale);
  const scaledHeight = innerHeight > 0 ? Math.ceil(innerHeight * scale) : undefined;

  return (
    <div
      ref={outerRef}
      className={`w-full flex justify-center print:block print:w-full ${className}`}
    >
      <div
        className="scaled-doc-outer relative bg-white shadow-2xl rounded-xs border border-neutral-300 overflow-hidden print:shadow-none print:border-none print:m-0 print:p-0 print:overflow-visible"
        style={
          isScaled
            ? {
                width: `${scaledWidth}px`,
                height: scaledHeight ? `${scaledHeight}px` : 'auto',
              }
            : {
                width: `${baseWidth}px`,
                maxWidth: '100%',
              }
        }
      >
        <div
          ref={innerRef}
          className="scaled-doc-inner print:transform-none"
          style={
            isScaled
              ? {
                  width: `${baseWidth}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: 'top left',
                }
              : {
                  width: `${baseWidth}px`,
                }
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
};
