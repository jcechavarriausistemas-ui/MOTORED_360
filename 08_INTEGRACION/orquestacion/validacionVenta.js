const { IntegrationError } = require("../common");

/**
 * Lee el payload del JWT sin verificar la firma. Solo se usa para tomar el `id` y el `rol`
 * como ayuda (validacion rapida y valores por defecto): la verificacion criptografica y la
 * autorizacion real las hacen siempre la API REST y el servicio SOAP en cada llamada.
 */
function decodificarPayloadJwt(tokenJwt) {
  try {
    const limpio = String(tokenJwt || "").replace(/^Bearer\s+/i, "").trim();
    const partes = limpio.split(".");
    if (partes.length !== 3) return {};
    return JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

/**
 * Validacion previa COMUN a la venta orquestada y a la venta coreografiada.
 * No modifica nada: solo consulta (REST) y valida. Si algo no cumple, lanza IntegrationError
 * y el proceso se detiene antes de tocar el inventario o el servicio SOAP.
 *
 *  - cliente existente           -> 404 CLIENTE_NO_ENCONTRADO
 *  - motocicleta existente       -> 404 VEHICULO_NO_ENCONTRADO
 *  - stock suficiente            -> 409 STOCK_INSUFICIENTE
 *  - idVendedor = usuario token  -> 403 IDENTIDAD_NO_COINCIDE (salvo ADMIN)
 *  - montoTotal = precio * cant. -> 400 MONTO_INVALIDO (el precio SIEMPRE lo define el inventario)
 */
async function prepararVenta({ restClient }, datos = {}, tokenJwt) {
  const pasos = [];
  const payloadToken = decodificarPayloadJwt(tokenJwt);
  const idUsuarioToken = String(payloadToken.id || payloadToken.sub || "").trim();

  const idCliente = datos.idCliente ? String(datos.idCliente).trim() : "";
  const idVehiculo = datos.idVehiculo ? String(datos.idVehiculo).trim() : "";
  const idVendedor = datos.idVendedor ? String(datos.idVendedor).trim() : idUsuarioToken;
  const cantidad = datos.cantidad !== undefined ? Number(datos.cantidad) : 1;

  if (!idCliente || !idVehiculo) {
    throw new IntegrationError(
      400,
      "DATOS_INCOMPLETOS",
      "Debe enviar idCliente e idVehiculo para procesar la venta integrada."
    );
  }
  if (!Number.isInteger(cantidad) || cantidad < 1) {
    throw new IntegrationError(
      400,
      "CANTIDAD_INVALIDA",
      "La cantidad debe ser un numero entero mayor o igual a 1."
    );
  }
  if (!idVendedor) {
    throw new IntegrationError(
      400,
      "DATOS_INCOMPLETOS",
      "Debe indicar idVendedor o utilizar un token con claim 'id'."
    );
  }
  // Validacion rapida (el servicio SOAP sigue siendo quien decide): evita llegar a descontar stock.
  if (payloadToken.rol !== "ADMIN" && idVendedor !== idUsuarioToken) {
    throw new IntegrationError(
      403,
      "IDENTIDAD_NO_COINCIDE",
      "idVendedor debe coincidir con el usuario autenticado."
    );
  }

  // Paso 1: el cliente debe existir
  let cliente;
  try {
    cliente = await restClient.obtenerCliente(idCliente, tokenJwt);
    pasos.push({ paso: 1, servicio: "REST", accion: "GET /api/clientes/:id", estado: "OK" });
  } catch (err) {
    if (err.status === 404) {
      throw new IntegrationError(404, "CLIENTE_NO_ENCONTRADO", `El cliente '${idCliente}' no existe en el sistema.`);
    }
    throw err;
  }

  // Paso 2: la motocicleta debe existir y tener stock
  let motocicleta;
  try {
    motocicleta = await restClient.obtenerMotocicleta(idVehiculo, tokenJwt);
    pasos.push({ paso: 2, servicio: "REST", accion: "GET /api/motocicletas/:id", estado: "OK" });
  } catch (err) {
    if (err.status === 404) {
      throw new IntegrationError(404, "VEHICULO_NO_ENCONTRADO", `La motocicleta '${idVehiculo}' no existe en el inventario.`);
    }
    throw err;
  }

  const stockActual = Number(motocicleta.stock ?? 0);
  if (!Boolean(motocicleta.disponible) || stockActual < cantidad) {
    throw new IntegrationError(
      409,
      "STOCK_INSUFICIENTE",
      `No hay stock suficiente para '${idVehiculo}' (stock actual: ${stockActual}, solicitado: ${cantidad}).`,
      { idVehiculo, stockActual, cantidadSolicitada: cantidad }
    );
  }

  // El monto lo define SIEMPRE el precio de inventario (el cliente no puede abaratar la venta).
  const precio = Number(motocicleta.precio);
  if (!Number.isFinite(precio) || precio <= 0) {
    throw new IntegrationError(502, "PRECIO_INVALIDO", `El inventario devolvio un precio invalido para '${idVehiculo}'.`);
  }
  const montoTotal = Math.round(precio * cantidad * 100) / 100;
  if (datos.montoTotal !== undefined && !(Math.abs(Number(datos.montoTotal) - montoTotal) <= 0.01)) {
    throw new IntegrationError(
      400,
      "MONTO_INVALIDO",
      `El monto enviado (${datos.montoTotal}) no coincide con el precio de inventario (${montoTotal}).`,
      { montoEsperado: montoTotal }
    );
  }

  const ventaPayload = {
    idVehiculo,
    idCliente,
    idVendedor,
    montoTotal,
    moneda: datos.moneda || "COP",
    fechaVenta: datos.fechaVenta || new Date().toISOString(),
  };

  return { ventaPayload, cantidad, cliente, motocicleta, stockActual, pasos };
}

module.exports = { decodificarPayloadJwt, prepararVenta };
