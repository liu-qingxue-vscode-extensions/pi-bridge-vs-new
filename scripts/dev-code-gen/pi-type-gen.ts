#!/usr/bin/env node
import { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const currentFilePath = fileURLToPath(import.meta.url);
const rootDir = path.dirname(path.dirname(path.dirname(currentFilePath)));

const DEFAULT_TS_PATH = path.join(rootDir, "src", "types", "pi-type-gen.ts");

const pitypesrc = [
    "node_modules/@earendil-works/pi-coding-agent/dist/modes/rpc/rpc-types.d.ts",
    "node_modules/@earendil-works/pi-coding-agent/dist/modes/json-event.d.ts"
];

function createProgram() {
    const rootNames = pitypesrc.map(p => path.resolve(rootDir, p));
    for (const file of rootNames) {
        if (!fs.existsSync(file)) {
            throw new Error(`找不到文件: ${file}。请确保已安装依赖。`);
        }
    }

    const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        strict: true,
        skipLibCheck: true,
    };

    return ts.createProgram(rootNames, options);
}

/**
 * 提取指定类型的某个属性上的字符串字面量
 *
 * @param propName 要提取的属性名（默认 "type"）
 * @param memberFilter 可选的联合成员筛选器。典型用途：把 RpcResponse 里
 *        `success: false` 的兜底分支挑出去——它的 `command` 是任意 string，
 *        不该混进成功分支的 command 白名单。
 */
