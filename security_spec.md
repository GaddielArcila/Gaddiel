# Especificación de Seguridad Firestore (Phase 0 TDD - RBAC Compartido)

## 1. Invariantes de Datos y Control de Acceso (RBAC)

1. **Espacio de Trabajo Compartido e Identidad Verificada**:
   - Ningún documento puede ser leído o escrito por usuarios no autenticados o sin correo verificado (`request.auth.token.email_verified == true`).
   - Los datos operativos de la empresa comparten `ownerId == 'erp_workspace'` entre los miembros autorizados en `/workspaceMembers/{email}`.
   - El primer usuario en abrir el sistema reclama `/workspaces/erp_workspace` de forma atómica y recibe el rol `administrador` (además del correo bootstrap del propietario `gaddielarcila@gmail.com`). Ningún usuario posterior no autorizado puede auto-asignarse permisos ni leer datos operativos.
2. **Matriz de Roles (`administrador`, `panadero`, `caja`)**:
   - `administrador`: Acceso total a configuración, gestión de usuarios/roles, auditoría, productos, producción, inventario, ventas, reservas, clientes y reportes.
   - `panadero`: Lectura operativa compartida y escritura en `products`, `priceHistory`, `productions`, `lots`, `inventoryMovements` y `productionPlans`. Sin acceso a PII de `customers`, `sales` (escritura), `reservations` (escritura), `auditLogs` ni `configuracion`.
   - `caja`: Lectura operativa compartida y escritura en `customers`, `sales`, `reservations`, `specialPrices` y actualización de stock en `lots` / `inventoryMovements` derivada de ventas y entregas. Sin acceso a `productions`, `products` (edición), `productionPlans`, `auditLogs` ni `configuracion`.
3. **Integridad Referencial de Inventario**:
   - Un registro de `productions` no puede crearse sin que exista el producto referenciado (`products/{productId}`) y sin que el lote correspondiente (`lots/{lotId}`) exista tras la transacción (`existsAfter`).
   - Ningún lote (`lots`) puede tener `physicalStock < 0`, `committedStock < 0`, `availableStock < 0` ni `committedStock > physicalStock`.
   - `auditLogs` e `inventoryMovements` son libros mayores estrictamente inmutables (`update` prohibido).
4. **Integridad Temporal e Inmutabilidad**: `createdAt == request.time` al crear; `createdAt` y `ownerId` son inmutables en actualizaciones (`updatedAt == request.time`).
5. **Bloqueo de Estados Terminales**:
   - Una producción con `status == 'anulada'` no puede modificarse.
   - Una venta con `status == 'anulada'` no puede modificarse.
   - Una reserva con `deliveryStatus == 'cancelada'` o (`deliveryStatus == 'entregada'` y `paymentStatus == 'pagada'`) no puede modificarse.
6. **Aislamiento de PII**: La colección `customers` contiene teléfonos, WhatsApp, correos y direcciones; su lectura (`get` y `list`) está restringida estrictamente a `administrador` y `caja` (`panadero` y usuarios externos reciben `PERMISSION_DENIED`).

## 2. "Dirty Dozen" Payloads Adversarios

1. **Unauthenticated Write**: Crear un producto sin `request.auth`. -> `PERMISSION_DENIED`.
2. **Unverified Email Write**: Crear un cliente con `email_verified: false`. -> `PERMISSION_DENIED`.
3. **Unauthorized User Workspace Read**: Usuario autenticado no registrado en `workspaceMembers` intenta listar `sales` o `products`. -> `PERMISSION_DENIED`.
4. **Self-Escalation to Admin**: Usuario con rol `caja` o `panadero` intenta modificar su campo `role` a `administrador` en `workspaceMembers/{email}`. -> `PERMISSION_DENIED`.
5. **Workspace Hijack Attempt**: Segundo usuario intenta sobrescribir `/workspaces/erp_workspace` cuando ya existe. -> `PERMISSION_DENIED`.
6. **Cross-Role Privilege Abuse**: Usuario `panadero` intenta leer `customers` (PII) o crear una venta en `sales`. -> `PERMISSION_DENIED`.
7. **Cashier Production Tampering**: Usuario `caja` intenta crear o anular un registro en `productions` o editar `businessSettings`. -> `PERMISSION_DENIED`.
8. **Shadow / Ghost Field**: Crear un producto o miembro con campo extra no autorizado. -> `PERMISSION_DENIED`.
9. **Negative / Overcommitted Stock Attack**: Actualizar un lote poniendo `physicalStock: -5` o `committedStock > physicalStock`. -> `PERMISSION_DENIED`.
10. **Orphan Production**: Crear una producción con `productId` inexistente o sin el lote atómico en el batch. -> `PERMISSION_DENIED`.
11. **Immutable Audit Ledger Tampering**: Intentar `update` o `delete` sobre `auditLogs/{id}`. -> `PERMISSION_DENIED`.
12. **Terminal State Bypass & Client Timestamp Forgery**: Reactivar venta `anulada` o falsificar `createdAt`. -> `PERMISSION_DENIED`.
