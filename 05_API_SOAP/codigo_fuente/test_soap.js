const soap = require("soap");
const jwt = require("jsonwebtoken");

const URL = "http://localhost:8000/ws/ventas-mantenimiento?wsdl";
const SECRET = process.env.JWT_SECRET || "motored360_secreto_dev";

async function run() {
  const client = await soap.createClientAsync(URL);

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
    console.log("OK (rechazado sin token):", err.root?.Envelope?.Body?.Fault?.faultstring || err.message);
  }

  const tokenValido = jwt.sign({ sub: "usr-1", rol: "VENDEDOR" }, SECRET, { expiresIn: "1h" });
  client.addSoapHeader({ TokenHeader: tokenValido });

  const [ventaRes] = await client.RegistrarVentaAsync({
    idVehiculo: "VEH-01",
    idCliente: "CLI-01",
    idVendedor: "VND-01",
    montoTotal: 85000000,
    moneda: "COP",
    fechaVenta: new Date().toISOString(),
  });
  console.log("OK (venta con token):", ventaRes);

  const tokenTecnico = jwt.sign({ sub: "tec-1", rol: "TECNICO" }, SECRET, { expiresIn: "1h" });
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
}

run().catch((e) => console.error(e));
