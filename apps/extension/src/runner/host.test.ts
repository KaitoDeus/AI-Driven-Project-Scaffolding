import { describe, expect, it, vi } from 'vitest';
import { RunnerHost, type ChildLike } from './host.js';

function fakeChild() {
  const handlers: Record<string, ((x: unknown) => void)[]> = { message: [], exit: [] };
  const sent: unknown[] = [];
  const child: ChildLike & { emit(ev: 'message' | 'exit', x: unknown): void; sent: unknown[]; killed: boolean } = {
    sent,
    killed: false,
    send: (m) => { sent.push(m); },
    on: ((ev: 'message' | 'exit', f: (x: unknown) => void) => { handlers[ev]!.push(f); }) as ChildLike['on'],
    kill: () => { child.killed = true; },
    emit: (ev, x) => { for (const f of handlers[ev]!) f(x); },
  };
  return child;
}

const startCmd = { type: 'start', projectDir: 'D:/x', untilStep: 'scaffold', demo: true } as const;
const ev = { seq: 1, at: '2026-12-03T00:00:00.000Z', runId: 'r1', kind: 'task.start', taskId: 'spec', agent: 'spec', step: 'analyze', attempt: 1, level: 'normal' };

function setup() {
  const child = fakeChild();
  const d = { fork: vi.fn(() => child), script: 'dist/runner.cjs', post: vi.fn(), log: vi.fn(), notify: vi.fn() };
  return { child, d, host: new RunnerHost(d) };
}

describe('RunnerHost', () => {
  it('start gửi lệnh start; event → post snapshot đã reduce', () => {
    const { child, d, host } = setup();
    expect(host.start(startCmd)).toBe(true);
    expect(d.fork).toHaveBeenCalledWith('dist/runner.cjs');
    expect(child.sent).toEqual([startCmd]);
    child.emit('message', { type: 'event', event: ev });
    expect(host.snapshot.tasks.spec?.state).toBe('running');
    expect(d.post).toHaveBeenLastCalledWith(host.snapshot);
  });

  it('start lần 2 khi đang chạy → false và notify, không fork thêm', () => {
    const { d, host } = setup();
    host.start(startCmd);
    expect(host.start(startCmd)).toBe(false);
    expect(d.fork).toHaveBeenCalledTimes(1);
    expect(d.notify).toHaveBeenCalledWith('Đội Agent đang chạy, chờ xong hoặc tạm dừng trước');
  });

  it('thông điệp sai kiểu bị bỏ qua, có log', () => {
    const { child, d, host } = setup();
    host.start(startCmd);
    child.emit('message', { type: 'event', event: { kind: 'la' } });
    expect(d.log).toHaveBeenCalled();
    expect(host.snapshot.status).toBe('idle');
  });

  it('tiến trình con thoát trước done → failed và notify', () => {
    const { child, d, host } = setup();
    host.start(startCmd);
    child.emit('exit', 3);
    expect(host.snapshot.status).toBe('failed');
    expect(host.running).toBe(false);
    expect(d.notify).toHaveBeenCalledWith('Bộ chạy dừng bất thường (mã 3)');
  });

  it('done rồi exit 0 thì không báo lỗi; chạy lại được', () => {
    const { child, d, host } = setup();
    host.start(startCmd);
    child.emit('message', { type: 'done', status: 'done' });
    child.emit('exit', 0);
    expect(d.notify).not.toHaveBeenCalled();
    expect(host.running).toBe(false);
    expect(host.start(startCmd)).toBe(true);
  });

  it('pause gửi {type:"pause"}; error từ tiến trình con thì notify', () => {
    const { child, d, host } = setup();
    host.start(startCmd);
    host.pause();
    expect(child.sent).toContainEqual({ type: 'pause' });
    child.emit('message', { type: 'error', message: 'hỏng' });
    expect(d.notify).toHaveBeenCalledWith('AIPSO: hỏng');
  });
});

describe('RunnerHost.probe', () => {
  const probeCmd = { type: 'probe', ai: { mode: 'subscription', models: {}, cacheDir: 'C:/c' } } as never;
  const reply = { type: 'probe', model: 'claude-haiku-5-5', provider: 'claude-code', tokensIn: 40, tokensOut: 2, durationMs: 900, reply: 'OK' };

  it('fork tiến trình riêng, gửi lệnh probe, trả kết quả; không đụng snapshot của lần chạy', async () => {
    const { child, d, host } = setup();
    const p = host.probe(probeCmd);
    expect(child.sent).toEqual([probeCmd]);
    child.emit('message', reply);
    await expect(p).resolves.toEqual(reply);
    expect(d.post).not.toHaveBeenCalled();
    expect(host.running).toBe(false);
  });

  it('error từ tiến trình con → trả error; thoát mà không trả lời → error', async () => {
    const a = setup();
    const p1 = a.host.probe(probeCmd);
    a.child.emit('message', { type: 'error', message: 'Claude Code chưa đăng nhập' });
    await expect(p1).resolves.toEqual({ type: 'error', message: 'Claude Code chưa đăng nhập' });
    const b = setup();
    const p2 = b.host.probe(probeCmd);
    b.child.emit('exit', 1);
    await expect(p2).resolves.toMatchObject({ type: 'error' });
  });
});

describe('RunnerHost.onDone', () => {
  it('onLmRequest chuyển lm.request thành lm.reply cho cả start và probe', async () => {
    const child = fakeChild();
    const host = new RunnerHost({
      fork: () => child,
      script: 's',
      post: () => undefined,
      log: () => undefined,
      notify: () => undefined,
      onLmRequest: async (req) => ({ type: 'lm.reply', id: req.id, ok: true, text: 'OK', inputTokens: 5, outputTokens: 1 }),
    });
    host.start(startCmd);
    child.emit('message', { type: 'lm.request', id: 'req-1', model: 'gemini-4-hydrogen', system: 'S', user: 'U', maxTokens: 128 });
    await new Promise((r) => setTimeout(r, 10));
    expect(child.sent).toContainEqual({ type: 'lm.reply', id: 'req-1', ok: true, text: 'OK', inputTokens: 5, outputTokens: 1 });
  });

  it('onDone báo lần chạy kết thúc kèm trạng thái và lệnh start (để sao lưu, cập nhật hạn mức)', () => {
    const child = fakeChild();
    const done: unknown[] = [];
    const host = new RunnerHost({ fork: () => child, script: 's', post: () => undefined, log: () => undefined, notify: () => undefined, onDone: (status, cmd) => done.push([status, cmd.projectDir]) });
    host.start(startCmd);
    child.emit('message', { type: 'done', status: 'paused' });
    expect(done).toEqual([['paused', 'D:/x']]);
  });
});
