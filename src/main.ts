
import { vscode } from "./vscode.js"
import { createVSLogger, initLogger } from "./logger.js"
import { Chat } from "./view/chat/index.js";

const log = createVSLogger("main")
export function activate(context: vscode.ExtensionContext) {
    context.subscriptions.push(initLogger());
    log.info("pi启动")

    const chat = new Chat(context.extensionUri)
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            chat.chatViewId,
            chat
        )
    );
}