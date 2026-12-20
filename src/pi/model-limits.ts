/**
 * model-limits - 模型上下文窗口注册表(顶栏电池的"分母")
 *
 * [为什么需要]
 *   电池 = 1 - 已用 / 上限
 *   分子有(usage.totalTokens), 分母 RPC 事件里没有 → 读 pi 的模型配置文件
 *     · ~/.pi/agent/models.json       用户自定义(providers.<p>.models[].contextWindow)
 *     · ~/.pi/agent/models-store.json pi 内置目录(<provider>.models[].contextWindow)
 *
 * [键要登记两个]
 *   · 纯 id("deepseek-flash")       message_end.message.model 就是纯 id
 *   · provider/id("deepseek/deepseek-flash")  兼容全名写法
 *
 * 读不到 → 空表 → 前端电池显示 "?"(不抛错)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveAgentDir } from "./pi-env.js";

interface ProviderModels {
    models?: Array<{ id?: unknown; contextWindow?: unknown }>;
}

function collect(out: Map<string, number>, provider: string, models: unknown): void {
    if (!Array.isArray(models)) return;
    for (const raw of models) {
        const m = raw as { id?: unknown; contextWindow?: unknown } | null;
        if (typeof m?.id !== "string" || !m.id) continue;
        if (typeof m.contextWindow !== "number" || !(m.contextWindow > 0)) continue;
        out.set(m.id, m.contextWindow);
        out.set(`${provider}/${m.id}`, m.contextWindow);
    }
}

/** 读两个模型文件建 modelId → contextWindow 映射(每次现读; models.json 会小改) */
export function getModelContextWindows(): Map<string, number> {
    const map = new Map<string, number>();
    const dir = resolveAgentDir();

    // ① models.json: { providers: { <provider>: { models: [...] } } }
    try {
        const raw = JSON.parse(readFileSync(join(dir, "models.json"), "utf8")) as {
            providers?: Record<string, ProviderModels>;
        };
        for (const [provider, v] of Object.entries(raw.providers ?? {})) {
            collect(map, provider, v?.models);
        }
    } catch {
        /* 读不到 → 当作没有分母 */
    }

    // ② models-store.json: { <provider>: { models: [...] } }
    try {
        const raw = JSON.parse(readFileSync(join(dir, "models-store.json"), "utf8")) as Record<
            string,
            ProviderModels
        >;
        for (const [provider, v] of Object.entries(raw)) {
            if (v && typeof v === "object" && !Array.isArray(v)) collect(map, provider, v.models);
        }
    } catch {
        /* 读不到 → 当作没有分母 */
    }

    return map;
}

/** 普通对象形式(postMessage 序列化用) */
export function getModelContextWindowsObject(): Record<string, number> {
    return Object.fromEntries(getModelContextWindows());
}
