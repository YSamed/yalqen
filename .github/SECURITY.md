# Security Policy

## Supported versions

Yalqen is in early development. Only the latest release receives security fixes.

## Reporting a vulnerability

Do not open a public issue for security problems.

Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/YSamed/yalqen/security/advisories/new). Include:

- A description of the issue and its impact
- Steps to reproduce, or a proof of concept
- The Yalqen version you tested, and your operating system and its version (macOS, Windows or Linux)

You should receive a response within 7 days. Please allow time for a fix to be released before disclosing the issue publicly.

For the data Yalqen keeps and the services it contacts, see [Your data](../docs/README.md#your-data) and [Network connections](../docs/README.md#network-connections).

## Checking a download

GitHub Actions builds every release file and signs its build provenance, a record of the source and workflow it came from. The Windows installer has no code signature, so this check matters most there. With the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify Yalqen-X.Y.Z-x64.exe --repo YSamed/yalqen
```

## Agent connection

The agent connection (**Settings › Advanced › Agent connection**, off by default) runs a local MCP server so a coding agent can read local development tabs. Starting a chat or a terminal in the AI panel turns it on, and it stays on until you turn it off there. Its threat model:

| Threat                                           | Mitigation                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A web page sending requests to the local port    | The server binds to `127.0.0.1`; requests with an `Origin` header are rejected; `Host` is validated                                                                                                                                                                                                                             |
| Another process on the machine reaching the port | A 32-byte bearer token, regenerable at any time and stored encrypted with a key protected by the macOS Keychain, Windows DPAPI or the Linux keyring; without a keyring it is kept only in memory and changes at each start. Each AI panel project gets its own token, kept only in memory and limited to the tabs of its window |
| The agent reading a banking or email tab         | The tools reach only `localhost`, `127.0.0.0/8`, `0.0.0.0`, `[::1]`, `*.localhost`, `*.test`, `*.local` and origins you add                                                                                                                                                                                                     |
| Private browsing                                 | Tabs in private windows are never visible to the agent; local tabs in developer windows are                                                                                                                                                                                                                                     |
| Secrets in network data                          | `Authorization`, `Cookie`, `Set-Cookie` and token-like headers are masked; bodies are truncated                                                                                                                                                                                                                                 |
| Recording what the user types                    | Only the length of changed values is recorded; password fields are skipped; the listener runs in an isolated world                                                                                                                                                                                                              |
| Prompt injection from page content               | Tool outputs that contain page text are marked as untrusted data                                                                                                                                                                                                                                                                |
| The agent taking unwanted actions                | Actions are off, ask every time (default) or allowed; a frame and a Stop button show while the agent is in control, and after Stop the next action in that tab asks again; navigation stays within scope                                                                                                                        |
| A process posting fake backend traces            | `/v1/traces` needs the same bearer token; spans only attach to requests whose trace id Yalqen generated                                                                                                                                                                                                                         |
| Trace headers leaking to other sites             | `traceparent` is added only to same-origin requests of observed tabs, and only with backend traces turned on                                                                                                                                                                                                                    |
| Data becoming persistent                         | Console and network records stay in memory and are cleared when the tab closes or is discarded                                                                                                                                                                                                                                  |

When the setting is off, this port is closed and no tab is observed.

These things are not covered:

- **Connect** writes the token as plain text into the settings of Claude Code or Codex (`~/.codex/config.toml`, with a backup next to it). A program that can read those files can use the connection. Yalqen updates the entries when the token changes, so **Regenerate token** makes an old copy useless.
- **Agent actions** covers clicks, typing, navigation, replays, request rules and the tools a page offers. Reading a local tab and reloading it are always allowed, even with actions off.
- The AI panel runs Claude, Codex or Gemini as your user. A command you approve there can do whatever you can do, and the **Auto (no prompts)** mode does not ask.
- Text you attach to a chat goes to the AI provider of that chat. For a page that is not local, this is up to 50,000 characters of its text and your selection. The chat that floats over a page attaches that page on its own. The text is marked as data, which lowers the risk of prompt injection but does not remove it.

## iPhone link

**Settings › General › iPhone** connects one phone over the local network. Nothing listens until you start pairing. After that, Yalqen listens on every network interface each time it runs, on a port it chose while pairing.

| Threat                                                | Mitigation                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Another device on the network reading or sending data | Requests and answers are encrypted and authenticated with AES-256-GCM. The 32-byte key travels only in the QR code and is stored encrypted like the token above |
| A recorded request being sent again                   | Every request carries a rising counter; an old one is refused                                                                                                   |
| A stranger pairing a phone                            | Pairing starts only from Settings, and the code works once, for 10 minutes                                                                                      |
| Unexpected or very large requests                     | Only `POST /sync` is answered, up to 8 MiB                                                                                                                      |

An exchange carries spaces, pinned tabs, history, open tabs and settings, but not the agent access, proxy and folder settings. It never carries passwords, private windows or developer windows. **Disconnect** deletes the key and closes the port.
