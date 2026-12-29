/**
 * settings-panel.ts - 设置面板(B24)
 *
 * [它管的是 pi 的 settings.json](不是 VS Code 的配置 )
 *   RPC 没有 settings 接口 → 宿主自己读写文件
 *   (所以这里的职责很单纯:画表单 + 收集改动 + 交给宿主 )
 *
 * [交互(模仿 VS Code 的设置页 用户定的 )]
 *   · 分组显示(模型 / 行为 / 环境 / 技能 )
 *   · 每项一行:左边标签 + 描述,右边控件
 *   · 控件按类型:文本框 / 数字 / 复选框 / 下拉 / 列表
 *   · 改动[只记在内存]直到点保存 (用户:“读一次,内存维护,保存写入”)
 *   · 改过的项左边一条黄线 保存按钮亮起
 *   · 「重新读取」= 丢弃改动,重新从磁盘拉
 */
// B35:独立面板[自己取 DOM]不再走 dom.js
//   (dom.js 是[侧栏聊天页]的 DOM 表 这个面板是另一个页面 )
import { setupPanelCloseShortcut } from "./TS/panel-shortcut.js";
import { post } from "./TS/post";
import { needEl } from "./TS/get-dom";
import { buildRuleEditor } from "./TS/settings-rules";
import { renderSettingDesc } from "./TS/settings-md";
import { BackendMessage } from "../pub-type/backend-msg";
import { FieldView, SettingGroup } from "../pub-type/backend-setting-msg";


const settingsBody = needEl("settings-body");
const settingsSave = needEl("settings-save") as HTMLButtonElement;
const settingsReload = needEl("settings-reload") as HTMLButtonElement;
const settingsPath = needEl("settings-path");
const settingsLock = needEl("settings-lock");

// 不再需要:
//   btnSettings      (⚙ 侧栏按钮 留在侧栏 )
//   settingsPanel    (面板容器 独立面板就是整页 )
//   activatePanel / deactivatePanel / registerPanel(侧栏互斥 改由宿主管 )

/** 内存里的编辑缓冲区(只有[改过]的项才进来 )*/
const dirty = new Map<string, unknown>();
/** 分组展开状态（保存/重读重画时保留，默认收起）；key = 从顶层到当前的标题路径 */
const collapsedState = new Map<string, boolean>();
/** 原始值快照(用来判断"改回了原样"就不用提交了 )*/
let original = new Map<string, unknown>();
let bodyBuilt = false;
/** 待定位的设置项（从空会话页快捷键表点进来时用） */
let pendingTarget: { key: string; objectId?: string } | null = null;
/** settings.json 解析失败时整个面板只读锁定（修好文件后点「重新读取」解锁） */
let locked = false;

function isEditing(): boolean {
    // B35:独立面板[没有收起状态]开着就是编辑态
    //   (原来靠 settingsPanel 上的 .collapsed 类判断 )
    return true;
}

function syncSaveButton(): void {
    settingsSave.disabled = locked || dirty.size === 0;
    settingsSave.textContent = dirty.size ? `保存 (${dirty.size})` : "保存";
}

function markDirty(key: string, value: unknown, row: HTMLElement): void {
    if (locked) return;
    const orig = original.get(key);
    // 改回原样 → 取消 dirty (不然会写一堆没意义的字段 )
    if (JSON.stringify(orig) === JSON.stringify(value)) {
        dirty.delete(key);
        row.dataset.dirty = "false";
    } else {
        dirty.set(key, value);
        row.dataset.dirty = "true";
    }
    syncSaveButton();
}

/** 只保存了 VS Code 设置时的回执：把对应项标为已保存，不整页重画 */
function applySavedKeys(keys: string[]): void {
    for (const key of keys) {
        if (!dirty.has(key)) continue;
        original.set(key, dirty.get(key));
        dirty.delete(key);
        const rows = Array.from(settingsBody.querySelectorAll<HTMLElement>(".s-item"));
        const row = rows.find((r) => r.dataset.key === key);
        if (row) row.dataset.dirty = "false";
    }
    syncSaveButton();
}

