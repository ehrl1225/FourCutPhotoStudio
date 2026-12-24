import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import type { CameraCrop } from '../types';
import {
  getCameraBrightnessCssFilter,
  getSafeCameraCrop,
  hasActiveCameraCrop,
} from '../utils/cameraCrop';

interface CroppedCameraVideoProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  stream: MediaStream | null;
  mirror: boolean;
  crop: CameraCrop;
  brightness?: number;
  fallbackResolution?: { width: number; height: number } | null;
  /**
   * 'cropped' = fills container with exact cropped area (WYSIWYG).
   * 'guide'   = shows full raw video (contain) with shaded crop guides so operator can align black bars.
   */
  viewMode?: 'cropped' | 'guide';
  onVideoDimensions?: (dims: { width: number; height: number }) => void;
}

export function CroppedCameraVideo({
  videoRef,
  stream,
  mirror,
  crop,
  brightness = 0,
  fallbackResolution,
  viewMode = 'cropped',
  onVideoDimensions,
}: CroppedCameraVideoProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const [videoSize, setVideoSize] = useState<{ width: number; height: number } | null>(
    fallbackResolution ?? null
  );

  // Bind MediaStream to <video>
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (stream) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {
        // muted autoplay
      });
    } else {
      videoEl.srcObject = null;
    }
  }, [stream, videoRef]);

  // Track container size for pixel-exact cover/contain layout
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      setContainerSize({ width: el.clientWidth, height: el.clientHeight });
    };
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Track actual decoded video dimensions
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const syncDims = () => {
      if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
        const dims = { width: videoEl.videoWidth, height: videoEl.videoHeight };
        setVideoSize(dims);
        onVideoDimensions?.(dims);
      }
    };
    syncDims();
    videoEl.addEventListener('loadedmetadata', syncDims);
    videoEl.addEventListener('resize', syncDims);
    return () => {
      videoEl.removeEventListener('loadedmetadata', syncDims);
      videoEl.removeEventListener('resize', syncDims);
    };
  }, [onVideoDimensions, stream, videoRef]);

  const srcW = videoSize?.width || fallbackResolution?.width || 0;
  const srcH = videoSize?.height || fallbackResolution?.height || 0;
  const cw = containerSize.width;
  const ch = containerSize.height;

  const canComputeExact = srcW > 0 && srcH > 0 && cw > 0 && ch > 0;
  const safeCrop = canComputeExact ? getSafeCameraCrop(srcW, srcH, crop) : null;
  const isCropActive = hasActiveCameraCrop(crop);

  let videoClassName = `h-full w-full object-cover ${mirror ? '-scale-x-100' : ''}`;
  let videoStyle: CSSProperties | undefined;
  let guideOverlay: {
    drawLeft: number;
    drawTop: number;
    drawW: number;
    drawH: number;
    topPx: number;
    bottomPx: number;
    leftPx: number;
    rightPx: number;
  } | null = null;

  if (viewMode === 'guide' && canComputeExact && safeCrop) {
    const scale = Math.min(cw / srcW, ch / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const drawLeft = (cw - drawW) / 2;
    const drawTop = (ch - drawH) / 2;

    const visualLeftCrop = mirror ? safeCrop.right : safeCrop.left;
    const visualRightCrop = mirror ? safeCrop.left : safeCrop.right;

    videoClassName = '';
    videoStyle = {
      position: 'absolute',
      left: `${drawLeft}px`,
      top: `${drawTop}px`,
      width: `${drawW}px`,
      height: `${drawH}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      transform: mirror ? 'scaleX(-1)' : undefined,
    };

    guideOverlay = {
      drawLeft,
      drawTop,
      drawW,
      drawH,
      topPx: safeCrop.top * scale,
      bottomPx: safeCrop.bottom * scale,
      leftPx: visualLeftCrop * scale,
      rightPx: visualRightCrop * scale,
    };
  } else if (canComputeExact && safeCrop && isCropActive) {
    const scale = Math.max(cw / safeCrop.sw, ch / safeCrop.sh);
    const vidW = srcW * scale;
    const vidH = srcH * scale;
    const centerX = mirror
      ? (srcW - safeCrop.sx - safeCrop.sw / 2) * scale
      : (safeCrop.sx + safeCrop.sw / 2) * scale;
    const centerY = (safeCrop.sy + safeCrop.sh / 2) * scale;
    const offsetX = cw / 2 - centerX;
    const offsetY = ch / 2 - centerY;

    videoClassName = '';
    videoStyle = {
      position: 'absolute',
      left: `${offsetX}px`,
      top: `${offsetY}px`,
      width: `${vidW}px`,
      height: `${vidH}px`,
      maxWidth: 'none',
      maxHeight: 'none',
      transform: mirror ? 'scaleX(-1)' : undefined,
    };
  }

  const brightnessFilter = getCameraBrightnessCssFilter(brightness);
  const mergedVideoStyle: CSSProperties | undefined =
    brightnessFilter !== 'none'
      ? { ...(videoStyle ?? {}), filter: brightnessFilter }
      : videoStyle;

  return (
    <div ref={containerRef} className="relative h-full w-full overflow-hidden bg-black">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={videoClassName}
        style={mergedVideoStyle}
      />

      {guideOverlay && (
        <div
          className="pointer-events-none absolute"
          style={{
            left: `${guideOverlay.drawLeft}px`,
            top: `${guideOverlay.drawTop}px`,
            width: `${guideOverlay.drawW}px`,
            height: `${guideOverlay.drawH}px`,
          }}
        >
          {guideOverlay.topPx > 0 && (
            <div
              className="absolute inset-x-0 top-0 border-b border-dashed border-rose-400 bg-rose-600/35"
              style={{ height: `${guideOverlay.topPx}px` }}
            />
          )}
          {guideOverlay.bottomPx > 0 && (
            <div
              className="absolute inset-x-0 bottom-0 border-t border-dashed border-rose-400 bg-rose-600/35"
              style={{ height: `${guideOverlay.bottomPx}px` }}
            />
          )}
          {guideOverlay.leftPx > 0 && (
            <div
              className="absolute inset-y-0 left-0 border-r border-dashed border-rose-400 bg-rose-600/35"
              style={{ width: `${guideOverlay.leftPx}px` }}
            />
          )}
          {guideOverlay.rightPx > 0 && (
            <div
              className="absolute inset-y-0 right-0 border-l border-dashed border-rose-400 bg-rose-600/35"
              style={{ width: `${guideOverlay.rightPx}px` }}
            />
          )}
          <div
            className="absolute border border-emerald-400/70"
            style={{
              top: `${guideOverlay.topPx}px`,
              left: `${guideOverlay.leftPx}px`,
              right: `${guideOverlay.rightPx}px`,
              bottom: `${guideOverlay.bottomPx}px`,
            }}
          />
        </div>
      )}
    </div>
  );
}
