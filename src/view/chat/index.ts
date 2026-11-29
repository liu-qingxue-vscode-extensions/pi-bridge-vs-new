import { vscode } from "../../vscode.js"
import { loadWebviewHtml } from "../html-loader.js";
export class Chat implements vscode.WebviewViewProvider {
    chatViewId = "pi-bridge.chatView"
    private panel: vscode.WebviewPanel | undefined;

    constructor(
        private readonly extensionUri: vscode.Uri,
    ) {
    }
    resolveWebviewView(webviewView: vscode.WebviewView) {
        const webview = webviewView.webview;

        webview.options = {
            enableScripts: true
        };

        webview.html = loadWebviewHtml(this.extensionUri, "chat.html", webviewView.webview);
    }
}