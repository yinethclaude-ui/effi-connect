-- Gerencia por fechas: además de los periodos fijos (hoy, ayer, 7 días, mes, mes anterior) que la función proveeduria
-- guarda cada 30 min, la gerente puede pedir un rango personalizado. La web le pide a proveeduria (con la sesión de la
-- persona) que traiga de Effi ventas, compras y clientes de ese rango y los guarda aquí con periodo 'rango'
-- (uno por cuenta: el último que se pidió).
alter table public.prov_indicadores drop constraint if exists prov_indicadores_periodo_check;
alter table public.prov_indicadores add constraint prov_indicadores_periodo_check
  check (periodo in ('hoy', 'ayer', '7d', 'mes', 'mes_ant', 'rango'));

-- Bloques del rango pedido (solo si es exactamente ese rango) más las fotos de hoy (inventario, cartera, tesorería,
-- alertas, nómina), que no dependen de las fechas.
create or replace function public.tablero_indicadores_rango(p_cuenta text, p_desde date, p_hasta date) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(i.bloque, i.datos || jsonb_build_object('_desde', i.desde, '_hasta', i.hasta, '_actualizado', i.actualizado_en)), '{}'::jsonb)
  from public.prov_indicadores i
  where i.cuenta = p_cuenta
    and p_cuenta = any (public.app_cuentas_visibles_en(array['tablero_comercial', 'tablero_gerencia']::text[]))
    and ((i.periodo = 'rango' and i.desde = p_desde and i.hasta = p_hasta)
      or (i.bloque in ('inventario', 'cartera', 'tesoreria', 'alertas', 'nomina') and i.periodo = 'mes'));
$$;
revoke all on function public.tablero_indicadores_rango(text, date, date) from public, anon;
grant execute on function public.tablero_indicadores_rango(text, date, date) to authenticated;
