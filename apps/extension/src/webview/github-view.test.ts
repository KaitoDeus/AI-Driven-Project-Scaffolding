import type { GithubView } from '@aipso/contracts';
import { describe, expect, it } from 'vitest';
import { renderGithub } from './github-view.js';

const now = new Date('2026-12-05T08:10:00.000Z');
const base: GithubView = { project: { name: 'Quán Cà Phê', slug: 'quan-ca-phe', khungDir: 'D:\\cafe\\cafe' }, git: null, record: null, repoName: 'quan-ca-phe-aipso', options: { autoPush: false, pushModuleBranches: false, repoName: null, topics: [], branch: null }, checks: [], scan: null, busy: null, error: null, notice: null };
const git = { branch: 'main', branches: [{ name: 'main', commits: 3, merged: true, current: true }, { name: 'mod/menu', commits: 2, merged: true, current: false }], commits: [{ hash: '9f2e1ab', subject: 'chore: khung <project>', at: '2026-12-05T08:00:00.000Z' }], dirty: 0, remote: null };

describe('renderGithub (M5)', () => {
  it('chưa có khung: báo dùng sau bước Dựng khung; chưa chọn dự án: hướng dẫn', () => {
    expect(renderGithub({ ...base, project: { ...base.project!, khungDir: null } }, now)).toContain('Chưa có khung project');
    expect(renderGithub({ ...base, project: null }, now)).toContain('Chưa chọn dự án');
  });

  it('khung chưa có git: nút Khởi tạo git; tên repo sẽ tạo; Mở trên GitHub và chép clone tắt khi chưa đẩy', () => {
    const h = renderGithub(base, now);
    expect(h).toContain('data-gh="init"');
    expect(h).toContain('<code>D:\\cafe\\cafe</code>');
    expect(h).toContain('quan-ca-phe-aipso');
    expect(h).toMatch(/data-gh="open" disabled/);
    expect(h).toMatch(/data-gh="copyClone" disabled/);
    expect(h).toContain('data-gh="push"');
  });

  it('đã đẩy: owner/tên, "Đã đẩy 10 phút trước", nhánh và commit (escape), lệnh clone; cấu hình chưa có thì tắt kèm lý do', () => {
    const h = renderGithub({ ...base, git, record: { owner: 'nhom4', name: 'quan-ca-phe-aipso', url: 'https://github.com/nhom4/quan-ca-phe-aipso', pushedAt: '2026-12-05T08:00:00.000Z', commit: '9f2e1ab', branch: 'main' }, scan: { ok: true, findings: [] } }, now);
    expect(h).toContain('nhom4/quan-ca-phe-aipso');
    expect(h).toContain('Đã đẩy 10 phút trước');
    expect(h).toContain('quét bí mật sạch');
    expect(h).toContain('Đã ghép vào main');
    expect(h).toContain('chore: khung &lt;project&gt;');
    expect(h).toContain('gh repo clone nhom4/quan-ca-phe-aipso');
    expect(h).toMatch(/Repo riêng tư[\s\S]*?Luôn bật/);
    expect(h).toContain('Story');
    expect(h).not.toMatch(/data-ptab="story"[^>]*disabled/);
    expect(h).not.toContain('style=');
  });

  it('có bí mật: danh sách đã che hiện rõ; đang đẩy: nút tắt và dòng tiến độ', () => {
    const h = renderGithub({ ...base, git, scan: { ok: false, findings: ['.env File .env (chứa cấu hình thật)'] }, error: 'Không đẩy: tìm thấy 1 chỗ', busy: 'Đẩy lên GitHub' }, now);
    expect(h).toContain('Bí mật cần xử lý trước khi đẩy');
    expect(h).toContain('role="alert">Không đẩy');
    expect(h).toMatch(/data-gh="push" disabled/);
    expect(h).toContain('Đẩy lên GitHub…');
  });
});

describe('renderGithub: công tắc thật, kiểm theo nhánh, khung rõ', () => {
  it('công tắc tự đẩy và đẩy nhánh module bấm được, đúng trạng thái; commit sau mỗi task luôn bật', () => {
    const h = renderGithub({ ...base, git, options: { ...base.options, autoPush: true } }, now);
    expect(h).toMatch(/<button type="button" class="switch on" role="switch" aria-checked="true" data-gh-opt="autoPush"/);
    expect(h).toMatch(/<button type="button" class="switch" role="switch" aria-checked="false" data-gh-opt="pushModuleBranches"/);
    expect(h).toContain('Commit sau mỗi task');
    expect(h).not.toContain('title="Chưa có');
  });

  it('bảng Nhánh: worker và kết quả G4 thật; nhánh đã ghép rồi xóa vẫn hiện; các khối có khung', () => {
    const checks = [
      { branch: 'mod/menu', part: 'menu', tasks: ['T04'], g4: true, rounds: 1, commit: 'abc1234' },
      { branch: 'mod/orders', part: 'orders', tasks: ['T05'], g4: false, rounds: 2, commit: 'def5678' },
    ];
    const h = renderGithub({ ...base, git, checks }, now);
    expect(h).toContain('@build');
    expect(h).toContain('G4 đạt');
    expect(h).toContain('G4 trượt');
    expect(h).toContain('mod/orders');
    expect(h).toContain('Đã ghép, đã xóa nhánh');
    expect(h.match(/<section class="box/g)!.length).toBeGreaterThanOrEqual(5);
  });
});

describe('renderGithub: khối Kho và Lần đẩy gần nhất (mockup v2)', () => {
  const record = { owner: 'nhom4', name: 'quan-ca-phe-aipso', url: 'https://github.com/nhom4/quan-ca-phe-aipso', pushedAt: '2026-12-05T08:00:00.000Z', commit: '9f2e1ab', branch: 'main' };
  it('chưa đẩy: đổi được tên repo, chọn nhánh chính trong các nhánh không phải mod/*, topics mặc định hiện sẵn; nút Lưu', () => {
    const h = renderGithub({ ...base, git }, now);
    expect(h).toMatch(/<input[^>]*name="repoName"[^>]*value="quan-ca-phe-aipso"(?![^>]*disabled)/);
    expect(h).toMatch(/<select[^>]*name="branch"[^>]*><option value="main" selected>main<\/option><\/select>/);
    expect(h).toContain('name="topics"');
    expect(h).toContain('aipso-generated');
    expect(h).toContain('data-gh="config"');
    expect(h).toContain('Chưa đẩy lần nào');
  });
  it('đã đẩy: tên repo khóa kèm lý do; topics đã lưu hiện thành chip (escape); khối Lần đẩy gần nhất có lúc, nhánh, commit, quét', () => {
    const h = renderGithub({ ...base, git, record, options: { ...base.options, topics: ['cafe', 'react'] }, scan: { ok: true, findings: [] } }, now);
    expect(h).toMatch(/name="repoName"[^>]*disabled/);
    expect(h).toContain('Đã tạo repo, đổi tên trên GitHub');
    expect(h).toContain('value="cafe, react"');
    expect(h).toContain('<span class="chip blue">cafe</span>');
    expect(h).toContain('Lần đẩy gần nhất');
    expect(h).toContain('main · 9f2e1ab');
    expect(h).toContain('0 phát hiện');
  });
});
