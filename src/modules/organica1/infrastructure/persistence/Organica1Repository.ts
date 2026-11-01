import { executeSerializedQuery, executeSafeQuery, decodeFirebirdObject } from '../../../../db/firebird.js';
import { IOrganica1Repository, Organica1FirebirdScope } from '../../domain/repositories/IOrganica1Repository.js';
import { Organica1, CreateOrganica1Data, UpdateOrganica1Data } from '../../domain/entities/Organica1.js';
import { DynamicQuery } from '../../organica1.schemas.js';
import { decodeOrganicaDescription } from '../../../../utils/organicaDescription.js';

export class Organica1Repository implements IOrganica1Repository {
  async findById(claveOrganica0: string, claveOrganica1: string, scope: Organica1FirebirdScope): Promise<Organica1 | undefined> {
    return executeSerializedQuery((db) => {
      return new Promise<Organica1 | undefined>((resolve, reject) => {
        db.query(
        'SELECT CLAVE_ORGANICA_0, CLAVE_ORGANICA_1, CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION, TITULAR, RFC, IMSS, INFONAVIT, BANCO_SAR, CUENTA_SAR, TIPO_EMPRESA_SAR, PCP, PH, FV, FG, DI, FECHA_REGISTRO_1, FECHA_FIN_1, USUARIO, ESTATUS, SAR FROM ORGANICA_1 WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?',
        [claveOrganica0, claveOrganica1],
        (err: any, result: any) => {
          if (err) {
            reject(err);
            return;
          }
          if (!result || result.length === 0) {
            resolve(undefined);
            return;
          }
          // Decodificar resultado de Firebird antes de mapear
          const decodedRow = decodeFirebirdObject(result[0]);
          resolve({
            claveOrganica0: decodedRow.CLAVE_ORGANICA_0,
            claveOrganica1: decodedRow.CLAVE_ORGANICA_1,
            descripcion: decodeOrganicaDescription('ORGANICA_1', decodedRow),
            titular: decodedRow.TITULAR,
            rfc: decodedRow.RFC,
            imss: decodedRow.IMSS,
            infonavit: decodedRow.INFONAVIT,
            bancoSar: decodedRow.BANCO_SAR,
            cuentaSar: decodedRow.CUENTA_SAR,
            tipoEmpresaSar: decodedRow.TIPO_EMPRESA_SAR,
            pcp: decodedRow.PCP,
            ph: decodedRow.PH,
            fv: decodedRow.FV,
            fg: decodedRow.FG,
            di: decodedRow.DI,
            fechaRegistro1: new Date(decodedRow.FECHA_REGISTRO_1),
            fechaFin1: decodedRow.FECHA_FIN_1 ? new Date(decodedRow.FECHA_FIN_1) : undefined,
            usuario: decodedRow.USUARIO,
            estatus: decodedRow.ESTATUS,
            sar: decodedRow.SAR
          });
        }
      );
      });
    }, scope);
  }

  async findAll(scope: Organica1FirebirdScope): Promise<Organica1[]> {
    return executeSerializedQuery((db) => {
      return new Promise<Organica1[]>((resolve, reject) => {
        db.query(
        'SELECT CLAVE_ORGANICA_0, CLAVE_ORGANICA_1, CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION, TITULAR, RFC, IMSS, INFONAVIT, BANCO_SAR, CUENTA_SAR, TIPO_EMPRESA_SAR, PCP, PH, FV, FG, DI, FECHA_REGISTRO_1, FECHA_FIN_1, USUARIO, ESTATUS, SAR FROM ORGANICA_1 ORDER BY CLAVE_ORGANICA_0, CLAVE_ORGANICA_1',
        [],
        (err: any, result: any) => {
          if (err) {
            reject(err);
            return;
          }
          // Decodificar resultados de Firebird antes de mapear
          const decodedResult = result.map((row: any) => decodeFirebirdObject(row));
          const records = decodedResult.map((row: any) => ({
            claveOrganica0: row.CLAVE_ORGANICA_0,
            claveOrganica1: row.CLAVE_ORGANICA_1,
            descripcion: decodeOrganicaDescription('ORGANICA_1', row),
            titular: row.TITULAR,
            rfc: row.RFC,
            imss: row.IMSS,
            infonavit: row.INFONAVIT,
            bancoSar: row.BANCO_SAR,
            cuentaSar: row.CUENTA_SAR,
            tipoEmpresaSar: row.TIPO_EMPRESA_SAR,
            pcp: row.PCP,
            ph: row.PH,
            fv: row.FV,
            fg: row.FG,
            di: row.DI,
            fechaRegistro1: new Date(row.FECHA_REGISTRO_1),
            fechaFin1: row.FECHA_FIN_1 ? new Date(row.FECHA_FIN_1) : undefined,
            usuario: row.USUARIO,
            estatus: row.ESTATUS,
            sar: row.SAR
          }));
          resolve(records);
        }
      );
      });
    }, scope);
  }

