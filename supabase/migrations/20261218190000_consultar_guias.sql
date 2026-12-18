-- Consulta de una lista de guías (la que logística sube en un archivo): estado actual de cada una según la última
-- lectura de Effi. Acepta el número con o sin ceros a la izquierda. Una guía puede salir más de una vez si en Effi hay
-- varias con el mismo número (por ejemplo una anulada y otra vigente). Máximo 5.000 números por consulta.
create or replace function public.logistica_consultar_guias(p_cuenta text, p_guias text[])
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica']::text[])) as ok
  ),
  entrada as (
    select distinct on (k) x as buscada, k, o as orden
    from (
      select upper(regexp_replace(btrim(x), '\s', '', 'g')) as x, o
      from unnest(p_guias[1:5000]) with ordinality as t(x, o)
    ) e
    cross join lateral (select nullif(ltrim(e.x, '0'), '') as k) kk
    where (select ok from permitido) and k is not null
    order by k, o
  ),
  g as (
    select gg.*, nullif(ltrim(upper(regexp_replace(btrim(gg.guia), '\s', '', 'g')), '0'), '') as k
    from public.effi_guias gg
    where gg.cuenta = p_cuenta and (select ok from permitido)
      and nullif(ltrim(upper(regexp_replace(btrim(gg.guia), '\s', '', 'g')), '0'), '') in (select k from entrada)
  ),
  filas as (
    select e.orden, e.buscada,
      g.guia, g.fecha_trans, g.empresa || '-' || g.sucursal || '-' || g.id as clave,
      case when g.k is null then 'No encontrada'
           when g.fecha_anular is not null or g.vigente is false then 'Anulada'
           else 'Vigente' end as vigencia,
      case when g.k is null then null
           when g.fecha_recaudo is not null then 'ENTREGADO'
           when g.est_guia_efficommerce is null then 'SIN_ESTADO'
           else public.effi_estado_unificado(g.est_guia_efficommerce) end as est,
      g.estado_efficommerce as estado_effi, g.fecha_anular,
      coalesce(g.ultimo_cambio_estado, g.fecha_trans) as ultimo_cambio,
      coalesce(g.nombre_transportadora_efficommerce, g.nombre_transportadora) as transportadora,
      g.nombre_empresa_distribuidor as dropshipper, g.nombre_destinatario as destinatario, g.nombre_ciudad_destinatario as ciudad,
      g.valor_recaudo, g.contenido,
      case when g.id_venta_proveedor is not null then coalesce(nullif(g.prefijo_venta_proveedor, '') || '-', '') || g.id_venta_proveedor end as remision,
      case when g.id_relacion_despacho is not null then coalesce(nullif(g.prefijo_relacion_despacho, '') || '-', '') || g.id_relacion_despacho end as relacion
    from entrada e left join g on g.k = e.k
  )
  select jsonb_build_object(
    'leida', (select max(s.ultimo_ok) from public.effi_sync_state s where s.cuenta = p_cuenta and s.recurso = 'guias'),
    'n_buscadas', (select count(*) from entrada),
    'n_encontradas', (select count(distinct buscada) from filas where vigencia <> 'No encontrada'),
    'filas', coalesce((select jsonb_agg(to_jsonb(f) - 'orden' order by f.orden, f.vigencia desc, f.fecha_trans desc) from filas f), '[]'::jsonb)
  );
$$;
revoke all on function public.logistica_consultar_guias(text, text[]) from public, anon;
grant execute on function public.logistica_consultar_guias(text, text[]) to authenticated;
