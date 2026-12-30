// Planes: planificador de tareas en forma de ramas.
// Cada tarea es una card en un lienzo; un wire A→B significa "B depende de A".
// Con Supabase configurado (../config.js) los datos se guardan en la cuenta y se
// sincronizan entre dispositivos; sin él, quedan solo en este navegador (localStorage).
(function(){
"use strict";

var KEY = "planes-v1";
var storeKey = KEY;       // con cuenta: una copia local por usuario (KEY + ":" + id)
var W = 230, H = 56;      // tamaño de la card (igual que --card-w / --card-h)
var GX = 60, GY = 18;     // separación entre columnas / filas de las tareas nuevas
var GRID = 10;
var ICON = { todo: "○", doing: "▶", paused: "❚❚", done: "✓" };
var NEXT = { todo: "doing", doing: "done", done: "todo", paused: "doing" };

var $ = function(id){ return document.getElementById(id); };
var canvas = $("canvas"), world = $("world"), wiresEl = $("wires"), cardsEl = $("cards");

var state = load();
if(!Array.isArray(state.programs)) state.programs = [];
if(!Array.isArray(state.portfolios)) state.portfolios = [];
if(!Array.isArray(state.routines)) state.routines = [];
if(!state.routineDone || typeof state.routineDone !== "object") state.routineDone = {};
normalizeData();
if(!Array.isArray(state.notes)) state.notes = [];
if(!Array.isArray(state.goals)) state.goals = [];
state.people = peData(state.people);
state.aprender = aprData(state.aprender);
// Al abrir la app se empieza siempre por Rutinas (la vista principal).
state.mode = "routines";
if(state.projMode) delete state.projMode;
// Al tocar un aviso de rutina se abre /planes/?rutinas: ir directo a la vista Rutinas.
if(/[?&]rutinas\b/.test(location.search)){
  state.mode = "routines";
  try { history.replaceState(null, "", location.pathname); } catch(e){}
}
var hist = [], fut = [];
var sel = null;          // {task: id} | {dep: {from, to}}
var els = {};            // id de tarea → elemento de la card
var drag = null;         // arrastre en curso
var pinch = null;        // zoom con dos dedos
var pointers = {};
var tempWire = null;
var editing = null;

// ---------- datos ----------
function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

function demo(){
  var p = newProjectObj("Muestra de proyecto");
  function t(title, status, x, y){ var o = { id: uid(), title: title, status: status, x: x, y: y }; p.tasks.push(o); return o; }
  var a = t("Definir la idea", "done", 0, 60);
  var b = t("Investigar opciones", "done", 290, 0);
  var c = t("Hacer bocetos", "doing", 290, 120);
  var d = t("Elegir la opción final", "todo", 580, 0);
  var e = t("Prototipo", "todo", 870, 60);
  var f = t("Probar con usuarios", "todo", 1160, 60);
  var g = t("Armar presupuesto", "todo", 290, 240);
  [[a, b], [a, c], [b, d], [d, e], [c, e], [e, f], [a, g]].forEach(function(x){ p.deps.push({ from: x[0].id, to: x[1].id }); });
  return p;
}

function newProjectObj(name, program){
  return { id: uid(), name: name, program: program || null, updated: Date.now(), tasks: [], deps: [], view: { x: 60, y: 120, z: 1 } };
}

function readStore(key){
  try {
    var s = JSON.parse(localStorage.getItem(key));
    if(s && Array.isArray(s.projects)) return s;
  } catch(e){}
  return null;
}

function load(){
  var s = readStore(storeKey);
  if(s) return s;
  var g = { id: uid(), name: "Personal", open: true };
  var p = demo();
  p.program = g.id;
  return { programs: [g], projects: [p], current: p.id, highlight: true };
}

function save(){
  if(REMOTE && !user) return;   // sin sesión no se guarda nada (evita pisar datos)
  try { localStorage.setItem(storeKey, JSON.stringify(state)); } catch(e){}
  if(user) schedulePush();
}

function proj(){
  for(var i = 0; i < state.projects.length; i++) if(state.projects[i].id === state.current) return state.projects[i];
  return null;
}
function byId(p, id){
  for(var i = 0; i < p.tasks.length; i++) if(p.tasks[i].id === id) return p.tasks[i];
  return null;
}
function prereqs(p, id){ return p.deps.filter(function(d){ return d.to === id; }).map(function(d){ return d.from; }); }
function dependents(p, id){ return p.deps.filter(function(d){ return d.from === id; }).map(function(d){ return d.to; }); }

function info(p, t){
  var pending = prereqs(p, t.id).map(function(id){ return byId(p, id); })
    .filter(function(x){ return x && x.status !== "done"; }).length;
  return {
    pending: pending,
    blocked: t.status !== "done" && pending > 0,
    unlocked: pending === 0 && t.status === "todo"   // amarillo: se puede hacer ya
  };
}

// ¿Hay un camino a → … → b?
function reaches(p, a, b){
  var seen = {}, stack = [a];
  while(stack.length){
    var n = stack.pop();
    if(n === b) return true;
    if(seen[n]) continue;
    seen[n] = 1;
    dependents(p, n).forEach(function(x){ stack.push(x); });
  }
  return false;
}

function descendants(p, id){
  var out = {}, stack = [id];
  while(stack.length){
    var n = stack.pop();
    if(out[n]) continue;
    out[n] = 1;
    dependents(p, n).forEach(function(x){ stack.push(x); });
  }
  return Object.keys(out);
}

function addDep(p, from, to){
  if(from === to) return false;
  if(p.deps.some(function(d){ return d.from === from && d.to === to; })){ toast("Esa dependencia ya existe"); return false; }
  if(reaches(p, to, from)){ toast("Eso crearía un ciclo"); return false; }
  p.deps.push({ from: from, to: to });
  return true;
}
function removeDep(p, from, to){
  p.deps = p.deps.filter(function(d){ return !(d.from === from && d.to === to); });
}

function overlaps(p, x, y, skip){
  return p.tasks.some(function(t){ return t.id !== skip && Math.abs(t.x - x) < W && Math.abs(t.y - y) < H + 4; });
}
function freeSpot(p, x, y){
  var i = 0;
  while(overlaps(p, x, y) && i++ < 200) y += H + GY;
  return { x: x, y: y };
}

function makeTask(p, x, y, title){
  var s = freeSpot(p, snap(x), snap(y));
  var t = { id: uid(), title: title || "Nueva tarea", status: "todo", x: s.x, y: s.y };
  p.tasks.push(t);
  return t;
}

function snap(v){ return Math.round(v / GRID) * GRID; }

// Alto real de la card en el mapa (crece si el nombre ocupa varias líneas).
function cardH(id){ var el = els[id]; return (el && el.offsetHeight) || H; }

// ---------- historial ----------
function snapshot(){ return JSON.stringify({ portfolios: state.portfolios, programs: state.programs, projects: state.projects, routines: state.routines, routineDone: state.routineDone, today: state.today, tdLists: state.tdLists, rtGroups: state.rtGroups, notes: state.notes, goals: state.goals, people: state.people, current: state.current }); }
function pushHist(s){
  hist.push(s || snapshot());
  if(hist.length > 200) hist.shift();
  fut = [];
}
function peData(l){ return (Array.isArray(l) ? l : []).filter(function(p){ return p && typeof p === "object" && p.id && typeof p.name === "string"; }); }
// Completa o corrige datos viejos o incompletos (por ejemplo un proyecto sin posición del
// mapa) para que nunca rompan la app: sin esto, un solo dato raro trababa toda la pantalla.
function normalizeData(){
  var isObj = function(o){ return o && typeof o === "object"; };
  var num = function(v){ return typeof v === "number" && isFinite(v); };
  state.portfolios = (Array.isArray(state.portfolios) ? state.portfolios : []).filter(function(f){ return isObj(f) && f.id; });
  state.programs = (Array.isArray(state.programs) ? state.programs : []).filter(function(g){ return isObj(g) && g.id; });
  state.programs.forEach(function(g){ if(typeof g.name !== "string") g.name = "Programa"; });
  state.projects = (Array.isArray(state.projects) ? state.projects : []).filter(function(p){ return isObj(p) && p.id; });
  state.projects.forEach(function(p){
    if(typeof p.name !== "string") p.name = "Proyecto";
    if(!num(p.updated)) p.updated = 0;
    if(!isObj(p.view) || !num(p.view.x) || !num(p.view.y) || !num(p.view.z) || p.view.z <= 0) p.view = { x: 60, y: 120, z: 1 };
    p.tasks = (Array.isArray(p.tasks) ? p.tasks : []).filter(function(t){ return isObj(t) && t.id; });
    var ids = {};
    p.tasks.forEach(function(t, i){
      ids[t.id] = 1;
      if(typeof t.title !== "string") t.title = "Tarea";
      if(!ICON[t.status]) t.status = "todo";
      if(!num(t.x)) t.x = 0;
      if(!num(t.y)) t.y = i * (H + GY);
    });
    p.deps = (Array.isArray(p.deps) ? p.deps : []).filter(function(d){ return isObj(d) && ids[d.from] && ids[d.to] && d.from !== d.to; });
  });
  if(!Array.isArray(state.routines)) state.routines = [];
  state.routines = state.routines.filter(function(r){ return isObj(r) && r.id; });
  state.routines.forEach(function(r){
    if(!Array.isArray(r.days)) r.days = [];
    if(typeof r.name !== "string") r.name = "Rutina";
    if(r.carry !== undefined && r.carry !== true) delete r.carry;
    if(r.carryWeek !== undefined && (r.carryWeek !== true || !r.carry)) delete r.carryWeek;
    if(r.monthDays !== undefined){
      r.monthDays = (Array.isArray(r.monthDays) ? r.monthDays : []).filter(function(n){ return n >= 1 && n <= 31 && n === Math.floor(n); });
      if(!r.monthDays.length) delete r.monthDays;
    }
    if(r.nth !== undefined){
      var nn = isObj(r.nth) && Array.isArray(r.nth.n) ? r.nth.n.filter(function(x){ return x === -1 || (x >= 1 && x <= 4); }) : [];
      var nd = isObj(r.nth) && Array.isArray(r.nth.d) ? r.nth.d.filter(function(x){ return x >= 0 && x <= 6; }) : [];
      if(nn.length && nd.length) r.nth = { n: nn, d: nd }; else delete r.nth;
    }
  });
  state.rtGroups = (Array.isArray(state.rtGroups) ? state.rtGroups : []).filter(function(g){ return isObj(g) && g.id && typeof g.name === "string"; });
  if(!state.rtGroups.length) state.rtGroups = [{ id: "principal", name: "Personal" }];
  var gids = {}; state.rtGroups.forEach(function(g){ gids[g.id] = 1; });
  state.routines.forEach(function(r){ if(r.group && !gids[r.group]) r.group = state.rtGroups[0].id; });
  if(!isObj(state.routineDone) || Array.isArray(state.routineDone)) state.routineDone = {};
  state.today = (Array.isArray(state.today) ? state.today : []).filter(function(it){ return isObj(it) && it.id && typeof it.day === "string"; });
  state.tdLists = (Array.isArray(state.tdLists) ? state.tdLists : []).filter(function(l){ return isObj(l) && l.id && typeof l.name === "string"; });
  if(!state.tdLists.length) state.tdLists = [{ id: "principal", name: "Principal" }];
  var lids = {}; state.tdLists.forEach(function(l){ lids[l.id] = 1; });
  var tk = rtKey(rtToday());
  state.today.forEach(function(it){
    if(it.list && !lids[it.list]) it.list = state.tdLists[0].id;
    if(typeof it.title !== "string") it.title = "Tarea";
    if(it.ref && !isObj(it.ref)) delete it.ref;
    if(!it.doneOn && tdDone(it)) it.doneOn = it.day < tk ? it.day : tk;   // hechas de antes: el día en que estaban anotadas
  });
  if(state.current && !proj()) state.current = state.projects[0] ? state.projects[0].id : null;
}

function restore(s){
  var o = JSON.parse(s);
  state.projects = o.projects;
  state.programs = o.programs || [];
  state.portfolios = o.portfolios || [];
  state.routines = o.routines || [];
  state.routineDone = o.routineDone || {};
  state.today = o.today || [];
  state.tdLists = o.tdLists;
  state.rtGroups = o.rtGroups;
  normalizeData();
  state.notes = o.notes || [];
  state.goals = o.goals || [];
  state.people = o.people || [];
  state.current = o.current;
  sel = null;
  save();
  renderAll();
}
function undo(){ if(!hist.length) return; fut.push(snapshot()); restore(hist.pop()); }
function redo(){ if(!fut.length) return; hist.push(snapshot()); restore(fut.pop()); }

// Cambio con deshacer: guarda el estado anterior, aplica, guarda y redibuja.
function change(fn){
  var before = snapshot();
  var p = proj();
  if(fn(p) === false) return;
  pushHist(before);
  if(p) p.updated = Date.now();
  tdStamp();
  var fin = autoArchive();
  save();
  renderAll();
  if(fin.length) celebrate(fin);
}

// ---------- vista ----------
function view(){ var p = proj(); return p ? (p.view || (p.view = { x: 60, y: 120, z: 1 })) : { x: 0, y: 0, z: 1 }; }
function applyView(){
  var v = view();
  world.style.transform = "translate(" + v.x + "px," + v.y + "px) scale(" + v.z + ")";
  var g = 22 * v.z;
  canvas.style.backgroundSize = g + "px " + g + "px";
  canvas.style.backgroundPosition = v.x + "px " + v.y + "px";
}
function toWorld(cx, cy){
  var r = canvas.getBoundingClientRect(), v = view();
  return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
}
function zoomAt(cx, cy, factor){
  var p = proj(); if(!p) return;
  var v = p.view, r = canvas.getBoundingClientRect();
  var nz = Math.min(2.5, Math.max(0.2, v.z * factor));
  var sx = cx - r.left, sy = cy - r.top;
  v.x = sx - (sx - v.x) * nz / v.z;
  v.y = sy - (sy - v.y) * nz / v.z;
  v.z = nz;
  applyView();
  saveSoon();
}
var saveTimer;
function saveSoon(){ clearTimeout(saveTimer); saveTimer = setTimeout(save, 300); }

function fit(){
  var p = proj(); if(!p || !p.tasks.length) return;
  var r = canvas.getBoundingClientRect();
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  p.tasks.forEach(function(t){
    minX = Math.min(minX, t.x); minY = Math.min(minY, t.y);
    maxX = Math.max(maxX, t.x + W); maxY = Math.max(maxY, t.y + cardH(t.id));
  });
  var pad = 60;
  var z = Math.min(1.2, (r.width - pad * 2) / (maxX - minX), (r.height - pad * 2 - 50) / (maxY - minY));
  z = Math.max(0.45, z);   // en pantallas chicas mejor legible que completo
  p.view.z = z;
  p.view.x = (r.width - (maxX - minX) * z) / 2 - minX * z;
  p.view.y = (r.height - 50 - (maxY - minY) * z) / 2 - minY * z;
  applyView();
  save();
}

// ---------- dibujo ----------
var multi = [];          // selección múltiple (ids de tareas), con recuadro o Ctrl+click
function isSelTask(id){ return (sel && sel.task === id) || multi.indexOf(id) >= 0; }
function isSelDep(d){ return sel && sel.dep && sel.dep.from === d.from && sel.dep.to === d.to; }

function renderAll(){
  canvas.hidden = state.mode !== "map";
  // El panel de programas y proyectos (y el ☰) solo tienen sentido en el Mapa.
  var projView = state.mode === "map";
  document.querySelector(".layout").classList.toggle("no-side", !projView);
  if(!projView) $("side").classList.remove("open");
  Array.prototype.forEach.call($("modeSeg").children, function(b){
    b.classList.toggle("on", b.dataset.mode === state.mode);
  });
  renderProjects();
  renderToday();
  renderRoutines();
  renderNotes();
  renderPeople();
  renderGoals();
  renderAprender();
  renderCards();
  renderWires();
  applyView();
  var p = proj();
  $("undo").disabled = !hist.length;
  $("redo").disabled = !fut.length;
  $("newTask").disabled = !p;
  canvas.classList.toggle("hl", state.highlight !== false);
  pruneMulti();
  $("highlight").checked = state.highlight !== false;
}

function renderCards(){
  var p = proj();
  cardsEl.innerHTML = "";
  els = {};
  $("empty").hidden = !!(p && p.tasks.length);
  $("empty").firstElementChild.textContent = p
    ? "Doble clic en cualquier lugar para crear la primera tarea."
    : "Creá un proyecto con «+ proyecto».";
  if(!p) return;
  var sun = tdSun();
  p.tasks.forEach(function(t){
    var i = info(p, t);
    var kids = dependents(p, t.id).length;
    var c = document.createElement("div");
    c.className = "card s-" + t.status + (i.blocked ? " blocked" : "") + (i.unlocked ? " unlocked" : "") + (isSelTask(t.id) ? " selected" : "");
    c.dataset.id = t.id;
    c.style.left = t.x + "px";
    c.style.top = t.y + "px";
    c.innerHTML =
      '<span class="port in" data-port="in" title="Arrastrá para reconectar o quitar la dependencia"></span>' +
      '<div class="head"><button class="st" data-act="status" title="Toque: cambiar estado · Doble toque: pausar">' + ICON[t.status] + '</button>' +
      '<span class="title"></span></div>' +
      '<div class="meta">' +
        (i.blocked ? '<span class="lock" title="Prerequisitos sin terminar">🔒 ' + i.pending + '</span>' : kids ? '<span class="kids" title="Tareas que dependen de esta">→ ' + kids + '</span>' : '') +
        sunBtn(sun[t.id], "", t) + noteDot(t) + '<span class="tools"><button data-act="edit" title="Renombrar">✎</button><button data-act="child" title="Nueva tarea dependiente (Tab)">+</button><button data-act="del" title="Borrar (Supr)">×</button></span>' +
      '</div>' +
      '<span class="port out" data-port="out" title="Arrastrá para crear una dependencia"></span>';
    c.querySelector(".title").textContent = t.title;
    c.title = t.title;
    cardsEl.appendChild(c);
    els[t.id] = c;
  });
}

function wirePath(x1, y1, x2, y2){
  var dx = Math.max(30, Math.abs(x2 - x1) / 2);
  return "M" + x1 + "," + y1 + " C" + (x1 + dx) + "," + y1 + " " + (x2 - dx) + "," + y2 + " " + x2 + "," + y2;
}

function renderWires(){
  var p = proj(), html = "";
  if(p){
    p.deps.forEach(function(d){
      if(drag && drag.kind === "wire" && drag.hide && drag.hide.from === d.from && drag.hide.to === d.to) return;
      var a = byId(p, d.from), b = byId(p, d.to);
      if(!a || !b) return;
      var path = wirePath(a.x + W, a.y + cardH(a.id) / 2, b.x, b.y + cardH(b.id) / 2);
      html += '<g class="wire' + (a.status === "done" ? " done" : "") + (isSelDep(d) ? " selected" : "") +
        '" data-from="' + d.from + '" data-to="' + d.to + '"><path class="hit" d="' + path + '"/><path class="line" d="' + path + '"/></g>';
    });
  }
  if(tempWire) html += '<path class="temp" d="' + tempWire + '"/>';
  wiresEl.innerHTML = html;
}

function programById(id){
  for(var i = 0; i < state.programs.length; i++) if(state.programs[i].id === id) return state.programs[i];
  return null;
}
// Programa real del proyecto (null si no tiene o si el programa ya no existe).
function progOf(p){ return programById(p.program) ? p.program : null; }

function projStats(p){
  var done = p.tasks.filter(function(t){ return t.status === "done"; }).length;
  return { n: p.tasks.length, done: done, pending: p.tasks.length - done };
}

// Panel izquierdo: programas desplegables con sus proyectos adentro.
function renderProjects(){
  var list = $("projects");
  var sortFn = function(a, b){ return b.updated - a.updated; };  // últimos editados primero
  var tab = activeTab();
  renderTabs(tab);
  var inTab = function(g){ return tab === "all" || portOf(g) === tab; };
  // Botón "Mostrar terminados": el panel muestra lo activo o lo terminado, nunca mezclado.
  var nDone = archivedLists(inTab).n;
  if(state.showArchived && !nDone) state.showArchived = false;
  $("showDone").textContent = state.showArchived ? "← Activos" : "📦 Mostrar terminados" + (nDone ? " (" + nDone + ")" : "");
  $("showDone").hidden = !nDone && !state.showArchived;
  $("createRow").hidden = !!state.showArchived;
  if(state.showArchived){ list.innerHTML = ""; renderArchive(inTab); return; }
  var groups = state.programs.filter(function(g){ return !g.archived && inTab(g); })
    .sort(function(a, b){ return a.name.localeCompare(b.name, "es"); });
  var loose = state.projects.filter(function(p){ return !progOf(p) && !p.archived; });
  if(loose.length && tab === "all") groups.push({ id: null, name: "Sin programa", open: state.looseOpen !== false });

  list.innerHTML = "";
  if(!groups.length){
    list.innerHTML = '<div class="no-projects">' + (tab === "all" ? "Creá un programa y adentro tus proyectos." :
      "Este portafolio no tiene programas. Creá uno con «+ programa» o pasá uno existente con ✎.") + "</div>";
  }
  groups.forEach(function(g){
    var all = state.projects.filter(function(p){ return progOf(p) === g.id && !p.archived; });
    var shown = all.slice().sort(sortFn);
    var tot = all.reduce(function(acc, p){ var st = projStats(p); acc.n += st.n; acc.done += st.done; return acc; }, { n: 0, done: 0 });
    var pct = tot.n ? Math.round(tot.done * 100 / tot.n) : 0;
    var hasCurrent = all.some(function(p){ return p.id === state.current; });
    var open = g.open !== false;

    var box = document.createElement("div");
    box.className = "prog" + (open ? " open" : "") + (g.id ? "" : " loose");
    var head = document.createElement("div");
    head.className = "prog-h" + (hasCurrent && !open ? " has-current" : "");
    head.innerHTML = '<span class="caret">' + (open ? "▾" : "▸") + '</span><span class="ring" style="--p:' + pct + '"></span>' +
      '<div class="txt"><div class="name"></div><div class="sub">' + all.length + " proyecto" + (all.length === 1 ? "" : "s") +
      " · " + pct + "%</div></div>" +
      (g.id ? '<button class="x add" title="Nuevo proyecto en este programa">＋</button>' +
              '<button class="x ren" title="Editar programa">✎</button><button class="x del" title="Borrar programa">×</button>' : "");
    head.querySelector(".name").textContent = g.name;
    head.addEventListener("click", function(e){
      if(e.target.closest(".add")){ newProject(g.id); return; }
      if(e.target.closest(".ren")){ renameProgram(g); return; }
      if(e.target.closest(".del")){ deleteProgram(g, all.length); return; }
      if(g.id) g.open = !open; else state.looseOpen = !open;
      save(); renderProjects();
    });
    box.appendChild(head);

    if(open){
      var inner = document.createElement("div");
      inner.className = "prog-body";
      if(!shown.length){
        inner.innerHTML = '<div class="no-projects">' + "Sin proyectos todavía." + "</div>";
      }
      shown.forEach(function(p){ inner.appendChild(projectItem(p)); });
      box.appendChild(inner);
    }
    list.appendChild(box);
  });
}

// ---------- terminados (archivo) ----------
// Los proyectos terminados (y los programas con todo terminado) salen solos del panel
// y quedan juntos al final, plegados. Restaurar un programa trae sus proyectos.
// Restaurar a mano: queda activo aunque esté completo (no se vuelve a archivar solo).
// Restaurar un proyecto trae también su programa; restaurar un programa trae sus proyectos.
function unarchive(item){
  var back = function(x){ delete x.archived; delete x.autoArchived; x.keepActive = true; };
  change(function(){
    back(item);
    if(item.tasks){
      var g = programById(progOf(item));
      if(g && g.archived) back(g);
    } else state.projects.forEach(function(p){ if(progOf(p) === item.id && p.archived) back(p); });
  });
  toast("«" + item.name + "» volvió a tus " + (item.tasks ? "proyectos" : "programas"));
}

// Archivo automático. Un proyecto con tareas y todas hechas pasa solo a Terminados
// (sin tareas, nunca); si vuelve a tener algo pendiente, vuelve solo. Un programa se
// archiva cuando todos sus proyectos están archivados. Devuelve lo recién archivado.
function autoArchive(){
  var now = Date.now(), fin = [];
  state.projects.forEach(function(p){
    var st = projStats(p), complete = st.n > 0 && st.pending === 0;
    if(!complete){
      delete p.keepActive;
      if(p.archived && p.autoArchived){ delete p.archived; delete p.autoArchived; }
      return;
    }
    if(!p.archived && !p.keepActive){ p.archived = now; p.autoArchived = true; fin.push(p); }
  });
  state.programs.forEach(function(g){
    var ps = state.projects.filter(function(p){ return progOf(p) === g.id; });
    var allDone = ps.length > 0 && ps.every(function(p){ return p.archived; });
    if(!allDone){
      delete g.keepActive;
      if(g.archived && g.autoArchived){ delete g.archived; delete g.autoArchived; }
      return;
    }
    if(!g.archived && !g.keepActive){ g.archived = now; g.autoArchived = true; fin.push(g); }
  });
  return fin;
}
function celebrate(fin){
  var prog = fin.filter(function(x){ return !x.tasks; })[0];
  var msg = prog ? "🎉 Programa «" + prog.name + "» terminado → 📦 Terminados"
    : fin.length === 1 ? "🎉 «" + fin[0].name + "» terminado → 📦 Terminados"
    : "🎉 " + fin.length + " proyectos terminados → 📦 Terminados";
  toast(msg, { label: "deshacer", fn: undo });
}
function fmtDate(ms){ var d = new Date(ms); return d.getDate() + "/" + (d.getMonth() + 1) + "/" + d.getFullYear(); }

function archivedLists(inTab){
  var progs = state.programs.filter(function(g){ return g.archived && inTab(g); })
    .sort(function(a, b){ return b.archived - a.archived; });
  var projs = state.projects.filter(function(p){
    if(!p.archived) return false;
    var g = programById(progOf(p));
    if(g && g.archived) return false;                       // va dentro de su programa archivado
    return g ? inTab(g) : activeTab() === "all";
  }).sort(function(a, b){ return b.archived - a.archived; });
  return { progs: progs, projs: projs, n: progs.length + projs.length };
}

$("showDone").addEventListener("click", function(){
  state.showArchived = !state.showArchived;
  save();
  renderProjects();
  $("projects").scrollTop = 0;
});

function renderArchive(inTab){
  var a = archivedLists(inTab), progs = a.progs, projs = a.projs;
  var box = document.createElement("div");
  box.className = "arch-box";
    var body = document.createElement("div");
    body.className = "arch-body";
    progs.forEach(function(g){
      var ps = state.projects.filter(function(p){ return progOf(p) === g.id; });
      var el = document.createElement("div");
      el.className = "arch-item prog-a";
      el.innerHTML = '<div class="txt"><div class="name"></div><div class="sub">programa · ' + ps.length + " proyecto" +
        (ps.length === 1 ? "" : "s") + " · archivado " + fmtDate(g.archived) + "</div></div>" +
        '<button class="x rest" title="Restaurar">↺</button><button class="x del" title="Borrar definitivamente">×</button>';
      el.querySelector(".name").textContent = g.name;
      el.addEventListener("click", function(e){
        if(e.target.closest(".rest")) unarchive(g);
        else if(e.target.closest(".del")) ask({ title: "¿Borrar definitivamente el programa «" + g.name + "»" +
          (ps.length ? " y sus " + ps.length + " proyecto(s) con todas sus tareas?" : "?"), ok: "borrar", danger: true }, function(){
          change(function(){
            state.programs = state.programs.filter(function(x){ return x.id !== g.id; });
            state.projects = state.projects.filter(function(p){ return p.program !== g.id; });
            if(!proj()) state.current = state.projects[0] ? state.projects[0].id : null;
          });
        });
      });
      body.appendChild(el);
      ps.forEach(function(p){ body.appendChild(archivedProject(p, true)); });
    });
    projs.forEach(function(p){ body.appendChild(archivedProject(p, false)); });
    box.appendChild(body);
  $("projects").appendChild(box);
}

function archivedProject(p, inProgram){
  var g = programById(progOf(p));
  var el = document.createElement("div");
  el.className = "arch-item" + (inProgram ? " sub-a" : "") + (p.id === state.current ? " active" : "");
  el.innerHTML = '<div class="txt"><div class="name"></div><div class="sub">' +
    (inProgram ? "proyecto" : (g ? "de " + esc(g.name) : "proyecto") + " · archivado " + fmtDate(p.archived)) + "</div></div>" +
    (inProgram ? "" : '<button class="x rest" title="Restaurar">↺</button><button class="x del" title="Borrar definitivamente">×</button>');
  el.querySelector(".name").textContent = p.name;
  el.title = "Tocá para verlo";
  el.addEventListener("click", function(e){
    if(e.target.closest(".rest")){ unarchive(p); return; }
    if(e.target.closest(".del")){
      ask({ title: "¿Borrar definitivamente el proyecto «" + p.name + "» y todas sus tareas?", ok: "borrar", danger: true }, function(){
        change(function(){
          state.projects = state.projects.filter(function(x){ return x.id !== p.id; });
          if(state.current === p.id) state.current = state.projects[0] ? state.projects[0].id : null;
        });
      });
      return;
    }
    if(state.current !== p.id){ state.current = p.id; sel = null; save(); renderAll(); }
    closeSideMobile();
  });
  return el;
}

function projectItem(p){
  var st = projStats(p), pct = st.n ? Math.round(st.done * 100 / st.n) : 0;
  var d = new Date(p.updated);
  var el = document.createElement("div");
  el.className = "proj" + (p.id === state.current ? " active" : "");
  el.innerHTML = '<span class="ring" style="--p:' + pct + '"></span><div class="txt"><div class="name"></div>' +
    '<div class="sub">' + st.pending + " por hacer · ed. " + d.toISOString().slice(0, 10) + "</div></div>" +
    '<button class="x ren" title="Editar proyecto">✎</button><button class="x del" title="Borrar proyecto">×</button>';
  el.querySelector(".name").textContent = p.name;
  el.addEventListener("click", function(e){
    if(e.target.closest(".ren")){ editProject(p); return; }
    if(e.target.closest(".del")){
      ask({ title: "¿Borrar el proyecto «" + p.name + "» y todas sus tareas?", ok: "borrar", danger: true }, function(){
        change(function(){
          state.projects = state.projects.filter(function(x){ return x.id !== p.id; });
          if(state.current === p.id) state.current = state.projects[0] ? state.projects[0].id : null;
        });
      });
      return;
    }
    if(state.current !== p.id){ state.current = p.id; sel = null; save(); renderAll(); }
    closeSideMobile();
  });
  el.addEventListener("dblclick", function(e){ if(!e.target.closest(".x")) editProject(p); });
  return el;
}

function programOptions(){
  return [{ value: "", label: "Sin programa" }].concat(state.programs.slice()
    .sort(function(a, b){ return a.name.localeCompare(b.name, "es"); })
    .map(function(g){ return { value: g.id, label: g.name }; }));
}

function newProgram(){
  var tab = activeTab();
  ask({ title: "Nuevo programa", input: "", placeholder: "Nombre del programa (ej. Mudarme)", ok: "crear",
        select: { label: "Portafolio", options: portfolioOptions(), value: tab === "all" ? "" : tab } }, function(name, port){
    change(function(){ state.programs.push({ id: uid(), name: name, open: true, portfolio: port || null }); });
  });
}
function renameProgram(g){
  ask({ title: "Editar programa", input: g.name, ok: "guardar",
        select: { label: "Portafolio", options: portfolioOptions(), value: portOf(g) || "" } }, function(name, port){
    port = port || null;
    if(name !== g.name || port !== portOf(g)) change(function(){ g.name = name; g.portfolio = port; });
  });
}

// ---------- portafolios (pestañas arriba del panel) ----------
// Cada programa pertenece a un portafolio (o a ninguno). La pestaña elegida
// filtra el panel; "Todos" muestra todo. La pestaña se recuerda en este navegador.
function portfolioById(id){
  for(var i = 0; i < state.portfolios.length; i++) if(state.portfolios[i].id === id) return state.portfolios[i];
  return null;
}
function portOf(g){ return portfolioById(g.portfolio) ? g.portfolio : null; }
function activeTab(){ return portfolioById(state.portfolioTab) ? state.portfolioTab : "all"; }
function sortedPortfolios(){ return state.portfolios.slice().sort(function(a, b){ return a.name.localeCompare(b.name, "es"); }); }
function portfolioOptions(){
  return [{ value: "", label: "Sin portafolio" }].concat(sortedPortfolios().map(function(f){ return { value: f.id, label: f.name }; }));
}

// Progreso de un conjunto de programas (todas las tareas de sus proyectos).
function progressOf(programIds){
  var n = 0, done = 0;
  state.projects.forEach(function(p){
    if(programIds.indexOf(progOf(p)) < 0) return;
    var st = projStats(p); n += st.n; done += st.done;
  });
  return n ? Math.round(done * 100 / n) : 0;
}

function renderTabs(tab){
  var box = $("tabs");
  var html = '<button type="button" class="tab' + (tab === "all" ? " on" : "") + '" data-tab="all">Todos</button>';
  sortedPortfolios().forEach(function(f){
    html += '<button type="button" class="tab' + (tab === f.id ? " on" : "") + '" data-tab="' + f.id + '">' + esc(f.name) + "</button>";
  });
  html += '<button type="button" class="tab add" data-tab="new" title="Nuevo portafolio">＋</button>';
  box.innerHTML = html;
  var info = $("tabInfo"), f = portfolioById(tab);
  info.hidden = !f;
  if(f){
    var ids = state.programs.filter(function(g){ return portOf(g) === f.id; }).map(function(g){ return g.id; });
    info.innerHTML = '<span class="ring" style="--p:' + progressOf(ids) + '"></span><span class="tab-name"></span>' +
      '<span class="tab-sub">' + ids.length + " programa" + (ids.length === 1 ? "" : "s") + " · " + progressOf(ids) + "%</span>" +
      '<button type="button" class="x" data-tab-act="ren" title="Renombrar portafolio">✎</button>' +
      '<button type="button" class="x del" data-tab-act="del" title="Borrar portafolio">×</button>';
    info.querySelector(".tab-name").textContent = f.name;
  }
}

$("tabs").addEventListener("click", function(e){
  var b = e.target.closest("[data-tab]"); if(!b) return;
  var t = b.dataset.tab;
  if(t === "new"){
    ask({ title: "Nuevo portafolio", input: "", placeholder: "Ej. Trabajo, Personal, Estudio", ok: "crear" }, function(name){
      var f = { id: uid(), name: name };
      change(function(){ state.portfolios.push(f); state.portfolioTab = f.id; });
    });
    return;
  }
  state.portfolioTab = t;
  save();
  renderProjects();
  b.scrollIntoView({ block: "nearest", inline: "nearest" });
});

$("tabInfo").addEventListener("click", function(e){
  var b = e.target.closest("[data-tab-act]"); if(!b) return;
  var f = portfolioById(activeTab()); if(!f) return;
  if(b.dataset.tabAct === "ren"){
    ask({ title: "Renombrar portafolio", input: f.name, ok: "guardar" }, function(name){
      if(name !== f.name) change(function(){ f.name = name; });
    });
  } else {
    var n = state.programs.filter(function(g){ return portOf(g) === f.id; }).length;
    ask({ title: "¿Borrar el portafolio «" + f.name + "»?" + (n ? " Sus " + n + " programa(s) y proyectos no se borran: quedan en «Todos»." : ""), ok: "borrar", danger: true }, function(){
      change(function(){
        state.portfolios = state.portfolios.filter(function(x){ return x.id !== f.id; });
        state.programs.forEach(function(g){ if(g.portfolio === f.id) g.portfolio = null; });
        state.portfolioTab = "all";
      });
    });
  }
});
function deleteProgram(g, n){
  ask({ title: "¿Borrar el programa «" + g.name + "»?" + (n ? " Sus " + n + " proyecto(s) no se borran: pasan a «Sin programa»." : ""), ok: "borrar", danger: true }, function(){
    change(function(){
      state.programs = state.programs.filter(function(x){ return x.id !== g.id; });
      state.projects.forEach(function(p){ if(p.program === g.id) p.program = null; });
    });
  });
}

// ---------- edición del título ----------
function startEdit(id, span){
  if(!span){ var c = els[id]; span = c && c.querySelector(".title"); }
  if(!span) return;
  var p = proj(), t = byId(p, id);
  editing = id;
  span.contentEditable = "true";
  span.focus();
  var r = document.createRange(); r.selectNodeContents(span);
  var s = getSelection(); s.removeAllRanges(); s.addRange(r);
  var done = false;
  function finish(ok){
    if(done) return; done = true;
    editing = null;
    var v = span.textContent.replace(/\s+/g, " ").trim();
    span.contentEditable = "false";
    if(ok && v && v !== t.title) change(function(){ t.title = v; });
    else renderCards();
  }
  span.addEventListener("keydown", function(e){
    e.stopPropagation();
    if(e.key === "Enter"){ e.preventDefault(); finish(true); }
    else if(e.key === "Escape"){ e.preventDefault(); finish(false); }
  });
  span.addEventListener("blur", function(){ finish(true); });
}

// ---------- acciones ----------
// Cambia la selección sin rehacer las cards (así el doble clic sigue funcionando).
function select(s){
  sel = s;
  multi = [];
  paintSel();
}
function paintSel(){
  Object.keys(els).forEach(function(k){ els[k].classList.toggle("selected", isSelTask(k)); });
  renderWires();
  pruneMulti();
}
// Selección de varias tareas: con una sola se comporta como la selección normal.
function setMulti(ids){
  if(ids.length === 1){ select({ task: ids[0] }); return; }
  sel = null;
  multi = ids;
  paintSel();
}
// Saca de la selección múltiple las tareas que ya no existen.
function pruneMulti(){
  var p = proj();
  if(p) multi = multi.filter(function(id){ return byId(p, id); });
}
function multiDelete(){
  var ids = multi.slice();
  change(function(p){
    p.tasks = p.tasks.filter(function(t){ return ids.indexOf(t.id) < 0; });
    p.deps = p.deps.filter(function(d){ return ids.indexOf(d.from) < 0 && ids.indexOf(d.to) < 0; });
    multi = []; sel = null;
  });
  toast(ids.length + " tareas borradas", { label: "deshacer", fn: undo });
}

function newChild(id){
  var p = proj(), parent = byId(p, id); if(!parent) return;
  var t;
  change(function(){
    var ys = dependents(p, id).map(function(k){ return byId(p, k).y; });
    var y = ys.length ? Math.max.apply(null, ys) + H + GY : parent.y;
    t = makeTask(p, parent.x + W + GX, y);
    p.deps.push({ from: id, to: t.id });
    sel = { task: t.id };
  });
  if(t){ ensureVisible(t); startEdit(t.id); }
}

function deleteSelected(){
  if(multi.length > 1){ multiDelete(); return; }
  if(!sel) return;
  if(sel.task){
    var id = sel.task;
    change(function(p){
      p.tasks = p.tasks.filter(function(t){ return t.id !== id; });
      p.deps = p.deps.filter(function(d){ return d.from !== id && d.to !== id; });
      sel = null;
    });
  } else if(sel.dep){
    var d = sel.dep;
    change(function(p){ removeDep(p, d.from, d.to); sel = null; });
  }
}

// Toque en el círculo: cambia el estado. Doble toque (o Shift+clic): pausa / saca de pausa.
// El toque simple espera un instante para saber si viene un segundo toque.
var statusTap = null;
function statusClick(id, shift){
  if(shift){ cycleStatus(id, true); return; }
  if(statusTap && statusTap.id === id){
    clearTimeout(statusTap.timer); statusTap = null;
    cycleStatus(id, true);
    return;
  }
  if(statusTap){ clearTimeout(statusTap.timer); cycleStatus(statusTap.id, false); }
  statusTap = { id: id, timer: setTimeout(function(){ statusTap = null; cycleStatus(id, false); }, 260) };
}

function cycleStatus(id, shift){
  var t = byId(proj(), id);
  setStatus(id, shift ? (t.status === "paused" ? "todo" : "paused") : NEXT[t.status]);
}

// Cambia el estado y avisa qué tareas quedaron desbloqueadas gracias a eso.
function setStatus(id, status){
  change(function(p){
    var ready = {};
    p.tasks.forEach(function(x){ if(info(p, x).unlocked) ready[x.id] = 1; });
    var t = byId(p, id);
    t.status = status;
    var i = info(p, t);
    var freed = p.tasks.filter(function(x){ return x.id !== id && !ready[x.id] && info(p, x).unlocked; });
    if(freed.length) toast("Desbloqueada" + (freed.length > 1 ? "s" : "") + ": " + freed.map(function(x){ return x.title; }).join(", "));
    else if((status === "doing" || status === "done") && i.pending) toast("Ojo: tiene " + i.pending + " prerequisito(s) sin terminar");
  });
}

function ensureVisible(t){
  var r = canvas.getBoundingClientRect(), v = view();
  var sx = t.x * v.z + v.x, sy = t.y * v.z + v.y;
  var m = 40;
  if(sx < m) v.x += m - sx;
  if(sx + W * v.z > r.width - m) v.x -= sx + W * v.z - (r.width - m);
  if(sy < m) v.y += m - sy;
  if(sy + H * v.z > r.height - 80) v.y -= sy + H * v.z - (r.height - 80);
  applyView();
}

var toastTimer;
// Aviso breve arriba. Con action ({ label, fn }) muestra un botón (por ejemplo «deshacer»).
function toast(msg, action){
  var el = $("toast");
  el.textContent = msg;
  el.classList.toggle("act", !!action);
  if(action){
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("click", function(){ el.classList.remove("show"); clearTimeout(toastTimer); action.fn(); });
    el.appendChild(b);
  }
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function(){ el.classList.remove("show"); }, action ? 6000 : 2200);
}

// ---------- puntero: mover, conectar, pan, pinch ----------
// Click derecho (o rueda apretada) y arrastrar = mover el mapa, sin menú contextual.
canvas.addEventListener("contextmenu", function(e){ if(!e.target.closest(".title[contenteditable=true]")) e.preventDefault(); });

canvas.addEventListener("pointerdown", function(e){
  var mouse = e.pointerType === "mouse";
  if(mouse && e.button !== 0 && e.button !== 1 && e.button !== 2) return;
  var p = proj(); if(!p) return;
  if(mouse && e.button !== 0){
    if(e.target.closest(".toolbar") || e.target.closest(".menu")) return;
    e.preventDefault();
    var v0 = view();
    drag = { sx: e.clientX, sy: e.clientY, moved: false, kind: "pan", vx: v0.x, vy: v0.y };
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  if(editing){ if(!e.target.closest(".title[contenteditable=true]")) document.activeElement.blur(); else return; }

  pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
  var ids = Object.keys(pointers);
  if(ids.length === 2){
    var a = pointers[ids[0]], b = pointers[ids[1]];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
    drag = null; tempWire = null; renderWires();
    return;
  }
  var t = e.target;
  if(t.closest("[data-act]") || t.closest(".toolbar") || t.closest(".menu")) return;

  var card = t.closest(".card"), port = t.closest(".port"), wire = t.closest(".wire");
  var base = { sx: e.clientX, sy: e.clientY, moved: false, before: snapshot() };

  if(port && card){
    var id = card.dataset.id;
    if(port.dataset.port === "out"){
      drag = Object.assign(base, { kind: "wire", from: id });
    } else {
      var inc = prereqs(p, id);
      if(!inc.length){ drag = moveDrag(base, id, e.shiftKey); }
      else drag = Object.assign(base, { kind: "wire", from: inc[inc.length - 1], hide: { from: inc[inc.length - 1], to: id } });
    }
  } else if(card){
    var cid = card.dataset.id;
    if(e.ctrlKey || e.metaKey){
      // Ctrl/⌘ + click: sumar o sacar de la selección múltiple.
      var cur = multi.length ? multi.slice() : (sel && sel.task ? [sel.task] : []);
      var i = cur.indexOf(cid);
      if(i >= 0) cur.splice(i, 1); else cur.push(cid);
      if(cur.length) setMulti(cur); else select(null);
      return;
    }
    if(multi.length > 1 && multi.indexOf(cid) >= 0) drag = moveDragIds(base, cid, multi);
    else {
      drag = moveDrag(base, cid, e.shiftKey);
      if(!isSelTask(cid) || multi.length) select({ task: cid });
    }
  } else if(wire){
    select({ dep: { from: wire.dataset.from, to: wire.dataset.to } });
    return;
  } else if(mouse){
    // Mantener click y arrastrar sobre el fondo = recuadro de selección.
    var r0 = canvas.getBoundingClientRect();
    drag = Object.assign(base, { kind: "box", ox: e.clientX - r0.left, oy: e.clientY - r0.top, add: e.ctrlKey || e.metaKey || e.shiftKey });
  } else {
    var v = view();
    drag = Object.assign(base, { kind: "pan", vx: v.x, vy: v.y });
  }
  canvas.setPointerCapture(e.pointerId);
});

function moveDragIds(base, id, ids){
  var p = proj();
  return Object.assign(base, {
    kind: "move", id: id,
    items: ids.map(function(k){ return byId(p, k); }).filter(Boolean).map(function(t){ return { t: t, x: t.x, y: t.y }; })
  });
}

// Tareas que toca el recuadro (en coordenadas de la pantalla).
function boxHits(d, cx, cy){
  var r = canvas.getBoundingClientRect(), v = view(), p = proj();
  var x1 = Math.min(d.ox, cx), x2 = Math.max(d.ox, cx), y1 = Math.min(d.oy, cy), y2 = Math.max(d.oy, cy);
  return p.tasks.filter(function(t){
    var tx = t.x * v.z + v.x, ty = t.y * v.z + v.y, tw = W * v.z, th = cardH(t.id) * v.z;
    return tx < x2 && tx + tw > x1 && ty < y2 && ty + th > y1;
  }).map(function(t){ return t.id; });
}

function moveDrag(base, id, subtree){
  var p = proj();
  var ids = subtree ? descendants(p, id) : [id];
  return Object.assign(base, {
    kind: "move", id: id,
    items: ids.map(function(k){ var t = byId(p, k); return { t: t, x: t.x, y: t.y }; })
  });
}

canvas.addEventListener("pointermove", function(e){
  if(pointers[e.pointerId]) pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
  if(pinch){
    var ids = Object.keys(pointers);
    if(ids.length < 2) return;
    var a = pointers[ids[0]], b = pointers[ids[1]];
    var d = Math.hypot(a.x - b.x, a.y - b.y);
    if(pinch.d) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch.d);
    pinch.d = d;
    return;
  }
  if(!drag) return;
  var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
  if(!drag.moved){
    if(Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if(drag.kind === "pan") canvas.classList.add("panning");
    if(drag.kind === "move") drag.items.forEach(function(it){ var c = els[it.t.id]; if(c) c.classList.add("dragging"); });
  }
  var v = view();
  if(drag.kind === "box"){
    var r = canvas.getBoundingClientRect(), cx = e.clientX - r.left, cy = e.clientY - r.top, bx = $("selBox");
    bx.hidden = false;
    bx.style.left = Math.min(drag.ox, cx) + "px"; bx.style.top = Math.min(drag.oy, cy) + "px";
    bx.style.width = Math.abs(cx - drag.ox) + "px"; bx.style.height = Math.abs(cy - drag.oy) + "px";
    var hits = boxHits(drag, cx, cy), base0 = drag.add ? (drag.prev || (drag.prev = multi.length ? multi.slice() : (sel && sel.task ? [sel.task] : []))) : [];
    Object.keys(els).forEach(function(k){ els[k].classList.toggle("selected", hits.indexOf(k) >= 0 || base0.indexOf(k) >= 0); });
    return;
  }
  if(drag.kind === "pan"){
    v.x = drag.vx + dx; v.y = drag.vy + dy;
    applyView();
  } else if(drag.kind === "move"){
    drag.items.forEach(function(it){
      it.t.x = snap(it.x + dx / v.z);
      it.t.y = snap(it.y + dy / v.z);
      var c = els[it.t.id];
      if(c){ c.style.left = it.t.x + "px"; c.style.top = it.t.y + "px"; }
    });
    renderWires();
  } else if(drag.kind === "wire"){
    var a2 = byId(proj(), drag.from), w = toWorld(e.clientX, e.clientY);
    var target = dropTarget(e, drag.from);
    if(target){ var tt = byId(proj(), target); w = { x: tt.x, y: tt.y + cardH(tt.id) / 2 }; }
    tempWire = wirePath(a2.x + W, a2.y + cardH(a2.id) / 2, w.x, w.y);
    Object.keys(els).forEach(function(k){ els[k].classList.toggle("drop", k === target); });
    renderWires();
  }
});

function dropTarget(e, from){
  var el = document.elementFromPoint(e.clientX, e.clientY);
  var c = el && el.closest(".card");
  return c && c.dataset.id !== from ? c.dataset.id : null;
}

function endPointer(e){
  delete pointers[e.pointerId];
  if(pinch){ if(Object.keys(pointers).length < 2){ pinch = null; save(); } return; }
  if(!drag) return;
  var d = drag, p = proj();
  drag = null;
  canvas.classList.remove("panning");
  if(e.type === "pointercancel"){ tempWire = null; renderAll(); return; }

  if(d.kind === "box"){
    $("selBox").hidden = true;
    if(!d.moved){ if(sel || multi.length) select(null); return; }
    var r = canvas.getBoundingClientRect(), ids = boxHits(d, e.clientX - r.left, e.clientY - r.top);
    if(d.add) (d.prev || []).forEach(function(id){ if(ids.indexOf(id) < 0) ids.push(id); });
    if(ids.length) setMulti(ids); else select(null);
  } else if(d.kind === "pan"){
    if(d.moved) save(); else if(sel || multi.length) select(null);
  } else if(d.kind === "move"){
    if(d.moved){ pushHist(d.before); p.updated = Date.now(); save(); renderAll(); }
  } else if(d.kind === "wire"){
    tempWire = null;
    var target = d.moved ? dropTarget(e, d.from) : null;
    if(d.hide){
      if(!d.moved || target === d.hide.to){ renderAll(); return; }
      pushHist(d.before);
      removeDep(p, d.hide.from, d.hide.to);
      if(target){ if(!addDep(p, d.from, target)) p.deps.push(d.hide); }
      else toast("Dependencia quitada");
      p.updated = Date.now(); save(); renderAll();
    } else if(target){
      change(function(){ return addDep(p, d.from, target); });
      renderAll();
    } else if(d.moved){
      var w = toWorld(e.clientX, e.clientY), t;
      change(function(){
        t = makeTask(p, w.x, w.y - H / 2);
        p.deps.push({ from: d.from, to: t.id });
        sel = { task: t.id };
      });
      startEdit(t.id);
    } else renderAll();
  }
}
canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);

// Botones dentro de las cards (estado, renombrar, hija, borrar).
canvas.addEventListener("click", function(e){
  var b = e.target.closest("[data-act]"); if(!b) return;
  var id = b.closest(".card").dataset.id;
  var act = b.dataset.act;
  if(act === "status") statusClick(id, e.shiftKey);
  else if(act === "edit"){ select({ task: id }); startEdit(id); }
  else if(act === "child") newChild(id);
  else if(act === "sun") tdSunMenu(proj(), id, b);
  else if(act === "notes") openNotes(id);
  else if(act === "del"){ sel = { task: id }; deleteSelected(); }
});

canvas.addEventListener("dblclick", function(e){
  var p = proj(); if(!p) return;
  // Con pointer capture el evento llega al lienzo: buscamos qué hay bajo el puntero.
  var el = document.elementFromPoint(e.clientX, e.clientY) || e.target;
  if(el.closest("[data-act]") || el.closest(".toolbar") || el.closest(".port") || el.closest(".menu")) return;
  var card = el.closest(".card");
  if(card){ startEdit(card.dataset.id); return; }
  if(el.closest(".wire")) return;
  var w = toWorld(e.clientX, e.clientY), t;
  change(function(){ t = makeTask(p, w.x - W / 2, w.y - H / 2); sel = { task: t.id }; });
  startEdit(t.id);
});

canvas.addEventListener("wheel", function(e){
  e.preventDefault();
  if(!proj()) return;
  var f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
  zoomAt(e.clientX, e.clientY, f);
}, { passive: false });

// ---------- teclado ----------
document.addEventListener("keydown", function(e){
  if(state.mode === "aprender") return;   // Aprender tiene sus propios atajos
  var tg = e.target;
  if(!$("ask").hidden || !$("notesDlg").hidden || !$("rtSheet").hidden || !$("avSheet").hidden || !$("ntSheet").hidden || !$("glSheet").hidden) return;
  if(editing || tg.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(tg.tagName)) return;
  var mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if(mod && k === "z" && !e.shiftKey){ e.preventDefault(); undo(); }
  else if(mod && (k === "y" || (k === "z" && e.shiftKey))){ e.preventDefault(); redo(); }
  else if(mod || state.mode !== "map") return;
  else if(k === "delete" || k === "backspace"){ e.preventDefault(); deleteSelected(); }
  else if((k === "enter" || k === "f2") && sel && sel.task){ e.preventDefault(); startEdit(sel.task); }
  else if(k === "tab" && sel && sel.task){ e.preventDefault(); newChild(sel.task); }
  else if(k === " " && sel && sel.task){ e.preventDefault(); cycleStatus(sel.task, e.shiftKey); }
  else if(k === "escape"){ select(null); }
});

// ---------- exportar / importar (programas y proyectos) ----------
// Igual que en Aprender: exportar descarga un JSON (o lo muestra para copiar si la página
// está dentro de otra, como una vista previa); importar suma lo del archivo y reemplaza
// lo que ya existe con el mismo id.
function exportJSON(){
  closeSideMobile();
  var json = JSON.stringify({ app: "planes", version: 1, portfolios: state.portfolios, programs: state.programs, projects: state.projects }, null, 2);
  var canDownload = true;
  try { if(window.self !== window.top) canDownload = !!window.top.location.href; } catch(e){ canDownload = false; }
  if(canDownload){
    var url = URL.createObjectURL(new Blob([json], { type: "application/json" })), a = document.createElement("a");
    a.href = url; a.download = "planes-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
    toast("JSON exportado");
    return;
  }
  ask({ title: "Exportar", text: "Copiá este texto y guardalo en un archivo .json.", area: json, ok: "copiar", cancel: "cerrar" }, function(){
    if(navigator.clipboard) navigator.clipboard.writeText(json).then(function(){ toast("Copiado"); }, function(){ toast("Seleccioná el texto y copialo a mano"); });
    else toast("Seleccioná el texto y copialo a mano");
  });
}
$("exportBtn").addEventListener("click", exportJSON);
$("importBtn").addEventListener("click", function(){ closeSideMobile(); $("planesFile").click(); });
$("planesFile").addEventListener("change", function(e){
  var f = e.target.files[0]; e.target.value = "";
  if(!f) return;
  f.text().then(function(txt){
    var data;
    try { data = JSON.parse(txt); if(!data || !Array.isArray(data.projects)) throw 0; }
    catch(err){ toast("Ese archivo no es un JSON de Planes"); return; }
    var isObj = function(o){ return o && typeof o === "object" && o.id; };
    var projs = data.projects.filter(function(p){ return isObj(p) && Array.isArray(p.tasks); });
    var progs = (Array.isArray(data.programs) ? data.programs : []).filter(isObj);
    var ports = (Array.isArray(data.portfolios) ? data.portfolios : []).filter(isObj);
    if(!projs.length && !progs.length){ toast("El archivo no trae proyectos"); return; }
    var n = projs.length;
    ask({ title: "Importar " + n + " proyecto" + (n === 1 ? "" : "s") + (progs.length ? " y " + progs.length + " programa" + (progs.length === 1 ? "" : "s") : ""),
          text: "Se suman a los que tenés. Si alguno ya existe, se reemplaza por el del archivo.", ok: "importar" }, function(){
      var merge = function(list, add){
        var ids = {}; add.forEach(function(x){ ids[x.id] = 1; });
        return list.filter(function(x){ return !ids[x.id]; }).concat(add);
      };
      change(function(){
        state.portfolios = merge(state.portfolios, ports);
        state.programs = merge(state.programs, progs);
        state.projects = merge(state.projects, projs);
        normalizeData();
        if(projs[0]) state.current = projs[0].id;
        sel = null; multi = [];
      });
      toast("Importado" + (n === 1 ? ": " + projs[0].name : "s " + n + " proyectos"));
    });
  });
});

function esc(s){ return String(s).replace(/[&<>"']/g, function(c){ return "&#" + c.charCodeAt(0) + ";"; }); }

$("modeSeg").addEventListener("click", function(e){
  var b = e.target.closest("[data-mode]"); if(!b) return;
  var m = b.dataset.mode;
  if(m === state.mode) return;
  state.mode = m;
  save();
  renderAll();
});

// ---------- aprender ----------
// La app de /aprender/ se carga en un marco la primera vez que se abre la vista.
// Habilidades en diagramas (planes/aprender.js). Sus datos van en state.aprender y se guardan con todo lo demás.
function aprData(d){
  var A = window.PlanesAprender;
  if(!A) return d || { skills: [], current: null };
  return A.normalize(d) || A.initialData();
}
function renderAprender(){
  var on = state.mode === "aprender", A = window.PlanesAprender;
  $("aprender").hidden = !on;
  if(on && A){
    A.mount($("aprender"), {
      state: function(){ return state.aprender; },
      save: save,
      visible: function(){ return state.mode === "aprender"; }
    });
    A.show();
  }
  // Aprender trae su propia ayuda: en el celular no mostrar dos «?».
  var hb = document.querySelector(".topbar .help-btn"); if(hb) hb.style.display = on ? "none" : "";
}

// ---------- panel lateral ----------
function newProject(program){
  closeSideMobile();
  var cur = proj();
  if(typeof program !== "string") program = cur ? progOf(cur) : null;
  ask({ title: "Nuevo proyecto", input: "", placeholder: "Nombre del proyecto", ok: "crear",
        select: { label: "Programa", options: programOptions(), value: program || "" } }, function(name, prog){
    change(function(){
      var p = newProjectObj(name, prog || null);
      state.projects.push(p);
      state.current = p.id;
      sel = null;
    });
  });
}

function editProject(p){
  ask({ title: "Editar proyecto", input: p.name, ok: "guardar",
        select: { label: "Programa", options: programOptions(), value: progOf(p) || "" } }, function(name, prog){
    prog = prog || null;
    if(name !== p.name || prog !== progOf(p)) change(function(){
      p.name = name; p.program = prog;
      var g = programById(prog); if(g) g.open = true;
    });
  });
}

// Ventana propia para pedir un texto o confirmar. Reemplaza a prompt()/confirm(),
// que muchos celulares y vistas previas bloquean.
function ask(o, onOk){
  var box = $("ask"), input = $("askInput");
  $("askTitle").textContent = o.title;
  input.hidden = o.input === undefined;
  input.value = o.input || "";
  input.placeholder = o.placeholder || "";
  var selWrap = $("askSelWrap"), selEl = $("askSelect");
  selWrap.hidden = !o.select;
  if(o.select){
    $("askSelLabel").textContent = o.select.label;
    selEl.innerHTML = o.select.options.map(function(x){ return '<option value="' + esc(x.value) + '">' + esc(x.label) + "</option>"; }).join("");
    selEl.value = o.select.value;
  }
  $("askText").hidden = !o.text;
  $("askText").textContent = o.text || "";
  $("askArea").hidden = o.area === undefined;
  $("askArea").value = o.area || "";
  $("askCancel").textContent = o.cancel || "cancelar";
  $("askOk").textContent = o.ok || "aceptar";
  $("askOk").classList.toggle("danger", !!o.danger);
  box.hidden = false;
  setTimeout(function(){ if(input.hidden) $("askOk").focus(); else { input.focus(); input.select(); } }, 30);
  function close(){ box.hidden = true; $("askOk").onclick = $("askCancel").onclick = box.onclick = box.onkeydown = null; }
  function accept(){
    var v = input.value.replace(/\s+/g, " ").trim();
    if(!input.hidden && !v){ input.focus(); return; }
    close();
    onOk(v, o.select ? selEl.value : undefined);
  }
  // Sin <form> submit: en vistas previas "sandbox" los formularios no se envían.
  $("askOk").onclick = accept;
  $("askCancel").onclick = close;
  box.onclick = function(e){ if(e.target === box) close(); };
  box.onkeydown = function(e){
    if(e.key === "Escape"){ e.preventDefault(); close(); }
    else if(e.key === "Enter" && e.target === input){ e.preventDefault(); accept(); }
  };
}
$("newProject").addEventListener("click", function(){ newProject(); });
$("newProgram").addEventListener("click", newProgram);

Array.prototype.forEach.call(document.querySelectorAll("[data-help]"), function(b){
  b.addEventListener("click", function(){ closeSideMobile(); $("helpDlg").showModal(); });
});
$("helpClose").addEventListener("click", function(){ $("helpDlg").close(); });
// Clic en el fondo oscuro (fuera del recuadro) = cerrar.
$("helpDlg").addEventListener("click", function(e){
  var r = e.currentTarget.getBoundingClientRect();
  if(e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.currentTarget.close();
});

$("newTask").addEventListener("click", function(){
  var p = proj(); if(!p) return;
  if(state.mode === "routines"){ closeSideMobile(); rtOpen(null); return; }
  if(state.mode === "today"){ closeSideMobile(); $("tdNew").focus(); return; }
  if(state.mode === "notes"){ closeSideMobile(); ntEditOpen(null); return; }
  if(state.mode === "people"){ closeSideMobile(); peEditOpen(null); return; }
  if(state.mode === "goals"){ closeSideMobile(); glEditOpen(null); return; }
  var r = canvas.getBoundingClientRect();
  var c = toWorld(r.left + r.width / 2, r.top + r.height / 2), t;
  change(function(){ t = makeTask(p, c.x - W / 2, c.y - H / 2); sel = { task: t.id }; });
  closeSideMobile();
  startEdit(t.id);
});

$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);
$("highlight").addEventListener("change", function(e){ state.highlight = e.target.checked; save(); renderAll(); });

$("fit").addEventListener("click", fit);

function closeSideMobile(){ $("side").classList.remove("open"); }
function isMobile(){ return matchMedia("(max-width: 800px)").matches; }
// En el celular ☰ abre el panel en pantalla completa; en la compu lo pliega o despliega.
function applySide(){ document.querySelector(".layout").classList.toggle("side-collapsed", !!state.sideCollapsed); }
$("openSide").addEventListener("click", function(){
  if(isMobile()){ $("side").classList.add("open"); return; }
  state.sideCollapsed = !state.sideCollapsed;
  applySide();
  save();
});
applySide();

// ---------- notas de las tareas ----------
// Las mismas notas con formato que usan Aprender y la vista Notas (planes/notas.js).
// La tarea muestra un puntito (lleno si tiene notas) y, si las notas tienen tareas, cuántas van tildadas.
function noteDot(t){ return PlanesNotes.dot(t.notes); }
function openNotes(id){
  var p = proj(), t = p && byId(p, id); if(!t) return;
  PlanesNotes.open({ title: t.title, text: t.notes || "", at: t.notesAt, save: function(v){
    change(function(){ if(v){ t.notes = v; t.notesAt = Date.now(); } else { delete t.notes; delete t.notesAt; } });
  } });
}
$("closeSide").addEventListener("click", closeSideMobile);

window.addEventListener("storage", function(e){
  if(e.key !== storeKey) return;
  var s = readStore(storeKey); if(!s) return;
  applyData(s);
});

// ---------- rutinas (checklist diario) ----------
// state.routines: [{ id, name, days: [0..6] (0 = lunes), slot, time }]
// state.routineDone: { "AAAA-MM-DD": { idRutina: true | "x" } }: true = hecha, "x" = marcada como no hecha (✗).
// Se guardan en la cuenta con lo demás.
var RT_DAYS = ["L", "M", "X", "J", "V", "S", "D"];
var RT_DAY_NAMES = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];
var RT_MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
var RT_SLOTS = [
  { id: "manana", name: "☀ Mañana" },
  { id: "tarde", name: "◐ Tarde" },
  { id: "noche", name: "☾ Noche" },
  { id: "libre", name: "· Cualquier momento" }
];
function rtToday(){ var t = new Date(); t.setHours(0, 0, 0, 0); return t; }
function rtKey(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function rtDow(d){ return (d.getDay() + 6) % 7; }
function rtAdd(d, n){ var x = new Date(d); x.setDate(x.getDate() + n); return x; }
function rtParse(k){ var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
var rtCur = rtToday();

// Cambio con deshacer y sincronización (sin tocar la fecha de edición de los proyectos).
function rtChange(fn){ var before = snapshot(); fn(); pushHist(before); tdStamp(); save(); renderAll(); }

// ¿La rutina toca ese día? Semanal: r.days (0 = lunes). Mensual: r.monthDays (1–31); si el mes
// no tiene ese día (ej. 31 en noviembre), toca el último día del mes.
function rtOnDay(r, d){
  // «1.er miércoles», «último viernes»…: r.nth = { n: [1..4 o -1 = último], d: [0..6] }.
  if(r.nth){
    if(r.nth.d.indexOf(rtDow(d)) < 0) return false;
    var dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), k = Math.ceil(d.getDate() / 7);
    return r.nth.n.indexOf(k) >= 0 || (r.nth.n.indexOf(-1) >= 0 && d.getDate() + 7 > dim);
  }
  if(r.monthDays && r.monthDays.length){
    var last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), n = d.getDate();
    return r.monthDays.some(function(m){ return Math.min(m, last) === n; });
  }
  return r.days.indexOf(rtDow(d)) >= 0;
}
var RT_NTH = { 1: "1.er", 2: "2.º", 3: "3.er", 4: "4.º", "-1": "último" };
function rtJoin(xs){ return xs.length > 1 ? xs.slice(0, -1).join(", ") + " y " + xs[xs.length - 1] : xs[0]; }
function rtWhenText(r){
  if(r.nth){
    var ns = r.nth.n.slice().sort(function(a, b){ return (a < 0 ? 9 : a) - (b < 0 ? 9 : b); }).map(function(x){ return RT_NTH[x]; });
    var ds = r.nth.d.slice().sort().map(function(x){ return RT_DAY_NAMES[x]; });
    return rtJoin(ns) + " " + rtJoin(ds) + " de cada mes";
  }
  if(!r.monthDays || !r.monthDays.length) return "";
  var ds = r.monthDays.slice().sort(function(a, b){ return a - b; });
  return (ds.length > 1 ? "días " + ds.slice(0, -1).join(", ") + " y " + ds[ds.length - 1] : "día " + ds[0]) + " de cada mes";
}

// «Si no la hago, pasa al día siguiente» (r.carry): mientras no se marque, la rutina sigue apareciendo
// los días siguientes hasta que se haga o hasta que le vuelva a tocar. Solo hasta hoy (no en días futuros).
var RT_CARRY_MAX = 62;
// Último día programado antes de d (desde que se creó), o null.
function rtPrevSched(r, d){
  for(var i = 1; i <= RT_CARRY_MAX; i++){
    var x = rtAdd(d, -i);
    if(r.created && rtKey(x) < r.created) return null;
    if(rtOnDay(r, x)) return x;
  }
  return null;
}
// Si la rutina llega arrastrada a d, devuelve el día del que viene (sin hacer desde entonces); si no, null.
function rtWeekKey(d){ return rtKey(rtAdd(d, -rtDow(d))); }   // lunes de esa semana
function rtCarryFrom(r, d){
  if(!r.carry || d > rtToday() || rtOnDay(r, d)) return null;
  var s = rtPrevSched(r, d); if(!s) return null;
  if(r.carryWeek && rtWeekKey(s) !== rtWeekKey(d)) return null;   // «no pasa de semana»: el domingo se corta
  for(var x = s; x < d; x = rtAdd(x, 1)) if(rtIsDone(x, r) || rtIsMiss(x, r)) return null;   // hecha o marcada ✗: no sigue
  return s;
}
// Para rachas: el día programado s cuenta como cumplido si se hizo ese día o, si pasa al día siguiente,
// si se hizo más tarde antes de que le volviera a tocar.
function rtCovered(r, s){
  if(rtIsDone(s, r)) return true;
  if(!r.carry) return false;
  var t = rtToday();
  for(var i = 1; i <= RT_CARRY_MAX; i++){
    var x = rtAdd(s, i);
    if(x > t || rtOnDay(r, x) || rtIsMiss(x, r)) return false;
    if(r.carryWeek && rtWeekKey(x) !== rtWeekKey(s)) return false;
    if(rtIsDone(x, r)) return true;
  }
  return false;
}
// Texto de de dónde viene: «↪ de ayer», «↪ del lunes 14».
function rtCarryText(s){
  var t = rtToday();
  var dd = Math.round((t - s) / 86400000);
  return "↪ " + (rtKey(s) === rtKey(rtAdd(rtCur, -1)) && rtKey(rtCur) === rtKey(t) ? "de ayer" : "del " + RT_DAY_NAMES[rtDow(s)] + " " + s.getDate()) +
    (dd >= 2 && rtKey(rtCur) === rtKey(t) ? " · " + dd + " días" : "");
}

// Rutinas que tocan ese día (cada una cuenta desde el día en que se creó), más las que vienen arrastradas.
function rtFor(d){
  var k = rtKey(d);
  // Primero las ordenadas arrastrando (r.ordered, en el orden de state.routines); las demás, por hora y nombre.
  return state.routines.filter(function(r){ return (rtOnDay(r, d) || rtCarryFrom(r, d)) && (!r.created || r.created <= k) && rtInGroup(r); }).sort(function(a, b){
    if(!!a.ordered !== !!b.ordered) return a.ordered ? -1 : 1;
    if(a.ordered) return state.routines.indexOf(a) - state.routines.indexOf(b);
    var ta = a.time || "99", tb = b.time || "99";
    return ta < tb ? -1 : ta > tb ? 1 : a.name.localeCompare(b.name, "es");
  });
}
function rtIsDone(d, r){ var m = state.routineDone[rtKey(d)]; return !!(m && m[r.id] === true); }
function rtIsMiss(d, r){ var m = state.routineDone[rtKey(d)]; return !!(m && m[r.id] === "x"); }
function rtProgress(d){
  var rs = rtFor(d); if(!rs.length) return null;
  return Math.round(rs.filter(function(r){ return rtIsDone(d, r); }).length * 100 / rs.length);
}
// Racha: días programados seguidos cumplidos hasta hoy (hoy sin marcar todavía no la corta).
function rtStreak(r){
  var t = rtToday(), d = t, n = 0;
  // Si viene arrastrada a hoy, ese día pendiente todavía no corta la racha.
  var pend = rtCarryFrom(r, t), pk = pend ? rtKey(pend) : "";
  for(var i = 0; i < 400; i++, d = rtAdd(d, -1)){
    if(r.created && rtKey(d) < r.created) break;
    if(!rtOnDay(r, d)) continue;
    if(rtCovered(r, d)) n++;
    else if((rtKey(d) !== rtKey(t) || rtIsMiss(d, r)) && rtKey(d) !== pk) break;
  }
  return n;
}
// Mejor racha de la historia (récord): recorre desde que se creó (o desde la primera marca) hasta hoy.
function rtBest(r){
  var t = rtToday(), tk = rtKey(t), from = r.created;
  if(!from) Object.keys(state.routineDone).forEach(function(k){ if(state.routineDone[k][r.id] === true && (!from || k < from)) from = k; });
  if(!from) return 0;
  var d = rtParse(from), lim = rtAdd(t, -800), run = 0, best = 0;
  var pend = rtCarryFrom(r, t), pk = pend ? rtKey(pend) : "";
  if(d < lim) d = lim;
  for(; d <= t; d = rtAdd(d, 1)){
    if(!rtOnDay(r, d)) continue;
    if(rtCovered(r, d)){ run++; if(run > best) best = run; }
    else if(rtKey(d) !== tk && rtKey(d) !== pk) run = 0;
  }
  return best;
}
// Racha actual y récord, para mostrar en la rutina: «🔥 5 seguidos · récord 12», «🏆 12 ¡récord!», «a 2 del récord».
function rtStreakHtml(r, short){
  var st = rtStreak(r), best = rtBest(r);
  if(st < 1 && best < 2) return "";
  if(st >= 2 && st >= best) return '<span class="rt-streak rec">🏆 ' + st + (short ? "" : " seguidos") + " · ¡récord!</span>";
  var h = st >= 1 ? '<span class="rt-streak">🔥 ' + st + (short ? "" : st === 1 ? " seguido" : " seguidos") + "</span>" : "";
  if(best >= 2){
    var falta = best - st + 1;   // para superarlo
    h += '<span class="rt-best">récord ' + best + (st >= 1 && falta <= 3 ? " · ¡a " + falta + " de superarlo!" : "") + "</span>";
  }
  return h;
}
// Color del día en el mes: más verde = más completo.
function rtHeat(p){
  if(!p) return "";
  if(p === 100) return "background: rgba(63, 185, 80, .78); border-color: rgba(63, 185, 80, .9); color: #fff;";
  return "background: rgba(63, 185, 80, " + (0.12 + 0.45 * p / 100).toFixed(2) + ");";
}

// Grupos de rutinas (ej. «Personal», «Local»): state.rtGroups = [{ id, name }] y cada rutina guarda el suyo en r.group.
// El primero tiene un id fijo («principal»), así dos dispositivos no crean cada uno el suyo.
var RT_MAIN = "principal";
function rtGroupById(id){
  for(var i = 0; i < state.rtGroups.length; i++) if(state.rtGroups[i].id === id) return state.rtGroups[i];
  return null;
}
function rtGroupCur(){ return rtGroupById(state.rtGroup) ? state.rtGroup : state.rtGroups[0].id; }
function rtInGroup(r){ return (r.group || RT_MAIN) === rtGroupCur(); }
function renderRtGroups(){
  var cur = rtGroupCur();
  var h = state.rtGroups.map(function(g){ return '<option value="' + esc(g.id) + '">' + esc(g.name) + "</option>"; }).join("");
  h += '<option value="+all">☰ Todas las rutinas</option>';
  h += '<option disabled>──────────</option><option value="+new">＋ Nuevas rutinas…</option>';
  if(!state.rtAll) h += '<option value="+edit">✎ Renombrar…</option>';
  if(!state.rtAll && state.rtGroups.length > 1) h += '<option value="+del">🗑 Borrar estas rutinas…</option>';
  $("rtGroupSel").innerHTML = h;
  $("rtGroupSel").value = state.rtAll ? "+all" : cur;
}
$("rtGroupSel").addEventListener("change", function(){
  var v = this.value, cur = rtGroupCur(), g = rtGroupById(cur);
  this.value = state.rtAll ? "+all" : cur;   // las opciones especiales no quedan elegidas
  if(v === "+all"){ state.rtAll = true; save(); renderRoutines(); $("routines").scrollTop = 0; return; }
  if(v === "+new"){
    ask({ title: "Nuevas rutinas", input: "", placeholder: "Ej.: Local, Trabajo, Casa…", ok: "crear" }, function(name){
      var id = uid();
      rtChange(function(){ state.rtGroups.push({ id: id, name: name }); });
      state.rtGroup = id; state.rtAll = false; save(); renderRoutines();
    });
  } else if(v === "+edit"){
    ask({ title: "Nombre de estas rutinas", input: g.name, ok: "guardar" }, function(name){
      if(name !== g.name) rtChange(function(){ g.name = name; });
    });
  } else if(v === "+del"){
    var rest = state.rtGroups.filter(function(x){ return x !== g; }), to = rest[0];
    var n = state.routines.filter(function(r){ return (r.group || RT_MAIN) === cur; }).length;
    ask({ title: "¿Borrar «" + g.name + "»?", text: n ? "Sus " + n + " rutina(s) pasan a «" + to.name + "», con sus días marcados." : "", ok: "borrar", danger: true }, function(){
      rtChange(function(){
        state.routines.forEach(function(r){ if((r.group || RT_MAIN) === cur) r.group = to.id; });
        state.rtGroups = rest;
      });
      state.rtGroup = to.id; save(); renderRoutines();
    });
  } else if(rtGroupById(v)){ state.rtGroup = v; state.rtAll = false; save(); renderRoutines(); }
});

// ⇄ de una rutina: la pasa a otro grupo (categoría). Con un solo grupo, se crea el nuevo ahí mismo.
function rtMoveGroup(id){
  var r = state.routines.filter(function(x){ return x.id === id; })[0]; if(!r) return;
  var cur = r.group || RT_MAIN, others = state.rtGroups.filter(function(g){ return g.id !== cur; });
  var done = function(to){ toast("«" + r.name + "» pasó a «" + rtGroupById(to).name + "»", { label: "deshacer", fn: undo }); };
  if(!others.length){
    ask({ title: "Pasar «" + r.name + "» a otras rutinas", input: "", placeholder: "Nombre (ej.: Local, Trabajo)", ok: "crear y pasar" }, function(name){
      var nid = uid();
      rtChange(function(){ state.rtGroups.push({ id: nid, name: name }); r.group = nid; });
      done(nid);
    });
    return;
  }
  ask({ title: "Pasar «" + r.name + "» a…", select: { label: "Rutinas", value: others[0].id,
    options: others.map(function(g){ return { value: g.id, label: g.name }; }) }, ok: "pasar" }, function(v, to){
    rtChange(function(){ r.group = to; });
    done(to);
  });
}

// ---------- todas las rutinas (opción del desplegable de Rutinas) ----------
// Todas, de todas las categorías y sin importar el día, con cuándo tocan y un buscador.
function rtSchedText(r){
  if(r.nth || r.monthDays) return rtWhenText(r);
  var ds = r.days.slice().sort();
  if(ds.length === 7) return "todos los días";
  if(ds.join() === "0,1,2,3,4") return "lun a vie";
  if(ds.join() === "5,6") return "fin de semana";
  return ds.map(function(x){ return RT_DAY_NAMES[x].slice(0, 3); }).join(", ");
}
function renderRtAll(){
  var q = tdFold($("rtAllQ").value.trim()), words = q ? q.split(/\s+/) : [];
  var html = "", total = 0;
  // 🔥 Rachas: las rutinas con racha o récord, de la racha más larga a la más corta, con cuánto falta para el récord.
  if(!words.length){
    var rk = state.routines.map(function(r){ return { r: r, st: rtStreak(r), best: rtBest(r) }; })
      .filter(function(x){ return x.st >= 1 || x.best >= 2; })
      .sort(function(a, b){ return b.st - a.st || b.best - a.best; });
    if(rk.length){
      html += '<div class="rt-sec rk"><div class="rt-sec-h">🔥 Rachas</div>' + rk.map(function(x){
        var pct = x.best ? Math.min(100, Math.round(x.st * 100 / x.best)) : 100, rec = x.st >= 2 && x.st >= x.best;
        return '<div class="rk-row' + (rec ? " rec" : "") + '"><div class="rk-top"><span class="rk-name">' + esc(x.r.name) + "</span>" +
          '<span class="rk-n">' + (rec ? "🏆 " : "🔥 ") + x.st + '</span><span class="rk-b">récord ' + Math.max(x.best, x.st) + "</span></div>" +
          '<div class="rk-bar"><i style="width:' + pct + '%"></i></div></div>';
      }).join("") + "</div>";
    }
  }
  state.rtGroups.forEach(function(g){
    var rs = state.routines.filter(function(r){
      return (r.group || RT_MAIN) === g.id && words.every(function(w){ return tdFold(r.name).indexOf(w) >= 0; });
    });
    if(!rs.length) return;
    total += rs.length;
    html += '<div class="rt-sec"><div class="rt-sec-h">' + esc(g.name) + " <span>" + rs.length + "</span></div>" + rs.map(function(r){
      var sl = RT_SLOTS.filter(function(x){ return x.id === (r.slot || "libre"); })[0];
      return '<div class="rt-item rta-item" data-id="' + r.id + '"><div class="rt-main"><div class="rt-name">' + esc(r.name) + "</div>" +
        '<div class="rt-meta"><span>' + rtSchedText(r) + "</span><span>" + sl.name + "</span>" + (r.time ? "<span>" + r.time + "</span>" : "") +
        (r.carry ? '<span class="rt-late" title="Si no la hacés, pasa al día siguiente">↪ pasa' + (r.carryWeek ? " (en la semana)" : "") + "</span>" : "") +
        rtStreakHtml(r, true) + "</div></div>" +
        rtNoteBtns(r) +
        '<button type="button" class="rt-edit" data-mvgroup="' + r.id + '" title="Pasar a otras rutinas" aria-label="Pasar a otras rutinas">⇄</button>' +
        '<button type="button" class="rt-edit" data-edit="' + r.id + '" aria-label="Editar rutina">✎</button></div>';
    }).join("") + "</div>";
  });
  $("rtAllCount").textContent = total ? total + (total === 1 ? " rutina" : " rutinas") : "";
  $("rtList").innerHTML = html || '<div class="rt-empty">' + (words.length ? "No hay rutinas que coincidan." : "Todavía no tenés rutinas.") + "</div>";
}
$("rtAllQ").addEventListener("input", renderRtAll);

// Notas de una rutina (el mismo puntito que en las tareas). Si las notas tienen un link, 🔗 lo abre directo.
function rtNoteBtns(r){
  var m = (r.notes || "").match(/https?:\/\/[^\s<)\]]+/);
  return (m ? '<a class="rt-link" href="' + esc(m[0]) + '" target="_blank" rel="noopener" title="Abrir ' + esc(m[0]) + '">🔗</a>' : "") +
    '<span class="rt-dot">' + PlanesNotes.dot(r.notes, 'data-rtnote="' + r.id + '"') + "</span>";
}
function rtOpenNotes(id){
  var r = state.routines.filter(function(x){ return x.id === id; })[0]; if(!r) return;
  PlanesNotes.open({ title: r.name, text: r.notes || "", at: r.notesAt, save: function(v){
    rtChange(function(){ if(v){ r.notes = v; r.notesAt = Date.now(); } else { delete r.notes; delete r.notesAt; } });
  } });
}

function renderRoutines(){
  var box = $("routines");
  box.hidden = state.mode !== "routines";
  if(box.hidden) return;
  renderRtGroups();
  var all = !!state.rtAll;
  box.classList.toggle("rt-all", all);
  $("rtAllBar").hidden = !all;
  if(all){ renderRtAll(); return; }
  var t = rtToday(), cur = rtCur, view = state.rtView === "month" ? "month" : "week";
  var isFuture = cur > t;
  var rel = rtKey(cur) === rtKey(t) ? "Hoy" : rtKey(cur) === rtKey(rtAdd(t, -1)) ? "Ayer" :
    rtKey(cur) === rtKey(rtAdd(t, 1)) ? "Mañana" : "";
  $("rtLabel").innerHTML = view === "month"
    ? RT_MONTHS[cur.getMonth()] + " " + cur.getFullYear() + "<small>" + (rel ? rel + " · " : "") + RT_DAY_NAMES[rtDow(cur)] + " " + cur.getDate() + "</small>"
    : (rel || RT_DAY_NAMES[rtDow(cur)]) + "<small>" + RT_DAY_NAMES[rtDow(cur)] + " " + cur.getDate() + " " + RT_MONTHS[cur.getMonth()].slice(0, 3) + "</small>";
  Array.prototype.forEach.call($("rtView").children, function(b){ b.classList.toggle("on", b.dataset.v === view); });

  var p = rtProgress(cur);
  $("rtRing").style.setProperty("--p", p || 0);
  $("rtPct").textContent = p === null ? "–" : p + "%";

  $("rtWeek").hidden = view !== "week";
  $("rtMonth").hidden = view !== "month";
  if(view === "week"){
    var mon = rtAdd(cur, -rtDow(cur)), wh = "";
    for(var i = 0; i < 7; i++){
      var d = rtAdd(mon, i), pr = d > t ? 0 : rtProgress(d) || 0;
      wh += '<button type="button" class="rt-wd' + (rtKey(d) === rtKey(t) ? " today" : "") + (rtKey(d) === rtKey(cur) ? " sel" : "") +
        (d > t ? " future" : "") + '" data-day="' + rtKey(d) + '"><span class="l">' + RT_DAYS[i] + '</span><span class="n">' + d.getDate() +
        '</span><span class="bar"><i style="width:' + pr + '%"></i></span></button>';
    }
    $("rtWeek").innerHTML = wh;
  } else {
    var first = new Date(cur.getFullYear(), cur.getMonth(), 1), days = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
    var h = '<div class="rt-mgrid">' + RT_DAYS.map(function(l){ return '<div class="rt-mh">' + l + "</div>"; }).join("");
    for(var e = 0; e < rtDow(first); e++) h += '<div class="rt-md empty"></div>';
    var full = 0, sum = 0, counted = 0;
    for(var dn = 1; dn <= days; dn++){
      var dd = new Date(cur.getFullYear(), cur.getMonth(), dn), fut = dd > t, pp = fut ? null : rtProgress(dd);
      if(pp !== null){ counted++; sum += pp; if(pp === 100) full++; }
      h += '<button type="button" class="rt-md' + (rtKey(dd) === rtKey(t) ? " today" : "") + (rtKey(dd) === rtKey(cur) ? " sel" : "") +
        (fut ? " future" : "") + (rtFor(dd).length ? "" : " none") + '" data-day="' + rtKey(dd) + '" style="' + rtHeat(pp) + '">' + dn +
        (pp === 100 ? "<small>✓</small>" : pp ? "<small>" + pp + "%</small>" : "") + "</button>";
    }
    h += '</div><div class="rt-msum"><span><b>' + full + "</b> días completos</span><span><b>" + (counted ? Math.round(sum / counted) : 0) +
      '%</b> promedio</span><span class="rt-legend">0% <i></i><i style="background: rgba(63,185,80,.3)"></i>' +
      '<i style="background: rgba(63,185,80,.55)"></i><i style="background: rgba(63,185,80,.78)"></i> 100%</span></div>';
    $("rtMonth").innerHTML = h;
  }

  var rs = rtFor(cur), html = "";
  var gname = rtGroupById(rtGroupCur()).name;
  // Si este grupo está vacío pero hay rutinas en otro, decirlo: si no, parece que se borraron.
  var otros = state.rtGroups.filter(function(g){ return g.id !== rtGroupCur() && state.routines.some(function(r){ return (r.group || RT_MAIN) === g.id; }); });
  if(!state.routines.some(rtInGroup)){
    html = '<div class="rt-empty">' + (state.rtGroups.length > 1 ? "«" + esc(gname) + "» todavía no tiene rutinas." : "Todavía no tenés rutinas.") +
      (otros.length ? "<br>Tus otras rutinas están en " + otros.map(function(g){ return "«" + esc(g.name) + "»"; }).join(", ") + ": elegilas en el desplegable de arriba." : "") +
      "<br>Tocá «+ rutina» para programar una: qué, qué días y en qué momento.</div>";
  } else if(!rs.length){
    html = '<div class="rt-empty">No hay rutinas de «' + esc(gname) + '» programadas para este día.' +
      (otros.length ? "<br>Fijate también en " + otros.map(function(g){ return "«" + esc(g.name) + "»"; }).join(", ") + ", en el desplegable de arriba." : "") + "</div>";
  } else {
    if(isFuture) html += '<div class="rt-note">Día futuro: se puede ver, pero se marca ese día.</div>';
    if(p === 100) html += '<div class="rt-cheer">✓ ¡Día completo!</div>';
    RT_SLOTS.forEach(function(sl){
      var items = rs.filter(function(r){ return (r.slot || "libre") === sl.id; });
      var nd = items.filter(function(r){ return rtIsDone(cur, r); }).length;
      // Los momentos vacíos solo aparecen mientras se arrastra, para poder soltar ahí.
      html += '<div class="rt-sec' + (items.length ? "" : " vacia") + '" data-slot="' + sl.id + '"><div class="rt-sec-h">' + sl.name +
        (items.length ? ' <span>' + nd + "/" + items.length + "</span>" : "") + "</div>";
      items.forEach(function(r){
        var done = rtIsDone(cur, r), miss = rtIsMiss(cur, r), from = rtCarryFrom(r, cur);
        html += '<div class="rt-item' + (done ? " done" : "") + (miss ? " miss" : "") + (from ? " carried" : "") + (isFuture ? " locked" : "") + '" data-id="' + r.id + '">' +
          '<span class="rt-chk">' + (done ? "✓" : miss ? "✗" : "") + '</span><div class="rt-main"><div class="rt-name">' + esc(r.name) + "</div>" +
          '<div class="rt-meta">' + (from ? '<span class="rt-late">' + rtCarryText(from) + "</span>" : "") + (r.time ? "<span>" + r.time + "</span>" : "") + (r.monthDays || r.nth ? "<span>" + rtWhenText(r) + "</span>" : "") +
          rtStreakHtml(r) + "</div></div>" +
          rtNoteBtns(r) +
          '<button type="button" class="rt-edit" data-mvgroup="' + r.id + '" title="Pasar a otras rutinas (ej. Local)" aria-label="Pasar a otras rutinas">⇄</button>' +
          '<button type="button" class="rt-edit" data-edit="' + r.id + '" aria-label="Editar rutina">✎</button></div>';
      });
      html += "</div>";
    });
  }
  $("rtList").innerHTML = html;
}

$("rtList").addEventListener("click", function(e){
  if(Date.now() - srtAt < 400) return;   // venía de arrastrar para ordenar
  var ed = e.target.closest("[data-edit]");
  if(ed){ rtOpen(ed.dataset.edit); return; }
  if(e.target.closest("a")) return;   // 🔗 abre el link, no marca la rutina
  var nb = e.target.closest("[data-rtnote]");
  if(nb){ rtOpenNotes(nb.dataset.rtnote); return; }
  var mv = e.target.closest("[data-mvgroup]");
  if(mv){ rtMoveGroup(mv.dataset.mvgroup); return; }
  var it = e.target.closest(".rt-item"); if(!it || it.classList.contains("locked") || it.classList.contains("rta-item")) return;
  var k = rtKey(rtCur), id = it.dataset.id;
  var r = state.routines.filter(function(x){ return x.id === id; })[0];
  var was = state.routineDone[k] && state.routineDone[k][id] === true, before = r ? rtBest(r) : 0;
  rtChange(function(){
    var m = state.routineDone[k] || (state.routineDone[k] = {});
    // Cada toque: sin marcar → ✓ hecha → ✗ no hecha → sin marcar.
    if(m[id] === true) m[id] = "x"; else if(m[id]) delete m[id]; else m[id] = true;
    if(!Object.keys(m).length) delete state.routineDone[k];
  });
  // Superó su récord (y ya había uno que superar): festejarlo.
  if(r && !was && before >= 2 && rtStreak(r) > before) toast("🏆 ¡Nuevo récord en «" + r.name + "»: " + rtStreak(r) + " seguidos!");
});
function rtPick(e){
  var d = e.target.closest("[data-day]"); if(!d) return;
  rtCur = rtParse(d.dataset.day); renderRoutines();
}
$("rtWeek").addEventListener("click", rtPick);
$("rtMonth").addEventListener("click", rtPick);
$("rtView").addEventListener("click", function(e){
  var b = e.target.closest("[data-v]"); if(!b) return;
  state.rtView = b.dataset.v; save(); renderRoutines();
});
function rtShift(n){
  if(state.rtView === "month"){
    var y = rtCur.getFullYear(), m = rtCur.getMonth() + n, last = new Date(y, m + 1, 0).getDate();
    rtCur = new Date(y, m, Math.min(rtCur.getDate(), last));
  } else rtCur = rtAdd(rtCur, n);
  renderRoutines();
}
$("rtPrev").addEventListener("click", function(){ rtShift(-1); });
$("rtNext").addEventListener("click", function(){ rtShift(1); });
$("rtLabel").addEventListener("click", function(){ rtCur = rtToday(); renderRoutines(); });
$("rtAdd").addEventListener("click", function(){ rtOpen(null); });

// ---------- hoy (las tareas del día) ----------
// state.today: [{ id, day: "AAAA-MM-DD", title, done, notes, notesAt, ref: { p: idProyecto, t: idTarea } }]
// Con ref, la línea es una tarea de un proyecto: el nombre, si está hecha y las notas son los de la tarea.
// Sin ref (o si la tarea ya no existe) es una tarea suelta, con su propio nombre y notas.
var tdCur = rtToday();
var tdHi = -1;             // sugerencia marcada con las flechas mientras se anota

function projectById(id){
  for(var i = 0; i < state.projects.length; i++) if(state.projects[i].id === id) return state.projects[i];
  return null;
}
function tdLink(it){
  if(!it.ref) return null;
  var p = projectById(it.ref.p), t = p && byId(p, it.ref.t);
  return t ? { p: p, t: t } : null;
}
// Estado como en el árbol: todo, doing (en curso), paused (en pausa) o done. Las sueltas lo guardan en it.status.
function tdStatus(it){ var l = tdLink(it); return l ? l.t.status : ICON[it.status] ? it.status : it.done ? "done" : "todo"; }
function tdDone(it){ return tdStatus(it) === "done"; }
function tdSetStatus(it, st){
  var l = tdLink(it);
  // Vinculada: cambia la tarea en su proyecto.
  if(l) change(function(){ l.t.status = st; l.p.updated = Date.now(); });
  else rtChange(function(){ delete it.done; if(st === "todo") delete it.status; else it.status = st; });
}
// Toque en el círculo: siguiente estado. Doble toque (o Shift+clic): pausa / saca de pausa.
var tdTap = null;
function tdStatusClick(it, shift){
  var pause = function(x){ tdSetStatus(x, tdStatus(x) === "paused" ? "todo" : "paused"); };
  var next = function(x){ tdSetStatus(x, NEXT[tdStatus(x)]); };
  if(shift){ pause(it); return; }
  if(tdTap && tdTap.it === it){ clearTimeout(tdTap.timer); tdTap = null; pause(it); return; }
  if(tdTap){ clearTimeout(tdTap.timer); next(tdTap.it); }
  tdTap = { it: it, timer: setTimeout(function(){ tdTap = null; next(it); }, 260) };
}
function tdTitle(it){ var l = tdLink(it); return l ? l.t.title : it.title; }
// Guarda el día en que se terminó cada una (it.doneOn), para el historial de lo hecho por día.
function tdStamp(){
  var k = rtKey(rtToday());
  state.today.forEach(function(it){
    var d = tdDone(it);
    if(d && !it.doneOn) it.doneOn = k;
    else if(!d && it.doneOn) delete it.doneOn;
  });
}
// Lo de hoy en adelante: las anotadas para un día futuro (de cuando se podía elegir el día) se ven ya, no quedan escondidas.
function tdOn(k){ return state.today.filter(function(it){ return it.day >= k && tdInList(it); }); }
// Tareas de proyectos con algo pendiente para hoy (o atrasado): llevan ☀ en el mapa y la lista.
function tdSun(){
  var out = {};
  state.today.forEach(function(it){ if(it.ref && !tdDone(it)) out[it.ref.t] = 1; });
  return out;
}
// ¿El proyecto entra en el portfolio elegido arriba? ("all" = todos, "none" = sin portfolio)
function tdPortOk(p){
  var f = state.tdPort || "all";
  if(f === "all") return true;
  var g = programById(p.program), port = g ? portOf(g) : null;
  return f === "none" ? !port : port === f;
}
// Botón ☀ del mapa y la lista: suma la tarea a Hoy o, si ya está anotada, la quita.
// Siempre ocupa el mismo lugar (al lado de las notas), así nada se corre al sumarla.
function sunBtn(on, cls, t){
  var off = !on && t && t.status === "done";   // una hecha no se suma: el lugar queda vacío
  return '<button type="button" class="sun' + (on ? " on" : "") + (off ? " gap" : "") + (cls ? " " + cls : "") + '" data-act="sun"' + (off ? " disabled" : "") + ' title="' +
    (on ? "En la Lista de hoy · tocá para cambiarla o quitarla" : "Sumar a la Lista de hoy") + '">☀</button>';
}
function tdToggle(p, id){
  var t = p && byId(p, id); if(!t) return;
  var k = rtKey(rtToday());
  var mine = function(it){ return it.ref && it.ref.t === id && !tdDone(it); };
  var had = state.today.some(mine);
  rtChange(function(){
    if(had) state.today = state.today.filter(function(it){ return !mine(it); });
    else state.today.push({ id: uid(), day: k, title: t.title, ref: { p: p.id, t: id }, list: tdCurList() });
  });
  var ln = tdListById(tdCurList()).name;
  toast(had ? "Quitada de la Lista" : "☀ Sumada a «" + ln + "»", { label: "deshacer", fn: undo });
}
// ☀ en el mapa con varias listas: un desplegable para elegir en cuál ponerla (o sacarla).
// Con una sola lista, el ☀ la suma o la quita directo.
function tdSunMenu(p, id, btn){
  if(state.tdLists.length < 2){ tdToggle(p, id); return; }
  var t = p && byId(p, id); if(!t) return;
  var k = rtKey(rtToday());
  var mine = function(it){ return it.ref && it.ref.t === id && !tdDone(it); };
  var at = state.today.filter(mine).map(function(it){ return it.list || TD_MAIN; });
  var pop = $("tdPop");
  pop.innerHTML = '<div class="td-pop-h">Poner en la lista…</div>' + state.tdLists.map(function(l){
    var on = at.indexOf(l.id) >= 0;
    return '<button type="button" class="td-pop-o' + (on ? " on" : "") + '" data-list="' + esc(l.id) + '">' + (on ? "✓ " : "") + esc(l.name) + "</button>";
  }).join("") + (at.length ? '<button type="button" class="td-pop-o td-pop-del" data-list="">Quitar de la Lista</button>' : "");
  pop.hidden = false;
  var r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + "px";
  pop.style.top = (r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - 6 - h) : r.bottom + 6) + "px";
  pop.onclick = function(e){
    var o = e.target.closest("[data-list]"); if(!o) return;
    var to = o.dataset.list;
    tdPopClose();
    if(to && at.length === 1 && at[0] === to) return;   // ya está ahí
    rtChange(function(){
      state.today = state.today.filter(function(it){ return !mine(it); });
      if(to) state.today.push({ id: uid(), day: k, title: t.title, ref: { p: p.id, t: id }, list: to });
    });
    toast(to ? "☀ En «" + tdListById(to).name + "»" : "Quitada de la Lista", { label: "deshacer", fn: undo });
  };
}
function tdPopClose(){ var pop = $("tdPop"); pop.hidden = true; pop.onclick = null; }
document.addEventListener("pointerdown", function(e){ if(!$("tdPop").hidden && !e.target.closest("#tdPop")) tdPopClose(); }, true);
document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !$("tdPop").hidden) tdPopClose(); });
function tdWhere(p){ var g = programById(p.program); return (g ? g.name + " › " : "") + p.name; }
function tdFold(s){ return String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
// Tareas sin terminar de los proyectos activos del portfolio elegido, salvo las ya anotadas ese día.
function tdCandidates(){
  var k = rtKey(tdCur), taken = {}, out = [];
  tdOn(k).forEach(function(it){ if(it.ref) taken[it.ref.t] = 1; });
  state.projects.forEach(function(p){
    if(p.archived || !tdPortOk(p)) return;
    p.tasks.forEach(function(t){ if(t.status !== "done" && !taken[t.id]) out.push({ p: p, t: t, i: info(p, t) }); });
  });
  return out;
}
function tdMatches(q){
  q = tdFold(q.trim()); if(q.length < 2) return [];
  var words = q.split(/\s+/);
  return tdCandidates().filter(function(c){
    var s = tdFold(c.t.title + " " + c.p.name);
    return words.every(function(w){ return s.indexOf(w) >= 0; });
  }).sort(function(a, b){
    var sa = tdFold(a.t.title).indexOf(q) === 0 ? 0 : 1, sb = tdFold(b.t.title).indexOf(q) === 0 ? 0 : 1;
    return sa - sb || (b.i.unlocked - a.i.unlocked) || a.t.title.localeCompare(b.t.title, "es");
  }).slice(0, 6);
}

function tdItem(it){
  var l = tdLink(it), st = tdStatus(it), done = st === "done";
  var i = l ? info(l.p, l.t) : null;
  var badge = i && i.blocked ? '<span class="td-st" title="Prerequisitos sin terminar">🔒 ' + i.pending + "</span>" : "";
  var ready = st === "todo" && !(i && i.blocked);   // amarillo: se puede hacer ya
  return '<div class="rt-item td-item s-' + st + (done ? " done" : "") + (i && i.blocked ? " blocked" : "") + (ready ? " unlocked" : "") + '" data-id="' + it.id + '">' +
    '<button type="button" class="st" data-act="status" title="Toque: cambiar estado · Doble toque: pausar">' + ICON[st] + "</button>" +
    '<div class="rt-main"><div class="rt-name" data-act="open" title="' + (l ? "Ver en el mapa · " + esc(tdWhere(l.p)) : "Tocá para editar") + '">' +
    // ▦ = viene del árbol (mapa) de un proyecto, como el botón Mapa
    (l ? '<span class="td-tree" aria-label="De un proyecto">▦</span>' : "") + esc(tdTitle(it)) + '</div>' + (badge ? '<div class="rt-meta">' + badge + "</div>" : "") + "</div>" +
    PlanesNotes.dot(l ? l.t.notes : it.notes) +
    '<button type="button" class="rt-edit" data-act="mvlist" title="Pasar a otra lista" aria-label="Pasar a otra lista">⇄</button>' +
    '<button type="button" class="rt-edit" data-act="del" title="Quitar del día" aria-label="Quitar del día">×</button></div>';
}

// Tarea de un proyecto: abre el mapa de su proyecto centrado en esa tarjeta, seleccionada y resaltada.
function tdOpenInTree(l){
  var p = l.p, t = l.t;
  state.current = p.id;
  var g = programById(p.program), port = g ? portOf(g) : null, tab = activeTab();
  if(tab !== "all" && tab !== port) state.portfolioTab = port || "all";
  state.mode = "map";
  sel = { task: t.id };
  save(); renderAll();
  var v = view(), r = canvas.getBoundingClientRect();
  v.x = r.width / 2 - (t.x + W / 2) * v.z;
  v.y = r.height / 2 - (cardH(t.id) / 2 + t.y) * v.z;
  applyView(); save();
  var c = els[t.id];
  if(c){ c.classList.add("flash"); setTimeout(function(){ c.classList.remove("flash"); }, 1600); }
}
// Tarea suelta: el nombre se edita ahí mismo (Enter guarda, Escape cancela).
function tdEditLoose(it, el){
  if(el.isContentEditable) return;
  el.contentEditable = "true";
  el.focus();
  var r = document.createRange(); r.selectNodeContents(el);
  var sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  var over = false;
  function finish(ok){
    if(over) return; over = true;
    var v = el.textContent.replace(/\s+/g, " ").trim();
    el.contentEditable = "false";
    if(ok && v && v !== it.title) rtChange(function(){ it.title = v; });
    else renderToday();
  }
  el.addEventListener("keydown", function(e){
    e.stopPropagation();
    if(e.key === "Enter"){ e.preventDefault(); finish(true); }
    else if(e.key === "Escape"){ e.preventDefault(); finish(false); }
  });
  el.addEventListener("blur", function(){ finish(true); });
}

// Varias listas (ej. «Prioridad», «Ahora»): state.tdLists = [{ id, name }] y cada tarea guarda la suya en it.list.
// La primera se llama «Principal» y tiene un id fijo, así dos dispositivos no crean cada uno la suya.
var TD_MAIN = "principal";
function tdListById(id){
  for(var i = 0; i < state.tdLists.length; i++) if(state.tdLists[i].id === id) return state.tdLists[i];
  return null;
}
function tdCurList(){ return tdListById(state.tdList) ? state.tdList : state.tdLists[0].id; }
function tdInList(it){ return (it.list || TD_MAIN) === tdCurList(); }
function renderTdLists(){
  var cur = tdCurList();
  var count = function(id){ return state.today.filter(function(it){ return (it.list || TD_MAIN) === id && !tdDone(it); }).length; };
  var h = state.tdLists.map(function(l){
    var n = count(l.id);
    return '<option value="' + esc(l.id) + '">' + esc(l.name) + (n ? " (" + n + ")" : "") + "</option>";
  }).join("");
  h += '<option disabled>──────────</option><option value="+new">＋ Nueva lista…</option><option value="+edit">✎ Renombrar esta lista…</option>';
  if(state.tdLists.length > 1) h += '<option value="+del">🗑 Borrar esta lista…</option>';
  $("tdListSel").innerHTML = h;
  $("tdListSel").value = cur;
}
$("tdListSel").addEventListener("change", function(){
  var v = this.value, cur = tdCurList(), l = tdListById(cur);
  this.value = cur;   // las opciones especiales no quedan elegidas
  if(v === "+new"){
    ask({ title: "Nueva lista", input: "", placeholder: "Ej.: Prioridad, Ahora, Compras…", ok: "crear" }, function(name){
      var id = uid();
      rtChange(function(){ state.tdLists.push({ id: id, name: name }); });
      state.tdList = id; save(); renderToday();
    });
  } else if(v === "+edit"){
    ask({ title: "Nombre de la lista", input: l.name, ok: "guardar" }, function(name){
      if(name !== l.name) rtChange(function(){ l.name = name; });
    });
  } else if(v === "+del"){
    var rest = state.tdLists.filter(function(x){ return x !== l; }), to = rest[0];
    var n = state.today.filter(function(it){ return (it.list || TD_MAIN) === cur; }).length;
    ask({ title: "¿Borrar la lista «" + l.name + "»?", text: n ? "Sus " + n + " tarea(s) pasan a «" + to.name + "»." : "", ok: "borrar", danger: true }, function(){
      rtChange(function(){
        state.today.forEach(function(it){ if((it.list || TD_MAIN) === cur) it.list = to.id; });
        state.tdLists = rest;
      });
      state.tdList = to.id; save(); renderToday();
    });
  } else if(tdListById(v)){ state.tdList = v; save(); renderToday(); }
});

// ✓ Hechas: lo completado, agrupado por el día en que se terminó (lo más nuevo arriba).
var tdHistOpen = false;
function renderTdHist(){
  var t = rtToday(), byDay = {};
  state.today.forEach(function(it){ if(it.doneOn && tdDone(it)) (byDay[it.doneOn] = byDay[it.doneOn] || []).push(it); });
  var days = Object.keys(byDay).sort().reverse();
  if(!days.length){ $("tdHist").innerHTML = '<div class="rt-empty">Todavía no completaste tareas de la Lista.</div>'; return; }
  $("tdHist").innerHTML = days.map(function(k){
    var d = rtParse(k), rel = k === rtKey(t) ? "Hoy" : k === rtKey(rtAdd(t, -1)) ? "Ayer" : "";
    var name = (rel ? rel + " · " : "") + RT_DAY_NAMES[rtDow(d)] + " " + d.getDate() + " " + RT_MONTHS[d.getMonth()].slice(0, 3) +
      (d.getFullYear() !== t.getFullYear() ? " " + d.getFullYear() : "");
    return '<div class="rt-sec"><div class="rt-sec-h">' + name + " <span>" + byDay[k].length + (byDay[k].length === 1 ? " hecha" : " hechas") + "</span></div>" +
      byDay[k].map(function(it){
        var l = tdLink(it);
        return '<div class="td-h"><span class="td-h-ok">✓</span><div class="rt-main"><div class="rt-name">' + esc(tdTitle(it)) + "</div>" +
          '<div class="rt-meta">' + (l ? esc(tdWhere(l.p)) : "suelta") + "</div></div></div>";
      }).join("") + "</div>";
  }).join("");
}
$("tdHistBtn").addEventListener("click", function(){ tdHistOpen = !tdHistOpen; renderToday(); $("today").scrollTop = 0; });

function renderToday(){
  var box = $("today");
  box.hidden = state.mode !== "today";
  if(box.hidden) return;
  tdCur = rtToday();   // siempre hoy (se actualiza solo al pasar la medianoche)
  var k = rtKey(tdCur);
  $("tdHistBtn").textContent = tdHistOpen ? "← volver a hoy" : "✓ Hechas";
  $("tdHist").hidden = !tdHistOpen;
  $("tdList").hidden = tdHistOpen;
  document.querySelector("#today .td-add").hidden = tdHistOpen;
  $("tdListSel").hidden = tdHistOpen;
  if(tdHistOpen){ renderTdHist(); return; }
  renderTdLists();

  var f = state.tdPort || "all";
  if(f !== "all" && f !== "none" && !portfolioById(f)) f = state.tdPort = "all";
  var chips = [{ id: "all", name: "Todos" }].concat(state.portfolios.map(function(x){ return { id: x.id, name: x.name }; }), [{ id: "none", name: "Sin portfolio" }]);
  $("tdFilter").innerHTML = '<span class="td-flbl">Buscar en</span>' + chips.map(function(c){
    return '<button type="button" class="rt-chip' + (c.id === f ? " on" : "") + '" data-port="' + c.id + '">' + esc(c.name) + "</button>";
  }).join("");

  var html = "";
  // Todas las pendientes de la lista (sin importar el día en que se anotaron) y las terminadas hoy.
  var its = state.today.filter(function(it){ return (!tdDone(it) || it.doneOn === k || (it.day === k && !it.doneOn)) && tdInList(it); }), pend = its.filter(function(x){ return !tdDone(x); }), done = its.filter(tdDone);
  if(!its.length){
    html += '<div class="rt-empty">No anotaste nada para hoy.' +
      "<br>Escribí abajo: si coincide con una tarea de un proyecto, te la trae.</div>";
  } else {
    if(!pend.length) html += '<div class="rt-cheer">✓ ¡Día completo!</div>';
    html += '<div class="rt-sec">' + pend.concat(done).map(tdItem).join("") + "</div>";
  }
  $("tdList").innerHTML = html;
  tdSugRender();
}

// Lista de coincidencias debajo de lo que se está anotando.
function tdSugRender(){
  var q = $("tdNew").value, box = $("tdSug"), ms = tdMatches(q);
  if(!q.trim()){ box.hidden = true; box.innerHTML = ""; tdHi = -1; return; }
  if(tdHi >= ms.length + 1) tdHi = ms.length;
  var h = ms.map(function(c, i){
    return '<button type="button" class="td-opt s-' + c.t.status + (i === tdHi ? " hi" : "") + '" data-i="' + i + '" data-p="' + c.p.id + '" data-t="' + c.t.id + '">' +
      '<span class="td-o-t">↳ ' + esc(c.t.title) + '</span><span class="td-o-w">' + esc(tdWhere(c.p)) + "</span></button>";
  }).join("");
  h += '<button type="button" class="td-opt td-new' + (tdHi === ms.length ? " hi" : "") + '" data-i="' + ms.length + '" data-new="1"><span class="td-o-t">＋ Anotar «' +
    esc(q.trim()) + "» suelta</span></button>";
  box.innerHTML = h;
  box.hidden = false;
}
function tdAdd(o){
  var k = rtKey(tdCur);
  rtChange(function(){
    if(o.ref){
      var p = projectById(o.ref.p), t = p && byId(p, o.ref.t); if(!t) return;
      state.today.push({ id: uid(), day: k, title: t.title, ref: { p: p.id, t: t.id }, list: tdCurList() });
    } else state.today.push({ id: uid(), day: k, title: o.title, list: tdCurList() });
  });
  $("tdNew").value = ""; tdHi = -1; tdSugRender();
}
function tdPick(btn){
  if(btn.dataset.new){ var q = $("tdNew").value.replace(/\s+/g, " ").trim(); if(q) tdAdd({ title: q }); }
  else tdAdd({ ref: { p: btn.dataset.p, t: btn.dataset.t } });
  $("tdNew").focus();
}

$("tdNew").addEventListener("input", function(){ tdHi = -1; tdSugRender(); });
$("tdNew").addEventListener("keydown", function(e){
  var opts = $("tdSug").querySelectorAll(".td-opt");
  if(e.key === "ArrowDown" || e.key === "ArrowUp"){
    if(!opts.length) return;
    e.preventDefault();
    tdHi = e.key === "ArrowDown" ? Math.min(opts.length - 1, tdHi + 1) : Math.max(-1, tdHi - 1);
    tdSugRender();
  } else if(e.key === "Enter"){
    e.preventDefault();
    // Enter sin elegir nada = tarea suelta; con una coincidencia marcada, esa tarea.
    if(tdHi >= 0 && opts[tdHi]) tdPick(opts[tdHi]);
    else { var q = this.value.replace(/\s+/g, " ").trim(); if(q) tdAdd({ title: q }); }
  } else if(e.key === "Escape"){ this.value = ""; tdSugRender(); }
});
// pointerdown: elegir antes de que el campo pierda el foco (en el celular cierra el teclado).
$("tdSug").addEventListener("pointerdown", function(e){ if(e.target.closest(".td-opt")) e.preventDefault(); });
$("tdSug").addEventListener("click", function(e){ var b = e.target.closest(".td-opt"); if(b) tdPick(b); });
$("tdAddBtn").addEventListener("click", function(){
  var q = $("tdNew").value.replace(/\s+/g, " ").trim(); if(q) tdAdd({ title: q }); $("tdNew").focus();
});
$("tdFilter").addEventListener("click", function(e){
  var b = e.target.closest("[data-port]"); if(!b) return;
  state.tdPort = b.dataset.port; save(); renderToday();
});

$("tdList").addEventListener("click", function(e){
  var b = e.target.closest("[data-act]"); if(!b) return;
  var act = b.dataset.act;
  var row = b.closest(".td-item"); if(!row) return;
  var it = state.today.filter(function(x){ return x.id === row.dataset.id; })[0]; if(!it) return;
  var l = tdLink(it);
  if(act === "open"){
    if(l) tdOpenInTree(l);
    else tdEditLoose(it, b);
  } else if(act === "status"){
    tdStatusClick(it, e.shiftKey);
  } else if(act === "notes"){
    var o = l ? l.t : it;
    PlanesNotes.open({ title: tdTitle(it), text: o.notes || "", at: o.notesAt, save: function(v){
      rtChange(function(){ if(v){ o.notes = v; o.notesAt = Date.now(); } else { delete o.notes; delete o.notesAt; } });
    } });
  } else if(act === "mvlist"){
    var others = state.tdLists.filter(function(x){ return x.id !== tdCurList(); });
    // Con una sola lista: se crea la otra ahí mismo y la tarea pasa a ella.
    if(!others.length){
      ask({ title: "Pasar «" + tdTitle(it) + "» a una lista nueva", input: "", placeholder: "Nombre de la lista (ej.: Prioridad)", ok: "crear y pasar" }, function(name){
        var nid = uid();
        rtChange(function(){ state.tdLists.push({ id: nid, name: name }); it.list = nid; });
        toast("Pasada a «" + name + "»", { label: "deshacer", fn: undo });
      });
      return;
    }
    ask({ title: "Pasar «" + tdTitle(it) + "» a otra lista", select: { label: "Lista", value: others[0].id,
      options: others.map(function(x){ return { value: x.id, label: x.name }; }) }, ok: "pasar" }, function(v, to){
      rtChange(function(){ it.list = to; });
      toast("Pasada a «" + tdListById(to).name + "»", { label: "deshacer", fn: undo });
    });
  } else if(act === "del"){
    rtChange(function(){ state.today = state.today.filter(function(x){ return x !== it; }); });
    toast("Quitada del día" + (l ? " (la tarea sigue en su proyecto)" : ""), { label: "deshacer", fn: undo });
  }
});

// Ordenar arrastrando (Lista y Rutinas): con el mouse se arrastra directo; en el celular se mantiene
// apretada un instante (si no, deslizar el dedo no podría desplazar la pantalla).
// o = { box, item (clase de las tarjetas), scroller, drop(fila) }: drop recibe la tarjeta ya ubicada en su lugar nuevo.
var srt = null, srtAt = 0;
var TD_HOLD = 200;   // ms apretando con el dedo antes de que se pueda mover
function sortable(o){
  o.box.addEventListener("pointerdown", function(e){
    // La casilla de la rutina nunca arrastra: tocarla siempre marca.
    if(e.button > 0 || e.target.closest("button, a, input, [contenteditable=true], .rt-chk")) return;
    var row = e.target.closest("." + o.item); if(!row || (o.not && row.matches(o.not))) return;
    var d = srt = { o: o, row: row, id: e.pointerId, x: e.clientX, y: e.clientY, y0: e.clientY, on: false, touch: e.pointerType === "touch",
      prev: row.previousElementSibling, parent: row.parentNode };
    d.start = function(){
      if(srt !== d || d.on) return;
      var r = row.getBoundingClientRect();
      d.on = true; d.grab = d.y - r.top;
      row.classList.add("dragging");
      o.box.classList.add("sorting");
      try { row.setPointerCapture(d.id); } catch(err){}
      if(navigator.vibrate) navigator.vibrate(15);
      srtAutoScroll();
    };
    // Sin preventDefault con el mouse: en algunos navegadores (Safari) eso también cancela el clic.
    // Que no se seleccione texto al arrastrar lo resuelven el CSS (user-select) y «selectstart».
    if(d.touch) d.timer = setTimeout(d.start, TD_HOLD);
  });
  o.box.addEventListener("selectstart", function(e){ if(srt && e.target.closest && e.target.closest("." + o.item)) e.preventDefault(); });
  // Mientras se arrastra, el dedo no tiene que mover la pantalla.
  o.box.addEventListener("touchmove", function(e){ if(srt && srt.on) e.preventDefault(); }, { passive: false });
  o.box.addEventListener("contextmenu", function(e){ if(e.target.closest("." + o.item)) e.preventDefault(); });
}
document.addEventListener("pointermove", function(e){
  var d = srt; if(!d || e.pointerId !== d.id) return;
  if(!d.on){
    // Con mouse o trackpad, un clic puede correrse unos píxeles: recién arrastra al moverse en serio.
    var lim = d.touch ? 8 : 12;
    var moved = Math.abs(e.clientX - d.x) > lim || Math.abs(e.clientY - d.y) > lim;
    if(!moved) return;
    // Mouse: arranca al mover. Dedo antes de tiempo: es un scroll normal, no se ordena.
    if(!d.touch){ d.start(); d.y = e.clientY; srtMove(); }   // grab se mide desde donde se apretó
    else { clearTimeout(d.timer); srt = null; }
    return;
  }
  e.preventDefault();
  d.y = e.clientY;
  srtMove();
});
// Solo se mueve entre las tarjetas de su misma sección.
function srtMove(){
  var d = srt, row = d.row, box = row.parentNode;
  var top = d.y - d.grab;   // dónde tendría que estar el borde de arriba de la tarjeta
  // Con o.group (Rutinas) puede pasar a otra sección: la que está bajo el centro de la tarjeta, o la más cercana.
  if(d.o.group){
    var mid = top + row.offsetHeight / 2, best = null, bd = Infinity;
    Array.prototype.forEach.call(d.o.box.querySelectorAll(d.o.group), function(sec){
      var r = sec.getBoundingClientRect(), dist = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0;
      if(dist < bd){ bd = dist; best = sec; }
    });
    if(best) box = best;
  }
  var rows = Array.prototype.filter.call(box.children, function(x){ return x.classList.contains(d.o.item) && x !== row; });
  var before = null;
  for(var i = 0; i < rows.length; i++){
    var r = rows[i].getBoundingClientRect();
    if(top + row.offsetHeight / 2 < r.top + r.height / 2){ before = rows[i]; break; }
  }
  if(!before && rows.length) before = rows[rows.length - 1].nextSibling;
  if(row.parentNode !== box || (row.nextSibling !== before && row !== before)) box.insertBefore(row, before);
  row.style.transform = "";
  row.style.transform = "translateY(" + (top - row.getBoundingClientRect().top) + "px)";
}
// Cerca de los bordes de la pantalla, la lista se desplaza sola.
function srtAutoScroll(){
  var d = srt; if(!d || !d.on) return;
  var sc = d.o.scroller, r = sc.getBoundingClientRect(), v = 0;
  if(d.y < r.top + 70) v = -8; else if(d.y > r.bottom - 70) v = 8;
  if(v){ var before = sc.scrollTop; sc.scrollTop += v; if(sc.scrollTop !== before) srtMove(); }
  requestAnimationFrame(srtAutoScroll);
}
function srtEnd(e){
  var d = srt; if(!d || e.pointerId !== d.id) return;
  clearTimeout(d.timer);
  srt = null;
  if(!d.on) return;
  var moved = d.row.previousElementSibling !== d.prev || d.row.parentNode !== d.parent;
  d.row.classList.remove("dragging");
  d.o.box.classList.remove("sorting");
  d.row.style.transform = "";
  // Quedó donde estaba y casi no se movió: fue un clic con el pulso movido, que siga como clic.
  if(!moved && Math.abs(d.y - d.y0) <= 20) return;
  srtAt = Date.now();   // el clic que llega al soltar no cuenta como toque
  d.o.drop(d.row);
}
document.addEventListener("pointerup", srtEnd);
document.addEventListener("pointercancel", srtEnd);

// Lista: nuevo orden de esa sección; las demás tareas no se tocan.
sortable({ box: $("tdList"), item: "td-item", scroller: $("today"), drop: function(row){
  var ids = Array.prototype.map.call(row.parentNode.querySelectorAll(".td-item"), function(x){ return x.dataset.id; });
  var items = ids.map(function(id){ return state.today.filter(function(x){ return x.id === id; })[0]; }).filter(Boolean);
  var slots = items.map(function(it){ return state.today.indexOf(it); }).sort(function(a, b){ return a - b; });
  var same = slots.every(function(s, i){ return state.today[s] === items[i]; });
  if(same){ renderToday(); return; }
  rtChange(function(){ slots.forEach(function(s, i){ state.today[s] = items[i]; }); });
} });

// Rutinas: arrastrar para priorizar dentro de su momento del día (mañana, tarde…).
// Se reacomodan en state.routines, así el orden vale para todos los días.
// Arrastrada a otro momento (mañana, tarde, noche…), pasa a ese momento.
sortable({ box: $("rtList"), item: "rt-item", not: ".rta-item", group: ".rt-sec", scroller: $("routines"), drop: function(){
  var moves = [];
  var items = Array.prototype.map.call($("rtList").querySelectorAll(".rt-item"), function(x){
    var r = state.routines.filter(function(q){ return q.id === x.dataset.id; })[0];
    var sl = x.closest(".rt-sec").dataset.slot;
    if(r && (r.slot || "libre") !== sl) moves.push({ r: r, slot: sl });
    return r;
  }).filter(Boolean);
  var slots = items.map(function(r){ return state.routines.indexOf(r); }).sort(function(a, b){ return a - b; });
  var same = !moves.length && items.every(function(r){ return r.ordered; }) && slots.every(function(s, i){ return state.routines[s] === items[i]; });
  if(same){ renderRoutines(); return; }
  rtChange(function(){
    slots.forEach(function(s, i){ state.routines[s] = items[i]; items[i].ordered = true; });
    moves.forEach(function(m){ m.r.slot = m.slot; });
  });
  if(moves.length) toast("«" + moves[0].r.name + "» pasó a " + RT_SLOTS.filter(function(x){ return x.id === moves[0].slot; })[0].name.replace(/^\S+\s/, ""));
} });

// ---------- editor de rutina ----------
var rtEditing = null, rtEdDays = [], rtEdSlot = "manana", rtEdGroup = "principal", rtEdCarry = 0;   // 0 queda ese día · 1 pasa · 2 pasa, pero no de semana
// Cómo se repite: "week" (días de la semana), "month" (días del mes) o "nth" (ej. 1.er miércoles).
var rtEdRep = "week", rtEdMDays = [], rtEdNth = [1], rtEdNthDays = [2];
function rtPaint(){
  $("rtErr").textContent = "";
  $("rtDays").innerHTML = RT_DAYS.map(function(l, i){
    return '<button type="button" class="rt-chip' + (rtEdDays.indexOf(i) >= 0 ? " on" : "") + '" data-d="' + i + '" title="' + RT_DAY_NAMES[i] + '">' + l + "</button>";
  }).join("");
  Array.prototype.forEach.call($("rtRep").children, function(b){ b.classList.toggle("on", b.dataset.rep === rtEdRep); });
  $("rtDays").hidden = $("rtQuick").hidden = rtEdRep !== "week";
  $("rtMDays").hidden = $("rtMHint").hidden = rtEdRep !== "month";
  $("rtNthWrap").hidden = rtEdRep !== "nth";
  $("rtNthN").innerHTML = [1, 2, 3, 4, -1].map(function(x){
    return '<button type="button" class="rt-chip' + (rtEdNth.indexOf(x) >= 0 ? " on" : "") + '" data-n="' + x + '">' + RT_NTH[x] + "</button>";
  }).join("");
  $("rtNthD").innerHTML = RT_DAYS.map(function(l, i){
    return '<button type="button" class="rt-chip' + (rtEdNthDays.indexOf(i) >= 0 ? " on" : "") + '" data-nd="' + i + '" title="' + RT_DAY_NAMES[i] + '">' + l + "</button>";
  }).join("");
  var md = "";
  for(var n = 1; n <= 31; n++) md += '<button type="button" class="rt-chip' + (rtEdMDays.indexOf(n) >= 0 ? " on" : "") + '" data-m="' + n + '">' + n + "</button>";
  $("rtMDays").innerHTML = md;
  $("rtGroupWrap").hidden = state.rtGroups.length < 2;
  $("rtGroupChips").innerHTML = state.rtGroups.map(function(g){
    return '<button type="button" class="rt-chip' + (g.id === rtEdGroup ? " on" : "") + '" data-g="' + esc(g.id) + '">' + esc(g.name) + "</button>";
  }).join("");
  $("rtSlot").innerHTML = RT_SLOTS.map(function(sl){
    return '<button type="button" class="rt-chip' + (sl.id === rtEdSlot ? " on" : "") + '" data-s="' + sl.id + '">' + sl.name + "</button>";
  }).join("");
  Array.prototype.forEach.call($("rtCarry").children, function(b){ b.classList.toggle("on", +b.dataset.c === rtEdCarry); });
}
function rtOpen(id){
  var r = id ? state.routines.filter(function(x){ return x.id === id; })[0] : null;
  rtEditing = r || null;
  $("rtEdTitle").textContent = r ? "Editar rutina" : "Nueva rutina";
  $("rtName").value = r ? r.name : "";
  $("rtTime").value = r ? r.time || "" : "";
  rtEdDays = r && r.days.length ? r.days.slice() : [0, 1, 2, 3, 4, 5, 6];
  rtEdRep = r && r.nth ? "nth" : r && r.monthDays ? "month" : "week";
  rtEdMDays = r && r.monthDays ? r.monthDays.slice() : [];
  rtEdNth = r && r.nth ? r.nth.n.slice() : [1];
  rtEdNthDays = r && r.nth ? r.nth.d.slice() : [2];
  rtEdSlot = r ? r.slot || "libre" : "manana";
  rtEdGroup = r ? r.group || RT_MAIN : rtGroupCur();
  rtEdCarry = r && r.carry ? (r.carryWeek ? 2 : 1) : 0;
  $("rtDel").hidden = !r;
  $("rtErr").textContent = "";
  rtPaint();
  $("rtSheet").hidden = false;
  if(!r) $("rtName").focus();
}
function rtClose(){ $("rtSheet").hidden = true; rtEditing = null; }
$("rtDays").addEventListener("click", function(e){
  var b = e.target.closest("[data-d]"); if(!b) return;
  var d = +b.dataset.d, i = rtEdDays.indexOf(d);
  if(i >= 0) rtEdDays.splice(i, 1); else rtEdDays.push(d);
  rtPaint();
});
$("rtRep").addEventListener("click", function(e){
  var b = e.target.closest("[data-rep]"); if(!b) return;
  rtEdRep = b.dataset.rep; rtPaint();
});
function rtToggleIn(arr, v){ var i = arr.indexOf(v); if(i >= 0) arr.splice(i, 1); else arr.push(v); rtPaint(); }
$("rtNthN").addEventListener("click", function(e){ var b = e.target.closest("[data-n]"); if(b) rtToggleIn(rtEdNth, +b.dataset.n); });
$("rtNthD").addEventListener("click", function(e){ var b = e.target.closest("[data-nd]"); if(b) rtToggleIn(rtEdNthDays, +b.dataset.nd); });
$("rtMDays").addEventListener("click", function(e){
  var b = e.target.closest("[data-m]"); if(!b) return;
  var n = +b.dataset.m, i = rtEdMDays.indexOf(n);
  if(i >= 0) rtEdMDays.splice(i, 1); else rtEdMDays.push(n);
  rtPaint();
});
$("rtQuick").addEventListener("click", function(e){
  var q = e.target.dataset.q; if(!q) return;
  rtEdDays = q === "all" ? [0, 1, 2, 3, 4, 5, 6] : q === "week" ? [0, 1, 2, 3, 4] : [5, 6];
  rtPaint();
});
$("rtGroupChips").addEventListener("click", function(e){
  var b = e.target.closest("[data-g]"); if(!b) return;
  rtEdGroup = b.dataset.g; rtPaint();
});
$("rtSlot").addEventListener("click", function(e){
  var b = e.target.closest("[data-s]"); if(!b) return;
  rtEdSlot = b.dataset.s; rtPaint();
});
$("rtCarry").addEventListener("click", function(e){
  var b = e.target.closest("[data-c]"); if(!b) return;
  rtEdCarry = +b.dataset.c; rtPaint();
});
$("rtSave").addEventListener("click", function(){
  var name = $("rtName").value.replace(/\s+/g, " ").trim();
  if(!name){ $("rtErr").textContent = "Poné un nombre."; $("rtName").focus(); return; }
  if(rtEdRep === "nth" ? !rtEdNth.length || !rtEdNthDays.length : !(rtEdRep === "month" ? rtEdMDays : rtEdDays).length){
    $("rtErr").textContent = rtEdRep === "nth" ? "Elegí cuál (1.er, 2.º…) y qué día de la semana." : "Elegí al menos un día."; return;
  }
  // Mensual: days queda vacío (así versiones viejas de la app o de los avisos no la toman como semanal).
  var data = { name: name, days: rtEdRep !== "week" ? [] : rtEdDays.slice().sort(), slot: rtEdSlot, time: $("rtTime").value || "", group: rtEdGroup };
  if(rtEdRep === "month") data.monthDays = rtEdMDays.slice().sort(function(a, b){ return a - b; });
  if(rtEdRep === "nth") data.nth = { n: rtEdNth.slice(), d: rtEdNthDays.slice().sort() };
  if(rtEdCarry) data.carry = true;
  if(rtEdCarry === 2) data.carryWeek = true;
  var r = rtEditing;
  rtClose();
  rtChange(function(){
    if(r){ Object.assign(r, data); if(rtEdRep !== "month") delete r.monthDays; if(rtEdRep !== "nth") delete r.nth; if(!rtEdCarry) delete r.carry; if(rtEdCarry !== 2) delete r.carryWeek; }
    else { data.id = uid(); data.created = rtKey(rtToday()); state.routines.push(data); }
  });
});
$("rtDel").addEventListener("click", function(){
  var r = rtEditing; if(!r) return;
  rtClose();
  ask({ title: "¿Borrar la rutina «" + r.name + "» y su historial?", ok: "borrar", danger: true }, function(){
    rtChange(function(){
      state.routines = state.routines.filter(function(x){ return x.id !== r.id; });
      Object.keys(state.routineDone).forEach(function(k){
        delete state.routineDone[k][r.id];
        if(!Object.keys(state.routineDone[k]).length) delete state.routineDone[k];
      });
    });
  });
});
$("rtCancel").addEventListener("click", rtClose);
$("rtSheet").addEventListener("click", function(e){ if(e.target === e.currentTarget) rtClose(); });
$("rtName").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("rtSave").click(); } });
document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !$("rtSheet").hidden) rtClose(); });
// ---------- avisos (notificaciones push) ----------
// La clave pública VAPID va acá (es pública por diseño); la privada vive solo en Supabase.
var VAPID_PUBLIC_KEY = "BP_6eD4H5UXbg1m2swn2uoN7OLcYyymZW16Iw10fr-MGG51AypL5iuLCXn9bOZkYBa6LjE5_w_CUVaw3u4D4xz0";
// iPhone/iPad: los avisos solo funcionan con Planes agregado a la pantalla de inicio (iOS 16.4 o más nuevo).
function avIOS(){ return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1); }
function avStandalone(){ return navigator.standalone === true || matchMedia("(display-mode: standalone)").matches; }
function avSupported(){
  return location.protocol === "https:" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
function avKey(s){
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while(s.length % 4) s += "=";
  var raw = atob(s), out = new Uint8Array(raw.length);
  for(var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
function avCurrent(){
  if(!avSupported()) return Promise.resolve(null);
  return navigator.serviceWorker.getRegistration().then(function(reg){ return reg ? reg.pushManager.getSubscription() : null; });
}
function avShow(text, buttons){
  $("avTxt").innerHTML = text;
  ["avOn", "avTest", "avOff"].forEach(function(id){ $(id).hidden = buttons.indexOf(id) < 0; });
}
function avPaint(){
  $("avErr").textContent = "";
  if(avIOS() && !avStandalone()){
    avShow("En iPhone, los avisos funcionan con Planes en la pantalla de inicio: en Safari tocá <b>Compartir ⬆</b> → <b>Agregar a inicio</b>, " +
      "abrí Planes desde ese ícono y activá los avisos ahí (hace falta iOS 16.4 o más nuevo).", []);
    return;
  }
  if(!avSupported()){ avShow(avIOS() ? "Este iPhone no permite notificaciones web: actualizá a iOS 16.4 o más nuevo." : "Este navegador no permite notificaciones. En Android usá <b>Chrome</b>.", []); return; }
  if(!REMOTE || !user){ avShow("Para recibir avisos tenés que entrar con tu cuenta.", []); return; }
  if(Notification.permission === "denied"){
    avShow(avIOS() ? "Las notificaciones de Planes están <b>bloqueadas</b>. Habilitalas en Ajustes → Notificaciones → Planes, y volvé a abrir esta ventana."
      : "Las notificaciones de Planes están <b>bloqueadas</b>. Habilitalas en Chrome → ⋮ → Configuración → " +
      "Configuración de sitios → Notificaciones, y volvé a abrir esta ventana.", []);
    return;
  }
  avShow("Revisando…", []);
  avCurrent().then(function(sub){
    $("rtBell").classList.toggle("on", !!sub);
    if(sub) avShow("<b>Activados en este dispositivo ✓</b><br>Te avisamos a la hora de cada rutina que tenga hora, " +
      "si todavía no la marcaste. Las rutinas sin hora no avisan.", ["avTest", "avOff"]);
    else avShow("Te mandamos una notificación <b>a la hora de cada rutina</b> (las que tienen hora), " +
      "aunque la app esté cerrada, si todavía no la marcaste.", ["avOn"]);
  }).catch(function(){ avShow("No se pudo revisar el estado de los avisos.", ["avOn"]); });
}
$("rtBell").addEventListener("click", function(){ $("avSheet").hidden = false; avPaint(); });
$("avClose").addEventListener("click", function(){ $("avSheet").hidden = true; });
$("avSheet").addEventListener("click", function(e){ if(e.target === e.currentTarget) e.currentTarget.hidden = true; });
$("avOn").addEventListener("click", function(){
  $("avErr").textContent = "";
  Notification.requestPermission().then(function(perm){
    if(perm !== "granted"){ avPaint(); return; }
    return navigator.serviceWorker.ready.then(function(reg){
      return reg.pushManager.getSubscription().then(function(old){
        return old || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: avKey(VAPID_PUBLIC_KEY) });
      });
    }).then(function(sub){
      var j = sub.toJSON();
      var tz = "America/Montevideo";
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || tz; } catch(e){}
      return sb.from("planes_push").upsert({ user_id: user.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, tz: tz },
        { onConflict: "endpoint" });
    }).then(function(r){
      if(r && r.error) throw r.error;
      toast("Avisos activados");
      avPaint();
    });
  }).catch(function(e){
    $("avErr").textContent = "No se pudo activar: " + ((e && e.message) || e) + ". ¿Corriste el SQL de avisos en Supabase?";
  });
});
$("avOff").addEventListener("click", function(){
  avCurrent().then(function(sub){
    if(!sub) return;
    return sb.from("planes_push").delete().eq("endpoint", sub.endpoint).then(function(){ return sub.unsubscribe(); });
  }).then(function(){ toast("Avisos desactivados en este dispositivo"); avPaint(); })
    .catch(function(){ $("avErr").textContent = "No se pudo desactivar. Probá de nuevo."; });
});
$("avTest").addEventListener("click", function(){
  $("avErr").textContent = "";
  $("avTest").disabled = true;
  sb.functions.invoke("planes-avisos", { body: { test: true } }).then(function(r){
    $("avTest").disabled = false;
    if(r.error) $("avErr").textContent = "No se pudo mandar la prueba. Revisá que la función «planes-avisos» esté creada en Supabase.";
    else toast("Aviso de prueba enviado: tiene que llegarte en unos segundos");
  }).catch(function(){ $("avTest").disabled = false; $("avErr").textContent = "No se pudo mandar la prueba."; });
});

