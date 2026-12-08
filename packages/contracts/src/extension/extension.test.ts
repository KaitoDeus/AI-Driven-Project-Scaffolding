import { describe, expect, it } from 'vitest';
import {
  canStartStep,
  EnvReport,
  FeatureList,
  nextStep,
  OWN_TAB_SCREENS,
  parseToExtension,
  PIPELINE_STEPS,
  ProjectFile,
  SCREEN_TITLE,
  STEP_LABEL,
  ScreenId,
  STORE_GITIGNORE,
  STORE_PATHS,
} from './index.js';

const project = {
  schemaVersion: 1,
  id: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  name: 'Quán Cà Phê Online',
  description: 'Website cho quán cà phê: khách đặt món, nhân viên nhận đơn.',
  aipsoVersion: '0.1.0',
  createdAt: '2026-11-28T08:00:00.000Z',
  steps: { analyze: 'pending', design: 'pending', scaffold: 'pending', build: 'pending' },
} as const;

const env = (overrides: Record<string, 'ok' | 'missing' | 'warn' | 'optional'>): EnvReport => ({
  checkedAt: '2026-11-28T08:00:00.000Z',
  checks: (['editor', 'node', 'git', 'claude', 'ai', 'docker', 'ram', 'disk', 'github'] as const).map((id) => ({
    id, label: id, required: '-', found: null, status: overrides[id] ?? 'ok', installable: false, hint: null,
  })),
});

describe('luồng 4 bước', () => {
  it('có đúng 4 bước theo thứ tự', () => {
    expect(PIPELINE_STEPS).toEqual(['analyze', 'design', 'scaffold', 'build']);
  });
  it('nhãn bước theo SRS', () => {
    expect(STEP_LABEL.design).toBe('Kiến trúc và giao diện');
    expect(STEP_LABEL.build).toBe('Build đủ chức năng');
  });
  it('nextStep trả bước đầu tiên chưa xong', () => {
    expect(nextStep({ analyze: 'done', design: 'paused', scaffold: 'pending', build: 'pending' })).toBe('design');
  });
  it('nextStep trả null khi xong cả 4 bước', () => {
    expect(nextStep({ analyze: 'done', design: 'done', scaffold: 'done', build: 'done' })).toBeNull();
  });
});

describe('.aipso/', () => {
  it('ProjectFile nhận dự án hợp lệ có tên tiếng Việt', () => {
    expect(ProjectFile.safeParse(project).success).toBe(true);
  });
  it('ProjectFile từ chối schemaVersion lạ', () => {
    expect(ProjectFile.safeParse({ ...project, schemaVersion: 2 }).success).toBe(false);
  });
  it('FeatureList không giới hạn số chức năng', () => {
    const features = Array.from({ length: 250 }, (_, i) => ({
      id: `F${String(i + 1).padStart(2, '0')}`, name: `Chức năng ${i + 1}`, description: 'mô tả', module: 'core', priority: 'Must',
    }));
    expect(FeatureList.safeParse({ features }).success).toBe(true);
  });
  it('gitignore của .aipso chặn run.lock, tmp và events', () => {
    expect(STORE_GITIGNORE).toEqual(['runs/*/events.jsonl', 'tmp/', 'run.lock']);
    expect(STORE_PATHS.run('abc')).toBe('runs/abc/run.json');
  });
});

describe('môi trường', () => {
  it('dựng khung cần Docker đang chạy', () => {
    expect(canStartStep(env({ docker: 'warn' }), 'scaffold')).toBe(false);
  });
  it('chưa đăng nhập Claude hoặc chưa có API key thì không chạy được', () => {
    expect(canStartStep(env({ ai: 'missing' }), 'analyze')).toBe(false);
  });
  it('phân tích chỉ cần Claude Code hoặc claude ở trạng thái optional', () => {
    expect(canStartStep(env({ docker: 'missing' }), 'analyze')).toBe(true);
    expect(canStartStep(env({ claude: 'optional', docker: 'missing' }), 'analyze')).toBe(true);
    expect(canStartStep(env({ claude: 'missing' }), 'analyze')).toBe(false);
  });
  it('build cần RAM không ở trạng thái thiếu', () => {
    expect(canStartStep(env({ ram: 'warn' }), 'build')).toBe(true);
    expect(canStartStep(env({ ram: 'missing' }), 'build')).toBe(false);
  });
});

