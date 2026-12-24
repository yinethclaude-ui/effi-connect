-- Tablero administrativo y contable: registro de pagos a partir de fotos de los soportes.
-- La función "contable" lee la foto con IA, la persona confirma y se crea en Effi el documento que corresponde
-- (comprobante de egreso, de ingreso, anticipo de nómina o transferencia de fondos) con la foto adjunta. El asiento
-- contable lo genera Effi a partir del documento (comprobante contable automático). Aquí queda la bitácora.
-- Módulo: tablero_contable (apps/web/src/lib/modulos.ts).

create table public.contable_registros (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts (slug) on delete cascade on update cascade,
  clave text not null unique, -- idempotencia: la misma foto no crea dos documentos
  creado_en timestamptz not null default now(),
  creado_por text,
  tipo text not null check (tipo in ('gasto', 'ingreso', 'anticipo_nomina', 'transferencia')),
  estado text not null check (estado in ('creado', 'error')),
  fecha date not null,
  tercero text,
  concepto text not null default '',
  valor numeric not null check (valor > 0),
  documento text, -- número del documento en Effi (p. ej. PPAL-14)
  effi_sucursal integer,
  effi_id bigint,
  adjunto boolean not null default false,
  ia jsonb, -- lo que propuso la IA (para comparar con lo que se registró)
  enviado jsonb, -- cuerpo enviado a Effi
  respuesta jsonb, -- respuesta de Effi
  error text
);
create index contable_registros_cuenta_fecha on public.contable_registros (cuenta, creado_en desc);
-- Sin políticas: nadie la lee directo por la API; el tablero usa contable_leer y la función guarda con la llave de servicio.
alter table public.contable_registros enable row level security;

-- Quién lo usa: el dueño, los socios y quien tenga el módulo.
create function public.contable_puede(p_cuenta text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_contable']::text[]));
$$;
revoke all on function public.contable_puede(text) from public, anon;
grant execute on function public.contable_puede(text) to authenticated, service_role;

-- Lo que muestra el tablero: registros del periodo, totales por tipo y si la IA está configurada.
create function public.contable_leer(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with r as (
    select * from public.contable_registros
    where public.contable_puede(p_cuenta) and cuenta = p_cuenta
      and (creado_en at time zone 'America/Bogota')::date between p_desde and p_hasta
  )
  select case when public.contable_puede(p_cuenta) then jsonb_build_object(
    'ia', exists (select 1 from vault.secrets where name = 'ia_api_key_' || p_cuenta),
    'por_tipo', coalesce((select jsonb_object_agg(tipo, jsonb_build_object('n', n, 'total', total)) from (
        select tipo, count(*) as n, sum(valor) as total from r where estado = 'creado' group by tipo) t), '{}'::jsonb),
    'creados', (select count(*) from r where estado = 'creado'),
    'errores', (select count(*) from r where estado = 'error'),
    'sin_adjunto', (select count(*) from r where estado = 'creado' and not adjunto and tipo <> 'transferencia'),
    'registros', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'creado_en', creado_en, 'creado_por', creado_por, 'tipo', tipo, 'estado', estado, 'fecha', fecha,
        'tercero', tercero, 'concepto', concepto, 'valor', valor, 'documento', documento, 'adjunto', adjunto, 'error', error,
        'ia_valor', ia -> 'valor', 'ia_tipo', ia ->> 'tipo') order by creado_en desc)
      from (select * from r order by creado_en desc limit 300) x), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.contable_leer(text, date, date) from public, anon;
grant execute on function public.contable_leer(text, date, date) to authenticated;

-- Clave de Anthropic de la cuenta (Vault). Solo el dueño la guarda; vacía, se borra.
create function public.contable_guardar_ia(p_cuenta text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_key text := nullif(trim(coalesce(p_key, '')), '');
begin
  if not public.app_es_owner() then raise exception 'Solo el dueño del panel guarda la clave de la IA'; end if;
  if not exists (select 1 from public.effi_accounts where slug = p_cuenta) then raise exception 'Cuenta desconocida'; end if;
  if v_key is not null and (length(v_key) < 20 or v_key !~ '^sk-ant-') then raise exception 'La clave de Anthropic empieza por sk-ant-: cópiala entera'; end if;
  select id into v_id from vault.secrets where name = 'ia_api_key_' || p_cuenta;
  if v_key is null then
    delete from vault.secrets where id = v_id;
    return false;
  end if;
  if v_id is null then
    perform vault.create_secret(v_key, 'ia_api_key_' || p_cuenta, 'Clave de Anthropic de ' || p_cuenta || ' (registro contable por fotos)');
  else
    perform vault.update_secret(v_id, v_key);
  end if;
  return true;
end $$;
revoke all on function public.contable_guardar_ia(text, text) from public, anon;
grant execute on function public.contable_guardar_ia(text, text) to authenticated;

-- Solo la función "contable" (llave de servicio) lee la clave, busca y guarda los registros.
create function public.contable_ia_key(p_cuenta text) returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'ia_api_key_' || p_cuenta;
$$;
revoke all on function public.contable_ia_key(text) from public, anon, authenticated;
grant execute on function public.contable_ia_key(text) to service_role;

create function public.contable_registro_por_clave(p_clave text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) - 'enviado' - 'respuesta' - 'ia' from public.contable_registros r where r.clave = p_clave;
$$;
revoke all on function public.contable_registro_por_clave(text) from public, anon, authenticated;
grant execute on function public.contable_registro_por_clave(text) to service_role;

-- Guarda el resultado de un intento. Un error se puede reintentar con la misma clave; un registro creado no se pisa.
create function public.contable_registrar(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v public.contable_registros;
begin
  insert into public.contable_registros as c (cuenta, clave, creado_por, tipo, estado, fecha, tercero, concepto, valor, documento,
    effi_sucursal, effi_id, adjunto, ia, enviado, respuesta, error)
  values (p ->> 'cuenta', p ->> 'clave', p ->> 'creado_por', p ->> 'tipo', p ->> 'estado', (p ->> 'fecha')::date, p ->> 'tercero',
    coalesce(p ->> 'concepto', ''), (p ->> 'valor')::numeric, p ->> 'documento', (p ->> 'effi_sucursal')::integer,
    (p ->> 'effi_id')::bigint, coalesce((p ->> 'adjunto')::boolean, false), p -> 'ia', p -> 'enviado', p -> 'respuesta', p ->> 'error')
  on conflict (clave) do update set
    estado = excluded.estado, creado_en = now(), creado_por = excluded.creado_por, tipo = excluded.tipo, fecha = excluded.fecha,
    tercero = excluded.tercero, concepto = excluded.concepto, valor = excluded.valor, documento = excluded.documento,
    effi_sucursal = excluded.effi_sucursal, effi_id = excluded.effi_id, adjunto = excluded.adjunto, ia = excluded.ia,
    enviado = excluded.enviado, respuesta = excluded.respuesta, error = excluded.error
    where c.estado = 'error' and c.cuenta = excluded.cuenta
  returning * into v;
  if v.id is null then select * into v from public.contable_registros where clave = p ->> 'clave'; end if;
  return to_jsonb(v) - 'enviado' - 'respuesta' - 'ia';
end $$;
revoke all on function public.contable_registrar(jsonb) from public, anon, authenticated;
grant execute on function public.contable_registrar(jsonb) to service_role;
