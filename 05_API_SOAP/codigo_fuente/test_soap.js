// Pruebas automaticas del servicio SOAP. Uso: node server.js (en otra terminal) y luego npm test
require("dotenv").config();
const soap = require("soap");
const jwt = require("jsonwebtoken");

<<<<<<< HEAD
const URL = process.env.SOAP_URL || `http://localhost:${process.env.PORT || 8000}/ws/ventas-mantenimiento?wsdl`;
const SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  console.error("Falta JWT_SECRET en el .env (debe ser el mismo que usa el servidor).");
  process.exit(1);
}

const token = (payload, opts = { expiresIn: "1h" }, secret = SECRET) => jwt.sign(payload, secret, opts);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const tokenAlgNone = `${b64({ alg: "none", typ: "JWT" })}.${b64({ id: "ADM-01", rol: "ADMIN" })}.`;

const venta = () => ({
  idVehiculo: "VEH-01", idCliente: "CLI-01", idVendedor: "VND-01",
  montoTotal: 85000000, moneda: "COP", fechaVenta: new Date().toISOString(),
});
const mant = () => ({
  idVehiculo: "VEH-01", idTecnico: "TEC-01", tipoMantenimiento: "PREVENTIVO",
  descripcion: "Revision general", kilometraje: 15000, costo: 450000, fechaProgramada: new Date().toISOString(),
});

const vend = () => token({ id: "VND-01", rol: "VENDEDOR" });
const tecn = () => token({ id: "TEC-01", rol: "TECNICO" });
const admin = () => token({ id: "ADM-01", rol: "ADMIN" });

let ok = 0, fallos = 0;
const registrar = (pasa, nombre, detalle = "") => {
  pasa ? ok++ : fallos++;
  console.log(`${pasa ? "OK   " : "FALLA"} ${nombre}${pasa ? "" : "  -> " + detalle}`);
};

async function main() {
  const client = await soap.createClientAsync(URL);

  async function llamar(op, args, tok) {
    client.clearSoapHeaders();
    if (tok !== undefined) client.addSoapHeader({ TokenHeader: tok });
    return client[`${op}Async`](args);
  }
  async function esperaExito(nombre, op, args, tok, campo, valor) {
    try {
      const [r] = await llamar(op, args, tok);
      registrar(r[campo] === valor, nombre, `se esperaba ${campo}=${valor} y llego ${JSON.stringify(r)}`);
    } catch (e) { registrar(false, nombre, `fault inesperado: ${(e.message || "").slice(0, 90)}`); }
  }
  async function esperaFault(nombre, op, args, tok, codigo) {
    try {
      await llamar(op, args, tok);
      registrar(false, nombre, "el servicio acepto una peticion que debia rechazar");
    } catch (e) {
      const cuerpo = String(e.body || "");
      registrar(cuerpo.includes(`<codigo>${codigo}</codigo>`), nombre, `se esperaba ${codigo}; llego: ${(e.message || "").slice(0, 80)}`);
    }
  }

  console.log("== Peticiones validas ==");
  await esperaExito("Venta con token VENDEDOR", "RegistrarVenta", venta(), vend(), "estado", "REGISTRADA");
  await esperaExito("Venta con token ADMIN a nombre de un vendedor", "RegistrarVenta", venta(), admin(), "estado", "REGISTRADA");
  await esperaExito("Venta con prefijo 'Bearer '", "RegistrarVenta", venta(), "Bearer " + vend(), "estado", "REGISTRADA");
  await esperaExito("Mantenimiento con token TECNICO", "RegistrarMantenimiento", mant(), tecn(), "estado", "PROGRAMADO");

  console.log("== Autenticacion ==");
  await esperaFault("Sin token", "RegistrarVenta", venta(), undefined, "TOKEN_AUSENTE");
  await esperaFault("Token firmado con otro secreto", "RegistrarVenta", venta(), token({ id: "VND-01", rol: "VENDEDOR" }, { expiresIn: "1h" }, "otro_secreto"), "TOKEN_INVALIDO");
  await esperaFault("Token expirado", "RegistrarVenta", venta(), token({ id: "VND-01", rol: "VENDEDOR" }, { expiresIn: -10 }), "TOKEN_INVALIDO");
  await esperaFault("Token con alg none", "RegistrarVenta", venta(), tokenAlgNone, "TOKEN_INVALIDO");
  await esperaFault("Texto que no es un JWT", "RegistrarVenta", venta(), "esto-no-es-un-token", "TOKEN_INVALIDO");

  console.log("== Autorizacion por rol ==");
  await esperaFault("Token sin claim 'rol'", "RegistrarVenta", venta(), token({ id: "VND-01" }), "ROL_NO_AUTORIZADO");
  await esperaFault("VENDEDOR no puede registrar mantenimiento", "RegistrarMantenimiento", mant(), vend(), "ROL_NO_AUTORIZADO");
  await esperaFault("TECNICO no puede registrar venta", "RegistrarVenta", venta(), tecn(), "ROL_NO_AUTORIZADO");
  await esperaFault("Rol inexistente (ASESOR) en mantenimiento", "RegistrarMantenimiento", mant(), token({ id: "ASE-01", rol: "ASESOR" }), "ROL_NO_AUTORIZADO");

  console.log("== Identidad (vendedor/tecnico salen del token) ==");
  await esperaFault("VENDEDOR registra venta a nombre de otro", "RegistrarVenta", { ...venta(), idVendedor: "ADM-01" }, vend(), "IDENTIDAD_NO_COINCIDE");
  await esperaFault("TECNICO programa mantenimiento a nombre de otro", "RegistrarMantenimiento", { ...mant(), idTecnico: "TEC-99" }, tecn(), "IDENTIDAD_NO_COINCIDE");

  console.log("== Validacion de datos ==");
  await esperaFault("Monto negativo", "RegistrarVenta", { ...venta(), montoTotal: -500 }, vend(), "DATOS_INVALIDOS");
  await esperaFault("Monto cero", "RegistrarVenta", { ...venta(), montoTotal: 0 }, vend(), "DATOS_INVALIDOS");
  await esperaFault("Monto que no es numero", "RegistrarVenta", { ...venta(), montoTotal: "abc" }, vend(), "DATOS_INVALIDOS");
  await esperaFault("idCliente vacio", "RegistrarVenta", { ...venta(), idCliente: "" }, vend(), "DATOS_INVALIDOS");
  await esperaFault("idVehiculo de mas de 20 caracteres", "RegistrarVenta", { ...venta(), idVehiculo: "X".repeat(21) }, vend(), "DATOS_INVALIDOS");
  await esperaFault("Moneda invalida", "RegistrarVenta", { ...venta(), moneda: "PESOS" }, vend(), "DATOS_INVALIDOS");
  await esperaFault("Fecha de venta invalida", "RegistrarVenta", { ...venta(), fechaVenta: "ayer" }, vend(), "DATOS_INVALIDOS");
  await esperaFault("Kilometraje negativo", "RegistrarMantenimiento", { ...mant(), kilometraje: -1 }, tecn(), "DATOS_INVALIDOS");
  await esperaFault("Costo negativo", "RegistrarMantenimiento", { ...mant(), costo: -1 }, tecn(), "DATOS_INVALIDOS");

  console.log(`\nResultado: ${ok} pruebas correctas, ${fallos} con falla.`);
  process.exit(fallos ? 1 : 0);
}

