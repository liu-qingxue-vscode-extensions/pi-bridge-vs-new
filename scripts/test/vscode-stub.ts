/**
 * 测试用的最小 vscode 替身(esbuild alias: "vscode" → 本文件)
 *
 * 只实现后端纯逻辑会用到的 API:
 *   workspace.getConfiguration / onDidChangeConfiguration / workspaceFolders
 *   window.createOutputChannel / showInformationMessage / showWarningMessage
 *   commands / Uri / env / extensions
 *
 * 配置通过 setConfig 注入(测试里模拟"用户在设置里改了值"):
 *   setConfig("pi-bridge", "debug.collapse", ["message_update"]);
 *   vsSettings.refresh();   // 让 vsSettings 重新读取
 */

type ConfigMap = Record<string, Record<string, unknown>>;
const configs: ConfigMap = {};

/** 测试里注入一条配置值 */
export function setConfig(section: string, key: string, value: unknown): void {
    configs[section] ??= {};
    configs[section][key] = value;
}

/** 清空所有注入的配置(测试间隔离) */
export function resetConfig(): void {
    for (const k of Object.keys(configs)) delete configs[k];
}

/** 测试里查看配置是否被写入(save 里 update 的落点) */
export function getConfig(section: string, key: string): unknown {
    return configs[section]?.[key];
}

/** 记录弹窗消息(测试断言用) */
const infoMessages: string[] = [];
const warnMessages: unknown[][] = [];
const errorMessages: string[] = [];

export function getInfoMessages(): string[] {
    return infoMessages;
}

export function getWarnMessages(): unknown[][] {
    return warnMessages;
}

export function getErrorMessages(): string[] {
    return errorMessages;
}

export function clearMessages(): void {
    infoMessages.length = 0;
    warnMessages.length = 0;
    errorMessages.length = 0;
}

/** showWarningMessage 的返回值(模拟用户在 modal 里点了什么) */
let warningAnswer: unknown = undefined;

export function setWarningAnswer(v: unknown): void {
    warningAnswer = v;
}

/** showInputBox 的返回值(模拟用户输入) */
let inputAnswer: string | undefined = undefined;

export function setInputAnswer(v: string | undefined): void {
    inputAnswer = v;
}

/** showQuickPick 的返回值(模拟用户选中) */
let quickPickAnswer: unknown = undefined;

export function setQuickPickAnswer(v: unknown): void {
    quickPickAnswer = v;
}

/** 假的 WebviewPanel(供独立面板类测试: 记录 postMessage, 可模拟 webview 发消息) */
export interface FakeWebviewPanel {
    viewType: string;
    title: string;
    viewColumn: number;
    visible: boolean;
    disposed: boolean;
    webview: {
        html: string;
        cspSource: string;
        options: unknown;
        asWebviewUri(u: unknown): { toString(): string };
        postMessage(msg: unknown): Promise<boolean>;
        onDidReceiveMessage(cb: (msg: unknown) => void): { dispose(): void };
    };
    reveal(): void;
    dispose(): void;
    onDidDispose(cb: () => void): { dispose(): void };
    onDidChangeViewState(cb: () => void): { dispose(): void };
    /** 测试辅助: 模拟 webview 向宿主发消息 */
    emit(msg: unknown): void;
    /** 测试辅助: 宿主推给 webview 的消息列表 */
    posted: unknown[];
}

export const webviewPanels: FakeWebviewPanel[] = [];

export function lastWebviewPanel(): FakeWebviewPanel | undefined {
    return webviewPanels.at(-1);
}

export function resetWebviewPanels(): void {
    webviewPanels.length = 0;
}

