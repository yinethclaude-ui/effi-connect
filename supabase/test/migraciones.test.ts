import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');

// Lo mínimo de Supabase que las migraciones dan por existente. PGlite no trae pg_cron ni pg_net: se simulan con stubs.
const STUBS = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

-- Sin permisos por defecto para la API, como un proyecto creado con "Grant API access to new tables automatically"
-- apagado: la primera migración (permisos_api_por_defecto) es la que debe darlos.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb,
  last_sign_in_at timestamptz
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon')
$$;
grant usage on schema auth to anon, authenticated, service_role;

create schema vault;
create table vault.secrets (
  id uuid primary key default gen_random_uuid(),
  name text unique,
  description text not null default '',
  secret text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create view vault.decrypted_secrets as select id, name, description, secret, secret as decrypted_secret, created_at, updated_at from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into vault.secrets (secret, name, description) values (new_secret, new_name, coalesce(new_description, '')) returning id into v;
  return v;
end $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null)
returns void language plpgsql as $$
begin
  update vault.secrets set secret = coalesce(new_secret, secret), name = coalesce(new_name, name),
    description = coalesce(new_description, description), updated_at = now() where id = secret_id;
end $$;

create schema extensions;
create function extensions.gen_random_bytes(n integer) returns bytea language plpgsql as $$
declare s text := '';
begin
  while length(s) < n * 2 loop s := s || md5(random()::text || clock_timestamp()::text); end loop;
  return decode(substr(s, 1, n * 2), 'hex');
end $$;

create schema cron;
create table cron.job (
  jobid bigserial primary key, schedule text not null, command text not null, nodename text default 'localhost',
  nodeport int default 5432, database text default 'postgres', username text default 'postgres',
  active boolean not null default true, jobname text unique
);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language plpgsql as $$
declare v bigint;
begin
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning jobid into v;
  return v;
end $$;
create function cron.schedule(schedule text, command text) returns bigint language sql as $$
  insert into cron.job (schedule, command) values (schedule, command) returning jobid
$$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $$
begin delete from cron.job where jobname = job_name; return found; end $$;
create function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null,
  username text default null, active boolean default null) returns void language sql as $$
  update cron.job set schedule = coalesce(alter_job.schedule, cron.job.schedule), command = coalesce(alter_job.command, cron.job.command),
    active = coalesce(alter_job.active, cron.job.active) where jobid = job_id
$$;

create schema net;
create function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb,
  headers jsonb default '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language sql as $$ select 1::bigint $$;
