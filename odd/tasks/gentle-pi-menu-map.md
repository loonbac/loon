# Adaptar la configuración de LOON al menú de gentle-pi 4.6.0

La personalización de Gentle Shell que publica este repositorio, revisada contra el menú
nuevo de 12 categorías, y el defecto medido que dejó la actualización.

## Specs

S1. El repositorio publica un payload de configuración bajo `config/gentle-ai/` y **cada
    archivo valida con los parsers de gentle-pi**, no con una copia de sus reglas.
S2. `card-style.json` lleva un estilo que gentle-pi 4.6.0 acepta. Stock solo conoce
    `neon` y `float`; la geometría `loon` **no** se declara como estilo aceptado mientras
    el parche no pueda instalarse.
S3. `visual-profiles.json` define el perfil `loon` con el tema `Wallpaper (LOON)`, banner
    rosa sin rosa y sin logotipo, `animationPolicy` en `quality`, y los ajustes visuales
    con **las ocho claves** de `visibility`.
S4. `node scripts/gentle-ai-payload.mjs verify [--dir <ruta>]` lee un directorio de
    configuración y sale distinto de cero enumerando cada problema.
S5. `apply` guarda una copia de lo que reemplaza y después verifica.
S6. Ningún agente escribe en el directorio human-controlled: lo aplica el dueño con una
    sola orden.
S7. La documentación dice qué archivo de ajustes posee cada categoría del menú.

## Corrección del coordinador (L5) y estado del port

El coordinador corrigió su propia premisa: `loon` **sí** fue un estilo válido en la instalación
parcheada de 4.5.1, y el fichero `card-style.json` **no hay que tocarlo**: la causa es que la
actualización borró el parche. Medido aquí, coincide: cero marcas LOON en los archivos instalados
y 8 anclas sin resolver. El plan cambia de «escribir `float`» a «reancolar el parche y reaplicarlo».

Estado del reancolado, medido con `check`:

| Destino | Anclas | 4.6.0 |
| --- | --- | --- |
| `extensions/gentle-shell.ts` | 4 | reancoladas: `shellRows` (el menú nuevo usa filas explícitas) y `shellMouse` (el editor ganó panel y filas superiores) |
| `lib/visual-customize-view.ts` | 2 | intactas |
| `extensions/startup-banner.ts` | 2 | intactas |
| `lib/shell-bar.ts` | 11 | reancoladas: el import creció y las etapas ganaron el escalón de esfuerzo |
| `lib/shell-card.ts` | 7 | reancoladas: `paintFloat` delega en `paintSurfaceRow` |
| `lib/card-style-policy.ts` | 1 | intacta |
| `lib/shell-prompt.ts` | 5 | reancolada: `PromptLayout` ganó `panel` |

`apply` corrió sobre 4.6.0: los siete destinos leen `patched` y cada copia parcheada carga con
jiti. Con eso, `loon` vuelve a ser un estilo válido y `card-style.json` del dueño se lee sin
tocarlo. Pendiente: reancolar las aserciones de `tests/gentle-pi-patch.test.ts` a 4.6.0 (trece
fallan porque describen el menú y las etapas de 4.5.1), y decidir si el parche se reaplica solo.

## Las seis anclas que se movieron, y por qué la nueva es el mismo sitio lógico

Medido: de 32 anclas, **6** no existen en 4.6.0 — `shellRows`, `shellMouse`,
`shellBarMarginImport`, `shellBarStagesTail`, `shellcard4`, `shellprompt3`. Las otras 26 son
idénticas byte a byte. (El coordinador incluyó `SHELL_PROMPT_4` en la lista; **no** se movió: la
fila de la banda es idéntica en 4.6.0. Lo que cambió es la interfaz, `SHELL_PROMPT_3`.)

