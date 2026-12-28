/**
 * bash Python heredoc 识别 → 内嵌代码块片段
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitPythonHeredocLines } from "../../webview-src/TS/chat/bash-heredoc.js";

test("splitPythonHeredocLines: python3 heredoc 变成 line + python 代码块，结束符不展示", () => {
    const lines = ["python3 - <<'PY'", "import os", "print(os.getcwd())", "PY"];
    assert.deepEqual(splitPythonHeredocLines(lines), [
        { kind: "python", code: "import os\nprint(os.getcwd())" },
    ]);
});

test("splitPythonHeredocLines: 非 python heredoc / 缺结束符保持原行；尾部命令保留", () => {
    const sh = ["cat > a.txt <<EOF", "hello", "EOF"];
    assert.deepEqual(splitPythonHeredocLines(sh).map((b) => b.kind), ["line", "line", "line"]);

    const broken = ["python3 - <<'PY'", "print(1)"];
    assert.deepEqual(splitPythonHeredocLines(broken).map((b) => b.kind), ["line", "line"]);

    const mixed = ["cd /tmp && python3 - <<'PY'", "print(1)", "PY", "echo done"];
    assert.deepEqual(splitPythonHeredocLines(mixed), [
        { kind: "line", text: "cd /tmp && python3 - <<'PY'" },
        { kind: "python", code: "print(1)" },
        { kind: "line", text: "echo done" },
    ]);
});
