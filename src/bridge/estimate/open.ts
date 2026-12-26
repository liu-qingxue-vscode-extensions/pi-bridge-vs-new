/**
 * estimate/open - 打开估算缓存；损坏的派生库自动隔离并重建
 *
 * 只对 SQLite 的 CORRUPT/NOTADB 错误做恢复；权限、锁冲突等错误照常抛出，
 * 由调用方决定是否降级为无缓存。
 */
import fs from "node:fs";
import { EstimateStore } from "./store.js";

const SQLITE_CORRUPT = 11;
const SQLITE_NOTADB = 26;

function isCorruptSqliteError(err: unknown): boolean {
    if (!err || typeof err !== "object") return false;
    const errcode = (err as { errcode?: unknown }).errcode;
    return typeof errcode === "number" && (errcode === SQLITE_CORRUPT || errcode === SQLITE_NOTADB);
}

export interface OpenedEstimateStore {
    store: EstimateStore;
    /** 因损坏被隔离的旧库路径；正常打开为 null */
    recoveredFrom: string | null;
}

export function openEstimateStore(dbPath: string): OpenedEstimateStore {
    try {
        return { store: new EstimateStore(dbPath), recoveredFrom: null };
    } catch (err) {
        if (dbPath === ":memory:" || !isCorruptSqliteError(err)) throw err;
        const backup = `${dbPath}.corrupt-${Date.now()}`;
        fs.renameSync(dbPath, backup);
        for (const suffix of ["-wal", "-shm"]) {
            fs.rmSync(`${dbPath}${suffix}`, { force: true });
        }
        return { store: new EstimateStore(dbPath), recoveredFrom: backup };
    }
}
