/**
 * Pruebas automaticas de la API REST contra la API y la base de datos REALES (sin mocks).
 *
 * Requisitos: MySQL/MariaDB con 03_BASE_DATOS/motored360.sql cargado, un .env completo
 * (ver .env.example) y la API corriendo (`npm start`).
 * Uso:  npm test      (variables opcionales: API_URL, TEST_PASSWORD; por defecto 123456)
 *
 * No deja datos residuales: las pruebas que crean registros usan ids temporales y los borran.
 */
require("dotenv").config();
const assert = require("assert");
const jwt = require("jsonwebtoken");
const mysql = require("mysql2/promise");

const BASE = process.env.API_URL || "http://localhost:3000";
const PASS = process.env.TEST_PASSWORD || "123456";
const SECRET = process.env.JWT_SECRET;

async function http(metodo, ruta, token, cuerpo, { crudo = false } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: cuerpo === undefined ? undefined : crudo ? cuerpo : JSON.stringify(cuerpo),
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo JSON */ }
  return { status: res.status, json, headers: res.headers };
}

let ok = 0;
let omitidas = 0;
async function prueba(nombre, fn) {
  await fn();
  ok++;
  console.log(`OK   ${nombre}`);
}
function omitir(nombre, motivo) {
  omitidas++;
  console.log(`OMIT ${nombre} (${motivo})`);
}

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const payloadDe = (token) => JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));

async function login(email, password = PASS) {
  return http("POST", "/api/auth/login", null, { email, password });
}

