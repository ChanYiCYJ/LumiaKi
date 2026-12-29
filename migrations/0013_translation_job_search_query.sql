-- Preserve the optional DeepSeek search query submitted with an AI translation
-- request so background retries use the same grounding request.
ALTER TABLE translation_jobs ADD COLUMN search_query TEXT;
