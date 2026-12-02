declare function acquireVsCodeApi(): {
    postMessage(msg: unknown): void;
};
const _vscode = acquireVsCodeApi()
function send(
    level: "debug" | "info" | "warn" | "error",
    text: string
): void {
    _vscode.postMessage({ kind: "webviewLog", level, text });
}
export interface Logger {
    debug(msg: string): void;
    info(msg: string): void;
    warn(msg: string): void;
    error(msg: string): void;
}
export function createLogger(context: string): Logger {
    const prefix = `[webview/${context}] `;
    return {
        debug: (msg: string) => send("debug", prefix + msg),
        info: (msg: string) => send("info", prefix + msg),
        warn: (msg: string) => send("warn", prefix + msg),
        error: (msg: string) => send("error", prefix + msg),
    };
}
