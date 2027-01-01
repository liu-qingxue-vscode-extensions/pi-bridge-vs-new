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
import { createWrapperRenderer } from "./wrapper.js";
import { proposeSingleRenderer } from "./proposal-single.js";
import { createProposalModeRenderer } from "./proposal-mode.js";
import { vsTourCreateRenderer } from "./vs-tour-create.js";
import { vsTourEditRenderer } from "./vs-tour-edit.js";
import { vsTourListRenderer } from "./vs-tour-list.js";
import { vsTourDeleteRenderer } from "./vs-tour-delete.js";

registerToolRenderer(readRenderer);
registerToolRenderer(writeRenderer);
registerToolRenderer(editRenderer);
registerToolRenderer(bashRenderer);
registerToolRenderer(grepRenderer);
registerToolRenderer(findRenderer);
registerToolRenderer(lsRenderer);
registerToolRenderer(createWrapperRenderer("vs_pause"));
registerToolRenderer(createWrapperRenderer("vs_proposal_wrap"));
registerToolRenderer(proposeSingleRenderer);
registerToolRenderer(createProposalModeRenderer("vs_proposal_start", "正在开始提案监控…"));
registerToolRenderer(createProposalModeRenderer("vs_proposal_end", "正在结束提案监控…"));
registerToolRenderer(vsTourCreateRenderer);
registerToolRenderer(vsTourEditRenderer);
registerToolRenderer(vsTourListRenderer);
registerToolRenderer(vsTourDeleteRenderer);
