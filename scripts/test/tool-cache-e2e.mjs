#!/usr/bin/env node
/**
 * 工具变更对 prompt cache 的影响实测（本地模型）
 *
 * 对比四组：
 *   A stable       工具集从头到尾不变（基线）
 *   B add          中途纯新增一个工具（不改已有工具描述）
 *   C rewrite      中途新增工具 + 重写已有工具的描述（模拟 pi-tool-search 重写 tool_search 描述）
 *   D tool_search  真实 pi-tool-search 插件：中途调用 tool_search 解锁 vs_propose_single
 *
 * 读取每轮 assistant 的 usage：input / cacheRead / cacheWrite / totalTokens
 *
 * 用法（本地模型不可达自动跳过）：
 *   node scripts/test/tool-cache-e2e.mjs
 *   PI_E2E_PROVIDER=local-model PI_E2E_MODEL=local-model node scripts/test/tool-cache-e2e.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const provider = process.env.PI_E2E_PROVIDER ?? "local-model";
const model = process.env.PI_E2E_MODEL ?? "local-model";
const TURN_TIMEOUT_MS = Number(process.env.PI_E2E_TIMEOUT_MS ?? 60000);
const probeExt = path.join(root, "scripts", "test", "fixtures", "tool-cache-probe.mjs");
const proposalExt = path.join(root, "dist", "in-pi", "index.mjs");

function canConnect(host, port) {
    return new Promise((resolve) => {
        const s = net.connect(port, host);
        s.setTimeout(1500);
        s.once("connect", () => { s.destroy(); resolve(true); });
        s.once("error", () => { s.destroy(); resolve(false); });
        s.once("timeout", () => { s.destroy(); resolve(false); });
    });
}

function mkTempAgent(settings, linkNpm = false) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-cache-e2e-"));
    const agentDir = path.join(tmp, "agent");
    const ws = path.join(tmp, "ws");
    fs.mkdirSync(agentDir, { recursive: true });
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify(settings, null, 2), "utf8");
    const realAgent = process.env.PI_CODING_AGENT_DIR ?? path.join(os.homedir(), ".pi", "agent");
    for (const f of ["models.json", "auth.json"]) {
        const src = path.join(realAgent, f);
        if (fs.existsSync(src)) fs.symlinkSync(src, path.join(agentDir, f));
    }
    if (linkNpm) {
        const src = path.join(realAgent, "npm");
        if (fs.existsSync(src)) fs.symlinkSync(src, path.join(agentDir, "npm"));
    }
    return { tmp, agentDir, ws };
}

async function startPi({ agentDir, ws, extensions }) {
    const args = ["--mode", "rpc", "--no-session", "--provider", provider, "--model", model];
    for (const ext of extensions) args.push("-e", ext);
    const proc = spawn("pi", args, {
        cwd: ws,
        env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
        stdio: ["pipe", "pipe", "pipe"],
    });
    let buf = "";
    let stderr = "";
    const events = [];
    const waiters = [];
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
            const idx = events.length - 1;
            for (const w of [...waiters]) {
                if (idx >= w.from && w.match(ev)) {
                    waiters.splice(waiters.indexOf(w), 1);
                    clearTimeout(w.timer);
                    w.resolve(ev);
                }
            }
        }
    });
    proc.once("exit", () => {
        for (const w of waiters.splice(0)) {
            clearTimeout(w.timer);
            w.resolve(null);
        }
    });
    const send = (obj) => {
        try { proc.stdin.write(JSON.stringify(obj) + "\n"); } catch { /* ignore */ }
    };
    const waitEvent = (match, timeout = TURN_TIMEOUT_MS, from = 0) =>
        new Promise((resolve) => {
            const hit = events.slice(from).find(match);
            if (hit) return resolve(hit);
            const w = { match, from, resolve, timer: setTimeout(() => {
                const idx = waiters.indexOf(w);
                if (idx >= 0) waiters.splice(idx, 1);
                resolve(null);
            }, timeout) };
            waiters.push(w);
        });
    send({ id: "state-1", type: "get_state" });
    const ready = await waitEvent((e) => e.type === "response" && e.command === "get_state" && e.success, 20000, 0);
    if (!ready) throw new Error(`pi 启动握手失败: ${stderr.slice(-500)}`);

    const prompt = async (text) => {
        const start = events.length;
        send({ id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, type: "prompt", message: text });
        const settled = await waitEvent((e) => e.type === "agent_settled", TURN_TIMEOUT_MS, start);
        if (!settled) throw new Error(`等待 agent_settled 超时: ${stderr.slice(-500)}`);
        const slice = events.slice(start);
        const usages = [];
        const toolEnds = [];
        for (const ev of slice) {
            if (ev.type === "message_end" && ev.message?.role === "assistant") {
                const u = ev.message.usage ?? {};
                usages.push({
                    input: u.input ?? 0,
                    cacheRead: u.cacheRead ?? 0,
                    cacheWrite: u.cacheWrite ?? 0,
                    output: u.output ?? 0,
                    totalTokens: u.totalTokens ?? 0,
                    stopReason: ev.message.stopReason ?? "",
                });
            }
            if (ev.type === "tool_execution_end") {
                toolEnds.push({ tool: ev.toolName, isError: ev.isError === true });
            }
        }
        return { usages, toolEnds };
    };
    const stop = async () => {
        try { proc.kill("SIGKILL"); } catch { /* ignore */ }
    };
    return { prompt, stop, stderr: () => stderr };
}

