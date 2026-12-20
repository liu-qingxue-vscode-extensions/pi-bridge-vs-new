#!/usr/bin/env node
import { Command } from 'commander';
import fs from 'node:fs';

import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFilePath = fileURLToPath(import.meta.url);
// 因为 currentFilePath 包含文件名，算第一层，再往外退两层就是连套三次
const rootDir = path.dirname(path.dirname(path.dirname(currentFilePath)));
const TYPE_FILE_PATH = path.join(rootDir, "pub-type", "vs-settings-type.d.ts");
const DEFAULT_FILE_PATH = path.join(rootDir, "src", "types", "vs-settings.ts");
// ---------- 类型 ----------

type PropertySchema = {
    type?: string | string[];
    default?: unknown;
    description?: string;
    enum?: unknown[];
    [key: string]: unknown;
};

type ConfigurationGroup = {
    title?: string;
    properties?: Record<string, PropertySchema>;
};

type PackageJson = {
    contributes?: {
        configuration?: ConfigurationGroup | ConfigurationGroup[];
    };
    [key: string]: unknown;
};

// ---------- 读写 ----------

function loadPkg(filePath: string): { abs: string; pkg: PackageJson } {
    const abs = path.resolve(process.cwd(), filePath);
    const pkg = JSON.parse(fs.readFileSync(abs, 'utf8')) as PackageJson;
    return { abs, pkg };
}

function savePkg(abs: string, pkg: PackageJson) {
    fs.writeFileSync(abs, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
}

function getGroups(pkg: PackageJson): ConfigurationGroup[] {
    const raw = pkg.contributes?.configuration;
    if (!raw) return [];
    return Array.isArray(raw) ? raw : [raw];
}

function collectAllProps(pkg: PackageJson): { key: string; schema: PropertySchema }[] {
    const out: { key: string; schema: PropertySchema }[] = [];
    for (const group of getGroups(pkg)) {
        for (const [key, schema] of Object.entries(group.properties ?? {})) {
            out.push({ key, schema });
        }
    }
    return out;
}

function findProp(
    pkg: PackageJson,
    key: string,
): { props: Record<string, PropertySchema> } | null {
    for (const group of getGroups(pkg)) {
        const props = group.properties ?? {};
        if (key in props) return { props };
    }
    return null;
}

function ensureProps(pkg: PackageJson): Record<string, PropertySchema> {
    if (!pkg.contributes) pkg.contributes = {};
    const groups = getGroups(pkg);

    if (groups.length === 0) {
        const g: ConfigurationGroup = { title: 'Configuration', properties: {} };
        pkg.contributes.configuration = g;
        return g.properties!;
    }

    const first = groups[0];
    if (!first.properties) first.properties = {};
    return first.properties;
}

/** 把字符串解析成 JSON 值：数字、布尔、null、对象/数组都认 */
function parseValue(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        return raw;
    }
}

// ---------- 代码生成 ----------
// 修改 toTsType, 让它能接收整个 schema
function toTsType(schema: PropertySchema): string {
    const t = schema.type;
    if (!t) return 'unknown';
    if (Array.isArray(t)) return t.map(type => {
        if (type === 'array') return 'unknown[]';
        return type;
    }).join(' | ');

    const map: Record<string, string> = {
        string: 'string',
        number: 'number',
        integer: 'number',
        boolean: 'boolean',
        null: 'null',
        object: 'Record<string, unknown>',
        array: 'unknown[]', // 默认值
    };

    // 💡 核心修复：如果是 array, 去查它的 items 是什么类型
    if (t === 'array' && schema.items) {
        const itemType = (schema.items as PropertySchema).type;
        if (itemType) {
            // 递归解析 items 的类型，比如 string -> string[]
            return `${toTsType(schema.items as PropertySchema)}[]`;
        }
    }

    return map[t] ?? 'unknown';
}

