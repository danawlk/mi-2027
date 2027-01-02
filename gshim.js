/* Mi 2027 · conexión directa con Google (reemplaza las herramientas de Claude) */
(function(){
const CFG=window.MI2027_CFG||{};
const SCOPES='https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/spreadsheets';
const DATA_TAB='App datos';const CH=40000;
const COLS=['days','goals','months','events','savings','wheel','config','books','clean','journal'];
let tok=null,tokExp=0,tc=null,waiters=[];
try{const t=JSON.parse(localStorage.getItem('mi2027:tok')||'null');if(t&&t.exp>Date.now()+60000){tok=t.v;tokExp=t.exp}}catch(e){}

/* ---------- login ---------- */
function ui(){
  if(document.getElementById('glog'))return;
  const d=document.createElement('div');d.id='glog';
  d.innerHTML='<div class="glbox"><div class="glh">Mi <em>2027</em></div><button id="glbtn">Entrar con Google</button><p id="glmsg"></p></div>';
  const st=document.createElement('style');st.textContent='#glog{position:fixed;inset:0;z-index:9999;background:#fff;display:grid;place-items:center;font-family:"Inter Tight",system-ui,sans-serif}#glog[hidden]{display:none}.glbox{text-align:center;display:flex;flex-direction:column;gap:22px;align-items:center}.glh{font:600 56px/1 "Inter Tight",sans-serif;letter-spacing:-.05em;color:#2D3A47}.glh em{font-family:"Instrument Serif",serif;font-weight:400;color:#B46A72}#glbtn{border:0;border-radius:999px;background:#2D3A47;color:#fff;font:500 16px "Inter Tight",sans-serif;padding:14px 26px;cursor:pointer}#glmsg{color:#B46A72;font-size:14px;max-width:280px;margin:0}#grecon{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:9998;border:0;border-radius:999px;background:#B46A72;color:#fff;font:500 13px "Inter Tight",sans-serif;padding:9px 16px;box-shadow:0 6px 18px rgba(0,0,0,.15);cursor:pointer}';
  document.head.appendChild(st);document.body.appendChild(d);
  document.getElementById('glbtn').onclick=()=>ask(true);
}
function gisReady(){return new Promise(r=>{const ok=()=>window.google?.accounts?.oauth2;if(ok())return r();const i=setInterval(()=>{if(ok()){clearInterval(i);r()}},100)})}
async function ask(consent){
  await gisReady();
  if(!tc)tc=google.accounts.oauth2.initTokenClient({client_id:CFG.clientId,scope:SCOPES,callback:r=>{
    if(r.error){const m=document.getElementById('glmsg');if(m)m.textContent='No se pudo entrar. Probá de nuevo.';return}
    tok=r.access_token;tokExp=Date.now()+(+r.expires_in||3600)*1000;
    localStorage.setItem('mi2027:tok',JSON.stringify({v:tok,exp:tokExp}));
    document.getElementById('glog')?.setAttribute('hidden','');document.getElementById('grecon')?.remove();
    const w=waiters;waiters=[];w.forEach(f=>f(tok));
  }});
  tc.requestAccessToken({prompt:consent?'consent':''});
}
function token(){
  if(tok&&tokExp>Date.now()+60000)return Promise.resolve(tok);
  return new Promise(res=>{waiters.push(res);
    if(!tok){ui();document.getElementById('glog').removeAttribute('hidden')}
    else if(!document.getElementById('grecon')){const b=document.createElement('button');b.id='grecon';b.textContent='Tocá para reconectar con Google';b.onclick=()=>ask(false);document.body.appendChild(b)}
  });
}
async function api(url,opt={}){
  let t=await token();
  let r=await fetch(url,{...opt,headers:{...(opt.headers||{}),Authorization:'Bearer '+t,'Content-Type':'application/json'}});
  if(r.status===401){tok=null;tokExp=0;localStorage.removeItem('mi2027:tok');t=await token();r=await fetch(url,{...opt,headers:{...(opt.headers||{}),Authorization:'Bearer '+t,'Content-Type':'application/json'}})}
  if(!r.ok){let d='';try{d=(await r.json())?.error?.message||''}catch(e){}throw Object.assign(new Error('google '+r.status),{status:r.status,detail:d})}
  return r.status===204?{}:r.json();
}
const S4='https://sheets.googleapis.com/v4/spreadsheets/';
const enc=encodeURIComponent;

/* ---------- herramientas (Calendar y Sheets) ---------- */
const tz=s=>/[zZ]|[+-]\d\d:\d\d$/.test(s)?s:s+'-03:00';
const mcp={async callTool(server,tool,a){
  if(server==='Google Calendar'&&tool==='list_events'){
    const q=new URLSearchParams({timeMin:tz(a.startTime),timeMax:tz(a.endTime),singleEvents:'true',orderBy:'startTime',maxResults:String(a.pageSize||250)});if(a.pageToken)q.set('pageToken',a.pageToken);
    const r=await api('https://www.googleapis.com/calendar/v3/calendars/primary/events?'+q);
    return{payload:{events:r.items||[],nextPageToken:r.nextPageToken}};
  }
  if(server==='Google Sheets'&&tool==='get_values'){const r=await api(S4+a.spreadsheetId+'/values/'+enc(a.range));return{payload:{values:r.values||[]}}}
  if(server==='Google Sheets'&&tool==='update_values'){const r=await api(S4+a.spreadsheetId+'/values/'+enc(a.range)+'?valueInputOption=USER_ENTERED',{method:'PUT',body:JSON.stringify({range:a.range,majorDimension:'ROWS',values:a.values})});return{payload:r}}
  if(server==='Google Sheets'&&tool==='ensure_rows'){const m=await api(S4+a.spreadsheetId+'?fields='+enc('sheets.properties(sheetId,title,gridProperties.rowCount)'));const sh=(m.sheets||[]).map(x=>x.properties).find(p=>p.title===a.sheet);if(!sh)throw new Error('No encuentro la hoja '+a.sheet);const have=sh.gridProperties?.rowCount||0;
    if(have<a.rows)await api(S4+a.spreadsheetId+':batchUpdate',{method:'POST',body:JSON.stringify({requests:[{appendDimension:{sheetId:sh.sheetId,dimension:'ROWS',length:a.rows-have}}]})});return{payload:{rowCount:Math.max(have,a.rows)}}}
  throw Object.assign(new Error('herramienta no disponible'),{code:'server_not_connected'});
}};

/* ---------- base de datos en la planilla ---------- */
const LS=c=>'mi2027:c:'+c;
const mem={},rows={},subs={};
for(const c of COLS){try{mem[c]=JSON.parse(localStorage.getItem(LS(c))||'{}')}catch(e){mem[c]={}}}
const keep=c=>{try{localStorage.setItem(LS(c),JSON.stringify(mem[c]))}catch(e){}};
const snap=c=>({metadata:{fromCache:false},docs:Object.keys(mem[c]).map(id=>({id,data:()=>mem[c][id]}))});
const emit=c=>(subs[c]||[]).forEach(cb=>{try{cb(snap(c))}catch(e){console.error(e)}});
const pending=new Set();
async function pull(){
  const r=await api(S4+CFG.sheetId+'/values/'+enc("'"+DATA_TAB+"'!A2:Z"));
  const fresh={};COLS.forEach(c=>fresh[c]={});
  (r.values||[]).forEach((row,i)=>{const R=i+2;const [c,id,,...ch]=row;if(!c||!id||!fresh[c])return;
    try{fresh[c][id]=JSON.parse(ch.join(''));rows[c+'/'+id]=R}catch(e){}});
  for(const c of COLS){for(const id of Object.keys(mem[c]))if(pending.has(c+'/'+id))fresh[c][id]=mem[c][id];
    if(JSON.stringify(fresh[c])!==JSON.stringify(mem[c])){mem[c]=fresh[c];keep(c);emit(c)}}
}
async function put(c,id,v){
  const k=c+'/'+id;pending.add(k);
  try{
    if(v==null){const R=rows[k];if(R)await api(S4+CFG.sheetId+'/values/'+enc("'"+DATA_TAB+"'!A"+R+":Z"+R)+':clear',{method:'POST'});delete rows[k];return}
    const js=JSON.stringify(v),ch=[];for(let i=0;i<js.length;i+=CH)ch.push(js.slice(i,i+CH));
    const row=[c,id,new Date().toISOString(),...ch];
    const full=row.concat(Array(Math.max(0,26-row.length)).fill(''));let R=rows[k];
    if(R)await api(S4+CFG.sheetId+'/values/'+enc("'"+DATA_TAB+"'!A"+R+":Z"+R)+'?valueInputOption=RAW',{method:'PUT',body:JSON.stringify({values:[full]})});
    else{const r=await api(S4+CFG.sheetId+'/values/'+enc("'"+DATA_TAB+"'!A:Z")+':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',{method:'POST',body:JSON.stringify({values:[full]})});
      const m=/![A-Z]+(\d+)/.exec(r?.updates?.updatedRange||'');if(m)rows[k]=+m[1]}
  }finally{pending.delete(k)}
}
const db={
  collection:c=>({onSnapshot(cb){(subs[c]=subs[c]||[]).push(cb);setTimeout(()=>cb(snap(c)),0);return()=>{subs[c]=subs[c].filter(x=>x!==cb)}}}),
  doc:k=>{const [c,id]=k.split('/');return{
    async set(v){mem[c][id]=JSON.parse(JSON.stringify(v));keep(c);emit(c);await put(c,id,mem[c][id])},
    async delete(){delete mem[c][id];keep(c);emit(c);await put(c,id,null)}}}
};
let dbReady=null;
async function initDb(){await pull();setInterval(()=>{if(document.visibilityState==='visible')pull().catch(()=>{})},30000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')pull().catch(()=>{})})}
window.claude={use:async n=>{
  if(n==='mcp'){await token();return mcp}
  if(n==='db'){dbReady=dbReady||initDb().catch(e=>{console.error(e)});await dbReady;return db}
  return null}};
document.addEventListener('DOMContentLoaded',()=>{if(!tok){ui()}});
})();