/** 建一行「标签 + 控件」*/
function buildRow(f: FieldView): HTMLElement {
    const row = document.createElement("div");
    row.className = "s-item";
    row.dataset.key = f.key;
    row.dataset.dirty = "false";

    const labelBox = document.createElement("div");
    labelBox.className = "s-label";
    const name = document.createElement("span");
    name.textContent = f.label;
    if (f.key.startsWith("pi-bridge.")) name.className = "s-source";
    labelBox.appendChild(name);
    if (f.desc) {
        const d = document.createElement("div");
        d.className = "s-desc";
        d.innerHTML = renderSettingDesc(f.desc);
        labelBox.appendChild(d);
    }
    if (f.needsRestart) {
        const r = document.createElement("span");
        r.className = "s-desc";
        r.textContent = "⚠ 改后需重启 pi";
        labelBox.appendChild(r);
    }

    const ctl = document.createElement("div");
    ctl.className = "s-ctl";

    if (f.kind === "boolean") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = f.value === true;
        cb.addEventListener("change", () => markDirty(f.key, cb.checked, row));
        ctl.appendChild(cb);
    } else if (f.kind === "select") {
        const sel = document.createElement("select");
        for (const o of f.options ?? []) {
            const op = document.createElement("option");
            op.value = o.value;
            op.textContent = o.label;
            if (o.title) op.title = o.title;
            sel.appendChild(op);
        }
        sel.value = String(f.value ?? "");
        // 容错:值[不在候选里]也要能显示 (B24 踩到的坑 )
        //   场景:settings 里的值不在模型目录里(坏了 / 手改的 / 已卸载 )
        //   → 原生的 select 会[找不到匹配项]→ 显示成空
        //     用户看到:“保存后它永远是空的”
        //   → 补一个选项把当前值显出来 并标明它不在列表里
        if (!sel.value && f.value) {
            const extra = document.createElement("option");
            extra.value = String(f.value);
            extra.textContent = `${String(f.value)}(当前值 · 不在候选列表里)`;
            sel.appendChild(extra);
            sel.value = String(f.value);
        }
        sel.addEventListener("change", () => markDirty(f.key, sel.value, row));
        ctl.appendChild(sel);
    } else if (f.kind === "number") {
        const inp = document.createElement("input");
        inp.type = "number";
        if (f.min !== null) inp.min = String(f.min);
        if (f.max !== null) inp.max = String(f.max);
        inp.value = f.value === undefined || f.value === null ? "" : String(f.value);
        inp.addEventListener("input", () => {
            const v = inp.value.trim();
            markDirty(f.key, v === "" ? "" : Number(v), row);
        });
        ctl.appendChild(inp);
    } else if (f.kind === "rules") {
        ctl.appendChild(buildRuleEditor(f, row, markDirty));
    } else if (f.kind === "list") {
        // 列表:每项一行(值 + ✕)+ 底部一个「添加」输入
        const box = document.createElement("div");
        box.className = "s-list";
        const items: string[] = Array.isArray(f.value) ? (f.value as string[]).slice() : [];

        const renderItems = () => {
            box.textContent = "";
            items.forEach((it, i) => {
                const line = document.createElement("div");
                line.className = "s-list-item";
                const code = document.createElement("span");
                code.textContent = it;
                const del = document.createElement("button");
                del.textContent = "✕";
                del.title = "删除这一项";
                del.addEventListener("click", () => {
                    items.splice(i, 1);
                    renderItems();
                    markDirty(f.key, items.slice(), row);
                });
                line.appendChild(code);
                line.appendChild(del);
                box.appendChild(line);
            });

            // 有候选列表时 → 给一个下拉“选一个添加”(不用手敲 )
            //   没有候选(如 packages)→ 退回手输框
            if (f.options?.length) {
                const sel = document.createElement("select");
                const empty = document.createElement("option");
                empty.value = "";
                empty.textContent = "＋ 从列表选一个添加...";
                sel.appendChild(empty);
                for (const o of f.options) {
                    // 已经在列表里的就不重复出现
                    if (items.includes(o.value)) continue;
                    const op = document.createElement("option");
                    op.value = o.value;
                    op.textContent = o.label;
                    sel.appendChild(op);
                }
                sel.addEventListener("change", () => {
                    if (!sel.value) return;
                    items.push(sel.value);
                    renderItems();
                    markDirty(f.key, items.slice(), row);
                });
                box.appendChild(sel);
            } else {
                const add = document.createElement("input");
                add.type = "text";
                add.placeholder = "添加一项后回车...";
                add.addEventListener("keydown", (e) => {
                    if (e.key !== "Enter") return;
                    const v = add.value.trim();
                    if (!v) return;
                    items.push(v);
                    add.value = "";
                    renderItems();
                    markDirty(f.key, items.slice(), row);
                });
                box.appendChild(add);
            }
        };
        renderItems();
        ctl.appendChild(box);
    } else if (f.kind === "providers") {
        // 供应商凭据(B24)- 看 / 增 / 删
        //   oauth 完全只读 (用户定的:“做成灰色的不可改项目”)
        const box = document.createElement("div");
        box.className = "s-providers";
        const entries = (Array.isArray(f.value) ? f.value : []) as {
            provider: string;
            type: string;
            editable: boolean;
            masked?: string;
            expiresAt?: string;
        }[];

        for (const e of entries) {
            const line = document.createElement("div");
            line.className = "sp-item" + (e.editable ? "" : " readonly");

            const name = document.createElement("span");
            name.className = "sp-name";
            name.textContent = e.provider;

            const type = document.createElement("span");
            type.className = "sp-type";
            type.textContent = e.type;

            line.appendChild(name);
            line.appendChild(type);

            if (e.editable) {
                // 不显示 key(连掩码也不 B24 用户要求 )
                //   列表里只说“已配置”
                //   想确认是哪一把?→ [悬停看 title]
                const mk = document.createElement("span");
                mk.className = "sp-masked";
                mk.textContent = "已配置";
                mk.title = e.masked
                    ? `已配置(${e.masked})` // 只在悬停时露半截
                    : "已配置";
                line.appendChild(mk);

                const del = document.createElement("button");
                del.className = "sp-del";
                del.textContent = "删除";
                del.title = "删除这个 API key(= 登出 )";
                del.addEventListener("click", (ev) => {
                    ev.stopPropagation();
                    post({ kind: "removeAuth", provider: e.provider });
                });
                line.appendChild(del);
            } else {
                const note = document.createElement("span");
                note.className = "sp-note";
                note.textContent = e.expiresAt ? `只会读 · 过期 ${e.expiresAt}` : "只读";
                note.title = "OAuth 凭据不能在插件里改 \n要用终端:pi auth login <provider>";
                line.appendChild(note);
            }
            box.appendChild(line);
        }

        // 添加 api key(一行两个输入框 + 按钮 )
        const add = document.createElement("div");
        add.className = "sp-add";
        const prov = document.createElement("input");
        prov.type = "text";
        prov.placeholder = "供应商(如 deepseek)";
        const key = document.createElement("input");
        key.type = "password"; // 密码框(不明文显示 )
        key.placeholder = "API key";
        const btn = document.createElement("button");
        btn.textContent = "添加 / 更新";
        btn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            const p = prov.value.trim();
            const k = key.value.trim();
            if (!p || !k) return;
            post({ kind: "addApiKey", provider: p, key: k });
            key.value = "";
        });
        add.append(prov, key, btn);
        box.appendChild(add);
        ctl.appendChild(box);
    } else if (f.kind === "json") {
        // 对象/对象数组(如 commands.buttons)→ JSON 文本编辑
        const ta = document.createElement("textarea");
        ta.className = "s-json";
        ta.rows = 5;
        ta.spellcheck = false;
        ta.value = JSON.stringify(f.value ?? null, null, 2);
        ta.addEventListener("input", () => {
            try {
                const parsed: unknown = JSON.parse(ta.value);
                row.dataset.invalid = "false";
                markDirty(f.key, parsed, row);
            } catch {
                // 非法 JSON: 标红并且不算有效改动(不提交)
                row.dataset.invalid = "true";
                dirty.delete(f.key);
                row.dataset.dirty = "false";
                syncSaveButton();
            }
        });
        ctl.appendChild(ta);
    } else if (f.kind === "extlist") {        // 已装扩展的启用/停用(B24 )
        //   值是一个字符串数组(= 已启用的 )
        //   而[全部候选]在 f.options 里 所以[每个包都能看到一个复选框]
        //   (而不是“已启用列表 + 添加框”那样看不出哪些装了 )
        const box = document.createElement("div");
        box.className = "s-extlist";
        const enabledSet = new Set(Array.isArray(f.value) ? (f.value as string[]) : []);
        const others = (f.value as string[] | undefined)?.filter(
            (x) => !(f.options ?? []).some((o) => o.value === x),
        );
        const all = [
            ...(f.options ?? []),
            // settings 里有,但磁盘上找不到的(如 git: 或已卸载 )也列出来
            ...(others ?? []).map((x) => ({ value: x, label: x + "(不在本地 npm 目录)" })),
        ];
        for (const o of all) {
            const line = document.createElement("label");
            line.className = "s-ext-item";
            const cb = document.createElement("input");
            cb.type = "checkbox";
            cb.checked = enabledSet.has(o.value);
            cb.addEventListener("change", () => {
                if (cb.checked) enabledSet.add(o.value);
                else enabledSet.delete(o.value);
                // 保持原有顺序 + 新启用的追加在后面 (用户看不出差异 )
                const arr = all.filter((x) => enabledSet.has(x.value)).map((x) => x.value);
                markDirty(f.key, arr, row);
            });
            const txt = document.createElement("span");
            txt.textContent = o.label;
            txt.title = o.value;
            line.appendChild(cb);
            line.appendChild(txt);
            box.appendChild(line);
        }
        ctl.appendChild(box);
    } else {
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = String(f.value ?? "");
        inp.addEventListener("input", () => markDirty(f.key, inp.value, row));
        ctl.appendChild(inp);
    }

    row.appendChild(labelBox);
    row.appendChild(ctl);
    return row;
}

