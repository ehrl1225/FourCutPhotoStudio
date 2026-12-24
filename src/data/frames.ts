import type { FrameDefinition, FrameOverlay } from '../types';

export const BUILTIN_OVERLAYS: FrameOverlay[] = [
  {
    id: 'jesus-overlay-1',
    name: '오버레이 1 (하트 포즈)',
    description: '볼하트 · 머리위 하트 · 산타 반쪽하트 · 손하트 포즈',
    imageUrl: '/assets/aistudio/jesus_1_overlay_48e78723.png',
  },
  {
    id: 'jesus-overlay-2',
    name: '오버레이 2 (브이 · 산타 포즈)',
    description: '브이 · 머리위 하트 · 산타 포인팅 · 손하트 포즈',
    imageUrl: '/assets/aistudio/jesus_2_overlay_27feaf95.png',
  },
];

export const BUILTIN_FRAMES: FrameDefinition[] = [
  {
    id: 'winter-brick-tree',
    name: '겨울 벽돌 트리',
    description: '붉은 밤하늘과 눈 쌓인 벽돌 담장, 크리스마스 트리 & 눈사람 4컷 프레임',
    imageUrl: '/assets/aistudio/frame1_c7d3295c.png',
    canvasWidth: 1664,
    canvasHeight: 2496,
    compositeMode: 'over-frame',
    slots: [
      { index: 1, x: 92, y: 592, width: 698, height: 846 },
      { index: 2, x: 875, y: 181, width: 698, height: 846 },
      { index: 3, x: 92, y: 1478, width: 698, height: 846 },
      { index: 4, x: 875, y: 1068, width: 698, height: 846 },
    ],
  },
  {
    id: 'snowman-pine-forest',
    name: '눈사람 전나무 숲',
    description: '깊은 겨울 숲속에서 트리를 꾸미는 눈사람 일러스트 4컷 프레임',
    imageUrl: '/assets/aistudio/frame2_214ffd0a.png',
    canvasWidth: 1664,
    canvasHeight: 2496,
    compositeMode: 'over-frame',
    slots: [
      { index: 1, x: 92, y: 591, width: 698, height: 847 },
      { index: 2, x: 875, y: 180, width: 698, height: 847 },
      { index: 3, x: 92, y: 1479, width: 698, height: 846 },
      { index: 4, x: 875, y: 1068, width: 698, height: 847 },
    ],
  },
];

const CUSTOM_FRAMES_KEY = 'fourcut_studio_custom_frames_v1';
const FRAME_OVERRIDES_KEY = 'fourcut_studio_frame_overrides_v1';

export function loadFrames(): FrameDefinition[] {
  let overrides: Record<string, FrameDefinition> = {};
  let custom: FrameDefinition[] = [];
  try {
    const rawOverrides = localStorage.getItem(FRAME_OVERRIDES_KEY);
    if (rawOverrides) overrides = JSON.parse(rawOverrides);
  } catch {
    // ignore storage errors
  }
  try {
    const rawCustom = localStorage.getItem(CUSTOM_FRAMES_KEY);
    if (rawCustom) custom = JSON.parse(rawCustom);
  } catch {
    // ignore storage errors
  }

  const builtins = BUILTIN_FRAMES.map((frame) =>
    overrides[frame.id] ? { ...frame, ...overrides[frame.id] } : frame
  );
  return [...builtins, ...custom];
}

export function saveFrameUpdate(updated: FrameDefinition): FrameDefinition[] {
  const isBuiltin = BUILTIN_FRAMES.some((f) => f.id === updated.id);
  if (isBuiltin) {
    let overrides: Record<string, FrameDefinition> = {};
    try {
      const raw = localStorage.getItem(FRAME_OVERRIDES_KEY);
      if (raw) overrides = JSON.parse(raw);
    } catch {
      // ignore
    }
    overrides[updated.id] = updated;
    localStorage.setItem(FRAME_OVERRIDES_KEY, JSON.stringify(overrides));
  } else {
    let custom: FrameDefinition[] = [];
    try {
      const raw = localStorage.getItem(CUSTOM_FRAMES_KEY);
      if (raw) custom = JSON.parse(raw);
    } catch {
      // ignore
    }
    const idx = custom.findIndex((f) => f.id === updated.id);
    if (idx >= 0) {
      custom[idx] = updated;
    } else {
      custom.push({ ...updated, isCustom: true });
    }
    localStorage.setItem(CUSTOM_FRAMES_KEY, JSON.stringify(custom));
  }
  return loadFrames();
}

export function deleteCustomFrame(frameId: string): FrameDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_FRAMES_KEY);
    if (raw) {
      const custom = (JSON.parse(raw) as FrameDefinition[]).filter((f) => f.id !== frameId);
      localStorage.setItem(CUSTOM_FRAMES_KEY, JSON.stringify(custom));
    }
  } catch {
    // ignore
  }
  return loadFrames();
}

export function resetBuiltinFrame(frameId: string): FrameDefinition[] {
  try {
    const raw = localStorage.getItem(FRAME_OVERRIDES_KEY);
    if (raw) {
      const overrides = JSON.parse(raw) as Record<string, FrameDefinition>;
      delete overrides[frameId];
      localStorage.setItem(FRAME_OVERRIDES_KEY, JSON.stringify(overrides));
    }
  } catch {
    // ignore
  }
  return loadFrames();
}
