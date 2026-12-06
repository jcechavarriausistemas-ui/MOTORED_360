require("dotenv").config();
const express = require("express");
const mysql = require("mysql2/promise");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

// ---------------------------------------------------------------------------
// Configuracion: sin valores por defecto inseguros. Si falta algo, no arranca.
// ---------------------------------------------------------------------------
function requerirEntorno(nombre, { permitirVacio = false } = {}) {
  const valor = process.env[nombre];
  if (valor === undefined || (!permitirVacio && valor === "")) {
    console.error(`ERROR: falta la variable ${nombre}. Copia .env.example a .env y completa los valores.`);
    process.exit(1);
  }
  return valor;
}

const PORT = process.env.PORT || 3000;
const JWT_SECRET = requerirEntorno("JWT_SECRET"); // debe ser el mismo en REST, SOAP e integracion
const DB_USER = requerirEntorno("DB_USER");
const DB_PASSWORD = requerirEntorno("DB_PASSWORD", { permitirVacio: true });

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: DB_USER,
  password: DB_PASSWORD,
  database: process.env.DB_NAME || "motored360",
  waitForConnections: true,
  connectionLimit: 10,
});

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  next();
});

// ---------------------------------------------------------------------------
// Validacion de datos de entrada (devuelve 400 en vez de dejar fallar la BD con 500)
// ---------------------------------------------------------------------------
const ROLES = ["ADMIN", "VENDEDOR", "TECNICO"];
const MAX_STOCK = 100000;
const MAX_PRECIO = 9999999999.99; // DECIMAL(12,2)
const reId = /^[A-Za-z0-9_-]{1,20}$/;
const reEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const reTelefono = /^[0-9+()\s-]{7,30}$/;
const reDocumento = /^[A-Za-z0-9.-]{3,30}$/;

const esTexto = (v, max) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= max;

function aNumero(v) {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") return Number(v);
  return NaN;
}
function entero(v, min, max) {
  const n = aNumero(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}
function decimal(v, min, max) {
  const n = aNumero(v);
  return Number.isFinite(n) && n >= min && n <= max ? Math.round(n * 100) / 100 : null;
}
function booleano(v) {
  if (v === true || v === 1 || v === "1" || v === "true") return 1;
  if (v === false || v === 0 || v === "0" || v === "false") return 0;
  return null;
}
const respuestaInvalida = (res, detalles) =>
  res.status(400).json({ error: "Datos invalidos", detalles });

// Valida los campos de una motocicleta. En PUT (`parcial`) solo se validan los enviados.
function validarMoto(b, { parcial = false } = {}) {
  const errores = [];
  const datos = {};
  const anioMax = new Date().getFullYear() + 1;
  const campo = (nombre, enviado, validar, msg) => {
    if (b[nombre] === undefined || b[nombre] === null) {
      if (!parcial && enviado) errores.push(`${nombre} es obligatorio`);
      return;
    }
    const v = validar(b[nombre]);
    if (v === null || v === false) errores.push(msg);
    else datos[nombre] = v;
  };
  if (!parcial) {
    if (!reId.test(String(b.id ?? ""))) errores.push("id obligatorio (1 a 20 caracteres: letras, numeros, - o _)");
    else datos.id = String(b.id);
  }
  campo("marca", true, (v) => (esTexto(v, 60) ? v.trim() : null), "marca debe ser texto de maximo 60 caracteres");
  campo("modelo", true, (v) => (esTexto(v, 80) ? v.trim() : null), "modelo debe ser texto de maximo 80 caracteres");
  campo("cilindraje", true, (v) => entero(v, 1, 3000), "cilindraje debe ser un entero entre 1 y 3000");
  campo("anio", true, (v) => entero(v, 1980, anioMax), `anio debe ser un entero entre 1980 y ${anioMax}`);
  campo("precio", true, (v) => decimal(v, 0.01, MAX_PRECIO), "precio debe ser un numero mayor que 0");
  campo("stock", false, (v) => entero(v, 0, MAX_STOCK), `stock debe ser un entero entre 0 y ${MAX_STOCK}`);
  campo("disponible", false, (v) => booleano(v), "disponible debe ser true/false (o 1/0)");
  return { errores, datos };
}

function validarCliente(b, { parcial = false } = {}) {
  const errores = [];
  const datos = {};
  const campo = (nombre, obligatorio, validar, msg) => {
    if (b[nombre] === undefined || b[nombre] === null) {
      if (!parcial && obligatorio) errores.push(`${nombre} es obligatorio`);
      return;
    }
    const v = validar(b[nombre]);
    if (v === null) errores.push(msg);
    else datos[nombre] = v;
  };
  if (!parcial) {
    if (!reId.test(String(b.id ?? ""))) errores.push("id obligatorio (1 a 20 caracteres: letras, numeros, - o _)");
    else datos.id = String(b.id);
  }
  const txt = (max, re) => (v) => {
    if (!esTexto(v, max)) return null;
    return re && !re.test(v.trim()) ? null : v.trim();
  };
  campo("documento", true, txt(30, reDocumento), "documento invalido (3 a 30 caracteres: letras, numeros, . o -)");
  campo("nombre", true, txt(120), "nombre debe ser texto de maximo 120 caracteres");
  campo("telefono", true, txt(30, reTelefono), "telefono invalido (7 a 30 caracteres: numeros, +, (, ), - o espacios)");
  campo("email", false, txt(120, reEmail), "email invalido");
  campo("direccion", false, txt(150), "direccion debe ser texto de maximo 150 caracteres");
  return { errores, datos };
}

// ---------------------------------------------------------------------------
// Autenticacion y autorizacion
// ---------------------------------------------------------------------------
// Middleware: valida JWT en Authorization: Bearer <token>
function autenticar(req, res, next) {
  const authHeader = req.headers["authorization"] || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    return res.status(401).json({ error: "Token de autenticacion requerido" });
  }

  try {
    req.usuario = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    return next();
  } catch (err) {
    return res.status(401).json({ error: "Token invalido o expirado" });
  }
}

