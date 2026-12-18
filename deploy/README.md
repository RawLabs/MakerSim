# MakerSim on Cloudflare

| Cloudflare project | Purpose | What to deploy |
| --- | --- | --- |
| `makersim-browser` | [Public simulator](https://makersim.rawcastdigital.com/) | The browser ZIP, including the on-device solver |
| `makersim-usage` | [Private usage report](https://makersim-usage.resolve-landing.workers.dev/) | [Worker code](analytics/worker.mjs) with the `DB` binding to D1 |

The simulator runs in the visitor’s browser. The analytics Worker counts actions independently. A report outage does not prevent a simulation.

The files in `deploy/landing/` and the VM scripts belong to the legacy preview. Use the browser package below for the public simulator.

## Publish

For a simulator update with usage counts enabled, run these commands from the repository root with Node.js, npm and Python 3.11+ installed.

```sh
npm --prefix frontend ci
python3 scripts/package_usage.py https://makersim.rawcastdigital.com https://makersim-usage.resolve-landing.workers.dev
python3 -m zipfile -t frontend/makersim-usage.zip
```

1. Open **Workers & Pages → makersim-browser → New deployment**. Confirm the custom domain is `makersim.rawcastdigital.com`.
2. Upload **`frontend/makersim-usage.zip`** and deploy to production. Despite the ZIP name, it belongs to **makersim-browser**.
3. Hard-refresh the [public simulator](https://makersim.rawcastdigital.com/). Run the [two-load comparison](../docs/browser-workspace.md#compare-two-tests). Check that the scale stays fixed, the movement bars update, and a second click on the circular arrow stops rotation.
4. With **Share usage counts** enabled, refresh the [report](https://makersim-usage.resolve-landing.workers.dev/) and check today’s example counts. Disable sharing for routine internal tests.

For a build with counts disabled, use the [standard browser ZIP instructions](../docs/browser-workspace.md#upload-the-simulator-to-cloudflare). Both builds include the solver. No DNS changes are required for routine releases.

## Analytics and weekly checks

Use the [analytics guide](analytics/README.md) to configure the database, allowed origin and report password. Update the analytics Worker only when its code or settings change. Keep the password in Cloudflare secrets.

On Mondays, compare the last two complete seven-day periods. Check how often visitors load a personal STL, set a hold and pull, and get a result. If activity drops to zero, verify the deployment and reporting path before drawing conclusions about demand.
