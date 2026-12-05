# Pluto 0.8 安装说明 · Install guide

[中文](#中文) · [English](#english)

---

## 中文

Pluto 是 Codex 的桌面应用：多个对话并排摆开，可以同时照看。它通过官方 Codex 工作，用的是你在 Codex 里登录的账号。

### 开始之前

- **需要官方 Codex，并且已经登录：**
  - Mac：ChatGPT App 或 Codex App，在其中登录 Codex。
  - Windows：Microsoft Store 里的 Codex App，在其中登录。
- Mac 版只能在 Apple 芯片（M 系列）的 Mac 上运行；Windows 版是 64 位（x64）。
- Pluto 发出的请求会计入你的 Codex 用量，见下面的[自动请求](#自动请求)。

### 在 Mac 上安装

这一版没有经过 Apple 公证，所以第一次打开要在系统设置里允许一次。

1. 打开 `Pluto-…-arm64.dmg`，把 Pluto 拖进「应用程序」文件夹。
2. 在「应用程序」里打开 Pluto。macOS 会提示 **未打开“Pluto”**（Apple无法验证“Pluto”是否包含可能危害Mac安全或泄漏隐私的恶意软件）。点 **完成**，不要点「移到废纸篓」。
3. 打开 **系统设置 › 隐私与安全**，往下滚到 **安全性**，那里写着 **已阻止“Pluto”以保护Mac。** 点旁边的 **仍要打开**。
4. 再弹出 **打开“Pluto”？** 时，点 **仍要打开**，再按提示输入这台 Mac 的登录密码或用触控 ID。

之后就能像平常一样打开 Pluto。如果 macOS 说 **“Pluto”已损坏，无法打开。**，说明下载的文件不完整，请重新下载；还是这样的话，联系把 Pluto 发给你的人。

### 在 Windows 上安装

这个安装程序没有数字签名，所以 Windows 会先拦一下。

1. 双击 `Pluto-Setup-…-x64.exe`。
2. 出现 **Windows 已保护你的电脑** 时，点 **更多信息**，再点 **仍要运行**。
3. Pluto 只装给当前用户，不需要管理员权限。装好后会自动打开，桌面和开始菜单里也有 Pluto。

### 第一次打开

Pluto 会先显示一份欢迎说明：需要什么、会自动发出哪些请求、在哪里关掉。
没装 Codex 或没登录时，说明里会直接告诉你；装好并登录后回到 Pluto，点 **重试**。
看完点 **知道了**，以后不会再自动出现；想再看，在 **设置 › 关于 › 欢迎说明** 里点 **显示**。

设置在 Mac 上用 ⌘, 打开，在 Windows 上用 Ctrl+, 打开。

### 自动请求

这些请求由 Pluto 自己发给 Codex，会计入你的 Codex 用量。

- **智能摘要**（默认开）：对话切换成摘要时，用几句话总结它做了什么；长对话索引里每一段的摘要；
  编辑抽屉时给名牌起短名字。\
  在哪关：设置 › Organic › 智能摘要 › 生成智能摘要（同一处可以设每日上限）。
- **错误翻译**（默认开）：Codex 报错时，用好懂的话再说一遍。\
  在哪关：同一个开关，设置 › Organic › 智能摘要 › 生成智能摘要。
- **新对话的标题**（默认开）：在 Pluto 里新开的对话，发出第一条消息后起一个简短的标题。\
  在哪关：设置 › Organic › 对话标题 › 自动给新对话起标题。
- **给以前的对话补标题**（默认**关**）：在 Pluto 里开始、仍是临时名字的对话，每天最多 20 个。\
  在哪关：设置 › Organic › 对话标题 › 给以前的对话补标题。

**标题会写进 Codex。** Pluto 起的标题保存在 Codex 里，所以在 ChatGPT 和 Codex App 里也会显示（Windows 上是 Codex App）；卸载 Pluto 后它们还在，可以在 Codex 里改名。

### 数据放在哪

- Mac：`~/Library/Application Support/Pluto`，其中 Core 的数据在 `Core` 文件夹里。
- Windows：`%APPDATA%\Pluto`，其中 Core 的数据在 `%APPDATA%\Pluto\Core`，崩溃报告在 `%APPDATA%\Pluto\crashes`。

这里放的是 Pluto 的设置、缓存，以及它运行时的记录（可能包含对话内容）。对话本身保存在 Codex 里。
Pluto 不会自己删除 Codex 的数据，卸载 Pluto 也不会动 Codex 和你的对话；
只有你在 Pluto 里亲手归档或删除对话时，才会在 Codex 里归档或删除。

### 卸载

**Mac**

1. 退出 Pluto（⌘Q）。
2. 在「应用程序」里把 Pluto 移到废纸篓。
3. 删除数据文件夹：在访达里选 **前往 › 前往文件夹…**（⇧⌘G），输入 `~/Library/Application Support/Pluto`，把打开的这个 Pluto 文件夹移到废纸篓。
4. 可选：macOS 还会留下一个很小的设置文件 `~/Library/Preferences/com.organiccodex.pluto.plist`，也可以一起删掉。
   系统临时文件夹里的显卡缓存由 macOS 自己清理。

**Windows**

1. 关闭 Pluto。
2. 打开 **设置 › 应用 › 安装的应用**，找到 **Pluto 0.8.0**，点右边的 **…** › **卸载**（Windows 10 是 **设置 › 应用 › 应用和功能**）。
3. 删除数据文件夹：在文件资源管理器的地址栏输入 `%APPDATA%` 并回车，删除里面的 `Pluto` 文件夹。
4. 可选：安装程序会在 `%LOCALAPPDATA%\organic-codex-webui-updater` 里存一份自己的副本（约 130 MB），卸载时不会删掉它，可以手动删除这个文件夹。

---

## English

Pluto is a desktop app for Codex: many chats side by side, so you can follow them all at once. It works through the
official Codex, with the account you signed in to there.

### Before you start

- **Pluto needs the official Codex, signed in:**
  - Mac: the ChatGPT app or the Codex app, signed in to Codex.
  - Windows: the Codex app from the Microsoft Store, signed in.
- The Mac version runs on Macs with Apple silicon (M-series) only; the Windows version is 64-bit (x64).
- Pluto's requests count toward your Codex usage; see [Automatic requests](#automatic-requests) below.

### Install on a Mac

This version is not notarized by Apple, so the first open needs one approval in System Settings.

1. Open `Pluto-…-arm64.dmg` and drag Pluto into the Applications folder.
2. Open Pluto from Applications. macOS says **“Pluto” Not Opened** (Apple could not verify “Pluto” is free of malware
   that may harm your Mac or compromise your privacy). Click **Done**, not Move to Trash.
3. Open **System Settings › Privacy & Security** and scroll down to **Security**. It says **“Pluto” was blocked to
   protect your Mac.** Click **Open Anyway** next to it.
4. When **Open “Pluto”?** appears, click **Open Anyway**, then enter your Mac's login password or use Touch ID.

From then on Pluto opens like any other app. If macOS says **“Pluto” is damaged and can’t be opened.**, the download
is incomplete: download it again, and if that doesn't help, ask the person who sent you Pluto.

### Install on Windows

The installer is not signed, so Windows stops it once.

1. Double-click `Pluto-Setup-…-x64.exe`.
2. When **Windows protected your PC** appears, click **More info**, then **Run anyway**.
3. Pluto installs for your user only, without administrator rights. It opens when the install finishes, and it is on
   the desktop and in the Start menu.

### The first start

Pluto first shows a welcome guide: what it needs, which requests it makes on its own, and where to turn them off. If
Codex is missing or you are not signed in, the guide says so; install it or sign in, come back to Pluto and press
**Try again**. **Got it** closes the guide for good; to see it again, go to **Settings › About › Welcome guide** and
click **Show**.

Settings opens with ⌘, on a Mac and Ctrl+, on Windows.

### Automatic requests

Pluto sends these to Codex on its own. They count toward your Codex usage.

- **Smart summaries** (on by default): sums up what a chat did when it moves into a brief; summaries of each stage
  in a long chat's index; short names for the name tags while you edit the drawer.\
  Turn off: Settings › Organic › Smart summary › Generate smart summaries (a daily limit is there too).
- **Error translation** (on by default): retells a Codex error in plain words.\
  Turn off: the same switch, Settings › Organic › Smart summary › Generate smart summaries.
- **Titles for new chats** (on by default): names a chat started in Pluto from your first message.\
  Turn off: Settings › Organic › Chat titles › Name new chats automatically.
- **Titles for earlier chats** (**off** by default): names chats started in Pluto that still have a placeholder name,
  at most 20 a day.\
  Turn off: Settings › Organic › Chat titles › Name earlier chats.

**Titles are written into Codex.** A title Pluto writes is saved in Codex, so it also shows in ChatGPT and the Codex
app (on Windows, the Codex app). It stays after you uninstall Pluto; you can rename the chat in Codex.

### Where your data is

- Mac: `~/Library/Application Support/Pluto`, with Core's data in its `Core` folder.
- Windows: `%APPDATA%\Pluto`, with Core's data in `%APPDATA%\Pluto\Core` and crash reports in
  `%APPDATA%\Pluto\crashes`.

This folder holds Pluto's settings, caches and the records of its runs (which can include text from your chats). The
chats themselves live in Codex. Pluto never deletes Codex's data on its own, and uninstalling Pluto leaves Codex and
your chats as they are; only when you archive or delete a chat in Pluto yourself is it archived or deleted in Codex.

### Uninstall

**Mac**

1. Quit Pluto (⌘Q).
2. Move Pluto from Applications to the Trash.
3. Remove the data folder: in Finder choose **Go › Go to Folder…** (⇧⌘G), enter
   `~/Library/Application Support/Pluto`, and move that Pluto folder to the Trash.
4. Optional: macOS also keeps a tiny settings file, `~/Library/Preferences/com.organiccodex.pluto.plist`; you can
   delete it too. A graphics cache in the system's temporary folder is cleaned up by macOS.

**Windows**

1. Close Pluto.
2. Open **Settings › Apps › Installed apps**, find **Pluto 0.8.0**, click **…** next to it, then **Uninstall** (on
   Windows 10: **Settings › Apps › Apps & features**).
3. Remove the data folder: type `%APPDATA%` in File Explorer's address bar, press Enter, and delete the `Pluto` folder
   there.
4. Optional: the installer keeps a copy of itself (about 130 MB) in `%LOCALAPPDATA%\organic-codex-webui-updater`.
   Uninstalling does not remove it; you can delete that folder yourself.
