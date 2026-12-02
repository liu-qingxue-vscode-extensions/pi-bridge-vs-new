declare function acquireVsCodeApi(): {
    getState(): unknown;
    setState(state: unknown): void;
};

const _vscode = acquireVsCodeApi();

const vsState = {
    get: _vscode.getState,
    set: _vscode.setState
}


