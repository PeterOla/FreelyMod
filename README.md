# FreelyMod – Free AI overlay for Windows

FreelyMod is a **free, open-source alternative to Cluely and LockedIn AI** for meetings, calls and interview practice. One floating window shows a live English transcript. A second suggests a reply as the speaker pauses, so you can keep the call in view.

**[Download for Windows x64](https://github.com/PeterOla/FreelyMod/releases/download/v1.0.0/FreelyMod-Setup-1.0.0.exe)** · [Release notes](https://github.com/PeterOla/FreelyMod/releases/latest) · [Website and FAQ](https://peterola.github.io/FreelyMod/) · [Build from source](#build-from-source)

The app, overlay and local Whisper transcription are free. **AI replies require your own API key** from OpenAI, OpenRouter, Anthropic or Google Gemini. Your provider may charge for usage.

[![FreelyMod on Windows showing a mock interview question in the transcript panel and a suggested answer about automating a weekly report](docs/assets/preview.png)](https://peterola.github.io/FreelyMod/)

## Install and try it

1. Run `FreelyMod-Setup-1.0.0.exe` from [GitHub Releases](https://github.com/PeterOla/FreelyMod/releases/tag/v1.0.0). It installs for your Windows account without administrator rights and includes the English speech model. The installer is unsigned, so Windows may show a warning.
2. Open FreelyMod. In **Settings**, choose your AI provider, enter its API key and select a model.
3. Under **Listen to**, choose **Microphone** to practise alone, **Computer audio** to hear the other side of a call, or both. Click **Save**.
4. With the microphone selected, ask “Tell me about a task you automated at work.” Pause for a moment. Look for your words in the transcript panel and a suggested answer in the overlay.

Listening starts when the app opens. Get permission before transcribing a conversation and follow the rules of your meeting or interview.

<details>
<summary>Verify the v1.0.0 download in PowerShell</summary>

From the folder containing the installer, run the following command.

```powershell
Get-FileHash .\FreelyMod-Setup-1.0.0.exe -Algorithm SHA256
```

The SHA-256 for the release asset is `d9958d401ac9d391180c7610afaf6e020e8717452cf62ab4b827b9fcc537a7d9`.

</details>

## Using the overlay

- **Type a question** in the answer window and press Enter. You can do this while listening is paused.
- **Ask about your screen** with a model that accepts images. Type a question and click **Screen** to send a screenshot of the display under your pointer.
- **Add your own context** in **Settings → Your background**. Choose a CV or notes in PDF, plain text or Markdown. For interview practice, try a short list of projects and results.
- **Start fresh** with **New session**. This clears both panels and resumes listening.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+Alt+L` | Pause or resume listening |
| `Ctrl+Alt+H` | Show or hide the windows without changing listening |
| `Ctrl+Alt+S` | Ask about the current screen |
| `Ctrl+Alt+N` | Start a new session |

If another app uses a shortcut, right-click the FreelyMod tray icon. You can also open **Settings**, find the data folder or quit from that menu.

## Privacy and data

- **On your PC** – [whisper.cpp](https://github.com/ggml-org/whisper.cpp) transcribes audio locally with the `tiny.en` model. The app writes temporary audio clips and removes them after transcription.
- **At your AI provider** – After a pause, the app automatically sends the transcribed speech for a reply. Your provider also receives typed questions, any CV or notes text you added and screenshots you request. Raw audio stays on your PC.
- **Saved settings** – FreelyMod stores settings and a copy of your background file under `%APPDATA%\FreelyMod`. Settings shows when Windows account encryption protects the API key. If encryption is unavailable, the key is stored in plain text.
- **Screen sharing** – FreelyMod asks Windows to exclude the overlay from screen captures by default. Test this with your sharing software before relying on it.

## Build from source

Use 64-bit Windows, Git and Node.js **22.12.0 or later**. In PowerShell, run the following commands.

```powershell
git clone https://github.com/PeterOla/FreelyMod.git
cd FreelyMod
npm ci
npm run fetch-whisper
npm run typecheck
npm start
```

`npm run fetch-whisper` downloads the Windows speech engine and model into `vendor/whisper/`. To create an installer under `release/`, quit the app from the tray and run `npm run dist`.

The Windows app uses Electron. Its windows and settings live in [app/](app/), and the speech and AI services live in [src/services/](src/services/). The original terminal and Tauri sources remain available for reference.

## Support and licence

[Report an issue](https://github.com/PeterOla/FreelyMod/issues) with your app and Windows versions and steps to reproduce it. Remove API keys, private transcripts and personal files before posting.

FreelyMod is based on [Freely](https://github.com/KMalek101/Freely) by Kaouche Malek. See the [upstream README](README.upstream.md) and [MIT licence](LICENSE).
