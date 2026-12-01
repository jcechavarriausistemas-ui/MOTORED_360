# Simulacion de Registro y Descubrimiento UDDI - Motored360 (RA1)

Este documento simula el ciclo de vida de publicacion (Publish API) y consulta/descubrimiento (Inquiry API) del servicio web SOAP VentasMantenimientoService dentro de un registro UDDI v3.

## 1. Registro del Servicio en UDDI (Publish API)

### A. Registro de la Entidad de Negocio (businessEntity)
<save_business xmlns="urn:uddi-org:api_v3">
  <authInfo>authtoken:motored360-admin-01</authInfo>
  <businessEntity businessKey="uddi:motored360.com:business:concesionario">
    <name xml:lang="es">Motored360 S.A.S.</name>
    <description xml:lang="es">Plataforma integral de gestion comercial y mantenimiento automotriz</description>
    <contacts><contact useType="Soporte Tecnico"><personName>Juan Sebastian Bueno</personName><email>soporte.soap@motored360.com</email></contact></contacts>
  </businessEntity>
</save_business>

### B. Registro del Modelo Tecnico WSDL (tModel)
<save_tModel xmlns="urn:uddi-org:api_v3">
  <authInfo>authtoken:motored360-admin-01</authInfo>
  <tModel tModelKey="uddi:motored360.com:tmodel:ventasmantenimiento-wsdl">
    <name>VentasMantenimientoPortType</name>
    <overviewDoc><overviewURL useType="wsdlInterface">http://localhost:8000/ws/ventas-mantenimiento?wsdl</overviewURL></overviewDoc>
  </tModel>
</save_tModel>

### C. Registro del Servicio y Endpoint (businessService + bindingTemplate)
<save_service xmlns="urn:uddi-org:api_v3">
  <authInfo>authtoken:motored360-admin-01</authInfo>
  <businessService serviceKey="uddi:motored360.com:service:ventas-mantenimiento" businessKey="uddi:motored360.com:business:concesionario">
    <name xml:lang="es">VentasMantenimientoService</name>
    <bindingTemplates><bindingTemplate bindingKey="uddi:motored360.com:binding:soap-http">
      <accessPoint useType="endPoint">http://localhost:8000/ws/ventas-mantenimiento</accessPoint>
      <tModelInstanceDetails><tModelInstanceInfo tModelKey="uddi:motored360.com:tmodel:ventasmantenimiento-wsdl"/></tModelInstanceDetails>
    </bindingTemplate></bindingTemplates>
  </businessService>
</save_service>

## 2. Descubrimiento del Servicio en UDDI (Inquiry API)

### A. Busqueda por nombre (find_service)
<find_service xmlns="urn:uddi-org:api_v3" businessKey="uddi:motored360.com:business:concesionario">
  <name xml:lang="es">%VentasMantenimiento%</name>
</find_service>

### B. Respuesta y detalle (serviceList y get_serviceDetail)
El directorio UDDI devuelve el serviceKey `uddi:motored360.com:service:ventas-mantenimiento`. Con `get_serviceDetail`, el consumidor obtiene el accessPoint `http://localhost:8000/ws/ventas-mantenimiento` y el WSDL `http://localhost:8000/ws/ventas-mantenimiento?wsdl` para invocar las operaciones.
