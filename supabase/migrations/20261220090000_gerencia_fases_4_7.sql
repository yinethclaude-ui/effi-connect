-- Tablero de gerencia, fases 4 a 7 del documento de cambios (decisiones de la gerencia del 19 de diciembre):
--  * Cortes de pedidos nuevos: lunes a viernes 7:30 a. m. y 1:30 p. m.; sábados 7:30 a. m. y 10:30 a. m. Cada pedido
--    cuenta en el primer corte después de que llegó; lo de después del último corte va al primero del siguiente día
--    con cortes (el domingo no tiene cortes). tablero_logistica_extra trae los cortes de hoy y los paquetes del mes.
--  * gerencia_dropshipper_calidad: los dos criterios que califica la gerente a mano por dropshipper (honestidad de la
--    publicación y si cumple los rangos de precio).
--  * gerencia_dropshippers: venta, venta neta (entregada), devoluciones, efectividad, último y primer pedido y venta del
--    mes anterior de cada dropshipper (dropshippers con calidad, inactivos y nuevos del mes).
--  * Producción: talleres con su capacidad, tarifa de confección por referencia, mínimos de tela e insumos y cortes
--    enviados a taller con su recepción y rechazo. Son datos de la empresa: se registran en el panel, nunca en el código.
--  * gerencia_tendencias: los últimos 7 días de las tarjetas clave (mini-línea de tendencia).

-- ───────── 1. Cortes de pedidos ─────────
-- Cortes de un día (hora local). Domingo: ninguno.
create or replace function public.logistica_cortes_dia(p_dia date) returns time[]
language sql immutable set search_path = '' as $$
  select case extract(isodow from p_dia)::int
    when 7 then array[]::time[]
    when 6 then array[time '07:30', time '10:30']
    else array[time '07:30', time '13:30'] end;
$$;

-- Momento (hora local) del corte en el que cuenta un pedido creado en p_ts: el primer corte a partir de su llegada.
create or replace function public.logistica_corte_en(p_ts timestamptz, p_tz int) returns timestamp
language sql immutable set search_path = '' as $$
  select min(d + c)
  from (select (p_ts + make_interval(mins => p_tz))::timestamp as local) l,
    lateral (select (l.local::date + k)::date as d from generate_series(0, 3) k) dias,
    lateral unnest(public.logistica_cortes_dia(dias.d)) c
  where d + c >= l.local;
$$;

do $$
declare def text; antes text;
begin
  def := pg_get_functiondef('public.tablero_logistica_extra(text, date, date)'::regprocedure);
  antes := def;
  def := replace(def,
'  pedidos as (
    select public.logistica_corte(r.fecha_trans, (select tz from cta)) as corte,
      (r.fecha_trans >= (select ini_hoy from lim)) as de_hoy
    from rem r
    where r.vigente and r.transaccion_dropshipping is not null and r.fecha_trans >= (select ini_corte from lim)
  ),',
'  pedidos as (
    select public.logistica_corte_en(r.fecha_trans, (select tz from cta)) as corte,
      (r.fecha_trans >= (select ini_hoy from lim)) as de_hoy
    from rem r
    where r.vigente and r.transaccion_dropshipping is not null and r.fecha_trans >= (select ini_hoy from lim) - interval ''4 days''
  ),');
  def := replace(def,
'      ''por_corte'', jsonb_build_object(
        ''07:30'', (select count(*) from pedidos where (not de_hoy and corte = ''siguiente'') or (de_hoy and corte = ''07:30'')),
        ''13:30'', (select count(*) from pedidos where de_hoy and corte = ''13:30''),
        ''15:30'', (select count(*) from pedidos where de_hoy and corte = ''15:30''),
        ''siguiente'', (select count(*) from pedidos where de_hoy and corte = ''siguiente'')),',
