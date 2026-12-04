/**
 * Pruebas de extremo a extremo contra la PILA REAL (sin mocks).
 * Requiere tener corriendo: MySQL/MariaDB con 03_BASE_DATOS/motored360.sql, la API REST (3000),
 * la API SOAP (8000) y la Fachada (4000), todas con el mismo JWT_SECRET.
 *
 * Uso:  npm run test:real
 * Variables opcionales: FACHADA_URL (http://localhost:4000), TEST_PASSWORD (password),
 *   TEST_EMAIL_ADMIN / TEST_EMAIL_VENDEDOR / TEST_EMAIL_TECNICO.
 * Aviso: las pruebas registran ventas reales y descuentan stock de VEH-02; recarga el SQL para reiniciar.
 */
const assert = require("assert");

const BASE = process.env.FACHADA_URL || "http://localhost:4000";
const PASS = process.env.TEST_PASSWORD || "password";
const EMAIL = {
  admin: process.env.TEST_EMAIL_ADMIN || "admin@motored360.com",
  vendedor: process.env.TEST_EMAIL_VENDEDOR || "vendedor@motored360.com",
  tecnico: process.env.TEST_EMAIL_TECNICO || "tecnico@motored360.com",
};
const MOTO = "VEH-02";

async function http(metodo, ruta, token, cuerpo) {
  const res = await fetch(`${BASE}${ruta}`, {
    method: metodo,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  return { status: res.status, json };
}
const login = async (email) => {
  const r = await http("POST", "/api/integracion/login", null, { email, password: PASS });
  assert.strictEqual(r.status, 200, `login de ${email} fallo (${r.status}); revisa TEST_PASSWORD`);
  return r.json.token;
};
const stock = async () => (await http("GET", `/api/integracion/catalogo/${MOTO}`)).json.stock;

let ok = 0;
async function prueba(nombre, fn) {
  await fn();
  ok++;
  console.log(`OK   ${nombre}`);
}

async function main() {
  const h = await http("GET", "/health");
  assert.strictEqual(h.status, 200, "La Fachada no responde en " + BASE);
  const tAdmin = await login(EMAIL.admin);
  const tVend = await login(EMAIL.vendedor);
  const tTecn = await login(EMAIL.tecnico);
  const V = { idCliente: "CLI-01", idVehiculo: MOTO };

  await prueba("Venta orquestada: 201 y el stock baja en 1", async () => {
    const antes = await stock();
    const r = await http("POST", "/ventas-integradas", tVend, V);
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.venta.estado, "REGISTRADA");
    assert.strictEqual(await stock(), antes - 1);
  });
  await prueba("Monto manipulado -> 400 MONTO_INVALIDO y stock intacto", async () => {
    const antes = await stock();
    const r = await http("POST", "/ventas-integradas", tVend, { ...V, montoTotal: 1 });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.json.codigo, "MONTO_INVALIDO");
    assert.strictEqual(await stock(), antes);
  });
  await prueba("Cliente inexistente -> 404", async () => {
    assert.strictEqual((await http("POST", "/ventas-integradas", tVend, { ...V, idCliente: "CLI-999" })).status, 404);
  });
  await prueba("Moto inexistente -> 404", async () => {
    assert.strictEqual((await http("POST", "/ventas-integradas", tVend, { ...V, idVehiculo: "NO" })).status, 404);
  });
  await prueba("Stock insuficiente (cantidad 999) -> 409", async () => {
    const r = await http("POST", "/ventas-integradas", tVend, { ...V, cantidad: 999 });
    assert.strictEqual(r.status, 409);
    assert.strictEqual(r.json.codigo, "STOCK_INSUFICIENTE");
  });
  await prueba("Sin token -> 401", async () => {
    assert.strictEqual((await http("POST", "/ventas-integradas", null, V)).status, 401);
  });
  await prueba("TECNICO no puede vender -> 403 y stock intacto", async () => {
    const antes = await stock();
    assert.strictEqual((await http("POST", "/ventas-integradas", tTecn, V)).status, 403);
    assert.strictEqual(await stock(), antes);
  });
  await prueba("Vendedor a nombre de otro -> 403 IDENTIDAD_NO_COINCIDE", async () => {
    const r = await http("POST", "/ventas-integradas", tVend, { ...V, idVendedor: "ADM-01" });
    assert.strictEqual(r.status, 403);
    assert.strictEqual(r.json.codigo, "IDENTIDAD_NO_COINCIDE");
  });
  await prueba("Mantenimiento integrado con TECNICO -> 201", async () => {
    const r = await http("POST", "/mantenimientos-integrados", tTecn, { idVehiculo: MOTO, tipoMantenimiento: "PREVENTIVO", kilometraje: 1000, costo: 100000 });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.mantenimiento.estado, "PROGRAMADO");
  });
  await prueba("Mantenimiento con VENDEDOR -> 403", async () => {
    const r = await http("POST", "/mantenimientos-integrados", tVend, { idVehiculo: MOTO });
    assert.strictEqual(r.status, 403);
  });
  await prueba("Coreografia con cuerpo minimo -> 201 CONFIRMADA y stock baja en 1", async () => {
    const antes = await stock();
    const r = await http("POST", "/api/integracion/coreografia/venta", tVend, V);
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.estado, "CONFIRMADA");
    assert.ok(r.json.advertencias.some((a) => a.codigo === "REVISION_NO_PROGRAMADA"));
    assert.strictEqual(await stock(), antes - 1);
  });
  await prueba("Coreografia con cliente inexistente -> 404 y stock intacto", async () => {
    const antes = await stock();
    assert.strictEqual((await http("POST", "/api/integracion/coreografia/venta", tVend, { ...V, idCliente: "CLI-999" })).status, 404);
    assert.strictEqual(await stock(), antes);
  });
  await prueba("Coreografia con stock insuficiente -> 409", async () => {
    assert.strictEqual((await http("POST", "/api/integracion/coreografia/venta", tVend, { ...V, cantidad: 999 })).status, 409);
  });
  await prueba("Coreografia con ADMIN e idTecnico programa la revision", async () => {
    const r = await http("POST", "/api/integracion/coreografia/venta", tAdmin, { ...V, idTecnico: "TEC-01" });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.json.reaccionesAsincronas.mantenimiento.tipo, "RevisionProgramada");
    assert.deepStrictEqual(r.json.advertencias, []);
  });
  await prueba("El historial de eventos no expone tokens", async () => {
    const r = await http("GET", "/api/integracion/eventos?limite=100", tVend);
    assert.strictEqual(r.status, 200);
    assert.ok(!JSON.stringify(r.json).includes("eyJ"));
  });

  console.log(`\nResultado: ${ok} pruebas contra la pila real superadas sin fallos.`);
}

main().catch((e) => {
  console.error("FALLA:", e.message);
  process.exit(1);
});
