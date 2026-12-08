import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import type { ScreenId, ToWebview } from '@aipso/contracts';
import { renderHtml } from './html.js';
import { placementOf } from './placement.js';

type Entry = { panel: vscode.WebviewPanel; screen: ScreenId; reply: (msg: ToWebview) => void };

export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, screen: ScreenId | 'sidebar'): string {
  const dist = vscode.Uri.joinPath(extensionUri, 'dist');
  return renderHtml({
    cspSource: webview.cspSource,
    nonce: randomBytes(16).toString('base64'),
    scriptUri: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.js')).toString(),
    styleUri: webview.asWebviewUri(vscode.Uri.joinPath(dist, 'webview.css')).toString(),
    markUri: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'aipso-mark.png')).toString(),
    // Thư mục media/ (avatar Agent ở media/agents/<id>.png); webview ghép tên file vào sau.
    mediaUri: webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media')).toString(),
    screen,
  });
}

/** Một tab chính dùng chung cho các màn thường dùng, tab riêng cho M3 và M8; không mở tab trùng. */
export class PanelManager implements vscode.Disposable {
  readonly #panels = new Map<string, Entry>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onMessage: (raw: unknown, screen: ScreenId, reply: (msg: ToWebview) => void) => void,
    private readonly stateFor: (screen: ScreenId) => ToWebview,
    /** Lấy dữ liệu của màn khi chuyển màn trong tab đã mở (tab mới thì webview gửi "ready" rồi mới lấy). */
    private readonly onShow: (screen: ScreenId, reply: (msg: ToWebview) => void) => void = () => {},
  ) {}

  open(screen: ScreenId): void {
    const { panelKey, title } = placementOf(screen);
    const found = this.#panels.get(panelKey);
    if (found) {
      found.screen = screen;
      found.panel.title = title;
      void found.panel.webview.postMessage(this.stateFor(screen));
      found.panel.reveal();
      // Trước đây chỉ đổi màn mà không lấy dữ liệu: M1 kẹt "Đang chuẩn bị form…" khi tab chính đã mở sẵn.
      this.onShow(screen, found.reply);
      return;
    }
    const panel = vscode.window.createWebviewPanel(`aipso.${panelKey}`, title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist'), vscode.Uri.joinPath(this.context.extensionUri, 'media')],
    });
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', 'aipso-mark.png');
    const reply = (msg: ToWebview) => void panel.webview.postMessage(msg);
    const entry: Entry = { panel, screen, reply };
    this.#panels.set(panelKey, entry);
    panel.webview.html = webviewHtml(panel.webview, this.context.extensionUri, screen);
    panel.webview.onDidReceiveMessage((raw) => this.onMessage(raw, entry.screen, reply), undefined, this.context.subscriptions);
    panel.onDidDispose(() => this.#panels.delete(panelKey), undefined, this.context.subscriptions);
  }

  post(msg: ToWebview): void {
    for (const { panel } of this.#panels.values()) void panel.webview.postMessage(msg);
  }

  dispose(): void {
    for (const { panel } of this.#panels.values()) panel.dispose();
    this.#panels.clear();
  }
}
