-- Tableros por rol: cada empleado entra a la pantalla de su labor en vez de a "Datos".
--   · tablero_logistica: guías por estado, guías rezagadas (generadas y sin salir), guías sin movimiento, posibles duplicados
--     y remisiones sueltas (sin guía).
--   · tablero_comercial: ventas (indicadores de Effi) y lo que más se vende, solo consulta.
--   · tablero_gerencia: todo en una pantalla con semáforo (alertas del ERP, guías, ventas, cartera, bancos y nómina).
-- Los módulos se dan en "Usuarios y permisos" (apps/web/src/lib/modulos.ts). Dueño y socios ven los tres.

-- Cuentas (tiendas) a las que, además de las proveedurías, la función "proveeduria" les trae los indicadores de Effi
-- (ventas, cartera, tesorería, nómina…). Se prende sola cuando a alguien se le da el tablero comercial o el de gerencia.
alter table public.effi_accounts add column if not exists indicadores_erp boolean not null default false;

create or replace function public.tablero_marcar_indicadores() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.modulos && array['tablero_comercial', 'tablero_gerencia']::text[] then
    update public.effi_accounts set indicadores_erp = true where slug = new.cuenta and not indicadores_erp;
    -- Remisiones de venta: se cargan desde dos meses atrás (para comparar con el mes anterior y ver remisiones sueltas).
    insert into public.prov_sync (cuenta, avance) values (new.cuenta, now() - interval '62 days') on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.tablero_marcar_indicadores() from public, anon, authenticated;
create trigger app_permisos_tablero_indicadores after insert or update of modulos on public.app_permisos
  for each row execute function public.tablero_marcar_indicadores();

-- Indicadores de Effi guardados (prov_indicadores) de una cuenta, para los tableros comercial y de gerencia.
-- Igual que prov_tablero, pero para cualquier tipo de cuenta y con el permiso del tablero.
create or replace function public.tablero_indicadores(p_cuenta text, p_periodo text default 'mes') returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(i.bloque, i.datos || jsonb_build_object('_desde', i.desde, '_hasta', i.hasta, '_actualizado', i.actualizado_en)), '{}'::jsonb)
  from public.prov_indicadores i
  where i.cuenta = p_cuenta
    and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_comercial', 'tablero_gerencia']::text[]))
    and (i.periodo = p_periodo or (i.bloque in ('inventario', 'cartera', 'tesoreria', 'alertas', 'nomina') and i.periodo = 'mes'));
$$;
revoke all on function public.tablero_indicadores(text, text) from public, anon;
grant execute on function public.tablero_indicadores(text, text) to authenticated;

