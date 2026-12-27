/**
 * chat/model-controls - 模型 / 思考等级 / 价格 / 状态栏偏好动作
 */
import type { ThinkingLevel } from "../../../pub-type/frontend-msg.js";
import type { PiClient } from "../../pi/client.js";
import type { ChatStatus } from "./status.js";
import type { SessionController } from "../session/controller.js";
import { getEnabledModels, readModelCatalog, sortCatalog } from "../../pi/model-catalog.js";
import { getModelPricesObject, readModelPrice } from "../../pi/model-limits.js";
import { readVscodeSetting, writeVscodeSetting } from "../settings/vscode-settings.js";
import { createVSLogger } from "../../logger.js";
import type { ChatPost } from "./chat-post.js";

const log = createVSLogger("chat-model");

export interface ModelControlsDeps {
    pi: PiClient;
    post: ChatPost;
    status: ChatStatus;
    sessions: SessionController;
}

export class ModelControls {
    constructor(private readonly deps: ModelControlsDeps) {}

    async setModel(provider: string, modelId: string): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "set_model", provider, modelId });
            if (!r.success) {
                log.warn(`切换模型失败: ${r.error}`);
                return;
            }
            this.deps.status.noteModel(provider, modelId);
        } catch (err) {
            log.error(`切换模型异常: ${errText(err)}`);
        }
    }

    async setThinkingLevel(level: ThinkingLevel): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "set_thinking_level", level });
            if (!r.success) {
                log.warn(`切换思考等级失败: ${r.error}`);
                return;
            }
            this.deps.status.noteThinking(level);
        } catch (err) {
            log.error(`切换思考等级异常: ${errText(err)}`);
        }
    }

    /**
     * 模型候选(给"切换模型"菜单)
     *   ⚠️ 数据源是磁盘上的目录 + settings.json 的 enabledModels,
     *      不从 pi 拉 → 点开下拉框不会拉起 pi
     */
    async listModels(): Promise<void> {
        try {
            const all = readModelCatalog();
            const enabled = getEnabledModels();
            const curKey = this.deps.status.currentModelKey;

            let list = all;
            if (enabled.length) {
                list = all.filter((m) => enabled.includes(`${m.provider}/${m.id}`));
                if (curKey && !list.some((m) => `${m.provider}/${m.id}` === curKey)) {
                    const cur = all.find((m) => `${m.provider}/${m.id}` === curKey);
                    if (cur) list = [cur, ...list];
                }
            }
            const out = sortCatalog(list).map((m) => ({
                provider: m.provider,
                id: m.id,
                name: m.name,
                current: `${m.provider}/${m.id}` === curKey,
            }));
            this.deps.post("modelList", out);
        } catch (err) {
            log.error(`拉模型列表失败: ${errText(err)}`);
        }
    }

    /** 状态板复选：维护 pi-bridge.status.blacklist */
    async setStatusBlacklisted(key: string, blacklisted: boolean): Promise<void> {
        if (!key) return;
        try {
            const raw = readVscodeSetting("pi-bridge.status.blacklist", []);
            const current = Array.isArray(raw)
                ? raw.filter((x): x is string => typeof x === "string" && x.length > 0)
                : [];
            const next = blacklisted
                ? [...new Set([...current, key])]
                : current.filter((k) => k !== key);
            await writeVscodeSetting("pi-bridge.status.blacklist", next);
        } catch (err) {
            log.error(`更新状态栏黑名单失败: ${errText(err)}`);
        }
    }

    /** 状态板锁/拖拽 → 写输入区状态栏优先级顺序 */
    async setStatusPriority(keys: string[]): Promise<void> {
        const next = [...new Set(
            (Array.isArray(keys) ? keys : [])
                .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                .map((x) => x.trim()),
        )];
        try {
            await writeVscodeSetting("pi-bridge.status.priority", next);
        } catch (err) {
            log.error(`更新状态栏优先级失败: ${errText(err)}`);
        }
    }

    /**
     * 惰性获取当前模型价格（悬停模型按钮时触发）
     *   pi 活着 → get_state 拿当前 Model.cost（最新）；
     *   pi 未启动 / 失败 → 回退读 models.json / models-store.json。
     *   不主动拉起 pi。
     */
    async requestModelPrice(): Promise<void> {
        const map = getModelPricesObject();
        try {
            if (this.deps.pi.isStarted()) {
                const r = await this.deps.pi.send({ type: "get_state" });
                if (r.success && r.command === "get_state") {
                    const model = r.data.model;
                    const price = model ? readModelPrice(model.cost) : null;
                    if (model && price) {
                        map[model.id] = price;
                        map[`${model.provider}/${model.id}`] = price;
                    }
                }
            }
        } catch (err) {
            log.warn(`从 pi 获取模型价格失败, 回退本地文件: ${errText(err)}`);
        }
        this.deps.post("modelPrices", map);
    }

    /** 思考等级候选(直接问 pi; 这会惰启动 pi) */
    async listThinkingLevels(): Promise<void> {
        try {
            await this.deps.sessions.applyPendingSession();
            const r = await this.deps.pi.send({ type: "get_available_thinking_levels" });
            const levels = r.success && r.command === "get_available_thinking_levels" ? r.data.levels : [];
            this.deps.post("thinkingLevels", {
                levels,
                current: this.deps.status.currentThinkingLevel ?? undefined,
            });
        } catch (err) {
            log.error(`拉思考等级失败: ${errText(err)}`);
        }
    }
}

function errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}
