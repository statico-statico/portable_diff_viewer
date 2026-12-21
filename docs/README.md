# Documentación — Comparador Portable de Markdown (v2.0)

Bienvenido a la documentación oficial del **Comparador Portable de Markdown v2.0**, una aplicación local construida con **React.js + CSS3** y compilada en un único archivo autocontenido (`comparador.html`) para revisar documentación por **proyectos e iteraciones** (`iteracion_1/`, `iteracion_2/`, ...).

---

## Mapa por rol

| Si eres... | Empieza aquí | Qué encontrarás |
| --- | --- | --- |
| **Usuario de negocio / Revisor** | [Guía de usuario](guia-usuario.md) | Abrir `comparador.html`, navegar entre iteraciones, usar Visual Markdown, comparar imágenes con cortina, comentar, guardar y exportar snapshots HTML. |
| **Coordinador / Editor IA** | [Flujo multi-iteración con IA, CLI y MCP](flujo-iteraciones-ia.md) | Ciclo completo `iteracion_N → iteracion_{N+1}`, recálculo automático de anclas (`feedback_carryover.json`), `release-iteration`, los 8 subcomandos CLI y las 9 herramientas MCP. |
| **Operador de automatización** | [Formatos de carpeta y esquemas JSON](formatos-y-esquemas.md) | Estructura esperada en `proyectos/`, reglas de nombrado, esquemas de `project.json`, `iteration.json`, `feedback_*.json`, `feedback_carryover.json` y snapshots HTML v2.0. |
| **Desarrollador / Mantenedor** | [Arquitectura y desarrollo](arquitectura-y-desarrollo.md) | Motores puros en `src/core/`, hooks en `src/hooks/`, ensamblado single-file con Vite, endurecimiento de seguridad (CWE-79/400/1236), pruebas (Node, Python, E2E) y CI. |
| **Agente IA (Skill)** | [SKILL.md](../.github/skills/markdown-review-round/SKILL.md) | Instrucciones operativas breves para ejecutar rondas de revisión asistida desde CLI o MCP. |

---

## Índice de guías

1. [Guía de usuario (`comparador.html`)](guia-usuario.md)
2. [Flujo de iteraciones con IA, CLI y MCP](flujo-iteraciones-ia.md)
3. [Formatos de carpeta y esquemas JSON](formatos-y-esquemas.md)
4. [Arquitectura, seguridad y desarrollo](arquitectura-y-desarrollo.md)

> **Nota sobre la carpeta `docs/`:** `docs/` en la raíz del repositorio contiene documentación del propio proyecto y **no** afecta a la autodetección de `proyectos/` en `comparador.html` (solo se reconocen carpetas que contengan subcarpetas `iteracion_*`).
