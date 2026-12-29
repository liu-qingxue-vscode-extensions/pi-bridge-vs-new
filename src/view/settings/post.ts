/**
 * settings-post.ts - 把设置面板的内容推给前端(B30 从 main.ts 搬出)
 *
 * 每次[现读磁盘]不用缓存 理由:
 *   pi 进程也会写 settings.json(lastChangelogVersion 等 )
 *   缓存的话用户会看到旧值 而文件很小 读它几乎免费
 *
 * 依赖只有 chatView.post 所以用[工厂函数]把依赖显式传进来
 */
import { readSettingsState, settingsPath } from "../../pi/settings.js";
import { SETTINGS_GROUPS } from "../../pi/settings-schema.js";
import { listAuth } from "../../pi/auth.js";
import { piVersion } from "../../pi/pi-env.js";
import { sortCatalog, readModelCatalog } from "../../pi/model-catalog.js";
import { readInstalledExtensions } from "./extensions.js";
import * as vscode from "vscode";
import { defaultForKind } from "./utils.js";
import { getByPath } from "../../pi/settings-schema.js";
import type { SettingGroup } from "../../../pub-type/backend-setting-msg.js";
import { readVscodeConfigGroups } from "./vscode-settings.js";

export function createSettingsPoster(deps: {
    post: (kind: string, payload: unknown) => void;
    /** 扩展根目录(读 package.json 的 contributes.configuration → VS Code 配置分组) */
    extensionPath: string;
}): () => void {
    return function postSettings(): void {
    const state = readSettingsState();
    const all = state.data;
    // 模型目录(给下拉框用 )
    const catalog = readModelCatalog();
    const providers = [...new Set(catalog.map((m) => m.provider))].sort();

    const piGroups: SettingGroup[] = SETTINGS_GROUPS.map((g) => ({
        title: g.title,
        // VS Code 设置统一只在下面是「VS Code」分组里展示，避免重复
        items: g.items.filter((f) => f.scope !== "vscode" && !f.key.startsWith("pi-bridge.")).map((f) => {
            // 动态注入选项(B24 用户要求:这些字段改成“有限字段”下拉 )
            let options = f.options;
            if (f.key === "defaultModel") {
                // 选项与值[都用 `provider/id`](B24 合并决定 )
                //   为什么值也用全名?→ 保存时能拆成两个字段
                //   (另外:只有 id 的话,同名模型在不同供应商下会歧义 )
                options = sortCatalog(catalog).map((m) => ({
                    value: `${m.provider}/${m.id}`,
                    label: `${m.provider}/${m.id}`,
                }));
            } else if (f.kind === "extlist") {                    // 已装扩展:选项 = 全部已装 值 = 当前启用的
                //   前端用复选框列表渲染
                options = readInstalledExtensions().map((x) => ({
                    value: x.source,
                    label: x.source + (x.enabled ? "" : "(已停用)"),
                }));
            } else if (f.key === "enabledModels") {
                // 列表控件也用它:下拉“选一个添加”不用手敲
                //   同样的排序 (用户看下拉时体验一致 )
                options = sortCatalog(catalog).map((m) => ({
                    value: `${m.provider}/${m.id}`,
                    label: `${m.provider}/${m.id}`,
                }));
            }
            // defaultModel 要[合成]provider/id 显示 (B24 合并 )
            //   因为文件里是分开存的(provider + model 两个字段 )
            //
            // scope 分流(B31 ):
            //   "vscode" 的字段不在 settings.json 里
            //   → 从 VS Code 的工作区配置读 (如 pi-bridge.skills.clickAction )
            let value: unknown;
            if (f.scope === "vscode") {
                value = vscode.workspace.getConfiguration().get(f.key) ?? f.fallback ?? "";
            } else {
                value = getByPath(all, f.key) ?? f.fallback ?? defaultForKind(f.kind);
            }
            if (f.key === "defaultModel") {
                const prov = typeof all.defaultProvider === "string" ? all.defaultProvider : "";
                const id = typeof all.defaultModel === "string" ? all.defaultModel : "";
                value = id ? (prov ? `${prov}/${id}` : id) : "";
            }
            // 供应商凭据(B24):值直接给[凭据列表](不是 settings 字段 )
            //   注意:listAuth 已经做过[脱敏]不含原始 key
            if (f.kind === "providers") {
                return {
                    key: f.key,
                    label: f.label,
                    desc: f.desc ?? null,
                    kind: f.kind,
                    options: null,
                    min: null,
                    max: null,
                    needsRestart: f.needsRestart ?? false,
                    ruleValueKind: null,
                    value: listAuth(),
                    exists: true,
                };
            }
            return {
                key: f.key,
                label: f.label,
                desc: f.desc ?? null,
                kind: f.kind,
                options: options ?? null,
                min: f.min ?? null,
                max: f.max ?? null,
                needsRestart: f.needsRestart ?? false,
                ruleValueKind: null,
                value,
                exists: getByPath(all, f.key) !== undefined,
            };
        }),
    }));
    // VS Code 自己的配置项目: 顶层一个 "VS Code" 分组, 下面按 package.json 分类嵌套
    const vscodeGroup: SettingGroup = {
        title: "VS Code",
        items: [],
        children: readVscodeConfigGroups(deps.extensionPath),
    };
    // VS Code 分组放在最后(pi 的设置在前; VS Code 项目作为收尾)
    deps.post("settings", {
        path: settingsPath(),
        groups: [...piGroups, vscodeGroup],
        locked: state.status === "invalid",
        lockReason: state.status === "invalid" ? state.error : null,
    });
}
}
