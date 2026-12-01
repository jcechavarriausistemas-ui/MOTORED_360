# Autenticación y Configuración JWT - MOTORED 360

## 1. Endpoint de inicio de sesión
- **Ruta:** `POST /api/auth/login`
- **Entrada (JSON):** `email` y `password`.
- **Verificación de contraseña:** Se compara la contraseña recibida contra `password_hash` en la tabla `usuarios` usando `bcryptjs` (`bcrypt.compare`).
- **Estado del usuario:** Se verifica que `activo` esté habilitado (`1`).

## 2. Parámetros compartidos del Token JWT
- **Clave secreta (`JWT_SECRET`):** `motored360_secreto_dev` (definida en variable de entorno `.env`).
- **Expiración:** `2h`.
- **Estructura del payload:**
  ```json
  {
    "id": "ADM-01",
    "sub": "ADM-01",
    "email": "admin@motored360.com",
    "rol": "ADMIN"
  }

### Este mismo JWT_SECRET y formato de payload debe usarse en el servicio SOAP (05_API_SOAP) y en la capa de integración (08_INTEGRACION) para validar los tokens de forma compatible.
  ---

### Paso 2: Carpeta `autorizacion` (`07_SEGURIDAD/autorizacion/roles_y_permisos.md`)

Aquí documentas los middlewares de protección (`Authorization: Bearer <token>`), la gestión de usuarios/roles (`RF09`, `RF10`) y qué hace cada rol (`ADMIN`, `VENDEDOR`, `TECNICO`) junto con los códigos `401` y `403`[cite: 7, 13].

Crea el archivo `07_SEGURIDAD/autorizacion/roles_y_permisos.md` y pégale esto:

```markdown
# Autorización, Roles y Control de Acceso (RBAC) - MOTORED 360

## 1. Middleware de autenticación (`autenticar`)
- Lee el encabezado `Authorization: Bearer <token>`.
- Si no viene token o es inválido/expirado, responde **`401 Unauthorized`**.
- Si es válido, adjunta el payload decodificado en `req.usuario` y continúa.

## 2. Middleware de autorización por rol (`autorizarRoles`)
- Revisa `req.usuario.rol` contra los roles permitidos en cada endpoint.
- Si el rol no tiene permiso para la operación, responde **`403 Forbidden`**.

## 3. Roles y permisos principales
- **`ADMIN`:** Gestión de usuarios (`GET /api/usuarios`, `POST /api/usuarios` con contraseña hasheada en `bcryptjs`), CRUD completo de motocicletas y clientes, y actualización de stock.
- **`VENDEDOR`:** Consulta de catálogo/stock de motocicletas, actualización de stock (`PATCH /api/motocicletas/:id/stock`) y gestión de clientes (`GET`, `POST`, `PUT` en `/api/clientes`). Sin acceso a `/api/usuarios` (`403`).
- **`TECNICO`:** Acceso enfocado en tareas técnicas/mantenimiento según el flujo del sistema; r