  async findByClaveOrganica0(claveOrganica0: string, scope: Organica1FirebirdScope): Promise<Organica1[]> {
    return executeSerializedQuery((db) => {
      return new Promise<Organica1[]>((resolve, reject) => {
        db.query(
        'SELECT CLAVE_ORGANICA_0, CLAVE_ORGANICA_1, CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION, TITULAR, RFC, IMSS, INFONAVIT, BANCO_SAR, CUENTA_SAR, TIPO_EMPRESA_SAR, PCP, PH, FV, FG, DI, FECHA_REGISTRO_1, FECHA_FIN_1, USUARIO, ESTATUS, SAR FROM ORGANICA_1 WHERE CLAVE_ORGANICA_0 = ? ORDER BY CLAVE_ORGANICA_1',
        [claveOrganica0],
        (err: any, result: any) => {
          if (err) {
            reject(err);
            return;
          }
          // Decodificar resultados de Firebird antes de mapear
          const decodedResult = result.map((row: any) => decodeFirebirdObject(row));
          const records = decodedResult.map((row: any) => ({
            claveOrganica0: row.CLAVE_ORGANICA_0,
            claveOrganica1: row.CLAVE_ORGANICA_1,
            descripcion: decodeOrganicaDescription('ORGANICA_1', row),
            titular: row.TITULAR,
            rfc: row.RFC,
            imss: row.IMSS,
            infonavit: row.INFONAVIT,
            bancoSar: row.BANCO_SAR,
            cuentaSar: row.CUENTA_SAR,
            tipoEmpresaSar: row.TIPO_EMPRESA_SAR,
            pcp: row.PCP,
            ph: row.PH,
            fv: row.FV,
            fg: row.FG,
            di: row.DI,
            fechaRegistro1: new Date(row.FECHA_REGISTRO_1),
            fechaFin1: row.FECHA_FIN_1 ? new Date(row.FECHA_FIN_1) : undefined,
            usuario: row.USUARIO,
            estatus: row.ESTATUS,
            sar: row.SAR
          }));
          resolve(records);
        }
      );
      });
    }, scope);
  }

