import type { RpcCommand } from "./pi-event.js";

/** 插话方式（pi steer / follow_up） */
export type InsertMode = "steer" | "follow_up";

/** pi 的思考等级(从官方 RPC 契约派生, 不手写副本) */
export type ThinkingLevel = Extract<RpcCommand, { type: "set_thinking_level" }>["level"];

export type FrontendMessage =
    | { kind: "prompt"; text: string }
    //  提案决策(来自 in-pi 扩展产出的提案卡片上的按钮)
    //   [本地]消息:由 main.ts 落盘 / 发消息给 pi,不进 format 层的通用翻译
    | {
        kind: "proposalAction";
        action: "accept" | "reject" | "acceptAll" | "rejectAll" | "setAutoContinue" | "reveal";
        proposalId?: string;
        value?: boolean;
    }
    //  主动中断:对应发送按钮的“转圈”形态(点击转圈 = 中断 )
    | { kind: "abort" }
    //  通知板的[本地]消息 -  不是发给 pi 的,由 main.ts 直接处理,不进本层
    //   (唯一一条前端 → 插件的通知指令流 )
    | { kind: "noticeRemove"; id: number }
    | { kind: "noticeClearAll" }
    //  重启 pi 子进程(应用最新启动参数)- 也是[本地]消息
    //   启动参数只能影响 spawn 时刻  → 改完设置要重启 pi 才生效
    | { kind: "reloadPi" }
    //  锁弹窗里点「启用」：把 pi-bridge.launch.injectInPi 写成 true（不自动重启 pi）
    | { kind: "enableInPi" }
    //  拖动通知/状态下拉板高度结束：让宿主记住每个标签各自的高度（globalState）
    | { kind: "saveNoticePanelHeight"; tab: "notices" | "status" | "progress"; height: number }
    //  进度标签页复选：点击条目跳转后是否自动收起下拉板（写 pi-bridge.progressBoard.closeOnJump）
    | { kind: "setProgressCloseOnJump"; value: boolean }
    //  会话管理(B15)- [本地]消息 (由 main.ts 处理,不发 pi)
    | { kind: "newSession" }
    //  webview 的日志 → 输出面板( 与调试板无关 )
    | { kind: "webviewLog"; level: "debug" | "info" | "warn" | "error"; text: string }
    //  给当前会话改名(宿主弹输入框 + 发 set_session_name )
    | { kind: "renameSession" }
    //  拉取会话列表(打开面板时按需请求 )
    /**  侧栏「☰ 会话」→ 打开[独立会话面板](B35 )
     *   会话面板已经搬到编辑器区  侧栏只剩这个入口  */
    | { kind: "openSessions" }
    //  B36:下面五个会话消息[不在这里了]
    //   refreshSessions / switchSession / deleteSession /
    //   exportSession / importSession
    //   ⇒ 它们[只有会话面板会发] 所以:
    //     消息处理在 src/panels/session-host.ts
    //     动作实现在 src/panels/session-actions.ts
    //    为什么要删?→ 这个类型就是"聊天页会发什么"的契约
    //     把面板专属的混进来  会让人以为"聊天页也会发它"
    //     (B35 我就是这样被误导的  见 B35 第七节 )
    //
    //  克隆会话(B19):整个会话复制成一个新文件  无参数  本地处理(不发 pi)
    | { kind: "cloneSession" }
    //  分叉会话(B19)
    //  压缩上下文(B22): pi 有 compact 命令  直接转发
    //   (过程状态不靠回执  靠 compaction_start / compaction_end 事件 )
    | { kind: "compact" }
    //  模型 / 思考深度(B23)- 都是 pi 的原生命令
    | { kind: "setModel"; provider: string; modelId: string }
    | { kind: "setThinkingLevel"; level: ThinkingLevel }
    //  拉候选列表(本地处理,不走 pi 的 formatMap )
    | { kind: "listModels" }
    | { kind: "listThinkingLevels" }
    //  惰性获取当前模型价格：pi 活着就问 pi，否则回退本地模型文件
    | { kind: "requestModelPrice" }
    //  状态板复选：切换某个 statusKey 是否进入输入区状态栏（维护 pi-bridge.status.blacklist）
    | { kind: "setStatusBlacklisted"; key: string; blacklisted: boolean }
    //  状态板锁/拖拽：写 pi-bridge.status.priority（完整优先级顺序）
    | { kind: "setStatusPriority"; keys: string[] }
    //  配置变化需要重画时，向宿主请求一份最新快照（不能用前端过期的 lastSnapshot 重放）
    | { kind: "requestSnapshot" }
    //  排队插话：右键切换某一条的方式（steer/follow_up）/ 清空整个队列
    | { kind: "switchQueueMode"; id: number; mode: InsertMode }
    | { kind: "clearQueue" }
    //  外部发送（命令容器 / 技能面板）：不参与用户输入的单例合并，逐条排队
    | { kind: "externalPrompt"; text: string }
    //  设置面板(B24)- 全在本地处理(读/写 pi 的 settings.json )
    //
    // [为什么没有走 RPC?]实测:RPC [完全没有]settings 接口
    //   (rpc-types.d.ts 里 grep "settings" 零命中 )
    //   → 只能我们自己读写文件  但要小心并发(见 pi/settings.ts 顶部注释 )
    | { kind: "openSettings" } // 打开(或切到)设置面板(侧栏 ⚙ / 命令入口 )
    //  打开设置面板并滚动定位到某个配置项（可带规则对象行）
    | { kind: "openSettingsAt"; key: string; objectId?: string }
    /**  B35:面板里的「重新读取」- 重读磁盘并重推(不带“把面板叫到前面”的语义 )*/
    | { kind: "reloadSettings" }
    //  扩展交互回复桥(B25):前端把用户的选择回给 pi
    //
    // [为什么不走 formatMap?]
    //   它不是 pi 的[命令] 而是[对 pi 提问的回答]
    //   → 走 pi.replyExtensionUi → client.reply → 直接写 stdin
    //     (pi 对 extension_ui_response [不发回执] 不能走 send )
    | {
        kind: "uiResponse";
        id: string;
        /** select / input / editor 的返回值  */
        value?: string;
        /** confirm 的返回值  */
        confirmed?: boolean;
        /** 用户取消(Esc / 点取消 )*/
        cancelled?: boolean;
        /** 交互页勾选「本轮交互提交后立即中断」：宿主等本轮工具结束后再 abort */
        interruptAfter?: boolean;
    }
    //  B26:侧栏[前往] → 把编辑器交互面板弹到前面
    //   (也是一条[本地消息] 不发 pi )
    | { kind: "interactionFocus" }
    // 编辑器区面板内再按同一个键 → 关闭面板并把焦点还给聊天
    | { kind: "closePanel" }
    // 聊天区 +/- 调整主字号（宿主写 pi-bridge.font.rules 的 main）
    | { kind: "adjustMainFont"; delta: number }
    // 按 E：把输入框内容打开到可编辑虚拟文件
    | { kind: "editInput"; text: string }
    //  思考过程翻译：前端按块请求，宿主代理调用翻译接口（无缓存）
    | { kind: "translateText"; id: number; text: string }
    //  思考翻译是否正在进行中（宿主用来决定等翻译交互是否继续等待/自动放行）
    | { kind: "thinkingTranslationState"; busy: boolean }
    //  B27:拉命令列表(斜杠补全用  问 pi 的 get_commands )
    | { kind: "listCommands" }
    //  供应商凭据(B24):写的是 auth.json  不是 settings.json
    | { kind: "addApiKey"; provider: string; key: string }
    | { kind: "removeAuth"; provider: string }
    | { kind: "saveSettings"; values: Record<string, unknown> } // 只含[改动过]的字段
    //  技能面板(B25)- 本地处理(扫目录 / 读 SKILL.md )
    //
    //  B35:侧栏只留[打开面板]这一个入口
    //   下面四个技能消息(skillDetail / skillToInput / skillAsCommand /
    //   skillInsert)[不属于这里]
    //   ⇒ 它们是[技能面板自己的通道] 见 main.ts 里 SkillsPanel 的回调
    //     (那个回调[不转给 handleFrontendMessage] 它自己处理 )
    //
    //    为什么要专门提醒?
    //     我把“技能动作后关面板”的代码加进 handleFrontendMessage 里了
    //     而技能面板的消息[永远走不到那里]⇒ 功能静默失效
    //     (用户实测:“注入 / 直接发送都没关闭”)
    //     把死消息类型删掉  就不会再有人踩这个坑
    | { kind: "openSkills" }
    //  剧本面板（第四个互斥面板）入口
    | { kind: "openTours" }
    //  B32:自由按钮容器(侧栏聊天页里的那根竖条 )
    //   commandNew    → 用户点「＋」 宿主去开配置页
    //   commandRun    → 点了一下按钮要执行( 有参数时先收集 )
    //   commandDelete → 右键删除
    //
    //  B33:带 parentId = [在收纳器里]新建
    //   宿主据此告诉配置页“父亲是谁” 以便锁死 type / command
    | { kind: "commandNew"; parentId?: string }
    //  commandEdit → 右键「编辑...」(B32 ②)
    | { kind: "commandEdit"; id: string }
    | { kind: "commandRun"; id: string }
    | { kind: "commandDelete"; id: string }
    //  B34:拖拽重排(同容器内  跨容器是后面的事 )
    //   before=true → 插到 targetId 前面  false → 后面
    | { kind: "commandMove"; id: string; targetId: string; before: boolean }
    //  B35:这里原本还有 skillInsert  已删
    //   原因同上:那是[技能面板自己的通道]的消息
    //   (它和 handleFrontendMessage 没关系  留着会让人找错地方 )
    //  分叉(B19):从[某个 AI 组末尾]切一刀
    //   userIndex = 该气泡前面有[几个]用户气泡(= get_fork_messages 的下标 )
    //    注意:这不是“第几条用户消息”,而是[锚点下标] 见 main.ts 的实现
    | { kind: "forkSession"; payload: { userIndex: number } }
    //  点输入区下方的 cwd → 改工作目录(宿主弹原生输入框 )
    | { kind: "changeCwd" }
    // chat 初始化结束
    | { kind: "ready" }
    // B29:主动要一次 VS Code 主题 (代码高亮用 )
    | { kind: "getTheme" }
    // 技能
    | { kind: "skillInsert"; name: string }
    | { kind: "skillAsCommand"; name: string }
    | { kind: "skillOpenFile"; name: string; reveal?: boolean }
    | { kind: "skillDelete"; name: string }
    | { kind: "skillHide"; name: string }
    | { kind: "skillCreate" }
    // 剧本播放/删除动作（面板走 ToursPanel 回调；聊天内嵌卡片走 ChatHost，各自路由）
    | { kind: "tourPlay"; id: string; step?: number }
    | { kind: "tourDelete"; id: string }
    //设置
    | { kind: "settingsReady" }
    // 会话
    | { kind: "switchSession"; path: string; cwd: string }
    | { kind: "openFullHistory"; path: string; name: string | undefined }
    | { kind: "exportSession"; path: string; name: string | undefined }
    | { kind: "exportSessions"; paths: string[] }
    | { kind: "importSession" }
    | { kind: "deleteSession"; path: string; name: string | undefined }
    | { kind: "deleteSessions"; paths: string[] }
    | { kind: "refreshSessions" }
    | { kind: "sessionReady" }
    // cmd
    | {
        kind: "commandSave";
        payload: { item: Record<string, unknown>; parentId: string | undefined }
    }
    | { kind: "commandCancel" }
    // 摘要
    | { kind: "openCompaction"; compId: string }
    // debug
    | { kind: "clear" }
    | { kind: "export" }
    | { kind: "debug-ready" }
    // ??
    | { kind: "openInEditor"; callId: string }
    // 工具结果里的文件:行号跳转（如 grep 表格第一列按钮）
    | { kind: "openFileAtLine"; file: string; line: number; base?: string; cwd?: string }
    // grep 结果按钮 → 在 VS Code 的「在文件中查找」里重跑（范围在宿主侧转成 filesToInclude）
    | {
        kind: "grepFindInFiles";
        pattern: string;
        path: string;
        glob: string;
        ignoreCase: boolean;
        literal: boolean;
        cwd: string;
    }
    ;