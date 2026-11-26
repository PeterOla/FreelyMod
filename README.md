# FreelyMod

A private AI assistant for calls and interviews on Windows. It listens to the
conversation, transcribes it on your computer, and shows a suggested answer in a
small overlay that screen sharing and recordings do not capture.

FreelyMod is a Windows desktop build of [Freely](https://github.com/KMalek101/Freely)
by Kaouche Malek (MIT). The original README is kept in
[README.upstream.md](README.upstream.md).

## Install

Run `release/FreelyMod-Setup-<version>.exe`. It installs for the current user,
with no administrator rights, and adds a Start menu and desktop shortcut. The
installer is not code-signed, so Windows SmartScreen may ask you to confirm
("More info" → "Run anyway").

## First run

Settings opens on first start. The default is OpenAI with `gpt-5.4-mini`, the fastest choice; OpenRouter,
Anthropic and Google Gemini are also available. Paste your own API key. The key is stored on this
computer, encrypted with your Windows account.

## Using it

| | |
|---|---|
| Transcript panel (top left) | Shows what was heard and whether it is listening |
| Answer overlay (top right) | Shows the answer; type a question, or press **Screen** to ask about what is on screen |
| `Ctrl+Alt+H` | Show or hide the overlay |
| `Ctrl+Alt+L` | Pause or resume listening |
| `Ctrl+Alt+S` | Answer what is on screen |
| `Ctrl+Alt+N` | New session: clear the transcript and answers and start again |
| Tray icon | The same actions, plus Settings and Quit |

By default it listens to the computer's audio (the other person on a call). In
Settings you can switch to the microphone, or both, and add a CV or notes file so
answers draw on your background.

## Privacy

- Speech is transcribed locally with whisper.cpp. Audio never leaves the computer.
- The transcript text, your CV text, and any screenshot you ask for are sent to the
  AI provider you chose, using your key.
- Everything the app stores is in `%APPDATA%\FreelyMod`.

## Build from source

Needs Node.js 22 or later.

```powershell
npm install
npm run start   # build and run
npm run dist    # build release/FreelyMod-Setup-<version>.exe
```

`npm run dist` downloads whisper.cpp and the `tiny.en` speech model into
`vendor/whisper` the first time.

## What changed from Freely

- Electron desktop app in `app/` instead of the terminal daemon and Tauri overlay
  (the upstream sources remain in `src/` and `overlay/`).
- Windows audio capture (computer audio and microphone), bundled whisper.cpp, and
  screen capture, replacing the Linux-only tools.
- A Settings window instead of terminal setup; the API key is encrypted at rest.
- Errors are shown in the overlay, and non-speech noise tags are not sent as questions.

## Licence

MIT. See [LICENSE](LICENSE).
