/**
 * settings.ts - pi 的 settings.json 读写(B24)
 *
 * [为什么需要它?]
 *   · RPC [完全没有]settings 接口 (实测 grep 过 )
 *   · 但 pi 的 settings.json 里有很多[与我们直接相关]的配置 :
 *       defaultModel / defaultThinkingLevel / enabledModels
 *       compaction / steeringMode / retry / sessionDir / httpProxy ...
 *   · 而且 sessionDir 会改变[会话文件的位置]
 *     → 我们还硬编码 ~/.pi/agent/sessions 的话[读不到任何会话]
 *       (用户原话:"我有概率会出错,不是有概率是一定会出错"完全正确 )
 *
 * [并发问题(重要 )]
 *   pi 进程自己也会写这个文件 (比如 lastChangelogVersion )
 *   pi 内部用 SettingsManager.withLock(...) 做保护
 *   我们的对策:只在[写入瞬间]重新读一次 → 只改自己的字段 → 原子写
 *     ① 读-改-写(不能拿旧快照覆盖 )
 *     ② temp 文件 + rename(避免写一半崩了毁文件 )
 *     ③ 未知字段[原样保留](不能把 pi 的字段吃掉 )
 *
 * [优先级(照抄 pi 的语义 )]
 *   CLI --session-dir  >  settings.sessionDir  >  默认 <agentDir>/sessions
 */
import fs from "node:fs";
import path from "node:path";
import { currentAgentDir } from "./paths.js";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("pi/settings")


/** settings.json 的路径(global scope 我们只碰 global 不碰 project )*/
export function settingsPath(): string {
    return path.join(currentAgentDir(), "settings.json");
}

/** pi 的 settings 是一大坨自由字段 我们不做严格建模 (免得 pi 加字段就崩 )*/
export type PiSettings = Record<string, unknown>;

/** settings.json 的读取状态：坏文件必须和"不存在"区分开，坏文件禁止写入 */
export type SettingsReadState =
    | { status: "ok"; data: PiSettings; error: null }
    | { status: "missing"; data: PiSettings; error: null }
    | { status: "invalid"; data: PiSettings; error: string };

/** 现读磁盘并判定是否可安全解析(每次重读 文件很小) */
export function readSettingsState(): SettingsReadState {
    const file = settingsPath();
    let raw: string;
    try {
        raw = fs.readFileSync(file, "utf8");
    } catch (err) {
        const e = err as NodeJS.ErrnoException;
        if (e.code === "ENOENT") return { status: "missing", data: {}, error: null };
        return { status: "invalid", data: {}, error: `读取失败:${e.message}` };
    }
    let obj: unknown;
    try {
        obj = JSON.parse(raw) as unknown;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { status: "invalid", data: {}, error: `JSON 解析失败:${msg}` };
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return { status: "invalid", data: {}, error: "根节点不是一个对象" };
    }
    return { status: "ok", data: obj as PiSettings, error: null };
}

/** 读一次(每次从磁盘读 简单且永远最新 文件不大；坏文件只读场景返回空对象) */
export function readSettings(): PiSettings {
    const state = readSettingsState();
    if (state.status === "invalid") {
        log.warn(`settings.json 不可用(忽略): ${state.error}`);
        return {};
    }
    return state.data;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
    return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * 按补丁逐字段深合并：
 *   · 只改补丁里出现的字段，未提及的字段(含嵌套对象里的兄弟字段)原样保留
 *   · 值为 undefined 表示删除该字段
 *   · 数组整体替换，不做拼接
 */
function mergeSettingsPatch(target: PiSettings, patch: PiSettings): PiSettings {
    const next: PiSettings = { ...target };
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined) {
            delete next[key];
            continue;
        }
        const cur = next[key];
        if (isPlainObject(value)) {
            const merged = mergeSettingsPatch(isPlainObject(cur) ? cur : {}, value);
            if (Object.keys(merged).length === 0) delete next[key];
            else next[key] = merged;
        } else if (Array.isArray(value)) {
            next[key] = [...value];
        } else {
            next[key] = value;
        }
    }
    return next;
}

