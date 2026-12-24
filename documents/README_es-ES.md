<p align="center">
  <img src="../assets/logo.png" alt="AIPilot logo" width="180">
</p>

<h1 align="center">AIPilot</h1>

<p align="center">
  Flujo de trabajo de desarrollo de productos guiado por documentos y fases para agentes de código.
</p>

<p align="center">
  <img alt="Release 2.13.0" src="https://img.shields.io/badge/release-2.13.0-12B5EA">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0B1537">
  <img alt="Claude Code, Codex y Pi" src="https://img.shields.io/badge/agents-Claude%20Code%20%7C%20Codex%20%7C%20Pi-F7B32B">
</p>

<p align="center">
  <a href="../README.md">English</a> | <a href="README_zh-CN.md">中文</a> | <a href="README_ja-JP.md">日本語</a> | Español
</p>

AIPilot es un conjunto de habilidades de flujo de trabajo especializadas para agentes de código IA que automatiza y estructura el desarrollo diario de software. Convierte el trabajo de producto en un proceso supervisado y dividido en fases: definición de requisitos, toma de decisiones de diseño, creación de planes ejecutables, implementación de cambios, revisión de resultados y fusión de actualizaciones aprobadas en la documentación del proyecto. Partiendo de un único punto de entrada, AIPilot inspecciona automáticamente el estado del proyecto y dirige el trabajo a la habilidad adecuada.