// Si la app queda abierta y cambia el día, "hoy" se actualiza al volver.
document.addEventListener("visibilitychange", function(){
  if(document.visibilityState === "visible" && state.mode === "routines") renderRoutines();
});

// ---------- notas ----------
// state.notes: [{ id, title, cat, body, created, updated }]
// Se guardan en la cuenta con lo demás. El filtro elegido queda en el navegador.
var NT_COLORS = ["#58a6ff", "#3fb950", "#f0883e", "#e3c341", "#bc8cff", "#f47067", "#39c5cf", "#db61a2"];
var ntQuery = "", ntShown = null, ntEditing = null, ntVisible = [];

function ntNorm(s){ return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
function ntCats(){
  var seen = {}, out = [];
  state.notes.forEach(function(n){ var c = n.cat || ""; if(c && !seen[ntNorm(c)]){ seen[ntNorm(c)] = 1; out.push(c); } });
  return out.sort(function(a, b){ return a.localeCompare(b, "es"); });
}
// Color fijo por categoría (sale del nombre, así no cambia entre dispositivos).
function ntColor(c){
  var h = 0, s = ntNorm(c);
  for(var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return NT_COLORS[h % NT_COLORS.length];
}
function ntChip(c){ return c ? '<span class="nt-cat" style="--c:' + ntColor(c) + '">' + esc(c) + "</span>" : ""; }
function ntById(id){ for(var i = 0; i < state.notes.length; i++) if(state.notes[i].id === id) return state.notes[i]; return null; }
function ntDate(ms){ var d = new Date(ms); return d.getDate() + " " + RT_MONTHS[d.getMonth()].slice(0, 3) + (d.getFullYear() !== new Date().getFullYear() ? " " + d.getFullYear() : ""); }
function ntPreview(b){ return PlanesNotes.preview(b); }
function ntFormat(b){ return PlanesNotes.format(b, true); }

function renderNotes(){
  var box = $("notes");
  box.hidden = state.mode !== "notes";
  if(box.hidden) return;
  var open = ntShown && ntById(ntShown);
  if(!open) ntShown = null;
  $("ntListView").hidden = !!open;
  $("ntDetail").hidden = !open;
  if(open) return renderNoteDetail(open);

  var cats = ntCats(), f = state.notesFilter || "";
  if(f && cats.indexOf(f) < 0) f = "";
  $("ntFilters").innerHTML = state.notes.length ? [["", "Todas"]]
    .concat(cats.map(function(c){ return [c, c]; }))
    .map(function(x){
      return '<button type="button" data-f="' + esc(x[0]) + '" class="' + (x[0] === f ? "on" : "") + '"' +
        (x[0] ? ' style="--c:' + ntColor(x[0]) + '"' : "") + ">" + esc(x[1]) + "</button>";
    }).join("") : "";

  var q = ntNorm(ntQuery), list = state.notes.filter(function(n){
    if(f && n.cat !== f) return false;
    return !q || ntNorm(n.title + " " + (n.cat || "") + " " + (n.body || "")).indexOf(q) >= 0;
  });
  list.sort(function(a, b){ return b.updated - a.updated; });
  ntVisible = list;
  $("ntExport").hidden = !list.length;
  $("ntCount").textContent = state.notes.length ? (list.length === state.notes.length ? "" : list.length + " de ") + state.notes.length + (state.notes.length === 1 ? " nota" : " notas") : "";

  var html = "";
  if(!state.notes.length){
    html = '<div class="rt-empty">Todavía no tenés notas.<br>Tocá «+ nota» para guardar apuntes: un tema, un resumen, una receta…</div>';
  } else if(!list.length){
    html = '<div class="rt-empty">No se encontró nada con esa búsqueda.</div>';
  } else {
    list.forEach(function(n){
      var pv = ntPreview(n.body);
      html += '<div class="rt-item nt-item" data-id="' + n.id + '" tabindex="0" role="button" style="--c:' +
        (n.cat ? ntColor(n.cat) : "var(--line-2)") + '"><div class="rt-main"><div class="rt-name">' + esc(n.title) + "</div>" +
        (pv ? '<div class="nt-pv">' + esc(pv) + "</div>" : "") +
        '<div class="rt-meta">' + ntChip(n.cat) + '<span class="nt-when">' + ntDate(n.updated) + "</span></div></div>" +
        '<span class="nt-go">›</span></div>';
    });
  }
  $("ntList").innerHTML = html;
}

function renderNoteDetail(n){
  $("ntCard").innerHTML =
    '<header class="nt-chead"><h3>' + esc(n.title) + "</h3>" + ntChip(n.cat) + "</header>" +
    '<div class="nt-cmeta">editada ' + ntDate(n.updated) + "</div>" +
    '<div class="nt-body">' + (n.body && n.body.trim() ? ntFormat(n.body) : '<p class="nt-nobody">Sin texto. Tocá «✎ editar» para escribir.</p>') + "</div>";
}

function ntOpen(id){ ntShown = id; renderNotes(); $("notes").scrollTop = 0; }
// En la ficha de una nota, tocar una tarea la tilda o destilda.
$("ntCard").addEventListener("click", function(e){
  var b = e.target.closest("[data-ln]"), n = ntShown && ntById(ntShown);
  if(!b || !n) return;
  rtChange(function(){ n.body = PlanesNotes.toggle(n.body, +b.dataset.ln); n.updated = Date.now(); });
});
PlanesNotes.tools($("ntTools"), $("ntBody"));
PlanesNotes.continueLists($("ntBody"));
function ntBack(){ ntShown = null; renderNotes(); }

$("ntSearch").addEventListener("input", function(e){ ntQuery = e.target.value; renderNotes(); });
$("ntFilters").addEventListener("click", function(e){
  var b = e.target.closest("[data-f]"); if(!b) return;
  state.notesFilter = b.dataset.f; save(); renderNotes();
});
$("ntList").addEventListener("click", function(e){
  var it = e.target.closest(".nt-item"); if(it) ntOpen(it.dataset.id);
});
$("ntList").addEventListener("keydown", function(e){
  var it = e.target.closest(".nt-item");
  if(it && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); ntOpen(it.dataset.id); }
});
$("ntBack").addEventListener("click", ntBack);
$("ntEdit").addEventListener("click", function(){ if(ntShown) ntEditOpen(ntShown); });
// Exportar: las notas que se ven (con el filtro y la búsqueda) en un archivo Markdown.
function ntExport(){
  var list = ntVisible.filter(function(n){ return ntById(n.id); }); if(!list.length) return;
  var md = "# Notas\n\n" + list.map(function(n){
    return "## " + n.title + "\n\n" + (n.cat ? "_" + n.cat + " · editada " + ntDate(n.updated) + "_" : "_editada " + ntDate(n.updated) + "_") +
      "\n\n" + (n.body || "").trim().replace(/^(\s*)(#{1,3})(?=\s)/gm, "$1##$2") + "\n";
  }).join("\n---\n\n");
  var f = state.notesFilter;
  var name = "notas" + (f ? "-" + ntNorm(f).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "") + "-" + rtKey(rtToday()) + ".md";
  var blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  var msg = "⇩ " + list.length + (list.length === 1 ? " nota exportada" : " notas exportadas");
  // En el celular, compartir deja guardarlo en Archivos / Drive o mandarlo; en la compu se descarga.
  try {
    var file = new File([blob], name, { type: "text/markdown" });
    if(isMobile() && navigator.canShare && navigator.canShare({ files: [file] })){
      navigator.share({ files: [file], title: name }).then(function(){ toast(msg); }).catch(function(){});
      return;
    }
  } catch(e){}
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  toast(msg);
}
$("ntExport").addEventListener("click", ntExport);
$("ntAdd").addEventListener("click", function(){ ntEditOpen(null); });
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape" || state.mode !== "notes" || !ntShown) return;
  if(!$("ntSheet").hidden || !$("ask").hidden || !$("notesDlg").hidden) return;
  ntBack();
});

// ---------- editor de nota ----------
function ntPaintCats(){
  var cur = ntNorm($("ntCat").value.trim());
  $("ntCats").innerHTML = ntCats().map(function(c){
    return '<button type="button" class="rt-chip' + (ntNorm(c) === cur ? " on" : "") + '" data-c="' + esc(c) + '">' + esc(c) + "</button>";
  }).join("");
}
function ntEditOpen(id){
  var n = id ? ntById(id) : null;
  ntEditing = n;
  $("ntEdTitle").textContent = n ? "Editar nota" : "Nueva nota";
  $("ntTitle").value = n ? n.title : "";
  var f = state.notesFilter;
  $("ntCat").value = n ? (n.cat || "") : (f || "");
  $("ntBody").value = n ? (n.body || "") : "";
  $("ntDel").hidden = !n;
  $("ntErr").textContent = "";
  ntPaintCats();
  $("ntSheet").hidden = false;
  setTimeout(function(){ if(!$("ntSheet").contains(document.activeElement)) (n ? $("ntBody") : $("ntTitle")).focus(); }, 30);
}
function ntEditClose(){ $("ntSheet").hidden = true; ntEditing = null; }
$("ntCat").addEventListener("input", ntPaintCats);
$("ntCats").addEventListener("click", function(e){
  var b = e.target.closest("[data-c]"); if(!b) return;
  $("ntCat").value = ntNorm($("ntCat").value.trim()) === ntNorm(b.dataset.c) ? "" : b.dataset.c;
  ntPaintCats();
});
$("ntSave").addEventListener("click", function(){
  var title = $("ntTitle").value.replace(/\s+/g, " ").trim();
  if(!title){ $("ntErr").textContent = "Poné un título."; $("ntTitle").focus(); return; }
  var cat = $("ntCat").value.replace(/\s+/g, " ").trim();
  // Misma categoría escrita distinto (mayúsculas, tildes) = la que ya existe.
  ntCats().forEach(function(c){ if(ntNorm(c) === ntNorm(cat)) cat = c; });
  var body = $("ntBody").value.replace(/\s+$/, ""), n = ntEditing, now = Date.now();
  ntEditClose();
  rtChange(function(){
    if(n){ n.title = title; n.cat = cat; n.body = body; n.updated = now; }
    else { n = { id: uid(), title: title, cat: cat, body: body, created: now, updated: now }; state.notes.push(n); }
  });
  ntOpen(n.id);
});
$("ntDel").addEventListener("click", function(){
  var n = ntEditing; if(!n) return;
  ntEditClose();
  ask({ title: "¿Borrar la nota «" + n.title + "»?", ok: "borrar", danger: true }, function(){
    if(ntShown === n.id) ntShown = null;
    rtChange(function(){ state.notes = state.notes.filter(function(x){ return x.id !== n.id; }); });
  });
});
$("ntCancel").addEventListener("click", ntEditClose);
$("ntSheet").addEventListener("click", function(e){ if(e.target === e.currentTarget) ntEditClose(); });
$("ntTitle").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("ntCat").focus(); } });
$("ntCat").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("ntBody").focus(); } });
$("ntBody").addEventListener("keydown", function(e){ if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); $("ntSave").click(); } });
document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !$("ntSheet").hidden) ntEditClose(); });