/**
 * 原子写入(读-改-写 )
 *
 * @param patch 要改的字段(会[合并]进最新内容 不是整文件覆盖 )
 * @returns 写入后的完整设置
 *
 * [为什么必须"现读现改"?]
 *   如果拿[启动时读的快照]去写 → 会把期间 pi 写的字段[抹掉]
 *   (比如 pi 更新了 lastChangelogVersion 我们一写就没了 )
 *
 * [坏文件保护]
 *   settings.json 存在但解析失败/根不是对象时 ⇒ 直接拒绝写入，绝不拿空对象覆盖。
 */
export function patchSettings(patch: PiSettings): PiSettings {
    const file = settingsPath();
    const state = readSettingsState();
    if (state.status === "invalid") {
        const msg = `settings.json 已损坏，已锁定不写入（${state.error}）`;
        log.warn(`${msg}: ${file}`);
        throw new Error(msg);
    }
    const next = mergeSettingsPatch(state.data, patch);
    const tmp = `${file}.pi-bridge.tmp`;
    try {
        // B43:不创建目录!(原来这里是 mkdirSync recursive )
        //   [为什么]agentDir 本该是[pi 自己创建的]我们创建就把"目录不存在"这个
        //     信号抹掉了 ⇒ 一旦 agentDir 算错 / 用户填错 piAgentDir
        //     ⇒ 会在错误位置[凭空造出一个 agent 目录 + settings.json]
        //     ⇒ 用户以为在改 pi 的设置 实际写到别处(而且是静默的 )
        //   ⇒ 目录不存在就报错 让调用方提示"检查 pi-bridge.piAgentDir"
        const dir = path.dirname(file);
        if (!fs.existsSync(dir)) {
            throw new Error(`pi 的配置目录不存在:${dir}(检查 pi-bridge.piAgentDir 设置)`);
        }
        fs.writeFileSync(tmp, JSON.stringify(next, null, 4) + "\n", "utf8");
        fs.renameSync(tmp, file); // 原子替换
        log.info(`settings.json 已更新:${Object.keys(patch).join(", ")}`);
        return next;
    } catch (err) {
        log.warn(`写 settings.json 失败: ${(err as Error).message}`);
        try {
            fs.unlinkSync(tmp);
        } catch {
            /* ignore */
        }
        throw err;
    }
}

/**
 * 会话根目录(sessionDir 变量化的落点 )
 *
 * 优先级:CLI --session-dir > settings.sessionDir > <agentDir>/sessions
 *
 * 为什么要检查 launchArgs?因为用户可能用启动参数指定
 *   (那样 settings 里的值会被 CLI 覆盖 我们不能看错 )
 *
 * @param launchArgs 我们的 launchArgs 设置(用于提取 --session-dir )
 */
export function resolveSessionRoot(launchArgs: readonly string[] = []): string {
    // ① CLI 优先
    const i = launchArgs.indexOf("--session-dir");
    if (i >= 0 && launchArgs[i + 1]) {
        const v = launchArgs[i + 1];
        return v.startsWith("~") ? path.join(process.env.HOME ?? "", v.slice(1)) : path.resolve(v);
    }
    // ② pi-settings
    const s = readSettings().sessionDir;
    if (typeof s === "string" && s.trim()) {
        const v = s.trim();
        const abs = v.startsWith("~") ? path.join(process.env.HOME ?? "", v.slice(1)) : v;
        log.debug(`会话根目录来自 settings.sessionDir: ${abs}`);
        return path.resolve(abs);
    }
    // ③ 默认
    return path.join(currentAgentDir(), "sessions");
}


/** 读 settings.json 的默认模型/思考等级(显示用; 未启动 pi 时顶上) */
export function readPiDefaults(): {
    model?: string;
    provider?: string;
    thinkingLevel?: string;
} {
    try {
        const p = path.join(currentAgentDir(), "settings.json");
        const d = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
        return {
            model: typeof d.defaultModel === "string" ? d.defaultModel : undefined,
            provider: typeof d.defaultProvider === "string" ? d.defaultProvider : undefined,
            thinkingLevel:
                typeof d.defaultThinkingLevel === "string" ? d.defaultThinkingLevel : undefined,
        };
    } catch (err) {
        log.debug(`读 settings.json 默认值失败(忽略): ${String(err)}`);
        return {};
    }
}
