import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Camera,
  Check,
  Crop,
  FlipHorizontal2,
  FolderOpen,
  Maximize2,
  Minimize2,
  Monitor,
  Printer,
  QrCode,
  RefreshCw,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  CameraConfig,
  CameraCrop,
  PaperSize,
  PrintSettings,
  PrinterDevice,
  QrSettings,
} from '../types';
import type { UseCameraResult } from '../hooks/useCamera';
import type { LocalDirectoryHandle } from '../utils/localFolder';
import {
  canPickSaveFolder,
  testQrServerBridge,
  type QrTestResult,
  type RuntimeKind,
} from '../platform/bridge';
import { CroppedCameraVideo } from './CroppedCameraVideo';
import {
  formatCropSummary,
  getSafeCameraCrop,
  hasActiveCameraCrop,
  sanitizeCropValue,
} from '../utils/cameraCrop';
import { generatePrinterTestPage } from '../utils/compositor';
import { playCountdownBeep, playShutterSound } from '../utils/sound';

interface SetupScreenProps {
  camera: UseCameraResult;
  cameraConfig: CameraConfig;
  onUpdateCameraConfig: (patch: Partial<CameraConfig>) => void;
  printers: PrinterDevice[];
  printSettings: PrintSettings;
  onUpdatePrintSettings: (patch: Partial<PrintSettings>) => void;
  onRefreshPrinters: () => void;
  onRunTestPrint: (testPageDataUrl: string) => Promise<void>;
  photosDir: string;
  localFolderHandle: LocalDirectoryHandle | null;
  onPickLocalFolder: () => void;
  qrSettings: QrSettings;
  onUpdateQrSettings: (patch: Partial<QrSettings>) => void;
  runtimeKind: RuntimeKind;
  hostPlatform: string;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onProceedToFrameSelect: () => void;
}

