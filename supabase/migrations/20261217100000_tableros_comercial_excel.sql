-- Tableros por rol, segunda vuelta:
--   · El tablero comercial también muestra, solo para consultar, las guías despachadas del periodo, las guías
--     rezagadas y las remisiones sin guía: tablero_logistica acepta el módulo tablero_comercial.
--   · Logística descarga esas listas en Excel: tablero_logistica devuelve hasta 1000 filas por lista (la pantalla
--     sigue mostrando las primeras 100).
--   · Remisiones sin guía: Effi dice en la propia remisión si tiene guía (id_guia_transporte, guia); se guarda y se usa
--     junto con el cruce contra las guías cargadas, para que la lista coincida con el ERP.
alter table public.prov_remisiones add column if not exists id_guia_transporte bigint, add column if not exists guia text;

do $$
declare
  def text;
  nuevo text;
begin
  def := pg_get_functiondef('public.tablero_logistica(text, integer, integer)'::regprocedure);
  nuevo := replace(def, $a$array['tablero_logistica', 'tablero_gerencia']::text[]$a$, $a$array['tablero_logistica', 'tablero_gerencia', 'tablero_comercial']::text[]$a$);
  nuevo := replace(nuevo, 'limit 100)', 'limit 1000)');
  nuevo := replace(nuevo, 'r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.fecha_trans >= now() - interval ''30 days''', 'r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.id_guia_transporte is null and coalesce(r.guia, '''') = ''''
      and r.fecha_trans >= now() - interval ''30 days''');
  if nuevo = def or position('tablero_comercial' in nuevo) = 0 or position('limit 1000)' in nuevo) = 0
     or position('r.id_guia_transporte is null' in nuevo) = 0 then
    raise exception 'tablero_logistica cambió: revisar esta migración';
  end if;
  execute nuevo;
end $$;

-- Comercial: además de las remisiones, las guías creadas en el periodo por estado y por transportadora.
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
  rr as (select * from r where dia between p_desde and p_hasta),
  g as (
    select case when x.fecha_recaudo is not null then 'ENTREGADO' when x.est_guia_efficommerce is null then 'SIN_ESTADO'
      else public.effi_estado_unificado(x.est_guia_efficommerce) end as est,
      coalesce(x.nombre_transportadora_efficommerce, x.nombre_transportadora, 'Sin transportadora') as transportadora,
      coalesce(x.valor_recaudo, 0) as recaudo
    from public.effi_guias x
    where x.cuenta = p_cuenta and (select ok from permitido) and x.fecha_anular is null and x.vigente is not false
      and x.fecha_trans >= p_desde::timestamptz - interval '1 day' and x.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and (x.fecha_trans + make_interval(mins => (select tz_offset_min from cta)))::date between p_desde and p_hasta
  ),
  gg as (select * from g where est <> 'EXCLUIDA')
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
        from rr group by coalesce(ciudad, 'Sin ciudad') order by sum(total) desc limit 10) t), '[]'::jsonb),
    'guias', jsonb_build_object(
      'total', (select count(*) from gg),
      'recaudo', coalesce((select sum(recaudo) from gg), 0),
      'estados', coalesce((select jsonb_object_agg(est, n) from (select est, count(*) as n from gg group by est) e), '{}'::jsonb),
      'transportadoras', coalesce((select jsonb_agg(jsonb_build_object(
          'transportadora', transportadora, 'guias', guias, 'entregadas', entregadas, 'devoluciones', devoluciones, 'abiertas', abiertas,
          'efectividad', round(entregadas::numeric / nullif(entregadas + devoluciones, 0), 4)) order by guias desc)
        from (select transportadora, count(*) as guias,
                count(*) filter (where est = 'ENTREGADO') as entregadas,
                count(*) filter (where est = 'DEVOLUCION') as devoluciones,
                count(*) filter (where est in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas
              from gg group by transportadora) t), '[]'::jsonb)
    )
  ) end;
$$;