// ---------- personas ----------
// state.people: [{ id, name, contact, desc, bday ("MM-DD"), byear (año, si se sabe), created, updated }]
// Una lista simple. Los cumpleaños de los próximos 30 días van primero; el resto, por nombre.
var peQuery = "", peEditing = null;

function peById(id){ for(var i = 0; i < state.people.length; i++) if(state.people[i].id === id) return state.people[i]; return null; }
// Días que faltan para el próximo cumpleaños (0 = hoy) y cuántos cumple, si se sabe el año.
function peNext(p){
  if(!/^\d\d-\d\d$/.test(p.bday || "")) return null;
  var t = rtToday(), m = +p.bday.slice(0, 2) - 1, d = +p.bday.slice(3), y = t.getFullYear(), day = function(x){ return Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()); };
  if(day(new Date(y, m, d)) < day(t)) y++;
  return { days: Math.round((day(new Date(y, m, d)) - day(t)) / 864e5), age: p.byear ? y - p.byear : null };
}
function peBday(p){ return +p.bday.slice(3) + " de " + RT_MONTHS[+p.bday.slice(0, 2) - 1] + (p.byear ? " de " + p.byear : ""); }

function renderPeople(){
  var box = $("people");
  box.hidden = state.mode !== "people";
  if(box.hidden) return;
  var q = ntNorm(peQuery), all = state.people, list = all.filter(function(p){
    return !q || ntNorm([p.name, p.contact, p.desc, p.bday ? peBday(p) : ""].join(" ")).indexOf(q) >= 0;
  }).map(function(p){ var n = peNext(p); return { p: p, n: n, near: n && n.days <= 30 ? n.days : 99 }; });
  list.sort(function(a, b){ return a.near - b.near || a.p.name.localeCompare(b.p.name, "es"); });
  $("peCount").textContent = all.length ? (list.length === all.length ? "" : list.length + " de ") + all.length + (all.length === 1 ? " persona" : " personas") : "";
  $("peList").innerHTML = !all.length ? '<div class="rt-empty">Todavía no anotaste a nadie.<br>Tocá «+ persona» para guardar quién es y cuándo cumple.</div>'
    : !list.length ? '<div class="rt-empty">No se encontró a nadie con esa búsqueda.</div>'
    : list.map(function(x){
      var p = x.p, n = x.n, near = x.near <= 30, cu = p.bday ? '<span class="pe-bd">🎂 ' + peBday(p) + "</span>" : "";
      if(near) cu += '<span class="nt-cat">' + (n.days === 0 ? "hoy" : n.days === 1 ? "mañana" : "en " + n.days + " días") + (n.age > 0 ? " · cumple " + n.age : "") + "</span>";
      return '<div class="rt-item nt-item" data-id="' + esc(p.id) + '" tabindex="0" role="button" style="--c:' + (near ? "var(--doing)" : "var(--line-2)") + '"><div class="rt-main"><div class="rt-name">' + esc(p.name) + "</div>" +
        (p.desc ? '<div class="nt-pv pe-desc">' + esc(p.desc) + "</div>" : "") +
        (cu || p.contact ? '<div class="rt-meta">' + cu + (p.contact ? '<span class="nt-when">' + esc(p.contact) + "</span>" : "") + "</div>" : "") +
        '</div><span class="nt-go">›</span></div>';
    }).join("");
}
$("peSearch").addEventListener("input", function(e){ peQuery = e.target.value; renderPeople(); });
$("peList").addEventListener("click", function(e){ var it = e.target.closest(".nt-item"); if(it) peEditOpen(it.dataset.id); });
$("peList").addEventListener("keydown", function(e){
  var it = e.target.closest(".nt-item");
  if(it && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); peEditOpen(it.dataset.id); }
});
$("peAdd").addEventListener("click", function(){ peEditOpen(null); });

