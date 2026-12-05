# pi-bridge-vs
<p align="center">
  <a href="README_EN.md">English</a> | <b>简体中文</b>
</p>

**让 VS Code 成为 [Pi](https://github.com/earendil-works/pi) 的前端,尝试让派获得更强的前端表现力,并且尝试找寻AI coding与手写编程平衡点**

Pi 是一个跑在终端里的 AI 编码代理,他的特点是拓展性
这个扩展把它的会话搬进 VS Code 侧边栏
聊天气泡,工具调用,会话管理,命令栏全都在编辑器里,尝试让 Pi 获得更强的**前端表现力**

未来尝试探索 **AI coding 与手写编程的平衡点**,因此选择 VS Code/VS Codium

---

## 基本框架

```mermaid
graph TD
    subgraph Frontend["前端 (Webview 沙箱环境)"]
        UI["HTML / CSS / TS"]
    end

    subgraph Host["后端 (Extension Host)"]
        Ext["extension.ts"]
    end

    subgraph Child["独立进程环境"]
        Pi["pi 子进程"]
    end

    UI -->|"1. postMessage"| Ext
    Ext -->|"2. 回传数据"| UI

    Ext -->|"3. stdin.write"| Pi
    Pi -->|"4. stdout.on"| Ext
```

## 特性

### 渲染

#### 正文渲染


#### 工具渲染

#### 跳转编辑器


## 安装

暂时缺少脚本

## 使用

1. 确保 `pi` 在 PATH 里(或者设置 `pi-bridge.piCliPath` 指向它)
2. 点侧边栏的 Pi 图标
3. 直接在输入框里对话 - 工具调用会实时渲染成上面那些气泡

## 配置

**强调自由哲学**
设置里搜 `pi-bridge` 有 19 组(样式几乎全部可调).常改的几项:

| 配置 | 默认 | 说明 |
|---|---|---|
| `pi-bridge.piCliPath` | `""` | `pi` 可执行文件路径(留空则用 PATH 里的) |
| `pi-bridge.style.toolFold` | 见上 | 工具块收起时显示多少 |
| `pi-bridge.style.codeAutoFit` | `true` | 代码块过宽时自动缩小字号(否则横向滚动) |
| `pi-bridge.style.bashBg` | `#000000` | bash 块的底色(清空则跟随主题) |
| `pi-bridge.style.centerColumn` | `false` | 内容列居中 |
| `pi-bridge.style.bubbleWidth` | `88` | 气泡最大宽度(%) |
| `pi-bridge.debug.enabled` | `true` | 调试板(`Ctrl+Alt+D`) |

## 架构速览

```text
root/
├── pub-type/                // 前后端通用type
├── scripts
│   ├── dev-code-gen/          // 生成代码的脚本
│   ├── f5/                      // 详见f5.mjs
│   ├── f5.mjs
│   └── tsconfig.json
├── src
│   ├── logger.ts
│   ├── main.ts
│   ├── tsconfig.json
│   ├── types
│   ├── view
│   │   ├── chat
│   │   │   └── index.ts
│   │   └── html-loader.ts
│   └── vscode.ts
├── svg               // 图标
└── webview-src               // 前端
    ├── chat.css
    ├── chat.html
    ├── chat.ts            // webview 三件套若干
    ├── .......css
    ├── .......html
    ├── ........ts               
    ├── css/                 // css依赖(打包)
    ├── TS/                   // TS的依赖(打包)
    └── tsconfig.json

```


## 开发

```bash
npm run compile    # 检查 + tsc + 单测 + 打包 webview(F5 前会自动跑)
npm run watch      # tsc 监听
```

`compile` 里串了几个守门脚本,任何一步失败都会拦住构建:

| 脚本 | 守什么 |
|---|---|
| `check-html.mjs` | HTML 里的元素 id 与 JS 引用是否对得上 |
| `check-style-vars.mjs` | 声明的样式变量有没有人消费(三环:声明→映射→消费) |
| `check-patch-reverse.mjs` | diff 反推算法(7 个用例,含真实数据) |

**开发日志在 `docs/batches/`** - 每轮一个文件,记录了当时的取舍和踩的坑
(比如"为什么用库而不是手写解析","为什么 CSS 变量里不能用分号当分隔符").
`docs/ITERATION.md` 是当前位置的索引.

## 许可

[AGPL-3.0](LICENSE)
