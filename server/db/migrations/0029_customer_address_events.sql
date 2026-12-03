CREATE TABLE customer_address_events (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  previous_address TEXT NOT NULL,
  next_address TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX customer_address_events_customer_idx
ON customer_address_events(customer_id, created_at DESC);

-- The admin may move an open order directly to a later fulfillment stage.
-- Existing status history still records the actual state change.
DROP TRIGGER validate_order_statuses_before_update;
CREATE TRIGGER validate_order_statuses_before_update
BEFORE UPDATE OF payment_status,fulfillment_status ON orders BEGIN
 SELECT (CASE WHEN NEW.payment_status NOT IN ('pending','paid','failed','refunded') THEN RAISE(ABORT,'INVALID_PAYMENT_STATUS')
 WHEN NEW.fulfillment_status NOT IN ('pending','confirmed','processing','shipped','out-for-delivery','delivered','cancelled','returned') THEN RAISE(ABORT,'INVALID_FULFILLMENT_STATUS') END);
 SELECT (CASE WHEN NEW.fulfillment_status!=OLD.fulfillment_status AND NOT (
 (OLD.fulfillment_status='pending' AND NEW.fulfillment_status IN ('confirmed','processing','shipped','out-for-delivery','delivered','cancelled')) OR
 (OLD.fulfillment_status='confirmed' AND NEW.fulfillment_status IN ('processing','shipped','out-for-delivery','delivered','cancelled')) OR
 (OLD.fulfillment_status='processing' AND NEW.fulfillment_status IN ('shipped','out-for-delivery','delivered','cancelled')) OR
 (OLD.fulfillment_status='shipped' AND NEW.fulfillment_status IN ('out-for-delivery','delivered')) OR
 (OLD.fulfillment_status='out-for-delivery' AND NEW.fulfillment_status='delivered') OR
 (OLD.fulfillment_status='delivered' AND NEW.fulfillment_status='returned')
 ) THEN RAISE(ABORT,'INVALID_FULFILLMENT_TRANSITION') END);
END;