$("peMonth").innerHTML = '<option value="">–</option>' + RT_MONTHS.map(function(m, i){ return '<option value="' + (i < 9 ? "0" : "") + (i + 1) + '">' + m + "</option>"; }).join("");
function peEditOpen(id){
  var p = id ? peById(id) : null;
  peEditing = p;
  $("peEdTitle").textContent = p ? "Editar persona" : "Nueva persona";
  $("peName").value = p ? p.name : "";
  $("peDesc").value = p ? p.desc || "" : "";
  $("peContact").value = p ? p.contact || "" : "";
  $("peDay").value = p && p.bday ? +p.bday.slice(3) : "";
  $("peMonth").value = p && p.bday ? p.bday.slice(0, 2) : "";
  $("peYear").value = p && p.byear ? p.byear : "";
  $("peDel").hidden = !p;
  $("peErr").textContent = "";
  $("peSheet").hidden = false;
  if(!p) setTimeout(function(){ $("peName").focus(); }, 30);
}
function peEditClose(){ $("peSheet").hidden = true; peEditing = null; }
$("peSave").addEventListener("click", function(){
  var one = function(id){ return $(id).value.replace(/\s+/g, " ").trim(); }, bad = function(t, id){ $("peErr").textContent = t; $(id).focus(); };
  var name = one("peName"), d = one("peDay"), m = $("peMonth").value, y = one("peYear");
  if(!name) return bad("Poné un nombre.", "peName");
  if(!!d !== !!m) return bad("Para el cumpleaños hacen falta el día y el mes.", d ? "peMonth" : "peDay");
  if(d && !(+d >= 1 && +d <= new Date(2024, +m, 0).getDate())) return bad("Ese día no existe en ese mes.", "peDay");
  if(y && !d) return bad("Poné también el día y el mes.", "peDay");
  if(y && !(+y >= 1900 && +y <= new Date().getFullYear())) return bad("Revisá el año.", "peYear");
  var p = peEditing, now = Date.now(), v = { name: name, desc: $("peDesc").value.trim(), contact: one("peContact"), bday: d ? m + "-" + (+d < 10 ? "0" : "") + +d : "", byear: y ? +y : null, updated: now };
  peEditClose();
  rtChange(function(){
    if(p && peById(p.id)) Object.assign(peById(p.id), v);
    else state.people.push(Object.assign({ id: uid(), created: now }, v));
  });
});
$("peDel").addEventListener("click", function(){
  var p = peEditing; if(!p) return;
  peEditClose();
  ask({ title: "¿Borrar a «" + p.name + "»?", ok: "borrar", danger: true }, function(){
    rtChange(function(){ state.people = state.people.filter(function(x){ return x.id !== p.id; }); });
  });
});
$("peCancel").addEventListener("click", peEditClose);
$("peSheet").addEventListener("click", function(e){ if(e.target === e.currentTarget) peEditClose(); });
["peName", "peContact", "peDay", "peYear"].forEach(function(id){ $(id).addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("peSave").click(); } }); });
document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !$("peSheet").hidden) peEditClose(); });

