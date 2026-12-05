export interface PiCommand {
    name: string;
    description?: string;
    /** extension = pi.registerCommand / prompt = 模板 / skill = 技能 */
    source?: string;
}