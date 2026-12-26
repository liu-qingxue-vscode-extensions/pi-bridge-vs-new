/**
 * 估算缓存 SQLite 层测试：
 *   · CRUD / 指纹未命中 / pruneMissing 级联删除
 *   · 旧版 meta.version 迁移到 schema_version + estimate_version（口径一致保留缓存）
 *   · schema/估算口径变化时的清理策略
 *   · 损坏库自动隔离重建
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { EstimateStore } from "../../src/bridge/estimate/store.js";
import { openEstimateStore } from "../../src/bridge/estimate/open.js";
import { ESTIMATE_VERSION, SCHEMA_VERSION } from "../../src/bridge/estimate/schema.js";
import { hashText } from "../../src/bridge/token-estimate.js";

function makeTmp(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), "pi-est-store-"));
}

function metaMap(dbPath: string): Record<string, string> {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
        const rows = db.prepare("SELECT key, value FROM meta").all() as Array<{ key: string; value: string }>;
        return Object.fromEntries(rows.map((r) => [r.key, r.value]));
    } finally {
        db.close();
    }
}

test("EstimateStore: 写入/命中/指纹不符当未命中/刷新清理级联删块", () => {
    const tmp = makeTmp();
    const dbPath = path.join(tmp, "cache.sqlite");
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    const store = new EstimateStore(dbPath);
    try {
        const hash = hashText("你好");
        store.putMany(sessionFile, [
            { entryId: "e1", blockKey: "bubble", contentHash: hash, counts: { input: 2, output: 0, thinking: 0 } },
        ]);
        assert.deepEqual(store.get(sessionFile, "e1", "bubble", hash), { input: 2, output: 0, thinking: 0 });
        assert.equal(store.get(sessionFile, "e1", "bubble", "other-hash"), null);
        assert.equal(store.countEntries(), 1);
        fs.rmSync(sessionFile);
        assert.equal(store.pruneMissing(), 1);
        assert.equal(store.countEntries(), 0);
    } finally {
        store.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

function createLegacyDb(dbPath: string, version: string, sessionPath: string): void {
    const db = new DatabaseSync(dbPath);
    db.exec(`
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE sessions (path TEXT PRIMARY KEY, updated_at INTEGER NOT NULL);
        CREATE TABLE block_estimates (
            session_path TEXT NOT NULL,
            entry_id TEXT NOT NULL,
            block_key TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            input_tokens INTEGER NOT NULL,
            output_tokens INTEGER NOT NULL,
            thinking_tokens INTEGER NOT NULL,
            PRIMARY KEY (session_path, entry_id, block_key),
            FOREIGN KEY (session_path) REFERENCES sessions(path) ON DELETE CASCADE
        );
    `);
    db.prepare("INSERT INTO meta(key, value) VALUES('version', ?)").run(version);
    db.prepare("INSERT INTO sessions(path, updated_at) VALUES(?, 1)").run(sessionPath);
    const hash = hashText("你好");
    db.prepare(
        "INSERT INTO block_estimates(session_path, entry_id, block_key, content_hash, input_tokens, output_tokens, thinking_tokens) " +
            "VALUES(?, 'e1', 'bubble', ?, 2, 0, 0)",
    ).run(sessionPath, hash);
    db.close();
}

test("旧库迁移：曾只有 meta.version，口径一致时保留缓存并写新 meta", () => {
    const tmp = makeTmp();
    const dbPath = path.join(tmp, "cache.sqlite");
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    createLegacyDb(dbPath, String(ESTIMATE_VERSION), sessionFile);
    const store = new EstimateStore(dbPath);
    try {
        assert.deepEqual(store.get(sessionFile, "e1", "bubble", hashText("你好")), {
            input: 2,
            output: 0,
            thinking: 0,
        });
        assert.equal(store.countEntries(), 1);
    } finally {
        store.close();
        const meta = metaMap(dbPath);
        assert.equal(meta.schema_version, String(SCHEMA_VERSION));
        assert.equal(meta.estimate_version, String(ESTIMATE_VERSION));
        assert.equal("version" in meta, false);
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("旧库迁移：口径版本不一致时清掉派生数据", () => {
    const tmp = makeTmp();
    const dbPath = path.join(tmp, "cache.sqlite");
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    createLegacyDb(dbPath, "0", sessionFile);
    const store = new EstimateStore(dbPath);
    try {
        assert.equal(store.countEntries(), 0);
    } finally {
        store.close();
        const meta = metaMap(dbPath);
        assert.equal(meta.schema_version, String(SCHEMA_VERSION));
        assert.equal(meta.estimate_version, String(ESTIMATE_VERSION));
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("新 schema：只改估算口径时清派生行，不改 schema_version", () => {
    const tmp = makeTmp();
    const dbPath = path.join(tmp, "cache.sqlite");
    const sessionFile = path.join(tmp, "session.jsonl");
    fs.writeFileSync(sessionFile, "{}\n");
    const first = new EstimateStore(dbPath);
    const hash = hashText("你好");
    first.putMany(sessionFile, [
        { entryId: "e1", blockKey: "bubble", contentHash: hash, counts: { input: 2, output: 0, thinking: 0 } },
    ]);
    first.close();

    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE meta SET value = '999' WHERE key = 'estimate_version'").run();
    db.close();

    const reopened = new EstimateStore(dbPath);
    try {
        assert.equal(reopened.countEntries(), 0);
    } finally {
        reopened.close();
        const meta = metaMap(dbPath);
        assert.equal(meta.schema_version, String(SCHEMA_VERSION));
        assert.equal(meta.estimate_version, String(ESTIMATE_VERSION));
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test("损坏的缓存库：openEstimateStore 隔离备份并重建可用库", () => {
    const tmp = makeTmp();
    const dbPath = path.join(tmp, "cache.sqlite");
    fs.writeFileSync(dbPath, "this is not a sqlite database", "utf8");
    const opened = openEstimateStore(dbPath);
    try {
        assert.ok(opened.recoveredFrom, "应记录隔离后的旧库路径");
        assert.equal(fs.existsSync(opened.recoveredFrom), true);
        assert.equal(fs.existsSync(dbPath), true);
        const sessionFile = path.join(tmp, "session.jsonl");
        fs.writeFileSync(sessionFile, "{}\n");
        const hash = hashText("恢复后");
        opened.store.putMany(sessionFile, [
            { entryId: "e1", blockKey: "bubble", contentHash: hash, counts: { input: 3, output: 0, thinking: 0 } },
        ]);
        assert.deepEqual(opened.store.get(sessionFile, "e1", "bubble", hash), {
            input: 3,
            output: 0,
            thinking: 0,
        });
    } finally {
        opened.store.close();
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});
