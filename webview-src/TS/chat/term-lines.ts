/**
 * term-lines.ts - bash 命令文本按行拆开(终端渲染用)
 *
 * 多行命令(heredoc `python3 - <<'EOF'` / `cat > f <<EOF` / 脚本)每一行
 * 都要成为独立的折叠单元, 折叠规则(头行 / 尾行)才能按行裁
 */
export function commandLines(cmd: string): string[] {
    return cmd.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
}
