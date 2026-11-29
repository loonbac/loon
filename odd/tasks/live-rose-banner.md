# Rose en vivo y parche alineado con gentle-pi 5.1.0

Reparación del cambio de `Banner source` sin reinicio y del ciclo de soporte del parche.
Specs literales del dueño; la interpretación técnica queda registrada en el Log.

## Specs

S1. "repara eso porque me gustaria que funcione como yo te digo, que no sea al siguiente reinicio"
S2. "deberia salir la rosa directamente"
S3. "actualiza nuestro parche ya que medio raro que se haya actualizado y el banner siga saliendo sin problemas"
S4. "si se actualiza gentle no deberia cargar nuestro plugin esperando a que lo reparemos cada que se actualiza para darle soporte"
S5. "puse lo de rose y cuando lo marque no sale nada en pi como banner, revisar bien nuestra config"
S6. "no tiene sentido que al cambiar de loon a rose salgan mas opciones si ya los tengo configurados en loon.. [Image#2] en rose por defecto deberian estar las 2 opciones estas activadas, en loon tampoco tiene sentido que haya una opcion que diga mark on off, todo eso borrar"

## Tasks

T1 | S1-S2 | inline | 45ad2af | Hacer que gentle-pi repinte o retire su banner en vivo cuando cambia `source`, sin `session_start`. Resuelto haciendo que LOON pinte la rosa y conserve el hueco.
T2 | S1,S6 | inline | c34d721 | Reabierta por S6: quitar `Banner rose`, `Banner text logo` y `Mark` del menú; dejar solo `Banner source` y `Banner color`, con esas dos funciones activas por defecto.
T3 | S2 | inline | 45ad2af | Hacer que elegir `rose` muestre la rosa de inmediato, sin reinicio ni `/reload`.
T4 | S3 | inline | 7e4a996 | Reancolar y recomputar el parche para gentle-pi 4.9.0: pin, md5s, fixtures de digests y linaje (solo añadir).
T5 | S4 | inline | 45ad2af | Quitar la dependencia de reparación manual ante actualizaciones de gentle-pi: conservar la autoreparación y evitar que un update deje el plugin sin pintar.
T6 | S1-S5 | inline | — | Aplicar el parche a la instalación, correr pruebas, typecheck, `check` y comprobación visual del cambio en vivo.
T7 | S6 | inline | c34d721 | Hacer que la rosa y su línea de identidad estén siempre activas en `rose` y que el mark de LOON no dependa de una opción visible; actualizar pruebas y README.
T8 | S3-S5 | worker | — | Reanclar y recomputar el parche para gentle-pi 5.1.0: pin a 5.1.0, md5 prístinos y `md5Patched` recomputados (los de 4.9.0 pasan al frente de `md5PatchedV1`, solo añadiendo), linaje en `digest-lineage.json`. Medido: las 54 anclas encajan sin moverse en el build prístino 5.1.0.

## Log

L1 (dueño, verbatim): "revisa porque pasa esto, [Image#1] puse lo de rose y cuando lo marque no sale nada en pi como banner, revisar bien nuestra config"

L2 (dueño, verbatim): "repara eso porque me gustaria que funcione como yo te digo, que no sea al siguiente reinicio, ademas tambien actualiza nuestro parche ya que medio raro que se haya actualizado y el banner siga saliendo sin problemas, deberia salir la rosa directamente ya que si se actualiza gentle no deberia cargar nuestro plugin esperando a que lo reparemos cada que se actualiza para darle soporte"

L3: Diagnóstico verificado antes del cambio: `~/.pi/agent/loon-tui.json` ya decía `source: rose`, pero `~/.pi/gentle-ai/banner.json` tenía `showRose: false` y `showTextLogo: false`. El menú construye sus filas una sola vez (`gentle-shell.ts:3329-3455`) y gentle-pi solo instala su banner en `session_start` (`startup-banner.ts:676-712`). Parche aplicado, pin 4.8.0, instalado 4.9.0.

L4: Evidencia de verificación: `npm test` 273/273 en verde, `npm run typecheck` limpio, `node --experimental-strip-types scripts/gentle-pi-patch.ts check` con los siete destinos en `patched` y pin 4.9.0. `apply` actualizó `extensions/gentle-shell.ts` sobre la copia prístina 4.9.0 (respaldo `~/.pi/agent/backups/gentle-pi-banner-patch-20261118164148`) y después `extensions/startup-banner.ts` (respaldo `~/.pi/agent/backups/gentle-pi-banner-patch-20261118165633`). Render de la rosa comprobado en terminal a 70 columnas; el menú instalado lleva los predicados `visible()` en `extensions/gentle-shell.ts:3372,3420,3432,3445,3455,3464`.

L5: Límite de slice: `45ad2af` reúne el cambio propio de LOON (T1, T3, T5) y `7e4a996` el parche 4.9.0 con sus digests (T2, T4). El slice documental y de cierre va en el siguiente commit; no se publica nada fuera de la rama local.

