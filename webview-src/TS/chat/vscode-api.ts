declare function acquireVsCodeApi(): {
    getState(): unknown;
    setState(state: unknown): void;
    postMessage(msg: unknown): void;
};
const _vscode = acquireVsCodeApi();
export const vscode = _vscode