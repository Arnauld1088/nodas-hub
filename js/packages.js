// ============================================================
// NODAS HUB — module: packages.js
// Packages / formules d'événements : ce que contient UNE unité vendue (un couvert, ou un forfait).
//
// Un package = identité (nom, catégorie, mode de vente, prix, descriptions FR/EN)
//            + composition par unité, faite de 3 types de lignes :
//   - { type:'article', article, quantite }            → quantité de l'article PAR couvert, dans l'unité de l'article
//   - { type:'recette', recette, portions }            → nombre de portions d'une recette PAR couvert
//   - { type:'choix', label, quantite, options:[{article, part}] }
//         → quantité TOTALE par couvert répartie entre plusieurs articles alternatifs
//           (ex. vin rouge / vin blanc / prosecco), `part` en % (le total doit faire 100)
//
// mode : 'couvert' (vendu par personne) ou 'forfait' (vendu à l'unité : location, matériel...)
// Un package à composition vide est une prestation sans stock (location d'espace, matériel).
//
// Le coût matières utilise les prix d'achat des articles (saisis en TTC dans l'app).
// ============================================================

function pkgUid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function pkgEnsure() { if (!Array.isArray(state.packages)) state.packages = []; }
function pkgFindArticle(nom) { return findArticleOuGroupe(nom); }

// Décompose un package en composants (articles × quantité) pour UNE unité vendue.
// `repart` (facultatif) = répartitions propres à un événement : { [indexLigne]: [parts%] }.
function packageComposants(pkg, repart) {
  const out = [];
  const inconnus = new Set();
  const push = (nom, unite, quantite, art) => {
    const prixUnit = art ? (art.prix_achat || 0) : 0;
    out.push({ article: nom, unite: unite || (art ? art.unite : '') || '', quantite, prixUnit, cout: quantite * prixUnit });
  };
  (pkg.composition || []).forEach((c, gi) => {
    if (c.type === 'article') {
      const art = pkgFindArticle(c.article);
      if (!art) inconnus.add(c.article);
      push(c.article, c.unite, parseFloat(c.quantite) || 0, art);
    } else if (c.type === 'recette') {
      const r = state.recettes.find(x => x.nom === c.recette);
      if (!r) { inconnus.add('recette « ' + c.recette + ' »'); return; }
      const f = (parseFloat(c.portions) || 0) / (r.portions || 1);
      (r.ingredients || []).forEach(ing => {
        const art = pkgFindArticle(ing.article);
        if (!art) inconnus.add(ing.article);
        push(ing.article, ing.unite, ing.quantite * f, art);
      });
    } else if (c.type === 'choix') {
      const parts = (repart && repart[gi]) || (c.options || []).map(o => o.part);
      (c.options || []).forEach((o, oi) => {
        const art = pkgFindArticle(o.article);
        if (!art) inconnus.add(o.article);
        push(o.article, '', (parseFloat(c.quantite) || 0) * (parseFloat(parts[oi]) || 0) / 100, art);
      });
    }
  });
  return { composants: out, inconnus: [...inconnus].filter(Boolean) };
}

// Coût / prix / marge d'une unité de package.
function packageCalc(pkg, repart) {
  const { composants, inconnus } = packageComposants(pkg, repart);
  const coutTTC = composants.reduce((s, c) => s + c.cout, 0);
  const prix = parseFloat(pkg.prix_unitaire) || 0;
  return {
    composants, inconnus, coutTTC,
    coutHT: coutTTC / (1 + TVA_TAUX),
    prix,
    marge: prix - coutTTC,
    margePct: prix > 0 ? (prix - coutTTC) / prix * 100 : null
  };
}

function packageMargeColor(pct) {
  return pct === null ? 'var(--text3)' : pct < 0 ? 'var(--red)' : pct < 20 ? 'var(--orange)' : 'var(--green)';
}

