-- Optional invoice reference on the contract; existing contracts stay empty.
ALTER TABLE contract ADD COLUMN invoice_date TEXT;
ALTER TABLE contract ADD COLUMN invoice_type TEXT
  CONSTRAINT contract_invoice_type CHECK (invoice_type IN ('special', 'ordinary'));
ALTER TABLE contract ADD COLUMN invoice_number TEXT
  CONSTRAINT contract_invoice_number_length CHECK (length(invoice_number) <= 100);
