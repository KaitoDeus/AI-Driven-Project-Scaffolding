import { GithubRecord, STORE_PATHS } from '@aipso/contracts';
import type { AipsoStore } from '../store/aipso-store.js';
import { commitAll, git, initRepo, readRepo } from './git.js';
import { scanSecrets } from './secret-scan.js';

/** Gọi REST API GitHub (extension gắn token, User-Agent chung "AIPSO"). */
export type GithubApi = (method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown) => Promise<{ status: number; json: Record<string, unknown> }>;

export interface PushDeps {
  /** Thư mục khung (thư mục dự án + outDir). */
  khungDir: string;
  /** .aipso/ của dự án: đọc/ghi github.json. */
  store: AipsoStore;
  slug: string;
  projectName: string;
  features: number;
  /** Đăng nhập GitHub của VS Code (chỉ xin khi bấm Đẩy). */
  session: () => Promise<{ token: string; login: string }>;
  api: GithubApi;
  /** Hỏi xác nhận (modal) ở lần đẩy đầu của repo. */
  confirm: (message: string, detail: string) => Promise<boolean>;
  now: () => Date;
  /** Chỉ dùng khi test: đẩy vào repo cục bộ thay cho GitHub. */
  pushUrl?: (owner: string, name: string) => string;
  /** Báo tiến độ lên M5. */
  progress?: (text: string) => void;
  /** Công tắc "Đẩy cả nhánh module": đẩy thêm các nhánh mod/* còn trên máy. */
  pushModuleBranches?: boolean;
  /** Khối Kho ở M5: tên repo tự đặt (chỉ dùng ở lần đẩy đầu), topics, nhánh đẩy làm nhánh chính. */
  repoName?: string | null;
  topics?: string[] | null;
  branch?: string | null;
}

/** Lỗi người dùng cần biết (bí mật, hủy, GitHub từ chối): hiện nguyên văn ở M5. */
export class PushError extends Error {
  constructor(message: string, readonly findings: string[] = []) {
    super(message);
  }
}

export const TOPICS = ['aipso-generated', 'react', 'nestjs', 'postgresql', 'prisma', 'typescript'];

/** Tên repo: <slug>-aipso, trùng thì <slug>-2-aipso…; chỉ a-z, 0-9, "-", tối đa 50 ký tự. */
export function repoName(slug: string, n = 1): string {
  const s = slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'du-an';
  const tail = n > 1 ? `-${n}-aipso` : '-aipso';
  return `${s.slice(0, 50 - tail.length).replace(/-+$/, '')}${tail}`;
}

/** Header xác thực chỉ qua biến môi trường của tiến trình git (không vào tham số lệnh, không ghi vào .git/config). */
const authEnv = (token: string): Record<string, string> => ({
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
  GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
});

async function readRecord(store: AipsoStore): Promise<GithubRecord | null> {
  return store.readJson(STORE_PATHS.github, GithubRecord).catch(() => null);
}

/**
 * Đẩy khung lên repo GitHub riêng tư (skill git-push-safety): git sẵn sàng → quét bí mật → đăng nhập → (lần đầu) hỏi
 * xác nhận, tạo repo private, kiểm private → đẩy nhánh hiện tại → ghi .aipso/github.json (không có token).
 */
