-- Run 17 (decision 0071): where an enquiry came from, kept on the deal as outside text.
-- source: the website's short summary ("google / cpc"); attribution: the cleaned first and last ad touch, as JSON.
ALTER TABLE deals ADD COLUMN source TEXT;
ALTER TABLE deals ADD COLUMN attribution TEXT;