// 修改 toValueType，把整个 schema 传进去
function toValueType(schema: PropertySchema): string {
    if (schema.enum && Array.isArray(schema.enum) && schema.enum.length > 0) {
        return schema.enum.map((v) => JSON.stringify(v)).join(' | ');
    }
    return toTsType(schema);
}
function toDefaultType(schema: PropertySchema): string {
    if (schema.default === undefined) return 'undefined';
    return JSON.stringify(schema.default);
}

/**
 * 计算 fromFile 到 toFile 的相对模块说明符。
 * - 跨平台：分隔符统一为 "/"
 * - 去掉 .d.ts 扩展名
 * - 保证以 "./" 或 "../" 开头
 */
function relativeModuleSpecifier(fromFile: string, toFile: string): string {
    const rel = path
        .relative(path.dirname(fromFile), toFile)
        .replace(/\.d\.ts$/, "")
        .split(path.sep)
        .join("/");

    if (path.isAbsolute(rel)) {
        // Windows 跨盘符时 path.relative 会退回绝对路径，无法做相对导入
        throw new Error(`无法计算相对路径（跨盘符？）: ${rel}`);
    }
    return rel.startsWith(".") ? rel : "./" + rel;
}

function generateTs(pkg: PackageJson): [string, string] {
    const items = collectAllProps(pkg);
    if (items.length === 0) throw '// 没有找到任何配置项\n';

    const typeEntries = items
        .map(({ key, schema }) => `  ${JSON.stringify(key)}: ${toValueType(schema)};`)
        .join('\n');

    // 字面量类型：值原样写进 interface
    const defaultTypeEntries = items
        .map(({ key, schema }) => `  ${JSON.stringify(key)}: ${toDefaultType(schema)};`)
        .join('\n');

    // 运行时对象：值原样写进 const
    const defaultValueEntries = items
        .map(({ key, schema }) => `  ${JSON.stringify(key)}: ${toDefaultType(schema)},`)
        .join('\n');
    const typeStr = `// 自动生成，请勿手动修改（来源 package.json；重新生成: npm run gen:settings）

export interface SettingTypeMap {
${typeEntries}
}

/** 每个配置项默认值的字面量类型 */
export interface SettingDefaultMap {
${defaultTypeEntries}
}

export type SettingName = keyof SettingTypeMap;
export type SettingValue<K extends SettingName> = SettingTypeMap[K];
`
    const rel = relativeModuleSpecifier(DEFAULT_FILE_PATH, TYPE_FILE_PATH) + ".js";
    // "../../pub-type/vs-settings-type"
    const importLine = `import type { SettingTypeMap } from "${rel}";`;
    const exportLine = `export type * from "${rel}";`;

    const defaultStr = `${importLine}
${exportLine}
// 自动生成，请勿手动修改（来源 package.json；重新生成: npm run gen:settings）

/** 未配置时默认值 */
export const settingDefaults: SettingTypeMap = {
${defaultValueEntries}
};
`;

    return [typeStr, defaultStr]

}

// ---------- CLI ----------

const program = new Command();

program
    .name('conf')
    .description('管理 VS Code 扩展的 contributes.configuration')
    .version('1.0.0')
    .option('-f, --file <path>', 'package.json 路径', 'package.json');

// list
program
    .command('list')
    .description('列出所有配置项')
    .action(() => {
        const { pkg } = loadPkg(program.opts().file);
        const items = collectAllProps(pkg);

        if (items.length === 0) {
            console.log('没有配置项。');
            return;
        }

        for (const { key, schema } of items) {
            const def = schema.default === undefined ? '-' : JSON.stringify(schema.default);
            console.log(`  ${key}  (type=${schema.type ?? '?'}, default=${def})`);
        }
    });

// get
program
    .command('get <key>')
    .description('查看某个配置项')
    .action((key: string) => {
        const { pkg } = loadPkg(program.opts().file);
        const found = findProp(pkg, key);
        if (!found) {
            console.error(`找不到配置项: ${key}`);
            process.exit(1);
        }
        console.log(JSON.stringify(found.props[key], null, 2));
    });

