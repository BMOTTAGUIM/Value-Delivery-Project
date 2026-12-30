CREATE TABLE IF NOT EXISTS vd_initiatives (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  title VARCHAR(250) NOT NULL,
  buyer VARCHAR(180) NOT NULL,
  area VARCHAR(160) NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('ebitda', 'cash', 'value_protection')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'closed', 'cancelled')),
  zycus_code VARCHAR(40) UNIQUE,
  description TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vd_initiatives_status_number ON vd_initiatives(status, number DESC);

CREATE TABLE IF NOT EXISTS vd_imports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('commercial', 'spend')),
  period TEXT NOT NULL DEFAULT '',
  filename VARCHAR(255) NOT NULL,
  sha256 CHAR(64) NOT NULL,
  layout_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ready', 'invalid', 'applied')),
  row_count INTEGER NOT NULL,
  issues JSONB NOT NULL DEFAULT '[]',
  actor VARCHAR(180) NOT NULL,
  source TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  applied_at TIMESTAMPTZ,
  UNIQUE (kind, period, sha256)
);

CREATE TABLE IF NOT EXISTS vd_import_rows (
  batch_id UUID NOT NULL REFERENCES vd_imports(id),
  sheet TEXT NOT NULL,
  row_number INTEGER NOT NULL CHECK (row_number > 1),
  data JSONB NOT NULL,
  initiative_id UUID REFERENCES vd_initiatives(id),
  PRIMARY KEY (batch_id, sheet, row_number)
);

CREATE TABLE IF NOT EXISTS vd_negotiations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID NOT NULL REFERENCES vd_initiatives(id),
  batch_id UUID NOT NULL,
  sheet TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  reference TEXT NOT NULL,
  method TEXT NOT NULL,
  supplier TEXT,
  material TEXT,
  contract TEXT,
  purchase_order TEXT,
  order_item TEXT,
  currency CHAR(3) NOT NULL,
  baseline NUMERIC(18,6),
  mpat NUMERIC(18,6),
  budget NUMERIC(18,6),
  negotiated NUMERIC(18,6),
  expected_rate NUMERIC(18,6),
  negotiated_rate NUMERIC(18,6),
  payment_days INTEGER,
  FOREIGN KEY (batch_id, sheet, row_number) REFERENCES vd_import_rows(batch_id, sheet, row_number)
);

CREATE INDEX IF NOT EXISTS vd_negotiations_initiative ON vd_negotiations(initiative_id);

CREATE TABLE IF NOT EXISTS vd_spend_lines (
  batch_id UUID NOT NULL,
  sheet TEXT NOT NULL,
  row_number INTEGER NOT NULL,
  document TEXT NOT NULL,
  supplier TEXT,
  material TEXT,
  contract TEXT,
  purchase_order TEXT,
  order_item TEXT,
  currency CHAR(3) NOT NULL,
  amount NUMERIC(18,6) NOT NULL,
  PRIMARY KEY (batch_id, row_number),
  FOREIGN KEY (batch_id, sheet, row_number) REFERENCES vd_import_rows(batch_id, sheet, row_number)
);

CREATE TABLE IF NOT EXISTS vd_savings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID NOT NULL REFERENCES vd_initiatives(id),
  period CHAR(7) NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('ebitda', 'cash', 'value_protection')),
  method TEXT NOT NULL,
  nature TEXT NOT NULL CHECK (nature IN ('actual', 'forecast')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected')),
  brl NUMERIC(14,2) NOT NULL,
  usd NUMERIC(14,2) NOT NULL,
  fx NUMERIC(18,8) NOT NULL CHECK (fx > 0),
  fx_source VARCHAR(500) NOT NULL,
  evidence TEXT NOT NULL,
  inputs JSONB NOT NULL,
  negotiation_id UUID REFERENCES vd_negotiations(id),
  spend_batch_id UUID,
  spend_row_number INTEGER,
  supersedes UUID REFERENCES vd_savings(id),
  actor VARCHAR(180) NOT NULL,
  reviewer VARCHAR(180),
  review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at TIMESTAMPTZ,
  CHECK ((spend_batch_id IS NULL) = (spend_row_number IS NULL)),
  FOREIGN KEY (spend_batch_id, spend_row_number) REFERENCES vd_spend_lines(batch_id, row_number)
);

