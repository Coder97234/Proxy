# MCPE Proxy Toolbox

A high-performance Minecraft Bedrock Edition proxy built with `bedrock-protocol`.

## Features

- Configurable upstream target server (`config.json`)
- Supports both **online** and **offline** auth modes
- Built-in **Toolbox** commands:
  - `.help` / `/.help` — List available toolbox commands
  - `.fly` / `/.fly` — Toggle flight via adventure/abilities packets
  - `.noclip` / `/.noclip` — Disable collision packets
  - `.speed <value>` / `/.speed <value>` — Multiply movement speed via move_player packet modification
  - `.killaura` / `/.killaura` — Automatically send attack packets to nearby entities
  - `.reach <value>` / `/.reach <value>` — Extend hit distance by spoofing coordinates
  - `.esp` / `/.esp` — Modify entity metadata to render players through walls
  - `.godmode` / `/.godmode` — Cancel incoming damage packets
  - `.scaffold` / `/.scaffold` — Place blocks under your feet while moving
  - `.autoclicker` / `/.autoclicker` — Simulate constant click/interaction packets
  - `/.cmds` — List built-in and custom commands

## Usage

1. Install dependencies:

```bash
npm install
```

2. Configure `config.json` if needed, or use the built-in web UI to edit settings and custom commands.

3. Start the proxy:

```bash
npm start
```

The proxy will also automatically attempt to establish an ngrok tunnel and print the public `0.tcp.ngrok.io` address and port to the console. Use that address in your Minecraft client.

The web UI (default on port 3000) allows you to configure:
- ngrok auth token (for stable tunnels)
- Microsoft login token (for online auth)
- command prefix and welcome message
- custom commands (scripts that run server-side)
- target server and listen address

The proxy works for all Bedrock clients (Windows/PC, Xbox, PlayStation, iOS, Android) as long as they can reach the UDP address shown in the console (or the ngrok address).

> **Note:** ngrok requires an auth token for stable tunnels. Set it via `NGROK_AUTHTOKEN` environment variable, enter it in the web UI, or run `ngrok authtoken <token>` before starting.

---

## Notes

- The proxy is optimized for low-latency on modest hardware (e.g. Intel Celeron systems).
- All proxy->client chat messages are prefixed with `§b[Toolbox] §f`.