| Ancla | Qué cambió en 4.6.0 | Por qué la nueva es el mismo sitio |
| --- | --- | --- |
| `shellRows` | Las dos filas propias del banner (`Banner rose`, `Banner text logo`) pasaron de dos `add(…)` sueltos a **un bucle** `for (const [setting, key] of …) { for (const enabled of [true,false]) add(…, explicitChoice(…)) }`, con un quinto argumento `meta` que el menú nuevo usa para dibujar una elección explícita en vez de un ciclo. | Es el bloque que declara las filas del banner de gentle-pi y nada más. La sustitución conserva la disposición de LOON **literal**: una fila `Banner:` que cicla la fuente, la fila del logotipo solo dentro de `rose`, las filas de acento de tema y wallpaper con etiqueta que mira el ancho, los cuatro colores con nombre devolviendo el acento, y `Mark:`. No inventamos `meta`: es opcional y las propias filas de temas de 4.6.0 no lo llevan. |
| `shellMouse` | El override de `handleMouse` ganó hover del panel, botón de panel y el bloque de filas superiores; el trayecto que traduce la coordenada sobrevivió con la misma forma. | El ancla vuelve a ser **el método entero** (miembro de clase, así que se sostiene en el fixture), y la sustitución cambia solo la cola: el único punto que decide cómo entra un clic en la banda. Respeta el `layout.panel` que escribió upstream y conserva el desplazamiento de fila que la banda ya necesitaba. |
| `shellBarMarginImport` | El import de `./shell-card.ts` creció: 4.6.0 centralizó el pintado de superficie y añadió `paintSurfaceRow` y `surfaceOpener`. | Es el único import de la geometría de tarjeta en la barra. La sustitución añade `CARD_STYLE` y `cardStyle` a esa misma lista. |
| `shellcard4` | `paintFloat` ya no re-arma el fondo: esa fila se movió a `paintSurfaceRow`, y `paintFloat` solo pone los márgenes. | Es la función que envuelve **toda** fila pintada. La sustitución conserva la envoltura, toma izquierda y derecha de `cardGeometry()` y delega el repintado en `paintSurfaceRow`: exactamente la capa que eligió upstream, sin duplicar el re-armado. |
| `shellBarStagesTail` | La cascada de etapas del header ganó un escalón: `...(model.effort ? [[brand, withEffort]] : [])` — esfuerzo sin ubicación. | Es la lista de etapas que la barra cae cuando no cabe. La sustitución mapea el escalón nuevo con `withBrand` como los demás, así que la cascada conserva su forma y el tema LOON sigue eliminando la etapa de marca sola. |
| `shellprompt3` | `PromptLayout` ganó `panel?: boolean` para el editor ancho del IDE. | Es la interfaz que transporta `prefixWidth`, el valor que leen la banda y el ratón. La sustitución conserva `panel` y añade `chrome`. |

## Verificación con frames reales, no con el diff

La geometría no se declara desde el parche: la miden los tests de `tests/probe-frame.test.ts`,
que dibujan frames reales y cuentan secuencias de fondo y distribución de columnas. Tres de ellos
son los que prueban esto, y **estaban en rojo con 4.6.0 sin parche**:

- `no painted row starts with an escape, in any card style`
- `the loon band surface ends where the bar surface ends`
- `the band opens with an empty surface row and the hint is not the first row`

Corren con `tmux` en el PATH (`tmux` está en esta máquina; en la caja no, y por eso allí fallan
dos de `probe-frame`). Con el parche aplicado, la suite local queda en **303/303, cero saltados**.

## Regla: no vendorizar un paquete ajeno en un commit de trabajo

Aprendido midiendo: el candidato de revisión de este port fueron **7.779 líneas, 6.900 de ellas
copias byte a byte de `lib/` de gentle-pi** en `tests/fixtures/gentle-pi-4.6.0/`. El proveedor
nativo rechazó el START con `lens_context_budget_exceeded`: el cambio real eran unas 880 líneas y
quedó **sin segunda vista** por culpa del relleno.

Así que, a partir de aquí:

- **Nunca se commitea un paquete ajeno dentro de un commit de trabajo.** El candidato se mide en
  líneas propias; meter un paquete entero lo saca del presupuesto del revisor.
- Los bytes prístinos se **resuelven en tiempo de ejecución** (`tests/support/pristine.ts`) desde
  fuentes en orden explícito: `GENTLE_PI_ROOT`, el backup más nuevo del parche, y el paquete
  instalado **solo mientras esté sin parchear**.
- Lo que se commitea es **el hash**: `tests/fixtures/pristine-digests.json`, un SHA-256 por
  archivo. Unos cientos de bytes que hacen verificable la procedencia.
- **Verificar antes de usar**: cada archivo se hashea contra el registro. Un archivo ausente es un
  *skip visible* con su motivo; un byte distinto es **rojo**, porque no son los bytes medidos y
  recalcular un digest contra ellos sería mentir.
- En la caja, donde no hay paquete, se apunta `GENTLE_PI_ROOT` a una copia prístina (el backup):
  sin eso, esos tests se saltan con motivo en vez de fingir verde.

### Procedimiento de la caja, con la transferencia escrita

