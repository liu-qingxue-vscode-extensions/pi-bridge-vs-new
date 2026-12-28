/**
 * tours-actions - 剧本面板的动作：列表 / 播放 / 删除
 */
import * as vscode from "vscode";
import {
    deleteTour,
    findTour,
    listTours,
    tourDir,
    tourOutline,
} from "../../bridge/tour/index.js";
import { commitSubject } from "../../bridge/tour/git.js";
import type { TourPlayer } from "../tour/player.js";
import { createVSLogger } from "../../logger.js";

const log = createVSLogger("view/tours");

export interface ToursActionsDeps {
    root: string;
    agentDir: string;
    post: (kind: string, payload: unknown) => void;
    player: TourPlayer;
    hidePanel: () => void;
}

export interface TourActionOutcome {
    ok: boolean;
    missing?: boolean;
    cancelled?: boolean;
    error?: string;
    title?: string;
}

export interface ToursActions {
    refresh(): Promise<void>;
    play(id: string, step?: number): Promise<TourActionOutcome>;
    remove(id: string): Promise<TourActionOutcome>;
}

export function createToursActions(deps: ToursActionsDeps): ToursActions {
    const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

    const refresh = async (): Promise<void> => {
        try {
            const subjectCache = new Map<string, string>();
            const subjectOf = (commit: string): string => {
                const hit = subjectCache.get(commit);
                if (hit !== undefined) return hit;
                const text = commitSubject(deps.root, commit);
                subjectCache.set(commit, text);
                return text;
            };
            const tours = listTours(deps.root, deps.agentDir).map((tour) => {
                const outline = tourOutline(tour);
                return {
                    ...outline,
                    steps: outline.steps.map((step) => ({
                        ...step,
                        commitSubject: subjectOf(step.commit),
                    })),
                };
            });
            deps.post("tours", { dir: tourDir(deps.root, deps.agentDir), tours });
        } catch (err) {
            log.error(`刷新剧本列表失败: ${errorText(err)}`);
            deps.post("tourToast", { text: `刷新失败: ${errorText(err)}`, err: true });
        }
    };

    const play = async (id: string, step?: number): Promise<TourActionOutcome> => {
        const tour = findTour(deps.root, id, deps.agentDir);
        if (!tour) {
            deps.post("tourToast", { text: `找不到剧本: ${id}`, err: true });
            return { ok: false, missing: true, error: `未找到剧本「${id}」` };
        }
        const result = await deps.player.playByKey(tour.id, step);
        if (!result.ok) {
            const error = result.error ?? "播放失败";
            deps.post("tourToast", { text: error, err: true });
            return { ok: false, error };
        }
        deps.post("tourToast", { text: `开始播放「${tour.title}」`, err: false });
        deps.hidePanel();
        return { ok: true, title: tour.title };
    };

    const remove = async (id: string): Promise<TourActionOutcome> => {
        const tour = findTour(deps.root, id, deps.agentDir);
        if (!tour) {
            deps.post("tourToast", { text: `找不到剧本: ${id}`, err: true });
            return { ok: false, missing: true, error: `未找到剧本「${id}」` };
        }
        const pick = await vscode.window.showWarningMessage(
            `删除剧本「${tour.title}」？`,
            { modal: true, detail: `共 ${tour.steps.length} 帧；不会影响代码与 Git 提交。` },
            "删除",
        );
        if (pick !== "删除") return { ok: false, cancelled: true };
        try {
            deleteTour(deps.root, tour.id, deps.agentDir);
            deps.player.stopIfTour(tour.id);
            deps.post("tourToast", { text: `已删除「${tour.title}」`, err: false });
            await refresh();
            return { ok: true, title: tour.title };
        } catch (err) {
            log.error(`删除剧本失败: ${errorText(err)}`);
            const error = `删除失败: ${errorText(err)}`;
            deps.post("tourToast", { text: error, err: true });
            return { ok: false, error };
        }
    };

    return { refresh, play, remove };
}