// ---------- Liste des packages (sous-onglet de la page Événements) ----------
function renderPackages() {
  const tbody = document.getElementById('packages-tbody');
  if (!tbody) return;
  pkgEnsure();
  const q = (document.getElementById('search-packages')?.value || '').toLowerCase();
  const liste = [...state.packages]
    .filter(p => !q || (p.nom || '').toLowerCase().includes(q) || (p.categorie || '').toLowerCase().includes(q))
    .sort((a, b) => (a.categorie || '').localeCompare(b.categorie || '') || (a.nom || '').localeCompare(b.nom || ''));
  tbody.innerHTML = liste.map(p => {
    const c = packageCalc(p);
    const mc = packageMargeColor(c.margePct);
    const nb = (p.composition || []).length;
    const unite = p.mode === 'forfait' ? 'forfait' : 'couvert';
    return `<tr>
<td><strong>${escHtml(p.nom)}</strong>${c.inconnus.length ? ' <span title="Éléments introuvables : ' + escHtml(c.inconnus.join(', ')) + '" style="color:var(--red)">⚠</span>' : ''}</td>
<td>${p.categorie ? '<span class="badge badge-gray">' + escHtml(p.categorie) + '</span>' : '—'}</td>
<td>${p.mode === 'forfait' ? 'Forfait' : 'Par couvert'}</td>
<td style="color:var(--text3);font-size:12px">${nb ? nb + ' élément' + (nb > 1 ? 's' : '') : 'sans stock'}</td>
<td style="text-align:right">${nb ? fmtNum(Math.round(c.coutTTC)) + ' F' : '—'}</td>
<td style="text-align:right;font-weight:600">${c.prix > 0 ? fmtNum(Math.round(c.prix)) + ' F' : '—'} <span style="font-size:10px;color:var(--text3)">/ ${unite}</span></td>
<td style="text-align:right;color:${mc};font-weight:600">${c.margePct === null ? '—' : c.margePct.toFixed(0) + ' %'}</td>
<td style="white-space:nowrap">
<button class="btn btn-outline btn-sm" onclick="openPackageModal('${p.id}')" title="Modifier">✏</button>
<button class="btn btn-outline btn-sm" onclick="duplicatePackage('${p.id}')" title="Dupliquer">⧉</button>
<button class="btn btn-danger btn-sm" onclick="deletePackage('${p.id}')" title="Supprimer">🗑</button>
</td></tr>`;
  }).join('') || '<tr><td colspan="8" style="text-align:center;padding:30px;color:var(--text3)">Aucun package — cliquez sur "+ Nouveau package"</td></tr>';
}

// ---------- Formulaire package ----------
function pkgFillDatalists() {
  const arts = [...state.articles].sort((a, b) => a.designation.localeCompare(b.designation));
  document.getElementById('dl-pkg-article').innerHTML = arts.map(a => '<option value="' + escHtml(a.designation) + '">').join('') + allGroupes().filter(g => membresGroupe(g).length).map(g => '<option value="' + escHtml(groupeLabel(g)) + '">').join('');
  document.getElementById('dl-pkg-recette').innerHTML = [...state.recettes].sort((a, b) => a.nom.localeCompare(b.nom)).map(r => '<option value="' + escHtml(r.nom) + '">').join('');
  const defaults = ['Cocktail', 'Pause café', 'Repas', 'Apéritif', 'Petit-déjeuner', 'Matériel', 'Location'];
  const cats = [...new Set([...defaults, ...state.packages.map(p => p.categorie).filter(Boolean)])];
  document.getElementById('dl-pkg-cat').innerHTML = cats.map(c => '<option value="' + escHtml(c) + '">').join('');
}

function openPackageModal(id) {
  pkgEnsure();
  pkgFillDatalists();
  const p = id ? state.packages.find(x => x.id === id) : null;
  document.getElementById('pkg-edit-id').value = p ? p.id : '';
  document.getElementById('modal-package-title').textContent = p ? '✏ Modifier le package' : '📦 Nouveau package';
  document.getElementById('pkg-nom').value = p ? p.nom : '';
  document.getElementById('pkg-categorie').value = p ? (p.categorie || '') : '';
  document.getElementById('pkg-mode').value = p ? (p.mode || 'couvert') : 'couvert';
  document.getElementById('pkg-prix').value = p ? (p.prix_unitaire || '') : '';
  document.getElementById('pkg-desc').value = p ? (p.description || '') : '';
  document.getElementById('pkg-desc-en').value = p ? (p.description_en || '') : '';
  document.getElementById('pkg-composition').innerHTML = '';
  if (p) (p.composition || []).forEach(c => {
    if (c.type === 'article') addPkgArticle(c);
    else if (c.type === 'recette') addPkgRecette(c);
    else if (c.type === 'choix') addPkgChoix(c);
  });
  updatePackageRecap();
  document.getElementById('modal-package').classList.add('open');
}

function duplicatePackage(id) {
  const p = state.packages.find(x => x.id === id);
  if (!p) return;
  openPackageModal(id);
  document.getElementById('pkg-edit-id').value = '';
  document.getElementById('pkg-nom').value = p.nom + ' (copie)';
  document.getElementById('modal-package-title').textContent = '⧉ Dupliquer le package';
}

function pkgRemoveRow(rowId) {
  const el = document.getElementById(rowId);
  if (el) el.remove();
  updatePackageRecap();
}

