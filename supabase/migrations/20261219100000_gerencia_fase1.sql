-- Tablero de gerencia, fases 1 a 3 del documento de cambios: hora real de sincronización, comparación homogénea,
-- metas configurables, cierre contable marcado a mano, valor de ayer de cada prioridad y su valor en pesos.

-- ───────── 1. Última sincronización con Effi de las cuentas que ve el usuario (el pie del menú la usaba y no existía) ─────────
create or replace function public.app_ultimo_sync() returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(s.ultimo_ok) from public.effi_sync_state s where s.cuenta = any (public.app_cuentas_visibles_en(array['resumen', 'global', 'oficina', 'guias', 'novedades', 'dinero',
    'automatizacion', 'proveeduria', 'fidelizacion', 'tablero_logistica', 'tablero_comercial', 'tablero_gerencia']::text[]));
$$;
revoke all on function public.app_ultimo_sync() from public, anon;
grant execute on function public.app_ultimo_sync() to authenticated;

-- ───────── 2. Indicadores de un rango: además del rango pedido, el de comparación (periodo 'comparar') ─────────
alter table public.prov_indicadores drop constraint if exists prov_indicadores_periodo_check;
alter table public.prov_indicadores add constraint prov_indicadores_periodo_check
  check (periodo in ('hoy', 'ayer', '7d', 'mes', 'mes_ant', 'rango', 'comparar'));
create or replace function public.tablero_indicadores_rango(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(x.bloque, x.datos), '{}'::jsonb)
  from (
    select distinct on (i.bloque) i.bloque, i.datos || jsonb_build_object('_desde', i.desde, '_hasta', i.hasta, '_actualizado', i.actualizado_en) as datos
    from public.prov_indicadores i
    where i.cuenta = p_cuenta
      and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_comercial', 'tablero_gerencia']::text[]))
      and ((i.periodo in ('rango', 'comparar') and i.desde = p_desde and i.hasta = p_hasta)
        or (i.bloque in ('inventario', 'cartera', 'tesoreria', 'alertas', 'nomina') and i.periodo = 'mes'))
    order by i.bloque, i.actualizado_en desc
  ) x;
$$;

-- ───────── 3. Metas y semáforos por indicador (verde = meta, rojo = desde dónde hay que actuar) ─────────
create table if not exists public.tablero_metas (
  cuenta text not null references public.effi_accounts (slug),
  indicador text not null,
  verde numeric,
  rojo numeric,
  actualizado_por text,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, indicador)
);
alter table public.tablero_metas enable row level security;

create or replace function public.tablero_metas_leer(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(m.indicador, jsonb_build_object('verde', m.verde, 'rojo', m.rojo, 'por', m.actualizado_por, 'en', m.actualizado_en)), '{}'::jsonb)
  from public.tablero_metas m
  where m.cuenta = p_cuenta
    and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_comercial', 'tablero_gerencia']::text[]));
$$;
revoke all on function public.tablero_metas_leer(text) from public, anon;
grant execute on function public.tablero_metas_leer(text) to authenticated;

-- p_metas: {"margen_bruto": {"verde": 0.7, "rojo": 0.4}, ...}. Un indicador con verde y rojo vacíos se borra.
create or replace function public.tablero_metas_guardar(p_cuenta text, p_metas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare v_user text; n int := 0; k text; v jsonb;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Solo gerencia puede cambiar las metas de %', p_cuenta;
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  for k, v in select * from jsonb_each(coalesce(p_metas, '{}'::jsonb)) loop
    if nullif(v ->> 'verde', '') is null and nullif(v ->> 'rojo', '') is null then
      delete from public.tablero_metas where cuenta = p_cuenta and indicador = k;
    else
      insert into public.tablero_metas (cuenta, indicador, verde, rojo, actualizado_por, actualizado_en)
      values (p_cuenta, k, nullif(v ->> 'verde', '')::numeric, nullif(v ->> 'rojo', '')::numeric, v_user, now())
      on conflict (cuenta, indicador) do update set verde = excluded.verde, rojo = excluded.rojo,
        actualizado_por = excluded.actualizado_por, actualizado_en = excluded.actualizado_en
      where tablero_metas.verde is distinct from excluded.verde or tablero_metas.rojo is distinct from excluded.rojo;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.tablero_metas_guardar(text, jsonb) from public, anon;
grant execute on function public.tablero_metas_guardar(text, jsonb) to authenticated;

-- ───────── 4. Último mes cerrado por la contadora (se marca a mano) ─────────
create table if not exists public.gerencia_cierre (
  cuenta text primary key references public.effi_accounts (slug),
  ultimo_mes date not null,        -- primer día del último mes cerrado
  marcado_por text,
  marcado_en timestamptz not null default now()
);
alter table public.gerencia_cierre enable row level security;

create or replace function public.gerencia_cierre_leer(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(c) - 'cuenta' from public.gerencia_cierre c
  where c.cuenta = p_cuenta and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]));