// Middleware: valida rol autorizado
function autorizarRoles(...rolesPermitidos) {
  return (req, res, next) => {
    const rol = req.usuario?.rol;
    if (!rol || !rolesPermitidos.includes(rol)) {
      return res.status(403).json({ error: "No tienes permisos para esta operacion" });
    }
    return next();
  };
}

// Solo compara contra hashes bcrypt. Nunca se acepta una contrasena igual al texto guardado
// (de lo contrario, conocer el hash bastaria para iniciar sesion).
async function verificarPassword(passwordPlano, hashGuardado) {
  if (typeof passwordPlano !== "string" || typeof hashGuardado !== "string") return false;
  if (!/^\$2[aby]\$/.test(hashGuardado)) return false;
  return bcrypt.compare(passwordPlano, hashGuardado);
}

// Hash de relleno: se compara aunque el usuario no exista, para que el tiempo de respuesta
// no revele si un correo esta registrado.
const HASH_RELLENO = bcrypt.hashSync("relleno-sin-usuario", 10);

// Limite de intentos de login fallidos por (IP + correo): 5 fallos -> bloqueo de 15 minutos.
const MAX_INTENTOS = 5;
const VENTANA_MS = 15 * 60 * 1000;
const intentosFallidos = new Map();
const claveIntento = (req, email) => `${req.ip}|${String(email).toLowerCase()}`;
function segundosBloqueo(clave) {
  const r = intentosFallidos.get(clave);
  if (!r) return 0;
  if (Date.now() > r.expira) {
    intentosFallidos.delete(clave);
    return 0;
  }
  return r.n >= MAX_INTENTOS ? Math.ceil((r.expira - Date.now()) / 1000) : 0;
}
function registrarFallo(clave) {
  const r = intentosFallidos.get(clave);
  if (!r || Date.now() > r.expira) intentosFallidos.set(clave, { n: 1, expira: Date.now() + VENTANA_MS });
  else r.n += 1;
}
setInterval(() => {
  const ahora = Date.now();
  for (const [k, r] of intentosFallidos) if (ahora > r.expira) intentosFallidos.delete(k);
}, 5 * 60 * 1000).unref();

