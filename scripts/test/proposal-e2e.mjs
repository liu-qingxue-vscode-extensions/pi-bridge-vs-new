#!/usr/bin/env node
/**
 * 提案端到端脚本（真实 pi + 本地模型，可复用）
 *
 * 流程：临时工作区 a.ts → 启动 pi --mode rpc --no-session 挂 dist/in-pi/index.mjs
 *      → 让模型用 vs_pause 包装 vs_propose_single → 断言 entry_appended(vs-proposal) 字段正确、
 *        包装工具 terminate 精确停止（无下一轮模型请求）、文件没有被自动写入。
 *
 * 用法：
 *   node scripts/test/proposal-e2e.mjs
 *   PI_E2E_PROVIDER=local-model PI_E2E_MODEL=local-model node scripts/test/proposal-e2e.mjs
 *
 * 本地模型不可达时自动跳过（exit 0）。运行前需先 npm run compile 生成 dist/in-pi。
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const extPath = path.join(root, "dist", "in-pi", "index.mjs");
const provider = process.env.PI_E2E_PROVIDER ?? "local-model";
const model = process.env.PI_E2E_MODEL ?? "local-model";
const TIMEOUT_MS = Number(process.env.PI_E2E_TIMEOUT_MS ?? 60000);

if (!fs.existsSync(extPath)) {
    console.error(`缺少 ${extPath}，请先运行 npm run compile`);
    process.exit(1);
}

function canConnect(host, port) {
    return new Promise((resolve) => {
        const s = net.connect(port, host);
        s.setTimeout(1500);
        s.once("connect", () => { s.destroy(); resolve(true); });
        s.once("error", () => { s.destroy(); resolve(false); });
        s.once("timeout", () => { s.destroy(); resolve(false); });
    });
}

function log(msg) {
    console.log(`[proposal-e2e] ${msg}`);
}

async function main() {
    if (provider === "local-model" && !(await canConnect("127.0.0.1", 8080))) {
        log("本地模型 127.0.0.1:8080 不可达，跳过");
        return;
    }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-proposal-e2e-"));
    const agentDir = path.join(tmp, "agent");
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(agentDir, { recursive: true });
    fs.mkdirSync(ws, { recursive: true });

    // 复用用户真实的 models/auth（只读软链），settings 用最小临时版本避免加载用户 packages/extensions
    const realAgent = process.env.PI_CODING_AGENT_DIR ?? path.join(os.homedir(), ".pi", "agent");
    fs.writeFileSync(
        path.join(agentDir, "settings.json"),
        JSON.stringify({ defaultProvider: provider, defaultModel: model, defaultThinkingLevel: "low" }),
        "utf8",
    );
    for (const f of ["models.json", "auth.json"]) {
        const src = path.join(realAgent, f);
        if (fs.existsSync(src)) fs.symlinkSync(src, path.join(agentDir, f));
    }

    const file = path.join(ws, "a.ts");
    const original = "line1\nline2\nline3\n";
    fs.writeFileSync(file, original, "utf8");

    const proc = spawn(
        "pi",
        [
            "--mode", "rpc",
            "--no-session",
            "--provider", provider,
            "--model", model,
            "-e", extPath,
        ],
        {
            cwd: ws,
            env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
            stdio: ["pipe", "pipe", "pipe"],
        },
    );

    let buf = "";
    let stderr = "";
    const events = [];
    let settled = false;
    let doneResolve;
    const done = new Promise((resolve) => { doneResolve = resolve; });

    const send = (obj) => {
        try { proc.stdin.write(JSON.stringify(obj) + "\n"); } catch { /* ignore */ }
    };

    proc.stderr.on("data", (d) => { stderr += d.toString(); });
    proc.stdout.on("data", (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line) continue;
            let ev;
            try { ev = JSON.parse(line); } catch { continue; }
            events.push(ev);
            if (process.env.PI_E2E_VERBOSE === "1") {
                const extra =
                    ev.type === "message_start" || ev.type === "message_end"
                        ? ` role=${ev.message?.role} stop=${ev.message?.stopReason ?? ""}`
                        : ev.type === "tool_execution_start" || ev.type === "tool_execution_end"
                          ? ` tool=${ev.toolName} call=${ev.toolCallId} parent=${ev.parentToolCallId ?? ""}`
                          : ev.type === "response"
                            ? ` ${ev.command}:${ev.success}`
                            : "";
                console.log(`[ev] ${ev.type}${extra}`);
            }
            if (ev.type === "response" && ev.command === "get_state" && ev.success) {
                send({
                    id: "prompt-1",
                    type: "prompt",
                    message:
                        "请用 vs_pause 包装调用 vs_propose_single 提交一个提案：参数 tool 为 \"vs_propose_single\"，" +
                        "args 为 {\"file\":\"a.ts\",\"startLine\":2,\"endLine\":2," +
                        "\"newText\":\"LINE_TWO\",\"explanation\":\"测试提案\"}。" +
                        "只调用 vs_pause 一次，本轮不要调用其他工具，不要改文件。",
                });
            }
            if (ev.type === "agent_settled" && !settled) {
                settled = true;
                doneResolve("settled");
            }
        }
    });
    proc.on("exit", (code) => { if (!settled) doneResolve(`exit ${code}`); });

    const timer = setTimeout(() => doneResolve("timeout"), TIMEOUT_MS);
    send({ id: "state-1", type: "get_state" });
    const why = await done;
    clearTimeout(timer);
    try { proc.kill("SIGKILL"); } catch { /* ignore */ }

    const failures = [];
    const assert = (cond, msg) => {
        if (!cond) failures.push(msg);
    };

    const proposalEvent = events.find(
        (e) => e.type === "entry_appended" && e.entry?.type === "custom" && e.entry?.customType === "vs-proposal",
    );
    const payload = proposalEvent?.entry?.data;
    assert(why === "settled", `等待 agent_settled 失败: ${why}`);
    assert(!!proposalEvent, "没有收到 entry_appended(vs-proposal)");
    if (payload) {
        assert(payload.file === "a.ts", `file 不对: ${payload.file}`);
        assert(payload.startLine === 2 && payload.endLine === 2, `行范围不对: ${payload.startLine}-${payload.endLine}`);
        assert(payload.oldText === "line2", `oldText 不对: ${payload.oldText}`);
        assert(payload.newText === "LINE_TWO", `newText 不对: ${payload.newText}`);
        assert(payload.explanation === "测试提案", `explanation 不对: ${payload.explanation}`);
        assert(typeof payload.baseHash === "string" && payload.baseHash.length === 64, "baseHash 缺失/长度不对");
    }
    const innerEnd = events.find((e) => e.type === "tool_execution_end" && e.toolName === "vs_propose_single");
    assert(!!innerEnd && innerEnd.isError === false, "嵌套 vs_propose_single 未成功执行");
    const pauseEnd = events.find((e) => e.type === "tool_execution_end" && e.toolName === "vs_pause");
    assert(!!pauseEnd && pauseEnd.isError === false, "外层 vs_pause 未成功执行");
    const settledEvent = events.find((e) => e.type === "agent_settled");
    assert(settledEvent?.aborted !== true, `terminate 应自然结束而不是 abort: ${settledEvent?.aborted}`);
    const assistantStarts = events.filter((e) => e.type === "message_start" && e.message?.role === "assistant");
    assert(assistantStarts.length === 1, `vs_pause 后不应再开下一轮 assistant 消息: ${assistantStarts.length}`);
    assert(fs.readFileSync(file, "utf8") === original, "提案未接受前不应修改文件");

    const messageStarts = events
        .filter((e) => e.type === "message_start" && e.message?.role === "assistant")
        .length;
    const messageEnds = events
        .filter((e) => e.type === "message_end" && e.message?.role === "assistant")
        .map((e) => ({
            stopReason: e.message?.stopReason,
            contentType: Array.isArray(e.message?.content) ? e.message.content.map((c) => c.type) : typeof e.message?.content,
        }));
    log(`assistant message_start=${messageStarts} message_end=${JSON.stringify(messageEnds)}`);

    if (failures.length) {
        console.error(`[proposal-e2e] 失败 ${failures.length} 项:`);
        for (const f of failures) console.error(`  - ${f}`);
        if (stderr.trim()) console.error(`--- pi stderr ---\n${stderr.slice(-1200)}`);
    } else {
        log(`通过: proposal=${payload?.proposalId} ${payload?.file}:${payload?.startLine}-${payload?.endLine}`);
    }

    fs.rmSync(tmp, { recursive: true, force: true });
    if (failures.length) process.exitCode = 1;
}

main().catch((err) => {
    console.error("[proposal-e2e] 异常:", err);
    process.exitCode = 1;
});
