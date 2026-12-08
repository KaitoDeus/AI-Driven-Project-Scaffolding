import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AiUnavailableError } from '../types';
import { findBrowser, formatInspectError, inspectPage } from './browser';

const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '../../../../../apps/extension/skills');
// Chụp thật chỉ chạy trên Windows (sản phẩm chỉ hỗ trợ Windows; Chrome trên Linux CI không khởi động được khi thiếu sandbox).
const browser = process.platform === 'win32' ? findBrowser() : null;

const page = (body: string, css = '') => `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Quán cà phê Mộc</title><style>body{font:16px/1.5 system-ui;margin:0;padding:24px;color:#111;background:#fff}${css}</style></head><body><h1>Đặt món</h1>${body}</body></html>`;

describe('findBrowser', () => {
  it('ưu tiên Chrome, rồi Edge; rơi về Edge khi chỉ có Edge; CHROME_PATH trỏ file không có thì bỏ qua', () => {
    const fake = mkdtempSync(join(tmpdir(), 'ux-browser-'));
    try {
      const edge = join(fake, 'Microsoft/Edge/Application/msedge.exe');
      const chrome = join(fake, 'Google/Chrome/Application/chrome.exe');
      mkdirSync(join(fake, 'Microsoft/Edge/Application'), { recursive: true });
      mkdirSync(join(fake, 'Google/Chrome/Application'), { recursive: true });
      writeFileSync(edge, '');
      expect(findBrowser({ PROGRAMFILES: fake, 'PROGRAMFILES(X86)': fake, LOCALAPPDATA: fake, CHROME_PATH: 'Z:/khong-co.exe' })).toBe(edge);
      writeFileSync(chrome, '');
      expect(findBrowser({ PROGRAMFILES: fake, 'PROGRAMFILES(X86)': fake, LOCALAPPDATA: fake, CHROME_PATH: 'Z:/khong-co.exe' })).toBe(chrome);
      expect(findBrowser({ PROGRAMFILES: fake, 'PROGRAMFILES(X86)': fake, LOCALAPPDATA: fake, CHROME_PATH: edge })).toBe(edge);
    } finally {
      rmSync(fake, { recursive: true, force: true });
    }

    const got = findBrowser({ ...process.env, CHROME_PATH: 'Z:/khong-co.exe' });
    if (got) expect(got).toMatch(/msedge\.exe|chrome\.exe|chromium/i);
  });
});

describe('formatInspectError', () => {
  it('rút gọn đúng dòng Error thay vì cắt trúng `; }, timeoutMs);` từ khung mã nguồn Node', () => {
    const stderr = [
      'file:///D:/Ai-Driven-Project-Scaffolding/apps/extension/skills/taste/scripts/lib/cdp.mjs:133',
      "      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, timeoutMs);",
      '                                                                       ^',
      '',
      'Error: CDP timeout: Page.captureScreenshot',
      '    at Timeout._onTimeout (file:///D:/Ai-Driven-Project-Scaffolding/apps/extension/skills/taste/scripts/lib/cdp.mjs:133:72)',
      '    at listOnTimeout (node:internal/timers:594:17)',
      '',
      'Node.js v22.14.0',
    ].join('\n');
    expect(formatInspectError({ stderr })).toBe('Error: CDP timeout: Page.captureScreenshot (cdp.mjs:133)');
  });

  it('báo quá thời gian khi tiến trình bị SIGTERM và lọc stderr không có prefix Error', () => {
    expect(formatInspectError({ killed: true, signal: 'SIGTERM' })).toBe('quá thời gian chạy inspect.mjs (180s)');
    expect(formatInspectError({})).toBe('không có thông báo lỗi');
    expect(formatInspectError({ stderr: 'file:///x.mjs:1\n^^^\nChrome exited early\nNode.js v22.14.0' })).toBe('Chrome exited early');
  });
});

describe('inspectPage', () => {
  it('không có trình duyệt: báo cần cài Edge, không chạy tiến trình con', async () => {
    await expect(inspectPage({ skillsDir: SKILLS, htmlPath: 'x.html', outDir: 'y', kind: 'app', browser: null })).rejects.toThrow(AiUnavailableError);
    await expect(inspectPage({ skillsDir: SKILLS, htmlPath: 'x.html', outDir: 'y', kind: 'app', browser: null })).rejects.toThrow(/Cài Edge rồi bấm Chạy tiếp/);
  });

  it('xóa report.json cũ và báo lỗi rõ khi inspect.mjs không ghi báo cáo mới', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ux-stale-'));
    try {
      const outDir = join(dir, 'out');
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, 'report.json'), '{"findings":[]}');
      await expect(inspectPage({ skillsDir: SKILLS, htmlPath: join(dir, 'khong-co.html'), outDir, kind: 'app', browser: 'Z:/khong-co.exe' })).rejects.toThrow(/No such file/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(!browser)('trang sạch: 3 ảnh, không lỗi, nút chính trong màn đầu, console sạch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ux-insp-'));
    const html = join(dir, 'index.html');
    writeFileSync(html, page('<p>Chọn món rồi bấm đặt.</p><button data-primary style="height:44px">Đặt món</button>'));
    const r = await inspectPage({ skillsDir: SKILLS, htmlPath: html, outDir: join(dir, 'out'), kind: 'app', browser });
    expect(r.shots.map((s) => s.w).sort((a, b) => a - b)).toEqual([390, 768, 1440]);
    expect(r.primaryAboveFold).toBe(true);
    expect(r.consoleErrors).toEqual([]);
  }, 180_000);

  it.skipIf(!browser)('trang lỗi: gom FAIL của inspect (blank-gap) và WARN của lint (shadow); console.assert sai; nút chính dưới nếp gập', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ux-insp-'));
    const html = join(dir, 'index.html');
    writeFileSync(html, page('<div style="height:1400px"></div><button data-primary class="b">Đặt</button><script>console.assert(1 === 2, "tổng sai")</script>', '.b{box-shadow:0 4px 12px rgba(0,0,0,.4)}'));
    const r = await inspectPage({ skillsDir: SKILLS, htmlPath: html, outDir: join(dir, 'out'), kind: 'app', browser });
    expect(r.fails.some((f) => f.startsWith('blank-gap'))).toBe(true);
    expect(r.warns.some((w) => w.startsWith('shadow'))).toBe(true);
    expect(r.primaryAboveFold).toBe(false);
    expect(r.consoleErrors.join(' ')).toMatch(/tổng sai/);
  }, 180_000);
});
