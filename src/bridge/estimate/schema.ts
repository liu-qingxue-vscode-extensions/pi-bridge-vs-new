/**
 * estimate/schema - SQLite 表结构与版本迁移
 *
 * 版本拆成两个独立概念：
 *   · SCHEMA_VERSION   表结构版本，变了就重建表
 *   · ESTIMATE_VERSION 估算口径版本，变了只清派生行（blocks/sessions）
 *
 * 旧库只有 meta.version（把 schema 与估算口径混在一起）；
 * 首次打开会自动迁移到 schema_version / estimate_version，口径一致时保留旧缓存。
 */
import type { DatabaseSync } from "node:sqlite";

export const SCHEMA_VERSION = 1;
/** 估算规则版本：改估算口径时 +1，旧块估算自动作废 */
export const ESTIMATE_VERSION = 1;

const SCHEMA_SQL = `
    CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
        path TEXT PRIMARY KEY,
        updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS block_estimates (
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
`;

const META_SCHEMA_VERSION = "schema_version";
const META_ESTIMATE_VERSION = "estimate_version";
const META_LEGACY_VERSION = "version";

export function configureDatabase(db: DatabaseSync): void {
    // WAL：读写并发；busy_timeout：多窗口同时打开缓存时不立刻抛 SQLITE_BUSY
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA busy_timeout = 5000;");
}

function readMeta(db: DatabaseSync, key: string): string | null {
    const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as
        | { value?: unknown }
        | undefined;
    return row && typeof row.value === "string" ? row.value : null;
}

function writeMeta(db: DatabaseSync, key: string, value: string): void {
    db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)").run(key, value);
}

function clearDerivedData(db: DatabaseSync): void {
    db.exec("DELETE FROM block_estimates; DELETE FROM sessions;");
}

/** 事务包装：失败回滚后继续抛出原始错误 */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
    db.exec("BEGIN;");
    try {
        const result = fn();
        db.exec("COMMIT;");
        return result;
    } catch (err) {
        try {
            db.exec("ROLLBACK;");
        } catch {
            /* ignore rollback error */
        }
        throw err;
    }
}

/** 建表 + 版本迁移（单个事务内完成；派生缓存，迁移失败可由上层重建） */
export function ensureSchema(db: DatabaseSync): void {
    withTransaction(db, () => {
        db.exec(SCHEMA_SQL);
        const schema = readMeta(db, META_SCHEMA_VERSION);
        if (schema === null) {
            const legacy = readMeta(db, META_LEGACY_VERSION);
            if (legacy !== String(ESTIMATE_VERSION)) clearDerivedData(db);
            db.prepare("DELETE FROM meta WHERE key = ?").run(META_LEGACY_VERSION);
            writeMeta(db, META_SCHEMA_VERSION, String(SCHEMA_VERSION));
            writeMeta(db, META_ESTIMATE_VERSION, String(ESTIMATE_VERSION));
            return;
        }
        if (schema !== String(SCHEMA_VERSION)) {
            // 目前只有派生缓存，未知旧结构直接重建最安全
            db.exec("DROP TABLE IF EXISTS block_estimates; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS meta;");
            db.exec(SCHEMA_SQL);
            writeMeta(db, META_SCHEMA_VERSION, String(SCHEMA_VERSION));
            writeMeta(db, META_ESTIMATE_VERSION, String(ESTIMATE_VERSION));
            return;
        }
        if (readMeta(db, META_ESTIMATE_VERSION) !== String(ESTIMATE_VERSION)) {
            clearDerivedData(db);
            writeMeta(db, META_ESTIMATE_VERSION, String(ESTIMATE_VERSION));
        }
    });
}
