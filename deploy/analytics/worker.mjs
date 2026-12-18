// Standalone Cloudflare Worker. Keep the public input vocabulary finite.
// The browser imports only the event names. No session IDs or custom values.
export const events = {
  opened: 'Simulator opened',
  used_own_file: 'Page visits with a personal STL loaded',
  reached_result: 'Page visits with a personal STL result',
  viewer_failed: '3D viewer unavailable',
  materials_failed: 'Material library unavailable',
  example_loaded: 'Example loaded',
  example_failed: 'Example failed to load',
  example_started: 'Example simulations started',
  example_solved: 'Example results displayed',
  example_failed_run: 'Example simulations failed',
  example_cancelled_run: 'Example simulations cancelled',
  file_selected: 'Own STL imports attempted',
  file_loaded: 'Own STLs loaded',
  file_blocked: 'STLs loaded with geometry issues',
  file_failed: 'STL imports failed',
  file_cancelled: 'STL imports cancelled',
  setup_ready: 'Own STLs with hold and pull set',
  file_started: 'Own simulations started',
  file_solved: 'Own results displayed',
  file_failed_run: 'Own simulations failed',
  file_cancelled_run: 'Own simulations cancelled',
  file_retested: 'Own results after first success on same model',
  pieces_changed: 'Piece selections applied',
  assembly_solved: 'Bonded assembly results',
  fine_solved: 'Fine mesh results',
  simplified: 'Reduced meshes accepted',
  movement: 'Movement shown',
  help: 'Help opened',
  toolpath: 'Toolpath link followed',
};

const schema = 'CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, event TEXT NOT NULL, total INTEGER NOT NULL, PRIMARY KEY(day,event)) WITHOUT ROWID';
const increment = "INSERT INTO counts VALUES (date('now'), ?, 1) ON CONFLICT(day,event) DO UPDATE SET total=total+1";
async function record(db,event){
  try {
    await db.prepare(increment).bind(event).run();
  } catch(error) {
    if(!String(error).includes('no such table'))throw error;
    await db.prepare(schema).run();
    await db.prepare(increment).bind(event).run();
  }
}

async function report(db){
  await db.prepare(schema).run();
  const {results}=await db.prepare(`SELECT event,
    SUM(CASE WHEN day=date('now') THEN total ELSE 0 END) today,
    SUM(CASE WHEN day>=date('now','-7 days') AND day<date('now') THEN total ELSE 0 END) recent,
    SUM(CASE WHEN day<date('now','-7 days') THEN total ELSE 0 END) previous
    FROM counts WHERE day>=date('now','-14 days') GROUP BY event`).all();
  const stats=new Map(results.map(row=>[row.event,row]));
  const rows=Object.entries(events).map(([event,label])=>{
    const {today=0,recent=0,previous=0}=stats.get(event)??{};
    return `<tr><th scope="row">${label}</th><td>${today}</td><td>${recent}</td><td>${previous}</td></tr>`;
  }).join('');
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>MakerSim usage</title>
    <style>body{max-width:830px;margin:4vw auto;padding:0 14px;font:16px/1.5 system-ui;color:#1b2941}
    table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:right;padding:9px;border-bottom:1px solid #dce1eb}
    th:first-child{text-align:left}tbody th{font-weight:400}thead{position:sticky;top:0;background:#1b2941;color:white}
    tbody tr:nth-child(2n){background:#f0f4fb}p{color:#46556c}@media(max-width:550px){th,td{padding:5px;font-size:13px}}</style>
    <h1>MakerSim usage</h1><p>Updated ${new Date().toISOString().slice(0,16).replace('T',' ')} UTC. Compare the last seven complete days with the seven before them. Today is separate.</p>
    <table><thead><tr><th>Action</th><th>Today</th><th>Last 7 days</th><th>Prior 7 days</th></tr></thead><tbody>${rows}</tbody></table>
    <p>These counts measure actions. One person can run many tests. Results include repeat runs. Blocked requests and abandoned tabs can leave gaps.</p>
    <p>Check own STL imports, setups and results in order. If imports are healthy but few setups finish, test the hold and pull controls. If starts exceed results, check failures and cancellations.</p></html>`,
    {headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}});
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.search)return new Response(null,{status:400});
    if(request.method==='GET' && url.pathname==='/'){
      if(!env.REPORT_PASSWORD)return new Response(null,{status:404});
      const auth=request.headers.get('Authorization');
      if(auth!=='Basic '+btoa('maker:'+env.REPORT_PASSWORD)){
        return new Response('Sign in to view usage.',{status:401,headers:{'WWW-Authenticate':'Basic realm="MakerSim usage"','Cache-Control':'no-store'}});
      }
      return report(env.DB);
    }
    const event=url.pathname.slice(1);
    if(request.method!=='POST'||!Object.hasOwn(events,event)||(request.body!==null && request.headers.get('Content-Length')!=='0'))return new Response(null,{status:400});
    if(!env.APP_ORIGIN || request.headers.get('Origin')!==env.APP_ORIGIN)return new Response(null,{status:403});
    await record(env.DB,event);
    return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':env.APP_ORIGIN,'Cache-Control':'no-store'}});
  }
};
