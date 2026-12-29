/**
 * translate.ts - 思考过程翻译接口客户端（无缓存、无落盘）
 *
 * 协议：POST endpoint，JSON `{ text }` → JSON `{ text }`。
 * 接口地址来自设置 pi-bridge.translate.endpoint，每次请求现读。
 */

/** 请求翻译一段文本 */
export async function requestTranslation(endpoint: string, text: string): Promise<string> {
    const url = endpoint.trim();
    if (!url) throw new Error("未配置翻译接口地址");
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new Error("翻译接口地址不是有效 URL");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("翻译接口地址只支持 http / https");
    }
    const res = await fetch(parsed.toString(), {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`翻译接口返回 HTTP ${res.status}`);
    let raw: unknown;
    try {
        raw = await res.json();
    } catch {
        throw new Error("翻译接口响应不是有效 JSON");
    }
    if (!raw || typeof raw !== "object" || !("text" in raw) || typeof raw.text !== "string") {
        throw new Error("翻译接口响应缺少 text 字符串");
    }
    return raw.text;
}
