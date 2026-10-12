// ============================================================
// NODAS HUB — module: evenements.js
// Événements / prestations : menu = recettes × couverts, coût matières (TTC et HT),
// prix client, marge, liste de courses, exports proforma (PDF + Excel).
// ============================================================

// Les prix d'achat des articles sont saisis en TTC : le coût HT s'obtient en retirant la TVA.
const TVA_TAUX = 0.18;

function escHtml(s) {
return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// Calcule tout pour un événement : lignes (par recette), totaux, liste de courses agrégée.
// - le coût d'une recette est ramené à la portion (calcCoutRecette / portions) puis multiplié
//   par le nombre de couverts demandé ;
// - le prix client = prix de vente de chaque recette (par portion) × couverts, sommé ;
// - la liste de courses = quantités d'ingrédients mises à l'échelle, regroupées par article
//   (sans comparaison au stock, volontairement).
function evenementCalc(ev) {
const lignes = (ev.lignes||[]).map(l => {
const r = state.recettes.find(x => x.nom === l.recette);
const couverts = parseFloat(l.couverts) || 0;
if (!r) return { recette:l.recette, couverts, introuvable:true, coutPortion:0, cout:0, prixUnit:0, prix:0, ingredients:[] };
const portions = r.portions || 1;
const facteur = couverts / portions;
const coutPortion = calcCoutRecette(r) / portions;
const ingredients = (r.ingredients||[]).map(ing => {
const art = state.articles.find(a => a.designation === ing.article);
const pu = art ? (art.prix_achat||0) : 0;
const quantite = ing.quantite * facteur;
return { article:ing.article, unite: ing.unite || (art ? art.unite : '') || '', quantite, prixUnit:pu, cout: quantite*pu };
});
return { recette:r.nom, couverts, coutPortion, cout: coutPortion*couverts, prixUnit: r.prix_vente||0, prix: (r.prix_vente||0)*couverts, ingredients };
});
const coutTTC = lignes.reduce((s,l)=>s+l.cout,0);
const prixClient = lignes.reduce((s,l)=>s+l.prix,0);
const agg = {};
lignes.forEach(l => l.ingredients.forEach(i => {
if (!agg[i.article]) agg[i.article] = { article:i.article, unite:i.unite, quantite:0, cout:0 };
agg[i.article].quantite += i.quantite;
agg[i.article].cout += i.cout;
}));
return {
lignes,
couverts: lignes.reduce((s,l)=>s+l.couverts,0),
coutTTC,
coutHT: coutTTC / (1+TVA_TAUX),
prixClient,
marge: prixClient - coutTTC,
margePct: prixClient > 0 ? (prixClient - coutTTC) / prixClient * 100 : null,
courses: Object.values(agg).sort((a,b)=>a.article.localeCompare(b.article)),
manquantes: lignes.filter(l=>l.introuvable).map(l=>l.recette)
};
}

function renderEvenements() {
const tbody = document.getElementById('evenements-tbody');
if (!tbody) return;
const q = (document.getElementById('search-evenements')?.value||'').toLowerCase();
const liste = [...(state.evenements||[])].filter(e => !q || (e.nom||'').toLowerCase().includes(q) || (e.client||'').toLowerCase().includes(q))
.sort((a,b)=>(b.date||'')>(a.date||'')?1:((b.date||'')<(a.date||'')?-1:0));
const lbl = document.getElementById('evenements-count-label');
if (lbl) lbl.textContent = `${liste.length} événement${liste.length>1?'s':''}`;
tbody.innerHTML = liste.map(e => {
const c = evenementCalc(e);
const mc = c.margePct===null ? 'var(--text3)' : c.margePct<0 ? 'var(--red)' : c.margePct<20 ? 'var(--orange)' : 'var(--green)';
return `<tr>
<td>${fmtDate(e.date)}</td>
<td><strong>${escHtml(e.nom)}</strong></td>
<td>${escHtml(e.client)||'—'}</td>
<td style="text-align:right">${fmtNum(c.couverts)}</td>
<td style="text-align:right">${fmtNum(Math.round(c.coutTTC))} F</td>
<td style="text-align:right">${fmtNum(Math.round(c.coutHT))} F</td>
<td style="text-align:right;font-weight:600">${fmtNum(Math.round(c.prixClient))} F</td>
<td style="text-align:right;color:${mc};font-weight:600">${c.margePct===null?'—':c.margePct.toFixed(0)+' %'}</td>
<td style="white-space:nowrap">
<button class="btn btn-outline btn-sm" onclick="showFicheEvenement('${e.id}')" title="Fiche">📄</button>
<button class="btn btn-outline btn-sm" onclick="openEvenementModal('${e.id}')" title="Modifier">✏</button>
<button class="btn btn-danger btn-sm" onclick="deleteEvenement('${e.id}')" title="Supprimer">🗑</button>
</td></tr>`;
}).join('') || '<tr><td colspan="9" style="text-align:center;padding:30px;color:var(--text3)">Aucun événement — cliquez sur "+ Nouvel événement"</td></tr>';
}

function addEvenementLigne(recette, couverts) {
const list = document.getElementById('evt-lignes');
if (!list) return;
const id = 'evl-'+Date.now()+Math.random().toString(36).slice(2,6);
const row = document.createElement('div');
row.className = 'ing-row'; row.id = id;
row.innerHTML = '<input type="text" class="ing-art ev-rec" list="dl-evenement-recette" placeholder="Recette..." value="'+escHtml(recette||'')+'" autocomplete="off" style="flex:2">'
+'<input type="number" class="ing-qte ev-couv" placeholder="Couverts" min="0" step="1" value="'+(couverts||'')+'" style="flex:0 0 100px">'
+'<button class="ing-del" type="button" onclick="document.getElementById(\''+id+'\').remove()">×</button>';
list.appendChild(row);
}

function openEvenementModal(id) {
const dl = document.getElementById('dl-evenement-recette');
if (dl) dl.innerHTML = [...state.recettes].sort((a,b)=>a.nom.localeCompare(b.nom)).map(r=>'<option value="'+escHtml(r.nom)+'">').join('');
const ev = id ? state.evenements.find(e => e.id === id) : null;
document.getElementById('evt-edit-id').value = ev ? ev.id : '';
document.getElementById('modal-evenement-title').textContent = ev ? '✏ Modifier l\'événement' : '🎉 Nouvel événement';
document.getElementById('evt-nom').value = ev ? ev.nom : '';
document.getElementById('evt-date').value = ev ? ev.date : today();
document.getElementById('evt-client').value = ev ? (ev.client||'') : '';
document.getElementById('evt-notes').value = ev ? (ev.notes||'') : '';
document.getElementById('evt-lignes').innerHTML = '';
if (ev && ev.lignes && ev.lignes.length) ev.lignes.forEach(l => addEvenementLigne(l.recette, l.couverts));
else addEvenementLigne();
document.getElementById('modal-evenement').classList.add('open');
}

function saveEvenement() {
const editId = document.getElementById('evt-edit-id').value;
const nom = document.getElementById('evt-nom').value.trim();
const date = document.getElementById('evt-date').value;
const client = document.getElementById('evt-client').value.trim();
const notes = document.getElementById('evt-notes').value.trim();
if (!nom || !date) { showToast('⚠ Nom et date obligatoires','var(--red)'); return; }
const lignes = [], inconnues = [];
document.querySelectorAll('#evt-lignes .ing-row').forEach(row => {
const recette = row.querySelector('.ev-rec')?.value.trim();
const couverts = parseFloat(row.querySelector('.ev-couv')?.value) || 0;
if (!recette || couverts <= 0) return;
if (!state.recettes.find(r => r.nom === recette)) { inconnues.push(recette); return; }
lignes.push({ recette, couverts });
});
if (inconnues.length) { showToast('⚠ Recette(s) introuvable(s) : '+inconnues.join(', '),'var(--red)'); return; }
if (!lignes.length) { showToast('⚠ Ajoutez au moins une recette avec un nombre de couverts','var(--red)'); return; }
if (editId) {
const idx = state.evenements.findIndex(e => e.id === editId);
if (idx >= 0) state.evenements[idx] = { ...state.evenements[idx], nom, date, client, notes, lignes };
logActivity('evenement_edit', 'Événement modifié : '+nom);
showToast('✓ Événement modifié : '+nom);
} else {
state.evenements.push({ id:'evt-'+Date.now()+Math.random().toString(36).slice(2,5), nom, date, client, notes, lignes });
logActivity('evenement_create', 'Événement créé : '+nom);
showToast('✓ Événement créé : '+nom);
}
saveState('evenements'); closeModal('modal-evenement'); renderEvenements();
}

function deleteEvenement(id) {
if ((window.isEconome && window.isEconome()) || (window.isSecteurResponsable && window.isSecteurResponsable())) { showToast('⚠ Action réservée à l\'administrateur','var(--red)'); return; }
const e = state.evenements.find(x => x.id === id);
if (!e || !confirm('Supprimer l\'événement "'+e.nom+'" ?')) return;
state.evenements = state.evenements.filter(x => x.id !== id);
logActivity('evenement_delete', 'Événement supprimé : '+e.nom);
saveState('evenements'); renderEvenements();
showToast('🗑 Événement supprimé');
}

function showFicheEvenement(id) {
const ev = state.evenements.find(e => e.id === id);
if (!ev) return;
window._ficheEvtId = id;
const c = evenementCalc(ev);
const money = v => fmtNum(Math.round(v)) + ' F';
const mc = c.margePct===null ? 'var(--text3)' : c.margePct<0 ? 'var(--red)' : c.margePct<20 ? 'var(--orange)' : 'var(--green)';
const th = 'background:var(--surface2);padding:7px 10px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text3);position:sticky;top:0';
const td = 'padding:6px 10px;border-bottom:1px solid rgba(46,46,52,0.3)';
document.getElementById('fiche-evenement-title').textContent = ev.nom + ' — ' + fmtDate(ev.date);
document.getElementById('fiche-evenement-body').innerHTML =
'<div style="padding:18px">'
+(ev.client?'<div style="font-size:12px;color:var(--text3);margin-bottom:12px">Client : <strong style="color:var(--text)">'+escHtml(ev.client)+'</strong></div>':'')
+(c.manquantes.length?'<div style="background:rgba(255,102,102,0.1);border:1px solid rgba(255,102,102,0.3);border-radius:8px;padding:10px 12px;font-size:12px;color:var(--red);margin-bottom:14px">⚠ Recette(s) introuvable(s) (supprimée(s) ou renommée(s)) : '+c.manquantes.map(escHtml).join(', ')+' — leur coût est compté à 0.</div>':'')
+'<div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:18px">'
+kpiBox('Couverts', fmtNum(c.couverts), 'var(--text)')
+kpiBox('Coût matières TTC', money(c.coutTTC), 'var(--orange)')
+kpiBox('Coût matières HT', money(c.coutHT), 'var(--gold)', 'TVA '+Math.round(TVA_TAUX*100)+' % retirée')
+kpiBox('Prix client', money(c.prixClient), 'var(--blue)')
+kpiBox('Marge', money(c.marge), mc, c.margePct===null?'':c.margePct.toFixed(1)+' % du prix')
+'</div>'
+'<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Menu</div>'
+'<div style="border:1px solid var(--border);border-radius:8px;margin-bottom:18px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>'
+'<th style="'+th+';text-align:left">Recette</th><th style="'+th+';text-align:right">Couverts</th><th style="'+th+';text-align:right">Coût / portion</th><th style="'+th+';text-align:right">Coût total</th><th style="'+th+';text-align:right">Prix unit.</th><th style="'+th+';text-align:right">Prix total</th></tr></thead><tbody>'
+c.lignes.map(l=>'<tr><td style="'+td+'"><strong>'+escHtml(l.recette)+'</strong></td><td style="'+td+';text-align:right">'+fmtNum(l.couverts)+'</td><td style="'+td+';text-align:right">'+money(l.coutPortion)+'</td><td style="'+td+';text-align:right">'+money(l.cout)+'</td><td style="'+td+';text-align:right">'+money(l.prixUnit)+'</td><td style="'+td+';text-align:right;font-weight:600">'+money(l.prix)+'</td></tr>').join('')
+'</tbody></table></div>'
+'<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Liste de courses ('+c.courses.length+' article'+(c.courses.length>1?'s':'')+')</div>'
+'<div style="border:1px solid var(--border);border-radius:8px;max-height:280px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>'
+'<th style="'+th+';text-align:left">Article</th><th style="'+th+';text-align:right">Quantité</th><th style="'+th+';text-align:left">Unité</th><th style="'+th+';text-align:right">Coût estimé</th></tr></thead><tbody>'
+(c.courses.map(i=>'<tr><td style="'+td+'">'+escHtml(i.article)+'</td><td style="'+td+';text-align:right;font-weight:600">'+fmt(+i.quantite.toFixed(3))+'</td><td style="'+td+';color:var(--text3)">'+escHtml(i.unite)+'</td><td style="'+td+';text-align:right">'+money(i.cout)+'</td></tr>').join('') || '<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text3)">Aucun ingrédient</td></tr>')
+'</tbody></table></div>'
+(ev.notes?'<div style="margin-top:14px;font-size:12px;color:var(--text3)">Notes : '+escHtml(ev.notes)+'</div>':'')
+'</div>';
document.getElementById('modal-fiche-evenement').classList.add('open');
}

// PDF = fenêtre d'impression du navigateur (même technique que les autres documents de l'app :
// "Enregistrer au format PDF" dans la boîte d'impression).
//  - mode 'client'  : proforma présentable, SANS coûts internes ni marge
//  - mode 'interne' : fiche de coûts complète (TTC, HT, marge) + liste de courses
function printEvenement(mode) {
const ev = state.evenements.find(e => e.id === window._ficheEvtId);
if (!ev) return;
const c = evenementCalc(ev);
const money = v => fmtNum(Math.round(v)) + ' F';
const interne = mode === 'interne';
const lignesRows = c.lignes.map(l => interne
? '<tr><td>'+escHtml(l.recette)+'</td><td class="r">'+fmtNum(l.couverts)+'</td><td class="r">'+money(l.coutPortion)+'</td><td class="r">'+money(l.cout)+'</td><td class="r">'+money(l.prixUnit)+'</td><td class="r">'+money(l.prix)+'</td></tr>'
: '<tr><td>'+escHtml(l.recette)+'</td><td class="r">'+fmtNum(l.couverts)+'</td><td class="r">'+money(l.prixUnit)+'</td><td class="r">'+money(l.prix)+'</td></tr>').join('');
const head = interne
? '<tr><th>Recette</th><th class="r">Couverts</th><th class="r">Coût / portion</th><th class="r">Coût total</th><th class="r">Prix unit.</th><th class="r">Prix total</th></tr>'
: '<tr><th>Prestation</th><th class="r">Couverts</th><th class="r">Prix unitaire</th><th class="r">Montant</th></tr>';
const totaux = interne
? '<table class="tot"><tr><td>Coût matières TTC</td><td class="r">'+money(c.coutTTC)+'</td></tr>'
+'<tr><td>Coût matières HT (TVA '+Math.round(TVA_TAUX*100)+' % retirée)</td><td class="r">'+money(c.coutHT)+'</td></tr>'
+'<tr><td>Prix client</td><td class="r">'+money(c.prixClient)+'</td></tr>'
+'<tr class="g"><td>Marge</td><td class="r">'+money(c.marge)+(c.margePct===null?'':' ('+c.margePct.toFixed(1)+' %)')+'</td></tr></table>'
: '<table class="tot"><tr class="g"><td>MONTANT TOTAL</td><td class="r">'+money(c.prixClient)+'</td></tr></table>';
const courses = interne
? '<h3>Liste de courses</h3><table><thead><tr><th>Article</th><th class="r">Quantité</th><th>Unité</th><th class="r">Coût estimé</th></tr></thead><tbody>'
+c.courses.map(i=>'<tr><td>'+escHtml(i.article)+'</td><td class="r">'+fmt(+i.quantite.toFixed(3))+'</td><td>'+escHtml(i.unite)+'</td><td class="r">'+money(i.cout)+'</td></tr>').join('')+'</tbody></table>'
: '';
const w = window.open('','_blank');
w.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>'+(interne?'Coûts':'Proforma')+' — '+escHtml(ev.nom)+'</title>'
+'<style>body{font-family:Arial,sans-serif;margin:30px;color:#333;font-size:13px}h1{font-size:20px;color:#c9a84c;margin-bottom:4px}h3{margin:24px 0 8px;border-bottom:2px solid #c9a84c;padding-bottom:4px;font-size:14px}'
+'.meta{color:#888;font-size:11px;margin-bottom:18px}.box{background:#f9f9f9;border:1px solid #ddd;border-radius:8px;padding:12px 14px;margin-bottom:18px}'
+'table{width:100%;border-collapse:collapse}th{background:#f5f0e8;padding:7px 10px;text-align:left;border-bottom:2px solid #c9a84c;font-size:11px}td{padding:6px 10px;border-bottom:1px solid #eee}tr:nth-child(even){background:#fafafa}'
+'.r{text-align:right}.tot{width:auto;margin:16px 0 0 auto;min-width:320px}.tot td{border:none;padding:5px 10px}.tot .g td{font-weight:700;background:#f5f0e8;font-size:14px}.note{margin-top:30px;font-size:11px;color:#999}@media print{button{display:none}}</style></head><body>'
+'<h1>'+(interne?'Fiche de coûts':'Proforma')+' — '+escHtml(ev.nom)+'</h1>'
+'<p class="meta">'+escHtml(state.appName)+' · '+fmtDate(ev.date)+' · édité le '+new Date().toLocaleDateString('fr-FR')+'</p>'
+'<div class="box"><strong>Événement :</strong> '+escHtml(ev.nom)+'<br><strong>Date :</strong> '+fmtDate(ev.date)+(ev.client?'<br><strong>Client :</strong> '+escHtml(ev.client):'')+'<br><strong>Nombre de couverts :</strong> '+fmtNum(c.couverts)+'</div>'
+'<table><thead>'+head+'</thead><tbody>'+lignesRows+'</tbody></table>'
+totaux+courses
+(ev.notes?'<p class="note"><strong>Notes :</strong> '+escHtml(ev.notes)+'</p>':'')
+(interne?'':'<p class="note">Document établi à titre indicatif.</p>')
+'<script>window.onload=()=>window.print()<\/script></body></html>');
w.document.close();
}

