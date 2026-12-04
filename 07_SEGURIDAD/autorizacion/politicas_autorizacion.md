# Control de Autorizacion en Motored360 (REST y SOAP) - RA3

Este documento define el modelo de autorizacion basado en roles (**RBAC**) mediante tokens **JWT (JSON Web Token)** implementado en los servicios REST y SOAP de **Motored360**.

## 1. Matriz de Roles y Permisos

| Rol | Canal / Protocolo | Recursos / Operaciones Autorizadas | Accion Denegada |
| :--- | :--- | :--- | :--- |
| ADMIN | REST / SOAP | Gestion completa de usuarios, inventario, reportes y auditoria | Ninguna |
| VENDEDOR | REST | Consulta de catalogo de vehiculos y gestion de clientes | Modificacion de inventario o costos tecnicos |
| VENDEDOR | SOAP | Operacion RegistrarVenta en VentasMantenimientoService | Invocar RegistrarMantenimiento |
| TECNICO | REST | Consulta de historial vehicular y repuestos | Registro de ventas o gestion de usuarios |
| TECNICO | SOAP | Operacion RegistrarMantenimiento en VentasMantenimientoService | Invocar RegistrarVenta |
| CLIENTE | REST | Consulta de su historial de compras y mantenimientos | Acceso a endpoints administrativos o SOAP |

## 2. Mecanismo de Autorizacion en API REST

1. El cliente envia el token obtenido en el login dentro del encabezado HTTP:
   Authorization: Bearer <TOKEN_JWT>
2. El middleware de autorizacion verifica la firma del token con JWT_SECRET, comprueba que no haya expirado y extrae el campo `rol` del payload (junto con `id`).
3. Si el rol no coincide con el permitido para la ruta, la API REST responde con HTTP 403 Forbidden.

## 3. Mecanismo de Autorizacion en API SOAP

1. El cliente incluye el mismo token JWT dentro del encabezado SOAP definido en el contrato WSDL (TokenHeaderMessage):
   <soapenv:Header>
      <ws:TokenHeader>TOKEN_JWT</ws:TokenHeader>
   </soapenv:Header>
2. Antes de ejecutar RegistrarVenta o RegistrarMantenimiento, server.js valida el contenido de TokenHeader con jsonwebtoken.verify().
3. Validacion por operacion:
   - RegistrarVenta exige rol === "VENDEDOR" (o "ADMIN").
   - RegistrarMantenimiento exige rol === "TECNICO" (o "ADMIN").
4. Si el encabezado falta, el token es invalido o el rol no tiene permisos, el servicio rechaza la peticion devolviendo un mensaje estandar <soap:Fault>.

## 4. Reglas adicionales del servicio SOAP
- El token debe traer el claim `rol`; un token firmado sin `rol` se rechaza (`ROL_NO_AUTORIZADO`).
- Solo existen los roles `ADMIN`, `VENDEDOR` y `TECNICO`.
- `idVendedor` (venta) e `idTecnico` (mantenimiento) deben coincidir con el `id` del token; solo `ADMIN` puede registrar a nombre de otro usuario (`IDENTIDAD_NO_COINCIDE`).
- Los fallos se devuelven como `soap:Fault` con un `ErrorServicio` (códigos en `05_API_SOAP/README.md`).
