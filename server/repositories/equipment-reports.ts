import type { EquipmentReport } from "../../contracts/domain.js";
import { isoDate, type DB } from "../relational-utils.js";

// Two per equipment: when the newest one is the form being viewed, clients
// still have the previous visit to show. Drafts are incomplete and stay out.
// Each equipment reads only its own newest rows from the partial index.
const newestFinalized = (equipment: string) => `
  SELECT r.id,r.number,r.finalized_at,r.date AS record_date,
    COALESCE((r.finalized_at AT TIME ZONE 'America/Sao_Paulo')::date,r.date) AS date
  FROM service_orders r
  WHERE r.equipment_id=${equipment} AND r.status='finalized'
  ORDER BY r.finalized_at DESC NULLS LAST,r.date DESC,r.id
  LIMIT 2`;

export async function lastEquipmentReports(
  db: DB,
): Promise<Map<string, EquipmentReport[]>> {
  const rows = (
    await db.query(
      `SELECT e.id AS equipment_id,latest.id,latest.number,latest.date,COALESCE((
         SELECT json_agg(json_build_object('reason',s.description,'text',s.pending) ORDER BY s.position)
         FROM service_order_reasons s WHERE s.service_order_id=latest.id
       ),'[]') AS pendings
       FROM equipment e CROSS JOIN LATERAL (${newestFinalized("e.id")}) latest
       WHERE e.active
       ORDER BY e.id,latest.finalized_at DESC NULLS LAST,latest.record_date DESC,latest.id`,
    )
  ).rows;
  const reports = new Map<string, EquipmentReport[]>();
  for (const row of rows) {
    const list = reports.get(row.equipment_id) || [];
    list.push({
      id: row.id,
      number: row.number,
      date: isoDate(row.date),
      pendings: (row.pendings as EquipmentReport["pendings"])
        .map((item) => ({ reason: item.reason.trim(), text: item.text.trim() }))
        .filter((item) => item.text),
    });
    reports.set(row.equipment_id, list);
  }
  return reports;
}

// Whoever can choose an equipment can read the PDF offered beside that choice,
// even outside the report's team. Nothing else about the record is opened.
export async function isLastEquipmentReport(db: DB, id: string) {
  return !!(
    await db.query(
      `SELECT 1 FROM service_orders target
       JOIN equipment e ON e.id=target.equipment_id AND e.active
       WHERE target.id=$1
         AND target.id IN (SELECT id FROM (${newestFinalized("target.equipment_id")}) latest)`,
      [id],
    )
  ).rowCount;
}
