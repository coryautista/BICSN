import { executeSelectableProcedure } from '../../../../db/firebird.js';
import { getPool, sql } from '../../../../db/mssql.js';
import type { Transaction } from 'mssql';
import { AfiliadoRegistrationError, AfiliadoValidationError } from '../../domain/errors.js';
import pino from 'pino';

const logger = pino({ name: 'afiliadoQuincena' });

export function validarQuincenaAplicacion(quincena: unknown, anio: unknown): void {
  if (!Number.isInteger(quincena) || Number(quincena) < 1 || Number(quincena) > 24
    || !Number.isInteger(anio) || Number(anio) < 2000 || Number(anio) > 2100) {
    throw new AfiliadoValidationError('No se pudo determinar una quincena de aplicación válida.', {
      field: 'periodo', reason: 'quincena_no_determinable'
    });
  }
}

export async function getQuincenaAplicacion(
  org0: string,
  org1?: string | null,
  org2?: string | null,
  org3?: string | null,
  userId?: number,
  executor?: Transaction
): Promise<{ quincena: number; anio: number }> {
  const p = executor ?? await getPool();

  const whereConditions = ['Org0 = @Org0'];
  const request = p.request().input('Org0', sql.Char(2), org0);

  let orgNivel = 0;
  if (org1) {
    whereConditions.push('Org1 = @Org1');
    request.input('Org1', sql.Char(2), org1);
    orgNivel = 1;
  }
  if (org2) {
    whereConditions.push('Org2 = @Org2');
    request.input('Org2', sql.Char(2), org2);
    orgNivel = 2;
  }
  if (org3) {
    whereConditions.push('Org3 = @Org3');
    request.input('Org3', sql.Char(2), org3);
    orgNivel = 3;
  }

  const result = await request.query(`
    SELECT TOP 1 Quincena, Anio, Accion
    FROM afec.BitacoraAfectacionOrg
    WHERE ${whereConditions.join(' AND ')}
    ORDER BY Anio DESC, Quincena DESC, CreatedAt DESC
  `);

  let quincena: number;
  let anio: number;
  let needsRegistration = false;

  if (result.recordset.length === 0) {
    try {
      if (!org0 || !org1) {
        throw new Error('org0 y org1 son requeridos para consultar Firebird');
      }

      logger.info({ org0, org1, org2, org3 }, 'Consultando quincena en Firebird');

      const firebirdRows = await executeSelectableProcedure('AP_G_APLICADO_TIPO', [org0, org1, '01', '01'], {
        alias: 'p',
        columns: ['p.QUINCENA', 'p.FECHA'],
        scope: { org0, org1 }
      });

      if (!firebirdRows || firebirdRows.length === 0) {
        throw new Error('AP_G_APLICADO_TIPO no retornó resultados');
      }

      const firebirdResult = {
        QUINCENA: firebirdRows[0].QUINCENA,
        FECHA: firebirdRows[0].FECHA
      };

      const quincenaStr = String(firebirdResult.QUINCENA).padStart(4, '0');
      if (!/^\d{4}$/.test(quincenaStr)) throw new Error('QUINCENA_FIREBIRD_INVALIDA');
      const quincenaParsed = parseInt(quincenaStr.substring(0, 2));
      const anioSuffix = parseInt(quincenaStr.substring(2, 4));
      const anioFromQuincena = 2000 + anioSuffix;

      let anioFromFecha: number | null = null;
      if (firebirdResult.FECHA) {
        const fechaParts = firebirdResult.FECHA.split('.');
        if (fechaParts.length === 3) {
          const anioFecha = parseInt(fechaParts[2]);
          if (!isNaN(anioFecha) && anioFecha >= 2000 && anioFecha <= 2100) {
            anioFromFecha = anioFecha;
          }
        }
      }

      if (quincenaParsed >= 1 && quincenaParsed <= 24 && anioFromQuincena >= 2000 && anioFromQuincena <= 2100) {
        quincena = quincenaParsed;
        anio = anioFromFecha && anioFromFecha >= 2000 && anioFromFecha <= 2100 ? anioFromFecha : anioFromQuincena;
        needsRegistration = true;
        logger.info({ quincena, anio }, 'Quincena obtenida de Firebird');
      } else {
        throw new Error(`Valores parseados inválidos: quincena=${quincenaParsed}, año=${anioFromQuincena}`);
      }
    } catch (error: any) {
      logger.error({ err: error, org0, org1 }, 'No se pudo determinar la quincena del alta');
      throw new AfiliadoValidationError('No se pudo determinar la quincena de aplicación.', {
        field: 'periodo', reason: 'quincena_no_determinable'
      });
    }
  } else {
    const lastRecord = result.recordset[0];
    const lastQuincena = lastRecord.Quincena;
    const lastAnio = lastRecord.Anio;
    const accion = lastRecord.Accion;

    if (accion === 'Completa') {
      quincena = lastQuincena === 24 ? 1 : lastQuincena + 1;
      anio = lastQuincena === 24 ? lastAnio + 1 : lastAnio;
      needsRegistration = true;
      logger.info({ quincena, anio }, 'Quincena siguiente a Completa');
    } else {
      quincena = lastQuincena;
      anio = lastAnio;
      logger.info({ quincena, anio, accion }, 'Usando quincena existente');
    }
  }

  validarQuincenaAplicacion(quincena, anio);
  if (needsRegistration) {
    try {
      const checkDuplicateRequest = p.request()
        .input('Org0', sql.Char(2), org0)
        .input('Org1', sql.Char(2), org1 || null);

      const duplicateCheck = await checkDuplicateRequest.query(`
        SELECT TOP 1 Quincena, Anio, Accion, CreatedAt
        FROM afec.BitacoraAfectacionOrg
        WHERE Org0 = @Org0
          AND Org1 = @Org1
          AND Accion = 'Aplicar'
          AND Entidad = 'AFILIADOS'
        ORDER BY CreatedAt DESC
      `);

      if (duplicateCheck.recordset.length > 0) {
        const existingRecord = duplicateCheck.recordset[0];
        logger.info({ org0, org1 }, 'Usando registro Aplicar existente');
        quincena = existingRecord.Quincena;
        anio = existingRecord.Anio;
      } else {
        const registerRequest = p.request()
          .input('Entidad', sql.NVarChar(128), 'AFILIADOS')
          .input('Anio', sql.SmallInt, anio)
          .input('Quincena', sql.TinyInt, quincena)
          .input('OrgNivel', sql.TinyInt, orgNivel)
          .input('Org0', sql.Char(2), org0)
          .input('Org1', sql.Char(2), org1 || null)
          .input('Org2', sql.Char(2), org2 || null)
          .input('Org3', sql.Char(2), org3 || null)
          .input('Accion', sql.VarChar(20), 'Aplicar')
          .input('Resultado', sql.VarChar(10), 'OK')
          .input('Mensaje', sql.NVarChar(4000), `Quincena ${quincena}/${anio} creada automáticamente para afiliación`)
          .input('Usuario', sql.NVarChar(100), userId ? `Usuario_${userId}` : 'Sistema')
          .input('AppName', sql.NVarChar(100), 'BICSN_Afiliados')
          .input('Ip', sql.NVarChar(64), 'localhost');

        await registerRequest.execute('afec.usp_RegistrarAfectacionOrg');
        logger.info({ quincena, anio, org0, org1 }, 'Quincena registrada');
      }
    } catch (error: any) {
      logger.error({ err: error, org0, org1 }, 'Error al registrar quincena en afectación');
      throw new AfiliadoRegistrationError('No se pudo registrar la quincena de afectación del alta');
    }
  }

  validarQuincenaAplicacion(quincena, anio);
  return { quincena, anio };
}
