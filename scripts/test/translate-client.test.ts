/** 翻译接口客户端：POST {text} → 返回 {text}，且错误能明确抛出 */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { requestTranslation } from "../../src/bridge/translate.js";

function startServer(
    handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            let raw = "";
            req.on("data", (c) => (raw += c));
            req.on("end", () => handler(req, raw, res));
        });
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            assert.ok(addr && typeof addr === "object");
            resolve({
                url: `http://127.0.0.1:${addr.port}`,
                close: () => new Promise<void>((r) => server.close(() => r())),
            });
        });
    });
}

test("requestTranslation: 发送 {text} 并解析 {text}", async () => {
    let seenMethod = "";
    let seenBody = "";
    const s = await startServer((req, body, res) => {
        seenMethod = req.method ?? "";
        seenBody = body;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ text: "A" }));
    });
    try {
        const out = await requestTranslation(s.url, "原始思考");
        assert.equal(out, "A");
        assert.equal(seenMethod, "POST");
        assert.deepEqual(JSON.parse(seenBody), { text: "原始思考" });
    } finally {
        await s.close();
    }
});

test("requestTranslation: 非 2xx / 缺 text / 地址非法均抛错", async () => {
    const errS = await startServer((_req, _body, res) => {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ text: "x" }));
    });
    try {
        await assert.rejects(() => requestTranslation(errS.url, "x"), /HTTP 500/);
    } finally {
        await errS.close();
    }
    const badS = await startServer((_req, _body, res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ nope: 1 }));
    });
    try {
        await assert.rejects(() => requestTranslation(badS.url, "x"), /缺少 text/);
    } finally {
        await badS.close();
    }
    await assert.rejects(() => requestTranslation("", "x"), /未配置/);
    await assert.rejects(() => requestTranslation("ftp://127.0.0.1:1", "x"), /http/);
});
