import { AlertCircle, CheckCircle2, Clock, Printer, RefreshCw, X } from 'lucide-react';
import type { PrintJob } from '../types';

interface PrintQueueDrawerProps {
  open: boolean;
  jobs: PrintJob[];
  onClose: () => void;
  onRetry: (jobId: string) => void;
  onRefresh: () => void;
}

const STATUS_LABEL: Record<PrintJob['status'], string> = {
  queued: '대기 중',
  spooling: '프린터 전송 중',
  printing: '인쇄 중',
  completed: '출력 완료',
  failed: '출력 실패',
};

export function PrintQueueDrawer({
  open,
  jobs,
  onClose,
  onRetry,
  onRefresh,
}: PrintQueueDrawerProps) {
  if (!open) return null;

  const activeCount = jobs.filter(
    (j) => j.status === 'queued' || j.status === 'spooling' || j.status === 'printing'
  ).length;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-white/10 bg-[#141418]"
        aria-label="비동기 프린터 출력 대기열"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-white">비동기 출력 대기열</h2>
            <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
              진행 중 {activeCount}건 · 전체 {jobs.length}건
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRefresh}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
              aria-label="대기열 새로고침"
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

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-white/10 bg-[#0B0B0D] px-6 py-14 text-center">
              <Printer className="h-8 w-8 text-zinc-500" />
              <p className="mt-3 text-sm font-medium text-zinc-200">
                등록된 출력 작업이 없습니다
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                테스트 출력이나 촬영 결과 출력을 시작하면 이곳에서 백그라운드 진행 상태를 확인할 수 있습니다.
              </p>
            </div>
          ) : (
            jobs.map((job) => {
              const isBusy =
                job.status === 'queued' ||
                job.status === 'spooling' ||
                job.status === 'printing';
              return (
                <div
                  key={job.id}
                  className="flex gap-3.5 rounded-xl border border-white/10 bg-[#0B0B0D] p-3.5"
                >
                  <div className="h-20 w-14 shrink-0 overflow-hidden rounded-md border border-white/10 bg-zinc-900">
                    <img
                      src={job.thumbnailUrl}
                      alt={job.frameName}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="truncate text-sm font-semibold text-white">
                        {job.isTestPage ? '프린터 테스트 시트' : job.frameName}
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
                          job.status === 'completed'
                            ? 'text-emerald-400'
                            : job.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {job.status === 'completed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : job.status === 'failed' ? (
                          <AlertCircle className="h-3.5 w-3.5" />
                        ) : (
                          <Clock className="h-3.5 w-3.5" />
                        )}
                        {STATUS_LABEL[job.status]}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-zinc-400 tabular-nums">
                      <span className="truncate max-w-[160px]">{job.printerName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.paperSize.toUpperCase()}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.copies}매</span>
                    </div>

                    {isBusy && (
                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className="h-full rounded-full bg-rose-500 transition-all duration-300"
                          style={{ width: `${Math.max(10, job.progress)}%` }}
                        />
                      </div>
                    )}

                    {job.error && (
                      <p className="mt-1.5 text-xs text-rose-400">{job.error}</p>
                    )}

                    <div className="mt-2 flex items-center justify-between text-[11px] text-zinc-500 tabular-nums">
                      <span>{new Date(job.createdAt).toLocaleTimeString('ko-KR')}</span>
                      {(job.status === 'failed' || job.status === 'completed') && (
                        <button
                          type="button"
                          onClick={() => onRetry(job.id)}
                          className="font-medium text-zinc-300 transition-colors hover:text-white"
                        >
                          {job.status === 'failed' ? '다시 시도' : '1매 재출력'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
