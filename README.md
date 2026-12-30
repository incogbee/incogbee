# IncogBee

A tiny desktop browser where **every tab is its own colour-coded, isolated, in-memory session**.

Cookies, localStorage, cache, and service workers do not cross tabs. Close a tab and that session is wiped.

IncogBee **isolates sessions**; it does **not** anonymize you by default. Tabs share a similar browser fingerprint, and they share your IP unless you set a **per-session proxy**. Pair with a VPN when you want a system-wide network identity.

<img src="assets/mark.svg" alt="IncogBee mark" width="96" height="96">

## Download

Prebuilt apps are published from GitHub Actions:

**[Releases](https://github.com/incogbee/incogbee/releases)**

| Platform | Artifact | Notes |
| --- | --- | --- |
| Windows | `IncogBee-*-portable.exe` | No install, no admin — download and run |
| Windows | `IncogBee-*-setup.exe` | Per-user installer (`%LOCALAPPDATA%`), no UAC by default |
| Linux | `.AppImage`, `.deb` | AppImage needs execute bit; deb for Debian/Ubuntu |
| macOS | `IncogBee-*-arm64.dmg` / `.zip` | Apple Silicon |
| macOS | `IncogBee-*-x64.dmg` / `.zip` | Intel Macs — unsigned builds may need Gatekeeper override |

Windows builds run as a normal user (`asInvoker`). Machine-wide install is optional in the setup wizard and is the only path that may prompt for elevation.

## Features

- Isolated in-memory session per tab (Ctrl/Cmd+T); same-session tabs (Ctrl/Cmd+Alt+T, or Ctrl/Cmd+Shift+N)
- Colour-coded sessions (rename, recolour, duplicate, drag to reorder)
- Address bar remembers URLs you type, with suggestions and a Recent URLs list on the new-tab page
- Per-tab permission prompts (camera, mic, location, notifications) — Allow / Block for that session
- Downloads panel with progress, cancel, and show-in-folder
- Reopen closed tab (Ctrl/Cmd+Shift+T) — restores URL/name/colour only, not logins
- Session presets (saved groups with colour + start pages; JSON import/export) and bookmarks (Ctrl/Cmd+D, HTML import/export); save from the toolbar or Ctrl/Cmd+Shift+S
- Opt-in “Keep this session” so a login can survive restart (off by default, marked on the tab)
- Per-session HTTP/SOCKS5 proxy
- Panic wipe (Ctrl/Cmd+Shift+Escape) and optional idle auto-close
- Find in page, zoom, keyboard shortcuts
- Dark theme by default, with a light/dark toggle
- Cookie-safe favicon loading (fetched without credentials)
- Compact chrome with a settings menu (no classic menu bar on Windows/Linux)

## Develop locally

```bash
npm install
npm start
```

Requires Node 20+ and Electron’s usual system libraries (on Fedora/WSL: NSS, GTK3, etc.).

The window icon is [`assets/icon.png`](assets/icon.png) (also copied to [`build/icon.png`](build/icon.png) for packaged builds). Logo sources live under [`brand/`](brand/logo.html).

### Keep Electron current

Electron ships its own Chromium. Stale Electron means unpatched browser code for every user. Dependabot opens PRs for `electron` (and other npm deps); prefer bumping Electron promptly after release CI stays green.

Current stack: Electron **45** (check `npx electron -p "process.versions"` for the bundled Chromium).

## Build packages

```bash
npm run dist:linux   # AppImage + deb
npm run dist:win     # portable + setup (cross-build from Linux needs extra tooling; CI builds on windows-latest)
npm run dist:mac     # dmg + zip for Intel (x64) and Apple Silicon (arm64)
```

Outputs land in `dist/`.

## Release

1. Bump `version` in `package.json` to match the tag (e.g. `1.1.2`).
2. Commit and push to `main`.
3. Tag and push the **same** version:

```bash
git tag v1.1.2
git push origin v1.1.2
```

The **Release** workflow also syncs `package.json` from the tag (`v1.1.2` → `1.1.2`) so a mismatched file still publishes under the tag version. It builds Linux, Windows, and macOS (Intel + Apple Silicon), then attaches artifacts to a **draft** GitHub Release. Review the draft, then publish it.

CI also packages on every push/PR (artifacts uploaded, not published).

## Windows signing & Smart App Control

Current release builds are **unsigned**. On Windows 11 with Smart App Control enabled, unsigned apps can be blocked. SmartScreen may also warn until a publisher builds reputation.

To ship signed Windows builds:

1. Get an Authenticode code-signing certificate from a CA in the [Microsoft Trusted Root Program](https://learn.microsoft.com/en-us/security/trusted-root/program-requirements) (OV is enough; EV no longer bypasses SmartScreen), or use [Azure Artifact Signing](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options).
2. Add GitHub Actions secrets on this repo, for example:
   - `WIN_CSC_LINK` — base64-encoded `.pfx` (or a fetchable URL)
   - `WIN_CSC_KEY_PASSWORD` — certificate password
3. Ensure the Windows release job passes those env vars and does **not** set `CSC_IDENTITY_AUTO_DISCOVERY=false`.

electron-builder will then Authenticode-sign the app, portable wrapper, and installer. New certificates still need download reputation over time for quieter SmartScreen prompts.

## Brand

Logo sheet and mark live under [`brand/`](brand/logo.html) and [`assets/`](assets/).

## License

MIT