// Healthcheck
app.get("/api/health", (req, res) => {
  res.status(200).json({ ok: true, servicio: "MOTORED_360 REST API", puerto: PORT });
});

// --- AUTENTICACION Y USUARIOS (RF09, RF10) ---
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string" || !email || !password) {
      return res.status(400).json({ error: "Debe enviar email y password" });
    }
    if (email.length > 120 || password.length > 128) {
      return res.status(400).json({ error: "Email o password demasiado largos" });
    }

    const clave = claveIntento(req, email);
    const espera = segundosBloqueo(clave);
    if (espera > 0) {
      res.setHeader("Retry-After", String(espera));
      return res.status(429).json({ error: "Demasiados intentos fallidos. Intente de nuevo mas tarde." });
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.nombre, u.email, u.password_hash, u.activo, r.nombre AS rol
       FROM usuarios u
       INNER JOIN roles r ON u.rol_id = r.id
       WHERE u.email = ? LIMIT 1`,
      [email]
    );

    const user = rows[0];
    const valida = await verificarPassword(password, user ? user.password_hash : HASH_RELLENO);
    if (!user || !valida) {
      registrarFallo(clave);
      return res.status(401).json({ error: "Credenciales invalidas" });
    }
    if (!user.activo) {
      return res.status(403).json({ error: "Usuario inactivo" });
    }

    intentosFallidos.delete(clave);
    const token = jwt.sign({ id: user.id, sub: user.id, email: user.email, rol: user.rol }, JWT_SECRET, {
      algorithm: "HS256",
      expiresIn: "2h",
    });

    return res.status(200).json({
      token,
      usuario: { id: user.id, nombre: user.nombre, email: user.email, rol: user.rol },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error interno al iniciar sesion" });
  }
});

app.get("/api/usuarios", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.id, u.nombre, u.email, u.activo, r.nombre AS rol
       FROM usuarios u
       INNER JOIN roles r ON u.rol_id = r.id`
    );
    return res.status(200).json(rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al consultar usuarios" });
  }
});

app.post("/api/usuarios", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { id, nombre, email, password, rol } = req.body || {};
    const errores = [];
    if (!reId.test(String(id ?? ""))) errores.push("id obligatorio (1 a 20 caracteres: letras, numeros, - o _)");
    if (!esTexto(nombre, 100)) errores.push("nombre debe ser texto de maximo 100 caracteres");
    if (!esTexto(email, 120) || !reEmail.test(email.trim())) errores.push("email invalido");
    if (typeof password !== "string" || password.length < 8 || password.length > 72) {
      errores.push("password debe tener entre 8 y 72 caracteres");
    }
    if (!ROLES.includes(rol)) errores.push("rol no valido (use ADMIN, VENDEDOR o TECNICO)");
    if (errores.length) return respuestaInvalida(res, errores);

    const [rolesRows] = await pool.query("SELECT id FROM roles WHERE nombre = ? LIMIT 1", [rol]);
    if (rolesRows.length === 0) {
      return res.status(400).json({ error: "Rol no valido (use ADMIN, VENDEDOR o TECNICO)" });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      "INSERT INTO usuarios (id, nombre, email, password_hash, rol_id) VALUES (?, ?, ?, ?, ?)",
      [id, nombre.trim(), email.trim(), passwordHash, rolesRows[0].id]
    );

    return res.status(201).json({ mensaje: "Usuario creado correctamente", id, rol });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe un usuario con ese id o email" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al crear usuario" });
  }
});

// --- MOTOCICLETAS (RF01, RF03, RF06) ---
app.get("/api/motocicletas", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM motocicletas");
    return res.status(200).json(rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al consultar motocicletas" });
  }
});

app.get("/api/motocicletas/:id", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM motocicletas WHERE id = ? LIMIT 1", [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }
    return res.status(200).json(rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al consultar motocicleta" });
  }
});

