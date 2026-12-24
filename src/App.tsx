import { useCallback, useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type {
  AppStep,
  ArchivedSession,
  CameraConfig,
  FrameDefinition,
  PrintJob,
  PrintSettings,
  PrinterDevice,
  QrSettings,
} from './types';
import {
  BUILTIN_OVERLAYS,
  deleteCustomFrame,
  loadFrames,
  resetBuiltinFrame,
  saveFrameUpdate,
} from './data/frames';
import { useCamera } from './hooks/useCamera';
import {
  DEFAULT_CAMERA_CROP,
  normalizeCameraCrop,
  sanitizeCameraBrightness,
  sanitizeCountdownSeconds,
} from './utils/cameraCrop';
import {
  writeDataUrlToDirectory,
  type LocalDirectoryHandle,
} from './utils/localFolder';
import {
  archiveCutBridge,
  archiveFinalBridge,
  discoverPrintersBridge,
  enqueuePrintJobBridge,
  getFullscreenStateBridge,
  getPrintJobsBridge,
  getRuntimeKind,
  listArchivedSessionsBridge,
  openPhotosFolderBridge,
  pickSaveFolderBridge,
  retryPrintJobBridge,
  setFullscreenStateBridge,
} from './platform/bridge';
import { SetupScreen } from './components/SetupScreen';
import { FrameSelectScreen } from './components/FrameSelectScreen';
import { CaptureScreen } from './components/CaptureScreen';
import { ResultScreen } from './components/ResultScreen';
import { PrintQueueDrawer } from './components/PrintQueueDrawer';
import { ArchiveDrawer } from './components/ArchiveDrawer';

const CAMERA_SETTINGS_KEY = 'fourcut_camera_config_v1';
const QR_SETTINGS_KEY = 'fourcut_qr_settings_v1';

function createSessionId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
    now.getHours()
  )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = Math.random().toString(36).slice(2, 6);
  return `${stamp}_${rand}`;
}

function loadStoredCameraConfig(): CameraConfig {
  const fallback: CameraConfig = {
    deviceId: '',
    resolution: 'fhd',
    mirror: true,
    countdownSeconds: 3,
    soundEnabled: true,
    useVirtualTestCamera: false,
    crop: { ...DEFAULT_CAMERA_CROP },
    brightness: 0,
  };
  try {
    const raw = localStorage.getItem(CAMERA_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CameraConfig>;
      return {
        ...fallback,
        ...parsed,
        countdownSeconds: sanitizeCountdownSeconds(parsed.countdownSeconds),
        crop: normalizeCameraCrop(parsed.crop),
        brightness: sanitizeCameraBrightness(parsed.brightness),
      };
    }
  } catch {
    // ignore
  }
  return fallback;
}

