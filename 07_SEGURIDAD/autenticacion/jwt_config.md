# Autenticación y configuración JWT – MOTORED 360

## 1. Inicio de sesión
- **Ruta:** `POST /api/auth/login` (API REST, `04_API_REST`).
- **Entrada (JSON):** `email` y `password`.
- **Verificación:** la contraseña recibida se compara con `password_hash` (tabla `usuarios`) usando `bcryptjs`. Solo se aceptan hashes bcrypt: conocer el hash guardado no sirve para iniciar sesión.
- **Estado del usuario:** se verifica que `activo` sea `1`; esto se comprueba después de validar la contraseña.
- **Protección contra fuerza bruta:** 5 intentos fallidos por IP y correo bloquean el login 15 minutos (`429`).

## 2. Parámetros compartidos del token
- **Algoritmo:** HS256 (los servicios rechazan cualquier otro, incluido `alg: none`).
- **Expiración:** 2 horas.
- **Clave secreta (`JWT_SECRET`):** se define en el archivo `.env` de cada servicio y **debe ser idéntica** en la API REST (`04_API_REST`), el servicio SOAP (`05_API_SOAP`) y la capa de integración (`08_INTEGRACION`, que reenvía el token sin firmarlo). **No se publica en el repositorio ni en la documentación**: se comparte entre el equipo por un canal privado. Para generar una nueva:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
  Ningún servicio arranca sin `JWT_SECRET`; no existe un valor por defecto.
- **Estructura del payload:**
  ```json
  {
    "id": "ADM-01",
    "sub": "ADM-01",
    "email": "admin@motored360.com",
    "rol": "ADMIN"
  }
  ```
  El claim del rol se llama `rol` (no `role`). Los valores válidos son `ADMIN`, `VENDEDOR` y `TECNICO`.

## 3. Uso del token
- **REST e integración:** encabezado `Authorization: Bearer <token>`.
- **SOAP:** elemento `ws:TokenHeader` dentro de `soapenv:Header` (ver `05_API_SOAP/README.md`).
- El middleware `autenticar` responde `401` si falta el token o es inválido/expirado; `autorizarRoles` responde `403` si el rol no tiene permiso.

## 4. Roles y permisos
La tabla de endpoints por rol de la API REST está en `04_API_REST/README.md`; las reglas del servicio SOAP, en `07_SEGURIDAD/autorizacion/politicas_autorizacion.md`.
