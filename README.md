# Pluto 0.8

[中文](#中文) · [English](#english)

---

## 中文

Pluto 是 Codex 的桌面应用：多个对话并排摆开，可以同时照看。它通过官方 Codex 工作，用的是你在 Codex 里登录的账号。

这个仓库是 Pluto 0.8 的源码快照。0.8 只给少数朋友试用，安装包没有签名，也没有经过 Apple 公证。

### 需要什么

- Apple 芯片（M 系列）的 Mac，或 64 位（x64）的 Windows。
- 官方 Codex，并且已经登录：Mac 上是 ChatGPT App 或 Codex App，Windows 上是 Microsoft Store 里的 Codex App。
- 从源码构建：Node.js 24 和 npm；开发时运行 Core 需要 Python 3.13（`python3`）。

### 构建和运行

```bash
npm ci
npm run build      # 类型检查 + 构建界面到 dist/
npm run app        # 用这份代码直接打开 Pluto
```

打包成安装包（Mac 包在 Mac 上打，Windows 包在 Windows 上打）：

```bash
npm run pack:python      # 下载打进安装包的 Python（python-build-standalone）
npm run pack:toolsets    # 下载 electron-builder 需要的工具
npm run pack:mac:dist    # 或 pack:win:dist；输出在 out/pack.noindex/dist/
```

`dist` 版是给别人用的版本：不带演示数据，打包时会扫描有没有个人信息。
你自己的名字、电脑名之类，可以写进 `tools/pack/personal-words.local.txt`（每行 `类别 词`，不进 git），扫描时一起查。

### Pluto 会自己发的请求

Pluto 会自己向 Codex 发一些请求，计入你的 Codex 用量：智能摘要、错误翻译、新对话的标题（默认开），
给以前的对话补标题（默认关）。都可以在设置里关掉，详见 [packaging/INSTALL-FRIENDS.md](packaging/INSTALL-FRIENDS.md)。

### 说明

- `core/` 里的 Core 复用你已安装的官方 App 里的组件（Codex CLI 等），通过它们使用你的 Codex 登录。
- 浏览器工具里「官方浏览器扩展」那一项需要官方 App 的工具清单 `core/adapters/browser/official-tools.json`。
  这份清单来自官方 App，所以不在这个仓库里。没有它，Core 照常运行，只是不提供这一项。
- 语音（`core/adapters/voice/`）在 0.8 里是关闭的。

### 目录

| 目录 | 内容 |
| --- | --- |
| `src/` | 界面（React + TypeScript） |
| `electron/` | Electron 主进程：窗口、菜单、和 Core 之间的连接 |
| `core/` | Core（Python）：连接官方 Codex 的 App Server，管理对话和工具 |
| `build/`、`tools/pack/`、`electron-builder.config.cjs` | 打包 |
| `public/` | 字体和行星贴图 |

### 许可

代码采用 [MIT 许可](LICENSE)。第三方素材：

- Caveat 字体：SIL Open Font License 1.1，见 [public/fonts/CREDITS.md](public/fonts/CREDITS.md)。
- 行星贴图：Solar System Scope（CC BY 4.0，基于 NASA 数据）和 NASA 的公有领域图片，见 [public/tex/CREDITS.md](public/tex/CREDITS.md)。

Pluto 不是 OpenAI 的产品。Codex、ChatGPT 是 OpenAI 的商标。

---

## English

Pluto is a desktop app for Codex: lay several conversations side by side and keep an eye on all of them. It works
through the official Codex, with the account you signed in to there.

This repository is a source snapshot of Pluto 0.8. Version 0.8 is for a few friends to try. Its installers are not
signed, and the Mac build is not notarized by Apple.

### Requirements

- A Mac with Apple silicon (M series), or 64-bit (x64) Windows.
- The official Codex, signed in: the ChatGPT app or the Codex app on a Mac, the Codex app from the Microsoft Store on
  Windows.
- To build from source: Node.js 24 and npm. Running Core from source needs Python 3.13 (`python3`).

### Build and run

```bash
npm ci
npm run build      # type check + build the interface into dist/
npm run app        # open Pluto from this checkout
```

Installers (build the Mac one on a Mac and the Windows one on Windows):

```bash
npm run pack:python      # download the Python that ships inside the app (python-build-standalone)
npm run pack:toolsets    # download the tools electron-builder needs
npm run pack:mac:dist    # or pack:win:dist; output in out/pack.noindex/dist/
```

The `dist` edition is the one to give to other people: no demo data, and the build is scanned for personal data. Put
your own words (your name, your computers' names) in `tools/pack/personal-words.local.txt`, one `class word` per line;
git ignores that file, and the scan looks for those words too.

### Requests Pluto sends on its own

Pluto sends some requests to Codex by itself, and they count toward your Codex usage: smart summaries, error
translations and titles for new conversations (on by default), and titles for older conversations (off by default).
Each can be turned off in Settings; see [packaging/INSTALL-FRIENDS.md](packaging/INSTALL-FRIENDS.md).

### Notes

- Core (`core/`) reuses components of the official app you installed (the Codex CLI and others) and uses your Codex
  sign-in through them.
- The "official browser extension" provider among the browser tools needs the official app's tool list,
  `core/adapters/browser/official-tools.json`. That list comes from the official app, so it is not in this
  repository. Without it Core runs as usual and leaves that provider out.
- Voice (`core/adapters/voice/`) is turned off in 0.8.

### Layout

| Folder | What it holds |
| --- | --- |
| `src/` | The interface (React + TypeScript) |
| `electron/` | The Electron main process: windows, menus, the link to Core |
| `core/` | Core (Python): talks to the official Codex App Server, runs conversations and tools |
| `build/`, `tools/pack/`, `electron-builder.config.cjs` | Packaging |
| `public/` | Fonts and planet textures |

### License

The code is under the [MIT License](LICENSE). Third-party assets:

- Caveat font: SIL Open Font License 1.1, see [public/fonts/CREDITS.md](public/fonts/CREDITS.md).
- Planet textures: Solar System Scope (CC BY 4.0, based on NASA data) and NASA public-domain imagery, see
  [public/tex/CREDITS.md](public/tex/CREDITS.md).

Pluto is not an OpenAI product. Codex and ChatGPT are trademarks of OpenAI.