function exportEvenementXLSX() {
const ev = state.evenements.find(e => e.id === window._ficheEvtId);
if (!ev) return;
try {
const c = evenementCalc(ev);
const r0 = v => Math.round(v);
const wb = XLSX.utils.book_new();
const s1 = [['Proforma — '+ev.nom],['Date', fmtDate(ev.date)],['Client', ev.client||''],['Couverts', c.couverts],[],
['Prestation','Couverts','Prix unitaire (F)','Montant (F)'],
...c.lignes.map(l=>[l.recette, l.couverts, r0(l.prixUnit), r0(l.prix)]),
['MONTANT TOTAL','','', r0(c.prixClient)]];
const w1 = XLSX.utils.aoa_to_sheet(s1);
w1['!cols'] = [{wch:34},{wch:12},{wch:18},{wch:16}];
w1['!merges'] = [{ s:{r:0,c:0}, e:{r:0,c:3} }];
XLSX.utils.book_append_sheet(wb, w1, 'Proforma client');
const s2 = [['Coûts internes — '+ev.nom],[],
['Recette','Couverts','Coût / portion (F)','Coût total (F)','Prix unitaire (F)','Prix total (F)'],
...c.lignes.map(l=>[l.recette, l.couverts, r0(l.coutPortion), r0(l.cout), r0(l.prixUnit), r0(l.prix)]),
[],
['Coût matières TTC','','', r0(c.coutTTC)],
['Coût matières HT (TVA '+Math.round(TVA_TAUX*100)+' % retirée)','','', r0(c.coutHT)],
['Prix client','','', r0(c.prixClient)],
['Marge (F)','','', r0(c.marge)],
['Marge (%)','','', c.margePct===null?'':Math.round(c.margePct*10)/10]];
const w2 = XLSX.utils.aoa_to_sheet(s2);
w2['!cols'] = [{wch:38},{wch:12},{wch:20},{wch:16},{wch:18},{wch:16}];
w2['!merges'] = [{ s:{r:0,c:0}, e:{r:0,c:5} }];
XLSX.utils.book_append_sheet(wb, w2, 'Coûts internes');
const s3 = [['Liste de courses — '+ev.nom],[],['Article','Quantité','Unité','Coût estimé (F)'],
...c.courses.map(i=>[i.article, Math.round(i.quantite*1000)/1000, i.unite, r0(i.cout)])];
const w3 = XLSX.utils.aoa_to_sheet(s3);
w3['!cols'] = [{wch:34},{wch:12},{wch:10},{wch:16}];
w3['!merges'] = [{ s:{r:0,c:0}, e:{r:0,c:3} }];
XLSX.utils.book_append_sheet(wb, w3, 'Liste de courses');
const safe = (ev.nom||'evenement').replace(/[^\w\-]+/g,'_').substring(0,40);
XLSX.writeFile(wb, `${state.appName}_evenement_${safe}_${today()}.xlsx`);
showToast('✓ Export Excel de l\'événement généré');
} catch(err) {
showToast('⚠ Erreur export : '+err.message,'var(--red)');
}
}
