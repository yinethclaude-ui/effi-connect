-- Tablero de logística rehecho con las reglas acordadas con la operación (proveedor dropshipping).
--
-- Reglas:
--  * Todo sale del estado ACTUAL en Effi (estado global de la guía, vigente/anulada). Las guías se vuelven a leer de
--    Effi cada 15 minutos (30 días) y cada 3 horas (150 días); las remisiones cada 3 horas (150 días).
--  * Una guía anulada nunca cuenta como activa.
--  * La guía la crea el dropshipper en SU empresa: el campo de guía de la remisión casi siempre está vacío. El cruce
--    remisión ↔ guía es por transaccion_dropshipping contra las guías donde la empresa es proveedor (vigentes y anuladas).
--  * La relación de despacho puede estar en la guía o en la remisión de la empresa (lo normal en dropshipping).
--
-- Tarjetas: rezagadas, despachadas sin escaneo, remisiones para anular, en espera, revisar antes de anular,
-- remisiones de oficina, sin movimiento y posibles duplicados (con decisión y nota obligatoria).

-- ───────── 1. Campos que faltaban de Effi ─────────
alter table public.effi_guias
  add column if not exists telefonos_remitente text,
  add column if not exists sucursal_venta_proveedor int,
  add column if not exists prefijo_venta_proveedor text,
  add column if not exists id_venta_proveedor bigint,
  add column if not exists est_transaccion_dropshipping smallint,
  add column if not exists estado_dropshipping text,
  add column if not exists empresa_relacion_despacho bigint,
  add column if not exists sucursal_relacion_despacho int,
  add column if not exists prefijo_relacion_despacho text,
  add column if not exists id_relacion_despacho bigint;

-- effi_upsert_guias toma los campos por nombre (jsonb_populate_recordset). La relación de despacho se copia tal cual
-- (si la sacan de la relación, queda vacía); lo demás, solo si llega.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.effi_upsert_guias'::regproc);
  d := replace(d, 'ultimo_cambio_estado, nombre_remitente)',
    'ultimo_cambio_estado, nombre_remitente, telefonos_remitente, sucursal_venta_proveedor, prefijo_venta_proveedor, id_venta_proveedor, est_transaccion_dropshipping, estado_dropshipping, empresa_relacion_despacho, sucursal_relacion_despacho, prefijo_relacion_despacho, id_relacion_despacho)');
  d := replace(d, 'r.ultimo_cambio_estado, r.nombre_remitente',
    'r.ultimo_cambio_estado, r.nombre_remitente, r.telefonos_remitente, r.sucursal_venta_proveedor, r.prefijo_venta_proveedor, r.id_venta_proveedor, r.est_transaccion_dropshipping, r.estado_dropshipping, r.empresa_relacion_despacho, r.sucursal_relacion_despacho, r.prefijo_relacion_despacho, r.id_relacion_despacho');
  d := replace(d, '    actualizado_en = now();',
    '    telefonos_remitente = coalesce(excluded.telefonos_remitente, effi_guias.telefonos_remitente),' || chr(10) ||
    '    sucursal_venta_proveedor = coalesce(excluded.sucursal_venta_proveedor, effi_guias.sucursal_venta_proveedor),' || chr(10) ||
    '    prefijo_venta_proveedor = coalesce(excluded.prefijo_venta_proveedor, effi_guias.prefijo_venta_proveedor),' || chr(10) ||
    '    id_venta_proveedor = coalesce(excluded.id_venta_proveedor, effi_guias.id_venta_proveedor),' || chr(10) ||
    '    est_transaccion_dropshipping = coalesce(excluded.est_transaccion_dropshipping, effi_guias.est_transaccion_dropshipping),' || chr(10) ||
    '    estado_dropshipping = coalesce(excluded.estado_dropshipping, effi_guias.estado_dropshipping),' || chr(10) ||
    '    empresa_relacion_despacho = excluded.empresa_relacion_despacho,' || chr(10) ||
    '    sucursal_relacion_despacho = excluded.sucursal_relacion_despacho,' || chr(10) ||
    '    prefijo_relacion_despacho = excluded.prefijo_relacion_despacho,' || chr(10) ||
    '    id_relacion_despacho = excluded.id_relacion_despacho,' || chr(10) ||
    '    actualizado_en = now();');
  if d not like '%r.id_relacion_despacho%' or d not like '%excluded.id_relacion_despacho%' then
    raise exception 'No se pudo agregar la relación de despacho a effi_upsert_guias';
  end if;
  execute d;
