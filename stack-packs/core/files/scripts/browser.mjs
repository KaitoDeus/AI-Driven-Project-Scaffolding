#!/usr/bin/env node
// Chạy agent-browser (phiên bản chốt) cho skill browser-check: node scripts/browser.mjs <lệnh agent-browser...>
// Lệnh "open" đầu tiên bật trình duyệt chạy nền; trình duyệt đó giữ stdout/stderr nên chờ ống đóng ("close") là treo.
// Ở đây trả kết quả ngay khi tiến trình agent-browser thoát ("exit"), không chờ trình duyệt nền.
import { spawn } from 'node:child_process';

const VERSION = '0.36.0';
const args = process.argv.slice(2);
if (!args.length) {
  console.error('Cách dùng: node scripts/browser.mjs --session khung-check open http://localhost:3000');
  process.exit(2);
}
const win = process.platform === 'win32';
// Trên Windows npx là file .cmd nên phải qua shell: bọc từng tham số trong nháy kép.
const quote = (a) => (win ? `"${String(a).replace(/"/g, '\\"')}"` : a);
const child = spawn(win ? 'npx.cmd' : 'npx', ['-y', `agent-browser@${VERSION}`, ...args].map(quote), {
  shell: win,
  windowsHide: true,
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, npm_config_loglevel: 'error' },
});
let out = '';
child.stdout.on('data', (d) => (out += d));
child.stderr.on('data', (d) => (out += d));
const timer = setTimeout(() => {
  process.stdout.write(`${out}\nQuá 120 giây, dừng lệnh agent-browser.\n`);
  process.exit(124);
}, 120_000);
child.on('error', (e) => {
  clearTimeout(timer);
  process.stdout.write(`${out}\nKhông chạy được agent-browser: ${e.message}\n`);
  process.exit(1);
});
child.on('exit', (code) => {
  clearTimeout(timer);
  // Chờ một nhịp cho phần đầu ra còn trong ống, rồi thoát (không chờ trình duyệt nền đóng ống).
  setTimeout(() => {
    process.stdout.write(out.split('\n').filter((l) => !/EBADENGINE|npm warn/.test(l)).join('\n'));
    process.exit(code ?? 1);
  }, 200);
});
