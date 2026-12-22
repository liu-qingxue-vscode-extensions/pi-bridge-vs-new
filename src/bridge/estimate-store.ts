/**
 * estimate-store - 估算缓存的 SQLite 数据库
 *
 * [定位] 会话文件是真相，这个库只是派生缓存；删库/坏库都能重建。
 * [粒度] 一个会话文件路径 → 多条消息块估算；按块内容指纹校验。
 * [清理] 会话刷新时按文件是否存在做级联删除（由调用方触发 pruneMissing）。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { TokenCounts } from "./token-estimate.js";

/** 估算器版本：改估算规则时 +1，旧缓存自动作废 */
export const ESTIMATE_VERSION = 1;

export interface CachedEstimateRow {
    entryId: string;
    blockKey: string;
    contentHash: string;
    counts: TokenCounts;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readInt(row: unknown, key: string): number {
    if (!isRecord(row)) return 0;
    const v = row[key];
    return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function readString(row: unknown, key: string): string {
    if (!isRecord(row)) return "";
    const v = row[key];
    return typeof v === "string" ? v : "";
}

export class EstimateStore {
    private readonly db: DatabaseSync;
    private readonly getStmt: StatementSync;
    private readonly putStmt: StatementSync;
    private readonly ensureSessionStmt: StatementSync;
    private readonly selectPathsStmt: StatementSync;
    private readonly deleteSessionStmt: StatementSync;
    private readonly countStmt: StatementSync;

    constructor(dbPath: string) {
        if (dbPath !== ":memory:") {
            fs.mkdirSync(path.dirname(dbPath), { recursive: true });
        }
        this.db = new DatabaseSync(dbPath);
        this.db.exec("PRAGMA journal_mode = WAL;");
        this.db.exec("PRAGMA foreign_keys = ON;");
        this.db.exec(`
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
        `);
        this.ensureVersion();
        this.getStmt = this.db.prepare(
            "SELECT content_hash, input_tokens, output_tokens, thinking_tokens FROM block_estimates " +
                "WHERE session_path = ? AND entry_id = ? AND block_key = ?",
        );
        this.putStmt = this.db.prepare(
            "INSERT OR REPLACE INTO block_estimates" +
                "(session_path, entry_id, block_key, content_hash, input_tokens, output_tokens, thinking_tokens) " +
                "VALUES(?, ?, ?, ?, ?, ?, ?)",
        );
        this.ensureSessionStmt = this.db.prepare("INSERT OR IGNORE INTO sessions(path, updated_at) VALUES(?, ?)");
        this.selectPathsStmt = this.db.prepare("SELECT path FROM sessions");
        this.deleteSessionStmt = this.db.prepare("DELETE FROM sessions WHERE path = ?");
        this.countStmt = this.db.prepare("SELECT COUNT(*) AS n FROM block_estimates");
    }

    private ensureVersion(): void {
        const row = this.db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
        const cur = readString(row, "value");
        if (cur === String(ESTIMATE_VERSION)) return;
        this.db.exec("BEGIN;");
        try {
            this.db.exec("DELETE FROM block_estimates; DELETE FROM sessions;");
            this.db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES('version', ?)").run(String(ESTIMATE_VERSION));
            this.db.exec("COMMIT;");
        } catch (err) {
            this.db.exec("ROLLBACK;");
            throw err;
        }
    }

    /** 取一条缓存（内容指纹不一致当未命中） */
    get(sessionPath: string, entryId: string, blockKey: string, contentHash: string): TokenCounts | null {
        const row = this.getStmt.get(sessionPath, entryId, blockKey);
        if (!row) return null;
        if (readString(row, "content_hash") !== contentHash) return null;
        return {
            input: readInt(row, "input_tokens"),
            output: readInt(row, "output_tokens"),
            thinking: readInt(row, "thinking_tokens"),
        };
    }

    /** 批量写入（一个事务）；失败会回滚，不污染旧缓存 */
    putMany(sessionPath: string, rows: CachedEstimateRow[]): void {
        if (rows.length === 0) return;
        this.db.exec("BEGIN;");
        try {
            this.ensureSessionStmt.run(sessionPath, Date.now());
            for (const row of rows) {
                this.putStmt.run(
                    sessionPath,
                    row.entryId,
                    row.blockKey,
                    row.contentHash,
                    row.counts.input,
                    row.counts.output,
                    row.counts.thinking,
                );
            }
            this.db.exec("COMMIT;");
        } catch (err) {
            this.db.exec("ROLLBACK;");
            throw err;
        }
    }

    /** 清理已不存在的会话文件对应的所有缓存（级联删块） */
    pruneMissing(): number {
        const rows = this.selectPathsStmt.all();
        let removed = 0;
        this.db.exec("BEGIN;");
        try {
            for (const row of rows) {
                const file = readString(row, "path");
                if (!file || fs.existsSync(file)) continue;
                this.deleteSessionStmt.run(file);
                removed++;
            }
            this.db.exec("COMMIT;");
        } catch (err) {
            this.db.exec("ROLLBACK;");
            throw err;
        }
        return removed;
    }

    /** 删除某个会话的全部缓存（会话删除动作后也可主动调） */
    removeSession(sessionPath: string): void {
        this.deleteSessionStmt.run(sessionPath);
    }

    countEntries(): number {
        return readInt(this.countStmt.get(), "n");
    }

    close(): void {
        this.db.close();
    }
}