end $$;

-- Las guías de dropshipping son de la empresa del dropshipper y su historial de estados no siempre llega: cuando la
-- relectura trae un estado distinto, ese momento cuenta como el último cambio (si el historial no trajo uno más nuevo).
create or replace function public.effi_guias_marcar_cambio() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.est_guia_efficommerce is distinct from old.est_guia_efficommerce
     and (new.ultimo_cambio_estado is null or new.ultimo_cambio_estado <= coalesce(old.ultimo_cambio_estado, '-infinity')) then
    new.ultimo_cambio_estado := now();
  end if;
  return new;
end $$;
drop trigger if exists effi_guias_marcar_cambio on public.effi_guias;
create trigger effi_guias_marcar_cambio before update of est_guia_efficommerce on public.effi_guias
  for each row execute function public.effi_guias_marcar_cambio();

create index if not exists effi_guias_venta_proveedor on public.effi_guias (cuenta, sucursal_venta_proveedor, id_venta_proveedor) where id_venta_proveedor is not null;

-- Remisiones: identificador visible (PPAL-123), estado de la transacción dropshipping, relación de despacho y detalle de
-- artículos (referencia, descripción, cantidad, subtotal sin IVA, IVA) para el consolidado de productos a anular.
-- relacion_cargada = la fila ya la trajo la versión de proveeduria que lee estos campos.
alter table public.prov_remisiones
  add column if not exists id_transaccion text,
  add column if not exists est_transaccion_dropshipping smallint,
  add column if not exists empresa_relacion_despacho bigint,
  add column if not exists sucursal_relacion_despacho int,
  add column if not exists prefijo_relacion_despacho text,
  add column if not exists id_relacion_despacho bigint,
  add column if not exists detalles jsonb,
  add column if not exists relacion_cargada boolean not null default false;

-- ───────── 2. Decisiones sobre posibles duplicados ─────────
create table if not exists public.logistica_duplicados (
  id bigint generated always as identity primary key,
  cuenta text not null references public.effi_accounts (slug),
  guias text[] not null,              -- claves empresa-sucursal-id de las guías del grupo, ordenadas
  decision text not null check (decision in ('duplicado', 'distintas')),
  despachar text,                     -- la guía que sí se despacha (si es duplicado)
  anular text[] not null default '{}', -- las demás: pasan a guías por anular y su remisión a remisiones para anular
  nota text not null check (length(btrim(nota)) >= 5),
  usuario_id uuid,
  usuario text,
  creado_en timestamptz not null default now()
);
alter table public.logistica_duplicados enable row level security;
create index if not exists logistica_duplicados_cuenta on public.logistica_duplicados (cuenta);

