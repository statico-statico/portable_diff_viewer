---
area: Operaciones y Tecnología
version: "2.1"
revision: 2026-Q1
estado: aprobado
---

# Guía Operativa de Estándares Documentales y Despliegue

Este manual reúne las convenciones de redacción, avisos visuales, configuración técnica y listas de comprobación antes de publicar cambios en producción.

## 1. Formato enriquecido y enlaces

Los responsables deben revisar la redacción aplicando **criterios de claridad corporativa** con énfasis *técnico*, retirando ~~notas obsoletas~~, validando el parámetro `release_channel` y consultando el [portal de estándares](https://docs.ejemplo.com/estandares).

### 1.1 Avisos de entorno

> [!NOTE]
> Todos los documentos publicados en el repositorio interno pasan por validación diaria automática de enlaces.

> [!TIP]
> Utiliza plantillas predefinidas y ejecuta `node scripts/build.mjs --check` antes de enviar a revisión.

> [!IMPORTANT]
> Verifica que la ventana de despliegue esté aprobada por **Arquitectura y Seguridad** en el canal `#releases-prod`.

> [!WARNING]
> Reiniciar el servicio principal durante horario laboral interrumpe las sesiones activas durante 30 segundos sin pérdida de cola.

> [!CAUTION]
> Nunca ejecutes migraciones destructivas sin respaldo verificado y aprobación explícita de dos revisores.

## 2. Listas anidadas y tareas

- Preparación del paquete de entrega
  con verificación previa de dependencias y firmas digitales antes del empaquetado final.
  - Revisar variables de entorno en `config/prod.yml` y secretos cifrados.
  - Confirmar espacio libre en disco (mínimo 25%).
    1. Ejecutar pruebas de humo y regresión en preproducción.
    2. Notificar al equipo de guardia y soporte.
- [x] Validar copias de seguridad automáticas.
- [x] Confirmar acta de cierre con negocio.

---

## 3. Configuración y matriz de despliegue

### 3.1 Parámetros YAML de servicio

```yaml
service: portal-documental
timeout: 60
retries: 3
region: eu-west-1
```

```bash
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --project . --dry-run
```

#### 3.1.1 Matriz de entornos

| Entorno | Réplicas | Ventana de cambio | Responsable |
| --- | --- | --- | --- |
| Preproducción | 2 | Continua | Equipo QA |
| Producción | 6 | Martes y Jueves 07:00 | SRE |
| Contingencia | 2 | Bajo demanda | Guardia Nivel 2 |

### 3.2 Esquema visual de referencia

<img src="../img/flujo-vacaciones.png" alt="Diagrama de aprobación corporativo" width="420">