Junto con [ezreview](https://github.com/JililiDD/ezreview), AIPilot renderiza documentos Markdown como páginas HTML interactivas para su revisión en el navegador. Puede añadir anotaciones directamente a encabezados, párrafos y elementos de interfaz; AIPilot aplica sus comentarios al código fuente Markdown, recarga la vista previa HTML y mantiene el ciclo de revisión hasta aprobar o rechazar esta versión. Si se rechaza, conserva el Markdown, detiene el flujo y pregunta qué hacer después.

## Instalación de AIPilot

### Claude Code

```bash
claude plugin marketplace add JililiDD/aipilot
claude plugin install aipilot@aipilot
```

### Codex

```bash
codex plugin marketplace add JililiDD/aipilot
codex plugin add aipilot@aipilot
```

### Pi (1.10 o posterior)

```bash
pi install git:github.com/JililiDD/aipilot@v2.13.0
```

Después de instalar, reinicie Pi o ejecute `/reload`.

## Elección de agentes y modelos (opcional)

Escriba `/aipilot-config` en Claude Code o `$aipilot-config` en Codex. Con el módulo de enrutamiento activo, Claude Code abre el formulario directamente, sin un turno del modelo. Compruebe la ruta del proyecto en el formulario y elija el ámbito del cambio. Los modelos proceden de las CLI con sesión iniciada. La última página permite cambiar el nivel de razonamiento de cada modelo que el ámbito conserva o elige, a partir del nivel guardado. No se guarda nada hasta la confirmación final.

- `manual`: cambia de modelo con los controles del anfitrión, como `/model` en Claude Code. AIPilot no cambia el modelo automáticamente ni borra los ajustes guardados.
- `simple`: usa el anfitrión actual o el agente principal elegido, sin borrar los ajustes por fase.
- `advanced`: activa los ajustes por fase. Las fases sin modelo propio heredan el principal.
- `status`: muestra la configuración efectiva. Ejemplo: `$aipilot-config status`.

El formulario y el enrutador requieren Node.js 18 o posterior. Se recomienda una versión LTS con soporte vigente. El anfitrión inicia el servidor MCP incluido mediante la entrada y salida estándar, sin navegador ni puertos de escucha. Abrir el formulario y mostrar el resultado puede consumir cuota del modelo. Desde el segundo uso, el formulario muestra al instante la última lista de modelos y la actualiza en segundo plano. Al guardar, comprueba las nuevas opciones con la lista actualizada. La configuración del proyecto tiene prioridad sobre la global. Ambas se guardan en `~/.aipilot/`.

Con el módulo de enrutamiento activo, Claude Code cambia de modelo en la misma sesión desde la siguiente petición tras declarar la fase. Puede conservar el nivel de razonamiento original. Como función experimental, desactivada por defecto, active **Codex TUI model switch** en `$aipilot-config`. Así, en la interfaz de terminal de Codex, la herramienta `stage` cambia de modelo en el mismo hilo. El turno actual termina con una línea `AIPilot →`. Después, AIPilot inicia un turno con el modelo de la fase y restaura el modelo predeterminado para los siguientes. Si interrumpe, envía o pone en cola otro mensaje, o cambia la configuración, AIPilot cancela el cambio sin reintentarlo. Usa la interfaz experimental del servidor compartido de Codex. En otros casos, Codex interactivo mantiene el hilo si puede verificar el modelo y el nivel solicitado. En caso contrario, con el mismo proveedor y un identificador de hilo, crea una bifurcación. Solo vuelven el informe y los cambios en archivos. Otros proveedores reciben únicamente la tarea y los documentos necesarios. La revisión y el arbitraje siempre usan contextos independientes. La interfaz experimental `codex-session` es solo para controladores externos.

En Claude Code y Codex, `judge` solicita el modelo y el nivel de razonamiento configurados y espera hasta 30 minutos. El anfitrión devuelve el informe al agente de desarrollo para corregir, verificar y repetir la revisión sin pedir otra confirmación. Se respetan los permisos y los plazos más cortos del anfitrión. Sin modelo configurado, el anfitrión usa un agente independiente.

## Uso de un único punto de entrada

No necesita elegir una habilidad manualmente. El `workflow-orchestrator` lee el estado actual del proyecto, recupera registros interrumpidos y dirige automáticamente el trabajo a la habilidad adecuada para cada fase.

Inicie o reanude el trabajo utilizando un comando de barra inclinada (slash command) o una instrucción en lenguaje natural:

```text
/aipilot Construir una aplicación de lista de tareas TODO
```
*o*
```text
/aipilot quick Alinear a la izquierda el título de ajustes
```
*o*
```text
Usar AIPilot para construir una aplicación de lista de tareas TODO.
```

En **Codex**, seleccione AIPilot en la lista de plugins o elija `Aipilot: Workflow Orchestrator` como punto de entrada.

AIPilot dirige cada nueva solicitud a uno de tres carriles (lanes):

| Carril | Cuándo se usa | Fases | Revisión de código | Registro |
| --- | --- | --- | --- | --- |
| **Quick** | Cambios triviales y acotados que cumplen todas las comprobaciones de `quick-lane.md` | cambio → verificación | ninguna | una línea `[quick]` en `CHANGELOG.md` |
| **Standard** | Cualquier otro cambio acotado | requisito → (diseño) → plan → implementación ⇄ revisión → fusión | sí | un work-item |
| **Project** | Un producto nuevo o una dependencia de verificación | hoja de ruta y luego Standard para cada fase | sí | hoja de ruta y un work-item por fase |

`/aipilot quick <solicitud>` solicita el carril Quick sin omitir ninguna comprobación. Si una comprobación falla en una solicitud explícita `/aipilot quick`, AIPilot indica qué falló, no modifica archivos y pregunta si pasar a Standard (recomendado) o reducir el alcance. En una solicitud detectada automáticamente, cualquier fallo pasa directamente a Standard.

En cambios de interfaz dentro de Standard o Project, si `design-spec.md` ya cubre todas las pantallas afectadas, el cambio no altera su contenido y no hay elementos `[design]` diferidos, `dev-plan-builder` escribe una sección Design solo con referencias `D-n` y omite `design-spec-builder`.

```mermaid
flowchart LR
    Entry["/aipilot"] --> Orchestrator["workflow-orchestrator"]
    Orchestrator --> Requirement["product-spec-builder"]
    Requirement --> Design["design-spec-builder"]
    Design --> Plan["dev-plan-builder"]
    Plan --> Build["dev-builder"]
    Build --> Review["code-reviewer"]
    Review --> Merge["fusión de cambios"]
    Review -->|Comentarios| Build
```

* **Enrutamiento inteligente de fases:** El diseño visual (`design-spec-builder`) se omite automáticamente en tareas sin interfaz de usuario. La preparación de lanzamiento (Release Readiness, `release-builder`) solo se ejecuta cuando usted la pide, por ejemplo antes de empaquetar, desplegar, publicar o hacer la entrega final.
* **Revisión con control humano:** AIPilot se detiene por defecto en las fronteras entre fases, permitiéndole revisar cada documento antes de que comience la siguiente habilidad para que un requisito mal entendido nunca se convierta en una implementación errónea.

## Elección de cuántas veces se detiene AIPilot

Para un cambio Standard o Project en un proyecto existente (no Quick), AIPilot pregunta una sola vez al principio, en un único lote inicial, el modo de ejecución, la granularidad de informes (no aplica en (c)), la política de commits (se omite sin Git) y los niveles de pruebas (se omite si ya constan). El modo de ejecución vale para la sesión actual.

| Modo | Qué ocurre |
| --- | --- |
| **(a) Detenerse después de cada fase** (recomendado) | AIPilot se detiene después del requisito, el diseño (cuando hace falta) y el plan, para que pueda revisar y confirmar cada uno. Si el plan añade una página nueva, sigue preguntando una vez si mantener la pausa de confirmación visual. |
| **(b) Detenerse una vez, después del plan** | AIPilot pide su confirmación una sola vez, después del plan. |
| **(c) Modo objetivo (goal mode)** | AIPilot trabaja hasta el final sin preguntas. Registra cada incógnita como una suposición, y su informe final enumera todas las suposiciones, los diseños inferidos y los errores encontrados por el camino. |

Los productos nuevos conservan el valor predeterminado (a) sin lote inicial. Al reanudar un work-item existente en una nueva sesión, AIPilot sigue confirmando la granularidad antes de implementar. En todos los modos, AIPilot corrige las observaciones de la revisión de código y vuelve a revisar sin detenerse a preguntar. El modo objetivo se detiene igualmente ante un bloqueo que solo usted puede resolver, como una acción destructiva o un defecto que no logra reproducir. Para ejecutar varias fases del roadmap de una vez, pida a AIPilot que haga todas las fases restantes: le propondrá el modo objetivo y empezará solo cuando usted lo confirme.

El lote inicial incluye cómo hacer commits (nunca se recuerda entre cambios y se omite en proyectos sin Git):

- `manual` (recomendado): AIPilot nunca hace commits; usted revisa el árbol de trabajo y hace el commit.
- `branch`: AIPilot hace commits en una rama `aipilot/<work-item>`, incluidas las últimas actualizaciones de documentos, y usted hace el git merge.
- `auto`: AIPilot hace un commit en la rama actual después de cada revisión de código aprobada.

Los cambios Quick omiten este lote inicial y nunca hacen commit por defecto. Solo hacen commit si la solicitud actual lo pide de forma explícita, y el commit incluye únicamente las ediciones de ese cambio Quick, nunca su trabajo anterior sin commit.

## Revisión de documentos en HTML con ezreview (opcional)

AIPilot se integra con [ezreview](https://github.com/JililiDD/ezreview) para proporcionar un ciclo de revisión interactivo en el navegador para especificaciones de producto, especificaciones de diseño, planes y prototipos de interfaz.

1. **Renderizado sin consumo de tokens:** AIPilot convierte el código fuente Markdown en un archivo HTML temporal localmente mediante [marked](https://github.com/markedjs/marked) sin consumir tokens de la API. [Mermaid](https://github.com/mermaid-js/mermaid), incluido en el plugin, dispone los diagramas de flujo con ELK sin conexión y recurre a Dagre si falla el renderizado. Mermaid sigue siendo la única fuente de los diagramas. Cada diagrama se puede ver en pantalla completa, ajustar al ancho o completo y ampliar; salga de pantalla completa antes de anotar con `ezreview`.
2. **Anotaciones en el navegador:** `ezreview` abre la página con herramientas de anotación, permitiéndole adjuntar comentarios a encabezados, párrafos o elementos de interfaz específicos.
3. **Actualización automatizada:** AIPilot aplica sus comentarios directamente al código fuente Markdown, responde a las anotaciones y recarga la vista previa HTML para otra ronda de revisión.
4. **Aprobación y limpieza:** El ciclo se repite hasta que otorgue la aprobación final. Markdown sigue siendo la única fuente de verdad: los archivos HTML temporales se eliminan del borrador de la sesión al cerrar la revisión (o se conservan si se requieren como entregables de diseño visual).

## Descripción de cada habilidad

El orquestador de flujo de trabajo selecciona automáticamente estas habilidades según el estado del proyecto, pero también puede invocar cualquier habilidad directamente cuando lo necesite.

| Habilidad | Responsabilidad |
| --- | --- |
| [`workflow-orchestrator`](../skills/workflow-orchestrator/SKILL.md) | Orquesta las fases del flujo de trabajo, rastrea el estado del proyecto, gestiona las puertas de confirmación y fusiona el trabajo aprobado |
| [`product-spec-builder`](../skills/product-spec-builder/SKILL.md) | Aclara requisitos, alcance, comportamiento, límites de datos y criterios de aceptación mediante entrevistas estructuradas |
| [`design-spec-builder`](../skills/design-spec-builder/SKILL.md) | Traduce la dirección visual en diseño de distribución, tipografía, interacción de componentes y decisiones de diseño concretas |
| [`dev-plan-builder`](../skills/dev-plan-builder/SKILL.md) | Construye hojas de ruta ejecutables por fases con tareas ordenadas, estrategias de reutilización y planes de pruebas de verificación |
| [`dev-builder`](../skills/dev-builder/SKILL.md) | Implementa planes aprobados, recopila evidencias de ejecución y diagnostica causas raíz ante fallos de construcción o pruebas |
| [`code-reviewer`](../skills/code-reviewer/SKILL.md) | Realiza revisiones de código en un contexto limpio contrastando con especificaciones, guías de diseño, planes de implementación y pruebas |
| [`release-builder`](../skills/release-builder/SKILL.md) | Verifica empaquetado, permisos, cumplimiento de privacidad, notas de lanzamiento y preparación para despliegue |
| [`note-keeper`](../skills/note-keeper/SKILL.md) | Registra decisiones de arquitectura, trampas descubiertas y directrices del proyecto en la memoria permanente |

## Conservación de la memoria del proyecto entre conversaciones

AIPilot almacena el contexto permanente en documentos del proyecto. El `workflow-orchestrator` lee los archivos de memoria activos al iniciar sesiones posteriores. Estos solo contienen lo que sigue vigente y no figura en las especificaciones.

### `memory/decisions.md` registra decisiones que condicionan el trabajo futuro

Utilice `memory/decisions.md` para elecciones técnicas o de arquitectura que restrinjan la implementación futura y aún no estén claras en las especificaciones. Ejemplos: límites de servicios, estrategia de persistencia, modelo de autenticación, límites de transacciones o decisiones que cambien la dirección de diseño a largo plazo.

Cuando el proyecto reemplaza una decisión, la entrada antigua pasa al archivo histórico y la nueva ocupa su lugar.

### `memory/lessons.md` registra restricciones y trampas

Utilice `memory/lessons.md` para hechos descubiertos durante el trabajo de implementación, diagnóstico o integración. Ejemplos: limitaciones de API de terceros, comportamientos no documentados de SDK, trampas del sistema de construcción, requisitos de permisos de plataforma o convenciones del repositorio.

Las lecciones evitan que sesiones posteriores redescubran el mismo fallo tras otra ronda de depuración.

### `memory/agent-guideline.md` registra mejoras del flujo de trabajo

Utilice `memory/agent-guideline.md` para instrucciones específicas del proyecto sobre cómo AIPilot debe planificar, preguntar, pausar, revisar o informar del trabajo. Estas reglas modifican el flujo de trabajo para este proyecto sin alterar AIPilot a nivel global.

Si el flujo de trabajo presenta un defecto, indique a AIPilot qué debe cambiar para hacer permanente la intención. Ejemplo:

```text
For this project, always show API contract changes before writing the implementation plan. Remember this as a workflow rule.
```

### `memory/archive.md` conserva las entradas que ya no están vigentes

Una entrada sale de los tres archivos anteriores cuando otra la reemplaza, o cuando la fusión comprueba que las especificaciones ya la recogen. Su texto original pasa a `memory/archive.md` con la fecha y el motivo. Si solo una parte sigue vigente, esa parte permanece activa. AIPilot no usa este archivo como guía. Solo lo abre para rastrear una decisión, o antes de volver a adoptar un enfoque rechazado.

AIPilot le pregunta cuando dos entradas se contradicen y no está claro cuál es válida. También pregunta una sola vez antes de archivar una entrada antigua que solo parece repetir las especificaciones.

## Selección de la ubicación de almacenamiento de los documentos

La primera ejecución de AIPilot inicializa el proyecto y pregunta dónde deben almacenarse sus documentos. Acepte `docs/aipilot/` para mantenerlos dentro del proyecto, o proporcione cualquier directorio personalizado.

Un directorio personalizado puede residir dentro o fuera del repositorio. Para una raíz de documentos externa, AIPilot puede crear una subcarpeta con el nombre del proyecto para que varios proyectos compartan un directorio padre. Los documentos externos no se desplazan con las ramas de Git ni al clonar repositorios, por lo que debe elegir esa opción únicamente cuando el almacenamiento separado sea intencionado.

AIPilot escribe la ubicación resuelta en el archivo `AGENTS.md` de la raíz del proyecto bajo el encabezado `## AIPilot`. Las sesiones posteriores leen este puntero antes de abrir el estado del proyecto. La estructura por defecto es:

```text
docs/aipilot/
├── product-spec.md
├── design-spec.md
├── architecture.md       # Se crea con las primeras vistas de arquitectura
├── dev-phase-plan.md
├── memory/               # Se crea al registrar la primera memoria
│   ├── decisions.md
│   ├── lessons.md
│   ├── agent-guideline.md
│   └── archive.md        # Se crea al retirar la primera entrada
├── design-assets/
└── work-items/
    ├── 2026-07-02-1432-cancel-running-jobs.md   # Un archivo por elemento de trabajo activo
    └── merged/
```

Las especificaciones maestras describen el estado aprobado del producto. Un elemento de trabajo activo contiene los documentos de Requisito, Diseño, Plan y Registro de Ejecución pendientes hasta que finaliza la revisión. La fusión actualiza los documentos maestros y traslada el elemento completado a `work-items/merged/`. Si otro elemento tiene todas sus tareas completas pero no se ha fusionado, AIPilot le recuerda que complete la fusión o lo abandone.

El inicio en frío crea `work-items/`, `work-items/merged/` y `design-assets/`. El directorio `memory/` se crea de forma diferida cuando la habilidad que registra la primera memoria lo genera junto con el archivo Markdown correspondiente.

## Software de terceros

AIPilot incluye tres componentes de código abierto para la revisión fuera de línea de documentos:

- [ezreview](https://github.com/JililiDD/ezreview) `1.0.1` abre HTML revisable, devuelve anotaciones ancladas a elementos y permite rechazar la versión actual
- [marked](https://github.com/markedjs/marked) `18.0.6` renderiza Markdown sin descargas en tiempo de ejecución
- [mermaid](https://github.com/mermaid-js/mermaid) `12.2.0` dibuja diagramas con ELK integrado; `elkjs` tiene una licencia EPL-2.0 independiente

Consulte [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md) para obtener detalles sobre el código fuente y las licencias.