function fmtUsage(usages) {
    return usages.map((u) =>
        `in=${u.input} cacheRead=${u.cacheRead} cacheWrite=${u.cacheWrite} out=${u.output} total=${u.totalTokens} stop=${u.stopReason}`,
    );
}

async function runScenario(name, promptTexts, makeSettings, linkNpm) {
    const { tmp, agentDir, ws } = mkTempAgent(makeSettings(), linkNpm);
    const extensions = name === "D tool_search" ? [proposalExt] : [probeExt];
    const pi = await startPi({ agentDir, ws, extensions });
    const rows = [];
    let toolInfo = [];
    try {
        for (let i = 0; i < promptTexts.length; i++) {
            const r = await pi.prompt(promptTexts[i]);
            rows.push({ turn: i + 1, prompt: promptTexts[i].slice(0, 36), usages: r.usages });
            if (r.toolEnds.length) toolInfo.push({ turn: i + 1, toolEnds: r.toolEnds });
        }
    } finally {
        await pi.stop();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    console.log(`\n=== ${name} ===`);
    for (const r of rows) {
        const lines = fmtUsage(r.usages);
        console.log(`turn ${r.turn} (${r.prompt})`);
        if (lines.length === 0) console.log("  (无 assistant usage)");
        for (const l of lines) console.log(`  ${l}`);
    }
    if (toolInfo.length) console.log("tools:", JSON.stringify(toolInfo));
    return rows;
}

async function main() {
    if (provider === "local-model" && !(await canConnect("127.0.0.1", 8080))) {
        console.log("[tool-cache-e2e] 本地模型 127.0.0.1:8080 不可达，跳过");
        return;
    }

    const baseSettings = () => ({
        defaultProvider: provider,
        defaultModel: model,
        defaultThinkingLevel: "off",
        compaction: { enabled: false },
    });
    const stablePrompts = ["只回复两个字：你好", "再回复一次：你好", "继续只回复：你好"];

    const stable = await runScenario("A stable", stablePrompts, baseSettings, false);
    const add = await runScenario(
        "B add tool",
        [
            "只回复两个字：你好",
            "再回复一次：你好",
            "[ADD_TOOL] 只回复：你好",
            "再回复一次：你好",
            "继续只回复：你好",
        ],
        baseSettings,
        false,
    );
    const rewrite = await runScenario(
        "C add + rewrite desc",
        [
            "只回复两个字：你好",
            "再回复一次：你好",
            "[ADD_TOOL] [REWRITE_DESC] 只回复：你好",
            "再回复一次：你好",
            "继续只回复：你好",
        ],
        baseSettings,
        false,
    );

    if (!fs.existsSync(proposalExt)) {
        console.log("\n[skip] dist/in-pi/index.mjs 不存在，跳过 D 真实 pi-tool-search 场景");
    } else {
        await runScenario(
            "D tool_search",
            [
                "只回复两个字：你好",
                "再回复一次：你好",
                '请只调用 tool_search 工具一次，参数为 {"names":["vs_propose_single"]}，不要调用其他工具，不要输出其他内容。',
                "只回复两个字：你好",
            ],
            () => ({
                ...baseSettings(),
                defaultTools: ["+tool_search"],
                packages: ["npm:pi-tool-search"],
                toolSearch: { alwaysEnabled: [], showToolSearchFooterStatus: false },
            }),
            true,
        );
    }

    // 基线 sanity：本地模型缓存应该生效（第 2/3 轮 cacheRead > 0）
    const cacheWorks = stable.slice(1).some((r) => r.usages.some((u) => u.cacheRead > 0));
    console.log(`\n[summary] 基线缓存生效=${cacheWorks}`);
    if (!cacheWorks) {
        console.log("[warn] 本地模型基线未出现 cacheRead > 0，后续对比可能不可靠");
    }
}

main().catch((err) => {
    console.error("[tool-cache-e2e] 异常:", err);
    process.exitCode = 1;
});
