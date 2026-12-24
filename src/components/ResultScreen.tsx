import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  CheckCircle2,
  Copy,
  Download,
  Images,
  Loader2,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import type {
  FrameDefinition,
  FrameOverlay,
  PhotoFilter,
  PrintSettings,
  QrSettings,
  QrShareResult,
} from '../types';
import { compositeFourCut } from '../utils/compositor';
import { triggerBrowserDownload } from '../utils/localFolder';
import { getRuntimeKind, uploadPhotoForQrBridge } from '../platform/bridge';

interface ResultScreenProps {
  sessionId: string;
  frame: FrameDefinition;
  overlays: FrameOverlay[];
  selectedOverlayId: string | null;
  overlay: FrameOverlay | null;
  onSelectOverlay: (overlayId: string | null) => void;
  cuts: Array<string | null>;
  printSettings: PrintSettings;
  onUpdatePrintSettings: (patch: Partial<PrintSettings>) => void;
  qrSettings: QrSettings;
  onFinalCompositeReady: (dataUrl: string) => void;
  onStartPrint: (dataUrl: string, copies: number) => Promise<void>;
  onOpenPrintQueue: () => void;
  onRetakeCut: (slotIndex: number) => void;
  onNextCustomerFrameSelect: () => void;
}

const FILTERS: Array<{ id: PhotoFilter; label: string }> = [
  { id: 'none', label: '원본' },
  { id: 'soft-film', label: '소프트 필름' },
  { id: 'warm-winter', label: '따뜻한 겨울' },
  { id: 'mono', label: '모노크롬' },
];

