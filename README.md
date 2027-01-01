# Saykite for Windows

[**Download for Windows x64**](https://github.com/PeterOla/FreelyMod/releases/latest/download/Saykite-Setup.exe) · [Release notes](https://github.com/PeterOla/FreelyMod/releases/tag/v1.6.6) · [Website and FAQ](https://peterola.github.io/FreelyMod/) · [Privacy policy](https://api.measuredtake.com/saykite/privacy)

**Saykite 1.6.6** brings the transcript, suggested replies and settings together in one window. Formerly FreelyMod, Saykite is a free, open-source Windows overlay for meetings and interview practice, and an alternative to Cluely and LockedIn AI.

The app is free to download. **A linked Saykite account is required for AI replies.** Sign in with the email registered by the person managing your access. The AI provider key stays on the server. Usage may incur charges on the provider account.

<a href="https://peterola.github.io/FreelyMod/"><img src="docs/assets/saykite.png" alt="Saykite showing a practice question and a suggested answer about automating a weekly sales report" width="400"></a>

## Install and try it

1. [Download Saykite-Setup.exe](https://github.com/PeterOla/FreelyMod/releases/latest/download/Saykite-Setup.exe) for 64-bit Windows (250 MB). The installer includes the English speech model. It is unsigned, so Windows may show a warning.
2. Open Saykite. In **Settings**, pick **Microphone** for solo practice, **Computer audio** for a call or both. Review your background file before connecting.
3. Select **Sign in with Google**. Use the email linked to your access. If you see **No key is linked**, ask the person managing your access to link that address, then sign in again. Some email addresses require an extra inbox check.
4. Listening starts when you connect. Ask “Tell me about a task you automated at work.” Pause to see your transcript and a suggested reply. Get permission before transcribing other people and follow the rules of your meeting or interview.

**Upgrading from FreelyMod?** Saykite installs separately. Quit FreelyMod from its tray menu so Saykite can use the keyboard shortcuts. On first launch, Saykite can copy your previous CV. Your old provider key stays in FreelyMod.

<details>
<summary>Verify the v1.6.6 download in PowerShell</summary>

From the folder containing the installer, run the following command.

```powershell
Get-FileHash .\Saykite-Setup.exe -Algorithm SHA256
```

The SHA-256 for the [v1.6.6 installer](https://github.com/PeterOla/FreelyMod/releases/download/v1.6.6/Saykite-Setup.exe) is `98ed76464cbba50812993dd0d837dcc6ed69b01c1659fd4d154069d90f456fd5`. For later builds, check the checksum on the [latest release](https://github.com/PeterOla/FreelyMod/releases/latest).

</details>

## Using the overlay

- **Type a question** and press Enter. This works while listening is paused.
- **Add background** in Settings. Choose a PDF, text or Markdown file. Choose **New session** to describe the role or the experience you want to highlight. Use **Context** to edit your notes during the session.
- **Ask about your screen** with an image-capable model. **Screen** immediately sends the display under your pointer with your draft, available CV and notes. **Crop** lets you preview a smaller area and choose the context first.
- **Review sessions** to see questions, replies and timings. Delete individual sessions or enable automatic deletion after 30 days in Settings. This is off by default.
- **Show the blue kite** on the Windows taskbar with **Settings → Privacy → Show Saykite on the taskbar**. The tray menu also lets you reopen or quit the app.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+L` | Pause or resume listening |
| `Ctrl+Alt+H` | Show or hide the window without changing listening |
| `Ctrl+Alt+S` | Send the current screen |
| `Ctrl+Alt+N` | Open New session |

## Privacy and data

[Whisper](https://github.com/ggml-org/whisper.cpp) transcribes English audio locally using the bundled `base.en` model. Questions, included context and screenshots you send travel through Saykite Cloud to the assigned AI provider. The provider’s retention rules apply.

Windows account protection covers device credentials and saved session history. The app stores settings and a copy of your background file under `%APPDATA%\Saykite`. History lives under `%LOCALAPPDATA%\Saykite\History` and excludes audio and screenshot files. Sign out, remove your CV and delete sessions using the corresponding controls.

Saykite asks Windows to exclude the overlay from screen capture. Test this with your sharing software before relying on it. [Read the full privacy policy](https://api.measuredtake.com/saykite/privacy).

## Build from source

Use 64-bit Windows, Git, Node.js **22.12.0 or later** and [uv](https://docs.astral.sh/uv/). The speech helper uses uv to run Zig 0.14.1. Alternatively, set `ZIG` to the path of your Zig executable.

```powershell
git clone https://github.com/PeterOla/FreelyMod.git
cd FreelyMod
npm ci
npm run fetch-whisper
npm run typecheck
npm test
npm start
```

Run `npm run test:desktop` for an isolated desktop test with simulated requests. Quit the app from its tray menu and run `npm run dist -- --publish never` to create a Windows installer under `release/saykite/`.

The Electron app lives in [app/](app/), with speech and AI services under [src/services/](src/services/). The Windows client connects to the hosted Saykite service. Building the app does not grant cloud access. The original terminal and Tauri sources remain available for reference.

## Support and licence

[Report an issue](https://github.com/PeterOla/FreelyMod/issues) with your app version, Windows version and steps to reproduce it. Remove personal details, credentials and transcripts before posting.

Saykite is based on [Freely](https://github.com/KMalek101/Freely) by Kaouche Malek. See the [upstream README](README.upstream.md) and [MIT licence](LICENSE).
