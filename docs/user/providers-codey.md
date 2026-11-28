# Codey

Install [Codey](https://github.com/yaoshining/codey) on the machine running Y3 Code. Open `codey` there and set up a model with `/login` or `/provider`.

1. In **Settings → Providers**, enable **Codey**. If the server cannot find it on its PATH, enter the absolute path to the `codey` executable and refresh.
2. Start a new thread with **Codey** and select one of its configured models. **Codey default** uses the default from your Codey settings. The model selector shows thinking levels when the selected model supports them.

Codey reports its product version in Settings and checks its bundled Pi RPC version separately. Use `codey`; the `codey-t3` compatibility command is for clients that expect the Pi product version.

This provider uses the Codey configuration in `~/.codey/agent` and stores its Y3 Code conversations under `~/.codey/agent/y3-sessions`. Reopen the same thread in the same workspace to continue. To switch an existing Pi or Local ACP conversation, start a new Codey thread.

The first version handles text chat in **Supervised** mode with read-only tools. Codey runs on the server under its normal account, so file reads can reach paths available to that account. Shell, edits, attachments, MCP, slash commands, Plan, and the macOS Seatbelt policy are outside this integration.
