# Finanzas personales — Libro de Gastos

App web para anotar gastos personales y compartidos, pensada para usar desde el celular.
Los datos se guardan en **Supabase** y la página se publica en **Cloudflare Pages**.

## Qué hace

- **Inicio**: cargar un gasto (fecha, cantidad, descripción, categoría) y ver los gastos de hoy.
- **Gastos compartidos** estilo Splitwise: quién pagó y cómo se divide (a partes iguales o 100% de una persona).
- **Grupos**: saldo pendiente entre las personas del grupo, registrar pagos para liquidar, y gráfico por categoría.
- **Pagué del otro**: lo que uno pagó y era 100% del otro. Se elige en «Grupo» al cargar un gasto; aparece solo en la lista
  de grupos cuando hay algo anotado, no suma en los números de los grupos y a quien le corresponde le cuenta en su Personal.
  Se guarda en la tabla `debts`.
- **Amigos**: se agregan por email (la otra persona acepta) y después se suman a los grupos con un toque. Arriba en Grupos
  se ve cuánto te debe o le debés a cada uno, juntando grupos y Pagué del otro. Necesita `supabase/16-amigos.sql`.
- **Avisos**: notificación en el celular cuando otra persona anota algo que te corresponde (gasto de grupo, pago o Pagué del
  otro). Cada uno los activa en ⚙ → Avisos. Necesita `supabase/17-avisos.sql` y la función `supabase/functions/gastos-avisos/`
  (sin *Verify JWT*); las claves se generan solas en `gastos_avisos_config` y la pública va en `app.js`.
- **Individual**: lo que te costó a vos cada categoría (incluye tu parte de los gastos compartidos).
- Cuentas con email y contraseña. Tus gastos personales solo los ves vos; los del grupo, todo el grupo.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html`, `styles.css`, `app.js` | La app (HTML/CSS/JS puro, sin build). |
| `config.js` | URL y clave pública de Supabase. Vacío = modo local. |
| `supabase/1-tablas.sql` … `6-borrar-grupos.sql` | Base de datos: tablas, funciones, reglas de seguridad (RLS), tiempo real, deudas y borrado de grupos. |
| `supabase/7-planes.sql` | Tabla de la app Planes (`planes/`). Solo hace falta si usás Planes. |
| `supabase/9-planes-avisos.sql`, `supabase/functions/planes-avisos/` | Avisos de rutinas de Planes (push). Opcional. |
| `planes/` | App Planes (planificador de tareas), aparte de la de gastos. |
| `supabase/8-cocina.sql` | Tabla de la app Cocina (`cocina/`). Solo hace falta si usás Cocina. |
| `cocina/` | App Cocina (comidas por día, stock de la casa y recetas), aparte de las otras. |
| `piano/` | App Lectura al piano (práctica de lectura de partitura con el micrófono), aparte de las otras. |
| `manifest.webmanifest`, `sw.js`, `icons/` | Para instalar la app en el celular. |
| `_headers` | Cabeceras de seguridad para Cloudflare Pages. |

## Puesta en marcha

### 1. Supabase (base de datos)

1. Creá un proyecto en [supabase.com](https://supabase.com).
2. Corré los archivos de la carpeta `supabase/` **en orden** (1 al 6). Para cada uno:
   - En GitHub abrí el archivo y usá el botón **Copy raw file** (el ícono de copiar arriba a la
     derecha del código), así se copia completo.
   - En Supabase: **SQL Editor → New query**, pegá, y apretá **Run**. Tiene que decir *Success*.
   - Se pueden volver a correr sin problema si algo falla a mitad de camino.
3. **Project Settings → API**: copiá la **Project URL** y la clave **anon public** (o *publishable*)
   y ponelas en `config.js`. Esa clave es pública por diseño; lo que protege los datos son las
   reglas RLS del esquema. **Nunca** pongas la clave `service_role` / `secret`.
4. **Authentication → Sign In / Providers → Email**: dejalo habilitado. Si no querés confirmar
   el email al registrarte, desactivá *Confirm email*.

### 2. Cloudflare Pages (publicarla en la web)

1. En Cloudflare: **Workers & Pages → Create → Pages → Connect to Git** y elegí este repositorio.
2. Configuración de build:
   - Framework preset: **None**
   - Build command: *(vacío)*
   - Build output directory: `/`
3. **Save and Deploy**. Te da una URL tipo `https://finanzas-personales.pages.dev`.
   Cada push a la rama de producción se publica solo.
4. Volvé a Supabase → **Authentication → URL Configuration** y poné esa URL en **Site URL**
   (así el link del email de confirmación vuelve a tu app).

### 3. Login con Google (opcional)

El botón "Continuar con Google" aparece solo cuando Google está habilitado en Supabase.

