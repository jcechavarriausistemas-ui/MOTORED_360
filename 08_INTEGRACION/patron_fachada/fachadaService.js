const { IntegrationError } = require("../common");
const { SoapVentasMantenimientoAdapter } = require("../patron_adaptador/soapAdapter");
const { RestClientesInventarioClient } = require("../orquestacion/restClient");
const { BusEventosMotored360 } = require("../orquestacion/coreografiaEventos");
const { OrquestadorVentas } = require("../orquestacion/orquestadorVentas");

/**
 * Patrón Fachada (FachadaMotored360):
 * Provee una interfaz única y simplificada sobre múltiples subsistemas heterogéneos
 * (API REST de inventario/clientes, Servicio SOAP de ventas/mantenimiento, Adaptador,
 * Orquestador y Bus de Eventos), desacoplando al cliente final de los protocolos internos.
 */
class FachadaMotored360 {
  constructor(opciones = {}) {
    this.restClient =
      opciones.restClient ||
      new RestClientesInventarioClient({ restUrl: opciones.restUrl });
    this.soapAdapter =
      opciones.soapAdapter ||
      new SoapVentasMantenimientoAdapter({ soapUrl: opciones.soapUrl });
    this.busEventos =
      opciones.busEventos ||
      new BusEventosMotored360({
        restClient: this.restClient,
        soapAdapter: this.soapAdapter,
      });
    this.orquestador =
      opciones.orquestador ||
      new OrquestadorVentas({
        restClient: this.restClient,
        soapAdapter: this.soapAdapter,
        busEventos: this.busEventos,
      });
  }

  estadoServicio() {
    return {
      ok: true,
      servicio: "MOTORED_360 Capa de Integracion (Fachada + Adaptador + Orquestador)",
      subsistemas: {
        apiRest: this.restClient.baseUrl,
        apiSoap: this.soapAdapter.soapUrl,
      },
    };
  }

  async iniciarSesion(credenciales) {
    if (!credenciales || !credenciales.email || !credenciales.password) {
      throw new IntegrationError(
        400,
        "DATOS_INCOMPLETOS",
        "Debe enviar email y password."
      );
    }
    return this.restClient.login(credenciales);
  }

  obtenerCatalogo(tokenJwt) {
    return this.restClient.listarMotocicletas(tokenJwt);
  }

  obtenerMotocicleta(idVehiculo, tokenJwt) {
    return this.restClient.obtenerMotocicleta(idVehiculo, tokenJwt);
  }

  obtenerClientes(tokenJwt) {
    return this.restClient.listarClientes(tokenJwt);
  }

  obtenerCliente(idCliente, tokenJwt) {
    return this.restClient.obtenerCliente(idCliente, tokenJwt);
  }

  registrarVentaIntegrada(datosVenta, tokenJwt) {
    return this.orquestador.ejecutarVentaOrquestada(datosVenta, tokenJwt);
  }

  registrarMantenimientoIntegrado(datosMantenimiento, tokenJwt) {
    return this.orquestador.ejecutarMantenimientoIntegrado(datosMantenimiento, tokenJwt);
  }

  ejecutarVentaCoreografiada(datosVenta, tokenJwt) {
    return this.busEventos.ejecutarCoreografiaVenta(datosVenta, tokenJwt);
  }

  obtenerEventos(limite) {
    return this.busEventos.obtenerHistorial(limite);
  }
}

module.exports = {
  FachadaMotored360,
};