// ---------- objetivos (SMART) ----------
// state.goals: [{ id, title, project, cat, S, A, R, kind: "num" | "rt", from, due, created,
//   num: start, target, unit, review ("none" | "week" | "month"), lastReview, checkins [{ id, date, value, note }]
//   rt:  routine (id de rutina), target (días cumplidos) }]
// Los de rutina se cuentan solos con state.routineDone; los de número con los avances anotados.
var GL_ST = {
  done: { name: "cumplido", c: "var(--done)" },
  ok:   { name: "en camino", c: "var(--doing)" },
  late: { name: "atrasado", c: "var(--paused)" },
  over: { name: "vencido", c: "var(--danger)" },
  soon: { name: "por empezar", c: "var(--todo)" }
};
var glUi = { q: "", proj: "", cat: "", sort: "due", open: null }, glEditing = null, glEdKind = "num", glEdReview = "none";

function glById(id){ for(var i = 0; i < state.goals.length; i++) if(state.goals[i].id === id) return state.goals[i]; return null; }
function glRoutine(id){ for(var i = 0; i < state.routines.length; i++) if(state.routines[i].id === id) return state.routines[i]; return null; }
function glProject(id){ for(var i = 0; i < state.projects.length; i++) if(state.projects[i].id === id) return state.projects[i]; return null; }
function glDays(a, b){ return Math.round((rtParse(b) - rtParse(a)) / 864e5); }
function glFmtD(k){ var d = rtParse(k); return d.getDate() + " " + RT_MONTHS[d.getMonth()].slice(0, 3); }
function glTodayK(){ return rtKey(rtToday()); }
function glSorted(g){ return (g.checkins || []).slice().sort(function(a, b){ return a.date.localeCompare(b.date); }); }
// Días cumplidos de la rutina entre las fechas del objetivo (hasta hoy).
function glRtDone(g, upTo){
  var end = upTo || g.due, n = 0;
  Object.keys(state.routineDone).forEach(function(k){ if(k >= g.from && k <= end && state.routineDone[k][g.routine] === true) n++; });
  return n;
}
// Días en que la rutina está programada entre dos fechas (para sugerir la meta).
function glRtScheduled(r, from, due){
  if(!r || !from || !due || due < from) return 0;
  var n = 0, d = rtParse(from), end = rtParse(due);
  while(d <= end){ if(rtOnDay(r, d)) n++; d = rtAdd(d, 1); }
  return n;
}
function glStart(g){ return g.kind === "rt" ? 0 : g.start; }
function glCurrent(g){
  if(g.kind === "rt") return glRtDone(g);
  var c = glSorted(g);
  return c.length ? c[c.length - 1].value : g.start;
}
function glPct(g){ var d = g.target - glStart(g); if(!d) return 0; return Math.max(0, Math.min(1, (glCurrent(g) - glStart(g)) / d)); }
function glExpected(g){ var tot = glDays(g.from, g.due); if(tot <= 0) return 1; return Math.max(0, Math.min(1, glDays(g.from, glTodayK()) / tot)); }
function glStatus(g){
  var p = glPct(g), t = glTodayK();
  if(p >= 1) return "done";
  if(t > g.due) return "over";
  if(t < g.from) return "soon";
  return p >= glExpected(g) - 0.08 ? "ok" : "late";
}
// Próxima revisión: una semana o un mes después de la última (o del inicio).
function glNextReview(g){
  if(g.kind !== "num" || !g.review || g.review === "none") return null;
  var b = rtParse(g.lastReview || g.from);
  if(g.review === "week") return rtKey(rtAdd(b, 7));
  var m = new Date(b.getFullYear(), b.getMonth() + 1, Math.min(b.getDate(), new Date(b.getFullYear(), b.getMonth() + 2, 0).getDate()));
  return rtKey(m);
}
function glReviewDue(g){
  var s = glStatus(g), n = glNextReview(g);
  return !!n && s !== "done" && s !== "over" && s !== "soon" && glTodayK() >= n;
}
function glSmart(g){
  return { S: !!(g.S || "").trim(),
    M: g.kind === "rt" ? !!glRoutine(g.routine) && g.target > 0 : isFinite(g.start) && isFinite(g.target) && g.start !== g.target,
    A: !!(g.A || "").trim(), R: !!(g.R || "").trim(), T: !!(g.from && g.due && g.due > g.from) };
}
function glSmartHtml(o){ return "SMART".split("").map(function(l){ return '<span class="' + (o[l] ? "ok" : "") + '">' + l + "</span>"; }).join(""); }
function glUnit(g){ return g.kind === "rt" ? "días" : g.unit; }
function glN(n, u){
  var s = Math.abs(n) >= 1000 ? Math.round(n).toLocaleString("es-AR") : String(Math.round(n * 10) / 10).replace(".", ",");
  if(u === "días" && Math.abs(n) === 1) u = "día";
  return u === "$" ? "$" + s : u === "%" ? s + "%" : s + (u ? " " + u : "");
}
function glLeft(g){ var d = glDays(glTodayK(), g.due); return d < 0 ? "venció hace " + (-d) + " d" : d === 0 ? "vence hoy" : "faltan " + d + " d"; }
function glCats(){ var o = {}; state.goals.forEach(function(g){ if(g.cat) o[g.cat] = 1; }); return Object.keys(o).sort(function(a, b){ return a.localeCompare(b, "es"); }); }
function glTags(g){
  var p = g.project && glProject(g.project), r = g.kind === "rt" && glRoutine(g.routine);
  return (p ? '<span class="gl-tag proj">▦ ' + esc(p.name) + "</span>" : "") +
    (g.cat ? '<span class="gl-tag" style="--c:' + ntColor(g.cat) + '">' + esc(g.cat) + "</span>" : "") +
    (r ? '<span class="gl-tag rtn">↻ ' + esc(r.name) + "</span>" : "") +
    (glReviewDue(g) ? '<span class="gl-tag rev">↻ toca revisar</span>' : "");
}