export function ResultScreen({
  sessionId,
  frame,
  overlays,
  selectedOverlayId,
  overlay,
  onSelectOverlay,
  cuts,
  printSettings,
  onUpdatePrintSettings,
  qrSettings,
  onFinalCompositeReady,
  onStartPrint,
  onOpenPrintQueue,
  onRetakeCut,
  onNextCustomerFrameSelect,
}: ResultScreenProps) {
  const [filter, setFilter] = useState<PhotoFilter>('none');
  const [compositeUrl, setCompositeUrl] = useState<string | null>(null);
  const [isRendering, setIsRendering] = useState(true);
  const [renderError, setRenderError] = useState<string | null>(null);

  const [isDispatchingPrint, setIsDispatchingPrint] = useState(false);
  const [printQueuedBanner, setPrintQueuedBanner] = useState<string | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  const [qrResult, setQrResult] = useState<QrShareResult | null>(null);
  const [isCreatingQr, setIsCreatingQr] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Re-composite high-res 4-cut image whenever frame, cuts, filter, or print brightness changes
  useEffect(() => {
    let cancelled = false;
    setIsRendering(true);
    setRenderError(null);
    setQrResult(null);

    compositeFourCut(
      frame,
      cuts,
      filter,
      printSettings.brightness,
      overlay?.imageUrl ?? null
    )
      .then((dataUrl) => {
        if (cancelled) return;
        setCompositeUrl(dataUrl);
        setIsRendering(false);
        onFinalCompositeReady(dataUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setRenderError(
          err instanceof Error ? err.message : '프레임 합성에 실패했습니다.'
        );
        setIsRendering(false);
      });

    return () => {
      cancelled = true;
    };
  }, [frame, cuts, filter, printSettings.brightness, overlay?.imageUrl, onFinalCompositeReady]);

  // Clear stale QR code immediately if the configured QR server mode or URL changes
  useEffect(() => {
    setQrResult(null);
    setQrError(null);
  }, [qrSettings.mode, qrSettings.externalServerUrl, qrSettings.externalApiKey]);

  const handlePrintClick = async () => {
    if (!compositeUrl || isDispatchingPrint) return;
    setIsDispatchingPrint(true);
    setPrintError(null);
    try {
      await onStartPrint(compositeUrl, printSettings.copies);
      setPrintQueuedBanner(
        printSettings.driver === 'browser'
          ? '운영체제 인쇄 창을 열었습니다. 프린터와 드라이버 설정을 확인하고 인쇄를 눌러주세요.'
          : printSettings.printerId === 'win:photos-app'
            ? 'Windows 사진 앱으로 완성본을 열었습니다. 사진 앱에서 Ctrl+P를 눌러 인쇄한 뒤 바로 다음 촬영을 진행할 수 있습니다.'
            : printSettings.printerId === 'win:os-print-dialog'
              ? 'Windows 기본 인쇄 대화상자를 열었습니다. 프린터를 선택하고 [기본 설정]에서 드라이버 앱 옵션을 확인한 뒤 인쇄를 눌러주세요.'
              : printSettings.printerId === 'mac:preview-app'
                ? 'macOS 미리보기 앱으로 완성본을 열었습니다. Cmd+P를 눌러 인쇄해주세요.'
                : 'Windows 사진 인쇄 창을 열었습니다. 프린터·용지·드라이버 속성을 확인하고 인쇄를 눌러주세요. 앱은 멈추지 않아 바로 다음 촬영이 가능합니다.'
      );
    } catch (err) {
      setPrintError(
        err instanceof Error ? err.message : '프린터 출력 요청에 실패했습니다.'
      );
    } finally {
      setIsDispatchingPrint(false);
    }
  };

  const handleGenerateQr = async () => {
    if (!compositeUrl || isCreatingQr) return;
    setIsCreatingQr(true);
    setQrError(null);
    try {
      const data = await uploadPhotoForQrBridge({
        imageDataUrl: compositeUrl,
        frameName: frame.name,
        qrSettings,
      });
      const qrDataUrl = await QRCode.toDataURL(data.downloadUrl, {
        width: 240,
        margin: 2,
        color: { dark: '#0B0B0D', light: '#FFFFFF' },
      });
      setQrResult({
        id: data.id,
        downloadUrl: data.downloadUrl,
        fileUrl: data.fileUrl,
        expiresAt: data.expiresAt,
        target: data.target,
        qrDataUrl,
      });
    } catch (err) {
      setQrError(
        err instanceof Error ? err.message : 'QR 업로드 중 오류가 발생했습니다.'
      );
    } finally {
      setIsCreatingQr(false);
    }
  };

  const handleDownloadAllCuts = () => {
    cuts.forEach((cut, idx) => {
      if (cut) {
        window.setTimeout(() => {
          triggerBrowserDownload(cut, `${sessionId}_cut_${idx + 1}.jpg`);
        }, idx * 140);
      }
    });
  };

  const handleCopyLink = async () => {
    if (!qrResult) return;
    try {
      await navigator.clipboard.writeText(qrResult.downloadUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1380px] px-6 py-8">
      {/* Header Row */}
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <p className="text-xs font-medium text-zinc-400">
            04. 합성 결과 확인 · 비동기 프린터 출력 · QR 모바일 저장
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            촬영이 완료되었습니다
          </h1>
        </div>

        <button
          type="button"
          onClick={onNextCustomerFrameSelect}
          className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/15 whitespace-nowrap shrink-0"
        >
          <RefreshCw className="h-4 w-4" />
          다시 프레임 선택 (다음 촬영)
        </button>
      </div>

      {/* Main 2-Column Result Grid */}
      <div className="grid items-start gap-8 lg:grid-cols-12">
        {/* Left: High-Resolution Composite Preview + Filter & Single Cut Retake */}
        <section className="flex flex-col items-center gap-5 rounded-2xl border border-white/10 bg-[#141418] p-6 lg:col-span-6">
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                {frame.name}
                {overlay ? ` · ${overlay.name}` : ''}
              </h2>
              <p className="font-mono text-xs text-zinc-400 tabular-nums">
                {frame.canvasWidth} × {frame.canvasHeight} px · 자동 저장 완료
              </p>
            </div>
            {/* Filter segmented control */}
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0B0D] p-1">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    filter === f.id
                      ? 'bg-[#1F1F27] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {/* Overlay quick switcher */}
          <div className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#0B0B0D] px-3.5 py-2">
            <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
              오버레이
            </span>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => onSelectOverlay(null)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedOverlayId === null
                    ? 'bg-[#1F1F27] text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                없음
              </button>
              {overlays.map((ov, idx) => (
                <button
                  key={ov.id}
                  type="button"
                  onClick={() => onSelectOverlay(ov.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedOverlayId === ov.id
                      ? 'bg-rose-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  오버레이 {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <div className="flex w-full justify-center rounded-xl border border-white/10 bg-[#0B0B0D] p-5">
            {isRendering ? (
              <div className="flex aspect-[2/3] w-full max-w-[360px] flex-col items-center justify-center gap-3 text-zinc-400">
                <Loader2 className="h-8 w-8 animate-spin text-rose-500" />
                <span className="text-xs">고해상도 네컷 프레임 합성 중...</span>
              </div>
            ) : renderError ? (
              <div className="flex aspect-[2/3] w-full max-w-[360px] items-center justify-center p-6 text-center text-sm text-rose-400">
                {renderError}
              </div>
            ) : compositeUrl ? (
              <img
                src={compositeUrl}
                alt={`${frame.name} 완성본`}
                referrerPolicy="no-referrer"
                className="w-full max-w-[360px] rounded-md shadow-2xl"
              />
            ) : null}
          </div>

          {/* Individual cut quick-retake bar */}
          <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-4">
            <span className="text-xs text-zinc-400">특정 컷만 다시 찍기</span>
            <div className="flex items-center gap-2">
              {[0, 1, 2, 3].map((idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onRetakeCut(idx)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 font-mono text-xs text-zinc-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
                >
                  <RotateCcw className="h-3 w-3" />
                  0{idx + 1}컷
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right: Async Printer Controls, QR Download & File Actions */}
        <section className="flex flex-col gap-6 lg:col-span-6">
          {/* Async Print Panel */}
          <div className="rounded-2xl border border-white/10 bg-[#141418] p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">프린터 출력 (OS 인쇄 창)</h2>
                <p className="mt-1 text-xs text-zinc-400">
                  {printSettings.printerName}
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenPrintQueue}
                className="text-xs font-medium text-zinc-300 underline-offset-4 hover:text-white hover:underline whitespace-nowrap"
              >
                인쇄 기록 보기
              </button>
            </div>

            <p className="mt-4 rounded-xl border border-white/10 bg-[#0B0B0D] px-3.5 py-2.5 text-xs leading-relaxed text-zinc-300">
              {printSettings.driver === 'browser'
                ? '버튼을 누르면 운영체제 인쇄 창이 열립니다. 프린터·드라이버 설정(시스템 대화상자)·용지·매수를 직접 확인한 뒤 인쇄하세요.'
                : printSettings.printerId === 'win:photos-app'
                  ? 'Windows 사진 앱으로 고화질 완성본이 열립니다. 사진 앱에서 Ctrl+P를 눌러 프린터와 드라이버 설정을 확인해 인쇄하세요.'
                  : printSettings.printerId === 'win:os-print-dialog'
                    ? 'Windows 표준 인쇄 창이 열립니다. 프린터 선택 후 [기본 설정]을 눌러 설치된 프린터 드라이버 앱에서 옵션을 정하고 인쇄하세요.'
                    : 'Windows 기본 사진 인쇄 창이 열립니다. 프린터·용지·옵션(프린터 속성)·매수를 직접 확인한 뒤 인쇄 버튼을 눌러주세요.'}
            </p>

            <button
              type="button"
              onClick={() => void handlePrintClick()}
              disabled={!compositeUrl || isRendering || isDispatchingPrint}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-40 whitespace-nowrap"
            >
              {isDispatchingPrint ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              {isDispatchingPrint
                ? '운영체제 인쇄 창 여는 중...'
                : printSettings.driver === 'browser'
                  ? '운영체제 인쇄 창 열기'
                  : printSettings.printerId === 'win:photos-app'
                    ? 'Windows 사진 앱에서 열기 (Ctrl+P 인쇄)'
                    : printSettings.printerId === 'win:os-print-dialog'
                      ? 'Windows 인쇄 대화상자 열기 (드라이버 설정)'
                      : printSettings.printerId === 'mac:preview-app'
                        ? 'macOS 미리보기 앱으로 열기 (Cmd+P 인쇄)'
                        : 'Windows 사진 인쇄 창 열기'}
            </button>

            {printQueuedBanner && (
              <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                  <div className="flex-1">
                    <p className="text-xs leading-relaxed text-emerald-100">
                      {printQueuedBanner}
                    </p>
                    <button
                      type="button"
                      onClick={onNextCustomerFrameSelect}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 whitespace-nowrap"
                    >
                      바로 다음 손님 촬영하기 (프레임 선택)
                    </button>
                  </div>
                </div>
              </div>
            )}

            {printError && (
              <p className="mt-3 text-xs text-rose-400">{printError}</p>
            )}
          </div>

          {/* QR Code Download Panel */}
          <div className="rounded-2xl border border-white/10 bg-[#141418] p-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">QR 코드 스마트폰 다운로드</h2>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {qrSettings.externalServerUrl &&
                  (qrSettings.mode === 'external' || getRuntimeKind() === 'tauri')
                    ? `외부 QR 서버 연동: ${qrSettings.externalServerUrl}`
                    : getRuntimeKind() === 'tauri'
                      ? '데스크톱 앱에서는 1단계에서 외부 QR 서버 URL을 연결해 사용하세요'
                      : '내장 QR 공유 서버로 다운로드 링크 생성 (24시간 보관)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleGenerateQr()}
                disabled={!compositeUrl || isRendering || isCreatingQr}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-40 whitespace-nowrap"
              >
                {isCreatingQr ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <QrCode className="h-3.5 w-3.5" />
                )}
                {isCreatingQr
                  ? '생성 중...'
                  : qrResult
                    ? 'QR 다시 생성'
                    : 'QR 코드 만들기'}
              </button>
            </div>

            {qrError && <p className="mt-3 text-xs text-rose-400">{qrError}</p>}

            {qrResult && (
              <div className="mt-4 flex flex-col items-center gap-4 rounded-xl border border-white/10 bg-[#0B0B0D] p-4 sm:flex-row">
                <div className="shrink-0 overflow-hidden rounded-xl bg-white p-2.5">
                  <img
                    src={qrResult.qrDataUrl}
                    alt="사진 다운로드 QR 코드"
                    className="h-36 w-36"
                  />
                </div>
                <div className="min-w-0 flex-1 text-center sm:text-left">
                  <p className="text-sm font-semibold text-white">
                    휴대폰 카메라로 QR을 스캔하세요
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    고화질 완성본을 모바일에서 바로 저장할 수 있습니다.
                  </p>
                  <p
                    className="mt-2 truncate font-mono text-[11px] text-zinc-300"
                    title={qrResult.downloadUrl}
                  >
                    {qrResult.downloadUrl}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                    <button
                      type="button"
                      onClick={() => void handleCopyLink()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedUrl ? '링크 복사됨' : '다운로드 링크 복사'}
                    </button>
                    <a
                      href={qrResult.downloadUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-zinc-400 underline-offset-4 hover:text-white hover:underline whitespace-nowrap"
                    >
                      페이지 열기
                    </a>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Local File Download Actions */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 bg-[#141418] p-5">
            <button
              type="button"
              disabled={!compositeUrl}
              onClick={() =>
                compositeUrl &&
                triggerBrowserDownload(compositeUrl, `${sessionId}_final_4cut.png`)
              }
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              최종 네컷 PNG 저장
            </button>
            <button
              type="button"
              onClick={handleDownloadAllCuts}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap"
            >
              <Images className="h-3.5 w-3.5" />
              개별 원본 4컷 모두 저장
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
