import { describe, expect, it } from "vitest";
import { agruparReferencias, cajaProyectada, festivosColombia, hayNoHabil, horasHabiles, pagosProgramados, referenciaDe } from "../src/lib/gerencia-calculos";

describe("festivos de Colombia", () => {
  it("2026: fijos, trasladados al lunes y los de Semana Santa", () => {
    expect([...festivosColombia(2026)].sort()).toEqual([
      "2026-01-01", "2026-01-12", "2026-03-23", "2026-04-02", "2026-04-03", "2026-05-01", "2026-05-18", "2026-06-08", "2026-06-15",
      "2026-06-29", "2026-07-20", "2026-08-07", "2026-08-17", "2026-10-12", "2026-11-02", "2026-11-16", "2026-12-08", "2026-12-25",
    ]);
  });
});

describe("horas hábiles", () => {
  it("no cuenta sábado ni domingo", () => {
    // Viernes 18 dic 2026 15:00 → lunes 21 dic 15:00 (hora de Bogotá) = 24 horas hábiles.
    expect(horasHabiles("2026-12-18T20:00:00Z", "2026-12-21T20:00:00Z")).toBeCloseTo(24);
    expect(hayNoHabil("2026-12-18T20:00:00Z", "2026-12-21T20:00:00Z")).toBe(true);
    expect(hayNoHabil("2026-12-15T20:00:00Z", "2026-12-16T20:00:00Z")).toBe(false);
  });
  it("no cuenta festivos", () => {
    // Lunes 7 dic 15:00 → miércoles 9 dic 15:00, con el 8 festivo = 24 horas.
    expect(horasHabiles("2026-12-07T20:00:00Z", "2026-12-09T20:00:00Z")).toBeCloseTo(24);
  });
});

describe("pagos programados", () => {
  const g = [{ concepto: "Nómina", monto: 1000, dias: [15, 30] }, { concepto: "Talleres", monto: 400, dias: [5, 20] }, { concepto: "Sin fecha", monto: 9, dias: [] }];
  it("reparte cada gasto entre sus días y suma los que caen en el plazo", () => {
    const p = pagosProgramados(g, "2026-12-19", 7);
    expect(p.detalle).toEqual([{ concepto: "Talleres", fecha: "2026-12-20", valor: 200 }]);
    expect(pagosProgramados(g, "2026-12-19", 30).total).toBe(500 + 200 + 200 + 500);
  });
  it("el día 30 se paga el último día de febrero", () => {
    expect(pagosProgramados(g, "2027-02-27", 1).detalle).toEqual([{ concepto: "Nómina", fecha: "2027-02-28", valor: 500 }]);
  });
});

describe("referencias", () => {
  it("separa la referencia de la talla y el color", () => {
    expect(referenciaDe("Vestido Dianne Talla  L BLANCO")).toMatchObject({ nombre: "Vestido Dianne", variante: "L Blanco" });
    expect(referenciaDe("C. ORION Talla L SALMON").clave).toBe(referenciaDe("C.ORION Talla 2XL BEIGE").clave);
    expect(referenciaDe("Vestido Dama Aura Chic Talla XL").clave).toBe(referenciaDe("VESTIDO AURA CHIC TALLA L CAQUI").clave);
    expect(referenciaDe("Gorra")).toMatchObject({ nombre: "Gorra", variante: "" });
  });
  it("agrupa y calcula la cobertura", () => {
    const r = agruparReferencias([
      { nombre: "Vestido Dianne Talla L Rojo", cantidad: 60, valor_vendido: 600, stock_actual: 10 },
      { nombre: "Vestido Dianne Talla M Rojo", cantidad: 30, valor_vendido: 300, stock_actual: 20 },
      { nombre: "Blusa Sofi Talla S", cantidad: 0, valor_vendido: 0, stock_actual: 5 },
    ], 30);
    expect(r[0]).toMatchObject({ nombre: "Vestido Dianne", vendidas: 90, stock: 30, cobertura: 10 });
    expect(r[0]!.variantes.map((v) => v.variante)).toEqual(["L Rojo", "M Rojo"]);
    expect(r[1]!.cobertura).toBeNull();
  });
});

describe("caja proyectada", () => {
  it("suma entradas, resta salidas y dice qué falta", () => {
    const base = { saldo: 1000, recaudoEffi: 500, enCamino: 1000, efectividad: 0.8, cobros: 100, pagosProveedores: 300, pagosProgramados: 400, hayGastosFijos: false };
    expect(cajaProyectada({ ...base, dias: 7 })).toMatchObject({ final: 900, falta: ["gastos fijos con sus días de pago"] });
    expect(cajaProyectada({ ...base, dias: 30, hayGastosFijos: true }).final).toBe(1700);
  });
});

describe("gastos fijos escritos a mano", () => {
  it("lee concepto; monto; días", async () => {
    const { leerGastosFijos } = await import("../src/lib/gerencia-calculos");
    expect(leerGastosFijos("Arriendo; 1.234.000; 5\n\nNómina; $9.876.000; 15, 30\nAseo; 111000")).toEqual({ gastos: [
      { concepto: "Arriendo", monto: 1234000, dias: [5] }, { concepto: "Nómina", monto: 9876000, dias: [15, 30] }, { concepto: "Aseo", monto: 111000, dias: [] }] });
    expect(leerGastosFijos("Arriendo; mucho").error).toMatch(/Línea 1/);
    expect(leerGastosFijos("A; 1; 40").error).toMatch(/1 a 31/);
  });
});
