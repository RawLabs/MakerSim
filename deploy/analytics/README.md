# MakerSim usage report

The optional collector is a separate Cloudflare Worker with a D1 database. It records daily counts of fixed actions. The simulator works with the collector offline. Normal builds leave collection disabled.

## Set up in Cloudflare

1. In Cloudflare, create an empty [D1 database](https://developers.cloudflare.com/d1/get-started/) named `makersim-usage`. Create a separate Worker named `makersim-usage` in **Workers & Pages**. Keep the simulator in `makersim-browser`.
2. Add a **D1 database** [binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/) named `DB` pointing to the new database. Under **Settings → Variables and Secrets** add `APP_ORIGIN` as text with the exact value `https://makersim.rawcastdigital.com` (no trailing slash). Add `REPORT_PASSWORD` as a [secret](https://developers.cloudflare.com/workers/configuration/secrets/) with a long random ASCII password. Keep this password out of the app, Git and chat.
3. In the Worker editor replace the starter code with [worker.mjs](worker.mjs) and deploy. Open the Worker's HTTPS URL in a browser. Sign in with username `maker` and the secret. The empty report creates its table automatically.
4. Check that the Worker URL matches the second URL below before uploading the prepared ZIP. If it differs, rebuild from the repository root with the actual Worker origin. The script uses the existing frontend dependencies and reuses the browser runtime when available.

```sh
python3 scripts/package_usage.py https://makersim.rawcastdigital.com https://makersim-usage.resolve-landing.workers.dev
```

5. Upload `frontend/makersim-usage.zip` to **makersim-browser**. Use this packaging command for future releases too. A standard browser build omits the collector URLs.
6. Hard-refresh the production site. Confirm **Share usage counts** appears. Run the example, open a personal STL and simulate it. Refresh the report to check **Today**. Turn sharing off for your own routine tests. If counts stay zero, check that the URLs match exactly, the Worker binding is named `DB`, and browser privacy settings permit the requests.

## What to review on Mondays

Compare the last seven complete UTC days with the prior seven. Today is shown separately.

- **Simulator opened** counts page executions. Compare with Cloudflare traffic. A page that fails before JavaScript starts cannot report itself.
- **Page visits with a personal STL loaded** and **Page visits with a personal STL result** count each milestone once per page load. If the gap is large, compare blocked files, completed setups, simulation starts, errors and cancellations.
- **Example results** show trial use. **Own results** and repeat results show whether people run their own tests and iterate. Repeated runs count separately. Check which features people actually try before spending time on them.
- If everything goes quiet, run a test with counts enabled and verify the report updates before concluding usage dropped.

The app sends a bodyless POST to a fixed event path, with no cookies or referrer. The database stores UTC day, event name and count. It contains no IDs, IPs, geometry, filenames, settings, results or error text. Cloudflare processes network metadata to serve requests. Review platform logging separately. Counts persist until removed. To prune in the D1 console, run `DELETE FROM counts WHERE day < date('now','-90 days');`.

Counts are approximate. Refreshes, bots, forged requests and blockers can affect them. The origin check restricts ordinary browser submissions but cannot authenticate a public client. Use Cloudflare rate controls if abuse appears. The report requires a password. Browser Global Privacy Control, Do Not Track and the local opt-out disable sending. Opting out takes effect for future actions in that tab and persists across reloads where storage is available.
