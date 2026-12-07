// ============================================================
// NODAS HUB — module: groupes.js  (v14)
// Groupes d'articles : plusieurs articles interchangeables (ex. spaghettis de
// plusieurs marques) regroupés sous un même « groupe ».
//   - l'alerte de stock se calcule sur le TOTAL du groupe (et plus par marque)
//   - une recette peut utiliser un groupe comme ingrédient ; à la vente, la marque
//     réellement sortie est choisie MANUELLEMENT par l'utilisateur
// Stockage : state.groupesArticles (domaine cloud « meta ») ; chaque article membre
// porte groupe_id + coef_groupe (nb d'unités de groupe contenues dans 1 unité de l'article).
// ============================================================

var GROUPE_PREFIX = 'Groupe : ';

function allGroupes() {
if (!Array.isArray(state.groupesArticles)) state.groupesArticles = [];
return state.groupesArticles;
}

function getGroupe(id) {
if (!id) return null;
return allGroupes().find(g => g.id === id) || null;
}

function groupeLabel(g) { return GROUPE_PREFIX + g.nom; }

// Retrouve un groupe à partir du libellé « Groupe : Spaghetti » (utilisé dans les recettes).
function getGroupeByLabel(nom) {
if (!nom || String(nom).indexOf(GROUPE_PREFIX) !== 0) return null;
const n = String(nom).slice(GROUPE_PREFIX.length).trim().toLowerCase();
return allGroupes().find(g => g.nom.toLowerCase() === n) || null;
}

function membresGroupe(g) {
return state.articles.filter(a => a.groupe_id === g.id);
}

function coefArticle(a) {
const c = parseFloat(a && a.coef_groupe);
return c > 0 ? c : 1;
}

// Stock total du groupe, exprimé dans l'unité du groupe (stocks négatifs ignorés).
function getStockGroupe(g) {
return membresGroupe(g).reduce((s, a) => s + Math.max(0, getStock(a)) * coefArticle(a), 0);
}

// Article « de référence » du groupe : la marque préférée si elle existe, sinon la première.
function articlePrefereGroupe(g) {
const m = membresGroupe(g);
if (!m.length) return null;
return m.find(a => String(a.id) === String(g.prefere_id)) || m[0];
}

// Prix de référence par unité de groupe : marque préférée si elle a un prix,
// sinon moyenne des membres ayant un prix.
function prixRefGroupe(g) {
const m = membresGroupe(g).filter(a => a.prix_achat > 0);
if (!m.length) return 0;
const pref = m.find(a => String(a.id) === String(g.prefere_id));
if (pref) return pref.prix_achat / coefArticle(pref);
return m.reduce((s, a) => s + a.prix_achat / coefArticle(a), 0) / m.length;
}

// « Faux article » représentant le groupe : permet de réutiliser tel quel tout le code
// d'affichage des alertes (getStock/stockBadge/désignation/stock_min...).
function groupeAsArticle(g) {
const pref = articlePrefereGroupe(g);
return {
id: 'g:' + g.id, _groupe: true, _groupeId: g.id, _stock: getStockGroupe(g),
designation: groupeLabel(g), categorie: g.categorie || (pref ? pref.categorie : '') || '',
unite: g.unite || (pref ? pref.unite : '') || '', stock_min: g.stock_min || 0,
prix_achat: prixRefGroupe(g), prix_vente: 0
};
}

// Résout un nom d'ingrédient : article réel d'abord, sinon groupe (« Groupe : X »).
function findArticleOuGroupe(nom) {
const a = state.articles.find(x => x.designation === nom);
if (a) return a;
const g = getGroupeByLabel(nom);
return g ? groupeAsArticle(g) : undefined;
}

function articleOptionsAvecGroupes() {
return state.articles.map(a => '<option value="' + a.designation + '">').join('')
+ allGroupes().filter(g => membresGroupe(g).length).map(g => '<option value="' + groupeLabel(g) + '">').join('');
}

