import { createVSLogger } from "../../logger.js";
import type { ToursActions } from "./actions.js";

const log = createVSLogger("view/tours-host");

export interface ToursHostDeps {
    actions: ToursActions;
}

export function createToursHost(deps: ToursHostDeps): (kind: string, payload?: unknown) => void {
    return (kind, payload) => {
        const data = payload && typeof payload === "object" ? (payload as { id?: unknown; step?: unknown }) : {};
        switch (kind) {
            case "openTours":
                void deps.actions.refresh();
                return;
            case "tourPlay":
                if (typeof data.id === "string" && data.id) {
                    const step = typeof data.step === "number" ? data.step : undefined;
                    void deps.actions.play(data.id, step);
                }
                return;
            case "tourDelete":
                if (typeof data.id === "string" && data.id) void deps.actions.remove(data.id);
                return;
            default:
                log.warn(`剧本面板:宿主没接的消息 kind=${kind}`);
                return;
        }
    };
}
