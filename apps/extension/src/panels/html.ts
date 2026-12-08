import type { ScreenId } from '@aipso/contracts';

export type HtmlOptions = { cspSource: string; nonce: string; scriptUri: string; styleUri: string; screen: ScreenId | 'sidebar'; markUri?: string; mediaUri?: string };

// Giá trị đặt trong thuộc tính dùng ngoặc kép: chỉ cần thoát & < > ".
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Trang webview: CSP chặt, chỉ tải tài nguyên của extension, không tải gì từ mạng. */
export function renderHtml(o: HtmlOptions): string {
  const csp = `default-src 'none'; img-src ${o.cspSource} data:; style-src ${o.cspSource}; font-src ${o.cspSource}; script-src 'nonce-${o.nonce}'`;
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${esc(o.styleUri)}">
<title>AIPSO</title>
</head>
<body data-screen="${esc(o.screen)}"${o.markUri ? ` data-mark="${esc(o.markUri)}"` : ''}${o.mediaUri ? ` data-media="${esc(o.mediaUri)}"` : ''}>
<div id="app" role="main"></div>
<script nonce="${esc(o.nonce)}" src="${esc(o.scriptUri)}"></script>
</body>
</html>
`;
}