/** 收到宿主推来的设置 → 渲染(支持嵌套子分组, 全部默认收起) */
export function renderSettings(p: {
    path: string;
    groups: SettingGroup[];
    locked: boolean;
    lockReason: string | null;
}): void {
    const prevScroll = settingsBody.scrollTop;
    const isLocked = p.locked === true;
    locked = isLocked;
    settingsPath.textContent = p.path;
    settingsPath.title = p.path;
    if (isLocked) {
        settingsLock.hidden = false;
        settingsLock.textContent =
            `settings.json 无法解析，设置已锁定（不会写入任何内容，避免覆盖原文件）：` +
            `${p.lockReason ?? "未知错误"}\n修好文件后点「重新读取」解锁。`;
    } else {
        settingsLock.hidden = true;
        settingsLock.textContent = "";
    }
    settingsBody.classList.toggle("locked", isLocked);
    dirty.clear();
    original = new Map();
    syncSaveButton();
    settingsSave.title = "保存 (Ctrl+S)";
    settingsBody.textContent = "";

    /** 递归建一个分组(组标题 + 组体[字段行 + 子分组]) */
    const addGroup = (g: SettingGroup, depth: number, parent: HTMLElement, prefix: string): void => {
        const key = prefix ? `${prefix}/${g.title}` : g.title;
        const t = document.createElement("div");
        t.className = depth === 0 ? "sg-title" : "sg-title sg-nested";
        // 标题和本组字段行使用同一套缩进（每深一层多 14px）
        if (depth > 0) t.style.paddingLeft = `${12 + depth * 14}px`;
        t.textContent = g.title;
        // 保存后重推设置会整页重画：保留用户之前的展开/收起状态
        const collapsed = collapsedState.get(key) ?? true;
        t.dataset.collapsed = collapsed ? "true" : "false";

        const body = document.createElement("div");
        body.className = collapsed ? "sg-body collapsed" : "sg-body";
        parent.appendChild(t);
        parent.appendChild(body);

        t.addEventListener("click", () => {
            const nowCollapsed = t.dataset.collapsed !== "true";
            t.dataset.collapsed = nowCollapsed ? "true" : "false";
            body.classList.toggle("collapsed", nowCollapsed);
            collapsedState.set(key, nowCollapsed);
        });

        for (const f of g.items ?? []) {
            original.set(f.key, f.value);
            const row = buildRow(f);
            if (depth > 0) row.style.paddingLeft = `${12 + depth * 14}px`;
            body.appendChild(row);
        }
        for (const child of g.children ?? []) addGroup(child, depth + 1, body, key);
    };

    for (const g of p.groups) addGroup(g, 0, settingsBody, "");
    if (isLocked) {
        // 整块锁住：所有输入控件（含列表增删、凭据增删）一律禁用
        const controls = settingsBody.querySelectorAll<
            HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
        >("input, select, textarea, button");
        for (const c of controls) c.disabled = true;
    }
    settingsBody.scrollTop = prevScroll;
    bodyBuilt = true;
    applyPendingTarget();
}

