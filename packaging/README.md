# Linux packages

Drafts for distribution packages that repackage the official AppImages from GitHub Releases. Neither is published yet. Both cover x86_64 and aarch64; the aarch64 checksum is filled in by the first release that ships `Yalqen-x.y.z-arm64.AppImage`.

Outside an AppImage, Yalqen's own updater stays off and Settings › About says that the package manager updates it.

## AUR (`aur/`)

`yalqen-bin` extracts the AppImage into `/opt/yalqen` and links `/usr/bin/yalqen`.

To publish or update it, from a clone of `ssh://aur@aur.archlinux.org/yalqen-bin.git`:

```bash
cp /path/to/yalqen/packaging/aur/PKGBUILD .
updpkgsums                      # after bumping pkgver
makepkg --printsrcinfo > .SRCINFO
makepkg -si                     # test locally
git add PKGBUILD .SRCINFO && git commit -m "Update to x.y.z" && git push
```

## Flathub (`flatpak/`)

`com.yalqen.browser.yml` builds on the Electron base app and runs Chromium's sandbox through zypak. To test locally:

```bash
flatpak-builder --user --install --force-clean build-dir com.yalqen.browser.yml
flatpak run com.yalqen.browser
```

Before submitting to Flathub:

- Replace the placeholder screenshot in the metainfo with a real PNG of the app window.
- Verify `yalqen.com` with Flathub, since the app ID is `com.yalqen.browser`.
- Decide on the agent features: inside the Flatpak sandbox Yalqen cannot see host commands such as `claude` or `codex`, and the built-in terminal opens a shell in the sandbox, not on the host.
