/* Land Advances inside FlowSuit ERP (hassan 2026-12-15: "make it like HSEC and TAJ is built"). Copied from the
   stand-alone LAND-ADVANCES app; changes: API at window.LAND_API with the ERP's CSRF token, no Users / My password
   (ERP > Users and access and ERP account), Sign out -> back to FlowSuit ERP. */
{
/* Land Advances – shared front end. Runs against api.php (PHP + SQL) or, in the
   online preview, against data embedded in the page. */
const MODE = window.APP_MODE || 'artifact';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TABLES = {
  parties: ['name','phone','notes'],
  deals: ['party_id','deal_no','name','status','notes'],
  parcels: ['deal_id','moza','khasra','kanal','marla','sarsai','transferred','rate','sort'],
  payments: ['deal_id','kind','amount','particulars','cheque_no','cheque_date','clearing_date','status','sort'],
  transfers: ['deal_id','moza','khasra','kanal','marla','sarsai','rate','seller','land_value','registry_no','intiqal_no','reg_date','reg_deal_no','sort']
};
const NUM = new Set(['id','party_id','deal_id','kanal','marla','sarsai','transferred','rate','amount','land_value','sort']);
const DEAL_STATUSES = ['Under Bayana','Completed','Cancelled'];
const PAY_STATUSES = ['Cleared','Cleared (date not recorded)','Not cleared','Post-dated','Bounced'];
let D = {settings:{company:'TAJ RESIDENCIA'}, parties:[], deals:[], parcels:[], payments:[], transfers:[]};
let ME = null; // signed-in user in the PHP version: {username, full_name, role}
let saved = null, dirty = false, artifactApi = null, downloadsApi = null;
let ui = {statuses:['Under Bayana','Completed'], q:'', payFilter:'all', posParty:'all'};

/* ---------- numbers ---------- */
const area = r => (+r.kanal||0) + (+r.marla||0)/20 + (+r.sarsai||0)/180;
const fm = (n, d=0) => (Math.round((+n||0)*10**d+1e-7*Math.sign(+n||0))/10**d).toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d});
const fmk = n => fm(n,2);
const r2 = n => Math.round((+n||0)*100+1e-7*Math.sign(+n||0))/100;
const crore = n => { const a=Math.abs(n); return a>=1e7 ? (n/1e7).toFixed(2)+' crore' : a>=1e5 ? (n/1e5).toFixed(2)+' lakh' : ''; };
const cleared = s => /^cleared/i.test(String(s||'').trim());
const kms = (k,m,s) => { let S=s, M=m+Math.floor(S/9+1e-9); S=S-Math.floor(S/9+1e-9)*9; let K=k+Math.floor(M/20); M=M%20; return `${K}K ${M}M ${r2(S)}S`; };
const today = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const byParty = pid => D.deals.filter(d=>d.party_id===pid).sort((a,b)=>String(a.deal_no).localeCompare(String(b.deal_no),undefined,{numeric:true}));
const ofDeal = (t,id) => D[t].filter(r=>r.deal_id===id).sort((a,b)=>(a.sort||0)-(b.sort||0)||a.id-b.id);
const party = id => D.parties.find(p=>p.id===id);
const deal = id => D.deals.find(d=>d.id===id);

function calc(pid, statuses){
  const deals = byParty(pid).filter(d=>!statuses || statuses.includes(d.status||'Under Bayana'));
  const c = {deals, adv:0, adj:0, lv:0, land:0, landTr:0, remValue:0, paidAll:0, pending:0, dealValue:0, parcelTr:0, kms:[0,0,0]};
  for (const d of deals){
    for (const p of ofDeal('parcels',d.id)){ const a=area(p); c.land+=a; c.parcelTr+=+p.transferred||0; c.remValue+=Math.max(0,a-(+p.transferred||0))*(+p.rate||0); c.dealValue+=Math.round(a*(+p.rate||0)); }
    for (const p of ofDeal('payments',d.id)){ const a=+p.amount||0; c.paidAll+=a; if(cleared(p.status)){ if(p.kind==='Adjustment') c.adj+=a; else c.adv+=a; } else c.pending+=a; }
    for (const t of ofDeal('transfers',d.id)){ c.lv+=+t.land_value||0; c.landTr+=area(t); c.kms[0]+=+t.kanal||0; c.kms[1]+=+t.marla||0; c.kms[2]+=+t.sarsai||0; }
  }
  c.net = c.adv + c.adj - c.lv;
  c.rem = c.land - c.landTr;
  c.oldBudget = Math.max(0, c.remValue - c.net);
  // budget = deal-wise "net to pay to complete" (same as section 4 on each dealer sheet)
  const PT = posTotals(deals.map(dealPos)); c.budget = PT.toPay; 
  return c;
}

