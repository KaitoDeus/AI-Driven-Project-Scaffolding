import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { nodeShell, TAIL_LINES } from './shell';

const node = process.execPath;
// Thư mục có dấu và khoảng trắng (máy tác giả: C:\Users\NGUYỄN CÔNG TÀI).
const dir = mkdtempSync(join(tmpdir(), 'NGUYỄN thử '));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const shell = nodeShell();

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
}

describe('nodeShell (lệnh của G3 chạy thật)', () => {
  it('giữ 40 dòng cuối, log đầy đủ ra file', async () => {
    const logFile = join(dir, 'install.log');
    const r = await shell.run(node, ['-e', 'for (let i = 1; i <= 5000; i++) console.log("dòng " + i)'], { cwd: dir, timeoutMs: 30_000, logFile });
    expect(r.code).toBe(0);
    expect(r.timedOut).toBe(false);
    const tail = r.tail.trim().split('\n');
    expect(tail).toHaveLength(TAIL_LINES);
    expect(tail.at(-1)).toBe('dòng 5000');
    expect(readFileSync(logFile, 'utf8').trim().split('\n')).toHaveLength(5000);
  });

  it('quá thời gian thì dừng tiến trình, báo timedOut', async () => {
    const t0 = Date.now();
    const r = await shell.run(node, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, timeoutMs: 500 });
    expect(r.timedOut).toBe(true);
    expect(r.code).not.toBe(0);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it('hủy bằng AbortSignal thì dừng ngay', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 300);
    const t0 = Date.now();
    const r = await shell.run(node, ['-e', 'setInterval(() => {}, 1000)'], { cwd: dir, timeoutMs: 60_000, signal: ac.signal });
    expect(r.code).not.toBe(0);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it('chạy server nền, gọi HTTP, dừng thì nhả cổng', async () => {
    const port = await freePort();
    expect(await shell.portFree(port)).toBe(true);
    const srv = shell.start(node, ['-e', `require('http').createServer((q, s) => s.end('{"db":"ok"}')).listen(${port})`], { cwd: dir });
    let res: { status: number; body: string } | null = null;
    for (let i = 0; i < 50 && !res; i++) {
      res = await shell.httpGet(`http://127.0.0.1:${port}/`, 1000);
      if (!res) await new Promise((r) => setTimeout(r, 100));
    }
    expect(res).toEqual({ status: 200, body: '{"db":"ok"}' });
    expect(await shell.portFree(port)).toBe(false);
    await srv.stop();
    expect(await shell.portFree(port)).toBe(true);
  });

  it('chạy được npm (npm.cmd trên Windows) trong thư mục có dấu, có khoảng trắng', async () => {
    const r = await shell.run('npm', ['--version'], { cwd: dir, timeoutMs: 60_000 });
    expect(r.code).toBe(0);
    expect(r.tail.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('httpGet trả null khi không có ai nghe', async () => {
    expect(await shell.httpGet(`http://127.0.0.1:${await freePort()}/`, 500)).toBeNull();
  });

  it('lọc mã màu ANSI khỏi tail và logFile', async () => {
    const logFile = join(dir, 'ansi.log');
    const esc = String.fromCharCode(27);
    const r = await shell.run(node, ['-e', `console.log("${esc}[1;91merror${esc}[0m: duplicate")`], { cwd: dir, timeoutMs: 30_000, logFile });
    expect(r.tail.trim()).toBe('error: duplicate');
    expect(readFileSync(logFile, 'utf8').trim()).toBe('error: duplicate');
  });
});
