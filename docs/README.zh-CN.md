# 技术细节

<p>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/ci.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/YSamed/yalqen"><img src="https://api.scorecard.dev/projects/github.com/YSamed/yalqen/badge" alt="OpenSSF Scorecard"></a>
</p>

[README](../README.zh-CN.md) · [English](README.md) · [Türkçe](README.tr.md) · 简体中文

## 系统要求

- **macOS：**搭载 Apple Silicon 的 macOS 13 Ventura 或更高版本。不支持 Intel Mac。
- **Linux：**实验性 x64 和 arm64 AppImage，也可使用 Node.js 24 从源码构建。已在 Ubuntu 和 GNOME Wayland 上进行初步测试；Chromium 沙箱需要可用的非特权用户命名空间。
- **Windows：**通过 NSIS 安装程序提供预览版，需要 x64 版 Windows 10 或更高版本。没有 arm64 安装包。请参阅[已知限制](#windows-预览版)。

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

打开前，请使用 `chmod +x` 为下载的 AppImage 添加执行权限。旧版本可能没有 Linux 安装包。

也可以在 Linux 上使用 Node.js 24 和 Git 构建：

```bash
git clone https://github.com/YSamed/yalqen.git
cd yalqen/apps/browser
npm ci
npm run package:linux
```

AppImage 生成于 `apps/browser/build/release/`。打开前请添加可执行权限。Chromium 沙箱需要可用的非特权用户命名空间；Yalqen 会拒绝以 `--no-sandbox` 运行。

## 更新

在 Linux 上，AppImage 会检查更新、在后台下载，并在您通过更新按钮重启或退出 Yalqen 时安装。通过重启更新已使用 x64 AppImage 在 Ubuntu 24.04 和 X11 上测试；arm64 AppImage、正常退出时安装以及 Wayland 尚未验证。0.5.13 及更早版本更新后可能不会重新打开，此时请再次打开 AppImage。如需手动更新，请关闭**设置 › 关于 › 自动检查更新**，然后下载新版 AppImage，或更新源码并重新构建。

在 Windows 上，Yalqen 会检查更新、在后台下载，并在您通过更新按钮重启或退出时安装。一位志愿者已在单用户安装和所有用户安装中确认更新提示和重启均正常；从 0.5.26 更新到 0.5.27 后，标签页和设置得以保留。

在 macOS 上，Yalqen 会在后台检查更新，并在重启时安装。如需通过 Homebrew 更新：

```bash
brew upgrade --cask yalqen
```

## 卸载（macOS）

使用 Homebrew 卸载并删除其数据：

```bash
brew uninstall --zap --cask yalqen
```

不使用 Homebrew 时，退出 Yalqen 并将其移到废纸篓。配置文件数据位于 `~/Library/Application Support/yalqen-electron-prototype`。

## 开发

应用位于 `apps/browser`。请在 macOS 或 Linux 上使用 Node.js 24，以与贡献环境和 CI 保持一致。

```bash
cd apps/browser
npm ci
npm start
```

| 命令                    | 作用                           |
| ----------------------- | ------------------------------ |
| `npm run check`         | Lint、格式检查、类型检查和测试 |
| `npm test`              | 仅运行测试                     |
| `npm run bench`         | 启动、页面加载和空闲性能测试   |
| `npm run package:mac`   | 构建 macOS 应用包              |
| `npm run package:linux` | 构建实验性 Linux AppImage      |

Git hooks、提交信息和 Pull Request 流程请阅读 [CONTRIBUTING.md](../.github/CONTRIBUTING.md)。

## 延伸阅读

- [架构](architecture.md)
- [安全策略](../.github/SECURITY.md)

## 许可证

- Yalqen 基于 [MIT 许可证](../LICENSE)发布。
- 内置的过滤列表保留各自的许可证，详见 [THIRD_PARTY_NOTICES.md](../apps/browser/THIRD_PARTY_NOTICES.md)。
- Yalqen 名称和标志不在 MIT 许可证范围内。
