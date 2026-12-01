require("dotenv").config();
const express = require("express");
const mysql = require("mysql2/promise");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "motored360_secreto_dev";

const pool = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  database: process.env.DB_NAME || "motored360",
  waitForConnections: true,
  connectionLimit: 10,
});

// Middleware: valida JWT en Authorization: Bearer <token>
function autenticar(req, res, next) {
  const authHeader = req.headers["authorization"] || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();

  if (!token) {
    return res.status(401).json({ error: "Token de autenticacion requerido" });
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.usuario = payload;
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

async function verificarPassword(passwordPlano, hashGuardado) {
  if (!passwordPlano || !hashGuardado) return false;
  if (hashGuardado.startsWith("$2a$") || hashGuardado.startsWith("$2b$")) {
    const ok = await bcrypt.compare(passwordPlano, hashGuardado);
    if (ok) return true;
  }
  return passwordPlano === hashGuardado;
}

// Healthcheck
app.get("/api/health", (req, res) => {
  res.status(200).json({ ok: true, servicio: "MOTORED_360 REST API", puerto: PORT });
});

// --- AUTENTICACION Y USUARIOS (RF09, RF10) ---
app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: "Debe enviar email y password" });
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.nombre, u.email, u.password_hash, u.activo, r.nombre AS rol
       FROM usuarios u
       INNER JOIN roles r ON u.rol_id = r.id
       WHERE u.email = ? LIMIT 1`,
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: "Credenciales invalidas" });
    }

    const user = rows[0];
    if (!user.activo) {
      return res.status(403).json({ error: "Usuario inactivo" });
    }

    const valida = await verificarPassword(password, user.password_hash);
    if (!valida) {
      return res.status(401).json({ error: "Credenciales invalidas" });
    }

    const token = jwt.sign(
      { id: user.id, sub: user.id, email: user.email, rol: user.rol },
      JWT_SECRET,
      { expiresIn: "2h" }
    );

    return res.status(200).json({
      token,
      usuario: { id: user.id, nombre: user.nombre, email: user.email, rol: user.rol },
    });
  } catch (err) {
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
    return res.status(500).json({ error: "Error al consultar usuarios" });
  }
});

app.post("/api/usuarios", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { id, nombre, email, password, rol } = req.body || {};
    if (!id || !nombre || !email || !password || !rol) {
      return res.status(400).json({ error: "Faltan campos obligatorios (id, nombre, email, password, rol)" });
    }

    const [rolesRows] = await pool.query("SELECT id FROM roles WHERE nombre = ? LIMIT 1", [rol]);
    if (rolesRows.length === 0) {
      return res.status(400).json({ error: "Rol no valido (use ADMIN, VENDEDOR o TECNICO)" });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      "INSERT INTO usuarios (id, nombre, email, password_hash, rol_id) VALUES (?, ?, ?, ?, ?)",
      [id, nombre, email, passwordHash, rolesRows[0].id]
    );

    return res.status(201).json({ mensaje: "Usuario creado correctamente", id, rol });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe un usuario con ese id o email" });
    }
    return res.status(500).json({ error: "Error al crear usuario" });
  }
});

// --- MOTOCICLETAS (RF01, RF03, RF06) ---
app.get("/api/motocicletas", async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM motocicletas");
    return res.status(200).json(rows);
  } catch (err) {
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
    return res.status(500).json({ error: "Error al consultar motocicleta" });
  }
});

app.post("/api/motocicletas", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { id, marca, modelo, cilindraje, anio, precio, stock = 0, disponible = 1 } = req.body || {};
    if (!id || !marca || !modelo || !cilindraje || !anio || precio === undefined) {
      return res.status(400).json({ error: "Faltan datos obligatorios de la motocicleta" });
    }

    await pool.query(
      `INSERT INTO motocicletas (id, marca, modelo, cilindraje, anio, precio, stock, disponible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, marca, modelo, Number(cilindraje), Number(anio), Number(precio), Number(stock), disponible ? 1 : 0]
    );

    return res.status(201).json({ mensaje: "Motocicleta registrada", id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe una motocicleta con ese id" });
    }
    return res.status(500).json({ error: "Error al registrar motocicleta" });
  }
});