function makeWebviewPanel(viewType: string, title: string, column: number): FakeWebviewPanel {
    let receiver: ((msg: unknown) => void) | null = null;
    const disposeCbs: Array<() => void> = [];
    const posted: unknown[] = [];
    const panel: FakeWebviewPanel = {
        viewType,
        title,
        viewColumn: column,
        visible: true,
        disposed: false,
        posted,
        webview: {
            html: "",
            cspSource: "stub-csp",
            options: undefined,
            asWebviewUri(u: unknown): { toString(): string } {
                return { toString: () => `webview:${String((u as { toString(): string }).toString())}` };
            },
            async postMessage(msg: unknown): Promise<boolean> {
                posted.push(msg);
                return true;
            },
            onDidReceiveMessage(cb: (msg: unknown) => void): { dispose(): void } {
                receiver = cb;
                return { dispose() {} };
            },
        },
        reveal(): void {},
        dispose(): void {
            if (panel.disposed) return;
            panel.disposed = true;
            for (const cb of disposeCbs) cb();
        },
        onDidDispose(cb: () => void): { dispose(): void } {
            disposeCbs.push(cb);
            return { dispose() {} };
        },
        onDidChangeViewState(): { dispose(): void } {
            return { dispose() {} };
        },
        emit(msg: unknown): void {
            receiver?.(msg);
        },
    };
    webviewPanels.push(panel);
    return panel;
}

const noop = (): void => {};

export const workspace = {
    getConfiguration(section?: string) {
        return {
            get(key: string, defaultValue?: unknown): unknown {
                let v: unknown;
                if (section !== undefined) {
                    v = configs[section]?.[key];
                } else {
                    // 无 section 的 get("pi-bridge.xxx") 按 [section, key] 拆开找
                    const i = key.indexOf(".");
                    v = i < 0 ? undefined : configs[key.slice(0, i)]?.[key.slice(i + 1)];
                }
                return v === undefined ? defaultValue : v;
            },
            async update(key: string, value: unknown): Promise<void> {
                if (section !== undefined) {
                    configs[section] ??= {};
                    configs[section][key] = value;
                    return;
                }
                const i = key.indexOf(".");
                if (i < 0) return;
                const sec = key.slice(0, i);
                configs[sec] ??= {};
                configs[sec][key.slice(i + 1)] = value;
            },
        };
    },
    onDidChangeConfiguration(): { dispose(): void } {
        return { dispose() {} };
    },
    workspaceFolders: [] as unknown[],
    async openTextDocument(_arg: unknown): Promise<unknown> {
        return { getText: () => "", fileName: "未命名" };
    },
};

export const window = {
    createOutputChannel() {
        return { debug: noop, info: noop, warn: noop, error: noop, dispose: noop };
    },
    showWarningMessage: async (...args: unknown[]): Promise<unknown> => {
        warnMessages.push(args);
        return warningAnswer;
    },
    showInformationMessage: async (...args: unknown[]): Promise<undefined> => {
        const first = args[0];
        if (typeof first === "string") infoMessages.push(first);
        return undefined;
    },
    showErrorMessage: async (...args: unknown[]): Promise<undefined> => {
        const first = args[0];
        if (typeof first === "string") errorMessages.push(first);
        return undefined;
    },
    showInputBox: async (): Promise<string | undefined> => inputAnswer,
    showQuickPick: async <T>(items: readonly T[]): Promise<T | undefined> => {
        if (quickPickAnswer !== undefined) return quickPickAnswer as T;
        return undefined;
    },
    showTextDocument: async (): Promise<unknown> => ({}),
    createWebviewPanel(viewType: string, title: string, column: number): FakeWebviewPanel {
        return makeWebviewPanel(viewType, title, column);
    },
};

/** 配置写入目标枚举(save 里 update 的第三个参数) */
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };

export const commands = {
    registerCommand(): { dispose(): void } {
        return { dispose() {} };
    },
    executeCommand: async (): Promise<undefined> => undefined,
};

export const Uri = {
    file(p: string) {
        return { fsPath: p, path: p, toString: () => p };
    },
    joinPath(base: { fsPath?: string }, ...parts: string[]) {
        const p = [base.fsPath ?? "", ...parts].join("/");
        return { fsPath: p, path: p, toString: () => p };
    },
};

export const env = { appRoot: "" };
export const extensions = { all: [] as unknown[] };

/** 编辑器分组枚举(面板记住上次的列时用到) */
export const ViewColumn = { Active: -1, Beside: -2, One: 1, Two: 2, Three: 3 };
