/* Infrastructure workspace, loaded after the drawing editor. */
(function(){
'use strict';
const M=window.PlantInfrastructure;
const el=(tag,text,attrs={})=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);return n;};
const button=(text,fn)=>{const n=el('button',text,{type:'button'});n.onclick=fn;return n;};
const dialog=el('dialog',null,{id:'infra-workspace','aria-labelledby':'infra-title'});
const style=el('style',`
#infra-workspace{width:min(1050px,94vw);max-width:94vw;max-height:88vh;padding:22px;border:1px solid #d5ded8;border-radius:14px;color:#20382e;background:#fff;overflow:auto}
#infra-workspace::backdrop{background:#182a2580}
#infra-workspace .infra-row{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:12px 0}
#infra-workspace input,#infra-workspace select{min-width:0;padding:8px;border:1px solid #d2ddd6;border-radius:6px;background:white;color:#20382e;max-width:100%}
#infra-workspace button{padding:7px 12px;border:1px solid #cbd8cf;border-radius:6px;background:#fff;color:#285943;cursor:pointer}
#infra-workspace button:disabled{opacity:.45;cursor:default}
#infra-workspace .infra-active{background:#235d43;color:white;border-color:#235d43}
#infra-workspace .infra-kpi{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;margin:12px 0}
#infra-workspace .infra-kpi div{border:1px solid #e2e9e4;padding:12px;border-radius:8px}
#infra-workspace .infra-kpi strong{display:block;font-size:23px;color:#235d43}
#infra-workspace .infra-muted{color:#64776b;font-size:12px}
#infra-workspace .infra-scroll{overflow:auto;max-height:47vh}
#infra-workspace table{width:100%;border-collapse:collapse;font-size:13px;text-align:left}
#infra-workspace th,#infra-workspace td{padding:9px;border-bottom:1px solid #e7ece8;vertical-align:middle;white-space:normal;overflow-wrap:anywhere}
#infra-workspace th{position:sticky;top:0;background:#f3f7f4}
#infra-workspace .infra-alert{background:#fff5e7;color:#875916;padding:10px;border-radius:6px}
#infra-workspace .infra-grow{flex:1 1 180px}
#infra-workspace h2{margin:0;font-size:21px}
#infra-workspace .infra-topology{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:8px;margin:12px 0}
#infra-workspace .infra-edge{border:1px solid #d9e5dd;padding:10px;border-radius:8px}
@media(max-width:650px){#infra-workspace{padding:12px}#infra-workspace td,#infra-workspace th{padding:6px}#infra-workspace .infra-scroll{max-height:50vh}}
`);
document.head.append(style);document.body.append(dialog);
let tab='assets',query='',kind='all',focusKey='',failedLink='';
const readonly=()=>window.plantMobileViewOnly?.()===true;
function label(a){return a?a.object.name+' · '+a.location:'已删除或不存在的机柜';}
function locate(a){
 dialog.close();
 if(a.workshopId){if(page!==a.workshopId)changePage(a.workshopId);if(a.floorId&&currentFloor()?.id!==a.floorId)switchFloor(a.floorId);}
 else if(page)changePage(null);
 if(!items().some(o=>o.id===a.object.id)){toast('无法定位对象');return;}
 setTool('select');if(typeof selectionIds!=='undefined'){selectionIds.clear();selectionIds.add(a.object.id);}
 selected=a.object.id;render();
 const o=a.object,r=svg.getBoundingClientRect();if(r.width>0&&r.height>0){const ratio=r.width/r.height,w=Math.max(150,o.w*2.5,o.h*2.5*ratio);camera={x:o.x+o.w/2-w/2,y:o.y+o.h/2-w/ratio/2,w,h:w/ratio};applyCamera();}
}
function download(rows){
 const quote=v=>{let s=String(v??'');if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
 const csv=[['类型','名称','位置','状态','规格','备注'],...rows.map(a=>[types[a.object.type],a.object.name,a.location,a.object.status,a.object.model,a.object.note])].map(row=>row.map(quote).join(',')).join('\r\n');
 const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));const a=el('a',null,{href:url,download:'infrastructure-assets.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function changeLinks(fn){
 if(readonly())return;
 checkpoint();data.infrastructure??={version:1,links:[]};if(!Array.isArray(data.infrastructure.links))data.infrastructure.links=[];
 fn(data.infrastructure.links);flushSave();paint();
}
function selectCabinet(graph,placeholder){
 const s=el('select',null,{'aria-label':placeholder,class:'infra-grow'});s.append(el('option',placeholder,{value:''}));for(const a of graph.cabinets.values())s.append(el('option',label(a),{value:a.key}));return s;
}
function filtered(g){return g.assets.filter(a=>(kind==='all'||a.object.type===kind)&&[a.object.name,a.location,a.object.note,a.object.model,a.object.status].join(' ').toLowerCase().includes(query.toLowerCase().trim()));}
function paint(){
 const g=M.analyze(data);dialog.replaceChildren();
 const head=el('div',null,{class:'infra-row'});const title=el('h2','IT 基础设施管理中心',{id:'infra-title',class:'infra-grow'});head.append(title,button('关闭',()=>dialog.close()));dialog.append(head,el('p','项目内资产台账、图纸定位与物理链路管理。数据随原项目备份。',{class:'infra-muted'}));
 const kpi=el('div',null,{class:'infra-kpi'});for(const [n,v] of [['车间',g.assets.filter(a=>a.object.type==='workshop').length],['机房',g.assets.filter(a=>a.object.type==='room').length],['机柜',g.cabinets.size],['有效链路',g.valid.length],['待核实',g.invalid.length+g.duplicateAssets.length+g.assets.filter(a=>a.ambiguous).length]]){const c=el('div');c.append(el('strong',v),el('span',n,{class:'infra-muted'}));kpi.append(c);}dialog.append(kpi);
 const tabs=el('div',null,{class:'infra-row'});for(const [id,name] of [['assets','资产台账'],['links','链路台账'],['topology','连接分析']]){const b=button(name,()=>{tab=id;paint()});if(tab===id)b.className='infra-active';tabs.append(b);}dialog.append(tabs);
 if(tab==='assets'){
  const controls=el('div',null,{class:'infra-row'}),search=el('input',null,{placeholder:'搜索编号、车间、楼层、备注',class:'infra-grow','aria-label':'资产搜索'});search.value=query;
  const filter=el('select',null,{'aria-label':'资产类型'});for(const [v,n] of [['all','全部类型'],['workshop','车间'],['room','机房'],['cabinet','机柜']])filter.append(el('option',n,{value:v}));filter.value=kind;
  const table=el('table'),thead=el('thead'),tr=el('tr');for(const n of ['类型','名称 / 编号','所属位置','状态 / 规格','操作'])tr.append(el('th',n));thead.append(tr);const tbody=el('tbody');table.append(thead,tbody);const sc=el('div',null,{class:'infra-scroll'});sc.append(table);
  const fill=()=>{tbody.replaceChildren();for(const a of filtered(g)){const o=a.object,row=el('tr');for(const v of [types[o.type],o.name,a.location,[o.status,o.model].filter(Boolean).join(' / ')||'—'])row.append(el('td',v));const c=el('td');c.append(button('定位',()=>locate(a)));row.append(c);tbody.append(row);}if(!tbody.children.length){const r=el('tr');r.append(el('td','没有匹配的资产',{colspan:'5'}));tbody.append(r);}};
  search.oninput=()=>{query=search.value;fill()};filter.onchange=()=>{kind=filter.value;fill()};controls.append(search,filter,button('导出 CSV',()=>download(filtered(g))));dialog.append(controls,sc);fill();return;
 }
 if(tab==='links'){
  if(!readonly()){
   const form=el('form',null,{class:'infra-row'}),a=selectCabinet(g,'A 端机柜'),b=selectCabinet(g,'B 端机柜'),name=el('input',null,{placeholder:'链路编号',required:'',maxlength:'80','aria-label':'链路编号'}),medium=el('select',null,{'aria-label':'介质'});for(const v of ['光纤','铜缆','其他'])medium.append(el('option',v));const submit=el('button','添加链路',{type:'submit'});form.append(a,b,name,medium,submit);
   form.onsubmit=e=>{e.preventDefault();const n=name.value.trim();if(!a.value||!b.value||a.value===b.value||!n){toast('请选择不同的两端机柜并填写编号');return;}if(g.valid.some(l=>[l.a,l.b].includes(a.value)&&[l.a,l.b].includes(b.value)&&l.name.toLowerCase()===n.toLowerCase())){toast('该链路已存在');return;}changeLinks(ls=>ls.push({id:crypto.randomUUID(),a:a.value,b:b.value,name:n,medium:medium.value,status:'在用'}));};dialog.append(form);
  }
  const sc=el('div',null,{class:'infra-scroll'}),table=el('table'),head=el('tr');for(const n of ['链路编号','A 端','B 端','介质 / 状态','操作'])head.append(el('th',n));const th=el('thead');th.append(head);const body=el('tbody');table.append(th,body);
  for(const l of M.links(data)){const row=el('tr'),valid=g.valid.includes(l);for(const v of [l?.name||'异常记录',label(g.cabinets.get(l?.a)),label(g.cabinets.get(l?.b)),valid?[l.medium,l.status||'在用'].join(' / '):'待核实'])row.append(el('td',v));const c=el('td');if(!readonly()){if(valid)c.append(button(l.status==='停用'?'启用':'停用',()=>changeLinks(ls=>{const t=ls.find(x=>x===l);if(t)t.status=t.status==='停用'?'在用':'停用'})));c.append(button('删除',()=>{if(confirm('删除此链路？'))changeLinks(ls=>{const i=ls.indexOf(l);if(i>=0)ls.splice(i,1)})}));}row.append(c);body.append(row);}
  if(!body.children.length){const r=el('tr');r.append(el('td','尚未登记链路',{colspan:'5'}));body.append(r);}
  if(g.invalid.length)dialog.append(el('p','有 '+g.invalid.length+' 条无效或悬空链路；保留原记录供核实，不参与连接分析。',{class:'infra-alert'}));sc.append(table);dialog.append(sc);return;
 }
 const controls=el('div',null,{class:'infra-row'}),start=selectCabinet(g,'选择起始机柜'),failure=el('select',null,{'aria-label':'模拟断开链路',class:'infra-grow'});start.value=focusKey;failure.append(el('option','不模拟故障',{value:''}));for(const l of g.valid.filter(l=>l.status!=='停用'))failure.append(el('option','模拟断开：'+l.name,{value:l.id}));failure.value=failedLink;controls.append(start,failure);dialog.append(controls);
 const result=el('div');dialog.append(result);
 const show=()=>{result.replaceChildren();focusKey=start.value;failedLink=failure.value;if(!g.cabinets.has(focusKey)){result.append(el('p','请选择起始机柜。',{class:'infra-muted'}));return;}const before=M.reachable(g.valid,focusKey,null),after=M.reachable(g.valid,focusKey,failedLink),lost=[...before].filter(k=>!after.has(k));result.append(el('p','正常可达 '+(before.size-1)+' 台其他机柜；模拟后可达 '+(after.size-1)+' 台。'+(failedLink?'失去物理连通性 '+lost.length+' 台。':'')));result.append(el('p','仅分析已登记的无向物理链路，不代表 VLAN、STP、路由或实际业务可用性。',{class:'infra-muted'}));const grid=el('div',null,{class:'infra-topology'});for(const l of g.valid.filter(l=>before.has(l.a)&&before.has(l.b))){const card=el('div',null,{class:'infra-edge'});card.append(el('strong',l.name+(l.id===failedLink?' · 模拟断开':l.status==='停用'?' · 停用':'')),el('p',label(g.cabinets.get(l.a))+' ↔ '+label(g.cabinets.get(l.b)),{class:'infra-muted'}));grid.append(card);}result.append(grid);if(lost.length){const list=el('ul');for(const k of lost)list.append(el('li',label(g.cabinets.get(k))));result.append(el('h3','失去连通性的机柜'),list);}};start.onchange=failure.onchange=show;show();
}
const open=button('基础设施',()=>{paint();dialog.showModal();});open.id='infra-open';open.className='fluent-command';document.querySelector('.headeractions')?.prepend(open);
})();
