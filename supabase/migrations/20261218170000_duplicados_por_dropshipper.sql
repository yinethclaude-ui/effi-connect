-- La guía descartada como duplicado ya no cuenta como rezagada ni como despachada sin escaneo: queda solo en
-- "guías por anular" hasta que se anule en Effi (y su remisión en "para anular").
do $$
declare def text;
begin
  def := pg_get_functiondef('public.tablero_logistica(text, int, int, date, date, text)'::regprocedure);
  def := replace(def,
    'rezagadas as (select * from fila_guia where est = ''PENDIENTE'' and relacion is null and fecha_trans',
    'rezagadas as (select * from fila_guia where not marcada and est = ''PENDIENTE'' and relacion is null and fecha_trans');
  def := replace(def,
    'sin_escaneo as (select * from fila_guia where est = ''PENDIENTE'' and relacion is not null)',
    'sin_escaneo as (select * from fila_guia where not marcada and est = ''PENDIENTE'' and relacion is not null)');
  if def not like '%where not marcada and est = ''PENDIENTE'' and relacion is null%'
     or def not like '%where not marcada and est = ''PENDIENTE'' and relacion is not null%' then
    raise exception 'No se pudo ajustar tablero_logistica';
  end if;
  execute def;
end $$;

-- Informe de duplicados por dropshipper: decisiones tomadas en el periodo (por fecha de la decisión, hora de la cuenta).
-- Por cada guía descartada como duplicado cuenta un duplicado para su dropshipper. Trae también el detalle.
create or replace function public.logistica_informe_duplicados(p_cuenta text, p_desde date default null, p_hasta date default null)
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_gerencia', 'tablero_comercial']::text[])) as ok
  ),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  dec as (
    select d.*, (d.creado_en + make_interval(mins => (select tz from cta)))::date as dia
    from public.logistica_duplicados d
    where d.cuenta = p_cuenta and (select ok from permitido)
  ),
  dec_p as (select * from dec where (p_desde is null or dia >= p_desde) and (p_hasta is null or dia <= p_hasta)),
  guia as (
    select x.empresa || '-' || x.sucursal || '-' || x.id as clave, coalesce(nullif(x.guia, ''), '#' || x.id) as guia,
      coalesce(x.nombre_empresa_distribuidor, 'Sin dropshipper') as dropshipper,
      case when x.id_venta_proveedor is not null then coalesce(nullif(x.prefijo_venta_proveedor, '') || '-', '') || x.id_venta_proveedor end as remision,
      x.nombre_destinatario as destinatario, (x.fecha_anular is not null or x.vigente is false) as anulada
    from public.effi_guias x
    where x.cuenta = p_cuenta and (select ok from permitido)
      and (x.empresa || '-' || x.sucursal || '-' || x.id) in (select unnest(guias) from dec_p)
  ),
  detalle as (
    select d.id, d.creado_en, d.decision, d.usuario, d.nota, g.guia, g.dropshipper, g.remision, g.destinatario, g.anulada,
      case when d.decision = 'distintas' then 'venta distinta' when g.clave = d.despachar then 'se despacha' else 'por anular' end as resultado
    from dec_p d cross join lateral unnest(d.guias) as u(clave)
    join guia g on g.clave = u.clave
  ),
  por_drop as (
    select dropshipper,
      count(*) filter (where resultado = 'por anular') as duplicados,
      count(*) filter (where resultado = 'por anular' and anulada) as ya_anuladas,
      count(distinct id) filter (where decision = 'distintas') as ventas_distintas
    from detalle group by 1
    having count(*) filter (where resultado = 'por anular') > 0 or count(*) filter (where decision = 'distintas') > 0
  )
  select jsonb_build_object(
    'n_decisiones', (select count(*) from dec_p),
    'n_duplicados', (select count(*) from detalle where resultado = 'por anular'),
    'por_dropshipper', coalesce((select jsonb_agg(to_jsonb(p) order by p.duplicados desc, p.dropshipper) from por_drop p), '[]'::jsonb),
    'detalle', coalesce((select jsonb_agg(to_jsonb(x) order by x.creado_en desc, x.id, x.guia) from detalle x), '[]'::jsonb)
  );
$$;
revoke all on function public.logistica_informe_duplicados(text, date, date) from public, anon;
grant execute on function public.logistica_informe_duplicados(text, date, date) to authenticated;
