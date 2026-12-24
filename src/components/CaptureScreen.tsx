import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  FlipHorizontal2,
  Grid3X3,
  Layers,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Sun,
} from 'lucide-react';
import type { CameraConfig, FrameDefinition, FrameOverlay } from '../types';
import type { UseCameraResult } from '../hooks/useCamera';
import { formatCropSummary } from '../utils/cameraCrop';
import { CroppedCameraVideo } from './CroppedCameraVideo';
import { playCompleteChime, playCountdownBeep, playShutterSound } from '../utils/sound';

interface CaptureScreenProps {
  frame: FrameDefinition;
  overlay: FrameOverlay | null;
  camera: UseCameraResult;
  cameraConfig: CameraConfig;
  onUpdateCameraConfig: (patch: Partial<CameraConfig>) => void;
  cuts: Array<string | null>;
  savedCutFlags: boolean[];
  initialSlotIndex: number; // 0..3 (supports single-cut retake)
  singleRetakeMode: boolean;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onCutCaptured: (slotIndex: number, dataUrl: string) => void;
  onBackToFrames: () => void;
  onFinishToResult: () => void;
}

export function CaptureScreen({
  frame,
  overlay,
  camera,
  cameraConfig,
  onUpdateCameraConfig,
  cuts,
  savedCutFlags,
  initialSlotIndex,
  singleRetakeMode,
  isFullscreen,
  onToggleFullscreen,
  onCutCaptured,
  onBackToFrames,
  onFinishToResult,
}: CaptureScreenProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [activeSlot, setActiveSlot] = useState<number>(initialSlotIndex);
  const [phase, setPhase] = useState<'ready' | 'countdown' | 'review' | 'done'>('ready');
  const [countdownNum, setCountdownNum] = useState<number>(0);
  const [showFlash, setShowFlash] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [showOverlayGuide, setShowOverlayGuide] = useState(true);
  const [reviewSnapshot, setReviewSnapshot] = useState<string | null>(null);
  const [autoRunning, setAutoRunning] = useState<boolean>(false);

  const timerRef = useRef<number | null>(null);
  const cutsRef = useRef(cuts);
  cutsRef.current = cuts;

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearPendingTimer();
  }, [clearPendingTimer]);

  // Compute next unfilled slot index
  const findNextEmptySlot = useCallback((currentIdx: number, latestCuts: Array<string | null>) => {
    if (singleRetakeMode) return -1;
    for (let i = currentIdx + 1; i < 4; i++) {
      if (!latestCuts[i]) return i;
    }
    for (let i = 0; i < 4; i++) {
      if (!latestCuts[i]) return i;
    }
    return -1;
  }, [singleRetakeMode]);

  const snapCurrentSlot = useCallback(
    (slotIdx: number, continueAuto: boolean) => {
      const dataUrl = camera.captureSnapshot(videoRef.current, cameraConfig.mirror);
      if (!dataUrl) return;

      if (cameraConfig.soundEnabled) {
        playShutterSound();
      }
      setShowFlash(true);
      window.setTimeout(() => setShowFlash(false), 380);

      setReviewSnapshot(dataUrl);
      setPhase('review');

      const nextCuts = [...cutsRef.current];
      nextCuts[slotIdx] = dataUrl;
      onCutCaptured(slotIdx, dataUrl);

      clearPendingTimer();
      timerRef.current = window.setTimeout(() => {
        setReviewSnapshot(null);
        const nextEmpty = findNextEmptySlot(slotIdx, nextCuts);
        if (nextEmpty === -1) {
          setAutoRunning(false);
          setPhase('done');
          if (cameraConfig.soundEnabled) {
            playCompleteChime();
          }
          // Auto-advance to Result after a brief beat so operator sees all 4 cuts filled
          timerRef.current = window.setTimeout(() => {
            onFinishToResult();
          }, 900);
        } else {
          setActiveSlot(nextEmpty);
          if (continueAuto && cameraConfig.countdownSeconds > 0) {
            startCountdownForSlot(nextEmpty, true);
          } else {
            setPhase('ready');
          }
        }
      }, 1150);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      camera,
      cameraConfig.mirror,
      cameraConfig.soundEnabled,
      cameraConfig.countdownSeconds,
      clearPendingTimer,
      findNextEmptySlot,
      onCutCaptured,
      onFinishToResult,
    ]
  );

  const startCountdownForSlot = useCallback(
    (slotIdx: number, continueAuto: boolean) => {
      clearPendingTimer();
      const totalSeconds = cameraConfig.countdownSeconds;
      if (totalSeconds === 0) {
        snapCurrentSlot(slotIdx, false);
        return;
      }

      setPhase('countdown');
      setAutoRunning(continueAuto);

      const tick = (remaining: number) => {
        setCountdownNum(remaining);
        if (cameraConfig.soundEnabled && remaining <= 3) {
          playCountdownBeep(remaining);
        }
        if (remaining <= 1) {
          timerRef.current = window.setTimeout(() => {
            setCountdownNum(0);
            snapCurrentSlot(slotIdx, continueAuto);
          }, 950);
        } else {
          timerRef.current = window.setTimeout(() => {
            tick(remaining - 1);
          }, 980);
        }
      };

      tick(totalSeconds);
    },
    [cameraConfig.countdownSeconds, cameraConfig.soundEnabled, clearPendingTimer, snapCurrentSlot]
  );

  const handleStartAutoShoot = useCallback(() => {
    if (camera.status !== 'ready') return;
    if (phase === 'countdown') {
      // Pause
      clearPendingTimer();
      setAutoRunning(false);
      setPhase('ready');
      setCountdownNum(0);
      return;
    }
    if (phase === 'review') return;

    const targetSlot =
      cuts[activeSlot] && !singleRetakeMode
        ? Math.max(0, findNextEmptySlot(-1, cuts))
        : activeSlot;
    setActiveSlot(targetSlot);
    startCountdownForSlot(targetSlot, !singleRetakeMode);
  }, [
    activeSlot,
    camera.status,
    clearPendingTimer,
    cuts,
    findNextEmptySlot,
    phase,
    singleRetakeMode,
    startCountdownForSlot,
  ]);

  const handleInstantSnap = () => {
    if (camera.status !== 'ready' || phase === 'review') return;
    clearPendingTimer();
    setCountdownNum(0);
    snapCurrentSlot(activeSlot, false);
  };

  const handleSelectSlotForRetake = (slotIdx: number) => {
    clearPendingTimer();
    setAutoRunning(false);
    setCountdownNum(0);
    setReviewSnapshot(null);
    setActiveSlot(slotIdx);
    setPhase('ready');
  };

  // Spacebar shortcut for shutter / start countdown
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        handleStartAutoShoot();
      } else if (e.code === 'Escape' && phase === 'countdown') {
        clearPendingTimer();
        setAutoRunning(false);
        setPhase('ready');
        setCountdownNum(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clearPendingTimer, handleStartAutoShoot, phase]);

  const completedCount = cuts.filter(Boolean).length;
  const activeSlotSpec = frame.slots[activeSlot] || frame.slots[0];
  const slotAspect = `${activeSlotSpec.width} / ${activeSlotSpec.height}`;

  return (
    <div className="mx-auto w-full max-w-[1380px] px-6 py-6">
      {/* Top Studio Info Strip */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              clearPendingTimer();
              onBackToFrames();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            프레임 변경
          </button>
          <div>
            <h1 className="text-lg font-bold text-white">{frame.name}</h1>
            <div className="flex items-center gap-2 font-mono text-xs text-zinc-400 tabular-nums">
              <span>
                현재 컷 {activeSlot + 1} / 4
              </span>
              <span aria-hidden="true">·</span>
              <span>촬영 완료 {completedCount}/4</span>
              <span aria-hidden="true">·</span>
              <span>
                {cameraConfig.countdownSeconds > 0
                  ? `${cameraConfig.countdownSeconds}초 카운트다운`
                  : '수동 셔터'}
              </span>
              {overlay && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-rose-300">{overlay.name}</span>
                </>
              )}
              {formatCropSummary(cameraConfig.crop) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>여백 자름 {formatCropSummary(cameraConfig.crop)}</span>
                </>
              )}
              {cameraConfig.brightness !== 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    밝기{' '}
                    {cameraConfig.brightness > 0
                      ? `+${cameraConfig.brightness}%`
                      : `${cameraConfig.brightness}%`}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
            {isFullscreen ? '창 모드' : '전체화면'}
          </button>
          {overlay && (
            <button
              type="button"
              onClick={() => setShowOverlayGuide((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                showOverlayGuide
                  ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                  : 'border-white/15 text-zinc-400 hover:text-white'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              오버레이 표시
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              showGrid
                ? 'border-white/30 bg-white/10 text-white'
                : 'border-white/15 text-zinc-400 hover:text-white'
            }`}
          >
            <Grid3X3 className="h-3.5 w-3.5" />
            구도 가이드
          </button>
          <button
            type="button"
            onClick={() => onUpdateCameraConfig({ mirror: !cameraConfig.mirror })}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              cameraConfig.mirror
                ? 'border-white/30 bg-white/10 text-white'
                : 'border-white/15 text-zinc-400 hover:text-white'
            }`}
          >
            <FlipHorizontal2 className="h-3.5 w-3.5" />
            좌우 반전
          </button>
        </div>
      </div>

      {/* Main Capture Grid */}
      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* Left: Live Viewfinder */}
        <div className="flex flex-col items-center rounded-2xl border border-white/10 bg-[#141418] p-5 lg:col-span-7">
          <div
            className="relative w-full max-w-[460px] overflow-hidden rounded-xl border border-white/15 bg-[#0B0B0D]"
            style={{ aspectRatio: slotAspect }}
          >
            {camera.status === 'ready' && camera.stream ? (
              <CroppedCameraVideo
                videoRef={videoRef}
                stream={camera.stream}
                mirror={cameraConfig.mirror}
                crop={cameraConfig.crop}
                brightness={cameraConfig.brightness}
                fallbackResolution={camera.actualResolution}
                viewMode="cropped"
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-6 text-center">
                <Camera className="h-10 w-10 text-zinc-500" />
                <p className="mt-3 text-sm text-zinc-300">
                  {camera.errorMessage || '카메라 신호를 기다리는 중입니다...'}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCameraConfig({ useVirtualTestCamera: true })
                  }
                  className="mt-4 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-zinc-200"
                >
                  가상 테스트 카메라로 촬영하기
                </button>
              </div>
            )}

            {/* Pixel-aligned live slot overlay over viewfinder so subjects can pose with the character */}
            {overlay && showOverlayGuide && camera.status === 'ready' && phase !== 'review' && (
              <img
                src={overlay.imageUrl}
                alt={`${overlay.name} CUT 0${activeSlot + 1} 가이드`}
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute select-none"
                style={{
                  width: `${(frame.canvasWidth / activeSlotSpec.width) * 100}%`,
                  height: `${(frame.canvasHeight / activeSlotSpec.height) * 100}%`,
                  left: `${-(activeSlotSpec.x / activeSlotSpec.width) * 100}%`,
                  top: `${-(activeSlotSpec.y / activeSlotSpec.height) * 100}%`,
                  maxWidth: 'none',
                  maxHeight: 'none',
                }}
              />
            )}

            {/* Rule of thirds guide */}
            {showGrid && phase !== 'review' && camera.status === 'ready' && (
              <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                {Array.from({ length: 9 }).map((_, idx) => (
                  <div key={idx} className="border border-white/[0.12]" />
                ))}
              </div>
            )}

            {/* Review captured photo briefly (with selected overlay layered on top) */}
            {phase === 'review' && reviewSnapshot && (
              <div className="absolute inset-0 overflow-hidden bg-black">
                <img
                  src={reviewSnapshot}
                  alt={`촬영된 ${activeSlot + 1}번째 컷`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
                {overlay && (
                  <img
                    src={overlay.imageUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="pointer-events-none absolute select-none"
                    style={{
                      width: `${(frame.canvasWidth / activeSlotSpec.width) * 100}%`,
                      height: `${(frame.canvasHeight / activeSlotSpec.height) * 100}%`,
                      left: `${-(activeSlotSpec.x / activeSlotSpec.width) * 100}%`,
                      top: `${-(activeSlotSpec.y / activeSlotSpec.height) * 100}%`,
                      maxWidth: 'none',
                      maxHeight: 'none',
                    }}
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent px-4 py-4">
                  <div className="flex items-center justify-between text-xs font-semibold text-white">
                    <span>CUT 0{activeSlot + 1} 촬영 완료</span>
                    <span className="font-mono text-emerald-300">자동 저장됨</span>
                  </div>
                </div>
              </div>
            )}

            {/* Giant Countdown 3 - 2 - 1 Overlay */}
            {phase === 'countdown' && countdownNum > 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/20">
                <div
                  key={`${activeSlot}-${countdownNum}`}
                  className="animate-countdown-pop font-mono text-[128px] font-bold leading-none text-white tabular-nums drop-shadow-[0_8px_32px_rgba(0,0,0,0.75)]"
                >
                  {countdownNum}
                </div>
                <span className="mt-2 font-mono text-sm font-medium tracking-wide text-white/90 drop-shadow">
                  CUT 0{activeSlot + 1} · 카메라를 바라봐 주세요
                </span>
              </div>
            )}

            {/* Top HUD overlay inside viewfinder */}
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between bg-gradient-to-b from-black/70 to-transparent px-4 py-3 text-xs font-medium text-white">
              <span className="font-mono tabular-nums">CUT 0{activeSlot + 1} / 04</span>
              <span className="font-mono text-white/75">
                {phase === 'countdown'
                  ? '카운트다운'
                  : phase === 'review'
                    ? '저장 중'
                    : '촬영 대기'}
              </span>
            </div>

            {/* White shutter flash */}
            {showFlash && (
              <div className="animate-shutter-flash pointer-events-none absolute inset-0 bg-white" />
            )}
          </div>

          {/* Primary Shutter Controls */}
          <div className="mt-5 flex w-full max-w-[460px] flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleStartAutoShoot}
              disabled={camera.status !== 'ready' || phase === 'review'}
              className={`inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-semibold transition-colors disabled:opacity-40 whitespace-nowrap ${
                phase === 'countdown'
                  ? 'border border-white/20 bg-white/10 text-white hover:bg-white/15'
                  : 'bg-rose-600 text-white hover:bg-rose-500'
              }`}
            >
              {phase === 'countdown' ? (
                <>
                  <Pause className="h-4 w-4" />
                  카운트다운 일시정지
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  {singleRetakeMode
                    ? `CUT 0${activeSlot + 1} 재촬영 시작 (Space)`
                    : autoRunning
                      ? '연속 촬영 계속'
                      : cameraConfig.countdownSeconds > 0
                        ? `4컷 연속 촬영 시작 (${cameraConfig.countdownSeconds}초 · Space)`
                        : `CUT 0${activeSlot + 1} 촬영 (Space)`}
                </>
              )}
            </button>

            {cameraConfig.countdownSeconds > 0 && phase !== 'countdown' && (
              <button
                type="button"
                onClick={handleInstantSnap}
                disabled={camera.status !== 'ready' || phase === 'review'}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-4 py-3.5 text-xs font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
              >
                <Camera className="h-4 w-4" />
                즉시 촬영
              </button>
            )}
          </div>

          {/* Live Capture Brightness Slider right under viewfinder */}
          <div className="mt-4 flex w-full max-w-[460px] items-center gap-3 rounded-xl border border-white/10 bg-[#0B0B0D] px-4 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-300 whitespace-nowrap">
              <Sun className="h-3.5 w-3.5 text-zinc-300" />
              <span>촬영 밝기</span>
            </div>
            <input
              type="range"
              min={-40}
              max={40}
              step={2}
              value={cameraConfig.brightness}
              onChange={(e) =>
                onUpdateCameraConfig({ brightness: Number(e.target.value) })
              }
              aria-label="촬영 화면 밝기 조절"
              className="flex-1 accent-rose-600"
            />
            <span className="w-11 text-right font-mono text-xs font-semibold text-white tabular-nums">
              {cameraConfig.brightness > 0
                ? `+${cameraConfig.brightness}%`
                : `${cameraConfig.brightness}%`}
            </span>
            {cameraConfig.brightness !== 0 && (
              <button
                type="button"
                onClick={() => onUpdateCameraConfig({ brightness: 0 })}
                className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                0%
              </button>
            )}
          </div>
        </div>

        {/* Right: Live Frame Assembly Preview + 4 Cut Slots */}
        <div className="flex flex-col gap-5 rounded-2xl border border-white/10 bg-[#141418] p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">실시간 프레임 미리보기</h2>
            <span className="font-mono text-xs text-zinc-400 tabular-nums">
              {completedCount} / 4 완료
            </span>
          </div>

          {/* Live mini frame assembling as photos are taken */}
          <div className="flex justify-center rounded-xl border border-white/10 bg-[#0B0B0D] p-4">
            <div
              className="relative w-full max-w-[230px] overflow-hidden rounded-md bg-white shadow-lg"
              style={{ aspectRatio: `${frame.canvasWidth} / ${frame.canvasHeight}` }}
            >
              {frame.compositeMode === 'over-frame' && (
                <img
                  src={frame.imageUrl}
                  alt={frame.name}
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              )}

              {frame.slots.map((slot, idx) => {
                const cut = cuts[idx];
                const isCurrent = idx === activeSlot;
                return (
                  <button
                    key={slot.index}
                    type="button"
                    onClick={() => handleSelectSlotForRetake(idx)}
                    title={`CUT 0${slot.index} 선택`}
                    style={{
                      left: `${(slot.x / frame.canvasWidth) * 100}%`,
                      top: `${(slot.y / frame.canvasHeight) * 100}%`,
                      width: `${(slot.width / frame.canvasWidth) * 100}%`,
                      height: `${(slot.height / frame.canvasHeight) * 100}%`,
                    }}
                    className={`absolute overflow-hidden transition-all ${
                      isCurrent ? 'ring-2 ring-rose-500 ring-inset' : ''
                    }`}
                  >
                    {cut ? (
                      <img
                        src={cut}
                        alt={`CUT 0${slot.index}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-zinc-200/90 font-mono text-xs font-bold text-zinc-600">
                        0{slot.index}
                      </div>
                    )}
                  </button>
                );
              })}

              {frame.compositeMode === 'under-frame' && (
                <img
                  src={frame.imageUrl}
                  alt={frame.name}
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              )}

              {overlay && (
                <img
                  src={overlay.imageUrl}
                  alt={overlay.name}
                  referrerPolicy="no-referrer"
                  className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
              )}
            </div>
          </div>

          {/* 4 Cut Strip with Retake Buttons & Auto-Save Indicators */}
          <div className="grid grid-cols-4 gap-2.5">
            {cuts.map((cut, idx) => {
              const isCurrent = idx === activeSlot;
              const slotSpec = frame.slots[idx] || frame.slots[0];
              return (
                <div
                  key={idx}
                  className={`flex flex-col overflow-hidden rounded-lg border transition-colors ${
                    isCurrent
                      ? 'border-rose-500 bg-rose-500/10'
                      : 'border-white/10 bg-[#0B0B0D]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSlotForRetake(idx)}
                    className="relative aspect-[4/5] w-full overflow-hidden bg-zinc-900"
                  >
                    {cut ? (
                      <img
                        src={cut}
                        alt={`컷 ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center font-mono text-xs text-zinc-500">
                        0{idx + 1}
                      </div>
                    )}
                    {overlay && slotSpec && (
                      <img
                        src={overlay.imageUrl}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="pointer-events-none absolute select-none"
                        style={{
                          width: `${(frame.canvasWidth / slotSpec.width) * 100}%`,
                          height: `${(frame.canvasHeight / slotSpec.height) * 100}%`,
                          left: `${-(slotSpec.x / slotSpec.width) * 100}%`,
                          top: `${-(slotSpec.y / slotSpec.height) * 100}%`,
                          maxWidth: 'none',
                          maxHeight: 'none',
                        }}
                      />
                    )}
                    {savedCutFlags[idx] && (
                      <span
                        title="원본 자동 저장됨"
                        className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-600 text-white"
                      >
                        <Check className="h-2.5 w-2.5" />
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSlotForRetake(idx)}
                    className="flex items-center justify-center gap-1 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {cut ? '재촬영' : `${idx + 1}번`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* Go to Result Button once 4 cuts ready */}
          <button
            type="button"
            onClick={() => {
              clearPendingTimer();
              onFinishToResult();
            }}
            disabled={completedCount < 4}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-35 whitespace-nowrap"
          >
            결과 확인 및 출력하기
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
