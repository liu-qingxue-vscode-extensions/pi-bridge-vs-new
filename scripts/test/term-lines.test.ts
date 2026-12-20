/**
 * 终端命令行拆分(多行命令 per-line 折叠单元)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { commandLines } from "../../webview-src/TS/chat/term-lines.js";

test("commandLines: 多行/CRLF/末尾换行", () => {
    assert.deepEqual(commandLines("ls -la"), ["ls -la"]);
    assert.deepEqual(commandLines("python3 - <<'EOF'\nprint(1)\nEOF\n"), [
        "python3 - <<'EOF'",
        "print(1)",
        "EOF",
    ]);
    assert.deepEqual(commandLines("cat > a <<EOF\r\nline1\r\nEOF"), ["cat > a <<EOF", "line1", "EOF"]);
    assert.deepEqual(commandLines("a\n\nb"), ["a", "", "b"]);
    assert.deepEqual(commandLines("echo x\n\n\n"), ["echo x"], "末尾多个换行不产生空行");
});
