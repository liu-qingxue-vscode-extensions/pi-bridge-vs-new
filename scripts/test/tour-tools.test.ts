/**
 * in-pi 剧本工具：create/edit 的 play 参数；vs_tour_play 已删除
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { registerTourTools } from "../../src/in-pi/tour-tools.js";
import { TOUR_PLAY_ENTRY_CUSTOM_TYPE } from "../../src/bridge/tour/index.js";

interface FakeTool {
    name: string;
    description?: string;
    parameters?: unknown;
    execute: (
        callId: string,
        params: unknown,
        signal: unknown,
        onUpdate: unknown,
        ctx: unknown,
    ) => Promise<{ content: { type: string; text?: string }[]; details: unknown; isError?: boolean }>;
}

function setup(): { tools: Map<string, FakeTool>; entries: { customType: string; data: unknown }[]; repo: string; cleanup: () => void } {
    const base = mkdtempSync(join(tmpdir(), "pi-tour-tools-test-"));
    const repo = join(base, "repo");
    mkdirSync(join(repo, "src"), { recursive: true });
    process.env.PI_CODING_AGENT_DIR = join(base, "agent");
    const git = (args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    git(["init"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
    writeFileSync(join(repo, "src", "a.ts"), "line1\nline2\n", "utf8");
    git(["add", "."]);
    git(["commit", "-m", "init"]);
    const tools = new Map<string, FakeTool>();
    const entries: { customType: string; data: unknown }[] = [];
    const pi = {
        registerTool(tool: FakeTool) {
            tools.set(tool.name, tool);
        },
        appendEntry(customType: string, data: unknown) {
            entries.push({ customType, data });
        },
    };
    registerTourTools(pi as never);
    return {
        tools,
        entries,
        repo,
        cleanup: () => rmSync(base, { recursive: true, force: true }),
    };
}

test("tour 工具列表：存在 create/edit/delete，已移除 vs_tour_play", () => {
    const { tools, cleanup } = setup();
    try {
        assert.ok(tools.has("vs_tour_create"));
        assert.ok(tools.has("vs_tour_edit"));
        assert.ok(tools.has("vs_tour_delete"));
        assert.equal(tools.has("vs_tour_play"), false);
    } finally {
        cleanup();
    }
});

test("vs_tour_create / vs_tour_edit: play 默认 false 不触发播放，true 追加播放条目", async () => {
    const { tools, entries, repo, cleanup } = setup();
    try {
        const create = tools.get("vs_tour_create");
        const edit = tools.get("vs_tour_edit");
        assert.ok(create && edit);
        const params = create.parameters as { properties?: Record<string, unknown> };
        assert.ok(params.properties?.play, "create 应有 play 参数");
        const editParams = edit.parameters as { properties?: Record<string, unknown> };
        assert.ok(editParams.properties?.play, "edit 应有 play 参数");

        const created = await create.execute(
            "c1",
            { title: "T", steps: [{ file: "src/a.ts", line: 1, note: "n" }] },
            undefined,
            undefined,
            { cwd: repo },
        );
        assert.notEqual(created.isError, true);
        assert.equal(entries.length, 0, "默认 play=false 不应播放");
        const id = String((created.details as { id?: string }).id ?? "");
        assert.ok(id);

        const edited = await edit.execute(
            "e1",
            { tour: id, edits: [{ op: "set_title", title: "T2" }], play: true },
            undefined,
            undefined,
            { cwd: repo },
        );
        assert.notEqual(edited.isError, true);
        const editDetails = edited.details as { id?: string; title?: string; steps?: unknown[] };
        assert.equal(editDetails.id, id);
        assert.equal(editDetails.title, "T2");
        assert.ok(Array.isArray(editDetails.steps) && editDetails.steps.length === 1, "edit details 应带 outline steps");
        assert.equal(entries.length, 1);
        assert.equal(entries[0].customType, TOUR_PLAY_ENTRY_CUSTOM_TYPE);
        assert.deepEqual(entries[0].data, { tourId: id });

        const createdPlay = await create.execute(
            "c2",
            { title: "T3", steps: [{ file: "src/a.ts", line: 2, note: "n" }], play: true },
            undefined,
            undefined,
            { cwd: repo },
        );
        assert.notEqual(createdPlay.isError, true);
        assert.equal(entries.length, 2);
        assert.equal(entries[1].customType, TOUR_PLAY_ENTRY_CUSTOM_TYPE);
    } finally {
        cleanup();
    }
});
