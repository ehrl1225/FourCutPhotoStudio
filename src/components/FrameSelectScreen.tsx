import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Layers,
  Maximize2,
  Minimize2,
  Plus,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CameraConfig, FrameDefinition, FrameOverlay } from '../types';
import { FrameEditorModal } from './FrameEditorModal';

interface FrameSelectScreenProps {
  frames: FrameDefinition[];
  selectedFrameId: string;
  onSelectFrame: (frameId: string) => void;
  overlays: FrameOverlay[];
  selectedOverlayId: string | null;
  onSelectOverlay: (overlayId: string | null) => void;
  onSaveFrame: (frame: FrameDefinition) => void;
  onResetBuiltinFrame: (frameId: string) => void;
  onDeleteCustomFrame: (frameId: string) => void;
  cameraConfig: CameraConfig;
  onUpdateCameraConfig: (patch: Partial<CameraConfig>) => void;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
  onStartShoot: () => void;
}

export function FrameSelectScreen({
  frames,
  selectedFrameId,
  onSelectFrame,
  overlays,
  selectedOverlayId,
  onSelectOverlay,
  onSaveFrame,
  onResetBuiltinFrame,
  onDeleteCustomFrame,
  cameraConfig,
  onUpdateCameraConfig,
  isFullscreen,
  onToggleFullscreen,
  onStartShoot,
}: FrameSelectScreenProps) {
  const [showSlotGuides, setShowSlotGuides] = useState(true);
  const [editingFrame, setEditingFrame] = useState<FrameDefinition | null | 'new'>(null);

  const activeFrame = frames.find((f) => f.id === selectedFrameId) || frames[0];
  const activeOverlay = overlays.find((o) => o.id === selectedOverlayId) || null;

  return (
    <div className="mx-auto w-full max-w-[1380px] px-6 py-8">
      {/* Header Row */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <p className="text-xs font-medium text-zinc-400">
            02. 촬영할 네컷 디자인 및 사진 위치 선택
          </p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
            프레임을 선택하세요
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
            {isFullscreen ? '창 모드 (F11)' : '키오스크 전체화면 (F11)'}
          </button>
          <button
            type="button"
            onClick={() => setShowSlotGuides((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
          >
            {showSlotGuides ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {showSlotGuides ? '슬롯 위치 숨기기' : '슬롯 위치 보기'}
          </button>
          <button
            type="button"
            onClick={() => setEditingFrame('new')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            새 프레임 추가
          </button>
        </div>
      </div>

      {/* Overlay Selection Strip */}
      <section className="mb-7 rounded-2xl border border-white/10 bg-[#141418] p-5">
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-zinc-300" />
            <h2 className="text-sm font-semibold text-white">함께 찍기 오버레이 선택</h2>
            <span className="text-xs text-zinc-400">
              · 선택 시 촬영 화면에서도 실시간 오버레이 가이드가 표시됩니다
            </span>
          </div>
          <span className="text-xs font-medium text-rose-400">
            {activeOverlay ? activeOverlay.name : '오버레이 없음'}
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {/* Option: No Overlay */}
          <button
            type="button"
            onClick={() => onSelectOverlay(null)}
            className={`flex items-center gap-3.5 rounded-xl border p-3 text-left transition-all ${
              selectedOverlayId === null
                ? 'border-rose-500 bg-[#1B1B22] ring-1 ring-rose-500/40'
                : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
            }`}
          >
            <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded border border-dashed border-white/15 bg-[#141418] text-zinc-500">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">오버레이 없음</span>
                {selectedOverlayId === null && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-zinc-400">
                선택한 프레임 디자인만 깔끔하게 적용합니다
              </p>
            </div>
          </button>

          {/* Built-in Overlay Options */}
          {overlays.map((overlay) => {
            const isOverlaySelected = selectedOverlayId === overlay.id;
            return (
              <button
                key={overlay.id}
                type="button"
                onClick={() => onSelectOverlay(overlay.id)}
                className={`flex items-center gap-3.5 rounded-xl border p-3 text-left transition-all ${
                  isOverlaySelected
                    ? 'border-rose-500 bg-[#1B1B22] ring-1 ring-rose-500/40'
                    : 'border-white/10 bg-[#0B0B0D] hover:border-white/25'
                }`}
              >
                <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded border border-white/15 bg-white">
                  {activeFrame && (
                    <img
                      src={activeFrame.imageUrl}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-contain"
                    />
                  )}
                  <img
                    src={overlay.imageUrl}
                    alt={overlay.name}
                    referrerPolicy="no-referrer"
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-white">
                      {overlay.name}
                    </span>
                    {isOverlaySelected && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    )}
                  </div>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-400">
                    {overlay.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Frame Gallery Grid */}
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {frames.map((frame) => {
          const isSelected = frame.id === activeFrame?.id;
          return (
            <article
              key={frame.id}
              onClick={() => onSelectFrame(frame.id)}
              className={`group flex cursor-pointer flex-col overflow-hidden rounded-2xl border transition-all duration-200 ${
                isSelected
                  ? 'border-rose-500 bg-[#18181E] ring-1 ring-rose-500/40'
                  : 'border-white/10 bg-[#141418] hover:border-white/25'
              }`}
            >
              {/* Frame Preview Stage */}
              <div className="relative flex items-center justify-center bg-[#0B0B0D] px-8 py-6">
                <div
                  className="relative w-full max-w-[240px] overflow-hidden rounded-md shadow-xl transition-transform duration-200 group-hover:scale-[1.015]"
                  style={{ aspectRatio: `${frame.canvasWidth} / ${frame.canvasHeight}` }}
                >
                  <img
                    src={frame.imageUrl}
                    alt={frame.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-contain"
                  />
                  {showSlotGuides &&
                    frame.slots.map((slot) => (
                      <div
                        key={slot.index}
                        style={{
                          left: `${(slot.x / frame.canvasWidth) * 100}%`,
                          top: `${(slot.y / frame.canvasHeight) * 100}%`,
                          width: `${(slot.width / frame.canvasWidth) * 100}%`,
                          height: `${(slot.height / frame.canvasHeight) * 100}%`,
                        }}
                        className="pointer-events-none absolute flex items-center justify-center border border-dashed border-rose-500/65 bg-rose-500/[0.06]"
                      >
                        <span className="font-mono text-xs font-bold text-rose-600/85">
                          0{slot.index}
                        </span>
                      </div>
                    ))}
                  {activeOverlay && (
                    <img
                      src={activeOverlay.imageUrl}
                      alt={activeOverlay.name}
                      referrerPolicy="no-referrer"
                      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                    />
                  )}
                </div>

                {isSelected && (
                  <div className="absolute right-4 top-4 flex h-7 w-7 items-center justify-center rounded-full bg-rose-600 text-white">
                    <Check className="h-4 w-4" />
                  </div>
                )}
              </div>

              {/* Card Details */}
              <div className="flex flex-1 flex-col justify-between p-5">
                <div>
                  <h2 className="text-base font-semibold text-white">{frame.name}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                    {frame.description}
                  </p>
                  <div className="mt-2.5 flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                    <span>
                      {frame.canvasWidth} × {frame.canvasHeight}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>4×6 인치</span>
                    <span aria-hidden="true">·</span>
                    <span>{frame.slots.length}컷</span>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3.5">
                  <span
                    className={`text-xs font-medium ${
                      isSelected ? 'text-rose-400' : 'text-zinc-400'
                    }`}
                  >
                    {isSelected ? '선택됨' : '클릭하여 선택'}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingFrame(frame);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-white whitespace-nowrap"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    좌표 편집
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Bottom Shoot Options & Primary CTA Bar */}
      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#141418] px-6 py-4">
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
              카운트다운
            </span>
            <div className="flex items-center gap-1 rounded-lg bg-[#0B0B0D] p-1">
              {(
                [
                  { value: 3, label: '3초' },
                  { value: 5, label: '5초' },
                  { value: 7, label: '7초' },
                  { value: 10, label: '10초' },
                  { value: 0, label: '수동' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdateCameraConfig({ countdownSeconds: opt.value })}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    cameraConfig.countdownSeconds === opt.value
                      ? 'bg-[#1F1F27] text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#0B0B0D] px-2.5 py-1 text-xs text-zinc-300">
              <span className="text-[11px] text-zinc-400 whitespace-nowrap">직접 입력</span>
              <input
                type="number"
                min={0}
                max={30}
                step={1}
                value={cameraConfig.countdownSeconds}
                onChange={(e) => {
                  const nextVal = Math.max(0, Math.min(30, Math.round(Number(e.target.value) || 0)));
                  onUpdateCameraConfig({ countdownSeconds: nextVal });
                }}
                aria-label="카운트다운 초 직접 입력"
                className="w-11 bg-transparent text-right font-mono text-xs font-semibold text-white tabular-nums focus:outline-none"
              />
              <span className="text-[11px] text-zinc-400">초</span>
            </label>
          </div>

          <button
            type="button"
            onClick={() =>
              onUpdateCameraConfig({ soundEnabled: !cameraConfig.soundEnabled })
            }
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 transition-colors hover:text-white whitespace-nowrap"
          >
            {cameraConfig.soundEnabled ? (
              <Volume2 className="h-4 w-4 text-zinc-200" />
            ) : (
              <VolumeX className="h-4 w-4 text-zinc-500" />
            )}
            {cameraConfig.soundEnabled ? '카운트다운 효과음 켜짐' : '효과음 꺼짐'}
          </button>
        </div>

        <button
          type="button"
          onClick={onStartShoot}
          disabled={!activeFrame}
          className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          {activeFrame
            ? activeOverlay
              ? `${activeFrame.name} + ${activeOverlay.name} 촬영 시작`
              : `${activeFrame.name} 프레임으로 촬영 시작`
            : '촬영 시작'}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      {/* Frame Editor / Upload Modal */}
      {editingFrame !== null && (
        <FrameEditorModal
          initialFrame={editingFrame === 'new' ? null : editingFrame}
          onSave={(saved) => {
            onSaveFrame(saved);
            onSelectFrame(saved.id);
            setEditingFrame(null);
          }}
          onResetBuiltin={(id) => {
            onResetBuiltinFrame(id);
            setEditingFrame(null);
          }}
          onDeleteCustom={(id) => {
            onDeleteCustomFrame(id);
            setEditingFrame(null);
          }}
          onClose={() => setEditingFrame(null)}
        />
      )}
    </div>
  );
}
