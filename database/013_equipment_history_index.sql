-- The equipment history reads the newest finalized visits of each equipment.
CREATE INDEX service_orders_equipment_finalized_idx
  ON service_orders(equipment_id,finalized_at DESC NULLS LAST,date DESC,id)
  WHERE status='finalized';
