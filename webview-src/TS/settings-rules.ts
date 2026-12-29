/**
 * settings-rules - 设置面板的「有限对象规则」表格编辑器
 *
 * 数据是字符串数组 `对象:数值`；表格两列（对象下拉 + 数值输入），
 * 行末 ✕ 删除，表尾「＋ 添加规则」追加一行两格皆空的新行。
 * 对象互斥：下拉框排除其它行已选对象；重复/非法值会退回上次有效值。
 */
import type { FieldView } from "../../pub-type/backend-setting-msg";
import {
    availableRuleOptions,
    canUseRuleKey,
    keyUsedByOthers,
    parseRuleTableRows,
    ruleOptionFor,
    ruleValueValid,
    serializeRuleTableRows,
} from "./settings-rules-rules";
import { normalizeRuleKeyValue } from "../../src/view/rule-config.js";

export type MarkRuleDirty = (key: string, value: unknown, row: HTMLElement) => void;

export function buildRuleEditor(f: FieldView, row: HTMLElement, markDirty: MarkRuleDirty): HTMLElement {
    const box = document.createElement("div");
    box.className = "s-rules";
    const rows = parseRuleTableRows(f.value, f);
    const options = f.options ?? [];

    const update = (): void => markDirty(f.key, serializeRuleTableRows(rows, f), row);

    const render = (): void => {
        box.textContent = "";

        if (rows.length > 0) {
            const head = document.createElement("div");
            head.className = "s-rule-head";
            const hKey = document.createElement("span");
            hKey.textContent = "对象";
            const hVal = document.createElement("span");
            hVal.textContent =
                f.ruleValueKind === "key" ? "按键" :
                f.ruleValueKind === "color" ? "颜色" :
                f.ruleValueKind === "css" ? "CSS" : "值";
            const hAct = document.createElement("span");
            head.append(hKey, hVal, hAct);
            box.appendChild(head);
        }

        rows.forEach((r, index) => {
            const line = document.createElement("div");
            line.className = "s-rule-row";
            line.dataset.ruleKey = r.key;

            const sel = document.createElement("select");
            const blank = document.createElement("option");
            blank.value = "";
            blank.textContent = "选择对象…";
            sel.appendChild(blank);
            let matched = false;
            for (const o of availableRuleOptions(rows, index, options)) {
                const op = document.createElement("option");
                op.value = o.value;
                op.textContent = o.label;
                if (o.title) op.title = o.title;
                if (o.value === r.key) matched = true;
                sel.appendChild(op);
            }
            if (r.key && !matched) {
                const extra = document.createElement("option");
                extra.value = r.key;
                extra.textContent = r.key;
                sel.appendChild(extra);
            }
            sel.value = r.key;
            sel.addEventListener("change", () => {
                const nextKey = sel.value;
                // 兜底重复判定：已有其它行占用则退回原值
                if (!canUseRuleKey(rows, index, nextKey)) {
                    sel.value = r.key;
                    return;
                }
                r.key = nextKey;
                render();
                update();
            });

            const fieldOption = ruleOptionFor(f, r.key);
            let inp: HTMLInputElement;
            if (f.ruleValueKind === "key") {
                const ki = document.createElement("input");
                ki.type = "text";
                ki.readOnly = true;
                ki.placeholder = "按一个键";
                ki.title = "聚焦后按一个单键（不支持组合键）";
                ki.value = r.value;
                ki.addEventListener("keydown", (e) => {
                    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
                    if (e.key.length !== 1 || !e.key.trim()) return;
                    const key = normalizeRuleKeyValue(e.key);
                    if (!key) return;
                    e.preventDefault();
                    e.stopPropagation();
                    // 重复键判定：不对就退回上次有效值
                    if (keyUsedByOthers(rows, index, key)) {
                        ki.value = r.lastGood;
                        r.value = r.lastGood;
                        update();
                        return;
                    }
                    ki.value = key;
                    r.value = key;
                    r.lastGood = key;
                    update();
                });
                inp = ki;
            } else if (f.ruleValueKind === "color" || f.ruleValueKind === "css") {
                const ti = document.createElement("input");
                ti.type = "text";
                ti.placeholder = f.ruleValueKind === "color" ? "颜色（留空跟随主题）" : "CSS 简写（如 8px 12px）";
                ti.value = r.value;
                ti.addEventListener("input", () => {
                    r.value = ti.value;
                    if (ruleValueValid(r.value, f, fieldOption)) r.lastGood = r.value.trim();
                    update();
                });
                ti.addEventListener("change", () => {
                    if (!ruleValueValid(ti.value, f, fieldOption)) {
                        ti.value = r.lastGood;
                        r.value = r.lastGood;
                    } else {
                        r.value = ti.value.trim();
                        r.lastGood = r.value;
                    }
                    update();
                });
                inp = ti;
            } else {
                const ni = document.createElement("input");
                ni.type = "number";
                const min = fieldOption?.min ?? f.min;
                const max = fieldOption?.max ?? f.max;
                ni.step = min !== null || max !== null ? "1" : "any";
                ni.placeholder = fieldOption?.unit ? `数值（${fieldOption.unit}）` : "数值";
                if (min !== null) ni.min = String(min);
                if (max !== null) ni.max = String(max);
                ni.value = r.value;
                ni.addEventListener("input", () => {
                    r.value = ni.value;
                    if (ruleValueValid(r.value, f, fieldOption)) r.lastGood = r.value.trim();
                    update();
                });
                ni.addEventListener("change", () => {
                    // 非法/越界/清空：退回上次有效值
                    if (!ruleValueValid(ni.value, f, fieldOption)) {
                        ni.value = r.lastGood;
                        r.value = r.lastGood;
                    } else {
                        r.value = ni.value.trim();
                        r.lastGood = r.value;
                    }
                    update();
                });
                inp = ni;
            }

            const del = document.createElement("button");
            del.type = "button";
            del.className = "s-rule-del";
            del.textContent = "✕";
            del.title = "删除这一条";
            del.addEventListener("click", () => {
                rows.splice(index, 1);
                render();
                update();
            });

            line.append(sel, inp, del);
            box.appendChild(line);
        });

        const addLine = document.createElement("div");
        addLine.className = "s-rule-foot";
        const add = document.createElement("button");
        add.type = "button";
        add.className = "s-rule-add";
        add.textContent = "＋ 添加规则";
        const unused = options.filter((o) => !rows.some((r) => r.key === o.value));
        if (unused.length === 0) {
            add.disabled = true;
            add.title = "所有对象都已有对应规则";
        }
        add.addEventListener("click", () => {
            const existingBlank = rows.findIndex((r) => !r.key);
            if (existingBlank >= 0) {
                const selects = box.querySelectorAll<HTMLSelectElement>(".s-rule-row select");
                selects[existingBlank]?.focus();
                return;
            }
            rows.push({ key: "", value: "", lastGood: "" });
            render();
            const selects = box.querySelectorAll<HTMLSelectElement>(".s-rule-row select");
            selects[selects.length - 1]?.focus();
        });
        addLine.appendChild(add);
        box.appendChild(addLine);
    };

    render();
    return box;
}
