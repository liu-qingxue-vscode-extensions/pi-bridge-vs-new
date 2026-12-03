import { FrontendMessage } from "../../pub-type/frontend-msg";

/** 发给扩展宿主( 更短 ) */
export function post(msg: FrontendMessage): void {
    _vscode.postMessage(msg);
}
export function postK(kind: FrontendMessage["kind"]) {
    _vscode.postMessage({ kind: kind });
}

declare function acquireVsCodeApi(): {
    postMessage(msg: unknown): void;
};
const _vscode = acquireVsCodeApi();