// Liste unifiée des alertes : articles hors groupe + groupes (jamais les membres seuls).
function getArticlesEnAlerte() {
const out = [];
state.articles.forEach(a => {
if (a.groupe_id && getGroupe(a.groupe_id)) return;
const s = getStock(a);
if (s <= 0 || (a.stock_min > 0 && s < a.stock_min)) out.push(a);
});
allGroupes().forEach(g => {
if (!membresGroupe(g).length) return;
const s = getStockGroupe(g);
if (s <= 0 || (g.stock_min > 0 && s < g.stock_min)) out.push(groupeAsArticle(g));
});
return out;
}

// Nombre d'articles « concernés » par une liste d'alertes (un groupe compte pour ses membres).
function countArticlesConcernes(alertes) {
return alertes.reduce((n, a) => n + (a._groupe ? membresGroupe(getGroupe(a._groupeId)).length : 1), 0);
}

function articleEstMembre(a) { return !!(a && a.groupe_id && getGroupe(a.groupe_id)); }

// Nom d'article à proposer pour une entrée/commande : pour un groupe, la marque préférée.
function articleEntreeNom(a) {
if (a && a._groupe) {
const pref = articlePrefereGroupe(getGroupe(a._groupeId));
return pref ? pref.designation : a.designation;
}
return a.designation;
}

// Dernier achat connu : pour un groupe, le plus récent parmi toutes les marques membres.
function dernierAchatPour(a) {
let noms;
if (a._groupe) noms = membresGroupe(getGroupe(a._groupeId)).map(m => m.designation);
else noms = [a.designation];
return [...state.purchases].filter(p => noms.indexOf(p.article) !== -1).sort((x, y) => y.date > x.date ? 1 : -1)[0];
}

// Pour la liste de courses : coefficient et unité de l'article à commander (marque préférée).
function coefCommande(a) {
if (!a._groupe) return 1;
const pref = articlePrefereGroupe(getGroupe(a._groupeId));
return pref ? coefArticle(pref) : 1;
}
function uniteCommande(a) {
if (!a._groupe) return a.unite || '';
const pref = articlePrefereGroupe(getGroupe(a._groupeId));
return (pref && pref.unite) || a.unite || '';
}

// ---------------------------------------------------------------------------
// Gestionnaire de groupes (modal)
// ---------------------------------------------------------------------------
function openGroupes() {
document.getElementById('modal-groupes').classList.add('open');
grpRenderList();
}

function grpRenderList() {
const body = document.getElementById('groupes-body');
const groupes = allGroupes().slice().sort((a, b) => a.nom.localeCompare(b.nom));
document.getElementById('groupes-footer').innerHTML = '<button class="btn btn-outline" onclick="closeModal(\'modal-groupes\')">Fermer</button><button class="btn btn-primary" onclick="grpEdit(null)">+ Nouveau groupe</button>';
document.getElementById('groupes-title').textContent = '◈ Groupes d\'articles';
if (!groupes.length) {
body.innerHTML = '<div style="padding:10px 4px;color:var(--text3);font-size:13px;line-height:1.7">Aucun groupe pour le moment.<br>Un groupe réunit des articles interchangeables (ex. « Spaghetti » = Panzani + Barilla + De Cecco). L\'alerte de stock se déclenche alors sur le <strong>total</strong> du groupe, et non plus marque par marque.</div>';
return;
}
body.innerHTML = groupes.map(g => {
const m = membresGroupe(g);
const total = getStockGroupe(g);
const min = g.stock_min || 0;
const alerte = m.length && (total <= 0 || (min > 0 && total < min));
const badge = !m.length ? '<span class="badge badge-gray">Vide</span>' : total <= 0 ? '<span class="badge badge-red">Épuisé</span>' : alerte ? '<span class="badge badge-orange">Alerte</span>' : '<span class="badge badge-green">OK</span>';
const pref = articlePrefereGroupe(g);
return '<div style="border:1px solid var(--border);border-radius:10px;margin-bottom:12px;overflow:hidden">'
+'<div style="display:flex;align-items:center;gap:10px;padding:12px 14px;background:var(--surface2)">'
+'<strong style="flex:1">◈ '+g.nom+'</strong>'
+'<span style="font-size:12px;color:var(--text3)">Total : <strong style="color:var(--text)">'+fmt(+total.toFixed(2))+' '+(g.unite||'')+'</strong>'+(min>0?' · min '+fmt(min):'')+'</span>'
+badge
+'<button class="btn btn-outline btn-sm" onclick="grpEdit(\''+g.id+'\')">✏</button>'
+'<button class="btn btn-danger btn-sm" onclick="grpDelete(\''+g.id+'\')">🗑</button>'
+'</div>'
+'<div style="padding:8px 14px">'
+(m.length ? m.map(a => '<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px solid rgba(46,46,52,0.3)">'
+'<span>'+a.designation+(pref && pref.id===a.id?' <span class="badge badge-blue" style="margin-left:4px">préférée</span>':'')+'</span>'
+'<span style="color:var(--text3)">'+fmt(getStock(a))+' '+(a.unite||'')+(coefArticle(a)!==1?' · ×'+fmt(coefArticle(a))+' '+(g.unite||''):'')+'</span></div>').join('')
: '<div style="font-size:12px;color:var(--text3);padding:6px 0">Aucun article dans ce groupe</div>')
+'</div></div>';
}).join('');
}