function pkgInputVal(v) { return (v === undefined || v === null) ? '' : escHtml(v); }

function addPkgArticle(d) {
  d = d || {};
  const id = 'pk-' + pkgUid();
  const row = document.createElement('div');
  row.className = 'ing-row pkg-row'; row.id = id; row.dataset.type = 'article';
  row.innerHTML = '<span class="badge badge-blue" style="flex:0 0 auto">Article</span>'
    + '<input type="text" class="ing-art pk-art" list="dl-pkg-article" placeholder="Article..." value="' + pkgInputVal(d.article) + '" autocomplete="off" oninput="updatePackageRecap()" style="flex:2">'
    + '<input type="number" class="ing-qte pk-qte" placeholder="Qté / couvert" min="0" step="0.001" value="' + pkgInputVal(d.quantite) + '" oninput="updatePackageRecap()" style="flex:0 0 110px">'
    + '<span class="ing-unite pk-unite" style="flex:0 0 60px"></span>'
    + '<span class="ing-cout pk-cout"></span>'
    + '<button class="ing-del" type="button" onclick="pkgRemoveRow(\'' + id + '\')">×</button>';
  document.getElementById('pkg-composition').appendChild(row);
  updatePackageRecap();
}

function addPkgRecette(d) {
  d = d || {};
  const id = 'pk-' + pkgUid();
  const row = document.createElement('div');
  row.className = 'ing-row pkg-row'; row.id = id; row.dataset.type = 'recette';
  row.innerHTML = '<span class="badge badge-green" style="flex:0 0 auto">Recette</span>'
    + '<input type="text" class="ing-art pk-rec" list="dl-pkg-recette" placeholder="Recette..." value="' + pkgInputVal(d.recette) + '" autocomplete="off" oninput="updatePackageRecap()" style="flex:2">'
    + '<input type="number" class="ing-qte pk-por" placeholder="Portions / couvert" min="0" step="0.5" value="' + pkgInputVal(d.portions) + '" oninput="updatePackageRecap()" style="flex:0 0 110px">'
    + '<span class="ing-unite" style="flex:0 0 60px">portion(s)</span>'
    + '<span class="ing-cout pk-cout"></span>'
    + '<button class="ing-del" type="button" onclick="pkgRemoveRow(\'' + id + '\')">×</button>';
  document.getElementById('pkg-composition').appendChild(row);
  updatePackageRecap();
}

function addPkgChoix(d) {
  d = d || { label: '', quantite: '', options: [] };
  const id = 'pk-' + pkgUid();
  const box = document.createElement('div');
  box.className = 'pkg-row pkg-choix'; box.id = id; box.dataset.type = 'choix';
  box.style.cssText = 'border:1px solid var(--border);border-radius:10px;padding:10px;background:var(--surface2)';
  box.innerHTML = '<div class="ing-row" style="margin-bottom:8px">'
    + '<span class="badge badge-orange" style="flex:0 0 auto">Au choix</span>'
    + '<input type="text" class="pk-label" placeholder="Libellé (ex: Boisson au choix)" value="' + pkgInputVal(d.label) + '" style="flex:2">'
    + '<input type="number" class="ing-qte pk-qte" placeholder="Qté totale / couvert" min="0" step="0.001" value="' + pkgInputVal(d.quantite) + '" oninput="updatePackageRecap()" style="flex:0 0 130px">'
    + '<span class="ing-cout pk-cout"></span>'
    + '<button class="ing-del" type="button" onclick="pkgRemoveRow(\'' + id + '\')">×</button></div>'
    + '<div class="pk-options" style="display:flex;flex-direction:column;gap:6px;padding-left:12px"></div>'
    + '<div style="display:flex;align-items:center;gap:12px;margin-top:8px"><button class="btn btn-outline btn-sm" type="button" onclick="addPkgOption(\'' + id + '\')">+ Option</button><span class="pk-parts-warn" style="font-size:11px"></span></div>';
  document.getElementById('pkg-composition').appendChild(box);
  if ((d.options || []).length) d.options.forEach(o => addPkgOption(id, o.article, o.part, true));
  else { addPkgOption(id, '', undefined, true); addPkgOption(id, '', undefined, false); }
  updatePackageRecap();
}