'      ''cortes_hoy'', to_jsonb((select array_agg(to_char(c, ''HH24:MI'')) from unnest(public.logistica_cortes_dia((select d from hoy))) c)),
      ''por_corte'', (select coalesce(jsonb_object_agg(z.k, z.n), ''{}''::jsonb) from (
          select to_char(c, ''HH24:MI'') as k, (select count(*) from pedidos p where p.corte = (select d from hoy) + c) as n
          from unnest(public.logistica_cortes_dia((select d from hoy))) c) z)
        || jsonb_build_object(''siguiente'', (select count(*) from pedidos where de_hoy and corte::date > (select d from hoy))),');
  def := replace(def,
'    ''despachadas'', (select count(*) from gp where est not in (''PENDIENTE'', ''SIN_ESTADO'')),',
'    ''despachadas'', (select count(*) from gp where est not in (''PENDIENTE'', ''SIN_ESTADO'')),
    ''despachadas_mes'', (select count(*) from g where dia >= date_trunc(''month'', (select d from hoy))::date
                           and est not in (''PENDIENTE'', ''SIN_ESTADO'', ''EXCLUIDA'', ''CANCELADA'')),');
  if def = antes or def not like '%logistica_corte_en%' or def not like '%''cortes_hoy''%' or def not like '%''despachadas_mes''%' then
    raise exception 'No se pudieron cambiar los cortes en tablero_logistica_extra';
  end if;
  execute def;
end $$;

-- ───────── 2. Calidad de cada dropshipper (la califica la gerente a mano) ─────────
create table if not exists public.gerencia_dropshipper_calidad (
  cuenta text not null references public.effi_accounts (slug),
  dropshipper text not null check (length(btrim(dropshipper)) > 0),
  honestidad text check (honestidad in ('verde', 'amarillo', 'rojo')),   -- muestra imágenes reales del producto
  cumple_precios boolean,                                               -- vende dentro de los rangos de precio que dio la gerente
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, dropshipper)
);
alter table public.gerencia_dropshipper_calidad enable row level security;

-- Sin honestidad ni precios, la calificación se borra.
create or replace function public.gerencia_dropshipper_calidad_guardar(p_cuenta text, p_dropshipper text, p_honestidad text, p_cumple_precios boolean)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_user text;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia califica a los dropshippers de %', p_cuenta;
  end if;
  if nullif(btrim(coalesce(p_dropshipper, '')), '') is null then raise exception 'Falta el dropshipper'; end if;
  if nullif(p_honestidad, '') is null and p_cumple_precios is null then
    delete from public.gerencia_dropshipper_calidad where cuenta = p_cuenta and dropshipper = btrim(p_dropshipper);
    return false;
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  insert into public.gerencia_dropshipper_calidad (cuenta, dropshipper, honestidad, cumple_precios, actualizado_por, actualizado_en)
  values (p_cuenta, btrim(p_dropshipper), nullif(p_honestidad, ''), p_cumple_precios, v_user, now())
  on conflict (cuenta, dropshipper) do update set honestidad = excluded.honestidad, cumple_precios = excluded.cumple_precios,
    actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en
  where gerencia_dropshipper_calidad.honestidad is distinct from excluded.honestidad
     or gerencia_dropshipper_calidad.cumple_precios is distinct from excluded.cumple_precios;
  return true;
end $$;
revoke all on function public.gerencia_dropshipper_calidad_guardar(text, text, text, boolean) from public, anon;
grant execute on function public.gerencia_dropshipper_calidad_guardar(text, text, text, boolean) to authenticated;