export function SetupScreen({
  camera,
  cameraConfig,
  onUpdateCameraConfig,
  printers,
  printSettings,
  onUpdatePrintSettings,
  onRefreshPrinters,
  onRunTestPrint,
  photosDir,
  localFolderHandle,
  onPickLocalFolder,
  qrSettings,
  onUpdateQrSettings,
  runtimeKind,
  hostPlatform,
  isFullscreen,
  onToggleFullscreen,
  onProceedToFrameSelect,
}: SetupScreenProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [testSnapshot, setTestSnapshot] = useState<string | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [isTestingSound, setIsTestingSound] = useState(false);
  const [isPrintingTest, setIsPrintingTest] = useState(false);
  const [testPrintFeedback, setTestPrintFeedback] = useState<string | null>(null);
  const [testSheetPreview, setTestSheetPreview] = useState<string | null>(null);
  const [showQrGuide, setShowQrGuide] = useState(false);
  const [showDesktopGuide, setShowDesktopGuide] = useState(false);
  const [isTestingQrApi, setIsTestingQrApi] = useState(false);
  const [qrApiResult, setQrApiResult] = useState<QrTestResult | null>(null);
  const [qrApiError, setQrApiError] = useState<string | null>(null);
  const [cropPreviewMode, setCropPreviewMode] = useState<'cropped' | 'guide'>('cropped');
  const [linkVerticalCrop, setLinkVerticalCrop] = useState<boolean>(true);
  const [measuredVideoDims, setMeasuredVideoDims] = useState<{
    width: number;
    height: number;
  } | null>(null);

  useEffect(() => {
    setQrApiResult(null);
    setQrApiError(null);
  }, [qrSettings.mode, qrSettings.externalServerUrl, qrSettings.externalApiKey]);

  const effectiveVideoDims = measuredVideoDims || camera.actualResolution;
  const safeCropInfo = effectiveVideoDims
    ? getSafeCameraCrop(effectiveVideoDims.width, effectiveVideoDims.height, cameraConfig.crop)
    : null;
  const cropSummary = formatCropSummary(cameraConfig.crop);

  const handleUpdateCropSide = (side: keyof CameraCrop, rawVal: string) => {
    const val = sanitizeCropValue(Number(rawVal));
    if (linkVerticalCrop && (side === 'top' || side === 'bottom')) {
      onUpdateCameraConfig({
        crop: { ...cameraConfig.crop, top: val, bottom: val },
      });
      return;
    }
    onUpdateCameraConfig({
      crop: { ...cameraConfig.crop, [side]: val },
    });
  };

  const handleTestShutter = () => {
    if (cameraConfig.soundEnabled) {
      playShutterSound();
    }
    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 360);
    const snap = camera.captureSnapshot(videoRef.current, cameraConfig.mirror);
    if (snap) {
      setTestSnapshot(snap);
    }
  };

  const handleTestSound = () => {
    if (isTestingSound) return;
    setIsTestingSound(true);
    playCountdownBeep(3);
    window.setTimeout(() => playCountdownBeep(2), 550);
    window.setTimeout(() => playCountdownBeep(1), 1100);
    window.setTimeout(() => {
      playShutterSound();
      setIsTestingSound(false);
    }, 1650);
  };

  const handlePrinterSelect = (printerId: string) => {
    const found = printers.find((p) => p.id === printerId);
    if (!found) return;
    onUpdatePrintSettings({
      printerId: found.id,
      printerName: found.name,
      driver: found.driver,
    });
  };

  const handleTestPrint = async () => {
    setIsPrintingTest(true);
    setTestPrintFeedback(null);
    try {
      const sheet = generatePrinterTestPage(
        printSettings.printerName,
        printSettings.paperSize,
        printSettings.borderless
      );
      setTestSheetPreview(sheet);
      await onRunTestPrint(sheet);
      setTestPrintFeedback(
        printSettings.driver === 'browser'
          ? '운영체제 시스템 인쇄 창을 열었습니다. 프린터와 드라이버 설정을 선택한 뒤 인쇄하세요.'
          : printSettings.printerId === 'win:photos-app'
            ? 'Windows 사진 앱으로 테스트 시트를 열었습니다. 사진 앱에서 Ctrl+P를 눌러 인쇄해보세요.'
            : printSettings.printerId === 'win:os-print-dialog'
              ? 'Windows 기본 인쇄 대화상자를 열었습니다. [기본 설정]에서 프린터 드라이버 앱을 확인한 뒤 인쇄하세요.'
              : printSettings.printerId === 'mac:preview-app'
                ? 'macOS 미리보기 앱으로 테스트 시트를 열었습니다. Cmd+P를 눌러 인쇄해보세요.'
                : 'Windows 사진 인쇄 창을 열었습니다. 프린터·용지·드라이버 옵션을 확인한 뒤 인쇄하세요.'
      );
    } catch (err) {
      setTestPrintFeedback(
        err instanceof Error ? err.message : '테스트 출력 중 오류가 발생했습니다.'
      );
    } finally {
      setIsPrintingTest(false);
    }
  };

  const handleTestQrApi = async () => {
    setIsTestingQrApi(true);
    setQrApiResult(null);
    setQrApiError(null);
    try {
      const result = await testQrServerBridge(qrSettings);
      setQrApiResult(result);
    } catch (err) {
      setQrApiError(
        err instanceof Error ? err.message : 'QR 서버 API 연결 테스트에 실패했습니다.'
      );
    } finally {
      setIsTestingQrApi(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1380px] px-6 py-8">
      {/* Page Title & Action Row */}
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <p className="text-xs font-medium text-zinc-400">
            01. 촬영 전 장비 연동 및 출력 캘리브레이션 ·{' '}
            {runtimeKind === 'tauri'
              ? `Tauri 데스크톱 네이티브 (${hostPlatform || 'OS'})`
              : '웹 미리보기 · Tauri v2 데스크톱 패키징 지원'}
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            카메라 · 프린터 테스트
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" />
            ) : (
              <Maximize2 className="h-4 w-4" />
            )}
            {isFullscreen ? '창 모드로 전환 (F11)' : '키오스크 전체화면 (F11)'}
          </button>

          <button
            type="button"
            onClick={onProceedToFrameSelect}
            className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
          >
            프레임 선택으로 이동
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main 2-Column Studio Setup Grid */}
      <div className="grid items-start gap-8 lg:grid-cols-12">
        {/* Left Column: Camera Preview & Diagnostics */}
        <section className="flex flex-col gap-5 rounded-2xl border border-white/10 bg-[#141418] p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">카메라 연동 테스트</h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
                <span>
                  {camera.status === 'ready'
                    ? cameraConfig.useVirtualTestCamera
                      ? '가상 스튜디오 카메라 활성'
                      : '실시간 연결됨'
                    : camera.status === 'loading'
                      ? '카메라 초기화 중'
                      : '연결 대기'}
                </span>
                {effectiveVideoDims && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">
                      {effectiveVideoDims.width} × {effectiveVideoDims.height}
                      {safeCropInfo && hasActiveCameraCrop(cameraConfig.crop)
                        ? ` → ${safeCropInfo.sw} × ${safeCropInfo.sh}`
                        : ''}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>{cameraConfig.mirror ? '좌우 반전 켜짐' : '원본 방향'}</span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void camera.refreshDevices()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                장치 새로고침
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateCameraConfig({
                    useVirtualTestCamera: !cameraConfig.useVirtualTestCamera,
                  })
                }
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  cameraConfig.useVirtualTestCamera
                    ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                    : 'border-white/15 bg-transparent text-zinc-300 hover:bg-white/10'
                }`}
              >
                {cameraConfig.useVirtualTestCamera ? '실제 카메라로 전환' : '가상 카메라 테스트'}
              </button>
            </div>
          </div>

          {/* Camera Device & Resolution Selectors */}
          <div className="grid gap-3 sm:grid-cols-12">
            <label className="flex flex-col gap-1.5 sm:col-span-7">
              <span className="text-xs font-medium text-zinc-400">사용할 카메라 장치</span>
              <select
                value={cameraConfig.deviceId}
                disabled={cameraConfig.useVirtualTestCamera}
                onChange={(e) => onUpdateCameraConfig({ deviceId: e.target.value })}
                className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none disabled:opacity-50"
              >
                <option value="">기본 연결 카메라 (자동 선택)</option>
                {camera.devices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1.5 sm:col-span-5">
              <span className="text-xs font-medium text-zinc-400">입력 해상도</span>
              <select
                value={cameraConfig.resolution}
                disabled={cameraConfig.useVirtualTestCamera}
                onChange={(e) =>
                  onUpdateCameraConfig({
                    resolution: e.target.value as CameraConfig['resolution'],
                  })
                }
                className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none disabled:opacity-50"
              >
                <option value="fhd">Full HD (1920 × 1080)</option>
                <option value="hd">HD (1280 × 720)</option>
                <option value="uhd">4K UHD (3840 × 2160)</option>
              </select>
            </label>
          </div>

          {/* Live Video Preview Viewport */}
          <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-white/10 bg-[#0B0B0D]">
            {camera.status === 'ready' && camera.stream ? (
              <CroppedCameraVideo
                videoRef={videoRef}
                stream={camera.stream}
                mirror={cameraConfig.mirror}
                crop={cameraConfig.crop}
                brightness={cameraConfig.brightness}
                fallbackResolution={camera.actualResolution}
                viewMode={cropPreviewMode}
                onVideoDimensions={setMeasuredVideoDims}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                <Camera className="h-10 w-10 text-zinc-500" />
                <p className="mt-3 text-sm font-medium text-zinc-200">
                  {camera.status === 'loading'
                    ? '카메라 영상을 불러오는 중입니다...'
                    : '연결된 카메라를 확인해주세요'}
                </p>
                {camera.errorMessage && (
                  <p className="mt-2 max-w-md text-xs leading-relaxed text-zinc-400">
                    {camera.errorMessage}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void camera.startCamera()}
                    className="rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-white/15 whitespace-nowrap"
                  >
                    카메라 다시 연결
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateCameraConfig({ useVirtualTestCamera: true })
                    }
                    className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 whitespace-nowrap"
                  >
                    가상 테스트 카메라 켜기
                  </button>
                </div>
              </div>
            )}

            {/* Subtle 4:5 portrait crop guide inside cropped preview */}
            {camera.status === 'ready' && cropPreviewMode === 'cropped' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-[88%] aspect-[698/846] rounded border border-white/35 shadow-[0_0_0_9999px_rgba(0,0,0,0.34)]">
                  <div className="px-2 py-1 font-mono text-[10px] text-white/80">
                    4컷 촬영 영역 (4:5)
                  </div>
                </div>
              </div>
            )}

            {/* Shutter flash overlay */}
            {shutterFlash && (
              <div className="animate-shutter-flash pointer-events-none absolute inset-0 bg-white" />
            )}
          </div>

          {/* Live Camera Brightness Control */}
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-[#0B0B0D] px-4 py-3">
            <div className="flex items-center gap-2">
              <Sun className="h-4 w-4 text-zinc-300" />
              <span className="text-xs font-semibold text-white whitespace-nowrap">
                촬영 밝기 조절
              </span>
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
              aria-label="카메라 촬영 밝기 조절"
              className="min-w-[140px] flex-1 accent-rose-600"
            />
            <span className="w-12 text-right font-mono text-xs font-semibold text-zinc-200 tabular-nums">
              {cameraConfig.brightness > 0
                ? `+${cameraConfig.brightness}%`
                : `${cameraConfig.brightness}%`}
            </span>
            {cameraConfig.brightness !== 0 && (
              <button
                type="button"
                onClick={() => onUpdateCameraConfig({ brightness: 0 })}
                className="rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                초기화
              </button>
            )}
          </div>

          {/* Camera Black-Bar / Margin Crop Controls */}
          <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#0B0B0D] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Crop className="h-4 w-4 text-zinc-300" />
                <span className="text-xs font-semibold text-white">
                  카메라 여백 자르기 (검은 선 제거)
                </span>
                {cropSummary && (
                  <span className="font-mono text-[11px] text-rose-300 tabular-nums">
                    · {cropSummary}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-400 select-none">
                  <input
                    type="checkbox"
                    checked={linkVerticalCrop}
                    onChange={(e) => setLinkVerticalCrop(e.target.checked)}
                    className="h-3.5 w-3.5 accent-rose-600"
                  />
                  상하 동일 적용
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setCropPreviewMode((prev) =>
                      prev === 'cropped' ? 'guide' : 'cropped'
                    )
                  }
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    cropPreviewMode === 'guide'
                      ? 'border-rose-500/60 bg-rose-500/15 text-rose-200'
                      : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  {cropPreviewMode === 'guide' ? '자른 결과 보기' : '원본 자름선 보기'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {(
                [
                  { key: 'top', label: '상단 (px)' },
                  { key: 'bottom', label: '하단 (px)' },
                  { key: 'left', label: '좌측 (px)' },
                  { key: 'right', label: '우측 (px)' },
                ] as const
              ).map(({ key, label }) => (
                <label key={key} className="flex flex-col gap-1">
                  <span className="text-[11px] text-zinc-400">{label}</span>
                  <input
                    type="number"
                    min={0}
                    max={2000}
                    step={1}
                    value={cameraConfig.crop[key]}
                    onChange={(e) => handleUpdateCropSide(key, e.target.value)}
                    className="rounded-lg border border-white/15 bg-[#141418] px-2.5 py-1.5 font-mono text-xs text-white tabular-nums focus:border-rose-500 focus:outline-none"
                  />
                </label>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-zinc-500">빠른 설정:</span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCameraConfig({
                      crop: { top: 0, bottom: 0, left: 0, right: 0 },
                    })
                  }
                  className="rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
                >
                  초기화 (0px)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCameraConfig({
                      crop: { ...cameraConfig.crop, top: 42, bottom: 42 },
                    })
                  }
                  className="rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
                >
                  상하 42px
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCameraConfig({
                      crop: { ...cameraConfig.crop, top: 60, bottom: 60 },
                    })
                  }
                  className="rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
                >
                  상하 60px
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateCameraConfig({
                      crop: { ...cameraConfig.crop, left: 42, right: 42 },
                    })
                  }
                  className="rounded border border-white/15 px-2 py-1 text-[11px] text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
                >
                  좌우 42px
                </button>
              </div>
              {safeCropInfo && effectiveVideoDims && (
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  출력 해상도 {safeCropInfo.sw} × {safeCropInfo.sh}
                </span>
              )}
            </div>
          </div>

          {/* Camera Test Action Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestShutter}
                disabled={camera.status !== 'ready'}
                className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-40 whitespace-nowrap"
              >
                <Camera className="h-3.5 w-3.5" />
                테스트 셔터 촬영
              </button>

              <button
                type="button"
                onClick={handleTestSound}
                disabled={isTestingSound}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
              >
                {cameraConfig.soundEnabled ? (
                  <Volume2 className="h-3.5 w-3.5" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5" />
                )}
                {isTestingSound ? '재생 중 (3·2·1·찰칵)' : '카운트다운 효과음 테스트'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onUpdateCameraConfig({ mirror: !cameraConfig.mirror })}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  cameraConfig.mirror
                    ? 'border-white/30 bg-white/10 text-white'
                    : 'border-white/15 text-zinc-400 hover:text-white'
                }`}
              >
                <FlipHorizontal2 className="h-3.5 w-3.5" />
                좌우 반전
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateCameraConfig({ soundEnabled: !cameraConfig.soundEnabled })
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  cameraConfig.soundEnabled
                    ? 'border-white/30 bg-white/10 text-white'
                    : 'border-white/15 text-zinc-400 hover:text-white'
                }`}
              >
                {cameraConfig.soundEnabled ? '효과음 켜짐' : '효과음 꺼짐'}
              </button>
            </div>
          </div>

          {testSnapshot && (
            <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-[#0B0B0D] p-3">
              <img
                src={testSnapshot}
                alt="카메라 테스트 촬영 결과"
                referrerPolicy="no-referrer"
                className="h-16 w-24 rounded-md object-cover"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  카메라 셔터 캡처 정상 확인
                </div>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {cropSummary
                    ? `여백 자르기(${cropSummary})가 적용된 상태로 저장·합성됩니다.`
                    : '실제 촬영 시 4:5 세로 비율에 맞춰 프레임 빈칸으로 자동 중앙 크롭됩니다.'}
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Printer Settings, Auto-Save & External QR Server */}
        <section className="flex flex-col gap-6 lg:col-span-5">
          {/* Printer Calibration Card */}
          <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-[#141418] p-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-white">운영체제 인쇄 창 설정 및 테스트</h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  앱에서 바로 출력하지 않고 OS 인쇄 창을 띄워 설치된 프린터 드라이버 설정으로 출력합니다
                </p>
              </div>
              <button
                type="button"
                onClick={onRefreshPrinters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                새로고침
              </button>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-zinc-400">인쇄 창 방식 선택</span>
              <select
                value={printSettings.printerId}
                onChange={(e) => handlePrinterSelect(e.target.value)}
                className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              >
                {printers.map((printer) => (
                  <option key={printer.id} value={printer.id}>
                    {printer.name} {printer.isDefault ? '(기본)' : ''}
                  </option>
                ))}
              </select>
              <span className="text-[11px] leading-relaxed text-zinc-400">
                {printers.find((p) => p.id === printSettings.printerId)?.note ||
                  '운영체제 인쇄 창을 열어 프린터와 드라이버 옵션을 확인한 뒤 출력합니다.'}
              </span>
            </label>

            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2 sm:items-center">
              <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={printSettings.borderless}
                  onChange={(e) =>
                    onUpdatePrintSettings({ borderless: e.target.checked })
                  }
                  className="h-4 w-4 accent-rose-600"
                />
                기본 인쇄 창 여백 0으로 전달
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex items-center justify-between text-[11px] text-zinc-400 tabular-nums">
                  <span>인쇄 밝기 보정</span>
                  <span className="font-mono text-zinc-200">
                    {printSettings.brightness > 0
                      ? `+${printSettings.brightness}%`
                      : `${printSettings.brightness}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={1}
                  value={printSettings.brightness}
                  onChange={(e) =>
                    onUpdatePrintSettings({ brightness: Number(e.target.value) })
                  }
                  className="w-full accent-rose-600"
                />
              </label>
            </div>

            <div className="flex items-center gap-3 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => void handleTestPrint()}
                disabled={isPrintingTest}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="h-4 w-4" />
                {isPrintingTest ? '인쇄 창 여는 중...' : '테스트 시트 인쇄 창 열기'}
              </button>
            </div>

            {testPrintFeedback && (
              <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-[#0B0B0D] p-3">
                {testSheetPreview && (
                  <img
                    src={testSheetPreview}
                    alt="테스트 시트"
                    referrerPolicy="no-referrer"
                    className="h-16 w-11 shrink-0 rounded border border-white/10 object-cover"
                  />
                )}
                <p className="text-xs leading-relaxed text-zinc-300">
                  {testPrintFeedback}
                </p>
              </div>
            )}
          </div>

          {/* Local Auto-Save & External QR Server Card */}
          <div className="flex flex-col gap-5 rounded-2xl border border-white/10 bg-[#141418] p-6">
            {/* Auto-save directory */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">촬영 사진 자동 저장</h3>
                {canPickSaveFolder() && (
                  <button
                    type="button"
                    onClick={onPickLocalFolder}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    {runtimeKind === 'tauri'
                      ? '저장 폴더 변경'
                      : localFolderHandle
                        ? '폴더 변경'
                        : '추가 PC 폴더 지정'}
                  </button>
                )}
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                모든 1~4컷 개별 원본과 최종 합성본이 세션별 폴더로 자동 저장됩니다.
              </p>
              <div className="mt-2 font-mono text-[11px] text-zinc-300">
                {runtimeKind === 'tauri' ? '네이티브 저장 경로: ' : '서버 기본 경로: '}
                <span className="text-zinc-400">{photosDir || './saved_photos'}</span>
                {localFolderHandle && (
                  <div className="mt-1 text-emerald-400">
                    추가 연동 폴더: {localFolderHandle.name}/
                  </div>
                )}
              </div>
            </div>

            {/* Desktop App Packaging Info (shown when previewing in Web) */}
            {runtimeKind === 'web' && (
              <div className="border-t border-white/10 pt-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Monitor className="h-4 w-4 text-zinc-300" />
                    <h3 className="text-sm font-semibold text-white">
                      Tauri v2 데스크톱 앱 실행 (Win / macOS)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDesktopGuide((prev) => !prev)}
                    className="text-xs text-zinc-400 transition-colors hover:text-white whitespace-nowrap"
                  >
                    {showDesktopGuide ? '닫기' : '빌드 명령 보기'}
                  </button>
                </div>
                {showDesktopGuide && (
                  <div className="mt-2.5 rounded-lg border border-white/10 bg-[#0B0B0D] p-3 text-xs leading-relaxed text-zinc-300">
                    <p className="text-zinc-400">
                      Windows 또는 macOS 노트북에 Rust(rustup)와 Node.js가 설치되어 있으면 아래 명령으로 네이티브 데스크톱 앱을 실행하거나 설치 파일(.exe/.msi/.dmg)을 생성합니다.
                    </p>
                    <pre className="mt-2 overflow-x-auto rounded bg-black/50 p-2 font-mono text-[11px] text-zinc-200">
{`npm install
npm run tauri:dev    # 데스크톱 앱 바로 실행
npm run tauri:build  # Windows(.exe/.msi) / macOS(.app/.dmg) 빌드`}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* External QR Server config */}
            <div className="border-t border-white/10 pt-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <QrCode className="h-4 w-4 text-zinc-300" />
                  <h3 className="text-sm font-semibold text-white">QR 다운로드 서버 연동</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowQrGuide((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs text-zinc-400 transition-colors hover:text-white whitespace-nowrap"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  {showQrGuide ? '가이드 닫기' : '분리 서버 실행법'}
                </button>
              </div>

              {runtimeKind === 'web' && (
                <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-[#0B0B0D] p-1">
                  <button
                    type="button"
                    onClick={() => onUpdateQrSettings({ mode: 'builtin' })}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      qrSettings.mode === 'builtin'
                        ? 'bg-[#1C1C22] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    내장 QR 서버 사용
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateQrSettings({ mode: 'external' })}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      qrSettings.mode === 'external'
                        ? 'bg-[#1C1C22] text-white'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    외부 독립 QR 서버
                  </button>
                </div>
              )}

              {runtimeKind === 'tauri' || qrSettings.mode === 'external' ? (
                <div className="mt-3 space-y-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">
                      외부 QR 서버 공개 URL (https://...)
                    </span>
                    <input
                      type="url"
                      placeholder="https://photo.example.com"
                      value={qrSettings.externalServerUrl}
                      onChange={(e) =>
                        onUpdateQrSettings({ externalServerUrl: e.target.value })
                      }
                      className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 font-mono text-xs text-white focus:border-rose-500 focus:outline-none"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-[11px] text-zinc-400">
                      업로드 API 키 (선택 사항 · qr-server의 UPLOAD_API_KEY)
                    </span>
                    <input
                      type="password"
                      placeholder="선택 입력"
                      value={qrSettings.externalApiKey}
                      onChange={(e) =>
                        onUpdateQrSettings({ externalApiKey: e.target.value })
                      }
                      className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 font-mono text-xs text-white focus:border-rose-500 focus:outline-none"
                    />
                  </label>
                </div>
              ) : (
                <p className="mt-2.5 text-xs text-zinc-400">
                  현재 실행 중인 앱 서버의 내장 QR 다운로드 페이지를 사용합니다. 외부 컴퓨터에서 별도 운영하려면 &ldquo;외부 독립 QR 서버&rdquo;를 선택하세요.
                </p>
              )}

              {/* API Connection & Upload Verification Test */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleTestQrApi()}
                  disabled={isTestingQrApi}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isTestingQrApi ? 'animate-spin' : ''}`}
                  />
                  {isTestingQrApi ? 'API 테스트 중...' : 'QR 서버 API 연결 테스트'}
                </button>
                <span className="text-[11px] text-zinc-500">
                  /health 응답 · API 키 · 테스트 업로드 검증
                </span>
              </div>

              {qrApiResult && (
                <div className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2 font-medium text-emerald-300">
                    <span className="inline-flex items-center gap-1.5">
                      <Check className="h-3.5 w-3.5" />
                      {qrApiResult.message}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums">
                      HTTP {qrApiResult.statusCode} · {qrApiResult.latencyMs}ms
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-emerald-100/80 tabular-nums">
                    {typeof qrApiResult.activePhotos === 'number' && (
                      <span>보관 중인 사진 {qrApiResult.activePhotos}장</span>
                    )}
                    {qrApiResult.sampleDownloadUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={qrApiResult.sampleDownloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2 hover:text-white"
                        >
                          테스트 다운로드 페이지 열기
                        </a>
                      </>
                    )}
                  </div>
                </div>
              )}

              {qrApiError && (
                <div className="mt-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs leading-relaxed text-rose-200">
                  {qrApiError}
                </div>
              )}

              {showQrGuide && (
                <div className="mt-3 rounded-lg border border-white/10 bg-[#0B0B0D] p-3 text-xs leading-relaxed text-zinc-300">
                  <p className="font-semibold text-white">
                    외부 인터넷 연결 PC용 분리 서버 위치: <span className="font-mono text-rose-300">/qr-server</span>
                  </p>
                  <pre className="mt-2 overflow-x-auto rounded bg-black/50 p-2 font-mono text-[11px] text-zinc-300">
{`cd qr-server
npm install
cp .env.example .env
npm start`}
                  </pre>
                  <p className="mt-2 text-[11px] text-zinc-400">
                    Cloudflare Tunnel 등으로 공개 HTTPS 주소를 발급한 뒤 위 &ldquo;외부 독립 QR 서버&rdquo;에 주소를 입력하면 스마트폰에서 바로 다운로드할 수 있습니다.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
