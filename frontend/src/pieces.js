// Labels refer to original facet order, including a sentinel for discarded facets.
// Always filter the source file so excluded pieces can be restored losslessly.
export async function selectedStl({source, labels, included}) {
  if(included.every(Boolean))return source;
  const bytes=new Uint8Array(await source.arrayBuffer());
  const keep=i=>included[labels.charCodeAt(i)]===true;
  let output;
  if(bytes.length===84+50*labels.length && new DataView(bytes.buffer).getUint32(80,true)===labels.length){
    let count=0;
    for(let i=0;i<labels.length;i++){
      if(!keep(i))continue;
      bytes.copyWithin(84+50*count,84+50*i,134+50*i);
      count++;
    }
    new DataView(bytes.buffer).setUint32(80,count,true);
    output=bytes.subarray(0,84+50*count);
  }else{
    const facets=['solid selection\n'];
    let count=0;
    for(const match of new TextDecoder().decode(bytes).matchAll(/\bfacet\b[\s\S]*?\bendfacet\b/g)){
      if(keep(count++))facets.push(match[0]+'\n');
    }
    if(count!==labels.length)throw Error('The ASCII STL has incomplete facets. Selection was unchanged.');
    output=facets.join('')+'endsolid selection\n';
  }
  return new File([output],source.name,{type:'model/stl'});
}

export function pieceCatalog(source,metadata,unit){
  if(!metadata.pieces)return null;
  const scale=unit==='inch'?25.4:1;
  const pieces=metadata.pieces.map(part=>({
    size:part.dimensions_mm.map(x=>x/scale),
    center:part.center_mm.map(x=>x/scale),
  }));
  return {source,pieces,labels:atob(metadata.face_pieces),included:pieces.map(()=>true)};
}

export function renderPieces(panel,catalog,unit,onChange){
  panel.hidden=!catalog;
  panel.replaceChildren();
  if(!catalog)return;
  const {pieces,included}=catalog;
  const count=included.filter(Boolean).length;
  const scale=unit==='inch'?25.4:1;
  const spans=[0,1,2].map(i=>{
    const values=pieces.map(p=>p.center[i]);
    return Math.max(...values)-Math.min(...values);
  });
  const axis=spans.indexOf(Math.max(...spans));
  const heading=document.createElement('strong');
  heading.textContent=`Pieces · ${count} of ${pieces.length} included`;
  const list=document.createElement('div');
  list.className='piece-list';
  pieces.forEach(({size,center},i)=>{
    const row=document.createElement('label');
    const input=document.createElement('input');
    input.type='checkbox';
    input.checked=included[i];
    input.onchange=()=>{
      const next=included.slice();
      next[i]=input.checked;
      input.checked=included[i];
      if(next.some(Boolean))onChange({...catalog,included:next});
    };
    const name=document.createElement('span');
    name.textContent=`Piece ${i+1}`;
    if(pieces.length===2 && spans[axis]>0){
      const side=center[axis]>pieces[1-i].center[axis]?1:0;
      name.textContent+=' · '+[['Left','Right'],['Front','Back'],['Lower','Upper']][axis][side];
    }
    const dimensions=document.createElement('small');
    dimensions.textContent=size.map(x=>+(x*scale).toFixed(2)).join(' × ')+' mm';
    name.append(dimensions);
    row.append(input,name);
    list.append(row);
  });
  const note=document.createElement('p');
  note.textContent=(count>1?'Bonded assembly. Fasteners are assumed at least as strong as the print. Gaps up to one empty mesh cell may close. ':'')+
    'Changing pieces clears holds, pull and results.';
  panel.append(heading,list,note);
}