function renderGoals(){
  var box = $("goals");
  box.hidden = state.mode !== "goals";
  if(box.hidden) return;
  var open = glUi.open && glById(glUi.open);
  if(!open) glUi.open = null;
  $("glListView").hidden = !!open;
  $("glDetail").hidden = !open;
  if(open) return renderGoal(open);

  var projs = [], seenP = {};
  state.goals.forEach(function(g){ var p = g.project && glProject(g.project); if(p && !seenP[p.id]){ seenP[p.id] = 1; projs.push(p); } });
  projs.sort(function(a, b){ return a.name.localeCompare(b.name, "es"); });
  var cats = glCats();
  if(glUi.proj && !seenP[glUi.proj]) glUi.proj = "";
  if(glUi.cat && cats.indexOf(glUi.cat) < 0) glUi.cat = "";
  function chips(lbl, list, cur, f){
    if(!list.length) return "";
    return '<span class="gl-lbl">' + lbl + "</span>" + [["", "todos"]].concat(list).map(function(v){
      return '<button type="button" class="gl-chip' + (v[0] === cur ? " on" : "") + '" data-' + f + '="' + esc(v[0]) + '"' +
        (v[0] && f === "gc" ? ' style="--c:' + ntColor(v[0]) + '"' : "") + ">" + esc(v[1]) + "</button>";
    }).join("");
  }
  $("glFProj").innerHTML = chips("Proyecto", projs.map(function(p){ return [p.id, p.name]; }), glUi.proj, "gp");
  $("glFCat").innerHTML = chips("Categoría", cats.map(function(c){ return [c, c]; }), glUi.cat, "gc");

  var q = ntNorm(glUi.q);
  var base = state.goals.filter(function(g){
    if(glUi.proj && g.project !== glUi.proj) return false;
    if(glUi.cat && g.cat !== glUi.cat) return false;
    var p = g.project && glProject(g.project);
    return !q || ntNorm([g.title, g.cat, g.S, g.A, g.R, p ? p.name : ""].join(" ")).indexOf(q) >= 0;
  });
  var list = base;
  var rank = { over: 0, late: 1, ok: 2, soon: 3, done: 4 };
  list.sort(function(a, b){
    if(glUi.sort === "risk") return rank[glStatus(a)] - rank[glStatus(b)] || (glPct(a) - glExpected(a)) - (glPct(b) - glExpected(b));
    if(glUi.sort === "pct") return glPct(b) - glPct(a);
    if(glUi.sort === "new") return (b.created || 0) - (a.created || 0);
    var da = glStatus(a) === "done", db = glStatus(b) === "done";
    return (glReviewDue(b) - glReviewDue(a)) || (da - db) || a.due.localeCompare(b.due);
  });

  $("glList").innerHTML = !state.goals.length
    ? '<div class="rt-empty">Todavía no tenés objetivos.<br>Tocá «+ objetivo» y completá las 5 letras SMART.<br>Se pueden medir con un número o con una de tus rutinas.</div>'
    : !list.length ? '<div class="rt-empty">No hay objetivos con esos filtros.</div>'
    : list.map(function(g){
      var s = glStatus(g), p = glPct(g), e = glExpected(g), u = glUnit(g);
      return '<div class="gl-goal" data-gid="' + g.id + '" style="--sc:' + GL_ST[s].c + '" tabindex="0" role="button">' +
        '<div class="gl-head"><div class="gl-title">' + esc(g.title) + '</div><span class="gl-pill">' + GL_ST[s].name + "</span></div>" +
        '<div class="gl-bar"><i style="width:' + (p * 100) + '%"></i>' + (s === "ok" || s === "late" ? '<u style="left:calc(' + (e * 100) + '% - 1px)" title="dónde deberías estar hoy"></u>' : "") + "</div>" +
        '<div class="gl-nums"><span><b>' + glN(glCurrent(g), u) + "</b> de " + glN(g.target, u) + " · " + Math.round(p * 100) + "%</span><span>" + (s === "done" ? "✓" : glLeft(g)) + "</span></div>" +
        '<div class="gl-meta">' + glTags(g) + '<span class="gl-smart">' + glSmartHtml(glSmart(g)) + "</span></div></div>";
    }).join("");
}

