/**
 * 缓存测试探针扩展（仅供 scripts/test/tool-cache-e2e.mjs 使用）
 *
 * 控制变量：
 *   [ADD_TOOL]     → 激活一个新工具 probe_add（纯新增，不改任何已有描述）
 *   [REWRITE_DESC] → 注册同名 probe_desc，只改它的 description（redefinition）
 */
function toolDef(name, description, defaultActive = true) {
    return {
        name,
        label: name,
        description,
        exposure: "direct",
        defaultActive,
        parameters: { type: "object", properties: {}, additionalProperties: false },
        async execute() {
            return { content: [{ type: "text", text: "ok" }], details: {} };
        },
    };
}

export default function probe(pi) {
    pi.registerTool(toolDef("probe_base", "probe base tool: always active"));
    pi.registerTool(toolDef("probe_desc", "probe desc tool: version 1"));
    pi.registerTool(toolDef("probe_add", "probe extra tool for cache test", false));

    pi.on("before_agent_start", (event) => {
        const prompt = typeof event?.prompt === "string" ? event.prompt : "";
        if (prompt.includes("[ADD_TOOL]")) {
            const active = pi.getActiveTools();
            if (!active.includes("probe_add")) pi.setActiveTools([...active, "probe_add"]);
        }
        if (prompt.includes("[REWRITE_DESC]")) {
            pi.registerTool(toolDef("probe_desc", "probe desc tool: version 2"));
            pi.setActiveTools(pi.getActiveTools());
        }
    });
}