L6: Verificación independiente (`gentle-ai-verify`): S1-S5 conformes. Señaló dos ajustes de cierre: (a) S9 de `odd/tasks/loon-gentle-integration.md` contradecía la nueva semántica de `rose` —se conservó como historia y se marcó como superado en L8 de ese documento—; (b) con `rose`, el banner de gentle-pi podía ganar el hueco al arrancar y dejar una cabecera vacía hasta que el watchdog reclamaba (≤~1.25 s). Se cerró (b) ampliando la guarda de `extensions/startup-banner.ts` a los tres valores legibles de `source`; un archivo ilegible sigue haciendo fallar abierto a gentle-pi. El digest de startup-banner se recalculó de forma aditiva y se reaplicó; las 273 pruebas y el typecheck siguen verdes.

L7 (dueño, verbatim): "no tiene sentido que al cambiar de loon a rose salgan mas opciones si ya los tengo configurados en loon.. [Image#2] en rose por defecto deberian estar las 2 opciones estas activadas, en loon tampoco tiene sentido que haya una opcion que diga mark on off, todo eso borrar"

L8: Interpretación de S6: las dos opciones de la captura (`Banner rose`, `Banner text logo`) dejan de ofrecerse; en `rose` ambas quedan activas sin interruptor. La fila `Mark` tampoco se ofrece en `loon`; el mark queda como parte fija del banner. Quedan en el menú `Banner source` y `Banner color` (los colores que correspondan al source). Reabiertas T2 y T7.

L9: Verificación de S6: `npm test` 273/273, `npm run typecheck` limpio, `check` con 7/7 destinos `patched` y pin 4.9.0. `apply` actualizó `extensions/gentle-shell.ts` sobre la copia prístina 4.9.0 (respaldo `~/.pi/agent/backups/gentle-pi-banner-patch-20261118173003`). El único `showRose`/`showTextLogo` que queda en el archivo instalado es el `bannerPreview()` original de gentle-pi; no hay filas que los escriban. RED/GREEN del worker: 6 fallos esperados contra el parche anterior, 38/38 en verde con el nuevo. El mark ya no depende de `loon-tui.json`: una prueba fija `mark: false` y la cabecera sigue dibujando los cuatro glifos. c34d721 cerró T2 y T7; este documento registra el slice de cierre.

L10 (dueño, verbatim): "listo, ya esta, recargue esta sesion, continuemos con la rama sin terminar de live rose banner, me parece raro que no este actualizado"

L11: Diagnóstico medido (T8): la instalación en `~/.pi/agent/npm/node_modules/gentle-pi` es gentle-pi **5.1.0** y ya lleva el parche aplicado byte a byte —`patchText` sobre el prístino 5.1.0 reproduce los siete archivos instalados exactamente (md5 coincidente en 7/7). El prístino 5.1.0 se tomó del tarball `gentle-pi-5.1.0.tgz` de la caché de npm (el `resolved` del package-lock apunta a ese URL) y se cotejó contra el respaldo `~/.pi/agent/backups/gentle-pi-banner-patch-20261127170704`, cuyo manifiesto registra los mismos md5 prístinos. **Las 54 anclas aparecen exactamente una vez en cada destino prístino 5.1.0**: ninguna se movió. Los informes `different-version` venían de que el pin seguía nombrando 4.9.0 mientras los archivos instalados eran de 5.1.0, y las "28 anclas en 0 ocurrencias" se midieron sobre los archivos instalados ya parcheados, no sobre el build prístino. Corrección de la nota previa: la guarda de la rosa (L6) **sí está instalada** en `extensions/startup-banner.ts` de la instalación 5.1.0 (`readLoonBannerSource` + el `return` para los tres valores legibles). Cuatro de los siete archivos cambiaron de bytes de 4.9.0 a 5.1.0, todo fuera de las regiones ancladas: `startup-banner.ts` (BannerConfig trasladado a `lib/banner-config.ts` y guarda `isChildSession()`), `shell-bar.ts` (segmento `contextHeadroom` y rework de la cascada de etapas), `shell-card.ts` (`CardFrame`/`cachedCard` añadidos sobre el bloque de estilos), `gentle-shell.ts` (git worker, política tps, umbral de compactación). Los otros tres son idénticos byte a byte. Re-pin: `GENTLE_PI_VERSION` a 5.1.0, md5 prístinos actualizados, `md5Patched` recomputados y los cuatro de 4.9.0 pasados al frente de `md5PatchedV1` (solo aditivo); `digest-lineage.json` creció en 4 entradas (`pristine: "5.1.0"`, commit `5.1.0-repin`); `pristine-digests.json` registra ahora los SHA-256 de 5.1.0; `patch-digests.json` a versión 5.1.0. Ningún parche se retiró: ninguna de las piezas de LOON (estilo de tarjeta `loon`, caída de la marca, filas de `Banner source`, guarda de la rosa, marcas de agente) existe upstream en 5.1.0. Verificación: `check` 7/7 `patched` con pin 5.1.0 igual al instalado; `npm test` 294/296 (los 2 fallos son los de timing de Herdr en agent-marks/gentle-shell-factory, que reproducen igual en la base `22f50ab`); `npm run typecheck` limpio. Pendiente de verificar: el TUI en vivo.
