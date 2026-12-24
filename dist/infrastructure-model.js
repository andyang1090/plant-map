/* Infrastructure domain: derive the inventory from drawings, never duplicate assets. */
(function(root){
'use strict';
const key=(plan,id)=>JSON.stringify([plan,id]);
function inventory(d){
 const result=[],known=new Set();
 function scan(list,plan,workshop,floor){
  const rooms=list.filter(o=>o?.type==='room');
  for(const o of list){
   if(!o||!['workshop','room','cabinet'].includes(o.type))continue;
   const x=o.x+o.w/2,y=o.y+o.h/2;
   const enclosing=o.type==='cabinet'?rooms.filter(r=>x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h).sort((a,b)=>a.w*a.h-b.w*b.h):[];
   const room=enclosing.length===1?enclosing[0].name:enclosing.length>1?'位置重叠，待核实':'未关联机房';
   result.push({key:key(plan,o.id),plan,object:o,workshopId:workshop?.id||null,floorId:floor?.id||null,location:[workshop?.name||'厂区总平图',floor?.name,o.type==='cabinet'?room:null].filter(Boolean).join(' / '),ambiguous:enclosing.length>1});
  }
 }
 scan(d.items||[],null,null,null);
 for(const w of (d.items||[]).filter(o=>o?.type==='workshop')){
  for(const f of d.floorCatalog?.[w.id]||[{id:w.id,name:'1F',planKey:w.id}]){
   if(known.has(f.planKey))continue;known.add(f.planKey);scan(d.plans?.[f.planKey]||[],f.planKey,w,f);
  }
 }
 return result;
}
function links(d){return Array.isArray(d.infrastructure?.links)?d.infrastructure.links:[];}
function analyze(d){
 const assets=inventory(d),counts=new Map();
 for(const a of assets)counts.set(a.key,(counts.get(a.key)||0)+1);
 const cabinets=new Map(assets.filter(a=>a.object.type==='cabinet'&&counts.get(a.key)===1).map(a=>[a.key,a]));
 const seen=new Set(),ids=new Set(),valid=[],invalid=[];
 for(const l of links(d)){
  if(!l||typeof l.id!=='string'||ids.has(l.id)||!cabinets.has(l.a)||!cabinets.has(l.b)||l.a===l.b||typeof l.name!=='string'||!l.name.trim()){invalid.push(l);continue;}
  ids.add(l.id);
  const signature=JSON.stringify([...[l.a,l.b].sort(),l.name.trim().toLowerCase()]);
  if(seen.has(signature)){invalid.push(l);continue;}
  seen.add(signature);valid.push(l);
 }
 return {assets,cabinets,valid,invalid,duplicateAssets:assets.filter(a=>counts.get(a.key)>1)};
}
function reachable(graph,start,excluded){
 const seen=new Set([start]),queue=[start],adj=new Map();
 for(const l of graph){if(l.id===excluded||l.status==='停用')continue;for(const [a,b] of [[l.a,l.b],[l.b,l.a]]){if(!adj.has(a))adj.set(a,[]);adj.get(a).push(b);}}
 for(let i=0;i<queue.length;i++)for(const v of adj.get(queue[i])||[]){if(!seen.has(v)){seen.add(v);queue.push(v);}}
 return seen;
}
root.PlantInfrastructure={inventory,analyze,reachable,key,links};
})(globalThis);
