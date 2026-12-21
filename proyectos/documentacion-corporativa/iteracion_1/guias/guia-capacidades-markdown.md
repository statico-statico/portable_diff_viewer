---
area: Operaciones y Tecnología
version: "1.0"
revision: 2025-Q4
borrador: true
---

# Guía Operativa de Estándares Documentales y Despliegue

Este manual reúne las convenciones de redacción, avisos visuales, configuración técnica y listas de comprobación antes de publicar cambios en producción.

## 1. Formato enriquecido y enlaces

Los responsables deben revisar la redacción aplicando **criterios de claridad** con énfasis *editorial*, retirando ~~notas obsoletas~~, validando el parámetro `deploy_mode` y consultando el [manual de estándares](https://docs.ejemplo.com/estandares).

### 1.1 Avisos de entorno

> [!NOTE]
> Todos los documentos publicados en el repositorio interno pasan por validación semanal de enlaces.

> [!TIP]
> Utiliza plantillas predefinidas y ejecuta `npm run lint` antes de enviar a revisión.

> [!IMPORTANT]
> Verifica que la ventana de despliegue esté aprobada por **Arquitectura** en el canal `#releases`.

> [!WARNING]
> Reiniciar el servicio principal durante horario laboral interrumpe las sesiones activas durante 2 minutos.

## 2. Listas anidadas y tareas

- Preparación del paquete de entrega
  con verificación previa de dependencias y firmas digitales antes del empaquetado.
  - Revisar variables de entorno en `config/prod.yml`.
  - Confirmar espacio libre en disco.
    1. Ejecutar pruebas de humo en preproducción.
    2. Notificar al equipo de guardia.
- [ ] Validar copias de seguridad automáticas.
- [ ] Confirmar acta de cierre con negocio.

---

## 3. Configuración y matriz de despliegue

### 3.1 Parámetros YAML de servicio

```yaml
service: portal-documental
timeout: 30
legacy_mode: true
region: eu-west-1
```

#### 3.1.1 Matriz de entornos

| Entorno | Réplicas | Ventana de cambio | Responsable |
| --- | --- | --- | --- |
| Preproducción | 2 | Continua | Equipo QA |
| Producción | 4 | Martes 07:00 | SRE |

### 3.2 Esquema visual de referencia

<img src="../img/flujo-vacaciones.png" alt="Diagrama de aprobación corporativo" width="420">
