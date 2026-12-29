# 技术细节

<p>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/ci.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/YSamed/yalqen"><img src="https://api.scorecard.dev/projects/github.com/YSamed/yalqen/badge" alt="OpenSSF Scorecard"></a>
</p>

[README](../README.zh-CN.md) · [English](README.md) · [Türkçe](README.tr.md) · 简体中文

如何安装、更新和卸载 Yalqen，它保存哪些数据、连接哪些服务，以及如何从源码构建。功能介绍和截图请见 [yalqen.com](https://yalqen.com)。

## 系统要求

- **macOS**：搭载 Apple Silicon 的 macOS 13 Ventura 或更高版本。不支持 Intel Mac。
- **Linux**：实验性 x64 和 arm64 AppImage，也可使用 Node.js 24 从源码构建。已在 Ubuntu 和 GNOME Wayland 上进行初步测试；Chromium 沙箱需要可用的非特权用户命名空间。
- **Windows**：通过 NSIS 安装程序提供预览版，需要 x64 版 Windows 10 或更高版本。没有 arm64 安装包。请参阅[已知限制](#windows-预览版)。
- **iPhone 和 iPad**：适用于 iOS 26 或更高版本的独立测试版应用，[通过 TestFlight 提供](https://yalqen.com/ios)。它通过本地网络与您电脑上的 Yalqen 连接。其源码不在本仓库中。

## 安装

### macOS

使用 [Homebrew](https://brew.sh)：

```bash
brew install --cask YSamed/yalqen/yalqen
```

或从 [Releases](https://github.com/YSamed/yalqen/releases/latest) 下载 DMG。应用已使用 Developer ID 签名并经过公证，打开时不会出现 Gatekeeper 警告。

### Windows 预览版

打开[最新版本](https://github.com/YSamed/yalqen/releases/latest)，展开 **Assets**，下载 `Yalqen-<version>-x64.exe`。安装时可选择仅为当前用户安装，或为所有用户安装。

已知限制：

- 安装程序未经签名，Windows SmartScreen 可能会发出警告（[#462](https://github.com/YSamed/yalqen/issues/462)）。
- CI 会在 Windows 上构建并测试 Yalqen，但真实电脑上的检查仅由一位使用 x64 版 Windows 11 的志愿者完成。Windows 10 未经测试。
- 半透明玻璃窗口仅在 macOS 上可用。

### Linux 预览版

打开[最新版本](https://github.com/YSamed/yalqen/releases/latest)，展开 **Assets**。如果不确定应下载哪个 AppImage，请运行 `uname -m`：

- `x86_64`：下载 `Yalqen-<version>-x64.AppImage`。
- `aarch64`：下载 `Yalqen-<version>-arm64.AppImage`。

打开前，请使用 `chmod +x` 为下载的 AppImage 添加执行权限。

也可以在 Linux 上使用 Node.js 24 和 Git 构建：

```bash
git clone https://github.com/YSamed/yalqen.git
cd yalqen/apps/browser
npm ci
npm run package:linux -- --publish never
```

AppImage 生成于 `apps/browser/build/release/`。打开前请添加可执行权限。Chromium 沙箱需要可用的非特权用户命名空间；Yalqen 会拒绝以 `--no-sandbox` 运行。

## 更新

在 Linux 上，AppImage 会检查更新、在后台下载，并在您通过更新按钮重启或退出 Yalqen 时安装。通过重启更新已使用 x64 AppImage 在 Ubuntu 24.04 和 X11 上测试；arm64 AppImage、正常退出时安装以及 Wayland 尚未验证。0.5.13 及更早版本更新后可能不会重新打开，此时请再次打开 AppImage。如需手动更新，请关闭**设置 › 关于 › 自动检查更新**，然后下载新版 AppImage，或更新源码并重新构建。

在 Windows 上，Yalqen 会检查更新、在后台下载，并在您通过更新按钮重启或退出时安装。一位志愿者已在单用户安装和所有用户安装中确认更新提示和重启均正常；从 0.5.26 更新到 0.5.27 后，标签页和设置得以保留。

在 macOS 上，Yalqen 会在后台检查更新，并在重启时安装。如需通过 Homebrew 更新：

```bash
brew upgrade --cask yalqen
```

## 卸载

卸载应用后，[您的数据](#您的数据)仍会保留，重新安装后可以继续使用。如需一并删除数据，请删除其文件夹。

- **macOS**：运行 `brew uninstall --cask yalqen`，或退出 Yalqen 并将其移到废纸篓。`brew uninstall --zap --cask yalqen` 会把数据也移到废纸篓。
- **Windows**：打开“设置 › 应用 › 安装的应用”，找到 Yalqen 并选择“卸载”。
- **Linux**：删除 AppImage 文件。
- **安装为应用的网站**：请先在“标签页 › 已安装的Web 应用”中删除，这也会删除它们的启动器。否则请自行删除启动器：macOS 上的 `~/Applications/Yalqen Apps`，Windows“开始”菜单中的 **Yalqen Apps** 文件夹，以及 Linux 上 `~/.local/share/applications` 中的 `yalqen-app-*.desktop`。

## 您的数据

Yalqen 没有账号，也没有自己的服务器。您的数据保存在您电脑上的一个文件夹中：

| 系统    | 文件夹                                                    |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/yalqen-electron-prototype` |
| Windows | `%APPDATA%\yalqen-electron-prototype`                     |
| Linux   | `~/.config/yalqen-electron-prototype`                     |

| 内容                     | 文件                                                    | 是否加密                       |
| ------------------------ | ------------------------------------------------------- | ------------------------------ |
| 设置、打开的标签页、空间 | `settings.json`、`tabs.json`、`workspaces.json`         | 否                             |
| 历史记录                 | `history.db`（SQLite）                                  | 否                             |
| 书签、阅读列表、下载列表 | `bookmarks.json`、`reading-list.json`、`downloads.json` | 否                             |
| 网站权限                 | `permissions.json`                                      | 否                             |
| 扩展及其权限             | `extensions.json`                                       | 否                             |
| 每个网站的阅读器视图     | `reader.json`                                           | 否                             |
| 安装为应用的网站         | `web-apps.json`、`web-app-icons/`（Windows、Linux）     | 否                             |
| 扩展添加的右键菜单项目   | `extension-menus.json`                                  | 否                             |
| VPN 扩展最近设置的代理   | `extension-proxy.json`                                  | 否                             |
| 密码                     | `passwords.json`                                        | 密码已加密；网站和用户名未加密 |
| 保存的地址和银行卡       | `autofill.json`                                         | 是                             |
| Cookie                   | 位于 `Partitions/`                                      | 是                             |

- **加密**：密钥保存在 macOS 钥匙串、Windows DPAPI 或 Linux 密钥环中。把文件夹复制到另一台电脑后，加密的部分无法打开。如果 Linux 上没有密钥环，Yalqen 不会保存密码。
- **迁移到另一台电脑**：使用**设置 › 常规 › 设置文件**或**同步文件夹**，**设置 › 密码**中的**导出 CSV…** 按钮，以及书签页面上的**导出HTML 格式的书签…** 选项。CSV 文件中的密码是明文，导入后请删除该文件。
- **同步文件夹**：Yalqen 会把空间、固定标签页和设置以可读的 JSON 写入所选文件夹中的 `Yalqen Sync`。历史记录、密码、打开的标签页、AI 代理的访问权限和代理服务器设置只保留在本机。
- **配置文件**：每个已保存的配置文件在 `profiles/` 中有自己的一套上述文件。拥有独立配置文件的空间把历史记录、书签、阅读列表、密码和权限保存在 `space-data/` 中，删除空间时会一并删除。
- **私人窗口和开发者窗口**：访问记录不会写入历史。Cookie 和网站数据只保存在内存中，最后一个此类标签页或窗口关闭后即被清除。
- **损坏的文件**：Yalqen 会用上次正常启动时的 `.bak` 副本恢复设置、标签页、空间、书签、密码和自动填充数据，并把损坏的文件保留为 `.corrupt`。
- **崩溃**：不会上传任何内容。**查看 › 显示崩溃日志**会显示 `crash-log.txt`，其中不含网站名称。`Crashpad/` 中的 `.dmp` 文件可能包含页面内容，请勿分享。

## 网络连接

Yalqen 不收集使用数据。除了您打开的网站以及页面和扩展加载的内容，它还会连接：

| 服务                                              | 时间和用途                                                                                                                | 如何关闭                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 您的搜索引擎或正在输入的网站                      | 打开地址栏或输入时会提前建立连接。只有按下 Enter 后，搜索引擎才会收到您输入的文字；建议来自您自己的标签页、书签和历史记录 | 在**常规**中选择搜索引擎                                         |
| DNS                                               | 解析每个网站名称。**自动**使用系统的 DNS 服务商，对方支持时会加密                                                         | **高级 › 安全 DNS**（Cloudflare、Google、Quad9 或关闭）          |
| `raw.githubusercontent.com`、`filters.adtidy.org` | 广告拦截列表，超过 7 天时更新                                                                                             | **隐私 › 广告拦截器**                                            |
| `hole.cert.pl`、`raw.githubusercontent.com`       | 钓鱼网站列表每 5 分钟更新，恶意文件列表每天更新。页面和文件在您的电脑上检查                                               | **隐私 › 网络钓鱼和恶意下载防护**                                |
| GitHub Releases                                   | 应用更新：启动 30 秒后以及每 6 小时检查。更新组件会发送一个随机的安装 ID，Yalqen 不使用它                                 | **关于 › 自动检查更新**                                          |
| `clients2.google.com`                             | 商店扩展更新：启动 60 秒后以及每 6 小时检查                                                                               | **扩展 › 自动更新应用商店扩展**                                  |
| Google 的组件服务器                               | 首次启动时下载用于受保护视频的 Widevine 模块，之后获取其更新                                                              | 将**隐私 › 默认权限 › 受保护内容（DRM）** 设为**阻止**，然后重启 |
| Google 的下载服务器                               | 拼写检查词典，每种语言下载一次。仅限 Windows 和 Linux                                                                     | —                                                                |
| `translate.googleapis.com`                        | 翻译页面或所选文字时发送文字。右键点击所选文字时会建立连接                                                                | **常规 › 页面翻译**                                              |
| `mail.google.com`                                 | 指针停在 Gmail 标签页或收藏上时，读取未读邮件                                                                             | —                                                                |
| `api.frankfurter.dev`                             | 在地址栏输入货币换算时获取汇率。金额不会发送                                                                              | —                                                                |
| 每个动态文件夹的来源                              | 启动 15 秒后以及每 30 分钟                                                                                                | 删除动态文件夹                                                   |
| Anthropic、OpenAI 或 Google                       | 使用 AI 面板时。请见[发送的内容](../.github/SECURITY.md#agent-connection)（英文）                                         | 不使用该面板                                                     |
| 您的 iPhone                                       | 连接后，在本地网络中。请见[保护方式](../.github/SECURITY.md#iphone-link)（英文）                                          | **常规 › iPhone › 断开连接**                                     |

**高级 › 代理服务器**适用于页面、扩展和上述连接，但不包括 AI 面板和 iPhone。关闭此设置时，[VPN 扩展](#兼容性)可以覆盖相同的连接。

## 兼容性

- **Chrome 扩展**：在普通窗口中可用。在私人窗口、开发者窗口以及拥有独立配置文件的空间中不可用。扩展之后申请更多权限时，Yalqen 会显示其申请的内容，未经您允许不会授予。允许后，扩展会在几秒内重新启动，可能会要求您重新解锁；请刷新之前已打开的标签页，扩展才能在其中继续工作。有些扩展会在其按钮的菜单中添加项目，例如为某个网站启用扩展：请右键点击固定在侧边栏中的扩展，或在扩展菜单中点击其旁边的三个点。请见使用 Bitwarden、uBlock Origin Lite 和 Dark Reader 进行的 [macOS 测试](README.md#chrome-web-store-compatibility)（英文）。
- **VPN 扩展**：Yalqen 自身不提供 VPN。Chrome 网上应用店中的 VPN 扩展（例如 [Proton VPN](https://chromewebstore.google.com/detail/jplgfhpmjnbigmhklmmbgecoobifkmpa)）可以让流量通过其服务商的服务器。它覆盖安装它的那个已保存配置文件的所有窗口（包括私人窗口）以及 Yalqen 自身的连接，但不包括其他已保存的配置文件、AI 面板、iPhone 连接和电脑上的其他程序。VPN 服务器没有响应时，页面会直接失败，不会改用您的普通连接。安装扩展后请重新启动一次 Yalqen，连接 VPN 后请刷新已打开的标签页，并重新开始正在进行的下载。请见[已知限制和测试](README.md#vpn-extensions)（英文）。
- **受 DRM 保护的视频和音频**：通过 Widevine（软件，L3）播放，因此部分服务不提供 HD 或 4K。Widevine 没有 Linux arm64 模块，受保护的视频无法在该平台播放。请见[已测试的服务](README.md#drm-playback)（英文）。
- **macOS 上的通行密钥**：Yalqen 可以创建通行密钥，并用 Touch ID 解锁（**设置 › 隐私 › Touch ID 密钥**）。这些密钥保留在这台 Mac 上。iCloud 钥匙串、密码管理器或手机中的通行密钥暂不可用，因为 Apple 需要逐一批准每个浏览器（[#745](https://github.com/YSamed/yalqen/issues/745)）。

## 开发

应用位于 `apps/browser`。请在 macOS、Linux 或 Windows 上使用 Node.js 24；在 Windows 上还需要 [Git for Windows](../.github/CONTRIBUTING.md#testing-windows)。

```bash
cd apps/browser
npm ci
npm start
```

| 命令                                                  | 作用                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------- |
| `npm start`                                           | 构建并打开应用                                                   |
| `npm run dev`                                         | 打开应用；`src/renderer` 中的界面改动会立即生效                  |
| `npm run check:static`                                | Lint、格式检查和类型检查                                         |
| `npm run test:macos`、`test:windows`、`test:linux`    | 共用单元测试和对应系统的测试                                     |
| `npm run check`                                       | `check:static` 和全部单元测试；仅在 macOS 上能通过               |
| `npm run test:runtime`                                | 构建应用并在 Electron 中测试                                     |
| `npm run check:tab-organize`                          | 构建应用并端到端测试**整理标签页**命令                           |
| `npm run format`                                      | 格式化所有文件                                                   |
| `npm run bench`                                       | 测量启动、页面加载、命令栏和空闲占用                             |
| `npm run bench:backend`、`bench:interface`            | 仅测量主进程代码或仅测量界面                                     |
| `npm run package:mac`、`package:win`、`package:linux` | 构建安装包到 `build/release/`；请在末尾加上 `-- --publish never` |

Git hooks、提交信息和 Pull Request 流程请阅读 [CONTRIBUTING.md](../.github/CONTRIBUTING.md)。

## 延伸阅读

以下文档为英文：

- [架构](architecture.md)：进程、窗口、会话、目录，以及从哪里开始阅读代码
- [设计系统](design-system.md)：界面的颜色、字体、间距和动效
- [参与贡献](../.github/CONTRIBUTING.md)：环境、测试、提交和 Pull Request
- [发布流程](../apps/browser/RELEASING.md)：发布步骤、签名和更新测试
- [Linux 软件包](../packaging/README.md)：AUR 和 Flathub
- [安全策略](../.github/SECURITY.md)：报告问题、代理连接和 iPhone 连接

## 许可证

- Yalqen 基于 [MIT 许可证](../LICENSE)发布。
- 内置的第三方库和下载的过滤列表保留各自的许可证，详见 [THIRD_PARTY_NOTICES.md](../apps/browser/THIRD_PARTY_NOTICES.md)。
- Yalqen 名称和标志不在 MIT 许可证范围内。
