/**
 * bash Python heredoc 识别 → 内嵌代码块片段
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitHeredocLines } from "../../webview-src/TS/chat/bash-heredoc.js";

test("splitHeredocLines: 保留头尾展示，Python heredoc 正文 → python 代码块", () => {
    const lines = ["python3 - <<'PY'", "import os", "print(os.getcwd())", "PY"];
    assert.deepEqual(splitHeredocLines(lines), [
        { kind: "line", text: "python3 - <<'PY'" },
        { kind: "code", lang: "python", code: "import os\nprint(os.getcwd())" },
        { kind: "line", text: "PY" },
    ]);
});

test("splitHeredocLines: 通用 heredoc（cat > 文件）保留头尾，按目标扩展名推断语言", () => {
    const lines = ["cd /tmp && cat > src/a.ts <<'EOF'", "const x = 1;", "EOF"];
    assert.deepEqual(splitHeredocLines(lines), [
        { kind: "line", text: "cd /tmp &&" },
        { kind: "line", text: "cat > src/a.ts <<'EOF'" },
        { kind: "code", lang: "typescript", code: "const x = 1;" },
        { kind: "line", text: "EOF" },
    ]);
});

test("splitHeredocLines: 缺结束符保持原行；尾部命令保留", () => {
    const broken = ["cat > a.ts <<'EOF'", "const x = 1;"];
    assert.deepEqual(splitHeredocLines(broken).map((b) => b.kind), ["line", "line"]);

    const mixed = ["cd /tmp && python3 - <<'PY'", "print(1)", "PY", "echo done"];
    assert.deepEqual(splitHeredocLines(mixed), [
        { kind: "line", text: "cd /tmp &&" },
        { kind: "line", text: "python3 - <<'PY'" },
        { kind: "code", lang: "python", code: "print(1)" },
        { kind: "line", text: "PY" },
        { kind: "line", text: "echo done" },
    ]);
});