function grpEdit(id) {
const g = id ? getGroupe(id) : null;
window._grpEditId = g ? g.id : null;
document.getElementById('groupes-title').textContent = g ? '✏ Modifier le groupe' : '◈ Nouveau groupe';
const cats = allCategories();
const sorted = [...state.articles].sort((a, b) => a.designation.localeCompare(b.designation));
const rows = sorted.map(a => {
const autre = a.groupe_id && a.groupe_id !== (g ? g.id : null) ? getGroupe(a.groupe_id) : null;
const membre = g && a.groupe_id === g.id;
const pref = g && String(g.prefere_id) === String(a.id);
return '<div class="grp-art-row" data-nom="'+a.designation.toLowerCase().replace(/"/g,'&quot;')+'" style="display:flex;align-items:center;gap:8px;padding:5px 4px;border-bottom:1px solid rgba(46,46,52,0.3);'+(autre?'opacity:0.5':'')+'">'
+'<input type="checkbox" class="grp-chk" data-id="'+a.id+'" '+(membre?'checked':'')+(autre?' disabled':'')+'>'
+'<span style="flex:1;font-size:12px">'+a.designation+(autre?' <span style="color:var(--text3)">(déjà dans « '+autre.nom+' »)</span>':'')+'<span style="color:var(--text3)"> · '+(a.unite||'u.')+'</span></span>'
+'<label style="margin:0;font-size:10px;text-transform:none;letter-spacing:0;white-space:nowrap" title="Combien d\'unités du groupe contient 1 unité de cet article">× <input type="number" class="grp-coef" min="0" step="0.001" value="'+(membre?coefArticle(a):1)+'" style="width:64px;padding:3px 6px;font-size:12px"></label>'
+'<label style="margin:0;font-size:10px;text-transform:none;letter-spacing:0;white-space:nowrap"><input type="radio" name="grp-pref" class="grp-pref" data-id="'+a.id+'" '+(pref?'checked':'')+' style="width:auto"> préférée</label>'
+'</div>';
}).join('');
document.getElementById('groupes-body').innerHTML =
'<div class="form-row"><div class="form-group"><label>Nom du groupe *</label><input type="text" id="grp-nom" placeholder="Ex: Spaghetti" value="'+(g?g.nom.replace(/"/g,'&quot;'):'')+'"></div>'
+'<div class="form-group"><label>Unité du groupe</label><input type="text" id="grp-unite" placeholder="kg, paquet, L..." value="'+(g?(g.unite||''):'')+'"></div></div>'
+'<div class="form-row"><div class="form-group"><label>Stock minimum du groupe</label><input type="number" id="grp-min" min="0" step="0.01" value="'+(g?(g.stock_min||0):0)+'"></div>'
+'<div class="form-group"><label>Catégorie</label><select id="grp-cat"><option value="">— Celle de la marque préférée —</option>'+cats.map(c=>'<option value="'+c+'"'+(g&&g.categorie===c?' selected':'')+'>'+c+'</option>').join('')+'</select></div></div>'
+'<div style="font-size:11px;color:var(--text3);line-height:1.6;margin:-4px 0 10px">Cochez les articles interchangeables. <strong>×</strong> = nombre d\'unités du groupe dans 1 unité de l\'article (ex. groupe en kg, paquet de 500 g → ×0,5 ; laissez 1 si même unité). La marque <strong>préférée</strong> est celle proposée en premier pour les commandes.</div>'
+'<input type="text" class="search-box" id="grp-search" placeholder="🔍 Filtrer les articles..." oninput="grpFiltrer()" style="width:100%;margin-bottom:8px">'
+'<div id="grp-art-list" style="max-height:300px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:2px 8px">'+rows+'</div>';
document.getElementById('groupes-footer').innerHTML = '<button class="btn btn-outline" onclick="grpRenderList();document.getElementById(\'groupes-title\').textContent=\'◈ Groupes d\\\'articles\'">← Retour</button><button class="btn btn-primary" onclick="grpSave()">Enregistrer le groupe</button>';
}

function grpFiltrer() {
const q = (document.getElementById('grp-search').value || '').toLowerCase();
document.querySelectorAll('#grp-art-list .grp-art-row').forEach(r => { r.style.display = (!q || r.dataset.nom.indexOf(q) !== -1) ? '' : 'none'; });
}

function grpSave() {
const nom = document.getElementById('grp-nom').value.trim();
if (!nom) { showToast('⚠ Nom du groupe obligatoire', 'var(--red)'); return; }
const editId = window._grpEditId;
if (allGroupes().some(x => x.id !== editId && x.nom.toLowerCase() === nom.toLowerCase())) { showToast('⚠ Un groupe porte déjà ce nom', 'var(--red)'); return; }
if (state.articles.some(a => (GROUPE_PREFIX + nom).toLowerCase() === a.designation.toLowerCase())) { showToast('⚠ Ce nom entre en conflit avec un article', 'var(--red)'); return; }
const coches = [];
document.querySelectorAll('#grp-art-list .grp-chk').forEach(chk => {
if (!chk.checked || chk.disabled) return;
const row = chk.closest('.grp-art-row');
const coef = parseFloat(row.querySelector('.grp-coef').value);
coches.push({ id: chk.dataset.id, coef: coef > 0 ? coef : 1 });
});
if (!coches.length) { showToast('⚠ Cochez au moins un article', 'var(--red)'); return; }
const prefEl = document.querySelector('#grp-art-list .grp-pref:checked');
let prefId = prefEl ? prefEl.dataset.id : '';
if (!coches.some(c => String(c.id) === String(prefId))) prefId = coches[0].id;
const g = editId ? getGroupe(editId) : null;
const premier = state.articles.find(a => String(a.id) === String(coches[0].id));
const unite = document.getElementById('grp-unite').value.trim() || (premier ? premier.unite : '') || '';
const data = {
nom, unite, stock_min: parseFloat(document.getElementById('grp-min').value) || 0,
categorie: document.getElementById('grp-cat').value, prefere_id: prefId
};
let ancienNom = null;
if (g) { ancienNom = g.nom; Object.assign(g, data); }
else { data.id = 'grp-' + Date.now(); state.groupesArticles.push(data); }
const gid = g ? g.id : data.id;
state.articles.forEach(a => {
const c = coches.find(x => String(x.id) === String(a.id));
if (c) { a.groupe_id = gid; a.coef_groupe = c.coef; }
else if (a.groupe_id === gid) { delete a.groupe_id; delete a.coef_groupe; }
});
const domaines = ['articles', 'meta'];
if (ancienNom && ancienNom !== nom) {
const ancien = GROUPE_PREFIX + ancienNom, nouveau = GROUPE_PREFIX + nom;
let nbRec = 0, nbPkg = 0;
state.recettes.forEach(r => (r.ingredients || []).forEach(ing => { if (ing.article === ancien) { ing.article = nouveau; nbRec++; } }));
(state.packages || []).forEach(p => (p.composition || []).forEach(c => {
if (c.article === ancien) { c.article = nouveau; nbPkg++; }
(c.options || []).forEach(o => { if (o.article === ancien) { o.article = nouveau; nbPkg++; } });
}));
if (nbRec) domaines.push('recettes');
if (nbPkg) domaines.push('packages');
}
logActivity(g ? 'groupe_edit' : 'groupe_create', (g ? 'Groupe modifié : ' : 'Groupe créé : ') + nom + ' (' + coches.length + ' article' + (coches.length > 1 ? 's' : '') + ')');
saveState(domaines);
showToast('✓ Groupe enregistré : ' + nom);
grpRenderList();
document.getElementById('groupes-title').textContent = '◈ Groupes d\'articles';
if (document.getElementById('page-articles') && document.getElementById('page-articles').classList.contains('active')) renderArticles();
renderDashboard();
}

function grpDelete(id) {
const g = getGroupe(id);
if (!g) return;
const label = groupeLabel(g);
const nbRec = state.recettes.filter(r => (r.ingredients || []).some(i => i.article === label)).length;
if (nbRec > 0) { showToast('⚠ ' + nbRec + ' recette(s) utilisent ce groupe — retirez-le des recettes d\'abord', 'var(--red)'); return; }
if (!confirm('Supprimer le groupe « ' + g.nom + ' » ?\nLes articles ne sont pas supprimés : ils redeviennent indépendants (alerte par article).')) return;
state.articles.forEach(a => { if (a.groupe_id === id) { delete a.groupe_id; delete a.coef_groupe; } });
state.groupesArticles = state.groupesArticles.filter(x => x.id !== id);
logActivity('groupe_delete', 'Groupe supprimé : ' + g.nom);
saveState(['articles', 'meta']);
showToast('🗑 Groupe supprimé', '#f66');
grpRenderList();
if (document.getElementById('page-articles') && document.getElementById('page-articles').classList.contains('active')) renderArticles();
renderDashboard();
}

// ---------------------------------------------------------------------------
// Vente d'une recette contenant un groupe : choix MANUEL de la marque sortie
// ---------------------------------------------------------------------------
function ouvrirChoixMarques(recette, groupIngs, qtePortions) {
window._choixMarquesCtx = { recetteId: recette.id, groupIngs: groupIngs.map(x => ({ idx: x.i, groupeId: x.g.id, besoin: x.ing.quantite * qtePortions })) };
document.getElementById('choix-marque-list').innerHTML = groupIngs.map(x => {
const g = x.g;
const besoin = x.ing.quantite * qtePortions;
const membres = membresGroupe(g);
const pref = articlePrefereGroupe(g);
// Marque proposée par défaut : la préférée si elle suffit, sinon celle qui a le plus de stock.
const suffit = a => getStock(a) * coefArticle(a) >= besoin;
let defaut = (pref && suffit(pref)) ? pref : [...membres].sort((a, b) => getStock(b) * coefArticle(b) - getStock(a) * coefArticle(a))[0];
return '<div style="padding:10px 0;border-bottom:1px solid var(--border)">'
+'<div style="font-size:13px;font-weight:600;margin-bottom:6px">◈ '+g.nom+' <span style="font-weight:400;color:var(--text3)">— besoin : '+fmt(+besoin.toFixed(3))+' '+(g.unite||x.ing.unite||'')+'</span></div>'
+'<select class="choix-marque-sel" data-idx="'+x.i+'" style="width:100%">'
+membres.map(a => '<option value="'+a.designation.replace(/"/g,'&quot;')+'"'+(defaut&&defaut.id===a.id?' selected':'')+'>'
+a.designation+' — stock : '+fmt(getStock(a))+' '+(a.unite||'')+(getStock(a)*coefArticle(a)<besoin?' (insuffisant)':'')+'</option>').join('')
+'</select></div>';
}).join('');
document.getElementById('modal-choix-marque').classList.add('open');
}

function confirmerChoixMarques() {
const marques = {};
document.querySelectorAll('#choix-marque-list .choix-marque-sel').forEach(sel => { marques[sel.dataset.idx] = sel.value; });
document.getElementById('modal-choix-marque').classList.remove('open');
window._venteMarquesChoisies = marques;
saveVente();
}