El repo no declara CI: "verde en la caja" es `npm test` dentro de una instabox. Los bytes
prístinos no están en el repo, así que el paso que **no** puede ser tácito es la transferencia:

```sh
scripts/box-verify.sh <caja>     # por defecto: port
```

El script hace **todo** el procedimiento, y la copia prístina no depende de que alguien lea
esto: resuelve la fuente, la transfiere, y **la hashea antes de correr nada**
(`scripts/box-pristine.mjs verify`). Si un solo archivo no llegó o no coincide, el run se
detiene con el motivo; no hay «verde» posible con una copia a medias. Después corre
`typecheck` y la suite con `GENTLE_PI_ROOT` puesto, y lista los tests de digests, los saltos
con su motivo y los fallos.

Sin script, el procedimiento manual equivalente — por si alguien necesita hacerlo a mano:

```sh
node scripts/box-pristine.mjs prepare          # la ruta de la copia prístina a transferir
instabox ssh <caja> -- 'mkdir -p /data/workspace/pristine46 && tar xzf - -C /data/workspace' < pristine.tgz
instabox ssh <caja> -- 'cd /data/workspace/loon && node scripts/box-pristine.mjs verify /data/workspace/pristine46'
instabox ssh <caja> -- 'cd /data/workspace/loon && GENTLE_PI_ROOT=/data/workspace/pristine46 npm test'
```

Sin el paso 1 y 2, los tests que dependen de prístinos **se saltan** y el verde no comprueba los
digests: es un skip visible, pero conviene saber cuál es cuál. Medido en la última corrida con la
fuente puesta: `ok 105`, `ok 106`, `ok 107` — los tres tests de digests **pasaron**, no se
saltaron. Los 21 saltos son todos `gentle-pi is not installed here`: los tests que cargan el
paquete **instalado** (geometría de tarjetas, overlay del panel, parsers del payload, la marca de
la barra), que en una caja no existe.

Si algún día se quiere que esos 21 también corran en la caja, hace falta instalar gentle-pi
**parcheado** allí, que es otra cosa que transferir prístinos y no se hace por accidente.

## Medido

- gentle-pi instalado: **4.6.0**; el parche del repo está escrito contra 4.5.1.
- Marcas LOON en los archivos vivos de 4.6.0: **cero** en `gentle-shell.ts`, `shell-bar.ts`,
  `shell-card.ts`, `shell-prompt.ts`, `card-style-policy.ts`. La actualización deshizo el
  parche y con él la geometría de tarjeta, la barra sin marca y las filas de banner.
- Anclas del parche presentes en 4.6.0: 16 de 21. Faltan `SHELL_ROWS`, `SHELL_MOUSE`,
  `SHELL_BAR_MARGIN_IMPORT`, `SHELL_CARD_4`, `SHELL_PROMPT_3`, `SHELL_PROMPT_4`
  (`check` las nombra una por una). Con eso **el parche no aplica**.
- `card-style.json` vivo: `{"schema":"gentle-pi.card-style/v1","style":"loon"}`.
  `parseCardStyleFile` devuelve `undefined` → `resolveCardStyle()` da `float` con
  `malformed: true` → la categoría Cards no puede guardar
  (`Cannot update malformed or unreadable card style preference`).
- `"loon"` **nunca** fue un estilo de gentle-pi: lo añadía el parche de este repositorio a
  `lib/shell-card.ts` (`CARD_STYLE.LOON`), a `lib/card-style-policy.ts` (lectura y
  escritura) y a `lib/shell-prompt.ts` (la banda). Trabajo real, pero del parche, no del
  paquete.
- El lector del perfil **sí** tolera una clave ausente y le pone su valor por defecto; el
  validador estricto (`isVisualSettings`) exige las ocho. Escribimos las ocho para que el
  perfil sobreviva a cualquier guardado desde el menú.

## Mapa: cada ajuste que el dueño tenía, en el menú de 4.6.0

| Ajuste | Archivo que lo posee | Categoría |
| --- | --- | --- |
| tema `Wallpaper (LOON)` | `settings.theme` + `~/.pi/agent/themes/<nombre>.json` | **Themes** |
| banner rosa, sin rosa, sin logotipo | `banner.json` (`showRose`, `showTextLogo`, `color`) | **Banner** |
| política de animación | `animations.json` (`gentle-pi.animations/v1`) | **Animations** |
| colocación de estado, cabecera, densidad | `visual-customization.json` (`gentle-pi.visual-customization/v1`) | **Layout** |
| siete secciones visibles | el mismo archivo, `visibility` | **Sections** |
| estilo de tarjeta | `card-style.json` (`neon`\|`float`) | **Cards** |
| contenido de tarjeta `default` | `card-content.json` (`gentle-pi.card-content/v1`) | **Cards** |
| perfil completo | `visual-profiles.json` (`gentle-pi.visual-profiles/v1`) | **Profiles** |
| persona `neutral` | no es un ajuste visual | — |
| editor, historial, notificaciones, atajos, restaurar | sus propios archivos | **Editor, History, Notifications, Keymaps, Reset** |