// set-default
program
    .command('set-default <key> <value>')
    .description('修改配置项的默认值，value 会被解析成 JSON')
    .action((key: string, value: string) => {
        const { abs, pkg } = loadPkg(program.opts().file);
        const found = findProp(pkg, key);
        if (!found) {
            console.error(`找不到配置项: ${key}`);
            process.exit(1);
        }
        found.props[key].default = parseValue(value);
        savePkg(abs, pkg);
        console.log(`已设置 ${key}.default = ${JSON.stringify(found.props[key].default)}`);
    });

// set-desc
program
    .command('set-desc <key> <text>')
    .description('修改配置项的描述')
    .action((key: string, text: string) => {
        const { abs, pkg } = loadPkg(program.opts().file);
        const found = findProp(pkg, key);
        if (!found) {
            console.error(`找不到配置项: ${key}`);
            process.exit(1);
        }
        found.props[key].markdownDescription = text;
        delete found.props[key].description;
        savePkg(abs, pkg);
        console.log(`已更新 ${key} 的 markdownDescription`);
    });

// set-type
program
    .command('set-type <key> <type>')
    .description('修改配置项类型，如 boolean / number / string / array')
    .action((key: string, type: string) => {
        const { abs, pkg } = loadPkg(program.opts().file);
        const found = findProp(pkg, key);
        if (!found) {
            console.error(`找不到配置项: ${key}`);
            process.exit(1);
        }
        found.props[key].type = type;
        savePkg(abs, pkg);
        console.log(`已设置 ${key}.type = ${type}`);
    });

// add
program
    .command('add <key>')
    .description('添加一个配置项')
    .option('-t, --type <type>', '类型', 'string')
    .option('-d, --default <value>', '默认值')
    .option('--desc <text>', '描述')
    .action((key: string, opts: { type: string; default?: string; desc?: string }) => {
        const { abs, pkg } = loadPkg(program.opts().file);

        if (findProp(pkg, key)) {
            console.error(`配置项已存在: ${key}`);
            process.exit(1);
        }

        const props = ensureProps(pkg);
        const schema: PropertySchema = { type: opts.type };

        if (opts.default !== undefined) schema.default = parseValue(opts.default);
        if (opts.desc) schema.description = opts.desc;

        props[key] = schema;
        savePkg(abs, pkg);
        console.log(`已添加 ${key}`);
    });

// remove
program
    .command('remove <key>')
    .alias('rm')
    .description('删除一个配置项')
    .action((key: string) => {
        const { abs, pkg } = loadPkg(program.opts().file);
        const found = findProp(pkg, key);
        if (!found) {
            console.error(`找不到配置项: ${key}`);
            process.exit(1);
        }
        delete found.props[key];
        savePkg(abs, pkg);
        console.log(`已删除 ${key}`);
    });

// gen
program
    .command('gen')
    .description('生成 TypeScript 类型定义')
    .action(() => {
        const { pkg } = loadPkg(program.opts().file);
        const [typeCode, defaultCode] = generateTs(pkg);

        fs.writeFileSync(TYPE_FILE_PATH, typeCode, 'utf8');
        fs.writeFileSync(DEFAULT_FILE_PATH, defaultCode, 'utf8');
        console.log(`类型已写入 ${TYPE_FILE_PATH}`);
        console.log(`默认值已写入 ${DEFAULT_FILE_PATH}`);
    });

// check: 编译流水线用（改了 package.json 忘记重新生成 → 直接报错）
program
    .command('check')
    .description('检查生成文件是否与 package.json 同步（过期则退出码 1）')
    .action(() => {
        const { pkg } = loadPkg(program.opts().file);
        const [typeCode, defaultCode] = generateTs(pkg);
        const stale: string[] = [];
        const same = (file: string, want: string): void => {
            const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
            if (cur !== want) stale.push(file);
        };
        same(TYPE_FILE_PATH, typeCode);
        same(DEFAULT_FILE_PATH, defaultCode);
        if (stale.length) {
            console.error('设置生成文件与 package.json 不同步，请运行: npm run gen:settings');
            for (const f of stale) console.error('  - ' + path.relative(rootDir, f));
            process.exit(1);
        }
        console.log('设置生成文件已同步 ✓');
    });

program.parse();