CREATE INDEX IF NOT EXISTS vd_savings_initiative ON vd_savings(initiative_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vd_savings_period ON vd_savings(period, status);
CREATE UNIQUE INDEX IF NOT EXISTS vd_savings_revision ON vd_savings(supersedes) WHERE status <> 'rejected';

CREATE TABLE IF NOT EXISTS vd_saving_spend_links (
  saving_id UUID NOT NULL REFERENCES vd_savings(id),
  batch_id UUID NOT NULL,
  row_number INTEGER NOT NULL,
  PRIMARY KEY (saving_id, batch_id, row_number),
  FOREIGN KEY (batch_id, row_number) REFERENCES vd_spend_lines(batch_id, row_number)
);

CREATE INDEX IF NOT EXISTS vd_saving_spend_source ON vd_saving_spend_links(batch_id, row_number);

INSERT INTO vd_saving_spend_links(saving_id, batch_id, row_number)
SELECT id, spend_batch_id, spend_row_number FROM vd_savings
WHERE spend_batch_id IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS vd_saving_memories (
  saving_id UUID PRIMARY KEY REFERENCES vd_savings(id),
  snapshot JSONB NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION vd_guard_saving_memory() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A memória de cálculo e seus vínculos são permanentes.' USING ERRCODE = '55000';
END;
$$;

DO $$
BEGIN
  CREATE TRIGGER vd_saving_memories_immutable BEFORE UPDATE OR DELETE ON vd_saving_memories
  FOR EACH ROW EXECUTE FUNCTION vd_guard_saving_memory();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TRIGGER vd_saving_spend_links_immutable BEFORE UPDATE OR DELETE ON vd_saving_spend_links
  FOR EACH ROW EXECUTE FUNCTION vd_guard_saving_memory();
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS vd_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period CHAR(7) NOT NULL,
  version INTEGER NOT NULL,
  fingerprint CHAR(64) NOT NULL,
  actor VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (period, version),
  UNIQUE (period, fingerprint)
);

CREATE TABLE IF NOT EXISTS vd_closing_items (
  closing_id UUID NOT NULL REFERENCES vd_closings(id),
  saving_id UUID NOT NULL REFERENCES vd_savings(id),
  row_data JSONB NOT NULL,
  PRIMARY KEY (closing_id, saving_id)
);

CREATE TABLE IF NOT EXISTS vd_zycus_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  initiative_id UUID NOT NULL REFERENCES vd_initiatives(id),
  closing_id UUID,
  saving_id UUID,
  operation TEXT NOT NULL CHECK (operation IN ('create', 'update')),
  channel TEXT NOT NULL CHECK (channel IN ('manual', 'file', 'connector')),
  external_ref VARCHAR(180),
  actor VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((closing_id IS NULL) = (saving_id IS NULL)),
  CHECK (operation = 'create' OR saving_id IS NOT NULL),
  FOREIGN KEY (closing_id, saving_id) REFERENCES vd_closing_items(closing_id, saving_id),
  UNIQUE (channel, external_ref)
);

CREATE TABLE IF NOT EXISTS vd_zycus_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES vd_zycus_attempts(id),
  external_ref VARCHAR(180),
  state TEXT NOT NULL CHECK (state IN ('submitted', 'accepted', 'rejected', 'verified')),
  stage VARCHAR(100),
  approval VARCHAR(100),
  zycus_code VARCHAR(40),
  currency TEXT CHECK (currency IN ('BRL', 'USD')),
  amount NUMERIC(14,2),
  note TEXT NOT NULL,
  actor VARCHAR(180) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((currency IS NULL) = (amount IS NULL)),
  UNIQUE (attempt_id, external_ref)
);

CREATE INDEX IF NOT EXISTS vd_zycus_attempt_initiative ON vd_zycus_attempts(initiative_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vd_zycus_event_attempt ON vd_zycus_events(attempt_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vd_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  initiative_id UUID NOT NULL REFERENCES vd_initiatives(id),
  event TEXT NOT NULL,
  actor VARCHAR(180) NOT NULL,
  data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vd_audit_initiative ON vd_audit(initiative_id, id DESC);