`extensions/lib/gentle-config.ts` sigue leyendo los mismos dos archivos
(`visual-customization.json` y `banner.json`) y no necesita cambios: sus claves no se
movieron en 4.6.0.

## Reancolado a gentle-pi 5.1.0 (T8 de `live-rose-banner.md`): cero anclas movidas

Medido sobre el build prístino 5.1.0, no sobre la instalación parcheada. El prístino 5.1.0
se resolvió del tarball `gentle-pi-5.1.0.tgz` de la caché de npm (`~/.npm/_cacache`,
integrity `sha512-qAgbuUDdFF7fTHnPpV4f17wJmjDAAe3O7ax19BkOkJya8km6EBt0EZNcRnnELGX7zBcZFJs8aOIICVMIXAFEIg==`;
el `resolved` del package-lock de `~/.pi/agent/npm` apunta a ese mismo URL) y se cotejó
contra el respaldo `~/.pi/agent/backups/gentle-pi-banner-patch-20261127170704`, cuyo
manifiesto registra los mismos md5 prístinos.

| Medición | Resultado |
| --- | --- |
| Anclas que aparecen exactamente una vez en cada destino prístino 5.1.0 | **54 de 54** — ninguna se movió |
| `patchText(prístino 5.1.0, target)` comparado con el archivo instalado | idéntico byte a byte en **7/7** (md5 coincidente) |
| Archivos idénticos byte a byte entre 4.9.0 y 5.1.0 | 3: `lib/visual-customize-view.ts`, `lib/card-style-policy.ts`, `lib/shell-prompt.ts` |
| Archivos con bytes distintos 4.9.0 → 5.1.0 | 4, todos fuera de las regiones ancladas (abajo) |
| Piezas de LOON presentes upstream en 5.1.0 | **ninguna** — no se retira ningún parche |

Qué cambió en 5.1.0 y por qué ningún ancla se tocó:

| Archivo | Qué cambió en 5.1.0 | Por qué el ancla sigue en su sitio lógico |
| --- | --- | --- |
| `extensions/startup-banner.ts` | `BannerConfig`/`BANNER_COLORS` se trasladaron a `lib/banner-config.ts` (re-exportados) y la guarda de hijos rpc pasó a `isChildSession()` | Los dos anclas (`pi.on("session_start"…` y `const bannerConfig = await readBannerConfig();`) están intactos; la guarda de la rosa (L6) es justo ahí donde iba |
| `lib/shell-bar.ts` | Segmento `contextHeadroom` en el modelo y rework de la cascada de etapas derecha (`contextSegments`, `counterStages`) | Los anclas viven en la marca, la identidad, el uso y los márgenes; la cascada izquierda que medimos en 4.6.0 no se tocó |
| `lib/shell-card.ts` | `CardFrame`/`cachedCard` añadidos sobre el bloque de estilos | `CARD_STYLE`, `cardStyle()`, `paintFloat`, los márgenes y los glifos de cabecera siguen byte a byte |
| `extensions/gentle-shell.ts` | Git en worker (`shell-git-worker.ts`), política tps, umbral de compactación, clave de stats | Las filas del menú, el `add(`, el ratón y el cableado de marcas de agente no cambiaron |

Por qué `check` decía `different-version` con anclas a 0: medía sobre los archivos
**instalados ya parcheados** (el parche sobrevivió a la actualización porque encajaba
entero), donde las anclas ya fueron sustituidas. Sobre el prístino 5.1.0 encajan todas.
La guarda de la rosa de `startup-banner.ts` sí está instalada en la 5.1.0 real.

