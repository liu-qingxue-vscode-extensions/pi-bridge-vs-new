/** 剧层面板的一条帧摘要 */
export interface TourStepView {
    index: number;
    file: string;
    line: number;
    endLine?: number;
    notePreview: string;
    commit?: string;
    commitSubject?: string;
    broken?: boolean;
    brokenReason?: string;
}

/** 剧层面板的一条剧本摘要 */
export interface TourView {
    id: string;
    title: string;
    createdAt: string;
    updatedAt?: string;
    stepCount: number;
    brokenCount: number;
    steps: TourStepView[];
}
