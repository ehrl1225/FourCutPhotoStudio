import React, { useRef, useState } from 'react';
import { RotateCcw, Trash2, Upload, X } from 'lucide-react';
import type { CompositeMode, FrameDefinition, FrameSlot } from '../types';
import { BUILTIN_FRAMES } from '../data/frames';

interface FrameEditorModalProps {
  initialFrame: FrameDefinition | null; // null = create new custom frame
  onSave: (frame: FrameDefinition) => void;
  onResetBuiltin?: (frameId: string) => void;
  onDeleteCustom?: (frameId: string) => void;
  onClose: () => void;
}

const DEFAULT_NEW_SLOTS: FrameSlot[] = [
  { index: 1, x: 92, y: 592, width: 698, height: 846 },
  { index: 2, x: 875, y: 181, width: 698, height: 846 },
  { index: 3, x: 92, y: 1478, width: 698, height: 846 },
  { index: 4, x: 875, y: 1068, width: 698, height: 846 },
];

export function FrameEditorModal({
  initialFrame,
  onSave,
  onResetBuiltin,
  onDeleteCustom,
  onClose,
}: FrameEditorModalProps) {
  const isEditing = Boolean(initialFrame);
  const isBuiltin = Boolean(
    initialFrame && BUILTIN_FRAMES.some((f) => f.id === initialFrame.id)
  );

  const [name, setName] = useState(initialFrame?.name || '커스텀 네컷 프레임');
  const [description, setDescription] = useState(
    initialFrame?.description || '사용자 지정 4컷 프레임'
  );
  const [imageUrl, setImageUrl] = useState(initialFrame?.imageUrl || '');
  const [canvasWidth, setCanvasWidth] = useState(initialFrame?.canvasWidth || 1664);
  const [canvasHeight, setCanvasHeight] = useState(initialFrame?.canvasHeight || 2496);
  const [compositeMode, setCompositeMode] = useState<CompositeMode>(
    initialFrame?.compositeMode || 'over-frame'
  );
  const [slots, setSlots] = useState<FrameSlot[]>(
    initialFrame?.slots
      ? initialFrame.slots.map((s) => ({ ...s }))
      : DEFAULT_NEW_SLOTS.map((s) => ({ ...s }))
  );
  const [selectedSlotIdx, setSelectedSlotIdx] = useState<number>(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('PNG 또는 JPG 이미지 파일만 업로드할 수 있습니다.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const scaleX = w / canvasWidth;
        const scaleY = h / canvasHeight;
        setImageUrl(dataUrl);
        setCanvasWidth(w);
        setCanvasHeight(h);
        // Proportionally scale existing slot coordinates to fit new frame dimensions
        setSlots((prev) =>
          prev.map((s) => ({
            ...s,
            x: Math.round(s.x * scaleX),
            y: Math.round(s.y * scaleY),
            width: Math.round(s.width * scaleX),
            height: Math.round(s.height * scaleY),
          }))
        );
        setUploadError(null);
      };
      img.onerror = () => setUploadError('이미지 크기를 읽을 수 없습니다.');
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const updateSlotField = (
    idx: number,
    field: 'x' | 'y' | 'width' | 'height',
    raw: string
  ) => {
    const num = Math.max(0, Math.round(Number(raw) || 0));
    setSlots((prev) =>
      prev.map((slot, i) => (i === idx ? { ...slot, [field]: num } : slot))
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageUrl) {
      setUploadError('프레임 이미지를 먼저 업로드해주세요.');
      return;
    }
    onSave({
      id: initialFrame?.id || `custom_${Date.now()}`,
      name: name.trim() || '커스텀 프레임',
      description: description.trim() || '사용자 지정 프레임',
      imageUrl,
      canvasWidth,
      canvasHeight,
      compositeMode,
      slots,
      isCustom: !isBuiltin,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="frame-editor-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#141418]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 id="frame-editor-title" className="text-lg font-semibold text-white">
              {isEditing ? `프레임 좌표 편집 — ${initialFrame?.name}` : '새 커스텀 프레임 추가'}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              프레임 원본 해상도 기준({canvasWidth} × {canvasHeight}px)으로 4개 사진이 들어갈 좌표를 지정하세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="닫기"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="grid flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-12">
          {/* Left: Visual coordinate preview */}
          <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#0B0B0D] p-5 lg:col-span-5">
            {imageUrl ? (
              <div
                className="relative w-full max-w-[320px] overflow-hidden rounded-lg border border-white/15 bg-zinc-900"
                style={{ aspectRatio: `${canvasWidth} / ${canvasHeight}` }}
              >
                <img
                  src={imageUrl}
                  alt={name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-contain"
                />
                {slots.map((slot, idx) => {
                  const isSelected = selectedSlotIdx === idx;
                  return (
                    <button
                      key={slot.index}
                      type="button"
                      onClick={() => setSelectedSlotIdx(idx)}
                      style={{
                        left: `${(slot.x / canvasWidth) * 100}%`,
                        top: `${(slot.y / canvasHeight) * 100}%`,
                        width: `${(slot.width / canvasWidth) * 100}%`,
                        height: `${(slot.height / canvasHeight) * 100}%`,
                      }}
                      className={`absolute flex flex-col items-center justify-center border-2 transition-colors ${
                        isSelected
                          ? 'border-rose-500 bg-rose-500/25 text-white'
                          : 'border-sky-400/80 bg-sky-500/15 text-sky-100 hover:bg-sky-500/25'
                      }`}
                    >
                      <span className="font-mono text-sm font-bold drop-shadow">
                        CUT {slot.index}
                      </span>
                      <span className="font-mono text-[10px] opacity-90 drop-shadow">
                        {slot.width}×{slot.height}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex aspect-[2/3] w-full max-w-[300px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-white/20 bg-white/[0.02] p-6 text-center transition-colors hover:border-rose-400/60 hover:bg-white/[0.04]"
              >
                <Upload className="h-8 w-8 text-zinc-400" />
                <div className="text-sm font-medium text-white">프레임 PNG / JPG 업로드</div>
                <p className="text-xs text-zinc-400">권장 비율 2:3 (예: 1664×2496px)</p>
              </button>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleImageUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                {imageUrl ? '프레임 이미지 변경' : '이미지 선택'}
              </button>
              <span className="font-mono text-xs text-zinc-400 tabular-nums">
                {canvasWidth} × {canvasHeight} px
              </span>
            </div>
            {uploadError && (
              <p className="mt-2 text-xs text-rose-400">{uploadError}</p>
            )}
          </div>

          {/* Right: Frame metadata & 4-slot coordinates */}
          <div className="flex flex-col gap-5 lg:col-span-7">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-300">프레임 이름</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
                  required
                />
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-zinc-300">합성 방식</span>
                <select
                  value={compositeMode}
                  onChange={(e) => setCompositeMode(e.target.value as CompositeMode)}
                  className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
                >
                  <option value="over-frame">불투명 프레임 위에 사진 배치 (흰 빈칸 프레임)</option>
                  <option value="under-frame">투명 PNG 프레임 아래에 사진 배치 (구멍 뚫린 PNG)</option>
                </select>
              </label>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-zinc-300">설명</span>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="rounded-lg border border-white/15 bg-[#0B0B0D] px-3 py-2 text-sm text-white focus:border-rose-500 focus:outline-none"
              />
            </label>

            {/* 4 Slot coordinate inputs */}
            <div className="border-t border-white/10 pt-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">4컷 사진 위치 좌표 (px)</h3>
                <span className="text-xs text-zinc-400">
                  좌측 미리보기에서 영역을 클릭하면 해당 컷이 강조됩니다
                </span>
              </div>

              <div className="space-y-2.5">
                {slots.map((slot, idx) => {
                  const isSelected = selectedSlotIdx === idx;
                  return (
                    <div
                      key={slot.index}
                      onClick={() => setSelectedSlotIdx(idx)}
                      className={`grid grid-cols-5 items-center gap-2.5 rounded-lg border p-2.5 transition-colors ${
                        isSelected
                          ? 'border-rose-500/60 bg-rose-500/10'
                          : 'border-white/10 bg-[#0B0B0D]'
                      }`}
                    >
                      <div className="font-mono text-xs font-semibold text-white">
                        CUT 0{slot.index}
                      </div>
                      {(['x', 'y', 'width', 'height'] as const).map((field) => (
                        <label key={field} className="flex flex-col gap-1">
                          <span className="font-mono text-[10px] text-zinc-400">
                            {field === 'x'
                              ? 'X'
                              : field === 'y'
                                ? 'Y'
                                : field === 'width'
                                  ? '너비(W)'
                                  : '높이(H)'}
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={slot[field]}
                            onChange={(e) => updateSlotField(idx, field, e.target.value)}
                            className="w-full rounded border border-white/15 bg-[#141418] px-2 py-1 font-mono text-xs text-white tabular-nums focus:border-rose-500 focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer Actions */}
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
              <div className="flex items-center gap-2">
                {isBuiltin && initialFrame && onResetBuiltin && (
                  <button
                    type="button"
                    onClick={() => onResetBuiltin(initialFrame.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    기본 좌표 복원
                  </button>
                )}
                {!isBuiltin && initialFrame && onDeleteCustom && (
                  <button
                    type="button"
                    onClick={() => onDeleteCustom(initialFrame.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 px-3 py-2 text-xs font-medium text-rose-400 transition-colors hover:bg-rose-500/15 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    프레임 삭제
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-zinc-300 transition-colors hover:bg-white/10 hover:text-white whitespace-nowrap"
                >
                  취소
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-rose-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap"
                >
                  프레임 저장
                </button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
