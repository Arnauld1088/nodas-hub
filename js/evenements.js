// ============================================================
// NODAS HUB — module: evenements.js
// Événements / prestations. Une ligne d'événement peut être :
//   - un PACKAGE (catalogue défini dans packages.js) × quantité, prix modifiable, répartition des choix modifiable
//   - une RECETTE × couverts (comportement historique)
//   - une ligne LIBRE (location, matériel... sans stock) : libellé, quantité, prix, coût estimé facultatif
// Calculs : coût matières (TTC et HT), prix client, marge, liste de courses agrégée,
// exports proforma (PDF FR/EN + Excel).
// ============================================================

// Les prix d'achat des articles sont saisis en TTC : le coût HT s'obtient en retirant la TVA.
const TVA_TAUX = 0.18;

function escHtml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function evtUid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// Retrouve le package d'une ligne d'événement (par id, sinon par nom conservé dans la ligne).
function evtFindPackage(l) {
  pkgEnsure();
  return state.packages.find(p => p.id === l.package) || state.packages.find(p => p.nom === l.nom) || null;
}

// Calcule tout pour un événement : lignes, totaux, liste de courses agrégée.
// - package : coût d'une unité (composition × prix d'achat) × quantité ; prix = prix de la ligne
//   (sinon prix du catalogue) × quantité ;
// - recette : coût ramené à la portion × couverts ; prix = prix de vente de la recette ;
// - libre : coût estimé facultatif × quantité ; prix saisi × quantité ;
// - couverts (KPI) = nombre de convives = plus grande quantité parmi les lignes « par couvert »
//   (packages par couvert + recettes), car un même convive consomme plusieurs prestations ;
// - la liste de courses = quantités d'ingrédients mises à l'échelle, regroupées par article
//   (sans comparaison au stock, volontairement).
function evenementCalc(ev) {
  const inconnusGlobaux = new Set();
  const lignes = (ev.lignes || []).map(l => {
    const type = l.type || 'recette';
    const qte = parseFloat(l.quantite != null ? l.quantite : l.couverts) || 0;

    if (type === 'package') {
      const p = evtFindPackage(l);
      if (!p) return { type, recette: l.nom || '(package supprimé)', libelle: l.nom || '', couverts: qte, introuvable: true, coutPortion: 0, cout: 0, prixUnit: parseFloat(l.prix_unitaire) || 0, prix: (parseFloat(l.prix_unitaire) || 0) * qte, ingredients: [], compteCouverts: false };
      const calc = packageCalc(p, l.repartitions);
      calc.inconnus.forEach(i => inconnusGlobaux.add(i));
      const prixUnit = parseFloat(l.prix_unitaire) > 0 ? parseFloat(l.prix_unitaire) : calc.prix;
      return {
        type, recette: p.nom, libelle: p.nom, categorie: p.categorie || '', mode: p.mode,
        description: p.description || '', description_en: p.description_en || '',
        couverts: qte, coutPortion: calc.coutTTC, cout: calc.coutTTC * qte, prixUnit, prix: prixUnit * qte,
        ingredients: calc.composants.map(c => ({ article: c.article, unite: c.unite, quantite: c.quantite * qte, prixUnit: c.prixUnit, cout: c.cout * qte })),
        compteCouverts: p.mode !== 'forfait'
      };
    }

    if (type === 'libre') {
      const cu = parseFloat(l.cout_unitaire) || 0, pu = parseFloat(l.prix_unitaire) || 0;
      return { type, recette: l.libelle || '', libelle: l.libelle || '', couverts: qte, coutPortion: cu, cout: cu * qte, prixUnit: pu, prix: pu * qte, ingredients: [], compteCouverts: false };
    }

    // recette (historique)
    const r = state.recettes.find(x => x.nom === l.recette);
    if (!r) return { type: 'recette', recette: l.recette, libelle: l.recette, couverts: qte, introuvable: true, coutPortion: 0, cout: 0, prixUnit: 0, prix: 0, ingredients: [], compteCouverts: false };
    const portions = r.portions || 1;
    const facteur = qte / portions;
    const coutPortion = calcCoutRecette(r) / portions;
    const ingredients = (r.ingredients || []).map(ing => {
      const art = state.articles.find(a => a.designation === ing.article);
      const pu = art ? (art.prix_achat || 0) : 0;
      const quantite = ing.quantite * facteur;
      return { article: ing.article, unite: ing.unite || (art ? art.unite : '') || '', quantite, prixUnit: pu, cout: quantite * pu };
    });
    return { type: 'recette', recette: r.nom, libelle: r.nom, couverts: qte, coutPortion, cout: coutPortion * qte, prixUnit: r.prix_vente || 0, prix: (r.prix_vente || 0) * qte, ingredients, compteCouverts: true };
  });
  const coutTTC = lignes.reduce((s, l) => s + l.cout, 0);
  const prixClient = lignes.reduce((s, l) => s + l.prix, 0);
  const agg = {};
  lignes.forEach(l => l.ingredients.forEach(i => {
    if (!agg[i.article]) agg[i.article] = { article: i.article, unite: i.unite, quantite: 0, cout: 0 };
    agg[i.article].quantite += i.quantite;
    agg[i.article].cout += i.cout;
  }));
  const couverts = lignes.filter(l => l.compteCouverts).reduce((m, l) => Math.max(m, l.couverts), 0);
  return {
    lignes, couverts, coutTTC,
    coutHT: coutTTC / (1 + TVA_TAUX),
    prixClient,
    prixHT: prixClient / (1 + TVA_TAUX),
    tva: prixClient - prixClient / (1 + TVA_TAUX),
    marge: prixClient - coutTTC,
    margePct: prixClient > 0 ? (prixClient - coutTTC) / prixClient * 100 : null,
    courses: Object.values(agg).sort((a, b) => a.article.localeCompare(b.article)),
    manquantes: lignes.filter(l => l.introuvable).map(l => (l.type === 'package' ? 'package « ' + l.recette + ' »' : 'recette « ' + l.recette + ' »')),
    inconnus: [...inconnusGlobaux]
  };
}

