-- The list is filtered and ordered by the last update; no query uses date.
DROP INDEX service_orders_filter_idx;
DROP INDEX inspections_filter_idx;
CREATE INDEX service_orders_updated_idx ON service_orders(updated_at DESC,id DESC);
CREATE INDEX inspections_updated_idx ON inspections(updated_at DESC,id DESC);
