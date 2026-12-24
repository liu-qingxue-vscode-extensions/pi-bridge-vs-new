/**
 * tours-panel - 剧本面板宿主端（编辑器区第四个互斥面板）
 */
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
            panel.webview.onDidReceiveMessage((msg: { kind?: string }) => {
                if (typeof msg?.kind !== "string") return;
                this.onMessage(msg.kind, msg);
            });
            panel.onDidDispose(() => {
                this.panel = undefined;
            });
        }
        this.panel.reveal(this.panel.viewColumn ?? this.lastColumn);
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