// ---------- Onglets Événements / Packages ----------
window._evtTab = window._evtTab || 'evenements';
function evtSetTab(tab) {
  window._evtTab = tab;
  const isEvt = tab === 'evenements';
  document.getElementById('evt-tab-evenements')?.classList.toggle('active', isEvt);
  document.getElementById('evt-tab-packages')?.classList.toggle('active', !isEvt);
  const pe = document.getElementById('evt-panel-evenements'), pp = document.getElementById('evt-panel-packages');
  if (pe) pe.style.display = isEvt ? '' : 'none';
  if (pp) pp.style.display = isEvt ? 'none' : '';
  const be = document.getElementById('btn-new-evenement'), bp = document.getElementById('btn-new-package');
  if (be) be.style.display = isEvt ? '' : 'none';
  if (bp) bp.style.display = isEvt ? 'none' : '';
  renderEvenements();
}

function renderEvenements() {
  pkgEnsure();
  if (typeof renderPackages === 'function') renderPackages();
  const lbl = document.getElementById('evenements-count-label');
  const tbody = document.getElementById('evenements-tbody');
  if (window._evtTab === 'packages') {
    if (lbl) lbl.textContent = `${state.packages.length} package${state.packages.length > 1 ? 's' : ''} au catalogue`;
  }
  if (!tbody) return;
  const q = (document.getElementById('search-evenements')?.value || '').toLowerCase();
  const liste = [...(state.evenements || [])].filter(e => !q || (e.nom || '').toLowerCase().includes(q) || (e.client || '').toLowerCase().includes(q))
    .sort((a, b) => (b.date || '') > (a.date || '') ? 1 : ((b.date || '') < (a.date || '') ? -1 : 0));
  if (lbl && window._evtTab !== 'packages') lbl.textContent = `${liste.length} événement${liste.length > 1 ? 's' : ''}`;
  tbody.innerHTML = liste.map(e => {
    const c = evenementCalc(e);
    const mc = packageMargeColor(c.margePct);
    return `<tr>
<td>${fmtDate(e.date)}</td>
<td><strong>${escHtml(e.nom)}</strong>${(c.manquantes.length || c.inconnus.length) ? ' <span title="Éléments introuvables" style="color:var(--red)">⚠</span>' : ''}</td>
<td>${escHtml(e.client) || '—'}</td>
<td style="text-align:right">${fmtNum(c.couverts)}</td>
<td style="text-align:right">${fmtNum(Math.round(c.coutTTC))} F</td>
<td style="text-align:right">${fmtNum(Math.round(c.coutHT))} F</td>
<td style="text-align:right;font-weight:600">${fmtNum(Math.round(c.prixClient))} F</td>
<td style="text-align:right;color:${mc};font-weight:600">${c.margePct === null ? '—' : c.margePct.toFixed(0) + ' %'}</td>
<td style="white-space:nowrap">
<button class="btn btn-outline btn-sm" onclick="showFicheEvenement('${e.id}')" title="Fiche">📄</button>
<button class="btn btn-outline btn-sm" onclick="openEvenementModal('${e.id}')" title="Modifier">✏</button>
<button class="btn btn-danger btn-sm" onclick="deleteEvenement('${e.id}')" title="Supprimer">🗑</button>
</td></tr>`;
  }).join('') || '<tr><td colspan="9" style="text-align:center;padding:30px;color:var(--text3)">Aucun événement — cliquez sur "+ Nouvel événement"</td></tr>';
}

