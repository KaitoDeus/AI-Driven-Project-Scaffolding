// Chạy AIPSO thẳng từ mã nguồn, không cần cài .vsix:
//   npm run dev:ext                  mở đúng editor đang chứa terminal này (VS Code hoặc Antigravity)
//   npm run dev:ext -- --antigravity mở Antigravity;  -- --vscode mở VS Code
// Sửa mã thì esbuild tự build lại; trong cửa sổ editor bấm Ctrl+R (Reload Window) để thấy bản mới.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chooseEditor } from './editor.mjs';

const extDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootDir = resolve(extDir, '..', '..');
const editor = chooseEditor(process.argv.slice(2), process.env, existsSync);
if (!editor) {
  console.error('Không tìm thấy VS Code hay Antigravity. Đặt biến AIPSO_EDITOR_EXE trỏ tới file .exe của editor rồi chạy lại.');
  process.exit(1);
}

// 1. Build các package dùng chung (extension gộp từ bản đã build): kiểu dữ liệu, lõi Agent tổng.
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pre = spawnSync(npm, ['run', 'build', '-w', '@aipso/blueprint', '-w', '@aipso/contracts', '-w', '@aipso/llm', '-w', '@aipso/core'], { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' });
if (pre.status !== 0) process.exit(pre.status ?? 1);

// 2. Build lần đầu rồi theo dõi thay đổi.
const once = spawnSync(process.execPath, ['esbuild.mjs'], { cwd: extDir, stdio: 'inherit' });
if (once.status !== 0) process.exit(once.status ?? 1);
const watcher = spawn(process.execPath, ['esbuild.mjs', '--watch'], { cwd: extDir, stdio: 'inherit' });

// 3. Mở cửa sổ editor chạy extension từ thư mục mã nguồn.
// Bỏ ELECTRON_RUN_AS_NODE (nếu terminal có) để editor mở cửa sổ, không chạy như Node.
const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
spawn(editor.exe, [`--extensionDevelopmentPath=${extDir}`, '--new-window'], { detached: true, stdio: 'ignore', env }).unref();
console.log(`\nĐã mở ${editor.name} chạy AIPSO từ mã nguồn.\nSửa mã xong, bấm Ctrl+R trong cửa sổ đó để nạp bản mới. Nhấn Ctrl+C ở đây để dừng theo dõi.\n`);

process.on('SIGINT', () => {
  watcher.kill();
  process.exit(0);
});
