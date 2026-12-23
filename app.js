(function(){
  "use strict";

  var STORAGE_KEY = "libro-gastos:v1";

  var CATEGORY_SEED = [
    {id:"cat-comida", name:"Comida"},
    {id:"cat-disfrute", name:"Disfrute"},
    {id:"cat-salud", name:"Salud"},
    {id:"cat-transporte", name:"Transporte"},
    {id:"cat-vivienda", name:"Vivienda"},
    {id:"cat-otros", name:"Otros"}
  ];

  // Montos escritos a mano: en iPhone en español el teclado trae coma, así que se aceptan
  // "12,50", "12.50", "1.500" (mil quinientos) y "1.500,75". Devuelve NaN si no es un número.
  function parseAmount(v){
    var t = String(v == null ? "" : v).trim().replace(/\s|\$/g, "");
    if(!t) return NaN;
    if(t.indexOf(",") !== -1) t = t.replace(/\./g, "").replace(",", ".");
    else if(/^-?\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
    return /^-?\d*\.?\d+$/.test(t) ? parseFloat(t) : NaN;
  }

  // Fecha local (no UTC): en Uruguay, después de las 21 toISOString ya da el día siguiente.
  function localDateStr(d){
    function pad(n){ return (n < 10 ? "0" : "") + n; }
    return d.getFullYear() + "-" + pad(d.getMonth()+1) + "-" + pad(d.getDate());
  }
  function todayStr(){
    return localDateStr(new Date());
  }
  function daysAgo(n){
    var d = new Date();
    d.setDate(d.getDate()-n);
    return localDateStr(d);
  }
  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c];
    });
  }
  function uid(){
    if(window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function(c){
      var r = Math.random()*16|0;
      return (c === "x" ? r : (r&0x3|0x8)).toString(16);
    });
  }
  function capitalize(t){ t = String(t || ""); return t.charAt(0).toUpperCase() + t.slice(1); }
  function money(n){
    var v = Number(n)||0;
    return "$" + v.toLocaleString("es-UY", {minimumFractionDigits:0, maximumFractionDigits:0});
  }

  function seedData(){
    var me = {id:"me", name:"Vos"};
    var partner = {id:"partner", name:"Ana"};
    var group = {id:"g-casa", name:"Casa", memberIds:["me","partner"]};

    var expenses = [
      {id:uid(), date:daysAgo(1), amount:1450, categoryId:"cat-comida", description:"Supermercado", scope:"compartido", groupId:"g-casa", paidBy:"me", splitType:"equitativo"},
      {id:uid(), date:daysAgo(1), amount:600, categoryId:"cat-disfrute", description:"Cine", scope:"personal", paidBy:"me"},
      {id:uid(), date:daysAgo(3), amount:3200, categoryId:"cat-vivienda", description:"Alquiler", scope:"compartido", groupId:"g-casa", paidBy:"partner", splitType:"equitativo"},
      {id:uid(), date:daysAgo(4), amount:890, categoryId:"cat-transporte", description:"Nafta", scope:"personal", paidBy:"me"},
      {id:uid(), date:daysAgo(6), amount:2200, categoryId:"cat-salud", description:"Farmacia", scope:"personal", paidBy:"me"},
      {id:uid(), date:daysAgo(2), amount:1800, categoryId:"cat-disfrute", description:"Salida", scope:"compartido", groupId:"g-casa", paidBy:"me", splitType:"completo", owedBy:"partner"},
      {id:uid(), date:todayStr(), amount:520, categoryId:"cat-comida", description:"Pan", scope:"personal", paidBy:"me"}
    ];
    // Meses anteriores, para que el resumen mensual tenga historia (cada mes quedó saldado).
    var settlements = [];
    // Fecha en el mes de hace m meses (día fijo), así cada ejemplo cae en un mes distinto.
    function monthsAgo(m, day){
      var d = new Date();
      return localDateStr(new Date(d.getFullYear(), d.getMonth() - m, day));
    }
    [[1, 5200, 3100], [2, 4300, 2600], [3, 6100, 3300], [4, 3900, 2900], [5, 4700, 3500]].forEach(function(m){
      var base = monthsAgo(m[0], 8);
      var meNet = (m[0] % 2 ? m[1] / 2 : -m[1] / 2) - 1600;
      settlements.push(meNet < 0
        ? {id:uid(), groupId:"g-casa", from:"me", to:"partner", amount:-meNet, date:monthsAgo(m[0], 26)}
        : {id:uid(), groupId:"g-casa", from:"partner", to:"me", amount:meNet, date:monthsAgo(m[0], 26)});
      expenses.push(
        {id:uid(), date:base, amount:m[1], categoryId:"cat-comida", description:"Supermercado", scope:"compartido", groupId:"g-casa", paidBy:m[0] % 2 ? "me" : "partner", splitType:"equitativo"},
        {id:uid(), date:base, amount:3200, categoryId:"cat-vivienda", description:"Alquiler", scope:"compartido", groupId:"g-casa", paidBy:"partner", splitType:"equitativo"},
        {id:uid(), date:base, amount:m[2], categoryId:m[0] % 2 ? "cat-transporte" : "cat-disfrute", description:m[0] % 2 ? "Nafta" : "Salida", scope:"personal", paidBy:"me"}
      );
    });

    var debts = [
      {id:uid(), kind:"gasto", date:daysAgo(2), amount:1000, description:"Zapatillas", categoryId:"cat-otros",
        creditor:{name:"Ana"}, debtor:{me:true}},
      {id:uid(), kind:"prestamo", date:daysAgo(5), amount:500, description:"", categoryId:null,
        creditor:{me:true}, debtor:{name:"Papá"}}
    ];

    return {
      members:[me, partner],
      groups:[group],
      categories: CATEGORY_SEED,
      expenses: expenses,
      settlements: settlements,
      debts: debts,
      seeded: true
    };
  }

  function load(){
    try{
      var raw = localStorage.getItem(STORAGE_KEY);
      if(!raw) return seedData();
      var parsed = JSON.parse(raw);
      if(!parsed || !parsed.members) return seedData();
      if(!parsed.settlements) parsed.settlements = [];
      if(!parsed.debts) parsed.debts = [];
      return parsed;
    }catch(e){
      return seedData();
    }
  }
  function save(){
    try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }catch(e){}
  }

  function emptyState(){
    return {members:[{id:"me", name:"Vos"}], groups:[], categories:CATEGORY_SEED, expenses:[], settlements:[], debts:[], people:[]};
  }

  // ---------------- Supabase ----------------
  // Si config.js tiene URL y clave, los datos viven en Supabase; si no, en localStorage.
  var CFG = window.APP_CONFIG || {};
  var REMOTE = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
  var sb = (REMOTE && window.supabase && window.supabase.createClient)
    ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey)
    : null;
  var session = null;

  // En memoria la app usa "me" para referirse a vos. En la base, cada grupo tiene
  // su propia fila de integrante; estas tablas traducen entre ambos.
  var myMemberByGroup = {};
  var myMemberIds = {};
  function toLocalMember(id){ return id && myMemberIds[id] ? "me" : id; }
  function toRemoteMember(id, groupId){ return id === "me" ? myMemberByGroup[groupId] : id; }

  function fetchRemote(){
    var gen = writeGen;
    return Promise.all([
      sb.from("groups").select("*").order("created_at"),
      sb.from("group_members").select("id,group_id,user_id,name,created_at").order("created_at"),
      sb.from("expenses").select("*").order("date", {ascending:false}).order("created_at", {ascending:false}),
      sb.from("settlements").select("*").order("date").order("created_at"),
      sb.from("debts").select("*").order("date", {ascending:false}).order("created_at", {ascending:false}),
      sb.from("fin_settings").select("*").maybeSingle(),
      sb.from("fin_accounts").select("id,name,kind,currency,archived,sort").order("sort").order("created_at"),
      sb.from("fin_links").select("ref_kind,ref_id,account_id,installments").eq("ref_kind", "expense"),
      sb.from("fin_movements").select("id,kind,date,amount,currency,category,description").eq("kind", "ingreso"),
      sb.from("friends").select("*").order("created_at")
    ]).then(function(res){
      // Si mientras tanto se guardó (o se está guardando) algo, estos datos pueden ser viejos.
      if(gen !== writeGen || pendingWrites > 0){ var stale = new Error("stale"); stale.stale = true; throw stale; }
      // Finanzas es opcional: si falta correr supabase/10-finanzas.sql, sigue sin ella.
      if(res[5].error || res[6].error || res[7].error){
        console.warn("Finanzas no disponible:", res[5].error || res[6].error || res[7].error);
      } else {
        var fs = res[5].data;
        fin = {
          accounts: res[6].data,
          links: res[7].data.reduce(function(m, r){ m["expense:" + r.ref_id] = {accountId:r.account_id, installments:r.installments}; return m; }, {}),
          movements: res[8].error ? [] : res[8].data.map(function(r){
            return {id:r.id, kind:r.kind, date:r.date, amount:Number(r.amount), currency:r.currency, category:r.category, description:r.description || ""};
          }),
          settings: fs ? {enabled:fs.enabled, usdRate:Number(fs.usd_rate), incomeCategories:fs.income_categories || INCOME_CATS}
                       : {enabled:false, usdRate:40, incomeCategories:INCOME_CATS}
        };
      }
      // Amigos también es opcional (supabase/16-amigos.sql).
      var friendRows = res[9].error ? null : res[9].data;
      res = res.slice(0, 5);
      // Las deudas son opcionales: si la tabla todavía no existe (falta correr
      // supabase/5-deudas.sql), la app sigue funcionando sin ellas.
      if(res[4].error){
        console.warn("No se pudieron cargar las deudas:", res[4].error);
        res[4] = {data:[]};
      }
      res.forEach(function(r){ if(r.error) throw r.error; });
      var user = session.user;
      var memberRows = res[1].data;
      myMemberByGroup = {};
      myMemberIds = {};
      memberRows.forEach(function(m){
        if(m.user_id === user.id){ myMemberByGroup[m.group_id] = m.id; myMemberIds[m.id] = true; }
      });
      var myRow = memberRows.filter(function(m){ return myMemberIds[m.id]; })[0];
      var meta = user.user_metadata || {};
      var myName = meta.name || meta.full_name ||
        (myRow && myRow.name) || capitalize((user.email || "Vos").split("@")[0]);

      // Personas con cuenta que comparten algún grupo con vos (para anotar deudas).
      var userNames = {};
      memberRows.forEach(function(m){
        if(m.user_id && m.user_id !== user.id && !userNames[m.user_id]) userNames[m.user_id] = m.name;
      });
      // Amigos aceptados: también son personas conocidas aunque no compartan grupo.
      (friendRows || []).forEach(function(r){
        if(r.status !== "accepted") return;
        var mine = r.requester === user.id, uid2 = mine ? r.addressee : r.requester;
        if(uid2 && !userNames[uid2]) userNames[uid2] = (mine ? r.addressee_name : r.requester_name) || "—";
      });
      function side(userId, name){
        if(userId === user.id) return {me:true};
        if(userId) return {user:userId, name:userNames[userId] || name || "—"};
        return {name:name || "—"};
      }

      state = {
        friends: friendRows && friendRows.map(function(r){
          var mine = r.requester === user.id;
          return {id:r.id, mine:mine, pending:r.status === "pending", email:r.email,
            user: mine ? r.addressee : r.requester, name: mine ? r.addressee_name : r.requester_name};
        }),
        people: Object.keys(userNames).map(function(uid){ return {user:uid, name:userNames[uid]}; }),
        debts: res[4].data.map(function(r){
          return {
            id: r.id, kind: r.kind, date: r.date, amount: Number(r.amount),
            description: r.description || "", categoryId: r.category_id,
            creditor: side(r.creditor_user, r.creditor_name),
            debtor: side(r.debtor_user, r.debtor_name),
            note: r.note || "", settlesId: r.settles_id || null, ignored: !!r.ignored,
            authorName: r.created_by && r.created_by !== user.id ? (userNames[r.created_by] || "Otro") : null
          };
        }),
        members: [{id:"me", name:myName}].concat(
          memberRows.filter(function(m){ return !myMemberIds[m.id]; })
            .map(function(m){ return {id:m.id, name:m.name, joined:!!m.user_id, userId:m.user_id || null}; })
        ),
        groups: res[0].data.map(function(g){
          return {
            id: g.id,
            name: g.name,
            inviteCode: g.invite_code,
            createdByMe: g.created_by === user.id,
            budget: g.budget != null ? Number(g.budget) : null,
            categories: Array.isArray(g.categories) && g.categories.length ? g.categories : null,
            memberIds: memberRows.filter(function(m){ return m.group_id === g.id; })
              .map(function(m){ return toLocalMember(m.id); })
          };
        }),
        categories: CATEGORY_SEED,
        expenses: res[2].data.map(function(r){
          var shared = !!r.group_id;
          var e = {
            id: r.id,
            date: r.date,
            amount: Number(r.amount),
            description: r.description || "",
            categoryId: r.category_id,
            scope: shared ? "compartido" : "personal",
            paidBy: shared ? toLocalMember(r.paid_by) : "me",
            ignored: !!r.ignored,
            authorName: r.user_id && r.user_id !== user.id ? (userNames[r.user_id] || "Otro") : null
          };
          if(shared){
            e.groupId = r.group_id;
            e.splitType = r.split_type;
            if(r.owed_by) e.owedBy = toLocalMember(r.owed_by);
          }
          return e;
        }),
        settlements: res[3].data.map(function(r){
          return {
            id: r.id,
            groupId: r.group_id,
            from: toLocalMember(r.from_member),
            to: toLocalMember(r.to_member),
            amount: Number(r.amount),
            date: r.date
          };
        })
      };
    });
  }

  function expenseToRow(e){
    var shared = e.scope === "compartido";
    return {
      date: e.date,
      amount: e.amount,
      description: e.description || "",
      category_id: e.categoryId,
      group_id: shared ? e.groupId : null,
      split_type: shared ? e.splitType : null,
      paid_by: shared ? toRemoteMember(e.paidBy, e.groupId) : null,
      owed_by: shared && e.splitType === "completo" ? toRemoteMember(e.owedBy, e.groupId) : null
    };
  }
  function withIgnored(row, item, was){
    if(item.ignored || was) row.ignored = !!item.ignored;
    return row;
  }

  // Guarda un cambio: en modo local escribe localStorage; en Supabase corre la
  // consulta y, si falla, avisa y vuelve a traer los datos del servidor.
  // Escrituras en curso: mientras haya alguna, una recarga que empezó antes no puede
  // pisar el estado (traería los datos de antes del cambio y parecería que se revirtió).
  var pendingWrites = 0, writeGen = 0;
  function persist(run){
    if(!REMOTE){ save(); return Promise.resolve(true); }
    pendingWrites++; writeGen++;
    return Promise.resolve().then(run).then(function(r){
      if(r && r.error) throw r.error;
      return true;
    }).catch(function(err){
      console.error(err);
      showToast("No se pudo guardar. Revisá tu conexión.");
      return false;
    }).then(function(ok){
      pendingWrites--;
      // Al terminar de guardar, traer lo último (por si el aviso de tiempo real no llega).
      if(pendingWrites === 0) scheduleRefresh();
      return ok;
    });
  }

  var state = REMOTE ? emptyState() : load();

  // ---------------- finanzas personales (privado; vista completa en finanzas/) ----------------
  var FIN_LS = "libro-gastos:fin:v1";
  var INCOME_CATS = ["Sueldo","Freelance","Aguinaldo","Ventas","Regalos","Otros"];
  var fin = {accounts:[], links:{}, movements:[], settings:{enabled:false, usdRate:40, incomeCategories:INCOME_CATS}};
  function loadFinLocal(){
    try{
      var f = JSON.parse(localStorage.getItem(FIN_LS));
      if(f && f.accounts) fin = {accounts:f.accounts, links:f.links || {}, movements:f.movements || [], settings:f.settings || fin.settings};
    }catch(e){}
  }
  function saveFinLocal(){ try{ localStorage.setItem(FIN_LS, JSON.stringify(fin)); }catch(e){} }
  if(!REMOTE) loadFinLocal();
  function finOn(){ return !!(fin.settings && fin.settings.enabled); }
  function finAccounts(){ return fin.accounts.filter(function(a){ return !a.archived; }); }

  function memberName(id){
    var m = state.members.filter(function(x){return x.id===id;})[0];
    return m ? m.name : "—";
  }
  // Categorías: las de siempre (state.categories) y las propias de cada grupo (g.categories).
  function allCategories(){
    var seen = {}, out = [];
    state.categories.concat.apply(state.categories, state.groups.map(function(g){ return g.categories || []; }))
      .forEach(function(c){ if(c && c.id && !seen[c.id]){ seen[c.id] = true; out.push(c); } });
    return out;
  }
  // Las que se ofrecen al anotar: las del grupo (o las de siempre); en Personal, todas (sin repetir nombres).
  function categoriesFor(groupId){
    if(groupId && groupId !== "individual" && groupId !== PERSONAL){
      var g = groupById(groupId);
      return g && g.categories && g.categories.length ? g.categories : state.categories;
    }
    var names = {};
    return allCategories().filter(function(c){
      var k = String(c.name).trim().toLowerCase();
      if(names[k]) return false;
      names[k] = true; return true;
    });
  }
  function categoryName(id){
    var c = allCategories().filter(function(x){return x.id===id;})[0];
    return c ? c.name : "Otros";
  }
  function groupById(id){
    return state.groups.filter(function(g){return g.id===id;})[0];
  }

  // ---------------- contar desde / solo registro ----------------
  // Lo anterior a "contar desde" y lo marcado como solo registro se ve, pero no suma
  // en los saldos de deudas ni en el Resumen. La fecha es de cada usuario.
  function countFrom(){
    if(REMOTE) return (session && session.user && session.user.user_metadata && session.user.user_metadata.count_from) || null;
    return state.countFrom || null;
  }
  function counts(item){
    var cf = countFrom();
    return !item.ignored && (!cf || item.date >= cf);
  }

  // ---------------- deudas: helpers ----------------
  // Una deuda tiene acreedor y deudor; uno de los dos sos vos ({me:true}) y el otro
  // es un usuario ({user, name}) o un nombre suelto ({name}).
  function personKey(side){
    return side.user ? "u:" + side.user : "n:" + String(side.name || "").trim().toLowerCase();
  }
  function otherSide(d){ return d.creditor.me ? d.debtor : d.creditor; }
  // Efecto en tu saldo con esa persona: > 0 te debe, < 0 le debés.
  function debtEffect(d){
    return d.amount * (d.creditor.me ? 1 : -1) * (d.kind === "pago" ? -1 : 1);
  }
  // Personas conocidas: con cuenta en tus grupos, integrantes locales y nombres ya usados.
  function peopleOptions(){
    var seen = {}, list = [];
    function add(side){
      if(!side || !side.name) return;
      var k = personKey(side);
      if(seen[k]) return;
      seen[k] = true;
      list.push({key:k, side: side.user ? {user:side.user, name:side.name} : {name:side.name}});
    }
    state.members.forEach(function(m){
      if(m.id === "me") return;
      add(m.userId ? {user:m.userId, name:m.name} : {name:m.name});
    });
    (state.people || []).forEach(function(p){ add({user:p.user, name:p.name}); });
    (state.debts || []).forEach(function(d){ add(otherSide(d)); });
    return list;
  }
  // Lo que otra persona pagó y era 100% tuyo cuenta como gasto personal tuyo.
  function debtExpenses(){
    return (state.debts || []).filter(function(d){ return d.kind === "gasto" && d.debtor.me; })
      .map(function(d){
        return {id:"d:" + d.id, debtId:d.id, fromDebt:true, date:d.date, amount:d.amount, ignored:!!d.ignored,
          description:d.description, categoryId:d.categoryId || "cat-otros",
          scope:"personal", paidBy:"me", paidByName:d.creditor.name};
      });
  }
  function personalExpenses(){
    return state.expenses.filter(function(e){ return e.scope === "personal"; }).concat(debtExpenses());
  }
  function findExpense(id){
    return state.expenses.filter(function(x){ return x.id === id; })[0] ||
      debtExpenses().filter(function(x){ return x.id === id; })[0];
  }
  function debtById(id){ return (state.debts || []).filter(function(d){ return d.id === id; })[0]; }

  // Deudas fuera de grupo con una persona, una por una, con lo que le queda a cada una.
  // Un pago con settlesId salda esa deuda; los demás pagos van a las más viejas primero.
  // leftover = lo pagado de más que no corresponde a ninguna deuda abierta.
  function debtBreakdown(key){
    // state.debts va de la más nueva a la más vieja: a igual fecha, primero la anotada antes.
    var all = state.debts || [];
    var list = all.filter(function(d){ return counts(d) && personKey(otherSide(d)) === key; })
      .sort(function(a, b){ return a.date.localeCompare(b.date) || all.indexOf(b) - all.indexOf(a); });
    var items = [], byId = {}, leftover = 0;
    list.forEach(function(d){
      if(d.kind === "pago") return;
      var it = {debt:d, sign: d.creditor.me ? 1 : -1, remaining:d.amount};
      items.push(it); byId[d.id] = it;
    });
    var pagos = list.filter(function(d){ return d.kind === "pago"; });
    pagos.filter(function(p){ return p.settlesId; }).concat(pagos.filter(function(p){ return !p.settlesId; })).forEach(function(p){
      var amt = p.amount, sign = p.creditor.me ? 1 : -1;
      function take(it){
        if(amt <= 0.004 || it.sign !== sign) return;
        var x = Math.min(amt, it.remaining); it.remaining -= x; amt -= x;
      }
      if(p.settlesId && byId[p.settlesId]) take(byId[p.settlesId]);
      items.forEach(take);
      if(amt > 0.004) leftover -= sign * amt;
    });
    return {items:items, byId:byId, leftover:leftover};
  }

  // ---------------- amigos: saldo por persona (grupos + fuera de grupo) ----------------
  function memberObj(id){ return state.members.filter(function(m){ return m.id === id; })[0]; }
  function memberKey(m){ return m.userId ? "u:" + m.userId : "n:" + String(m.name || "").trim().toLowerCase(); }
  // Cuánto te debe ese integrante en ese grupo (> 0) o le debés (< 0), gasto por gasto.
  function pairwiseInGroup(g, memberId){
    var v = 0, n = g.memberIds.length || 1;
    state.expenses.forEach(function(e){
      if(e.scope !== "compartido" || e.groupId !== g.id) return;
      if(e.splitType === "completo"){
        if(e.paidBy === "me" && e.owedBy === memberId) v += e.amount;
        else if(e.paidBy === memberId && e.owedBy === "me") v -= e.amount;
      } else {
        if(e.paidBy === "me") v += e.amount / n;
        else if(e.paidBy === memberId) v -= e.amount / n;
      }
    });
    state.settlements.forEach(function(st){
      if(st.groupId !== g.id) return;
      if(st.from === memberId && st.to === "me") v -= st.amount;
      else if(st.from === "me" && st.to === memberId) v += st.amount;
    });
    return v;
  }
  function friendsMap(){
    var map = {};
    function entry(key, side){
      if(!map[key]) map[key] = {key:key, side:side, net:0, parts:[], debtNet:0, debtCount:0};
      if(side.user && !map[key].side.user) map[key].side = side;
      return map[key];
    }
    state.groups.forEach(function(g){
      g.memberIds.forEach(function(mid){
        if(mid === "me") return;
        var m = memberObj(mid);
        if(!m) return;
        var en = entry(memberKey(m), m.userId ? {user:m.userId, name:m.name} : {name:m.name});
        var v = pairwiseInGroup(g, mid);
        en.parts.push({groupId:g.id, memberId:mid, name:g.name, net:v});
        en.net += v;
      });
    });
    (state.debts || []).forEach(function(d){
      if(!counts(d)) return;
      var side = otherSide(d);
      var en = entry(personKey(side), side);
      var v = debtEffect(d);
      en.debtNet += v;
      en.debtCount++;
      en.net += v;
    });
    return map;
  }

  // ---------------- finanzas en el celular: ingreso, "Pagado con" y cuotas ----------------
  var LAST_PAY_KEY = "libro-gastos:ultima-cuenta";
  var payAccount = document.getElementById("payAccount");
  var payInst = document.getElementById("payInst");
  function finAccountById(id){ return fin.accounts.filter(function(a){ return a.id === id; })[0]; }
  function iPayThisExpense(){ return !currentSplit || currentSplit.paidBy === "me"; }
  function updatePayRow(){
    var row = document.getElementById("finPayRow");
    if(!row) return;
    row.hidden = true; // «Pagado con» sacado del formulario de gasto
    var acc = finAccountById(payAccount.value);
    document.getElementById("payInstField").hidden = !(acc && acc.kind === "tarjeta");
    if(!acc || acc.kind !== "tarjeta") payInst.value = "1";
  }
  payAccount.addEventListener("change", function(){
    try{ localStorage.setItem(LAST_PAY_KEY, payAccount.value); }catch(e){}
    updatePayRow();
  });
  (function(){
    var o = "";
    for(var n = 1; n <= 24; n++) o += '<option value="'+n+'">'+(n === 1 ? "1 pago" : n + " cuotas")+'</option>';
    payInst.innerHTML = o;
  })();
  function applyFinUI(){
    var on = finOn();
    var ib = document.querySelector('.es-btn[data-mode="ingreso"]');
    ib.hidden = !on;
    if(!on && entryMode === "ingreso") setEntryMode("gasto");
    var accs = finAccounts();
    var prev = payAccount.value;
    var last = null;
    try{ last = localStorage.getItem(LAST_PAY_KEY); }catch(e){}
    payAccount.innerHTML = '<option value="">Sin indicar</option>' + accs.map(function(a){
      return '<option value="'+esc(a.id)+'">'+esc(a.name)+'</option>';
    }).join("");
    var want = prev || last || "";
    payAccount.value = finAccountById(want) ? want : "";
    document.getElementById("incAccount").innerHTML = accs.length
      ? accs.map(function(a){ return '<option value="'+esc(a.id)+'">'+esc(a.name)+'</option>'; }).join("")
      : '<option value="">Creá una cuenta en Finanzas</option>';
    var incSel = document.getElementById("incCategory"), prevInc = incSel.value;
    incSel.innerHTML = (fin.settings.incomeCategories || INCOME_CATS).map(function(c){
      return '<option value="'+esc(c)+'">'+esc(c)+'</option>';
    }).join("");
    if(prevInc) incSel.value = prevInc;
    incCatCombo().paint();
    syncIncomeCurrency();
    updatePayRow();
  }
  // Guardar de qué cuenta salió un gasto (y en cuántas cuotas). Es privado.
  function saveExpenseLink(exp){
    if(!finOn() || document.getElementById("finPayRow").hidden) return;
    var key = "expense:" + exp.id;
    var accId = payAccount.value || null;
    var inst = Number(payInst.value) || 1;
    var had = !!fin.links[key];
    if(!accId){
      if(!had) return;
      delete fin.links[key];
      if(!REMOTE){ saveFinLocal(); return; }
      persist(function(){ return sb.from("fin_links").delete().eq("ref_kind", "expense").eq("ref_id", exp.id); });
      return;
    }
    fin.links[key] = {accountId:accId, installments:inst};
    if(!REMOTE){ saveFinLocal(); return; }
    persist(function(){
      return sb.from("fin_links").upsert({user_id:session.user.id, ref_kind:"expense", ref_id:exp.id, account_id:accId, installments:inst},
        {onConflict:"user_id,ref_kind,ref_id"});
    });
  }
  function loadExpenseLink(e){
    var l = fin.links["expense:" + e.id];
    payAccount.value = l && finAccountById(l.accountId) ? l.accountId : "";
    payInst.value = String((l && l.installments) || 1);
    updatePayRow();
  }

  // ---- ingreso ----
  // Categoría de ingreso: el mismo desplegable con buscador que en Egreso (se arma una sola vez).
  var incCatComboObj = null;
  function incCatCombo(){
    return incCatComboObj || (incCatComboObj = makeCatCombo(document.getElementById("incCategory"),
      document.getElementById("incCatCombo"), function(){ return "var(--income)"; }));
  }
  var incAmount = document.getElementById("incAmount");
  function syncIncomeCurrency(){
    var acc = null; // "Entra en" está oculto: la moneda se elige a mano
    var cur = document.getElementById("incCurrency");
    if(acc && acc.currency !== "AMBAS") cur.value = acc.currency;
    cur.disabled = !!(acc && acc.currency !== "AMBAS");
  }
  document.getElementById("incAccount").addEventListener("change", syncIncomeCurrency);
  function resetIncomeForm(){
    incAmount.value = "";
    document.getElementById("incDesc").value = "";
    document.getElementById("incDate").value = todayStr();
    syncIncomeCurrency();
  }
  document.getElementById("incSaveBtn").addEventListener("click", function(){
    var amount = parseAmount(incAmount.value);
    if(!amount || amount <= 0){ showToast("Poné una cantidad válida"); return; }
    var accId = null; // sin "Entra en": la cuenta se asigna, si se quiere, en Finanzas
    var m = {
      id: uid(), kind:"ingreso", date: document.getElementById("incDate").value || todayStr(), amount: amount,
      currency: document.getElementById("incCurrency").value, accountId: accId,
      category: document.getElementById("incCategory").value, description: document.getElementById("incDesc").value.trim(), installments:1
    };
    if(REMOTE){
      fin.movements.unshift(m);
      persist(function(){
        return sb.from("fin_movements").insert({id:m.id, kind:m.kind, date:m.date, amount:m.amount, currency:m.currency,
          account_id:m.accountId, category:m.category, description:m.description});
      });
    } else {
      fin.movements.unshift(m);
      saveFinLocal();
    }
    showToast("Ingreso guardado");
    resetIncomeForm();
    focusAmount();
  });

  // ---- interruptor en Configuración ----
  var finEnabledBox = document.getElementById("finEnabled");
  finEnabledBox.addEventListener("change", function(){
    fin.settings.enabled = finEnabledBox.checked;
    if(!REMOTE){
      // En modo local (vista previa) se crean cuentas de ejemplo para poder probar.
      if(fin.settings.enabled && fin.accounts.length === 0){
        fin.accounts = [
          {id:uid(), name:"BROU caja de ahorro", kind:"banco", currency:"UYU", initialUYU:0, initialUSD:0, archived:false, sort:0},
          {id:uid(), name:"Efectivo", kind:"efectivo", currency:"UYU", initialUYU:0, initialUSD:0, archived:false, sort:1},
          {id:uid(), name:"Visa", kind:"tarjeta", currency:"AMBAS", initialUYU:0, initialUSD:0, archived:false, sort:2}
        ];
      }
      saveFinLocal();
    } else {
      persist(function(){
        return sb.from("fin_settings").upsert({user_id:session.user.id, enabled:fin.settings.enabled, updated_at:new Date().toISOString()}, {onConflict:"user_id"});
      });
    }
    applyFinUI();
    showToast(fin.settings.enabled
      ? (finAccounts().length ? "Finanzas activadas" : "Activadas. Creá tus cuentas en Finanzas (compu)")
      : "Finanzas desactivadas");
  });

  // ---------------- tabs ----------------
  var tabButtons = document.querySelectorAll(".tab-btn[data-tab]"); // ⚙ Ajustes también está en la barra, pero abre la configuración
  var panels = {
    nuevo: document.getElementById("panel-nuevo"),
    grupos: document.getElementById("panel-grupos"),
    deudas: document.getElementById("panel-deudas"),
    individual: document.getElementById("panel-individual")
  };
  var fab = document.getElementById("addExpenseBtn");
  var currentTab = "nuevo";
  function updateFab(){
    fab.hidden = currentTab === "individual" || currentTab === "nuevo";
  }
  tabButtons.forEach(function(btn){
    btn.addEventListener("click", function(){
      tabButtons.forEach(function(b){ b.classList.remove("active"); });
      btn.classList.add("active");
      Object.keys(panels).forEach(function(k){ panels[k].classList.remove("active"); });
      panels[btn.dataset.tab].classList.add("active");
      currentTab = btn.dataset.tab;
      paintEntryBg();
      updateFab();
      if(currentTab === "nuevo") focusAmount();
      if(btn.dataset.tab === "grupos") renderGroupList();
      if(btn.dataset.tab === "deudas") renderDebts();
      if(btn.dataset.tab === "individual") renderIndividual();
    });
  });

  // ---------------- toast ----------------
  var toastEl = document.getElementById("toast");
  var toastTimer;
  function showToast(msg){
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ toastEl.classList.remove("show"); }, 1800);
  }

  // ---------------- form: populate selects ----------------
  var categoriaSel = document.getElementById("categoria");
  // Categoría: desplegable con buscador. El <select> oculto guarda el valor elegido.
  // Se usa en Egreso y en Ingreso (cada uno con su <select> y su caja .cat-combo).
  function plainText(t){ return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
  function makeCatCombo(select, box, colorOf){
    var btn = box.querySelector(".cat-combo-btn"), pop = box.querySelector(".cat-combo-pop");
    var search = pop.querySelector("input"), list = pop.querySelector(".cat-combo-list");
    function paint(){
      var o = select.options[select.selectedIndex];
      box.querySelector(".cat-combo-text").textContent = o ? o.textContent : "Elegí una categoría";
      box.querySelector(".c-dot").style.background = o ? colorOf(o.value) : "transparent";
    }
    function matches(){
      var q = plainText(search.value.trim());
      return Array.prototype.filter.call(select.options, function(o){ return !q || plainText(o.textContent).indexOf(q) !== -1; });
    }
    function renderList(){
      var items = matches();
      list.innerHTML = items.length === 0 ? '<div class="cat-combo-empty">Sin resultados</div>' : items.map(function(o){
        var on = o.value === select.value;
        return '<button type="button" class="cat-combo-item'+(on ? ' active' : '')+'" role="option" aria-selected="'+on+'" data-id="'+esc(o.value)+'">' +
          '<span class="c-dot" style="background:'+colorOf(o.value)+'"></span>'+esc(o.textContent)+'</button>';
      }).join("");
    }
    function open(){
      search.value = "";
      renderList();
      pop.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      try{ search.focus({preventScroll:true}); }catch(e){}
    }
    function close(){ pop.hidden = true; btn.setAttribute("aria-expanded", "false"); }
    function pick(id){ select.value = id; paint(); close(); }
    btn.addEventListener("click", function(){ if(pop.hidden) open(); else close(); });
    search.addEventListener("input", renderList);
    search.addEventListener("keydown", function(ev){
      if(ev.key === "Enter"){ ev.preventDefault(); var first = matches()[0]; if(first) pick(first.value); }
      else if(ev.key === "Escape"){ close(); btn.focus(); }
    });
    list.addEventListener("click", function(ev){
      var b = ev.target.closest(".cat-combo-item");
      if(b) pick(b.getAttribute("data-id"));
    });
    document.addEventListener("click", function(ev){ if(!pop.hidden && !box.contains(ev.target)) close(); });
    return {paint:paint};
  }
  var catCombo = makeCatCombo(categoriaSel, document.getElementById("catCombo"), categoryColorVar);
  function renderCatChips(){ catCombo.paint(); }
  var descripcionInput = document.getElementById("descripcion");
  var withSelect = document.getElementById("withSelect");
  var paidBySel = document.getElementById("paidBy");
  var owedBySel = document.getElementById("owedBy");
  var fechaInput = document.getElementById("fecha");
  var cantidadInput = document.getElementById("cantidad");
  var splitSummaryRow = document.getElementById("splitSummaryRow");
  var splitSummaryText = document.getElementById("splitSummaryText");
  function fillSelect(sel, items, getId, getLabel){
    sel.innerHTML = "";
    items.forEach(function(it){
      var opt = document.createElement("option");
      opt.value = getId(it);
      opt.textContent = getLabel(it);
      sel.appendChild(opt);
    });
  }

  // currentSplit: null cuando es individual, o {splitType, paidBy, owedBy} cuando es compartido
  var currentSplit = null;

  function refreshCategoryOptions(){
    var prev = categoriaSel.value;
    var list = categoriesFor(withSelect.value && withSelect.value !== OTHER ? withSelect.value : "individual");
    // si el gasto que se edita tiene una categoría que no está en la lista, se agrega para no perderla
    if(prev && !list.some(function(c){ return c.id === prev; }) && allCategories().some(function(c){ return c.id === prev; })){
      list = list.concat([{id:prev, name:categoryName(prev)}]);
    }
    fillSelect(categoriaSel, list, function(c){return c.id;}, function(c){return c.name;});
    if(prev && list.some(function(c){ return c.id === prev; })) categoriaSel.value = prev;
    renderCatChips();
  }
  function populateFormSelects(){
    var opts = [{id:"individual", name:"Personal"}].concat(
      state.groups.map(function(g){ return {id:g.id, name:g.name}; }), [{id:OTHER, name:"Pagué del otro"}]
    );
    fillOtherPeople();
    fillSelect(withSelect, opts, function(o){return o.id;}, function(o){return o.name;});
    onWithChange();
  }

  // ---- "Pagué del otro": lo que uno pagó y era 100% del otro. Se guarda en debts (kind "gasto"),
  // así no entra en los números de ningún grupo; a quien le corresponde le cuenta en su Personal.
  var OTHER = "__otro", NEW_PERSON = "__nueva";
  var otherPersonSel = document.getElementById("otherPerson");
  var otherPersonName = document.getElementById("otherPersonName");
  var otherDirSeg = document.getElementById("otherDirSeg");
  function otherPaidByMe(){ return otherDirSeg.querySelector(".selected").getAttribute("data-dir") === "yo"; }
  function fillOtherPeople(){
    var prev = otherPersonSel.value;
    var opts = peopleOptions().map(function(p){ return {id:p.key, name:p.side.name, acc:!!p.side.user}; })
      .sort(function(x, y){ return (y.acc ? 1 : 0) - (x.acc ? 1 : 0); })
      .concat([{id:NEW_PERSON, name:"Otra persona…"}]);
    fillSelect(otherPersonSel, opts, function(o){ return o.id; }, function(o){ return o.name; });
    if(opts.some(function(o){ return o.id === prev; }) && prev !== NEW_PERSON || (prev === NEW_PERSON && otherPersonName.value)) otherPersonSel.value = prev;
    syncOtherLabels();
  }
  function syncOtherLabels(){
    var isNew = otherPersonSel.value === NEW_PERSON;
    otherPersonName.hidden = !isNew;
    var o = otherPersonSel.options[otherPersonSel.selectedIndex];
    var name = isNew ? (otherPersonName.value.trim() || "la otra persona") : (o ? o.textContent : "").split(" ")[0];
    otherDirSeg.querySelector('[data-dir="yo"]').textContent = "Pagué algo de " + name;
    otherDirSeg.querySelector('[data-dir="el"]').textContent = name.charAt(0).toUpperCase() + name.slice(1) + " pagó algo mío";
    document.getElementById("otherHint").textContent = otherPaidByMe()
      ? "Te lo debe. No cuenta como gasto tuyo."
      : "Se lo debés. Cuenta como gasto tuyo en Personal.";
  }
  otherPersonSel.addEventListener("change", function(){ syncOtherLabels(); if(otherPersonSel.value === NEW_PERSON) otherPersonName.focus(); });
  otherPersonName.addEventListener("input", syncOtherLabels);
  otherDirSeg.querySelectorAll("button").forEach(function(b){
    b.addEventListener("click", function(){
      otherDirSeg.querySelectorAll("button").forEach(function(x){ x.classList.toggle("selected", x === b); });
      syncOtherLabels();
    });
  });
  // Guarda el formulario de gasto como "Pagué del otro". Devuelve false si falta la persona.
  function saveOtherExpense(base){
    var other;
    if(otherPersonSel.value === NEW_PERSON){
      var n = otherPersonName.value.trim();
      if(!n){ showToast("Poné el nombre de la persona"); otherPersonName.focus(); return false; }
      other = {name:n};
    } else {
      var p = peopleOptions().filter(function(x){ return x.key === otherPersonSel.value; })[0];
      if(!p){ showToast("Elegí una persona"); return false; }
      other = p.side;
    }
    var me = {me:true}, iPaid = otherPaidByMe();
    saveDebt(Object.assign({id:uid(), kind:"gasto", note:"", settlesId:null, creditor: iPaid ? me : other, debtor: iPaid ? other : me}, base), false);
    if(other.name && !other.user){ fillOtherPeople(); otherPersonSel.value = personKey(other); otherPersonName.value = ""; syncOtherLabels(); }
    return true;
  }

  function defaultSplitForGroup(groupId){
    return {splitType:"equitativo", paidBy:"me", groupId:groupId};
  }

  function onWithChange(){
    var val = withSelect.value;
    refreshCategoryOptions();
    document.getElementById("otherPayBox").hidden = val !== OTHER;
    if(val === "individual" || val === OTHER){
      currentSplit = null;
      splitSummaryRow.classList.remove("show");
    } else {
      currentSplit = defaultSplitForGroup(val);
      splitSummaryRow.classList.add("show");
      refreshMemberSelectsForGroup(val);
      updateSplitSummaryText();
    }
    updatePayRow();
  }
  withSelect.addEventListener("change", function(){ onWithChange(); syncExpIgnored(); });

  function refreshMemberSelectsForGroup(groupId){
    var g = groupById(groupId);
    var members = g ? state.members.filter(function(m){ return g.memberIds.indexOf(m.id) !== -1; }) : [];
    fillSelect(paidBySel, members, function(m){return m.id;}, function(m){return m.name;});
    fillSelect(owedBySel, members, function(m){return m.id;}, function(m){return m.name;});
  }

  function splitLabel(split){
    if(split.splitType === "equitativo"){
      return split.paidBy === "me"
        ? "Pagaste vos, dividido a partes iguales"
        : memberName(split.paidBy) + " pagó, dividido a partes iguales";
    }
    // completo
    return split.owedBy === "me"
      ? "Se te debe la cantidad total"
      : "A " + memberName(split.owedBy) + " se le debe la cantidad total";
  }

  function updateSplitSummaryText(){
    if(currentSplit) splitSummaryText.textContent = splitLabel(currentSplit);
    updatePayRow();
  }

  fechaInput.value = todayStr();

  // ---------------- modal: reparto estilo Splitwise ----------------
  var splitModal = document.getElementById("splitModal");
  var splitOptionsList = document.getElementById("splitOptionsList");
  var advancedSplit = document.getElementById("advancedSplit");
  var moreOptionsBtn = document.getElementById("moreOptionsBtn");

  function openSplitModal(){
    if(!currentSplit) return;
    var g = groupById(currentSplit.groupId);
    advancedSplit.classList.remove("show");
    moreOptionsBtn.hidden = false;

    if(g && g.memberIds.length === 2){
      var other = g.memberIds.filter(function(id){ return id !== "me"; })[0] || g.memberIds[1];
      // Lo que es 100% de una persona no va en el grupo: se anota en Personal + Deudas.
      var presets = [
        {splitType:"equitativo", paidBy:"me", groupId:g.id},
        {splitType:"equitativo", paidBy:other, groupId:g.id}
      ];
      splitOptionsList.innerHTML = presets.map(function(p, i){
        var isSel = p.splitType === currentSplit.splitType && p.paidBy === currentSplit.paidBy &&
          (p.splitType !== "completo" || p.owedBy === currentSplit.owedBy);
        return '<button type="button" class="split-option'+(isSel?" selected":"")+'" data-idx="'+i+'">' +
          '<span>'+ esc(splitLabel(p)) +'</span><span class="check">✓</span></button>';
      }).join("");
      splitOptionsList.querySelectorAll(".split-option").forEach(function(btn, i){
        btn.addEventListener("click", function(){
          currentSplit = presets[i];
          updateSplitSummaryText();
          closeSplitModal();
        });
      });
    } else {
      // grupo con más de 2 personas: directo a opciones avanzadas
      splitOptionsList.innerHTML = '<div class="empty-state">Este grupo tiene más de dos personas — elegí manualmente abajo.</div>';
      showAdvancedSplit();
    }
    splitModal.hidden = false;
  }
  function closeSplitModal(){ splitModal.hidden = true; }

  function showAdvancedSplit(){
    refreshMemberSelectsForGroup(currentSplit.groupId);
    paidBySel.value = currentSplit.paidBy;
    splitSeg.querySelectorAll("button").forEach(function(b){
      b.classList.toggle("selected", b.dataset.split === currentSplit.splitType);
    });
    owedByField.classList.toggle("show", currentSplit.splitType === "completo");
    if(currentSplit.owedBy) owedBySel.value = currentSplit.owedBy;
    advancedSplit.classList.add("show");
    moreOptionsBtn.hidden = true;
  }
  moreOptionsBtn.addEventListener("click", showAdvancedSplit);

  var splitSeg = document.getElementById("splitSeg");
  var owedByField = document.getElementById("owedByField");
  splitSeg.querySelectorAll("button").forEach(function(btn){
    btn.addEventListener("click", function(){
      splitSeg.querySelectorAll("button").forEach(function(b){b.classList.remove("selected");});
      btn.classList.add("selected");
      owedByField.classList.toggle("show", btn.dataset.split === "completo");
    });
  });

  document.getElementById("applyAdvancedSplit").addEventListener("click", function(){
    var splitType = splitSeg.querySelector(".selected").dataset.split;
    var next = {splitType:splitType, paidBy:paidBySel.value, groupId:currentSplit.groupId};
    if(splitType === "completo") next.owedBy = owedBySel.value;
    currentSplit = next;
    updateSplitSummaryText();
    closeSplitModal();
  });

  splitSummaryRow.addEventListener("click", openSplitModal);
  splitModal.addEventListener("click", function(ev){
    if(ev.target === splitModal) closeSplitModal();
  });

  // ---------------- guardar / editar gasto ----------------
  var editingId = null;
  var saveBtn = document.getElementById("saveBtn");
  var expenseScreen = document.getElementById("expenseScreen");

  var expIgnoredBox = document.getElementById("expIgnored");
  function syncExpIgnored(){
    document.getElementById("expIgnoredRow").hidden = !(editingId && withSelect.value === "individual");
  }
  function resetForm(groupId){
    editingId = null;
    expIgnoredBox.checked = false;
    saveBtn.textContent = "Guardar gasto";
    document.getElementById("expenseScreenTitle").textContent = "Nuevo gasto";
    cantidadInput.value = "";
    descripcionInput.value = "";
    fechaInput.value = todayStr();
    withSelect.value = (groupId === OTHER || (groupId && groupById(groupId))) ? groupId : "individual";
    onWithChange();
    payInst.value = "1";
    updatePayRow();
    syncExpIgnored();
  }

  // El mismo formulario se usa en la pestaña "Nuevo gasto" y en pantalla completa
  // (editar un gasto o agregar desde un grupo); se mueve entre los dos lugares.
  var expenseFormCard = document.getElementById("expenseFormCard");
  function mountExpenseForm(where){
    var slot = document.getElementById(where === "screen" ? "expenseScreenSlot" : "newExpenseSlot");
    if(expenseFormCard.parentNode !== slot) slot.appendChild(expenseFormCard);
  }
  function onExpenseScreenClosed(){
    mountExpenseForm("panel");
    resetForm();
    focusAmount();
  }

  function openNewExpense(groupId){
    mountExpenseForm("screen");
    resetForm(groupId);
    openScreen(expenseScreen);
    setTimeout(function(){ try{ cantidadInput.focus(); }catch(e){} }, 50);
  }
  document.getElementById("expenseScreenBack").addEventListener("click", function(){ goBack(); });

  saveBtn.addEventListener("click", function(){
    var amount = parseAmount(cantidadInput.value);
    if(!amount || amount <= 0){
      showToast("Poné una cantidad válida");
      return;
    }
    var isCompartido = withSelect.value !== "individual";
    var editing = editingId ? findExpense(editingId) : null;
    var base = {
      date: fechaInput.value || todayStr(),
      amount: amount,
      description: descripcionInput.value.trim(),
      categoryId: categoriaSel.value
    };

    if(withSelect.value === OTHER){
      if(!saveOtherExpense(base)) return;
      // Un gasto ya cargado que se pasa a "Pagué del otro" sale de donde estaba.
      if(editing) removeExpense(editing.id);
      if(isScreenOpen(expenseScreen)) goBack();
      else { resetForm(OTHER); focusAmount(); }
      showToast("Guardado en Pagué del otro");
      renderAll();
      return;
    }

    var exp = Object.assign({
      id: editing ? editing.id : uid(),
      scope: isCompartido ? "compartido" : "personal",
      paidBy: isCompartido ? currentSplit.paidBy : "me",
      ignored: !isCompartido && !!editing && expIgnoredBox.checked
    }, base);
    if(isCompartido){
      exp.groupId = currentSplit.groupId;
      exp.splitType = currentSplit.splitType;
      if(currentSplit.splitType === "completo") exp.owedBy = currentSplit.owedBy;
    }

    var wasEditing = !!editing;
    if(wasEditing){
      var idx = state.expenses.findIndex(function(x){ return x.id === exp.id; });
      if(idx > -1) state.expenses[idx] = exp;
    } else {
      state.expenses.unshift(exp);
    }
    persist(function(){
      var row = withIgnored(expenseToRow(exp), exp, editing && editing.ignored);
      function send(r){
        return wasEditing
          ? sb.from("expenses").update(r).eq("id", exp.id)
          : sb.from("expenses").insert(Object.assign({id:exp.id}, r));
      }
      return send(row).then(function(r){
        if(r.error && "ignored" in row && (/ignored/.test(r.error.message || "") || r.error.code === "42501")){
          showToast("Falta correr supabase/13-solo-registro.sql");
          delete row.ignored; return send(row);
        }
        return r;
      });
    });
    saveExpenseLink(exp);
    var wasEdit = !!editingId;
    if(isScreenOpen(expenseScreen)){
      goBack();
    } else {
      var keepGroup = withSelect.value;
      resetForm(keepGroup);
      focusAmount();
    }
    showToast(wasEdit ? "Gasto actualizado" : "Gasto guardado");
    renderAll();
  });

  function removeExpense(id){
    state.expenses = state.expenses.filter(function(e){ return e.id !== id; });
    persist(function(){ return sb.from("expenses").delete().eq("id", id); });
  }

  // ---------------- deudas: guardar ----------------
  function debtToRow(d){
    function u(side){ return side.me ? session.user.id : (side.user || null); }
    function n(side){ return (side.me ? memberName("me") : side.name || "").slice(0, 40); }
    return {
      kind: d.kind, date: d.date, amount: d.amount,
      description: d.description || "", category_id: d.categoryId || null,
      creditor_user: u(d.creditor), creditor_name: n(d.creditor),
      debtor_user: u(d.debtor), debtor_name: n(d.debtor),
      note: d.note || null, settles_id: d.settlesId || null
    };
  }
  function saveDebt(d, isUpdate){
    var old = isUpdate ? debtById(d.id) : null, prevIgnored = !!(old && old.ignored);
    if(isUpdate){
      var idx = state.debts.findIndex(function(x){ return x.id === d.id; });
      if(idx > -1) state.debts[idx] = d; else state.debts.unshift(d);
    } else {
      state.debts.unshift(d);
    }
    return persist(function(){
      function send(row){
        return isUpdate
          ? sb.from("debts").update(row).eq("id", d.id)
          : sb.from("debts").insert(Object.assign({id:d.id}, row));
      }
      var prev = isUpdate ? prevIgnored : false;
      var row = withIgnored(debtToRow(d), d, prev);
      return send(row).then(function(r){
        // Falta correr la parte 12 (columna inexistente o sin permiso para editarla): guardar sin ellas.
        if(r.error && (/note|settles_id|ignored/.test(r.error.message || "") || r.error.code === "42501")){
          if("ignored" in row) showToast("Falta correr supabase/13-solo-registro.sql");
          else if(row.note || row.settles_id) showToast("Falta correr supabase/12-deudas-detalle.sql: se guardó sin comentario ni vínculo");
          delete row.note; delete row.settles_id; delete row.ignored; return send(row);
        }
        return r;
      });
    });
  }
  function deleteDebt(id){
    state.debts = state.debts.filter(function(d){ return d.id !== id; });
    return persist(function(){ return sb.from("debts").delete().eq("id", id); });
  }

  function loadExpenseIntoForm(e){
    fechaInput.value = e.date;
    cantidadInput.value = e.amount;
    descripcionInput.value = e.description || "";
    categoriaSel.value = e.categoryId;
    renderCatChips();
    if(e.scope === "personal"){
      withSelect.value = "individual";
      onWithChange();
    } else {
      withSelect.value = e.groupId;
      onWithChange();
      currentSplit = {splitType:e.splitType, paidBy:e.paidBy, groupId:e.groupId};
      if(e.splitType === "completo") currentSplit.owedBy = e.owedBy;
      updateSplitSummaryText();
    }
    // la categoría va después del grupo (cada grupo tiene sus categorías)
    if(!Array.prototype.some.call(categoriaSel.options, function(o){ return o.value === e.categoryId; })){
      var opt = document.createElement("option");
      opt.value = e.categoryId; opt.textContent = categoryName(e.categoryId);
      categoriaSel.appendChild(opt);
    }
    categoriaSel.value = e.categoryId;
    renderCatChips();
    editingId = e.id;
    expIgnoredBox.checked = !!e.ignored;
    syncExpIgnored();
    loadExpenseLink(e);
    saveBtn.textContent = "Guardar cambios";
    document.getElementById("expenseScreenTitle").textContent = "Editar gasto";
  }

  // ---------------- render: filas de gasto ----------------
  // Cuánto de un gasto compartido te corresponde realmente a vos (tu costo real),
  // sin importar quién puso la plata.
  function myShareOf(e){
    if(e.scope !== "compartido") return null;
    var g = groupById(e.groupId);
    if(!g || g.memberIds.indexOf("me") === -1) return null;
    if(e.splitType === "equitativo"){
      var n = g.memberIds.length || 1;
      return e.amount / n;
    }
    // completo: si el 100% es tuyo, es todo tu costo; si es del otro, no te cuesta nada
    return e.owedBy === "me" ? e.amount : 0;
  }

  function expenseRowHTML(e, opts){
    opts = opts || {};
    var titleText = e.description ? e.description : categoryName(e.categoryId);
    var subParts = [];
    if(e.description) subParts.push(categoryName(e.categoryId));
    var displayAmount = e.amount;

    if(e.scope === "compartido"){
      var g = groupById(e.groupId);
      if(opts.personalView){
        displayAmount = myShareOf(e) || 0;
        subParts.push((g ? g.name : "grupo") + " · tu parte de " + money(e.amount));
      } else {
        var partSub = (g ? g.name : "grupo") + " · pagó " + memberName(e.paidBy);
        if(e.splitType === "completo"){
          partSub += " · 100% " + memberName(e.owedBy);
        } else {
          partSub += " · equitativo";
        }
        subParts.push(partSub);
      }
    }
    var dateLabel = opts.showDate ? formatDateShort(e.date) + " · " : "";
    return (
      '<div class="expense-row" data-id="'+e.id+'">' +
        '<div class="expense-cat-dot" style="background:'+categoryColorVar(e.categoryId)+'"></div>' +
        '<div class="expense-main">' +
          '<div class="expense-title">'+ dateLabel + esc(titleText) +'</div>' +
          '<div class="expense-sub">'+ esc(subParts.join(" · ")) +'</div>' +
        '</div>' +
        '<div class="expense-amount">'+ money(displayAmount) +'</div>' +
        '<span class="chevron">›</span>' +
      '</div>'
    );
  }

  function categoryColorVar(categoryId){
    var idx = state.categories.findIndex(function(c){ return c.id === categoryId; });
    if(idx < 0){
      // categoría propia de un grupo: color fijo según el nombre
      var name = categoryName(categoryId), h = 0;
      for(var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
      idx = h;
    }
    return "var(--series-" + ((idx % 8) + 1) + ")";
  }

  function formatDateShort(d){
    var parts = d.split("-");
    return parts[2] + "/" + parts[1];
  }

  function formatDateLong(d){
    var months = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
    var parts = d.split("-").map(Number);
    return parts[2] + " " + months[parts[1]-1] + " " + parts[0];
  }

  function attachRowClickHandlers(container){
    container.querySelectorAll("[data-id]").forEach(function(row){
      row.addEventListener("click", function(){
        openExpenseDetail(row.getAttribute("data-id"));
      });
    });
  }

  var MONTHS_SHORT = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
  function ledgerDateHTML(dateStr){
    var parts = dateStr.split("-").map(Number);
    return '<div class="ledger-date"><span class="mon">'+ MONTHS_SHORT[parts[1]-1] +'</span><span class="day">'+ parts[2] +'</span></div>';
  }

  // Si el gasto compartido te da un saldo a favor o en contra, devuelve {label, amount, cls}.
  // Para grupos de 2 personas esto coincide siempre con "tu parte" del gasto.
  function balanceEffectOf(e){
    var share = myShareOf(e);
    if(share === null) return null;
    var paidByMe = e.paidBy === "me" ? e.amount : 0;
    var net = paidByMe - share;
    if(net > 0.5) return {label:"te deben", amount:net, cls:"positive"};
    if(net < -0.5) return {label:"debés", amount:-net, cls:"negative"};
    return {label:"", amount:share, cls:""};
  }

  // Fila de lista (Detalle / Movimientos): fecha a la izquierda, descripción + contexto, saldo a la derecha
  // opts.personalView: para "Mis gastos" — muestra cuánto te costó realmente el gasto (tu parte),
  // sin el lenguaje de saldo (prestaste/pediste), que es propio de la vista de Grupos.
  function expenseLedgerRowHTML(e, opts){
    opts = opts || {};
    var titleText = e.description ? e.description : categoryName(e.categoryId);
    var subParts = [];
    if(e.description) subParts.push(categoryName(e.categoryId));
    if(e.fromDebt) subParts.push("pagó " + e.paidByName + " · le debés");

    var amount = e.amount, statusHTML = "", amountCls = "";

    if(e.scope === "compartido"){
      var g = groupById(e.groupId);
      subParts.push((g ? g.name : "grupo") + " · " + (e.paidBy === "me" ? "pagaste" : memberName(e.paidBy) + " pagó") + " " + money(e.amount));
      if(opts.personalView){
        amount = myShareOf(e) || 0;
      } else {
        var effect = balanceEffectOf(e);
        if(effect){
          amount = effect.amount;
          amountCls = effect.cls;
          if(effect.label) statusHTML = '<div class="ledger-status '+effect.cls+'">'+effect.label+'</div>';
        }
      }
    }

    return (
      '<div class="ledger-row" data-id="'+e.id+'">' +
        ledgerDateHTML(e.date) +
        '<div class="ledger-dot" style="background:'+categoryColorVar(e.categoryId)+'"></div>' +
        '<div class="ledger-main">' +
          '<div class="ledger-title">'+ esc(titleText) +'</div>' +
          '<div class="ledger-sub">'+ esc(subParts.join(" · ")) +'</div>' +
        '</div>' +
        '<div class="ledger-right">' +
          statusHTML +
          '<div class="ledger-amount'+(amountCls?(" "+amountCls):"")+'">'+ money(amount) +'</div>' +
        '</div>' +
      '</div>'
    );
  }

  function settlementLedgerRowHTML(s){
    return (
      '<div class="ledger-row">' +
        ledgerDateHTML(s.date) +
        '<div class="ledger-dot" style="background:var(--warn);"></div>' +
        '<div class="ledger-main">' +
          '<div class="ledger-title">Pago registrado</div>' +
          '<div class="ledger-sub">'+ esc(memberName(s.from)) +' → '+ esc(memberName(s.to)) +'</div>' +
        '</div>' +
        '<div class="ledger-right">' +
          '<div class="ledger-amount">'+ money(s.amount) +'</div>' +
        '</div>' +
      '</div>'
    );
  }

  // ---------------- pantallas completas con "atrás" ----------------
  // Cada pantalla abierta agrega una entrada al historial, así el botón atrás del
  // celular/navegador la cierra en vez de salir de la app.
  var screenStack = [];
  // Algunos visores embebidos bloquean el historial; ahí se cierra sin usarlo.
  var historyOk = true;
  function openScreen(el){
    el.hidden = false;
    el.querySelector(".modal-sheet").scrollTop = 0;
    if(screenStack.indexOf(el) !== -1) return;
    screenStack.push(el);
    el.style.zIndex = 50 + screenStack.length;
    if(historyOk){
      try{ history.pushState({screenDepth: screenStack.length}, ""); }
      catch(e){ historyOk = false; }
    }
  }
  function hideScreen(el){
    el.hidden = true;
    if(el === expenseScreen) onExpenseScreenClosed();
    if(el === debtScreen) onDebtScreenClosed();
  }
  function goBack(){
    if(!screenStack.length) return;
    if(historyOk) history.back();
    else hideScreen(screenStack.pop());
  }
  // Cambia la pantalla de arriba por otra (ej.: detalle → editar) sin tocar el historial.
  function replaceTopScreen(el){
    var top = screenStack.pop();
    if(!top){ openScreen(el); return; }
    hideScreen(top);
    el.hidden = false;
    el.querySelector(".modal-sheet").scrollTop = 0;
    screenStack.push(el);
    el.style.zIndex = 50 + screenStack.length;
  }
  function isScreenOpen(el){ return screenStack.indexOf(el) !== -1; }

  function closeAllScreens(){
    var n = screenStack.length;
    var closing = screenStack;
    screenStack = [];
    closing.forEach(hideScreen);
    if(n && historyOk) history.go(-n);
  }
  window.addEventListener("popstate", function(ev){
    var depth = (ev.state && ev.state.screenDepth) || 0;
    while(screenStack.length > depth){ hideScreen(screenStack.pop()); }
  });

  // ---------------- detalle del gasto (estilo Splitwise) ----------------
  var detailModal = document.getElementById("detailModal");
  var confirmDeleteModal = document.getElementById("confirmDeleteModal");
  var currentDetailId = null;

  function openExpenseDetail(id){
    var e = findExpense(id);
    if(!e) return;
    currentDetailId = id;

    document.getElementById("detailCat").textContent = categoryName(e.categoryId);
    var detailDescEl = document.getElementById("detailDesc");
    detailDescEl.textContent = e.description || "";
    detailDescEl.style.display = e.description ? "block" : "none";
    document.getElementById("detailAmount").textContent = money(e.amount);
    var metaParts = ["Añadido el " + formatDateLong(e.date)];
    metaParts.push(e.scope === "compartido" ? (groupById(e.groupId) ? groupById(e.groupId).name : "Grupo") : "Individual");
    document.getElementById("detailMeta").textContent = metaParts.join(" · ");

    var bd = document.getElementById("detailBreakdown");
    if(e.scope === "compartido"){
      var g = groupById(e.groupId);
      var lines = [];
      lines.push({label:(e.paidBy === "me" ? "Pagaste" : memberName(e.paidBy) + " pagó"), amt: e.amount});
      if(e.splitType === "equitativo"){
        var n = g ? g.memberIds.length : 1;
        var share = e.amount / n;
        (g ? g.memberIds : []).forEach(function(mid){
          lines.push({label:(mid === "me" ? "Debés" : memberName(mid) + " debe"), amt: share});
        });
      } else {
        lines.push({label:(e.owedBy === "me" ? "Debés" : memberName(e.owedBy) + " debe"), amt: e.amount});
      }
      bd.innerHTML = lines.map(function(l){
        return '<div class="line"><span>'+esc(l.label)+'</span><span class="amt">'+money(l.amt)+'</span></div>';
      }).join("");
    } else if(e.fromDebt){
      bd.innerHTML =
        '<div class="line"><span>'+esc(e.paidByName)+' pagó</span><span class="amt">'+money(e.amount)+'</span></div>' +
        '<div class="line"><span>Le debés a '+esc(e.paidByName)+'</span><span class="amt">'+money(e.amount)+'</span></div>';
    } else {
      bd.innerHTML = '<div class="line"><span>Gasto personal</span></div>';
    }
    openScreen(detailModal);
  }

  document.getElementById("detailCloseBtn").addEventListener("click", goBack);

  document.getElementById("detailEditBtn").addEventListener("click", function(){
    var e = findExpense(currentDetailId);
    if(!e) return;
    if(e.fromDebt){ var d = debtById(e.debtId); if(d) openDebtForm(d); return; }
    mountExpenseForm("screen");
    loadExpenseIntoForm(e);
    replaceTopScreen(expenseScreen);
  });

  var pendingDelete = null;
  function askDelete(title, onConfirm){
    pendingDelete = onConfirm;
    document.getElementById("confirmDeleteTitle").textContent = title;
    confirmDeleteModal.hidden = false;
  }
  document.getElementById("detailDeleteBtn").addEventListener("click", function(){
    pendingDelete = null;
    document.getElementById("confirmDeleteTitle").textContent = "¿Eliminar gasto?";
    confirmDeleteModal.hidden = false;
  });
  document.getElementById("cancelDeleteBtn").addEventListener("click", function(){
    pendingDelete = null;
    confirmDeleteModal.hidden = true;
  });
  document.getElementById("confirmDeleteBtn").addEventListener("click", function(){
    if(pendingDelete){
      var fn = pendingDelete;
      pendingDelete = null;
      confirmDeleteModal.hidden = true;
      fn();
      return;
    }
    var deleted = findExpense(currentDetailId);
    if(deleted && deleted.fromDebt){
      deleteDebt(deleted.debtId);
    } else {
      var deletedId = currentDetailId;
      state.expenses = state.expenses.filter(function(e){ return e.id !== deletedId; });
      persist(function(){ return sb.from("expenses").delete().eq("id", deletedId); });
    }
    confirmDeleteModal.hidden = true;
    goBack();
    renderAll();
    showToast("Gasto eliminado");
  });

  // ---------------- render: grupos ----------------
  function computeGroupBalances(groupId){
    var g = groupById(groupId);
    if(!g) return {};
    var balances = {};
    g.memberIds.forEach(function(id){ balances[id] = 0; });

    var groupExpenses = state.expenses.filter(function(e){ return e.scope === "compartido" && e.groupId === groupId; });
    groupExpenses.forEach(function(e){
      balances[e.paidBy] = (balances[e.paidBy]||0) + e.amount;
      if(e.splitType === "equitativo"){
        var n = g.memberIds.length || 1;
        var share = e.amount / n;
        g.memberIds.forEach(function(id){ balances[id] -= share; });
      } else if(e.splitType === "completo"){
        balances[e.owedBy] = (balances[e.owedBy]||0) - e.amount;
      }
    });

    var groupSettlements = state.settlements.filter(function(s){ return s.groupId === groupId; });
    groupSettlements.forEach(function(s){
      // "from" le pagó a "to": el balance de "from" mejora, el de "to" se reduce.
      balances[s.from] = (balances[s.from]||0) + s.amount;
      balances[s.to] = (balances[s.to]||0) - s.amount;
    });
    return balances;
  }

  // ---------------- grupos: lista principal ----------------
  // "Personal" es un grupo fijo (no está en la base): son los gastos con scope "personal".
  var PERSONAL = "individual";
  var currentGroupId = null;
  var groupScreen = document.getElementById("groupScreen");

  function expensesOf(groupId){
    return groupId === PERSONAL
      ? personalExpenses()
      : state.expenses.filter(function(e){ return e.scope === "compartido" && e.groupId === groupId; });
  }
  function sumAmounts(list){ return list.reduce(function(s, e){ return s + e.amount; }, 0); }
  function monthName(ym){ return monthLabel(ym).split(" ")[0].toLowerCase(); }

  function membersText(g, showPending){
    return g.memberIds.map(function(id){
      if(id === "me") return "Vos";
      var m = state.members.filter(function(x){ return x.id === id; })[0];
      var name = m ? m.name : "—";
      return (showPending && m && m.joined === false) ? name + " (sin unirse)" : name;
    }).join(", ");
  }

  var PERSON_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="8" r="4" fill="currentColor"/><path d="M4 20c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="currentColor"/></svg>';
  function avatarHTML(groupId, extraCls){
    var cls = "group-avatar" + (extraCls ? " " + extraCls : "");
    if(groupId === PERSONAL) return '<div class="'+cls+' personal">'+PERSON_ICON+'</div>';
    if(groupId === OTHER) return '<div class="'+cls+' ghost">⇆</div>';
    var idx = state.groups.findIndex(function(g){ return g.id === groupId; });
    var g = state.groups[idx];
    var letter = g ? (g.name.trim().charAt(0) || "?").toUpperCase() : "?";
    return '<div class="'+cls+'" style="background:var(--series-'+((Math.max(idx,0) % 8) + 1)+')">'+esc(letter)+'</div>';
  }

  // Tu saldo en el grupo: > 0 te deben, < 0 debés.
  function myNet(groupId){ return computeGroupBalances(groupId).me || 0; }

  function balanceLine(groupId){
    var g = groupById(groupId);
    var others = g.memberIds.filter(function(id){ return id !== "me"; });
    if(others.length === 0) return {text:"Todavía estás solo en este grupo", cls:""};
    var net = myNet(groupId);
    if(Math.abs(net) < 1) return {text:"Al día", cls:""};
    if(others.length === 1){
      var o = memberName(others[0]);
      return net > 0
        ? {text:o + " te debe " + money(net), cls:"positive"}
        : {text:"Le debés " + money(-net) + " a " + o, cls:"negative"};
    }
    return net > 0
      ? {text:"Te deben " + money(net), cls:"positive"}
      : {text:"Debés " + money(-net), cls:"negative"};
  }

  function groupCardHTML(groupId, name, spent, line){
    return '<button type="button" class="group-card" data-group="'+esc(groupId)+'">' +
      avatarHTML(groupId) +
      '<div class="group-card-main">' +
        '<div class="group-card-name">'+esc(name)+'</div>' +
        '<div class="group-card-spent">Gastado en '+monthName(currentYM())+' <strong>'+money(spent)+'</strong></div>' +
        (line ? '<div class="group-card-balance '+line.cls+'">'+esc(line.text)+'</div>' : '') +
      '</div>' +
      '<span class="chevron">›</span>' +
    '</button>';
  }

  function renderGroupList(){
    var ym = currentYM();
    function inMonth(e){ return e.date.slice(0,7) === ym; }

    // Arriba los individuales (Personal y los grupos donde estás solo); después, bajo una raya, los compartidos.
    var cards = [groupCardHTML(PERSONAL, "Personal", sumAmounts(expensesOf(PERSONAL).filter(inMonth)), null)];
    var shared = [];
    var fmap = friendsMap();
    var people = Object.keys(fmap).map(function(k){ return fmap[k]; });
    var totalNet = people.reduce(function(s, p){ return s + p.net; }, 0), withOthers = people.length;
    state.groups.forEach(function(g){
      var html = groupCardHTML(g.id, g.name, sumAmounts(expensesOf(g.id).filter(inMonth)), g.memberIds.length > 1 ? balanceLine(g.id) : null);
      if(g.memberIds.length > 1) shared.push(html);
      else cards.push(html);
    });
    // "Pagué del otro" aparece solo, cuando hay algo anotado ahí.
    if((state.debts || []).length){
      var nets = otherTotals();
      shared.push('<button type="button" class="group-card" id="otherCard">' + avatarHTML(OTHER) +
        '<div class="group-card-main"><div class="group-card-name">Pagué del otro</div>' +
        (nets.toMe >= 1 ? '<div class="group-card-balance positive">Te deben '+money(nets.toMe)+'</div>' : '') +
        (nets.iOwe >= 1 ? '<div class="group-card-balance negative">Debés '+money(nets.iOwe)+'</div>' : '') +
        (nets.toMe < 1 && nets.iOwe < 1 ? '<div class="group-card-balance">Al día</div>' : '') +
        '</div><span class="chevron">›</span></button>');
    }
    if(shared.length) cards.push('<div class="group-divider"><span>Grupos compartidos</span></div>');
    cards = cards.concat(shared);
    if(state.groups.length === 0){
      cards.push('<button type="button" class="group-card group-card-empty" id="emptyGroupCta">' +
        '<div class="group-avatar ghost">＋</div>' +
        '<div class="group-card-main"><div class="group-card-name">Compartí gastos</div>' +
        '<div class="group-card-spent">Creá un grupo o unite con un código</div></div>' +
        '<span class="chevron">›</span></button>');
    }

    // Lo que te costó el mes: tus gastos personales + tu parte de los compartidos.
    var myMonth = sumAmounts(expensesOf(PERSONAL).filter(inMonth)) +
      state.expenses.filter(function(e){ return e.scope === "compartido" && inMonth(e); })
        .reduce(function(s, e){ return s + (myShareOf(e) || 0); }, 0);

    var head;
    if(withOthers === 0) head = 'Este mes gastaste <span class="accent">'+money(myMonth)+'</span>';
    else if(Math.abs(totalNet) < 1) head = 'En general, <span class="accent">estás al día</span>';
    else if(totalNet > 0) head = 'En general, te deben <span class="positive">'+money(totalNet)+'</span>';
    else head = 'En general, debés <span class="negative">'+money(-totalNet)+'</span>';
    var sub = withOthers === 0 ? '' : '<div class="overview-sub">Tus gastos de '+monthName(ym)+': '+money(myMonth)+'</div>';
    // Quién: una línea por persona, juntando los grupos y "Pagué del otro".
    var who = people.filter(function(p){ return Math.abs(p.net) >= 1; })
      .sort(function(x, y){ return Math.abs(y.net) - Math.abs(x.net); })
      .map(function(p){
        var t = netText(p.side.name, p.net);
        return '<button type="button" class="who-row" data-person="'+esc(p.key)+'"><span class="'+t.cls+'">'+esc(t.text)+'</span><span class="chevron">›</span></button>';
      }).join("");
    var asks = (state.friends || []).filter(function(f){ return f.pending && !f.mine; }).map(function(f){
      return '<div class="friend-ask"><span><strong>'+esc(f.name)+'</strong> quiere agregarte como amigo</span>' +
        '<button type="button" class="btn-ghost small-btn" data-accept="'+esc(f.id)+'">Aceptar</button></div>';
    }).join("");
    var ov = document.getElementById("overview");
    ov.innerHTML = asks + '<div class="overview-head">'+head+'</div>' + (who ? '<div class="who-list">'+who+'</div>' : '') + sub;
    ov.querySelectorAll("[data-person]").forEach(function(b){ b.addEventListener("click", function(){ openPersonScreen(b.getAttribute("data-person")); }); });
    bindAccept(ov);

    var list = document.getElementById("groupList");
    list.innerHTML = cards.join("");
    list.querySelectorAll(".group-card[data-group]").forEach(function(card){
      card.addEventListener("click", function(){ openGroupScreen(card.getAttribute("data-group")); });
    });
    var oc = document.getElementById("otherCard");
    if(oc) oc.addEventListener("click", function(){ resetTable("other"); renderOtherScreen(); openScreen(otherScreen); });
    var cta = document.getElementById("emptyGroupCta");
    if(cta) cta.addEventListener("click", openSettings);
  }

  // ---------------- pantalla de un grupo ----------------
  // ---------------- tabla de movimientos con filtros tipo Excel ----------------
  // Cada tabla guarda sus filtros: meses y categorías elegidos (null = todos) y el orden por total.
  var tables = {};
  var PAGO_CAT = "__pago", LOAN_CAT = "__prestamo";
  var MONTHS_ABBR = ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"];
  // Filtros extra (en la línea del encabezado: Fecha, Anotó, Pagó, Categoría, Grupo, Tipo): quién pagó, quién lo anotó y en qué grupo.
  var EXTRA_FILTERS = [{col:"type", key:"types", label:"Tipo"}, {col:"payer", key:"payers", label:"Pagó"}, {col:"author", key:"authors", label:"Anotó"}, {col:"group", key:"groups", label:"Grupo"}];
  function tableState(tid){ return tables[tid] || (tables[tid] = {months:null, cats:null, sort:null, payers:null, authors:null, groups:null, types:null}); }
  function resetTable(tid){ tables[tid] = {months:null, cats:null, sort:null, payers:null, authors:null, groups:null, types:null}; }
  // Ingresos (Personal, con finanzas activada): filas aparte, en azul, que no suman a los gastos.
  var INCOME_CAT = "__ingreso";
  function incomeRows(){
    if(!finOn()) return [];
    var rate = Number(fin.settings.usdRate) || 1;
    return (fin.movements || []).filter(function(m){ return m.kind === "ingreso"; }).map(function(m){
      var usd = m.currency === "USD";
      return {id:null, date:m.date, catId:INCOME_CAT, isIncome:true, type:"Ingreso",
        title: m.description || m.category || "Ingreso", extra: (m.category || "") + (usd ? " · US$ " + m.amount : ""),
        amount: usd ? m.amount * rate : m.amount, status:"ingreso", cls:"income"};
    });
  }
  function catLabel(catId){ return catId === PAGO_CAT ? "Pago" : catId === LOAN_CAT ? "Préstamo" : catId === INCOME_CAT ? "Ingreso" : categoryName(catId); }
  function catColor(catId){ return catId === PAGO_CAT ? "var(--warn)" : catId === LOAN_CAT ? "var(--ink-soft)" : catId === INCOME_CAT ? "var(--income)" : categoryColorVar(catId); }
  function dayLabel(d){ var p = d.split("-").map(Number); return p[2] + " " + MONTHS_ABBR[p[1]-1]; }

  // rows: [{id, date, catId, title, extra, amount, status, cls, isPago}] (debtId en vez de id: abre la edición de Pagué del otro)
  // Debajo del nombre: la categoría (si el nombre no es ya la categoría) y datos extra.
  function subLine(r){
    var parts = [];
    if(r.title && r.title !== catLabel(r.catId)) parts.push(catLabel(r.catId));
    if(r.extra) parts.push(r.extra);
    return parts.join(" · ");
  }
  // opts.split: en un grupo, entre cuántos se divide (el pie muestra la parte de cada uno).
  // opts.paid: en el Resumen, columna "Pagué" (el gasto completo si lo pagaste vos, fila.paid) y "Mi parte".
  function renderMovTable(el, tid, rows, rerender, opts){
    opts = opts || {};
    var st = tableState(tid);
    if(rows.length === 0){
      el.innerHTML = '<div class="empty-state">Todavía no hay movimientos.</div>';
      return;
    }
    var shown = rows.filter(function(r){
      return (!st.months || st.months.indexOf(r.date.slice(0,7)) !== -1) &&
             (!st.cats || st.cats.indexOf(r.catId) !== -1) &&
             EXTRA_FILTERS.every(function(f){ return !st[f.key] || st[f.key].indexOf(r[f.col]) !== -1; });
    });
    shown.sort(function(a, b){
      if(st.sort === "desc") return b.amount - a.amount;
      if(st.sort === "asc") return a.amount - b.amount;
      return b.date.localeCompare(a.date);
    });
    var gastos = shown.filter(function(r){ return !r.isPago && !r.isIncome; });
    var ingresos = shown.filter(function(r){ return r.isIncome; });
    var totalIn = ingresos.reduce(function(sum, r){ return sum + r.amount; }, 0);
    var total = gastos.reduce(function(sum, r){ return sum + r.amount; }, 0);
    var filtered = !!(st.months || st.cats || st.payers || st.authors || st.groups || st.types);
    function thBtn(col, label, active){
      return '<button type="button" class="th-btn'+(active ? " active" : "")+'" data-col="'+col+'" aria-haspopup="dialog">' +
        label + '<span class="th-caret" aria-hidden="true">'+(active ? "●" : "▾")+'</span></button>';
    }
    // Solo los filtros extra que tienen más de una opción en esta tabla.
    function extraBtn(col){
      var f = EXTRA_FILTERS.filter(function(x){ return x.col === col; })[0], vals = {};
      rows.forEach(function(r){ if(r[col]) vals[r[col]] = true; });
      return Object.keys(vals).length > 1 || st[f.key] ? thBtn(col, f.label, !!st[f.key]) : "";
    }
    // Encabezado: una sola línea (si no entra, se desliza de costado).
    var line = thBtn("fecha", "Fecha", !!st.months) + extraBtn("author") + extraBtn("payer") +
      thBtn("cat", "Categoría", !!st.cats) + extraBtn("group") + extraBtn("type");
    var oldLine = el.querySelector(".th-line"), lineScroll = oldLine ? oldLine.scrollLeft : 0;
    var body = shown.map(function(r){
      return '<tr'+(r.id ? ' data-id="'+esc(r.id)+'"' : r.debtId ? ' data-debt="'+esc(r.debtId)+'"' : '')+(r.record ? ' class="is-record"' : '')+'>' +
        '<td class="c-date">'+dayLabel(r.date)+'</td>' +
        '<td class="c-cat"><div class="c-cat-name"><span class="c-dot" style="background:'+catColor(r.catId)+'"></span>'+esc(r.title || catLabel(r.catId))+'</div>' +
          (subLine(r) ? '<div class="c-desc">'+esc(subLine(r))+'</div>' : '') + '</td>' +
        (opts.paid ? '<td class="num"><div class="c-amt'+(r.paid ? '' : ' muted')+'">'+(r.paid ? money(r.paid) : '—')+'</div></td>' : '') +
        '<td class="num"><div class="c-amt'+(r.isIncome ? ' income' : '')+'">'+(r.isIncome ? '+' : '')+money(r.amount)+'</div>' +
          (r.status ? '<div class="c-status '+(r.cls || "")+'">'+esc(r.status)+'</div>' : '') + '</td>' +
      '</tr>';
    }).join("");
    el.innerHTML = '<table class="mov-table'+(opts.paid ? ' with-paid' : '')+'"><colgroup><col class="col-date"><col>' +
        (opts.paid ? '<col class="col-paid">' : '') + '<col class="col-total"></colgroup><thead><tr>' +
        '<th colspan="2"><div class="th-line">' + line + '</div></th>' +
        (opts.paid ? '<th class="num th-plain">Pagué</th>' : '') +
        '<th class="num">' + thBtn("total", opts.paid ? "Mi parte" : "Total", !!st.sort) + '</th>' +
      '</tr></thead><tbody>' +
      (body || '<tr><td colspan="'+(opts.paid ? 4 : 3)+'" class="empty-state">Nada coincide con el filtro.</td></tr>') +
      '</tbody><tfoot>' + (function(){
        var count = gastos.length+' gasto'+(gastos.length === 1 ? "" : "s") +
          (ingresos.length ? ' · ' + ingresos.length + ' ingreso' + (ingresos.length === 1 ? "" : "s") : '') +
          (filtered ? ' · <button type="button" class="link-btn" data-clear>Quitar filtros</button>' : '');
        var totalCell = '<td class="num"><div class="c-amt">'+money(total)+'</div><div class="c-status">total</div></td>';
        if(opts.paid){
          var paid = gastos.reduce(function(sum, r){ return sum + (r.paid || 0); }, 0);
          return '<tr><td colspan="2">'+count+'</td><td class="num"><div class="c-amt">'+money(paid)+'</div></td><td class="num"><div class="c-amt">'+money(total)+'</div></td></tr>' +
            (ingresos.length ? '<tr class="foot-amounts"><td colspan="3" class="num"><div class="c-status income">ingresos</div></td><td class="num"><div class="c-amt income">+'+money(totalIn)+'</div></td></tr>' : '');
        }
        var extra = opts.split > 1 ? {v: total / opts.split, label: opts.split === 2 ? "la mitad" : "c/u"}
          : ingresos.length ? {v: totalIn, label: "ingresos", cls: " income"} : null;
        if(ingresos.length && !(opts.split > 1)) totalCell = totalCell.replace(">total<", ">egresos<");
        // Con un monto extra (mitad o pagaste), va en una segunda fila para no achicar las columnas.
        if(!extra) return '<tr><td colspan="2">'+count+'</td>'+totalCell+'</tr>';
        return '<tr><td colspan="3">'+count+'</td></tr>' +
          '<tr class="foot-amounts"><td colspan="2" class="num"><div class="c-amt'+(extra.cls || '')+'">'+money(extra.v)+'</div><div class="c-status">'+extra.label+'</div></td>'+totalCell+'</tr>';
      })() + '</tfoot></table>';

    el.querySelector(".th-line").scrollLeft = lineScroll;
    el.querySelectorAll(".th-btn").forEach(function(btn){
      btn.addEventListener("click", function(){ openFilterPop(btn, tid, btn.getAttribute("data-col"), rows, rerender); });
    });
    el.querySelectorAll("tr[data-id]").forEach(function(tr){
      tr.addEventListener("click", function(){ openExpenseDetail(tr.getAttribute("data-id")); });
    });
    bindDebtRows(el);
    var clr = el.querySelector("[data-clear]");
    if(clr) clr.addEventListener("click", function(){ var s0 = tableState(tid).sort; resetTable(tid); tableState(tid).sort = s0; rerender(); });
  }

  // ---------------- ventanita de filtro ----------------
  var filterPop = document.getElementById("filterPop");
  var filterPopBackdrop = document.getElementById("filterPopBackdrop");
  var fpSearch = document.getElementById("fpSearch");
  var fpList = document.getElementById("fpList");
  var fpCtx = null;

  function openFilterPop(anchor, tid, col, rows, rerender){
    var st = tableState(tid);
    var items = [], selected = null;
    if(col === "fecha"){
      var yms = {};
      rows.forEach(function(r){ yms[r.date.slice(0,7)] = true; });
      items = Object.keys(yms).sort().reverse().map(function(ym){ return {value:ym, label:monthLabel(ym)}; });
      selected = st.months;
    } else if(col !== "cat" && col !== "total"){
      var f = EXTRA_FILTERS.filter(function(x){ return x.col === col; })[0], vals = {};
      rows.forEach(function(r){ if(r[col]) vals[r[col]] = true; });
      items = Object.keys(vals).sort().map(function(v){ return {value:v, label:v}; });
      selected = st[f.key];
    } else if(col === "cat"){
      var cats = {};
      rows.forEach(function(r){ cats[r.catId] = true; });
      items = allCategories().filter(function(c){ return cats[c.id]; }).map(function(c){ return {value:c.id, label:c.name}; });
      if(cats[PAGO_CAT]) items.push({value:PAGO_CAT, label:"Pago"});
      if(cats[LOAN_CAT]) items.push({value:LOAN_CAT, label:"Préstamo"});
      if(cats[INCOME_CAT]) items.push({value:INCOME_CAT, label:"Ingreso"});
      selected = st.cats;
    }
    fpCtx = {tid:tid, col:col, rerender:rerender, items:items,
      checked: items.reduce(function(m, it){ m[it.value] = !selected || selected.indexOf(it.value) !== -1; return m; }, {}),
      sort: st.sort};

    var isSort = col === "total";
    document.getElementById("fpFilterPart").hidden = isSort;
    document.getElementById("fpSortPart").hidden = !isSort;
    if(isSort){
      filterPop.querySelectorAll('input[name="fpSort"]').forEach(function(r){ r.checked = r.value === (st.sort || ""); });
    } else {
      fpSearch.value = "";
      renderFpList();
    }
    filterPop.hidden = false;
    filterPopBackdrop.hidden = false;
    // ubicar debajo del encabezado, sin salirse de la pantalla
    var r = anchor.getBoundingClientRect();
    var w = filterPop.offsetWidth, vw = window.innerWidth, vh = window.innerHeight;
    filterPop.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + "px";
    var top = r.bottom + 4;
    if(top + filterPop.offsetHeight > vh - 8) top = Math.max(8, vh - filterPop.offsetHeight - 8);
    filterPop.style.top = top + "px";
    if(!isSort) try{ fpSearch.focus({preventScroll:true}); }catch(e){}
  }
  function visibleFpItems(){
    var q = fpSearch.value.trim().toLowerCase();
    return fpCtx.items.filter(function(it){ return !q || it.label.toLowerCase().indexOf(q) !== -1; });
  }
  function renderFpList(){
    var vis = visibleFpItems();
    fpList.innerHTML = vis.length === 0
      ? '<div class="fp-empty">Sin resultados</div>'
      : vis.map(function(it){
          return '<label class="fp-item"><input type="checkbox" value="'+esc(it.value)+'"'+(fpCtx.checked[it.value] ? " checked" : "")+'> <span>'+esc(it.label)+'</span></label>';
        }).join("");
    fpList.querySelectorAll("input").forEach(function(cb){
      cb.addEventListener("change", function(){ fpCtx.checked[cb.value] = cb.checked; });
    });
  }
  fpSearch.addEventListener("input", renderFpList);
  document.getElementById("fpAll").addEventListener("click", function(){
    visibleFpItems().forEach(function(it){ fpCtx.checked[it.value] = true; });
    renderFpList();
  });
  document.getElementById("fpNone").addEventListener("click", function(){
    visibleFpItems().forEach(function(it){ fpCtx.checked[it.value] = false; });
    renderFpList();
  });
  function closeFilterPop(){ filterPop.hidden = true; filterPopBackdrop.hidden = true; fpCtx = null; }
  document.getElementById("fpCancel").addEventListener("click", closeFilterPop);
  filterPopBackdrop.addEventListener("click", closeFilterPop);
  document.getElementById("fpOk").addEventListener("click", function(){
    if(!fpCtx) return;
    var st = tableState(fpCtx.tid);
    if(fpCtx.col === "total"){
      var r = filterPop.querySelector('input[name="fpSort"]:checked');
      st.sort = r && r.value ? r.value : null;
    } else {
      var chosen = fpCtx.items.filter(function(it){ return fpCtx.checked[it.value]; }).map(function(it){ return it.value; });
      var value = chosen.length === fpCtx.items.length ? null : chosen;
      var xf = EXTRA_FILTERS.filter(function(x){ return x.col === fpCtx.col; })[0];
      if(fpCtx.col === "fecha") st.months = value; else if(xf) st[xf.key] = value; else st.cats = value;
    }
    var rerender = fpCtx.rerender;
    closeFilterPop();
    rerender();
  });

  // ---------------- gráfico de barras por mes ----------------
  function moneyShort(v){
    if(v >= 1000000) return "$" + (v / 1000000).toFixed(1).replace(".", ",") + "M";
    if(v >= 1000) return "$" + (v >= 10000 ? Math.round(v / 1000) : (v / 1000).toFixed(1).replace(".", ",")) + "k";
    return "$" + Math.round(v);
  }
  function niceMax(v){
    if(v <= 0) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }
  function addMonths(ym, k){
    var p = ym.split("-").map(Number);
    var d = new Date(p[0], p[1] - 1 + k, 1);
    return d.getFullYear() + "-" + (d.getMonth() < 9 ? "0" : "") + (d.getMonth() + 1);
  }
  // data: {ym: {total, sub}}; muestra hasta 12 meses seguidos (con los vacíos en cero).
  // opts.budget: presupuesto mensual, se dibuja como una línea horizontal.
  function renderMonthChart(el, data, onPick, opts){
    opts = opts || {};
    var keys = Object.keys(data).sort();
    if(keys.length === 0){ el.innerHTML = '<div class="empty-state">Todavía no hay gastos.</div>'; return; }
    var last = keys[keys.length - 1] > currentYM() ? keys[keys.length - 1] : currentYM();
    var first = keys[0];
    if(first < addMonths(last, -11)) first = addMonths(last, -11);
    var months = [];
    for(var ym = first; ym <= last; ym = addMonths(ym, 1)) months.push(ym);

    var W = 340, H = 210, padL = 40, padR = 8, padT = 22, padB = 26;
    var plotW = W - padL - padR, plotH = H - padT - padB;
    // Con ingresos (Personal): dos barras por mes, egreso (rojo) e ingreso (azul).
    var dual = months.some(function(m){ return (data[m] || {}).income > 0; });
    var maxV = 0;
    months.forEach(function(m){ maxV = Math.max(maxV, (data[m] || {}).total || 0, dual ? (data[m] || {}).income || 0 : 0); });
    if(opts.budget) maxV = Math.max(maxV, opts.budget);
    var top = niceMax(maxV);
    var step = plotW / months.length;
    var gap = Math.min(10, step * 0.28);
    var bw = Math.max(4, step - gap);
    var y = function(v){ return padT + plotH - (v / top) * plotH; };

    var grid = "";
    for(var i = 0; i <= 4; i++){
      var gv = top * i / 4, gy = y(gv);
      grid += '<line x1="'+padL+'" x2="'+(W - padR)+'" y1="'+gy+'" y2="'+gy+'" class="mc-grid'+(i === 0 ? " base" : "")+'"/>' +
        '<text x="'+(padL - 6)+'" y="'+(gy + 3.5)+'" class="mc-axis" text-anchor="end">'+moneyShort(gv)+'</text>';
    }
    var maxYm = months.reduce(function(b, m){ return ((data[m] || {}).total || 0) > ((data[b] || {}).total || 0) ? m : b; }, months[0]);
    function barPath(x, w, v){
      var by = y(v), h = padT + plotH - by, r = Math.min(4, w / 2, h);
      return h <= 0 ? "" :
        'M'+x+' '+(padT + plotH)+' V'+(by + r)+' Q'+x+' '+by+' '+(x + r)+' '+by+' H'+(x + w - r)+' Q'+(x + w)+' '+by+' '+(x + w)+' '+(by + r)+' V'+(padT + plotH)+' Z';
    }
    var bars = months.map(function(m, i){
      var v = (data[m] || {}).total || 0, vin = dual ? (data[m] || {}).income || 0 : 0;
      var x = padL + i * step + gap / 2;
      var by = y(v);
      var half = (bw - 2) / 2;
      var path = dual ? barPath(x, half, v) : barPath(x, bw, v);
      var pathIn = dual ? barPath(x + half + 2, half, vin) : "";
      var p = m.split("-").map(Number);
      var lbl = MONTHS_ABBR[p[1]-1] + (p[1] === 1 || i === 0 ? " " + String(p[0]).slice(2) : "");
      var showVal = !dual && v > 0 && (m === maxYm || m === currentYM());
      var any = v > 0 || vin > 0;
      return '<g class="mc-bar'+(any ? "" : " empty")+'" data-ym="'+m+'" tabindex="'+(any ? 0 : -1)+'" role="button" aria-label="'+esc(monthLabel(m) + ": " + (dual ? "egresos " + money(v) + ", ingresos " + money(vin) : money(v)))+'">' +
        '<rect class="mc-hit" x="'+(padL + i * step)+'" y="'+padT+'" width="'+step+'" height="'+(plotH + padB)+'"/>' +
        (path ? '<path d="'+path+'" class="mc-fill'+(dual ? " out" : "")+'"/>' : '') +
        (pathIn ? '<path d="'+pathIn+'" class="mc-fill in"/>' : '') +
        (showVal ? '<text x="'+(x + bw / 2)+'" y="'+(by - 6)+'" class="mc-val" text-anchor="middle">'+moneyShort(v)+'</text>' : '') +
        '<text x="'+(x + bw / 2)+'" y="'+(H - 8)+'" class="mc-axis" text-anchor="middle">'+lbl+'</text>' +
      '</g>';
    }).join("");
    el.innerHTML =
      '<div class="mc-wrap"><svg viewBox="0 0 '+W+' '+H+'" class="month-chart" role="img" aria-label="Total gastado por mes">' +
        grid + bars + (opts.budget ? (function(){
          var by = y(opts.budget);
          return '<line x1="'+padL+'" x2="'+(W - padR)+'" y1="'+by+'" y2="'+by+'" class="mc-budget"/>' +
            '<text x="'+(padL + 4)+'" y="'+(by - 4)+'" class="mc-budget-label" text-anchor="start">Presupuesto '+moneyShort(opts.budget)+'</text>';
        })() : '') + '</svg><div class="mc-tip" hidden></div></div>' +
      (dual ? '<div class="mc-legend"><span><i class="out"></i>Egresos</span><span><i class="in"></i>Ingresos</span></div>' : '') +
      '<p class="mc-hint">Tocá un mes para ver sus movimientos.</p>';

    var tip = el.querySelector(".mc-tip"), wrap = el.querySelector(".mc-wrap");
    el.querySelectorAll(".mc-bar").forEach(function(g){
      var m = g.getAttribute("data-ym"), d = data[m];
      function show(){
        if(!d || !(d.total || d.income)) return;
        tip.innerHTML = '<div class="mc-tip-title">'+esc(monthLabel(m))+'</div>' +
          (dual ? '<div class="mc-tip-sub">Egresos '+money(d.total || 0)+' · Ingresos '+money(d.income || 0)+'</div>'
                : '<div class="mc-tip-amt">'+money(d.total)+'</div>') +
          (d.sub ? '<div class="mc-tip-sub">'+esc(d.sub)+'</div>' : '');
        tip.hidden = false;
        var gr = g.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
        var left = gr.left - wr.left + gr.width / 2 - tip.offsetWidth / 2;
        tip.style.left = Math.max(0, Math.min(left, wr.width - tip.offsetWidth)) + "px";
        tip.style.top = "0px";
        el.querySelectorAll(".mc-bar").forEach(function(o){ o.classList.toggle("dim", o !== g); });
      }
      function hide(){ tip.hidden = true; el.querySelectorAll(".mc-bar").forEach(function(o){ o.classList.remove("dim"); }); }
      // La burbujita solo con mouse: en el celular, si el primer toque cambia lo que se ve,
      // iPhone no manda el clic (hay que tocar dos veces). Un toque va directo al mes.
      g.addEventListener("pointerenter", function(ev){ if(ev.pointerType === "mouse") show(); });
      g.addEventListener("pointerleave", function(ev){ if(ev.pointerType === "mouse") hide(); });
      g.addEventListener("click", function(){ if(d && (d.total || d.income)) onPick(m); });
      g.addEventListener("keydown", function(ev){ if((ev.key === "Enter" || ev.key === " ") && d && (d.total || d.income)){ ev.preventDefault(); onPick(m); } });
    });
  }

  var groupTab = "mov";
  var groupTabs = document.getElementById("groupTabs");
  function setGroupTab(tab){
    groupTab = tab;
    groupTabs.querySelectorAll("button").forEach(function(b){
      var on = b.getAttribute("data-gtab") === tab;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.getElementById("groupTabMov").hidden = tab !== "mov";
    document.getElementById("groupTabMes").hidden = tab !== "mes";
  }
  groupTabs.querySelectorAll("button").forEach(function(b){
    b.addEventListener("click", function(){ setGroupTab(b.getAttribute("data-gtab")); });
  });

  function openGroupScreen(groupId){
    currentGroupId = groupId;
    resetTable("group");
    setGroupTab("mov");
    renderGroupScreen();
    openScreen(groupScreen);
  }
  document.getElementById("groupScreenBack").addEventListener("click", function(){ goBack(); });
  document.getElementById("groupScreenEdit").addEventListener("click", function(){ openGroupEdit(currentGroupId); });
  document.getElementById("groupScreenAdd").addEventListener("click", function(){ openNewExpense(currentGroupId); });

  function renderGroupScreen(){
    var groupId = currentGroupId;
    if(!groupId) return;
    var isPersonal = groupId === PERSONAL;
    var g = isPersonal ? null : groupById(groupId);
    if(!isPersonal && !g) return;

    document.getElementById("groupScreenAvatar").outerHTML =
      avatarHTML(groupId, "big").replace('class="', 'id="groupScreenAvatar" class="');
    document.getElementById("groupScreenTitle").textContent = isPersonal ? "Personal" : g.name;
    document.getElementById("groupScreenKind").textContent = isPersonal ? "Solo vos" : membersText(g);

    renderGroupSummary(groupId, g);

    var all = expensesOf(groupId);
    var allSettlements = isPersonal ? [] : state.settlements.filter(function(st){ return st.groupId === groupId; });

    // ---- Movimientos: tabla con filtros
    var rows = all.map(function(e){
      var extra = "", status = "", cls = "";
      if(e.scope === "compartido"){
        extra = e.paidBy === "me" ? "pagaste" : "pagó " + memberName(e.paidBy);
        var eff = balanceEffectOf(e);
        if(eff && eff.label){ status = eff.label + " " + money(eff.amount); cls = eff.cls; }
      } else if(e.fromDebt){
        extra = "pagó " + e.paidByName;
        status = "le debés"; cls = "negative";
      }
      return {id:e.id, date:e.date, catId:e.categoryId, title:e.description || "", extra:extra,
        amount:e.amount, status:status, cls:cls,
        payer: e.paidBy === "me" ? "Vos" : (e.fromDebt ? e.paidByName : memberName(e.paidBy)), author: e.authorName || "Vos"};
    }).concat(allSettlements.map(function(st){
      return {id:null, date:st.date, catId:PAGO_CAT, isPago:true, amount:st.amount, title:"Pago",
        payer: st.from === "me" ? "Vos" : memberName(st.from),
        extra:(st.from === "me" ? "Vos" : memberName(st.from)) + " → " + (st.to === "me" ? "vos" : memberName(st.to)), status:"pago"};
    }));
    var incomes = isPersonal ? incomeRows() : [];
    if(incomes.length) rows.forEach(function(r){ r.type = "Egreso"; });
    rows = rows.concat(incomes);
    renderMovTable(document.getElementById("groupMovements"), "group", rows, renderGroupScreen, {split: isPersonal ? 1 : g.memberIds.length});

    // ---- Resumen mensual: barras por mes (total; en grupos, también tu parte)
    var months = {};
    all.forEach(function(e){
      var ym = e.date.slice(0,7);
      if(!months[ym]) months[ym] = {total:0, mine:0};
      months[ym].total += e.amount;
      months[ym].mine += isPersonal ? e.amount : (myShareOf(e) || 0);
    });
    incomes.forEach(function(r){
      var ym = r.date.slice(0,7);
      if(!months[ym]) months[ym] = {total:0, mine:0};
      months[ym].income = (months[ym].income || 0) + r.amount;
    });
    Object.keys(months).forEach(function(ym){ if(!isPersonal) months[ym].sub = "Tu parte: " + money(months[ym].mine); });
    renderMonthChart(document.getElementById("groupMonthly"), months, function(ym){
      var st = tableState("group");
      st.months = [ym];
      setGroupTab("mov");
      renderGroupScreen();
    }, {budget: groupBudget(groupId)});
  }

  function debtText(debtor, creditor){
    if(creditor === "me") return memberName(debtor) + " te debe";
    if(debtor === "me") return "Le debés a " + memberName(creditor);
    return memberName(debtor) + " le debe a " + memberName(creditor);
  }

  // Renglón resumen: a la izquierda quién le debe a quién (y Liquidar), a la derecha lo gastado en el mes.
  // Bloques arriba de la pantalla del grupo: Disponible y Gastado (si hay presupuesto) y el saldo con Liquidar.
  // Sin presupuesto, queda solo lo gastado; en Personal no hay saldo.
  function renderGroupSummary(groupId, g){
    var ym = currentYM();
    var spent = sumAmounts(expensesOf(groupId).filter(function(e){ return e.date.slice(0,7) === ym; }));
    var budget = groupBudget(groupId);
    var bal = null; // {label, amount, cls, text, settle}

    // Grupo individual (solo vos): como Personal, sin bloque de saldo.
    if(g && g.memberIds.length > 1){
      var balances = computeGroupBalances(groupId);
      var ids = g.memberIds;
      if(ids.length === 2){
        var a = ids[0], b = ids[1];
        var owed = Math.abs(balances[a] - balances[b]) / 2;
        if(owed < 1) bal = {label:"Saldo", text:"Al día"};
        else {
          var debtor = balances[a] > balances[b] ? b : a;
          var creditor = debtor === a ? b : a;
          bal = {label: creditor === "me" ? "Te deben" : (debtor === "me" ? "Debés" : debtText(debtor, creditor)),
            amount:owed, cls: creditor === "me" ? "positive" : (debtor === "me" ? "negative" : ""),
            settle:function(){ openSettleModal(groupId, debtor, creditor, owed); }};
        }
      } else {
        var line = balanceLine(groupId);
        bal = {label:"Saldo", text:line.text, cls:line.cls};
        var sorted = ids.slice().sort(function(x, y){ return (balances[y]||0) - (balances[x]||0); });
        var top = sorted[0], bottom = sorted[sorted.length - 1];
        if((balances[top]||0) >= 1 && (balances[bottom]||0) <= -1){
          bal.settle = function(){ openSettleModal(groupId, bottom, top, Math.min(balances[top], -balances[bottom])); };
        }
      }
    }

    var blocks = [];
    if(budget){
      var left = budget - spent;
      blocks.push('<div class="gblock"><span class="gblock-label">Disponible</span><span class="gblock-amt '+(left < 0 ? "negative" : "")+'">'+(left < 0 ? "−" : "")+money(Math.abs(left))+'</span></div>');
      blocks.push('<div class="gblock"><span class="gblock-label">Gastado '+esc(MONTHS_ABBR[Number(ym.slice(5)) - 1])+'</span>' +
        '<span class="gblock-amt nowrap">'+money(spent)+' <small>/ '+money(budget)+'</small></span></div>');
    } else {
      blocks.push('<div class="gblock"><span class="gblock-label">Gastado en '+esc(monthName(ym))+'</span><span class="gblock-amt">'+money(spent)+'</span></div>');
    }
    if(bal){
      blocks.push('<div class="gblock gblock-bal'+(bal.settle ? " with-btn" : "")+'"><div class="gblock-main">' +
        (bal.label ? '<span class="gblock-label">'+esc(bal.label)+'</span>' : '') +
        (bal.amount != null ? '<span class="gblock-amt '+(bal.cls || "")+'">'+money(bal.amount)+'</span>' : '<span class="gblock-text '+(bal.cls || "")+'">'+esc(bal.text)+'</span>') +
        (bal.sub ? '<span class="gblock-sub">'+esc(bal.sub)+'</span>' : '') + '</div>' +
        (bal.settle ? '<button type="button" class="gblock-btn" id="settleBtn">Liquidar</button>' : '') + '</div>');
    }
    var el = document.getElementById("groupSummary");
    el.innerHTML = blocks.join("");
    // el bloque del saldo con Liquidar a la derecha va un poco más ancho
    // anchos según lo que tiene cada bloque: Disponible es corto; Gastado con presupuesto y el saldo con Liquidar, más largos
    var widths = [];
    if(budget) widths.push(0.8, 1.3); else widths.push(1);
    if(bal) widths.push(bal.settle ? 1.4 : 1);
    el.style.gridTemplateColumns = widths.map(function(w){ return "minmax(0," + w + "fr)"; }).join(" ");
    if(bal && bal.settle) document.getElementById("settleBtn").addEventListener("click", bal.settle);
  }

  // ---------------- amigos: lista por persona ----------------
  var currentPersonKey = null;
  var personScreen = document.getElementById("personScreen");

  function personAvatarHTML(side, extraCls){
    var name = side.name || "?";
    var h = 0;
    for(var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return '<div class="group-avatar round' + (extraCls ? " " + extraCls : "") + '" style="background:var(--series-'+((h % 8) + 1)+')">' +
      esc(name.trim().charAt(0).toUpperCase() || "?") + '</div>';
  }
  function netText(name, net){
    if(Math.abs(net) < 1) return {text:"Al día", cls:""};
    return net > 0
      ? {text:name + " te debe " + money(net), cls:"positive"}
      : {text:"Le debés " + money(-net) + " a " + name, cls:"negative"};
  }
  function shortNet(net){
    if(Math.abs(net) < 1) return {text:"al día", cls:""};
    return net > 0 ? {text:"te debe " + money(net), cls:"positive"} : {text:"le debés " + money(-net), cls:"negative"};
  }
  // Partes del saldo con esa persona: cada grupo en común + "Sin grupo" (deudas).
  function friendParts(f, detailed){
    var parts = f.parts.map(function(p){ return {label:p.name, net:p.net, groupId:p.groupId, memberId:p.memberId}; });
    if(!f.debtCount) return parts;
    if(!detailed){ parts.push({label:"Pagué del otro", net:f.debtNet, direct:true}); return parts; }
    var bd = debtBreakdown(f.key);
    bd.items.filter(function(it){ return it.remaining >= 1; }).reverse().forEach(function(it){
      parts.push({label:debtTitle(it.debt), sub:shortDate(it.debt.date), net:it.sign * it.remaining, direct:true, debtId:it.debt.id});
    });
    if(Math.abs(bd.leftover) >= 1) parts.push({label:"Pagos de más", net:bd.leftover, direct:true});
    return parts;
  }
  function debtTitle(d){
    return d.description || (d.kind === "prestamo" ? "Préstamo" : d.kind === "pago" ? "Pago" : categoryName(d.categoryId));
  }
  function shortDate(date){
    var p = date.split("-").map(Number);
    return p[2] + " " + ["ene","feb","mar","abr","may","jun","jul","ago","sep","oct","nov","dic"][p[1]-1];
  }

  function renderDebts(){
    var map = friendsMap();
    var people = Object.keys(map).map(function(k){ return map[k]; })
      .sort(function(a, b){ return Math.abs(b.net) - Math.abs(a.net) || a.side.name.localeCompare(b.side.name); });
    var owedToMe = 0, iOwe = 0;
    people.forEach(function(p){ if(p.net >= 1) owedToMe += p.net; else if(p.net <= -1) iOwe -= p.net; });

    var head;
    if(owedToMe < 1 && iOwe < 1) head = 'Estás <span class="accent">al día</span> con todos';
    else {
      var parts = [];
      if(owedToMe >= 1) parts.push('te deben <span class="positive">'+money(owedToMe)+'</span>');
      if(iOwe >= 1) parts.push('debés <span class="negative">'+money(iOwe)+'</span>');
      head = 'En total, ' + parts.join(" y ");
    }
    document.getElementById("debtOverview").innerHTML =
      '<div class="overview-head">'+head+'</div>' +
      '<div class="overview-sub">Sumando tus grupos en común y lo anotado fuera de grupo' +
        (countFrom() ? ' (fuera de grupo, desde el ' + esc(shortDate(countFrom())) + ')' : '') + '.</div>';

    // Solo quienes tienen algo pendiente; los que están al día no se muestran.
    people = people.filter(function(p){ return Math.abs(p.net) >= 1; });
    var list = document.getElementById("debtList");
    if(people.length === 0){
      list.innerHTML = '<div class="empty-state">Nadie te debe ni le debés a nadie. Cuando haya algo pendiente, lo vas a ver acá.</div>';
      return;
    }
    list.innerHTML = people.map(function(p){
      var line = netText(p.side.name, p.net);
      var parts = friendParts(p).filter(function(x){ return Math.abs(x.net) >= 1; });
      var detail;
      if(parts.length > 1){
        detail = parts.map(function(x){
          var t = shortNet(x.net);
          return '<div class="friend-part"><span>'+esc(x.label)+'</span><span class="'+t.cls+'">'+esc(t.text)+'</span></div>';
        }).join("");
      } else {
        var names = friendParts(p).map(function(x){ return x.label; });
        detail = '<div class="group-card-spent">'+esc(names.join(" · "))+'</div>';
      }
      return '<button type="button" class="group-card" data-person="'+esc(p.key)+'">' +
        personAvatarHTML(p.side) +
        '<div class="group-card-main">' +
          '<div class="group-card-name">'+esc(p.side.name)+'</div>' +
          '<div class="group-card-balance '+line.cls+'">'+esc(line.text)+'</div>' +
          detail +
        '</div>' +
        '<span class="chevron">›</span>' +
      '</button>';
    }).join("");
    list.querySelectorAll(".group-card[data-person]").forEach(function(card){
      card.addEventListener("click", function(){ openPersonScreen(card.getAttribute("data-person")); });
    });
  }

  // ---------------- pantalla "Pagué del otro" ----------------
  var otherScreen = document.getElementById("otherScreen");
  function otherTotals(){
    var map = friendsMap(), r = {toMe:0, iOwe:0, people:[]};
    Object.keys(map).forEach(function(k){
      var p = map[k];
      if(!p.debtCount) return;
      r.people.push(p);
      if(p.debtNet >= 1) r.toMe += p.debtNet; else if(p.debtNet <= -1) r.iOwe -= p.debtNet;
    });
    r.people.sort(function(x, y){ return Math.abs(y.debtNet) - Math.abs(x.debtNet); });
    return r;
  }
  function renderOtherScreen(){
    var people = otherTotals().people.filter(function(p){ return Math.abs(p.debtNet) >= 1; });
    var el = document.getElementById("otherPeople");
    el.innerHTML = people.length === 0 ? '<div class="empty-state">Están todos al día.</div>' : people.map(function(p){
      var t = shortNet(p.debtNet);
      return '<button type="button" class="pick-row" data-person="'+esc(p.key)+'">' + personAvatarHTML(p.side, "small") +
        '<span class="pick-main"><span class="pick-name">'+esc(p.side.name)+'</span><span class="'+t.cls+'">'+esc(t.text)+'</span></span><span class="chevron">›</span></button>';
    }).join("");
    el.querySelectorAll("[data-person]").forEach(function(b){ b.addEventListener("click", function(){ openPersonScreen(b.getAttribute("data-person")); }); });
    var bds = {};
    var rows = (state.debts || []).map(function(d){
      var k = personKey(otherSide(d)), st = debtStatus(d, bds[k] || (bds[k] = debtBreakdown(k)));
      var pago = d.kind === "pago", payer = pago ? d.debtor : d.creditor, target = pago && d.settlesId ? debtById(d.settlesId) : null;
      var extra = pago ? (d.debtor.me ? "Vos → " + d.creditor.name : d.debtor.name + " → vos") + (target ? " · por “" + debtTitle(target) + "”" : "")
        : d.creditor.me ? "pagaste algo de " + d.debtor.name : "pagó " + d.creditor.name;
      if(d.kind === "prestamo") extra = d.creditor.me ? "le prestaste a " + d.debtor.name : d.creditor.name + " te prestó";
      if(d.note) extra += " · " + d.note;
      return {debtId:d.id, date:d.date, isPago:pago, record:st.record, amount:d.amount, title:debtTitle(d), extra:extra,
        catId: pago ? PAGO_CAT : d.kind === "prestamo" ? LOAN_CAT : d.categoryId || "cat-otros",
        status: st.left ? "queda " + money(st.left) : st.text, cls:st.cls,
        payer: payer.me ? "Vos" : payer.name, author: d.authorName || "Vos"};
    });
    renderMovTable(document.getElementById("otherMovements"), "other", rows, renderOtherScreen);
  }
  document.getElementById("otherScreenBack").addEventListener("click", function(){ goBack(); });
  document.getElementById("otherScreenAdd").addEventListener("click", function(){ openNewExpense(OTHER); });
  function bindDebtRows(el){
    el.querySelectorAll("[data-debt]").forEach(function(row){
      row.addEventListener("click", function(){
        var d = debtById(row.getAttribute("data-debt"));
        if(d) openDebtForm(d);
      });
    });
  }

  // ---------------- amigos (por email) ----------------
  var friendsModal = document.getElementById("friendsModal");
  function friendRpc(fn, args, okMsg){
    return sb.rpc(fn, args).then(function(r){
      if(r.error) throw r.error;
      showToast(typeof okMsg === "function" ? okMsg(r.data) : okMsg);
      return refresh();
    }).then(function(){ if(!friendsModal.hidden) renderFriends(); return true; }).catch(function(err){
      console.error(err);
      var m = err.message || "";
      showToast(/inválido|propio|pendientes|encontrada|ocupado/.test(m) ? m : "No se pudo completar. Probá de nuevo.");
      return false;
    });
  }
  function bindAccept(el){
    el.querySelectorAll("[data-accept]").forEach(function(b){
      b.addEventListener("click", function(){ friendRpc("friend_accept", {request_id:b.getAttribute("data-accept"), my_name:memberName("me")}, "Ya son amigos"); });
    });
  }
  function renderFriends(){
    var fr = state.friends || [];
    function row(name, sub, btn){
      return '<div class="pick-row">' + personAvatarHTML({name:name}, "small") +
        '<span class="pick-main"><span class="pick-name">'+esc(name)+'</span><span class="pick-sub">'+esc(sub)+'</span></span>' + btn + '</div>';
    }
    function del(f, label){ return '<button type="button" class="btn-ghost small-btn" data-unfriend="'+esc(f.id)+'">'+label+'</button>'; }
    var html = fr.filter(function(f){ return f.pending && !f.mine; }).map(function(f){
      return row(f.name, "Quiere agregarte", '<button type="button" class="btn-ghost small-btn" data-accept="'+esc(f.id)+'">Aceptar</button>' + del(f, "Rechazar"));
    }).join("");
    html += (state.people || []).map(function(p){
      var f = fr.filter(function(x){ return !x.pending && x.user === p.user; })[0];
      return row(p.name, f ? "Amigo" : "Comparten un grupo", f ? del(f, "Quitar") : "");
    }).join("");
    html += fr.filter(function(f){ return f.pending && f.mine; }).map(function(f){
      return row(f.email, "Solicitud enviada", del(f, "Cancelar"));
    }).join("");
    var el = document.getElementById("friendsList");
    el.innerHTML = html || '<div class="empty-state">Todavía no agregaste a nadie.</div>';
    bindAccept(el);
    el.querySelectorAll("[data-unfriend]").forEach(function(b){
      b.addEventListener("click", function(){
        var id = b.getAttribute("data-unfriend");
        state.friends = state.friends.filter(function(f){ return f.id !== id; });
        renderFriends(); renderGroupList();
        persist(function(){ return sb.from("friends").delete().eq("id", id); });
      });
    });
  }
  document.getElementById("friendsOpenBtn").addEventListener("click", function(){
    if(!REMOTE || !state.friends){ showToast(REMOTE ? "Falta correr supabase/16-amigos.sql" : "Los amigos funcionan con tu cuenta en la nube"); return; }
    document.getElementById("friendEmail").value = "";
    renderFriends();
    friendsModal.hidden = false;
  });
  document.getElementById("friendsClose").addEventListener("click", function(){ friendsModal.hidden = true; });
  friendsModal.addEventListener("click", function(ev){ if(ev.target === friendsModal) friendsModal.hidden = true; });
  document.getElementById("friendForm").addEventListener("submit", function(ev){
    ev.preventDefault();
    var inp = document.getElementById("friendEmail"), mail = inp.value.trim();
    if(!mail){ showToast("Poné el email"); return; }
    friendRpc("friend_request", {friend_email:mail, my_name:memberName("me")}, function(r){ return r === "accepted" ? "Ya son amigos" : "Solicitud enviada"; })
      .then(function(ok){ if(ok) inp.value = ""; });
  });
  // Botoncitos con las personas que se pueden sumar a un grupo.
  function personChips(people, attrs){
    return people.map(function(p){ return '<button type="button" class="person-chip" data-user="'+esc(p.user)+'"'+(attrs || "")+'>'+esc(p.name)+'</button>'; }).join("");
  }
  function addContact(gid, uid2, memberId){
    var p = state.people.filter(function(x){ return x.user === uid2; })[0];
    return {gid:gid, contact:uid2, contact_name:p ? p.name : null, pending_member:memberId || null};
  }

  // ---------------- pantalla de una persona ----------------
  function personSide(key){
    var f = friendsMap()[key];
    if(f) return f.side;
    var o = peopleOptions().filter(function(x){ return x.key === key; })[0];
    return o ? o.side : null;
  }
  function openPersonScreen(key){
    currentPersonKey = key;
    renderPersonScreen();
    openScreen(personScreen);
  }
  document.getElementById("personScreenBack").addEventListener("click", function(){ goBack(); });
  document.getElementById("personAddDebt").addEventListener("click", function(){ openDebtForm(null, currentPersonKey); });

  // Estado de una deuda: te debe / le debés / saldada / registro; left = lo que queda si se pagó una parte.
  function debtStatus(d, bd){
    if(!counts(d)) return {text:"registro", cls:"settled", record:true};
    if(d.kind === "pago") return {text:"pago", cls:""};
    var it = bd && bd.byId[d.id], mine = debtEffect(d) > 0;
    if(it && it.remaining < 1) return {text:"saldada", cls:"settled"};
    return {text: mine ? "te debe" : "le debés", cls: mine ? "positive" : "negative",
      left: it && it.remaining < d.amount - 0.004 ? it.remaining : 0};
  }
  function debtRowHTML(d, bd){
    var other = otherSide(d).name;
    var title = debtTitle(d);
    var sub;
    if(d.kind === "gasto") sub = d.creditor.me ? "Pagaste algo de " + other : other + " pagó algo tuyo";
    else if(d.kind === "prestamo") sub = d.creditor.me ? "Le prestaste a " + other : other + " te prestó";
    else sub = d.debtor.me ? "Le pagaste a " + other : other + " te pagó";
    var target = d.kind === "pago" && d.settlesId ? debtById(d.settlesId) : null;
    if(target) sub += " · por “" + debtTitle(target) + "”";
    var st = debtStatus(d, bd), record = st.record, cls = st.cls;
    var status = st.text + (st.left ? " · queda " + money(st.left) : "");
    var dot = d.kind === "pago" ? "var(--warn)" : (d.kind === "gasto" ? categoryColorVar(d.categoryId) : "var(--ink-soft)");
    return '<div class="ledger-row'+(record ? " is-record" : "")+'" data-debt="'+esc(d.id)+'">' +
      ledgerDateHTML(d.date) +
      '<div class="ledger-dot" style="background:'+dot+'"></div>' +
      '<div class="ledger-main">' +
        '<div class="ledger-title">'+esc(title)+'</div>' +
        '<div class="ledger-sub">'+esc(sub)+'</div>' +
        (d.note ? '<div class="ledger-note">'+esc(d.note)+'</div>' : '') +
      '</div>' +
      '<div class="ledger-right">' +
        '<div class="ledger-status '+cls+'">'+esc(status)+'</div>' +
        '<div class="ledger-amount '+cls+'">'+money(d.amount)+'</div>' +
      '</div>' +
    '</div>';
  }

  function renderPersonScreen(){
    var key = currentPersonKey;
    var side = key && personSide(key);
    if(!side) return;
    var f = friendsMap()[key] || {net:0, parts:[], debtNet:0, debtCount:0};
    document.getElementById("personAvatar").outerHTML = personAvatarHTML(side, "big").replace('class="', 'id="personAvatar" class="');
    document.getElementById("personName").textContent = side.name;
    document.getElementById("personKind").textContent = side.user ? "Tiene cuenta en la app" : "Sin cuenta · solo lo ves vos";
    document.getElementById("personAddDebt").textContent = "＋ Anotar deuda con " + side.name;

    var hero = document.getElementById("personHero");
    var net = f.net;
    var caption = Math.abs(net) < 1 ? "Están al día" : (net > 0 ? side.name + " te debe en total" : "Le debés a " + side.name + " en total");
    var parts = friendParts(f, true);
    var partsHTML = parts.map(function(x, i){
      var t = shortNet(x.net);
      var btn = Math.abs(x.net) >= 1 ? '<button type="button" class="btn-ghost small-btn" data-settle="'+i+'">Liquidar</button>' : '';
      return '<div class="friend-part big">' +
        '<button type="button" class="friend-part-name" data-part="'+i+'">'+
          (x.direct ? '<span class="part-icon">⇆</span>' : avatarHTML(x.groupId, "tiny")) +
          '<span class="part-label"><span>'+esc(x.label)+'</span>'+(x.sub ? '<small>'+esc(x.sub)+'</small>' : '')+'</span></button>' +
        '<span class="friend-part-amt '+t.cls+'">'+esc(t.text)+'</span>' + btn +
      '</div>';
    }).join("");
    hero.innerHTML =
      '<span class="pill'+(Math.abs(net) < 1 ? "" : " warn")+'">'+(Math.abs(net) < 1 ? "Al día" : "Pendiente")+'</span>' +
      '<div class="amount">'+money(Math.abs(net))+'</div>' +
      '<div class="caption">'+esc(caption)+'</div>' +
      (partsHTML ? '<div class="friend-parts">'+partsHTML+'</div>' : '');
    hero.querySelectorAll("[data-part]").forEach(function(b){
      var x = parts[Number(b.getAttribute("data-part"))];
      if(!x.direct) b.addEventListener("click", function(){ openGroupScreen(x.groupId); });
      else if(x.debtId) b.addEventListener("click", function(){ var d = debtById(x.debtId); if(d) openDebtForm(d); });
    });
    hero.querySelectorAll("[data-settle]").forEach(function(b){
      b.addEventListener("click", function(){
        var x = parts[Number(b.getAttribute("data-settle"))];
        if(x.direct) openPersonSettle(side, x.net < 0, Math.abs(x.net), x.debtId ? debtById(x.debtId) : null);
        else if(x.net > 0) openSettleModal(x.groupId, x.memberId, "me", x.net);
        else openSettleModal(x.groupId, "me", x.memberId, -x.net);
      });
    });

    var rows = (state.debts || []).filter(function(d){ return personKey(otherSide(d)) === key; })
      .sort(function(a, b){ return b.date.localeCompare(a.date); });
    var movEl = document.getElementById("personMovements");
    var bd = debtBreakdown(key);
    movEl.innerHTML = rows.length === 0
      ? '<div class="empty-state">No hay nada en Pagué del otro con '+esc(side.name)+'.</div>'
      : rows.map(function(d){ return debtRowHTML(d, bd); }).join("");
    bindDebtRows(movEl);
  }

  // ---------------- anotar / editar deuda ----------------
  var OTHER_PERSON = "__other";
  var debtScreen = document.getElementById("debtScreen");
  var debtPersonSel = document.getElementById("debtPerson");
  var debtPersonOther = document.getElementById("debtPersonOther");
  var debtDirSeg = document.getElementById("debtDirSeg");
  var debtKindSeg = document.getElementById("debtKindSeg");
  var editingDebtId = null;
  var editingPago = null; // el pago que se está editando (los pagos no eligen tipo ni categoría)

  function segValue(seg, attr){ var b = seg.querySelector(".selected"); return b ? b.getAttribute(attr) : null; }
  function setSeg(seg, attr, value){
    seg.querySelectorAll("button").forEach(function(b){ b.classList.toggle("selected", b.getAttribute(attr) === value); });
  }
  function updateDebtLabels(){
    var iOwe = segValue(debtDirSeg, "data-dir") === "yo";
    var kind = editingPago ? "pago" : segValue(debtKindSeg, "data-kind");
    document.getElementById("debtDirLabel").textContent = editingPago ? "¿Quién pagó?" : "¿Quién debe?";
    debtDirSeg.querySelector('[data-dir="yo"]').textContent = editingPago ? "Yo le pagué" : "Yo le debo";
    debtDirSeg.querySelector('[data-dir="el"]').textContent = editingPago ? "Me pagó" : "Me debe";
    document.getElementById("debtKindField").hidden = !!editingPago;
    var bG = debtKindSeg.querySelector('[data-kind="gasto"]'), bP = debtKindSeg.querySelector('[data-kind="prestamo"]');
    bG.textContent = iOwe ? "Pagó algo mío" : "Pagué algo suyo";
    bP.textContent = iOwe ? "Me prestó plata" : "Le presté plata";
    document.getElementById("debtCatField").hidden = kind !== "gasto";
    var hint = kind === "pago" ? "" : kind === "prestamo"
      ? "Un préstamo no cuenta como gasto de nadie."
      : (iOwe ? "Cuenta como gasto tuyo en Personal." : "No cuenta como gasto tuyo. Si la persona tiene cuenta, le aparece en su Personal.");
    document.getElementById("debtHint").textContent = hint;
    debtPersonOther.hidden = debtPersonSel.value !== OTHER_PERSON;
  }
  [debtDirSeg, debtKindSeg].forEach(function(seg){
    seg.querySelectorAll("button").forEach(function(b){
      b.addEventListener("click", function(){
        seg.querySelectorAll("button").forEach(function(x){ x.classList.remove("selected"); });
        b.classList.add("selected");
        updateDebtLabels();
      });
    });
  });
  debtPersonSel.addEventListener("change", function(){
    updateDebtLabels();
    if(debtPersonSel.value === OTHER_PERSON) debtPersonOther.focus();
  });

  var debtFormCard = document.getElementById("debtFormCard");
  function mountDebtForm(where){
    var slot = document.getElementById(where === "screen" ? "debtScreenSlot" : "newDebtSlot");
    if(debtFormCard.parentNode !== slot) slot.appendChild(debtFormCard);
  }
  function onDebtScreenClosed(){
    mountDebtForm("panel");
    prepareDebtForm(null);
  }
  function openDebtForm(d, presetKey){
    mountDebtForm("screen");
    prepareDebtForm(d, presetKey);
    if(d && isScreenOpen(detailModal)) replaceTopScreen(debtScreen);
    else openScreen(debtScreen);
  }
  function prepareDebtForm(d, presetKey){
    editingDebtId = d ? d.id : null;
    editingPago = d && d.kind === "pago" ? d : null;
    var opts = peopleOptions().map(function(p){ return {id:p.key, name:p.side.name}; })
      .concat([{id:OTHER_PERSON, name:"Otra persona…"}]);
    fillSelect(debtPersonSel, opts, function(o){ return o.id; }, function(o){ return o.name; });
    fillSelect(document.getElementById("debtCategory"), state.categories, function(c){ return c.id; }, function(c){ return c.name; });
    debtPersonOther.value = "";
    var key = d ? personKey(otherSide(d)) : (presetKey || (opts.length > 1 ? opts[0].id : OTHER_PERSON));
    debtPersonSel.value = key;
    if(debtPersonSel.value !== key) debtPersonSel.value = OTHER_PERSON;
    setSeg(debtDirSeg, "data-dir", d ? (d.debtor.me ? "yo" : "el") : "yo");
    setSeg(debtKindSeg, "data-kind", d ? d.kind : "gasto");
    document.getElementById("debtDate").value = d ? d.date : todayStr();
    document.getElementById("debtAmount").value = d ? d.amount : "";
    document.getElementById("debtDesc").value = d ? (d.description || "") : "";
    document.getElementById("debtNote").value = d ? (d.note || "") : "";
    document.getElementById("debtIgnored").checked = !!(d && d.ignored);
    document.getElementById("debtIgnoredRow").hidden = !d;
    document.getElementById("debtCategory").value = (d && d.categoryId) || "cat-otros";
    document.getElementById("debtScreenTitle").textContent = editingPago ? "Editar pago" : (d ? "Editar deuda" : "Anotar deuda");
    document.getElementById("debtDeleteBtn").hidden = !d;
    updateDebtLabels();
  }
  document.getElementById("debtScreenBack").addEventListener("click", function(){ goBack(); });

  document.getElementById("debtSaveBtn").addEventListener("click", function(){
    var amount = parseAmount(document.getElementById("debtAmount").value);
    if(!amount || amount <= 0){ showToast("Poné una cantidad válida"); return; }
    var other;
    if(debtPersonSel.value === OTHER_PERSON){
      var n = debtPersonOther.value.trim();
      if(!n){ showToast("Poné el nombre de la persona"); debtPersonOther.focus(); return; }
      other = {name:n};
    } else {
      var p = peopleOptions().filter(function(x){ return x.key === debtPersonSel.value; })[0];
      other = p ? p.side : null;
    }
    if(!other){ showToast("Elegí una persona"); return; }
    var iOwe = segValue(debtDirSeg, "data-dir") === "yo";
    var kind = editingPago ? "pago" : segValue(debtKindSeg, "data-kind");
    // El pago sigue saldando la misma deuda, salvo que se cambie la persona o quién pagó.
    var samePago = editingPago && personKey(other) === personKey(otherSide(editingPago)) && iOwe === !!editingPago.debtor.me;
    var d = {
      id: editingDebtId || uid(),
      kind: kind,
      date: document.getElementById("debtDate").value || todayStr(),
      amount: amount,
      description: document.getElementById("debtDesc").value.trim(),
      note: document.getElementById("debtNote").value.trim(),
      ignored: !!editingDebtId && document.getElementById("debtIgnored").checked,
      categoryId: kind === "gasto" ? document.getElementById("debtCategory").value : null,
      creditor: iOwe ? other : {me:true},
      debtor: iOwe ? {me:true} : other,
      settlesId: samePago ? editingPago.settlesId : null
    };
    var wasEditing = !!editingDebtId;
    saveDebt(d, wasEditing);
    if(isScreenOpen(debtScreen)) goBack();
    else { prepareDebtForm(null, debtPersonSel.value); focusAmount(); }
    showToast(kind === "pago" ? "Pago actualizado" : (wasEditing ? "Deuda actualizada" : "Deuda anotada"));
    renderAll();
  });
  document.getElementById("debtDeleteBtn").addEventListener("click", function(){
    var id = editingDebtId, isPago = !!editingPago;
    askDelete(isPago ? "¿Eliminar este pago?" : "¿Eliminar esta deuda?", function(){
      deleteDebt(id);
      goBack();
      renderAll();
      showToast(isPago ? "Pago eliminado" : "Deuda eliminada");
    });
  });

  // Liquidar con una persona: registra un pago que salda la deuda.
  function openPersonSettle(side, iOwe, amount, debt){
    settleCtx = {person:side, iOwe:iOwe, settlesId: debt ? debt.id : null};
    document.getElementById("settleFromLabel").textContent = iOwe ? "Vos" : side.name;
    document.getElementById("settleToLabel").textContent = iOwe ? side.name : "Vos";
    document.getElementById("settleDescription").textContent = (iOwe ? "Le pagaste a " + side.name : side.name + " te pagó a vos") +
      (debt ? " · por “" + debtTitle(debt) + "”" : "");
    document.getElementById("settleAmount").value = amount.toFixed(2);
    settleModal.hidden = false;
  }

  // ---------------- editar / borrar grupo ----------------
  var groupEditModal = document.getElementById("groupEditModal");
  var editingGroupId = null;
  function canDeleteGroup(g){ return !REMOTE || g.createdByMe; }

  // Presupuesto mensual: el de un grupo es del grupo (lo ven todos); el de Personal, de tu cuenta.
  function personalBudget(){
    if(REMOTE) return (session && session.user.user_metadata && Number(session.user.user_metadata.personal_budget)) || null;
    return state.personalBudget || null;
  }
  function groupBudget(groupId){
    if(groupId === PERSONAL) return personalBudget();
    var g = groupById(groupId);
    return g && g.budget ? g.budget : null;
  }
  // Editor de categorías del grupo (en la ventana "Editar grupo").
  var editCats = [];
  function renderCatEditor(){
    document.getElementById("groupEditCats").innerHTML = editCats.map(function(c, i){
      return '<span class="cat-pill"><input type="text" maxlength="30" value="'+esc(c.name)+'" data-cat="'+i+'" aria-label="Nombre de la categoría">' +
        '<button type="button" data-del="'+i+'" aria-label="Quitar '+esc(c.name)+'">×</button></span>';
    }).join("");
    document.getElementById("groupEditCats").querySelectorAll("[data-del]").forEach(function(b){
      b.addEventListener("click", function(){
        if(editCats.length <= 1){ showToast("El grupo necesita al menos una categoría"); return; }
        // Una categoría con gastos en este grupo no se quita: esos gastos se quedarían sin su nombre.
        var c = editCats[Number(b.getAttribute("data-del"))];
        var used = state.expenses.filter(function(e){ return e.groupId === editingGroupId && e.categoryId === c.id; }).length;
        if(used){ showToast("“" + c.name + "” tiene " + used + " gasto" + (used === 1 ? "" : "s") + " en este grupo: podés cambiarle el nombre, pero no quitarla"); return; }
        editCats.splice(Number(b.getAttribute("data-del")), 1); renderCatEditor();
      });
    });
    document.getElementById("groupEditCats").querySelectorAll("input[data-cat]").forEach(function(inp){
      inp.addEventListener("input", function(){ editCats[Number(inp.getAttribute("data-cat"))].name = inp.value; });
    });
  }
  function addEditCat(){
    var inp = document.getElementById("groupEditCatNew"), name = inp.value.trim();
    if(!name) return;
    if(editCats.some(function(c){ return c.name.trim().toLowerCase() === name.toLowerCase(); })){ showToast("Ya está"); return; }
    // si ya existe en otro grupo (o es de las de siempre) se reusa, así en Personal no se duplica
    var same = allCategories().filter(function(c){ return c.name.trim().toLowerCase() === name.toLowerCase(); })[0];
    editCats.push(same ? {id:same.id, name:same.name} : {id:"c-" + uid().slice(0, 8), name:name});
    inp.value = "";
    renderCatEditor();
  }
  document.getElementById("groupEditCatAdd").addEventListener("click", addEditCat);
  document.getElementById("groupEditCatNew").addEventListener("keydown", function(ev){ if(ev.key === "Enter"){ ev.preventDefault(); addEditCat(); } });
  function openGroupEdit(groupId){
    var isPersonal = groupId === PERSONAL;
    document.getElementById("groupEditCatsField").hidden = isPersonal;
    document.getElementById("groupEditPersonalNote").hidden = !isPersonal;
    if(!isPersonal){
      var gg = groupById(groupId);
      editCats = ((gg && gg.categories) || state.categories).map(function(c){ return {id:c.id, name:c.name}; });
      renderCatEditor();
    }
    document.getElementById("groupEditTitle").textContent = isPersonal ? "Presupuesto de Personal" : "Editar grupo";
    document.getElementById("groupEditNameField").hidden = isPersonal;
    document.getElementById("groupDeleteSection").hidden = isPersonal;
    document.getElementById("groupEditBudget").value = groupBudget(groupId) || "";
    if(isPersonal){
      editingGroupId = PERSONAL;
      document.getElementById("groupEditMembers").innerHTML = "";
      settingsModal.hidden = true;
      groupEditModal.hidden = false;
      return;
    }
    var g = groupById(groupId);
    if(!g) return;
    editingGroupId = groupId;
    document.getElementById("groupEditName").value = g.name;
    // Se pueden renombrar los integrantes que todavía no se unieron (los otros usan su nombre de cuenta).
    var editable = g.memberIds.filter(function(id){
      if(id === "me") return false;
      var m = memberObj(id);
      return m && (!REMOTE || m.joined === false);
    });
    document.getElementById("groupEditMembers").innerHTML = editable.map(function(id){
      return '<div class="field"><label>Integrante (todavía no se unió)</label>' +
        '<input type="text" maxlength="40" data-member="'+esc(id)+'" value="'+esc(memberName(id))+'"></div>';
    }).join("");
    var free = REMOTE && state.friends ? (state.people || []).filter(function(p){
      return !g.memberIds.some(function(id){ var m = memberObj(id); return m && m.userId === p.user; });
    }) : [];
    if(free.length){
      document.getElementById("groupEditMembers").innerHTML += editable.map(function(id){
        return '<div class="field"><label>'+esc(memberName(id))+' es…</label><div class="person-chips">'+personChips(free, ' data-as="'+esc(id)+'"')+'</div></div>';
      }).join("") + '<div class="field"><label>Agregar al grupo</label><div class="person-chips">'+personChips(free)+'</div></div>';
      document.querySelectorAll("#groupEditMembers .person-chip").forEach(function(b){
        b.addEventListener("click", function(){
          groupEditModal.hidden = true;
          friendRpc("add_contact_to_group", addContact(groupId, b.getAttribute("data-user"), b.getAttribute("data-as")), b.textContent + " ya está en el grupo");
        });
      });
    }
    var n = expensesOf(groupId).length + state.settlements.filter(function(st){ return st.groupId === groupId; }).length;
    var del = document.getElementById("groupDeleteBtn");
    del.disabled = !canDeleteGroup(g);
    document.getElementById("groupDeleteHint").textContent = canDeleteGroup(g)
      ? "Se borran sus " + n + " gastos y pagos" + (REMOTE ? ", para todos los integrantes." : ".")
      : "Solo quien creó el grupo puede eliminarlo.";
    settingsModal.hidden = true;
    groupEditModal.hidden = false;
  }
  document.getElementById("groupEditCancel").addEventListener("click", function(){ groupEditModal.hidden = true; });
  groupEditModal.addEventListener("click", function(ev){ if(ev.target === groupEditModal) groupEditModal.hidden = true; });

  function readBudget(input){
    var v = parseAmount(input.value);
    return v > 0 ? Math.round(v * 100) / 100 : null;
  }
  document.getElementById("groupEditSave").addEventListener("click", function(){
    var budget = readBudget(document.getElementById("groupEditBudget"));
    if(editingGroupId === PERSONAL){
      groupEditModal.hidden = true;
      if(REMOTE){
        if(session) session.user.user_metadata = Object.assign({}, session.user.user_metadata, {personal_budget:budget});
        sb.auth.updateUser({data:{personal_budget:budget}}).then(function(r){ if(r.error) showToast("No se pudo guardar. Revisá tu conexión."); });
      } else { state.personalBudget = budget; save(); }
      renderAll();
      showToast(budget ? "Presupuesto guardado" : "Sin presupuesto");
      return;
    }
    var g = groupById(editingGroupId);
    if(!g) return;
    var budgetChanged = (g.budget || null) !== budget;
    g.budget = budget;
    var cats = editCats.map(function(c){ return {id:c.id, name:String(c.name).trim()}; }).filter(function(c){ return c.name; });
    var isDefault = cats.length === state.categories.length && cats.every(function(c, i){ return c.id === state.categories[i].id && c.name === state.categories[i].name; });
    var newCats = isDefault ? null : cats;
    var catsChanged = JSON.stringify(g.categories || null) !== JSON.stringify(newCats);
    g.categories = newCats;
    var name = document.getElementById("groupEditName").value.trim();
    if(!name){ showToast("Poné un nombre para el grupo"); return; }
    var memberChanges = [];
    groupEditModal.querySelectorAll("input[data-member]").forEach(function(inp){
      var id = inp.getAttribute("data-member"), v = inp.value.trim(), m = memberObj(id);
      if(m && v && v !== m.name){ m.name = v; memberChanges.push({id:id, name:v}); }
    });
    var nameChanged = name !== g.name;
    g.name = name;
    groupEditModal.hidden = true;
    populateFormSelects();
    renderAll();
    persist(function(){
      var ops = [];
      if(nameChanged) ops.push(sb.from("groups").update({name:name}).eq("id", g.id));
      var extra = {};
      if(budgetChanged) extra.budget = budget;
      if(catsChanged) extra.categories = newCats;
      if(budgetChanged || catsChanged) ops.push(sb.from("groups").update(extra).eq("id", g.id).then(function(r){
        if(r.error && (/budget|categories/.test(r.error.message || "") || r.error.code === "42501")){ showToast("Falta correr supabase/15-presupuesto.sql"); return {}; }
        return r;
      }));
      memberChanges.forEach(function(c){ ops.push(sb.from("group_members").update({name:c.name}).eq("id", c.id)); });
      return Promise.all(ops).then(function(res){ return res.filter(function(r){ return r.error; })[0]; });
    }).then(function(ok){ if(ok) showToast("Grupo actualizado"); });
  });

  document.getElementById("groupDeleteBtn").addEventListener("click", function(){
    var g = groupById(editingGroupId);
    if(!g || !canDeleteGroup(g)) return;
    groupEditModal.hidden = true;
    askDelete("¿Eliminar el grupo " + g.name + "?", function(){ deleteGroup(g.id); });
  });

  function deleteGroup(groupId){
    var g = groupById(groupId);
    if(!g) return;
    var inOtherGroups = {};
    state.groups.forEach(function(o){ if(o.id !== groupId) o.memberIds.forEach(function(id){ inOtherGroups[id] = true; }); });
    state.groups = state.groups.filter(function(o){ return o.id !== groupId; });
    state.expenses = state.expenses.filter(function(e){ return e.groupId !== groupId; });
    state.settlements = state.settlements.filter(function(st){ return st.groupId !== groupId; });
    state.members = state.members.filter(function(m){ return m.id === "me" || inOtherGroups[m.id] || g.memberIds.indexOf(m.id) === -1; });
    if(isScreenOpen(groupScreen)) goBack();
    populateFormSelects();
    renderAll();
    persist(function(){
      // Con RLS, si no sos quien lo creó no borra nada: se detecta y se avisa.
      return sb.from("groups").delete().eq("id", groupId).select("id").then(function(r){
        if(!r.error && (!r.data || r.data.length === 0)) return {error:new Error("sin permiso")};
        return r;
      });
    }).then(function(ok){ if(ok) showToast("Grupo eliminado"); });
  }

  // ---------------- invitar con link ----------------
  // El link lleva el código (?unirse=XXXX). Quien lo abre y entra a su cuenta queda unido solo.
  var JOIN_KEY = "libro-gastos:unirse";
  function inviteLink(g){ return location.origin + location.pathname + "?unirse=" + encodeURIComponent(g.inviteCode); }
  function shareInvite(g){
    if(!REMOTE || !g.inviteCode){
      showToast("Para invitar, la app tiene que estar conectada a la nube");
      return;
    }
    var link = inviteLink(g);
    var text = "Sumate a mi grupo “" + g.name + "” en Libro de Gastos: " + link;
    if(navigator.share){
      navigator.share({title:"Libro de Gastos", text:text}).catch(function(){});
      return;
    }
    var done = function(){ showToast("Link copiado: pegalo en WhatsApp o donde quieras"); };
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(done, function(){ window.prompt("Copiá este link:", link); });
    } else {
      window.prompt("Copiá este link:", link);
    }
  }
  var inviteModal = document.getElementById("inviteModal");
  var invitingGroupId = null;
  function openInvite(groupId){
    var g = groupById(groupId);
    if(!g) return;
    invitingGroupId = groupId;
    var real = REMOTE && g.inviteCode;
    document.getElementById("inviteTitle").textContent = "Invitar a " + g.name;
    document.getElementById("inviteCodeBig").textContent = real ? g.inviteCode : "AB12CD34";
    document.getElementById("inviteLocalNote").hidden = !!real;
    document.getElementById("inviteShareBtn").disabled = !real;
    document.getElementById("inviteCopyBtn").disabled = !real;
    settingsModal.hidden = true;
    inviteModal.hidden = false;
  }
  document.getElementById("inviteShareBtn").addEventListener("click", function(){
    var g = groupById(invitingGroupId);
    if(g) shareInvite(g);
  });
  document.getElementById("inviteCopyBtn").addEventListener("click", function(){
    var g = groupById(invitingGroupId);
    if(!g || !g.inviteCode) return;
    var done = function(){ showToast("Código copiado"); };
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(g.inviteCode).then(done, function(){ window.prompt("Copiá el código:", g.inviteCode); });
    else window.prompt("Copiá el código:", g.inviteCode);
  });
  document.getElementById("inviteCloseBtn").addEventListener("click", function(){ inviteModal.hidden = true; });
  inviteModal.addEventListener("click", function(ev){ if(ev.target === inviteModal) inviteModal.hidden = true; });
  // Guardar el código del link (sobrevive al login con email o Google) y limpiar la URL.
  (function(){
    try{
      var code = new URLSearchParams(location.search).get("unirse");
      if(code){
        localStorage.setItem(JOIN_KEY, code.trim().toUpperCase().slice(0, 8));
        history.replaceState(null, "", location.pathname + location.hash);
      }
    }catch(e){}
  })();
  function joinFromLinkIfPending(){
    var code = null;
    try{ code = localStorage.getItem(JOIN_KEY); }catch(e){}
    if(!code || !REMOTE || !session) return;
    try{ localStorage.removeItem(JOIN_KEY); }catch(e){}
    if(state.groups.some(function(g){ return g.inviteCode === code; })) return;
    var meta = session.user.user_metadata || {};
    runGroupRpc("join_group", {code:code, my_name:meta.name || meta.full_name || null}, "Te uniste al grupo");
  }

  // ---------------- ¿en qué grupo? ----------------
  var pickGroupModal = document.getElementById("pickGroupModal");
  var DEBT_OPTION = "__deuda";
  function openPickGroup(){
    var items = [{id:PERSONAL, name:"Personal", sub:"Solo tus gastos"}].concat(
      state.groups.map(function(g){ return {id:g.id, name:g.name, sub:membersText(g)}; }),
      [{id:OTHER, name:"Pagué del otro", sub:"Uno pagó algo que era todo del otro"}]
    );
    var list = document.getElementById("pickGroupList");
    list.innerHTML = items.map(function(it){
      return '<button type="button" class="pick-row" data-group="'+esc(it.id)+'">' +
        (it.id === DEBT_OPTION ? '<div class="group-avatar small debt">⇆</div>' : avatarHTML(it.id, "small")) +
        '<span class="pick-main"><span class="pick-name">'+esc(it.name)+'</span>' +
        '<span class="pick-sub">'+esc(it.sub)+'</span></span>' +
        '<span class="chevron">›</span></button>';
    }).join("");
    list.querySelectorAll(".pick-row").forEach(function(row){
      row.addEventListener("click", function(){
        pickGroupModal.hidden = true;
        var id = row.getAttribute("data-group");
        if(id === DEBT_OPTION) openDebtForm(null, currentTab === "deudas" && isScreenOpen(personScreen) ? currentPersonKey : null);
        else openNewExpense(id);
      });
    });
    pickGroupModal.hidden = false;
  }
  pickGroupModal.addEventListener("click", function(ev){ if(ev.target === pickGroupModal) pickGroupModal.hidden = true; });
  fab.addEventListener("click", openPickGroup);

  // ---------------- liquidar deudas ----------------
  var settleModal = document.getElementById("settleModal");
  var settleCtx = null;

  function openSettleModal(groupId, from, to, amount){
    settleCtx = {groupId:groupId, from:from, to:to};
    document.getElementById("settleFromLabel").textContent = from === "me" ? "Vos" : memberName(from);
    document.getElementById("settleToLabel").textContent = to === "me" ? "Vos" : memberName(to);
    document.getElementById("settleDescription").textContent =
      (from === "me" ? "Le pagaste a " + memberName(to) : memberName(from) + " te pagó a vos");
    document.getElementById("settleAmount").value = amount.toFixed(2);
    settleModal.hidden = false;
  }
  function closeSettleModal(){ settleModal.hidden = true; }

  document.getElementById("cancelSettleBtn").addEventListener("click", closeSettleModal);
  settleModal.addEventListener("click", function(ev){ if(ev.target === settleModal) closeSettleModal(); });

  document.getElementById("confirmSettleBtn").addEventListener("click", function(){
    var amt = parseAmount(document.getElementById("settleAmount").value);
    if(!amt || amt <= 0){
      showToast("Poné una cantidad válida");
      return;
    }
    if(settleCtx.person){
      saveDebt({
        id: uid(), kind: "pago", date: todayStr(), amount: amt, description: "", categoryId: null,
        settlesId: settleCtx.settlesId || null, note: "",
        creditor: settleCtx.iOwe ? settleCtx.person : {me:true},
        debtor: settleCtx.iOwe ? {me:true} : settleCtx.person
      }, false);
      closeSettleModal();
      showToast("Pago registrado");
      renderAll();
      return;
    }
    var st = {
      id: uid(),
      groupId: settleCtx.groupId,
      from: settleCtx.from,
      to: settleCtx.to,
      amount: amt,
      date: todayStr()
    };
    state.settlements.push(st);
    persist(function(){
      return sb.from("settlements").insert({
        id: st.id,
        group_id: st.groupId,
        from_member: toRemoteMember(st.from, st.groupId),
        to_member: toRemoteMember(st.to, st.groupId),
        amount: st.amount,
        date: st.date
      });
    });
    closeSettleModal();
    showToast("Pago registrado");
    renderAll();
  });

  // ---------------- meses ----------------
  function currentYM(){ return todayStr().slice(0,7); }

  function monthLabel(ym){
    var months = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
    var parts = ym.split("-").map(Number);
    var label = months[parts[1]-1] + " " + parts[0];
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  // ---------------- render: resumen (mis gastos) ----------------
  var myTabs = document.getElementById("myTabs");
  function setMyTab(tab){
    myTabs.querySelectorAll("button").forEach(function(b){
      var on = b.getAttribute("data-mtab") === tab;
      b.classList.toggle("selected", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.getElementById("myTabMov").hidden = tab !== "mov";
    document.getElementById("myTabMes").hidden = tab !== "mes";
  }
  myTabs.querySelectorAll("button").forEach(function(b){
    b.addEventListener("click", function(){ setMyTab(b.getAttribute("data-mtab")); });
  });

  // Todo lo que te costó a vos: gastos personales (a cualquier fecha) + tu parte de los compartidos.
  function myCostItems(){
    return personalExpenses().map(function(e){ return {expense:e, amount:e.amount, personal:true}; })
      .concat(state.expenses
        .filter(function(e){ return e.scope === "compartido"; })
        .map(function(e){ return {expense:e, amount:myShareOf(e) || 0, personal:false}; })
        .filter(function(x){ return x.amount > 0; }))
      .filter(function(x){ return counts(x.expense); });
  }

  function renderMyOverview(){
    var items = myCostItems();
    var ym = currentYM();
    var pMonth = 0, gMonth = 0;
    items.forEach(function(x){
      if(x.expense.date.slice(0,7) !== ym) return;
      if(x.personal) pMonth += x.amount; else gMonth += x.amount;
    });
    document.getElementById("mySummary").innerHTML =
      '<div class="summary-left"><span class="summary-balance">Tus gastos</span>' +
        '<span class="summary-sub">Personal '+money(pMonth)+' · Grupos '+money(gMonth)+
        (countFrom() ? ' · desde el ' + esc(shortDate(countFrom())) : '')+'</span></div>' +
      '<div class="summary-right"><span class="summary-label">Gastado en '+esc(monthName(ym))+'</span>' +
        '<span class="summary-amt">'+money(pMonth + gMonth)+'</span></div>';

    // Movimientos: tabla con lo que te costó a vos
    var rows = items.map(function(x){
      var e = x.expense, extra = "";
      if(e.scope === "compartido"){
        var g = groupById(e.groupId);
        extra = g ? g.name : "Grupo";
      } else if(e.fromDebt){
        extra = "pagó " + e.paidByName;
      }
      var g2 = e.scope === "compartido" ? groupById(e.groupId) : null;
      return {id:e.id, date:e.date, catId:e.categoryId, title:e.description || "", extra:extra, amount:x.amount,
        payer: e.paidBy === "me" ? "Vos" : (e.fromDebt ? e.paidByName : memberName(e.paidBy)),
        author: e.authorName || "Vos", group: g2 ? g2.name : "Personal",
        paid: e.paidBy === "me" && !e.fromDebt ? e.amount : 0};
    });
    // Ingresos (con finanzas activada): en azul, con el filtro Tipo.
    var incomes = incomeRows();
    if(incomes.length){
      rows.forEach(function(r){ r.type = "Egreso"; });
      incomes.forEach(function(r){ r.group = "Personal"; r.payer = "Vos"; r.author = "Vos"; });
      rows = rows.concat(incomes);
    }
    renderMovTable(document.getElementById("myMovements"), "mine", rows, renderMyOverview, {paid:true});

    // Resumen mensual
    var months = {};
    items.forEach(function(x){
      var k = x.expense.date.slice(0,7);
      if(!months[k]) months[k] = {total:0, personal:0, groups:0};
      months[k].total += x.amount;
      if(x.personal) months[k].personal += x.amount; else months[k].groups += x.amount;
    });
    incomes.forEach(function(r){
      var k = r.date.slice(0,7);
      if(!months[k]) months[k] = {total:0, personal:0, groups:0};
      months[k].income = (months[k].income || 0) + r.amount;
    });
    Object.keys(months).forEach(function(k){
      months[k].sub = "Personal " + money(months[k].personal) + " · Grupos " + money(months[k].groups);
    });
    renderMonthChart(document.getElementById("myMonthly"), months, function(ym){
      tableState("mine").months = [ym];
      setMyTab("mov");
      renderMyOverview();
    });
  }

  function renderIndividual(){
    renderMyOverview();
  }

  // ---------------- settings modal ----------------
  var settingsModal = document.getElementById("settingsModal");
  var meNameInput = document.getElementById("meNameInput");

  var countFromInput = document.getElementById("countFromInput");
  function setCountFrom(v){
    v = v || null;
    if(REMOTE){
      if(session) session.user.user_metadata = Object.assign({}, session.user.user_metadata, {count_from:v});
      sb.auth.updateUser({data:{count_from:v}}).then(function(r){ if(r.error){ console.error(r.error); showToast("No se pudo guardar. Revisá tu conexión."); } });
    } else {
      state.countFrom = v;
      save();
    }
    document.getElementById("countFromClear").hidden = !v;
    renderAll();
    showToast(v ? "Se cuenta desde el " + shortDate(v) : "Se cuenta todo");
  }
  countFromInput.addEventListener("change", function(){ setCountFrom(countFromInput.value); });
  document.getElementById("countFromTomorrow").addEventListener("click", function(){
    var t = new Date(); t.setDate(t.getDate() + 1);
    var v = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
    countFromInput.value = v; setCountFrom(v);
  });
  document.getElementById("countFromToday").addEventListener("click", function(){ countFromInput.value = todayStr(); setCountFrom(todayStr()); });
  document.getElementById("countFromClear").addEventListener("click", function(){ countFromInput.value = ""; setCountFrom(null); });

  function openSettings(){
    meNameInput.value = memberName("me");
    countFromInput.value = countFrom() || "";
    document.getElementById("countFromClear").hidden = !countFrom();
    finEnabledBox.checked = finOn();
    document.getElementById("resetDataBtn").hidden = REMOTE;
    document.getElementById("signOutBtn").hidden = !REMOTE;
    document.getElementById("joinBox").hidden = !REMOTE;
    document.getElementById("groupsBox").hidden = state.groups.length === 0;
    document.getElementById("groupsList").innerHTML = state.groups.map(function(g){
      return '<div class="settings-group">' +
        avatarHTML(g.id, "small") +
        '<div class="settings-group-main">' +
          '<div class="settings-group-name">'+esc(g.name)+'</div>' +
          '<div class="settings-group-members">'+esc(membersText(g, true))+'</div>' +
        '</div>' +
        (REMOTE && g.inviteCode ? '<div class="invite-code small" title="Código para invitar">'+esc(g.inviteCode)+'</div>' : '') +
        '<div class="settings-group-actions">' +
          '<button type="button" class="hdr-btn hdr-primary" data-invite-group="'+esc(g.id)+'">Invitar</button>' +
          '<button type="button" class="hdr-btn hdr-ghost" data-edit-group="'+esc(g.id)+'">Editar</button>' +
        '</div>' +
      '</div>';
    }).join("") + (REMOTE && state.groups.length
      ? '<p class="hint">Para sumar a alguien a un grupo, pasale su código: crea su cuenta y lo pone en "¿Te invitaron?".</p>'
      : '');
    if(REMOTE){
      document.getElementById("settingsTitle").textContent = "Configuración";
      document.getElementById("settingsHint").textContent =
        "Conectado como " + (session ? session.user.email : "") + ".";
    } else {
      document.getElementById("settingsHint").textContent =
        "Modo local: los datos quedan solo en este navegador.";
    }
    document.querySelectorAll("[data-invite-group]").forEach(function(b){
      b.addEventListener("click", function(){ openInvite(b.getAttribute("data-invite-group")); });
    });
    document.querySelectorAll("[data-edit-group]").forEach(function(b){
      b.addEventListener("click", function(){ openGroupEdit(b.getAttribute("data-edit-group")); });
    });
    updateInstallBox();
    avPaint();
    settingsModal.hidden = false;
  }
  document.getElementById("settingsBtn").addEventListener("click", openSettings);

  // ---------------- instalar como app ----------------
  var installPrompt = null;
  var isStandalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  function updateInstallBox(){
    var canPrompt = !!installPrompt;
    var iosHint = isIOS && !isStandalone;
    document.getElementById("installBtn").hidden = !canPrompt;
    document.getElementById("iosInstallHint").hidden = !iosHint;
    document.getElementById("installBox").hidden = !(canPrompt || iosHint);
  }
  window.addEventListener("beforeinstallprompt", function(ev){
    ev.preventDefault();
    installPrompt = ev;
    updateInstallBox();
  });
  window.addEventListener("appinstalled", function(){
    installPrompt = null;
    updateInstallBox();
    showToast("App instalada");
  });
  document.getElementById("installBtn").addEventListener("click", function(){
    if(!installPrompt) return;
    installPrompt.prompt();
    installPrompt = null;
    updateInstallBox();
  });
  if("serviceWorker" in navigator && location.protocol === "https:"){
    navigator.serviceWorker.register("sw.js").catch(function(err){ console.warn(err); });
  }

  // ---------------- avisos (notificaciones push; igual que en Planes) ----------------
  // Avisan cuando otra persona anota algo que te corresponde. Necesita supabase/17-avisos.sql y la función gastos-avisos.
  // La clave pública va acá (es pública por diseño); la privada vive solo en Supabase.
  var VAPID_PUBLIC_KEY = "BFg8HXJ04lSwHaE50GVlHgVAWr4K2gNUiFDJu3zgBm7geMwsOVwy0PaedJMBqU6pxlHK357jFoIwzAydFhgGdAs";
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
    document.getElementById("avTxt").textContent = text;
    ["avOn", "avTest", "avOff"].forEach(function(id){ document.getElementById(id).hidden = buttons.indexOf(id) < 0; });
  }
  function avPaint(){
    document.getElementById("avisosBox").hidden = !REMOTE || !session;
    if(!REMOTE || !session) return;
    if(isIOS && !isStandalone){ avShow("En iPhone, los avisos funcionan con la app en la pantalla de inicio: agregala, abrila desde ese ícono y activalos ahí.", []); return; }
    if(!avSupported()){ avShow(isIOS ? "Actualizá el iPhone a iOS 16.4 o más nuevo para recibir avisos." : "Este navegador no permite notificaciones. En Android usá Chrome.", []); return; }
    if(Notification.permission === "denied"){ avShow("Las notificaciones están bloqueadas. Habilitalas en los ajustes del celular y volvé a abrir esta ventana.", []); return; }
    avShow("Revisando…", []);
    avCurrent().then(function(sub){
      if(!sub) return false;
      return sb.from("gastos_push").select("id").eq("endpoint", sub.endpoint).then(function(r){ if(r.error) throw r.error; return r.data.length > 0; });
    }).then(function(on){
      if(on) avShow("Activados. Te avisamos cuando otra persona anota algo que te corresponde.", ["avTest", "avOff"]);
      else avShow("Te avisamos cuando otra persona anota algo que te corresponde, aunque la app esté cerrada.", ["avOn"]);
    }).catch(function(){ avShow("No se pudo revisar el estado de los avisos.", ["avOn"]); });
  }
  function avRemove(){
    return avCurrent().then(function(sub){
      if(!sub) return;
      return sb.from("gastos_push").delete().eq("endpoint", sub.endpoint).then(function(){ return sub.unsubscribe(); });
    });
  }
  document.getElementById("avOn").addEventListener("click", function(){
    Notification.requestPermission().then(function(perm){
      if(perm !== "granted"){ avPaint(); return; }
      return navigator.serviceWorker.ready.then(function(reg){
        return reg.pushManager.getSubscription().then(function(old){
          return old || reg.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:avKey(VAPID_PUBLIC_KEY)});
        });
      }).then(function(sub){
        var j = sub.toJSON();
        return sb.from("gastos_push").upsert({user_id:session.user.id, endpoint:j.endpoint, p256dh:j.keys.p256dh, auth:j.keys.auth}, {onConflict:"endpoint"});
      }).then(function(r){
        if(r.error) throw r.error;
        showToast("Avisos activados");
        avPaint();
      });
    }).catch(function(err){ console.error(err); showToast("No se pudieron activar los avisos. Probá de nuevo."); });
  });
  document.getElementById("avOff").addEventListener("click", function(){
    avRemove().then(function(){ showToast("Avisos desactivados en este dispositivo"); avPaint(); })
      .catch(function(){ showToast("No se pudo desactivar. Probá de nuevo."); });
  });
  document.getElementById("avTest").addEventListener("click", function(){
    var b = document.getElementById("avTest");
    b.disabled = true;
    sb.functions.invoke("gastos-avisos", {body:{test:true}}).then(function(r){
      b.disabled = false;
      showToast(r.error || !r.data || !r.data.sent ? "No se pudo mandar la prueba" : "Aviso de prueba enviado");
    }).catch(function(){ b.disabled = false; showToast("No se pudo mandar la prueba"); });
  });

  settingsModal.addEventListener("click", function(ev){
    if(ev.target === settingsModal) settingsModal.hidden = true;
  });

  document.getElementById("saveNamesBtn").addEventListener("click", function(){
    var meN = meNameInput.value.trim();
    var meChanged = meN && meN !== memberName("me");
    state.members.forEach(function(m){
      if(m.id === "me" && meChanged) m.name = meN;
    });
    settingsModal.hidden = true;
    populateFormSelects();
    renderAll();
    persist(function(){
      var ops = [];
      if(meChanged){
        ops.push(sb.auth.updateUser({data:{name:meN}}));
        var mine = Object.keys(myMemberIds);
        if(mine.length) ops.push(sb.from("group_members").update({name:meN}).in("id", mine));
      }
      return Promise.all(ops).then(function(res){
        return res.filter(function(r){ return r.error; })[0];
      });
    }).then(function(ok){ if(ok) showToast("Guardado"); });
  });

  document.getElementById("resetDataBtn").addEventListener("click", function(){
    state = seedData();
    save();
    settingsModal.hidden = true;
    populateFormSelects();
    renderAll();
    showToast("Datos de ejemplo reiniciados");
  });

  function runGroupRpc(fn, args, okMsg){
    return sb.rpc(fn, args).then(function(r){
      if(r.error) throw r.error;
      settingsModal.hidden = true;
      showToast(okMsg);
      return refresh();
    }).catch(function(err){
      console.error(err);
      showToast(/inválido/i.test(err.message || "") ? "Código inválido" : "No se pudo completar. Probá de nuevo.");
    });
  }
  document.getElementById("createGroupBtn").addEventListener("click", function(){
    var nameInput = document.getElementById("newGroupName");
    var otherInput = document.getElementById("newGroupOther");
    var name = nameInput.value.trim();
    var other = otherInput.value.trim();
    if(!name){ showToast("Poné un nombre para el grupo"); nameInput.focus(); return; }
    nameInput.value = "";
    otherInput.value = "";
    if(REMOTE){
      runGroupRpc("create_group", {group_name:name, my_name:memberName("me"), other_name:other || null}, "Grupo creado");
      return;
    }
    var g = {id:uid(), name:name, memberIds:["me"]};
    if(other){
      var m = {id:uid(), name:other};
      state.members.push(m);
      g.memberIds.push(m.id);
    }
    state.groups.push(g);
    save();
    settingsModal.hidden = true;
    populateFormSelects();
    renderAll();
    showToast("Grupo creado");
  });
  var newGroupModal = document.getElementById("newGroupModal");
  document.getElementById("newGroupOpenBtn").addEventListener("click", function(){
    ["ngName", "ngOther", "ngBudget"].forEach(function(id){ document.getElementById(id).value = ""; });
    var ppl = REMOTE && state.friends ? (state.people || []) : [];
    document.getElementById("ngFriendsField").hidden = !ppl.length;
    var chips = document.getElementById("ngFriends");
    chips.innerHTML = personChips(ppl);
    chips.querySelectorAll("button").forEach(function(b){ b.addEventListener("click", function(){ b.classList.toggle("selected"); }); });
    newGroupModal.hidden = false;
    setTimeout(function(){ try{ document.getElementById("ngName").focus(); }catch(e){} }, 40);
  });
  document.getElementById("ngCancel").addEventListener("click", function(){ newGroupModal.hidden = true; });
  newGroupModal.addEventListener("click", function(ev){ if(ev.target === newGroupModal) newGroupModal.hidden = true; });
  document.getElementById("ngCreate").addEventListener("click", function(){
    var name = document.getElementById("ngName").value.trim();
    var other = document.getElementById("ngOther").value.trim();
    var budget = readBudget(document.getElementById("ngBudget"));
    if(!name){ showToast("Poné un nombre para el grupo"); document.getElementById("ngName").focus(); return; }
    newGroupModal.hidden = true;
    var picked = Array.prototype.map.call(document.querySelectorAll("#ngFriends .selected"), function(b){ return b.getAttribute("data-user"); });
    if(REMOTE){
      sb.rpc("create_group", {group_name:name, my_name:memberName("me"), other_name:other || null}).then(function(r){
        if(r.error) throw r.error;
        var ops = picked.map(function(u){ return sb.rpc("add_contact_to_group", addContact(r.data, u)); });
        if(budget && r.data) ops.push(sb.from("groups").update({budget:budget}).eq("id", r.data));
        return Promise.all(ops).then(function(rs){ rs.forEach(function(x){ if(x.error) throw x.error; }); });
      }).then(function(){ showToast("Grupo creado"); return refresh(); }).catch(function(err){
        console.error(err); showToast("No se pudo crear el grupo. Probá de nuevo.");
      });
      return;
    }
    var g = {id:uid(), name:name, memberIds:["me"], budget:budget};
    if(other){ var m = {id:uid(), name:other}; state.members.push(m); g.memberIds.push(m.id); }
    state.groups.push(g);
    save();
    populateFormSelects();
    renderAll();
    showToast("Grupo creado");
  });
  document.getElementById("joinGroupBtn").addEventListener("click", function(){
    var code = document.getElementById("joinCodeInput").value.trim();
    if(!code){ showToast("Poné el código"); return; }
    // Sin nombre propio configurado, se conserva el que puso quien creó el grupo.
    var meta = session && session.user.user_metadata;
    runGroupRpc("join_group", {code:code, my_name:(meta && meta.name) || null}, "Te uniste al grupo");
  });
  document.getElementById("signOutBtn").addEventListener("click", function(){
    settingsModal.hidden = true;
    // Los avisos de esta cuenta no siguen llegando a un dispositivo donde se cerró la sesión.
    function out(){ sb.auth.signOut(); }
    avRemove().then(out, out);
  });

  // ---------------- login ----------------
  var authScreen = document.getElementById("authScreen");
  var authMsg = document.getElementById("authMsg");
  var authEmail = document.getElementById("authEmail");
  var authPassword = document.getElementById("authPassword");

  function setAuthMsg(text, ok){
    authMsg.textContent = text || "";
    authMsg.classList.toggle("ok", !!ok);
  }
  function authErrorText(err){
    var m = (err && err.message) || "";
    if(/invalid login/i.test(m)) return "Email o contraseña incorrectos.";
    if(/not confirmed/i.test(m)) return "Confirmá tu email antes de entrar (revisá tu casilla).";
    if(/already registered/i.test(m)) return "Ese email ya tiene cuenta. Probá con Entrar.";
    if(/password/i.test(m)) return "La contraseña tiene que tener al menos 6 caracteres.";
    return "No se pudo conectar. Probá de nuevo.";
  }
  function credentials(){
    var email = authEmail.value.trim(), password = authPassword.value;
    if(!email || password.length < 6){
      setAuthMsg("Poné tu email y una contraseña de al menos 6 caracteres.");
      return null;
    }
    return {email:email, password:password};
  }
  document.getElementById("authForm").addEventListener("submit", function(ev){
    ev.preventDefault();
    var c = credentials();
    if(!c) return;
    setAuthMsg("Entrando…", true);
    sb.auth.signInWithPassword(c).then(function(r){
      if(r.error) setAuthMsg(authErrorText(r.error));
    });
  });
  document.getElementById("signUpBtn").addEventListener("click", function(){
    var c = credentials();
    if(!c) return;
    setAuthMsg("Creando cuenta…", true);
    sb.auth.signUp({
      email: c.email,
      password: c.password,
      options: {emailRedirectTo: location.origin + location.pathname}
    }).then(function(r){
      if(r.error) setAuthMsg(authErrorText(r.error));
      else if(!r.data.session) setAuthMsg("Te mandamos un email para confirmar la cuenta. Después volvé y entrá.", true);
    });
  });

  // ---------------- login con Google ----------------
  // El botón aparece solo si Google está habilitado en Supabase (Authentication → Providers).
  function checkGoogleEnabled(){
    return fetch(CFG.supabaseUrl + "/auth/v1/settings", {headers:{apikey:CFG.supabaseAnonKey}})
      .then(function(r){ return r.json(); })
      .then(function(st){
        document.getElementById("googleBox").hidden = !(st && st.external && st.external.google);
      })
      .catch(function(){});
  }
  document.getElementById("googleBtn").addEventListener("click", function(){
    setAuthMsg("Abriendo Google…", true);
    sb.auth.signInWithOAuth({
      provider: "google",
      options: {redirectTo: location.origin + location.pathname, queryParams: {prompt: "select_account"}}
    }).then(function(r){
      if(r.error) setAuthMsg("No se pudo abrir Google. Probá de nuevo.");
    });
  });
  // Si Google o Supabase devuelven un error, viene en la URL (#error_description=...).
  function oauthErrorFromUrl(){
    var params = new URLSearchParams(location.hash.slice(1) + "&" + location.search.slice(1));
    var desc = params.get("error_description");
    if(!desc) return null;
    history.replaceState(null, "", location.pathname);
    return desc.replace(/\+/g, " ");
  }

  // ---------------- sincronización ----------------
  var refreshing = null;
  var refreshAgain = false;
  function refresh(){
    if(!REMOTE || !session) return Promise.resolve();
    if(refreshing){ refreshAgain = true; return refreshing; }
    refreshing = fetchRemote().then(function(){
      // Mantener lo que se esté cargando en el formulario.
      var prevWith = withSelect.value, prevSplit = currentSplit, prevCat = categoriaSel.value;
      populateFormSelects();
      applyFinUI();
      if(prevCat){ categoriaSel.value = prevCat; renderCatChips(); }
      if(prevWith === OTHER){ withSelect.value = OTHER; onWithChange(); if(prevCat){ categoriaSel.value = prevCat; renderCatChips(); } }
      else if(prevWith !== "individual" && groupById(prevWith)){
        withSelect.value = prevWith;
        onWithChange();
        if(prevSplit){ currentSplit = prevSplit; updateSplitSummaryText(); }
      }
      renderAll();
    }).catch(function(err){
      if(err && err.stale){ if(pendingWrites === 0) refreshAgain = true; return; }
      console.error(err);
      showToast("No se pudieron cargar los datos");
    }).then(function(){
      refreshing = null;
      if(refreshAgain){ refreshAgain = false; return refresh(); }
    });
    return refreshing;
  }

  // ---------------- tiempo real ----------------
  // Cuando otra persona (u otro dispositivo) cambia algo, Supabase avisa y se
  // vuelven a traer los datos. Las reglas RLS filtran qué avisos llegan.
  var realtimeChannel = null;
  var realtimeTimer = null;
  function scheduleRefresh(){
    clearTimeout(realtimeTimer);
    realtimeTimer = setTimeout(refresh, 400);
  }
  function startRealtime(){
    stopRealtime();
    realtimeChannel = sb.channel("cambios-" + session.user.id);
    ["expenses", "settlements", "group_members", "groups", "debts", "friends", "fin_settings", "fin_accounts", "fin_links"].forEach(function(table){
      realtimeChannel.on("postgres_changes", {event:"*", schema:"public", table:table}, scheduleRefresh);
    });
    realtimeChannel.subscribe(function(status){
      // Al reconectar (por ejemplo, después de perder señal) puede haber cambios perdidos.
      if(status === "SUBSCRIBED") scheduleRefresh();
    });
  }
  function stopRealtime(){
    if(realtimeChannel){ sb.removeChannel(realtimeChannel); realtimeChannel = null; }
  }

  function onSession(s){
    session = s;
    document.getElementById("settingsBtn").hidden = !s;
    if(!s){
      stopRealtime();
      state = emptyState();
      resetForm();
      populateFormSelects();
      renderAll();
      if(!/No se pudo entrar/.test(authMsg.textContent)){
        var invited = null;
        try{ invited = localStorage.getItem(JOIN_KEY); }catch(e){}
        setAuthMsg(invited ? "Te invitaron a un grupo: entrá o creá tu cuenta y te sumamos." : "", true);
      }
      authPassword.value = "";
      authScreen.hidden = false;
      return;
    }
    authScreen.hidden = true;
    document.getElementById("modeNote").style.display = "none"; // con sesión no hace falta el aviso
    requestAnimationFrame(sizeRegistro);
    refresh().then(joinFromLinkIfPending).then(focusAmount);
    startRealtime();
  }

  function renderTodayList(){
    var today = todayStr();
    var items = personalExpenses().concat(state.expenses.filter(function(e){ return e.scope === "compartido"; }))
      .filter(function(e){ return e.date === today; });
    var el = document.getElementById("todayList");
    // Lo que pagaste hoy de otro (no es gasto tuyo, pero lo cargaste).
    var forOthers = (state.debts || []).filter(function(d){ return d.kind === "gasto" && d.creditor.me && d.date === today; });
    el.innerHTML = items.length + forOthers.length === 0
      ? '<div class="empty-state">Todavía no cargaste nada hoy.</div>'
      : items.map(function(e){ return expenseLedgerRowHTML(e); }).join("") + forOthers.map(function(d){ return debtRowHTML(d); }).join("");
    attachRowClickHandlers(el);
    bindDebtRows(el);
    items = items.concat(forOthers);
    document.getElementById("todayCount").textContent = items.length ? "(" + items.length + ")" : "";
  }
  // ---------------- pestaña "Nuevo gasto": gasto (principal) o deuda (secundaria) ----------------
  var entryMode = "gasto";
  function setEntryMode(mode){
    entryMode = mode;
    document.querySelectorAll(".es-btn").forEach(function(b){
      var on = b.getAttribute("data-mode") === mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
    });
    document.getElementById("newExpenseSlot").hidden = mode !== "gasto";
    document.getElementById("newDebtSlot").hidden = mode !== "deuda";
    document.getElementById("newIncomeSlot").hidden = mode !== "ingreso";
    document.getElementById("todaySection").hidden = mode !== "gasto";
    paintEntryBg();
    if(mode === "deuda"){ prepareDebtForm(null); mountDebtForm("panel"); }
    if(mode === "ingreso") resetIncomeForm();
    focusAmount();
  }
  document.querySelectorAll(".es-btn").forEach(function(b){
    b.addEventListener("click", function(){ setEntryMode(b.getAttribute("data-mode")); });
  });
  // Fondo de la pantalla para anotar: bordó en Egreso, verde oscuro en Ingreso.
  function paintEntryBg(){
    if(currentTab === "nuevo") document.body.setAttribute("data-entry", entryMode);
    else document.body.removeAttribute("data-entry");
    sizeRegistro();
  }
  // El bloque de Registro llena justo lo que queda entre arriba y el menú (sin scroll ni rebote).
  function sizeRegistro(){
    if(currentTab !== "nuevo") return;
    var card = document.querySelector(entryMode === "ingreso" ? "#newIncomeSlot > .card" : "#newExpenseSlot > .card");
    if(!card || card.offsetParent === null) return;
    card.style.minHeight = "";
    var tabbar = document.querySelector("nav.tabbar");
    var today = document.getElementById("todaySection");
    var below = (tabbar ? tabbar.offsetHeight : 0) + (today && !today.hidden ? today.offsetHeight + 10 : 0) + 14;
    var free = window.innerHeight - (card.getBoundingClientRect().top + window.scrollY) - below;
    if(free > card.offsetHeight) card.style.minHeight = free + "px";
  }
  window.addEventListener("resize", function(){ sizeRegistro(); });
  // Al volver al formulario (deslizando para abajo), «Cargados hoy» se vuelve a plegar.
  (function(){
    var wasDown = false;
    window.addEventListener("scroll", function(){
      var today = document.querySelector("#todaySection .today-toggle");
      if(currentTab !== "nuevo" || !today || !today.open) { wasDown = false; return; }
      if(window.scrollY > 40) wasDown = true;
      else if(wasDown && window.scrollY < 5){ wasDown = false; today.open = false; }
    }, {passive:true});
  })();
  window.addEventListener("load", function(){ sizeRegistro(); });
  if(document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ sizeRegistro(); });
  paintEntryBg();
  // Deslizar el dedo a los costados en "Nuevo gasto" pasa a Ingreso / Deudas (en el orden de las pestañas).
  // Deslizar para arriba abre «Cargados hoy» (y para abajo lo cierra).
  (function(){
    var panel = document.getElementById("panel-nuevo");
    var x0 = null, y0 = 0, t0 = 0;
    panel.addEventListener("touchstart", function(ev){
      if(ev.touches.length !== 1){ x0 = null; return; }
      x0 = ev.touches[0].clientX; y0 = ev.touches[0].clientY; t0 = Date.now();
    }, {passive:true});
    panel.addEventListener("touchend", function(ev){
      if(x0 === null) return;
      var t = ev.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
      x0 = null;
      if(Date.now() - t0 > 800) return;
      if(Math.abs(dy) >= 60 && Math.abs(dy) > Math.abs(dx) * 1.5 && entryMode === "gasto"){
        var today = document.querySelector("#todaySection .today-toggle");
        if(dy < 0 && !today.open){ today.open = true; setTimeout(function(){ today.scrollIntoView({behavior:"smooth", block:"start"}); }, 30); }
        else if(dy > 0 && today.open && window.scrollY < 10) today.open = false;
        return;
      }
      if(Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      var modes = Array.prototype.filter.call(document.querySelectorAll(".es-btn"), function(b){ return !b.hidden; })
        .map(function(b){ return b.getAttribute("data-mode"); });
      var i = modes.indexOf(entryMode) + (dx < 0 ? 1 : -1);
      if(i < 0 || i >= modes.length) return;
      setEntryMode(modes[i]);
      panel.classList.remove("swipe-left", "swipe-right");
      void panel.offsetWidth;
      panel.classList.add(dx < 0 ? "swipe-left" : "swipe-right");
    }, {passive:true});
  })();
  // Poner el cursor en Cantidad para escribir directo.
  function focusAmount(){
    if(currentTab !== "nuevo" || screenStack.length || !authScreen.hidden) return;
    var el = entryMode === "deuda" ? document.getElementById("debtAmount")
      : entryMode === "ingreso" ? document.getElementById("incAmount") : cantidadInput;
    setTimeout(function(){ try{ el.focus({preventScroll:true}); }catch(e){} }, 60);
  }

  function renderAll(){
    renderTodayList();
    requestAnimationFrame(sizeRegistro);
    renderGroupList();
    if(isScreenOpen(groupScreen)) renderGroupScreen();
    renderDebts();
    if(isScreenOpen(personScreen)) renderPersonScreen();
    if(isScreenOpen(otherScreen)) renderOtherScreen();
    renderIndividual();
  }

  // ---------------- init ----------------
  mountExpenseForm("panel");
  mountDebtForm("panel");
  updateFab();
  populateFormSelects();
  applyFinUI();
  renderAll();
  focusAmount();

  if(REMOTE){
    if(!sb){
      document.getElementById("modeNote").textContent = "No se pudo cargar Supabase. Revisá tu conexión y recargá.";
      authScreen.hidden = false;
      setAuthMsg("No se pudo cargar Supabase. Revisá tu conexión y recargá la página.");
      document.getElementById("signInBtn").disabled = true;
      document.getElementById("signUpBtn").disabled = true;
    } else {
      var oauthError = oauthErrorFromUrl();
      if(oauthError) setAuthMsg("No se pudo entrar: " + oauthError);
      checkGoogleEnabled();
      var currentUserId;
      sb.auth.onAuthStateChange(function(event, s){
        var id = s ? s.user.id : null;
        if(id === currentUserId){ session = s || session; return; }
        currentUserId = id;
        // Supabase recomienda no llamar a la API dentro de este callback.
        setTimeout(function(){ onSession(s); }, 0);
      });
      document.addEventListener("visibilitychange", function(){
        if(document.visibilityState === "visible") refresh();
      });
    }
  } else {
    document.getElementById("modeNote").textContent =
      "Modo local — los datos se guardan solo en este navegador.";
  }

})();