// ---------- Formulaire événement : lignes typées ----------
const EVT_TYPES = [['package', '📦 Package'], ['recette', '🍽 Recette'], ['libre', '✎ Ligne libre']];

// data : { type, ...champs de la ligne enregistrée }
function addEvenementLigne(data) {
  data = data || { type: 'package' };
  const list = document.getElementById('evt-lignes');
  if (!list) return;
  const id = 'evl-' + evtUid();
  const row = document.createElement('div');
  row.className = 'ev-row'; row.id = id;
  row.style.cssText = 'border:1px solid var(--border);border-radius:10px;padding:8px 10px;background:var(--surface2)';
  row.innerHTML = '<div class="ing-row">'
    + '<select class="ev-type" style="flex:0 0 130px" onchange="evtRenderFields(document.getElementById(\'' + id + '\'),{})">'
    + EVT_TYPES.map(t => '<option value="' + t[0] + '">' + t[1] + '</option>').join('') + '</select>'
    + '<div class="ev-fields" style="display:flex;gap:8px;flex:1;align-items:center"></div>'
    + '<button class="ing-del" type="button" onclick="document.getElementById(\'' + id + '\').remove()">×</button></div>'
    + '<div class="ev-repart"></div>';
  list.appendChild(row);
  row.querySelector('.ev-type').value = data.type || 'package';
  evtRenderFields(row, data);
}

function evtRenderFields(row, data) {
  const type = row.querySelector('.ev-type').value;
  const f = row.querySelector('.ev-fields');
  const val = v => (v === undefined || v === null) ? '' : escHtml(v);
  row.querySelector('.ev-repart').innerHTML = '';
  if (type === 'package') {
    const p = data.package || data.nom ? evtFindPackage(data) : null;
    f.innerHTML = '<input type="text" class="ing-art ev-pkg" list="dl-evenement-package" placeholder="Package..." value="' + val(data.nom || (p ? p.nom : '')) + '" autocomplete="off" style="flex:2" oninput="evtOnPackageChange(\'' + row.id + '\')">'
      + '<input type="number" class="ing-qte ev-qte" placeholder="Qté" min="0" step="1" value="' + val(data.quantite) + '" style="flex:0 0 80px">'
      + '<input type="number" class="ing-qte ev-pu" placeholder="Prix unit." min="0" step="1" value="' + val(data.prix_unitaire) + '" style="flex:0 0 110px">';
    evtOnPackageChange(row.id, data.repartitions);
  } else if (type === 'recette') {
    f.innerHTML = '<input type="text" class="ing-art ev-rec" list="dl-evenement-recette" placeholder="Recette..." value="' + val(data.recette) + '" autocomplete="off" style="flex:2">'
      + '<input type="number" class="ing-qte ev-qte" placeholder="Couverts" min="0" step="1" value="' + val(data.quantite != null ? data.quantite : data.couverts) + '" style="flex:0 0 100px">';
  } else {
    f.innerHTML = '<input type="text" class="ing-art ev-lib" placeholder="Libellé (ex: Location espace)" value="' + val(data.libelle) + '" style="flex:2">'
      + '<input type="number" class="ing-qte ev-qte" placeholder="Qté" min="0" step="1" value="' + val(data.quantite) + '" style="flex:0 0 70px">'
      + '<input type="number" class="ing-qte ev-pu" placeholder="Prix unit." min="0" step="1" value="' + val(data.prix_unitaire) + '" style="flex:0 0 110px">'
      + '<input type="number" class="ing-qte ev-cout" placeholder="Coût (opt.)" min="0" step="1" value="' + val(data.cout_unitaire) + '" style="flex:0 0 100px" title="Coût unitaire estimé, facultatif">';
  }
}

function evtPackageFromRow(row) {
  const nom = row.querySelector('.ev-pkg')?.value.trim();
  pkgEnsure();
  return state.packages.find(p => p.nom === nom) || null;
}

