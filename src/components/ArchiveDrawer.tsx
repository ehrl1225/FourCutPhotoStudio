import { useState } from 'react';
import {
  Download,
  ExternalLink,
  FolderOpen,
  Images,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ArchivedSession } from '../types';

interface ArchiveDrawerProps {
  open: boolean;
  sessions: ArchivedSession[];
  photosDir: string;
  onClose: () => void;
  onRefresh: () => void;
  onOpenFolder: (sessionId?: string) => Promise<string>;
  onReprintSession: (session: ArchivedSession) => void;
}

export function ArchiveDrawer({
  open,
  sessions,
  photosDir,
  onClose,
  onRefresh,
  onOpenFolder,
  onReprintSession,
}: ArchiveDrawerProps) {
  const [folderFeedback, setFolderFeedback] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);

  if (!open) return null;

  const handleOpenFolder = async (sessionId?: string) => {
    setFolderError(null);
    setFolderFeedback(null);
    try {
      const openedPath = await onOpenFolder(sessionId);
      setFolderFeedback(
        sessionId
          ? `세션 폴더를 열었습니다: ${sessionId}/`
          : `저장 폴더를 열었습니다: ${openedPath || photosDir}`
      );
      window.setTimeout(() => setFolderFeedback(null), 2600);
    } catch (err) {
      setFolderError(
        err instanceof Error ? err.message : '저장 폴더를 여는 데 실패했습니다.'
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <aside
        className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-white/10 bg-[#141418]"
        aria-label="저장된 촬영 보관함"
      >
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-white">자동 저장 보관함</h2>
            <p className="mt-0.5 truncate font-mono text-xs text-zinc-400" title={photosDir}>
              {photosDir || './saved_photos'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleOpenFolder()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/10 whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              폴더 열기
            </button>
            <button
              type="button"
              onClick={onRefresh}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="보관함 새로고침"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="닫기"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {(folderFeedback || folderError) && (
          <div className="border-b border-white/10 px-5 py-2.5">
            {folderFeedback && (
              <p className="truncate text-xs text-emerald-300">{folderFeedback}</p>
            )}
            {folderError && (
              <p className="text-xs leading-relaxed text-rose-300">{folderError}</p>
            )}
          </div>
        )}

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {sessions.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#0B0B0D] px-6 py-16 text-center">
              <Images className="h-8 w-8 text-zinc-500" />
              <p className="mt-3 text-sm font-medium text-zinc-200">
                아직 저장된 촬영 기록이 없습니다
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                촬영 시 개별 1~4컷 원본과 최종 네컷 합성 이미지가 자동으로 폴더에 저장됩니다.
              </p>
              <button
                type="button"
                onClick={() => void handleOpenFolder()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                저장 폴더 바로 열기
              </button>
            </div>
          ) : (
            sessions.map((session) => (
              <div
                key={session.sessionId}
                className="rounded-xl border border-white/10 bg-[#0B0B0D] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      {session.frameName || '네컷 촬영'}
                    </h3>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-xs text-zinc-400 tabular-nums">
                      <span>{new Date(session.createdAt).toLocaleString('ko-KR')}</span>
                      <span aria-hidden="true">·</span>
                      <span>개별 {session.cutUrls.length}컷</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {session.finalUrl && (
                      <>
                        <a
                          href={
                            session.finalUrl.startsWith('data:')
                              ? session.finalUrl
                              : `${session.finalUrl}?download=1`
                          }
                          download={`${session.sessionId}_final.png`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-white/10 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          저장
                        </a>
                        <button
                          type="button"
                          onClick={() => onReprintSession(session)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 whitespace-nowrap"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          재출력
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-5 gap-2">
                  {/* Final composite thumbnail */}
                  <div className="col-span-1 overflow-hidden rounded-lg border border-rose-500/40 bg-zinc-900">
                    {session.finalUrl ? (
                      <img
                        src={session.finalUrl}
                        alt="최종 네컷"
                        referrerPolicy="no-referrer"
                        className="aspect-[2/3] h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex aspect-[2/3] items-center justify-center text-[10px] text-zinc-500">
                        미완료
                      </div>
                    )}
                  </div>

                  {/* Individual 4 raw cuts */}
                  {session.cutUrls.map((url, idx) => (
                    <a
                      key={`${session.sessionId}_cut_${idx}`}
                      href={url.startsWith('data:') ? url : `${url}?download=1`}
                      download={`${session.sessionId}_cut_${idx + 1}.jpg`}
                      title={`원본 컷 ${idx + 1} 다운로드`}
                      className="group relative overflow-hidden rounded-lg border border-white/10 bg-zinc-900"
                    >
                      <img
                        src={url}
                        alt={`원본 컷 ${idx + 1}`}
                        referrerPolicy="no-referrer"
                        className="aspect-[2/3] h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                      />
                      <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
                        #{idx + 1}
                      </span>
                    </a>
                  ))}
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                    <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{session.sessionId}/</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenFolder(session.sessionId)}
                    className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-zinc-300 transition-colors hover:text-white whitespace-nowrap"
                  >
                    <ExternalLink className="h-3 w-3" />
                    이 폴더 열기
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
