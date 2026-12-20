**English** | [简体中文](./README.zh-CN.md)

# Orca SFTP

A lightweight, secure, bilingual (English / Simplified Chinese) SFTP file manager plugin for [Orca IDE](https://onorca.dev) (`>= 1.4.248`).

![Orca SFTP dual-pane workspace](assets/cover.png)

## Features

- **Bilingual UI (English / Simplified Chinese)**: Automatically follows Orca's UI locale (`language: "auto"`), with a one-click **`EN / 中文`** toggle in the top toolbar and explicit override in plugin settings.
- **Full-Width Main Editor Experience**: Opens directly as a full-width editor tab without cluttering the right sidebar. Launch it by clicking **`SFTP`** in the Orca status bar, running **`Orca SFTP: Open Main Panel`**, or opening any `.orcasftp` file. Uses a resizable split view (Local | Remote) at `>= 640px` and automatically adapts to compact tabs below `640px`.
- **Automatic Host Discovery & Encrypted Credentials**: Merges Orca SSH hosts, `~/.ssh/config` (including `Include` directives and single-hop `ProxyJump`), and manually saved connections. Passwords and key passphrases are stored exclusively in Orca's encrypted secret store (`secrets:own`) and never written in plaintext.
- **Host-Key Verification & Field Swap Mode**: Verifies remote host fingerprints against `known_hosts` (plain, `[host]:port`, and hashed `|1|` entries) before sending any credentials, with one-click fingerprint replacement when a device is replaced. Includes an opt-in per-connection *"Ignore host key mismatch"* toggle for field engineers rotating multiple devices on the same IP without polluting `known_hosts`.
- **Controllable Transfer Queue & Conflict Guards**: Concurrent uploads and downloads (1–6 workers), pause/resume/cancel, `.orca-sftp.part` resumable writes with streaming integrity verification, conflict handling (`.bak` backup + overwrite, overwrite, auto-rename, or skip), strict path-traversal blocking on downloads, and a compact single-row bottom progress bar.
- **Built-In Quick Tools**: Size-guarded, binary-safe quick text editor (`Ctrl/Cmd+S` save with line-ending preservation and external modification conflict checks) plus a live log viewer (`tail -f`) for both local and remote files.

## Installation

### From Orca Community Plugins or GitHub

1. In Orca, open **Settings → Plugins → Community**, search for `Orca SFTP` (`wsiscool.sftp-manager`), and install it; or
2. Install via the Orca CLI:

```bash
orca plugin install wsiscool/orca-sftp
# Review the requested capabilities and re-run with --approve <fingerprint>
```

### How to Open

- Click **`SFTP`** in the bottom Orca status bar;
- Run **`Orca SFTP: Open Main Panel`** from the command palette;
- Create or open any `*.orcasftp` file in your workspace.

## Permissions

This plugin requests only the minimal capabilities required for SFTP file management:

| Capability | Purpose |
| --- | --- |
| `workspace:read` | Read the active workspace path for one-click navigation to the current workspace directory |
| `workspace:write` | Open the SFTP main editor tab via `editor.open` using `.orca/sftp.orcasftp` (auto-creates `.orca/.gitignore` with `*` so Git status stays clean) |
| `storage:own` | Persist manually added host metadata (never credentials), directory bookmarks, and layout session preferences |
| `secrets:own` | Store SSH passwords and private-key passphrases in Orca's OS-backed encrypted secrets store |
| `settings:own` | Read and react to plugin settings (default layout, concurrency limit, hidden files, notifications, max editable file size) |
| `notifications:show` | Display desktop notifications when transfer queues finish or when requesting a status summary |

## Development & Verification

```bash
npm install
npm run typecheck
npm run test
npm run build
npm run release:check
```

Prebuilt bundles (`dist/worker.mjs` and `panel/*`) are committed in the repository root so Orca can install directly from Git tags without running a build step. A clean, zero-`node_modules` staging folder is also generated at `./plugin` for local development:

```bash
# Load locally in development mode (pair with `npm run watch` for live reloads)
orca plugin dev load ./plugin

# Verify the committed Git HEAD produces a valid marketplace release entry
orca plugin release-entry .
```

## License

[MIT](./LICENSE)