function addPkgOption(boxId, article, part, noRebalance) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const list = box.querySelector('.pk-options');
  const row = document.createElement('div');
  row.className = 'ing-row pk-opt';
  row.innerHTML = '<input type="text" class="ing-art pk-oart" list="dl-pkg-article" placeholder="Article..." value="' + pkgInputVal(article) + '" autocomplete="off" oninput="updatePackageRecap()" style="flex:2">'
    + '<input type="number" class="ing-qte pk-part" placeholder="%" min="0" max="100" step="1" value="' + pkgInputVal(part) + '" oninput="updatePackageRecap()" style="flex:0 0 70px"><span style="font-size:12px;color:var(--text3)">%</span>'
    + '<span class="ing-unite pk-ounit" style="flex:0 0 50px"></span>'
    + '<button class="ing-del" type="button" onclick="this.closest(\'.pk-opt\').remove();updatePackageRecap()">×</button>';
  list.appendChild(row);
  if (part === undefined && !noRebalance) {
    // répartition égale par défaut quand on ajoute une option à la main
    const inputs = list.querySelectorAll('.pk-part');
    const base = Math.floor(100 / inputs.length);
    inputs.forEach((inp, i) => { inp.value = i === 0 ? 100 - base * (inputs.length - 1) : base; });
  } else if (part === undefined) {
    const inputs = list.querySelectorAll('.pk-part');
    const base = Math.floor(100 / inputs.length);
    inputs.forEach((inp, i) => { inp.value = i === 0 ? 100 - base * (inputs.length - 1) : base; });
  }
  updatePackageRecap();
}

// Lit une ligne du formulaire (null si vide)
function pkgReadRow(row) {
  const type = row.dataset.type;
  if (type === 'article') {
    const article = row.querySelector('.pk-art').value.trim();
    const quantite = parseFloat(row.querySelector('.pk-qte').value) || 0;
    if (!article && !quantite) return null;
    return { type, article, quantite };
  }
  if (type === 'recette') {
    const recette = row.querySelector('.pk-rec').value.trim();
    const portions = parseFloat(row.querySelector('.pk-por').value) || 0;
    if (!recette && !portions) return null;
    return { type, recette, portions };
  }
  if (type === 'choix') {
    const options = [...row.querySelectorAll('.pk-opt')].map(o => ({
      article: o.querySelector('.pk-oart').value.trim(),
      part: parseFloat(o.querySelector('.pk-part').value) || 0
    })).filter(o => o.article || o.part);
    return {
      type, label: row.querySelector('.pk-label').value.trim(),
      quantite: parseFloat(row.querySelector('.pk-qte').value) || 0, options
    };
  }
  return null;
}

function pkgReadComposition() {
  return [...document.querySelectorAll('#pkg-composition .pkg-row')].map(pkgReadRow).filter(Boolean);
}

// Recalcule coûts par ligne + récapitulatif (coût, prix, marge) en direct
function updatePackageRecap() {
  const rows = [...document.querySelectorAll('#pkg-composition .pkg-row')];
  const comps = [];
  rows.forEach(row => {
    const c = pkgReadRow(row);
    const costEl = row.querySelector('.pk-cout');
    if (row.dataset.type === 'article') {
      const art = c ? pkgFindArticle(c.article) : null;
      const u = row.querySelector('.pk-unite');
      if (u) u.textContent = art ? (art.unite || '') : '';
    }
    if (row.dataset.type === 'choix') {
      let total = 0, unite = '';
      row.querySelectorAll('.pk-opt').forEach(o => {
        total += parseFloat(o.querySelector('.pk-part').value) || 0;
        const art = pkgFindArticle(o.querySelector('.pk-oart').value.trim());
        o.querySelector('.pk-ounit').textContent = art ? (art.unite || '') : '';
      });
      const warn = row.querySelector('.pk-parts-warn');
      if (warn) {
        const ok = Math.abs(total - 100) < 0.5;
        warn.textContent = 'Total des parts : ' + (Math.round(total * 10) / 10) + ' %' + (ok ? ' ✓' : ' — doit faire 100 %');
        warn.style.color = ok ? 'var(--green)' : 'var(--orange)';
      }
    }
    if (c) {
      comps.push(c);
      const cout = packageComposants({ composition: [c] }).composants.reduce((s, x) => s + x.cout, 0);
      if (costEl) costEl.textContent = cout > 0 ? fmtNum(Math.round(cout)) + ' F' : '—';
    } else if (costEl) costEl.textContent = '—';
  });
  const prix = parseFloat(document.getElementById('pkg-prix')?.value) || 0;
  const mode = document.getElementById('pkg-mode')?.value === 'forfait' ? 'forfait' : 'couvert';
  const calc = packageCalc({ composition: comps, prix_unitaire: prix });
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.innerHTML = v; };
  set('pkg-recap-cout', comps.length ? fmtNum(Math.round(calc.coutTTC)) + ' F <span style="font-size:11px;color:var(--text3)">TTC · ' + fmtNum(Math.round(calc.coutHT)) + ' F HT / ' + (mode === 'forfait' ? 'forfait' : 'couvert') + '</span>' : '—');
  set('pkg-recap-prix', prix > 0 ? fmtNum(Math.round(prix)) + ' F' : '—');
  const mc = packageMargeColor(calc.margePct);
  set('pkg-recap-marge', (prix > 0 && comps.length) ? '<span style="color:' + mc + '">' + fmtNum(Math.round(calc.marge)) + ' F (' + calc.margePct.toFixed(0) + ' %)</span>' : '—');
}