// Au changement de package : prix catalogue en placeholder + panneau de répartition des choix
function evtOnPackageChange(rowId, overrides) {
  const row = document.getElementById(rowId);
  if (!row) return;
  const p = evtPackageFromRow(row);
  const pu = row.querySelector('.ev-pu');
  if (pu) pu.placeholder = p && p.prix_unitaire > 0 ? 'Catalogue : ' + fmtNum(p.prix_unitaire) : 'Prix unit.';
  const box = row.querySelector('.ev-repart');
  box.innerHTML = '';
  if (!p) return;
  const groupes = (p.composition || []).map((c, gi) => [c, gi]).filter(x => x[0].type === 'choix');
  if (!groupes.length) return;
  box.innerHTML = '<div style="font-size:11px;color:var(--text3);margin:8px 0 4px">Répartition des choix pour cet événement</div>'
    + groupes.map(([c, gi]) => {
      const parts = (overrides && overrides[gi]) || c.options.map(o => o.part);
      return '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;font-size:12px;margin-bottom:4px"><strong style="min-width:120px">' + escHtml(c.label || 'Au choix') + '</strong>'
        + c.options.map((o, oi) => '<span>' + escHtml(o.article) + ' <input type="number" class="ev-part" data-g="' + gi + '" data-o="' + oi + '" value="' + parts[oi] + '" min="0" max="100" step="1" style="width:60px;padding:4px 6px"> %</span>').join('')
        + '</div>';
    }).join('');
}

function openEvenementModal(id) {
  pkgEnsure();
  const dl = document.getElementById('dl-evenement-recette');
  if (dl) dl.innerHTML = [...state.recettes].sort((a, b) => a.nom.localeCompare(b.nom)).map(r => '<option value="' + escHtml(r.nom) + '">').join('');
  const dp = document.getElementById('dl-evenement-package');
  if (dp) dp.innerHTML = [...state.packages].sort((a, b) => a.nom.localeCompare(b.nom)).map(p => '<option value="' + escHtml(p.nom) + '">').join('');
  const ev = id ? state.evenements.find(e => e.id === id) : null;
  document.getElementById('evt-edit-id').value = ev ? ev.id : '';
  document.getElementById('modal-evenement-title').textContent = ev ? '✏ Modifier l\'événement' : '🎉 Nouvel événement';
  document.getElementById('evt-nom').value = ev ? ev.nom : '';
  document.getElementById('evt-date').value = ev ? ev.date : today();
  document.getElementById('evt-client').value = ev ? (ev.client || '') : '';
  document.getElementById('evt-notes').value = ev ? (ev.notes || '') : '';
  document.getElementById('evt-lignes').innerHTML = '';
  if (ev && ev.lignes && ev.lignes.length) ev.lignes.forEach(l => addEvenementLigne({ ...l, type: l.type || 'recette' }));
  else addEvenementLigne({ type: 'package' });
  document.getElementById('modal-evenement').classList.add('open');
}

function saveEvenement() {
  const editId = document.getElementById('evt-edit-id').value;
  const nom = document.getElementById('evt-nom').value.trim();
  const date = document.getElementById('evt-date').value;
  const client = document.getElementById('evt-client').value.trim();
  const notes = document.getElementById('evt-notes').value.trim();
  if (!nom || !date) { showToast('⚠ Nom et date obligatoires', 'var(--red)'); return; }
  const lignes = [];
  let erreur = '';
  document.querySelectorAll('#evt-lignes .ev-row').forEach(row => {
    if (erreur) return;
    const type = row.querySelector('.ev-type').value;
    const qte = parseFloat(row.querySelector('.ev-qte')?.value) || 0;
    if (type === 'package') {
      const nomP = row.querySelector('.ev-pkg')?.value.trim();
      if (!nomP && qte <= 0) return;
      const p = evtPackageFromRow(row);
      if (!p) { erreur = 'Package introuvable : ' + (nomP || '(vide)'); return; }
      if (qte <= 0) { erreur = 'Quantité à renseigner pour : ' + p.nom; return; }
      const ligne = { type, package: p.id, nom: p.nom, quantite: qte };
      const pu = parseFloat(row.querySelector('.ev-pu')?.value) || 0;
      if (pu > 0) ligne.prix_unitaire = pu;
      // répartitions des groupes « au choix » : conservées seulement si elles diffèrent du catalogue
      const rep = {};
      (p.composition || []).forEach((c, gi) => {
        if (c.type !== 'choix') return;
        const parts = c.options.map((o, oi) => {
          const inp = row.querySelector('.ev-part[data-g="' + gi + '"][data-o="' + oi + '"]');
          return inp ? (parseFloat(inp.value) || 0) : o.part;
        });
        const total = parts.reduce((s, v) => s + v, 0);
        if (Math.abs(total - 100) >= 0.5) { erreur = '« ' + (c.label || 'Au choix') + ' » (' + p.nom + ') : les parts doivent totaliser 100 % (actuellement ' + total + ' %)'; return; }
        if (parts.some((v, oi) => v !== c.options[oi].part)) rep[gi] = parts;
      });
      if (erreur) return;
      if (Object.keys(rep).length) ligne.repartitions = rep;
      lignes.push(ligne);
    } else if (type === 'recette') {
      const recette = row.querySelector('.ev-rec')?.value.trim();
      if (!recette && qte <= 0) return;
      if (!state.recettes.find(r => r.nom === recette)) { erreur = 'Recette introuvable : ' + (recette || '(vide)'); return; }
      if (qte <= 0) { erreur = 'Nombre de couverts à renseigner pour : ' + recette; return; }
      lignes.push({ type, recette, quantite: qte, couverts: qte });
    } else {
      const libelle = row.querySelector('.ev-lib')?.value.trim();
      if (!libelle && qte <= 0) return;
      if (!libelle) { erreur = 'Libellé à renseigner pour la ligne libre'; return; }
      if (qte <= 0) { erreur = 'Quantité à renseigner pour : ' + libelle; return; }
      const ligne = { type, libelle, quantite: qte, prix_unitaire: parseFloat(row.querySelector('.ev-pu')?.value) || 0 };
      const cu = parseFloat(row.querySelector('.ev-cout')?.value) || 0;
      if (cu > 0) ligne.cout_unitaire = cu;
      lignes.push(ligne);
    }
  });
  if (erreur) { showToast('⚠ ' + erreur, 'var(--red)'); return; }
  if (!lignes.length) { showToast('⚠ Ajoutez au moins une ligne (package, recette ou ligne libre)', 'var(--red)'); return; }
  if (editId) {
    const idx = state.evenements.findIndex(e => e.id === editId);
    if (idx >= 0) state.evenements[idx] = { ...state.evenements[idx], nom, date, client, notes, lignes };
    logActivity('evenement_edit', 'Événement modifié : ' + nom);
    showToast('✓ Événement modifié : ' + nom);
  } else {
    state.evenements.push({ id: 'evt-' + evtUid(), nom, date, client, notes, lignes });
    logActivity('evenement_create', 'Événement créé : ' + nom);
    showToast('✓ Événement créé : ' + nom);
  }
  saveState('evenements'); closeModal('modal-evenement'); renderEvenements();
}