$$;
revoke all on function public.gerencia_cierre_leer(text) from public, anon;
grant execute on function public.gerencia_cierre_leer(text) to authenticated;

create or replace function public.gerencia_marcar_cierre(p_cuenta text, p_mes date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_user text;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then
    raise exception 'Sin permiso para marcar el cierre de %', p_cuenta;
  end if;
  if p_mes is null or p_mes > date_trunc('month', now())::date then raise exception 'Mes no válido'; end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  insert into public.gerencia_cierre (cuenta, ultimo_mes, marcado_por, marcado_en)
  values (p_cuenta, date_trunc('month', p_mes)::date, v_user, now())
  on conflict (cuenta) do update set ultimo_mes = excluded.ultimo_mes, marcado_por = excluded.marcado_por, marcado_en = excluded.marcado_en
  where gerencia_cierre.cuenta = excluded.cuenta;
end $$;
revoke all on function public.gerencia_marcar_cierre(text, date) from public, anon;
grant execute on function public.gerencia_marcar_cierre(text, date) to authenticated;

-- ───────── 5. Valor de cada prioridad por día, para mostrar "ayer 290 ▲" ─────────
create table if not exists public.gerencia_prioridades_dia (
  cuenta text not null references public.effi_accounts (slug),
  dia date not null,
  clave text not null,
  valor numeric not null,
  primary key (cuenta, dia, clave)
);
alter table public.gerencia_prioridades_dia enable row level security;

-- Guarda el valor de hoy de cada prioridad (el último que se vio en el día) y devuelve los de ayer.
create or replace function public.gerencia_registrar_prioridades(p_cuenta text, p_valores jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_hoy date; v_ayer jsonb;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_gerencia']::text[]))) then return '{}'::jsonb; end if;
  v_hoy := (now() + make_interval(mins => coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300)))::date;
  insert into public.gerencia_prioridades_dia (cuenta, dia, clave, valor)
  select p_cuenta, v_hoy, e.key, (e.value #>> '{}')::numeric
  from jsonb_each(coalesce(p_valores, '{}'::jsonb)) e
  where jsonb_typeof(e.value) = 'number'
  on conflict (cuenta, dia, clave) do update set valor = excluded.valor
  where gerencia_prioridades_dia.valor is distinct from excluded.valor;
  delete from public.gerencia_prioridades_dia where cuenta = p_cuenta and dia < v_hoy - 90;
  select coalesce(jsonb_object_agg(p.clave, p.valor), '{}'::jsonb) into v_ayer
  from public.gerencia_prioridades_dia p where p.cuenta = p_cuenta and p.dia = v_hoy - 1;
  return v_ayer;
end $$;
revoke all on function public.gerencia_registrar_prioridades(text, jsonb) from public, anon;
grant execute on function public.gerencia_registrar_prioridades(text, jsonb) to authenticated;

-- ───────── 6. Logística: valor en pesos de cada aviso (para ordenar las prioridades por impacto) ─────────
do $$
declare def text;
begin
  def := pg_get_functiondef('public.tablero_logistica(text, int, int, date, date, text)'::regprocedure);
  def := replace(def, '''n_rezagadas'', (select count(*) from rezagadas),',
    '''n_rezagadas'', (select count(*) from rezagadas), ''valor_rezagadas'', (select coalesce(sum(valor_recaudo), 0) from rezagadas),');
  def := replace(def, '''n_sin_escaneo'', (select count(*) from sin_escaneo),',
    '''n_sin_escaneo'', (select count(*) from sin_escaneo), ''valor_sin_escaneo'', (select coalesce(sum(valor_recaudo), 0) from sin_escaneo),');
  def := replace(def, '''n_quietas'', (select count(*) from quietas),',
    '''n_quietas'', (select count(*) from quietas), ''valor_quietas'', (select coalesce(sum(valor_recaudo), 0) from quietas),');
  def := replace(def, '''n_sueltas'', (select count(*) from clas_p where cat = ''anular''),',
    '''n_sueltas'', (select count(*) from clas_p where cat = ''anular''), ''valor_sueltas'', (select coalesce(sum(coalesce(subtotal, total)), 0) from clas_p where cat = ''anular''),');
  def := replace(def, '''n_revisar'', (select count(*) from clas_p where cat = ''revisar''),',
    '''n_revisar'', (select count(*) from clas_p where cat = ''revisar''), ''valor_revisar'', (select coalesce(sum(coalesce(subtotal, total)), 0) from clas_p where cat = ''revisar''),');
  if def not like '%''valor_rezagadas''%' or def not like '%''valor_sin_escaneo''%' or def not like '%''valor_quietas''%'
     or def not like '%''valor_sueltas''%' or def not like '%''valor_revisar''%' then
    raise exception 'No se pudieron agregar los valores a tablero_logistica';
  end if;
  execute def;
end $$;