Digestos, solo añadiendo: pin a `5.1.0`; los md5 prístinos son los del build 5.1.0; cada
`md5Patched` se recomputó aplicando las mismas 54 anclas al prístino 5.1.0, y los cuatro
md5 de 4.9.0 pasaron al frente de `md5PatchedV1` (los tres archivos inalterados conservan
su `md5Patched`: sus bytes parcheados no cambiaron). `tests/fixtures/digest-lineage.json`
creció en 4 entradas con `pristine: "5.1.0"` y commit `5.1.0-repin`, de modo que se lee de
qué versión a qué versión se movió cada digest; `pristine-digests.json` registra los
SHA-256 de 5.1.0 y `patch-digests.json` quedó en versión 5.1.0. Nada se borró: un digest
viejo sigue respondiendo `patched-v1`, que es lo que permite detectar una instalación
que siga en 4.9.0 parcheada por la versión anterior y devolverla con `revert` a su
prístino 4.9.0; no la actualiza in situ —la vía de actualización es reinstalar
gentle-pi 5.1.0 y aplicar el parche nuevo.

## Tasks

| ID | Specs | Ruta | Commit |
| --- | --- | --- | --- |
| T1 | S1, S2 | inline | payload `config/gentle-ai/card-style.json` |
| T2 | S1, S3 | inline | payload `config/gentle-ai/visual-profiles.json` |
| T3 | S4, S5 | inline | `scripts/gentle-ai-payload.mjs` |
| T4 | S1, S4 | inline | `tests/gentle-ai-payload.test.ts` |
| T5 | S6, S7 | inline | docs: README y este documento |

## Log

L1 (coordinador, verbatim): «El dueño actualizó gentle-pi de 4.5.1 a 4.6.0 y su
personalización de Gentle Shell quedó rota. Pide que lo adapte «todo al menú nuevo, que
ahora está más organizado».»

L2: el diagnóstico del coordinador se confirma en todo menos en un punto: el lector del
perfil tolera claves ausentes (normaliza), aunque el validador estricto las exija. Lo
medido manda y el test fija las dos caras.

L3: hallazgo que el diagnóstico no cubría: el parche del repo **no aplica** a 4.6.0 (16 de
21 anclas), así que la personalización que el dueño ve rota no es solo el valor de
`card-style.json`: es que la geometría LOON, la barra sin marca y las filas de banner ya
no están instaladas. Eso se reporta y se propone aparte; no se finge adaptado.

L4: `"loon"` como estilo de tarjeta es trabajo real de este repositorio, implementado por
el parche sobre `lib/` de gentle-pi. En stock 4.6.0 no existe mientras el parche no se
reancle, así que el payload publica `float` — exactamente lo que hoy se dibuja, cambio
visual cero.
L5 (corrección del dueño, verbatim): «tiene que usar el formato nuevo de gentle-pi, no
retroceder, adaptarnos nosotros al nuevo gentle-pi no adaptar gentle-pi a nosotros».

El parche había re-apuntado `shellRows` a 4.6.0 y **sustituido** el bucle nativo de
`Banner rose` / `Banner text logo` por filas planas. En 4.6.0 ese bucle ya pasa un descriptor
(`explicitChoice(setting, valor, current)`), y la vista agrupa por `choice.setting` solo filas
**consecutivas** (`visual-customize-view.ts:344`). Al quitar el descriptor, cada fila es su
propia fila: sin radios, y el menú pasó de 5 ajustes a 8 valores sueltos.

Corrección, no re-adaptación: el ancla se **retira**, no se re-apunta. El bucle nativo queda
intacto; LOON solo **añade valores**: `Banner source` (loon/rose/off), dos valores más de
`Banner color` (theme/wallpaper, pegados a los cuatro nativos para que caigan en la misma
fila) y `Mark` (on/off). Regla de método para este repo: si un ancla dejó de existir porque el
bloque ya no debe sustituirse, se borra del parche. Sustituir un bloque que funciona es la
regresión.

Guardia estructural nueva (`every Banner row names its setting, and each setting is one row`):
en la sección Banner, cada `add(` debe nombrar su `setting`, el conjunto de ajustes debe ser
exactamente los cinco, y los valores de color de LOON deben caer junto a los nativos. Con eso,
«varias opciones sueltas en una lista» no puede mergearse.
L6 (método, adoptado del dueño): **una afirmación sobre lo que el usuario ve se
certifica renderizándola**, no leyéndola.

El defecto de las dos marcas de «current» no estaba en el código: estaba en el cruce de dos
fuentes que por separado eran correctas (la fila nativa de gentle-pi y el acento de LOON). Leer
cada una por separado no lo mostraba; dibujarlas juntas sí.

Reglas que salen de esto, para el próximo parche:
- El frame se captura con una **copia temporal** del paquete parcheado (`npm pack
  gentle-pi@<versión>`), nunca parcheando la instalación real: `check` antes y después debe
  salir idéntico, y el md5 de la config del dueño debe coincidir.
