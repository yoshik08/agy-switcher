<h1 align="center">✦ geminiswitcher</h1>
<p align="center">
  <a href="https://www.npmjs.com/package/geminiswitcher"><img alt="npm version" src="https://img.shields.io/npm/v/geminiswitcher?label=version&color=f5f5f7&style=for-the-badge&labelColor=1c1c1e"></a>
  <img alt="macOS, Windows and Linux" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-f5f5f7?style=for-the-badge&labelColor=1c1c1e">
  <img alt="Node 18+" src="https://img.shields.io/badge/node-18%2B-f5f5f7?style=for-the-badge&labelColor=1c1c1e">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-f5f5f7?style=for-the-badge&labelColor=1c1c1e"></a>
</p>

<p align="center">
  <a href="#installation"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#commands">Commands</a>
  &nbsp;·&nbsp;
  <a href="#autoswitch">Autoswitch</a>
  &nbsp;·&nbsp;
  <a href="#faq">FAQ</a>
  &nbsp;·&nbsp;
  <a href="#limitations-read-these">Limitations</a>
</p>

**geminiswitcher is a Claude Code–style home for the Google Antigravity CLI (`agy`).** Work across several Google AI Pro / Plus accounts, and when one hits its limits, geminiswitcher hops to the next and resumes your conversation, without you logging in and out.

<p align="center"><img src="docs/02-palette.png" width="820" alt="The command palette floating over an agy session, with the status bar pinned below"></p>

Run it inside any project directory, just like `claude` or `agy`. You get:

- **A welcome card** with your directory, account and autoswitch state, plus a tip.
- **A status bar pinned to the bottom row**: `✦ personal · Pro · ▰▰▰▰▱ 72%` on the left, `⇄ auto · / commands` on the right. Notifications appear there briefly ("✓ now on work ✦") and never print into agy's screen.
- **A command palette** that floats over agy. Press `/` on an empty prompt (or `ctrl+g` anywhere) to open it. It has fuzzy search and tab completion (including account names), `esc` closes it, and backspacing past the `/` closes it too.
- **Floating dialogs** instead of prompts that scroll away: pickers, confirmations, text inputs, cards and toggle lists, all driven by the keyboard.
- **A little personality**: a sparkle spinner with rotating verbs ("Sweet-talking the keyring…", "Smuggling context across…") and `⎿` transcript records, plus a sign-off when you quit.

Everything else you type goes straight to `agy`.

<table>
  <tr><td><b>Works with</b></td><td>The Google Antigravity CLI (<code>agy</code>) and Google AI Pro / Plus accounts</td></tr>
  <tr><td><b>Platforms</b></td><td>macOS (Keychain), Windows (Credential Manager) and Linux (a Secret Service keyring such as <code>gnome-keyring</code>)</td></tr>
  <tr><td><b>Needs</b></td><td>Node.js 18+ and <code>agy</code> on your PATH</td></tr>
  <tr><td><b>Price</b></td><td>Free and MIT-licensed</td></tr>
  <tr><td><b>Privacy</b></td><td>Tokens stay in your OS keyring. No telemetry, and no network calls except npm's own</td></tr>
</table>

## Installation

Requires **Node.js 18+** and the `agy` CLI on your PATH.

```bash
npm install -g geminiswitcher
```

On Linux you also need a Secret Service keyring provider (e.g. `gnome-keyring`). macOS Keychain and Windows Credential Manager work out of the box.

## First run

```bash
cd ~/projects/foo
geminiswitcher
```

