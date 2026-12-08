import { post } from "../post.js";
import { btnReload } from "./dom.js"

export function setupTop() {
    // 重启 pi:应用最新启动参数(改了 pi-bridge.launchArgs 后点它 )
    //   为什么需要?启动参数只影响 spawn 时刻 → 必须重启进程才能生效
    btnReload.addEventListener("click", () => {
        post({ kind: "reloadPi" });
    });
}