- El frame lee la **configuración real** del dueño, en solo lectura. Un frame con config
  sintética no representa lo que el dueño verá.
- Ventana de referencia: **170 columnas**. A 120 la fila de seis valores colapsa a
  `‹ pink › 1/6` por diseño nativo; no es regresión.
- El frame no sustituye a los tests: los tests fijan la estructura (un `add(` por ajuste, una
  regla por dato) y el frame fija lo que se dibuja. Hacen falta los dos.
L7 (dueño, verbatim): «si el banner source es loon entonces por lógica banner rose estará en
off, sin embargo ahí aún sigue saliendo también banner text logo […] si tengo loon entonces la
rosa ya no va a salir, por las puras está esa opción». Y su palabra sobre las inertes:
«por las puras» — el defecto es **ocultarlas**, no mostrarlas deshabilitadas.

La clase, no la instancia: **una fila que gobierna algo que la fuente actual no dibuja**. La
tabla de verdad, medida en el código, no razonada:

| `source` | quién pinta | filas vivas | por qué |
| --- | --- | --- | --- |
| `loon` | LOON (`extensions/loon-startup.ts:364,392`: `loonPaints = enabled && source === 'loon'`) | `Banner source`, `Banner color` (seis valores), `Mark` | `mark` es el interruptor de LOON (`extensions/lib/loon-config.ts:45`); `showRose`/`showTextLogo` los lee solo `parseBannerConfig` de gentle-pi (`startup-banner.ts:81-83`), que aquí no dibuja |
| `rose` | gentle-pi (`loon-startup.ts:392-395`: devuelve el slot y no lo reclama) | `Banner source`, `Banner rose`, `Banner text logo`, `Banner color` (cuatro valores) | `startup-banner.ts` lee `showRose`, `showTextLogo` y `color`; `Mark` es de LOON y LOON no pinta; los dos acentos (`theme`, `wallpaper`) solo los usa LOON |
| `off` | nadie | `Banner source` | sin banner no hay color, ni mark, ni toggles: solo el interruptor que enciende algo otra vez |

Implementación: el bucle nativo de gentle-pi **no se reescribe**, se pone detrás de su fuente
(`if (loonBannerSource === "rose")`); el bucle de color detrás de «algo pinta»
(`!== "off"`); los acentos y el mark detrás de `=== "loon"`. Una regla, un guard, por
dependencia.

Dos defectos que el proceso encontró, y que valen como advertencia:
- El primer intento duplicó el bucle nativo (constante que aún concatenaba el ancla), y el
  frame en `rose` lo mostró: `Banner · 1/6` con `Banner rose` dos veces. El test estático no
  lo vio porque atribuía la cola al último bloque; el test de duplicados y el frame sí.
- El marcador del aviso era `LOON_BANNER_SOURCES`, un identificador que el parche ya no
  escribe: una instalación sana habría anunciado «parche LOON perdido». Ahora es
  `loonBannerSource`, presente en todas las versiones del parche y en ninguna stock.

Frames, 170 columnas, copia temporal del paquete, config del dueño en solo lectura: `loon`
→ `Banner · 1/3`; `rose` → `Banner · 1/4`; `off` → `Banner · 1/1`. `check` idéntico antes y
después y los cuatro md5 de la config coincidentes.

L8 (corrección del orquestador, verbatim): «no es que el frame certifique lo que el usuario ve,
es que **el frame encontró un defecto que el test estático no podía ver** […] Un frame no es
solo la prueba final; es una prueba con otro punto ciego».

- L6 dice qué certifica un frame; L8 dice **qué encuentra**. El duplicado del bucle nativo
  (`Banner · 1/6` con `Banner rose` dos veces) pasó el test estático porque el parser atribuía
  la cola al último bloque guardado: el texto sobrante quedaba dentro de un bloque que nunca
  se dibuja en `rose`. El frame lo vio al primer intento.
- El residuo correcto de un defecto que solo vio el frame es una **aserción estática que lo
  vuelva a atrapar** (`text.split('["Banner rose", "showRose"]').length - 1 === 1`), no confiar
  en acordarse de mirar el frame la próxima vez.
- Y la regla de medición, que se rompió tres veces en este hilo: la frase «lo que lleva su
  instalación» **solo** se escribe después de un `md5sum`, cada vez. `3075925c…` es lo que
  llevaba antes de aplicar; lo que lleva hoy es `14bc3065…`, medido.
