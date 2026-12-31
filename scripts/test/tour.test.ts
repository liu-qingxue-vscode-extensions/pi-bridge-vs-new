import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
    TOUR_PLAY_ENTRY_CUSTOM_TYPE,
    createTour,
    deleteTour,
    editTour,
    findTour,
    listTours,
    parseTourPlayEntry,
    refreshFrame,
    tourDir,
    tourOutline,
} from "../../src/bridge/tour/index.js";
import { resolveFrame } from "../../src/bridge/tour/trace.js";
import { gitClean } from "../../src/bridge/tour/git.js";

const tempDirs: string[] = [];

interface RepoBox {
    base: string;
    repo: string;
    agent: string;
    git: (args: string[], cwd?: string) => string;
    head: () => string;
    commit: (message: string) => string;
}

function setupRepo(): RepoBox {
    const base = mkdtempSync(join(tmpdir(), "pi-tour-test-"));
    tempDirs.push(base);
    const repo = join(base, "repo");
    const agent = join(base, "agent");
    mkdirSync(repo, { recursive: true });
    process.env.PI_CODING_AGENT_DIR = agent;
    const git = (args: string[], cwd = repo): string =>
        execFileSync("git", args, { cwd, encoding: "utf8" }).trimEnd();
    git(["init"]);
    git(["config", "user.name", "Test"]);
    git(["config", "user.email", "test@example.com"]);
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "a.ts"), "line1\nline2\nline3\nline4\nline5\n", "utf8");
    writeFileSync(join(repo, "src", "b.ts"), "b1\nb2\nb3\n", "utf8");
    git(["add", "."]);
    git(["commit", "-m", "init"]);
    const head = () => git(["rev-parse", "HEAD"]);
    const commit = (message: string) => {
        git(["add", "."]);
        git(["commit", "-m", message]);
        return head();
    };
    return { base, repo, agent, git, head, commit };
}

test.after(() => {
    for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

test("tour: 创建只需 file/line/note，绑定 HEAD commit，不写隐藏 ref", () => {
    const b = setupRepo();
    const head = b.head();
    const tour = createTour(b.repo, {
        title: "入门讲解",
        steps: [
            { file: "src/a.ts", line: 2, endLine: 4, note: "第一帧" },
            { file: "src/b.ts", line: 1, note: "第二帧" },
        ],
    });
    assert.equal(tour.steps.length, 2);
    assert.equal(tour.steps[0].commit, head);
    assert.equal(tour.steps[1].commit, head);
    assert.ok(!("commit" in tour)); // 不再有全局 commit
    assert.ok(existsSync(join(tourDir(b.repo), `${tour.id}.json`)));
    assert.ok(tourDir(b.repo).includes(join("pi-bridge-vs", "tours")));
    assert.equal(b.git(["for-each-ref", "--format=%(refname)", "refs/pi-tours"]), "");

    const stored = JSON.parse(readFileSync(join(tourDir(b.repo), `${tour.id}.json`), "utf8"));
    assert.equal(stored.steps[0].commit, head);
    assert.equal(stored.steps[0].file, "src/a.ts");
});

test("tour: 脏工作区拒绝创建；行号越界/不存在/同名拒绝", () => {
    const b = setupRepo();
    writeFileSync(join(b.repo, "src", "a.ts"), "dirty\n", "utf8");
    assert.throws(
        () => createTour(b.repo, { title: "脏", steps: [{ file: "src/a.ts", line: 1, note: "" }] }),
        /需要干净的工作区/,
    );
    b.git(["checkout", "--", "src/a.ts"]);

    assert.throws(
        () => createTour(b.repo, { title: "越界", steps: [{ file: "src/a.ts", line: 99, note: "" }] }),
        /超出提交范围/,
    );
    assert.throws(
        () => createTour(b.repo, { title: "不存在", steps: [{ file: "src/none.ts", line: 1, note: "" }] }),
        /找不到文件/,
    );
    createTour(b.repo, { title: "第一份", steps: [{ file: "src/a.ts", line: 1, note: "" }] });
    assert.throws(
        () => createTour(b.repo, { title: "第一份", steps: [{ file: "src/a.ts", line: 1, note: "" }] }),
        /同名剧本/,
    );
});

test("tour: 前面插入行后，Git diff 推导新行号并回写 line + commit", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "移动",
        steps: [{ file: "src/a.ts", line: 2, endLine: 3, note: "讲第2-3行" }],
    });
    const oldCommit = tour.steps[0].commit;

    writeFileSync(join(b.repo, "src", "a.ts"), "top1\ntop2\nline1\nline2\nline3\nline4\nline5\n", "utf8");
    const newCommit = b.commit("insert top lines");
    assert.notEqual(newCommit, oldCommit);

    const resolved = resolveFrame(b.repo, tour.steps[0]);
    assert.equal(resolved.ok, true);
    assert.equal(resolved.line, 4);
    assert.equal(resolved.endLine, 5);
    assert.equal(resolved.relocated, true);

    const r = refreshFrame(b.repo, tour.id, 1);
    assert.equal(r.resolution.ok, true);
    assert.equal(r.persisted, true);
    assert.equal(r.tour.steps[0].line, 4);
    assert.equal(r.tour.steps[0].endLine, 5);
    assert.equal(r.tour.steps[0].commit, newCommit);
    const reloaded = findTour(b.repo, tour.id);
    assert.equal(reloaded?.steps[0].line, 4);
    assert.equal(reloaded?.steps[0].commit, newCommit);
});

