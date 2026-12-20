/**
 * runtime/policy.ts - 动作 × 相位 的纯策略表
 *
 * [第一性原理]
 *   Agent loop 是"单活跃作业"的临界区:
 *     ① agent 这一轮在跑(streaming / 工具 / 重试 / 队列)
 *     ② 上下文压缩在进行(manual / threshold / overflow)
 *     ③ pi 进程在重启(reload / changeCwd)
 *   用户动作分两类:
 *     · 只读动作(开面板/刷新/导出/设置/技能/读历史...)→ 不经过闸门, 永远直接执行
 *     · 破坏性意图(会打断/替换活跃作业)→ 必须查这张表
 *
 * [为什么是一张表]
 *   以前每个动作自己写 busy 判断 + 弹窗 → 每加一个动作就漏一个
 *   现在: 新增动作/新增相位 → 编译期强制补全策略; 矩阵单测覆盖所有组合
 *
 * [怎么中断]
 *   实测 pi(1.7.0) 的 RPC `abort` → session.abort() 里会调用
 *   abortCompaction() + abortBranchSummary() + agent.abort() + waitForIdle()
 *   ⇒ 一个 abort 同时取消当前回复和正在进行的压缩, 等它回执/事件到空闲后再执行动作
 */
export interface RuntimeFacts {
    /** agent 这一轮是否在跑(agent_start / agent_settled) */
    agent: "idle" | "running";
    /** 上下文是否正在压缩(compaction_start / compaction_end) */
    compaction: "idle" | "compacting";
    /** 我们自己的进程重启事务是否进行中 */
    transport: "ready" | "reloading";
}

/** 所有会打断/替换活跃作业的意图(只读动作不进表) */
export type GuardedAction =
    | "prompt"
    | "compact"
    | "switchSession"
    | "newSession"
    | "branch"
    | "reloadPi"
    | "changeCwd";

export type GuardDecision =
    | { kind: "allow" }
    | { kind: "reject"; message: string }
    | {
          kind: "confirm";
          title: string;
          detail: string;
          confirmLabel: string;
      };

interface ActionSpec {
    /** 中文名(拼提示文案) */
    name: string;
    /** 确认按钮文案 */
    label: string;
}

const SPECS: Record<Exclude<GuardedAction, "prompt">, ActionSpec> = {
    compact: { name: "压缩上下文", label: "中断并压缩" },
    switchSession: { name: "切换会话", label: "中断并切换" },
    newSession: { name: "新建会话", label: "中断并新建" },
    branch: { name: "克隆/分叉会话", label: "中断并继续" },
    reloadPi: { name: "重载 pi", label: "中断并重载" },
    changeCwd: { name: "修改工作目录", label: "中断并修改" },
};

/** 纯判定: 给定相位, 这个意图该允许 / 拒绝 / 确认 */
export function decideIntent(action: GuardedAction, facts: RuntimeFacts): GuardDecision {
    if (facts.transport === "reloading") {
        return { kind: "reject", message: "pi 正在重启中，请稍候再操作" };
    }

    const agentBusy = facts.agent === "running";
    const compactionBusy = facts.compaction === "compacting";

    // 发消息: agent 在跑允许(调用方转 steer); 压缩期间 pi 会抛错 → 需确认中断压缩
    if (action === "prompt") {
        if (!compactionBusy) return { kind: "allow" };
        return {
            kind: "confirm",
            title: "正在压缩上下文，发送消息会中断压缩",
            detail: "继续会先中断正在进行的压缩，然后发送这条消息。",
            confirmLabel: "中断压缩并发送",
        };
    }

    const spec = SPECS[action];
    if (!agentBusy && !compactionBusy) return { kind: "allow" };

    let title: string;
    if (agentBusy && compactionBusy) {
        title = `AI 正在工作并正在压缩上下文，继续${spec.name}会中断当前任务`;
    } else if (compactionBusy) {
        title = `正在压缩上下文，继续${spec.name}会中断压缩`;
    } else {
        title = `AI 正在工作，继续${spec.name}会中断当前对话`;
    }

    return {
        kind: "confirm",
        title,
        detail: `继续会先中断当前正在进行的任务（回复或压缩），然后执行「${spec.name}」。`,
        confirmLabel: spec.label,
    };
}