  async create(data: CreateOrganica1Data, scope: Organica1FirebirdScope): Promise<Organica1> {
    const fechaRegistro1 = new Date();

    return executeSerializedQuery((db) => {
      return new Promise<Organica1>((resolve, reject) => {
      db.query(
        'INSERT INTO ORGANICA_1 (CLAVE_ORGANICA_0, CLAVE_ORGANICA_1, DESCRIPCION, TITULAR, RFC, IMSS, INFONAVIT, BANCO_SAR, CUENTA_SAR, TIPO_EMPRESA_SAR, PCP, PH, FV, FG, DI, FECHA_REGISTRO_1, FECHA_FIN_1, USUARIO, ESTATUS, SAR) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          data.claveOrganica0,
          data.claveOrganica1,
          data.descripcion || null,
          data.titular || null,
          data.rfc || null,
          data.imss || null,
          data.infonavit || null,
          data.bancoSar || null,
          data.cuentaSar || null,
          data.tipoEmpresaSar || null,
          data.pcp || null,
          data.ph || null,
          data.fv || null,
          data.fg || null,
          data.di || null,
          fechaRegistro1,
          data.fechaFin1 || null,
          data.usuario || null,
          data.estatus,
          data.sar || null
        ],
        (err: any) => {
          if (err) {
            reject(err);
            return;
          }
          resolve({
            claveOrganica0: data.claveOrganica0,
            claveOrganica1: data.claveOrganica1,
            descripcion: data.descripcion,
            titular: data.titular,
            rfc: data.rfc,
            imss: data.imss,
            infonavit: data.infonavit,
            bancoSar: data.bancoSar,
            cuentaSar: data.cuentaSar,
            tipoEmpresaSar: data.tipoEmpresaSar,
            pcp: data.pcp,
            ph: data.ph,
            fv: data.fv,
            fg: data.fg,
            di: data.di,
            fechaRegistro1,
            fechaFin1: data.fechaFin1,
            usuario: data.usuario,
            estatus: data.estatus,
            sar: data.sar
          });
        }
      );
      });
    }, scope);
  }

  async update(claveOrganica0: string, claveOrganica1: string, data: UpdateOrganica1Data, scope: Organica1FirebirdScope): Promise<Organica1> {

    // Build dynamic update query
    const updates: string[] = [];
    const params: any[] = [];

    if (data.descripcion !== undefined) {
      updates.push('DESCRIPCION = ?');
      params.push(data.descripcion);
    }
    if (data.titular !== undefined) {
      updates.push('TITULAR = ?');
      params.push(data.titular);
    }
    if (data.rfc !== undefined) {
      updates.push('RFC = ?');
      params.push(data.rfc);
    }
    if (data.imss !== undefined) {
      updates.push('IMSS = ?');
      params.push(data.imss);
    }
    if (data.infonavit !== undefined) {
      updates.push('INFONAVIT = ?');
      params.push(data.infonavit);
    }
    if (data.bancoSar !== undefined) {
      updates.push('BANCO_SAR = ?');
      params.push(data.bancoSar);
    }
    if (data.cuentaSar !== undefined) {
      updates.push('CUENTA_SAR = ?');
      params.push(data.cuentaSar);
    }
    if (data.tipoEmpresaSar !== undefined) {
      updates.push('TIPO_EMPRESA_SAR = ?');
      params.push(data.tipoEmpresaSar);
    }
    if (data.pcp !== undefined) {
      updates.push('PCP = ?');
      params.push(data.pcp);
    }
    if (data.ph !== undefined) {
      updates.push('PH = ?');
      params.push(data.ph);
    }
    if (data.fv !== undefined) {
      updates.push('FV = ?');
      params.push(data.fv);
    }
    if (data.fg !== undefined) {
      updates.push('FG = ?');
      params.push(data.fg);
    }
    if (data.di !== undefined) {
      updates.push('DI = ?');
      params.push(data.di);
    }
    if (data.fechaFin1 !== undefined) {
      updates.push('FECHA_FIN_1 = ?');
      params.push(data.fechaFin1);
    }
    if (data.usuario !== undefined) {
      updates.push('USUARIO = ?');
      params.push(data.usuario);
    }
    if (data.estatus !== undefined) {
      updates.push('ESTATUS = ?');
      params.push(data.estatus);
    }
    if (data.sar !== undefined) {
      updates.push('SAR = ?');
      params.push(data.sar);
    }

    if (updates.length === 0) {
      // No updates, just return current record
      const existing = await this.findById(claveOrganica0, claveOrganica1, scope);
      if (!existing) {
        throw new Error('ORGANICA1_NOT_FOUND');
      }
      return existing;
    }

    params.push(claveOrganica0, claveOrganica1);

    return executeSerializedQuery((db) => {
      return new Promise<Organica1>((resolve, reject) => {
      db.query(
        `UPDATE ORGANICA_1 SET ${updates.join(', ')} WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?`,
        params,
        async (err: any) => {
          if (err) {
            reject(err);
            return;
          }
          // Return updated record
          try {
            const updated = await this.findById(claveOrganica0, claveOrganica1, scope);
            if (!updated) {
              reject(new Error('ORGANICA1_NOT_FOUND'));
              return;
            }
            resolve(updated);
          } catch (error) {
            reject(error);
          }
        }
      );
      });
    }, scope);
  }

  async delete(claveOrganica0: string, claveOrganica1: string, scope: Organica1FirebirdScope): Promise<boolean> {
    return executeSerializedQuery((db) => {
      return new Promise<boolean>((resolve, reject) => {
      db.query(
        'DELETE FROM ORGANICA_1 WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?',
        [claveOrganica0, claveOrganica1],
        (err: any, result: any) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(result > 0);
        }
      );
      });
    }, scope);
  }

  async isInUse(claveOrganica0: string, claveOrganica1: string, scope: Organica1FirebirdScope): Promise<boolean> {
    return executeSerializedQuery((db) => {
      return new Promise<boolean>((resolve, reject) => {
        // Verificar si hay registros dependientes en ORGANICA_2
        db.query(
        'SELECT COUNT(*) as count FROM ORGANICA_2 WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?',
        [claveOrganica0, claveOrganica1],
        (err: any, result: any) => {
          if (err) {
            reject(err);
            return;
          }
          // Decodificar resultado de Firebird antes de leer valores
          const decodedRow = result[0] ? decodeFirebirdObject(result[0]) : null;
          const count = decodedRow?.COUNT || decodedRow?.count || 0;
          resolve(count > 0);
        }
      );
      });
    }, scope);
  }

  async dynamicQuery(query: DynamicQuery, scope: Organica1FirebirdScope): Promise<Organica1[]> {
    let sql = 'SELECT CLAVE_ORGANICA_0, CLAVE_ORGANICA_1, CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION, TITULAR, RFC, IMSS, INFONAVIT, BANCO_SAR, CUENTA_SAR, TIPO_EMPRESA_SAR, PCP, PH, FV, FG, DI, FECHA_REGISTRO_1, FECHA_FIN_1, USUARIO, ESTATUS, SAR FROM ORGANICA_1';
    const params: any[] = [];
    const conditions: string[] = [];

    if (query.filters) {
      for (const [key, value] of Object.entries(query.filters)) {
        if (value !== undefined && value !== null) {
          const columnName = key.toUpperCase();
          conditions.push(`${columnName} = ?`);
          params.push(value);
        }
      }
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }

    const allowedColumns = ['CLAVE_ORGANICA_0', 'CLAVE_ORGANICA_1', 'DESCRIPCION', 'TITULAR', 'RFC', 'IMSS', 'INFONAVIT', 'BANCO_SAR', 'CUENTA_SAR', 'TIPO_EMPRESA_SAR', 'PCP', 'PH', 'FV', 'FG', 'DI', 'FECHA_REGISTRO_1', 'FECHA_FIN_1', 'USUARIO', 'ESTATUS', 'SAR'];
    if (query.sortBy) {
      const sortColumn = query.sortBy.toUpperCase();
      if (allowedColumns.includes(sortColumn)) {
        const sortOrder = (query.sortOrder || 'ASC').toUpperCase();
        sql += ` ORDER BY ${sortColumn} ${sortOrder === 'DESC' ? 'DESC' : 'ASC'}`;
      } else {
        sql += ' ORDER BY CLAVE_ORGANICA_0, CLAVE_ORGANICA_1';
      }
    } else {
      sql += ' ORDER BY CLAVE_ORGANICA_0, CLAVE_ORGANICA_1';
    }

    if (query.limit) {
      sql += ' ROWS ?';
      params.push(query.limit);
      if (query.offset) {
        sql += ' TO ?';
        params.push(query.offset + query.limit);
      }
    } else if (query.offset) {
      sql += ' ROWS ? TO ?';
      params.push(query.offset + 1);
      params.push(query.offset + 1000);
    }

    const result = await executeSafeQuery(sql, params, undefined, scope);
    const decodedResult = result.map((row: any) => decodeFirebirdObject(row));

    return decodedResult.map((row: any) => ({
      claveOrganica0: row.CLAVE_ORGANICA_0,
      claveOrganica1: row.CLAVE_ORGANICA_1,
      descripcion: decodeOrganicaDescription('ORGANICA_1', row),
      titular: row.TITULAR,
      rfc: row.RFC,
      imss: row.IMSS,
      infonavit: row.INFONAVIT,
      bancoSar: row.BANCO_SAR,
      cuentaSar: row.CUENTA_SAR,
      tipoEmpresaSar: row.TIPO_EMPRESA_SAR,
      pcp: row.PCP,
      ph: row.PH,
      fv: row.FV,
      fg: row.FG,
      di: row.DI,
      fechaRegistro1: new Date(row.FECHA_REGISTRO_1),
      fechaFin1: row.FECHA_FIN_1 ? new Date(row.FECHA_FIN_1) : undefined,
      usuario: row.USUARIO,
      estatus: row.ESTATUS,
      sar: row.SAR
    }));
  }
}