-- ───────── 3. Dropshippers: calidad, inactivos y nuevos ─────────
-- Venta = subtotal sin IVA de las remisiones vigentes del periodo. Venta neta = la de las remisiones cuya guía se
-- entregó (la venta cuenta cuando se entrega; las devueltas no son venta). Efectividad y devolución sobre las guías
-- cerradas (entregadas + devueltas). Último y primer pedido miran todas las remisiones cargadas (desde el 1 de enero).
create or replace function public.gerencia_dropshippers(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[])) as ok),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  hoy as (select (now() + make_interval(mins => (select tz from cta)))::date as d),
  mes_ant as (select (date_trunc('month', (select d from hoy)) - interval '1 month')::date as ini, date_trunc('month', (select d from hoy))::date as fin),
  rr as (
    select r.transaccion_dropshipping as td, btrim(r.distribuidor) as drop_, coalesce(r.subtotal, r.total) as valor,
      (r.fecha_trans + make_interval(mins => (select tz from cta)))::date as dia
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente and nullif(btrim(r.distribuidor), '') is not null
  ),
  gg as (
    select distinct on (g.transaccion_dropshipping) g.transaccion_dropshipping as td,
      case when g.fecha_recaudo is not null then 'ENTREGADO'
           when g.est_guia_efficommerce is null then 'SIN_ESTADO'
           else public.effi_estado_unificado(g.est_guia_efficommerce) end as est
    from public.effi_guias g
    where g.cuenta = p_cuenta and (select ok from permitido) and g.transaccion_dropshipping is not null
      and g.fecha_anular is null and g.vigente is not false
    order by g.transaccion_dropshipping, g.fecha_trans desc
  ),
  per as (
    select rr.drop_, count(*) as pedidos, sum(rr.valor) as valor,
      sum(rr.valor) filter (where gg.est = 'ENTREGADO') as venta_neta,
      sum(rr.valor) filter (where gg.est = 'DEVOLUCION') as valor_devuelto,
      count(*) filter (where gg.est = 'ENTREGADO') as entregadas,
      count(*) filter (where gg.est = 'DEVOLUCION') as devueltas
    from rr left join gg on gg.td = rr.td
    where rr.dia between p_desde and p_hasta
    group by 1
  ),
  todo as (
    select drop_, max(dia) as ultimo, min(dia) as primero,
      sum(valor) filter (where dia >= (select ini from mes_ant) and dia < (select fin from mes_ant)) as venta_mes_anterior
    from rr group by 1
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'hoy', (select d from hoy),
    'dropshippers', coalesce((select jsonb_agg(jsonb_build_object(
        'nombre', t.drop_, 'pedidos', coalesce(p.pedidos, 0), 'valor', coalesce(p.valor, 0), 'venta_neta', coalesce(p.venta_neta, 0),
        'valor_devuelto', coalesce(p.valor_devuelto, 0), 'entregadas', coalesce(p.entregadas, 0), 'devueltas', coalesce(p.devueltas, 0),
        'efectividad', round(p.entregadas::numeric / nullif(p.entregadas + p.devueltas, 0), 4),
        'pct_devolucion', round(p.devueltas::numeric / nullif(p.entregadas + p.devueltas, 0), 4),
        'ultimo_pedido', t.ultimo, 'primer_pedido', t.primero, 'venta_mes_anterior', coalesce(t.venta_mes_anterior, 0),
        'honestidad', q.honestidad, 'cumple_precios', q.cumple_precios) order by coalesce(p.valor, 0) desc, t.ultimo desc)
      from (select * from todo where ultimo >= (select d from hoy) - 180 order by ultimo desc limit 400) t
      left join per p on p.drop_ = t.drop_
      left join public.gerencia_dropshipper_calidad q on q.cuenta = p_cuenta and q.dropshipper = t.drop_), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.gerencia_dropshippers(text, date, date) from public, anon;
grant execute on function public.gerencia_dropshippers(text, date, date) to authenticated;

-- ───────── 4. Producción ─────────
create table if not exists public.produccion_talleres (
  cuenta text not null references public.effi_accounts (slug),
  nombre text not null check (length(btrim(nombre)) > 0),
  capacidad_semana int not null check (capacidad_semana >= 0),       -- prendas por semana
  capacidad_nueva int check (capacidad_nueva >= 0),                   -- capacidad que rige desde capacidad_desde
  capacidad_desde date,
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, nombre)
);
create table if not exists public.produccion_tarifas (
  cuenta text not null references public.effi_accounts (slug),
  referencia text not null check (length(btrim(referencia)) > 0),
  tarifa numeric not null check (tarifa >= 0),                        -- confección por prenda, con IVA
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, referencia)
);
create table if not exists public.produccion_insumos (
  cuenta text not null references public.effi_accounts (slug),
  insumo text not null check (length(btrim(insumo)) > 0),
  unidad text,
  minimo numeric check (minimo >= 0),
  disponible numeric check (disponible >= 0),                         -- lo registra gerencia mientras no venga de Effi
  por_prenda numeric check (por_prenda >= 0),                         -- consumo por prenda, para lo requerido
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, insumo)
);
create table if not exists public.produccion_cortes (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts (slug),
  taller text not null check (length(btrim(taller)) > 0),
  referencia text not null check (length(btrim(referencia)) > 0),
  unidades int not null check (unidades > 0),
  enviado date not null,
  prometido date not null,
  recibidas int check (recibidas >= 0),
  rechazadas int check (rechazadas >= 0),
  recibido date,
  nota text,
  creado_por text,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  check (prometido >= enviado),
  check (recibido is null or recibido >= enviado)
);
create index if not exists produccion_cortes_cuenta on public.produccion_cortes (cuenta, enviado desc);
alter table public.produccion_talleres enable row level security;
alter table public.produccion_tarifas enable row level security;
alter table public.produccion_insumos enable row level security;
alter table public.produccion_cortes enable row level security;

