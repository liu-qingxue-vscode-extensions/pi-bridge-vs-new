/**
 * tours-panel - 剧本面板宿主端（编辑器区第四个互斥面板）
 */
import { panelShortcutKey } from "../panel-shortcut-key.js";
import * as vscode from "vscode";
import { loadWebviewHtml } from "../html-loader.js";

export class ToursPanel {
    private panel: vscode.WebviewPanel | undefined;
    private lastColumn: vscode.ViewColumn = vscode.ViewColumn.One;

    constructor(
        private readonly extensionUri: vscode.Uri,
        private readonly onMessage: (kind: string, payload?: unknown) => void,
    ) {}

    show(): void {
        if (!this.panel) {
            const panel = vscode.window.createWebviewPanel(
                "pi-bridge.tours",
                "Pi 剧本",
                this.lastColumn,
                { enableScripts: true },
            );
            this.panel = panel;
            panel.onDidChangeViewState(() => {
                if (panel.viewColumn) this.lastColumn = panel.viewColumn;
            });
            panel.webview.html = loadWebviewHtml(this.extensionUri, "tours.html", panel.webview);
            let initSent = false;
            panel.webview.onDidReceiveMessage((msg: { kind?: string }) => {
                if (typeof msg?.kind !== "string") return;
                if (!initSent) {
                    initSent = true;
                    this.post("panelShortcut", { key: panelShortcutKey("tours") });
                    this.post("focusPanel", undefined);
                }
                this.onMessage(msg.kind, msg);
            });
            panel.onDidDispose(() => {
                this.panel = undefined;
            });
        }
        this.panel.reveal(this.panel.viewColumn ?? this.lastColumn);

        // 面板显示后把焦点交给 webview，并同步当前单键快捷键
        this.post("focusPanel", undefined);
        this.post("panelShortcut", { key: panelShortcutKey("tours") });
    }

    post(kind: string, payload: unknown): void {
        this.panel?.webview.postMessage({ kind, payload });
    }

    isOpen(): boolean {
        return this.panel !== undefined;
    }

    isVisible(): boolean {
        return this.panel?.visible ?? false;
    }

    hide(): void {
        this.panel?.dispose();
    }
}