function deleteEvenement(id) {
  if ((window.isEconome && window.isEconome()) || (window.isSecteurResponsable && window.isSecteurResponsable())) { showToast('⚠ Action réservée à l\'administrateur', 'var(--red)'); return; }
  const e = state.evenements.find(x => x.id === id);
  if (!e || !confirm('Supprimer l\'événement "' + e.nom + '" ?')) return;
  state.evenements = state.evenements.filter(x => x.id !== id);
  logActivity('evenement_delete', 'Événement supprimé : ' + e.nom);
  saveState('evenements'); renderEvenements();
  showToast('🗑 Événement supprimé');
}

function showFicheEvenement(id) {
  const ev = state.evenements.find(e => e.id === id);
  if (!ev) return;
  window._ficheEvtId = id;
  const c = evenementCalc(ev);
  const money = v => fmtNum(Math.round(v)) + ' F';
  const mc = packageMargeColor(c.margePct);
  const th = 'background:var(--surface2);padding:7px 10px;border-bottom:1px solid var(--border);font-size:11px;color:var(--text3);position:sticky;top:0';
  const td = 'padding:6px 10px;border-bottom:1px solid rgba(46,46,52,0.3)';
  const alertes = [];
  if (c.manquantes.length) alertes.push('Élément(s) introuvable(s) (supprimé(s) ou renommé(s)) : ' + c.manquantes.map(escHtml).join(', ') + ' — coût compté à 0.');
  if (c.inconnus.length) alertes.push('Article(s) introuvable(s) dans la composition des packages : ' + c.inconnus.map(escHtml).join(', ') + ' — coût compté à 0.');
  const badge = l => l.type === 'package' ? '<span class="badge badge-blue" style="margin-right:6px">Package</span>' : l.type === 'libre' ? '<span class="badge badge-gray" style="margin-right:6px">Libre</span>' : '<span class="badge badge-green" style="margin-right:6px">Recette</span>';
  document.getElementById('fiche-evenement-title').textContent = ev.nom + ' — ' + fmtDate(ev.date);
  document.getElementById('fiche-evenement-body').innerHTML =
    '<div style="padding:18px">'
    + (ev.client ? '<div style="font-size:12px;color:var(--text3);margin-bottom:12px">Client : <strong style="color:var(--text)">' + escHtml(ev.client) + '</strong></div>' : '')
    + (alertes.length ? '<div style="background:rgba(255,102,102,0.1);border:1px solid rgba(255,102,102,0.3);border-radius:8px;padding:10px 12px;font-size:12px;color:var(--red);margin-bottom:14px">⚠ ' + alertes.join('<br>⚠ ') + '</div>' : '')
    + '<div style="display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:18px">'
    + kpiBox('Couverts', fmtNum(c.couverts), 'var(--text)')
    + kpiBox('Coût matières TTC', money(c.coutTTC), 'var(--orange)')
    + kpiBox('Coût matières HT', money(c.coutHT), 'var(--gold)', 'TVA ' + Math.round(TVA_TAUX * 100) + ' % retirée')
    + kpiBox('Prix client', money(c.prixClient), 'var(--blue)')
    + kpiBox('Marge', money(c.marge), mc, c.margePct === null ? '' : c.margePct.toFixed(1) + ' % du prix')
    + '</div>'
    + '<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Prestations</div>'
    + '<div style="border:1px solid var(--border);border-radius:8px;margin-bottom:18px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>'
    + '<th style="' + th + ';text-align:left">Prestation</th><th style="' + th + ';text-align:right">Qté</th><th style="' + th + ';text-align:right">Coût / unité</th><th style="' + th + ';text-align:right">Coût total</th><th style="' + th + ';text-align:right">Prix unit.</th><th style="' + th + ';text-align:right">Prix total</th></tr></thead><tbody>'
    + c.lignes.map(l => '<tr><td style="' + td + '">' + badge(l) + '<strong>' + escHtml(l.recette) + '</strong></td><td style="' + td + ';text-align:right">' + fmtNum(l.couverts) + '</td><td style="' + td + ';text-align:right">' + money(l.coutPortion) + '</td><td style="' + td + ';text-align:right">' + money(l.cout) + '</td><td style="' + td + ';text-align:right">' + money(l.prixUnit) + '</td><td style="' + td + ';text-align:right;font-weight:600">' + money(l.prix) + '</td></tr>').join('')
    + '</tbody></table></div>'
    + '<div style="font-size:11px;font-weight:700;color:var(--text3);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px">Liste de courses (' + c.courses.length + ' article' + (c.courses.length > 1 ? 's' : '') + ')</div>'
    + '<div style="border:1px solid var(--border);border-radius:8px;max-height:280px;overflow:auto"><table style="width:100%;border-collapse:collapse;font-size:12px"><thead><tr>'
    + '<th style="' + th + ';text-align:left">Article</th><th style="' + th + ';text-align:right">Quantité</th><th style="' + th + ';text-align:left">Unité</th><th style="' + th + ';text-align:right">Coût estimé</th></tr></thead><tbody>'
    + (c.courses.map(i => '<tr><td style="' + td + '">' + escHtml(i.article) + '</td><td style="' + td + ';text-align:right;font-weight:600">' + fmt(+i.quantite.toFixed(3)) + '</td><td style="' + td + ';color:var(--text3)">' + escHtml(i.unite) + '</td><td style="' + td + ';text-align:right">' + money(i.cout) + '</td></tr>').join('') || '<tr><td colspan="4" style="padding:14px;text-align:center;color:var(--text3)">Aucun article à acheter (prestations sans stock)</td></tr>')
    + '</tbody></table></div>'
    + (ev.notes ? '<div style="margin-top:14px;font-size:12px;color:var(--text3)">Notes : ' + escHtml(ev.notes) + '</div>' : '')
    + '</div>';
  document.getElementById('modal-fiche-evenement').classList.add('open');
}

