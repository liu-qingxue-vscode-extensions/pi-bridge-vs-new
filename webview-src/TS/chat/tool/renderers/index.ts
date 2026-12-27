/**
 * 内置工具渲染器注册（新增工具：写一个 renderer 文件，然后在这里加一行 register）
 */
import { registerToolRenderer } from "../registry.js";
import { bashRenderer } from "./bash.js";
import { grepRenderer } from "./grep.js";
import { findRenderer } from "./find.js";
import { lsRenderer } from "./ls.js";
import { editRenderer } from "./edit.js";
import { readRenderer } from "./read.js";
import { writeRenderer } from "./write.js";
import { vsPauseRenderer } from "./vs-pause.js";

registerToolRenderer(readRenderer);
registerToolRenderer(writeRenderer);
registerToolRenderer(editRenderer);
registerToolRenderer(bashRenderer);
registerToolRenderer(grepRenderer);
registerToolRenderer(findRenderer);
registerToolRenderer(lsRenderer);
registerToolRenderer(vsPauseRenderer);