/** 展开目标设置项所在的所有折叠分组 */
function expandAncestors(row: HTMLElement): void {
    let body = row.closest(".sg-body.collapsed");
    while (body) {
        const title = body.previousElementSibling;
        if (title instanceof HTMLElement && title.classList.contains("sg-title")) title.click();
        body = body.parentElement?.closest(".sg-body.collapsed") ?? null;
    }
}

/** 定位到指定设置项（可再定位到规则表格里的某个对象行）并短暂高亮 */
function jumpToSetting(key: string, objectId?: string): void {
    const row = settingsBody.querySelector<HTMLElement>(`.s-item[data-key="${CSS.escape(key)}"]`);
    if (!row) return;
    expandAncestors(row);
    let target: HTMLElement = row;
    if (objectId) {
        const ruleRow = row.querySelector<HTMLElement>(
            `.s-rule-row[data-rule-key="${CSS.escape(objectId)}"]`,
        );
        if (ruleRow) target = ruleRow;
    }
    requestAnimationFrame(() => {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.classList.add("settings-target");
        setTimeout(() => target.classList.remove("settings-target"), 1600);
    });
}

function applyPendingTarget(): void {
    if (!pendingTarget || !bodyBuilt) return;
    const target = pendingTarget;
    pendingTarget = null;
    jumpToSetting(target.key, target.objectId);
}