function extractLiterals(
    program: ts.Program,
    checker: ts.TypeChecker,
    filePath: string,
    typeName: string,
    propName: string = "type",
    memberFilter?: (memberType: ts.Type) => boolean
): string[] {
    const absPath = path.resolve(rootDir, filePath);
    const sourceFile = program.getSourceFile(absPath) || program.getSourceFiles().find(f => f.fileName.endsWith(path.basename(filePath)));

    if (!sourceFile) throw new Error(`无法找到文件: ${filePath}`);

    let targetType: ts.Type | undefined;

    function visit(node: ts.Node) {
        if (
            (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
            node.name.text === typeName
        ) {
            targetType = checker.getTypeAtLocation(node);
        }
        if (!targetType) ts.forEachChild(node, visit);
    }
    visit(sourceFile);

    if (!targetType) throw new Error(`在 ${filePath} 中找不到类型 ${typeName}`);

    const literals = new Set<string>();

    function traverseType(type: ts.Type) {
        if (type.isUnion()) {
            type.types.forEach(traverseType);
            return;
        }
        if (type.isIntersection()) {
            type.types.forEach(traverseType);
            return;
        }

        // 联合成员级别的筛选（例如只保留 success: true 的分支）
        if (memberFilter && !memberFilter(type)) return;

        const targetProp = type.getProperty(propName);
        if (!targetProp) return;

        const propDeclaration = targetProp.valueDeclaration || targetProp.declarations?.[0];
        if (!propDeclaration) return;

        const propType = checker.getTypeOfSymbolAtLocation(targetProp, propDeclaration);
        if (propType.isStringLiteral()) {
            literals.add(propType.value);
        } else if (propType.isUnion()) {
            propType.types.forEach(pt => {
                if (pt.isStringLiteral()) literals.add(pt.value);
            });
        }
        // 非字面量（如裸 string）静默跳过，由调用方决定是否需要过滤掉整个成员
    }

    traverseType(targetType);
    return Array.from(literals).sort();
}

/**
 * 判断某个联合成员是否带 `success: true` 字面量属性
 *
 * 布尔字面量类型在 TS 里是 intrinsic 类型，flags 带 BooleanLiteral，
 * 具体取值看 intrinsicName（"true" / "false"）。
 */
function hasSuccessTrue(checker: ts.TypeChecker, memberType: ts.Type): boolean {
    const prop = memberType.getProperty("success");
    if (!prop) return false;
    const decl = prop.valueDeclaration || prop.declarations?.[0];
    if (!decl) return false;
    const propType = checker.getTypeOfSymbolAtLocation(prop, decl);
    return (
        (propType.flags & ts.TypeFlags.BooleanLiteral) !== 0 &&
        (propType as any).intrinsicName === "true"
    );
}

interface GenInput {
    /** stdout: RpcResponse.type */
    rpcResponseTypes: string[];
    /** stdout: RpcResponse.command（仅 success: true 分支） */
    rpcResponseCommands: string[];
    /** stdout: RpcExtensionUIRequest.type */
    uiRequestTypes: string[];
    /** stdout: RpcExtensionUIRequest.method */
    uiRequestMethods: string[];
    /** stdout: JsonAgentSessionEvent.type */
    sessionEventTypes: string[];
}

/**
 * 只生成 stdout 方向（pi -> 客户端）的运行时白名单。
 *
 * stdin 方向（RpcCommand / RpcExtensionUIResponse）不生成：
 * 客户端接线时直接从 pi 包导入权威类型即可，没必要再复制一份。
 * 同理也不再生成 `typeof X[number]` 这类派生类型声明。
 */
function generateCode(input: GenInput): string {
    const formatArray = (arr: string[]) => arr.map(s => `  "${s}",`).join("\n");

    /** 生成单个常量数组声明 */
    const arrayBlock = (doc: string, constName: string, arr: string[]) => {
        const body = arr.length > 0 ? formatArray(arr) : "  // ⚠️ 未提取到任何字面量";
        return `${doc}
export const ${constName} = [
${body}
] as const;
`;
    };

    return `// ⚠️ 自动生成，请勿手动修改
// 生成时间: ${new Date().toLocaleString()}
// 数据来源: pi-coding-agent/dist/modes/rpc/rpc-types.d.ts
//           pi-coding-agent/dist/modes/json-event.d.ts
//

import type {
  JsonAgentSessionEvent,
  RpcExtensionUIRequest,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";

// =========================================
//  stdout-type 
// =========================================

${arrayBlock('/** RpcResponse 的 type 字段字面量 (通常只有 "response") */', "RPC_RESPONSE_TYPES", input.rpcResponseTypes)}
${arrayBlock("/** RpcExtensionUIRequest 的 type 字段字面量 (扩展 UI 请求，发生在 stdout 上) */", "EXTENSION_UI_REQUEST_TYPES", input.uiRequestTypes)}
${arrayBlock("/** JsonAgentSessionEvent 的 type 字段字面量 (流式 session 事件) */", "JSON_AGENT_SESSION_EVENT_TYPES", input.sessionEventTypes)}

/** 上面这个联合的运行时白名单 */
export const PI_STDOUT_TYPES = [
    ...RPC_RESPONSE_TYPES,
    ...EXTENSION_UI_REQUEST_TYPES,
    ...JSON_AGENT_SESSION_EVENT_TYPES,
    ] as const;
    
// =========================================
//   RpcResponse.command 和 RpcExtensionUIRequest.method
// =========================================

${arrayBlock(`/**
 * RpcResponse 的 command 字段字面量 —— 仅成功分支 (success: true)。
 *
 * ⚠️ 不包括失败分支 { type: "response"; command: string; success: false; error },
 */`, "RPC_RESPONSE_COMMANDS", input.rpcResponseCommands)}
 ${arrayBlock("/** RpcExtensionUIRequest 的 method 字段字面量 (UI 请求的九种形态) */", "EXTENSION_UI_REQUEST_METHODS", input.uiRequestMethods)}

// =========================================
//  检验 
// =========================================


/** stdout 上可能出现的全部记录 type（以 pi 包的定义为权威） */
type PiStdoutRecordType =
      | RpcResponse["type"]
      | RpcExtensionUIRequest["type"]
      | JsonAgentSessionEvent["type"];
      
/** 运行时校验：该字符串是否可能是一条 stdout 记录 */
export function isPiStdoutRecordType(s: string): s is PiStdoutRecordType {
  return (PI_STDOUT_TYPES as readonly string[]).includes(s);
}

/** 运行时校验：是否为合法的 RpcResponse.command（仅成功分支）。 */
export function isRpcResponseCommand(s: string): boolean {
  return (RPC_RESPONSE_COMMANDS as readonly string[]).includes(s);
}

/** 运行时校验：是否为合法的 RpcExtensionUIRequest.method */
export function isExtensionUIRequestMethod(s: string): s is RpcExtensionUIRequest["method"] {
  return (EXTENSION_UI_REQUEST_METHODS as readonly string[]).includes(s);
}
`;
}

const programCli = new Command();

programCli
    .name('gen-pi-types')
    .description('基于 AST 生成 pi RPC 协议 stdout 方向的运行时白名单')
    .version('1.0.0');

programCli
    .command('gen')
    .action(() => {
        console.log("🔍 正在初始化 TypeScript 编译器...");

        try {
            const program = createProgram();
            const checker = program.getTypeChecker();
            const RPC_TYPES = pitypesrc[0];
            const JSON_EVENT = pitypesrc[1];

            console.log("🔍 正在解析 RpcResponse (type / command)...");
            const rpcResponseTypes = extractLiterals(program, checker, RPC_TYPES, "RpcResponse", "type");
            // 关键：只取 success: true 的分支，把失败兜底分支（command: string）挑出去
            const rpcResponseCommands = extractLiterals(
                program, checker, RPC_TYPES, "RpcResponse", "command",
                (member) => hasSuccessTrue(checker, member)
            );

            console.log("🔍 正在解析 RpcExtensionUIRequest (type / method)...");
            const uiRequestTypes = extractLiterals(program, checker, RPC_TYPES, "RpcExtensionUIRequest", "type");
            const uiRequestMethods = extractLiterals(program, checker, RPC_TYPES, "RpcExtensionUIRequest", "method");

            console.log("🔍 正在解析 JsonAgentSessionEvent (type)...");
            const sessionEventTypes = extractLiterals(program, checker, JSON_EVENT, "JsonAgentSessionEvent", "type");

            // 任何一组为空都说明 AST 提取失效，必须报错而非静默生成空集合
            const extracted: Array<[string, string[]]> = [
                ["RpcResponse.type", rpcResponseTypes],
                ["RpcResponse.command(success)", rpcResponseCommands],
                ["RpcExtensionUIRequest.type", uiRequestTypes],
                ["RpcExtensionUIRequest.method", uiRequestMethods],
                ["JsonAgentSessionEvent.type", sessionEventTypes],
            ];
            for (const [name, arr] of extracted) {
                if (arr.length === 0) throw new Error(`${name} 没有提取到任何字面量`);
            }

            console.log("📦 正在生成代码...");
            const code = generateCode({
                rpcResponseTypes,
                rpcResponseCommands,
                uiRequestTypes,
                uiRequestMethods,
                sessionEventTypes,
            });

            const outDir = path.dirname(DEFAULT_TS_PATH);
            fs.mkdirSync(outDir, { recursive: true });
            fs.writeFileSync(DEFAULT_TS_PATH, code, "utf8");

            console.log(`\n✅ 成功！提取结果:`);
            console.log(`   RpcResponse.type:              ${rpcResponseTypes.length} 个`);
            console.log(`   RpcResponse.command(成功分支): ${rpcResponseCommands.length} 个`);
            console.log(`   RpcExtensionUIRequest.type:    ${uiRequestTypes.length} 个`);
            console.log(`   RpcExtensionUIRequest.method:  ${uiRequestMethods.length} 个`);
            console.log(`   JsonAgentSessionEvent.type:    ${sessionEventTypes.length} 个`);
            console.log(`   - 输出文件: ${DEFAULT_TS_PATH}`);
        } catch (error: any) {
            console.error(`\n❌ 生成失败: ${error.message}`);
            process.exit(1);
        }
    });

programCli.parse(process.argv);
