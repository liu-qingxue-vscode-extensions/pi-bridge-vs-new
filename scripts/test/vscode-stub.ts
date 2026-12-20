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

const noop = (): void => {};

export const workspace = {
    getConfiguration(section: string) {
        return {
            get(key: string): unknown {
                return configs[section]?.[key];
            },
        };
    },
    onDidChangeConfiguration(): { dispose(): void } {
        return { dispose() {} };
    },
    workspaceFolders: [] as unknown[],
};

export const window = {
    createOutputChannel() {
        return { debug: noop, info: noop, warn: noop, error: noop, dispose: noop };
    },
    showWarningMessage: async (): Promise<undefined> => undefined,
    showInformationMessage: async (): Promise<undefined> => undefined,
};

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
