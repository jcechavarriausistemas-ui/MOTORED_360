/**
 * Pruebas automáticas de la capa de integración (08_INTEGRACION).
 * Levanta:
 *  1) Un servidor REST de pruebas en memoria (emulando 04_API_REST con stock y clientes).
 *  2) El servicio SOAP REAL de 05_API_SOAP/codigo_fuente/server.js.
 *  3) El servidor Fachada de 08_INTEGRACION/patron_fachada/server.js.
 *
 * Uso: npm test (desde 08_INTEGRACION/)
 */
const assert = require("assert");
const crypto = require("crypto");
const http = require("http");
const path = require("path");
const { spawn } = require("child_process");
const { crearServidorFachada } = require("./patron_fachada/server");

const JWT_SECRET = "motored360_test_integracion_secret";

function firmarJwt(payload, secret = JWT_SECRET) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: now, exp: now + 3600 })
  ).toString("base64url");
  const firma = crypto
    .createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");
  return `${header}.${body}.${firma}`;
}

function crearMockApiRest() {
  // bitacoraStock registra cada PATCH de stock; config permite simular fallos de la API REST.
  const bitacoraStock = [];
  const config = { fallarRestitucion: false, fallarDescuento: false };
  const clientes = {
    "CLI-01": { id: "CLI-01", documento: "1094881122", nombre: "Laura Gomez", telefono: "3105551234" },
  };
  const motos = {
    "VEH-01": { id: "VEH-01", marca: "Yamaha", modelo: "MT-03", precio: 28500000, stock: 3, disponible: 1 },
    "VEH-00": { id: "VEH-00", marca: "Suzuki", modelo: "Gixxer", precio: 16900000, stock: 0, disponible: 0 },
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    let bodyRaw = "";
    req.on("data", (c) => (bodyRaw += c));
    req.on("end", () => {
      const body = bodyRaw ? JSON.parse(bodyRaw) : {};
      if (req.method === "GET" && url.pathname === "/api/motocicletas") {
        return send(200, Object.values(motos));
      }
      const mMoto = /^\/api\/motocicletas\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && mMoto) {
        const m = motos[decodeURIComponent(mMoto[1])];
        return m ? send(200, m) : send(404, { error: "Motocicleta no encontrada" });
      }
      const mStock = /^\/api\/motocicletas\/([^/]+)\/stock$/.exec(url.pathname);
      if (req.method === "PATCH" && mStock) {
        const m = motos[decodeURIComponent(mStock[1])];
        if (!m) return send(404, { error: "Motocicleta no encontrada" });
        const delta = Number(body.cantidad || 0);
        bitacoraStock.push({ id: m.id, cantidad: delta });
        if (config.fallarRestitucion && delta > 0) return send(500, { error: "Fallo simulado al restituir" });
        if (config.fallarDescuento && delta < 0) return send(500, { error: "Fallo simulado al descontar" });
        const stockFinal = m.stock + delta;
        if (stockFinal < 0) return send(409, { error: "Stock insuficiente" });
        m.stock = stockFinal;
        m.disponible = stockFinal > 0 ? 1 : 0;
        return send(200, { id: m.id, stock: m.stock, disponible: m.disponible });
      }
      const mCli = /^\/api\/clientes\/([^/]+)$/.exec(url.pathname);
      if (req.method === "GET" && mCli) {
        const c = clientes[decodeURIComponent(mCli[1])];
        return c ? send(200, c) : send(404, { error: "Cliente no encontrado" });
      }
      return send(404, { error: "No encontrado" });
    });
  });

  return { server, motos, bitacoraStock, config };
}

function obtenerPuertoLibre() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function esperarWsdl(wsdlUrl) {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(wsdlUrl);
      if (res.ok) return;
    } catch {
      // esperando arranque del proceso hijo
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("El servicio SOAP real no respondio a tiempo.");
}