main().catch((e) => {
  console.error("No se pudo ejecutar las pruebas (esta corriendo 'node server.js'?):", e.message);
  process.exit(1);
});
=======
const URL = "http://localhost:8000/ws/ventas-mantenimiento?wsdl";
const SECRET = process.env.JWT_SECRET || "motored360_secreto_dev";

async function run() {
  const client = await soap.createClientAsync(URL);

  // 1. Rechazo sin token
  try {
    await client.RegistrarVentaAsync({
      idVehiculo: "VEH-01",
      idCliente: "CLI-01",
      idVendedor: "VND-01",
      montoTotal: 85000000,
      moneda: "COP",
      fechaVenta: new Date().toISOString(),
    });
    console.error("ERROR: Se permitio la venta sin token");
  } catch (err) {
    console.log(
      "OK (rechazado sin token):",
      err.root?.Envelope?.Body?.Fault?.faultstring || err.message
    );
  }

  // 2. Rechazo por rol no autorizado (TECNICO intentando registrar venta)
  const tokenTecnico = jwt.sign({ sub: "tec-1", rol: "TECNICO" }, SECRET, {
    expiresIn: "1h",
  });
  client.clearSoapHeaders();
  client.addSoapHeader({ TokenHeader: tokenTecnico });

  try {
    await client.RegistrarVentaAsync({
      idVehiculo: "VEH-01",
      idCliente: "CLI-01",
      idVendedor: "VND-01",
      montoTotal: 85000000,
      moneda: "COP",
      fechaVenta: new Date().toISOString(),
    });
    console.error("ERROR: Se permitio la venta con rol TECNICO");
  } catch (err) {
    console.log(
      "OK (rechazado por rol):",
      err.root?.Envelope?.Body?.Fault?.faultstring || err.message
    );
  }

  // 3. Venta exitosa con rol VENDEDOR
  const tokenVendedor = jwt.sign({ sub: "usr-1", rol: "VENDEDOR" }, SECRET, {
    expiresIn: "1h",
  });
  client.clearSoapHeaders();
  client.addSoapHeader({ TokenHeader: tokenVendedor });

  const [ventaRes] = await client.RegistrarVentaAsync({
    idVehiculo: "VEH-01",
    idCliente: "CLI-01",
    idVendedor: "VND-01",
    montoTotal: 85000000,
    moneda: "COP",
    fechaVenta: new Date().toISOString(),
  });
  console.log("OK (venta con token):", ventaRes);

  // 4. Mantenimiento exitoso con rol TECNICO
  client.clearSoapHeaders();
  client.addSoapHeader({ TokenHeader: tokenTecnico });

  const [mantRes] = await client.RegistrarMantenimientoAsync({
    idVehiculo: "VEH-01",
    idTecnico: "TEC-01",
    tipoMantenimiento: "PREVENTIVO",
    descripcion: "Revision general",
    kilometraje: 15000,
    costo: 350000,
    fechaProgramada: new Date().toISOString(),
  });
  console.log("OK (mantenimiento con token):", mantRes);

  // 5. Consulta de historial RF08
  const [histRes] = await client.ConsultarHistorialMantenimientoAsync({
    idVehiculo: "VEH-01",
  });
  console.log("OK (historial RF08):", histRes);
}

run().catch((e) => console.error(e));
>>>>>>> 28ee611 (feat(seguridad): verifica autorizacion RBAC en SOAP y estandariza REST y politicas)
