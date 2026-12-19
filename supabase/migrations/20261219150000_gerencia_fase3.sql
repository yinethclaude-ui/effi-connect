-- Gerencia, fase 3 del documento de cambios (lo que la gerencia ya definió).
--
--  * tablero_parametros: valores de operación que no son semáforos (costo y paquetes por turno de empaque, umbral de
--    devolución por dropshipper, días para revisar una devolución). Los define la gerencia; nunca van en el código.
--  * gerencia_gastos_fijos: gastos fijos del mes con sus días de pago (punto de equilibrio y caja proyectada). Son
--    datos de la empresa: se guardan en la base, nunca en el repositorio.
--  * logistica_devoluciones: lo que logística decidió con cada devolución recibida (de vuelta al inventario, de baja o
--    a reproceso). Effi no lo registra por la integración.
--  * tablero_logistica_extra: flujo del día por corte, pendientes por empacar, devoluciones en pesos y su estado,
--    columnas nuevas por transportadora, peores ciudades, transportadora por dropshipper y devolución por dropshipper.
--  * gerencia_finanzas: recaudo contraentrega que todavía tiene Effi (por antigüedad), pedidos y prendas del periodo
--    y los gastos fijos.

-- ───────── 1. Parámetros de operación ─────────
create table if not exists public.tablero_parametros (
  cuenta text not null references public.effi_accounts (slug),
  clave text not null,
  valor numeric not null,
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, clave)
);
alter table public.tablero_parametros enable row level security;

create or replace function public.tablero_parametros_leer(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(p.clave, p.valor), '{}'::jsonb)
  from public.tablero_parametros p
  where p.cuenta = p_cuenta
    and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_comercial', 'tablero_gerencia']::text[]));
$$;
revoke all on function public.tablero_parametros_leer(text) from public, anon;
grant execute on function public.tablero_parametros_leer(text) to authenticated;

-- p_valores: {"costo_turno_empaque": 1000, "paquetes_turno": null, ...}. Un valor vacío se borra.
create or replace function public.tablero_parametros_guardar(p_cuenta text, p_valores jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_user text; n int := 0; k text; v jsonb;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia puede cambiar los parámetros de %', p_cuenta;
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  for k, v in select * from jsonb_each(coalesce(p_valores, '{}'::jsonb)) loop
    if jsonb_typeof(v) = 'null' or nullif(v #>> '{}', '') is null then
      delete from public.tablero_parametros where cuenta = p_cuenta and clave = k;
    else
      insert into public.tablero_parametros (cuenta, clave, valor, actualizado_por, actualizado_en)
      values (p_cuenta, k, (v #>> '{}')::numeric, v_user, now())
      on conflict (cuenta, clave) do update set valor = excluded.valor, actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en
      where tablero_parametros.valor is distinct from excluded.valor;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.tablero_parametros_guardar(text, jsonb) from public, anon;
grant execute on function public.tablero_parametros_guardar(text, jsonb) to authenticated;

-- ───────── 2. Gastos fijos del mes (con días de pago) ─────────
create table if not exists public.gerencia_gastos_fijos (
  cuenta text not null references public.effi_accounts (slug),
  concepto text not null check (length(btrim(concepto)) > 0),
  monto numeric not null check (monto >= 0),     -- en la moneda de la cuenta, por mes
  dias smallint[] not null default '{}',          -- días del mes en que se paga (se reparte por igual); vacío = sin fecha
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, concepto)
);
alter table public.gerencia_gastos_fijos enable row level security;

create or replace function public.gerencia_gastos_fijos_leer(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('concepto', g.concepto, 'monto', g.monto, 'dias', to_jsonb(g.dias),
    'por', g.actualizado_por, 'en', g.actualizado_en) order by g.monto desc, g.concepto), '[]'::jsonb)
  from public.gerencia_gastos_fijos g
  where g.cuenta = p_cuenta and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]));
$$;
revoke all on function public.gerencia_gastos_fijos_leer(text) from public, anon;
grant execute on function public.gerencia_gastos_fijos_leer(text) to authenticated;

