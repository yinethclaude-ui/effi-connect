-- Comercial: qué productos vende cada dropshipper y qué dropshippers venden en cada ciudad (remisiones vigentes del
-- periodo, valores sin IVA). Los productos salen del detalle de artículos de la remisión; la web los agrupa por
-- referencia (talla y color al abrir).
create or replace function public.comercial_detalle(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_comercial', 'tablero_gerencia']::text[])) as ok
  ),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  rr as (
    select r.*, coalesce(r.distribuidor, 'Venta directa') as drop_, coalesce(nullif(r.ciudad, ''), 'Sin ciudad') as ciu,
      coalesce(r.subtotal, r.total) as valor
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente
      and r.fecha_trans >= p_desde::timestamptz - interval '1 day' and r.fecha_trans < p_hasta::timestamptz + interval '2 days'
      and (r.fecha_trans + make_interval(mins => (select tz from cta)))::date between p_desde and p_hasta
  ),
  lineas as (
    select rr.drop_, btrim(x ->> 'descripcion') as producto, coalesce((x ->> 'cantidad')::numeric, 0) as cantidad,
      coalesce((x ->> 'subtotal')::numeric, 0) as subtotal
    from rr, jsonb_array_elements(case when jsonb_typeof(rr.detalles) = 'array' then rr.detalles else '[]'::jsonb end) x
    where nullif(btrim(x ->> 'descripcion'), '') is not null
  ),
  prod as (
    select drop_, producto, sum(cantidad) as cantidad, sum(subtotal) as subtotal,
      row_number() over (partition by drop_ order by sum(cantidad) desc, sum(subtotal) desc) as k
    from lineas group by 1, 2
  ),
  drops as (
    select drop_, count(*) as remisiones, sum(valor) as valor, count(*) filter (where jsonb_typeof(detalles) = 'array') as con_detalle
    from rr group by 1 order by sum(valor) desc limit 40
  ),
  ciudades as (
    select ciu, max(provincia) as provincia, count(*) as remisiones, sum(valor) as valor
    from rr group by 1 order by sum(valor) desc limit 40
  ),
  ciu_drop as (
    select ciu, drop_, count(*) as remisiones, sum(valor) as valor,
      row_number() over (partition by ciu order by sum(valor) desc, count(*) desc) as k
    from rr group by 1, 2
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'dropshippers', coalesce((select jsonb_agg(jsonb_build_object(
        'nombre', d.drop_, 'remisiones', d.remisiones, 'valor', d.valor, 'con_detalle', d.con_detalle,
        'productos', coalesce((select jsonb_agg(jsonb_build_object('producto', p.producto, 'cantidad', p.cantidad, 'valor', p.subtotal) order by p.k)
          from prod p where p.drop_ = d.drop_ and p.k <= 60), '[]'::jsonb)) order by d.valor desc)
      from drops d), '[]'::jsonb),
    'ciudades', coalesce((select jsonb_agg(jsonb_build_object(
        'nombre', c.ciu, 'provincia', c.provincia, 'remisiones', c.remisiones, 'valor', c.valor,
        'dropshippers', coalesce((select jsonb_agg(jsonb_build_object('nombre', x.drop_, 'remisiones', x.remisiones, 'valor', x.valor) order by x.k)
          from ciu_drop x where x.ciu = c.ciu and x.k <= 10), '[]'::jsonb)) order by c.valor desc)
      from ciudades c), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.comercial_detalle(text, date, date) from public, anon;
grant execute on function public.comercial_detalle(text, date, date) to authenticated;
