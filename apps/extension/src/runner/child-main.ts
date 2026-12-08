// Điểm vào của tiến trình con (dist/runner.cjs): extension fork file này để chạy đội Agent mà editor không bị đơ.
import { randomUUID } from 'node:crypto';
import { RunnerCommand, type RunnerMessage } from '@aipso/contracts';
import { probeAi } from './ai.js';
import { startRun } from './child.js';
import type { LmReplyCmd, LmRequester } from './vscode-lm.js';

const abort = new AbortController();
// Tạm dừng: ngừng nhận việc mới và hủy lệnh dài đang chạy (G3, Agent sửa khung).
const control = { paused: false, signal: abort.signal };
const pending: Promise<void>[] = [];
const lmWaiters = new Map<string, { resolve: (r: LmReplyCmd) => void; timer: ReturnType<typeof setTimeout> }>();

const send = (m: RunnerMessage) => {
  pending.push(new Promise((resolve) => process.send?.(m, undefined, undefined, () => resolve()) ?? resolve()));
};

const requestLm: LmRequester = (req) =>
  new Promise((resolve) => {
    const id = randomUUID();
    const timer = setTimeout(() => {
      lmWaiters.delete(id);
      resolve({ type: 'lm.reply', id, ok: false, errorKind: 'unavailable', message: 'Hết thời gian chờ phản hồi từ vscode.lm của editor.' });
    }, 5 * 60_000);
    lmWaiters.set(id, { resolve, timer });
    send({ type: 'lm.request', id, ...req });
  });

process.on('message', (raw) => {
  const r = RunnerCommand.safeParse(raw);
  if (!r.success) return;
  if (r.data.type === 'lm.reply') {
    const w = lmWaiters.get(r.data.id);
    if (w) {
      clearTimeout(w.timer);
      lmWaiters.delete(r.data.id);
      w.resolve(r.data);
    }
    return;
  }
  if (r.data.type === 'pause') {
    control.paused = true;
    abort.abort();
    for (const [id, w] of lmWaiters) {
      clearTimeout(w.timer);
      lmWaiters.delete(id);
      w.resolve({ type: 'lm.reply', id, ok: false, errorKind: 'error', message: 'Đã tạm dừng theo yêu cầu.' });
    }
    return;
  }
  const job = r.data.type === 'probe' ? probeAi(r.data.ai, send, { requestLm }) : startRun(r.data, { send, control, requestLm });
  void job.finally(async () => {
    await Promise.all(pending);
    process.exit(0);
  });
});
