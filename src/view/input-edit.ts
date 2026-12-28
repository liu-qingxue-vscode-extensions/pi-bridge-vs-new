/**
 * input-edit - 把聊天输入框内容放进可编辑虚拟文件（pi-edit scheme）
 *
 * 流程：
 *   前端按 E → 宿主创建内存文件并打开编辑器
 *   用户编辑 → 保存（或点编辑器标题栏「应用到聊天输入框」）
 *   → 关闭编辑器标签 → 把内容回填聊天输入框
 */
import * as vscode from "vscode";
import { createVSLogger } from "../logger.js";

const log = createVSLogger("view/input-edit");
const SCHEME = "pi-edit";

interface MemoryFile {
    content: Uint8Array;
    ctime: number;
    mtime: number;
    size: number;
}

export class InputEditService implements vscode.Disposable {
    private readonly files = new Map<string, MemoryFile>();
    private readonly disposables: vscode.Disposable[] = [];
    private readonly finished = new Set<string>();
    private seq = 0;

    constructor(private readonly onApply: (text: string) => void) {
        const changeEmitter = new vscode.EventEmitter<vscode.FileChangeEvent[]>();

        const provider: vscode.FileSystemProvider = {
            onDidChangeFile: changeEmitter.event,
            watch: () => new vscode.Disposable(() => {}),
            stat: (uri) => {
                if (uri.path === "/") {
                    return { type: vscode.FileType.Directory, ctime: 0, mtime: 0, size: 0 };
                }
                const f = this.files.get(uri.path);
                if (!f) throw vscode.FileSystemError.FileNotFound(uri);
                return { type: vscode.FileType.File, ctime: f.ctime, mtime: f.mtime, size: f.size };
            },
            readDirectory: (uri) => {
                if (uri.path !== "/") throw vscode.FileSystemError.FileNotFound(uri);
                return [...this.files.keys()].map((p) => [
                    p.replace(/^\//, ""),
                    vscode.FileType.File,
                ]);
            },
            createDirectory: () => {},
            readFile: (uri) => {
                const f = this.files.get(uri.path);
                if (!f) throw vscode.FileSystemError.FileNotFound(uri);
                return f.content.slice();
            },
            writeFile: (uri, content) => {
                const now = Date.now();
                const old = this.files.get(uri.path);
                this.files.set(uri.path, {
                    content: content.slice(),
                    ctime: old?.ctime ?? now,
                    mtime: now,
                    size: content.byteLength,
                });
                // 保存完成：稍后关闭标签并把保存后的内容回填输入框
                const text = new TextDecoder().decode(content);
                setTimeout(() => {
                    void this.finish(uri, text);
                }, 0);
            },
            delete: (uri) => {
                this.files.delete(uri.path);
            },
            rename: (oldUri, newUri) => {
                const f = this.files.get(oldUri.path);
                if (!f) throw vscode.FileSystemError.FileNotFound(oldUri);
                this.files.delete(oldUri.path);
                this.files.set(newUri.path, f);
            },
        };

        this.disposables.push(
            vscode.workspace.registerFileSystemProvider(SCHEME, provider, {
                isCaseSensitive: true,
                isReadonly: false,
            }),
        );
        this.disposables.push(
            vscode.workspace.onDidCloseTextDocument((doc) => {
                if (doc.uri.scheme !== SCHEME) return;
                if (!this.finished.has(doc.uri.path)) {
                    this.files.delete(doc.uri.path);
                }
            }),
        );
        this.disposables.push(changeEmitter);
    }

    /** 用输入框内容新建一个可编辑虚拟文件并打开 */
    async open(content: string): Promise<void> {
        const name = `input-${++this.seq}.md`;
        const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${name}` });
        const bytes = new TextEncoder().encode(content);
        const now = Date.now();
        this.files.set(uri.path, { content: bytes, ctime: now, mtime: now, size: bytes.byteLength });
        try {
            const doc = await vscode.workspace.openTextDocument(uri);
            await vscode.window.showTextDocument(doc, { preview: false });
        } catch (err) {
            this.files.delete(uri.path);
            log.warn(`打开输入编辑虚拟文件失败: ${err instanceof Error ? err.message : String(err)}`);
            throw err;
        }
    }

    /** 编辑器标题栏按钮：把当前文档内容应用回输入框（脏文档先保存触发统一回填流程） */
    async applyActive(): Promise<void> {
        const ed = vscode.window.activeTextEditor;
        if (!ed || ed.document.uri.scheme !== SCHEME) return;
        if (ed.document.isDirty) {
            await ed.document.save();
            return;
        }
        await this.finish(ed.document.uri, ed.document.getText());
    }

    private async finish(uri: vscode.Uri, text: string): Promise<void> {
        if (this.finished.has(uri.path)) return;
        this.finished.add(uri.path);
        try {
            const target = uri.toString();
            const tabs: vscode.Tab[] = [];
            for (const group of vscode.window.tabGroups.all) {
                for (const tab of group.tabs) {
                    const input = tab.input;
                    if (input instanceof vscode.TabInputText && input.uri.toString() === target) {
                        tabs.push(tab);
                    }
                }
            }
            if (tabs.length) await vscode.window.tabGroups.close(tabs);
            this.files.delete(uri.path);
            this.onApply(text);
        } catch (err) {
            log.warn(`回填输入框失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.finished.delete(uri.path);
        }
    }

    dispose(): void {
        for (const d of this.disposables) d.dispose();
        this.disposables.length = 0;
        this.files.clear();
    }
}
