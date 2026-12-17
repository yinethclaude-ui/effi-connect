"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_VER_COMO, accesoDe, getUsuarioReal } from "@/lib/supabase/server";
import { primeraRuta, tableroInicio } from "@/lib/modulos";

// "Ver como": el dueño mira el panel con el menú, las pantallas y la pantalla de inicio de otra persona, sin su clave.
// Solo el dueño puede activarlo; dura 2 horas o hasta que pulse "Volver a mi vista".
export async function verComo(userId: string) {
  const real = await getUsuarioReal();
  if (real?.rol !== "owner") throw new Error("Solo el dueño puede ver el panel como otra persona");
  const otro = await accesoDe(userId);
  if (!otro) throw new Error("Esa persona no tiene un acceso activo");
  (await cookies()).set(COOKIE_VER_COMO, userId, { httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 2 * 60 * 60 });
  redirect(tableroInicio(otro) ?? primeraRuta(otro));
}

export async function dejarDeVer() {
  (await cookies()).delete(COOKIE_VER_COMO);
  redirect("/usuarios");
}
