# API REST – Motocicletas, Clientes y Usuarios (MOTORED 360)

API REST (Node.js + Express + MySQL/MariaDB) con autenticación JWT y control de acceso por rol. Responde siempre en JSON.

## Estructura
- `codigo_fuente/server.js`: la API.
- `codigo_fuente/test_api.js`: pruebas automáticas contra la API y la base de datos reales.
- `codigo_fuente/.env.example`: plantilla de configuración.
- Base de datos: `03_BASE_DATOS/motored360.sql`.

## Requisitos
- Node.js 18 o superior.
- MySQL o MariaDB con un usuario propio con permisos sobre `motored360` (no use `root`).

## Instalación
```bash
# 1. Crear la base de datos con los datos de ejemplo (BORRA y recrea motored360)
sudo -u mysql mariadb < 03_BASE_DATOS/motored360.sql     # o: mariadb -u <usuario> -p < ...

# 2. Dependencias y configuración
cd 04_API_REST/codigo_fuente
npm install
cp .env.example .env        # y complete los valores (ver abajo)

# 3. Ejecutar
npm start                   # http://localhost:3000
```

### Variables del `.env`
| Variable | Descripción |
|---|---|
| `PORT` | Puerto (3000 por defecto) |
| `DB_HOST`, `DB_NAME` | Servidor y base (`localhost`, `motored360` por defecto) |
| `DB_USER`, `DB_PASSWORD` | Usuario de la base de datos. **Obligatorias**; `DB_PASSWORD` puede ir vacía |
| `JWT_SECRET` | Secreto para firmar los tokens. **Obligatorio**, sin valor por defecto, y **el mismo** en la API REST, el SOAP y la integración |

Si falta `JWT_SECRET` o `DB_USER`, la API no arranca. Para generar un secreto nuevo:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Pruebas
Con la base cargada, el `.env` completo y la API corriendo (`npm start`), en otra terminal:
```bash
npm test
```
Cubre login, tokens manipulados, roles, validaciones y el descuento atómico de stock (15 ventas simultáneas de la última unidad). No deja datos residuales: las moto temporales se borran al terminar. Variables opcionales: `API_URL`, `TEST_PASSWORD`.

## Usuarios de ejemplo (solo desarrollo)
| Correo | Rol | Id |
|---|---|---|
| `admin@motored360.com` | ADMIN | `ADM-01` |
| `vendedor@motored360.com` | VENDEDOR | `VND-01` |
| `tecnico@motored360.com` | TECNICO | `TEC-01` |

Los tres usan la clave `123456`, guardada como hash bcrypt. Cámbiela antes de cualquier uso real.

## Endpoints
| Método y ruta | Roles | Descripción |
|---|---|---|
| `GET /api/health` | Público | Estado del servicio |
| `POST /api/auth/login` | Público | `{ email, password }` → `{ token, usuario }` (token válido 2 h) |
| `GET /api/usuarios` | ADMIN | Lista de usuarios (sin contraseñas) |
| `POST /api/usuarios` | ADMIN | Crea un usuario (`id, nombre, email, password, rol`) |
| `GET /api/motocicletas`, `GET /api/motocicletas/:id` | Público | Catálogo e inventario |
| `POST /api/motocicletas` | ADMIN | Registra una motocicleta |
| `PUT /api/motocicletas/:id` | ADMIN | Actualiza campos (parcial) |
| `PATCH /api/motocicletas/:id/stock` | ADMIN, VENDEDOR | `{ "cantidad": -1 }` descuenta/suma, o `{ "nuevoStock": 7 }` fija el valor |
| `DELETE /api/motocicletas/:id` | ADMIN | Elimina (409 si tiene ventas o mantenimientos) |
| `GET /api/clientes`, `GET /api/clientes/:id` | ADMIN, VENDEDOR | Consulta de clientes |
| `POST /api/clientes`, `PUT /api/clientes/:id` | ADMIN, VENDEDOR | Registra / actualiza |
| `DELETE /api/clientes/:id` | ADMIN | Elimina (409 si tiene ventas) |

Las rutas protegidas exigen `Authorization: Bearer <token>`. El token lleva `id`, `sub`, `email` y `rol`.

## Códigos de respuesta
| Código | Cuándo |
|---|---|
| `200` / `201` | Operación correcta / recurso creado |
| `400` | Datos inválidos (`{ error, detalles: [...] }`), JSON mal formado o cantidad no válida |
| `401` | Falta el token, es inválido o expiró; credenciales incorrectas |
| `403` | El rol no tiene permiso, o usuario inactivo (con contraseña correcta) |
| `404` | Recurso o ruta inexistente |
| `409` | Id/documento/correo repetido, stock insuficiente o recurso con datos asociados |
| `413` | Cuerpo de la petición mayor a 100 KB |
| `429` | Demasiados intentos de login fallidos (cabecera `Retry-After`) |
| `500` | Error interno (el detalle queda solo en el log del servidor) |

## Validaciones
- **Motocicleta:** `id` de 1 a 20 caracteres (letras, números, `-`, `_`); `marca` ≤ 60; `modelo` ≤ 80; `cilindraje` entero 1–3000; `anio` entero 1980–año siguiente; `precio` mayor que 0; `stock` entero 0–100000; `disponible` true/false (por defecto, `stock > 0`).
- **Cliente:** `documento` 3–30 caracteres; `nombre` ≤ 120; `telefono` 7–30 (números, `+`, `()`, `-`); `email` con formato válido (opcional); `direccion` ≤ 150.
- **Usuario:** `password` de 8 a 72 caracteres; `rol` ∈ `ADMIN`, `VENDEDOR`, `TECNICO`; `email` válido.

## Seguridad
- Las contraseñas se guardan con **bcrypt**. El login **solo** compara contra hashes bcrypt: conocer el hash no permite entrar.
- `JWT_SECRET` y las credenciales de la base no tienen valores por defecto en el código.
- Los tokens se firman y verifican con HS256 únicamente (se rechaza `alg: none`).
- **Límite de intentos:** 5 fallos por IP y correo bloquean el login 15 minutos (429). El tiempo de respuesta no revela si un correo existe.
- Todas las consultas SQL son parametrizadas.
- **Descuento de stock atómico:** `PATCH .../stock` ejecuta una sola sentencia `UPDATE` con la condición `stock + cantidad >= 0` dentro de una transacción, así que dos ventas simultáneas de la última unidad no pasan ambas.
- Las rutas inexistentes y los errores se devuelven siempre en JSON, sin trazas.

## Limitaciones conocidas
- El límite de intentos de login vive en memoria (se reinicia con la API).
- No hay `POST/PUT/DELETE` para ventas y mantenimientos: los gestiona el servicio SOAP (`05_API_SOAP`).
- No hay refresco de tokens: al expirar (2 h) hay que volver a iniciar sesión.