// PDF = fenêtre d'impression du navigateur (même technique que les autres documents de l'app :
// "Enregistrer au format PDF" dans la boîte d'impression).
//  - mode 'client'  : proforma présentable, SANS coûts internes ni marge (lang 'fr' ou 'en'),
//                     avec description du package, total HT / TVA / TTC
//  - mode 'interne' : fiche de coûts complète (TTC, HT, marge) + liste de courses
const EVT_I18N = {
  fr: { title: 'Proforma', presta: 'Prestation', qte: 'Qté', pu: 'Prix unitaire (TTC)', montant: 'Montant', ht: 'Total HT', tva: 'TVA ' + Math.round(TVA_TAUX * 100) + ' %', ttc: 'MONTANT TOTAL TTC', event: 'Événement', date: 'Date', client: 'Client', couverts: 'Nombre de couverts', note: 'Document établi à titre indicatif.', locale: 'fr-FR' },
  en: { title: 'Proforma invoice', presta: 'Service', qte: 'Qty', pu: 'Unit price (incl. tax)', montant: 'Amount', ht: 'Total excl. tax', tva: 'VAT ' + Math.round(TVA_TAUX * 100) + ' %', ttc: 'TOTAL INCL. TAX', event: 'Event', date: 'Date', client: 'Client', couverts: 'Number of guests', note: 'Indicative document.', locale: 'en-GB' }
};

