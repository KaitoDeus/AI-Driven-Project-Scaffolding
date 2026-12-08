import { describe, expect, it } from 'vitest';
import type { EnvCheck } from '@aipso/contracts';
import { runDoctor, type Exec, type SysInfo } from './doctor.js';

type Out = { code: number; stdout: string; stderr: string };
const ok = (stdout: string): Out => ({ code: 0, stdout, stderr: '' });
const notFound: Out = { code: 127, stdout: '', stderr: '' };

function fakeExec(map: Record<string, Out>): Exec {
  return async (cmd, args) => map[[cmd, ...args].join(' ')] ?? notFound;
}

const healthy: Record<string, Out> = {
  'node --version': ok('v22.21.1\n'),
  'git --version': ok('git version 2.47.0.windows.2\n'),
  'claude --version': ok('2.4.1 (Claude Code)\n'),
  'claude auth status --json': ok('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"pro","email":"a@b.c"}'),
  'docker --version': ok('Docker version 29.1.2, build abc\n'),
  'docker info --format {{.ServerVersion}}': ok('29.1.2\n'),
};
const sys: SysInfo = { totalMemGB: 16, freeMemGB: 7.8, freeDiskGB: 120, editorVersion: '1.108.2', editorName: 'Visual Studio Code', githubSignedIn: true, aiMode: 'subscription', apiKeySet: false, browserPath: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' };
const now = () => new Date('2026-12-03T08:00:00.000Z');
const pick = async (map: Record<string, Out>, s: SysInfo, id: string): Promise<EnvCheck> =>
  (await runDoctor(fakeExec(map), s, now)).checks.find((c) => c.id === id)!;

describe('runDoctor', () => {
  it('đủ 10 mục theo đúng thứ tự', async () => {
    const r = await runDoctor(fakeExec(healthy), sys, now);
    expect(r.checks.map((c) => c.id)).toEqual(['editor', 'node', 'git', 'claude', 'ai', 'docker', 'browser', 'ram', 'disk', 'github']);
    expect(r.checkedAt).toBe('2026-12-03T08:00:00.000Z');
    expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
  });

  it('không có Edge/Chrome: thiếu trình duyệt chụp mockup, nêu cách cài (Agent UX/UI cần)', async () => {
    const r = await runDoctor(fakeExec(healthy), { ...sys, browserPath: null }, now);
    expect(r.checks.find((c) => c.id === 'browser')).toMatchObject({ status: 'missing', found: null, hint: expect.stringMatching(/Edge/) });
    const ok = await runDoctor(fakeExec(healthy), sys, now);
    expect(ok.checks.find((c) => c.id === 'browser')).toMatchObject({ status: 'ok', found: 'msedge.exe' });
  });
  it('node 22 đạt, node 20 thiếu', async () => {
    expect(await pick(healthy, sys, 'node')).toMatchObject({ status: 'ok', found: '22.21.1', installable: true });
    expect((await pick({ ...healthy, 'node --version': ok('v20.11.0') }, sys, 'node')).status).toBe('missing');
  });

  it('đọc đúng phiên bản git của Windows', async () => {
    expect(await pick(healthy, sys, 'git')).toMatchObject({ status: 'ok', found: '2.47.0' });
    expect((await pick({ ...healthy, 'git --version': ok('git version 2.39.1') }, sys, 'git')).status).toBe('missing');
  });

  it('không có claude thì thiếu và cài giúp được', async () => {
    expect(await pick({ ...healthy, 'claude --version': notFound }, sys, 'claude')).toMatchObject({ status: 'missing', installable: true, found: null });
  });

  it('docker đã cài nhưng chưa chạy thì cảnh báo mở Docker Desktop', async () => {
    const c = await pick({ ...healthy, 'docker info --format {{.ServerVersion}}': { code: 1, stdout: '', stderr: 'error during connect' } }, sys, 'docker');
    expect(c.status).toBe('warn');
    expect(c.hint).toContain('Docker Desktop');
    expect(c.installable).toBe(false);
  });

  it('không có docker thì thiếu', async () => {
    const map = { ...healthy };
    delete map['docker --version'];
    delete map['docker info --format {{.ServerVersion}}'];
    expect((await pick(map, sys, 'docker')).status).toBe('missing');
  });

  it('máy 16 GB Windows chỉ báo 15,6 GB dùng được vẫn đạt', async () => {
    expect((await pick(healthy, { ...sys, totalMemGB: 15.6 }, 'ram')).status).toBe('ok');
  });

  it('RAM 8 GB thì cảnh báo, ổ đĩa dưới 5 GB thì thiếu', async () => {
    expect((await pick(healthy, { ...sys, totalMemGB: 8 }, 'ram')).status).toBe('warn');
    expect((await pick(healthy, { ...sys, freeDiskGB: 3 }, 'disk')).status).toBe('missing');
  });

  it('editor cũ hơn 1.107 thì thiếu', async () => {
    expect((await pick(healthy, { ...sys, editorVersion: '1.106.3' }, 'editor')).status).toBe('missing');
    expect((await pick(healthy, { ...sys, editorVersion: '1.107.0' }, 'editor')).status).toBe('ok');
  });

  it('đã đăng nhập Claude thì đạt, không lộ email', async () => {
    const c = await pick(healthy, sys, 'ai');
    expect(c.status).toBe('ok');
    expect(c.found).toContain('pro');
    expect(JSON.stringify(c)).not.toContain('a@b.c');
  });

  it('chưa đăng nhập Claude thì thiếu, hướng dẫn đăng nhập', async () => {
    const c = await pick({ ...healthy, 'claude auth status --json': { code: 1, stdout: '{"loggedIn":false}', stderr: '' } }, sys, 'ai');
    expect(c.status).toBe('missing');
    expect(c.hint).toContain('claude auth login');
  });

  it('kết quả đăng nhập không đọc được thì thiếu', async () => {
    expect((await pick({ ...healthy, 'claude auth status --json': ok('rác') }, sys, 'ai')).status).toBe('missing');
  });

  it('chưa cài Claude Code thì báo cài trước', async () => {
    const c = await pick({ ...healthy, 'claude --version': notFound, 'claude auth status --json': notFound }, sys, 'ai');
    expect(c.status).toBe('missing');
    expect(c.hint).toContain('Cài Claude Code');
  });

  it('dùng API key: có key thì đạt, chưa có thì thiếu', async () => {
    expect((await pick(healthy, { ...sys, aiMode: 'apiKey', apiKeySet: true }, 'ai')).status).toBe('ok');
    const c = await pick(healthy, { ...sys, aiMode: 'apiKey', apiKeySet: false }, 'ai');
    expect(c.status).toBe('missing');
    expect(c.hint).toContain('Đặt API key');

    const gemOk = await pick(healthy, { ...sys, aiMode: 'gemini', geminiKeySet: true }, 'ai');
    expect(gemOk.status).toBe('ok');
    expect(gemOk.found).toContain('Google Gemini');
    const gemMissing = await pick(healthy, { ...sys, aiMode: 'gemini', geminiKeySet: false }, 'ai');
    expect(gemMissing.status).toBe('missing');

    const noClaude = { ...healthy, 'claude --version': notFound };
    expect((await pick(noClaude, { ...sys, aiMode: 'gemini', geminiKeySet: true }, 'claude')).status).toBe('optional');
    expect((await pick(noClaude, { ...sys, aiMode: 'antigravity', vscodeLmCount: 1 }, 'claude')).status).toBe('optional');
    expect((await pick(noClaude, { ...sys, aiMode: 'subscription' }, 'claude')).status).toBe('missing');

    const agyOk = await pick({ ...healthy, 'agy --version': ok('1.4.0\n') }, { ...sys, aiMode: 'antigravity', agyOAuthSet: true }, 'ai');
    expect(agyOk.status).toBe('ok');
    expect(agyOk.found).toContain('Antigravity CLI');
    const lmOk = await pick(healthy, { ...sys, aiMode: 'antigravity', vscodeLmCount: 2 }, 'ai');
    expect(lmOk.status).toBe('ok');
    expect(lmOk.found).toContain('Editor LM (2 model)');
    const agyMissing = await pick(healthy, { ...sys, aiMode: 'antigravity', agyOAuthSet: false, vscodeLmCount: 0 }, 'ai');
    expect(agyMissing.status).toBe('missing');
    expect(agyMissing.hint).toContain('antigravity.google/cli/install.ps1');
  });

  it('chưa đăng nhập GitHub thì không bắt buộc', async () => {
    expect((await pick(healthy, { ...sys, githubSignedIn: false }, 'github')).status).toBe('optional');
  });
});

describe('defaultExec', () => {
  it('lệnh không có trong PATH thì trả 127', async () => {
    const { defaultExec } = await import('./doctor.js');
    expect((await defaultExec('aipso-khong-co-lenh-nay', ['--version'])).code).toBe(127);
  }, 30_000);
});
