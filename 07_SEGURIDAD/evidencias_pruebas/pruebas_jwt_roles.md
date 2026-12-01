# Evidencias de Pruebas de Seguridad (JWT y Roles)

## 1. Login y emisión de token JWT
- **Petición:** `POST http://localhost:3000/api/auth/login` con `admin@motored360.com` y contraseña de prueba.
- **Resultado:** `200 OK`, devuelve el `token` JWT firmado y los datos del usuario (`rol: ADMIN`).

## 2. Acceso sin token (`401 Unauthorized`)
- **Petición:** `GET http://localhost:3000/api/usuarios` sin encabezado `Authorization`.
- **Resultado:** Código HTTP `401` (`Token de autenticacion requerido`).

## 3. Acceso con rol `ADMIN` (`200 OK`)
- **Petición:** `GET http://localhost:3000/api/usuarios` con `Authorization: Bearer <token_admin>`.
- **Resultado:** Código HTTP `200`, retorna el listado de usuarios (`ADM-01`, `TEC-01`, `VND-01`) con sus roles.

## 4. Restricción de rol `VENDEDOR` en ruta de administración (`403 Forbidden`)
- **Petición:** `GET http://localhost:3000/api/usuarios` con `Authorization: Bearer <token_vendedor>`.
- **Resultado:** Código HTTP `403` (`No tienes permisos para esta operacion`).