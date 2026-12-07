-- Keeps the Deals switch's "has a sourced deal" check cheap on every Deals page (decision 0073).
CREATE INDEX deals_sourced ON deals (archived) WHERE source IS NOT NULL;