function printEvenement(mode, lang) {
  const ev = state.evenements.find(e => e.id === window._ficheEvtId);
  if (!ev) return;
  const c = evenementCalc(ev);
  const L = EVT_I18N[lang === 'en' ? 'en' : 'fr'];
  const money = v => fmtNum(Math.round(v)) + ' F';
  const interne = mode === 'interne';
  const desc = l => (lang === 'en' ? (l.description_en || l.description) : l.description) || '';
  const lignesRows = c.lignes.map(l => interne
    ? '<tr><td>' + escHtml(l.recette) + '</td><td class="r">' + fmtNum(l.couverts) + '</td><td class="r">' + money(l.coutPortion) + '</td><td class="r">' + money(l.cout) + '</td><td class="r">' + money(l.prixUnit) + '</td><td class="r">' + money(l.prix) + '</td></tr>'
    : '<tr><td><strong>' + escHtml(l.recette) + '</strong>' + (desc(l) ? '<div class="d">' + escHtml(desc(l)).replace(/\n/g, '<br>') + '</div>' : '') + '</td><td class="r">' + fmtNum(l.couverts) + '</td><td class="r">' + money(l.prixUnit) + '</td><td class="r">' + money(l.prix) + '</td></tr>').join('');
  const head = interne
    ? '<tr><th>Prestation</th><th class="r">Qté</th><th class="r">Coût / unité</th><th class="r">Coût total</th><th class="r">Prix unit.</th><th class="r">Prix total</th></tr>'
    : '<tr><th>' + L.presta + '</th><th class="r">' + L.qte + '</th><th class="r">' + L.pu + '</th><th class="r">' + L.montant + '</th></tr>';
  const totaux = interne
    ? '<table class="tot"><tr><td>Coût matières TTC</td><td class="r">' + money(c.coutTTC) + '</td></tr>'
      + '<tr><td>Coût matières HT (TVA ' + Math.round(TVA_TAUX * 100) + ' % retirée)</td><td class="r">' + money(c.coutHT) + '</td></tr>'
      + '<tr><td>Prix client (TTC)</td><td class="r">' + money(c.prixClient) + '</td></tr>'
      + '<tr class="g"><td>Marge</td><td class="r">' + money(c.marge) + (c.margePct === null ? '' : ' (' + c.margePct.toFixed(1) + ' %)') + '</td></tr></table>'
    : '<table class="tot"><tr><td>' + L.ht + '</td><td class="r">' + money(c.prixHT) + '</td></tr><tr><td>' + L.tva + '</td><td class="r">' + money(c.tva) + '</td></tr><tr class="g"><td>' + L.ttc + '</td><td class="r">' + money(c.prixClient) + '</td></tr></table>';
  const courses = interne
    ? '<h3>Liste de courses</h3><table><thead><tr><th>Article</th><th class="r">Quantité</th><th>Unité</th><th class="r">Coût estimé</th></tr></thead><tbody>'
      + c.courses.map(i => '<tr><td>' + escHtml(i.article) + '</td><td class="r">' + fmt(+i.quantite.toFixed(3)) + '</td><td>' + escHtml(i.unite) + '</td><td class="r">' + money(i.cout) + '</td></tr>').join('') + '</tbody></table>'
    : '';
  const w = window.open('', '_blank');
  w.document.write('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>' + (interne ? 'Coûts' : L.title) + ' — ' + escHtml(ev.nom) + '</title>'
    + '<style>body{font-family:Arial,sans-serif;margin:30px;color:#333;font-size:13px}h1{font-size:20px;color:#c9a84c;margin-bottom:4px}h3{margin:24px 0 8px;border-bottom:2px solid #c9a84c;padding-bottom:4px;font-size:14px}'
    + '.meta{color:#888;font-size:11px;margin-bottom:18px}.box{background:#f9f9f9;border:1px solid #ddd;border-radius:8px;padding:12px 14px;margin-bottom:18px}'
    + 'table{width:100%;border-collapse:collapse}th{background:#f5f0e8;padding:7px 10px;text-align:left;border-bottom:2px solid #c9a84c;font-size:11px}td{padding:6px 10px;border-bottom:1px solid #eee;vertical-align:top}tr:nth-child(even){background:#fafafa}'
    + '.d{font-size:11px;color:#777;margin-top:3px;line-height:1.5}'
    + '.r{text-align:right}.tot{width:auto;margin:16px 0 0 auto;min-width:320px}.tot td{border:none;padding:5px 10px}.tot .g td{font-weight:700;background:#f5f0e8;font-size:14px}.note{margin-top:30px;font-size:11px;color:#999}@media print{button{display:none}}</style></head><body>'
    + '<h1>' + (interne ? 'Fiche de coûts' : L.title) + ' — ' + escHtml(ev.nom) + '</h1>'
    + '<p class="meta">' + escHtml(state.appName) + ' · ' + fmtDate(ev.date) + ' · ' + new Date().toLocaleDateString(L.locale) + '</p>'
    + '<div class="box"><strong>' + L.event + ' :</strong> ' + escHtml(ev.nom) + '<br><strong>' + L.date + ' :</strong> ' + fmtDate(ev.date) + (ev.client ? '<br><strong>' + L.client + ' :</strong> ' + escHtml(ev.client) : '') + '<br><strong>' + L.couverts + ' :</strong> ' + fmtNum(c.couverts) + '</div>'
    + '<table><thead>' + head + '</thead><tbody>' + lignesRows + '</tbody></table>'
    + totaux + courses
    + (ev.notes && interne ? '<p class="note"><strong>Notes :</strong> ' + escHtml(ev.notes) + '</p>' : '')
    + (interne ? '' : '<p class="note">' + L.note + '</p>')
    + '<script>window.onload=()=>window.print()<\/script></body></html>');
  w.document.close();
}

