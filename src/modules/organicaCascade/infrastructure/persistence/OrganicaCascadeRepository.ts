import { IOrganicaCascadeRepository, OrganicaCascadeFirebirdScope } from '../../domain/repositories/IOrganicaCascadeRepository.js';
import { OrganicaChild } from '../../domain/entities/OrganicaChild.js';
import { executeSerializedQuery, decodeFirebirdObject } from '../../../../db/firebird.js';
import { decodeOrganicaDescription } from '../../../../utils/organicaDescription.js';

export class OrganicaCascadeRepository implements IOrganicaCascadeRepository {
  async findOrganica1ByOrganica0(claveOrganica0: string, scope: OrganicaCascadeFirebirdScope): Promise<OrganicaChild[]> {
    return executeSerializedQuery((db) => {
      return new Promise<OrganicaChild[]>((resolve, reject) => {
      db.query(
        `SELECT 
          CLAVE_ORGANICA_0, 
          CLAVE_ORGANICA_1, 
          CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION,
          TITULAR,
          ESTATUS
        FROM ORGANICA_1 
        WHERE CLAVE_ORGANICA_0 = ?
        ORDER BY CLAVE_ORGANICA_1`,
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
            estatus: row.ESTATUS
          }));
          resolve(records);
        }
      );
      });
    }, scope);
  }

  async findOrganica2ByOrganica1(claveOrganica0: string, claveOrganica1: string, scope: OrganicaCascadeFirebirdScope): Promise<OrganicaChild[]> {
    return executeSerializedQuery((db) => {
      return new Promise<OrganicaChild[]>((resolve, reject) => {
      db.query(
        `SELECT 
          CLAVE_ORGANICA_0, 
          CLAVE_ORGANICA_1, 
          CLAVE_ORGANICA_2,
          CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION,
          TITULAR,
          ESTATUS
        FROM ORGANICA_2 
        WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ?
        ORDER BY CLAVE_ORGANICA_2`,
        [claveOrganica0, claveOrganica1],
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
            claveOrganica2: row.CLAVE_ORGANICA_2,
            descripcion: decodeOrganicaDescription('ORGANICA_2', row),
            titular: row.TITULAR,
            estatus: row.ESTATUS
          }));
          resolve(records);
        }
      );
      });
    }, scope);
  }

  async findOrganica3ByOrganica2(claveOrganica0: string, claveOrganica1: string, claveOrganica2: string, scope: OrganicaCascadeFirebirdScope): Promise<OrganicaChild[]> {
    return executeSerializedQuery((db) => {
      return new Promise<OrganicaChild[]>((resolve, reject) => {
      db.query(
        `SELECT 
          CLAVE_ORGANICA_0, 
          CLAVE_ORGANICA_1, 
          CLAVE_ORGANICA_2,
          CLAVE_ORGANICA_3,
          CAST(DESCRIPCION AS VARCHAR(160) CHARACTER SET WIN1252) AS DESCRIPCION,
          TITULAR,
          ESTATUS
        FROM ORGANICA_3 
        WHERE CLAVE_ORGANICA_0 = ? AND CLAVE_ORGANICA_1 = ? AND CLAVE_ORGANICA_2 = ?
        ORDER BY CLAVE_ORGANICA_3`,
        [claveOrganica0, claveOrganica1, claveOrganica2],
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
            claveOrganica2: row.CLAVE_ORGANICA_2,
            claveOrganica3: row.CLAVE_ORGANICA_3,
            descripcion: decodeOrganicaDescription('ORGANICA_3', row),
            titular: row.TITULAR,
            estatus: row.ESTATUS
          }));
          resolve(records);
        }
      );
      });
    }, scope);
  }
}
