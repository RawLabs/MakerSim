# Start MakerSim

## Browser simulator

Open [MakerSim](https://makersim.rawcastdigital.com/) and choose **Try the example → Simulate**. The solver runs on your device.

To compare two loads, keep the same part open. Change the weight and choose **Simulate** again. Warmer colours show more stress. The **Before** and **Now** bars show how far the part moves, even when two filaments produce similar colours. See the [0.1 N and 0.2 N example](README.md#load-path-preview).

Click the circular arrow to start or stop rotation. Use **Feedback & bugs** to open a public GitHub issue. Leave out private designs and personal details.

For multi-part STLs, use [Your part → Pieces](README.md#multi-piece-stls) to choose which pieces to test together. For releases and weekly usage checks, see the [Cloudflare deployment guide](deploy/README.md).

## Local instance

For a new checkout, follow the [installation instructions](README.md#installation).
To start an existing installation, run `./scripts/start.sh`, then open the local URL printed by the launcher.
It starts at port 8000 and chooses another available port when needed.

Follow the [quick start](README.md#quick-start) for your first simulation.
The local server accepts STLs up to 64 MiB and 1,000,000 triangles.
The [browser-only workspace](docs/browser-workspace.md#resource-handling) accepts up to
64 MiB and 500,000 triangles, subject to the device memory budget. Choose
**Simulation detail → Fine** for a finer solver mesh. See
[contact areas and mesh comparisons](README.md#contact-areas-and-mesh-comparisons)
for setting holds and comparing Standard with Fine.

## Local MCP / CLI agent

For CLI or MCP access without the viewer:

```bash
uv sync
.venv/bin/makersim workflow
.venv/bin/makersim session --help
```

Configure your MCP client to launch this checkout's
`.venv/bin/makersim-mcp` using its absolute path. See
[MCP setup](README.md#connect-a-local-mcp-client) for the configuration.

For live design work, start the local viewer and choose **Agent**. Save a session,
give its ID to a compatible MCP/CLI agent, then tell that agent when to start.
The viewer preserves geometry, tests, explanations, and questions; CAD work runs
in the connected client. Saving a session or reopening the window does not start
work. Clients keep reading window messages and heartbeat while waiting for you.

The viewer and agent must share the same session directory. It defaults to
`.makersim/sessions/` in this checkout; set the same absolute
`MAKERSIM_SESSION_DIR` in both environments when overriding it. See
[live engineering sessions](README.md#live-engineering-sessions) for commands,
pause/resume, saved history, and recovery. These sessions are local-only.