1. En [Google Cloud Console](https://console.cloud.google.com/): creá un proyecto →
   **APIs & Services → OAuth consent screen** (tipo *External*, nombre de la app y tu email).
2. **Credentials → Create credentials → OAuth client ID** → tipo **Web application**:
   - *Authorized JavaScript origins*: la URL de Cloudflare (`https://….pages.dev`).
   - *Authorized redirect URIs*: `https://<tu-proyecto>.supabase.co/auth/v1/callback`.
3. Copiá el **Client ID** y el **Client secret** y pegalos en Supabase →
   **Authentication → Sign In / Providers → Google** → habilitar → **Save**.

### 4. Compartir con otra persona

1. Entrá, abrí ⚙ y creá el grupo (por ejemplo "Casa", con el nombre de la otra persona).
2. En el grupo tocá **＋ Invitar** → **Compartir link de invitación** (o copiá el código).
3. La otra persona abre el link y crea su cuenta (o entra con Google): queda unida sola.
   Con el código: ⚙ → **¿Te invitaron?** → Unirme. Los gastos que cargaste a su nombre antes
   de que se una pasan a ser suyos.

## Probar sin Supabase

Con `config.js` vacío la app funciona en **modo local**: los datos quedan solo en ese navegador
(`localStorage`) y arranca con datos de ejemplo. Sirve para abrir `index.html` directo y probar.

## Instalar en el celular

- **Android (Chrome)**: ⚙ → **Instalar app**, o menú ⋮ → *Instalar app*.
- **iPhone (Safari)**: botón **Compartir** → **Agregar a inicio**.

## Planes (app aparte)

La carpeta `planes/` es otra app, independiente de la de gastos: un **planificador de tareas
en forma de ramas**. Portafolios (pestañas, ej. Trabajo / Personal) → programas → proyectos → tareas; cada tarea es una card en un lienzo
(**Mapa**), y las dependencias marcan qué está desbloqueado, bloqueado, en curso o en pausa.
La vista **Lista** son las tareas del día: se anotan sueltas o se traen de los
proyectos (con ☀ desde el mapa o buscando al escribir), se ordenan arrastrando y «✓ Hechas» muestra
lo completado por día.
La vista **Rutinas** es un checklist diario: rutinas programadas por día de la semana y momento
del día, con rachas y avance por semana o por mes.
La vista **Rutinas** es la principal: es la que abre al entrar y la primera pestaña.
La vista **Objetivos** (sacada del menú en dic 2026; los datos se conservan) guarda objetivos SMART (específico, medible, alcanzable, relevante, temporal),
con proyecto de Planes y categoría para filtrar. Se miden **con un número** (anotás avances, con
revisión semanal o mensual opcional que avisa «toca revisar») o **con una rutina** (cuentan solos
los días que la marcaste en Rutinas). Cada uno dice si vas en camino o atrasado según las fechas.
La vista **Notas** guarda apuntes: buscador, filtro por categoría, ficha de cada nota
y **⇩ exportar**, que descarga las notas que se ven (con el filtro y la búsqueda) en un archivo
Markdown (`.md`).
La vista **Personas** es una lista simple: nombre, quién es, cumpleaños (el año es opcional) y contacto. Los
cumpleaños de los próximos 30 días van arriba. Se guarda en la cuenta con el resto (`people` en `planes_datos`).
Las notas de la vista Notas, las de cada tarea (el puntito de la card o de la fila) y las de cada
nodo de Aprender usan el mismo formato y la misma barra para escribir (`planes/notas.js`):
`# título`, `- lista`, `- [ ] tarea` (se tilda tocándola, y la card muestra cuántas van), `**negrita**`,
`` `código` `` y links.
La vista **Aprender** (`planes/aprender.js`) organiza habilidades en diagramas: cada habilidad es un
lienzo con cards **semántico** / **procedimental**, niveles bronce → plata → oro → diamante (con el criterio de
cada uno), líneas que se conectan por cualquiera de los cuatro lados de la card (recta, escalonada o curva;
continua, con guiones o de puntos) y **notas adhesivas** de colores (traba, idea, pregunta, recurso).
La **vista foco** (`planes/aprender-foco.js`) muestra las cards como esferas en 3D: una en el centro y sus
conexiones directas; tocando otra se centra esa, y «Ver mapa completo» muestra todo. Es solo de lectura y
no usa librerías (proyección en perspectiva propia sobre un `<canvas>`).
Se guarda en la cuenta con el resto de Planes.

Comparte con la app de gastos solo la infraestructura:

- **Cloudflare Pages**: el mismo proyecto. Se publica sola en `https://…pages.dev/planes/`
  (la de gastos sigue en la raíz). Tiene su propio ícono, manifest y service worker, así que
  en el celular se instala como una app aparte (abrí `/planes/` → *Instalar app* / *Agregar a inicio*).
- **Supabase**: el mismo proyecto y **las mismas cuentas**, pero con su propia tabla
  (`planes_datos`, una fila por persona). Lee `config.js` de la raíz, no hace falta otra clave.

Para activarla en Supabase (una sola vez):

1. **SQL Editor → New query**: pegá `supabase/7-planes.sql` completo → **Run**.
2. **Authentication → URL Configuration → Redirect URLs**: agregá
   `https://<tu-proyecto>.pages.dev/planes/` (así el login con Google y el email de
   confirmación vuelven a Planes y no a la app de gastos).

Cómo guarda: cada cambio se sube a la cuenta a los pocos segundos y al volver a abrir la app
en otro dispositivo se trae lo último. Sin conexión sigue funcionando con la copia del
dispositivo y sube los cambios cuando vuelve la red. La primera vez que entrás, se sube lo
que hubieras cargado en ese navegador sin cuenta.

### Avisos de rutinas (notificaciones push)

Planes puede avisarte en el celular a la hora de cada rutina (las que tienen hora y todavía no
marcaste), aunque la app esté cerrada. Lo manda una Edge Function de Supabase que corre cada minuto.
Para activarlo (una sola vez), en Supabase:

1. **Edge Functions → Secrets**: agregá `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `CRON_SECRET` y
   `VAPID_SUBJECT` (`mailto:tu@email`). Las claves VAPID se generan una vez (la pública también va en
   `planes/planes.js`); **nunca** subas la privada ni el secreto al repo.
2. **Edge Functions → Deploy a new function → Via Editor**: nombre `planes-avisos`, pegá
   `supabase/functions/planes-avisos/index.ts` → **Deploy**. En la configuración de la función,
   desactivá **Verify JWT** (la función valida sola el secreto y la sesión).
3. **SQL Editor**: `select vault.create_secret('<el mismo CRON_SECRET>', 'planes_cron_secret');`
4. **SQL Editor**: pegá `supabase/9-planes-avisos.sql` → **Run** (tablas y tarea de cada minuto).
5. En la app: **Rutinas → 🔔 → activar avisos**, y **probar aviso** para confirmar.

En Android funciona desde Chrome; en iPhone, solo con Planes instalada en la pantalla de inicio.

Probar sin Supabase: `python3 scripts/build-planes-preview.py` arma `preview/planes.html`
(un solo archivo, modo local).

## Cocina (app aparte)

La carpeta `cocina/` es otra app independiente: **planificador de comidas**.

- **Semana**: los próximos 7 días con almuerzo y cena. Cada comida dice si alcanza el stock
  (contando lo planeado antes); 🎲 completa los huecos al azar solo con platos que alcanzan.
  «✓ comí» descuenta del stock lo que usó el plato.
- **Stock**: todo lo que hay en casa por lugar (freezer, heladera, verduras, alacena, otros).
  Las porciones de las bases son un ítem más; los ingredientes se conectan con las recetas por
  el nombre, y se pueden cargar cosas que no se usan en ninguna receta.
- **Recetas**: bases que se cocinan por tanda («＋ cociné 1 tanda» suma porciones y descuenta
  ingredientes) y platos que combinan bases con otros ingredientes por persona.

Igual que Planes: mismo proyecto de Cloudflare (se publica en `https://…pages.dev/cocina/`),
mismas cuentas, su propia tabla (`cocina_datos`) e instalable como app aparte. Para activarla
en Supabase (una sola vez):

1. **SQL Editor → New query**: pegá `supabase/8-cocina.sql` completo → **Run**.
2. **Authentication → URL Configuration → Redirect URLs**: agregá `https://<tu-proyecto>.pages.dev/cocina/`.

## Lectura al piano (app aparte)

La carpeta `piano/` es otra app independiente, en un solo `index.html`: muestra notas en el pentagrama,
escucha el piano por el micrófono y dice si la nota tocada es la correcta. Claves de sol y fa, tres niveles o cantidad de notas a elección (3 a 17 por clave), notas sueltas o canciones conocidas de dominio público que entren en las notas elegidas (desde 5; lista `T` en `index.html`, con figuras pero sin controlar el ritmo), repetición del pentagrama hasta que salga perfecto (activada por defecto),
alteraciones, y un teclado en pantalla que suena y se puede ocultar.

- Se publica en `https://…pages.dev/piano/` y se instala como app aparte.
- No usa Supabase ni cuentas: los ajustes y las notas que más cuestan quedan en el dispositivo (`localStorage`).
- Reconocimiento (`listener` en `index.html`): detecta el golpe por el salto del espectro, le resta lo que ya venía
  sonando y compara los armónicos con cada nota. Como la app sabe qué nota pidió, pregunta primero si suena esa; para
  marcar un error exige más certeza. `target` ya recibe una lista de notas, pero hoy acepta cualquiera de ellas: para acordes falta exigirlas todas.
- El sonido se analiza en el dispositivo y no se graba. `_headers` habilita el micrófono solo en `/piano/`.

## Próximos pasos

- Varios grupos a la vez (hoy la pestaña Grupos muestra el primero).
- Exportar datos.