async function main() {
  const restMock = crearMockApiRest();
  await new Promise((r) => restMock.server.listen(0, "127.0.0.1", r));
  const restPort = restMock.server.address().port;
  const restUrl = `http://127.0.0.1:${restPort}`;

  const soapPort = await obtenerPuertoLibre();
  const soapUrl = `http://127.0.0.1:${soapPort}/ws/ventas-mantenimiento`;
  const soapServerPath = path.resolve(__dirname, "../05_API_SOAP/codigo_fuente/server.js");

  const soapProc = spawn(process.execPath, [soapServerPath], {
    env: { ...process.env, PORT: String(soapPort), JWT_SECRET, SOAP_SIN_BD: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let fachadaServer;
  try {
    await esperarWsdl(`${soapUrl}?wsdl`);

    fachadaServer = crearServidorFachada({ restUrl, soapUrl });
    await new Promise((r) => fachadaServer.listen(0, "127.0.0.1", r));
    const fachadaPort = fachadaServer.address().port;
    const baseUrl = `http://127.0.0.1:${fachadaPort}`;

    const tokenVendedor = firmarJwt({ id: "VND-01", sub: "VND-01", rol: "VENDEDOR" });
    const tokenTecnico = firmarJwt({ id: "TEC-01", sub: "TEC-01", rol: "TECNICO" });
    const tokenAdmin = firmarJwt({ id: "ADM-01", sub: "ADM-01", rol: "ADMIN" });

    let ok = 0;
    const verificar = async (nombre, fn) => {
      await fn();
      ok++;
      console.log(`OK   ${nombre}`);
    };

    await verificar("1. Healthcheck de Fachada", async () => {
      const r = await fetch(`${baseUrl}/health`);
      assert.strictEqual(r.status, 200);
      const j = await r.json();
      assert.strictEqual(j.ok, true);
    });

    await verificar("2. Fachada rechaza peticion protegida sin JWT (401)", async () => {
      const r = await fetch(`${baseUrl}/ventas-integradas`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idCliente: "CLI-01", idVehiculo: "VEH-01" }),
      });
      assert.strictEqual(r.status, 401);
      const j = await r.json();
      assert.strictEqual(j.codigo, "TOKEN_AUSENTE");
    });

    await verificar("3. Venta orquestada exitosa (REST -> Adaptador/SOAP -> Stock REST)", async () => {
      const r = await fetch(`${baseUrl}/ventas-integradas`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenVendedor}`,
        },
        body: JSON.stringify({ idCliente: "CLI-01", idVehiculo: "VEH-01", cantidad: 1 }),
      });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.venta.estado, "REGISTRADA");
      assert.ok(j.venta.codigoVenta.startsWith("VTA-"));
      assert.strictEqual(j.inventarioActualizado.stock, 2);
      assert.strictEqual(restMock.motos["VEH-01"].stock, 2);
      assert.strictEqual(j.pasos.length, 4);
    });

    await verificar("4. Orquestador aborta si cliente no existe (404) y no descuenta stock", async () => {
      const r = await fetch(`${baseUrl}/ventas-integradas`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenVendedor}`,
        },
        body: JSON.stringify({ idCliente: "CLI-999", idVehiculo: "VEH-01" }),
      });
      assert.strictEqual(r.status, 404);
      const j = await r.json();
      assert.strictEqual(j.codigo, "CLIENTE_NO_ENCONTRADO");
      assert.strictEqual(restMock.motos["VEH-01"].stock, 2);
    });

    await verificar("5. Orquestador aborta por stock insuficiente (409)", async () => {
      const r = await fetch(`${baseUrl}/ventas-integradas`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenVendedor}`,
        },
        body: JSON.stringify({ idCliente: "CLI-01", idVehiculo: "VEH-00" }),
      });
      assert.strictEqual(r.status, 409);
      const j = await r.json();
      assert.strictEqual(j.codigo, "STOCK_INSUFICIENTE");
    });

    await verificar("6. Adaptador traduce SOAP Fault (rol no autorizado -> 403) sin descontar stock", async () => {
      const r = await fetch(`${baseUrl}/ventas-integradas`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenTecnico}`,
        },
        body: JSON.stringify({ idCliente: "CLI-01", idVehiculo: "VEH-01" }),
      });
      assert.strictEqual(r.status, 403);
      const j = await r.json();
      assert.strictEqual(j.codigo, "ROL_NO_AUTORIZADO");
      assert.strictEqual(restMock.motos["VEH-01"].stock, 2);
    });

    await verificar("7. Mantenimiento integrado exitoso (REST + Adaptador/SOAP)", async () => {
      const r = await fetch(`${baseUrl}/mantenimientos-integrados`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenTecnico}`,
        },
        body: JSON.stringify({
          idVehiculo: "VEH-01",
          tipoMantenimiento: "PREVENTIVO",
          descripcion: "Revision 1000 km <garantia & ajuste>",
          kilometraje: 1000,
          costo: 150000,
        }),
      });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.mantenimiento.estado, "PROGRAMADO");
      assert.ok(j.mantenimiento.codigoOrden.startsWith("MNT-"));
    });

    await verificar("8. Coreografia de eventos (VentaConfirmada -> InventarioActualizado + RevisionProgramada)", async () => {
      const r = await fetch(`${baseUrl}/api/integracion/coreografia/venta`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenAdmin}`,
        },
        body: JSON.stringify({
          idCliente: "CLI-01",
          idVehiculo: "VEH-01",
          idVendedor: "VND-01",
          idTecnico: "TEC-01",
          montoTotal: 28500000,
          cantidad: 1,
        }),
      });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.eventoPublicado.tipo, "VentaConfirmada");
      assert.strictEqual(j.reaccionesAsincronas.inventario.tipo, "InventarioActualizado");
      assert.strictEqual(j.reaccionesAsincronas.mantenimiento.tipo, "RevisionProgramada");
      assert.strictEqual(restMock.motos["VEH-01"].stock, 1);
    });

    await verificar("9. Consulta de historial de eventos y catalogo via Fachada", async () => {
      const rEv = await fetch(`${baseUrl}/api/integracion/eventos?limite=10`, {
        headers: { Authorization: `Bearer ${tokenAdmin}` },
      });
      assert.strictEqual(rEv.status, 200);
      const jEv = await rEv.json();
      assert.ok(jEv.total >= 3);

      const rCat = await fetch(`${baseUrl}/api/integracion/catalogo`);
      assert.strictEqual(rCat.status, 200);
      const jCat = await rCat.json();
      assert.strictEqual(jCat.length, 2);
    });

    // ---- Helpers de las pruebas nuevas ----
    const post = (ruta, token, cuerpo) =>
      fetch(`${baseUrl}${ruta}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(cuerpo),
      });
    const reiniciarMoto = (stock) => {
      restMock.motos["VEH-01"].stock = stock;
      restMock.motos["VEH-01"].disponible = stock > 0 ? 1 : 0;
    };
    const llamadasDesde = (n) => restMock.bitacoraStock.slice(n).map((x) => x.cantidad);

    await verificar("10. Compensacion: si SOAP falla tras reservar el stock, se restituye", async () => {
      reiniciarMoto(5);
      const n = restMock.bitacoraStock.length;
      const r = await post("/ventas-integradas", tokenTecnico, { idCliente: "CLI-01", idVehiculo: "VEH-01" });
      assert.strictEqual(r.status, 403);
      const j = await r.json();
      assert.strictEqual(j.codigo, "ROL_NO_AUTORIZADO");
      assert.strictEqual(j.detalles.stockRestituido, true);
      assert.deepStrictEqual(llamadasDesde(n), [-1, 1]);
      assert.strictEqual(restMock.motos["VEH-01"].stock, 5);
    });

    await verificar("11. Si tambien falla la restitucion -> 502 INCONSISTENCIA_INVENTARIO (revision manual)", async () => {
      reiniciarMoto(5);
      restMock.config.fallarRestitucion = true;
      try {
        const r = await post("/ventas-integradas", tokenTecnico, { idCliente: "CLI-01", idVehiculo: "VEH-01" });
        assert.strictEqual(r.status, 502);
        const j = await r.json();
        assert.strictEqual(j.codigo, "INCONSISTENCIA_INVENTARIO");
        assert.strictEqual(j.detalles.requiereCompensacionManual, true);
        assert.strictEqual(j.detalles.cantidadPendienteRestituir, 1);
      } finally {
        restMock.config.fallarRestitucion = false;
        reiniciarMoto(5);
      }
    });

    await verificar("12. Monto manipulado (montoTotal=1) -> 400 MONTO_INVALIDO sin tocar el stock", async () => {
      const n = restMock.bitacoraStock.length;
      const r = await post("/ventas-integradas", tokenVendedor, { idCliente: "CLI-01", idVehiculo: "VEH-01", montoTotal: 1 });
      assert.strictEqual(r.status, 400);
      const j = await r.json();
      assert.strictEqual(j.codigo, "MONTO_INVALIDO");
      assert.strictEqual(j.detalles.montoEsperado, 28500000);
      assert.strictEqual(restMock.bitacoraStock.length, n);
    });

    await verificar("13. Vendedor no puede vender a nombre de otro (403) sin tocar el stock", async () => {
      const n = restMock.bitacoraStock.length;
      const r = await post("/ventas-integradas", tokenVendedor, { idCliente: "CLI-01", idVehiculo: "VEH-01", idVendedor: "ADM-01" });
      assert.strictEqual(r.status, 403);
      const j = await r.json();
      assert.strictEqual(j.codigo, "IDENTIDAD_NO_COINCIDE");
      assert.strictEqual(restMock.bitacoraStock.length, n);
    });

    await verificar("14. Coreografia con cuerpo minimo: vendedor y monto salen del token/inventario", async () => {
      reiniciarMoto(5);
      const r = await post("/api/integracion/coreografia/venta", tokenVendedor, { idCliente: "CLI-01", idVehiculo: "VEH-01" });
      assert.strictEqual(r.status, 201);
      const j = await r.json();
      assert.strictEqual(j.estado, "CONFIRMADA");
      assert.strictEqual(j.venta.idVendedor, "VND-01");
      assert.strictEqual(j.venta.montoTotal, 28500000);
      assert.strictEqual(restMock.motos["VEH-01"].stock, 4);
      assert.ok(j.advertencias.some((a) => a.codigo === "REVISION_NO_PROGRAMADA"));
    });

    await verificar("15. Coreografia: cliente inexistente -> 404 sin registrar venta ni tocar stock", async () => {
      const n = restMock.bitacoraStock.length;
      const r = await post("/api/integracion/coreografia/venta", tokenVendedor, { idCliente: "CLI-999", idVehiculo: "VEH-01" });
      assert.strictEqual(r.status, 404);
      assert.strictEqual((await r.json()).codigo, "CLIENTE_NO_ENCONTRADO");
      assert.strictEqual(restMock.bitacoraStock.length, n);
    });

    await verificar("16. Coreografia: stock insuficiente -> 409 sin registrar la venta", async () => {
      const n = restMock.bitacoraStock.length;
      const r = await post("/api/integracion/coreografia/venta", tokenVendedor, { idCliente: "CLI-01", idVehiculo: "VEH-00" });
      assert.strictEqual(r.status, 409);
      assert.strictEqual((await r.json()).codigo, "STOCK_INSUFICIENTE");
      assert.strictEqual(restMock.bitacoraStock.length, n);
    });

    await verificar("17. Coreografia: si el inventario falla, la respuesta es 502 (no 201)", async () => {
      reiniciarMoto(5);
      restMock.config.fallarDescuento = true;
      try {
        const r = await post("/api/integracion/coreografia/venta", tokenVendedor, { idCliente: "CLI-01", idVehiculo: "VEH-01" });
        assert.strictEqual(r.status, 502);
        const j = await r.json();
        assert.strictEqual(j.codigo, "INCONSISTENCIA_INVENTARIO");
        assert.strictEqual(j.detalles.requiereCompensacion, true);
        assert.ok(j.detalles.codigoVenta.startsWith("VTA-"));
      } finally {
        restMock.config.fallarDescuento = false;
        reiniciarMoto(5);
      }
    });

    await verificar("18. El historial de eventos no expone tokens JWT", async () => {
      const r = await fetch(`${baseUrl}/api/integracion/eventos?limite=100`, {
        headers: { Authorization: `Bearer ${tokenVendedor}` },
      });
      assert.strictEqual(r.status, 200);
      const texto = JSON.stringify(await r.json());
      assert.ok(!texto.includes("eyJ"), "el historial contiene un JWT");
      assert.ok(!/token(Jwt|Mantenimiento)/.test(texto), "el historial contiene campos de token");
    });

    console.log(`\nResultado: ${ok} pruebas de integracion superadas sin fallos.`);
  } finally {
    if (fachadaServer) fachadaServer.close();
    restMock.server.close();
    soapProc.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("Error en pruebas de integracion:", err);
  process.exit(1);
});