function loadStoredQrSettings(): QrSettings {
  const fallback: QrSettings = {
    mode: getRuntimeKind() === 'tauri' ? 'external' : 'builtin',
    externalServerUrl: '',
    externalApiKey: '',
  };
  try {
    const raw = localStorage.getItem(QR_SETTINGS_KEY);
    if (raw) return { ...fallback, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return fallback;
}

export default function App() {
  const runtimeKind = getRuntimeKind();
  const [step, setStep] = useState<AppStep>('setup');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [hostPlatform, setHostPlatform] = useState<string>('');
  const [frames, setFrames] = useState<FrameDefinition[]>(() => loadFrames());
  const [selectedFrameId, setSelectedFrameId] = useState<string>(
    () => loadFrames()[0]?.id || 'winter-brick-tree'
  );
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);

  const [cameraConfig, setCameraConfig] = useState<CameraConfig>(loadStoredCameraConfig);
  const [qrSettings, setQrSettings] = useState<QrSettings>(loadStoredQrSettings);

  const [printers, setPrinters] = useState<PrinterDevice[]>([
    {
      id: 'browser:dialog',
      name: '운영체제 시스템 인쇄 창 (미리보기 · 4×6 인치)',
      driver: 'browser',
      status: 'ready',
      isDefault: true,
      note: '운영체제 인쇄 창을 열어 설치된 프린터와 드라이버 설정을 선택한 뒤 출력합니다',
    },
  ]);

  const [printSettings, setPrintSettings] = useState<PrintSettings>({
    printerId: 'browser:dialog',
    printerName: '운영체제 시스템 인쇄 창 (미리보기 · 4×6 인치)',
    driver: 'browser',
    paperSize: '4x6',
    copies: 1,
    borderless: true,
    brightness: 0,
  });

  const [photosDir, setPhotosDir] = useState<string>('./saved_photos');
  const [localFolderHandle, setLocalFolderHandle] =
    useState<LocalDirectoryHandle | null>(null);

  // Active shooting session state
  const [sessionId, setSessionId] = useState<string>(() => createSessionId());
  const [cuts, setCuts] = useState<Array<string | null>>([null, null, null, null]);
  const [savedCutFlags, setSavedCutFlags] = useState<boolean[]>([
    false,
    false,
    false,
    false,
  ]);
  const [captureStartSlot, setCaptureStartSlot] = useState<number>(0);
  const [singleRetakeMode, setSingleRetakeMode] = useState<boolean>(false);

  // Async Print Queue & Archive drawers
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archivedSessions, setArchivedSessions] = useState<ArchivedSession[]>([]);
  const [browserPrintImage, setBrowserPrintImage] = useState<string | null>(null);

  const lastArchivedFinalRef = useRef<string>('');
  const hasUserPickedPrinterRef = useRef<boolean>(false);

  // Keep camera active on Setup and Capture screens
  const cameraActive = step === 'setup' || step === 'capture';
  const camera = useCamera(cameraConfig, cameraActive);

  const activeFrame =
    frames.find((f) => f.id === selectedFrameId) || frames[0];
  const activeOverlay =
    BUILTIN_OVERLAYS.find((o) => o.id === selectedOverlayId) || null;

  const handleToggleFullscreen = useCallback(async () => {
    const current = await getFullscreenStateBridge();
    const next = await setFullscreenStateBridge(!current);
    setIsFullscreen(next);
  }, []);

  // Sync fullscreen state on F11 or OS fullscreen change
  useEffect(() => {
    void getFullscreenStateBridge().then(setIsFullscreen);

    const onFullscreenChange = () => {
      void getFullscreenStateBridge().then(setIsFullscreen);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F11') {
        e.preventDefault();
        void handleToggleFullscreen();
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleToggleFullscreen]);

  const updateCameraConfig = useCallback((patch: Partial<CameraConfig>) => {
    setCameraConfig((prev) => {
      const next: CameraConfig = {
        ...prev,
        ...patch,
        countdownSeconds:
          patch.countdownSeconds !== undefined
            ? sanitizeCountdownSeconds(patch.countdownSeconds)
            : sanitizeCountdownSeconds(prev.countdownSeconds),
        crop: patch.crop ? normalizeCameraCrop(patch.crop) : normalizeCameraCrop(prev.crop),
        brightness:
          patch.brightness !== undefined
            ? sanitizeCameraBrightness(patch.brightness)
            : sanitizeCameraBrightness(prev.brightness),
      };
      try {
        localStorage.setItem(CAMERA_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const updateQrSettings = useCallback((patch: Partial<QrSettings>) => {
    setQrSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(QR_SETTINGS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const updatePrintSettings = useCallback((patch: Partial<PrintSettings>) => {
    if (patch.printerId) {
      hasUserPickedPrinterRef.current = true;
    }
    setPrintSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const refreshPrinters = useCallback(async () => {
    try {
      const data = await discoverPrintersBridge();
      if (!data) return;
      if (data.platform) setHostPlatform(data.platform);
      if (Array.isArray(data.printers) && data.printers.length > 0) {
        setPrinters(data.printers);
        const preferred =
          data.printers.find((p: PrinterDevice) => p.isDefault) || data.printers[0];
        setPrintSettings((prev) => {
          const exists = data.printers.some(
            (p: PrinterDevice) => p.id === prev.printerId
          );
          if (hasUserPickedPrinterRef.current && exists) return prev;
          return {
            ...prev,
            printerId: preferred.id,
            printerName: preferred.name,
            driver: preferred.driver,
          };
        });
      }
      if (data.photosDir) setPhotosDir(data.photosDir);
      if (data.defaultExternalQrUrl && !localStorage.getItem(QR_SETTINGS_KEY)) {
        setQrSettings((prev) =>
          prev.externalServerUrl
            ? prev
            : { ...prev, externalServerUrl: data.defaultExternalQrUrl }
        );
      }
    } catch {
      // keep fallback printer list
    }
  }, []);

  const refreshPrintJobs = useCallback(async () => {
    try {
      const jobs = await getPrintJobsBridge();
      setPrintJobs(jobs);
    } catch {
      // ignore polling errors
    }
  }, []);

  const refreshArchive = useCallback(async () => {
    try {
      const data = await listArchivedSessionsBridge();
      setArchivedSessions(data.sessions);
      if (data.photosDir) setPhotosDir(data.photosDir);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void refreshPrinters();
    void refreshPrintJobs();
    void refreshArchive();
  }, [refreshPrinters, refreshPrintJobs, refreshArchive]);

  // Poll async print queue every 1.2s while any job is active
  const activeJobCount = printJobs.filter(
    (j) =>
      j.status === 'queued' || j.status === 'spooling' || j.status === 'printing'
  ).length;

  useEffect(() => {
    if (activeJobCount === 0 && !queueOpen) return;
    const id = window.setInterval(() => {
      void refreshPrintJobs();
    }, 1200);
    return () => window.clearInterval(id);
  }, [activeJobCount, queueOpen, refreshPrintJobs]);

  const handlePickLocalFolder = async () => {
    const picked = await pickSaveFolderBridge();
    if (!picked) return;
    if (picked.nativePath) {
      setPhotosDir(picked.nativePath);
      void refreshArchive();
    } else if (picked.browserHandle) {
      setLocalFolderHandle(picked.browserHandle);
    }
  };

  // Trigger system 4x6 print dialog or non-blocking native/backend async spooler
  const dispatchPrintJob = useCallback(
    async (
      imageDataUrl: string,
      opts: { copies: number; frameName: string; isTestPage: boolean; sessionId: string }
    ) => {
      if (printSettings.driver === 'browser') {
        setBrowserPrintImage(imageDataUrl);
        await new Promise<void>((resolve) => {
          const preloader = new Image();
          preloader.onload = () => resolve();
          preloader.onerror = () => resolve();
          preloader.src = imageDataUrl;
        });
        window.setTimeout(() => {
          window.print();
        }, 120);
        return;
      }

      const job = await enqueuePrintJobBridge({
        imageDataUrl,
        printerId: printSettings.printerId,
        printerName: printSettings.printerName,
        paperSize: printSettings.paperSize,
        copies: opts.copies,
        borderless: printSettings.borderless,
        sessionId: opts.sessionId,
        frameName: opts.frameName,
        isTestPage: opts.isTestPage,
      });
      setPrintJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      void refreshPrintJobs();
    },
    [printSettings, refreshPrintJobs]
  );

  const handleRetryPrintJob = async (jobId: string) => {
    try {
      await retryPrintJobBridge(jobId);
      void refreshPrintJobs();
    } catch {
      // ignore
    }
  };

  // Start a fresh 4-cut shoot session from Screen 2
  const handleStartNewShoot = () => {
    const freshId = createSessionId();
    setSessionId(freshId);
    setCuts([null, null, null, null]);
    setSavedCutFlags([false, false, false, false]);
    setCaptureStartSlot(0);
    setSingleRetakeMode(false);
    lastArchivedFinalRef.current = '';
    setStep('capture');
  };

  // Auto-save every single captured cut asynchronously (to server folder + optional local PC folder)
  const handleCutCaptured = useCallback(
    (slotIndex: number, dataUrl: string) => {
      setCuts((prev) => {
        const next = [...prev];
        next[slotIndex] = dataUrl;
        return next;
      });

      const cutNumber = slotIndex + 1;
      void archiveCutBridge({
        sessionId,
        cutIndex: cutNumber,
        imageDataUrl: dataUrl,
        frameId: activeFrame?.id || '',
        frameName: activeFrame?.name || '',
      })
        .then((ok) => {
          if (ok) {
            setSavedCutFlags((prev) => {
              const next = [...prev];
              next[slotIndex] = true;
              return next;
            });
          }
        })
        .catch(() => {
          // ignore non-blocking archive failure
        });

      if (localFolderHandle) {
        void writeDataUrlToDirectory(
          localFolderHandle,
          sessionId,
          `cut_${cutNumber}.jpg`,
          dataUrl
        );
      }
    },
    [activeFrame?.id, activeFrame?.name, localFolderHandle, sessionId]
  );

  // Auto-save final composited 4-cut image whenever rendered on Screen 4
  const handleFinalCompositeReady = useCallback(
    (dataUrl: string) => {
      const fingerprint = `${sessionId}_${dataUrl.length}_${dataUrl.slice(-24)}`;
      if (lastArchivedFinalRef.current === fingerprint) return;
      lastArchivedFinalRef.current = fingerprint;

      void archiveFinalBridge({
        sessionId,
        imageDataUrl: dataUrl,
        frameId: activeFrame?.id || '',
        frameName: activeFrame?.name || '',
      })
        .then(() => {
          void refreshArchive();
        })
        .catch(() => {
          // ignore
        });

      if (localFolderHandle) {
        void writeDataUrlToDirectory(
          localFolderHandle,
          sessionId,
          'final_4cut.png',
          dataUrl
        );
      }
    },
    [activeFrame?.id, activeFrame?.name, localFolderHandle, refreshArchive, sessionId]
  );

  const handleRetakeSingleCut = (slotIndex: number) => {
    setCaptureStartSlot(slotIndex);
    setSingleRetakeMode(true);
    setStep('capture');
  };

  const handleReprintArchivedSession = async (session: ArchivedSession) => {
    if (!session.finalUrl) return;
    try {
      let dataUrl = session.finalUrl;
      if (!dataUrl.startsWith('data:')) {
        const res = await fetch(session.finalUrl);
        const blob = await res.blob();
        dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('이미지 읽기 실패'));
          reader.readAsDataURL(blob);
        });
      }
      await dispatchPrintJob(dataUrl, {
        copies: 1,
        frameName: session.frameName || '보관함 재출력',
        isTestPage: false,
        sessionId: session.sessionId,
      });
      setArchiveOpen(false);
      setQueueOpen(true);
    } catch {
      // ignore
    }
  };

  const canOpenResult = cuts.every(Boolean);

  return (
    <div className="flex min-h-screen flex-col bg-[#0B0B0D] text-[#F5F5F7]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0B0D]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-[1380px] items-center justify-between gap-8 px-6">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setStep('setup')}
            className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            네컷 스튜디오
          </button>

          {/* Zone 2: 5 Concise Single-Line Text Navigation Links */}
          <nav
            aria-label="촬영 단계 이동"
            className="hidden items-center gap-7 text-sm font-medium md:flex"
          >
            <button
              type="button"
              onClick={() => setStep('setup')}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                step === 'setup'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              장비 테스트
            </button>
            <button
              type="button"
              onClick={() => setStep('frame')}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                step === 'frame'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              프레임 선택
            </button>
            <button
              type="button"
              onClick={() => {
                if (step !== 'capture') {
                  if (cuts.every((c) => c === null)) {
                    handleStartNewShoot();
                  } else {
                    setSingleRetakeMode(false);
                    setStep('capture');
                  }
                }
              }}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                step === 'capture'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              촬영 스튜디오
            </button>
            <button
              type="button"
              disabled={!canOpenResult}
              onClick={() => canOpenResult && setStep('result')}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:opacity-35 ${
                step === 'result'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              결과 및 출력
            </button>
            <button
              type="button"
              onClick={() => {
                void refreshArchive();
                setArchiveOpen(true);
              }}
              className="border-b-2 border-transparent py-5 text-zinc-400 transition-colors hover:text-zinc-200 whitespace-nowrap shrink-0"
            >
              보관함
            </button>
          </nav>

          {/* Zone 3: 1 Primary Action (Async Print Queue Drawer) */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                void refreshPrintJobs();
                setQueueOpen(true);
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                activeJobCount > 0
                  ? 'bg-rose-600 text-white hover:bg-rose-500'
                  : 'border border-white/15 bg-white/5 text-white hover:bg-white/10'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              {activeJobCount > 0
                ? `출력 진행 중 (${activeJobCount})`
                : `출력 대기열 (${printJobs.length})`}
            </button>
          </div>
        </div>
      </header>

      {/* Main Active Screen */}
      <main className="flex-1">
        {step === 'setup' && (
          <SetupScreen
            camera={camera}
            cameraConfig={cameraConfig}
            onUpdateCameraConfig={updateCameraConfig}
            printers={printers}
            printSettings={printSettings}
            onUpdatePrintSettings={updatePrintSettings}
            onRefreshPrinters={() => void refreshPrinters()}
            onRunTestPrint={async (testSheetUrl) => {
              await dispatchPrintJob(testSheetUrl, {
                copies: 1,
                frameName: '프린터 테스트 시트',
                isTestPage: true,
                sessionId: `test_${Date.now()}`,
              });
            }}
            photosDir={photosDir}
            localFolderHandle={localFolderHandle}
            onPickLocalFolder={() => void handlePickLocalFolder()}
            qrSettings={qrSettings}
            onUpdateQrSettings={updateQrSettings}
            runtimeKind={runtimeKind}
            hostPlatform={hostPlatform}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            onProceedToFrameSelect={() => setStep('frame')}
          />
        )}

        {step === 'frame' && (
          <FrameSelectScreen
            frames={frames}
            selectedFrameId={selectedFrameId}
            onSelectFrame={setSelectedFrameId}
            overlays={BUILTIN_OVERLAYS}
            selectedOverlayId={selectedOverlayId}
            onSelectOverlay={setSelectedOverlayId}
            onSaveFrame={(saved) => setFrames(saveFrameUpdate(saved))}
            onResetBuiltinFrame={(id) => setFrames(resetBuiltinFrame(id))}
            onDeleteCustomFrame={(id) => {
              const updated = deleteCustomFrame(id);
              setFrames(updated);
              if (selectedFrameId === id && updated[0]) {
                setSelectedFrameId(updated[0].id);
              }
            }}
            cameraConfig={cameraConfig}
            onUpdateCameraConfig={updateCameraConfig}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            onStartShoot={handleStartNewShoot}
          />
        )}

        {step === 'capture' && activeFrame && (
          <CaptureScreen
            frame={activeFrame}
            overlay={activeOverlay}
            camera={camera}
            cameraConfig={cameraConfig}
            onUpdateCameraConfig={updateCameraConfig}
            cuts={cuts}
            savedCutFlags={savedCutFlags}
            initialSlotIndex={captureStartSlot}
            singleRetakeMode={singleRetakeMode}
            isFullscreen={isFullscreen}
            onToggleFullscreen={() => void handleToggleFullscreen()}
            onCutCaptured={handleCutCaptured}
            onBackToFrames={() => setStep('frame')}
            onFinishToResult={() => {
              setSingleRetakeMode(false);
              setStep('result');
            }}
          />
        )}

        {step === 'result' && activeFrame && (
          <ResultScreen
            sessionId={sessionId}
            frame={activeFrame}
            overlays={BUILTIN_OVERLAYS}
            selectedOverlayId={selectedOverlayId}
            overlay={activeOverlay}
            onSelectOverlay={setSelectedOverlayId}
            cuts={cuts}
            printSettings={printSettings}
            onUpdatePrintSettings={updatePrintSettings}
            qrSettings={qrSettings}
            onFinalCompositeReady={handleFinalCompositeReady}
            onStartPrint={async (dataUrl, copies) => {
              await dispatchPrintJob(dataUrl, {
                copies,
                frameName: activeOverlay
                  ? `${activeFrame.name} · ${activeOverlay.name}`
                  : activeFrame.name,
                isTestPage: false,
                sessionId,
              });
            }}
            onOpenPrintQueue={() => {
              void refreshPrintJobs();
              setQueueOpen(true);
            }}
            onRetakeCut={handleRetakeSingleCut}
            onNextCustomerFrameSelect={() => setStep('frame')}
          />
        )}
      </main>

      {/* Non-blocking Async Print Queue Drawer */}
      <PrintQueueDrawer
        open={queueOpen}
        jobs={printJobs}
        onClose={() => setQueueOpen(false)}
        onRetry={(id) => void handleRetryPrintJob(id)}
        onRefresh={() => void refreshPrintJobs()}
      />

      {/* Saved Photos Session Archive Drawer */}
      <ArchiveDrawer
        open={archiveOpen}
        sessions={archivedSessions}
        photosDir={photosDir}
        onClose={() => setArchiveOpen(false)}
        onRefresh={() => void refreshArchive()}
        onOpenFolder={(sid) => openPhotosFolderBridge(sid)}
        onReprintSession={(s) => void handleReprintArchivedSession(s)}
      />

      {/* Precision 4x6 Browser Print Portal (visible only during @media print) */}
      <div id="photobooth-print-portal" className="hidden print:flex">
        {browserPrintImage && (
          <img src={browserPrintImage} alt="네컷 출력 이미지" />
        )}
      </div>
    </div>
  );
}
