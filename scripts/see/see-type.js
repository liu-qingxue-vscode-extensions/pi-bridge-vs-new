import { Project, TypeFormatFlags } from "ts-morph";
import prettier from "prettier";

const project = new Project({ compilerOptions: { skipLibCheck: true, noEmit: true } });
project.addSourceFilesAtPaths("node_modules/@earendil-works/**/*.d.ts");

const sourceFile = project.getSourceFileOrThrow(
    "./node_modules/@earendil-works/pi-coding-agent/dist/modes/json-event.d.ts"
);
const targetType = sourceFile.getTypeAliasOrThrow("JsonAgentSessionEvent");
const rootType = targetType.getType();

const flags =
    TypeFormatFlags.NoTruncation |
    TypeFormatFlags.InTypeAlias |
    TypeFormatFlags.MultilineObjectLiterals;

const MAX_DEPTH = 10;

function typeKey(type) {
    const alias = type.getAliasSymbol();
    if (alias) return `alias:${alias.getName()}`;
    const id = type.compilerType?.id;
    return id !== undefined ? `id:${id}` : null;
}

function safeText(type) {
    try {
        return type.getText(undefined, flags);
    } catch {
        return "/* unprintable */";
    }
}

// 关键改动：rootAliasName 参数，根别名不解包
function expandType(type, depth = 0, seen = new Set(), rootAliasName = null) {
    if (depth > MAX_DEPTH) {
        const alias = type.getAliasSymbol();
        return alias ? `${alias.getName()} /* max depth */` : "/* max depth */";
    }

    const key = typeKey(type);
    if (key && seen.has(key)) {
        const alias = type.getAliasSymbol();
        return alias ? alias.getName() : "/* recursive */";
    }
    const nextSeen = key ? new Set(seen).add(key) : seen;

    // 解别名，但跳过根别名
    const alias = type.getAliasSymbol();
    if (alias && alias.getName() !== rootAliasName) {
        const decls = alias.getDeclarations();
        if (decls.length > 0) {
            return expandType(decls[0].getType(), depth, nextSeen, rootAliasName);
        }
    }

    if (type.isUnion()) {
        return type.getUnionTypes().map((t) => expandType(t, depth, nextSeen, rootAliasName)).join(" | ");
    }
    if (type.isIntersection()) {
        return type.getIntersectionTypes().map((t) => expandType(t, depth, nextSeen, rootAliasName)).join(" & ");
    }

    const elem = type.getArrayElementType();
    if (elem) {
        return `Array<${expandType(elem, depth, nextSeen, rootAliasName)}>`;
    }

    if (type.isObject() || type.isInterface()) {
        const props = type.getApparentProperties();
        if (props.length === 0) return safeText(type);

        const indent = "  ".repeat(depth + 1);
        const closing = "  ".repeat(depth);
        const lines = props.map((p) => {
            const decl = p.getDeclarations()[0];
            const pt = decl ? p.getTypeAtLocation(decl) : p.getTypeAtLocation(targetType);
            const opt = p.isOptional() ? "?" : "";
            return `${indent}${p.getName()}${opt}: ${expandType(pt, depth + 1, nextSeen, rootAliasName)};`;
        });
        return `{\n${lines.join("\n")}\n${closing}}`;
    }

    return safeText(type);
}

async function main() {
    const rootAliasName = rootType.getAliasSymbol()?.getName() ?? null;
    const expanded = expandType(rootType, 0, new Set(), rootAliasName);
    const raw = `type JsonAgentSessionEvent = ${expanded};\n`;
    const pretty = await prettier.format(raw, {
        parser: "typescript",
        printWidth: 100,
        singleQuote: true,
    });
    console.log(pretty);
}

main().catch(console.error);