// Módulos de Effi Connect que el dueño le puede dar a un empleado o a un proveedor (los socios ven todos los de sus
// tiendas y el dueño ve todo). Cada módulo abre una o varias pantallas del menú.

export const MODULOS = [
  // Tableros por rol: quien tenga uno entra directo a él al abrir el panel (ver tableroInicio).
  { id: "tablero_logistica", nombre: "Tablero de logística", detalle: "Al entrar: guías por estado, rezagadas, sin movimiento, posibles duplicados y remisiones sin guía", rutas: ["/tablero/logistica"] },
  { id: "tablero_comercial", nombre: "Tablero comercial", detalle: "Al entrar: ventas, remisiones, productos y dropshippers que más venden (solo consulta)", rutas: ["/tablero/comercial"] },
  { id: "tablero_gerencia", nombre: "Tablero de gerencia", detalle: "Al entrar: estado general con semáforo (pendientes, guías, ventas, cartera, bancos y nómina)", rutas: ["/tablero/gerencia"] },
  { id: "tablero_contable", nombre: "Tablero administrativo y contable", detalle: "Al entrar: registrar pagos con una foto (gastos, ingresos, anticipos de nómina y transferencias) y ver qué falta contabilizar en Effi", rutas: ["/tablero/contable"] },
  { id: "resumen", nombre: "Datos", detalle: "Ventas, despachos, PyG, utilidad y panel de operación", rutas: ["/", "/operacion"] },
  { id: "global", nombre: "Global", detalle: "Todos los países juntos", rutas: ["/global"] },
  { id: "oficina", nombre: "Disponible en oficina", detalle: "CRM para llamar a los clientes", rutas: ["/oficina"] },
  { id: "guias", nombre: "Guías y En vivo", detalle: "Transportadoras, ciudades y la operación en vivo", rutas: ["/guias", "/en-vivo"] },
  { id: "novedades", nombre: "Novedades", detalle: "Novedades de las guías", rutas: ["/novedades"] },
  { id: "dinero", nombre: "Dinero", detalle: "Wallet y PyG, Wallet en vivo y guías sin liquidar", rutas: ["/dinero", "/wallet-en-vivo", "/sin-liquidar"] },
  { id: "automatizacion", nombre: "Agente", detalle: "Órdenes de venta y novedades del agente", rutas: ["/agente"] },
  { id: "proveeduria", nombre: "Proveeduría", detalle: "Tablero de la proveeduría: ventas a las tiendas, inventario, compras y cartera", rutas: ["/proveeduria"] },
  { id: "fidelizacion", nombre: "Fidelización", detalle: "Bonificaciones, cumpleaños y volumen de envíos de los clientes fidelizados", rutas: ["/fidelizacion"] },
] as const;
export type ModuloId = (typeof MODULOS)[number]["id"];

export type Rol = "owner" | "socio" | "empleado" | "proveedor" | "pendiente" | "rechazado";
export const ROLES: Record<"socio" | "empleado" | "proveedor", { nombre: string; detalle: string }> = {
  socio: { nombre: "Socio", detalle: "Entra a las tiendas de su sociedad y ve todos los módulos" },
  empleado: { nombre: "Empleado", detalle: "Entra a las tiendas que le asignes y solo a los módulos que marques" },
  proveedor: { nombre: "Proveeduría", detalle: "Entra a las cuentas de proveeduría que le asignes, con los módulos que marques" },
};

// Fidelización viene oculta; el dueño la muestra junto a los demás módulos o deja el panel solo con ella (Configuración).
export type ModoFide = "oculto" | "junto" | "solo";
export type Acceso = { rol: Rol; activo: boolean; modulos: string[]; fide?: ModoFide };

export const tieneModulo = (u: Acceso, m: ModuloId) =>
  u.activo && (m === "fidelizacion" ? (u.fide ?? "oculto") !== "oculto" : u.fide !== "solo") && (u.rol === "owner" || u.rol === "socio" || ((u.rol === "empleado" || u.rol === "proveedor") && u.modulos.includes(m)));

// Dueño y socios: pantallas que no se le dan a empleados ni proveedores (p. ej. 📢 Publicidad).
export const esSocio = (u: Acceso) => u.activo && u.fide !== "solo" && (u.rol === "owner" || u.rol === "socio");

// Tablero que se le asignó al usuario (gerencia gana si tiene varios). Solo cuenta si se marcó a mano en sus módulos:
// el dueño y los socios siguen entrando a Datos aunque puedan abrir los tres tableros.
const TABLEROS = ["tablero_gerencia", "tablero_contable", "tablero_logistica", "tablero_comercial"] as const;
export function tableroInicio(u: Acceso) {
  const t = TABLEROS.find((x) => u.modulos.includes(x) && tieneModulo(u, x));
  return t ? MODULOS.find((m) => m.id === t)!.rutas[0] : null;
}

// Primera pantalla a la que el usuario sí puede entrar (para mandarlo ahí si abre una que no tiene).
export function primeraRuta(u: Acceso) {
  const t = tableroInicio(u);
  if (t) return t;
  const m = MODULOS.find((x) => !x.id.startsWith("tablero_") && tieneModulo(u, x.id)) ?? MODULOS.find((x) => tieneModulo(u, x.id));
  return m ? m.rutas[0] : u.fide === "solo" ? "/fidelizacion" : "/glosario";
}