create function net.http_get(url text, params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000)
returns bigint language sql as $$ select 1::bigint $$;
`;

const archivos = readdirSync(MIGRACIONES).filter((f) => f.endsWith('.sql')).sort();

function leer(f: string): string {
  let sql = readFileSync(join(MIGRACIONES, f), 'utf8');
  // PGlite no trae pg_cron ni pg_net: sus schemas ya existen como stubs, así que se quitan los "create extension" en memoria
  // (los archivos no se tocan).
  sql = sql.replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
  return sql;
}

let db: PGlite;

async function como<T>(userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? '']);
  await db.exec('set role authenticated');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

describe('migraciones de Supabase', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS);
    for (const f of archivos) {
      try {
        await db.exec(leer(f));
      } catch (e) {
        throw new Error(`Falló la migración ${f}: ${(e as Error).message}`);
      }
    }
  }, 180_000);

  afterAll(async () => {
    await db?.close();
  });

  it('hay migraciones y se aplican todas en orden sobre una base vacía', async () => {
    expect(archivos.length).toBeGreaterThan(70);
    const r = await db.query<{ n: number }>("select count(*)::int as n from pg_tables where schemaname = 'public'");
    expect(r.rows[0].n).toBeGreaterThan(20);
  });

  it('no deja tablas, vistas ni funciones con "dropi" en el nombre', async () => {
    const r = await db.query<{ nombre: string }>(`
      select c.relname as nombre from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relname ilike '%dropi%'
      union all
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname ilike '%dropi%'`);
    expect(r.rows).toEqual([]);
  });

  it('ninguna función pública menciona Dropi en su cuerpo', async () => {
    const r = await db.query<{ proname: string }>(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosrc ilike '%dropi%'`);
    expect(r.rows).toEqual([]);
  });

  it('todas las tablas de public tienen RLS habilitado', async () => {
    const r = await db.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and not rowsecurity order by 1",
    );
    expect(r.rows).toEqual([]);
  });

  // La lista de nombres a vigilar (clientes, IDs de Effi, proyectos) NO va en el repo público: se lee de
  // supabase/test/.prohibidos.txt (ignorado por git), una palabra o regex por línea. Sin ese archivo solo se vigila Dropi.
  it('ni migraciones, funciones ni generador mencionan clientes reales ni proyectos concretos', () => {
    const archivoLocal = join(SUPABASE, 'test', '.prohibidos.txt');
    const locales = existsSync(archivoLocal)
      ? readFileSync(archivoLocal, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
      : [];
    const prohibido = new RegExp(['dropi', ...locales].join('|'), 'i');
    const archivosTexto: string[] = [];
    const recorrer = (dir: string) => {
      for (const e of readdirSync(dir)) {
        if (e === 'node_modules' || e === 'test') continue;
        const p = join(dir, e);
        if (statSync(p).isDirectory()) recorrer(p);
        else archivosTexto.push(p);
      }
    };
    recorrer(SUPABASE);
    const hallazgos: string[] = [];
    for (const p of archivosTexto) {
      const t = readFileSync(p, 'utf8');
      const nombre = p.slice(SUPABASE.length);
      if (prohibido.test(nombre)) hallazgos.push(`nombre: ${nombre}`);
      t.split('\n').forEach((l, i) => {
        if (prohibido.test(l)) hallazgos.push(`${nombre}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
    expect(hallazgos).toEqual([]);
  });

  it('el SQL no deja cuentas ni sociedades de ejemplo sembradas', async () => {
    const r = await db.query<{ n: number }>('select count(*)::int as n from public.effi_accounts');
    expect(r.rows[0].n).toBe(0);
  });

  describe('permisos por cuenta (SECURITY DEFINER)', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const sinAcceso = '00000000-0000-0000-0000-000000000002';
    const conAcceso = '00000000-0000-0000-0000-000000000003';

    beforeAll(async () => {
      // El primer usuario queda como dueño por el trigger app_nuevo_usuario.
      await db.query("insert into auth.users (id, email) values ($1, 'dueno@example.com'), ($2, 'sin@example.com'), ($3, 'con@example.com')", [
        dueno,
        sinAcceso,
        conAcceso,
      ]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values
          ('T_UNO', 'Tienda de prueba', 'tienda', 'GT', 'GTQ', 1),
          ('P_UNO', 'Proveeduría de prueba', 'proveeduria', 'GT', 'GTQ', 2);
        update public.app_usuarios set rol = 'empleado', activo = true where user_id = '${conAcceso}';
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${conAcceso}', 'T_UNO', array['automatizacion']),
          ('${conAcceso}', 'P_UNO', array['resumen']);
      `);
    });

    it('una tienda nueva entra a la vigilancia del agente (auto_config) y la creación sigue apagada', async () => {
      const r = await db.query<{ modo: string; creacion_habilitada: boolean }>(
        "select modo, creacion_habilitada from public.auto_config where cuenta = 'T_UNO'",
      );
      expect(r.rows).toEqual([{ modo: 'vigilar', creacion_habilitada: false }]);
      const h = await db.query<{ ok: boolean }>("select public.auto_creacion_habilitada('T_UNO') as ok");
      expect(h.rows[0].ok).toBe(false);
    });

    it('auto_lista: sin acceso a la cuenta no devuelve la config', async () => {
      const q = () => db.query<{ modo: string | null; n: number }>(
        "select public.auto_lista('T_UNO', 3) -> 'config' ->> 'modo' as modo, jsonb_array_length(public.auto_lista('T_UNO', 3) -> 'ordenes') as n",
      );
      const sin = await como(sinAcceso, q);
      expect(sin.rows[0].modo).toBeNull();
      const anon = await como(null, q);
      expect(anon.rows[0].modo).toBeNull();
      const con = await como(conAcceso, q);
      expect(con.rows[0].modo).toBe('vigilar');
      const owner = await como(dueno, q);
      expect(owner.rows[0].modo).toBe('vigilar');
    });

    it('auto_lista: el acceso a otra cuenta no abre la config de esta', async () => {
      // conAcceso solo tiene el módulo "resumen" en P_UNO: no debe ver nada de automatización allí.
      const r = await como(conAcceso, () => db.query<{ modo: string | null }>(
        "select public.auto_lista('P_UNO', 3) -> 'config' ->> 'modo' as modo",
      ));
      expect(r.rows[0].modo).toBeNull();
    });

    it('prov_datos: sin acceso no devuelve el avance de carga de la proveeduría', async () => {
      const q = () => db.query<{ carga: string }>("select (public.prov_datos('P_UNO', '2026-01-01', '2026-01-31') -> 'carga')::text as carga");
      const sin = await como(sinAcceso, q);
      expect(sin.rows[0].carga).toBe('null');
      const owner = await como(dueno, q);
      expect(owner.rows[0].carga).toContain('avance');
    });

    it('la creación de remisiones exige creación habilitada en la cuenta (no un slug fijo)', async () => {
      await expect(
        como(dueno, () => db.query("select public.auto_cambiar_modo('T_UNO', 'automatico')")),
      ).rejects.toThrow(/no está habilitado/);
      await db.exec("update public.auto_config set creacion_habilitada = true where cuenta = 'T_UNO'");
      await como(dueno, () => db.query("select public.auto_cambiar_modo('T_UNO', 'automatico')"));
      const r = await db.query<{ modo: string }>("select modo from public.auto_config where cuenta = 'T_UNO'");
      expect(r.rows[0].modo).toBe('automatico');
    });
  });

  describe('permisos por módulo', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const soloNovedades = '00000000-0000-0000-0000-000000000011';
    const conResumen = '00000000-0000-0000-0000-000000000012';
    const socio = '00000000-0000-0000-0000-000000000013';
    // "Hoy" en la zona de la tienda (tz_offset_min por defecto: −300), no en UTC: después de las 7 p. m. en Colombia
    // la fecha UTC ya es mañana y el filtro por día no encontraría la guía.
    const hoy = new Date(Date.now() - 300 * 60_000).toISOString().slice(0, 10);
    const mes = hoy.slice(0, 8) + '01';

    beforeAll(async () => {
      await db.query(
        "insert into auth.users (id, email) values ($1, 'nov@example.com'), ($2, 'res@example.com'), ($3, 'socio@example.com')",
        [soloNovedades, conResumen, socio],
      );
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_MOD', 'Tienda módulos', 'tienda', 'GT', 'GTQ', 3);
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${soloNovedades}', '${conResumen}');
        update public.app_usuarios set rol = 'socio', sociedades = array['Principal'] where user_id = '${socio}';
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${soloNovedades}', 'T_MOD', array['novedades']),
          ('${conResumen}', 'T_MOD', array['resumen']);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, valor_declarado)
          values ('T_MOD', 3, 1, 1, 'G1', now(), 2, 100);
        insert into public.app_publicidad_diaria (cuenta, fecha, cuenta_ads, monto_cop) values ('T_MOD', '${hoy}', 'ads1', 5000);
        insert into public.app_gastos_mensuales (cuenta, mes, tipo, concepto, monto) values ('T_MOD', '${mes}', 'apps', 'herramienta', 700);
      `);
    });

    const despachados = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ n: number }>(`select (public.kpi_despacho('T_MOD', '${hoy}', '${hoy}') -> 'despachado' ->> 'n')::int as n`);
        return r.rows[0].n;
      });
    const utilidad = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ pub: string | null; apps: string }>(
          `select public.kpi_utilidad('T_MOD', '${hoy}', '${hoy}') -> 'publicidad' ->> 'cop' as pub,
                  public.kpi_utilidad('T_MOD', '${hoy}', '${hoy}') -> 'gastos' -> 'apps' ->> 'total' as apps`,
        );
        return r.rows[0];
      });
    const filasPublicidad = (u: string) =>
      como(u, async () => {
        const r = await db.query<{ a: number; b: number }>(
          "select (select count(*) from public.app_publicidad_diaria)::int as a, (select count(*) from public.app_gastos_mensuales)::int as b",
        );
        return r.rows[0];
      });

    it('empleado con solo "novedades": no obtiene kpi_despacho, kpi_utilidad ni publicidad de la cuenta', async () => {
      expect(await despachados(soloNovedades)).toBe(0);
      const u = await utilidad(soloNovedades);
      expect(Number(u.pub ?? 0)).toBe(0);
      expect(Number(u.apps)).toBe(0);
      expect(await filasPublicidad(soloNovedades)).toEqual({ a: 0, b: 0 });
    });

    it('empleado con "resumen" sí ve esos datos', async () => {
      expect(await despachados(conResumen)).toBe(1);
      const u = await utilidad(conResumen);
      expect(Number(u.pub)).toBe(5000);
      expect(Number(u.apps)).toBe(700);
      // Las tablas de publicidad son solo de dueño y socios, aunque el empleado tenga "resumen"; los gastos sí los ve.
      expect(await filasPublicidad(conResumen)).toEqual({ a: 0, b: 1 });
    });

    it('dueño y socio siguen viendo todo', async () => {
      for (const u of [dueno, socio]) {
        expect(await despachados(u)).toBe(1);
        expect(Number((await utilidad(u)).pub)).toBe(5000);
        expect(await filasPublicidad(u)).toEqual({ a: 1, b: 1 });
      }
    });

    it('app_cuentas_visibles_en es la unión de los módulos y no la puede ejecutar anon', async () => {
      const r = await como(conResumen, () => db.query<{ v: string[] }>("select public.app_cuentas_visibles_en(array['resumen', 'novedades']) as v"));
      expect(r.rows[0].v).toEqual(['T_MOD']);
      const n = await como(soloNovedades, () => db.query<{ v: string[] }>("select public.app_cuentas_visibles_en(array['resumen', 'dinero']) as v"));
      expect(n.rows[0].v).toEqual([]);
      const g = await db.query<{ ok: boolean }>("select has_function_privilege('anon', 'public.app_cuentas_visibles_en(text[])', 'execute') as ok");
      expect(g.rows[0].ok).toBe(false);
    });

    it('En vivo: con solo "guias" la operación sale pero los campos de dinero salen en 0/false; con "dinero" o "resumen" salen llenos', async () => {
      const soloGuias = '00000000-0000-0000-0000-000000000014';
      const conDinero = '00000000-0000-0000-0000-000000000015';
      await db.query("insert into auth.users (id, email) values ($1, 'guias@example.com'), ($2, 'dinero@example.com')", [soloGuias, conDinero]);
      await db.exec(`
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${soloGuias}', '${conDinero}');
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${soloGuias}', 'T_MOD', array['guias']), ('${conDinero}', 'T_MOD', array['guias', 'dinero']);
        insert into public.effi_wallet (cuenta, id, t_movimiento, valor, vigente, fecha_trans) values ('T_MOD', 1, 1, 300, true, now());
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, est_guia_new_efficommerce)
          values ('T_MOD', 3, 1, 1, now(), false, 2, 2);
        update public.effi_guias set valor_recaudo = 100, fecha_recaudo = now() where cuenta = 'T_MOD' and id = 1;
      `);
      const leer = (u: string) =>
        como(u, async () => {
          const r = await db.query<{ recaudo: string; pagos: string; eventos: number; valor: string; pagada: boolean; ops: number }>(
            `with v as (select public.envivo_vivo(array['T_MOD'], 60) as j)
             select (j -> 'pulso' -> 'cuentas' -> 0 ->> 'recaudo_hoy') as recaudo, (j -> 'pulso' -> 'cuentas' -> 0 ->> 'pagos_hoy') as pagos,
                    jsonb_array_length(j -> 'eventos') as eventos, (j -> 'eventos' -> 0 ->> 'valor_recaudo') as valor,
                    (j -> 'eventos' -> 0 ->> 'pagada')::boolean as pagada,
                    (select count(*) from jsonb_each(j -> 'pulso' -> 'cuentas' -> 0 -> 'hoy'))::int as ops
             from v`,
          );
          return r.rows[0];
        });
      const sin = await leer(soloGuias);
      expect(sin.eventos).toBe(1);
      expect(Number(sin.recaudo)).toBe(0);
      expect(Number(sin.pagos)).toBe(0);
      expect(Number(sin.valor)).toBe(0);
      expect(sin.pagada).toBe(false);
      for (const u of [conDinero, conResumen, dueno, socio]) {
        const con = await leer(u);
        if (u === conResumen) {
          // "resumen" no incluye "guias": no ve En vivo, pero si lo viera el dinero saldría lleno (ver app_cuentas_visibles_en).
          expect(con.eventos).toBe(0);
          continue;
        }
        expect(Number(con.recaudo)).toBe(300);
        expect(Number(con.pagos)).toBe(1);
        expect(Number(con.valor)).toBe(100);
        expect(con.pagada).toBe(true);
      }
    });

    it('ninguna función ni política pública usa app_cuentas_visibles() sin módulo', async () => {
      const f = await db.query<{ proname: string }>(
        "select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosrc ~ 'app_cuentas_visibles[(][)]'",
      );
      expect(f.rows).toEqual([]);
      const p = await db.query<{ policyname: string }>(
        "select policyname from pg_policies where schemaname = 'public' and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'app_cuentas_visibles[(][)]'",
      );
      expect(p.rows).toEqual([]);
    });
  });

  describe('effi_ingest (lo que guarda el sync de Effi)', () => {
    const resp = (data: unknown[]) => JSON.stringify({ ok: true, data, paginacion: { total: data.length, total_paginas: 1 } });
    const ingest = async (recurso: string, data: unknown[]) =>
      (await db.query<{ n: number }>('select public.effi_ingest($1, $2, $3::jsonb) as n', ['TIENDA_ING', recurso, resp(data)])).rows[0]!.n;

    beforeAll(async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, tz_offset_min) values ('TIENDA_ING', 'Ingesta', 'tienda', 'CO', 'COP', -300)`);
    });

    it('guarda guías, quita campos vacíos y toma la empresa de la primera guía', async () => {
      const g = { id: 1, empresa: 555, sucursal: 1, guia: '9001', recaudo: 1, valor_recaudo: '89900.00', fecha_trans: '2026-10-20 15:00:00', fecha_estado_final: '' };
      expect(await ingest('guias', [g])).toBe(1);
      expect(await ingest('guias', [g])).toBe(1); // upsert: actualiza, no duplica
      const r = await db.query<{ n: number; empresa: string; utc: string }>(
        `select (select count(*)::int from public.effi_guias where cuenta = 'TIENDA_ING') n,
                (select empresa_id::text from public.effi_accounts where slug = 'TIENDA_ING') empresa,
                (select to_char(fecha_trans at time zone 'UTC', 'YYYY-MM-DD HH24:MI') from public.effi_guias where cuenta = 'TIENDA_ING') utc`);
      expect(r.rows[0]).toEqual({ n: 1, empresa: '555', utc: '2026-10-20 15:00' });
    });

    it('guarda el historial (id → id_guia, empresa de la cuenta), no lo duplica y actualiza el último cambio', async () => {
      const h = { id: 1, sucursal: 1, fecha_hist_est: '2026-10-22 08:30:00', guia_inicial_adicional: 1, est_guia_new: 4, estado_new: 'Entregada', guia: '9001' };
      expect(await ingest('hist', [h])).toBe(1);
      expect(await ingest('hist', [h])).toBe(0);
      const r = await db.query<{ u: string }>(`select to_char(ultimo_cambio_estado at time zone 'UTC', 'YYYY-MM-DD HH24:MI') u from public.effi_guias where cuenta = 'TIENDA_ING'`);
      expect(r.rows[0]!.u).toBe('2026-10-22 08:30');
    });

    it('guarda wallet y novedades, y rechaza recursos o cuentas desconocidas', async () => {
      expect(await ingest('wallet', [{ id: 77, t_movimiento: 1, tipo_movimiento: 'Recaudo de venta', valor: '89900.00', guia_inicial: '9001', fecha_trans: '2026-10-23 10:00:00' }])).toBe(1);
      expect(await ingest('novedades_2', [{ id: 5, empresa: 555, guia: '9001', estado_novedad: 'Abierta' }])).toBe(1);
      await expect(ingest('otra_cosa', [{ id: 1 }])).rejects.toThrow(/Recurso desconocido/);
      await expect(db.query(`select public.effi_ingest('NO_EXISTE', 'guias', '{"data":[]}')`)).rejects.toThrow(/Cuenta desconocida/);
    });

    it('un usuario con sesión no puede llamarla', async () => {
      await expect(como(null, () => db.query(`select public.effi_ingest('TIENDA_ING', 'guias', '{"data":[]}')`))).rejects.toThrow(/permission denied/);
    });

    it('deja programados el sync cada minuto y el refresco de resúmenes activo', async () => {
      const r = await db.query<{ jobname: string; active: boolean }>(`select jobname, active from cron.job where jobname in ('effi-sync', 'effi-resumenes') order by 1`);
      expect(r.rows).toEqual([{ jobname: 'effi-resumenes', active: true }, { jobname: 'effi-sync', active: true }]);
      const ag = await db.query<{ jobname: string }>(`select jobname from cron.job where jobname in ('auto-vigilancia', 'auto-convertir') order by 1`);
      expect(ag.rows.map((x) => x.jobname)).toEqual(['auto-convertir', 'auto-vigilancia']);
    });
  });

  describe('script conectar-cuenta-effi.sql', () => {
    const script = readFileSync(join(SUPABASE, 'scripts', 'conectar-cuenta-effi.sql'), 'utf8');

    it('sin API key no hace nada y avisa', async () => {
      await expect(db.exec(script)).rejects.toThrow(/Pega tu API key/);
    });

    it('con la key crea la cuenta, guarda la key en Vault, encola la historia y apaga la demo', async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa) values ('DEMO_X_CO', 'demo', 'tienda', 'CO', 'COP')`);
      const sql = script
        .replace("'PEGA_AQUI_TU_API_KEY';", "'clave-de-prueba-0123456789-abcdef';")
        .replace("'TIENDA_CO';", "'TIENDA_SCRIPT_GT';")
        .replace("v_pais         text    := 'CO';", "v_pais         text    := 'GT';");
      await db.exec(sql);
      const r = await db.query<Record<string, unknown>>(`
        select (select divisa from public.effi_accounts where slug = 'TIENDA_SCRIPT_GT') divisa,
               (select tz_offset_min from public.effi_accounts where slug = 'TIENDA_SCRIPT_GT') tz,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_TIENDA_SCRIPT_GT' and decrypted_secret = 'clave-de-prueba-0123456789-abcdef') key,
               (select string_agg(recurso, ',' order by id) from public.effi_sync_jobs where cuenta = 'TIENDA_SCRIPT_GT') jobs,
               (select activa from public.effi_accounts where slug = 'DEMO_X_CO') demo_activa`);
      expect(r.rows[0]).toEqual({ divisa: 'GTQ', tz: -360, key: 1, jobs: 'guias,hist,wallet,novedades_1,novedades_2', demo_activa: false });
      // Correrlo otra vez (p. ej. al renovar la key) no duplica la carga histórica.
      await db.exec(sql);
      const j = await db.query<{ n: number }>(`select count(*)::int n from public.effi_sync_jobs where cuenta = 'TIENDA_SCRIPT_GT'`);
      expect(j.rows[0]!.n).toBe(5);
    });
  });

  describe('effi_renombrar_cuenta', () => {
    it('mueve guías, historial, sync y la API key al nombre nuevo y borra el viejo', async () => {
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('REN_EFFI', 'Ren', 'tienda', 'CO', 'COP', 7);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia) values ('REN_EFFI', 7, 1, 1, 'R1');
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new) values ('REN_EFFI', 7, 1, 1, now(), true, 2);
        insert into public.effi_sync_jobs (cuenta, recurso, desde_utc, hasta_utc, avance_utc) values ('REN_EFFI', 'guias', now() - interval '1 day', now(), now() - interval '1 day');
        select public.effi_set_api_key('REN_EFFI', 'clave-de-prueba-renombrar-123456');
      `);
      await db.exec(`select public.effi_renombrar_cuenta('REN_EFFI', 'REN_CO')`);
      const r = await db.query<Record<string, unknown>>(`
        select (select count(*)::int from public.effi_accounts where slug = 'REN_EFFI') viejo,
               (select empresa_id::int from public.effi_accounts where slug = 'REN_CO') empresa,
               (select count(*)::int from public.effi_guias where cuenta = 'REN_CO') guias,
               (select count(*)::int from public.effi_guia_estados where cuenta = 'REN_CO') estados,
               (select count(*)::int from public.effi_sync_jobs where cuenta = 'REN_CO') jobs,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_REN_CO' and decrypted_secret = 'clave-de-prueba-renombrar-123456') key,
               (select bloqueado_hasta = '-infinity' from public.effi_sync_lock) candado_libre`);
      expect(r.rows[0]).toEqual({ viejo: 0, empresa: 7, guias: 1, estados: 1, jobs: 1, key: 1, candado_libre: true });
    });

    it('rechaza nombres inválidos o ya usados', async () => {
      await expect(db.exec(`select public.effi_renombrar_cuenta('REN_CO', 'minusculas')`)).rejects.toThrow(/MAYÚSCULAS/);
      await expect(db.exec(`select public.effi_renombrar_cuenta('NO_EXISTE_CO', 'OTRA_CO')`)).rejects.toThrow(/desconocida/);
    });

    it('el script de conexión exige que el nombre termine en el país', async () => {
      const script = readFileSync(join(SUPABASE, 'scripts', 'conectar-cuenta-effi.sql'), 'utf8')
        .replace("'PEGA_AQUI_TU_API_KEY';", "'clave-de-prueba-0123456789-abcdef';")
        .replace("'TIENDA_CO';", "'MI_MARCA_EFFI';");
      await expect(db.exec(script)).rejects.toThrow(/debe terminar en _CO/);
    });

    it('un usuario con sesión no puede renombrar cuentas', async () => {
      await expect(como(null, () => db.query(`select public.effi_renombrar_cuenta('REN_CO', 'REN2_CO')`))).rejects.toThrow(/permission denied/);
    });
  });

  describe('tiempo real (envivo_senales)', () => {
    it('una ingesta de varias filas deja una sola señal por cuenta', async () => {
      await db.exec(`insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('RT_CO', 'RT', 'tienda', 'CO', 'COP', 9)`);
      await db.exec(`insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new)
        values ('RT_CO', 9, 1, 1, now(), true, 2), ('RT_CO', 9, 1, 2, now(), true, 4)`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.envivo_senales where cuenta = 'RT_CO'`);
      expect(r.rows[0]!.n).toBe(1);
    });

    it('las órdenes del agente también marcan la cuenta', async () => {
      await db.exec(`delete from public.envivo_senales where cuenta = 'RT_CO'`);
      await db.exec(`insert into public.auto_ordenes (cuenta, sucursal, id, fecha_orden) values ('RT_CO', 1, 77, now())`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.envivo_senales where cuenta = 'RT_CO'`);
      expect(r.rows[0]!.n).toBe(1);
    });

    it('un usuario sin acceso a la cuenta no ve su señal', async () => {
      const r = await como('00000000-0000-0000-0000-0000000000ee', () => db.query(`select * from public.envivo_senales where cuenta = 'RT_CO'`));
      expect(r.rows).toEqual([]);
    });

    it('las funciones del webhook solo las usa el servidor', async () => {
      for (const f of [`effi_sync_token_valor()`, `effi_webhook_secreto('RT_CO', 'guia_transporte.tracking')`,
        `effi_set_webhook_secreto('RT_CO', 'guia_transporte.tracking', 'x')`]) {
        await expect(como(null, () => db.query(`select public.${f}`))).rejects.toThrow(/permission denied/);
      }
    });

    it('guarda y lee el secreto de un webhook', async () => {
      await db.exec(`select public.effi_set_webhook_secreto('RT_CO', 'guia_transporte.tracking', 'secreto-de-prueba-64')`);
      const r = await db.query<{ s: string }>(`select public.effi_webhook_secreto('RT_CO', 'guia_transporte.tracking') s`);
      expect(r.rows[0]!.s).toBe('secreto-de-prueba-64');
      await expect(db.exec(`select public.effi_set_webhook_secreto('RT_CO', 'evento raro', 'x')`)).rejects.toThrow(/Evento inválido/);
    });

    it('con un secreto guardado, la cuenta exige firma en todos sus avisos', async () => {
      const r = await db.query<{ rt: boolean; otra: boolean }>(
        `select public.effi_webhook_requiere_firma('RT_CO') rt, public.effi_webhook_requiere_firma('RT_OTRA_CO') otra`);
      expect(r.rows[0]).toEqual({ rt: true, otra: false });
      await expect(como(null, () => db.query(`select public.effi_webhook_requiere_firma('RT_CO')`))).rejects.toThrow(/permission denied/);
    });

    it('el freno del webhook deja pasar un disparo por clave cada N segundos', async () => {
      const reservar = async (c: string) => (await db.query<{ ok: boolean }>(`select public.effi_webhook_reservar($1, 5) ok`, [c])).rows[0]!.ok;
      expect(await reservar('sync')).toBe(true);
      expect(await reservar('sync')).toBe(false);
      expect(await reservar('vigilar:RT_CO')).toBe(true);
      await db.exec(`update public.effi_webhook_cooldown set ultimo = now() - interval '6 seconds' where clave = 'sync'`);
      expect(await reservar('sync')).toBe(true);
      await expect(como(null, () => db.query(`select public.effi_webhook_reservar('sync', 5)`))).rejects.toThrow(/permission denied/);
    });

    it('la vigilancia de órdenes corre cada minuto', async () => {
      const r = await db.query<{ schedule: string }>(`select schedule from cron.job where jobname = 'auto-vigilancia'`);
      expect(r.rows[0]!.schedule).toBe('* * * * *');
    });
  });

  describe('configuración desde el panel (app_config_*)', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const KEY = 'clave-panel-0123456789-abcdefghij';
    const SECRETO = 'a'.repeat(64);
    const guardar = (slug: string, key: string | null, nombre = 'Cuenta del panel') =>
      db.query(`select public.app_config_guardar_cuenta($1, $2, 'tienda', $3, $4)`, [slug, nombre, slug.slice(-2), key]);
    const lista = async () =>
      (await db.query<{ d: { funciones_listas: boolean; cuentas: Record<string, unknown>[] } | null }>(`select public.app_config_lista() d`)).rows[0]!.d;

    it('quien no es el dueño no ve ni cambia nada', async () => {
      for (const quien of [otro, null]) {
        expect(await como(quien, lista)).toBeNull();
        await expect(como(quien, () => guardar('CFG_GT', KEY))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_guardar_secreto('T_UNO', 'guia_transporte.crear', $1)`, [SECRETO]))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_borrar_secretos('T_UNO')`))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_activar_cuenta('T_UNO', false)`))).rejects.toThrow(/Solo el dueño/);
        await expect(como(quien, () => db.query(`select public.app_config_guardar_funciones_url('https://ejemplo.supabase.co')`))).rejects.toThrow(/Solo el dueño/);
      }
    });

    it('anon no puede ejecutar ninguna', async () => {
      const r = await db.query<{ n: number }>(`
        select count(*)::int n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
        where s.nspname = 'public' and p.proname like 'app\_config\_%' and has_function_privilege('anon', p.oid, 'execute')`);
      expect(r.rows[0]!.n).toBe(0);
    });

    it('el dueño conecta una cuenta: key en Vault, historia encolada y la lista no trae la key', async () => {
      await como(dueno, () => guardar('CFG_GT', KEY));
      const r = await db.query<Record<string, unknown>>(`
        select (select divisa from public.effi_accounts where slug = 'CFG_GT') divisa,
               (select tz_offset_min from public.effi_accounts where slug = 'CFG_GT') tz,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_CFG_GT' and decrypted_secret = '${KEY}') key,
               (select string_agg(recurso, ',' order by id) from public.effi_sync_jobs where cuenta = 'CFG_GT') jobs`);
      expect(r.rows[0]).toEqual({ divisa: 'GTQ', tz: -360, key: 1, jobs: 'guias,hist,wallet,novedades_1,novedades_2' });
      const d = await como(dueno, lista);
      const c = d!.cuentas.find((x) => x.slug === 'CFG_GT')!;
      expect(c.tiene_key).toBe(true);
      expect(JSON.stringify(d)).not.toContain(KEY);
    });

    it('editar sin key conserva la guardada y no repite la carga histórica', async () => {
      await como(dueno, () => guardar('CFG_GT', '', 'Nombre nuevo'));
      const r = await db.query<Record<string, unknown>>(`
        select (select nombre from public.effi_accounts where slug = 'CFG_GT') nombre,
               (select count(*)::int from vault.decrypted_secrets where name = 'effi_api_key_CFG_GT' and decrypted_secret = '${KEY}') key,
               (select count(*)::int from public.effi_sync_jobs where cuenta = 'CFG_GT') jobs`);
      expect(r.rows[0]).toEqual({ nombre: 'Nombre nuevo', key: 1, jobs: 5 });
    });

    it('valida nombre corto, país y key', async () => {
      await expect(como(dueno, () => guardar('cfg_gt', KEY))).rejects.toThrow(/MAYÚSCULAS/);
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_cuenta('CFG_CO', 'x', 'tienda', 'GT', $1)`, [KEY]))).rejects.toThrow(/terminar en _GT/);
      await expect(como(dueno, () => guardar('NUEVA_CO', null))).rejects.toThrow(/Pega la API key/);
      await expect(como(dueno, () => guardar('NUEVA_CO', 'corta'))).rejects.toThrow(/incompleta/);
      await expect(como(dueno, () => guardar('DEMO_X_CO', KEY))).rejects.toThrow(/DEMO_/);
    });

    it('guarda secretos por evento y al borrarlos no toca los de otra cuenta con nombre parecido', async () => {
      await como(dueno, () => guardar('CFG_GT_CO', KEY));
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT', 'guia_transporte.tracking', $1)`, [SECRETO]));
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT_CO', 'guia_transporte.crear', $1)`, [SECRETO]));
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT', 'guia_transporte.crear', 'corto')`))).rejects.toThrow(/incompleto/);
      let d = await como(dueno, lista);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT')!.secretos).toEqual(['guia_transporte.tracking']);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT_CO')!.secretos).toEqual(['guia_transporte.crear']);
      expect(JSON.stringify(d)).not.toContain(SECRETO);
      const b = await como(dueno, () => db.query<{ n: number }>(`select public.app_config_borrar_secretos('CFG_GT') n`));
      expect(b.rows[0]!.n).toBe(1);
      d = await como(dueno, lista);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT')!.secretos).toEqual([]);
      expect(d!.cuentas.find((x) => x.slug === 'CFG_GT_CO')!.secretos).toEqual(['guia_transporte.crear']);
    });

    it('pausa y reactiva una cuenta', async () => {
      await como(dueno, () => db.query(`select public.app_config_activar_cuenta('CFG_GT', false)`));
      expect((await db.query<{ activa: boolean }>(`select activa from public.effi_accounts where slug = 'CFG_GT'`)).rows[0]!.activa).toBe(false);
      await como(dueno, () => db.query(`select public.app_config_activar_cuenta('CFG_GT', true)`));
      await expect(como(dueno, () => db.query(`select public.app_config_activar_cuenta('NO_EXISTE_CO', true)`))).rejects.toThrow(/desconocida/);
    });

    it('elimina una cuenta con sus datos y llaves; solo el dueño y con el código escrito', async () => {
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('BORRAR_CO', 'Para borrar', 'tienda', 'CO', 'COP', 77);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia) values ('BORRAR_CO', 77, 1, 1, 'B1'), ('BORRAR_CO', 77, 1, 2, 'B2');
        insert into public.effi_wallet (cuenta, id, t_movimiento, valor) values ('BORRAR_CO', 1, 1, 100);
        select vault.create_secret('llave-de-prueba', 'effi_api_key_BORRAR_CO');
      `);
      const borrar = (conf: string) => db.query<{ r: { filas: number } }>(`select public.app_config_eliminar_cuenta('BORRAR_CO', $1) r`, [conf]);
      await expect(como('00000000-0000-0000-0000-000000000002', () => borrar('BORRAR_CO'))).rejects.toThrow(/Solo el dueño/);
      await expect(como(dueno, () => borrar('otra cosa'))).rejects.toThrow(/escribe el código/);
      await expect(como(dueno, () => db.query(`select public.app_config_eliminar_cuenta('NO_EXISTE_CO', 'NO_EXISTE_CO')`))).rejects.toThrow(/desconocida/);
      const antes = (await db.query<{ n: number }>(`select count(*)::int n from public.effi_guias where cuenta <> 'BORRAR_CO'`)).rows[0]!.n;
      const r = await como(dueno, () => borrar('BORRAR_CO'));
      expect(Number(r.rows[0]!.r.filas)).toBeGreaterThanOrEqual(3);
      const q = async (sql: string) => (await db.query<{ n: number }>(sql)).rows[0]!.n;
      expect(await q(`select count(*)::int n from public.effi_accounts where slug = 'BORRAR_CO'`)).toBe(0);
      expect(await q(`select count(*)::int n from public.effi_guias where cuenta = 'BORRAR_CO'`)).toBe(0);
      expect(await q(`select count(*)::int n from public.effi_wallet where cuenta = 'BORRAR_CO'`)).toBe(0);
      expect(await q(`select count(*)::int n from vault.secrets where name = 'effi_api_key_BORRAR_CO'`)).toBe(0);
      expect(await q(`select count(*)::int n from public.effi_guias where cuenta <> 'BORRAR_CO'`)).toBe(antes);
      expect(await q(`select count(*)::int n from public.effi_accounts where slug = 'CFG_GT'`)).toBe(1);
    });

    it('guarda la dirección de las funciones y la deja lista para los trabajos programados', async () => {
      await db.exec(`delete from vault.secrets where name = 'effi_functions_url'`);
      expect((await como(dueno, lista))!.funciones_listas).toBe(false);
      await expect(como(dueno, () => db.query(`select public.app_config_guardar_funciones_url('http://inseguro.example')`))).rejects.toThrow(/inválida/);
      await como(dueno, () => db.query(`select public.app_config_guardar_funciones_url('https://ejemplo.supabase.co/')`));
      expect((await como(dueno, lista))!.funciones_listas).toBe(true);
      const r = await db.query<{ u: string }>(`select public.effi_functions_url() u`);
      expect(r.rows[0]!.u).toBe('https://ejemplo.supabase.co/functions/v1/');
    });
  });

  describe('primer registro (app_hay_dueno)', () => {
    it('la puede consultar cualquiera, sin sesión, y dice si ya hay dueño', async () => {
      const r = await db.query<{ anon: boolean; hay: boolean }>(`
        select has_function_privilege('anon', 'public.app_hay_dueno()', 'execute') anon, public.app_hay_dueno() hay`);
      expect(r.rows[0]).toEqual({ anon: true, hay: true });
    });
  });

  describe('permisos de la API sin depender de la configuración del proyecto', () => {
    it('las tablas de public quedan accesibles a authenticated (el acceso real lo decide RLS)', async () => {
      const r = await db.query<{ sin: number }>(`
        select count(*)::int sin from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind = 'r' and not has_table_privilege('authenticated', c.oid, 'select')
          and c.relname not in ('effi_webhook_pendientes', 'app_ajustes')`); // esas tablas son solo del servidor, a propósito
      expect(r.rows[0]!.sin).toBe(0);
    });
    it('las vistas materializadas internas siguen cerradas para la API', async () => {
      const r = await db.query<{ a: boolean; b: boolean }>(`
        select has_table_privilege('authenticated', 'public.effi_mv_dia_dim', 'select') a,
               has_table_privilege('anon', 'public.effi_mv_guia_wallet', 'select') b`);
      expect(r.rows[0]).toEqual({ a: false, b: false });
    });
  });

  describe('avisos en vivo de cualquier evento de Effi', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const lista = async () =>
      (await db.query<{ d: { cuentas: { slug: string; secretos: string[]; pendientes: Record<string, string> }[] } }>(`select public.app_config_lista() d`)).rows[0]!.d;
    const cuenta = async () => (await como(dueno, lista)).cuentas.find((c) => c.slug === 'CFG_GT_CO')!;

    it('un evento sin secreto queda anotado como pendiente (solo lo anota el servidor)', async () => {
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear'); select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear');`);
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'NO VALIDO'); select public.effi_webhook_pendiente('NO_EXISTE_CO', 'cliente.crear');`);
      const r = await db.query<{ n: number; veces: number }>(`select count(*)::int n, max(veces)::int veces from public.effi_webhook_pendientes`);
      expect(r.rows[0]).toEqual({ n: 1, veces: 2 });
      expect(Object.keys((await cuenta()).pendientes)).toEqual(['cliente.crear']);
      await expect(como(otro, () => db.query(`select public.effi_webhook_pendiente('CFG_GT_CO', 'cliente.crear')`))).rejects.toThrow(/permission denied/);
      await expect(como(otro, () => db.query(`select * from public.effi_webhook_pendientes`))).rejects.toThrow(/permission denied/);
    });

    it('al guardar su secreto deja de estar pendiente, y se puede quitar', async () => {
      await como(dueno, () => db.query(`select public.app_config_guardar_secreto('CFG_GT_CO', 'cliente.crear', $1)`, ['b'.repeat(64)]));
      let c = await cuenta();
      expect(c.pendientes).toEqual({});
      expect(c.secretos).toContain('cliente.crear');
      await expect(como(otro, () => db.query(`select public.app_config_quitar_evento('CFG_GT_CO', 'cliente.crear')`))).rejects.toThrow(/Solo el dueño/);
      await como(dueno, () => db.query(`select public.app_config_quitar_evento('CFG_GT_CO', 'cliente.crear')`));
      c = await cuenta();
      expect(c.secretos).not.toContain('cliente.crear');
      expect(c.secretos).toContain('guia_transporte.crear');
    });

    it('no acepta más de 300 eventos distintos por cuenta', async () => {
      await db.exec(`insert into public.effi_webhook_pendientes (cuenta, evento)
        select 'CFG_GT_CO', 'x.' || translate(i::text, '0123456789', 'abcdefghij') from generate_series(1, 300) i`);
      await db.exec(`select public.effi_webhook_pendiente('CFG_GT_CO', 'otro.evento')`);
      const r = await db.query<{ n: number }>(`select count(*)::int n from public.effi_webhook_pendientes where cuenta = 'CFG_GT_CO'`);
      expect(r.rows[0]!.n).toBe(300);
      await db.exec(`delete from public.effi_webhook_pendientes`);
    });
  });

  describe('entrada libre (panel sin login)', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const libre = '00000000-0000-0000-0000-0000000000aa';
    const estado = async () => (await db.query<{ v: boolean }>(`select public.app_entrada_libre() v`)).rows[0]!.v;

    it('viene encendida y cualquiera puede consultarla, pero nadie lee ni cambia el ajuste directamente', async () => {
      expect(await como(null, estado)).toBe(true);
      const r = await db.query<{ a: boolean }>(`select has_function_privilege('anon', 'public.app_entrada_libre()', 'execute') a`);
      expect(r.rows[0]!.a).toBe(true);
      await expect(como(otro, () => db.query(`select * from public.app_ajustes`))).rejects.toThrow(/permission denied/);
      await expect(como(otro, () => db.query(`select public.app_config_entrada_libre(false)`))).rejects.toThrow(/Solo el dueño/);
      await expect(como(otro, () => db.query(`select public.app_entrada_libre_usuario('${otro}')`))).rejects.toThrow(/permission denied/);
    });

    it('el servidor deja como dueño solo al usuario compartido', async () => {
      await db.exec(`insert into auth.users (id, email) values ('${libre}', 'acceso-libre@effi-connect.invalid')`);
      const r = await db.query<{ a: boolean; b: boolean }>(`
        select public.app_entrada_libre_usuario('${libre}') a, public.app_entrada_libre_usuario('${otro}') b`);
      expect(r.rows[0]).toEqual({ a: true, b: false });
      const u = await db.query<{ rol: string }>(`select rol from public.app_usuarios where user_id in ('${libre}', '${otro}') order by email`);
      expect(u.rows[0]!.rol).toBe('owner');
      expect(u.rows.filter((x) => x.rol === 'owner')).toHaveLength(1);
    });

    it('al apagarla el usuario compartido pierde el acceso y el servidor ya no lo promueve', async () => {
      await como(dueno, () => db.query(`select public.app_config_entrada_libre(false)`));
      expect(await como(null, estado)).toBe(false);
      const u = await db.query<{ rol: string; activo: boolean }>(`select rol, activo from public.app_usuarios where user_id = '${libre}'`);
      expect(u.rows[0]).toEqual({ rol: 'rechazado', activo: false });
      expect((await db.query<{ a: boolean }>(`select public.app_entrada_libre_usuario('${libre}') a`)).rows[0]!.a).toBe(false);
      await como(dueno, () => db.query(`select public.app_config_entrada_libre(true)`));
      expect(await estado()).toBe(true);
    });
  });
  describe('fidelización', () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const modo = async () => (await db.query<{ v: string }>(`select public.app_fidelizacion_modo() v`)).rows[0]!.v;

    it('viene oculta y solo el dueño cambia qué módulos se ven', async () => {
      expect(await como(otro, modo)).toBe('oculto');
      await expect(como(otro, () => db.query(`select public.app_config_fidelizacion('solo')`))).rejects.toThrow(/Solo el dueño/);
      await expect(como(dueno, () => db.query(`select public.app_config_fidelizacion('todo')`))).rejects.toThrow(/no válida/);
      await como(dueno, () => db.query(`select public.app_config_fidelizacion('solo')`));
      expect(await como(otro, modo)).toBe('solo');
      await como(dueno, () => db.query(`select public.app_config_fidelizacion('oculto')`));
    });

    it('los datos los lee y los guarda quien tiene el módulo; los demás no ven nada', async () => {
      const guardar = (v: string) => db.query(`insert into public.fide_datos (clave, valor) values ('reglas', $1::jsonb)
        on conflict (clave) do update set valor = excluded.valor returning clave`, [v]);
      await como(dueno, () => guardar('{"ventana":6}'));
      await como(dueno, () => guardar('{"ventana":3}'));
      const ver = () => db.query<{ valor: { ventana: number } }>(`select valor from public.fide_datos`);
      expect((await como(dueno, ver)).rows[0]!.valor.ventana).toBe(3);
      await db.exec(`update public.app_usuarios set rol = 'empleado', activo = true where user_id = '${otro}'`);
      expect((await como(otro, ver)).rows).toHaveLength(0);
      await expect(como(otro, () => guardar('{"ventana":1}'))).rejects.toThrow(/row-level security/);
      await expect(como(dueno, () => db.query(`insert into public.fide_datos (clave, valor) values ('otra', '{}')`))).rejects.toThrow(/check/);
      const anon = await db.query<{ a: boolean }>(`select has_table_privilege('anon', 'public.fide_datos', 'select') a`);
      expect(anon.rows[0]!.a).toBe(false);
    });
  });
  // Supabase carga "safeupdate" para la API: un UPDATE o DELETE sin WHERE falla en producción aunque aquí pase.
  it('ninguna función de public actualiza o borra sin WHERE', async () => {
    const r = await db.query<{ proname: string; prosrc: string }>(`
      select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f'`);
    const malas = r.rows.filter((f) => f.prosrc.replace(/--[^\n]*/g, '').split(';')
      .some((q) => /^\s*(update|delete\s+from)\s/i.test(q) && !/\bwhere\b/i.test(q))).map((f) => f.proname);
    expect(malas).toEqual([]);
  });
  it('conciliación: la bitácora de comprobantes la escribe el servidor y solo la ve el dueño', async () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const cuenta = (await db.query<{ slug: string }>(`select slug from public.effi_accounts limit 1`)).rows[0]!.slug;
    await db.query(`select public.conc_registrar($1, 'dueno@example.com', 4, 1, 213, 24900, true, 'Comprobante creado', '{}'::jsonb)`, [cuenta]);
    const ver = () => db.query<{ valor: string }>(`select valor from public.conc_ingresos`);
    expect((await como(dueno, ver)).rows).toHaveLength(1);
    expect((await como(otro, ver)).rows).toHaveLength(0);
    await expect(como(dueno, () => db.query(`insert into public.conc_ingresos (cuenta, t_trans, sucursal, id_trans, valor, ok) values ($1, 4, 1, 1, 1, true)`, [cuenta]))).rejects.toThrow(/permission denied/);
    await expect(como(dueno, () => db.query(`select public.conc_registrar($1, null, 4, 1, 1, 1, true, null, null)`, [cuenta]))).rejects.toThrow(/permission denied/);
  });
  it('conciliación: el dueño marca y devuelve ventas conciliadas; los demás no', async () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const cuenta = (await db.query<{ slug: string }>(`select slug from public.effi_accounts limit 1`)).rows[0]!.slug;
    const marcar = (v: string, si: boolean) => db.query<{ n: number }>(`select public.conc_marcar($1, $2::jsonb, $3) n`, [cuenta, v, si]);
    const dos = '[{"t":4,"sucursal":1,"id":10},{"t":1,"sucursal":2,"id":11}]';
    expect((await como(dueno, () => marcar(dos, true))).rows[0]!.n).toBe(2);
    expect((await como(dueno, () => marcar(dos, true))).rows[0]!.n).toBe(0); // repetir no duplica
    const ver = () => db.query<{ id_trans: string }>(`select id_trans from public.conc_conciliadas order by id_trans`);
    expect((await como(dueno, ver)).rows.map((r) => Number(r.id_trans))).toEqual([10, 11]);
    expect((await como(otro, ver)).rows).toHaveLength(0);
    await expect(como(otro, () => marcar(dos, true))).rejects.toThrow(/Solo el dueño/);
    await expect(como(dueno, () => db.query(`delete from public.conc_conciliadas where true`))).rejects.toThrow(/permission denied/);
    expect((await como(dueno, () => marcar('[{"t":4,"sucursal":1,"id":10}]', false))).rows[0]!.n).toBe(1);
    expect((await como(dueno, ver)).rows.map((r) => Number(r.id_trans))).toEqual([11]);
  });
  it('panel de operación: dinero en la calle y productos repartidos por unidades', async () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    await db.exec(`
      insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_OPE', 'Tienda operación', 'tienda', 'CO', 'COP', 91);
      insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, recaudo, valor_recaudo, contenido, fecha_recaudo) values
        ('T_OPE', 91, 1, 1, 'OP1', '2026-03-10 15:00+00', 4, true, 100000, '2 * Crema A. 1 * Gel B.', '2026-03-12 15:00+00'),
        ('T_OPE', 91, 1, 2, 'OP2', '2026-03-10 15:00+00', 4, true, 50000, '1 * Crema A.', null),
        ('T_OPE', 91, 1, 3, 'OP3', '2026-03-10 15:00+00', 2, true, 70000, 'Gel B', null);
      insert into public.effi_wallet (cuenta, id, t_movimiento, valor, guia_inicial, vigente) values
        ('T_OPE', 1, 1, 90000, 'OP1', true), ('T_OPE', 2, 13, -30000, 'OP1', true), ('T_OPE', 3, 7, -12000, 'OP1', true);
      refresh materialized view public.effi_mv_guia_wallet;
    `);
    const q = () => db.query<{ p: { calle: { sin_liquidar: number; en_camino: number; total: number; n_sin_liquidar: number } | null; productos: { producto: string; guias: number; unidades: number; recaudo: number; utilidad: number; entregadas: number }[] } }>(
      `select public.operacion_panel('T_OPE', '2026-03-01', '2026-03-31') p`);
    const p = (await como(dueno, q)).rows[0]!.p;
    expect(Number(p.calle!.sin_liquidar)).toBe(50000);
    expect(p.calle!.n_sin_liquidar).toBe(1);
    expect(Number(p.calle!.en_camino)).toBe(70000);
    expect(Number(p.calle!.total)).toBe(120000);
    const crema = p.productos.find((x) => x.producto === 'Crema A')!;
    const gel = p.productos.find((x) => x.producto === 'Gel B')!;
    expect(p.productos).toHaveLength(2);
    expect([crema.guias, Number(crema.unidades), crema.entregadas]).toEqual([2, 3, 2]);
    expect(Number(crema.recaudo)).toBe(60000); // 2 de 3 unidades de OP1
    expect(Number(crema.utilidad)).toBe(32000); // (90000 − 30000 − 12000) × 2/3
    expect([gel.guias, Number(gel.unidades)]).toEqual([2, 2]);
    expect(Number(gel.utilidad)).toBe(16000);
    const inf = (await como(dueno, () => db.query<{ i: { ciudades: { guias: number }[]; fletes: { transp: string; flete: number; n_flete: number }[]; prod_ciudad: { producto: string; guias: number; unidades: number }[] } }>(
      `select public.operacion_informes('T_OPE', '2026-03-01', '2026-03-31') i`))).rows[0]!.i;
    expect(inf.ciudades).toHaveLength(1);
    expect(inf.ciudades[0]!.guias).toBe(3);
    expect([Number(inf.fletes[0]!.flete), inf.fletes[0]!.n_flete]).toEqual([12000, 1]);
    expect(inf.prod_ciudad.map((x) => [x.producto, x.guias, Number(x.unidades)]).sort()).toEqual([['Crema A', 2, 3], ['Gel B', 2, 2]]);
    expect((await como(otro, () => db.query<{ n: number }>(`select jsonb_array_length(public.operacion_informes('T_OPE', '2026-03-01', '2026-03-31') -> 'ciudades') n`))).rows[0]!.n).toBe(0);
    const ajeno = (await como(otro, q)).rows[0]!.p;
    expect(ajeno.productos).toHaveLength(0);
    expect(Number(ajeno.calle!.total)).toBe(0);
  });
  it('pedidos: la bitácora la escribe el servidor y solo la ve el dueño', async () => {
    const dueno = '00000000-0000-0000-0000-000000000001';
    const otro = '00000000-0000-0000-0000-000000000002';
    const cuenta = (await db.query<{ slug: string }>(`select slug from public.effi_accounts limit 1`)).rows[0]!.slug;
    await db.query(`select public.ped_registrar($1, 'dueno@example.com', 'remision', 1, 7, 'Envía', true, 'Guía creada 123', '{}'::jsonb)`, [cuenta]);
    const ver = () => db.query(`select mensaje from public.ped_registro`);
    expect((await como(dueno, ver)).rows).toHaveLength(1);
    expect((await como(otro, ver)).rows).toHaveLength(0);
    await expect(como(dueno, () => db.query(`select public.ped_registrar($1, null, 'remision', 1, 1, null, true, null, null)`, [cuenta]))).rejects.toThrow(/permission denied/);
  });
  describe('tableros por rol', () => {
    const logi = '00000000-0000-0000-0000-000000000031';
    const geren = '00000000-0000-0000-0000-000000000032';
    const nov = '00000000-0000-0000-0000-000000000033';
    beforeAll(async () => {
      await db.query("insert into auth.users (id, email) values ($1, 'logi@example.com'), ($2, 'ger@example.com'), ($3, 'nov2@example.com')", [logi, geren, nov]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_TAB_CO', 'Tableros', 'tienda', 'CO', 'COP', 31);
        update public.app_usuarios set rol = 'empleado', activo = true where user_id in ('${logi}', '${geren}', '${nov}');
        insert into public.app_permisos (user_id, cuenta, modulos) values
          ('${logi}', 'T_TAB_CO', array['tablero_logistica']),
          ('${geren}', 'T_TAB_CO', array['tablero_gerencia', 'resumen']),
          ('${nov}', 'T_TAB_CO', array['novedades']);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, id_destinatario, contenido,
            nombre_empresa_distribuidor, t_trans_ref, sucursal_ref, id_ref, ultimo_cambio_estado) values
          ('T_TAB_CO', 31, 1, 1, 'R1', now() - interval '3 days', 1, '111', '1 * Crema A.', 'Drop Uno', 4, 1, 500, null),
          ('T_TAB_CO', 31, 1, 2, 'Q1', now() - interval '12 days', 2, '222', '1 * Gel B.', 'Drop Uno', null, null, null, now() - interval '10 days'),
          ('T_TAB_CO', 31, 1, 3, 'D1', now() - interval '2 hours', 2, '3333333', '2 * Crema A.', 'Drop Dos', null, null, null, now()),
          ('T_TAB_CO', 31, 1, 4, 'D2', now() - interval '1 hour', 2, '3333333', '2 *  Crema A.', 'Drop Dos', null, null, null, now()),
          ('T_TAB_CO', 31, 1, 5, 'E1', now() - interval '1 hour', 4, '444', '1 * Gel B.', 'Drop Dos', null, null, null, now());
        insert into public.prov_remisiones (cuenta, sucursal, id, fecha_trans, total, distribuidor, vigente) values
          ('T_TAB_CO', 1, 500, now() - interval '3 days', 1000, 'Drop Uno', true),
          ('T_TAB_CO', 1, 501, now() - interval '3 days', 2000, 'Drop Dos', true),
          ('T_TAB_CO', 1, 502, now() - interval '3 days', 3000, null, false);
        insert into public.prov_indicadores (cuenta, periodo, bloque, desde, hasta, datos) values
          ('T_TAB_CO', 'mes', 'nomina', current_date, current_date, '{"kpis": {"nominas": 1}}'),
          ('T_TAB_CO', 'mes', 'ventas', current_date, current_date, '{"kpis": {"ventas": 9}}');
      `);
    });
    const logistica = (u: string) =>
      como(u, async () => (await db.query<{ t: Record<string, unknown> | null }>(`select public.tablero_logistica('T_TAB_CO') as t`)).rows[0]!.t);

    it('logística: rezagadas, sin movimiento, duplicados y remisiones sin guía', async () => {
      const t = (await logistica(logi))!;
      // Remisiones sin transacción dropshipping son de oficina: nunca van a "para anular".
      expect([t.n_rezagadas, t.n_quietas, t.n_duplicados, t.n_sueltas, t.n_oficina].map(Number)).toEqual([1, 1, 1, 0, 1]);
      expect((t.oficina as { id: number }[])[0]!.id).toBe(501);
      expect((t.duplicados as { guias: { guia: string }[] }[])[0]!.guias.map((d) => d.guia).sort()).toEqual(['D1', 'D2']);
      expect((t.estados_hoy as Record<string, number>).ENTREGADO).toBe(1);
    });

    it('gerencia también ve logística; quien no tiene tablero no ve nada', async () => {
      expect(Number((await logistica(geren))!.n_rezagadas)).toBe(1);
      expect(await logistica(nov)).toBeNull();
    });

    it('el historial de estados actualiza el estado de la guía (sin retroceder) y el filtro de fechas y orden funciona', async () => {
      await db.exec(`
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, est_guia_new_efficommerce)
          values ('T_TAB_CO', 31, 1, 1, now() - interval '1 day', true, 2, 2);
        insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, est_guia_new_efficommerce)
          values ('T_TAB_CO', 31, 1, 1, now() - interval '2 days', true, 1, 1);`);
      const est = await db.query<{ e: number }>("select est_guia_efficommerce as e from public.effi_guias where cuenta = 'T_TAB_CO' and id = 1");
      expect(est.rows[0]!.e).toBe(2);
      expect(Number((await logistica(logi))!.n_rezagadas)).toBe(0);
      await db.exec("update public.effi_guias set est_guia_efficommerce = 1 where cuenta = 'T_TAB_CO' and id in (1, 3, 4)");
      const hoy = new Date(Date.now() - 300 * 60_000).toISOString().slice(0, 10);
      const rango = (orden: string) => como(logi, async () => (await db.query<{ t: { rezagadas: { guia: string }[]; n_quietas: number } }>(
        `select public.tablero_logistica('T_TAB_CO', 0, 5, '${hoy}'::date - 5, '${hoy}'::date, '${orden}') as t`)).rows[0]!.t);
      expect((await rango('asc')).rezagadas.map((g) => g.guia)).toEqual(['R1', 'D1', 'D2']);
      expect((await rango('desc')).rezagadas.map((g) => g.guia)).toEqual(['D2', 'D1', 'R1']);
      expect(Number((await rango('asc')).n_quietas)).toBe(0);
      await db.exec("update public.effi_guias set est_guia_efficommerce = 2 where cuenta = 'T_TAB_CO' and id in (3, 4)");
    });

    it('dar el tablero de gerencia prende los indicadores de la cuenta y su carga de remisiones', async () => {
      const r = await db.query<{ ind: boolean; sync: number }>(
        "select indicadores_erp as ind, (select count(*) from public.prov_sync where cuenta = 'T_TAB_CO')::int as sync from public.effi_accounts where slug = 'T_TAB_CO'");
      expect(r.rows[0]).toEqual({ ind: true, sync: 1 });
    });

    it('tablero_indicadores y tablero_comercial: solo con el módulo del tablero', async () => {
      const ind = (u: string) => como(u, async () => (await db.query<{ t: Record<string, unknown> }>(`select public.tablero_indicadores('T_TAB_CO', 'hoy') as t`)).rows[0]!.t);
      expect(Object.keys(await ind(geren)).sort()).toEqual(['nomina']);
      expect(await ind(logi)).toEqual({});
      const hoy = new Date(Date.now() - 300 * 60_000).toISOString().slice(0, 10);
      const desde = new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
      const com = (u: string) => como(u, async () => (await db.query<{ t: Record<string, unknown> | null }>(`select public.tablero_comercial('T_TAB_CO', '${desde}', '${hoy}') as t`)).rows[0]!.t);
      const c = (await com(geren))!;
      expect([Number(c.n), Number(c.total)]).toEqual([2, 3000]);
      expect(await com(logi)).toBeNull();
      const g = c.guias as { total: number; estados: Record<string, number> };
      expect([Number(g.total), g.estados.ENTREGADO]).toEqual([4, 1]);
    });

    it('las guías muestran el producto con el nombre del inventario (de la remisión de la empresa)', async () => {
      await db.exec(`
        update public.effi_guias set transaccion_dropshipping = 77 where cuenta = 'T_TAB_CO' and id in (3, 4);
        insert into public.prov_remisiones (cuenta, sucursal, id, fecha_trans, total, distribuidor, vigente, transaccion_dropshipping, id_guia_transporte, productos)
          values ('T_TAB_CO', 1, 503, now() - interval '2 hours', 500, 'Drop Dos', true, 77, 3, '2 × Crema Aloe 120 ml');
        update public.prov_remisiones set productos = '1 × Gel Frío 250 ml' where cuenta = 'T_TAB_CO' and id = 501;`);
      const t = (await logistica(logi))!;
      const dup = (t.duplicados as { guias: { guia: string; productos: string | null; contenido: string }[] }[])[0]!.guias;
      expect(dup.map((d) => d.productos)).toEqual(['2 × Crema Aloe 120 ml', '2 × Crema Aloe 120 ml']);
      expect(dup[0]!.contenido).toContain('Crema A');
      expect((t.oficina as { id: number; productos: string }[]).find((r) => r.id === 501)!.productos).toBe('1 × Gel Frío 250 ml');
    });

    it('reconciliación: encola volver a leer guías (sin duplicar el job) y remisiones; remisiones sin guía con "Todo" mira 90 días', async () => {
      await db.exec("delete from public.effi_sync_jobs where recurso = 'guias'");
      const n1 = (await db.query<{ n: number }>('select public.effi_reconciliar_guias(60) as n')).rows[0]!.n;
      const n2 = (await db.query<{ n: number }>('select public.effi_reconciliar_guias(60) as n')).rows[0]!.n;
      expect(n1).toBeGreaterThan(0);
      expect(n2).toBe(0);
      await db.exec(`insert into public.prov_sync (cuenta, avance) values ('T_TAB_CO', now()) on conflict (cuenta) do update set avance = now();
        select public.prov_reconciliar_remisiones(90);`);
      const av = await db.query<{ ok: boolean }>("select avance < now() - interval '89 days' as ok from public.prov_sync where cuenta = 'T_TAB_CO'");
      expect(av.rows[0]!.ok).toBe(true);
      const jobs = await db.query<{ jobname: string }>("select jobname from cron.job where jobname in ('effi-reconciliar-guias', 'prov-reconciliar-remisiones') order by 1");
      expect(jobs.rows.map((r) => r.jobname)).toEqual(['effi-reconciliar-guias', 'prov-reconciliar-remisiones']);
      await db.exec(`insert into public.prov_remisiones (cuenta, sucursal, id, fecha_trans, total, distribuidor, vigente)
        values ('T_TAB_CO', 1, 600, now() - interval '70 days', 100, 'Drop Viejo', true)`);
      const t = (await logistica(logi))!;
      expect((t.oficina as { id: number }[]).some((r) => r.id === 600)).toBe(true);
      await db.exec("delete from public.prov_remisiones where cuenta = 'T_TAB_CO' and id = 600");
    });

    it('tablero_indicadores_rango: solo el rango pedido más las fotos de hoy, y solo con el módulo', async () => {
      await db.exec(`insert into public.prov_indicadores (cuenta, periodo, bloque, desde, hasta, datos)
        values ('T_TAB_CO', 'rango', 'ventas', '2026-11-03', '2026-11-09', '{"kpis":{"ventas":5}}')`);
      const r = (u: string, d: string, h: string) => como(u, async () => (await db.query<{ t: Record<string, unknown> }>(`select public.tablero_indicadores_rango('T_TAB_CO', '${d}', '${h}') as t`)).rows[0]!.t);
      expect(Object.keys(await r(geren, '2026-11-03', '2026-11-09')).sort()).toEqual(['nomina', 'ventas']);
      expect(Object.keys(await r(geren, '2026-11-03', '2026-11-10'))).toEqual(['nomina']);
      expect(await r(logi, '2026-11-03', '2026-11-09')).toEqual({});
      await expect(db.exec(`insert into public.prov_indicadores (cuenta, periodo, bloque, desde, hasta, datos)
        values ('T_TAB_CO', 'semana', 'ventas', '2026-11-03', '2026-11-09', '{}')`)).rejects.toThrow();
    });

    it('comercial consulta rezagadas y remisiones sin guía; logística recibe hasta 1000 filas para el Excel', async () => {
      const com2 = '00000000-0000-0000-0000-000000000034';
      await db.query("insert into auth.users (id, email) values ($1, 'com@example.com')", [com2]);
      await db.exec(`update public.app_usuarios set rol = 'proveedor', activo = true where user_id = '${com2}';
        insert into public.app_permisos (user_id, cuenta, modulos) values ('${com2}', 'T_TAB_CO', array['tablero_comercial']);`);
      const t = (await logistica(com2))!;
      expect(Number(t.n_oficina)).toBe(1);
      expect(t.rezagadas).toBeInstanceOf(Array);
      const def = (await db.query<{ d: string }>("select pg_get_functiondef('public.tablero_logistica(text, integer, integer, date, date, text)'::regprocedure) as d")).rows[0]!.d;
      expect(def).toContain('limit 1000)');
      expect(def).not.toContain('limit 100)');
      await db.exec(`update public.prov_remisiones set guia = 'G-501' where cuenta = 'T_TAB_CO' and id = 501`);
      expect(Number((await logistica(com2))!.n_oficina)).toBe(0);
      await db.exec(`update public.prov_remisiones set guia = null where cuenta = 'T_TAB_CO' and id = 501`);
    });
  });

  describe('gerencia: metas, cierre contable y valor de ayer de las prioridades', () => {
    const ge = '00000000-0000-0000-0000-000000000051';
    const lo = '00000000-0000-0000-0000-000000000052';
    const q = <T,>(u: string, sql: string, p: unknown[] = []) => como(u, async () => (await db.query<{ r: T }>(sql, p)).rows[0]!.r);
    beforeAll(async () => {
      await db.query("insert into auth.users (id, email) values ($1, 'ge@example.com'), ($2, 'lo@example.com')", [ge, lo]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_GER', 'Prov G', 'proveeduria', 'CO', 'COP', 70);
        update public.app_usuarios set rol = 'proveedor', activo = true, nombre = 'Gerente' where user_id in ('${ge}', '${lo}');
        insert into public.app_permisos (user_id, cuenta, modulos) values ('${ge}', 'T_GER', array['tablero_gerencia']), ('${lo}', 'T_GER', array['tablero_logistica']);
      `);
    });

    it('metas: solo gerencia las guarda; logística las lee; vacías se borran', async () => {
      await expect(q(lo, "select public.tablero_metas_guardar('T_GER', '{\"efectividad\": {\"verde\": 0.88, \"rojo\": 0.82}}'::jsonb) as r")).rejects.toThrow();
      expect(await q(ge, "select public.tablero_metas_guardar('T_GER', '{\"efectividad\": {\"verde\": 0.88, \"rojo\": 0.82}, \"margen_bruto\": {\"verde\": 0.7, \"rojo\": 0.4}}'::jsonb) as r")).toBe(2);
      const m = await q<Record<string, { verde: number; rojo: number; por: string }>>(lo, "select public.tablero_metas_leer('T_GER') as r");
      expect(m.efectividad).toMatchObject({ verde: 0.88, rojo: 0.82, por: 'Gerente' });
      await q(ge, "select public.tablero_metas_guardar('T_GER', '{\"margen_bruto\": {\"verde\": null, \"rojo\": null}}'::jsonb) as r");
      expect(Object.keys(await q<object>(ge, "select public.tablero_metas_leer('T_GER') as r"))).toEqual(['efectividad']);
    });

    it('cierre contable: se marca el mes y lo ve gerencia; no se puede marcar un mes futuro', async () => {
      await q(ge, "select public.gerencia_marcar_cierre('T_GER', '2026-11-20') as r");
      expect(await q(ge, "select public.gerencia_cierre_leer('T_GER') as r")).toMatchObject({ ultimo_mes: '2026-11-01', marcado_por: 'Gerente' });
      await expect(q(ge, "select public.gerencia_marcar_cierre('T_GER', (now() + interval '2 months')::date) as r")).rejects.toThrow();
      await expect(q(lo, "select public.gerencia_marcar_cierre('T_GER', '2026-10-01') as r")).rejects.toThrow();
    });

    it('prioridades: guarda el valor de hoy y devuelve el de ayer', async () => {
      await db.exec("insert into public.gerencia_prioridades_dia (cuenta, dia, clave, valor) values ('T_GER', (now() - interval '5 hours')::date - 1, 'rezagadas', 290)");
      expect(await q(ge, "select public.gerencia_registrar_prioridades('T_GER', '{\"rezagadas\": 315, \"x\": \"no\"}'::jsonb) as r")).toEqual({ rezagadas: 290 });
      const hoy = await db.query<{ valor: string }>("select valor from public.gerencia_prioridades_dia where cuenta = 'T_GER' and dia = (now() - interval '5 hours')::date");
      expect(hoy.rows.map((r) => Number(r.valor))).toEqual([315]);
      expect(await q(lo, "select public.gerencia_registrar_prioridades('T_GER', '{}'::jsonb) as r")).toEqual({});
    });
  });

  describe('gerencia fase 3: parámetros, gastos fijos, devoluciones y logística extra', () => {
    const ge = '00000000-0000-0000-0000-000000000061';
    const lo = '00000000-0000-0000-0000-000000000062';
    const q = <T,>(u: string, sql: string, p: unknown[] = []) => como(u, async () => (await db.query<{ r: T }>(sql, p)).rows[0]!.r);
    beforeAll(async () => {
      await db.query("insert into auth.users (id, email) values ($1, 'ge3@example.com'), ($2, 'lo3@example.com')", [ge, lo]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_F3', 'Prov F3', 'proveeduria', 'CO', 'COP', 71);
        update public.app_usuarios set rol = 'proveedor', activo = true, nombre = 'Ger Tres' where user_id in ('${ge}', '${lo}');
        insert into public.app_permisos (user_id, cuenta, modulos) values ('${ge}', 'T_F3', array['tablero_gerencia']), ('${lo}', 'T_F3', array['tablero_logistica']);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, fecha_estado_final, fecha_recaudo, recaudo, valor_recaudo,
            nombre_transportadora_efficommerce, nombre_empresa_distribuidor, nombre_ciudad_destinatario, transaccion_dropshipping, vigente) values
          ('T_F3', 1, 1, 1, '990000000001', now() - interval '6 days', 4, now() - interval '2 days', null, true, 50000, 'Transp A', 'Drop A', 'Ciudad 1', 501, true),
          ('T_F3', 1, 1, 2, '990000000002', now() - interval '6 days', 4, now() - interval '3 days', now() - interval '1 day', true, 40000, 'Transp A', 'Drop A', 'Ciudad 1', 502, true),
          ('T_F3', 1, 1, 3, '990000000003', now() - interval '6 days', 5, now() - interval '3 days', null, true, 30000, 'Transp A', 'Drop A', 'Ciudad 1', 503, true),
          ('T_F3', 1, 1, 4, '990000000004', now() - interval '2 hours', 1, null, null, true, 20000, 'Transp A', 'Drop A', 'Ciudad 1', 504, true),
          ('T_F3', 1, 1, 5, '990000000005', now() - interval '3 days', 2, null, null, true, 10000, 'Transp A', 'Drop A', 'Ciudad 1', 505, true);
        insert into public.prov_remisiones (cuenta, sucursal, id, id_transaccion, fecha_trans, total, subtotal, impuestos, distribuidor, vigente, transaccion_dropshipping, detalles) values
          ('T_F3', 1, 503, 'PPAL-503', now() - interval '6 days', 119000, 100000, 19000, 'Drop A', true, 503, '[{"referencia":"R1","descripcion":"Vestido","cantidad":2,"subtotal":100000,"iva":19000}]'),
          ('T_F3', 1, 504, 'PPAL-504', now() - interval '2 hours', 59500, 50000, 9500, 'Drop A', true, 504, '[{"referencia":"R2","descripcion":"Blusa","cantidad":1,"subtotal":50000,"iva":9500}]');
      `);
    });

    it('parámetros: solo gerencia los guarda; logística los lee; vacíos se borran', async () => {
      await expect(q(lo, "select public.tablero_parametros_guardar('T_F3', '{\"paquetes_turno\": 10}'::jsonb) as r")).rejects.toThrow();
      expect(await q(ge, "select public.tablero_parametros_guardar('T_F3', '{\"paquetes_turno\": 10, \"costo_turno_empaque\": 5000}'::jsonb) as r")).toBe(2);
      expect(await q(lo, "select public.tablero_parametros_leer('T_F3') as r")).toEqual({ paquetes_turno: 10, costo_turno_empaque: 5000 });
      await q(ge, "select public.tablero_parametros_guardar('T_F3', '{\"paquetes_turno\": null}'::jsonb) as r");
      expect(await q(lo, "select public.tablero_parametros_leer('T_F3') as r")).toEqual({ costo_turno_empaque: 5000 });
    });

    it('gastos fijos: se reemplaza la lista y solo los ve gerencia', async () => {
      expect(await q(ge, `select public.gerencia_gastos_fijos_guardar('T_F3', '[{"concepto":"Arriendo","monto":1000,"dias":[5]},{"concepto":"Nómina","monto":3000,"dias":[15,30,40]},{"concepto":"","monto":1}]'::jsonb) as r`)).toBe(2);
      const g = await q<{ concepto: string; dias: number[] }[]>(ge, "select public.gerencia_gastos_fijos_leer('T_F3') as r");
      expect(g.map((x) => [x.concepto, x.dias])).toEqual([['Nómina', [15, 30]], ['Arriendo', [5]]]);
      expect(await q(ge, `select public.gerencia_gastos_fijos_guardar('T_F3', '[{"concepto":"Arriendo","monto":1200}]'::jsonb) as r`)).toBe(1);
      expect(await q(lo, "select public.gerencia_gastos_fijos_leer('T_F3') as r")).toEqual([]);
      await expect(q(lo, "select public.gerencia_gastos_fijos_guardar('T_F3', '[]'::jsonb) as r")).rejects.toThrow();
    });

    it('logística extra: pendientes, devoluciones en pesos, recaudo pendiente por transportadora y revisión de devoluciones', async () => {
      const x = await q<Record<string, any>>(lo, "select public.tablero_logistica_extra('T_F3') as r");
      expect(x.flujo.pendientes).toBe(1);
      expect(x.flujo.recibidos_hoy).toBeGreaterThanOrEqual(0);
      expect(x.devoluciones).toMatchObject({ n: 1, valor: 100000, pendientes: 1 });
      expect(x.transportadoras['Transp A']).toMatchObject({ recaudo_pendiente: 50000, pct_devolucion: 0.3333 });
      expect(x.prendas_despachadas).toBe(2);
      await expect(q(ge, "select public.logistica_revisar_devolucion('T_F3', '1-1-3', 'inventario') as r")).rejects.toThrow();
      await expect(q(lo, "select public.logistica_revisar_devolucion('T_F3', '1-1-3', 'baja', '') as r")).rejects.toThrow();
      await q(lo, "select public.logistica_revisar_devolucion('T_F3', '1-1-3', 'baja', 'Mancha en la falda') as r");
      const y = await q<Record<string, any>>(ge, "select public.tablero_logistica_extra('T_F3') as r");
      expect(y.devoluciones).toMatchObject({ pendientes: 0, baja: 1 });
    });

    it('comercial: productos por dropshipper y dropshippers por ciudad', async () => {
      await db.exec("update public.prov_remisiones set ciudad = 'Ciudad 1' where cuenta = 'T_F3'");
      const d = await q<Record<string, any>>(ge, "select public.comercial_detalle('T_F3', (now() - interval '30 days')::date, (now() + interval '1 day')::date) as r");
      expect(d.dropshippers[0]).toMatchObject({ nombre: 'Drop A', remisiones: 2, valor: 150000 });
      expect(d.dropshippers[0].productos).toEqual([{ producto: 'Vestido', cantidad: 2, valor: 100000 }, { producto: 'Blusa', cantidad: 1, valor: 50000 }]);
      expect(d.ciudades[0]).toMatchObject({ nombre: 'Ciudad 1', remisiones: 2, dropshippers: [{ nombre: 'Drop A', remisiones: 2, valor: 150000 }] });
      expect(await q(lo, "select public.comercial_detalle('T_F3', now()::date, now()::date) as r")).toBeNull();
    });

    it('devoluciones en lote: varias guías con el mismo resultado y nota', async () => {
      await db.exec(`insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, fecha_estado_final, vigente) values
        ('T_F3', 1, 1, 6, '990000000006', now() - interval '40 days', 5, now() - interval '35 days', true),
        ('T_F3', 1, 1, 7, '990000000007', now() - interval '40 days', 5, now() - interval '34 days', true)`);
      await expect(q(lo, "select public.logistica_revisar_devoluciones('T_F3', array['1-1-6'], 'baja', '') as r")).rejects.toThrow();
      await expect(q(ge, "select public.logistica_revisar_devoluciones('T_F3', array['1-1-6'], 'inventario') as r")).rejects.toThrow();
      expect(await q(lo, "select public.logistica_revisar_devoluciones('T_F3', array['1-1-6', '1-1-7', '9-9-9'], 'inventario', 'Recibidas en noviembre') as r")).toBe(2);
      const x = await q<Record<string, any>>(lo, "select public.tablero_logistica_extra('T_F3') as r");
      expect(x.devoluciones.lista.map((z: { clave: string }) => z.clave)).not.toContain('1-1-6');
    });

    it('finanzas: recaudo que tiene Effi por antigüedad y prendas del periodo, solo gerencia', async () => {
      const f = await q<Record<string, any>>(ge, "select public.gerencia_finanzas('T_F3', (now() - interval '30 days')::date, (now() + interval '1 day')::date) as r");
      expect(f.recaudo_effi).toMatchObject({ total: 50000, n: 1, d0_30: 50000, en_camino: 30000 });
      expect(f.remisiones).toMatchObject({ pedidos: 2, prendas: 3 });
      expect(await q(lo, "select public.gerencia_finanzas('T_F3', now()::date, now()::date) as r")).toBeNull();
    });

    it('cortes de pedidos: lunes a viernes 7:30 y 1:30; sábado 7:30 y 10:30; domingo pasa al lunes', async () => {
      const corte = (ts: string) => q<string>(ge, `select to_char(public.logistica_corte_en('${ts}'::timestamptz, -300), 'Dy HH24:MI') as r`);
      expect(await corte('2026-12-18 12:00:00+00')).toBe('Fri 07:30'); // viernes 7:00 a. m.
      expect(await corte('2026-12-18 15:00:00+00')).toBe('Fri 13:30'); // viernes 10:00 a. m.
      expect(await corte('2026-12-18 20:00:00+00')).toBe('Sat 07:30'); // viernes 3:00 p. m.
      expect(await corte('2026-12-19 14:00:00+00')).toBe('Sat 10:30'); // sábado 9:00 a. m.
      expect(await corte('2026-12-19 16:00:00+00')).toBe('Mon 07:30'); // sábado 11:00 a. m.
      expect(await corte('2026-12-20 16:00:00+00')).toBe('Mon 07:30'); // domingo
      const x = await q<Record<string, any>>(lo, "select public.tablero_logistica_extra('T_F3') as r");
      expect(Object.keys(x.flujo.por_corte)).toContain('siguiente');
      expect(Array.isArray(x.flujo.cortes_hoy) || x.flujo.cortes_hoy === null).toBe(true);
      expect(typeof x.despachadas_mes).toBe('number');
    });

    it('dropshippers: venta neta entregada, devoluciones, último pedido y calificación de la gerente', async () => {
      const desde = "(now() - interval '30 days')::date", hasta = "(now() + interval '1 day')::date";
      await expect(q(lo, "select public.gerencia_dropshipper_calidad_guardar('T_F3', 'Drop A', 'verde', true) as r")).rejects.toThrow();
      await expect(q(ge, "select public.gerencia_dropshipper_calidad_guardar('T_F3', 'Drop A', 'azul', true) as r")).rejects.toThrow();
      expect(await q(ge, "select public.gerencia_dropshipper_calidad_guardar('T_F3', 'Drop A', 'amarillo', false) as r")).toBe(true);
      const d = await q<Record<string, any>>(ge, `select public.gerencia_dropshippers('T_F3', ${desde}, ${hasta}) as r`);
      expect(d.dropshippers[0]).toMatchObject({ nombre: 'Drop A', pedidos: 2, valor: 150000, venta_neta: 0, devueltas: 1, pct_devolucion: 1, honestidad: 'amarillo', cumple_precios: false });
      expect(d.dropshippers[0].ultimo_pedido).toBe(d.hoy);
      expect(await q(ge, "select public.gerencia_dropshipper_calidad_guardar('T_F3', 'Drop A', null, null) as r")).toBe(false);
      expect(await q(lo, `select public.gerencia_dropshippers('T_F3', ${desde}, ${hasta}) as r`)).toBeNull();
    });

    it('producción: talleres, tarifas e insumos se reemplazan; cortes con recepción; solo gerencia', async () => {
      await expect(q(lo, `select public.produccion_config_guardar('T_F3', 'talleres', '[{"nombre":"Taller 1","capacidad_semana":10}]'::jsonb) as r`)).rejects.toThrow();
      expect(await q(ge, `select public.produccion_config_guardar('T_F3', 'talleres', '[{"nombre":"Taller 1","capacidad_semana":10},{"nombre":"Taller 2","capacidad_semana":5,"capacidad_nueva":8,"capacidad_desde":"2027-01-01"},{"nombre":" "}]'::jsonb) as r`)).toBe(2);
      expect(await q(ge, `select public.produccion_config_guardar('T_F3', 'tarifas', '[{"referencia":"Vestido","tarifa":1000}]'::jsonb) as r`)).toBe(1);
      expect(await q(ge, `select public.produccion_config_guardar('T_F3', 'insumos', '[{"insumo":"Botones","unidad":"und","minimo":100,"disponible":50,"por_prenda":4}]'::jsonb) as r`)).toBe(1);
      await expect(q(ge, `select public.produccion_config_guardar('T_F3', 'otra', '[]'::jsonb) as r`)).rejects.toThrow();
      const id = await q<number>(ge, `select public.produccion_corte_guardar('T_F3', '{"taller":"Taller 1","referencia":"Vestido","unidades":20,"enviado":"2026-12-01","prometido":"2026-12-08"}'::jsonb) as r`);
      await expect(q(ge, `select public.produccion_corte_guardar('T_F3', '{"id":${id},"recibidas":5,"rechazadas":6,"recibido":"2026-12-09"}'::jsonb) as r`)).rejects.toThrow();
      await q(ge, `select public.produccion_corte_guardar('T_F3', '{"id":${id},"recibidas":20,"rechazadas":1,"recibido":"2026-12-09"}'::jsonb) as r`);
      const p = await q<Record<string, any>>(ge, "select public.produccion_leer('T_F3') as r");
      expect(p.talleres.map((t: { nombre: string }) => t.nombre)).toEqual(['Taller 1', 'Taller 2']);
      expect(p.talleres[1]).toMatchObject({ capacidad_nueva: 8, capacidad_desde: '2027-01-01' });
      expect(p.insumos[0]).toMatchObject({ insumo: 'Botones', minimo: 100, disponible: 50, por_prenda: 4 });
      expect(p.cortes[0]).toMatchObject({ taller: 'Taller 1', unidades: 20, recibidas: 20, rechazadas: 1, recibido: '2026-12-09' });
      await q(ge, `select public.produccion_corte_guardar('T_F3', '{"id":${id},"borrar":true}'::jsonb) as r`);
      expect((await q<Record<string, any>>(ge, "select public.produccion_leer('T_F3') as r")).cortes).toEqual([]);
      expect(await q(lo, "select public.produccion_leer('T_F3') as r")).toBeNull();
    });

    it('tendencias: 7 días de venta por remisiones y los valores guardados cada día', async () => {
      await q(ge, `select public.gerencia_registrar_prioridades('T_F3', '{"t_caja": 123}'::jsonb) as r`);
      const t = await q<Record<string, any>>(ge, "select public.gerencia_tendencias('T_F3') as r");
      expect(t.dias).toHaveLength(7);
      expect(t.venta).toHaveLength(7);
      expect(t.series.t_caja[6]).toBe(123);
      expect(t.venta.reduce((a: number, x: number) => a + x, 0)).toBeGreaterThanOrEqual(150000);
      expect(await q(lo, "select public.gerencia_tendencias('T_F3') as r")).toBeNull();
    });
  });

  describe('administrativo y contable: registros por foto', () => {
    const co = '00000000-0000-0000-0000-000000000071';
    const ot = '00000000-0000-0000-0000-000000000072';
    const q = <T,>(u: string, sql: string, p: unknown[] = []) => como(u, async () => (await db.query<{ r: T }>(sql, p)).rows[0]!.r);
    beforeAll(async () => {
      await db.query("insert into auth.users (id, email) values ($1, 'co@example.com'), ($2, 'ot@example.com')", [co, ot]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_CON', 'Prov C', 'proveeduria', 'CO', 'COP', 80);
        update public.app_usuarios set rol = 'proveedor', activo = true where user_id in ('${co}', '${ot}');
        insert into public.app_permisos (user_id, cuenta, modulos) values ('${co}', 'T_CON', array['tablero_contable']), ('${ot}', 'T_CON', array['tablero_logistica']);
      `);
    });

    it('solo la función guarda registros; un error se reintenta con la misma clave y un creado no se pisa', async () => {
      const reg = (estado: string, valor: number) => db.query<{ r: Record<string, any> }>('select public.contable_registrar($1::jsonb) as r', [JSON.stringify({
        cuenta: 'T_CON', clave: 'cx-test-0001', tipo: 'gasto', estado, fecha: '2026-12-20', concepto: 'Taxi', valor, enviado: { a: 1 }, respuesta: { b: 2 },
      })]);
      await db.exec('set role service_role');
      try {
        expect((await reg('error', 1000)).rows[0]!.r).toMatchObject({ estado: 'error', valor: 1000 });
        expect((await reg('creado', 1200)).rows[0]!.r).toMatchObject({ estado: 'creado', valor: 1200 });
        const r = (await reg('error', 999)).rows[0]!.r;
        expect(r).toMatchObject({ estado: 'creado', valor: 1200 });
        expect(r.enviado).toBeUndefined();
      } finally { await db.exec('reset role'); }
      await expect(como(co, () => db.query("select public.contable_registrar('{}'::jsonb)"))).rejects.toThrow();
      await expect(como(co, () => db.query("select public.contable_ia_key('T_CON')"))).rejects.toThrow();
      expect((await como(co, () => db.query('select * from public.contable_registros'))).rows).toEqual([]);
    });

    it('el tablero lo lee quien tiene el módulo; otros reciben null', async () => {
      const leer = "select public.contable_leer('T_CON', '2000-01-01', '2100-01-01') as r";
      const d = await q<Record<string, any>>(co, leer);
      expect(d).toMatchObject({ ia: false, creados: 1, errores: 0, sin_adjunto: 1, por_tipo: { gasto: { n: 1, total: 1200 } } });
      expect(d.registros[0]).toMatchObject({ tipo: 'gasto', concepto: 'Taxi', estado: 'creado' });
      expect(await q(ot, leer)).toBeNull();
    });

    it('la clave de la IA: solo el dueño, con formato de Anthropic, y se puede quitar', async () => {
      const dueno = (await db.query<{ id: string }>("select user_id::text as id from public.app_usuarios where rol = 'owner' limit 1")).rows[0]!.id;
      await expect(q(co, "select public.contable_guardar_ia('T_CON', 'sk-ant-0123456789abcdefghij') as r")).rejects.toThrow();
      await expect(q(dueno, "select public.contable_guardar_ia('T_CON', 'otra-clave-0123456789') as r")).rejects.toThrow();
      expect(await q(dueno, "select public.contable_guardar_ia('T_CON', 'sk-ant-0123456789abcdefghij') as r")).toBe(true);
      expect((await q<Record<string, any>>(co, "select public.contable_leer('T_CON', '2000-01-01', '2100-01-01') as r")).ia).toBe(true);
      expect((await db.query<{ k: string }>("select public.contable_ia_key('T_CON') as k")).rows[0]!.k).toBe('sk-ant-0123456789abcdefghij');
      expect(await q(dueno, "select public.contable_guardar_ia('T_CON', '') as r")).toBe(false);
      expect((await db.query<{ k: string | null }>("select public.contable_ia_key('T_CON') as k")).rows[0]!.k).toBeNull();
    });
  });

  describe('logística: reglas de proveedor dropshipping', () => {
    const lg = '00000000-0000-0000-0000-000000000041';
    const cm = '00000000-0000-0000-0000-000000000042';
    const tab = (u: string, d?: string) => como(u, async () => (await db.query<{ t: Record<string, any> | null }>(
      d ? `select public.tablero_logistica('T_LOG2', 1, 5, '${d}'::date, null, 'asc') as t` : `select public.tablero_logistica('T_LOG2') as t`)).rows[0]!.t!);
    beforeAll(async () => {
      await db.query("insert into auth.users (id, email) values ($1, 'lg2@example.com'), ($2, 'cm2@example.com')", [lg, cm]);
      await db.exec(`
        insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, empresa_id) values ('T_LOG2', 'Prov', 'proveeduria', 'CO', 'COP', 60);
        update public.app_usuarios set rol = 'proveedor', activo = true, nombre = 'Logi Dos' where user_id in ('${lg}', '${cm}');
        insert into public.app_permisos (user_id, cuenta, modulos) values ('${lg}', 'T_LOG2', array['tablero_logistica']), ('${cm}', 'T_LOG2', array['tablero_comercial']);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, id_destinatario, telefonos_destinatario,
            nombre_destinatario, direccion_destinatario, contenido, nombre_empresa_distribuidor, transaccion_dropshipping, fecha_anular, vigente, ultimo_cambio_estado) values
          ('T_LOG2', 901, 1, 1, 'G1', now() - interval '3 days', 1, '10000001', '3000000001', 'Ana', 'Calle 1', 'Vestido A', 'Drop A', 210, null, true, null),
          ('T_LOG2', 901, 1, 2, 'G2', now() - interval '3 days', 1, '10000002', '3000000002', 'Beto', 'Calle 2', 'Vestido B', 'Drop A', 200, null, true, null),
          ('T_LOG2', 901, 1, 3, 'G3', now() - interval '20 days', 1, '10000003', '3000000003', 'Caro', 'Calle 3', 'Vestido C', 'Drop A', 201, now() - interval '19 days', false, null),
          ('T_LOG2', 901, 1, 4, 'G4', now() - interval '3 days', 2, '10000004', '3000000004', 'Dani', 'Calle 4', 'Vestido D', 'Drop A', 211, null, true, now()),
          ('T_LOG2', 901, 1, 5, 'G5', now() - interval '12 days', 2, '10000005', '3000000005', 'Eli', 'Calle 5', 'Vestido E', 'Drop A', 212, null, true, now() - interval '10 days'),
          ('T_LOG2', 902, 1, 6, 'G6', now() - interval '30 hours', 1, '20000006', '3001234567', 'Fabio', 'Calle 6', '1 * Blusa Sofi', 'Drop B', 220, null, true, null),
          ('T_LOG2', 903, 1, 7, 'G7', now() - interval '28 hours', 1, '20000007', '313 3001234567', 'Fabio R', 'Calle 6 sur', '1 * BLUSA  SOFI', 'Drop C', 300, null, true, null),
          ('T_LOG2', 902, 1, 8, 'G8', now() - interval '2 days', 2, null, null, 'José  Pérez', 'Cra 5 # 10', 'Gorra', 'Drop B', 230, null, true, now()),
          ('T_LOG2', 903, 1, 9, 'G9', now() - interval '1 day', 2, null, null, 'jose perez', 'CRA 5 #10', 'Bolso', 'Drop C', 231, null, true, now());
        insert into public.prov_remisiones (cuenta, sucursal, id, id_transaccion, fecha_trans, total, subtotal, impuestos, distribuidor, vigente,
            transaccion_dropshipping, estado_dropshipping, est_transaccion_dropshipping, id_relacion_despacho, prefijo_relacion_despacho, detalles) values
          ('T_LOG2', 1, 200, 'PPAL-200', now() - interval '3 days', 119, 100, 19, 'Drop A', true, 200, 'Aprobada', 2, 164, 'PPAL', null),
          ('T_LOG2', 1, 201, 'PPAL-201', now() - interval '20 days', 119, 100, 19, 'Drop A', true, 201, 'Rechazada', 3, null, null,
            '[{"referencia":"R1","descripcion":"Vestido C","cantidad":1,"subtotal":100,"iva":19}]'),
          ('T_LOG2', 1, 202, 'PPAL-202', now() - interval '40 days', 238, 200, 38, 'Drop A', true, 202, 'Rechazada', 3, null, null, null),
          ('T_LOG2', 1, 203, 'PPAL-203', now() - interval '5 days', 119, 100, 19, 'Drop A', true, 203, 'Pendiente de aprobación', 1, null, null, null),
          ('T_LOG2', 1, 204, 'PPAL-204', now() - interval '1 hour', 119, 100, 19, 'Drop A', true, 204, 'Pendiente de aprobación', 1, null, null, null),
          ('T_LOG2', 1, 205, 'PPAL-205', now() - interval '6 days', 119, 100, 19, 'Drop A', true, 205, 'Rechazada', 3, 130, 'PPAL', null),
          ('T_LOG2', 1, 206, 'PPAL-206', now() - interval '6 days', 119, 100, 19, 'Drop A', true, 206, 'Aprobada', 2, null, null, null),
          ('T_LOG2', 1, 207, 'PPAL-207', now() - interval '6 days', 119, 100, 19, null, true, null, null, null, 120, 'PPAL', null),
          ('T_LOG2', 1, 208, 'PPAL-208', now() - interval '6 days', 119, 100, 19, 'Drop A', false, 208, 'Rechazada', 3, null, null, null),
          ('T_LOG2', 1, 300, 'PPAL-300', now() - interval '28 hours', 119, 100, 19, 'Drop C', true, 300, 'Aprobada', 2, null, null, null);
      `);
    });

    it('rezagadas, despachadas sin escaneo, anuladas fuera y sin movimiento con el estado actual', async () => {
      const t = await tab(lg);
      expect((t.rezagadas as { guia: string }[]).map((g) => g.guia).sort()).toEqual(['G1', 'G6', 'G7']);
      expect((t.sin_escaneo as { guia: string; relacion: string; remision: string }[]).map((g) => [g.guia, g.relacion, g.remision])).toEqual([['G2', 'PPAL-164', 'PPAL-200']]);
      expect((t.quietas as { guia: string }[]).map((g) => g.guia)).toEqual(['G5']);
      expect(t.sync).toHaveProperty('remisiones_completas');
    });

    it('remisiones: para anular (rechazadas de cualquier fecha y pendientes de más de 2 días), en espera, revisar y oficina, y el cuadre', async () => {
      const t = await tab(lg);
      const anular = t.sueltas as { remision: string; situacion: string; guias_anuladas: string | null; detalles: unknown }[];
      expect(anular.map((r) => r.remision)).toEqual(['PPAL-202', 'PPAL-201', 'PPAL-203']);
      expect(anular.find((r) => r.remision === 'PPAL-201')).toMatchObject({ situacion: 'Guía anulada', guias_anuladas: 'G3' });
      expect(anular.find((r) => r.remision === 'PPAL-202')!.situacion).toBe('Nunca tuvo guía');
      expect((t.espera as { remision: string }[]).map((r) => r.remision)).toEqual(['PPAL-204']);
      const rev = t.revisar as { remision: string; situacion: string }[];
      expect(rev.map((r) => r.remision)).toEqual(['PPAL-205', 'PPAL-206']);
      expect(rev[0]!.situacion).toContain('relación de despacho PPAL-130');
      expect((t.oficina as { remision: string }[]).map((r) => r.remision)).toEqual(['PPAL-207']);
      expect(t.cuadre).toEqual({ total: 8, con_guia: 2, en_relacion: 1, anular: 3, espera: 1, revisar: 1, cuadra: true });
      // Con filtro de fechas: las rechazadas viejas quedan fuera del periodo, pero se avisa cuántas.
      const sem = await tab(lg, new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10));
      expect(Number(sem.n_sueltas)).toBe(1);
      expect(Number(sem.n_anular_fuera)).toBe(2);
    });

    it('duplicados: mismo teléfono o nombre + dirección estándar en 3 días, de cualquier dropshipper, con prioridad', async () => {
      const t = await tab(lg);
      const d = t.duplicados as { prioridad: string; tipo: string; guias: { guia: string; remision: string | null }[] }[];
      expect(d.map((x) => [x.prioridad, x.tipo, x.guias.map((g) => g.guia).join(',')])).toEqual([
        ['urgente', 'distintos_dropshippers', 'G6,G7'],
        ['media', 'productos_distintos', 'G8,G9'],
      ]);
    });

    it('decidir un duplicado: nota obligatoria, solo logística; la otra guía y su remisión pasan a anular; una tercera guía vuelve a alertar', async () => {
      const decidir = (u: string, nota: string) => como(u, () => db.query(
        `select public.logistica_decidir_duplicado('T_LOG2', array['902-1-6', '903-1-7'], 'duplicado', '902-1-6', $1)`, [nota]));
      await expect(decidir(cm, 'Confirmado con el dropshipper')).rejects.toThrow();
      await expect(decidir(lg, 'ok')).rejects.toThrow();
      await decidir(lg, 'Confirmado por WhatsApp con Drop C');
      const t = await tab(lg);
      expect((t.duplicados as unknown[]).length).toBe(1);
      expect((t.guias_por_anular as { guia: string; nota: string }[]).map((g) => [g.guia, g.nota])).toEqual([['G7', 'Confirmado por WhatsApp con Drop C']]);
      expect((t.sueltas as { remision: string; situacion: string }[]).find((r) => r.remision === 'PPAL-300')!.situacion).toBe('Duplicado confirmado');
      expect(t.duplicados_confirmados).toEqual([{ dropshipper: 'Drop C', n: 1 }]);
      expect((t.rezagadas as { guia: string }[]).map((g) => g.guia)).not.toContain('G7');
      expect((t.rezagadas as { guia: string }[]).map((g) => g.guia)).toContain('G6');
      for (const k of ['valor_rezagadas', 'valor_sin_escaneo', 'valor_quietas', 'valor_sueltas', 'valor_revisar']) expect(t).toHaveProperty(k);
      const inf = await como(cm, async () => (await db.query<{ i: Record<string, any> }>("select public.logistica_informe_duplicados('T_LOG2') as i")).rows[0]!.i);
      expect(inf.n_duplicados).toBe(1);
      expect(inf.por_dropshipper).toEqual([{ dropshipper: 'Drop C', duplicados: 1, ya_anuladas: 0, ventas_distintas: 0 }]);
      expect((inf.detalle as { guia: string; resultado: string; usuario: string }[]).map((x) => [x.guia, x.resultado, x.usuario])).toEqual([['G6', 'se despacha', 'Logi Dos'], ['G7', 'por anular', 'Logi Dos']]);
      const ayer = await como(lg, async () => (await db.query<{ i: Record<string, any> }>("select public.logistica_informe_duplicados('T_LOG2', '2020-01-01', '2020-01-02') as i")).rows[0]!.i);
      expect(ayer.n_duplicados).toBe(0);
      const quien = await db.query<{ usuario: string }>("select usuario from public.logistica_duplicados where cuenta = 'T_LOG2'");
      expect(quien.rows[0]!.usuario).toBe('Logi Dos');
      await db.exec(`insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, fecha_trans, est_guia_efficommerce, telefonos_destinatario, contenido, nombre_empresa_distribuidor, vigente)
        values ('T_LOG2', 904, 1, 10, 'G10', now() - interval '20 hours', 1, '3001234567', 'Blusa Sofi', 'Drop D', true)`);
      const t2 = await tab(lg);
      expect((t2.duplicados as { guias: { guia: string }[] }[])[0]!.guias.map((g) => g.guia)).toEqual(['G6', 'G7', 'G10']);
      expect((t2.duplicados as { antes: unknown[] }[])[0]!.antes).toHaveLength(1);
    });

    it('consultar una lista de guías: estado actual, anuladas, sin ceros a la izquierda y no encontradas; solo logística', async () => {
      const r = await como(lg, async () => (await db.query<{ r: Record<string, any> }>(
        "select public.logistica_consultar_guias('T_LOG2', array[' g1 ', 'G3', 'NOEXISTE', 'G1', '']) as r")).rows[0]!.r);
      expect(r.n_buscadas).toBe(3);
      expect(r.n_encontradas).toBe(2);
      const f = r.filas as { buscada: string; vigencia: string; est: string | null }[];
      expect(f.map((x) => [x.buscada, x.vigencia])).toEqual([['G1', 'Vigente'], ['G3', 'Anulada'], ['NOEXISTE', 'No encontrada']]);
      expect(f[0]!.est).toBe('PENDIENTE');
      const sin = await como(cm, async () => (await db.query<{ r: Record<string, any> }>("select public.logistica_consultar_guias('T_LOG2', array['G1']) as r")).rows[0]!.r);
      expect(sin.n_buscadas).toBe(0);
    });

    it('relectura: la relación de despacho de la guía se copia tal cual y un cambio de estado marca el último cambio', async () => {
      const fila = (rel: string | null) => JSON.stringify([{ empresa: '901', sucursal: '1', id: '1', fecha_trans: new Date().toISOString(), est_guia_efficommerce: '1', id_relacion_despacho: rel, prefijo_relacion_despacho: rel ? 'PPAL' : null }]);
      await db.query(`select public.effi_upsert_guias('T_LOG2', $1::jsonb)`, [fila('99')]);
      expect((await db.query<{ r: string }>("select id_relacion_despacho::text r from public.effi_guias where cuenta = 'T_LOG2' and id = 1")).rows[0]!.r).toBe('99');
      await db.query(`select public.effi_upsert_guias('T_LOG2', $1::jsonb)`, [fila(null)]);
      expect((await db.query<{ r: string | null }>("select id_relacion_despacho::text r from public.effi_guias where cuenta = 'T_LOG2' and id = 1")).rows[0]!.r).toBeNull();
      await db.exec("update public.effi_guias set est_guia_efficommerce = 4 where cuenta = 'T_LOG2' and id = 5");
      const u = await db.query<{ ok: boolean }>("select ultimo_cambio_estado > now() - interval '1 minute' as ok from public.effi_guias where cuenta = 'T_LOG2' and id = 5");
      expect(u.rows[0]!.ok).toBe(true);
    });
  });
});
