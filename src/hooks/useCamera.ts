import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraConfig, CameraDeviceInfo } from '../types';
import {
  getCameraBrightnessCssFilter,
  getSafeCameraCrop,
} from '../utils/cameraCrop';
import { drawVirtualStudioFrame } from '../utils/compositor';

const RESOLUTION_MAP = {
  hd: { width: 1280, height: 720 },
  fhd: { width: 1920, height: 1080 },
  uhd: { width: 3840, height: 2160 },
};

export interface UseCameraResult {
  devices: CameraDeviceInfo[];
  stream: MediaStream | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  actualResolution: { width: number; height: number } | null;
  refreshDevices: () => Promise<void>;
  startCamera: () => Promise<void>;
  stopCamera: () => void;
  captureSnapshot: (videoEl: HTMLVideoElement | null, mirror: boolean) => string | null;
}

export function useCamera(config: CameraConfig, active: boolean): UseCameraResult {
  const [devices, setDevices] = useState<CameraDeviceInfo[]>([]);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actualResolution, setActualResolution] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const virtualRafRef = useRef<number | null>(null);
  const virtualCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const stopCamera = useCallback(() => {
    if (virtualRafRef.current !== null) {
      cancelAnimationFrame(virtualRafRef.current);
      virtualRafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setStream(null);
    setActualResolution(null);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setDevices([]);
      return;
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = list
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `연결된 카메라 ${idx + 1}`,
        }));
      setDevices(videoInputs);
    } catch {
      setDevices([]);
    }
  }, []);

  const startVirtualStream = useCallback(() => {
    stopCamera();
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 960;
    virtualCanvasRef.current = canvas;
    const ctx = canvas.getContext('2d');
    const startTime = performance.now();

    const tick = (now: number) => {
      if (ctx) {
        drawVirtualStudioFrame(ctx, canvas.width, canvas.height, now - startTime);
      }
      virtualRafRef.current = requestAnimationFrame(tick);
    };
    virtualRafRef.current = requestAnimationFrame(tick);

    const mediaStream = canvas.captureStream(30);
    streamRef.current = mediaStream;
    setStream(mediaStream);
    setActualResolution({ width: canvas.width, height: canvas.height });
    setStatus('ready');
    setErrorMessage(null);
  }, [stopCamera]);

  const startCamera = useCallback(async () => {
    if (config.useVirtualTestCamera) {
      startVirtualStream();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('error');
      setErrorMessage(
        '이 브라우저에서 카메라 API를 사용할 수 없습니다. 아래 "가상 테스트 카메라" 모드로 워크플로우를 테스트할 수 있습니다.'
      );
      return;
    }

    stopCamera();
    setStatus('loading');
    setErrorMessage(null);

    const targetRes = RESOLUTION_MAP[config.resolution] || RESOLUTION_MAP.fhd;

    const tryConstraints = async (constraints: MediaStreamConstraints) => {
      return navigator.mediaDevices.getUserMedia(constraints);
    };

    try {
      let mediaStream: MediaStream;
      try {
        mediaStream = await tryConstraints({
          video: {
            deviceId: config.deviceId ? { exact: config.deviceId } : undefined,
            width: { ideal: targetRes.width },
            height: { ideal: targetRes.height },
          },
          audio: false,
        });
      } catch {
        // Fallback to relaxed constraints if exact device or resolution fails
        mediaStream = await tryConstraints({
          video: config.deviceId ? { deviceId: { ideal: config.deviceId } } : true,
          audio: false,
        });
      }

      streamRef.current = mediaStream;
      setStream(mediaStream);

      const track = mediaStream.getVideoTracks()[0];
      const settings = track?.getSettings();
      if (settings?.width && settings?.height) {
        setActualResolution({ width: settings.width, height: settings.height });
      }
      setStatus('ready');
      setErrorMessage(null);

      // Re-enumerate now that permissions are granted so real device labels populate
      await refreshDevices();
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? '카메라 접근 권한이 거부되었습니다. 브라우저 주소창에서 카메라 권한을 허용하거나 가상 테스트 카메라를 켜주세요.'
          : err instanceof DOMException && err.name === 'NotFoundError'
            ? '연결된 물리 카메라를 찾지 못했습니다. USB/웹캠을 연결하거나 가상 테스트 카메라로 테스트하세요.'
            : '카메라를 연결하는 중 오류가 발생했습니다. 다른 프로그램이 카메라를 점유 중인지 확인하세요.';
      setStatus('error');
      setErrorMessage(msg);
      await refreshDevices();
    }
  }, [
    config.deviceId,
    config.resolution,
    config.useVirtualTestCamera,
    refreshDevices,
    startVirtualStream,
    stopCamera,
  ]);

  useEffect(() => {
    if (active) {
      void startCamera();
    } else {
      stopCamera();
      setStatus('idle');
    }
    return () => {
      stopCamera();
    };
  }, [active, startCamera, stopCamera]);

  useEffect(() => {
    const handleDeviceChange = () => {
      void refreshDevices();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange);
    };
  }, [refreshDevices]);

  const captureSnapshot = useCallback(
    (videoEl: HTMLVideoElement | null, mirror: boolean): string | null => {
      const brightnessFilter = getCameraBrightnessCssFilter(config.brightness);

      if (config.useVirtualTestCamera && virtualCanvasRef.current) {
        const src = virtualCanvasRef.current;
        const safe = getSafeCameraCrop(src.width, src.height, config.crop);
        const out = document.createElement('canvas');
        out.width = safe.sw;
        out.height = safe.sh;
        const ctx = out.getContext('2d');
        if (!ctx) return null;
        if (brightnessFilter !== 'none') {
          ctx.filter = brightnessFilter;
        }
        if (mirror) {
          ctx.translate(out.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(src, safe.sx, safe.sy, safe.sw, safe.sh, 0, 0, safe.sw, safe.sh);
        return out.toDataURL('image/jpeg', 0.95);
      }

      if (!videoEl || !videoEl.videoWidth || !videoEl.videoHeight) {
        return null;
      }

      const safe = getSafeCameraCrop(videoEl.videoWidth, videoEl.videoHeight, config.crop);
      const out = document.createElement('canvas');
      out.width = safe.sw;
      out.height = safe.sh;
      const ctx = out.getContext('2d');
      if (!ctx) return null;

      if (brightnessFilter !== 'none') {
        ctx.filter = brightnessFilter;
      }
      if (mirror) {
        ctx.translate(out.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(videoEl, safe.sx, safe.sy, safe.sw, safe.sh, 0, 0, safe.sw, safe.sh);
      return out.toDataURL('image/jpeg', 0.95);
    },
    [config.brightness, config.crop, config.useVirtualTestCamera]
  );

  return {
    devices,
    stream,
    status,
    errorMessage,
    actualResolution,
    refreshDevices,
    startCamera,
    stopCamera,
    captureSnapshot,
  };
}
