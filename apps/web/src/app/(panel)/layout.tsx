import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient, getUsuario } from "@/lib/supabase/server";
import { haceCuanto } from "@/lib/formato";
import { Sidebar } from "@/components/sidebar";
import { SinAcceso } from "@/components/sin-acceso";
import { AgenteFlotante } from "@/components/agente-flotante";
import { tieneModulo } from "@/lib/modulos";
import { NeoFondo } from "@/components/neo";
import { dejarDeVer } from "./usuarios/acciones";

export default async function PanelLayout({ children }: LayoutProps<"/">) {
  const supabase = await createClient();
  // En paralelo: quién es el usuario, cuándo fue el último sync y las sociedades que puede ver.
  const [usuario, { data: ultimo }, { data: cuentas }, { data: lista }] = await Promise.all([
    getUsuario(),
    supabase.rpc("app_ultimo_sync"),
    supabase.from("effi_accounts").select("slug,sociedad,tipo"),
    supabase.from("app_sociedades").select("nombre").order("orden"),
  ]);
  if (!usuario) redirect("/login");
  // Recién registrado (espera aprobación), rechazado o desactivado: no entra al panel.
  if (usuario.rol === "pendiente" || usuario.rol === "rechazado" || !usuario.activo) {
    return <SinAcceso motivo={usuario.rol === "pendiente" ? "pendiente" : "sin_acceso"} nombre={usuario.nombre} email={usuario.email} />;
  }
  // "Ver como": el menú se arma con las cuentas de esa persona (el dueño, por RLS, ve todas).
  const ve = usuario.verComo && usuario.rol !== "socio" ? (cuentas ?? []).filter((c) => usuario.cuentas.includes(c.slug as string)) : cuentas;
  const sociedades = [...new Set((ve ?? []).map((c) => c.sociedad as string))];
  const sociedad = sociedades.join(" · ") || "Sin tiendas asignadas";
  // El dueño escoge qué sociedad mira (todas o una sociedad); los demás ven solo la suya.
  const esOwner = usuario.rol === "owner";
  const [{ data: yo }, { count: porAceptar }] = esOwner
    ? await Promise.all([
      supabase.from("app_usuarios").select("sociedad_vista").eq("user_id", usuario.id).maybeSingle(),
      // Registros nuevos que esperan que el dueño los acepte (se avisan en "Solo para ti").
      supabase.from("app_usuarios").select("user_id", { count: "exact", head: true }).eq("rol", "pendiente"),
    ])
    : [{ data: null }, { count: 0 }];
  const opciones = esOwner ? (lista ?? []).map((x) => x.nombre as string) : null;

  // Panel con fidelización a la vista: estilo "neo" (vidrio, neón y movimiento).
  const neo = usuario.fide === "solo" || usuario.fide === "junto";

  return (
    <div className={`lg:flex ${neo ? "neo" : ""}`}>
      {neo && <NeoFondo />}
      <Suspense>
        <Sidebar acceso={usuario} email={usuario.email} sociedad={sociedad} ultimoSync={haceCuanto(ultimo as string | null)}
          sociedades={opciones} vista={(yo?.sociedad_vista as string | null) ?? null} porAceptar={porAceptar ?? 0}
          conProveeduria={(ve ?? []).some((c) => c.tipo === "proveeduria")}
          soloProveeduria={!!ve?.length && ve.every((c) => c.tipo === "proveeduria")} />
      </Suspense>
      {tieneModulo(usuario, "automatizacion") && <AgenteFlotante esOwner={esOwner} />}
      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 pb-16 max-w-[1400px]">
        {usuario.verComo && (
          <form action={dejarDeVer} className="sticky top-0 z-30 -mx-4 sm:-mx-6 lg:-mx-8 mb-2 flex flex-wrap items-center gap-3 border-b border-amber/40 bg-amber/15 px-4 sm:px-6 lg:px-8 py-2 text-sm backdrop-blur">
            <span>👁️ Estás viendo el panel como <b>{usuario.verComo.nombre ?? usuario.verComo.email}</b>: su menú y su pantalla de inicio.</span>
            <button type="submit" className="ml-auto rounded-full bg-amber px-3 py-1 text-xs font-bold text-black">Volver a mi vista</button>
          </form>
        )}
        {children}
      </main>
    </div>
  );
}