// Puntos del gráfico: inicio + avances (número) o días cumplidos acumulados (rutina).
function glPoints(g){
  var pts = [{ date: g.from, value: glStart(g) }];
  if(g.kind === "rt"){
    var n = 0;
    Object.keys(state.routineDone).filter(function(k){ return k >= g.from && k <= g.due && state.routineDone[k][g.routine] === true; }).sort().forEach(function(k){ n++; pts.push({ date: k, value: n }); });
  } else pts = pts.concat(glSorted(g));
  return pts;
}
function glChart(g){
  var W = 300, H = 120, P = { l: 4, r: 4, t: 10, b: 16 };
  var pts = glPoints(g), t0 = rtParse(g.from), t1 = rtParse(g.due), tk = glTodayK();
  var lastD = pts[pts.length - 1].date; if(lastD > g.due) t1 = rtParse(lastD);
  var vs = pts.map(function(p){ return p.value; }).concat([glStart(g), g.target]);
  var lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs); if(hi === lo) hi = lo + 1;
  function x(k){ var r = (rtParse(k) - t0) / Math.max(1, t1 - t0); return P.l + Math.max(0, Math.min(1, r)) * (W - P.l - P.r); }
  function y(v){ return P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b); }
  var c = GL_ST[glStatus(g)].c, tx = x(tk);
  var out = '<svg class="gl-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Avance en el tiempo">' +
    '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y(g.target) + '" y2="' + y(g.target) + '" stroke="#262e39" stroke-width="1"/>' +
    '<text x="' + (W - P.r) + '" y="' + (y(g.target) - 3) + '" text-anchor="end">meta ' + esc(glN(g.target, glUnit(g))) + "</text>" +
    '<line x1="' + x(g.from) + '" y1="' + y(glStart(g)) + '" x2="' + x(g.due) + '" y2="' + y(g.target) + '" stroke="#4b5563" stroke-width="1.4" stroke-dasharray="4 3"/>';
  if(tk >= g.from && rtParse(tk) <= t1) out += '<line x1="' + tx + '" x2="' + tx + '" y1="' + P.t + '" y2="' + (H - P.b) + '" stroke="#e3c341" stroke-width="1" opacity=".5"/>' + (tx > 40 && tx < W - 40 ? '<text x="' + tx + '" y="' + (H - 5) + '" text-anchor="middle" fill="#e3c341">hoy</text>' : "");
  out += '<path d="' + pts.map(function(p, i){ return (i ? "L" : "M") + x(p.date).toFixed(1) + " " + y(p.value).toFixed(1); }).join(" ") + '" fill="none" stroke="' + c + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
  if(pts.length < 40) pts.forEach(function(p){ out += '<circle cx="' + x(p.date) + '" cy="' + y(p.value) + '" r="2.6" fill="' + c + '"/>'; });
  out += '<text x="' + P.l + '" y="' + (H - 5) + '">' + glFmtD(g.from) + '</text><text x="' + (W - P.r) + '" y="' + (H - 5) + '" text-anchor="end">' + glFmtD(rtKey(t1)) + "</text></svg>";
  return out + '<div class="gl-legend"><span><i></i>tu avance</span><span><i class="ideal"></i>ritmo ideal</span></div>';
}
function glPace(g){
  var s = glStatus(g), u = glUnit(g), cur = glCurrent(g), rem = g.target - cur, dl = glDays(glTodayK(), g.due);
  if(s === "done") return '<div><b style="color:var(--done)">✓</b><span>cumplido</span></div><div><b>' + glN(cur, u) + "</b><span>logrado</span></div><div><b>" + glN(g.target, u) + "</b><span>meta</span></div>";
  var should = glStart(g) + (g.target - glStart(g)) * glExpected(g), diff = cur - should, sign = g.target > glStart(g) ? 1 : -1;
  return "<div><b>" + glN(Math.abs(rem), u) + "</b><span>faltan</span></div>" +
    "<div><b>" + (dl < 0 ? "–" : glN(Math.abs(rem) / (Math.max(dl, 1) / 7), u)) + "</b><span>por semana</span></div>" +
    '<div><b style="color:' + (diff * sign >= 0 ? "var(--done)" : "var(--paused)") + '">' + (diff * sign >= 0 ? "+" : "−") + glN(Math.abs(diff), u) + "</b><span>vs. ideal hoy</span></div>";
}
function renderGoal(g){
  var s = glStatus(g), ok = glSmart(g), p = glPct(g), u = glUnit(g), r = g.kind === "rt" && glRoutine(g.routine);
  var L = { S: ["Específico", g.S], A: ["Alcanzable", g.A], R: ["Relevante", g.R],
    M: ["Medible", g.kind === "rt" ? (r ? "Cumplir «" + r.name + "» " + g.target + " días" : "") : ok.M ? "De " + glN(g.start, g.unit) + " a " + glN(g.target, g.unit) : ""],
    T: ["Temporal", g.from && g.due ? "Del " + glFmtD(g.from) + " al " + glFmtD(g.due) + " (" + glDays(g.from, g.due) + " días)" : ""] };
  var h = '<div class="gl-card" style="--sc:' + GL_ST[s].c + '">' +
      '<div class="gl-dtitle"><h3>' + esc(g.title) + '</h3><span class="gl-pill">' + GL_ST[s].name + "</span></div>" +
      '<div class="gl-meta">' + glTags(g) + "<span>" + (s === "done" ? "cumplido" : glLeft(g)) + "</span></div>" +
      '<div class="gl-big"><b>' + Math.round(p * 100) + "%</b><span>" + glN(glCurrent(g), u) + " de " + glN(g.target, u) + "</span></div>" +
      glChart(g) + "</div>" +
    '<div class="gl-card"><div class="gl-pace">' + glPace(g) + "</div></div>";

  if(g.kind === "rt"){
    var sched = r ? glRtScheduled(r, g.from, g.due) : 0;
    h += '<div class="gl-card"><div class="gl-sec">Seguimiento</div><div class="gl-rtinfo">' +
      (r ? "Se cuenta solo con los días que marcás <b>" + esc(r.name) + "</b> en Rutinas.<br>Llevás <b>" + glRtDone(g) + "</b> de <b>" + g.target + "</b> días · la rutina está programada " + sched + " días en este período."
         : "La rutina de este objetivo ya no existe. Tocá ✎ editar para elegir otra.") +
      '</div><div class="gl-quick"><button type="button" id="glToRt">↻ ir a Rutinas</button></div></div>';
  } else {
    var hist = glSorted(g).reverse(), asc = hist.slice().reverse(), sgn = g.target >= g.start ? 1 : -1, span = Math.abs(g.target - g.start);
    var step = span >= 100 ? null : span <= 2 ? 0.1 : span <= 20 ? 1 : 5;
    var nx = glNextReview(g);
    h += '<div class="gl-card"><div class="gl-sec">Registrar avance</div>' +
      (nx ? '<div class="gl-due">' + (glReviewDue(g) ? "↻ Toca revisar: anotá el número de hoy (aunque no haya cambiado)." : "Revisión " + (g.review === "week" ? "semanal" : "mensual") + " · la próxima es el " + glFmtD(nx)) + "</div>" : "") +
      '<div class="gl-ci"><input type="number" id="glCiVal" step="any" inputmode="decimal" placeholder="' + esc(glN(glCurrent(g), "")) + '" aria-label="Valor de hoy">' +
      '<input type="text" id="glCiNote" maxlength="80" placeholder="nota (qué funcionó, qué cambiar)" aria-label="Nota"><button type="button" class="btn primary" id="glCiAdd">＋</button></div>' +
      (step ? '<div class="gl-quick">' + [1, 2, 5].map(function(m){ var v = Math.round((glCurrent(g) + sgn * step * m) * 10) / 10; return '<button type="button" data-gv="' + v + '">' + (sgn > 0 ? "+" : "−") + glN(step * m, g.unit) + "</button>"; }).join("") +
        '<button type="button" data-gv="' + glCurrent(g) + '">= sin cambios</button></div>' : "") +
      '<div class="gl-hist">' + (hist.length ? hist.map(function(c){
        var i = asc.indexOf(c), prev = i > 0 ? asc[i - 1].value : g.start, d = c.value - prev;
        return '<div class="gl-hi"><span class="d">' + (c.date === glTodayK() ? "hoy" : glFmtD(c.date)) + '</span><span class="v ' + (d ? (d * sgn > 0 ? "up" : "down") : "") + '">' + glN(c.value, g.unit) +
          '</span><span class="n">' + (d ? (d > 0 ? "+" : "−") + glN(Math.abs(d), "") + " " : "") + esc(c.note || "") + '</span><button type="button" data-gdel="' + c.id + '" aria-label="Borrar registro">×</button></div>';
      }).join("") : '<div class="rt-empty" style="padding:14px">Sin registros todavía. Anotá tu primer avance.</div>') + "</div></div>";
  }
  h += '<div class="gl-card"><div class="gl-sec">SMART <span class="gl-smart">' + glSmartHtml(ok) + "</span></div>" +
    "SMART".split("").map(function(l){
      return '<div class="gl-sm"><span class="gl-L' + (ok[l] ? " ok" : "") + '">' + l + "</span><div><small>" + L[l][0] + "</small><p" + (L[l][1] ? ">" + esc(L[l][1]) : ' class="no">sin completar — tocá ✎ editar') + "</p></div></div>";
    }).join("") + "</div>";
  $("glBody").innerHTML = h;
}