create or replace function public.produccion_leer(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[])) as ok)
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'talleres', coalesce((select jsonb_agg(jsonb_build_object('nombre', t.nombre, 'capacidad_semana', t.capacidad_semana,
        'capacidad_nueva', t.capacidad_nueva, 'capacidad_desde', t.capacidad_desde) order by t.capacidad_semana desc, t.nombre)
      from public.produccion_talleres t where t.cuenta = p_cuenta), '[]'::jsonb),
    'tarifas', coalesce((select jsonb_agg(jsonb_build_object('referencia', t.referencia, 'tarifa', t.tarifa) order by t.tarifa desc)
      from public.produccion_tarifas t where t.cuenta = p_cuenta), '[]'::jsonb),
    'insumos', coalesce((select jsonb_agg(jsonb_build_object('insumo', t.insumo, 'unidad', t.unidad, 'minimo', t.minimo,
        'disponible', t.disponible, 'por_prenda', t.por_prenda, 'actualizado_en', t.actualizado_en) order by t.insumo)
      from public.produccion_insumos t where t.cuenta = p_cuenta), '[]'::jsonb),
    -- Cortes abiertos y los recibidos en los últimos 120 días.
    'cortes', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'taller', c.taller, 'referencia', c.referencia, 'unidades', c.unidades,
        'enviado', c.enviado, 'prometido', c.prometido, 'recibidas', c.recibidas, 'rechazadas', c.rechazadas, 'recibido', c.recibido,
        'nota', c.nota, 'creado_por', c.creado_por) order by c.recibido nulls first, c.prometido)
      from (select * from public.produccion_cortes x where x.cuenta = p_cuenta
              and (x.recibido is null or x.recibido >= current_date - 120) order by x.enviado desc limit 1000) c), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.produccion_leer(text) from public, anon;
grant execute on function public.produccion_leer(text) to authenticated;

