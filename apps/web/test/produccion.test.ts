import { describe, expect, it } from "vitest";
import { avanceVenta, leerMetasVenta, type Referencia } from "../src/lib/gerencia-calculos";
import { luzMeta } from "../src/lib/metas";
import { capacidadEn, cortesSugeridos, estadoCortes, estadoInsumos, leerInsumos, leerTalleres, leerTarifas, quincena, resumenTalleres, tarifaDe, type Corte } from "../src/lib/produccion";

// Cifras de prueba inventadas.
const corte = (x: Partial<Corte>): Corte => ({ id: 1, taller: "Taller 1", referencia: "Vestido Uno", unidades: 100, enviado: "2027-01-04", prometido: "2027-01-11", recibidas: null, rechazadas: null, recibido: null, nota: null, ...x });

describe("venta del mes contra la meta", () => {
  it("esperado a la fecha y avance", () => {
    const a = avanceVenta(300, 3100, "2027-01-10");
    expect(a.esperado).toBeCloseTo(1000);
    expect(a.avance).toBeCloseTo(0.3);
    expect(a.pctMeta).toBeCloseTo(300 / 3100);
    expect(avanceVenta(300, null, "2027-01-10").avance).toBeNull();
  });
  it("metas por mes en texto", () => {
    expect(leerMetasVenta("2026-12; 1.000.000\n01/2027; 2.500.000\n")).toEqual({ metas: { "2026-12": 1000000, "2027-01": 2500000 } });
    expect(leerMetasVenta("diciembre; 10").error).toMatch(/Línea 1/);
  });
});

describe("semáforo de dos estados (verde = rojo)", () => {
  it("menor es mejor: verde por debajo, rojo desde el valor", () => {
    const m = { verde: 8, rojo: 8 };
    expect(luzMeta(7.9, m, false)).toBe("verde");
    expect(luzMeta(8, m, false)).toBe("rojo");
  });
  it("mayor es mejor: verde desde el valor, rojo por debajo", () => {
    const m = { verde: 100, rojo: 100 };
    expect(luzMeta(100, m, true)).toBe("verde");
    expect(luzMeta(99, m, true)).toBe("rojo");
  });
  it("tres estados como antes", () => {
    const m = { verde: 200, rojo: 180 };
    expect([luzMeta(200, m, true), luzMeta(190, m, true), luzMeta(179, m, true)]).toEqual(["verde", "naranja", "rojo"]);
  });
});

describe("producción", () => {
  it("estado de los cortes: atrasados arriba", () => {
    const l = estadoCortes([
      corte({ id: 1, prometido: "2027-01-20" }),
      corte({ id: 2, prometido: "2027-01-10" }),
      corte({ id: 3, recibido: "2027-01-12", recibidas: 100, rechazadas: 2 }),
    ], "2027-01-14");
    expect(l.map((c) => [c.id, c.estado, c.atraso])).toEqual([[2, "atrasado", 4], [1, "en_taller", 0], [3, "recibido", 1]]);
    expect(l[2]!.dias_taller).toBe(8);
  });
  it("capacidad nueva desde su fecha", () => {
    const t = { nombre: "T", capacidad_semana: 50, capacidad_nueva: 150, capacidad_desde: "2027-01-01" };
    expect(capacidadEn(t, "2026-12-31")).toBe(50);
    expect(capacidadEn(t, "2027-01-01")).toBe(150);
  });
  it("tarifa por referencia sin tildes y por parte del nombre", () => {
    const t = [{ referencia: "Modelo Ñandú", tarifa: 10 }, { referencia: "Vestido Uno", tarifa: 20 }];
    expect(tarifaDe(t, "Vestido Modelo Nandu")).toBe(10);
    expect(tarifaDe(t, "vestido uno")).toBe(20);
    expect(tarifaDe(t, "Blusa")).toBeNull();
  });
  it("quincena de la cuenta de cobro", () => {
    expect(quincena("2027-02-20")).toEqual({ desde: "2027-02-16", hasta: "2027-02-28", pago: "2027-03-05" });
    expect(quincena("2027-01-03")).toEqual({ desde: "2027-01-01", hasta: "2027-01-15", pago: "2027-01-20" });
  });
  it("resumen por taller: carga, rechazo, costo, ciclo", () => {
    const r = resumenTalleres({
      talleres: [{ nombre: "Taller 1", capacidad_semana: 200, capacidad_nueva: null, capacidad_desde: null }],
      tarifas: [{ referencia: "Vestido Uno", tarifa: 10 }],
      insumos: [],
      cortes: [corte({ id: 1 }), corte({ id: 2, recibido: "2027-01-12", recibidas: 100, rechazadas: 4 })],
    }, "2027-01-14");
    expect(r[0]).toMatchObject({ nombre: "Taller 1", capacidad: 200, en_taller: 100, carga: 0.5, recibidas_mes: 100, rechazadas_mes: 4, rechazo: 0.04, ciclo: 8, costo_mes: 960, por_pagar: 960, recibidas_semana: 100 });
  });
  it("cortes sugeridos: venta diaria × ciclo − stock − en taller", () => {
    const refs: Referencia[] = [
      { clave: "vestidouno", nombre: "Vestido Uno", vendidas: 300, valor: 1, stock: 100, valor_stock: 1, cobertura: 10, variantes: [] },
      { clave: "blusa", nombre: "Blusa", vendidas: 30, valor: 1, stock: 300, valor_stock: 1, cobertura: 300, variantes: [] },
    ];
    const s = cortesSugeridos(refs, 30, [corte({ unidades: 20 })], 15, 15);
    expect(s).toEqual([{ clave: "vestidouno", nombre: "Vestido Uno", cobertura: 10, venta_diaria: 10, stock: 100, en_taller: 20, sugerido: 30 }]);
  });
  it("insumos contra el mínimo y lo requerido", () => {
    const [x] = estadoInsumos([{ insumo: "Botones", unidad: "und", minimo: 100, disponible: 80, por_prenda: 4 }], 30);
    expect(x).toMatchObject({ requerido: 120, bajoMinimo: true, noAlcanza: true });
  });
  it("formularios de texto", () => {
    expect(leerTalleres("Taller 1; 1.000\nTaller 2; 50; 150; 2027-01-01").filas).toEqual([
      { nombre: "Taller 1", capacidad_semana: 1000, capacidad_nueva: null, capacidad_desde: null },
      { nombre: "Taller 2", capacidad_semana: 50, capacidad_nueva: 150, capacidad_desde: "2027-01-01" },
    ]);
    expect(leerTalleres("Taller; 50; 150").error).toMatch(/fecha/);
    expect(leerTarifas("Vestido; 12.345").filas).toEqual([{ referencia: "Vestido", tarifa: 12345 }]);
    expect(leerInsumos("Tela; m; 1.000; 800; 1,5").filas).toEqual([{ insumo: "Tela", unidad: "m", minimo: 1000, disponible: 800, por_prenda: 1.5 }]);
  });
});