/**
 * B35:请求宿主[重新读磁盘并推数据]
 *
 * [为什么不再叫 setSettingsOpen?]
 *   原来它同时干两件事:
 *     ① 控制侧栏那个面板的显隐(加/去 .collapsed )
 *     ② 通知宿主去读文件
 *   独立面板之后 ① 不再归前端管(开关 = WebviewPanel 的创建/销毁 )
 *   ⇒ 只剩 ② 名字也就跟着改了
 *
 * [为什么每次都重读?]
 *   pi 自己也会写这个文件(lastChangelogVersion 等 )
 *   缓存一份就会显示旧值 而文件很小 读它几乎免费
 */
export function refreshSettings(): void {
    // B35:发 reloadSettings 而不是 openSettings
    //   后者现在的语义是“把面板叫到前面来”(宿主 → showExclusive )
    //   而我们要的是“重读磁盘并重推” 两者分开
    post({ kind: "reloadSettings" });
}

/**
 * 绑定面板内的三个交互(入口调用一次 )
 * [相比赛栏版少了什么?]
 *   registerPanel        - 侧栏那套互斥 现在由宿主管(B35 ④ )
 *   btnSettings 的点击    - ⚙ 按钮[留在侧栏]它发 openSettings
 *   document 的“点外面/点空白收起”
 *     - 独立面板不需要 换成[失焦自动关闭]才合理(B35 ⑤ )
 *   isEditing / dirty 检查  - 那是“点外面”的守卫 一起去了
 *
 * [为什么没有“关闭”按钮?]
 *   面板本身就是个 tab 关它用 VS Code 自己的叉 不需要面板里再放一个
 */
