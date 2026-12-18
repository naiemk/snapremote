CREATE INDEX "sanctions_entries_tokens_gin" ON "sanctions_entries" USING gin ((string_to_array("normalized", ' ')));