test("tour: 目标行被修改/删除 → 标记失效；修复行号后恢复", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "失效",
        steps: [{ file: "src/a.ts", line: 2, note: "讲 line2" }],
    });
    writeFileSync(join(b.repo, "src", "a.ts"), "line1\nCHANGED\nline3\nline4\nline5\n", "utf8");
    b.commit("change line2");

    const broken = refreshFrame(b.repo, tour.id, 1);
    assert.equal(broken.resolution.ok, false);
    assert.equal(broken.persisted, true);
    assert.equal(broken.frame.broken, true);
    assert.match(broken.frame.brokenReason ?? "", /修改或删除/);
    const outline = tourOutline(findTour(b.repo, tour.id)!);
    assert.equal(outline.brokenCount, 1);
    assert.equal(outline.steps[0].broken, true);

    // AI 用修改工具更新行号（要求干净）→ 重新绑定当前 HEAD 并恢复
    const fixed = editTour(b.repo, {
        tour: tour.id,
        edits: [{ op: "patch_step", index: 1, line: 3 }],
    });
    assert.equal(fixed.steps[0].line, 3);
    assert.equal(fixed.steps[0].commit, b.head());
    assert.equal(fixed.steps[0].broken, undefined);
    assert.equal(tourOutline(fixed).brokenCount, 0);
});

test("tour: 文件改名后按 rename 追踪到新路径", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "改名",
        steps: [{ file: "src/a.ts", line: 4, endLine: 5, note: "讲末尾" }],
    });
    b.git(["mv", "src/a.ts", "src/renamed.ts"]);
    const newCommit = b.commit("rename file");

    const r = refreshFrame(b.repo, tour.id, 1);
    assert.equal(r.resolution.ok, true);
    assert.equal(r.frame.file, "src/renamed.ts");
    assert.equal(r.frame.line, 4);
    assert.equal(r.frame.endLine, 5);
    assert.equal(r.frame.commit, newCommit);
});

test("tour: 工作区脏时能推导位置但不回写（不把脏行号绑到 HEAD）", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "脏工作区",
        steps: [{ file: "src/a.ts", line: 2, note: "讲 line2" }],
    });
    const oldCommit = tour.steps[0].commit;
    writeFileSync(join(b.repo, "src", "a.ts"), "new0\nline1\nline2\nline3\nline4\nline5\n", "utf8");
    assert.equal(gitClean(b.repo).clean, false);

    const r = refreshFrame(b.repo, tour.id, 1);
    assert.equal(r.resolution.ok, true);
    assert.equal(r.frame.line, 3); // 推导结果给播放器用
    assert.equal(r.persisted, false);
    const stored = findTour(b.repo, tour.id)!;
    assert.equal(stored.steps[0].line, 2);
    assert.equal(stored.steps[0].commit, oldCommit);
});

test("tour: 增量编辑——note 不需干净；几何/新增需干净并绑定 HEAD", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "编辑",
        steps: [
            { file: "src/a.ts", line: 1, note: "第一帧" },
            { file: "src/b.ts", line: 1, note: "第二帧" },
        ],
    });
    writeFileSync(join(b.repo, "src", "b.ts"), "dirty\n", "utf8");

    // 只改 note / 标题 / 顺序 / 删除：不需要干净
    const noteOnly = editTour(b.repo, {
        tour: tour.id,
        edits: [
            { op: "patch_step", index: 1, note: "只改文字" },
            { op: "set_title", title: "编辑后" },
            { op: "move", from: 1, to: 2 },
        ],
    });
    assert.equal(noteOnly.title, "编辑后");
    assert.equal(noteOnly.steps[1].note, "只改文字");
    assert.equal(noteOnly.steps[1].commit, tour.steps[0].commit);

    // 改行号 / append 需要干净
    assert.throws(
        () => editTour(b.repo, { tour: tour.id, edits: [{ op: "patch_step", index: 1, line: 3 }] }),
        /需要干净的工作区/,
    );
    assert.throws(
        () =>
            editTour(b.repo, {
                tour: tour.id,
                edits: [{ op: "append", steps: [{ file: "src/a.ts", line: 1, note: "新帧" }] }],
            }),
        /需要干净的工作区/,
    );
    b.git(["checkout", "--", "src/b.ts"]);

    // 新 commit 后几何修改 + append 绑定新 HEAD
    writeFileSync(join(b.repo, "src", "b.ts"), "b1\nb2\nb3\nb4\n", "utf8");
    const newCommit = b.commit("extend b");
    const edited = editTour(b.repo, {
        tour: tour.id,
        edits: [
            { op: "append", steps: [{ file: "src/b.ts", line: 4, note: "新帧" }] },
            { op: "patch_step", index: 1, line: 2 },
            { op: "delete", index: 2 },
        ],
    });
    assert.equal(edited.steps.length, 2);
    assert.equal(edited.steps[0].commit, newCommit);
    assert.equal(edited.steps[1].commit, newCommit);
    assert.equal(edited.steps[1].note, "新帧");
});

test("tour: 删除剧本；播放条目解析", () => {
    const b = setupRepo();
    const tour = createTour(b.repo, {
        title: "删除",
        steps: [{ file: "src/a.ts", line: 1, note: "" }],
    });
    const summary = deleteTour(b.repo, tour.id);
    assert.equal(summary.title, "删除");
    assert.equal(listTours(b.repo).length, 0);
    assert.ok(!existsSync(join(tourDir(b.repo), `${tour.id}.json`)));

    assert.deepEqual(parseTourPlayEntry({ tourId: "t1", step: 2 }), { tourId: "t1", step: 2 });
    assert.deepEqual(parseTourPlayEntry({ tourId: "t1" }), { tourId: "t1" });
    assert.equal(parseTourPlayEntry({ tourId: "t1", step: 0 }), undefined);
    assert.equal(TOUR_PLAY_ENTRY_CUSTOM_TYPE, "vs-tour-play");
});