app.put("/api/motocicletas/:id", autenticar, autorizarRoles("ADMIN"), async (req, res) => {
  try {
    const { marca, modelo, cilindraje, anio, precio, stock, disponible } = req.body || {};
    const [existe] = await pool.query("SELECT id FROM motocicletas WHERE id = ? LIMIT 1", [req.params.id]);
    if (existe.length === 0) {
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }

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
        marca ?? null,
        modelo ?? null,
        cilindraje !== undefined ? Number(cilindraje) : null,
        anio !== undefined ? Number(anio) : null,
        precio !== undefined ? Number(precio) : null,
        stock !== undefined ? Number(stock) : null,
        disponible !== undefined ? (disponible ? 1 : 0) : null,
        req.params.id,
      ]
    );

    return res.status(200).json({ mensaje: "Motocicleta actualizada", id: req.params.id });
  } catch (err) {
    return res.status(500).json({ error: "Error al actualizar motocicleta" });
  }
});

app.patch("/api/motocicletas/:id/stock", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const { cantidad, nuevoStock } = req.body || {};
    const [rows] = await pool.query("SELECT id, stock FROM motocicletas WHERE id = ? LIMIT 1", [req.params.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: "Motocicleta no encontrada" });
    }

    let stockFinal;
    if (nuevoStock !== undefined) {
      stockFinal = Number(nuevoStock);
    } else if (cantidad !== undefined) {
      stockFinal = Number(rows[0].stock) + Number(cantidad);
    } else {
      return res.status(400).json({ error: "Debe enviar 'cantidad' (ej. -1) o 'nuevoStock'" });
    }

    if (Number.isNaN(stockFinal) || stockFinal < 0) {
      return res.status(409).json({ error: "Stock insuficiente o valor invalido" });
    }

    const disp = stockFinal > 0 ? 1 : 0;
    await pool.query("UPDATE motocicletas SET stock = ?, disponible = ? WHERE id = ?", [
      stockFinal,
      disp,
      req.params.id,
    ]);

    return res.status(200).json({ id: req.params.id, stock: stockFinal, disponible: disp });
  } catch (err) {
    return res.status(500).json({ error: "Error al actualizar stock" });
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
    return res.status(500).json({ error: "Error al eliminar motocicleta" });
  }
});

// --- CLIENTES (RF02) ---
app.get("/api/clientes", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const [rows] = await pool.query("SELECT * FROM clientes");
    return res.status(200).json(rows);
  } catch (err) {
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
    return res.status(500).json({ error: "Error al consultar cliente" });
  }
});

app.post("/api/clientes", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const { id, documento, nombre, telefono, email, direccion } = req.body || {};
    if (!id || !documento || !nombre || !telefono) {
      return res.status(400).json({ error: "Faltan campos obligatorios (id, documento, nombre, telefono)" });
    }

    await pool.query(
      "INSERT INTO clientes (id, documento, nombre, telefono, email, direccion) VALUES (?, ?, ?, ?, ?, ?)",
      [id, documento, nombre, telefono, email || null, direccion || null]
    );

    return res.status(201).json({ mensaje: "Cliente registrado", id });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "Ya existe un cliente con ese id o documento" });
    }
    return res.status(500).json({ error: "Error al registrar cliente" });
  }
});

app.put("/api/clientes/:id", autenticar, autorizarRoles("ADMIN", "VENDEDOR"), async (req, res) => {
  try {
    const { documento, nombre, telefono, email, direccion } = req.body || {};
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
      [documento ?? null, nombre ?? null, telefono ?? null, email ?? null, direccion ?? null, req.params.id]
    );

    return res.status(200).json({ mensaje: "Cliente actualizado", id: req.params.id });
  } catch (err) {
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
    return res.status(500).json({ error: "Error al eliminar cliente" });
  }
});

app.listen(PORT, () => {
  console.log(`API REST corriendo en http://localhost:${PORT}`);
});