function savePackage() {
  pkgEnsure();
  const editId = document.getElementById('pkg-edit-id').value;
  const nom = document.getElementById('pkg-nom').value.trim();
  if (!nom) { showToast('⚠ Nom obligatoire', 'var(--red)'); return; }
  if (state.packages.some(p => p.id !== editId && (p.nom || '').toLowerCase() === nom.toLowerCase())) {
    showToast('⚠ Un package porte déjà ce nom', 'var(--red)'); return;
  }
  const comp = pkgReadComposition();
  for (const c of comp) {
    if (c.type === 'article') {
      if (!pkgFindArticle(c.article)) { showToast('⚠ Article introuvable : ' + (c.article || '(vide)'), 'var(--red)'); return; }
      if (c.quantite <= 0) { showToast('⚠ Quantité à renseigner pour : ' + c.article, 'var(--red)'); return; }
    } else if (c.type === 'recette') {
      if (!state.recettes.find(r => r.nom === c.recette)) { showToast('⚠ Recette introuvable : ' + (c.recette || '(vide)'), 'var(--red)'); return; }
      if (c.portions <= 0) { showToast('⚠ Nombre de portions à renseigner pour : ' + c.recette, 'var(--red)'); return; }
    } else if (c.type === 'choix') {
      const lib = c.label || 'Au choix';
      if (!c.options.length) { showToast('⚠ « ' + lib + ' » : ajoutez au moins une option', 'var(--red)'); return; }
      const bad = c.options.find(o => !pkgFindArticle(o.article));
      if (bad) { showToast('⚠ « ' + lib + ' » : article introuvable (' + (bad.article || 'vide') + ')', 'var(--red)'); return; }
      if (c.quantite <= 0) { showToast('⚠ « ' + lib + ' » : quantité totale à renseigner', 'var(--red)'); return; }
      const total = c.options.reduce((s, o) => s + o.part, 0);
      if (Math.abs(total - 100) >= 0.5) { showToast('⚠ « ' + lib + ' » : les parts doivent totaliser 100 % (actuellement ' + total + ' %)', 'var(--red)'); return; }
    }
  }
  const data = {
    nom,
    categorie: document.getElementById('pkg-categorie').value.trim(),
    mode: document.getElementById('pkg-mode').value === 'forfait' ? 'forfait' : 'couvert',
    prix_unitaire: parseFloat(document.getElementById('pkg-prix').value) || 0,
    description: document.getElementById('pkg-desc').value.trim(),
    description_en: document.getElementById('pkg-desc-en').value.trim(),
    composition: comp
  };
  if (editId) {
    const idx = state.packages.findIndex(p => p.id === editId);
    if (idx >= 0) state.packages[idx] = { ...state.packages[idx], ...data };
    logActivity('package_edit', 'Package modifié : ' + nom);
    showToast('✓ Package modifié : ' + nom);
  } else {
    state.packages.push({ id: 'pkg-' + pkgUid(), ...data });
    logActivity('package_create', 'Package créé : ' + nom);
    showToast('✓ Package créé : ' + nom);
  }
  saveState('packages');
  closeModal('modal-package');
  renderPackages();
  if (typeof renderEvenements === 'function') renderEvenements();
}

function deletePackage(id) {
  if ((window.isEconome && window.isEconome()) || (window.isSecteurResponsable && window.isSecteurResponsable())) {
    showToast('⚠ Action réservée à l\'administrateur', 'var(--red)'); return;
  }
  const p = state.packages.find(x => x.id === id);
  if (!p) return;
  const nbEv = (state.evenements || []).filter(e => (e.lignes || []).some(l => l.type === 'package' && l.package === id)).length;
  const msg = 'Supprimer le package "' + p.nom + '" ?' + (nbEv ? '\n\n⚠ ' + nbEv + ' événement(s) l\'utilisent : leurs lignes afficheront « package introuvable » (coût compté à 0).' : '');
  if (!confirm(msg)) return;
  state.packages = state.packages.filter(x => x.id !== id);
  logActivity('package_delete', 'Package supprimé : ' + p.nom);
  saveState('packages');
  renderPackages();
  showToast('🗑 Package supprimé');
}