/* deal-wise position: advance issued against a deal vs value of land received on it */
function dealPos(d){
  const pc = ofDeal('parcels',d.id), tr = ofDeal('transfers',d.id);
  const pays = ofDeal('payments',d.id).filter(p=>cleared(p.status));
  const sumK = rs => rs.reduce((a,x)=>[a[0]+(+x.kanal||0),a[1]+(+x.marla||0),a[2]+(+x.sarsai||0)],[0,0,0]);
  const land = pc.reduce((a,x)=>a+area(x),0), dv = pc.reduce((a,x)=>a+Math.round(area(x)*(+x.rate||0)),0);
  // registry-only deals (no agreement land): deal value = land value of the transfers at their own rate
  if (!dv && !land && tr.length){ return dealPosReg(d, tr, pays, sumK); }
  const rates = [...new Set(pc.map(x=>+x.rate||0).filter(Boolean))];
  const adv = pays.reduce((a,x)=>a+(+x.amount||0),0), lv = tr.reduce((a,x)=>a+(+x.land_value||0),0), trK = tr.reduce((a,x)=>a+area(x),0);
  const bal = Math.round(adv - lv);
  return {d, moza:[...new Set(pc.map(x=>x.moza).concat(tr.map(x=>x.moza)).filter(m=>m && !/^\(/.test(m)))].join(', '),
    land, landTxt: land ? kms(...sumK(pc)) : '', rate: rates.length===1 ? rates[0] : null, rateTxt: rates.map(fm).join(' / '), dv,
    adv, lv, trK, trTxt: trK ? kms(...sumK(tr)) : '', bal, pos: bal>0 ? 'Receivable' : bal<0 ? 'Payable' : 'Settled',
    toComplete: dv - adv};
}
function dealPosReg(d, tr, pays, sumK){
  const land = tr.reduce((a,x)=>a+area(x),0), dv = tr.reduce((a,x)=>a+(+x.land_value||0),0), lv = dv;
  const rates = [...new Set(tr.map(x=>+x.rate||0).filter(Boolean))];
  const adv = pays.reduce((a,x)=>a+(+x.amount||0),0), bal = Math.round(adv - lv);
  return {d, moza:[...new Set(tr.map(x=>x.moza).filter(m=>m && !/^\(/.test(m)))].join(', '), land, landTxt: kms(...sumK(tr)),
    rate: rates.length===1 ? rates[0] : null, rateTxt: rates.map(fm).join(' / '), dv, adv, lv, trK: land, trTxt: kms(...sumK(tr)), bal,
    pos: bal>0 ? 'Receivable' : bal<0 ? 'Payable' : 'Settled', toComplete: dv - adv};
}
function posTotals(list){ const t={dv:0,adv:0,lv:0,rec:0,pay:0,toComplete:0}; for(const x of list){ t.dv+=x.dv; t.adv+=x.adv; t.lv+=x.lv; t.toComplete+=x.toComplete; if(x.bal>0) t.rec+=x.bal; else t.pay+=-x.bal; } t.net=t.rec-t.pay; t.toPay=Math.max(0, t.toComplete); return t; }
const posPill = x => `<span class="pill ${x.bal>0?'wait':x.bal<0?'no':'ok'}">${x.pos}</span>`;
function posTable(list, withParty){
  const t = posTotals(list);
  return `<div class="scroll"><table class="stack"><thead><tr>${withParty?'<th>Dealer</th>':''}<th>Deal #</th><th>Seller / deal</th><th>Moza</th><th>Agreement land</th><th class="n">Rate / kanal</th><th class="n">Deal value</th><th class="n">Advance issued</th><th>Land transferred</th><th class="n">Adv adjusted (land value)</th><th class="n">Balance</th><th>Position</th><th class="n">To pay to complete</th></tr></thead><tbody>
  ${list.map(x=>`<tr class="click" data-go="party-${x.d.party_id}" tabindex="0">${withParty?`<td class="nm">${esc(party(x.d.party_id).name)}</td>`:''}<td class="nm">${esc(x.d.deal_no)}</td><td class="pt">${esc(x.d.name)}</td><td>${esc(x.moza)}</td><td class="nm">${esc(x.landTxt)}</td><td class="n">${esc(x.rateTxt)}</td><td class="n">${fm(x.dv)}</td><td class="n">${fm(x.adv)}</td><td class="nm">${esc(x.trTxt)}</td><td class="n">${fm(x.lv)}</td><td class="n ${x.bal<0?'neg':''}"><b>${x.bal<0?'('+fm(-x.bal)+')':fm(x.bal)}</b></td><td>${posPill(x)}</td><td class="n ${x.toComplete<0?'neg':''}">${x.toComplete<0?'('+fm(-x.toComplete)+')':fm(x.toComplete)}</td></tr>`).join('') || `<tr><td colspan="${withParty?13:12}" class="empty">No deals</td></tr>`}
  <tr class="tot">${withParty?'<td></td>':''}<td colspan="5">TOTAL</td><td class="n">${fm(t.dv)}</td><td class="n">${fm(t.adv)}</td><td></td><td class="n">${fm(t.lv)}</td><td class="n">${fm(t.net)}</td><td></td><td class="n ${t.toComplete<0?'neg':''}"><b>${t.toComplete<0?'('+fm(-t.toComplete)+')':fm(t.toComplete)}</b></td></tr></tbody></table></div>
  <div class="bal"><span>Receivable from dealer (advance not yet covered by land)</span><b>${fm(t.rec)}</b><span>Payable to dealer (land received beyond advance)</span><b class="neg">${t.pay?'('+fm(t.pay)+')':'0'}</b><span class="t"><b>Net receivable</b></span><b class="t ${t.net<0?'neg':''}">${fm(t.net)}</b></div>`;
}

/* ---------- storage ---------- */
function normalize(data){
  const out = {settings:Object.assign({company:'TAJ RESIDENCIA'}, data.settings||{})};
  for (const t in TABLES) out[t] = (data[t]||[]).map(r=>{ const o={id:+r.id}; for(const k of TABLES[t]) o[k] = NUM.has(k) ? (r[k]===''||r[k]==null ? (k==='sort'?0:null) : +r[k]) : (r[k]??''); return o; });
  return out;
}
const Store = {
  async load(){
    if (MODE==='php'){ const r = await fetch(window.LAND_API+'?action=all',{cache:'no-store',credentials:'same-origin'}); const j = await r.json(); if(j.error) throw new Error(j.error); if(j.login){ location.reload(); return; } ME = j.me || null; D = normalize(j); document.body.classList.toggle('ro', !canEdit()); }
    else { D = normalize(JSON.parse($('#state').textContent)); saved = JSON.stringify(D); }
  },
  async api(body){ const r = await fetch(window.LAND_API,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':window.LAND_CSRF||''},body:JSON.stringify(body)}); const j = await r.json(); if(j.error) throw new Error(j.error); return j; },
  async save(t,row){
    const clean = {}; for (const k of TABLES[t]) clean[k] = row[k]; if(row.id) clean.id = row.id;
    if (MODE==='php'){ await this.api({action:'save',table:t,row:clean}); await this.load(); return; }
    if (clean.id){ const i = D[t].findIndex(r=>r.id===clean.id); D[t][i] = Object.assign(D[t][i], clean); }
    else { clean.id = D[t].reduce((m,r)=>Math.max(m,r.id),0)+1; D[t].push(clean); }
    D = normalize(D); markDirty();
    return clean;
  },
  async remove(t,id){
    if (MODE==='php'){ await this.api({action:'delete',table:t,id}); await this.load(); return; }
    const kill = {parties:new Set(), deals:new Set()};
    if (t==='parties'){ kill.parties.add(id); D.deals.filter(d=>d.party_id===id).forEach(d=>kill.deals.add(d.id)); }
    if (t==='deals') kill.deals.add(id);
    D.parties = D.parties.filter(r=>!kill.parties.has(r.id));
    D.deals = D.deals.filter(r=>!kill.deals.has(r.id));
    for (const x of ['parcels','payments','transfers']) D[x] = D[x].filter(r=>!kill.deals.has(r.deal_id) && !(t===x && r.id===id));
    markDirty();
  },
  async setting(k,v){ D.settings[k]=v; if(MODE==='php') await this.api({action:'setting',key:k,value:v}); else markDirty(); }
};
function markDirty(){ dirty = JSON.stringify(D)!==saved; const b=$('#savebar'); if(b) b.classList.toggle('on', dirty); }

/* ---------- self-saving preview ---------- */
async function publishPreview(){
  if (!artifactApi){ toast('Saving is not available in this view. Your changes stay until you close the page.'); return; }
  const css = $('#css').textContent, js = $('#appjs').textContent;
  const state = JSON.stringify(D).replace(/</g,'\\u003c');
  const html = `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Land advances</title>\n<meta name="claude:search" content="${esc(document.querySelector('meta[name="claude:search"]')?.content||'')}">\n<style id="css">${css}</style></head><body><div id="app"></div>\n<script type="application/json" id="state">${state}<\/script>\n<script id="appjs">${js}<\/script></body></html>`;
  $('#savebtn').disabled = true; $('#savebtn').textContent = 'Saving…';
  try { await artifactApi.publish(html); saved = JSON.stringify(D); markDirty(); toast('Saved'); }
  catch(e){ toast(e && e.code==='conflict' ? 'Someone else saved first; the page is reloading with their version.' : 'Could not save: '+(e.message||e.code||e)); }
  finally { $('#savebtn').disabled=false; $('#savebtn').textContent='Save changes'; }
}

/* ---------- shell ---------- */
const canEdit = () => MODE!=='php' || (ME && (ME.role==='admin' || ME.role==='editor'));
const canDel = () => MODE!=='php' || (ME && ME.role==='admin');
const isAdmin = () => MODE==='php' && ME && ME.role==='admin';
const ROLE_TXT = {admin:'Admin – everything, incl. users and deleting', editor:'Editor – add and change records, no deleting', viewer:'Viewer – read and export only'};
const ICON = {
  users:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  activity:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12h4l3 8 4-16 3 8h4"/></svg>',
  key:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg>',
  status:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/></svg>',
  parties:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-5-5"/></svg>',
  payments:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/></svg>',
  reports:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8M9 9h3"/></svg>',
  transfers:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 20l6-14 4 8 3-4 5 10z"/></svg>',
  export:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>'
};
function shell(){
  $('#app').innerHTML = `<nav><div class="brand"><i>₨</i><div><span id="co"></span><small>Land advances</small></div></div>
  ${[['status','Land status'],['parties','Dealers'],['payments','Payments'],['transfers','Land transferred'],['reports','Reports']].map(([k,l])=>`<a href="#${k}" data-nav="${k}">${ICON[k]}<span>${l}</span></a>`).join('')}
  ${isAdmin()?`<a href="#users" data-nav="users">${ICON.users}<span>Users</span></a><a href="/erp/m/land?manage=1">${ICON.export}<span>Load data file</span></a><a href="#activity" data-nav="activity">${ICON.activity}<span>Activity log</span></a>`:''}
  ${MODE==='php'&&ME?`<div class="who">Signed in as <b>${esc(ME.full_name||ME.username)}</b><br>${esc((ME.role||'').replace(/^./,c=>c.toUpperCase()))}</div>`:''}
  ${MODE==='php'?'<a href="/erp" id="navout"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg><span>ERP home</span></a><a href="/erp/account" class="navx"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/></svg><span>My password</span></a><a href="#" id="navsignout" class="navx"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 4H5v16h4M14 8l4 4-4 4M18 12H8"/></svg><span>Sign out</span></a>':''}<div class="grow"></div><button class="new" id="navnew" type="button">+ New</button></nav>
  <main id="main"></main>
  <div class="savebar" id="savebar"><span>You have unsaved changes</span><button class="btn s" id="undo" type="button">Discard</button><button class="btn p s" id="savebtn" type="button">Save changes</button></div>
  <div class="toast" id="toast"></div>
  <dialog id="dlg"><form method="dialog" id="dform"></form></dialog>`;
  $('#co').textContent = D.settings.company;
  $('#navnew').onclick = () => newMenu();
  $('#savebtn').onclick = publishPreview;
  $('#undo').onclick = () => { D = JSON.parse(saved); markDirty(); route(); toast('Changes discarded'); };
  window.addEventListener('beforeunload', e => { if (dirty){ e.preventDefault(); e.returnValue=''; } });
}
function toast(m){ const t=$('#toast'); t.textContent=m; t.style.display='block'; clearTimeout(toast.h); toast.h=setTimeout(()=>t.style.display='none',3200); }

// cut-off table cells show their full text on hover
document.addEventListener('mouseover', e => { const td = e.target.closest && e.target.closest('td'); if (td && !td.title && td.scrollWidth > td.clientWidth+1) td.title = td.textContent.trim(); });
function route(){
  const h = location.hash.slice(1) || 'status';
  const [v,id] = h.split(/-(?=\d+$)/);
  document.querySelectorAll('nav a[data-nav]').forEach(a=>a.classList.toggle('on', a.dataset.nav===v || (v==='party'&&a.dataset.nav==='parties') || (h.startsWith('report-')&&a.dataset.nav==='reports')));
  const m = $('#main');
  if (v==='party' && party(+id)) m.innerHTML = viewParty(+id);
  else if (v==='parties') m.innerHTML = viewParties();
  else if (v==='payments') m.innerHTML = viewPayments();
  else if (v==='transfers') m.innerHTML = viewTransfers();
  else if (v==='reports') m.innerHTML = viewReports();
    else if (v==='users' && isAdmin()){ m.innerHTML = '<p class="note">Loading users…</p>'; viewUsers(); }
  else if (v==='activity' && isAdmin()){ m.innerHTML = '<p class="note">Loading activity…</p>'; viewActivity(); }
  else if (h.startsWith('report-')) m.innerHTML = viewReport(h.slice(7));
  else m.innerHTML = viewStatus();
  $('#co').textContent = D.settings.company;
  for (const tb of m.querySelectorAll('table.stack')){ const hs=[...tb.tHead.rows[0].cells].map(c=>c.textContent); for (const r of tb.tBodies[0].rows) [...r.cells].forEach((c,i)=>c.dataset.l=hs[i]||''); }
}

/* ---------- views ---------- */
function pendingCard(){
  const L = D.payments.filter(p=>!cleared(p.status)).map(p=>({p, d:deal(p.deal_id)})).filter(x=>x.d && party(x.d.party_id))
    .sort((a,b)=>(a.p.cheque_date||'9999').localeCompare(b.p.cheque_date||'9999') || party(a.d.party_id).name.localeCompare(party(b.d.party_id).name));
  const tot = L.reduce((s,x)=>s+(+x.p.amount||0),0);
  return `<section class="card"><header><h2>Pending cheques (not cleared)</h2><span class="mute" style="font-size:10pt">${L.length} cheques · ${fm(tot)} · click a cheque to mark it cleared</span></header>
  <div class="scroll"><table class="stack"><thead><tr><th>Cheque date</th><th>Dealer</th><th>Deal #</th><th>Cheque #</th><th>Particulars</th><th>Status</th><th class="n">Amount</th></tr></thead><tbody>
  ${L.map(({p,d})=>`<tr class="click" data-act="edit" data-t="payments" data-id="${p.id}" tabindex="0"><td class="nm">${p.cheque_date?esc(niceDate(p.cheque_date)):'<span class="mute">not entered</span>'}</td><td class="nm"><a class="pl" href="#party-${d.party_id}">${esc(party(d.party_id).name)}</a></td><td class="nm">${esc(d.deal_no)}</td><td class="nm">${esc(p.cheque_no||'')}</td><td class="pt">${esc(p.particulars||'')}</td><td><span class="pill">${esc(p.status||'Not cleared')}</span></td><td class="n">${fm(p.amount)}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No pending cheques</td></tr>'}
  <tr class="tot"><td colspan="6">TOTAL</td><td class="n">${fm(tot)}</td></tr></tbody></table></div></section>`;
}
function kpis(c){
  const k = (cls,label,val,sub='') => `<div class="kpi ${cls}"><span>${label}</span><b class="${val<0?'neg':''}">${fm(val)}</b><em>${sub}</em></div>`;
  return `<div class="kpis">${k('g','Advances issued',c.adv,crore(c.adv))}${k('a','Adjustments',c.adj,crore(c.adj))}${k('','Land value transferred',c.lv,crore(c.lv))}${k('g','Net receivable',c.net,crore(c.net))}
  <div class="kpi"><span>Remaining land</span><b>${fmk(c.rem)} K</b><em>of ${fmk(c.land)} kanal agreed</em></div>${k('r','Budget to purchase land',c.budget,crore(c.budget))}</div>`;
}
function sumAll(statuses){
  const rows = D.parties.map(p=>({p, c:calc(p.id,statuses)})).filter(r=>r.c.deals.length || !byParty(r.p.id).length).sort((a,b)=>(b.c.net-a.c.net)||a.p.name.localeCompare(b.p.name)); // largest net receivable first
  const t = {adv:0,adj:0,lv:0,net:0,land:0,landTr:0,rem:0,budget:0,paidAll:0,pending:0};
  for (const r of rows) for (const k in t) t[k]+=r.c[k];
  return {rows,t};
}
function viewStatus(){
  const {rows,t} = sumAll(ui.statuses);
  const q = ui.q.toLowerCase();
  const shown = rows.filter(r=>!q || r.p.name.toLowerCase().includes(q));
  return `<div class="top"><h1>Land status<small>Deals under bayana · ${D.parties.length} dealers · cleared payments only</small></h1>
   ${MODE!=='php'||isAdmin()?'<button class="btn" type="button" data-act="settings">Company name</button>':''}<a class="btn p" href="#report-land-status" style="text-decoration:none;display:inline-flex;align-items:center">Land Status Report</a></div>
  ${pendingCard()}
  <section class="card"><header><h2>Summary by dealer</h2><div class="tools"><button class="btn s" type="button" data-act="pdf-summary">PDF</button>
   <input type="search" id="q" placeholder="Search dealer" value="${esc(ui.q)}" aria-label="Search dealer">
   ${DEAL_STATUSES.map(s=>`<label class="mute"><input type="checkbox" data-st="${s}" ${ui.statuses.includes(s)?'checked':''}> ${s}</label>`).join(' ')}
   <button class="btn s p" type="button" data-act="new-party">+ Dealer</button></div></header>
  <div class="scroll"><table><thead><tr><th>Name / dealer</th><th class="n">Adv issued</th><th class="n">Adjustments</th><th class="n">Land value transferred</th><th class="n">Net receivable</th><th class="n">Land deal (kanal)</th><th class="n">Land transferred (kanal)</th><th class="n">Remaining land</th><th class="n">Budget required</th></tr></thead>
  <tbody>${shown.map(({p,c})=>`<tr class="click" data-go="party-${p.id}" tabindex="0"><td class="nm"><a class="pl" href="#party-${p.id}">${esc(p.name)}</a></td><td class="n">${fm(c.adv)}</td><td class="n ${c.adj<0?'neg':''}">${fm(c.adj)}</td><td class="n">${fm(c.lv)}</td><td class="n ${c.net<0?'neg':''}">${fm(c.net)}</td><td class="n">${fmk(c.land)}</td><td class="n">${fmk(c.landTr)}</td><td class="n">${fmk(c.rem)}</td><td class="n">${fm(c.budget)}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">No dealers match</td></tr>'}
  <tr class="tot"><td>TOTAL</td><td class="n">${fm(t.adv)}</td><td class="n">${fm(t.adj)}</td><td class="n">${fm(t.lv)}</td><td class="n">${fm(t.net)}</td><td class="n">${fmk(t.land)}</td><td class="n">${fmk(t.landTr)}</td><td class="n">${fmk(t.rem)}</td><td class="n">${fm(t.budget)}</td></tr></tbody></table></div>
  <p class="note">Net receivable = advances issued + adjustments − land value transferred. Budget required = total of each deal’s value − advance issued on it (deal-wise “to pay to complete”), never below zero. Cheques not yet cleared or post-dated are left out until marked cleared.</p></section>`;
}
function viewParties(){
  const q = ui.q.toLowerCase();
  const list = D.parties.slice().sort((a,b)=>a.name.localeCompare(b.name)).filter(p=>!q||p.name.toLowerCase().includes(q));
  return `<div class="top"><h1>Dealers<small>Land dealers and agents who receive advances</small></h1><span><button class="btn" type="button" data-act="new-deal">+ New deal</button> <button class="btn p" type="button" data-act="new-party">+ New dealer</button></span></div>
  <section class="card"><header><h2>${list.length} dealers</h2><div class="tools"><input type="search" id="q" placeholder="Search dealer" value="${esc(ui.q)}" aria-label="Search dealer"></div></header>
  <table class="stack"><thead><tr><th>Dealer</th><th>Phone</th><th class="n">Deals</th><th class="n">Paid (cleared)</th><th class="n">Pending cheques</th><th class="n">Net receivable</th></tr></thead><tbody>
  ${list.map(p=>{const c=calc(p.id);return `<tr class="click" data-go="party-${p.id}" tabindex="0"><td class="nm"><a class="pl" href="#party-${p.id}">${esc(p.name)}</a></td><td>${esc(p.phone)}</td><td class="n">${c.deals.length}</td><td class="n">${fm(c.adv+c.adj)}</td><td class="n">${c.pending?`<span class="pill wait">${fm(c.pending)}</span>`:''}</td><td class="n ${c.net<0?'neg':''}">${fm(c.net)}</td></tr>`}).join('') || '<tr><td colspan="6" class="empty">No dealers yet</td></tr>'}
  </tbody></table></section>`;
}
const statusPill = s => !s ? '' : `<span class="pill ${cleared(s)?'ok':/bounce|cancel/i.test(s)?'no':'wait'}">${esc(s)}</span>`;
function viewParty(pid){
  const p = party(pid), c = calc(pid), deals = byParty(pid);
  let rows = '';
  const dcol = new Map(deals.map((d,i)=>[d.id, DEAL_COLORS[i % DEAL_COLORS.length].slice(2)]));
  const bg = d => `style="background:light-dark(#${dcol.get(d.id)}, color-mix(in srgb, #${dcol.get(d.id)} 14%, transparent))"`;
  for (const d of deals){
    const pc = ofDeal('parcels',d.id), py = ofDeal('payments',d.id), n = Math.max(pc.length, py.length, 1), B = bg(d);
    const dm = `data-act="deal-menu" data-deal="${d.id}" title="Deal options: edit, add land line, payment, adjustment, transfer"`;
    for (let i=0;i<n;i++){
      const a = pc[i], b = py[i];
      const pa = a ? `data-act="edit" data-t="parcels" data-id="${a.id}"` : '';
      const pb = b ? `data-act="edit" data-t="payments" data-id="${b.id}"` : '';
      const ar = a ? area(a) : 0;
      rows += `<tr${i===0?' class="dfirst"':''}><td class="ed nm" ${i===0?B:''} ${dm}>${i===0?`<b>${esc(d.deal_no)}</b>`:''}</td><td class="ed pt" ${i===0?B:''} ${dm}>${i===0?esc(d.name)+(d.status&&d.status!=='Under Bayana'?` <span class="pill">${esc(d.status)}</span>`:''):''}</td>
      ${a ? `<td class="ed" ${B} ${pa}>${esc(a.moza)}</td><td class="ed kh" ${B} ${pa}>${esc(a.khasra)}</td><td class="n ed" ${B} ${pa}>${a.kanal??''}</td><td class="n ed" ${B} ${pa}>${a.marla??''}</td><td class="n ed" ${B} ${pa}>${a.sarsai??''}</td><td class="n ed" ${B} ${pa}><b>${fmk(ar)}</b></td><td class="n ed red" ${B} ${pa}>${fmk(a.transferred)}</td><td class="n ed" ${B} ${pa}><b>${fmk(ar-(+a.transferred||0))}</b></td><td class="n ed" ${B} ${pa}>${fm(a.rate)}</td><td class="n ed" ${B} ${pa}><b>${fm(ar*(+a.rate||0))}</b></td>` : `<td colspan="10" ${i===0?B:''}>${i===0?'<span class="mute">no land line – click the deal # to add one</span>':''}</td>`}
      ${b ? `<td class="n ed gap ${b.amount<0?'neg':''}" ${B} ${pb}>${fm(b.amount)}${b.kind==='Adjustment'?' <span class="pill wait">adj</span>':''}</td><td class="ed pt" ${pb}>${esc(b.particulars)}</td><td class="ed" ${pb}>${esc(b.cheque_no)}</td><td class="ed" ${pb}>${esc(b.cheque_date)}</td><td class="ed" ${pb}>${esc(b.clearing_date)}</td><td class="ed" ${pb}>${statusPill(b.status)}</td>` : `<td class="gap"></td><td colspan="5"></td>`}</tr>`;
    }
  }
  let tr = '';
  for (const d of deals) for (const t of ofDeal('transfers',d.id)) {
    const at = `data-act="edit" data-t="transfers" data-id="${t.id}"`;
    tr += `<tr class="click" ${at} tabindex="0"><td ${bg(d)}>${esc(d.deal_no)}</td><td class="pt" ${bg(d)}>${esc(d.name)}</td><td>${esc(t.moza)}</td><td class="kh">${esc(t.khasra)}</td><td class="n">${t.kanal??''}</td><td class="n">${t.marla??''}</td><td class="n">${t.sarsai??''}</td><td class="n"><b>${fmk(area(t))}</b></td><td class="n">${fm(t.rate)}</td><td>${esc(t.seller)}</td><td class="n">${fm(t.land_value)}</td><td>${esc(t.registry_no)}</td><td>${esc(t.intiqal_no)}</td><td>${esc(t.reg_date)}</td><td>${esc(t.reg_deal_no)}</td></tr>`;
  }
  const mismatch = Math.abs(c.parcelTr - c.landTr) > 0.011;
  return `<div class="top"><h1>${esc(p.name)}<small>${p.phone?esc(p.phone)+' · ':''}${deals.length} deals${p.notes?' · '+esc(p.notes):''}</small></h1>
   <button class="btn" type="button" data-act="edit" data-t="parties" data-id="${p.id}">Edit dealer</button><button class="btn p" type="button" data-act="new-deal" data-party="${p.id}">+ New deal</button></div>
  <div class="kpis sm">${kpis(c).replace(/^<div class="kpis">/,'')}
  <section class="card"><header><h2>1. Agreement and payments</h2><span class="mute" style="font-size:10pt">Click a line to edit it · click a deal # for deal options (edit deal, add land line, payment, adjustment, transfer)</span></header>
  <div class="scroll"><table class="dsheet"><thead><tr><th colspan="12">Agreement</th><th colspan="6" class="gap" style="border-left:2px solid var(--line)">Payments made</th></tr>
  <tr><th>Deal #</th><th>Deal name</th><th>Moza</th><th>Khasra #</th><th class="n">Kanal</th><th class="n">Marla</th><th class="n">Sarsai</th><th class="n">Area (K)</th><th class="n">Transferred (K)</th><th class="n">Balance (K)</th><th class="n">Rate / kanal</th><th class="n">Deal value</th><th class="n gap">Payment</th><th>Particulars</th><th>Cheque #</th><th>Cheque date</th><th>Clearing date</th><th>Status</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="18" class="empty">No deals yet. Use “+ New deal” to start.</td></tr>'}
  <tr class="tot"><td colspan="7">${deals.length>1?'TOTAL – ALL DEALS':'TOTAL'}</td><td class="n">${fmk(c.land)}</td><td class="n">${fmk(c.parcelTr)}</td><td class="n">${fmk(c.land-c.parcelTr)}</td><td></td><td class="n">${fm(c.dealValue)}</td><td class="n gap">${fm(c.paidAll)}</td><td colspan="5">Cleared ${fm(c.adv+c.adj)}${c.pending?` · Not cleared ${fm(c.pending)}`:''}</td></tr></tbody></table></div>
  ${mismatch?`<div class="warn">Transferred kanal on the land lines (${fmk(c.parcelTr)}) differs from the land transferred section (${fmk(c.landTr)}). Edit the land lines if a transfer was changed.</div>`:''}</section>
  <section class="card"><header><h2>2. Land transferred</h2>${deals.length?`<button class="btn s p" type="button" data-act="new-tr" data-party="${p.id}">+ Transfer</button>`:''}</header>
  <div class="scroll"><table><thead><tr><th>Deal #</th><th>Deal name</th><th>Moza</th><th>Khasra #</th><th class="n">Kanal</th><th class="n">Marla</th><th class="n">Sarsai</th><th class="n">Area (K)</th><th class="n">Rate / kanal</th><th>Seller</th><th class="n">Land value</th><th>Registry #</th><th>Intiqal #</th><th>Reg. date</th><th>Reg. deal no</th></tr></thead>
  <tbody>${tr || '<tr><td colspan="15" class="empty">No land transferred yet</td></tr>'}
  <tr class="tot"><td colspan="7">${deals.length>1?'TOTAL – ALL DEALS':'TOTAL'} = ${kms(...c.kms)}</td><td class="n">${fmk(c.landTr)}</td><td></td><td>Remaining ${fmk(c.rem)} K</td><td class="n">${fm(c.lv)}</td><td colspan="4"></td></tr></tbody></table></div></section>
  <section class="card"><header><h2>Balance</h2></header><div class="bal"><span>Total payments (cleared)</span><b>${fm(c.adv+c.adj)}</b><span>Less: land value</span><b>${fm(c.lv)}</b><span class="t"><b>Balance</b></span><b class="t ${c.net<0?'neg':''}">${fm(c.net)}</b></div></section>
  <section class="card"><header><h2>Deal-wise position</h2><span class="mute" style="font-size:13px">Balance = advance issued − value of land transferred. Positive: receivable from dealer. Negative: payable to dealer.</span></header>${posTable(deals.map(dealPos), false)}</section>`;
}
function viewPayments(){
  const q = ui.q.toLowerCase(), f = ui.payFilter;
  let list = [];
  for (const p of D.payments){ const d=deal(p.deal_id), pt=d&&party(d.party_id); if(!pt) continue;
    if (f==='cleared' && !cleared(p.status)) continue; if (f==='pending' && cleared(p.status)) continue; if (f==='adj' && p.kind!=='Adjustment') continue;
    if (q && !`${pt.name} ${d.deal_no} ${d.name} ${p.particulars} ${p.cheque_no}`.toLowerCase().includes(q)) continue;
    list.push({p,d,pt}); }
  list.sort((a,b)=>String(b.p.cheque_date||b.p.clearing_date).localeCompare(String(a.p.cheque_date||a.p.clearing_date)));
  const tot = list.reduce((s,x)=>s+(+x.p.amount||0),0);
  return `<div class="top"><h1>Payments<small>Every advance, installment and adjustment</small></h1><button class="btn p" type="button" data-act="new-pay">+ Payment</button><button class="btn" type="button" data-act="new-adj">+ Adjustment</button></div>
  <section class="card"><header><h2>${list.length} entries · ${fm(tot)}</h2><div class="tools"><input type="search" id="q" placeholder="Search dealer, deal, cheque" value="${esc(ui.q)}" aria-label="Search">
  <select id="pf" aria-label="Filter">${[['all','All'],['cleared','Cleared'],['pending','Not cleared / post-dated'],['adj','Adjustments']].map(([v,l])=>`<option value="${v}" ${f===v?'selected':''}>${l}</option>`).join('')}</select></div></header>
  <div class="scroll"><table class="stack"><thead><tr><th>Dealer</th><th>Deal</th><th class="n">Amount</th><th>Particulars</th><th>Cheque #</th><th>Cheque date</th><th>Clearing date</th><th>Status</th></tr></thead><tbody>
  ${list.slice(0,400).map(({p,d,pt})=>`<tr class="click" data-act="edit" data-t="payments" data-id="${p.id}" tabindex="0"><td>${esc(pt.name)}</td><td>${esc(d.deal_no)} ${esc(d.name)}</td><td class="n ${p.amount<0?'neg':''}">${fm(p.amount)}</td><td>${p.kind==='Adjustment'?'<span class="pill wait">adj</span> ':''}${esc(p.particulars)}</td><td>${esc(p.cheque_no)}</td><td>${esc(p.cheque_date)}</td><td>${esc(p.clearing_date)}</td><td>${statusPill(p.status)}</td></tr>`).join('') || '<tr><td colspan="8" class="empty">Nothing matches</td></tr>'}
  </tbody></table></div>${list.length>400?'<p class="note">Showing the first 400; search to narrow.</p>':''}</section>`;
}
function viewTransfers(){
  const q = ui.q.toLowerCase();
  const list = D.transfers.map(t=>{const d=deal(t.deal_id);return {t,d,pt:d&&party(d.party_id)}}).filter(x=>x.pt && (!q || `${x.pt.name} ${x.d.deal_no} ${x.t.moza} ${x.t.khasra} ${x.t.registry_no} ${x.t.intiqal_no}`.toLowerCase().includes(q)));
  const tl = list.reduce((s,x)=>s+(+x.t.land_value||0),0), ta = list.reduce((s,x)=>s+area(x.t),0);
  return `<div class="top"><h1>Land transferred<small>Registries and intiqals received against advances</small></h1><button class="btn p" type="button" data-act="new-tr">+ Transfer</button></div>
  <section class="card"><header><h2>${list.length} transfers · ${fmk(ta)} kanal · ${fm(tl)}</h2><div class="tools"><input type="search" id="q" placeholder="Search dealer, moza, registry" value="${esc(ui.q)}" aria-label="Search"></div></header>
  <div class="scroll"><table class="stack"><thead><tr><th>Dealer</th><th>Deal</th><th>Moza</th><th>Khasra #</th><th class="n">Area (K)</th><th class="n">Rate</th><th class="n">Land value</th><th>Registry #</th><th>Intiqal #</th><th>Reg. date</th></tr></thead><tbody>
  ${list.map(({t,d,pt})=>`<tr class="click" data-act="edit" data-t="transfers" data-id="${t.id}" tabindex="0"><td>${esc(pt.name)}</td><td>${esc(d.deal_no)}</td><td>${esc(t.moza)}</td><td>${esc(t.khasra)}</td><td class="n">${fmk(area(t))}</td><td class="n">${fm(t.rate)}</td><td class="n">${fm(t.land_value)}</td><td>${esc(t.registry_no)}</td><td>${esc(t.intiqal_no)}</td><td>${esc(t.reg_date)}</td></tr>`).join('') || '<tr><td colspan="10" class="empty">Nothing matches</td></tr>'}
  </tbody></table></div></section>`;
}

/* ---------- forms ---------- */
const dealOpts = pid => D.deals.filter(d=>d.party_id===pid).sort((a,b)=>String(a.deal_no).localeCompare(String(b.deal_no),undefined,{numeric:true})).map(d=>`<option value="${d.id}">${esc(d.deal_no+' · '+d.name)}</option>`).join('');
const dealOptions = (pid) => D.deals.filter(d=>!pid||d.party_id===pid).sort((a,b)=>party(a.party_id).name.localeCompare(party(b.party_id).name)||String(a.deal_no).localeCompare(String(b.deal_no),undefined,{numeric:true}))
  .map(d=>[d.id, `${party(d.party_id).name} · ${d.deal_no} ${d.name}`]);
const uniq = (t,k) => [...new Set(D[t].map(r=>r[k]).filter(Boolean))].sort();
function nextDealNo(){ const n = D.deals.reduce((m,d)=>Math.max(m, +(String(d.deal_no).match(/\d+/)||[0])[0]),0)+1; return 'D-'+String(n).padStart(3,'0'); }
const LAND = [['moza','Moza','text',{list:'mozas'}],['khasra','Khasra #'],['kanal','Kanal','number'],['marla','Marla','number'],['sarsai','Sarsai','number']];
const FORMS = {
  parties: {title:'Dealer', fields:[['name','Dealer name','text',{req:1,w:1}],['phone','Phone'],['notes','Notes','text',{w:1}]]},
  deals: {title:'Deal', fields:[['party_id','Dealer','select',{opts:()=>D.parties.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>[p.id,p.name]),req:1,w:1}],['deal_no','Deal #','text',{req:1}],['status','Deal status','select',{opts:()=>DEAL_STATUSES.map(s=>[s,s])}],['name','Deal name / particulars','text',{req:1,w:1}],['notes','Notes','text',{w:1}]]},
  parcels: {title:'Land line (agreement)', fields:[['deal_id','Deal','dealpick',{req:1}],...LAND,['transferred','Transferred (kanal)','number'],['rate','Rate / kanal','number']], calc:r=>{const a=area(r);return `Area ${fmk(a)} kanal · balance ${fmk(a-(+r.transferred||0))} K · deal value ${fm(a*(+r.rate||0))}`}},
  payments: {title:'Payment', fields:[['deal_id','Deal','dealpick',{req:1}],['amount','Amount','number',{req:1}],['status','Status','text',{list:'pstat'}],['particulars','Particulars (voucher, note)','text',{w:1}],['cheque_no','Cheque #'],['cheque_date','Cheque date','date'],['clearing_date','Clearing date','date']]},
  transfers: {title:'Land transfer', fields:[['deal_id','Deal','dealpick',{req:1}],...LAND,['rate','Rate / kanal','number'],['land_value','Land value (auto: area × rate)','number'],['seller','Seller','text',{list:'sellers'}],['registry_no','Registry #'],['intiqal_no','Intiqal #'],['reg_date','Reg. date','date'],['reg_deal_no','Reg. deal no']], calc:r=>{const a=area(r);return `Area ${fmk(a)} kanal · ${kms(+r.kanal||0,+r.marla||0,+r.sarsai||0)} · area × rate = ${fm(a*(+r.rate||0))}`}}
};
function openForm(t, row, opt={}){
  const F = FORMS[t], isNew = !row.id, adj = t==='payments' && (row.kind==='Adjustment');
  const title = (isNew?'New ':'Edit ') + (adj ? 'adjustment' : F.title.toLowerCase());
  const val = k => { let v = row[k]; if (adj && k==='amount' && v!=null) v = Math.abs(v); return v ?? ''; };
  const field = ([k,l,type='text',o={}]) => {
    const lab = adj && k==='amount' ? 'Amount deducted (enter as positive)' : l;
    let input;
    if (type==='dealpick'){ const pid0 = row[k] ? (deal(row[k])||{}).party_id : (row._party||null);
      return `<label>Dealer<select name="_party" required>${pid0?'':'<option value="">Choose dealer…</option>'}${D.parties.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>`<option value="${p.id}" ${p.id===pid0?'selected':''}>${esc(p.name)}</option>`).join('')}</select></label>`+
        `<label>Deal<select name="${k}" required><option value="">${pid0?'Choose deal…':'Choose a dealer first'}</option>${pid0?dealOpts(pid0):''}</select></label>`; }
    if (type==='select') input = `<select name="${k}" ${o.req?'required':''}>${o.req&&!row[k]?'<option value="">Choose…</option>':''}${o.opts().map(([v,x])=>`<option value="${esc(v)}" ${String(v)===String(row[k])?'selected':''}>${esc(x)}</option>`).join('')}</select>`;
    else { const dateish = type==='date' && val(k) && !/^\d{4}-\d{2}-\d{2}$/.test(val(k)); input = `<input name="${k}" type="${dateish?'text':type}" ${type==='number'?'step="any" inputmode="decimal"':''} ${o.list?`list="${o.list}"`:''} ${o.req?'required':''} value="${esc(val(k))}">`; }
    return `<label class="${o.w?'w':''}">${lab}${input}</label>`;
  };
  const newDeal = t==='deals' && (isNew || !ofDeal('parcels', row.id).length), NL = [...LAND,['rate','Rate / kanal','number']];
  $('#dform').innerHTML = `<header><span>${title}</span><button class="x" value="cancel" type="submit" formnovalidate aria-label="Close">×</button></header>
   <div class="fs">${(t==='deals'?F.fields.filter(f=>f[0]!=='notes'):F.fields).map(field).join('')}${newDeal?`<div class="w sub">Agreement land: moza, land size and rate (deal value is calculated)</div>${NL.map(f=>field(['pl_'+f[0],f[1],f[2],f[3]])).join('')}<div class="calc" id="calc">Enter kanal and rate to see the deal value</div>`:''}${t==='deals'&&!newDeal?`<div class="w sub">Agreement land: ${ofDeal('parcels',row.id).map(p=>esc(`${p.moza} ${kms(+p.kanal||0,+p.marla||0,+p.sarsai||0)} @ ${fm(p.rate)}`)).join(' · ')} <button class="btn s" type="button" data-act="new-parcel" data-deal="${row.id}">+ Land line</button></div>`:''}${t==='deals'?field(F.fields.find(f=>f[0]==='notes')):''}${F.calc?'<div class="calc" id="calc"></div>':''}</div>
   <datalist id="mozas">${uniq('parcels','moza').concat(uniq('transfers','moza')).filter((v,i,a)=>a.indexOf(v)===i).map(v=>`<option value="${esc(v)}">`).join('')}</datalist>
   <datalist id="sellers">${uniq('transfers','seller').map(v=>`<option value="${esc(v)}">`).join('')}</datalist>
   <datalist id="pstat">${PAY_STATUSES.map(v=>`<option value="${v}">`).join('')}</datalist>
   <footer>${isNew||!canDel()?'':'<button class="btn d" type="button" id="del">Delete</button>'}<span class="sp"></span><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn p" type="submit" value="ok" id="ok">Save</button></footer>`;
  const form = $('#dform'), dlg = $('#dlg');
  const read = () => { const r = Object.assign({}, row); for (const [k,,type] of F.fields){ const el=form.elements[k]; let v = el.value.trim(); r[k] = (type==='number'||NUM.has(k)) ? (v===''?null:+v) : v; } return r; };
  const pl = () => { const o={}; for (const f of NL){ const v=form.elements['pl_'+f[0]].value.trim(); o[f[0]] = f[2]==='number' ? (v===''?null:+v) : v; } return o; };
  let lvTouched = t==='transfers' && !isNew && row.land_value!=null && Math.round(area(row)*(+row.rate||0))!==Math.round(+row.land_value);
  const upd = (e) => {
    if (t==='payments' && e && e.target && e.target.name==='clearing_date' && e.target.value){ const st=form.elements.status; if (!/^Cleared$/i.test(st.value.trim())) st.value='Cleared'; }
    if (t==='transfers'){ const r=read(); if (e && e.target && e.target.name==='land_value') lvTouched = e.target.value.trim()!=='';
      if (!lvTouched){ const v=Math.round(area(r)*(+r.rate||0)); form.elements.land_value.value = v||''; } }
    if (newDeal){ const r=pl(), a=area(r); $('#calc').textContent = a ? `Area ${fmk(a)} kanal × rate ${fm(+r.rate||0)} = deal value ${fm(a*(+r.rate||0))}` : 'Enter kanal and rate to see the deal value'; }
    if (F.calc) $('#calc').textContent = F.calc(read()); };
  const dp = form.elements._party;
  if (dp && row.deal_id) form.elements.deal_id.value = row.deal_id;
  if (dp){ dp.onchange = () => { const dl = form.elements.deal_id; dl.innerHTML = `<option value="">Choose deal…</option>${dealOpts(+dp.value)}`; const ds = D.deals.filter(d=>d.party_id===+dp.value); if (ds.length===1){ dl.value = ds[0].id; dl.onchange && dl.onchange(); } };
    form.elements.deal_id.onchange = () => { if (t!=='transfers') return; const d=+form.elements.deal_id.value, p0 = d && ofDeal('parcels', d).find(p=>area(p)>0);
      if (p0){ form.elements.moza.value = p0.moza||''; form.elements.rate.value = p0.rate||''; } upd(); }; }
  form.oninput = upd; upd();
  if (!canEdit()){ form.querySelectorAll('input,select,textarea').forEach(e=>e.disabled=true); $('#ok').remove(); }
  if (!isNew && canDel()) $('#del').onclick = async e => {
    const b = e.currentTarget;
    if (!b.classList.contains('sure')){ b.classList.add('sure'); b.textContent = t==='parties'||t==='deals' ? 'Delete with all its lines?' : 'Click again to delete'; return; }
    await Store.remove(t, row.id); dlg.close(); route(); toast('Deleted');
  };
  form.onsubmit = async e => {
    if (e.submitter && e.submitter.value==='cancel'){ return; }
    e.preventDefault();
    if (!form.reportValidity()) return;
    const r = read(); delete r._party;
    if (adj && r.amount!=null) r.amount = -Math.abs(r.amount);
    if (t==='payments') r.kind = adj ? 'Adjustment' : (row.kind || 'Payment');
    if (t==='transfers' && (r.land_value==null)) r.land_value = Math.round(area(r)*(+r.rate||0));
    if (isNew && t!=='parties' && t!=='deals') r.sort = D[t].filter(x=>x.deal_id===r.deal_id).reduce((m,x)=>Math.max(m,x.sort||0),0)+1;
    try {
      $('#ok').disabled = true;
      await Store.save(t, r);
      if (isNew && t==='transfers'){ // add transferred kanal to the matching land line
        const pc = ofDeal('parcels', r.deal_id), key = s => String(s||'').toLowerCase().replace(/[^a-z]/g,'').replace(/^sh[ae]i?/,'sh').slice(0,4);
        const hit = pc.find(p=>key(p.moza)===key(r.moza) && area(p)-(+p.transferred||0)>0.001) || pc.find(p=>area(p)-(+p.transferred||0)>0.001);
        if (hit){ await Store.save('parcels', Object.assign({}, hit, {transferred: Math.round(((+hit.transferred||0)+area(r))*100)/100})); toast(`Also added ${fmk(area(r))} K to the transferred kanal of the ${hit.moza||'first'} land line`); }
      }
      if (newDeal){ const l = pl(); if (area(l)>0 || l.moza){ const nd = row.id ? deal(row.id) : D.deals.filter(d=>d.party_id===r.party_id && d.deal_no===r.deal_no).sort((a,b)=>b.id-a.id)[0]; if (nd) await Store.save('parcels', Object.assign(l, {deal_id: nd.id, khasra: l.khasra||'', transferred: 0, sort: 1})); } location.hash = 'party-' + r.party_id; }
      if (isNew && t==='parties') location.hash = 'party-' + D.parties.reduce((m,p)=>Math.max(m,p.id),0);
      dlg.close(); route(); if (!(isNew&&t==='transfers')) toast(MODE==='php' ? 'Saved' : 'Changed. Press “Save changes” to keep it.');
    } catch(err){ toast('Could not save: '+err.message); $('#ok').disabled=false; }
  };
  dlg.showModal();
}
function currentParty(){ const m = location.hash.match(/^#party-(\d+)$/); return m ? +m[1] : null; }
function newMenu(){
  $('#dform').innerHTML = `<header><span>Create new</span><button class="x" value="cancel" type="submit" aria-label="Close">×</button></header>
  <div class="fs">${[['new-party','Dealer'],['new-deal','Deal'],['new-pay','Payment / advance'],['new-adj','Adjustment'],['new-tr','Land transfer']].map(([a,l])=>`<button class="btn" type="button" data-act="${a}" data-party="${currentParty()||''}">${l}</button>`).join('')}</div>`;
  $('#dlg').showModal();
}
function act(el){
  const a = el.dataset.act, pid = +el.dataset.party || currentParty(), did = +el.dataset.deal || null;
  const firstDeal = () => did || (pid ? (byParty(pid)[0]||{}).id : null) || null;
  if ($('#dlg').open && a!=='edit') $('#dlg').close();
  if (/^new/.test(a) && !canEdit()){ toast('Your user role is view only. Ask the admin to change it.'); return; }
  if (a==='my-password') return myPassword();
  if (a==='deal-menu'){ const d = deal(did); if (!d) return;
    $('#dform').innerHTML = `<header><span>${esc(d.deal_no+' · '+d.name)}</span><button class="x" value="cancel" type="submit" aria-label="Close">×</button></header>
    <div class="fs">${ofDeal('parcels',d.id).map(pl=>`<button class="btn" type="button" data-act="edit" data-t="parcels" data-id="${pl.id}">Edit land line: ${esc((pl.moza||'')+' '+kms(+pl.kanal||0,+pl.marla||0,+pl.sarsai||0))}</button>`).join('')}${[['edit','Edit deal',`data-t="deals" data-id="${d.id}"`],['new-parcel','+ Add another land line'],['new-pay','+ Payment'],['new-adj','+ Adjustment'],['new-tr','+ Transfer']].filter(x=>canEdit()||x[0]==='edit').map(([k,l,x])=>`<button class="btn" type="button" data-act="${k}" data-deal="${d.id}" data-party="${d.party_id}" ${x||''}>${l}</button>`).join('')}</div>`;
    $('#dlg').showModal(); return; }
  if (a==='user-edit') return userForm(+el.dataset.id || null);
  if (a==='edit'){ const t = el.dataset.t, r = D[t].find(x=>x.id===+el.dataset.id); if (r) openForm(t, Object.assign({}, r)); }
  else if (a==='new-party') openForm('parties', {});
  else if (a==='new-deal') { if(!D.parties.length) return openForm('parties',{}); openForm('deals', {party_id: pid||null, deal_no: nextDealNo(), status:'Under Bayana'}); }
  else if (a==='new-parcel') openForm('parcels', {deal_id: did});
  else if (a==='new-pay') openForm('payments', {deal_id: did, _party: pid||null, status:'Cleared', kind:'Payment', cheque_date: today()});
  else if (a==='new-adj') openForm('payments', {deal_id: did, _party: pid||null, status:'Cleared', kind:'Adjustment', particulars:'Adjustment — '});
  else if (a==='new-tr') { const d = deal(did); const p0 = d && ofDeal('parcels', d.id).find(p=>area(p)>0); openForm('transfers', {deal_id: d&&d.id, _party: pid||null, moza: p0?p0.moza:'', rate: p0?p0.rate:null, seller:''}); }
  else if (a==='export') exportXlsx();
  else if (a==='export-pdf') exportXlsx(workbookPdf(buildWorkbook(true)), `land-status-report-${today()}.pdf`);
  else if (a==='pdf-summary') exportXlsx(summaryPdf(), `summary-by-party-${today()}.pdf`);
  else if (a==='export-pos') exportXlsx(posWorkbook(), `deal-wise-position-${ui.posParty==='all'?'all-parties':party(+ui.posParty).name.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-${today()}.xlsx`);
  else if (a==='export-uncleared') exportXlsx(unclearedWorkbook(), `uncleared-cheques-${today()}.xlsx`);
  else if (a==='print') { try { window.print(); } catch(e){} }
  else if (a==='settings') { $('#dform').innerHTML = `<header><span>Company name</span><button class="x" value="cancel" type="submit" aria-label="Close">×</button></header><div class="fs"><label class="w">Shown at the top of the Excel export<input name="company" value="${esc(D.settings.company)}" required></label></div><footer><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn p" type="submit" value="ok">Save</button></footer>`;
    const f = $('#dform'); f.oninput = null; f.onsubmit = async e => { if (e.submitter && e.submitter.value==='cancel') return; e.preventDefault(); await Store.setting('company', f.elements.company.value.trim()); $('#dlg').close(); route(); }; $('#dlg').showModal(); }
}
document.addEventListener('click', e => {
  if (e.target.closest('#navout') || e.target.closest('.navx:not(#navsignout)')) return;
  // Sign out of the whole ERP (same as every other ERP screen): a POST with the page's CSRF token.
  if (e.target.closest('#navsignout')){ e.preventDefault(); const f=document.createElement('form'); f.method='post'; f.action='/erp/logout';
    const i=document.createElement('input'); i.type='hidden'; i.name='csrf'; i.value=window.LAND_CSRF||''; f.appendChild(i); document.body.appendChild(f); f.submit(); return; }
  const el = e.target.closest('[data-act]'), lk = e.target.closest('a[href]'); if (el && !(lk && el.contains(lk) && lk!==el)){ e.preventDefault(); act(el); return; }
  const go = e.target.closest('[data-go]'); if (go && !e.target.closest('a')) location.hash = go.dataset.go;
});
document.addEventListener('keydown', e => { if (e.key==='Enter' && e.target.matches('tr[tabindex]')) e.target.click(); });
document.addEventListener('input', e => {
  if (e.target.id==='q'){ ui.q = e.target.value; const pos = e.target.selectionStart; route(); const q=$('#q'); if(q){ q.focus(); q.setSelectionRange(pos,pos); } }
  if (e.target.id==='pf'){ ui.payFilter = e.target.value; route(); }
  if (e.target.id==='posp'){ ui.posParty = e.target.value; route(); }
  if (e.target.dataset.st){ ui.statuses = [...document.querySelectorAll('[data-st]:checked')].map(x=>x.dataset.st); route(); }
});
window.addEventListener('hashchange', () => { ui.q=''; route(); window.scrollTo(0,0); });


/* ---------- reports ---------- */
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const niceDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d||''); return m ? `${+m[3]} ${MONTHS[+m[2]-1]} ${m[1]}` : (d||''); };
function unclearedReport(){
  const months = new Map(), dealers = new Map();
  for (const p of D.payments){ if (cleared(p.status)) continue; const d = deal(p.deal_id), pt = d && party(d.party_id); if (!pt) continue;
    const date = /^\d{4}-\d{2}/.test(p.cheque_date||'') ? p.cheque_date : (/^\d{4}-\d{2}/.test(p.clearing_date||'') ? p.clearing_date : '');
    const mk = date ? date.slice(0,7) : 'none';
    if (!months.has(mk)) months.set(mk, mk==='none' ? 'No date' : `${MONTHS[+mk.slice(5,7)-1]} ${mk.slice(0,4)}`);
    if (!dealers.has(pt.id)) dealers.set(pt.id, {party:pt, cells:{}, total:0, count:0});
    const r = dealers.get(pt.id), c = r.cells[mk] || (r.cells[mk] = {amt:0, items:[]});
    c.amt += +p.amount||0; c.items.push({date, amt:+p.amount||0, p, d}); r.total += +p.amount||0; r.count++;
  }
  const cols = [...months.keys()].sort((a,b)=> a==='none' ? 1 : b==='none' ? -1 : a.localeCompare(b));
  const rows = [...dealers.values()].sort((a,b)=>a.party.name.localeCompare(b.party.name));
  for (const r of rows) for (const k in r.cells) r.cells[k].items.sort((a,b)=>a.date.localeCompare(b.date));
  const colTot = Object.fromEntries(cols.map(k=>[k, rows.reduce((s,r)=>s+(r.cells[k]?r.cells[k].amt:0),0)]));
  return {cols, labels:months, rows, colTot, total: rows.reduce((s,r)=>s+r.total,0), count: rows.reduce((s,r)=>s+r.count,0)};
}
const REPORTS = [
  {key:'land-status', group:'Land and advances', name:'Land Status Report', desc:'Advances, adjustments, land transferred, net receivable and budget for every dealer. Excel has one sheet per dealer.'},
  {key:'land-status-pdf', act:'export-pdf', group:'Land and advances', name:'Land Status Report (PDF)', desc:'The same report as a PDF: dealer summary, then each dealer’s detail sheet. Downloads straight away.'},
  {key:'deal-position', group:'Land and advances', name:'Deal-wise receivable / payable', desc:'For each deal: advance issued against value of land transferred, and what is receivable or payable.'},
  {key:'uncleared', group:'Cheques', name:'Un-cleared cheques by month', desc:'Post-dated and not-cleared cheques by dealer, month by month, with the cheque dates.'}
];
function repHead(r, tools){
  return `<div class="top"><h1><a class="pl" href="#reports" style="font-size:14px;font-weight:600;display:block;margin-bottom:6px">‹ Back to report list</a>${esc(r.name)}</h1>${tools}</div>
  <section class="card"><div style="text-align:center;padding:18px 16px 6px"><div style="font-weight:700;font-size:17px">${esc(D.settings.company)}</div><div style="font-size:15px">${esc(r.name)}</div><div class="mute" style="font-size:13px">As of ${esc(niceDate(today()))}</div></div>`;
}
function viewReports(){
  const q = ui.q.toLowerCase(), list = REPORTS.filter(r=>!q || (r.name+' '+r.desc).toLowerCase().includes(q));
  const groups = [...new Set(REPORTS.map(r=>r.group))];
  return `<div class="top"><h1>Reports<small>Click a report name to open it</small></h1><div class="tools"><input type="search" id="q" placeholder="Find report by name" value="${esc(ui.q)}" aria-label="Find report"></div></div>
  ${groups.map(g=>{ const rs = list.filter(r=>r.group===g); if(!rs.length) return '';
    return `<section class="card"><header><h2>${esc(g)}</h2></header><table class="rl"><tbody>${rs.map(r=>r.act ? `<tr class="click" data-act="${r.act}" tabindex="0"><td style="width:36%"><span class="pl">${esc(r.name)}</span></td><td class="mute">${esc(r.desc)}</td><td class="n" style="width:1%"><span class="pl" style="font-size:13px">Download ›</span></td></tr>` : `<tr class="click" data-go="report-${r.key}" tabindex="0"><td style="width:36%"><a class="pl" href="#report-${r.key}">${esc(r.name)}</a></td><td class="mute">${esc(r.desc)}</td><td class="n" style="width:1%"><span class="pl" style="font-size:13px">Open ›</span></td></tr>`).join('')}</tbody></table></section>`; }).join('') || '<p class="empty">No report matches</p>'}`;
}
function viewReport(key){
  const r = REPORTS.find(x=>x.key===key); if (!r) return viewReports();
  if (key==='land-status'){
    const st = ui.statuses.length ? ui.statuses : DEAL_STATUSES, {rows, t} = sumAll(st);
    return repHead(r, `<div class="tools">${DEAL_STATUSES.map(x=>`<label class="mute"><input type="checkbox" data-st="${x}" ${ui.statuses.includes(x)?'checked':''}> ${x}</label>`).join(' ')}<button class="btn p" type="button" data-act="export">Export to Excel</button><button class="btn" type="button" data-act="export-pdf">Download PDF</button></div>`) +
    `<div class="scroll"><table><thead><tr><th>Name / dealer</th><th class="n">Adv issued</th><th class="n">Adjustments</th><th class="n">Land value transferred</th><th class="n">Net receivable</th><th class="n">Land deal (kanal)</th><th class="n">Land transferred (kanal)</th><th class="n">Remaining land</th><th class="n">Budget required</th></tr></thead><tbody>
    ${rows.map(({p,c})=>`<tr class="click" data-go="party-${p.id}" tabindex="0"><td class="nm"><a class="pl" href="#party-${p.id}">${esc(p.name)}</a></td><td class="n">${fm(c.adv)}</td><td class="n ${c.adj<0?'neg':''}">${fm(c.adj)}</td><td class="n">${fm(c.lv)}</td><td class="n ${c.net<0?'neg':''}">${fm(c.net)}</td><td class="n">${fmk(c.land)}</td><td class="n">${fmk(c.landTr)}</td><td class="n">${fmk(c.rem)}</td><td class="n">${fm(c.budget)}</td></tr>`).join('')}
    <tr class="tot"><td>TOTAL</td><td class="n">${fm(t.adv)}</td><td class="n">${fm(t.adj)}</td><td class="n">${fm(t.lv)}</td><td class="n">${fm(t.net)}</td><td class="n">${fmk(t.land)}</td><td class="n">${fmk(t.landTr)}</td><td class="n">${fmk(t.rem)}</td><td class="n">${fm(t.budget)}</td></tr></tbody></table></div>
    <p class="note">The Excel file also has one sheet per dealer: (1) agreement and cleared payments, (2) land transferred and net balance, (3) un-cleared cheques, (4) deal-wise receivable / payable. Deals included: ${esc(st.join(', '))}.</p></section>`;
  }
  if (key==='deal-position'){
    return repHead(r, `<div class="tools"><select id="posp" aria-label="Dealer"><option value="all">All dealers</option>${D.parties.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>`<option value="${p.id}" ${String(ui.posParty)===String(p.id)?'selected':''}>${esc(p.name)}</option>`).join('')}</select><button class="btn p" type="button" data-act="export-pos">Export to Excel</button></div>`) +
    `${posTable(posList(), ui.posParty==='all')}<p class="note">Balance = advance issued − value of land transferred (cleared cheques only). Positive: receivable from dealer. Negative: payable to dealer. “To pay to complete” = deal value − advance issued. Advances with no agreement deal, or above the deal value, show as negative (credit).</p></section>`;
  }
  const R = unclearedReport();
  const cell = c => !c ? '' : `<b>${fm(c.amt)}</b>${c.items.map(i=>`<div class="mute rd" title="${esc(i.d.deal_no+' · '+(i.p.cheque_no?'Cheque '+i.p.cheque_no+' · ':'')+i.p.status)}">${i.date?esc(niceDate(i.date)):'date not entered'}${c.items.length>1?' · '+fm(i.amt):''}</div>`).join('')}`;
  return repHead(r, `<div class="tools"><span class="mute" style="font-size:13px">${R.count} cheques · ${fm(R.total)}</span><button class="btn p" type="button" data-act="export-uncleared">Export to Excel</button>${MODE==='php'?'<button class="btn" type="button" data-act="print">Print</button>':''}</div>`) +
  `${R.rows.length ? `<div class="scroll"><table class="rep"><thead><tr><th>Dealer</th>${R.cols.map(k=>`<th class="n">${esc(R.labels.get(k))}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>
  ${R.rows.map(r=>`<tr><td class="nm"><a class="pl" href="#party-${r.party.id}">${esc(r.party.name)}</a><div class="mute rd">${r.count} cheque${r.count>1?'s':''}</div></td>${R.cols.map(k=>`<td class="n">${cell(r.cells[k])}</td>`).join('')}<td class="n"><b>${fm(r.total)}</b></td></tr>`).join('')}
  <tr class="tot"><td>TOTAL</td>${R.cols.map(k=>`<td class="n">${fm(R.colTot[k])}</td>`).join('')}<td class="n">${fm(R.total)}</td></tr></tbody></table></div>` : '<p class="empty">No un-cleared cheques. Every cheque is marked cleared.</p>'}
  <p class="note">Includes every cheque whose status is not “Cleared” (not cleared, post-dated, bounced). The date under each amount is the cheque date entered in the system.</p></section>`;
}
function posList(){ const ids = ui.posParty==='all' ? null : +ui.posParty;
  return D.deals.filter(d=>party(d.party_id) && (!ids || d.party_id===ids)).sort((a,b)=>party(a.party_id).name.localeCompare(party(b.party_id).name)||String(a.deal_no).localeCompare(String(b.deal_no),undefined,{numeric:true})).map(dealPos); }
function posReportCard(){
  return `<section class="card"><header><h2>Deal-wise receivable / payable</h2><div class="tools"><select id="posp" aria-label="Dealer"><option value="all">All dealers</option>${D.parties.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>`<option value="${p.id}" ${String(ui.posParty)===String(p.id)?'selected':''}>${esc(p.name)}</option>`).join('')}</select><button class="btn s p" type="button" data-act="export-pos">Export to Excel</button></div></header>
  ${posTable(posList(), ui.posParty==='all')}<p class="note">Only cleared cheques count as advance. “To pay to complete” = deal value − advance issued, for deals with an agreed rate.</p></section>`;
}
function posWorkbook(){
  const list = posList(), t = posTotals(list), co = D.settings.company||'', all = ui.posParty==='all';
  const title = all ? 'ALL PARTIES' : party(+ui.posParty).name.toUpperCase();
  const hd = [...(all?['DEALER']:[]),'DEAL #','SELLER / DEAL','MOZA','AGREEMENT LAND','RATE / KANAL','DEAL VALUE','ADVANCE ISSUED','LAND TRANSFERRED','ADV ADJUSTED (LAND VALUE)','BALANCE','POSITION','TO PAY TO COMPLETE'];
  const rows = [[[co,1]], [['DEAL-WISE RECEIVABLE / PAYABLE – '+title,1]], [[`As of ${niceDate(today())} · balance = advance issued − land value transferred (cleared cheques only)`,0]], null, hd.map(h=>[h,2])];
  for (const x of list) rows.push([...(all?[party(x.d.party_id).name]:[]), x.d.deal_no, x.d.name, x.moza, x.landTxt, x.rate!=null?[x.rate,4]:x.rateTxt, [x.dv,4], [x.adv,4], x.trTxt, [Math.round(x.lv),4], [x.bal,BAL], x.pos, [x.toComplete,BAL]]);
  const pad = all ? 1 : 0, blank = n => Array(n).fill(0).map(()=>['',6]);
  rows.push([['TOTAL',6], ...blank(4+pad), [t.dv,7], [t.adv,7], ['',6], [Math.round(t.lv),7], [Math.round(t.net),BALT], ['',6], [t.toComplete,BALT]]);
  rows.push(null, [...Array(7+pad).fill(''), ['Receivable from dealer',6], ['',6], [Math.round(t.rec),7]], [...Array(7+pad).fill(''), ['Payable to dealer',6], ['',6], [-Math.round(t.pay),BALT]], [...Array(7+pad).fill(''), ['Net receivable',6], ['',6], [Math.round(t.net),BALT]]);
  const widths = [...(all?[28]:[]), 9, 40, 16, 22, 14, 16, 16, 22, 18, 16, 12, 18];
  return zip(workbookFiles([{name:'Deal-wise position', widths, heights:{5:30}, rows}]));
}
function unclearedWorkbook(){
  const R = unclearedReport(), co = D.settings.company || '';
  const n = R.cols.length, rows = [[[co,1]], [['UN-CLEARED CHEQUES BY MONTH',1]], [[`As of ${niceDate(today())} · ${R.count} cheques`,0]], null,
    [['DEALER',2], ...R.cols.map(k=>[R.labels.get(k).toUpperCase(),2]), ['TOTAL',2]]];
  for (const r of R.rows){
    rows.push([[r.party.name.toUpperCase(),1], ...R.cols.map(k=>r.cells[k]?[r.cells[k].amt,12]:''), [r.total,12]]);
    rows.push([[`${r.count} cheque${r.count>1?'s':''}`,0], ...R.cols.map(k=>r.cells[k]?r.cells[k].items.map(i=>(i.date?niceDate(i.date):'date not entered')+(r.cells[k].items.length>1?' ('+fm(i.amt)+')':'')).join(', '):''), '']);
  }
  rows.push([['TOTAL',6], ...R.cols.map(k=>[R.colTot[k],7]), [R.total,7]]);
  const sh = {name:'Un-cleared cheques', widths:[34, ...R.cols.map(()=>24), 18], heights:{5:24}, rows};
  return zip(workbookFiles([sh]));
}

/* ---------- Excel export (.xlsx written by hand, no libraries) ---------- */
const CRC = (()=>{ const t=new Uint32Array(256); for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0;} return t; })();
function crc32(b){ let c=0xFFFFFFFF; for(let i=0;i<b.length;i++) c=CRC[(c^b[i])&255]^(c>>>8); return (c^0xFFFFFFFF)>>>0; }
function zip(files){
  const enc = new TextEncoder(), parts=[], cd=[]; let off=0;
  for (const [name, text] of files){
    const nb=enc.encode(name), data=enc.encode(text), crc=crc32(data);
    const h=new DataView(new ArrayBuffer(30)); h.setUint32(0,0x04034b50,true); h.setUint16(4,20,true); h.setUint16(10,0,true); h.setUint16(12,0x21,true);
    h.setUint32(14,crc,true); h.setUint32(18,data.length,true); h.setUint32(22,data.length,true); h.setUint16(26,nb.length,true);
    parts.push(new Uint8Array(h.buffer), nb, data);
    const c=new DataView(new ArrayBuffer(46)); c.setUint32(0,0x02014b50,true); c.setUint16(4,20,true); c.setUint16(6,20,true); c.setUint16(14,0x21,true);
    c.setUint32(16,crc,true); c.setUint32(20,data.length,true); c.setUint32(24,data.length,true); c.setUint16(28,nb.length,true); c.setUint32(42,off,true);
    cd.push(new Uint8Array(c.buffer), nb); off += 30+nb.length+data.length;
  }
  const cdl = cd.reduce((s,a)=>s+a.length,0), e=new DataView(new ArrayBuffer(22));
  e.setUint32(0,0x06054b50,true); e.setUint16(8,files.length,true); e.setUint16(10,files.length,true); e.setUint32(12,cdl,true); e.setUint32(16,off,true);
  return new Blob([...parts, ...cd, new Uint8Array(e.buffer)], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const X = s => String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'');
const col = i => { let s=''; i++; while(i){ const m=(i-1)%26; s=String.fromCharCode(65+m)+s; i=Math.floor((i-1)/26);} return s; };
/* style ids: 0 normal,1 title,2 header,3 link,4 int,5 dec,6 tot text,7 tot int,8 tot dec,9 bold dec,10 red dec,11 back link,12 bold int */
const DEAL_COLORS = ['FFFFF2CC','FFE2EFDA','FFDDEBF7','FFFCE4D6','FFEDE7F6','FFE0F2F1','FFFDE9F1','FFF2F2F2'];
const CB = [0,4,5,9,10,12]; // base styles that get a coloured copy
const F = (b,k) => 14 + k*CB.length + CB.indexOf(b); // coloured copy of base style b for deal colour k
const BAL = 14 + DEAL_COLORS.length*CB.length, BALT = BAL + 1; // negative in red brackets: plain, and bold total
const STYLES = (()=>{
  const base = ['<xf/>','<xf fontId="2" applyFont="1"/>','<xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf>','<xf fontId="3" applyFont="1"/>',
    '<xf numFmtId="3" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>','<xf numFmtId="4" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>',
    '<xf fontId="1" fillId="3" borderId="2" applyFont="1" applyFill="1" applyBorder="1"/>','<xf numFmtId="3" fontId="1" fillId="3" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>',
    '<xf numFmtId="4" fontId="1" fillId="3" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>','<xf numFmtId="4" fontId="1" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>',
    '<xf numFmtId="4" fontId="5" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>','<xf fontId="4" applyFont="1"/>','<xf numFmtId="3" fontId="1" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right"/></xf>',
    '<xf fontId="6" applyFont="1"/>']; // 13 = white text (hidden repeat)
  const spec = {0:['0','0',''],4:['3','0','r'],5:['4','0','r'],9:['4','1','r'],10:['4','5','r'],12:['3','1','r']};
  const xfs = base.slice();
  DEAL_COLORS.forEach((c,k)=>CB.forEach(b=>{ const [nf,fo,al]=spec[b]; xfs.push(`<xf numFmtId="${nf}" fontId="${fo}" fillId="${4+k}" applyNumberFormat="1" applyFont="1" applyFill="1"${al?' applyAlignment="1"><alignment horizontal="right"/></xf>':'/>'}`); }));
  xfs.push('<xf numFmtId="164" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>', '<xf numFmtId="164" fontId="1" fillId="3" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;[Red]\\(#,##0\\)"/></numFmts>
<fonts count="7"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="10"/><color rgb="FF0A5CAD"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF0A5CAD"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FFB0322B"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="${4+DEAL_COLORS.length}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF6EFE0"/></patternFill></fill>${DEAL_COLORS.map(c=>`<fill><patternFill patternType="solid"><fgColor rgb="${c}"/></patternFill></fill>`).join('')}</fills>
<borders count="3"><border/><border><top style="thin"/><bottom style="thin"/></border><border><top style="thin"/></border></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
})();
function sheetXml(sh){
  const rows = sh.rows.map((r,ri)=>{ if(!r) return ''; const ht = sh.heights&&sh.heights[ri+1] ? ` ht="${sh.heights[ri+1]}" customHeight="1"` : '';
    return `<row r="${ri+1}"${ht}>` + r.map((c,ci)=>{ if (c==null) return ''; const [v,s=0] = Array.isArray(c)?c:[c]; const ref=col(ci)+(ri+1);
      if (v===''||v==null||v===undefined) return s?`<c r="${ref}" s="${s}"/>`:'';
      return typeof v==='number' && isFinite(v) ? `<c r="${ref}" s="${s}"><v>${v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${X(v)}</t></is></c>`; }).join('') + '</row>'; }).join('');
  const links = (sh.links||[]).map(([ref,loc])=>`<hyperlink ref="${ref}" location="${X(loc)}" display="${X(loc)}"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="13.8"/>
<cols>${sh.widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rows}</sheetData>${(sh.merges||[]).length?`<mergeCells count="${sh.merges.length}">${sh.merges.map(m=>`<mergeCell ref="${m}"/>`).join('')}</mergeCells>`:''}${links?`<hyperlinks>${links}</hyperlinks>`:''}<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`;
}
function buildWorkbook(asSheets){
  const statuses = ui.statuses.length ? ui.statuses : DEAL_STATUSES;
  const {rows, t} = sumAll(statuses);
  const used = new Set(['Land Status']);
  const sheetName = n => { let s = n.replace(/\//g,' ').replace(/[\[\]:*?\\]/g,' ').replace(/\s+/g,' ').trim().slice(0,31) || 'Party'; let b=s, i=2; while(used.has(s.toLowerCase())||used.has(s)){ s=b.slice(0,28)+' '+i++; } used.add(s.toLowerCase()); used.add(s); return s; };
  const ref = s => `'${s.replace(/'/g,"''")}'!A1`;
  const co = D.settings.company || '';
  const named = rows.map(r=>({...r, sheet: sheetName(r.p.name)}));
  const d = new Date(), stamp = `${d.getDate()} ${d.toLocaleString('en-GB',{month:'short'})} ${d.getFullYear()}`;
  const sum = {name:'Land Status', widths:[30.78,16.78,15.78,22.78,16.78,14.78,18.78,14.78,20.78], heights:{5:27.6}, links:[], rows:[
    [[co,1]], [['LAND STATUS - DEALS UNDER BAYANA',1]], [[`Deals included: ${statuses.join(', ')} · sorted by largest net receivable · exported ${stamp}`,1]], null,
    ['NAME/DEALER','ADV ISSUED','ADJUSTMENTS','LAND VALUE TRANSFERRED','NET RECEIVABLE','LAND DEAL - KANAL','LAND TRANSFERRED - KANAL','REMAINING LAND','BUDGET REQUIRED TO PURCHASE LAND'].map(h=>[h,2])]};
  for (const r of named){ sum.links.push([`A${sum.rows.length+1}`, ref(r.sheet)]); const c=r.c; sum.rows.push([[r.p.name.toUpperCase(),3],[c.adv,4],[c.adj,4],[Math.round(c.lv),4],[Math.round(c.net),4],[r2(c.land),5],[r2(c.landTr),5],[r2(c.rem),5],[Math.round(c.budget),4]]); }
  sum.rows.push([['TOTAL',6],[t.adv,7],[t.adj,7],[Math.round(t.lv),7],[Math.round(t.net),7],[r2(t.land),8],[r2(t.landTr),8],[r2(t.rem),8],[Math.round(t.budget),7]], null,
    ['Budget required to purchase land = total of each deal’s value − advance issued on it (deal-wise “to pay to complete”), never below zero. Only cleared cheques count.']);
  const sheets = [sum];
  for (const r of named){
    const c = r.c, deals = c.deals, R = [], sh = {name:r.sheet, widths:[9.78,30.78,13.78,22.78,7.78,8.78,8.78,12.78,13.78,15.78,13.78,22.78,16.78,24.78,15.78,12.78,13.78,24.78], heights:{}, links:[['A1',"'Land Status'!A1"]], rows:R};
    const many = deals.length>1 ? 'TOTAL – ALL DEALS' : 'TOTAL';
    R.push([['◄ Back to Land Status summary',11]], [[co,1]], [['DEALER DEAL SHEET – '+r.p.name.toUpperCase(),1]], null, [['1. AGREEMENT AND CLEARED PAYMENTS',1]],
      ['','','','AGREEMENT','','','','','','','','','PAYMENTS MADE']);
    sh.heights[7] = 41.4;
    R.push(['DEAL #','DEAL NAME','MOZA','KHASRA #','KANAL','MARLA','SARSAI','AREA (KANAL)','TRANSFERRED (KANAL)','BALANCE TO BE TRANSFERRED (KANAL)','RATE / KANAL','DEAL VALUE','PAYMENT','PARTICULARS','CHEQUE #','CHEQUE DATE','CLEARING DATE','STATUS'].map(h=>[h,2]));
    const colour = new Map(deals.map((dl,i)=>[dl.id, i % DEAL_COLORS.length]));
    for (const dl of deals){
      const k = colour.get(dl.id), T = v => [v, F(0,k)];
      const pc = ofDeal('parcels',dl.id), py = ofDeal('payments',dl.id).filter(x=>cleared(x.status)), n = Math.max(pc.length, py.length, 1), p0 = pc[0];
      for (let i=0;i<n;i++){
        const a = pc[i], b = py[i], ar = a?area(a):0, row = [];
        if (a || i===0){ // first line of the deal, or another land line: shown and coloured
          row.push(T(dl.deal_no), T(dl.name));
          if (a) row.push(T(a.moza), T(a.khasra), [+a.kanal||0,F(0,k)], [+a.marla||0,F(0,k)], [+a.sarsai||0,F(0,k)], [r2(ar),F(9,k)], [r2(+a.transferred||0),F(10,k)], [r2(ar-(+a.transferred||0)),F(9,k)], [+a.rate||0,F(4,k)], [Math.round(ar*(+a.rate||0)),F(12,k)]);
          else for (let j=0;j<10;j++) row.push(T(''));
        } else { // extra cheque line: deal details repeated in white so they stay hidden but can be filtered
          row.push([dl.deal_no,13], [dl.name,13], [p0?p0.moza:'',13], [p0?p0.khasra:'',13], '','','','','','','','');
        }
        if (b){ const part = b.kind==='Adjustment' && !/^adjust/i.test(b.particulars) ? 'Adjustment — '+b.particulars : b.particulars; row.push([+b.amount||0,F(4,k)], part, b.cheque_no, b.cheque_date, b.clearing_date, b.status); }
        else row.push(T(''));
        R.push(row);
      }
    }
    R.push([[many,6],['',6],['',6],['',6],['',6],['',6],['',6],[r2(c.land),8],[r2(c.parcelTr),8],[r2(c.land-c.parcelTr),8],['',6],[c.dealValue,7],[c.adv+c.adj,7],[`Total cleared ${fm(c.adv+c.adj)}`,6]]);
    R.push(null, [['2. LAND TRANSFERRED',1]], ['DEAL #','DEAL NAME','MOZA','KHASRA #','KANAL','MARLA','SARSAI','AREA (KANAL)','','','RATE / KANAL','SELLER','LAND VALUE','REGISTRY #','INTIQAL #','REG. DATE','REG. DEAL NO'].map(h=>[h,2]));
    for (const dl of deals) for (const x of ofDeal('transfers',dl.id))
      { const k = colour.get(dl.id), T = v => [v, F(0,k)];
        R.push([T(dl.deal_no), T(dl.name), T(x.moza), T(x.khasra), [+x.kanal||0,F(0,k)], [+x.marla||0,F(0,k)], [+x.sarsai||0,F(0,k)], [r2(area(x)),F(9,k)], T(''), T(''), [+x.rate||0,F(4,k)], T(x.seller||'Seller not recorded'), [Math.round(+x.land_value||0),F(4,k)], x.registry_no, x.intiqal_no, x.reg_date, x.reg_deal_no]); }
    R.push([[`${many} = ${kms(...c.kms)}`,6],['',6],['',6],['',6],['',6],['',6],['',6],[r2(c.landTr),8],['',6],['',6],['',6],[`Remaining ${fmk(c.rem)} K`,6],[Math.round(c.lv),7]]);
    const pad = Array(11).fill('');
    R.push(null, [...pad, ['Total payments (cleared)',6], [c.adv+c.adj,7]], [...pad, ['Less: land value',6], [Math.round(c.lv),7]], [['NET BALANCE',6], ...pad.slice(1).map(()=>['',6]), ['Net balance',6], [Math.round(c.net),7]]);
    // 3. cheques issued but not cleared yet (post-dated, not cleared, bounced)
    R.push(null, [['3. UN-CLEARED CHEQUES (not counted above)',1]], ['DEAL #','DEAL NAME','MOZA','','','','','','','','','','PAYMENT','PARTICULARS','CHEQUE #','CHEQUE DATE','CLEARING DATE','STATUS'].map(h=>[h,2]));
    let unc = 0;
    for (const dl of deals){ const k = colour.get(dl.id), T = v => [v, F(0,k)], p0 = ofDeal('parcels',dl.id)[0];
      for (const b of ofDeal('payments',dl.id).filter(x=>!cleared(x.status))){ unc += +b.amount||0;
        R.push([T(dl.deal_no), T(dl.name), T(p0?p0.moza:''), ...Array(9).fill(0).map(()=>T('')), [+b.amount||0,F(4,k)], b.particulars, b.cheque_no, b.cheque_date, b.clearing_date, b.status]); } }
    if (!unc && !deals.some(dl=>ofDeal('payments',dl.id).some(x=>!cleared(x.status)))) R.push([['No un-cleared cheques',0]]);
    R.push([['TOTAL UN-CLEARED',6], ...Array(11).fill(0).map(()=>['',6]), [unc,7], ['',6], ['',6], ['',6], ['',6], ['',6]]);
    // 4. deal-wise position: advance issued vs land value received, per deal
    R.push(null, [['4. DEAL-WISE POSITION (balance = advance issued − land value transferred; + receivable from dealer, − payable to dealer)',1]],
      null);
    sh.merges = sh.merges || [];
    const mrg = () => { const n = R.length; sh.merges.push(`E${n}:F${n}`, `G${n}:H${n}`); };
    R[R.length-1] = ['DEAL #','SELLER / DEAL','MOZA','AGREEMENT LAND','RATE / KANAL','','DEAL VALUE','','ADVANCE ISSUED','LAND TRANSFERRED','ADV ADJUSTED (LAND VALUE)','BALANCE','POSITION','TO PAY TO COMPLETE'].map(h=>[h,2]); mrg();
    const PL = deals.map(dealPos), PT = posTotals(PL);
    for (const x of PL){
      R.push([x.d.deal_no, x.d.name, x.moza, x.landTxt, x.rate!=null?[x.rate,4]:x.rateTxt, '', [x.dv,4], '', [x.adv,4], x.trTxt, [Math.round(x.lv),4], [x.bal,BAL], x.pos, [x.toComplete,BAL]]); mrg(); }
    R.push([['TOTAL',6], ['',6], ['',6], ['',6], ['',6], ['',6], [PT.dv,7], ['',7], [PT.adv,7], ['',6], [Math.round(PT.lv),7], [Math.round(PT.net),BALT], ['',6], [PT.toComplete,BALT]]); mrg();
    R.push([...Array(9).fill(''), ['Receivable from dealer',6], ['',6], [Math.round(PT.rec),BALT]], [...Array(9).fill(''), ['Payable to dealer',6], ['',6], [-Math.round(PT.pay),BALT]], [...Array(9).fill(''), ['Net receivable',6], ['',6], [Math.round(PT.net),BALT]]);
    sheets.push(sh);
  }
  return asSheets ? sheets : zip(workbookFiles(sheets));
}
function workbookFiles(sheets){
  return [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${X(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s,i)=>[`xl/worksheets/sheet${i+1}.xml`, sheetXml(s)])
  ];
}
/* ---------- users and activity (PHP version, admin only) ---------- */
let USERS = [], LEVELS = {};
const LVL_PILL = {full:'<span class="pill ok">Everything (full ERP admin)</span>'};
async function viewUsers(){
  let j; try { j = await Store.api({action:'users'}); } catch(e){ $('#main').innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
  USERS = j.users; LEVELS = j.levels || {};
  const lv = u => u.level==='full' ? LVL_PILL.full : `<span class="pill ${u.level?'ok':'no'}">${esc(LEVELS[u.level] || (u.level==='admin'?'Admin of Land':u.level) || 'No access')}</span>`;
  $('#main').innerHTML = `<div class="top"><h1>Users<small>Who can open Land Advances, and what they may do in it</small></h1><button class="btn p" type="button" data-act="user-edit">+ New user</button></div>
  <section class="card"><div class="scroll"><table><thead><tr><th>Name</th><th>E-mail (user ID)</th><th>Land Advances</th><th>Last sign-in</th></tr></thead><tbody>
  ${USERS.map(u=>`<tr class="${u.editable?'click':''}" ${u.editable?`data-act="user-edit" data-id="${u.id}" tabindex="0"`:''}><td class="nm"><b>${esc(u.name)}</b>${u.me?' <span class="mute">(you)</span>':''}</td><td>${esc(u.email)}</td><td>${lv(u)}</td><td class="nm">${esc(u.last_login?String(u.last_login).slice(0,10):'Never')}</td></tr>`).join('')}
  </tbody></table></div><p class="note">Click a person to change their access to Land Advances. This changes only Land Advances, never their other systems. Switching an account off, other systems and admin rights are for a full ERP admin.</p></section>`;
}
function userForm(id){
  const u = USERS.find(x=>+x.id===id);
  const opts = (cur, none) => Object.entries(LEVELS).filter(([k])=>none||k!=='').map(([k,t])=>`<option value="${k}" ${cur===k?'selected':''}>${esc(t)}</option>`).join('');
  $('#dform').innerHTML = u
   ? `<header><span>${esc(u.name)}</span><button class="x" value="cancel" type="submit" formnovalidate aria-label="Close">×</button></header>
  <div class="fs"><label class="w">E-mail (user ID)<input value="${esc(u.email)}" disabled></label><label class="w">Land Advances<select name="level">${opts(u.level,true)}</select></label></div>
  <footer><span class="sp"></span><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn p" type="submit" value="ok" id="ok">Save</button></footer>`
   : `<header><span>New user</span><button class="x" value="cancel" type="submit" formnovalidate aria-label="Close">×</button></header>
  <div class="fs"><label>Name<input name="name" required maxlength="80"></label><label>E-mail (their user ID)<input name="email" type="email" required></label>
  <label class="w">Land Advances<select name="level">${opts('view',false)}</select></label></div>
  <p class="note" style="padding:0 18px">They get a link to choose their own password, and can open only Land Advances.</p>
  <footer><span class="sp"></span><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn p" type="submit" value="ok" id="ok">Add user</button></footer>`;
  const f = $('#dform'); f.oninput = null;
  f.onsubmit = async e => { if (e.submitter && e.submitter.value==='cancel') return; e.preventDefault(); if (!f.reportValidity()) return;
    const v = k => f.elements[k].value.trim();
    try {
      const r = await Store.api({action:'user_save', user: u ? {id:u.id, level:v('level')} : {name:v('name'), email:v('email'), level:v('level')}});
      $('#dlg').close(); viewUsers();
      if (r.invite) inviteBox(v('name'), v('email'), r.invite); else toast('Saved');
    } catch(err){ toast(err.message); } };
  $('#dlg').showModal();
}
function inviteBox(name, email, inv){
  $('#dform').innerHTML = `<header><span>Invite for ${esc(name)}</span><button class="x" value="cancel" type="submit" formnovalidate aria-label="Close">×</button></header>
  <div class="fs"><p class="w">${inv.sent?`An e-mail with this link was sent to ${esc(email)}. If it does not arrive, send them the link yourself, for example on WhatsApp.`:`The e-mail could not be sent. Send ${esc(name)} this link yourself, for example on WhatsApp.`} It works once and is shown only now.</p>
  <label class="w">Link<input id="invlink" readonly value="${esc(inv.link)}"></label></div>
  <footer><span class="sp"></span><button class="btn" type="button" id="invcopy">Copy link</button><button class="btn p" value="cancel" type="submit" formnovalidate>Done</button></footer>`;
  $('#dform').onsubmit = null;
  $('#invcopy').onclick = () => { const i=$('#invlink'); i.select(); (navigator.clipboard?navigator.clipboard.writeText(i.value):Promise.reject()).then(()=>toast('Link copied')).catch(()=>{document.execCommand('copy');toast('Link copied');}); };
  $('#dlg').showModal();
}
async function viewActivity(){
  let j; try { j = await Store.api({action:'log'}); } catch(e){ $('#main').innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
  const T = {parties:'Dealer',deals:'Deal',parcels:'Land line',payments:'Payment',transfers:'Land transfer',users:'User'};
  $('#main').innerHTML = `<div class="top"><h1>Activity log<small>Last 500 changes and sign-ins, newest first</small></h1></div>
  <section class="card"><div class="scroll"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Record</th><th>Details</th></tr></thead><tbody>
  ${j.log.map(r=>`<tr><td class="nm">${esc(r.at)}</td><td class="nm"><b>${esc(r.username)}</b></td><td>${esc(r.action)}</td><td class="nm">${esc((T[r.tbl]||r.tbl)+' #'+r.row_id)}</td><td class="pt">${esc(String(r.summary||'').replace(/[{}"]/g,'').replace(/,/g,', ').replace(/:/g,': '))}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nothing yet</td></tr>'}
  </tbody></table></div></section>`;
}
function myPassword(){
  $('#dform').innerHTML = `<header><span>Change my password</span><button class="x" value="cancel" type="submit" formnovalidate aria-label="Close">×</button></header>
  <div class="fs"><label class="w">Current password<input name="old" type="password" required autocomplete="current-password"></label><label>New password (8+ characters)<input name="new" type="password" minlength="8" required autocomplete="new-password"></label><label>New password again<input name="new2" type="password" minlength="8" required autocomplete="new-password"></label></div>
  <footer><span class="sp"></span><button class="btn" value="cancel" type="submit" formnovalidate>Cancel</button><button class="btn p" type="submit" value="ok">Save</button></footer>`;
  const f = $('#dform'); f.oninput = null;
  f.onsubmit = async e => { if (e.submitter && e.submitter.value==='cancel') return; e.preventDefault(); if (!f.reportValidity()) return;
    if (f.elements.new.value !== f.elements.new2.value){ toast('The two new passwords do not match'); return; }
    try { await Store.api({action:'my_password', old:f.elements.old.value, new:f.elements.new.value}); $('#dlg').close(); toast('Password changed'); } catch(err){ toast(err.message); } };
  $('#dlg').showModal();
}

/* ---------- Land Status Report as PDF: draws the same sheets as the Excel export ---------- */
function workbookPdf(sheets){
  const PW = 842, PH = 595, M = 22, pages = [];
  const hex = h => { const n = parseInt(h.slice(-6),16); return `${((n>>16)&255)/255} ${((n>>8)&255)/255} ${(n&255)/255}`; };
  const BASE = {0:{},1:{b:1,sz:1.2},2:{b:1,fill:'FFEEF1F5',wrap:1,box:1},3:{link:1},4:{r:1,nf:0},5:{r:1,nf:2},6:{b:1,fill:'FFF6EFE0',top:1},7:{b:1,r:1,nf:0,fill:'FFF6EFE0',top:1},
    8:{b:1,r:1,nf:2,fill:'FFF6EFE0',top:1},9:{b:1,r:1,nf:2},10:{r:1,nf:2,red:1},11:{b:1,link:1},12:{b:1,r:1,nf:0},13:{hide:1}};
  const sty = s => { s = +s||0; if (s<14) return BASE[s]||{}; if (s===BAL) return {r:1,nf:0,br:1}; if (s===BALT) return {b:1,r:1,nf:0,br:1,fill:'FFF6EFE0',top:1};
    const k = Math.floor((s-14)/CB.length); return Object.assign({}, BASE[CB[(s-14)%CB.length]], {fill: DEAL_COLORS[k]}); };
  const fmtN = (v,st) => { if (typeof v!=='number') return [String(v??''),0]; const neg = v<0;
    let t = st.nf===2 ? fm2(Math.abs(v)) : Math.round(Math.abs(v)).toLocaleString('en-US');
    return st.br && neg ? ['('+t+')',1] : [(neg?'-':'')+t, st.red?1:0]; };
  const fm2 = n => (Math.round(n*100)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const cut = (t,w,sz,b) => { if (pdfW(t,sz,b) <= w) return t; while (t.length>1 && pdfW(t+'\x85',sz,b) > w) t = t.slice(0,-1); return t+'\x85'; };
  for (const sh of sheets){
    const tw = sh.widths.reduce((a,b)=>a+b,0), u = (PW-2*M)/tw, fs = Math.max(5.2, Math.min(8.5, u*1.45)), rh = fs*1.75;
    const cx = []; sh.widths.reduce((x,w,i)=>(cx[i]=x, x+w*u), M);
    const merge = new Map(); for (const m of (sh.merges||[])){ const [a,b] = m.split(':'), r = +a.replace(/\D/g,''), c1 = a.replace(/\d/g,''), c2 = b.replace(/\d/g,''); const ci = c => [...c].reduce((n,ch)=>n*26+ch.charCodeAt(0)-64,0)-1; merge.set(r+':'+ci(c1), ci(c2)); }
    let c = '', y = PH - M, pageNo = 0;
    const newPage = () => { if (c) pages.push(c); pageNo++; c = ''; y = PH - M - 4; };
    const foot = () => { c += `BT 0.45 0.45 0.45 rg /F1 7 Tf ${M} 12 Td (${pdfTxt(sh.name + (pageNo>1?'  (continued)':''))}) Tj ET\n`; };
    newPage();
    sh.rows.forEach((row, ri) => {
      if (row && row.some(x=>Array.isArray(x) && /^◄/.test(String(x[0])))) return; // Excel-only back link
      const need = (t,w,sz) => { let n=1, cur=''; for (const wd of String(t).split(' ')){ const tl = cur ? cur+' '+wd : wd; if (pdfW(tl,sz,1) <= w-4 || !cur) cur = tl; else { n++; cur = wd; } } return n; };
      const hRow = row ? row.reduce((m,x,ci)=>{ const [v,s] = Array.isArray(x)?x:[x,0]; if (!sty(s).wrap) return m; const end = merge.get((ri+1)+':'+ci) ?? ci; return Math.max(m, Math.min(3, need(v, (cx[end]??cx[ci]) + sh.widths[end]*u - cx[ci], fs))); },1) : 1;
      const H = row ? rh*hRow : rh*0.6;
      if (y - H < M + 14){ foot(); newPage(); }
      if (!row){ y -= H; return; }
      // fills and borders
      row.forEach((x,ci)=>{ const [v,s] = Array.isArray(x)?x:[x,0]; const st = sty(s); const end = merge.get((ri+1)+':'+ci) ?? ci; const w = (cx[end]??cx[ci]) + sh.widths[end]*u - cx[ci];
        if (st.fill && !/^FFFFFFFF$/.test(st.fill)) c += `${hex(st.fill)} rg ${cx[ci].toFixed(1)} ${(y-H).toFixed(1)} ${w.toFixed(1)} ${H.toFixed(1)} re f\n`;
        if (st.box || st.top) c += `0.6 0.6 0.6 RG 0.4 w ${cx[ci].toFixed(1)} ${y.toFixed(1)} m ${(cx[ci]+w).toFixed(1)} ${y.toFixed(1)} l S\n`;
        if (st.box) c += `0.6 0.6 0.6 RG 0.4 w ${cx[ci].toFixed(1)} ${(y-H).toFixed(1)} m ${(cx[ci]+w).toFixed(1)} ${(y-H).toFixed(1)} l S\n`; });
      // text
      row.forEach((x,ci)=>{ const [v,s] = Array.isArray(x)?x:[x,0]; if (v===''||v==null) return; const st = sty(s); if (st.hide) return;
        const sz = fs*(st.sz||1), b = st.b?1:0, end = merge.get((ri+1)+':'+ci) ?? ci;
        let w = (cx[end]??cx[ci]) + sh.widths[end]*u - cx[ci];
        if (!st.r && !st.wrap){ let e = end+1; while (e < sh.widths.length && (row[e]==null || row[e]==='' || (Array.isArray(row[e]) && (row[e][0]===''||row[e][0]==null)))) e++; w = cx[e-1] + sh.widths[e-1]*u - cx[ci]; if (e>=sh.widths.length) w = PW - M - cx[ci]; }
        const [t,red] = fmtN(v,st), col = red ? '0.75 0.1 0.1' : st.link ? '0.04 0.36 0.68' : '0 0 0';
        const lines = st.wrap ? (()=>{ const out=['']; for (const wd of String(t).split(' ')){ const tryL = out[out.length-1] ? out[out.length-1]+' '+wd : wd; if (pdfW(tryL,sz,b) <= w-4 || !out[out.length-1]) out[out.length-1]=tryL; else out.push(wd); } return out.slice(0,hRow); })() : [cut(String(t), w-4, sz, b)];
        lines.forEach((ln,li)=>{ const tx = st.r ? cx[ci]+w-2-pdfW(ln,sz,b) : cx[ci]+2; c += `BT ${col} rg /${b?'F2':'F1'} ${sz.toFixed(2)} Tf ${tx.toFixed(1)} ${(y - sz - 1.5 - li*sz*1.2).toFixed(1)} Td (${pdfTxt(ln)}) Tj ET\n`; }); });
      y -= H;
    });
    foot(); pages.push(c); c = '';
  }
  const n = pages.length; return makePdf(pages.map((p,i)=>p + `BT 0.45 0.45 0.45 rg /F1 7 Tf ${PW-M-60} 12 Td (Page ${i+1} of ${n}) Tj ET\n`));
}
window.__wbpdf = () => workbookPdf(buildWorkbook(true));

/* ---------- minimal PDF writer (A4 landscape, Helvetica) ---------- */
const HW = {' ':278,',':278,'.':278,'-':333,'(':333,')':333,'0':556,'1':556,'2':556,'3':556,'4':556,'5':556,'6':556,'7':556,'8':556,'9':556};
const pdfW = (t,sz,bold) => [...t].reduce((w,c)=>w+(HW[c]|| (/[A-Z]/.test(c)?(bold?700:667):(bold?560:520))),0)*sz/1000;
const pdfTxt = t => String(t).replace(/[–—]/g,'\x96').replace(/[’‘]/g,"'").replace(/[“”]/g,'"').replace(/−/g,'-').replace(/·/g,'\xb7').replace(/[^\x20-\xff]/g,'?').replace(/[\\()]/g,m=>'\\'+m);
function makePdf(pages){ // pages: array of content-stream strings
  const objs = [], add = s => (objs.push(s), objs.length);
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pagesId = objs.length + 1 + pages.length*2; const kids = [];
  for (const c of pages){ const cs = add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`); kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cs} 0 R >>`)); }
  add(`<< /Type /Pages /Kids [${kids.map(k=>k+' 0 R').join(' ')}] /Count ${kids.length} >>`); const cat = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n', offs = [];
  objs.forEach((o,i)=>{ offs.push(out.length); out += `${i+1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length; out += `xref\n0 ${objs.length+1}\n0000000000 65535 f \n` + offs.map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('') + `trailer\n<< /Size ${objs.length+1} /Root ${cat} 0 R >>\nstartxref\n${x}\n%%EOF`;
  const bytes = new Uint8Array(out.length); for (let i=0;i<out.length;i++) bytes[i] = out.charCodeAt(i) & 255;
  return new Blob([bytes], {type:'application/pdf'});
}
function summaryPdf(){
  const {rows, t} = sumAll(ui.statuses), co = D.settings.company || '';
  const cols = [['Name / dealer',172,'l'],['Adv issued',84],['Adjustments',80],['Land value|transferred',90],['Net|receivable',88],['Land deal|(kanal)',62],['Land transf.|(kanal)',66],['Remaining|land (kanal)',66],['Budget|required',94]];
  const L = 20, R = 822, RH = 17, money = n => { n=Math.round(n); return n<0 ? ['('+fm(-n)+')',1] : [fm(n),0]; }, k2 = n => [fmk(n),0];
  const line = (r, c) => [[r.p ? r.p.name : 'TOTAL',0], money(c.adv), money(c.adj), money(c.lv), money(c.net), k2(c.land), k2(c.landTr), k2(c.rem), money(c.budget)];
  const body = rows.map(r=>line(r, r.c)), per = 24, pages = [];
  for (let s=0; s<Math.max(1,body.length); s+=per){
    const chunk = body.slice(s, s+per), last = s+per >= body.length; let y = 560, c = '';
    const txt = (x,yy,t,sz,bold,red) => c += `BT ${red?'0.8 0.1 0.1 rg':'0 0 0 rg'} /${bold?'F2':'F1'} ${sz} Tf ${x.toFixed(1)} ${yy.toFixed(1)} Td (${pdfTxt(t)}) Tj ET\n`;
    txt(L,y,co,14,1); y -= 16; txt(L,y,`Summary by dealer  ·  cleared payments only  ·  as of ${niceDate(today())}`,9.5,0); y -= 20;
    const drawRow = (cells, bold, fill) => { if (fill) c += `${fill} rg ${L} ${y-5} ${R-L} ${RH} re f\n`; let x = L+4;
      cells.forEach(([v,neg],i)=>{ const w = cols[i][1]; if (cols[i][2]==='l') txt(x,y,v,9,bold,neg); else txt(x+w-8-pdfW(v,9,bold),y,v,9,bold,neg); x += w; });
      c += `0.85 0.85 0.85 RG 0.5 w ${L} ${y-5} m ${R} ${y-5} l S\n`; y -= RH; };
    { c += `0.93 0.94 0.96 rg ${L} ${y-16} ${R-L} ${RH+11} re f\n`; let x = L+4;
      cols.forEach(([h,w,al])=>{ const [a1,a2] = h.split('|'); const put = (v,yy) => txt(al==='l' ? x : x+w-8-pdfW(v,9,1), yy, v, 9, 1); if (a2){ put(a1,y); put(a2,y-11); } else put(a1,y-11); x += w; });
      y -= RH+11; }
    chunk.forEach(r=>drawRow(r,0));
    if (last){ drawRow(line({}, t), 1, '0.96 0.94 0.88');
      y -= 8; txt(L,y,'Net receivable = advances issued + adjustments - land value transferred. Budget required = each deal\x92s value - advance issued on it (deal-wise to pay to complete), never below zero.',8,0); y -= 11;
      txt(L,y,'Cheques not yet cleared or post-dated are left out until marked cleared. Negative amounts are shown in brackets.',8,0); }
    txt(R-40, 20, `Page ${pages.length+1}`, 8, 0);
    pages.push(c);
  }
  return makePdf(pages);
}
async function exportXlsx(blob = buildWorkbook(), name = `land-status-report-${today()}.xlsx`){
  if (MODE==='php'){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{URL.revokeObjectURL(a.href); a.remove();},1000); return; }
  if (!downloadsApi){ toast('Downloading is not available in this view. In the PHP version the file downloads directly.'); return; }
  try { await downloadsApi.save({filename:name, data:blob}); } catch(e){ if (e.code!=='declined') toast('Could not download: '+(e.message||e.code)); }
}
window.__buildWorkbook = buildWorkbook; window.__pdf = () => summaryPdf(); window.__unc = () => unclearedWorkbook(); window.__pos = (p) => { ui.posParty = p; return posWorkbook(); }; window.__cmp = () => D.parties.map(x=>{const c=calc(x.id); return [x.name, Math.round(c.oldBudget), Math.round(c.budget), 0];});

/* ---------- start ---------- */
(async () => {
  try { await Store.load(); } catch(e){ document.body.innerHTML = `<p style="padding:30px">Could not load data: ${esc(e.message)}</p>`; return; }
  shell(); route();
  if (MODE!=='php' && window.claude && window.claude.use){
    claude.use('artifact').then(a=>{ artifactApi = a; }).catch(()=>{});
    claude.use('downloads').then(d=>{ downloadsApi = d; }).catch(()=>{});
  }
})();
}