export function bindSettingsPanel(): void {
    settingsSave.title = "保存 (Ctrl+S)";

    const submitSave = (): void => {
        if (locked || !dirty.size) return;
        const values: Record<string, unknown> = {};
        for (const [k, v] of dirty) values[k] = v;
        post({ kind: "saveSettings", values });
    };

    // 重新读取:丢弃本地位改动 + 重新拉一份
    settingsReload.addEventListener("click", () => {
        dirty.clear();
        syncSaveButton();
        refreshSettings();
    });

    // 保存:把[改过的]项一次性交给宿主
    //   (宿主自己读-改-写 settings.json 只改我们关心的字段 )
    settingsSave.addEventListener("click", submitSave);

    // Ctrl+S / Cmd+S 保存（阻止浏览器/VS Code 默认保存网页行为）
    document.addEventListener("keydown", (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s") return;
        e.preventDefault();
        if (e.repeat) return;
        submitSave();
    });

    // B35:告诉宿主“我准备好了”→ 请推数据
    //   (照抄会话 / 交互 / 技能 / 命令面板的握手 )
    //   名字叫 settingsReady 不用 ready(聊天页已占用 )
    post({ kind: "settingsReady" });
}

/**
 * B35:宿主 → 前端的消息入口
 *
 * [为什么必须补这个?](本次接手查出来的最大一个洞 )
 *   前一段把面板搬过来了 但[忘了挂消息监听]
 *   ⇒ 打开面板 → 前端发 settingsReady → 宿主 postSettings()
 *     → 推了 "settings" 消息 而前端[根本没在听]
 *     → 面板永远是空的
 *   对照:sessions / skills / command / interaction 四个面板
 *     都有这一句 addEventListener("message"...) 就设置面板漏了
 */
window.addEventListener("message", (e: MessageEvent) => {
    const msg = e.data as BackendMessage;
    // ① 宿主推来的[设置内容](路径 + 分组 )→ 整页重画
    if (msg?.kind === "settings") {
        renderSettings(msg.payload);
        return;
    }
    if (msg?.kind === "settingsSaved") {
        applySavedKeys(msg.payload.keys.filter((x): x is string => typeof x === "string"));
        return;
    }
    // ② 宿主推来的[整份样式变量]
    //   场景:用户在 VS Code 设置里改了[设置面板的字号 / 内边距]
    //   不处理的话:改完要重开面板才看得到
    // 和chat共用了?
    if (msg?.kind === "styleVars") {
        applyStyleVars(msg.payload);
        return;
    }
    if (msg?.kind === "settingsTarget") {
        const p = msg.payload as { key?: unknown; objectId?: unknown } | undefined;
        if (typeof p?.key === "string" && p.key) {
            pendingTarget = {
                key: p.key,
                ...(typeof p.objectId === "string" && p.objectId ? { objectId: p.objectId } : {}),
            };
            applyPendingTarget();
        }
        return;
    }
});

/**
 * 覆盖式应用整份 CSS 变量(先清掉旧的 --pi-* 再写新的 )
 *
 * [为什么先清?]
 *   宿主推的是[整份]若只往上叠:用户把某项配置清空 / 删掉后
 *   旧值会残留 表现像“改不回去”
 * [相比赛栏那份少了什么?]
 *   侧栏的 applyStyleVars 还要切开关类(centered / no-arg-scroll ...
 *   那些是[工具气泡]的行为 设置面板不需要
 */
function applyStyleVars(vars: Record<string, string>): void {
    const root = document.documentElement;
    const names: string[] = [];
    for (let i = 0; i < root.style.length; i++) names.push(root.style[i]);
    for (const n of names) {
        if (n.startsWith("--pi-")) root.style.removeProperty(n);
    }
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
}

// B35:本文件就是入口(esbuild 拿它当 entry 见 build-webview.mjs )
//   ⇒ 跟会话面板一样[顶层直接启动]不需要别人来调 setup
//   (前一段写了 setupSettingsPanel() 但[没有入口去调它]
//     所以保存 / 重读两个按钮都是死的 本文件末尾自己叫自己 )
bindSettingsPanel();


// 面板聚焦时再按同一个键 → 关闭面板并回到聊天
setupPanelCloseShortcut(",");
