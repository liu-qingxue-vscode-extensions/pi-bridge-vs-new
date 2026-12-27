/**
 * grep → VS Code「在文件中查找」范围映射（纯函数）
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildGrepFindInFilesArgs } from "../../src/view/chat/grep-search.js";

const FOLDER = { root: "/ws", name: "ws", multiRoot: false, folderNameUnique: true };
const req = (over: Partial<Parameters<typeof buildGrepFindInFilesArgs>[0]> = {}) => ({
    pattern: "foo+bar",
    path: "src",
    glob: "",
    ignoreCase: false,
    literal: false,
    cwd: "/ws",
    ...over,
});

test("buildGrepFindInFilesArgs: 目录/单文件 + glob + 否定 glob", () => {
    const dir = buildGrepFindInFilesArgs(req(), "/ws/src", false, FOLDER);
    assert.equal(dir.filesToInclude, "./src/**");
    assert.equal(dir.filesToExclude, "");
    assert.equal(dir.query, "foo+bar");
    assert.equal(dir.isRegex, true);
    assert.equal(dir.isCaseSensitive, false);
    assert.equal(dir.triggerSearch, true);
    assert.equal(dir.useExcludeSettingsAndIgnoreFiles, true);

    const globNoSlash = buildGrepFindInFilesArgs(req({ glob: "*.ts" }), "/ws/src", false, FOLDER);
    assert.equal(globNoSlash.filesToInclude, "./src/**/*.ts");

    const globWithSlash = buildGrepFindInFilesArgs(req({ glob: "lib/**/*.ts" }), "/ws/src", false, FOLDER);
    assert.equal(globWithSlash.filesToInclude, "./src/lib/**/*.ts");

    const neg = buildGrepFindInFilesArgs(req({ glob: "!*.test.ts" }), "/ws/src", false, FOLDER);
    assert.equal(neg.filesToInclude, "./src/**");
    assert.equal(neg.filesToExclude, "./src/**/*.test.ts");

    const file = buildGrepFindInFilesArgs(req({ path: "src/a.ts" }), "/ws/src/a.ts", true, FOLDER);
    assert.equal(file.filesToInclude, "./src/a.ts");

    const root = buildGrepFindInFilesArgs(req({ path: "." }), "/ws", false, FOLDER);
    assert.equal(root.filesToInclude, "");
});

test("buildGrepFindInFilesArgs: literal/ignoreCase + 多根工作区 + 特殊字符转义", () => {
    const lit = buildGrepFindInFilesArgs(req({ literal: true, ignoreCase: true }), "/ws/src", false, FOLDER);
    assert.equal(lit.isRegex, false);
    assert.equal(lit.isCaseSensitive, false);

    const multi = { root: "/ws/packages/a", name: "a", multiRoot: true, folderNameUnique: true };
    const m = buildGrepFindInFilesArgs(req({ path: "src", cwd: "/ws/packages/a" }), "/ws/packages/a/src", false, multi);
    assert.equal(m.filesToInclude, "./a/src/**");

    const dup = { root: "/ws/packages/a", name: "a", multiRoot: true, folderNameUnique: false };
    const d = buildGrepFindInFilesArgs(req({ path: "src", cwd: "/ws/packages/a" }), "/ws/packages/a/src", false, dup);
    assert.equal(d.filesToInclude, "/ws/packages/a/src/**");

    const special = { root: "/ws", name: "ws", multiRoot: false, folderNameUnique: true };
    const e = buildGrepFindInFilesArgs(req({ path: "pages/[id]" }), "/ws/pages/[id]", false, special);
    assert.equal(e.filesToInclude, "./pages/[[]id[]]/**");
});
