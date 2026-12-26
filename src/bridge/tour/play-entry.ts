/**
 * tour/play-entry - vs-tour-play 自定义条目解析
 */
import { isRecord } from "./storage.js";

export const TOUR_PLAY_ENTRY_CUSTOM_TYPE = "vs-tour-play";

export function parseTourPlayEntry(data: unknown): { tourId: string; step?: number } | undefined {
    if (!isRecord(data) || typeof data.tourId !== "string" || !data.tourId.trim()) return undefined;
    if (data.step !== undefined) {
        if (typeof data.step !== "number" || !Number.isInteger(data.step) || data.step < 1) return undefined;
        return { tourId: data.tourId.trim(), step: data.step };
    }
    return { tourId: data.tourId.trim() };
}
