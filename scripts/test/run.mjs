/**
 * 单元测试跑手
 *
 * 步骤: esbuild 打包 scripts/test/*.test.ts → dist/test/*.mjs → node --test
 *
 * [为什么要打包?]
 *   1. 源码是 TS 且 import 带 .js 后缀 —— Node 不能直接跑
 *   2. 后端逻辑里有些 import "vscode" —— 这里用 alias 换成 vscode-stub.ts
 *
 * 用法:
 *   node scripts/test/run.mjs            # 跑全部
 *   node scripts/test/run.mjs chat       # 只跑文件名含 "chat" 的
 */
import esbuild from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const testDir = path.join(root, "scripts", "test");
const outDir = path.join(root, "dist", "test");

const filters = process.argv.slice(2);
const all = readdirSync(testDir).filter((f) => f.endsWith(".test.ts")).sort();
const entries = all
    .filter((f) => filters.length === 0 || filters.some((x) => f.includes(x)))
    .map((f) => path.join(testDir, f));

if (entries.length === 0) {
    console.error("没有匹配的 *.test.ts");
    process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await esbuild.build({
    entryPoints: entries,
    outdir: outDir,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    alias: { vscode: path.join(testDir, "vscode-stub.ts") },
    outExtension: { ".js": ".mjs" },
    logLevel: "warning",
});

const files = readdirSync(outDir)
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => path.join(outDir, f));

try {
    execFileSync(process.execPath, ["--test", ...files], { cwd: root, stdio: "inherit" });
} catch {
    process.exit(1);
}
