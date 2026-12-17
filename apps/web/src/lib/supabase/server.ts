import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { esSocio, primeraRuta, tieneModulo, type Acceso, type ModoFide, type ModuloId, type Rol } from "@/lib/modulos";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

// Un cliente nuevo por render: usa la sesión del usuario (cookies), así la RLS filtra lo que ve.
export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (toSet) => {
        // En Server Components no se pueden escribir cookies; el proxy refresca la sesión.
        try {
          toSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {}
      },
    },
  });
}

// verComo: el dueño está mirando el panel como otra persona (cookie "ver_como", ver usuarios/acciones.ts).
export type Usuario = Acceso & { id: string; email: string; nombre: string | null; cuentas: string[]; verComo?: { id: string; nombre: string | null; email: string } };
export const COOKIE_VER_COMO = "ver_como";

// Quién es el usuario, su rol, si está activo y la unión de los módulos que tiene en sus cuentas.
// Si es el dueño y eligió "Ver como" a alguien, devuelve el acceso de esa persona (menú, pantallas y pantalla de inicio
// iguales a los suyos). Solo quita permisos: la cookie no sirve para nada a quien no es el dueño.
export const getUsuario = cache(async (): Promise<Usuario | null> => {
  const real = await getUsuarioReal();
  if (real?.rol !== "owner") return real;
  const id = (await cookies()).get(COOKIE_VER_COMO)?.value;
  if (!id || id === real.id) return real;
  const otro = await accesoDe(id);
  return otro ? { ...otro, id: real.id, fide: real.fide, verComo: { id, nombre: otro.nombre, email: otro.email } } : real;
});

// Acceso de otra persona, para "Ver como" (el dueño lee app_usuarios y app_permisos de todos por RLS).
// Solo personas activas con acceso aprobado; si no, null y el dueño sigue con su propia vista.
export async function accesoDe(id: string) {
  const supabase = await createClient();
  const [{ data: u }, { data: permisos }] = await Promise.all([
    supabase.from("app_usuarios").select("rol,email,nombre,activo").eq("user_id", id).maybeSingle(),
    supabase.from("app_permisos").select("cuenta,modulos").eq("user_id", id),
  ]);
  if (!u?.activo || !["socio", "empleado", "proveedor"].includes(u.rol as string)) return null;
  return {
    email: (u.email as string) ?? "", nombre: (u.nombre as string | null) ?? null, rol: u.rol as Rol, activo: true,
    modulos: [...new Set((permisos ?? []).flatMap((p) => p.modulos as string[]))],
    cuentas: (permisos ?? []).map((p) => p.cuenta as string),
  };
}

export const getUsuarioReal = cache(async (): Promise<Usuario | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (!sub) return null;
  const [{ data: u }, { data: permisos }, { data: fide }] = await Promise.all([
    supabase.from("app_usuarios").select("rol,email,nombre,activo").eq("user_id", sub).maybeSingle(),
    supabase.from("app_permisos").select("cuenta,modulos").eq("user_id", sub),
    supabase.rpc("app_fidelizacion_modo"),
  ]);
  return {
    id: sub, email: u?.email ?? String(data.claims.email ?? ""), nombre: u?.nombre ?? null,
    rol: (u?.rol ?? "pendiente") as Rol, activo: u?.activo ?? false,
    modulos: [...new Set((permisos ?? []).flatMap((p) => p.modulos as string[]))],
    cuentas: (permisos ?? []).map((p) => p.cuenta as string),
    fide: fide === "junto" || fide === "solo" ? (fide as ModoFide) : "oculto",
  };
});

// Para las páginas: si el usuario no tiene el módulo, lo manda a la primera pantalla que sí puede ver.
export async function exigirModulo(m: ModuloId) {
  const u = await getUsuario();
  if (!u) redirect("/login");
  if (!tieneModulo(u, m)) redirect(primeraRuta(u));
  return u;
}

// Para las pantallas solo de dueño y socios: a los demás los manda a su primera pantalla.
export async function exigirSocio() {
  const u = await getUsuario();
  if (!u) redirect("/login");
  if (!esSocio(u)) redirect(primeraRuta(u));
  return u;
}

// Con el panel en "solo fidelización" las demás pantallas no existen: quien las abra va a fidelización.
export async function fueraDeSoloFidelizacion() {
  const u = await getUsuario();
  if (u?.fide === "solo") redirect("/fidelizacion");
}
