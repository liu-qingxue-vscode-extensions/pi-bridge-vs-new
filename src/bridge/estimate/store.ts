/**
 * estimate/store - 估算缓存的 SQLite 实现
 *
 * [定位] 会话文件是真相，这个库只是派生缓存；删库/坏库都能重建（见 open.ts）。
 * [粒度] 一个会话文件路径 → 多条消息块估算；按块内容指纹校验。
 * [清理] 会话刷新时按文件是否存在做级联删除（由调用方触发 pruneMissing）。
 */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { TokenCounts } from "../token-estimate.js";
import { configureDatabase, ensureSchema, withTransaction } from "./schema.js";
import type { CachedEstimateRow, EstimateCache } from "./types.js";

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

export class EstimateStore implements EstimateCache {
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
        const db = new DatabaseSync(dbPath);
        try {
            configureDatabase(db);
            ensureSchema(db);
            this.getStmt = db.prepare(
                "SELECT content_hash, input_tokens, output_tokens, thinking_tokens FROM block_estimates " +
                    "WHERE session_path = ? AND entry_id = ? AND block_key = ?",
            );
            this.putStmt = db.prepare(
                "INSERT OR REPLACE INTO block_estimates" +
                    "(session_path, entry_id, block_key, content_hash, input_tokens, output_tokens, thinking_tokens) " +
                    "VALUES(?, ?, ?, ?, ?, ?, ?)",
            );
            this.ensureSessionStmt = db.prepare(
                "INSERT INTO sessions(path, updated_at) VALUES(?, ?) " +
                    "ON CONFLICT(path) DO UPDATE SET updated_at = excluded.updated_at",
            );
            this.selectPathsStmt = db.prepare("SELECT path FROM sessions");
            this.deleteSessionStmt = db.prepare("DELETE FROM sessions WHERE path = ?");
            this.countStmt = db.prepare("SELECT COUNT(*) AS n FROM block_estimates");
            this.db = db;
        } catch (err) {
            try {
                db.close();
            } catch {
                /* ignore close error */
            }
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
        withTransaction(this.db, () => {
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
        });
    }

    /** 清理已不存在的会话文件对应的所有缓存（级联删块） */
    pruneMissing(): number {
        const rows = this.selectPathsStmt.all();
        const missing = rows
            .map((row) => readString(row, "path"))
            .filter((file) => file && !fs.existsSync(file));
        if (missing.length === 0) return 0;
        withTransaction(this.db, () => {
            for (const file of missing) this.deleteSessionStmt.run(file);
        });
        return missing.length;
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
