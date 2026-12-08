import { emptySnapshot, reduceTeam, RunnerMessage, type RunnerCommand, type TeamRunStatus, type TeamSnapshot } from '@aipso/contracts';

export type ChildLike = {
  send(m: unknown): void;
  on(ev: 'message', f: (m: unknown) => void): void;
  on(ev: 'exit', f: (code: number | null) => void): void;
  kill(): void;
};

export type ProbeReply = Extract<RunnerMessage, { type: 'probe' | 'error' }>;

export type LmRequestHandler = (req: Extract<RunnerMessage, { type: 'lm.request' }>) => Promise<Extract<RunnerCommand, { type: 'lm.reply' }>>;

export type HostDeps = {
  fork: (script: string) => ChildLike;
  script: string;
  post: (s: TeamSnapshot) => void;
  log: (m: string) => void;
  notify: (m: string) => void;
  /** Xử lý yêu cầu gọi vscode.lm từ tiến trình con. */
  onLmRequest?: LmRequestHandler;
  /** Lần chạy kết thúc (done, paused, failed): sao lưu .aipso/, cập nhật hạn mức. */
  onDone?: (status: TeamRunStatus, cmd: Extract<RunnerCommand, { type: 'start' }>) => void;
};

/** Phía extension của bộ chạy: fork tiến trình con, gộp sự kiện thành snapshot cho M3. */
export class RunnerHost {
  #child: ChildLike | null = null;
  #snapshot: TeamSnapshot = emptySnapshot();
  #finished = false;
  #cmd: Extract<RunnerCommand, { type: 'start' }> | null = null;

  constructor(private readonly d: HostDeps) {}

  get running(): boolean {
    return this.#child !== null;
  }

  get snapshot(): TeamSnapshot {
    return this.#snapshot;
  }

  start(cmd: Extract<RunnerCommand, { type: 'start' }>): boolean {
    if (this.#child) {
      this.d.notify('Đội Agent đang chạy, chờ xong hoặc tạm dừng trước');
      return false;
    }
    const child = this.d.fork(this.d.script);
    this.#child = child;
    this.#finished = false;
    this.#cmd = cmd;
    this.#snapshot = emptySnapshot();
    this.d.post(this.#snapshot);
    child.on('message', (raw) => this.#onMessage(raw));
    child.on('exit', (code) => {
      if (this.#child !== child) return;
      this.#child = null;
      if (!this.#finished) {
        this.#snapshot = { ...this.#snapshot, status: 'failed' };
        this.d.post(this.#snapshot);
        this.d.notify(`Bộ chạy dừng bất thường (mã ${code ?? 'không rõ'})`);
      }
    });
    child.send(cmd);
    return true;
  }

  #forwardLm(child: ChildLike, req: Extract<RunnerMessage, { type: 'lm.request' }>): void {
    const run = this.d.onLmRequest ?? (async () => ({
      type: 'lm.reply' as const,
      id: req.id,
      ok: false,
      errorKind: 'unavailable' as const,
      message: 'Editor hiện chưa bật cầu nối vscode.lm.',
    }));
    void run(req).then(
      (reply) => {
        try { child.send(reply); } catch { /* tiến trình con đã thoát */ }
      },
      (err: unknown) => {
        try {
          child.send({ type: 'lm.reply', id: req.id, ok: false, errorKind: 'error', message: err instanceof Error ? err.message : String(err) } satisfies RunnerCommand);
        } catch { /* tiến trình con đã thoát */ }
      },
    );
  }

  /** Thử kết nối AI ở tiến trình con riêng, không ảnh hưởng lần chạy đang có. */
  probe(cmd: Extract<RunnerCommand, { type: 'probe' }>): Promise<ProbeReply> {
    return new Promise((resolve) => {
      const child = this.d.fork(this.d.script);
      let done = false;
      const finish = (r: ProbeReply) => {
        if (done) return;
        done = true;
        resolve(r);
      };
      child.on('message', (raw) => {
        const r = RunnerMessage.safeParse(raw);
        if (!r.success) return;
        if (r.data.type === 'lm.request') return void this.#forwardLm(child, r.data);
        if (r.data.type === 'probe' || r.data.type === 'error') finish(r.data);
      });
      child.on('exit', (code) => finish({ type: 'error', message: `Bộ chạy dừng bất thường (mã ${code ?? 'không rõ'})` }));
      child.send(cmd);
    });
  }

  pause(): void {
    this.#child?.send({ type: 'pause' } satisfies RunnerCommand);
  }

  #onMessage(raw: unknown): void {
    const r = RunnerMessage.safeParse(raw);
    if (!r.success) {
      this.d.log(`Bỏ qua thông điệp không hợp lệ từ bộ chạy: ${JSON.stringify(raw)?.slice(0, 200)}`);
      return;
    }
    const m = r.data;
    if (m.type === 'lm.request') {
      if (this.#child) this.#forwardLm(this.#child, m);
      return;
    }
    if (m.type === 'event') {
      this.#snapshot = reduceTeam(this.#snapshot, m.event);
      this.d.post(this.#snapshot);
    } else if (m.type === 'done') {
      this.#finished = true;
      if (this.#cmd) this.d.onDone?.(m.status, this.#cmd);
    } else if (m.type === 'error') {
      this.#finished = true;
      this.d.notify(`AIPSO: ${m.message}`);
    }
  }
}