app.post("/api/motocicletas", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { errores, datos } = validarMoto(req.body || {});
    if (errores.length) return respuestaInvalida(res, errores);

    const stock = datos.stock ?? 0;
    const disponible = datos.disponible ?? (stock > 0 ? 1 : 0);
    await pool.query(
      `INSERT INTO motocicletas (id, marca, modelo, cilindraje, anio, precio, stock, disponible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [datos.id, datos.marca, datos.modelo, datos.cilindraje, datos.anio, datos.precio, stock, disponible]
    );

    return res.status(201).json({ mensaje: "Motocicleta registrada", id: datos.id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe una motocicleta con ese id" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al registrar motocicleta" });
  }
});

app.put("/api/motocicletas/:id", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { errores, datos } = validarMoto(req.body || {}, { parcial: true });
    if (errores.length) return respuestaInvalida(res, errores);

    const [existe] = await pool.query("SELECT id FROM motocicletas WHERE id = ? LIMIT 1", [req.params.id]);
    if (existe.length === 0) {
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }

    // Si cambia el stock y no se indica `disponible`, se mantiene coherente con el stock.
    const disponible = datos.disponible ?? (datos.stock !== undefined ? (datos.stock > 0 ? 1 : 0) : null);
    await pool.query(
      `UPDATE motocicletas
       SET marca = COALESCE(?, marca),
           modelo = COALESCE(?, modelo),
           cilindraje = COALESCE(?, cilindraje),
           anio = COALESCE(?, anio),
           precio = COALESCE(?, precio),
           stock = COALESCE(?, stock),
           disponible = COALESCE(?, disponible)
       WHERE id = ?`,
      [
        datos.marca ?? null,
        datos.modelo ?? null,
        datos.cilindraje ?? null,
        datos.anio ?? null,
        datos.precio ?? null,
        datos.stock ?? null,
        disponible,
        req.params.id,
      ]
    );

    return res.status(200).json({ mensaje: "Motocicleta actualizada", id: req.params.id });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al actualizar motocicleta" });
  }
});

// Ajuste de inventario. El descuento es ATOMICO: una sola sentencia UPDATE con la condicion
// `stock + cantidad >= 0`, de modo que dos ventas simultaneas de la ultima unidad no pasan ambas.
app.patch("/api/motocicletas/:id/stock", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  const { cantidad, nuevoStock } = req.body || {};
  if (cantidad === undefined && nuevoStock === undefined) {
    return res.status(400).json({ error: "Debe enviar 'cantidad' (entero, ej. -1) o 'nuevoStock'" });
  }
  if (cantidad !== undefined && nuevoStock !== undefined) {
    return res.status(400).json({ error: "Envie solo uno: 'cantidad' o 'nuevoStock'" });
  }

  let delta = null;
  let absoluto = null;
  if (nuevoStock !== undefined) {
    absoluto = entero(nuevoStock, 0, MAX_STOCK);
    if (absoluto === null) {
      return res.status(400).json({ error: `nuevoStock debe ser un entero entre 0 y ${MAX_STOCK}` });
    }
  } else {
    delta = entero(cantidad, -MAX_STOCK, MAX_STOCK);
    if (delta === null || delta === 0) {
      return res.status(400).json({ error: `cantidad debe ser un entero distinto de 0 (entre -${MAX_STOCK} y ${MAX_STOCK})` });
    }
  }

  let conexion;
  try {
    conexion = await pool.getConnection();
    await conexion.beginTransaction();

    let resultado = null;
    if (absoluto !== null) {
      [resultado] = await conexion.query(
        "UPDATE motocicletas SET stock = ?, disponible = IF(? > 0, 1, 0) WHERE id = ?",
        [absoluto, absoluto, req.params.id]
      );
    } else {
      // `disponible` va ANTES de `stock` para calcularse con el stock que quedara tras el cambio.
      [resultado] = await conexion.query(
        `UPDATE motocicletas
         SET disponible = IF(stock + ? > 0, 1, 0), stock = stock + ?
         WHERE id = ? AND stock + ? >= 0 AND stock + ? <= ?`,
        [delta, delta, req.params.id, delta, delta, MAX_STOCK]
      );
    }

    const [filas] = await conexion.query("SELECT stock, disponible FROM motocicletas WHERE id = ?", [req.params.id]);
    if (filas.length === 0) {
      await conexion.rollback();
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }
    if (delta !== null && resultado.affectedRows === 0) {
      await conexion.rollback();
      return res.status(409).json({ error: "Stock insuficiente o fuera de rango para esa cantidad" });
    }

    await conexion.commit();
    return res.status(200).json({ id: req.params.id, stock: filas[0].stock, disponible: filas[0].disponible });
  } catch (err) {
    if (conexion) await conexion.rollback().catch(() => {});
    console.error(err);
    return res.status(500).json({ error: "Error al actualizar stock" });
  } finally {
    if (conexion) conexion.release();
  }
});

app.delete("/api/motocicletas/:id", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const [result] = await pool.query("DELETE FROM motocicletas WHERE id = ?", [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }
    return res.status(200).json({ mensaje: "Motocicleta eliminada", id: req.params.id });
  } catch (err) {
    if (err.code === "ER_ROW_IS_REFERENCED_2") {
      return res.status(409).json({ error: "No se puede eliminar: tiene ventas o mantenimientos asociados" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al eliminar motocicleta" });
  }
});

// --- CLIENTES (RF02) ---
app.get("/api/clientes", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM clientes");
    return res.status(200).json(rows);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al consultar clientes" });
  }
});

app.get("/api/clientes/:id", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM clientes WHERE id = ? LIMIT 1", [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }
    return res.status(200).json(rows[0]);
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: "Error al consultar cliente" });
  }
});

app.post("/api/clientes", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const { errores, datos } = validarCliente(req.body || {});
    if (errores.length) return respuestaInvalida(res, errores);

    await pool.query(
      "INSERT INTO clientes (id, documento, nombre, telefono, email, direccion) VALUES (?, ?, ?, ?, ?, ?)",
      [datos.id, datos.documento, datos.nombre, datos.telefono, datos.email || null, datos.direccion || null]
    );

    return res.status(201).json({ mensaje: "Cliente registrado", id: datos.id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe un cliente con ese id o documento" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al registrar cliente" });
  }
});

app.put("/api/clientes/:id", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const { errores, datos } = validarCliente(req.body || {}, { parcial: true });
    if (errores.length) return respuestaInvalida(res, errores);

    const [existe] = await pool.query("SELECT id FROM clientes WHERE id = ? LIMIT 1", [req.params.id]);
    if (existe.length === 0) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }

    await pool.query(
      `UPDATE clientes
       SET documento = COALESCE(?, documento),
           nombre = COALESCE(?, nombre),
           telefono = COALESCE(?, telefono),
           email = COALESCE(?, email),
           direccion = COALESCE(?, direccion)
       WHERE id = ?`,
      [datos.documento ?? null, datos.nombre ?? null, datos.telefono ?? null, datos.email ?? null, datos.direccion ?? null, req.params.id]
    );

    return res.status(200).json({ mensaje: "Cliente actualizado", id: req.params.id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe un cliente con ese documento" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al actualizar cliente" });
  }
});

app.delete("/api/clientes/:id", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const [result] = await pool.query("DELETE FROM clientes WHERE id = ?", [req.params.id]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "Cliente no encontrado" });
    }
    return res.status(200).json({ mensaje: "Cliente eliminado", id: req.params.id });
  } catch (err) {
    if (err.code === "ER_ROW_IS_REFERENCED_2") {
      return res.status(409).json({ error: "No se puede eliminar: el cliente tiene ventas registradas" });
    }
    console.error(err);
    return res.status(500).json({ error: "Error al eliminar cliente" });
  }
});

// --- Rutas inexistentes y errores generales (siempre JSON) ---
app.use((req, res) => {
  res.status(404).json({ error: "Ruta no encontrada" });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "El cuerpo no es un JSON valido" });
  if (err.type === "entity.too.large") return res.status(413).json({ error: "El cuerpo de la peticion es demasiado grande" });
  console.error(err);
  return res.status(500).json({ error: "Error interno del servidor" });
});

app.listen(PORT, () => {
  console.log(`API REST corriendo en http://localhost:${PORT}`);
});