export async function pushToGithub(d: PushDeps): Promise<GithubRecord> {
  const say = d.progress ?? (() => {});
  say('Chuẩn bị git');
  let repo = await readRepo(d.khungDir);
  if (!repo) await initRepo(d.khungDir);
  else if (repo.dirty) await commitAll(d.khungDir, 'chore: cập nhật khung AIPSO');
  repo = (await readRepo(d.khungDir))!;
  const branch = d.branch || repo.branch;
  if (!repo.branches.some((b) => b.name === branch)) throw new PushError(`Nhánh ${branch} không có trong thư mục khung. Chọn nhánh khác ở khối Kho.`);

  say('Quét bí mật');
  const findings = await scanSecrets(d.khungDir);
  if (findings.length) {
    throw new PushError(`Không đẩy: tìm thấy ${findings.length} chỗ có thể là bí mật. Xóa khỏi file (đưa vào .env đã gitignore) hoặc thêm vào .gitignore rồi đẩy lại: ${findings.slice(0, 5).join('; ')}`, findings);
  }

  say('Đăng nhập GitHub');
  const { token, login } = await d.session();
  const record = await readRecord(d.store);
  let owner = login;
  let name: string;
  if (record && record.owner === login) {
    name = record.name;
    if (d.topics?.length) await d.api('PUT', `/repos/${login}/${name}/topics`, { names: d.topics });
  } else {
    // Lần đầu: tên người dùng đặt (phải còn trống) hoặc tên chưa có trên tài khoản; hỏi xác nhận, tạo repo private.
    if (d.repoName) {
      const r = await d.api('GET', `/repos/${login}/${d.repoName}`);
      if (r.status === 200) throw new PushError(`Repo ${login}/${d.repoName} đã có trên tài khoản. Đổi tên repo ở khối Kho rồi đẩy lại.`);
      if (r.status !== 404) throw new PushError(`GitHub trả lỗi ${r.status} khi kiểm tên repo.`);
      name = d.repoName;
    } else {
      let n = 1;
      for (; ; n++) {
        const r = await d.api('GET', `/repos/${login}/${repoName(d.slug, n)}`);
        if (r.status === 404) break;
        if (r.status !== 200) throw new PushError(`GitHub trả lỗi ${r.status} khi kiểm tên repo.`);
        if (n > 20) throw new PushError('Không tìm được tên repo trống.');
      }
      name = repoName(d.slug, n);
    }
    const files = (await git(d.khungDir, ['ls-files'])).split('\n').filter(Boolean).length;
    const ok = await d.confirm(
      `Tạo repo riêng tư ${login}/${name} và đẩy khung lên GitHub?`,
      `Nhánh ${branch}, ${repo.branches.find((b) => b.name === branch)?.commits ?? 0} commit, ${files} file. Quét bí mật: sạch. Repo để chế độ riêng tư (private).`,
    );
    if (!ok) throw new PushError('Đã hủy, chưa tạo repo và chưa đẩy.');
    say('Tạo repo riêng tư');
    const description = `${d.projectName} – ${d.features} chức năng. React + NestJS + PostgreSQL.`.slice(0, 350);
    const c = await d.api('POST', '/user/repos', { name, private: true, description, has_wiki: false, auto_init: false });
    if (c.status !== 201) throw new PushError(`GitHub không tạo được repo (mã ${c.status}): ${String(c.json.message ?? '')}`);
    await d.api('PUT', `/repos/${login}/${name}/topics`, { names: d.topics?.length ? d.topics : TOPICS });
  }
  const check = await d.api('GET', `/repos/${owner}/${name}`);
  if (check.status !== 200) throw new PushError(`Không đọc được repo ${owner}/${name} trên GitHub (mã ${check.status}).`);
  if (check.json.private !== true) throw new PushError(`Repo ${owner}/${name} không phải riêng tư (private). Đổi sang private trên GitHub rồi đẩy lại.`);

  say('Đẩy lên GitHub');
  const url = `https://github.com/${owner}/${name}`;
  const remote = (await git(d.khungDir, ['remote', 'get-url', 'origin']).catch(() => '')).trim();
  if (!remote) await git(d.khungDir, ['remote', 'add', 'origin', `${url}.git`]);
  else if (remote !== `${url}.git`) await git(d.khungDir, ['remote', 'set-url', 'origin', `${url}.git`]);
  const target = d.pushUrl ? d.pushUrl(owner, name) : 'origin';
  try {
    await git(d.khungDir, ['push', '-q', ...(d.pushUrl ? [] : ['-u']), target, `${branch}:${branch}`], authEnv(token), 180_000);
    if (d.pushModuleBranches) {
      const mods = repo.branches.map((b) => b.name).filter((n) => n.startsWith('mod/'));
      if (mods.length) {
        say(`Đẩy ${mods.length} nhánh module`);
        await git(d.khungDir, ['push', '-q', target, ...mods.map((m) => `${m}:${m}`)], authEnv(token), 180_000);
      }
    }
  } catch (e) {
    // Không đưa nguyên văn lỗi git (có thể chứa header) ra ngoài; chỉ dòng cuối không có token.
    const msg = String((e as { stderr?: string }).stderr ?? (e as Error).message).split('\n').filter((l) => l && !l.includes(token)).slice(-2).join(' ');
    throw new PushError(`git push lỗi: ${msg}`);
  }
  const commit = (await git(d.khungDir, ['rev-parse', '--short', branch])).trim();
  owner = login;
  const rec: GithubRecord = { owner, name, url, pushedAt: d.now().toISOString(), commit, branch };
  await d.store.writeJson(STORE_PATHS.github, rec);
  return rec;
}