-- Reemplaza la lista completa: p_gastos = [{"concepto": "Arriendo", "monto": 1000, "dias": [5]}, ...].
create or replace function public.gerencia_gastos_fijos_guardar(p_cuenta text, p_gastos jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_user text; n int;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia puede cambiar los gastos fijos de %', p_cuenta;
  end if;
  if jsonb_typeof(coalesce(p_gastos, '[]'::jsonb)) <> 'array' then raise exception 'Lista de gastos no válida'; end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  delete from public.gerencia_gastos_fijos where cuenta = p_cuenta;
  insert into public.gerencia_gastos_fijos (cuenta, concepto, monto, dias, actualizado_por, actualizado_en)
  select p_cuenta, btrim(x ->> 'concepto'), (x ->> 'monto')::numeric,
    coalesce(array(select distinct d::smallint from jsonb_array_elements_text(coalesce(x -> 'dias', '[]'::jsonb)) d
                   where d ~ '^\d+$' and d::int between 1 and 31 order by 1), '{}'),
    v_user, now()
  from jsonb_array_elements(coalesce(p_gastos, '[]'::jsonb)) x
  where nullif(btrim(x ->> 'concepto'), '') is not null and nullif(x ->> 'monto', '') is not null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.gerencia_gastos_fijos_guardar(text, jsonb) from public, anon;
grant execute on function public.gerencia_gastos_fijos_guardar(text, jsonb) to authenticated;

-- ───────── 3. Revisión de devoluciones (la hace logística) ─────────
create table if not exists public.logistica_devoluciones (
  cuenta text not null references public.effi_accounts (slug),
  clave text not null,                 -- empresa-sucursal-id de la guía devuelta
  resultado text not null check (resultado in ('inventario', 'baja', 'reproceso')),
  nota text,
  usuario_id uuid,
  usuario text,
  creado_en timestamptz not null default now(),
  primary key (cuenta, clave)
);
alter table public.logistica_devoluciones enable row level security;

create or replace function public.logistica_revisar_devolucion(p_cuenta text, p_clave text, p_resultado text, p_nota text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_user text;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica']::text[]))) then
    raise exception 'Sin permiso para revisar devoluciones en %', p_cuenta;
  end if;
  if p_resultado not in ('inventario', 'baja', 'reproceso') then raise exception 'Resultado no válido'; end if;
  if p_resultado in ('baja', 'reproceso') and length(btrim(coalesce(p_nota, ''))) < 5 then
    raise exception 'Escribe en la nota qué tenía la prenda';
  end if;
  if not exists (select 1 from public.effi_guias g where g.cuenta = p_cuenta and g.empresa || '-' || g.sucursal || '-' || g.id = p_clave) then
    raise exception 'No existe la guía %', p_clave;
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  insert into public.logistica_devoluciones (cuenta, clave, resultado, nota, usuario_id, usuario, creado_en)
  values (p_cuenta, p_clave, p_resultado, nullif(btrim(coalesce(p_nota, '')), ''), auth.uid(), v_user, now())
  on conflict (cuenta, clave) do update set resultado = excluded.resultado, nota = excluded.nota, usuario_id = excluded.usuario_id,
    usuario = excluded.usuario, creado_en = excluded.creado_en
  where logistica_devoluciones.cuenta = excluded.cuenta;
end $$;
revoke all on function public.logistica_revisar_devolucion(text, text, text, text) from public, anon;
grant execute on function public.logistica_revisar_devolucion(text, text, text, text) to authenticated;

-- ───────── 4. Logística: lo que el tablero de cada rol muestra además de tablero_logistica ─────────
-- Cortes de pedidos (hora local): 7:30, 13:30 y 15:30. Un pedido cuenta en el primer corte que viene después de que
-- llegó; lo que llega después de las 15:30 pasa al corte de las 7:30 del día siguiente.
create or replace function public.logistica_corte(p_ts timestamptz, p_tz int) returns text
language sql immutable set search_path = '' as $$
  select case
    when (p_ts + make_interval(mins => p_tz))::time < time '07:30' then '07:30'
    when (p_ts + make_interval(mins => p_tz))::time < time '13:30' then '13:30'
    when (p_ts + make_interval(mins => p_tz))::time < time '15:30' then '15:30'
    else 'siguiente' end;
$$;

create or replace function public.tablero_logistica_extra(p_cuenta text, p_desde date default null, p_hasta date default null)
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_gerencia', 'tablero_comercial']::text[])) as ok
  ),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  hoy as (select (now() + make_interval(mins => (select tz from cta)))::date as d),
  -- Inicio del día de hoy y corte de ayer a las 15:30, en UTC.
  lim as (
    select ((select d from hoy)::timestamp - make_interval(mins => (select tz from cta)))::timestamptz as ini_hoy,
           ((select d from hoy)::timestamp - interval '8 hours 30 minutes' - make_interval(mins => (select tz from cta)))::timestamptz as ini_corte
  ),
  rango as (
    select coalesce(p_hasta, (select d from hoy)) as hasta,
      coalesce(p_desde, (select d from hoy) - 29) as desde
  ),
  rem as (
    select r.*, case when r.id_relacion_despacho is not null then true else false end as con_relacion
    from public.prov_remisiones r where r.cuenta = p_cuenta and (select ok from permitido)
  ),
  rem_td as (select distinct on (transaccion_dropshipping) * from rem where transaccion_dropshipping is not null
             order by transaccion_dropshipping, vigente desc, fecha_trans desc),
  g as (
    select gg.empresa || '-' || gg.sucursal || '-' || gg.id as clave, gg.guia, gg.fecha_trans,
      (gg.fecha_trans + make_interval(mins => (select tz from cta)))::date as dia,
      case when gg.fecha_recaudo is not null then 'ENTREGADO'
           when gg.est_guia_efficommerce is null then 'SIN_ESTADO'
           else public.effi_estado_unificado(gg.est_guia_efficommerce) end as est,
      gg.est_guia_efficommerce, gg.fecha_estado_final, gg.fecha_recaudo, gg.entregada_en, gg.recaudo, gg.valor_recaudo,
      coalesce(gg.ultimo_cambio_estado, gg.fecha_trans) as ultimo_cambio,
      coalesce(gg.nombre_transportadora_efficommerce, gg.nombre_transportadora, 'Sin transportadora') as transportadora,
      coalesce(gg.nombre_empresa_distribuidor, 'Sin dropshipper') as dropshipper,
      nullif(gg.nombre_ciudad_destinatario, '') as ciudad,
      (gg.id_relacion_despacho is not null or coalesce(rt.con_relacion, false)) as con_relacion,
      rt.subtotal as rem_subtotal, rt.detalles as rem_detalles, rt.id_transaccion as remision,
      gg.empresa, gg.sucursal, gg.id
    from public.effi_guias gg
    left join rem_td rt on rt.transaccion_dropshipping = gg.transaccion_dropshipping
    where gg.cuenta = p_cuenta and (select ok from permitido)
      and gg.fecha_anular is null and gg.vigente is not false
      and gg.fecha_trans >= (least((select desde from rango), (select d from hoy) - 150))::timestamptz - interval '1 day'
  ),
  gp as (select * from g where dia between (select desde from rango) and (select hasta from rango) and est not in ('EXCLUIDA', 'CANCELADA')),
  -- Momento en que la guía salió (primer estado distinto de pendiente en el historial; si no llegó historial, el último
  -- cambio de estado de una guía que ya no está pendiente).
  salida as (
    select g.clave, coalesce(
      (select min(h.fecha_hist_est) from public.effi_guia_estados h
        where h.cuenta = p_cuenta and h.empresa = g.empresa and h.sucursal = g.sucursal and h.id_guia = g.id
          and coalesce(h.est_guia_new_efficommerce, 1) not in (1)),
      case when g.est not in ('PENDIENTE', 'SIN_ESTADO') then g.ultimo_cambio end) as salio
    from g where g.fecha_trans >= (select ini_hoy from lim) - interval '10 days'
  ),
  pend as (
    select g.clave, g.fecha_trans from g
    where g.est = 'PENDIENTE' and not g.con_relacion and g.fecha_trans >= now() - interval '30 days'
  ),
  pedidos as (
    select public.logistica_corte(r.fecha_trans, (select tz from cta)) as corte,
      (r.fecha_trans >= (select ini_hoy from lim)) as de_hoy
    from rem r
    where r.vigente and r.transaccion_dropshipping is not null and r.fecha_trans >= (select ini_corte from lim)
  ),
  cerradas as (select * from gp where est in ('ENTREGADO', 'DEVOLUCION')),
  devs as (
    select g.*, d.resultado, d.usuario as revisado_por, d.creado_en as revisado_en, d.nota
    from g left join public.logistica_devoluciones d on d.cuenta = p_cuenta and d.clave = g.clave
    where g.est = 'DEVOLUCION'
  ),
  prendas as (
    select g.clave, coalesce((select sum(coalesce((x ->> 'cantidad')::numeric, 0)) from jsonb_array_elements(g.rem_detalles) x), null) as n
    from gp g where g.rem_detalles is not null and jsonb_typeof(g.rem_detalles) = 'array'
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'hoy', (select d from hoy), 'desde', (select desde from rango), 'hasta', (select hasta from rango),
    'flujo', jsonb_build_object(
      'recibidos_hoy', (select count(*) from pedidos where de_hoy),
      'por_corte', jsonb_build_object(
        '07:30', (select count(*) from pedidos where (not de_hoy and corte = 'siguiente') or (de_hoy and corte = '07:30')),
        '13:30', (select count(*) from pedidos where de_hoy and corte = '13:30'),
        '15:30', (select count(*) from pedidos where de_hoy and corte = '15:30'),
        'siguiente', (select count(*) from pedidos where de_hoy and corte = 'siguiente')),
      'despachados_hoy', (select count(*) from salida where salio >= (select ini_hoy from lim)),
      'pendientes', (select count(*) from pend),
      'pendientes_desde', coalesce((select jsonb_agg(p.fecha_trans order by p.fecha_trans) from (select fecha_trans from pend order by fecha_trans limit 2000) p), '[]'::jsonb)),
    'despachadas', (select count(*) from gp where est not in ('PENDIENTE', 'SIN_ESTADO')),
    'prendas_despachadas', (select sum(p.n) from prendas p join gp on gp.clave = p.clave where gp.est not in ('PENDIENTE', 'SIN_ESTADO')),
    'devoluciones', jsonb_build_object(
      'n', (select count(*) from gp where est = 'DEVOLUCION'),
      'valor', (select sum(rem_subtotal) from gp where est = 'DEVOLUCION'),
      'sin_valor', (select count(*) from gp where est = 'DEVOLUCION' and rem_subtotal is null),
      'recibidas', (select count(*) from devs where coalesce(fecha_estado_final, ultimo_cambio) >= (select desde from rango)::timestamptz
                      and coalesce(fecha_estado_final, ultimo_cambio) < ((select hasta from rango) + 1)::timestamptz),
      'inventario', (select count(*) from devs where resultado = 'inventario' and revisado_en >= (select desde from rango)::timestamptz),
      'baja', (select count(*) from devs where resultado = 'baja' and revisado_en >= (select desde from rango)::timestamptz),
      'reproceso', (select count(*) from devs where resultado = 'reproceso' and revisado_en >= (select desde from rango)::timestamptz),
      'pendientes', (select count(*) from devs where resultado is null and coalesce(fecha_estado_final, ultimo_cambio) > now() - interval '90 days'),
      'lista', coalesce((select jsonb_agg(jsonb_build_object('clave', x.clave, 'guia', x.guia, 'remision', x.remision, 'dropshipper', x.dropshipper,
          'transportadora', x.transportadora, 'recibida', coalesce(x.fecha_estado_final, x.ultimo_cambio), 'valor', x.rem_subtotal,
          'dias', round((extract(epoch from now() - coalesce(x.fecha_estado_final, x.ultimo_cambio)) / 86400)::numeric, 1)) order by coalesce(x.fecha_estado_final, x.ultimo_cambio))
        from (select * from devs where resultado is null and coalesce(fecha_estado_final, ultimo_cambio) > now() - interval '90 days'
              order by coalesce(fecha_estado_final, ultimo_cambio) limit 500) x), '[]'::jsonb)),
    'transportadoras', coalesce((select jsonb_object_agg(t.transportadora, jsonb_build_object(
        'pct_devolucion', t.pct_devolucion, 'recaudo_pendiente', t.recaudo_pendiente, 'dias_pago', t.dias_pago))
      from (
        select transportadora,
          round(count(*) filter (where est = 'DEVOLUCION')::numeric / nullif(count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')), 0), 4) as pct_devolucion,
          sum(valor_recaudo) filter (where recaudo and est_guia_efficommerce = 4 and fecha_recaudo is null) as recaudo_pendiente,
          round((avg(extract(epoch from fecha_recaudo - entregada_en) / 86400) filter (where fecha_recaudo > entregada_en))::numeric, 1) as dias_pago
        from gp group by 1) t), '{}'::jsonb),
    'ciudades', coalesce((select jsonb_agg(c order by c.efectividad, c.cerradas desc) from (
        select ciudad, count(*) as guias, count(*) filter (where est = 'ENTREGADO') as entregadas, count(*) filter (where est = 'DEVOLUCION') as devoluciones,
          count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')) as cerradas,
          round(count(*) filter (where est = 'ENTREGADO')::numeric / nullif(count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')), 0), 4) as efectividad
        from gp where ciudad is not null group by 1
        having count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')) >= 10
        order by 6, 5 desc limit 10) c), '[]'::jsonb),
    'transp_drop', coalesce((select jsonb_agg(c order by c.efectividad, c.cerradas desc) from (
        select dropshipper, transportadora, count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')) as cerradas,
          round(count(*) filter (where est = 'ENTREGADO')::numeric / nullif(count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')), 0), 4) as efectividad
        from gp group by 1, 2
        having count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')) >= 5
        order by 4, 3 desc limit 30) c), '[]'::jsonb),
    'dropshippers', coalesce((select jsonb_agg(c order by c.pct_devolucion desc) from (
        select dropshipper, count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')) as cerradas, count(*) filter (where est = 'DEVOLUCION') as devoluciones,
          round(count(*) filter (where est = 'DEVOLUCION')::numeric / nullif(count(*) filter (where est in ('ENTREGADO', 'DEVOLUCION')), 0), 4) as pct_devolucion
        from cerradas group by 1 having count(*) >= 10) c), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.tablero_logistica_extra(text, date, date) from public, anon;
grant execute on function public.tablero_logistica_extra(text, date, date) to authenticated;

-- ───────── 5. Gerencia: recaudo en poder de Effi, pedidos y prendas, gastos fijos ─────────
create or replace function public.gerencia_finanzas(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[])) as ok),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  -- Entregadas con recaudo contraentrega que Effi todavía no ha acreditado en el wallet.
  sin_liq as (
    select g.valor_recaudo, extract(epoch from now() - g.entregada_en) / 86400 as dias
    from public.effi_guias g
    where g.cuenta = p_cuenta and (select ok from permitido) and g.fecha_anular is null and g.vigente is not false
      and g.est_guia_efficommerce = 4 and g.fecha_recaudo is null and g.recaudo and g.fecha_trans > now() - interval '365 days'
  ),
  en_camino as (
    select g.valor_recaudo from public.effi_guias g
    where g.cuenta = p_cuenta and (select ok from permitido) and g.fecha_anular is null and g.vigente is not false
      and g.est_guia_efficommerce in (1, 2, 3, 8, 9) and g.fecha_recaudo is null and g.recaudo and g.fecha_trans > now() - interval '60 days'
  ),
  rem as (
    select r.* from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and (r.fecha_trans + make_interval(mins => (select tz from cta)))::date between p_desde and p_hasta
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'recaudo_effi', jsonb_build_object(
      'total', coalesce((select sum(valor_recaudo) from sin_liq), 0), 'n', (select count(*) from sin_liq),
      'd0_30', coalesce((select sum(valor_recaudo) from sin_liq where dias <= 30), 0),
      'd31_60', coalesce((select sum(valor_recaudo) from sin_liq where dias > 30 and dias <= 60), 0),
      'd60', coalesce((select sum(valor_recaudo) from sin_liq where dias > 60), 0),
      'en_camino', coalesce((select sum(valor_recaudo) from en_camino), 0), 'n_en_camino', (select count(*) from en_camino)),
    'remisiones', jsonb_build_object(
      'cargadas', exists (select 1 from public.prov_remisiones x where x.cuenta = p_cuenta and (select ok from permitido)),
      'pedidos', (select count(*) from rem),
      'subtotal', coalesce((select sum(coalesce(subtotal, total)) from rem), 0),
      'prendas', (select sum(coalesce((x ->> 'cantidad')::numeric, 0)) from rem r, jsonb_array_elements(case when jsonb_typeof(r.detalles) = 'array' then r.detalles else '[]'::jsonb end) x),
      'con_detalle', (select count(*) from rem where jsonb_typeof(detalles) = 'array')),
    'gastos_fijos', public.gerencia_gastos_fijos_leer(p_cuenta)
  ) end;
$$;
revoke all on function public.gerencia_finanzas(text, date, date) from public, anon;
grant execute on function public.gerencia_finanzas(text, date, date) to authenticated;
