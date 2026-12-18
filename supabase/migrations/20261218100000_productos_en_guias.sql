-- Nombre del producto como está en el inventario de la empresa (no como lo escribe el dropshipper en la guía).
-- La guía solo trae "contenido", el texto libre del dropshipper. Los artículos reales están en el detalle de la
-- remisión de venta de la empresa: la función proveeduria los guarda en prov_remisiones.productos
-- ("1 × Artículo · 2 × Otro") y el tablero de logística los une a cada guía por la transacción de dropshipping
-- (o por la remisión referenciada en las ventas directas).
alter table public.prov_remisiones add column if not exists productos text;

-- Volver a traer las remisiones de los últimos 60 días para llenar sus productos (la función avanza de a 20 días
-- cada 10 minutos, así que en menos de una hora quedan todas).
update public.prov_sync set avance = least(avance, now() - interval '60 days');

create or replace function public.tablero_logistica(p_cuenta text, p_dias_rezago int default 1, p_dias_quieta int default 5,
  p_desde date default null, p_hasta date default null, p_orden text default 'asc')
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_gerencia', 'tablero_comercial']::text[])) as ok
  ),
  cta as (select tz_offset_min from public.effi_accounts where slug = p_cuenta),
  hoy as (select (now() + make_interval(mins => (select tz_offset_min from cta)))::date as d),
  rango as (
    select coalesce(p_desde, (select d from hoy) - 59) as desde, coalesce(p_hasta, (select d from hoy)) as hasta,
      p_desde is not null or p_hasta is not null as filtrado
  ),
  g as (
    select gg.*,
      case when gg.fecha_recaudo is not null then 'ENTREGADO'
           when gg.est_guia_efficommerce is null then 'SIN_ESTADO'
           else public.effi_estado_unificado(gg.est_guia_efficommerce) end as est,
      (gg.fecha_trans + make_interval(mins => (select tz_offset_min from cta)))::date as dia,
      (select r.productos from public.prov_remisiones r
        where r.cuenta = gg.cuenta and r.productos is not null
          and ((gg.transaccion_dropshipping is not null and r.transaccion_dropshipping = gg.transaccion_dropshipping)
            or (gg.transaccion_dropshipping is null and gg.t_trans_ref = 4 and r.sucursal = gg.sucursal_ref and r.id = gg.id_ref))
        order by r.vigente desc, r.fecha_trans desc limit 1) as productos
    from public.effi_guias gg
    where gg.cuenta = p_cuenta and (select ok from permitido)
      and gg.fecha_anular is null and gg.vigente is not false
      and gg.fecha_trans >= least((select desde from rango), (select d from hoy) - 59)::timestamptz - interval '1 day'
  ),
  vigentes as (select * from g where est <> 'EXCLUIDA'),
  en_rango as (select * from vigentes where dia between (select desde from rango) and (select hasta from rango)),
  hoy_estados as (select est, count(*) as n from vigentes where dia = (select d from hoy) group by est),
  mes_estados as (select est, count(*) as n from vigentes where dia >= (select d from hoy) - 29 group by est),
  rango_estados as (select est, count(*) as n from en_rango group by est),
  rezagadas as (
    select sucursal, id, guia, fecha_trans, nombre_destinatario, nombre_ciudad_destinatario as ciudad,
      coalesce(nombre_transportadora_efficommerce, nombre_transportadora) as transportadora,
      nombre_empresa_distribuidor as dropshipper, contenido, productos, ((select d from hoy) - dia) as dias
    from en_rango
    where est = 'PENDIENTE' and fecha_trans < now() - make_interval(days => p_dias_rezago)
  ),
  quietas as (
    select sucursal, id, guia, fecha_trans, est, nombre_destinatario, nombre_ciudad_destinatario as ciudad,
      coalesce(nombre_transportadora_efficommerce, nombre_transportadora) as transportadora,
      coalesce(ultimo_cambio_estado, fecha_trans) as ultimo_cambio,
      extract(day from now() - coalesce(ultimo_cambio_estado, fecha_trans))::int as dias, contenido, productos
    from en_rango
    where est in ('EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')
      and coalesce(ultimo_cambio_estado, fecha_trans) < now() - make_interval(days => p_dias_quieta)
  ),
  base_dup as (
    select sucursal, id, guia, fecha_trans, dia, est, nombre_destinatario, telefonos_destinatario, direccion_destinatario,
      nombre_ciudad_destinatario as ciudad, contenido, productos, coalesce(nombre_empresa_distribuidor, '') as dropshipper,
      coalesce(nullif(regexp_replace(coalesce(id_destinatario, ''), '\D', '', 'g'), ''),
               nullif(right(regexp_replace(coalesce(telefonos_destinatario, ''), '\D', '', 'g'), 10), ''),
               lower(regexp_replace(coalesce(direccion_destinatario, ''), '\s+', ' ', 'g'))) as quien,
      lower(regexp_replace(coalesce(contenido, ''), '\s+', ' ', 'g')) as que
    from vigentes
    where case when (select filtrado from rango) then dia between (select desde from rango) and (select hasta from rango)
               else dia >= (select d from hoy) - 14 end
  ),
  pares as (
    select distinct a.sucursal as sa, a.id as ia, b.sucursal as sb, b.id as ib
    from base_dup a join base_dup b
      on a.quien = b.quien and a.que = b.que and a.dropshipper = b.dropshipper
     and (a.sucursal, a.id) < (b.sucursal, b.id) and abs(a.dia - b.dia) <= 1
    where coalesce(a.quien, '') <> '' and a.que <> ''
  ),
  duplicados as (
    select b.*, dense_rank() over (order by b.quien, b.que, b.dropshipper) as grupo
    from base_dup b
    where (b.sucursal, b.id) in (select sa, ia from pares union select sb, ib from pares)
  ),
  sueltas as (
    select r.sucursal, r.id, r.fecha_trans, r.total, r.cliente, r.distribuidor as dropshipper, r.ciudad, r.estado,
      r.estado_dropshipping, r.productos
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.id_guia_transporte is null and coalesce(r.guia, '') = ''
      and r.fecha_trans < now() - interval '1 day'
      and (r.fecha_trans + make_interval(mins => (select tz_offset_min from cta)))::date
          between case when (select filtrado from rango) then (select desde from rango) else (select d from hoy) - 29 end
              and (select hasta from rango)
      and not exists (
        select 1 from public.effi_guias x
        where x.cuenta = r.cuenta and x.fecha_anular is null and x.vigente is not false
          and ((x.t_trans_ref = 4 and x.sucursal_ref = r.sucursal and x.id_ref = r.id)
            or (r.transaccion_dropshipping is not null and x.transaccion_dropshipping = r.transaccion_dropshipping)))
  ),
  transp as (
    select coalesce(nombre_transportadora_efficommerce, nombre_transportadora, 'Sin transportadora') as transportadora,
      count(*) as guias,
      count(*) filter (where est = 'ENTREGADO') as entregadas,
      count(*) filter (where est = 'DEVOLUCION') as devoluciones,
      count(*) filter (where est in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas,
      sum(coalesce(valor_flete, 0)) as flete,
      avg(extract(epoch from (fecha_estado_final - fecha_trans)) / 86400) filter (where est = 'ENTREGADO' and fecha_estado_final > fecha_trans) as dias_entrega
    from vigentes
    where case when (select filtrado from rango) then dia between (select desde from rango) and (select hasta from rango)
               else dia >= (select d from hoy) - 29 end
    group by 1
  ),
  asc_ as (select lower(coalesce(p_orden, 'asc')) <> 'desc' as a)
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'hoy', (select d from hoy),
    'desde', (select desde from rango), 'hasta', (select hasta from rango), 'filtrado', (select filtrado from rango),
    'estados_hoy', coalesce((select jsonb_object_agg(est, n) from hoy_estados), '{}'::jsonb),
    'estados_30d', coalesce((select jsonb_object_agg(est, n) from mes_estados), '{}'::jsonb),
    'estados_rango', coalesce((select jsonb_object_agg(est, n) from rango_estados), '{}'::jsonb),
    'n_rezagadas', (select count(*) from rezagadas),
    'rezagadas', coalesce((select jsonb_agg(to_jsonb(r) order by case when (select a from asc_) then r.fecha_trans end, r.fecha_trans desc)
      from (select * from rezagadas order by case when (select a from asc_) then fecha_trans end, fecha_trans desc limit 1000) r), '[]'::jsonb),
    'n_quietas', (select count(*) from quietas),
    'quietas', coalesce((select jsonb_agg(to_jsonb(q) order by case when (select a from asc_) then q.fecha_trans end, q.fecha_trans desc)
      from (select * from quietas order by case when (select a from asc_) then fecha_trans end, fecha_trans desc limit 1000) q), '[]'::jsonb),
    'n_duplicados', (select count(distinct grupo) from duplicados),
    'duplicados', coalesce((select jsonb_agg(jsonb_build_object(
        'grupo', grupo, 'sucursal', sucursal, 'id', id, 'guia', guia, 'fecha_trans', fecha_trans, 'estado', est,
        'destinatario', nombre_destinatario, 'telefono', telefonos_destinatario, 'direccion', direccion_destinatario,
        'ciudad', ciudad, 'contenido', contenido, 'productos', productos, 'dropshipper', nullif(dropshipper, '')) order by grupo, fecha_trans)
      from (select * from duplicados where grupo <= 200) d), '[]'::jsonb),
    'remisiones_cargadas', exists (select 1 from public.prov_remisiones where cuenta = p_cuenta),
    'n_sueltas', (select count(*) from sueltas),
    'sueltas', coalesce((select jsonb_agg(to_jsonb(s) order by case when (select a from asc_) then s.fecha_trans end, s.fecha_trans desc)
      from (select * from sueltas order by case when (select a from asc_) then fecha_trans end, fecha_trans desc limit 1000) s), '[]'::jsonb),
    'transportadoras', coalesce((select jsonb_agg(jsonb_build_object(
        'transportadora', transportadora, 'guias', guias, 'entregadas', entregadas, 'devoluciones', devoluciones, 'abiertas', abiertas,
        'efectividad', round(entregadas::numeric / nullif(entregadas + devoluciones, 0), 4),
        'flete', flete, 'dias_entrega', round(dias_entrega::numeric, 1)) order by guias desc) from transp), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.tablero_logistica(text, int, int, date, date, text) from public, anon;
grant execute on function public.tablero_logistica(text, int, int, date, date, text) to authenticated;