If no accounts exist, geminiswitcher walks you through adding one. It runs `agy login` and copies the resulting credential into its own vault in your OS keyring. See the [FAQ](#faq) if your CLI uses a different login command. It suggests a name from the email address, and you're in. Each directory remembers which account it last used.

You can also add accounts without starting a session:

```bash
geminiswitcher --add
```

## Commands

Press `/` on an empty agy prompt, or `ctrl+g` anywhere. agy never sees any of these.

| Command | What it does |
|---|---|
| `/switch [name]` | Hop to another account. With no name, it opens a picker. Tab completes names. Resumes with `agy -c` |
| `/accounts` (`/list`) | Every account with its plan, a quota meter, and when it was last used |
| `/usage` | The same card, then asks agy for live numbers (only if agy's prompt is empty) |
| `/add` | Connect another Google account (hands the terminal to agy's login, then a name dialog) |
| `/autoswitch [on\|off]` | Toggle hopping on hard limits. `/autoswitch-on` and `/autoswitch-off` still work |
| `/config` | Toggle settings in place: autoswitch, handoff.md, per-folder memory, resume-by-id, … |
| `/status` | This session at a glance: account, quota, storm guard, resume args, config path |
| `/rename [name]` | Give an account a better name |
| `/remove [name]` (`/rm`) | Forget an account and delete its token from the vault (asks first; refuses the active one) |
| `/handoff` | Write a `handoff.md` snapshot on demand (opt-in, off by default) |
| `/help` (`/?`) | Commands, keys and how autoswitch works |
| `/quit` (`/exit`) | Leave geminiswitcher and agy |

**Keys inside any dialog:** `↑↓` (or `ctrl+p` / `ctrl+n`, `j` / `k`) move, `⏎` selects, `1`–`9` pick numbered options, `tab` completes, `esc` backs out. Nothing ever gets stuck.

<p align="center"><img src="docs/04-accounts.png" width="820" alt="The accounts card with quota meters"></p>

## Autoswitch

**On** (default): when agy reports a hard limit (`RESOURCE_EXHAUSTED`, HTTP 429 with error context, quota or rate limit exceeded), a progress panel takes over the bottom of the screen and ticks through three steps: quit agy, put the least-recently-used account's token into the keyring slot agy reads (`service=gemini`, `account=antigravity`), and relaunch **`agy -c`** (or `--conversation <id>` if a conversation id was seen) in the same directory. A one-line record lands in your scrollback:

```
✦ switched personal → work
  ⎿  personal hit RESOURCE_EXHAUSTED · resuming with agy -c
```

<p align="center"><img src="docs/05-autoswitch.png" width="820" alt="The autoswitch progress panel"></p>

**Off**: nothing automatic happens. A limit only produces a status-bar notice (`▲ limit on personal · autoswitch is off · /switch to hop`). There are no switches, and **`handoff.md` is never written**.

Two safety rails:

- **Cooldown**: at most one automatic reaction per minute.
- **Storm guard**: after 2 automatic switches within 10 minutes, autoswitch pauses itself and tells you, because a limit storm would otherwise burn through every account. `/autoswitch on` resumes it.

Quota figures are best-effort observations from agy's own output, not a billing API.

## FAQ

**Does a switch lose my conversation?**
No, but it interrupts whatever is in flight. agy holds its token in memory, so a switch quits it, swaps the token and relaunches it with `agy -c` (or `--conversation <id>`) in the same directory. Your scrollback is preserved.

**Does the palette mess up agy's screen?**
No. geminiswitcher keeps a cell-for-cell mirror of the screen (a headless xterm). A dialog is drawn over the bottom rows, any agy output that arrives meanwhile is held back, and when the dialog closes, the exact cells underneath (colours included) are repainted before the held output is released. The end-to-end tests check this byte for byte.

**Which login command does agy use?**
[Google's CLI reference](https://antigravity.google/docs/cli/reference/) documents `agy login`. On upgrade, geminiswitcher changes the previous default `["auth", "login"]` to `["login"]` once. If your build needs different arguments, edit `settings.loginCommand` in `~/.config/geminiswitcher/state.json` after the first run.

The switcher restores the original keyring slot before asking for a name. If restoration fails, it stops the session so agy cannot resume under the wrong account. Check the keyring and sign-in status before restarting.

**Can I run two sessions on different accounts?**
Not at the same time. agy reads one machine-wide keyring slot, so the second activation wins.

**Will pasting code that contains "429" trigger a switch?**
Usually not: matches that merely echo what you just typed are ignored. When in doubt, use `/switch` manually.

**Colours look wrong / I want none.**
geminiswitcher detects truecolor, 256 and 16 colours and degrades accordingly. `NO_COLOR=1` turns colour off and `FORCE_COLOR=3` forces truecolor.

## How it works

```
┌──────────────────────────────────────────────┐ row 1
│ scroll region: agy + geminiswitcher records  │ ← mirrored in a headless xterm
│                 ╭─ ✦ commands ────────────╮  │   so dialogs float on top and
│                 ╰─────────────────────────╯  │   restore exactly what was under
├──────────────────────────────────────────────┤
│ ✦ personal · Pro · ▰▰▰▱ 61%   ⇄ auto · / cmds│ status bar (outside the region)
└──────────────────────────────────────────────┘
  agy runs in a child PTY, relaunched on switch
  OS keyring: gemini/antigravity      ← agy reads
              geminiswitcher/account:* ← vault
```

- **One ordered output queue.** The mirror parses every chunk before the same bytes go to the terminal, so whenever geminiswitcher draws (status bar, dialog), the mirror matches the screen exactly.
- **Terminal hygiene.** agy's scroll-region resets are clamped to its own rows, so the status bar survives `clear`s and full-screen redraws. If agy uses the save-cursor slot, geminiswitcher stops using it and restores the cursor by position instead. Startup scrolls your previous output into scrollback rather than wiping it.
- **Tokens live in the OS keyring.** The vault (`geminiswitcher`) holds one entry per account, and the single active slot (`gemini`/`antigravity`) is what agy reads. geminiswitcher copies vault → slot on every activation and repairs drift on startup.
- **State** (accounts, settings, per-directory memory) lives in `~/.config/geminiswitcher/state.json` (mode `0600`).
- **No telemetry.** No network calls except npm's own. Everything is local.

## Configuration

Most settings can be changed in `/config`. All of them live in `state.json` under `settings`:

| Key | Default | Notes |
|---|---|---|
| `autoswitch` | `true` | master switch (also `/autoswitch`) |
| `agyPath` | `"agy"` | `--agy-path <bin>` overrides this for one invocation, including login and relaunches |
| `loginCommand` | `["login"]` | the args geminiswitcher runs to sign agy in |
| `resumeArgs` | `["-c"]` | used on every relaunch |
| `preferConversationId` | `true` | use `--conversation <id>` when one was observed |
| `forwardUsageToAgy` | `true` | `/usage` also asks agy live |
| `handoffEnabled` | `false` | opt-in `handoff.md` on switches |
| `injectContinuePrompt` | `false` | type a "please continue" into agy after a switch |
| `limitCooldownMs` | `60000` | min gap between automatic reactions |
| `switchLoopMax` / `switchLoopWindowMs` | `2` / `600000` | storm guard |
| `rememberDirAccount` | `true` | per-directory active account |

## Limitations (read these)

1. **A switch is a relaunch.** agy holds its token in memory, so there is no true mid-process credential swap. geminiswitcher quits agy, swaps the keyring token and relaunches it with `agy -c`. In-flight generations are interrupted.
2. **One machine-wide keyring slot.** The `gemini`/`antigravity` slot is shared by every terminal on the machine. Don't run two geminiswitcher sessions on different accounts at once.
3. **Heuristic limit detection.** It keys off agy's error text. If agy rewords its errors, detection may miss them. When in doubt, use `/switch`.
4. **Quota is observed, not authoritative.** Figures come from agy's output text, not a Google API.
5. **Login needs a browser.** `/add` hands your real terminal to agy's own login. Its output stays in your scrollback.
6. **Resizing while a dialog is open.** Terminals reflow text differently, so a resize mid-dialog can leave a stray line until agy redraws.
7. **`ctrl+g` is the escape hatch.** `/` opens the palette only when agy's prompt looks empty. If geminiswitcher misjudges, `ctrl+g` works anywhere and `esc` always backs out.

## Development

```bash
git clone https://github.com/yoshik08/agy-switcher
cd agy-switcher
npm install
npm test        # unit tests + PTY end-to-end tests (keyring faked, agy mocked)
npm run build
```

The end-to-end tests drive the real compiled binary in a PTY with a mock `agy` and a file-backed fake keyring, and render its output in a headless xterm to assert on what a user would actually see.

## License

MIT
