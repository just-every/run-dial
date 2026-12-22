-- The country whose local phone numbers clients write, when the owner states it.
-- NULL leaves it to the host's time zone; no stored phone number is read again.
ALTER TABLE host_profiles ADD COLUMN country TEXT;
