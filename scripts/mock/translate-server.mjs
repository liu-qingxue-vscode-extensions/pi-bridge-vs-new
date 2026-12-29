#!/usr/bin/env node
/**
 * 本地模拟翻译接口（供 pi-bridge 思考过程翻译联调）
 *
 * 用法：
 *   node scripts/mock/translate-server.mjs [端口] [--delay-per-char 10]
 *   node scripts/mock/translate-server.mjs --port 8787 --host 127.0.0.1 --delay-per-char 20
 *
 * 协议：
 *   POST 任意路径，JSON 请求体 { text: string }
 *   响应延迟 = 输入字符数 × delayPerChar（默认每字符 10ms，便于观察“翻译中”转圈）
 *   JSON { text }：输入多少字符就返回多少字符的示例 token（ABAB...）
 */
import http from "node:http";

function parseArgs(argv) {
    let port = Number(process.env.PORT || 8787);
    let host = process.env.HOST || "127.0.0.1";
    let delayPerChar = Number(process.env.DELAY_PER_CHAR ?? 10);
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--port" || a === "-p") {
            port = Number(argv[++i]);
        } else if (a === "--host") {
            host = argv[++i] || host;
        } else if (a === "--delay-per-char" || a === "-d") {
            delayPerChar = Number(argv[++i]);
        } else if (/^\d+$/.test(a)) {
            port = Number(a);
        }
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        console.error(`无效端口: ${port}`);
        process.exit(1);
    }
    if (!Number.isFinite(delayPerChar) || delayPerChar < 0) {
        console.error(`无效每字符延迟: ${delayPerChar}`);
        process.exit(1);
    }
    return { port, host, delayPerChar };
}

const { port, host, delayPerChar } = parseArgs(process.argv.slice(2));
let seq = 0;

const server = http.createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    res.setHeader("access-control-allow-headers", "content-type, accept");
    if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
    }
    if (req.method !== "POST") {
        res.writeHead(405, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "请使用 POST，JSON 请求体 { text }" }));
        return;
    }
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
        raw += chunk;
    });
    req.on("end", () => {
        let text = "";
        try {
            const body = JSON.parse(raw || "{}");
            if (body && typeof body === "object" && typeof body.text === "string") text = body.text;
        } catch {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: "请求体不是有效 JSON" }));
            return;
        }
        if (!text) {
            res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: "缺少字符串字段 text" }));
            return;
        }
        seq++;
        // 收到多少字/字符就返回多少个示例 token（按字符交替 A/B）
        const len = Array.from(text).length;
        const sample = Array.from({ length: len }, (_, i) => (i % 2 === 0 ? "A" : "B")).join("");
        const delayMs = Math.round(len * delayPerChar);
        console.log(`[translate-mock] #${seq} in=${len} chars → out=${sample.length} chars（延迟 ${delayMs}ms = ${len}×${delayPerChar}）`);
        setTimeout(() => {
            if (res.writableEnded) return;
            res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ text: sample }));
        }, delayMs);
    });
});

server.listen(port, host, () => {
    console.log(`翻译模拟接口已启动: http://${host}:${port}（每字符延迟 ${delayPerChar}ms）`);
    console.log("把 pi-bridge.translate.endpoint 填成上面的地址，并在设置里开启思考过程翻译。");
});
server.on("error", (err) => {
    console.error(`启动失败: ${err.message}`);
    process.exit(1);
});