function exportEvenementXLSX() {
  const ev = state.evenements.find(e => e.id === window._ficheEvtId);
  if (!ev) return;
  try {
    const c = evenementCalc(ev);
    const r0 = v => Math.round(v);
    const wb = XLSX.utils.book_new();
    const s1 = [['Proforma — ' + ev.nom], ['Date', fmtDate(ev.date)], ['Client', ev.client || ''], ['Couverts', c.couverts], [],
      ['Prestation', 'Description', 'Qté', 'Prix unitaire TTC (F)', 'Montant TTC (F)'],
      ...c.lignes.map(l => [l.recette, l.description || '', l.couverts, r0(l.prixUnit), r0(l.prix)]),
      [],
      ['Total HT', '', '', '', r0(c.prixHT)],
      ['TVA ' + Math.round(TVA_TAUX * 100) + ' %', '', '', '', r0(c.tva)],
      ['MONTANT TOTAL TTC', '', '', '', r0(c.prixClient)]];
    const w1 = XLSX.utils.aoa_to_sheet(s1);
    w1['!cols'] = [{ wch: 34 }, { wch: 50 }, { wch: 8 }, { wch: 22 }, { wch: 18 }];
    w1['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 4 } }];
    XLSX.utils.book_append_sheet(wb, w1, 'Proforma client');
    const s2 = [['Coûts internes — ' + ev.nom], [],
      ['Prestation', 'Qté', 'Coût / unité (F)', 'Coût total (F)', 'Prix unitaire (F)', 'Prix total (F)'],
      ...c.lignes.map(l => [l.recette, l.couverts, r0(l.coutPortion), r0(l.cout), r0(l.prixUnit), r0(l.prix)]),
      [],
      ['Coût matières TTC', '', '', r0(c.coutTTC)],
      ['Coût matières HT (TVA ' + Math.round(TVA_TAUX * 100) + ' % retirée)', '', '', r0(c.coutHT)],
      ['Prix client', '', '', r0(c.prixClient)],
      ['Marge (F)', '', '', r0(c.marge)],
      ['Marge (%)', '', '', c.margePct === null ? '' : Math.round(c.margePct * 10) / 10]];
    const w2 = XLSX.utils.aoa_to_sheet(s2);
    w2['!cols'] = [{ wch: 38 }, { wch: 12 }, { wch: 20 }, { wch: 16 }, { wch: 18 }, { wch: 16 }];
    w2['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 5 } }];
    XLSX.utils.book_append_sheet(wb, w2, 'Coûts internes');
    const s3 = [['Liste de courses — ' + ev.nom], [], ['Article', 'Quantité', 'Unité', 'Coût estimé (F)'],
      ...c.courses.map(i => [i.article, Math.round(i.quantite * 1000) / 1000, i.unite, r0(i.cout)])];
    const w3 = XLSX.utils.aoa_to_sheet(s3);
    w3['!cols'] = [{ wch: 34 }, { wch: 12 }, { wch: 10 }, { wch: 16 }];
    w3['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 3 } }];
    XLSX.utils.book_append_sheet(wb, w3, 'Liste de courses');
    const safe = (ev.nom || 'evenement').replace(/[^\w\-]+/g, '_').substring(0, 40);
    XLSX.writeFile(wb, `${state.appName}_evenement_${safe}_${today()}.xlsx`);
    showToast('✓ Export Excel de l\'événement généré');
  } catch (err) {
    showToast('⚠ Erreur export : ' + err.message, 'var(--red)');
  }
}
