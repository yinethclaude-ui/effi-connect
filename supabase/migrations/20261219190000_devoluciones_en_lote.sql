-- Revisión de devoluciones en lote: logística marca varias guías devueltas a la vez con el mismo resultado y nota.
create or replace function public.logistica_revisar_devoluciones(p_cuenta text, p_claves text[], p_resultado text, p_nota text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare v_user text; n int;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica']::text[]))) then
    raise exception 'Sin permiso para revisar devoluciones en %', p_cuenta;
  end if;
  if p_resultado not in ('inventario', 'baja', 'reproceso') then raise exception 'Resultado no válido'; end if;
  if p_resultado in ('baja', 'reproceso') and length(btrim(coalesce(p_nota, ''))) < 5 then
    raise exception 'Escribe en la nota qué tenían las prendas';
  end if;
  if coalesce(cardinality(p_claves), 0) = 0 then raise exception 'Selecciona al menos una devolución'; end if;
  if cardinality(p_claves) > 2000 then raise exception 'Máximo 2.000 devoluciones a la vez'; end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  insert into public.logistica_devoluciones (cuenta, clave, resultado, nota, usuario_id, usuario, creado_en)
  select p_cuenta, g.empresa || '-' || g.sucursal || '-' || g.id, p_resultado, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid(), v_user, now()
  from public.effi_guias g
  where g.cuenta = p_cuenta and (g.empresa || '-' || g.sucursal || '-' || g.id) = any (p_claves)
  on conflict (cuenta, clave) do update set resultado = excluded.resultado, nota = excluded.nota, usuario_id = excluded.usuario_id,
    usuario = excluded.usuario, creado_en = excluded.creado_en
  where logistica_devoluciones.cuenta = excluded.cuenta;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.logistica_revisar_devoluciones(text, text[], text, text) from public, anon;
grant execute on function public.logistica_revisar_devoluciones(text, text[], text, text) to authenticated;
