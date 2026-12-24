/**
 * build-webview - 把 src/webview/*.ts 和 src/interaction/*.ts 打包成 media/*.js
 *
 * [两个入口](B26 起 )
 *   src/webview/index.ts     → media/out/chat.js        侧栏聊天页
 *   src/interaction/index.ts → media/out/interaction.js 交互面板页
 *
 * [它们是分开打包的 ]
 *   聊天页依赖一大堆 DOM 元素(messages / input / 顶栏 ... )
 *   交互页只有 #list 一个容器 打包在一起会互相折腾
 *
 * [为什么要打包?]
 * webview 里没有模块系统(不能用 import/export)
 * 但我们需要:
 *   · 用 TS 写(类型检查 + 复用插件端的类型 )
 *   · 拆成多个模块(700 行单文件没法维护 )
 * → 所以用 esbuild 打成[一个 IIFE]交给 webview
 *
 * [esbuild 不做类型检查]
 * 类型检查由 `tsc -p tsconfig.webview.json --noEmit` 负责(见 npm run compile)
 * esbuild 只负责"编译 + 打包",所以它很快
 */
import * as esbuild from "esbuild";

const watch = process.argv.includes("--watch");

const options = {
    entryPoints: [
        { in: "webview-src/chat.ts", out: "chat" },
        // 第二块板子:调试板(前端脚本 → dist/webview/debug.js)
        { in: "webview-src/debug.ts", out: "debug" },
        // 交互面板(编辑器区)
        { in: "webview-src/interaction.ts", out: "interaction" },
        // 会话面板(编辑器区)
        { in: "webview-src/session.ts", out: "session" },
        // 设置面板(编辑器区)
        { in: "webview-src/settings.ts", out: "settings" },
        // 技能面板(编辑器区)
        { in: "webview-src/skills.ts", out: "skills" },
        // 剧本面板(编辑器区)
        { in: "webview-src/tours.ts", out: "tours" },
        // 自由按钮配置页(编辑器区)
        { in: "webview-src/cmd-config.ts", out: "cmd-config" },
        // mermaid 单独打包变开关:它约 2MB 不能拖累主包
        //   (只有消息里真出现 ```mermaid 时才由主程序动态注入 )
        { in: "webview-src/mermaid-entry.ts", out: "mermaid" },
        // // 技能面板(B31 从侧栏搬到编辑器区 )
        // { in: "webview-src/skills.ts", out: "skills" },
        // // 自由按钮的配置页面(B32 ②)
        // { in: "webview-src/command.ts", out: "command" },
        // // 会话面板(B35 从侧栏搬到编辑器区 )
        // { in: "webview-src/session.ts", out: "session" },
        // // B37:调试板前端
        // //   它是被[误删]后恢复的 见 src/debug/index.js 顶部的说明
        // //   以前它是手写的 media/debug.js 不经过打包
        // //     而 html 里写的是 {{js}}(= out/debug.js )⇒ 一直 404
        // { in: "webview-src/debug.js", out: "debug" },
        // // 设置面板(B35 从侧栏搬到编辑器区 )
        // { in: "webview-src/settings.ts", out: "settings" },
        // // B47:完整历史面板
        // //   它[复用聊天页的渲染器](apply.ts 的 replaySnapshot )
        // //     ⇒ 入口里只有"握手 + 收快照"没有任何渲染代码
        // { in: "webview-src/history.ts", out: "history" },
    ],
    outdir: "dist/webview",
    bundle: true,          // 把 import 的全部打进一个文件
    format: "iife",        // webview 里就是普通脚本 - 不能是 ESM
    target: "es2022",
    platform: "browser",
    // 开压缩(B29 P2 ):mermaid 不压是 11.7MB 压完小一个数量级
    //   (webview 直接加载本地文件 没有 gzip 所以必须预压缩 )
    minify: true,
    sourcemap: false,
    logLevel: "info",
    // 注意:不改 out 的扩展名(html 里写死了 chat.js / interaction.js )
};

if (watch) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
    console.log("esbuild: 监听中(src/webview + src/interaction → media/)");
} else {
    await esbuild.build(options);
}