async function main() {
  const salud = await http("GET", "/api/health");
  assert.strictEqual(salud.status, 200, `La API no responde en ${BASE}. Esta corriendo 'npm start'?`);

  const rA = await login("admin@motored360.com");
  assert.strictEqual(rA.status, 200, `El login del admin fallo (${rA.status}). Cargaste el SQL actualizado? (clave de prueba: ${PASS})`);
  const tAdmin = rA.json.token;
  const tVend = (await login("vendedor@motored360.com")).json.token;
  const tTecn = (await login("tecnico@motored360.com")).json.token;

  // ---------------------------------------------------------------- Login
  console.log("== Login y emision de token ==");
  await prueba("Login correcto devuelve token y usuario con rol", async () => {
    assert.strictEqual(rA.json.usuario.rol, "ADMIN");
    const p = payloadDe(tAdmin);
    assert.strictEqual(p.id, "ADM-01");
    assert.strictEqual(p.rol, "ADMIN");
    assert.ok(p.exp > p.iat);
  });
  await prueba("Contrasena incorrecta -> 401", async () => {
    assert.strictEqual((await login("admin@motored360.com", "incorrecta")).status, 401);
  });
  await prueba("Correo inexistente -> 401 (mismo mensaje, no revela si existe)", async () => {
    const r = await login("no.existe@motored360.com", "x");
    assert.strictEqual(r.status, 401);
    assert.strictEqual(r.json.error, "Credenciales invalidas");
  });
  await prueba("Inyeccion SQL en el correo -> 401", async () => {
    assert.strictEqual((await login("' OR '1'='1' --", "x")).status, 401);
  });
  await prueba("Sin cuerpo o con campos que no son texto -> 400", async () => {
    assert.strictEqual((await http("POST", "/api/auth/login", null, {})).status, 400);
    assert.strictEqual((await http("POST", "/api/auth/login", null, { email: { $ne: 1 }, password: 5 })).status, 400);
  });
  await prueba("JSON mal formado -> 400 (en JSON, no en HTML)", async () => {
    const r = await http("POST", "/api/auth/login", null, "{esto no es json", { crudo: true });
    assert.strictEqual(r.status, 400);
    assert.ok(r.json && r.json.error);
  });
  await prueba("Usar el HASH guardado como contrasena NO permite entrar", async () => {
    // Antes de la correccion, conocer el hash bastaba para iniciar sesion.
    if (!process.env.DB_USER) return omitir("hash como contrasena", "falta DB_USER en .env");
    const conn = await mysql.createConnection({
      host: process.env.DB_HOST || "localhost", user: process.env.DB_USER,
      password: process.env.DB_PASSWORD || "", database: process.env.DB_NAME || "motored360",
    });
    const [filas] = await conn.query("SELECT password_hash FROM usuarios WHERE email = 'vendedor@motored360.com'");
    await conn.end();
    assert.ok(/^\$2[aby]\$/.test(filas[0].password_hash), "la base debe guardar un hash bcrypt, no texto plano");
    assert.strictEqual((await login("vendedor@motored360.com", filas[0].password_hash)).status, 401);
  });
  await prueba("5 intentos fallidos bloquean el login (429 con Retry-After)", async () => {
    const correo = `bloqueo.${Date.now()}@test.local`; // correo unico: no bloquea a usuarios reales
    for (let i = 0; i < 5; i++) assert.strictEqual((await login(correo, "mala")).status, 401);
    const r = await login(correo, "mala");
    assert.strictEqual(r.status, 429);
    assert.ok(Number(r.headers.get("retry-after")) > 0);
  });

  // ------------------------------------------------------- Tokens y roles
  console.log("== Tokens y autorizacion por rol ==");
  await prueba("Sin token -> 401", async () => {
    assert.strictEqual((await http("GET", "/api/usuarios")).status, 401);
  });
  if (SECRET) {
    await prueba("Token firmado con otro secreto -> 401", async () => {
      const t = jwt.sign({ id: "ADM-01", rol: "ADMIN" }, "otro_secreto", { expiresIn: "1h" });
      assert.strictEqual((await http("GET", "/api/usuarios", t)).status, 401);
    });
    await prueba("Token expirado -> 401", async () => {
      const t = jwt.sign({ id: "ADM-01", rol: "ADMIN" }, SECRET, { expiresIn: -10 });
      assert.strictEqual((await http("GET", "/api/usuarios", t)).status, 401);
    });
    await prueba("Token con alg none -> 401", async () => {
      const t = `${b64({ alg: "none", typ: "JWT" })}.${b64({ id: "ADM-01", rol: "ADMIN" })}.`;
      assert.strictEqual((await http("GET", "/api/usuarios", t)).status, 401);
    });
    await prueba("Token valido pero sin claim 'rol' -> 403", async () => {
      const t = jwt.sign({ id: "X-01" }, SECRET, { expiresIn: "1h" });
      assert.strictEqual((await http("GET", "/api/usuarios", t)).status, 403);
    });
  } else {
    omitir("pruebas de tokens manipulados", "falta JWT_SECRET en .env");
  }
  await prueba("GET /api/usuarios: ADMIN 200 (sin hashes), VENDEDOR y TECNICO 403", async () => {
    const r = await http("GET", "/api/usuarios", tAdmin);
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.length >= 3);
    assert.ok(!JSON.stringify(r.json).includes("password"), "la respuesta no debe incluir contrasenas ni hashes");
    assert.strictEqual((await http("GET", "/api/usuarios", tVend)).status, 403);
    assert.strictEqual((await http("GET", "/api/usuarios", tTecn)).status, 403);
  });
  await prueba("Clientes: VENDEDOR 200, TECNICO 403", async () => {
    assert.strictEqual((await http("GET", "/api/clientes", tVend)).status, 200);
    assert.strictEqual((await http("GET", "/api/clientes", tTecn)).status, 403);
  });
  await prueba("Crear motocicleta: VENDEDOR 403", async () => {
    const r = await http("POST", "/api/motocicletas", tVend, { id: "T-X", marca: "a", modelo: "b", cilindraje: 100, anio: 2026, precio: 1 });
    assert.strictEqual(r.status, 403);
  });
  await prueba("El catalogo es publico (GET /api/motocicletas sin token)", async () => {
    const r = await http("GET", "/api/motocicletas");
    assert.strictEqual(r.status, 200);
    assert.ok(r.json.length >= 3);
  });
  await prueba("Ruta inexistente -> 404 en JSON", async () => {
    const r = await http("GET", "/api/no-existe");
    assert.strictEqual(r.status, 404);
    assert.ok(r.json && r.json.error);
  });

  // ------------------------------------------------------- Validaciones
  console.log("== Validacion de datos (400 en vez de 500) ==");
  const moto = { id: "T-VAL", marca: "Marca", modelo: "Modelo", cilindraje: 150, anio: 2026, precio: 1000000, stock: 1 };
  const invalida = async (nombre, cambio) =>
    prueba(`Motocicleta: ${nombre} -> 400`, async () => {
      const r = await http("POST", "/api/motocicletas", tAdmin, { ...moto, ...cambio });
      assert.strictEqual(r.status, 400, `se esperaba 400 y llego ${r.status}: ${JSON.stringify(r.json)}`);
      assert.ok(Array.isArray(r.json.detalles));
    });
  await invalida("precio negativo", { precio: -5 });
  await invalida("precio cero", { precio: 0 });
  await invalida("cilindraje 'abc'", { cilindraje: "abc" });
  await invalida("stock negativo", { stock: -9 });
  await invalida("stock decimal", { stock: 1.5 });
  await invalida("anio fuera de rango", { anio: 1800 });
  await invalida("id con caracteres no permitidos", { id: "T VAL;DROP" });
  await invalida("marca vacia", { marca: "  " });
  await prueba("Motocicleta con id repetido -> 409", async () => {
    assert.strictEqual((await http("POST", "/api/motocicletas", tAdmin, { ...moto, id: "VEH-01" })).status, 409);
  });
  await prueba("Cliente con email invalido -> 400", async () => {
    const r = await http("POST", "/api/clientes", tAdmin, { id: "T-CLI", documento: "999888777", nombre: "Prueba", telefono: "3001112233", email: "no-es-email" });
    assert.strictEqual(r.status, 400);
  });
  await prueba("Cliente con telefono invalido o sin documento -> 400", async () => {
    const base = { id: "T-CLI", documento: "999888777", nombre: "Prueba", telefono: "3001112233" };
    assert.strictEqual((await http("POST", "/api/clientes", tAdmin, { ...base, telefono: "abc" })).status, 400);
    assert.strictEqual((await http("POST", "/api/clientes", tAdmin, { ...base, documento: undefined })).status, 400);
  });
  await prueba("Usuario: contrasena corta, rol invalido y correo invalido -> 400", async () => {
    const base = { id: "T-USR", nombre: "Prueba", email: "t.usr@test.local", password: "ClaveSegura1", rol: "VENDEDOR" };
    assert.strictEqual((await http("POST", "/api/usuarios", tAdmin, { ...base, password: "123" })).status, 400);
    assert.strictEqual((await http("POST", "/api/usuarios", tAdmin, { ...base, rol: "SUPERADMIN" })).status, 400);
    assert.strictEqual((await http("POST", "/api/usuarios", tAdmin, { ...base, email: "sin-arroba" })).status, 400);
  });
  await prueba("Usuario repetido -> 409 (no se crea ninguno)", async () => {
    const r = await http("POST", "/api/usuarios", tAdmin, { id: "ADM-01", nombre: "Dup", email: "dup@test.local", password: "ClaveSegura1", rol: "ADMIN" });
    assert.strictEqual(r.status, 409);
  });

  // ------------------------------------------------------------- Stock
  console.log("== Inventario: descuento atomico ==");
  const idTmp = `T-${Date.now().toString(36)}`.slice(0, 20);
  try {
    await prueba("Se crea una motocicleta temporal con stock 1", async () => {
      assert.strictEqual((await http("POST", "/api/motocicletas", tAdmin, { ...moto, id: idTmp })).status, 201);
    });
    await prueba("15 ventas simultaneas de la ULTIMA unidad: solo 1 pasa, 14 reciben 409", async () => {
      const resp = await Promise.all(
        Array.from({ length: 15 }, () => http("PATCH", `/api/motocicletas/${idTmp}/stock`, tVend, { cantidad: -1 }))
      );
      const codigos = resp.map((r) => r.status);
      assert.strictEqual(codigos.filter((c) => c === 200).length, 1, `aceptadas: ${codigos.join(",")}`);
      assert.strictEqual(codigos.filter((c) => c === 409).length, 14);
      const m = (await http("GET", `/api/motocicletas/${idTmp}`)).json;
      assert.strictEqual(m.stock, 0);
      assert.strictEqual(m.disponible, 0);
    });
    await prueba("Restituir +1 devuelve la disponibilidad", async () => {
      const r = await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tVend, { cantidad: 1 });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual({ stock: r.json.stock, disponible: r.json.disponible }, { stock: 1, disponible: 1 });
    });
    await prueba("Cantidad invalida (0.5, 'abc', 0) -> 400", async () => {
      for (const cantidad of [0.5, "abc", 0, null]) {
        const r = await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tVend, { cantidad });
        assert.strictEqual(r.status, 400, `cantidad=${JSON.stringify(cantidad)} dio ${r.status}`);
      }
    });
    await prueba("nuevoStock invalido (-1, 2.5, 99999999) o junto con cantidad -> 400", async () => {
      for (const cuerpo of [{ nuevoStock: -1 }, { nuevoStock: 2.5 }, { nuevoStock: 99999999 }, { nuevoStock: 3, cantidad: 1 }, {}]) {
        const r = await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tVend, cuerpo);
        assert.strictEqual(r.status, 400, `${JSON.stringify(cuerpo)} dio ${r.status}`);
      }
    });
    await prueba("Descontar mas de lo que hay -> 409 y el stock no cambia", async () => {
      assert.strictEqual((await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tVend, { cantidad: -5 })).status, 409);
      assert.strictEqual((await http("GET", `/api/motocicletas/${idTmp}`)).json.stock, 1);
    });
    await prueba("Motocicleta inexistente -> 404; TECNICO -> 403", async () => {
      assert.strictEqual((await http("PATCH", "/api/motocicletas/NO-EXISTE/stock", tVend, { cantidad: -1 })).status, 404);
      assert.strictEqual((await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tTecn, { cantidad: -1 })).status, 403);
    });
    await prueba("nuevoStock fija el valor y actualiza `disponible`", async () => {
      const r = await http("PATCH", `/api/motocicletas/${idTmp}/stock`, tAdmin, { nuevoStock: 7 });
      assert.deepStrictEqual({ stock: r.json.stock, disponible: r.json.disponible }, { stock: 7, disponible: 1 });
    });
    await prueba("PUT con stock=0 deja la moto no disponible (coherencia)", async () => {
      assert.strictEqual((await http("PUT", `/api/motocicletas/${idTmp}`, tAdmin, { stock: 0 })).status, 200);
      const m = (await http("GET", `/api/motocicletas/${idTmp}`)).json;
      assert.deepStrictEqual({ stock: m.stock, disponible: m.disponible }, { stock: 0, disponible: 0 });
    });
    await prueba("PUT con datos invalidos -> 400", async () => {
      assert.strictEqual((await http("PUT", `/api/motocicletas/${idTmp}`, tAdmin, { precio: -1 })).status, 400);
    });
  } finally {
    const r = await http("DELETE", `/api/motocicletas/${idTmp}`, tAdmin);
    console.log(`     (limpieza: moto temporal ${idTmp} -> ${r.status === 200 ? "borrada" : "NO se pudo borrar (" + r.status + ")"})`);
  }

  console.log(`\nResultado: ${ok} pruebas superadas, ${omitidas} omitidas, 0 con falla.`);
}

main().catch((e) => {
  console.error("\nFALLA:", e.message);
  process.exit(1);
});
