import assert from 'node:assert/strict';
import {
  esConflictoPkMovimiento,
  reintentarUnaVezPkMovimiento,
} from '../src/modules/afiliado/application/utils/movimientoPkRetry.js';

function errorPk(number = 2627, mensaje = "Violation of PRIMARY KEY constraint 'PK_Movimiento'. The duplicate key value is (70).") {
  return Object.assign(new Error(mensaje), { number });
}

async function run() {
  // 1) Camino feliz: un solo intento, sin reintento.
  {
    let llamadas = 0;
    let reintentos = 0;
    const resultado = await reintentarUnaVezPkMovimiento(
      async () => { llamadas += 1; return { recordset: [{ id: 71 }] }; },
      () => { reintentos += 1; },
    );
    assert.equal(resultado.recordset[0].id, 71);
    assert.equal(llamadas, 1, 'no debe reintentar si no hay error');
    assert.equal(reintentos, 0);
  }

  // 2) 2627 PK_Movimiento -> reintenta una vez y tiene exito.
  {
    let llamadas = 0;
    let reintentos = 0;
    const resultado = await reintentarUnaVezPkMovimiento(
      async () => {
        llamadas += 1;
        if (llamadas === 1) throw errorPk(2627);
        return { recordset: [{ id: 71 }] };
      },
      (error) => { reintentos += 1; assert.ok(esConflictoPkMovimiento(error)); },
    );
    assert.equal(resultado.recordset[0].id, 71);
    assert.equal(llamadas, 2);
    assert.equal(reintentos, 1);
  }

  // 3) 2601 (indice unico) PK_Movimiento tambien reintenta.
  {
    let llamadas = 0;
    await reintentarUnaVezPkMovimiento(async () => {
      llamadas += 1;
      if (llamadas === 1) throw errorPk(2601);
      return { recordset: [{ id: 72 }] };
    });
    assert.equal(llamadas, 2);
  }

  // 4) Dos fallos -> propaga el segundo error sin mas reintentos.
  {
    let llamadas = 0;
    await assert.rejects(
      reintentarUnaVezPkMovimiento(async () => {
        llamadas += 1;
        throw errorPk(2627);
      }),
      (error: unknown) => esConflictoPkMovimiento(error),
    );
    assert.equal(llamadas, 2, 'solo un reintento');
  }

  // 5) Otro error (constraint distinto) no se reintenta.
  {
    let llamadas = 0;
    await assert.rejects(
      reintentarUnaVezPkMovimiento(async () => {
        llamadas += 1;
        throw errorPk(2627, "Violation of PRIMARY KEY constraint 'PK_Otro'.");
      }),
      /PK_Otro/,
    );
    assert.equal(llamadas, 1);
  }

  // 6) Error envuelto por mssql (originalError.info).
  {
    let llamadas = 0;
    const envuelto = Object.assign(new Error('Request failed'), {
      originalError: { info: { number: 2627, message: "Violation of PRIMARY KEY constraint 'PK_Movimiento'." } },
    });
    assert.ok(esConflictoPkMovimiento(envuelto));
    await reintentarUnaVezPkMovimiento(async () => {
      llamadas += 1;
      if (llamadas === 1) throw envuelto;
      return { recordset: [{ id: 73 }] };
    });
    assert.equal(llamadas, 2);
  }

  console.log('AFILIADO_MOVIMIENTO_PK_RETRY_OK');
}

run().catch((error) => {
  console.error('AFILIADO_MOVIMIENTO_PK_RETRY_FAIL');
  console.error(error);
  process.exit(1);
});