create or replace function public.logistica_decidir_duplicado(p_cuenta text, p_guias text[], p_decision text, p_despachar text, p_nota text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_guias text[]; v_user text;
begin
  if not (p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica']::text[]))) then
    raise exception 'Sin permiso para decidir duplicados en %', p_cuenta;
  end if;
  if p_decision not in ('duplicado', 'distintas') then raise exception 'Decisión no válida'; end if;
  if length(btrim(coalesce(p_nota, ''))) < 5 then raise exception 'La nota es obligatoria: quién lo confirmó y cómo'; end if;
  v_guias := array(select distinct x from unnest(p_guias) x where x is not null order by 1);
  if cardinality(v_guias) < 2 then raise exception 'Se necesitan al menos dos guías'; end if;
  if p_decision = 'duplicado' and (p_despachar is null or not (p_despachar = any (v_guias))) then
    raise exception 'Elige cuál guía se despacha';
  end if;
  select coalesce(nullif(u.nombre, ''), u.email) into v_user from public.app_usuarios u where u.user_id = auth.uid();
  insert into public.logistica_duplicados (cuenta, guias, decision, despachar, anular, nota, usuario_id, usuario)
  values (p_cuenta, v_guias, p_decision, case when p_decision = 'duplicado' then p_despachar end,
          case when p_decision = 'duplicado' then array(select x from unnest(v_guias) x where x <> p_despachar) else '{}' end,
          btrim(p_nota), auth.uid(), v_user)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.logistica_decidir_duplicado(text, text[], text, text, text) from public, anon;
grant execute on function public.logistica_decidir_duplicado(text, text[], text, text, text) to authenticated;

-- Texto estándar para comparar nombres y direcciones: sin tildes, sin mayúsculas, sin espacios dobles ni signos.
create or replace function public.logistica_norm(p text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(regexp_replace(regexp_replace(
    translate(lower(coalesce(p, '')), 'áéíóúàèìòùäëïöüâêîôûñç', 'aeiouaeiouaeiouaeiounc'),
    '[^a-z0-9 ]', ' ', 'g'), '\s+', ' ', 'g')), '');
$$;

-- ───────── 3. El tablero ─────────
create or replace function public.tablero_logistica(p_cuenta text, p_dias_rezago int default 1, p_dias_quieta int default 5,
  p_desde date default null, p_hasta date default null, p_orden text default 'asc')
returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
  with permitido as (
    select p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_logistica', 'tablero_gerencia', 'tablero_comercial']::text[])) as ok
  ),
  cta as (select coalesce((select tz_offset_min from public.effi_accounts where slug = p_cuenta), -300) as tz),
  hoy as (select (now() + make_interval(mins => (select tz from cta)))::date as d),
  rango as (
    select p_desde is not null or p_hasta is not null as filtrado,
      coalesce(p_hasta, (select d from hoy)) as hasta,
      -- Guías: sin filtro, las de 150 días (las que se releen de Effi). Remisiones: sin filtro, todas.
      coalesce(p_desde, (select d from hoy) - 149) as desde_g,
      coalesce(p_desde, date '2000-01-01') as desde_r
  ),
  asc_ as (select lower(coalesce(p_orden, 'asc')) <> 'desc' as a),
  marcadas as (
    select distinct m.clave from public.logistica_duplicados d, unnest(d.anular) as m(clave)
    where d.cuenta = p_cuenta and d.decision = 'duplicado'
  ),
  -- Remisiones de la empresa (todas: sirven para cruzar con las guías).
  rem as (
    select r.*, coalesce(r.id_transaccion, r.sucursal || '-' || r.id) as remision,
      (r.fecha_trans + make_interval(mins => (select tz from cta)))::date as dia,
      case when r.id_relacion_despacho is not null then coalesce(nullif(r.prefijo_relacion_despacho, '') || '-', '') || r.id_relacion_despacho end as relacion,
      coalesce(r.est_transaccion_dropshipping,
        case when lower(r.estado_dropshipping) like 'rechaz%' then 3 when lower(r.estado_dropshipping) like 'pendiente%' then 1
             when lower(r.estado_dropshipping) like 'aprob%' then 2 end) as est_drop
    from public.prov_remisiones r
    where r.cuenta = p_cuenta and (select ok from permitido)
  ),
  rem_td as (select distinct on (transaccion_dropshipping) * from rem where transaccion_dropshipping is not null
             order by transaccion_dropshipping, vigente desc, fecha_trans desc),
  -- Guías del periodo (y 3 días antes, para los duplicados).
  g as (
    select gg.cuenta, gg.empresa, gg.sucursal, gg.id, gg.guia, gg.fecha_trans, gg.transaccion_dropshipping,
      gg.empresa || '-' || gg.sucursal || '-' || gg.id as clave,
      (gg.fecha_anular is null and gg.vigente is not false) as viva,
      case when gg.fecha_recaudo is not null then 'ENTREGADO'
           when gg.est_guia_efficommerce is null then 'SIN_ESTADO'
           else public.effi_estado_unificado(gg.est_guia_efficommerce) end as est,
      gg.estado_efficommerce, gg.est_guia_efficommerce,
      (gg.fecha_trans + make_interval(mins => (select tz from cta)))::date as dia,
      gg.nombre_destinatario, gg.id_destinatario, gg.telefonos_destinatario, gg.direccion_destinatario,
      gg.nombre_ciudad_destinatario as ciudad,
      coalesce(gg.nombre_transportadora_efficommerce, gg.nombre_transportadora) as transportadora,
      gg.nombre_empresa_distribuidor as dropshipper, gg.nombre_remitente, gg.telefonos_remitente,
      gg.contenido, gg.valor_recaudo, gg.valor_flete, gg.fecha_estado_final,
      coalesce(gg.ultimo_cambio_estado, gg.fecha_trans) as ultimo_cambio,
      coalesce(rt.remision, ra.remision, rb.remision,
        case when gg.id_venta_proveedor is not null then coalesce(nullif(gg.prefijo_venta_proveedor, '') || '-', '') || gg.id_venta_proveedor end) as remision,
      coalesce(rt.productos, ra.productos, rb.productos) as productos,
      coalesce(case when gg.id_relacion_despacho is not null then coalesce(nullif(gg.prefijo_relacion_despacho, '') || '-', '') || gg.id_relacion_despacho end,
               rt.relacion, ra.relacion, rb.relacion) as relacion
    from public.effi_guias gg
    left join rem_td rt on rt.transaccion_dropshipping = gg.transaccion_dropshipping
    left join rem ra on gg.id_venta_proveedor is not null and ra.sucursal = gg.sucursal_venta_proveedor and ra.id = gg.id_venta_proveedor
    left join rem rb on gg.transaccion_dropshipping is null and gg.t_trans_ref = 4 and rb.sucursal = gg.sucursal_ref and rb.id = gg.id_ref
    where gg.cuenta = p_cuenta and (select ok from permitido)
      and gg.fecha_trans >= ((select desde_g from rango) - 4)::timestamptz
  ),
  gp as (select * from g where dia between (select desde_g from rango) and (select hasta from rango)),
  vivas as (select * from gp where viva and est <> 'EXCLUIDA'),
  fila_guia as (
    select v.*, (select d from hoy) - v.dia as dias,
      extract(day from now() - v.ultimo_cambio)::int as dias_quieta,
      v.clave in (select clave from marcadas) as marcada
    from vivas v
  ),
  rezagadas as (select * from fila_guia where est = 'PENDIENTE' and relacion is null and fecha_trans < now() - make_interval(days => p_dias_rezago)),
  sin_escaneo as (select * from fila_guia where est = 'PENDIENTE' and relacion is not null),
  quietas as (select * from fila_guia where est in ('EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA') and ultimo_cambio < now() - make_interval(days => p_dias_quieta)),
  -- Guías de cada transacción dropshipping (de cualquier fecha), vigentes y anuladas.
  gtd as (
    select x.transaccion_dropshipping as td,
      bool_or(x.fecha_anular is null and x.vigente is not false and (x.empresa || '-' || x.sucursal || '-' || x.id) not in (select clave from marcadas)) as viva_ok,
      bool_or(x.fecha_anular is null and x.vigente is not false and (x.empresa || '-' || x.sucursal || '-' || x.id) in (select clave from marcadas)) as viva_marcada,
      string_agg(case when x.fecha_anular is not null or x.vigente is false then coalesce(nullif(x.guia, ''), '#' || x.id) end, ', ') as anuladas,
      string_agg(case when x.fecha_anular is null and x.vigente is not false then coalesce(nullif(x.guia, ''), '#' || x.id) end, ', ') as vigentes
    from public.effi_guias x
    where x.cuenta = p_cuenta and (select ok from permitido)
      and x.transaccion_dropshipping in (select transaccion_dropshipping from rem where vigente and transaccion_dropshipping is not null)
    group by 1
  ),
  gref as (
    select x.sucursal_ref, x.id_ref, bool_or(x.fecha_anular is null and x.vigente is not false) as viva
    from public.effi_guias x
    where x.cuenta = p_cuenta and (select ok from permitido) and x.t_trans_ref = 4 and x.transaccion_dropshipping is null
    group by 1, 2
  ),
  clas as (
    select r.sucursal, r.id, r.remision, r.fecha_trans, r.dia, r.total, r.subtotal, r.impuestos, r.cliente, r.ciudad, r.estado,
      r.distribuidor as dropshipper, r.estado_dropshipping, r.est_drop, r.transaccion_dropshipping, r.relacion, r.productos, r.detalles,
      t.anuladas as guias_anuladas, t.vigentes as guias_vigentes,
      (select d from hoy) - r.dia as dias,
      case
        when r.transaccion_dropshipping is null then 'oficina'
        when coalesce(t.viva_ok, false) then 'con_guia'
        when r.relacion is not null then 'revisar'
        when coalesce(t.viva_marcada, false) then 'anular'
        when r.est_drop = 3 then 'anular'
        when r.est_drop = 1 and r.dia < (select d from hoy) - 2 then 'anular'
        when r.est_drop = 1 then 'espera'
        else 'revisar'
      end as cat,
      case
        when r.transaccion_dropshipping is null then
          case when r.relacion is not null then 'En relación de despacho ' || r.relacion
               when coalesce(gr.viva, false) or r.id_guia_transporte is not null or coalesce(r.guia, '') <> '' then 'Con guía propia'
               else 'Sin guía' end
        when coalesce(t.viva_ok, false) then 'Con guía vigente'
        when r.relacion is not null then 'En relación de despacho ' || r.relacion ||
          case when t.anuladas is not null then ' · guía anulada ' || t.anuladas else ' · nunca tuvo guía' end
        when coalesce(t.viva_marcada, false) then 'Duplicado confirmado'
        when r.est_drop in (1, 3) then case when t.anuladas is not null then 'Guía anulada' else 'Nunca tuvo guía' end
        when r.est_drop = 2 then 'Aprobada sin guía vigente'
        else 'Estado dropshipping: ' || coalesce(r.estado_dropshipping, 'sin estado')
      end as situacion
    from rem r
    left join gtd t on t.td = r.transaccion_dropshipping
    left join gref gr on r.transaccion_dropshipping is null and gr.sucursal_ref = r.sucursal and gr.id_ref = r.id
    where r.vigente
  ),
  clas_p as (select * from clas where dia between (select desde_r from rango) and (select hasta from rango)),
  -- ───── Posibles duplicados: mismo destinatario (cédula, teléfono o nombre + dirección) en 3 días, cualquier dropshipper ─────
  dbase as (
    select g.*,
      case when length(regexp_replace(coalesce(g.id_destinatario, ''), '\D', '', 'g')) >= 5 then regexp_replace(g.id_destinatario, '\D', '', 'g') end as k_doc,
      case when length(regexp_replace(coalesce(g.telefonos_destinatario, ''), '\D', '', 'g')) >= 7 then right(regexp_replace(g.telefonos_destinatario, '\D', '', 'g'), 10) end as k_tel,
      case when public.logistica_norm(g.nombre_destinatario) is not null and public.logistica_norm(g.direccion_destinatario) is not null
           then public.logistica_norm(g.nombre_destinatario) || '|' || public.logistica_norm(g.direccion_destinatario) end as k_nd,
      coalesce(lower(g.productos), public.logistica_norm(g.contenido), '') as k_prod
    from g where g.viva and g.est <> 'EXCLUIDA'
  ),
  pares as (
    select a.clave as a, b.clave as b from dbase a join dbase b on a.k_doc = b.k_doc and a.clave < b.clave and abs(extract(epoch from a.fecha_trans - b.fecha_trans)) <= 3 * 86400
    union select a.clave, b.clave from dbase a join dbase b on a.k_tel = b.k_tel and a.clave < b.clave and abs(extract(epoch from a.fecha_trans - b.fecha_trans)) <= 3 * 86400
    union select a.clave, b.clave from dbase a join dbase b on a.k_nd = b.k_nd and a.clave < b.clave and abs(extract(epoch from a.fecha_trans - b.fecha_trans)) <= 3 * 86400
  ),
  aristas as (select a, b from pares union select b, a from pares),
  alcance as (
    with recursive al(n, c) as (
      select a, a from aristas
      union
      select x.b, al.c from al join aristas x on x.a = al.n
    ) select n, min(c) as grupo from al group by n
  ),
  grupos as (
    select al.grupo, array_agg(d.clave order by d.clave) as claves,
      bool_or(d.dia between (select desde_g from rango) and (select hasta from rango)) as en_periodo,
      count(distinct d.k_prod) = 1 as mismos_productos,
      count(distinct coalesce(d.dropshipper, '')) as n_drop,
      bool_and(d.est in ('PENDIENTE', 'SIN_ESTADO')) as ninguna_salio,
      min(d.fecha_trans) as primera
    from alcance al join dbase d on d.clave = al.n
    group by al.grupo
  ),
  grupos_abiertos as (
    select gr.*,
      case when gr.mismos_productos and gr.n_drop = 1 then 'mismo_dropshipper'
           when gr.mismos_productos then 'distintos_dropshippers' else 'productos_distintos' end as tipo,
      case when gr.mismos_productos then case when gr.ninguna_salio then 'urgente' else 'alta' end
           else case when gr.ninguna_salio then 'alta' else 'media' end end as prioridad
    from grupos gr
    where gr.en_periodo
      and not exists (select 1 from public.logistica_duplicados ld where ld.cuenta = p_cuenta and gr.claves <@ ld.guias)
  ),
  dup_json as (
    select ga.grupo, ga.prioridad, ga.primera, jsonb_build_object(
      'grupo', ga.grupo, 'prioridad', ga.prioridad, 'tipo', ga.tipo, 'ninguna_salio', ga.ninguna_salio, 'claves', to_jsonb(ga.claves),
      'destinatario', (select jsonb_build_object('nombre', d.nombre_destinatario, 'documento', d.id_destinatario, 'telefono', d.telefonos_destinatario,
                         'ciudad', d.ciudad, 'direccion', d.direccion_destinatario) from dbase d where d.clave = ga.claves[1]),
      'guias', (select jsonb_agg(jsonb_build_object(
          'clave', d.clave, 'sucursal', d.sucursal, 'id', d.id, 'guia', d.guia, 'transportadora', d.transportadora, 'dropshipper', d.dropshipper,
          'contacto', nullif(concat_ws(' · ', d.nombre_remitente, d.telefonos_remitente), ''), 'remision', d.remision,
          'fecha_trans', d.fecha_trans, 'productos', d.productos, 'contenido', d.contenido, 'valor_recaudo', d.valor_recaudo,
          'estado', d.est, 'estado_effi', d.estado_efficommerce, 'relacion', d.relacion,
          'destinatario', d.nombre_destinatario, 'documento', d.id_destinatario, 'telefono', d.telefonos_destinatario,
          'direccion', d.direccion_destinatario, 'ciudad', d.ciudad) order by d.fecha_trans)
        from dbase d where d.clave = any (ga.claves)),
      'antes', (select jsonb_agg(jsonb_build_object('decision', ld.decision, 'nota', ld.nota, 'usuario', ld.usuario, 'creado_en', ld.creado_en) order by ld.creado_en)
        from public.logistica_duplicados ld where ld.cuenta = p_cuenta and ld.guias && ga.claves)
    ) as j
    from grupos_abiertos ga
  ),
  por_anular as (
    select f.clave, f.sucursal, f.id, f.guia, f.fecha_trans, f.dropshipper, f.remision, f.est, f.transportadora,
      (select ld.nota from public.logistica_duplicados ld where ld.cuenta = p_cuenta and f.clave = any (ld.anular) order by ld.creado_en desc limit 1) as nota
    from g f where f.viva and f.clave in (select clave from marcadas)
  ),
  confirmados as (
    select coalesce(x.nombre_empresa_distribuidor, 'Sin dropshipper') as dropshipper, count(*) as n
    from public.logistica_duplicados d
    cross join lateral unnest(d.anular) as a(clave)
    join public.effi_guias x on x.cuenta = p_cuenta and (x.empresa || '-' || x.sucursal || '-' || x.id) = a.clave
    where d.cuenta = p_cuenta and d.decision = 'duplicado' and (select ok from permitido)
    group by 1
  ),
  transp as (
    select transportadora, count(*) as guias,
      count(*) filter (where est = 'ENTREGADO') as entregadas,
      count(*) filter (where est = 'DEVOLUCION') as devoluciones,
      count(*) filter (where est in ('PENDIENTE', 'EN_TRANSITO', 'NOVEDAD', 'EN_OFICINA')) as abiertas,
      sum(coalesce(valor_flete, 0)) as flete,
      avg(extract(epoch from (fecha_estado_final - fecha_trans)) / 86400) filter (where est = 'ENTREGADO' and fecha_estado_final > fecha_trans) as dias_entrega
    from (select coalesce(transportadora, 'Sin transportadora') as transportadora, est, valor_flete, fecha_estado_final, fecha_trans
          from vivas where case when (select filtrado from rango) then true else dia >= (select d from hoy) - 29 end) t
    group by 1
  ),
  guia_json as (
    select f.*, jsonb_build_object('sucursal', f.sucursal, 'id', f.id, 'clave', f.clave, 'guia', f.guia, 'fecha_trans', f.fecha_trans,
      'nombre_destinatario', f.nombre_destinatario, 'ciudad', f.ciudad, 'transportadora', f.transportadora, 'dropshipper', f.dropshipper,
      'contenido', f.contenido, 'productos', f.productos, 'remision', f.remision, 'relacion', f.relacion, 'est', f.est,
      'estado_effi', f.estado_efficommerce, 'ultimo_cambio', f.ultimo_cambio, 'dias', f.dias, 'dias_quieta', f.dias_quieta,
      'valor_recaudo', f.valor_recaudo) as j
    from fila_guia f
  ),
  rem_json as (
    select c.*, jsonb_build_object('sucursal', c.sucursal, 'id', c.id, 'remision', c.remision, 'fecha_trans', c.fecha_trans, 'dias', c.dias,
      'total', c.total, 'subtotal', c.subtotal, 'impuestos', c.impuestos, 'cliente', c.cliente, 'ciudad', c.ciudad, 'estado', c.estado,
      'dropshipper', c.dropshipper, 'estado_dropshipping', c.estado_dropshipping, 'transaccion_dropshipping', c.transaccion_dropshipping,
      'relacion', c.relacion, 'situacion', c.situacion, 'guias_anuladas', c.guias_anuladas, 'productos', c.productos, 'detalles', c.detalles) as j
    from clas_p c
  )
  select case when not (select ok from permitido) then null else jsonb_build_object(
    'hoy', (select d from hoy),
    'desde', case when (select filtrado from rango) then (select desde_g from rango) end, 'hasta', (select hasta from rango),
    'filtrado', (select filtrado from rango),
    'sync', jsonb_build_object(
      'guias', (select max(s.ultimo_ok) from public.effi_sync_state s where s.cuenta = p_cuenta and s.recurso = 'guias'),
      'estados', (select max(s.ultimo_ok) from public.effi_sync_state s where s.cuenta = p_cuenta and s.recurso = 'hist'),
      'relectura', (select max(j.terminado_en) from public.effi_sync_jobs j where j.cuenta = p_cuenta and j.recurso = 'guias' and j.estado = 'listo'),
      'relectura_en_curso', exists (select 1 from public.effi_sync_jobs j where j.cuenta = p_cuenta and j.recurso = 'guias' and j.estado = 'pendiente'),
      'remisiones', (select max(r.actualizado_en) from public.prov_remisiones r where r.cuenta = p_cuenta),
      'remisiones_completas', exists (select 1 from public.prov_remisiones r where r.cuenta = p_cuenta and r.relacion_cargada)),
    'estados_hoy', coalesce((select jsonb_object_agg(est, n) from (select est, count(*) n from vivas where dia = (select d from hoy) group by est) x), '{}'::jsonb),
    'estados_30d', coalesce((select jsonb_object_agg(est, n) from (select est, count(*) n from vivas where dia >= (select d from hoy) - 29 group by est) x), '{}'::jsonb),
    'estados_rango', coalesce((select jsonb_object_agg(est, n) from (select est, count(*) n from vivas group by est) x), '{}'::jsonb),
    'n_rezagadas', (select count(*) from rezagadas),
    'rezagadas', coalesce((select jsonb_agg(x.j order by case when (select a from asc_) then x.fecha_trans end, x.fecha_trans desc)
      from (select gj.j, gj.fecha_trans from guia_json gj where gj.clave in (select clave from rezagadas)
            order by case when (select a from asc_) then gj.fecha_trans end, gj.fecha_trans desc limit 1000) x), '[]'::jsonb),
    'n_sin_escaneo', (select count(*) from sin_escaneo),
    'sin_escaneo', coalesce((select jsonb_agg(x.j order by case when (select a from asc_) then x.fecha_trans end, x.fecha_trans desc)
      from (select gj.j, gj.fecha_trans from guia_json gj where gj.clave in (select clave from sin_escaneo)
            order by case when (select a from asc_) then gj.fecha_trans end, gj.fecha_trans desc limit 1000) x), '[]'::jsonb),
    'n_quietas', (select count(*) from quietas),
    'n_novedad', (select count(*) from quietas where est = 'NOVEDAD'),
    'quietas', coalesce((select jsonb_agg(x.j order by case when (select a from asc_) then x.fecha_trans end, x.fecha_trans desc)
      from (select gj.j, gj.fecha_trans from guia_json gj where gj.clave in (select clave from quietas)
            order by case when (select a from asc_) then gj.fecha_trans end, gj.fecha_trans desc limit 1000) x), '[]'::jsonb),
    'remisiones_cargadas', exists (select 1 from public.prov_remisiones where cuenta = p_cuenta),
    'n_sueltas', (select count(*) from clas_p where cat = 'anular'),
    'sueltas', coalesce((select jsonb_agg(x.j order by case when (select a from asc_) then x.fecha_trans end, x.fecha_trans desc)
      from (select rj.j, rj.fecha_trans from rem_json rj where rj.cat = 'anular'
            order by case when (select a from asc_) then rj.fecha_trans end, rj.fecha_trans desc limit 3000) x), '[]'::jsonb),
    'n_anular_fuera', case when (select filtrado from rango) then (select count(*) from clas where cat = 'anular') - (select count(*) from clas_p where cat = 'anular') else 0 end,
    'n_espera', (select count(*) from clas_p where cat = 'espera'),
    'espera', coalesce((select jsonb_agg(rj.j order by rj.fecha_trans) from rem_json rj where rj.cat = 'espera'), '[]'::jsonb),
    'n_revisar', (select count(*) from clas_p where cat = 'revisar'),
    'revisar', coalesce((select jsonb_agg(rj.j order by rj.fecha_trans) from rem_json rj where rj.cat = 'revisar'), '[]'::jsonb),
    'n_oficina', (select count(*) from clas_p where cat = 'oficina' and situacion not like 'Con guía%'),
    'oficina', coalesce((select jsonb_agg(x.j order by x.fecha_trans desc) from (select rj.j, rj.fecha_trans from rem_json rj
      where rj.cat = 'oficina' and rj.situacion not like 'Con guía%' order by rj.fecha_trans desc limit 1000) x), '[]'::jsonb),
    'cuadre', (select jsonb_build_object(
        'total', count(*),
        'con_guia', count(*) filter (where cat = 'con_guia'),
        'en_relacion', count(*) filter (where cat = 'revisar' and relacion is not null),
        'anular', count(*) filter (where cat = 'anular'),
        'espera', count(*) filter (where cat = 'espera'),
        'revisar', count(*) filter (where cat = 'revisar' and relacion is null),
        'cuadra', count(*) = count(*) filter (where cat in ('con_guia', 'revisar', 'anular', 'espera')))
      from clas_p where transaccion_dropshipping is not null),
    'n_duplicados', (select count(*) from dup_json),
    'duplicados', coalesce((select jsonb_agg(dj.j order by case dj.prioridad when 'urgente' then 1 when 'alta' then 2 else 3 end, dj.primera desc)
      from (select * from dup_json order by case prioridad when 'urgente' then 1 when 'alta' then 2 else 3 end, primera desc limit 300) dj), '[]'::jsonb),
    'guias_por_anular', coalesce((select jsonb_agg(to_jsonb(p) order by p.fecha_trans) from por_anular p), '[]'::jsonb),
    'duplicados_confirmados', coalesce((select jsonb_agg(jsonb_build_object('dropshipper', c.dropshipper, 'n', c.n) order by c.n desc) from confirmados c), '[]'::jsonb),
    'transportadoras', coalesce((select jsonb_agg(jsonb_build_object(
        'transportadora', transportadora, 'guias', guias, 'entregadas', entregadas, 'devoluciones', devoluciones, 'abiertas', abiertas,
        'efectividad', round(entregadas::numeric / nullif(entregadas + devoluciones, 0), 4),
        'flete', flete, 'dias_entrega', round(dias_entrega::numeric, 1)) order by guias desc) from transp), '[]'::jsonb)
  ) end;
$$;
revoke all on function public.tablero_logistica(text, int, int, date, date, text) from public, anon;
grant execute on function public.tablero_logistica(text, int, int, date, date, text) to authenticated;

-- ───────── 4. Relectura de Effi más seguida ─────────
select cron.schedule('effi-reconciliar-guias-rapido', '*/15 * * * *', $c$ select public.effi_reconciliar_guias(30); $c$);
select cron.schedule('effi-reconciliar-guias', '40 */3 * * *', $c$ select public.effi_reconciliar_guias(150); $c$);
select cron.schedule('prov-reconciliar-remisiones', '50 */3 * * *', $c$ select public.prov_reconciliar_remisiones(150); $c$);
select public.effi_reconciliar_guias(150);
select public.prov_reconciliar_remisiones(150);