-- Reemplaza la lista completa de talleres, tarifas o insumos (p_tipo) por p_filas. Devuelve cuántas quedaron.
create or replace function public.produccion_config_guardar(p_cuenta text, p_tipo text, p_filas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_user text; n int;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia registra la producción de %', p_cuenta;
  end if;
  if jsonb_typeof(coalesce(p_filas, '[]'::jsonb)) <> 'array' then raise exception 'p_filas debe ser una lista'; end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  if p_tipo = 'talleres' then
    delete from public.produccion_talleres where cuenta = p_cuenta;
    insert into public.produccion_talleres (cuenta, nombre, capacidad_semana, capacidad_nueva, capacidad_desde, actualizado_por)
    select distinct on (btrim(x ->> 'nombre')) p_cuenta, btrim(x ->> 'nombre'), coalesce((x ->> 'capacidad_semana')::int, 0),
      nullif(x ->> 'capacidad_nueva', '')::int, nullif(x ->> 'capacidad_desde', '')::date, v_user
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
    where nullif(btrim(x ->> 'nombre'), '') is not null;
    select count(*) into n from public.produccion_talleres where cuenta = p_cuenta;
  elsif p_tipo = 'tarifas' then
    delete from public.produccion_tarifas where cuenta = p_cuenta;
    insert into public.produccion_tarifas (cuenta, referencia, tarifa, actualizado_por)
    select distinct on (btrim(x ->> 'referencia')) p_cuenta, btrim(x ->> 'referencia'), (x ->> 'tarifa')::numeric, v_user
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
    where nullif(btrim(x ->> 'referencia'), '') is not null and nullif(x ->> 'tarifa', '') is not null;
    select count(*) into n from public.produccion_tarifas where cuenta = p_cuenta;
  elsif p_tipo = 'insumos' then
    delete from public.produccion_insumos where cuenta = p_cuenta;
    insert into public.produccion_insumos (cuenta, insumo, unidad, minimo, disponible, por_prenda, actualizado_por)
    select distinct on (btrim(x ->> 'insumo')) p_cuenta, btrim(x ->> 'insumo'), nullif(btrim(x ->> 'unidad'), ''),
      nullif(x ->> 'minimo', '')::numeric, nullif(x ->> 'disponible', '')::numeric, nullif(x ->> 'por_prenda', '')::numeric, v_user
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
    where nullif(btrim(x ->> 'insumo'), '') is not null;
    select count(*) into n from public.produccion_insumos where cuenta = p_cuenta;
  else
    raise exception 'Tipo no válido: %', p_tipo;
  end if;
  return n;
end $$;
revoke all on function public.produccion_config_guardar(text, text, jsonb) from public, anon;
grant execute on function public.produccion_config_guardar(text, text, jsonb) to authenticated;

-- Registra un corte enviado a taller (sin id) o su recepción (con id: recibidas, rechazadas, fecha y nota).
-- Con {"id": N, "borrar": true} se borra un corte registrado por error.
create or replace function public.produccion_corte_guardar(p_cuenta text, p_corte jsonb) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_user text; v_id bigint := nullif(p_corte ->> 'id', '')::bigint;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia registra los cortes de %', p_cuenta;
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  if v_id is null then
    insert into public.produccion_cortes (cuenta, taller, referencia, unidades, enviado, prometido, nota, creado_por)
    values (p_cuenta, btrim(p_corte ->> 'taller'), btrim(p_corte ->> 'referencia'), (p_corte ->> 'unidades')::int,
      (p_corte ->> 'enviado')::date, (p_corte ->> 'prometido')::date, nullif(btrim(coalesce(p_corte ->> 'nota', '')), ''), v_user)
    returning id into v_id;
    return v_id;
  end if;
  if coalesce((p_corte ->> 'borrar')::boolean, false) then
    delete from public.produccion_cortes where cuenta = p_cuenta and id = v_id;
    return v_id;
  end if;
  if (p_corte ->> 'rechazadas')::int > (p_corte ->> 'recibidas')::int then
    raise exception 'Las rechazadas no pueden ser más que las recibidas';
  end if;
  update public.produccion_cortes set recibidas = nullif(p_corte ->> 'recibidas', '')::int,
    rechazadas = nullif(p_corte ->> 'rechazadas', '')::int, recibido = nullif(p_corte ->> 'recibido', '')::date,
    nota = coalesce(nullif(btrim(coalesce(p_corte ->> 'nota', '')), ''), nota), actualizado_en = now()
  where cuenta = p_cuenta and id = v_id;
  if not found then raise exception 'No existe el corte %', v_id; end if;
  return v_id;
end $$;
revoke all on function public.produccion_corte_guardar(text, jsonb) from public, anon;
grant execute on function public.produccion_corte_guardar(text, jsonb) to authenticated;

-- ───────── 5. Tendencia de los últimos 7 días ─────────
-- Venta y pedidos por día salen de las remisiones; el resto, de los valores que guarda el tablero cada día que se
-- abre (claves que empiezan por "t_" en gerencia_prioridades_dia). Un día sin dato queda en null.
create or replace function public.gerencia_tendencias(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[])) as ok),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  hoy as (select (now() + make_interval(mins => (select tz from cta)))::date as d),
  dias as (select ((select d from hoy) - k)::date as dia from generate_series(6, 0, -1) k),
  rem as (
    select (r.fecha_trans + make_interval(mins => (select tz from cta)))::date as dia, coalesce(r.subtotal, r.total) as valor
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido) and r.vigente and r.fecha_trans >= now() - interval '9 days'
  ),
  claves as (
    select distinct p.clave from public.gerencia_prioridades_dia p
    where p.cuenta = p_cuenta and (select ok from permitido) and p.clave like 't\_%' and p.dia >= (select d from hoy) - 6
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'dias', (select jsonb_agg(dia order by dia) from dias),
    'venta', (select jsonb_agg((select coalesce(sum(valor), 0) from rem where rem.dia = dias.dia) order by dia) from dias),
    'pedidos', (select jsonb_agg((select count(*) from rem where rem.dia = dias.dia) order by dia) from dias),
    'series', coalesce((select jsonb_object_agg(c.clave, (select jsonb_agg((select p.valor from public.gerencia_prioridades_dia p
          where p.cuenta = p_cuenta and p.dia = dias.dia and p.clave = c.clave) order by dias.dia) from dias))
      from claves c), '{}'::jsonb)
  ) end;
$$;
revoke all on function public.gerencia_tendencias(text) from public, anon;
grant execute on function public.gerencia_tendencias(text) to authenticated;