function glOpen(id){ glUi.open = id; renderGoals(); $("goals").scrollTop = 0; }
function glAddCheckin(v){
  var g = glById(glUi.open); if(!g) return;
  if(v === "" || v == null || !isFinite(+v)){ $("glCiVal").focus(); return; }
  var was = glStatus(g), note = $("glCiNote").value.trim();
  rtChange(function(){
    g.checkins = g.checkins || [];
    g.checkins.push({ id: uid(), date: glTodayK(), value: +v, note: note });
    g.lastReview = glTodayK();
  });
  var now = glStatus(g);
  toast(now === "done" && was !== "done" ? "🎉 ¡Objetivo cumplido!" : now === "ok" && was === "late" ? "✓ Volviste a estar en camino" : "✓ Avance anotado");
}

$("glSearch").addEventListener("input", function(e){ glUi.q = e.target.value; renderGoals(); });
$("glListView").addEventListener("click", function(e){
  var b;
  if((b = e.target.closest("[data-gp]"))){ glUi.proj = b.dataset.gp; return renderGoals(); }
  if((b = e.target.closest("[data-gc]"))){ glUi.cat = b.dataset.gc; return renderGoals(); }
  if((b = e.target.closest(".gl-goal"))) glOpen(b.dataset.gid);
});
$("glList").addEventListener("keydown", function(e){
  var g = e.target.closest(".gl-goal");
  if(g && (e.key === "Enter" || e.key === " ")){ e.preventDefault(); glOpen(g.dataset.gid); }
});
$("glBack").addEventListener("click", function(){ glUi.open = null; renderGoals(); });
$("glEdit").addEventListener("click", function(){ glEditOpen(glById(glUi.open)); });
$("glAdd").addEventListener("click", function(){ glEditOpen(null); });
$("glBody").addEventListener("click", function(e){
  var b;
  if(e.target.id === "glCiAdd") return glAddCheckin($("glCiVal").value);
  if(e.target.id === "glToRt"){ state.mode = "routines"; save(); renderAll(); return; }
  if((b = e.target.closest("[data-gv]"))) return glAddCheckin(b.dataset.gv);
  if((b = e.target.closest("[data-gdel]"))){
    var g = glById(glUi.open), id = b.dataset.gdel;
    rtChange(function(){ g.checkins = g.checkins.filter(function(c){ return c.id !== id; }); });
    toast("Registro borrado");
  }
});
$("glBody").addEventListener("keydown", function(e){
  if(e.key === "Enter" && (e.target.id === "glCiVal" || e.target.id === "glCiNote")){ e.preventDefault(); glAddCheckin($("glCiVal").value); }
});
document.addEventListener("keydown", function(e){
  if(e.key !== "Escape" || state.mode !== "goals") return;
  if(!$("glSheet").hidden){ glEditClose(); return; }
  if(glUi.open && $("ask").hidden){ glUi.open = null; renderGoals(); }
});

// ---------- editor de objetivo ----------
function glRead(){
  var kind = glEdKind;
  var o = { title: $("glTitle").value.replace(/\s+/g, " ").trim(), project: $("glProj").value || null, cat: $("glCat").value.replace(/\s+/g, " ").trim(),
    S: $("glS").value.trim(), A: $("glA").value.trim(), R: $("glR").value.trim(), kind: kind, from: $("glFrom").value, due: $("glDue").value };
  if(kind === "rt"){ o.routine = $("glRoutine").value || null; o.target = Math.round(+$("glRtTarget").value) || 0; }
  else {
    o.start = $("glStart").value === "" ? NaN : +$("glStart").value;
    o.target = $("glTarget").value === "" ? NaN : +$("glTarget").value;
    o.unit = $("glUnit").value.trim(); o.review = glEdReview;
  }
  return o;
}
function glPaint(){
  var o = glRead(), ok = glSmart(o);
  $("glEdSmart").innerHTML = glSmartHtml(ok);
  Array.prototype.forEach.call(document.querySelectorAll(".gl-letter"), function(el){ el.classList.toggle("ok", ok[el.dataset.l]); });
  Array.prototype.forEach.call($("glKind").children, function(b){ b.classList.toggle("on", b.dataset.k === glEdKind); });
  Array.prototype.forEach.call($("glReview").children, function(b){ b.classList.toggle("on", b.dataset.r === glEdReview); });
  $("glMNum").hidden = glEdKind !== "num";
  $("glMRt").hidden = glEdKind !== "rt";
  var r = glRoutine(o.routine);
  $("glRtHint").textContent = !state.routines.length ? "Todavía no tenés rutinas. Creala primero en ↻ Rutinas." :
    r ? "«" + r.name + "» está programada " + glRtScheduled(r, o.from, o.due) + " días entre esas fechas. Los días que la marques cuentan solos." : "";
  var cur = ntNorm($("glCat").value);
  $("glCats").innerHTML = glCats().map(function(c){ return '<button type="button" class="rt-chip' + (ntNorm(c) === cur ? " on" : "") + '" data-gcat="' + esc(c) + '">' + esc(c) + "</button>"; }).join("");
}
// Si la meta de días está vacía (o era la sugerida), se completa con los días programados.
function glSuggestTarget(){
  var o = glRead(), r = glRoutine(o.routine); if(!r) return;
  var n = glRtScheduled(r, o.from, o.due), inp = $("glRtTarget");
  if(!inp.value || inp.dataset.auto === "1"){ inp.value = n || ""; inp.dataset.auto = "1"; }
}
function glEditOpen(g){
  glEditing = g || null;
  $("glEdTitle").textContent = g ? "Editar objetivo" : "Nuevo objetivo";
  $("glProj").innerHTML = '<option value="">— ninguno —</option>' + state.projects.slice().sort(function(a, b){ return a.name.localeCompare(b.name, "es"); })
    .map(function(p){ return '<option value="' + p.id + '">' + esc(p.name) + "</option>"; }).join("");
  $("glProj").value = g ? (g.project && glProject(g.project) ? g.project : "") : (glUi.proj || "");
  $("glRoutine").innerHTML = state.routines.length ? state.routines.map(function(r){ return '<option value="' + r.id + '">' + esc(r.name) + "</option>"; }).join("") : '<option value="">(no hay rutinas)</option>';
  $("glTitle").value = g ? g.title : "";
  $("glCat").value = g ? g.cat || "" : glUi.cat || "";
  $("glS").value = g ? g.S || "" : ""; $("glA").value = g ? g.A || "" : ""; $("glR").value = g ? g.R || "" : "";
  glEdKind = g ? g.kind : "num";
  glEdReview = g && g.kind === "num" ? g.review || "none" : "week";
  $("glStart").value = g && g.kind === "num" ? g.start : ""; $("glTarget").value = g && g.kind === "num" ? g.target : ""; $("glUnit").value = g && g.kind === "num" ? g.unit || "" : "";
  if(g && g.kind === "rt" && glRoutine(g.routine)) $("glRoutine").value = g.routine;
  $("glRtTarget").value = g && g.kind === "rt" ? g.target : ""; $("glRtTarget").dataset.auto = g ? "0" : "1";
  var t = rtToday();
  $("glFrom").value = g ? g.from : rtKey(t); $("glDue").value = g ? g.due : rtKey(rtAdd(t, 30));
  $("glDel").hidden = !g; $("glErr").textContent = "";
  if(!g) glSuggestTarget();
  glPaint();
  $("glSheet").hidden = false;
  $("glSheet").querySelector(".rt-box").scrollTop = 0;
  setTimeout(function(){ if(!$("glSheet").contains(document.activeElement)) $("glTitle").focus(); }, 30);
}
function glEditClose(){ $("glSheet").hidden = true; glEditing = null; }
["glTitle", "glCat", "glS", "glA", "glR", "glStart", "glTarget", "glUnit", "glRtTarget", "glFrom", "glDue", "glRoutine", "glProj"].forEach(function(id){
  $(id).addEventListener("input", function(){
    if(id === "glRtTarget") $("glRtTarget").dataset.auto = "0";
    if(id === "glFrom" || id === "glDue" || id === "glRoutine") glSuggestTarget();
    glPaint();
  });
});
$("glRoutine").addEventListener("change", function(){ glSuggestTarget(); glPaint(); });
$("glKind").addEventListener("click", function(e){ var b = e.target.closest("[data-k]"); if(!b) return; glEdKind = b.dataset.k; if(glEdKind === "rt") glSuggestTarget(); glPaint(); });
$("glReview").addEventListener("click", function(e){ var b = e.target.closest("[data-r]"); if(!b) return; glEdReview = b.dataset.r; glPaint(); });
$("glCats").addEventListener("click", function(e){
  var b = e.target.closest("[data-gcat]"); if(!b) return;
  $("glCat").value = ntNorm($("glCat").value) === ntNorm(b.dataset.gcat) ? "" : b.dataset.gcat; glPaint();
});
$("glSave").addEventListener("click", function(){
  var o = glRead(), err = "";
  if(!o.title) err = "Poné el objetivo.";
  else if(o.kind === "num" && (!isFinite(o.start) || !isFinite(o.target))) err = "M: completá dónde empezás y la meta (números).";
  else if(o.kind === "num" && o.start === o.target) err = "M: la meta tiene que ser distinta del inicio.";
  else if(o.kind === "rt" && !glRoutine(o.routine)) err = "M: elegí una rutina (si no tenés, creala en ↻ Rutinas).";
  else if(o.kind === "rt" && !(o.target > 0)) err = "M: ¿cuántos días querés cumplirla?";
  else if(!o.from || !o.due) err = "T: completá las dos fechas.";
  else if(o.due <= o.from) err = "T: la fecha límite tiene que ser después del inicio.";
  if(err){ $("glErr").textContent = err; return; }
  // Misma categoría escrita distinto (mayúsculas, tildes) = la que ya existe.
  glCats().forEach(function(c){ if(ntNorm(c) === ntNorm(o.cat)) o.cat = c; });
  var g = glEditing;
  glEditClose();
  rtChange(function(){
    if(g){
      if(o.kind === "rt"){ delete g.start; delete g.unit; delete g.review; delete g.lastReview; }
      else delete g.routine;
      Object.assign(g, o);
      if(o.kind === "num" && !g.checkins) g.checkins = [];
    } else {
      g = Object.assign({ id: uid(), created: Date.now() }, o);
      if(o.kind === "num") g.checkins = [];
      state.goals.push(g);
    }
  });
  glOpen(g.id);
});
$("glDel").addEventListener("click", function(){
  var g = glEditing; if(!g) return;
  glEditClose();
  ask({ title: "¿Borrar el objetivo «" + g.title + "» y sus registros?", ok: "borrar", danger: true }, function(){
    if(glUi.open === g.id) glUi.open = null;
    rtChange(function(){ state.goals = state.goals.filter(function(x){ return x.id !== g.id; }); });
  });
});
$("glCancel").addEventListener("click", glEditClose);
$("glSheet").addEventListener("click", function(e){ if(e.target === e.currentTarget) glEditClose(); });
$("glTitle").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("glS").focus(); } });

// ---------- cuenta y sincronización (Supabase) ----------
// Una fila por persona en planes_datos (ver supabase/7-planes.sql) con
// { portfolios, programs, projects, routines, routineDone, notes, goals, aprender }. Lo demás (vista elegida, pliegues) queda en el navegador.
var CFG = window.APP_CONFIG || {};
var REMOTE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
var sb = (REMOTE && window.supabase && window.supabase.createClient)
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey)
  : null;
var user = null;
var sync = { at: null, timer: null, busy: false, pending: false };

function setSync(text){ $("syncState").textContent = text; }

function payload(){ return { portfolios: state.portfolios, programs: state.programs, projects: state.projects, routines: state.routines, routineDone: state.routineDone, today: state.today, tdLists: state.tdLists, rtGroups: state.rtGroups, notes: state.notes, goals: state.goals, people: state.people, aprender: state.aprender }; }

// Reemplaza programas y proyectos por los de otra copia, conservando la vista local.
function applyData(d){
  state.portfolios = Array.isArray(d.portfolios) ? d.portfolios : [];
  state.programs = Array.isArray(d.programs) ? d.programs : [];
  state.projects = Array.isArray(d.projects) ? d.projects : [];
  state.routines = Array.isArray(d.routines) ? d.routines : [];
  state.routineDone = d.routineDone && typeof d.routineDone === "object" ? d.routineDone : {};
  state.today = Array.isArray(d.today) ? d.today : [];
  state.tdLists = d.tdLists;
  state.rtGroups = d.rtGroups;
  normalizeData();
  state.notes = Array.isArray(d.notes) ? d.notes : [];
  state.goals = Array.isArray(d.goals) ? d.goals : [];
  state.people = peData(d.people);
  state.aprender = aprData(d.aprender);
  if(window.PlanesAprender) window.PlanesAprender.reload();
  if(!proj()) state.current = state.projects[0] ? state.projects[0].id : null;
  hist = []; fut = []; sel = null;
  try { localStorage.setItem(storeKey, JSON.stringify(state)); } catch(e){}
  renderAll();
}

function schedulePush(){
  sync.pending = true;
  setSync("guardando…");
  clearTimeout(sync.timer);
  sync.timer = setTimeout(push, 800);
}

function push(){
  if(!user) return;
  if(sync.busy){ clearTimeout(sync.timer); sync.timer = setTimeout(push, 500); return; }
  sync.busy = true; sync.pending = false;
  sb.from("planes_datos").upsert({ user_id: user.id, data: payload() })
    .select("updated_at").single()
    .then(function(r){
      sync.busy = false;
      if(r.error) throw r.error;
      sync.at = r.data.updated_at;
      if(!sync.pending) setSync("guardado ✓");
    })
    .catch(function(){
      sync.busy = false;
      sync.pending = true;
      setSync("sin conexión · se guarda al volver");
      clearTimeout(sync.timer);
      sync.timer = setTimeout(push, 15000);
    });
}

// Trae la versión de la nube si otro dispositivo la cambió (y acá no hay cambios sin subir).
function pull(){
  if(!user || sync.pending || sync.busy || editing || drag || !$("glSheet").hidden || !$("ntSheet").hidden || !$("peSheet").hidden) return;
  if(window.PlanesAprender && window.PlanesAprender.busy()) return;
  sb.from("planes_datos").select("updated_at").eq("user_id", user.id).maybeSingle().then(function(r){
    if(r.error || !r.data || r.data.updated_at === sync.at) return;
    return sb.from("planes_datos").select("data, updated_at").eq("user_id", user.id).single().then(function(r2){
      if(r2.error || sync.pending || sync.busy || editing || drag) return;
      sync.at = r2.data.updated_at;
      applyData(r2.data.data || {});
      setSync("actualizado ✓");
    });
  }).catch(function(){});
}

function onSession(s){
  user = s ? s.user : null;
  $("auth").hidden = !!user;
  $("account").hidden = !user;
  if(!user){
    // Sin sesión: no dejar a la vista datos de la cuenta anterior.
    storeKey = KEY; sync.at = null; clearTimeout(sync.timer); sync.pending = false;
    state.portfolios = []; state.programs = []; state.projects = []; state.routines = []; state.routineDone = {}; state.today = []; state.tdLists = [{ id: "principal", name: "Principal" }]; state.rtGroups = [{ id: "principal", name: "Personal" }]; state.notes = []; state.goals = []; state.people = []; state.current = null; state.aprender = { skills: [], current: null };
    if(window.PlanesAprender) window.PlanesAprender.reload();
    hist = []; fut = []; sel = null;
    renderAll();
    return;
  }
  $("accountEmail").textContent = user.email || "";
  avCurrent().then(function(sub){ $("rtBell").classList.toggle("on", !!sub); }).catch(function(){});
  storeKey = KEY + ":" + user.id;
  var cached = readStore(storeKey);
  if(cached){
    // Lo que se eligió en este dispositivo (proyecto, pestaña de portfolio, filtros…) se mantiene al volver a entrar.
    ["current", "portfolioTab", "tdPort", "tdList", "rtGroup", "rtAll", "sideCollapsed", "rtView", "highlight", "looseOpen", "notesFilter"].forEach(function(k){
      if(cached[k] !== undefined) state[k] = cached[k];
    });
    applyData(cached);
    applySide();
  }
  setSync("sincronizando…");
  sb.from("planes_datos").select("data, updated_at").eq("user_id", user.id).maybeSingle().then(function(r){
    if(r.error) throw r.error;
    if(r.data){
      sync.at = r.data.updated_at;
      applyData(r.data.data || {});
      setSync("guardado ✓");
      return;
    }
    // Primera vez con esta cuenta: se sube lo que haya en este navegador
    // (lo que se usó sin cuenta, o el proyecto de muestra).
    var local = cached || readStore(KEY) || load();
    applyData(local);
    push();
    try { localStorage.removeItem(KEY); } catch(e){}
  }).catch(function(){
    setSync("sin conexión · usando la copia de este dispositivo");
  });
}

// ---------- login ----------
function authMsg(text, ok){ $("authMsg").textContent = text || ""; $("authMsg").classList.toggle("ok", !!ok); }
function authErrorText(err){
  var m = (err && err.message) || "";
  if(/invalid login/i.test(m)) return "Email o contraseña incorrectos.";
  if(/not confirmed/i.test(m)) return "Confirmá tu email antes de entrar (revisá tu casilla).";
  if(/already registered/i.test(m)) return "Ese email ya tiene cuenta. Probá con Entrar.";
  if(/password/i.test(m)) return "La contraseña tiene que tener al menos 6 caracteres.";
  return "No se pudo conectar. Probá de nuevo.";
}
function credentials(){
  var email = $("authEmail").value.trim(), password = $("authPass").value;
  if(!email || password.length < 6){ authMsg("Poné tu email y una contraseña de al menos 6 caracteres."); return null; }
  return { email: email, password: password };
}
function signIn(){
  var c = credentials(); if(!c) return;
  authMsg("Entrando…", true);
  sb.auth.signInWithPassword(c).then(function(r){ if(r.error) authMsg(authErrorText(r.error)); });
}
$("signInBtn").addEventListener("click", signIn);
$("authPass").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); signIn(); } });
$("authEmail").addEventListener("keydown", function(e){ if(e.key === "Enter"){ e.preventDefault(); $("authPass").focus(); } });
$("signUpBtn").addEventListener("click", function(){
  var c = credentials(); if(!c) return;
  authMsg("Creando cuenta…", true);
  sb.auth.signUp({ email: c.email, password: c.password, options: { emailRedirectTo: location.origin + location.pathname } })
    .then(function(r){
      if(r.error) authMsg(authErrorText(r.error));
      else if(!r.data.session) authMsg("Te mandamos un email para confirmar la cuenta. Después volvé y entrá.", true);
    });
});
$("googleBtn").addEventListener("click", function(){
  authMsg("Abriendo Google…", true);
  sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: "select_account" } } })
    .then(function(r){ if(r.error) authMsg("No se pudo abrir Google. Probá de nuevo."); });
});
$("signOut").addEventListener("click", function(){
  closeSideMobile();
  var out = function(){ sb.auth.signOut(); };
  if(sync.pending || sync.busy){
    ask({ title: "Hay cambios que todavía no se subieron. Si salís ahora se pierden. ¿Salir igual?", ok: "salir", danger: true }, out);
  } else out();
});

renderAll();

if(REMOTE){
  if(!sb){
    $("auth").hidden = false;
    authMsg("No se pudo cargar Supabase. Revisá tu conexión y recargá la página.");
    $("signInBtn").disabled = $("signUpBtn").disabled = true;
  } else {
    // Mientras se sabe si hay sesión, no mostrar datos locales de nadie.
    state.portfolios = []; state.programs = []; state.projects = []; state.routines = []; state.routineDone = {}; state.today = []; state.tdLists = [{ id: "principal", name: "Principal" }]; state.rtGroups = [{ id: "principal", name: "Personal" }]; state.notes = []; state.goals = []; state.people = []; state.current = null; state.aprender = { skills: [], current: null };
    if(window.PlanesAprender) window.PlanesAprender.reload();
    renderAll();
    var params = new URLSearchParams(location.hash.slice(1) + "&" + location.search.slice(1));
    if(params.get("error_description")){
      authMsg("No se pudo entrar: " + params.get("error_description").replace(/\+/g, " "));
      history.replaceState(null, "", location.pathname);
    }
    fetch(CFG.supabaseUrl + "/auth/v1/settings", { headers: { apikey: CFG.supabaseAnonKey } })
      .then(function(r){ return r.json(); })
      .then(function(st){ $("googleBtn").hidden = !(st && st.external && st.external.google); })
      .catch(function(){});
    var currentUserId;
    sb.auth.onAuthStateChange(function(event, s){
      var id = s ? s.user.id : null;
      if(id === currentUserId) return;
      currentUserId = id;
      // Supabase recomienda no llamar a la API dentro de este callback.
      setTimeout(function(){ onSession(s); }, 0);
    });
    document.addEventListener("visibilitychange", function(){ if(document.visibilityState === "visible") pull(); });
    window.addEventListener("focus", pull);
    window.addEventListener("online", function(){ if(sync.pending) push(); else pull(); });
    setInterval(function(){ if(document.visibilityState === "visible") pull(); }, 30000);
  }
}
})();