-- Logística: lo que la persona de despachos tiene que revisar hoy.
--   p_dias_rezago: días desde que se generó una guía que sigue sin salir (estado pendiente) para contarla como rezagada.
--   p_dias_quieta: días sin ningún cambio de estado para una guía en camino (tránsito, novedad u oficina).
create or replace function public.tablero_logistica(p_cuenta text, p_dias_rezago int default 1, p_dias_quieta int default 5)
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_gerencia']::text[])) as ok
  ),
  cta as (select tz_offset_min from public.effi_accounts where slug = p_cuenta),
  hoy as (select (now() + make_interval(mins => (select tz_offset_min from cta)))::date as d),
  g as (
    select gg.*, public.effi_estado_unificado(gg.est_guia_efficommerce) as est,
      (gg.fecha_trans + make_interval(mins => (select tz_offset_min from cta)))::date as dia
    from public.effi_guias gg
    where gg.cuenta = p_cuenta and (select ok from permitido)
      and gg.fecha_anular is null and gg.vigente is not false
      and gg.fecha_trans >= now() - interval '60 days'
  ),
  vigentes as (select * from g where est <> 'EXCLUIDA'),
  hoy_estados as (
    select est, count(*) as n from vigentes where dia = (select d from hoy) group by est
  ),
  mes_estados as (
    select est, count(*) as n from vigentes where dia >= (select d from hoy) - 29 group by est
  ),
  rezagadas as (
    select sucursal, id, guia, fecha_trans, nombre_destinatario, nombre_ciudad_destinatario as ciudad,
      coalesce(nombre_transportadora_efficommerce, nombre_transportadora) as transportadora,
      nombre_empresa_distribuidor as dropshipper, contenido,
      ((select d from hoy) - dia) as dias
    from vigentes
    where est = 'PENDIENTE' and fecha_trans < now() - make_interval(days => p_dias_rezago)
  ),
  quietas as (
    select sucursal, id, guia, fecha_trans, est, nombre_destinatario, nombre_ciudad_destinatario as ciudad,
      coalesce(nombre_transportadora_efficommerce, nombre_transportadora) as transportadora,
      coalesce(ultimo_cambio_estado, fecha_trans) as ultimo_cambio,
      extract(day from now() - coalesce(ultimo_cambio_estado, fecha_trans))::int as dias
    from vigentes
    where est in ('EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')
      and coalesce(ultimo_cambio_estado, fecha_trans) < now() - make_interval(days => p_dias_quieta)
  ),
  -- Posibles duplicados: mismo destinatario (documento o teléfono) y mismo contenido, del mismo dropshipper,
  -- creadas el mismo día o en días seguidos, en los últimos 15 días.
  base_dup as (
    select sucursal, id, guia, fecha_trans, dia, est, nombre_destinatario, telefonos_destinatario, direccion_destinatario,
      nombre_ciudad_destinatario as ciudad, contenido, coalesce(nombre_empresa_distribuidor, '') as dropshipper,
      coalesce(nullif(regexp_replace(coalesce(id_destinatario, ''), '\D', '', 'g'), ''),
               nullif(right(regexp_replace(coalesce(telefonos_destinatario, ''), '\D', '', 'g'), 10), ''),
               lower(regexp_replace(coalesce(direccion_destinatario, ''), '\s+', ' ', 'g'))) as quien,
      lower(regexp_replace(coalesce(contenido, ''), '\s+', ' ', 'g')) as que
    from vigentes where dia >= (select d from hoy) - 14
  ),
  pares as (
    select distinct least(a.id, b.id) as id_a, greatest(a.id, b.id) as id_b
    from base_dup a join base_dup b
      on a.quien = b.quien and a.que = b.que and a.dropshipper = b.dropshipper
     and (a.sucursal, a.id) < (b.sucursal, b.id) and abs(a.dia - b.dia) <= 1
    where coalesce(a.quien, '') <> '' and a.que <> ''
  ),
  duplicados as (
    select b.*, dense_rank() over (order by b.quien, b.que, b.dropshipper) as grupo
    from base_dup b
    where b.id in (select id_a from pares union select id_b from pares)
  ),
  -- Remisiones de venta (solo se cargan para las cuentas con indicadores del ERP o de proveeduría) sin ninguna guía
  -- vigente: ni generada desde la remisión ni de la misma venta dropshipping. Más de un día de creadas, últimos 30 días.
  sueltas as (
    select r.sucursal, r.id, r.fecha_trans, r.total, r.cliente, r.distribuidor as dropshipper, r.ciudad, r.estado
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.fecha_trans >= now() - interval '30 days' and r.fecha_trans < now() - interval '1 day'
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
      count(*) filter (where est in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas
    from vigentes where dia >= (select d from hoy) - 29
    group by 1
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'hoy', (select d from hoy),
    'estados_hoy', coalesce((select jsonb_object_agg(est, n) from hoy_estados), '{}'::jsonb),
    'estados_30d', coalesce((select jsonb_object_agg(est, n) from mes_estados), '{}'::jsonb),
    'n_rezagadas', (select count(*) from rezagadas),
    'rezagadas', coalesce((select jsonb_agg(to_jsonb(r) order by r.fecha_trans) from (select * from rezagadas order by fecha_trans limit 100) r), '[]'::jsonb),
    'n_quietas', (select count(*) from quietas),
    'quietas', coalesce((select jsonb_agg(to_jsonb(q) order by q.ultimo_cambio) from (select * from quietas order by ultimo_cambio limit 100) q), '[]'::jsonb),
    'n_duplicados', (select count(distinct grupo) from duplicados),
    'duplicados', coalesce((select jsonb_agg(jsonb_build_object(
        'grupo', grupo, 'sucursal', sucursal, 'id', id, 'guia', guia, 'fecha_trans', fecha_trans, 'estado', est,
        'destinatario', nombre_destinatario, 'telefono', telefonos_destinatario, 'direccion', direccion_destinatario,
        'ciudad', ciudad, 'contenido', contenido, 'dropshipper', nullif(dropshipper, '')) order by grupo, fecha_trans)
      from (select * from duplicados where grupo <= 50) d), '[]'::jsonb),
    'remisiones_cargadas', exists (select 1 from public.prov_remisiones where cuenta = p_cuenta),
    'n_sueltas', (select count(*) from sueltas),
    'sueltas', coalesce((select jsonb_agg(to_jsonb(s) order by s.fecha_trans) from (select * from sueltas order by fecha_trans limit 100) s), '[]'::jsonb),
    'transportadoras', coalesce((select jsonb_agg(jsonb_build_object(
        'transportadora', transportadora, 'guias', guias, 'entregadas', entregadas, 'devoluciones', devoluciones, 'abiertas', abiertas,
        'efectividad', round(entregadas::numeric / nullif(entregadas + devoluciones, 0), 4)) order by guias desc) from transp), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.tablero_logistica(text, int, int) from public, anon;
grant execute on function public.tablero_logistica(text, int, int) to authenticated;

-- Comercial: ventas por dropshipper (remisiones de venta cargadas) en un rango de fechas locales.
create or replace function public.tablero_comercial(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_comercial', 'tablero_gerencia']::text[])) as ok
  ),
  cta as (select tz_offset_min from public.effi_accounts where slug = p_cuenta),
  r as (
    select r.*, (r.fecha_trans + make_interval(mins => (select tz_offset_min from cta)))::date as dia
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.fecha_trans >= p_desde::timestamptz - interval '1 day' and r.fecha_trans < p_hasta::timestamptz + interval '2 days'
  ),
  rr as (select * from r where dia between p_desde and p_hasta)
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'remisiones_cargadas', exists (select 1 from public.prov_remisiones where cuenta = p_cuenta),
    'n', (select count(*) from rr),
    'total', coalesce((select sum(total) from rr), 0),
    'devoluciones', coalesce((select sum(devolucion) from rr), 0),
    'n_dropshipping', (select count(*) from rr where transaccion_dropshipping is not null),
    'total_dropshipping', coalesce((select sum(total) from rr where transaccion_dropshipping is not null), 0),
    'dropshippers', coalesce((select jsonb_agg(x order by (x->>'total')::numeric desc) from (
        select jsonb_build_object('nombre', coalesce(distribuidor, 'Venta directa'), 'remisiones', count(*), 'total', sum(total)) as x
        from rr group by coalesce(distribuidor, 'Venta directa') order by sum(total) desc limit 15) t), '[]'::jsonb),
    'ciudades', coalesce((select jsonb_agg(x order by (x->>'total')::numeric desc) from (
        select jsonb_build_object('nombre', coalesce(ciudad, 'Sin ciudad'), 'remisiones', count(*), 'total', sum(total)) as x
        from rr group by coalesce(ciudad, 'Sin ciudad') order by sum(total) desc limit 10) t), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.tablero_comercial(text, date, date) from public, anon;
grant execute on function public.tablero_comercial(text, date, date) to authenticated;