describe('thông điệp webview', () => {
  it('nhận navigate hợp lệ', () => {
    expect(parseToExtension({ type: 'navigate', screen: 'M3' })).toEqual({ type: 'navigate', screen: 'M3' });
  });
  it('bỏ qua màn không tồn tại và dữ liệu rác', () => {
    expect(parseToExtension({ type: 'navigate', screen: 'M99' })).toBeNull();
    expect(parseToExtension('rác')).toBeNull();
    expect(parseToExtension({ type: 'lạ' })).toBeNull();
  });
  it('chỉ mở link localhost', () => {
    expect(parseToExtension({ type: 'openExternal', url: 'https://evil.example' })).toBeNull();
    expect(parseToExtension({ type: 'openExternal', url: 'http://localhost.evil.example' })).toBeNull();
    expect(parseToExtension({ type: 'openExternal', url: 'http://localhost:3000' })).toEqual({ type: 'openExternal', url: 'http://localhost:3000' });
    expect(parseToExtension({ type: 'openExternal', url: 'http://127.0.0.1:4000/api' })).not.toBeNull();
  });
  it('M3 và M8 mở tab riêng, có tiêu đề tiếng Việt', () => {
    expect(OWN_TAB_SCREENS).toEqual(['M3', 'M8']);
  });
  it('có M10 Bộ tri thức và M11 Duyệt giao diện', () => {
    expect(ScreenId.options).toContain('M10');
    expect(SCREEN_TITLE.M11).toBe('Duyệt giao diện');
    expect(parseToExtension({ type: 'navigate', screen: 'M11' })).toEqual({ type: 'navigate', screen: 'M11' });
    expect(SCREEN_TITLE.M1).toBe('Dự án mới');
  });
  it('M12 Cài đặt: chỉ nhận thay đổi Settings hợp lệ', () => {
    expect(SCREEN_TITLE.M12).toBe('Cài đặt');
    const ok = (patch: unknown) => parseToExtension({ type: 'settings.set', patch }) !== null;
    expect(ok({ key: 'model', agent: 'critic', value: 'claude-opus-5-5' })).toBe(true);
    expect(ok({ key: 'model', agent: 'critic', value: null })).toBe(true);
    expect(ok({ key: 'model', agent: 'critic', value: 'gpt-4o' })).toBe(false);
    expect(ok({ key: 'model', agent: 'orchestrator', value: 'claude-opus-5-5' })).toBe(false);
    expect(ok({ key: 'workers', value: 7 })).toBe(false);
    expect(ok({ key: 'workers', value: 2 })).toBe(true);
    expect(ok({ key: 'ai.mode', value: 'apiKey' })).toBe(true);
    expect(ok({ key: 'ai.mode', value: 'gemini' })).toBe(true);
    expect(ok({ key: 'model', agent: 'spec', value: 'gemini-4-hydrogen' })).toBe(true);
    expect(parseToExtension({ type: 'ai.setKey', provider: 'gemini' })).toEqual({ type: 'ai.setKey', provider: 'gemini' });
    expect(ok({ key: 'limit.monthlyTokens', value: 1 })).toBe(false);
  });
  it('M5 gh.config giới hạn độ dài', () => {
    expect(parseToExtension({ type: 'gh.config', repoName: 'quan-ca-phe-aipso', topics: ['react'], branch: 'main' })).not.toBeNull();
    expect(parseToExtension({ type: 'gh.config', repoName: null, topics: Array(21).fill('a'), branch: null })).toBeNull();
  });
});
