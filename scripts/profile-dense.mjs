// Serve only static benchmark assets and exercise the production viewer and numerical worker.
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve,extname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.MAKERSIM_PLAYWRIGHT_MODULE || 'playwright');
const root=fileURLToPath(new URL('../',import.meta.url));
const fixtures=process.argv[2];
if(!fixtures) throw Error('Pass the directory created by dense_hook_fixture.py');
const server=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  try {
    if(path==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end('<div style="width:640px;height:480px" id="view"></div>');
    let file;
    if(/^\/(?:hook|bushing)-\d+\.stl$/.test(path)) file=resolve(fixtures,basename(path));
    else if(/^\/(src|solver)\/[\w./-]+$/.test(path)) file=resolve(root,path.startsWith('/src/')?'frontend':'frontend/dist-browser','.'+path);
    else throw Error('missing');
    const bytes=await readFile(file);
    res.writeHead(200,{'Content-Type':({'.wasm':'application/wasm','.js':'text/javascript','.mjs':'text/javascript'})[extname(file)]||'application/octet-stream'}).end(bytes);
  } catch{res.writeHead(404).end();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
try {
  for(const facets of (process.argv.slice(3).length?process.argv.slice(3).map(Number):[50000,100000,250000,500000])){
    const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
    try {
      const page=await browser.newPage();
      await page.goto('http://127.0.0.1:'+server.address().port);
      const cdp=await browser.newBrowserCDPSession();
      const {processInfo}=await cdp.send('SystemInfo.getProcessInfo');
      const renderers=processInfo.filter(p=>p.type==='renderer');
      let stage='startup', peaks={}, sampling=false;
      const sample=async()=>{
        if(sampling)return;
        sampling=true;
        try{
          const usages=await Promise.all(renderers.map(async p=>Number((await readFile('/proc/'+p.id+'/status','utf8')).match(/VmRSS:\s+(\d+)/)[1])/1024));
          peaks[stage]=Math.max(peaks[stage]||0,...usages);
        } catch{} finally{sampling=false;}
      };
      const timer=setInterval(sample,50);
      page.on('console',m=>{if(m.text().startsWith('phase '))stage=m.text().slice(6)});
      try{
        const report=await page.evaluate(async ({facets,reduce,shape,target,tolerance})=>{
          const {PartViewer}=await import('/src/viewer.js');
          const viewer=new PartViewer(document.querySelector('#view'),{selection(){}});
          let file=new File([await (await fetch('/'+shape+'-'+facets+'.stl')).blob()],'hook.stl');
          const original=file; let worker=new Worker('/solver/worker.js',{type:'module'});
          const times={},heap={};
          const mark=(phase,h)=>{console.log('phase '+phase);times[phase]=performance.now();if(h)heap[phase]=h};
          async function request(operation,payload){
            return new Promise((done,fail)=>{
              worker.onerror=e=>fail(Error(e.message));
              worker.onmessage=({data})=>{
                if(data.stage)mark(data.stage,data.heapMiB);
                else if(data.error)fail(Error(data.error));
                else {mark(operation+' finished',data.heapMiB);done(data.result);}
              };
              worker.postMessage({operation,file,unit:'mm',modelId:'hook',triangleLimit:facets,target:Math.min(target,facets/2),tolerance,payload});
            });
          }
          let reduction;
          if(reduce){
            const {bytes,...stats}=await request('reduce');
            reduction=stats;
            file=new File([bytes],'simplified.stl');
            worker.terminate();worker=new Worker('/solver/worker.js',{type:'module'});
          }
          const meta=await request('open');
          if(!meta.simulation_ready || meta.triangles!==(reduction?.triangles??facets))throw Error(JSON.stringify(meta));
          await viewer.setFile(await original.arrayBuffer());
          mark('viewer ready');
          const result=await request('solve',{model_id:'hook',material_id:'generic-pla',
            fixtures:[{point:shape==="hook"?[30,0,0]:[12,0,-8.5],normal:shape==="hook"?[0,-1,0]:[0,0,-1],radius:6}],load:{point:shape==="hook"?[0,-30,0]:[-9,0,8.5],normal:shape==="hook"?[1,0,0]:[0,0,1],radius:6},
            direction:[0,0,-1],magnitude:5,unit:'N'});
          viewer.setResult(result);viewer.setDeformation(true);viewer.renderer.render(viewer.scene,viewer.camera);
          mark('field displayed');
          worker.terminate();
          let section;
          if(shape==='bushing' && reduce){
            // At this height the flange is below the ray. Four crossings measure
            // the outer wall and the bore independently of the global bounds.
            async function crossings(stl){
              const data=new DataView(await stl.arrayBuffer()), hits=[];
              for(let base=96;base<data.byteLength;base+=50){
                const vertex=o=>[0,4,8].map(k=>data.getFloat32(base+o+k,true));
                const [a,b,c]=[0,12,24].map(vertex);
                const by=b[1]-a[1],bz=b[2]-a[2],cy=c[1]-a[1],cz=c[2]-a[2];
                const det=by*cz-cy*bz;
                if(!det)continue;
                const dy=.137-a[1],dz=10.217-a[2],u=(dy*cz-dz*cy)/det,v=(dz*by-dy*bz)/det;
                if(u>=0 && v>=0 && u+v<=1)hits.push(a[0]+u*(b[0]-a[0])+v*(c[0]-a[0]));
              }
              return hits.sort((a,b)=>a-b);
            }
            const before=await crossings(original),after=await crossings(file);
            if(before.length!==4 || after.length!==4 || before.some((x,i)=>Math.abs(x-after[i])>tolerance))
              throw Error('Bore or wall cross-section changed outside tolerance.');
            section={before,after};
          }
          return {shape,facets,reduction,section,peakMPa:Math.max(...result.stress),cells:result.mesh.elements,mm:result.max_displacement_mm,times,heap};
        },{facets,reduce:!!process.env.REDUCE,shape:process.env.SHAPE||"hook",target:Number(process.env.TARGET||25000),tolerance:Number(process.env.TOLERANCE||.12)});
        console.log(JSON.stringify({...report,peakRendererMiB:peaks}));
      } finally{clearInterval(timer);}
    }finally{await browser.close();}
  }
}finally{server.close();}
